import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  GizmoHelper,
  GizmoViewport,
  Grid,
  Line,
  OrbitControls,
  TransformControls,
} from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { AlertTriangle, Box, Hand, PanelLeft, PanelRight, Play, X } from 'lucide-react';
import { PARTS_CATALOG } from '../catalog/partsCatalog';
import {
  analyzeJointConnection,
  applyDeltaToExtraRoots,
  applyPreviewMatricesToSolvedScene,
  snapGroupToConnector,
} from '../engine/groupTransform';
import { findMeshedGearPartners } from '../engine/gearMesh';
import {
  computeAssembly,
  sanitizeJointTypeForConnectors,
  solveMultiJoint,
} from '../engine/kinematicsSolver';
import { detectInterferences } from '../solver/interferenceSolver';
import { rerootSubtreeAt } from '../solver/sceneGraph';
import { expandGroupWithSubmodels, useCadStore } from '../store/useCadStore';
import type { CameraPreset, PlacedPart, SolvedScene } from '../types/cad';
import { GhostPartMesh } from './GhostPartMesh';
import { liveMotionBridge } from './liveMotionBridge';
import { PartMesh } from './PartMesh';
import { canRenderSubmodelMerged, SubmodelMesh } from './SubmodelMesh';
import { updateLiveViewportCamera } from './viewportCameraRef';

const CAMERA_VIEWS: Record<
  CameraPreset,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  iso: { pos: [55, 45, 125], target: [0, 0, 8] },
  front: { pos: [0, 0, 140], target: [0, 0, 8] },
  top: { pos: [0, 140, 0.01], target: [0, 0, 8] },
  right: { pos: [140, 0, 8], target: [0, 0, 8] },
};

function CameraPresetController({
  controlsRef,
}: {
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
}) {
  const { camera } = useThree();
  const cameraPreset = useCadStore((s) => s.cameraPreset);
  const lastSeq = useRef(0);

  useEffect(() => {
    if (cameraPreset.seq === lastSeq.current) return;
    lastSeq.current = cameraPreset.seq;
    const view = CAMERA_VIEWS[cameraPreset.preset];
    camera.position.set(...view.pos);
    if (controlsRef.current) {
      controlsRef.current.target.set(...view.target);
      controlsRef.current.update();
    } else {
      camera.lookAt(...view.target);
    }
  }, [cameraPreset, camera, controlsRef]);

  return null;
}

function MotionRunner({
  onJointAnimTick,
  controlsRef,
  activeCameraLocksRef,
}: {
  onJointAnimTick: (t: number) => void;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  activeCameraLocksRef: React.MutableRefObject<Set<string>>;
}) {
  const toolMode = useCadStore((s) => s.toolMode);
  const isJointAnimating = useCadStore((s) => s.jointDraft.isPreviewAnimating);

  useFrame((state, delta) => {
    if (
      activeCameraLocksRef.current.size === 0 &&
      controlsRef.current &&
      !controlsRef.current.enabled
    ) {
      controlsRef.current.enabled = true;
    }
    updateLiveViewportCamera(state.camera, controlsRef.current?.target);
    const store = useCadStore.getState();
    if (store.mindstormsProgram.running) {
      store.tickMindstormsProgram(Math.min(delta, 0.1));
    }
    if (store.isPlaying) {
      store.advanceMotionLive(delta);
    } else if (liveMotionBridge.active) {
      store.flushLiveMotionToStore();
    }
    if (useCadStore.getState().isDirty) {
      useCadStore.getState().computeAssemblyNow();
    }
    if (toolMode === 'joint' && isJointAnimating) {
      onJointAnimTick(state.clock.elapsedTime);
    }
  });

  return null;
}

function StudioFloor() {
  const borderPoints: [number, number, number][] = [
    [-160, -24.02, -160],
    [160, -24.02, -160],
    [160, -24.02, 160],
    [-160, -24.02, 160],
    [-160, -24.02, -160],
  ];
  return (
    <group>
      {/* Bright studio stage floor for crisp white/red/black part contrast */}
      <mesh
        position={[0, -24.12, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
        raycast={() => null}
      >
        <planeGeometry args={[1800, 1800]} />
        <meshStandardMaterial
          color="#eceef2"
          roughness={0.95}
          metalness={0.02}
          transparent
          opacity={0.75}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* White Studio build mat */}
      <mesh
        position={[0, -24.06, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
        raycast={() => null}
      >
        <planeGeometry args={[320, 320]} />
        <meshStandardMaterial
          color="#ffffff"
          roughness={0.88}
          metalness={0.04}
          transparent
          opacity={0.9}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>

      <Line points={borderPoints} color="#171717" lineWidth={1.2} transparent opacity={0.28} />
    </group>
  );
}

interface MarqueeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function CameraPanController({
  controlsRef,
  lockCamera,
  unlockCamera,
}: {
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  lockCamera: (id: string) => void;
  unlockCamera: (id: string) => void;
}) {
  const { camera, gl } = useThree();

  useEffect(() => {
    const dom = gl.domElement;
    let isPanning = false;
    let lastX = 0;
    let lastY = 0;
    const rightVec = new THREE.Vector3();
    const upVec = new THREE.Vector3();
    const panOffset = new THREE.Vector3();

    const onPointerDown = (e: PointerEvent) => {
      // Option/Alt + Left-drag only pans the viewport (Shift + drag pan removed)
      const isAltLeft = e.button === 0 && e.altKey;
      if (!isAltLeft) return;

      e.preventDefault();
      e.stopPropagation();
      isPanning = true;
      lastX = e.clientX;
      lastY = e.clientY;
      dom.style.cursor = 'grabbing';
      lockCamera('pan');
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!isPanning || !controlsRef.current) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;

      const target = controlsRef.current.target;
      const dist = camera.position.distanceTo(target);
      const fovRad =
        camera instanceof THREE.PerspectiveCamera
          ? (camera.fov * Math.PI) / 180
          : Math.PI / 4;
      const h = Math.max(1, dom.clientHeight);
      const worldPerPixel = (2 * dist * Math.tan(fovRad / 2)) / h;

      camera.updateMatrixWorld();
      rightVec.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      upVec.setFromMatrixColumn(camera.matrixWorld, 1).normalize();

      panOffset
        .copy(rightVec)
        .multiplyScalar(-dx * worldPerPixel)
        .addScaledVector(upVec, dy * worldPerPixel);

      camera.position.add(panOffset);
      target.add(panOffset);
      controlsRef.current.update();
    };

    const stopPan = () => {
      if (!isPanning) return;
      isPanning = false;
      dom.style.cursor = 'auto';
      unlockCamera('pan');
    };

    const onVisibilityChange = () => {
      if (document.hidden) stopPan();
    };

    dom.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopPan);
    window.addEventListener('pointercancel', stopPan);
    window.addEventListener('blur', stopPan);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopPan();
      dom.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopPan);
      window.removeEventListener('pointercancel', stopPan);
      window.removeEventListener('blur', stopPan);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [camera, gl, controlsRef, lockCamera, unlockCamera]);

  return null;
}

function MarqueeSelectionController({
  partsGroupRef,
  onMarqueeChange,
  justFinishedMarqueeRef,
  panMode,
}: {
  partsGroupRef: React.RefObject<THREE.Group | null>;
  onMarqueeChange: (rect: MarqueeRect | null) => void;
  justFinishedMarqueeRef: React.MutableRefObject<boolean>;
  panMode: boolean;
}) {
  const { camera, gl } = useThree();

  useEffect(() => {
    const dom = gl.domElement;
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const box = new THREE.Box3();
    const corner = new THREE.Vector3();

    const handlePointerDown = (downEv: PointerEvent) => {
      if (
        downEv.button !== 0 ||
        panMode ||
        downEv.shiftKey ||
        downEv.altKey ||
        downEv.ctrlKey ||
        downEv.metaKey
      ) {
        return;
      }
      const store = useCadStore.getState();
      if (
        store.toolMode !== 'select' ||
        store.movingInstanceId !== null ||
        store.groupDrag !== null ||
        store.dragTarget !== null
      ) {
        return;
      }

      const canvasRect = dom.getBoundingClientRect();
      ndc.set(
        ((downEv.clientX - canvasRect.left) / Math.max(1, canvasRect.width)) * 2 - 1,
        -((downEv.clientY - canvasRect.top) / Math.max(1, canvasRect.height)) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      const children = partsGroupRef.current?.children ?? [];
      if (raycaster.intersectObjects(children, true).length > 0) {
        return;
      }

      const startX = downEv.clientX;
      const startY = downEv.clientY;
      let isMarquee = false;

      const buildScreenRect = (curX: number, curY: number): MarqueeRect => {
        const r = dom.getBoundingClientRect();
        const x1 = Math.max(0, Math.min(r.width, startX - r.left));
        const y1 = Math.max(0, Math.min(r.height, startY - r.top));
        const x2 = Math.max(0, Math.min(r.width, curX - r.left));
        const y2 = Math.max(0, Math.min(r.height, curY - r.top));
        return {
          left: Math.min(x1, x2),
          top: Math.min(y1, y2),
          width: Math.abs(x2 - x1),
          height: Math.abs(y2 - y1),
        };
      };

      const onMove = (moveEv: PointerEvent) => {
        if (!isMarquee) {
          if (Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY) < 6) return;
          isMarquee = true;
        }
        onMarqueeChange(buildScreenRect(moveEv.clientX, moveEv.clientY));
      };

      const onUp = (upEv: PointerEvent) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (!isMarquee) {
          onMarqueeChange(null);
          return;
        }

        const finalRect = buildScreenRect(upEv.clientX, upEv.clientY);
        onMarqueeChange(null);
        justFinishedMarqueeRef.current = true;
        window.setTimeout(() => {
          justFinishedMarqueeRef.current = false;
        }, 120);

        const r = dom.getBoundingClientRect();
        const minX = finalRect.left;
        const maxX = finalRect.left + finalRect.width;
        const minY = finalRect.top;
        const maxY = finalRect.top + finalRect.height;
        const matched: string[] = [];

        if (partsGroupRef.current) {
          partsGroupRef.current.updateMatrixWorld(true);
          for (const child of partsGroupRef.current.children) {
            if (child.userData?.dimmed) continue;
            const instanceId = child.userData?.instanceId as string | undefined;
            if (!instanceId) continue;

            box.setFromObject(child);
            if (box.isEmpty()) continue;

            let pMinX = Infinity;
            let pMaxX = -Infinity;
            let pMinY = Infinity;
            let pMaxY = -Infinity;
            let hasInFront = false;

            const xs = [box.min.x, box.max.x, (box.min.x + box.max.x) * 0.5];
            const ys = [box.min.y, box.max.y, (box.min.y + box.max.y) * 0.5];
            const zs = [box.min.z, box.max.z, (box.min.z + box.max.z) * 0.5];

            for (const bx of xs) {
              for (const by of ys) {
                for (const bz of zs) {
                  corner.set(bx, by, bz).project(camera);
                  if (corner.z <= 1) hasInFront = true;
                  const sx = ((corner.x + 1) * 0.5) * r.width;
                  const sy = ((-corner.y + 1) * 0.5) * r.height;
                  if (sx < pMinX) pMinX = sx;
                  if (sx > pMaxX) pMaxX = sx;
                  if (sy < pMinY) pMinY = sy;
                  if (sy > pMaxY) pMaxY = sy;
                }
              }
            }

            if (
              hasInFront &&
              pMaxX >= minX &&
              pMinX <= maxX &&
              pMaxY >= minY &&
              pMinY <= maxY
            ) {
              const smId = child.userData?.submodelId as string | undefined;
              const sm = smId ? useCadStore.getState().submodels[smId] : undefined;
              if (sm) {
                matched.push(...sm.memberIds);
              } else {
                matched.push(instanceId);
              }
            }
          }
        }

        const current = useCadStore.getState();
        if (upEv.shiftKey) {
          const merged = Array.from(new Set([...current.selectedInstanceIds, ...matched]));
          current.setSelectedParts(merged);
        } else {
          current.setSelectedParts(matched);
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    };

    dom.addEventListener('pointerdown', handlePointerDown);
    return () => {
      dom.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [camera, gl, partsGroupRef, onMarqueeChange, justFinishedMarqueeRef, panMode]);

  return null;
}

function RootGizmo({
  part,
  lockCamera,
  unlockCamera,
}: {
  part: PlacedPart;
  lockCamera: (id: string) => void;
  unlockCamera: (id: string) => void;
}) {
  const anchorRef = useRef<THREE.Group>(null!);
  const isDraggingRef = useRef(false);
  const updateRootTransform = useCadStore((s) => s.updateRootTransform);

  const pos = part.rootTransform?.position ?? [0, 0, 0];

  useEffect(() => {
    const release = () => {
      if (isDraggingRef.current) {
        isDraggingRef.current = false;
        unlockCamera('root_gizmo');
      }
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('blur', release);
      unlockCamera('root_gizmo');
    };
  }, [unlockCamera]);

  useEffect(() => {
    if (!isDraggingRef.current && anchorRef.current) {
      anchorRef.current.position.set(pos[0], pos[1], pos[2]);
    }
  }, [pos[0], pos[1], pos[2], part.instanceId]);

  return (
    <>
      <group ref={anchorRef} position={pos} />
      <TransformControls
        object={anchorRef}
        mode="translate"
        translationSnap={4}
        size={0.75}
        onMouseDown={() => {
          isDraggingRef.current = true;
          useCadStore.getState().pushHistorySnapshot();
          lockCamera('root_gizmo');
        }}
        onMouseUp={() => {
          isDraggingRef.current = false;
          unlockCamera('root_gizmo');
          useCadStore.getState().finalizeRootTransform(part.instanceId);
        }}
        onObjectChange={() => {
          if (!anchorRef.current) return;
          updateRootTransform(
            part.instanceId,
            {
              position: [
                anchorRef.current.position.x,
                anchorRef.current.position.y,
                anchorRef.current.position.z,
              ],
            },
            false,
          );
        }}
      />
    </>
  );
}

function MultiSelectionGizmo({
  selectedIds,
  mode,
  lockCamera,
  unlockCamera,
  parts,
  solvedScene,
}: {
  selectedIds: string[];
  mode: 'translate' | 'rotate';
  lockCamera: (id: string) => void;
  unlockCamera: (id: string) => void;
  parts: Record<string, PlacedPart>;
  solvedScene: SolvedScene;
}) {
  const anchorRef = useRef<THREE.Group>(null!);
  const isDraggingRef = useRef(false);
  const startMatrixRef = useRef<THREE.Matrix4 | null>(null);
  const basePartsRef = useRef<Record<string, PlacedPart> | null>(null);
  const baseSolvedRef = useRef<SolvedScene | null>(null);

  useEffect(() => {
    const release = () => {
      if (isDraggingRef.current) {
        isDraggingRef.current = false;
        unlockCamera('multi_gizmo');
      }
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('blur', release);
      unlockCamera('multi_gizmo');
    };
  }, [unlockCamera]);

  const centroid = useMemo(() => {
    const center = new THREE.Vector3();
    let count = 0;
    for (const id of selectedIds) {
      const s = solvedScene[id];
      if (!s) continue;
      center.x += s.worldTransform.position[0];
      center.y += s.worldTransform.position[1];
      center.z += s.worldTransform.position[2];
      count++;
    }
    if (count > 0) center.divideScalar(count);
    return [center.x, center.y, center.z] as [number, number, number];
  }, [selectedIds, solvedScene]);

  const boxSegments = useMemo(() => {
    const box = new THREE.Box3();
    const tmp = new THREE.Vector3();
    let hasPoint = false;
    for (const id of selectedIds) {
      const part = parts[id];
      const solved = solvedScene[id];
      if (!part || !solved) continue;
      const def = PARTS_CATALOG[part.partTypeId];
      tmp.set(...solved.worldTransform.position);
      box.expandByPoint(tmp);
      hasPoint = true;
      for (const conn of def?.connectors ?? []) {
        tmp.set(...conn.localPosition).applyMatrix4(solved.worldMatrix);
        box.expandByPoint(tmp);
      }
    }
    if (!hasPoint) return [];
    box.expandByScalar(8);
    const { min, max } = box;
    const corners: [number, number, number][] = [
      [min.x, min.y, min.z],
      [max.x, min.y, min.z],
      [max.x, max.y, min.z],
      [min.x, max.y, min.z],
      [min.x, min.y, max.z],
      [max.x, min.y, max.z],
      [max.x, max.y, max.z],
      [min.x, max.y, max.z],
    ];
    const edgeIdx: [number, number][] = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];
    return edgeIdx.map(([a, b]) => [corners[a], corners[b]] as [[number, number, number], [number, number, number]]);
  }, [selectedIds, parts, solvedScene]);

  useEffect(() => {
    if (!isDraggingRef.current && anchorRef.current) {
      anchorRef.current.position.set(centroid[0], centroid[1], centroid[2]);
      anchorRef.current.quaternion.set(0, 0, 0, 1);
      anchorRef.current.scale.set(1, 1, 1);
      anchorRef.current.updateMatrixWorld();
    }
  }, [centroid]);

  return (
    <>
      {boxSegments.map((seg, i) => (
        <Line
          key={i}
          points={seg}
          color="#dc2626"
          lineWidth={1.2}
          dashed
          dashSize={3}
          gapSize={2}
        />
      ))}
      <mesh position={centroid}>
        <sphereGeometry args={[1.5, 12, 12]} />
        <meshBasicMaterial color="#dc2626" transparent opacity={0.85} depthTest={false} />
      </mesh>
      <group ref={anchorRef} />
      <TransformControls
        object={anchorRef}
        mode={mode}
        translationSnap={4}
        rotationSnap={Math.PI / 12}
        size={0.85}
        onMouseDown={() => {
          if (!anchorRef.current) return;
          isDraggingRef.current = true;
          anchorRef.current.updateMatrixWorld(true);
          startMatrixRef.current = anchorRef.current.matrixWorld.clone();
          const st = useCadStore.getState();
          basePartsRef.current = st.parts;
          baseSolvedRef.current = st.computedAssembly.solvedScene;
          st.pushHistorySnapshot();
          lockCamera('multi_gizmo');
        }}
        onMouseUp={() => {
          isDraggingRef.current = false;
          startMatrixRef.current = null;
          basePartsRef.current = null;
          baseSolvedRef.current = null;
          if (anchorRef.current) {
            anchorRef.current.quaternion.identity();
            anchorRef.current.updateMatrixWorld(true);
          }
          unlockCamera('multi_gizmo');
          useCadStore.getState().finalizeSelectedPartsTransform();
        }}
        onObjectChange={() => {
          if (
            !anchorRef.current ||
            !startMatrixRef.current ||
            !basePartsRef.current ||
            !baseSolvedRef.current
          ) {
            return;
          }
          anchorRef.current.updateMatrixWorld();
          const deltaMatrix = new THREE.Matrix4().multiplyMatrices(
            anchorRef.current.matrixWorld,
            startMatrixRef.current.clone().invert(),
          );
          useCadStore
            .getState()
            .applyDeltaMatrixToSelectedParts(
              deltaMatrix,
              basePartsRef.current,
              baseSolvedRef.current,
            );
        }}
      />
    </>
  );
}

function TwoPartJointMarkers({
  idA,
  idB,
  parts,
  solvedScene,
}: {
  idA: string;
  idB: string;
  parts: Record<string, PlacedPart>;
  solvedScene: SolvedScene;
}) {
  const markers = useMemo(() => {
    const pA = parts[idA];
    const pB = parts[idB];
    const sA = solvedScene[idA];
    const sB = solvedScene[idB];
    if (!pA || !pB || !sA || !sB) return [];

    const zAxis = new THREE.Vector3(0, 0, 1);
    const items: {
      key: string;
      pos: [number, number, number];
      quat: [number, number, number, number];
      color: string;
      line?: [[number, number, number], [number, number, number]];
    }[] = [];

    const pushConnectorRing = (
      key: string,
      partId: string,
      connectorId: string,
      color: string,
    ) => {
      const p = parts[partId];
      const s = solvedScene[partId];
      if (!p || !s) return;
      const def = PARTS_CATALOG[p.partTypeId];
      const conn = def?.connectors.find((c) => c.id === connectorId);
      if (!conn) return;
      const worldPos = new THREE.Vector3(...conn.localPosition).applyMatrix4(s.worldMatrix);
      const worldAxis = new THREE.Vector3(...conn.localDirection)
        .transformDirection(s.worldMatrix)
        .normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(zAxis, worldAxis);
      items.push({
        key,
        pos: [worldPos.x, worldPos.y, worldPos.z],
        quat: [q.x, q.y, q.z, q.w],
        color,
      });
    };

    if (pA.parentConnection?.parentInstanceId === idB) {
      pushConnectorRing(`tree_${idA}_p`, idB, pA.parentConnection.parentConnectorId, '#10b981');
      pushConnectorRing(`tree_${idA}_c`, idA, pA.parentConnection.myConnectorId, '#059669');
    }
    if (pB.parentConnection?.parentInstanceId === idA) {
      pushConnectorRing(`tree_${idB}_p`, idA, pB.parentConnection.parentConnectorId, '#10b981');
      pushConnectorRing(`tree_${idB}_c`, idB, pB.parentConnection.myConnectorId, '#059669');
    }

    (pA.secondaryConstraints ?? []).forEach((sc, idx) => {
      if (sc.targetInstanceId === idB) {
        pushConnectorRing(`loop_${idA}_${idx}`, idA, sc.myConnectorId, '#f59e0b');
      }
    });
    (pB.secondaryConstraints ?? []).forEach((sc, idx) => {
      if (sc.targetInstanceId === idA) {
        pushConnectorRing(`loop_${idB}_${idx}`, idB, sc.myConnectorId, '#f59e0b');
      }
    });

    const gearMatch = findMeshedGearPartners(idA, parts, PARTS_CATALOG, solvedScene).find(
      (mp) => mp.partnerId === idB,
    );
    if (gearMatch) {
      const posA = sA.worldTransform.position;
      const posB = sB.worldTransform.position;
      items.push({
        key: `gear_${idA}_${idB}`,
        pos: [
          (posA[0] + posB[0]) / 2,
          (posA[1] + posB[1]) / 2,
          (posA[2] + posB[2]) / 2,
        ],
        quat: [0, 0, 0, 1],
        color: '#2563eb',
        line: [posA, posB],
      });
    }

    return items;
  }, [idA, idB, parts, solvedScene]);

  if (markers.length === 0) return null;

  return (
    <group>
      {markers.map((m) => (
        <group key={m.key}>
          <mesh position={m.pos} quaternion={m.quat}>
            <torusGeometry args={[3.8, 0.55, 12, 32]} />
            <meshBasicMaterial color={m.color} transparent opacity={0.95} depthTest={false} />
          </mesh>
          {m.line && (
            <Line
              points={m.line}
              color={m.color}
              lineWidth={2}
              dashed
              dashSize={2.5}
              gapSize={1.5}
            />
          )}
        </group>
      ))}
    </group>
  );
}

export function CadViewport() {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const activeCameraLocksRef = useRef<Set<string>>(new Set());
  const partsGroupRef = useRef<THREE.Group | null>(null);
  const justFinishedMarqueeRef = useRef(false);
  const [marqueeRect, setMarqueeRect] = useState<MarqueeRect | null>(null);

  const lockCamera = useMemo(
    () => (id: string) => {
      activeCameraLocksRef.current.add(id);
      if (controlsRef.current) controlsRef.current.enabled = false;
    },
    [],
  );
  const unlockCamera = useMemo(
    () => (id: string) => {
      activeCameraLocksRef.current.delete(id);
      if (controlsRef.current) {
        controlsRef.current.enabled = activeCameraLocksRef.current.size === 0;
      }
    },
    [],
  );

  const parts = useCadStore((s) => s.parts);
  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const selectedInstanceIds = useCadStore((s) => s.selectedInstanceIds);
  const multiGizmoMode = useCadStore((s) => s.multiGizmoMode);
  const computedAssembly = useCadStore((s) => s.computedAssembly);
  const dragTarget = useCadStore((s) => s.dragTarget);
  const groupDrag = useCadStore((s) => s.groupDrag);
  const selectPart = useCadStore((s) => s.selectPart);
  const closeContextMenu = useCadStore((s) => s.closeContextMenu);
  const toolMode = useCadStore((s) => s.toolMode);
  const movingInstanceId = useCadStore((s) => s.movingInstanceId);
  const interferenceEnabled = useCadStore((s) => s.interferenceEnabled);
  const gravityEnabled = useCadStore((s) => s.gravityEnabled);
  const showTransformGizmo = useCadStore((s) => s.showTransformGizmo);
  const showEdges = useCadStore((s) => s.showEdges);
  const showFloor = useCadStore((s) => s.showFloor);
  const submodels = useCadStore((s) => s.submodels);
  const activeSubmodelId = useCadStore((s) => s.activeSubmodelId);
  const exitSubmodel = useCadStore((s) => s.exitSubmodel);
  const jointDraft = useCadStore((s) => s.jointDraft);
  const leftPanelOpen = useCadStore((s) => s.leftPanelOpen);
  const rightPanelOpen = useCadStore((s) => s.rightPanelOpen);
  const motionBarOpen = useCadStore((s) => s.motionBarOpen);
  const toggleLeftPanel = useCadStore((s) => s.toggleLeftPanel);
  const toggleRightPanel = useCadStore((s) => s.toggleRightPanel);
  const toggleMotionBar = useCadStore((s) => s.toggleMotionBar);
  const setCameraPreset = useCadStore((s) => s.setCameraPreset);

  const isPlaying = useCadStore((s) => s.isPlaying);
  const [jointAnimTime, setJointAnimTime] = useState(0);
  const [viewportNavMode, setViewportNavMode] = useState<'select' | 'pan'>('select');
  const orbitMouseButtons = useMemo(
    () => ({
      LEFT: (viewportNavMode === 'pan' ? THREE.MOUSE.PAN : (undefined as unknown as THREE.MOUSE)),
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.ROTATE,
    }),
    [viewportNavMode],
  );

  useEffect(() => {
    if (!jointDraft.isPreviewAnimating) {
      setJointAnimTime(0);
    }
  }, [jointDraft.isPreviewAnimating]);

  const { activeParts, solvedScene } = useMemo(() => {
    if (
      toolMode === 'joint' &&
      jointDraft.component1 &&
      jointDraft.component2 &&
      parts[jointDraft.component1.instanceId] &&
      parts[jointDraft.component2.instanceId]
    ) {
      if (jointDraft.mode === 'add') {
        const previewParts: Record<string, PlacedPart> = {};
        for (const [id, p] of Object.entries(parts)) {
          previewParts[id] = {
            ...p,
            parentConnection: p.parentConnection ? { ...p.parentConnection } : null,
            rootTransform: p.rootTransform
              ? {
                  position: [...p.rootTransform.position],
                  quaternion: [...p.rootTransform.quaternion],
                }
              : undefined,
          };
        }

        const res = solveMultiJoint(
          previewParts,
          PARTS_CATALOG,
          jointDraft.component1,
          jointDraft.component2,
          {
            jointType: jointDraft.jointType,
            solutionIndex: jointDraft.solutionIndex,
          },
        );
        let resolvedPreviewParts = previewParts;
        if (res.ok && res.rerootAtId) {
          resolvedPreviewParts = rerootSubtreeAt(previewParts, PARTS_CATALOG, res.rerootAtId);
        }
        const moves = res.ok ? res.moves : res.closestMoves ?? [];
        for (const mv of moves) {
          const p = resolvedPreviewParts[mv.instanceId];
          if (!p) continue;
          if (p.parentConnection) {
            if (mv.angleOffset !== undefined) p.parentConnection.angleOffset = mv.angleOffset;
            if (mv.slideOffset !== undefined) p.parentConnection.slideOffset = mv.slideOffset;
          } else if (mv.rootTransform) {
            p.rootTransform = {
              position: [...mv.rootTransform.position],
              quaternion: [...mv.rootTransform.quaternion],
            };
          }
        }

        return {
          activeParts: resolvedPreviewParts,
          solvedScene: computeAssembly(resolvedPreviewParts, PARTS_CATALOG, {
            timeSec: 0,
            seedBranches: false,
          }).solvedScene,
        };
      }

      const comp1Part = parts[jointDraft.component1.instanceId];
      const comp2Part = parts[jointDraft.component2.instanceId];
      const comp1Conn = comp1Part
        ? PARTS_CATALOG[comp1Part.partTypeId]?.connectors.find(
            (c) => c.id === jointDraft.component1?.connectorId,
          )
        : undefined;
      const comp2Conn = comp2Part
        ? PARTS_CATALOG[comp2Part.partTypeId]?.connectors.find(
            (c) => c.id === jointDraft.component2?.connectorId,
          )
        : undefined;
      const effectiveJointType = sanitizeJointTypeForConnectors(
        jointDraft.jointType,
        comp1Conn?.type,
        comp2Conn?.type,
        comp1Conn,
        comp2Conn,
      );

      let animAngleDeg = 0;
      let animSlideMm = 0;
      if (jointDraft.isPreviewAnimating) {
        if (effectiveJointType === 'revolute') {
          animAngleDeg = (jointAnimTime * 90) % 360;
        } else if (effectiveJointType === 'slider') {
          animSlideMm = Math.sin(jointAnimTime * 3) * 16;
        } else if (effectiveJointType === 'cylindrical') {
          animAngleDeg = (jointAnimTime * 90) % 360;
          animSlideMm = Math.sin(jointAnimTime * 2.2) * 12;
        }
      }

      const analysis = analyzeJointConnection(
        jointDraft.component1.instanceId,
        jointDraft.component2.instanceId,
        parts,
        PARTS_CATALOG,
        computedAssembly.solvedScene,
      );
      const moveComp2Instead = !analysis.sameGroup && analysis.movingSide === 2;
      const movingRef = moveComp2Instead ? jointDraft.component2 : jointDraft.component1;
      const fixedRef = moveComp2Instead ? jointDraft.component1 : jointDraft.component2;
      const baseMovingGroupIds =
        analysis.movingSide === 2 ? analysis.group2 : analysis.group1;
      const fixedGroupIds =
        analysis.movingSide === 2 ? analysis.group1 : analysis.group2;
      const movingGroupIds = !analysis.sameGroup
        ? expandGroupWithSubmodels(
            baseMovingGroupIds,
            parts,
            submodels,
            activeSubmodelId,
            fixedGroupIds,
          )
        : baseMovingGroupIds;

      const angleRad = ((jointDraft.angleOffsetDeg + animAngleDeg) * Math.PI) / 180;
      const slideMm = jointDraft.slideOffsetMm + animSlideMm;

      let rigidDeltaMatrix: THREE.Matrix4 | null = null;
      if (!analysis.sameGroup) {
        const fixedConnWorld =
          analysis.solvedScene[fixedRef.instanceId]?.connectors[fixedRef.connectorId]?.worldMatrix;
        const movingConnWorld =
          analysis.solvedScene[movingRef.instanceId]?.connectors[movingRef.connectorId]?.worldMatrix;
        if (fixedConnWorld && movingConnWorld) {
          rigidDeltaMatrix = snapGroupToConnector(
            fixedConnWorld,
            movingConnWorld,
            movingGroupIds,
            analysis.partNodes,
            angleRad,
            {
              slideOffsetMm: slideMm,
              flipZ: Boolean(jointDraft.flipped),
              order: 'rollThenFlip',
            },
          );
        }
      }

      let previewParts: Record<string, PlacedPart>;
      if (!analysis.sameGroup && parts[movingRef.instanceId]?.parentConnection) {
        previewParts = rerootSubtreeAt(parts, PARTS_CATALOG, movingRef.instanceId);
      } else {
        previewParts = {};
        for (const [id, p] of Object.entries(parts)) {
          previewParts[id] = {
            ...p,
            parentConnection: p.parentConnection ? { ...p.parentConnection } : null,
            rootTransform: p.rootTransform
              ? {
                  position: [...p.rootTransform.position],
                  quaternion: [...p.rootTransform.quaternion],
                }
              : undefined,
          };
        }
      }

      previewParts[movingRef.instanceId] = {
        ...previewParts[movingRef.instanceId],
        grounded: false,
        rootTransform: undefined,
        parentConnection: {
          parentInstanceId: fixedRef.instanceId,
          parentConnectorId: fixedRef.connectorId,
          myConnectorId: movingRef.connectorId,
          jointType: effectiveJointType,
          angleOffset: angleRad,
          slideOffset: slideMm,
          flipped: jointDraft.flipped,
        },
      };
      if (!analysis.sameGroup && rigidDeltaMatrix) {
        applyDeltaToExtraRoots(
          previewParts,
          movingGroupIds,
          movingRef.instanceId,
          rigidDeltaMatrix,
          analysis.solvedScene,
        );
      }
      return {
        activeParts: previewParts,
        solvedScene: computeAssembly(previewParts, PARTS_CATALOG, {
          timeSec: 0,
          seedBranches: false,
        }).solvedScene,
      };
    }

    if (groupDrag) {
      return {
        activeParts: parts,
        solvedScene: applyPreviewMatricesToSolvedScene(
          computedAssembly.solvedScene,
          groupDrag.previewMatrices,
          parts,
          PARTS_CATALOG,
        ),
      };
    }

    return { activeParts: parts, solvedScene: computedAssembly.solvedScene };
  }, [parts, computedAssembly, toolMode, jointDraft, jointAnimTime, groupDrag, submodels, activeSubmodelId]);

  const collisions = useMemo(() => {
    if (!interferenceEnabled || isPlaying) return [];
    return detectInterferences(activeParts, solvedScene, PARTS_CATALOG, submodels);
  }, [interferenceEnabled, isPlaying, activeParts, solvedScene, submodels]);

  const activeSubmodel = activeSubmodelId ? submodels[activeSubmodelId] ?? null : null;
  const activeMemberSet = useMemo(
    () => (activeSubmodel ? new Set(activeSubmodel.memberIds) : null),
    [activeSubmodel],
  );

  const { mergedSubmodels, hiddenByMergedIds } = useMemo(() => {
    const merged: (typeof submodels)[string][] = [];
    const hidden = new Set<string>();
    const ctx = {
      activeSubmodelId,
      toolMode,
      isPlaying,
      gravityEnabled,
      movingInstanceId,
      dragTarget,
    };
    for (const sm of Object.values(submodels)) {
      if (canRenderSubmodelMerged(sm, activeParts, PARTS_CATALOG, ctx)) {
        merged.push(sm);
        for (const id of sm.memberIds) hidden.add(id);
      }
    }
    return { mergedSubmodels: merged, hiddenByMergedIds: hidden };
  }, [
    submodels,
    activeParts,
    activeSubmodelId,
    toolMode,
    isPlaying,
    gravityEnabled,
    movingInstanceId,
    dragTarget,
  ]);

  const collidingIds = useMemo(() => {
    const set = new Set<string>();
    for (const pair of collisions) {
      set.add(pair.instanceIdA);
      set.add(pair.instanceIdB);
    }
    return set;
  }, [collisions]);

  const isMultiSelected = selectedInstanceIds.length > 1;
  const showMultiGizmo =
    isMultiSelected &&
    !isPlaying &&
    toolMode === 'select' &&
    !movingInstanceId &&
    !groupDrag &&
    multiGizmoMode !== 'off';

  const selectedRootPart =
    !isMultiSelected &&
    !isPlaying &&
    showTransformGizmo &&
    toolMode === 'select' &&
    !movingInstanceId &&
    selectedInstanceId &&
    activeParts[selectedInstanceId] &&
    !activeParts[selectedInstanceId].parentConnection &&
    !activeParts[selectedInstanceId].grounded
      ? activeParts[selectedInstanceId]
      : null;

  const dragLinePoints = useMemo(() => {
    if (!dragTarget) return null;
    const solved = solvedScene[dragTarget.instanceId];
    if (!solved) return null;
    const grabWorld = new THREE.Vector3(...dragTarget.localPoint).applyMatrix4(solved.worldMatrix);
    return {
      start: [grabWorld.x, grabWorld.y, grabWorld.z] as [number, number, number],
      end: dragTarget.targetWorldPosition,
    };
  }, [dragTarget, solvedScene]);

  const groupSnapRing = useMemo(() => {
    const st = groupDrag?.snapTarget;
    if (!st) return null;
    const zAxis = new THREE.Vector3(0, 0, 1);
    const axis = new THREE.Vector3(...st.snapAxis).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(zAxis, axis);
    return {
      position: st.snapPos,
      quaternion: [q.x, q.y, q.z, q.w] as [number, number, number, number],
    };
  }, [groupDrag]);

  return (
    <div
      className="relative flex-1 h-full bg-[#f4f4f6] select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Floating Restore Pills when Panels Are Collapsed + Quick Camera View Strip */}
      {!leftPanelOpen && (
        <button
          type="button"
          onClick={toggleLeftPanel}
          className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1 px-2.5 py-1 rounded-md bg-neutral-900/90 hover:bg-red-600 border border-neutral-800 text-white text-[11px] font-medium backdrop-blur-sm shadow-md cursor-pointer transition-colors"
        >
          <PanelLeft className="w-3.5 h-3.5 text-red-400" />
          <span>パーツ</span>
        </button>
      )}

      {!rightPanelOpen && (
        <button
          type="button"
          onClick={toggleRightPanel}
          className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1 px-2.5 py-1 rounded-md bg-neutral-900/90 hover:bg-red-600 border border-neutral-800 text-white text-[11px] font-medium backdrop-blur-sm shadow-md cursor-pointer transition-colors"
        >
          <PanelRight className="w-3.5 h-3.5 text-red-400" />
          <span>詳細</span>
        </button>
      )}

      {!motionBarOpen && (
        <button
          type="button"
          onClick={toggleMotionBar}
          className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 px-3 py-1 rounded-full bg-neutral-900/90 hover:bg-red-600 border border-neutral-800 text-white text-[11px] font-medium backdrop-blur-sm shadow-md cursor-pointer transition-colors"
        >
          <Play className="w-3 h-3 text-red-400" />
          <span>駆動バー</span>
        </button>
      )}

      <div className="absolute bottom-2.5 left-2.5 z-20 flex items-center gap-0.5 bg-neutral-900/90 backdrop-blur-sm p-0.5 rounded-md border border-neutral-800 shadow-md">
        <button
          type="button"
          onClick={() => setViewportNavMode((m) => (m === 'pan' ? 'select' : 'pan'))}
          title="パンモード (Option+左ドラッグ / 中ボタンドラッグでも画面移動可)"
          className={`p-1 rounded cursor-pointer transition-colors ${
            viewportNavMode === 'pan'
              ? 'bg-red-600 text-white'
              : 'text-neutral-200 hover:bg-neutral-800 hover:text-white'
          }`}
        >
          <Hand className="w-3.5 h-3.5" />
        </button>
        <div className="w-px h-3.5 bg-neutral-700 mx-0.5" />
        {(
          [
            { id: 'iso', label: 'Iso' },
            { id: 'front', label: '正面' },
            { id: 'top', label: '上面' },
            { id: 'right', label: '右' },
          ] as { id: CameraPreset; label: string }[]
        ).map((v) => (
          <button
            key={v.id}
            type="button"
            onClick={() => setCameraPreset(v.id)}
            className="px-1.5 py-0.5 text-[10px] rounded text-neutral-200 hover:bg-red-600 hover:text-white cursor-pointer transition-colors"
          >
            {v.label}
          </button>
        ))}
      </div>

      {interferenceEnabled && collisions.length > 0 && (
        <div className="absolute top-3 left-3 z-20 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-red-600 border border-red-700 text-white text-xs font-semibold shadow-md">
          <AlertTriangle className="w-4 h-4 text-white shrink-0" />
          <span>干渉検出: {collisions.length} 箇所</span>
        </div>
      )}

      {interferenceEnabled && groupDrag?.isBlockedByCollision && collisions.length === 0 && (
        <div className="absolute top-3 left-3 z-20 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-neutral-900 border border-neutral-800 text-amber-300 text-xs font-semibold shadow-md">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>接触のため移動を制限中</span>
        </div>
      )}

      {activeSubmodel && (
        <div className="absolute top-2.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-full bg-neutral-900/95 border border-red-500 text-white text-xs font-semibold shadow-lg backdrop-blur-sm">
          <Box className="w-3.5 h-3.5 text-red-400 shrink-0" />
          <span>
            サブモデル編集中: {activeSubmodel.name} ({activeSubmodel.memberIds.length}パーツ)
          </span>
          <button
            type="button"
            onClick={exitSubmodel}
            className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold cursor-pointer transition-colors"
          >
            <X className="w-3 h-3" />
            <span>戻る (Esc)</span>
          </button>
        </div>
      )}

      {marqueeRect && (
        <div
          className="pointer-events-none absolute z-30 border-2 border-dashed border-red-600 bg-red-500/10 rounded-xs"
          style={{
            left: marqueeRect.left,
            top: marqueeRect.top,
            width: marqueeRect.width,
            height: marqueeRect.height,
          }}
        />
      )}

      <Canvas
        shadows
        dpr={[1, 1.5]}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        camera={{ position: [55, 45, 125], fov: 38, near: 0.5, far: 4000 }}
        onPointerMissed={() => {
          closeContextMenu();
          if (justFinishedMarqueeRef.current) return;
          if (toolMode === 'select' && !movingInstanceId) {
            selectPart(null);
          }
        }}
      >
        <color attach="background" args={['#f4f4f6']} />
        <fog attach="fog" args={['#f4f4f6', 450, 1400]} />
        <ambientLight intensity={0.85} />
        <hemisphereLight args={['#ffffff', '#d4d4d8', 0.65]} />
        <directionalLight
          position={[85, 140, 95]}
          intensity={1.15}
          castShadow
          shadow-mapSize={[1024, 1024]}
          shadow-bias={-0.0004}
          shadow-camera-left={-180}
          shadow-camera-right={180}
          shadow-camera-top={180}
          shadow-camera-bottom={-180}
          shadow-camera-near={10}
          shadow-camera-far={500}
        />
        <directionalLight position={[-60, 40, -70]} intensity={0.45} />

        {showFloor && <StudioFloor />}

        <Grid
          position={[0, -24, 0]}
          args={[320, 320]}
          cellSize={8}
          cellThickness={0.55}
          cellColor="#d4d4d8"
          sectionSize={40}
          sectionThickness={1.1}
          sectionColor="#a1a1aa"
          fadeDistance={showFloor ? 480 : 280}
          fadeStrength={1}
          infiniteGrid={!showFloor}
        />

        <CameraPresetController controlsRef={controlsRef} />
        <CameraPanController
          controlsRef={controlsRef}
          lockCamera={lockCamera}
          unlockCamera={unlockCamera}
        />
        <MotionRunner
          onJointAnimTick={setJointAnimTime}
          controlsRef={controlsRef}
          activeCameraLocksRef={activeCameraLocksRef}
        />
        <MarqueeSelectionController
          partsGroupRef={partsGroupRef}
          onMarqueeChange={setMarqueeRect}
          justFinishedMarqueeRef={justFinishedMarqueeRef}
          panMode={viewportNavMode === 'pan'}
        />

        <group ref={partsGroupRef}>
          {mergedSubmodels.map((sm) => {
            const isSubSelected = sm.memberIds.some((id) =>
              selectedInstanceIds.includes(id),
            );
            const isSubColliding = sm.memberIds.some((id) => collidingIds.has(id));
            const isDimmed =
              activeMemberSet !== null && !sm.memberIds.some((id) => activeMemberSet.has(id));
            return (
              <SubmodelMesh
                key={`sm_${sm.id}`}
                submodel={sm}
                parts={activeParts}
                solvedScene={solvedScene}
                isSelected={isSubSelected}
                isColliding={isSubColliding}
                showEdges={showEdges}
                dimmed={isDimmed}
              />
            );
          })}
          {Object.values(activeParts).map((part) => {
            if (hiddenByMergedIds.has(part.instanceId)) return null;
            const solved = solvedScene[part.instanceId];
            if (!solved) return null;
            const isDimmed =
              activeMemberSet !== null && !activeMemberSet.has(part.instanceId);
            return (
              <PartMesh
                key={part.instanceId}
                part={part}
                solved={solved}
                isColliding={collidingIds.has(part.instanceId)}
                dimmed={isDimmed}
              />
            );
          })}
        </group>

        {selectedRootPart && (
          <RootGizmo
            part={selectedRootPart}
            lockCamera={lockCamera}
            unlockCamera={unlockCamera}
          />
        )}

        {showMultiGizmo && (
          <MultiSelectionGizmo
            selectedIds={selectedInstanceIds}
            mode={multiGizmoMode === 'rotate' ? 'rotate' : 'translate'}
            lockCamera={lockCamera}
            unlockCamera={unlockCamera}
            parts={activeParts}
            solvedScene={solvedScene}
          />
        )}

        {selectedInstanceIds.length === 2 && !isPlaying && toolMode === 'select' && !movingInstanceId && (
          <TwoPartJointMarkers
            idA={selectedInstanceIds[0]}
            idB={selectedInstanceIds[1]}
            parts={activeParts}
            solvedScene={solvedScene}
          />
        )}

        {dragLinePoints && (
          <group>
            <mesh position={dragLinePoints.end}>
              <sphereGeometry args={[1.6, 14, 14]} />
              <meshBasicMaterial color="#dc2626" transparent opacity={0.9} depthTest={false} />
            </mesh>
            <Line
              points={[dragLinePoints.start, dragLinePoints.end]}
              color="#dc2626"
              lineWidth={1.8}
              dashed
              dashSize={2}
              gapSize={1.5}
            />
          </group>
        )}

        <GhostPartMesh solvedScene={solvedScene} />

        {groupSnapRing && (
          <mesh position={groupSnapRing.position} quaternion={groupSnapRing.quaternion}>
            <torusGeometry args={[3.4, 0.45, 12, 32]} />
            <meshBasicMaterial color="#dc2626" transparent opacity={0.9} depthTest={false} />
          </mesh>
        )}

        <OrbitControls
          ref={controlsRef}
          makeDefault
          enableDamping
          dampingFactor={0.08}
          enablePan
          screenSpacePanning
          panSpeed={1.0}
          rotateSpeed={0.8}
          zoomSpeed={1.1}
          mouseButtons={orbitMouseButtons}
        />

        <GizmoHelper alignment="bottom-right" margin={[72, 72]}>
          <GizmoViewport
            axisColors={['#dc2626', '#16a34a', '#2563eb']}
            labelColor="#111827"
          />
        </GizmoHelper>
      </Canvas>
    </div>
  );
}
