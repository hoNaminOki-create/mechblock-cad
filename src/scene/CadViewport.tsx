import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  GizmoHelper,
  GizmoViewport,
  Grid,
  OrbitControls,
  TransformControls,
} from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { AlertTriangle } from 'lucide-react';
import { PARTS_CATALOG } from '../catalog/partsCatalog';
import { detectInterferences } from '../solver/interferenceSolver';
import {
  solveClosedLoopWithAncestors,
  solveSliderCrank,
} from '../solver/mateSolver';
import { solveMotionFrame } from '../solver/motionSolver';
import {
  getRootInstanceId,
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
  const isPlaying = useCadStore((s) => s.isPlaying);
  const advanceMotion = useCadStore((s) => s.advanceMotion);
  const toolMode = useCadStore((s) => s.toolMode);
  const isJointAnimating = useCadStore((s) => s.jointDraft.isPreviewAnimating);

  useFrame((state, delta) => {
    if (isPlaying) {
      advanceMotion(delta);
    }
    if (toolMode === 'joint' && isJointAnimating) {
      onJointAnimTick(state.clock.elapsedTime);
    }
  });

  return null;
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
  const motionTimeSec = useCadStore((s) => s.motionTimeSec);
  const selectPart = useCadStore((s) => s.selectPart);
  const closeContextMenu = useCadStore((s) => s.closeContextMenu);
  const toolMode = useCadStore((s) => s.toolMode);
  const movingInstanceId = useCadStore((s) => s.movingInstanceId);
  const interferenceEnabled = useCadStore((s) => s.interferenceEnabled);
  const showTransformGizmo = useCadStore((s) => s.showTransformGizmo);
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
      const comp1 = parts[jointDraft.component1.instanceId];
      const root1 = getRootInstanceId(parts, jointDraft.component1.instanceId);
      const root2 = getRootInstanceId(parts, jointDraft.component2.instanceId);

      if (root1 === root2 && jointDraft.mode === 'add' && comp1.parentConnection) {
        const previewParts: Record<string, PlacedPart> = {};
        for (const [id, p] of Object.entries(parts)) {
          previewParts[id] = {
            ...p,
            parentConnection: p.parentConnection ? { ...p.parentConnection } : null,
          };
        }

        const comp2 = previewParts[jointDraft.component2.instanceId];
        const isFirstSlider =
          PARTS_CATALOG[
            previewParts[comp1.parentConnection.parentInstanceId]?.partTypeId ?? ''
          ]?.connectors.find((c) => c.id === comp1.parentConnection?.parentConnectorId)
            ?.type === 'SLIDER_RAIL';
        const isSecondSlider =
          PARTS_CATALOG[
            previewParts[comp2.parentConnection?.parentInstanceId ?? '']?.partTypeId ?? ''
          ]?.connectors.find((c) => c.id === comp2.parentConnection?.parentConnectorId)
            ?.type === 'SLIDER_RAIL';

        if (jointDraft.jointType === 'slider' || isFirstSlider || isSecondSlider) {
          const rodRef = isFirstSlider ? jointDraft.component2 : jointDraft.component1;
          const pistonRef = isFirstSlider ? jointDraft.component1 : jointDraft.component2;
          const res = solveSliderCrank(previewParts, PARTS_CATALOG, rodRef, pistonRef, 0);
          if (res.ok) {
            previewParts[res.rodInstanceId].parentConnection!.angleOffset = res.rodAngleOffset;
            previewParts[res.pistonInstanceId].parentConnection!.slideOffset = res.pistonSlideOffset;
          }
        } else {
          const res = solveClosedLoopWithAncestors(
            previewParts,
            PARTS_CATALOG,
            jointDraft.component1,
            jointDraft.component2,
            0,
          );
          if (res.ok) {
            for (const u of res.updates) {
              if (previewParts[u.instanceId]?.parentConnection) {
                previewParts[u.instanceId].parentConnection!.angleOffset = u.angleOffset;
              }
            }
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

      const basePreview =
        root1 !== root2 && comp1.parentConnection
          ? rerootSubtreeAt(parts, PARTS_CATALOG, jointDraft.component1.instanceId)
          : { ...parts };

      const previewParts: Record<string, PlacedPart> = {
        ...basePreview,
        [jointDraft.component1.instanceId]: {
          ...basePreview[jointDraft.component1.instanceId],
          rootTransform: undefined,
          parentConnection: {
            parentInstanceId: jointDraft.component2.instanceId,
            parentConnectorId: jointDraft.component2.connectorId,
            myConnectorId: jointDraft.component1.connectorId,
            jointType: jointDraft.jointType,
            angleOffset: ((jointDraft.angleOffsetDeg + animAngleDeg) * Math.PI) / 180,
            slideOffset: jointDraft.slideOffsetMm + animSlideMm,
            flipped: jointDraft.flipped,
          },
        },
      };
      return {
        activeParts: previewParts,
        solvedScene: solveSceneGraph(previewParts, PARTS_CATALOG),
      };
    }

    const frame = solveMotionFrame(parts, PARTS_CATALOG, motionTimeSec);
    return { activeParts: parts, solvedScene: frame.solvedScene };
  }, [parts, motionTimeSec, toolMode, jointDraft, jointAnimTime]);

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
    !activeParts[selectedInstanceId].parentConnection
      ? activeParts[selectedInstanceId]
      : null;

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
        camera={{ position: [55, 45, 125], fov: 38, near: 0.5, far: 4000 }}
        onPointerMissed={() => {
          closeContextMenu();
          if (toolMode === 'select' && !movingInstanceId) {
            selectPart(null);
          }
        }}
      >
        <color attach="background" args={['#0f172a']} />
        <ambientLight intensity={0.85} />
        <hemisphereLight args={['#f1f5f9', '#334155', 0.45]} />
        <directionalLight position={[80, 120, 90]} intensity={0.9} />
        <directionalLight position={[-60, -40, -70]} intensity={0.4} />

        <Grid
          position={[0, -24, 0]}
          args={[320, 320]}
          cellSize={8}
          cellThickness={0.5}
          cellColor="#1e293b"
          sectionSize={40}
          sectionThickness={1}
          sectionColor="#334155"
          fadeDistance={280}
          fadeStrength={1}
          infiniteGrid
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

        <GhostPartMesh solvedScene={solvedScene} />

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
