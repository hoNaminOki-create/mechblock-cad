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
import { AlertTriangle } from 'lucide-react';
import { PARTS_CATALOG } from '../catalog/partsCatalog';
import {
  analyzeJointConnection,
  applyDeltaToExtraRoots,
  applyPreviewMatricesToSolvedScene,
  snapGroupToConnector,
} from '../engine/groupTransform';
import { solveMultiJoint } from '../engine/kinematicsSolver';
import { detectInterferences } from '../solver/interferenceSolver';
import {
  rerootSubtreeAt,
  solveSceneGraph,
} from '../solver/sceneGraph';
import { useCadStore } from '../store/useCadStore';
import type { CameraPreset, PlacedPart } from '../types/cad';
import { GhostPartMesh } from './GhostPartMesh';
import { PartMesh } from './PartMesh';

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
}: {
  onJointAnimTick: (t: number) => void;
}) {
  const toolMode = useCadStore((s) => s.toolMode);
  const isJointAnimating = useCadStore((s) => s.jointDraft.isPreviewAnimating);

  useFrame((state, delta) => {
    const store = useCadStore.getState();
    if (store.isPlaying) {
      store.advanceMotion(delta);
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
      {/* Infinite-feel matte studio stage floor */}
      <mesh
        position={[0, -24.12, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
        raycast={() => null}
      >
        <planeGeometry args={[1800, 1800]} />
        <meshStandardMaterial color="#131d2e" roughness={0.92} metalness={0.05} />
      </mesh>

      {/* BrickLink Studio-style build mat */}
      <mesh
        position={[0, -24.06, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
        raycast={() => null}
      >
        <planeGeometry args={[320, 320]} />
        <meshStandardMaterial color="#1b283f" roughness={0.84} metalness={0.08} />
      </mesh>

      <Line points={borderPoints} color="#334155" lineWidth={1.2} />
    </group>
  );
}

function RootGizmo({
  part,
  controlsRef,
}: {
  part: PlacedPart;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
}) {
  const anchorRef = useRef<THREE.Group>(null!);
  const isDraggingRef = useRef(false);
  const updateRootTransform = useCadStore((s) => s.updateRootTransform);

  const pos = part.rootTransform?.position ?? [0, 0, 0];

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
          if (controlsRef.current) controlsRef.current.enabled = false;
        }}
        onMouseUp={() => {
          isDraggingRef.current = false;
          if (controlsRef.current) controlsRef.current.enabled = true;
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

export function CadViewport() {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);

  const parts = useCadStore((s) => s.parts);
  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const computedAssembly = useCadStore((s) => s.computedAssembly);
  const dragTarget = useCadStore((s) => s.dragTarget);
  const groupDrag = useCadStore((s) => s.groupDrag);
  const selectPart = useCadStore((s) => s.selectPart);
  const closeContextMenu = useCadStore((s) => s.closeContextMenu);
  const toolMode = useCadStore((s) => s.toolMode);
  const movingInstanceId = useCadStore((s) => s.movingInstanceId);
  const interferenceEnabled = useCadStore((s) => s.interferenceEnabled);
  const showTransformGizmo = useCadStore((s) => s.showTransformGizmo);
  const showFloor = useCadStore((s) => s.showFloor);
  const jointDraft = useCadStore((s) => s.jointDraft);

  const [jointAnimTime, setJointAnimTime] = useState(0);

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
        const moves = res.ok ? res.moves : res.closestMoves ?? [];
        for (const mv of moves) {
          const p = previewParts[mv.instanceId];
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
          activeParts: previewParts,
          solvedScene: solveSceneGraph(previewParts, PARTS_CATALOG),
        };
      }

      let animAngleDeg = 0;
      let animSlideMm = 0;
      if (jointDraft.isPreviewAnimating) {
        if (jointDraft.jointType === 'revolute') {
          animAngleDeg = (jointAnimTime * 90) % 360;
        } else if (jointDraft.jointType === 'slider') {
          animSlideMm = Math.sin(jointAnimTime * 3) * 16;
        } else if (jointDraft.jointType === 'cylindrical') {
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
      const movingGroupIds =
        analysis.movingSide === 2 ? analysis.group2 : analysis.group1;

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
          jointType: jointDraft.jointType,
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
        solvedScene: solveSceneGraph(previewParts, PARTS_CATALOG),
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
  }, [parts, computedAssembly, toolMode, jointDraft, jointAnimTime, groupDrag]);

  const collisions = useMemo(() => {
    if (!interferenceEnabled) return [];
    return detectInterferences(activeParts, solvedScene, PARTS_CATALOG);
  }, [interferenceEnabled, activeParts, solvedScene]);

  const collidingIds = useMemo(() => {
    const set = new Set<string>();
    for (const pair of collisions) {
      set.add(pair.instanceIdA);
      set.add(pair.instanceIdB);
    }
    return set;
  }, [collisions]);

  const selectedRootPart =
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
      className="relative flex-1 h-full bg-slate-950 select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {interferenceEnabled && collisions.length > 0 && (
        <div className="absolute top-3 left-3 z-20 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/50 text-rose-200 text-xs font-medium backdrop-blur-sm">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>干渉検出: {collisions.length} 箇所</span>
        </div>
      )}

      <Canvas
        shadows
        camera={{ position: [55, 45, 125], fov: 38, near: 0.5, far: 4000 }}
        onPointerMissed={() => {
          closeContextMenu();
          if (toolMode === 'select' && !movingInstanceId) {
            selectPart(null);
          }
        }}
      >
        <color attach="background" args={['#0f172a']} />
        <fog attach="fog" args={['#0f172a', 340, 1100]} />
        <ambientLight intensity={0.75} />
        <hemisphereLight args={['#f1f5f9', '#1e293b', 0.45]} />
        <directionalLight
          position={[85, 140, 95]}
          intensity={1.05}
          castShadow
          shadow-mapSize={[2048, 2048]}
          shadow-bias={-0.0004}
          shadow-camera-left={-180}
          shadow-camera-right={180}
          shadow-camera-top={180}
          shadow-camera-bottom={-180}
          shadow-camera-near={10}
          shadow-camera-far={500}
        />
        <directionalLight position={[-60, -40, -70]} intensity={0.35} />

        {showFloor && <StudioFloor />}

        <Grid
          position={[0, -24, 0]}
          args={[320, 320]}
          cellSize={8}
          cellThickness={0.55}
          cellColor="#26354d"
          sectionSize={40}
          sectionThickness={1.1}
          sectionColor="#475569"
          fadeDistance={showFloor ? 480 : 280}
          fadeStrength={1}
          infiniteGrid={!showFloor}
        />

        <CameraPresetController controlsRef={controlsRef} />
        <MotionRunner onJointAnimTick={setJointAnimTime} />

        <group>
          {Object.values(activeParts).map((part) => {
            const solved = solvedScene[part.instanceId];
            if (!solved) return null;
            return (
              <PartMesh
                key={part.instanceId}
                part={part}
                solved={solved}
                isColliding={collidingIds.has(part.instanceId)}
              />
            );
          })}
        </group>

        {selectedRootPart && (
          <RootGizmo part={selectedRootPart} controlsRef={controlsRef} />
        )}

        {dragLinePoints && (
          <group>
            <mesh position={dragLinePoints.end}>
              <sphereGeometry args={[1.6, 14, 14]} />
              <meshBasicMaterial color="#38bdf8" transparent opacity={0.85} depthTest={false} />
            </mesh>
            <Line
              points={[dragLinePoints.start, dragLinePoints.end]}
              color="#38bdf8"
              lineWidth={1.5}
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
            <meshBasicMaterial color="#22d3ee" transparent opacity={0.9} depthTest={false} />
          </mesh>
        )}

        <OrbitControls
          ref={controlsRef}
          makeDefault
          enableDamping
          dampingFactor={0.08}
          mouseButtons={{
            LEFT: -1 as THREE.MOUSE,
            MIDDLE: THREE.MOUSE.PAN,
            RIGHT: THREE.MOUSE.ROTATE,
          }}
        />

        <GizmoHelper alignment="bottom-right" margin={[72, 72]}>
          <GizmoViewport
            axisColors={['#ef4444', '#22c55e', '#3b82f6']}
            labelColor="#f8fafc"
          />
        </GizmoHelper>
      </Canvas>
    </div>
  );
}
