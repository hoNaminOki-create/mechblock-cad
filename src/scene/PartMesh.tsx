import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import {
  COLOR_BY_HEX,
  getEdgeColorForPartColor,
  isMotorPart,
  isRubberPart,
  PARTS_CATALOG,
} from '../catalog/partsCatalog';
import { buildJointOriginMatrix } from '../engine/kinematicsSolver';
import {
  areConnectorsCompatible,
  areJointConnectorsCompatible,
} from '../solver/mateSolver';
import {
  collectOccupiedConnectorKeys,
  getMovingGroupIdsForMoveTool,
  useCadStore,
} from '../store/useCadStore';
import type { ConnectorDef, PartDefinition, PlacedPart, SolvedPart } from '../types/cad';
import { liveMotionBridge, partGroupRegistry } from './liveMotionBridge';
import { getPartAccentMeshes, getPartEdgesGeometry, getPartGeometry } from './partGeometries';

interface PartMeshProps {
  part: PlacedPart;
  solved: SolvedPart;
  isColliding?: boolean;
  dimmed?: boolean;
}

const zAxis = new THREE.Vector3(0, 0, 1);
const NOOP_RAYCAST = () => null;

const ORIGIN_SPHERE_GEOM = new THREE.SphereGeometry(0.85, 10, 10);
const Z_SHAFT_GEOM = new THREE.CylinderGeometry(0.32, 0.32, 6.0, 8);
Z_SHAFT_GEOM.rotateX(Math.PI / 2);
Z_SHAFT_GEOM.translate(0, 0, 3.0);
const Z_CONE_GEOM = new THREE.ConeGeometry(0.95, 2.4, 10);
Z_CONE_GEOM.rotateX(Math.PI / 2);
Z_CONE_GEOM.translate(0, 0, 7.2);
const X_TICK_GEOM = new THREE.CylinderGeometry(0.16, 0.16, 3.0, 6);
X_TICK_GEOM.rotateZ(-Math.PI / 2);
X_TICK_GEOM.translate(1.5, 0, 0);
const Y_TICK_GEOM = new THREE.CylinderGeometry(0.16, 0.16, 3.0, 6);
Y_TICK_GEOM.translate(0, 1.5, 0);

const ORIGIN_MAT = new THREE.MeshBasicMaterial({ color: '#facc15', depthTest: false });
const Z_ARROW_MAT = new THREE.MeshBasicMaterial({ color: '#38bdf8', depthTest: false });
const X_TICK_MAT = new THREE.MeshBasicMaterial({ color: '#ef4444', depthTest: false });
const Y_TICK_MAT = new THREE.MeshBasicMaterial({ color: '#22c55e', depthTest: false });

const DRIVE_ARC_GEOM = new THREE.TorusGeometry(4.6, 0.42, 10, 28, Math.PI * 1.45);
const DRIVE_CONE_GEOM = new THREE.ConeGeometry(1.05, 2.3, 10);

function getActiveDriveIndicatorTransform(
  part: PlacedPart,
  def: PartDefinition | undefined,
  parts: Record<string, PlacedPart>,
): {
  position: [number, number, number];
  quaternion: [number, number, number, number];
  direction: 1 | -1;
} | null {
  if (!def) return null;
  if (isMotorPart(def)) {
    for (const child of Object.values(parts)) {
      if (child.parentConnection?.parentInstanceId !== part.instanceId) continue;
      const pConn = def.connectors.find((c) => c.id === child.parentConnection!.parentConnectorId);
      if (pConn?.motorOutput && (child.driver?.enabled || part.driver?.enabled)) {
        const pose = getConnectorOriginPose(pConn);
        return {
          ...pose,
          direction: (child.driver?.enabled ? child.driver.direction : part.driver?.direction) ?? 1,
        };
      }
    }
    if (part.driver?.enabled) {
      const outConn = def.connectors.find((c) => c.motorOutput);
      if (outConn) {
        return {
          ...getConnectorOriginPose(outConn),
          direction: part.driver.direction ?? 1,
        };
      }
    }
    return null;
  }

  if (!part.driver?.enabled) return null;
  const conn =
    (part.parentConnection
      ? def.connectors.find((c) => c.id === part.parentConnection?.myConnectorId)
      : undefined) ??
    def.connectors.find((c) => c.type === 'AXLE' || c.type === 'PIN' || c.type === 'AXLE_HOLE' || c.type === 'PIN_HOLE') ??
    def.connectors[0];
  if (!conn) return null;
  const pose = getConnectorOriginPose(conn);
  return {
    ...pose,
    direction: part.driver.direction ?? 1,
  };
}

function computeConnectorOrientation(
  dir: [number, number, number],
): [number, number, number, number] {
  const v = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(zAxis, v);
  return [q.x, q.y, q.z, q.w];
}

function getConnectorOriginPose(conn: ConnectorDef): {
  position: [number, number, number];
  quaternion: [number, number, number, number];
} {
  const mat = buildJointOriginMatrix(conn);
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  mat.decompose(pos, quat, scale);
  quat.normalize();
  return {
    position: [pos.x, pos.y, pos.z],
    quaternion: [quat.x, quat.y, quat.z, quat.w],
  };
}

const MotorRotorMesh = memo(function MotorRotorMesh({
  part,
  def,
  accent,
  isBeingMoved,
  isColliding,
  emissiveColor,
  emissiveIntensity,
}: {
  part: PlacedPart;
  def: PartDefinition;
  accent: ReturnType<typeof getPartAccentMeshes>[number];
  isBeingMoved: boolean;
  isColliding: boolean;
  emissiveColor: string;
  emissiveIntensity: number;
}) {
  const grpRef = useRef<THREE.Group | null>(null);
  const axisRef = useRef(new THREE.Vector3());
  useFrame(() => {
    const grp = grpRef.current;
    if (!grp || !accent.rotorAxis) return;
    const state = useCadStore.getState();
    const liveActive =
      liveMotionBridge.active &&
      liveMotionBridge.computedAssembly !== null &&
      liveMotionBridge.sourcePartsRef === state.parts;
    const effectiveTimeSec = liveActive ? liveMotionBridge.timeSec : state.motionTimeSec;
    const effectiveAssembly = liveActive ? liveMotionBridge.computedAssembly! : state.computedAssembly;
    let angleRad = state.motorManualAnglesRad[part.instanceId] ?? 0;
    if (part.driver?.enabled && part.driver.rpm !== 0) {
      const dir = part.driver.direction ?? 1;
      angleRad += effectiveTimeSec * ((part.driver.rpm * Math.PI * 2) / 60) * dir;
    } else {
      for (const child of Object.values(state.parts)) {
        if (child.parentConnection?.parentInstanceId !== part.instanceId) continue;
        const pConn = def.connectors.find((c) => c.id === child.parentConnection!.parentConnectorId);
        if (pConn?.motorOutput && child.driver?.enabled) {
          angleRad = effectiveAssembly.activeAnglesRad[child.instanceId] ?? angleRad;
          break;
        }
      }
    }
    axisRef.current.set(accent.rotorAxis[0], accent.rotorAxis[1], accent.rotorAxis[2]).normalize();
    grp.quaternion.setFromAxisAngle(axisRef.current, angleRad);
  });

  const origin = accent.rotorOrigin ?? [0, 0, 0];
  return (
    <group position={origin}>
      <group ref={grpRef}>
        <mesh
          geometry={accent.geometry}
          position={[-origin[0], -origin[1], -origin[2]]}
          castShadow={!isBeingMoved}
          receiveShadow
          raycast={() => null}
        >
          <meshStandardMaterial
            color={isColliding ? '#f87171' : accent.color}
            roughness={accent.roughness ?? 0.45}
            metalness={accent.metalness ?? 0.05}
            transparent={isBeingMoved}
            opacity={isBeingMoved ? 0.2 : 1}
            emissive={emissiveColor}
            emissiveIntensity={emissiveIntensity * 0.6}
          />
        </mesh>
      </group>
    </group>
  );
});

function PartMeshInner({ part, solved, isColliding = false, dimmed = false }: PartMeshProps) {
  const { camera, gl, raycaster } = useThree();
  const groupRef = useRef<THREE.Group | null>(null);
  const [hoveredPart, setHoveredPart] = useState(false);
  const [hoveredConnectorId, setHoveredConnectorId] = useState<string | null>(null);

  useEffect(() => {
    const grp = groupRef.current;
    if (!grp) return;
    partGroupRegistry.set(part.instanceId, grp);
    return () => {
      if (partGroupRegistry.get(part.instanceId) === grp) {
        partGroupRegistry.delete(part.instanceId);
      }
    };
  }, [part.instanceId]);

  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const selectedInstanceIds = useCadStore((s) => s.selectedInstanceIds);
  const movingInstanceId = useCadStore((s) => s.movingInstanceId);
  const parts = useCadStore((s) => s.parts);
  const toolMode = useCadStore((s) => s.toolMode);
  const activePartTypeId = useCadStore((s) => s.activePartTypeId);
  const mateFirstSelection = useCadStore((s) => s.mateFirstSelection);
  const jointDraft = useCadStore((s) => s.jointDraft);
  const showEdges = useCadStore((s) => s.showEdges);
  const showJointOrigins = useCadStore((s) => s.showJointOrigins);
  const submodels = useCadStore((s) => s.submodels);
  const activeSubmodelId = useCadStore((s) => s.activeSubmodelId);

  const selectPart = useCadStore((s) => s.selectPart);
  const selectSubmodel = useCadStore((s) => s.selectSubmodel);
  const togglePartSelection = useCadStore((s) => s.togglePartSelection);
  const startMovingPart = useCadStore((s) => s.startMovingPart);
  const startKinematicDrag = useCadStore((s) => s.startKinematicDrag);
  const updateKinematicDragTarget = useCadStore((s) => s.updateKinematicDragTarget);
  const endKinematicDrag = useCadStore((s) => s.endKinematicDrag);
  const startGroupDrag = useCadStore((s) => s.startGroupDrag);
  const updateGroupDrag = useCadStore((s) => s.updateGroupDrag);
  const endGroupDrag = useCadStore((s) => s.endGroupDrag);
  const openContextMenu = useCadStore((s) => s.openContextMenu);
  const closeContextMenu = useCadStore((s) => s.closeContextMenu);
  const attachPartToConnector = useCadStore((s) => s.attachPartToConnector);
  const selectConnectorForMate = useCadStore((s) => s.selectConnectorForMate);
  const selectConnectorForJoint = useCadStore((s) => s.selectConnectorForJoint);

  const def = PARTS_CATALOG[part.partTypeId];
  const isRubber = isRubberPart(def);
  const isPlaying = useCadStore((s) => s.isPlaying);
  const displayColor =
    isRubber && part.color.toUpperCase() === '#1B2A34' ? '#20252a' : part.color;
  const activeDef = PARTS_CATALOG[activePartTypeId];
  const geometry = useMemo(() => getPartGeometry(part.partTypeId), [part.partTypeId]);
  const accentMeshes = useMemo(() => getPartAccentMeshes(part.partTypeId), [part.partTypeId]);
  const isSelected =
    selectedInstanceId === part.instanceId ||
    selectedInstanceIds.includes(part.instanceId);
  const effectiveSolved =
    (liveMotionBridge.active &&
      liveMotionBridge.sourcePartsRef === parts &&
      liveMotionBridge.computedAssembly?.solvedScene[part.instanceId]) ||
    solved;

  useEffect(() => {
    if (toolMode !== 'select' || movingInstanceId) return;
    if (hoveredPart) {
      gl.domElement.style.cursor = 'grab';
    } else if (gl.domElement.style.cursor === 'grab') {
      gl.domElement.style.cursor = 'auto';
    }
    return () => {
      if (gl.domElement.style.cursor === 'grab') {
        gl.domElement.style.cursor = 'auto';
      }
    };
  }, [hoveredPart, toolMode, movingInstanceId, gl]);
  const isBeingMoved = useMemo(() => {
    if (!movingInstanceId) return false;
    if (movingInstanceId === part.instanceId) return true;
    const solvedScene = useCadStore.getState().computedAssembly.solvedScene;
    const { movingGroupIds } = getMovingGroupIdsForMoveTool(
      parts,
      movingInstanceId,
      solvedScene,
      submodels,
      activeSubmodelId,
    );
    return movingGroupIds.has(part.instanceId);
  }, [movingInstanceId, part.instanceId, parts, submodels, activeSubmodelId]);
  const isGhost = isBeingMoved || dimmed;
  const driveIndicator = useMemo(
    () => (isGhost ? null : getActiveDriveIndicatorTransform(part, def, parts)),
    [part, def, parts, isGhost],
  );

  const visibleConnectors = useMemo(() => {
    if (!def || isGhost || isPlaying) return [];
    if (toolMode === 'place' && activeDef) {
      return def.connectors.filter((c) =>
        activeDef.connectors.some((ac) => areConnectorsCompatible(c.type, ac.type)),
      );
    }
    if (toolMode === 'mate') {
      if (mateFirstSelection) {
        const firstPart = parts[mateFirstSelection.instanceId];
        const firstDef = firstPart ? PARTS_CATALOG[firstPart.partTypeId] : undefined;
        const firstConn = firstDef?.connectors.find(
          (c) => c.id === mateFirstSelection.connectorId,
        );
        if (firstConn) {
          if (part.instanceId === mateFirstSelection.instanceId) {
            return def.connectors.filter((c) => c.id === firstConn.id);
          }
          return def.connectors.filter(
            (c) =>
              c.type !== 'GEAR' &&
              areJointConnectorsCompatible(firstConn.type, c.type),
          );
        }
      }
      return def.connectors.filter(
        (c) =>
          c.type === 'PIN_HOLE' ||
          c.type === 'AXLE_HOLE' ||
          c.type === 'PIN' ||
          c.type === 'AXLE' ||
          c.type === 'SLIDER_CARRIAGE',
      );
    }
    if (toolMode === 'joint') {
      if (jointDraft.component1 && jointDraft.component2) {
        return def.connectors.filter(
          (c) =>
            (part.instanceId === jointDraft.component1?.instanceId &&
              c.id === jointDraft.component1?.connectorId) ||
            (part.instanceId === jointDraft.component2?.instanceId &&
              c.id === jointDraft.component2?.connectorId),
        );
      }
      if (jointDraft.component1) {
        const comp1Part = parts[jointDraft.component1.instanceId];
        const comp1Def = comp1Part ? PARTS_CATALOG[comp1Part.partTypeId] : undefined;
        const comp1Conn = comp1Def?.connectors.find(
          (c) => c.id === jointDraft.component1?.connectorId,
        );
        if (comp1Conn) {
          if (part.instanceId === jointDraft.component1.instanceId) {
            return def.connectors.filter((c) => c.id === comp1Conn.id);
          }
          if (activeSubmodelId === null) {
            const comp1Sm = Object.values(submodels).find((sm) =>
              sm.memberIds.includes(jointDraft.component1!.instanceId),
            );
            if (comp1Sm && comp1Sm.memberIds.includes(part.instanceId)) {
              return [];
            }
          }
          return def.connectors.filter(
            (c) =>
              c.type !== 'GEAR' &&
              areJointConnectorsCompatible(comp1Conn.type, c.type),
          );
        }
      }
      // If a multi-part group / submodel is selected, show all exposed (unoccupied) connectors on it
      if (selectedInstanceIds.length > 1) {
        if (selectedInstanceIds.includes(part.instanceId)) {
          if (hoveredPart) {
            return def.connectors.filter((c) => c.type !== 'GEAR');
          }
          const occupied = collectOccupiedConnectorKeys(parts);
          return def.connectors.filter(
            (c) => c.type !== 'GEAR' && !occupied.has(`${part.instanceId}::${c.id}`),
          );
        }
        return hoveredPart ? def.connectors.filter((c) => c.type !== 'GEAR') : [];
      }
      // Show joint captures only on the selected part (or hovered part if nothing selected) first
      if (selectedInstanceId) {
        return part.instanceId === selectedInstanceId
          ? def.connectors.filter((c) => c.type !== 'GEAR')
          : [];
      }
      return hoveredPart ? def.connectors.filter((c) => c.type !== 'GEAR') : [];
    }
    if (toolMode === 'select' && isSelected) {
      return def.connectors;
    }
    return [];
  }, [
    toolMode,
    activeDef,
    def,
    isSelected,
    isGhost,
    isPlaying,
    selectedInstanceId,
    selectedInstanceIds,
    hoveredPart,
    jointDraft.component1,
    jointDraft.component2,
    mateFirstSelection,
    parts,
    part.instanceId,
    submodels,
    activeSubmodelId,
  ]);

  const edgesGeometry = useMemo(
    () =>
      showEdges && !isGhost
        ? getPartEdgesGeometry(part.partTypeId, isRubber ? 50 : 42)
        : null,
    [part.partTypeId, isRubber, showEdges, isGhost],
  );

  if (!def) return null;

  const handleMeshPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (toolMode === 'joint' && !jointDraft.component1 && e.button === 0 && !e.altKey && !e.nativeEvent.altKey) {
      e.stopPropagation();
      if (activeSubmodelId === null) {
        const sm = Object.values(submodels).find((s) => s.memberIds.includes(part.instanceId));
        if (sm) {
          selectSubmodel(sm.id);
          return;
        }
      }
      selectPart(part.instanceId);
      return;
    }
    if (toolMode !== 'select' || movingInstanceId) return;

    if (e.button === 0) {
      // Allow Alt/Option+Left drag to pass through for camera panning
      if (e.altKey || e.nativeEvent.altKey) return;
      e.stopPropagation();
      closeContextMenu();
      if (e.ctrlKey || e.metaKey) {
        togglePartSelection(part.instanceId);
        return;
      }
      const alreadyMultiSelected =
        selectedInstanceIds.length > 1 &&
        selectedInstanceIds.includes(part.instanceId);
      if (!alreadyMultiSelected) {
        selectPart(part.instanceId);
      }

      const startX = e.clientX;
      const startY = e.clientY;
      const hitWorld = e.point.clone();
      const invWorld = effectiveSolved.worldMatrix.clone().invert();
      const localGrab = hitWorld.clone().applyMatrix4(invWorld);

      const camDir = new THREE.Vector3();
      camera.getWorldDirection(camDir);
      const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, hitWorld);
      const ndc = new THREE.Vector2();
      const hitPoint = new THREE.Vector3();
      let dragKind: 'none' | 'kinematic' | 'group' = 'none';

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        gl.domElement.style.cursor = hoveredPart ? 'grab' : 'auto';
      };

      const onMove = (ev: PointerEvent) => {
        if (dragKind === 'none') {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
          gl.domElement.style.cursor = 'grabbing';
          if (part.grounded) {
            cleanup();
            startKinematicDrag(
              part.instanceId,
              [localGrab.x, localGrab.y, localGrab.z],
              [hitWorld.x, hitWorld.y, hitWorld.z],
            );
            return;
          }
          if (startGroupDrag(part.instanceId)) {
            dragKind = 'group';
          } else {
            dragKind = 'kinematic';
            startKinematicDrag(
              part.instanceId,
              [localGrab.x, localGrab.y, localGrab.z],
              [hitWorld.x, hitWorld.y, hitWorld.z],
            );
          }
        }

        const rect = gl.domElement.getBoundingClientRect();
        ndc.set(
          ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
          -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
        );
        raycaster.setFromCamera(ndc, camera);
        if (raycaster.ray.intersectPlane(dragPlane, hitPoint)) {
          const camDist = Math.max(40, camera.position.distanceTo(hitWorld));
          const maxDragDist = Math.max(200, camDist * 1.5);
          const dragDelta = hitPoint.clone().sub(hitWorld);
          if (dragDelta.length() > maxDragDist) {
            dragDelta.setLength(maxDragDist);
            hitPoint.copy(hitWorld).add(dragDelta);
          }
          if (dragKind === 'group') {
            updateGroupDrag(
              [
                hitPoint.x - hitWorld.x,
                hitPoint.y - hitWorld.y,
                hitPoint.z - hitWorld.z,
              ],
              { snapToGrid: !ev.altKey },
            );
          } else if (dragKind === 'kinematic') {
            updateKinematicDragTarget([hitPoint.x, hitPoint.y, hitPoint.z]);
          }
        }
      };

      const onUp = () => {
        cleanup();
        if (dragKind === 'group') {
          endGroupDrag();
        } else if (dragKind === 'kinematic') {
          endKinematicDrag();
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    if (e.button === 2) {
      // Do NOT stopPropagation so right-drag orbit works over parts
      const startX = e.clientX;
      const startY = e.clientY;

      const onUp = (ev: PointerEvent) => {
        if (ev.button !== 2) return;
        window.removeEventListener('pointerup', onUp);
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5 && !ev.shiftKey) {
          openContextMenu(ev.clientX, ev.clientY, part.instanceId);
        }
      };

      window.addEventListener('pointerup', onUp);
    }
  };

  const handleMeshClick = (e: ThreeEvent<MouseEvent>) => {
    if (toolMode !== 'select' || movingInstanceId || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.stopPropagation();
    selectPart(part.instanceId);
  };

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    if (toolMode !== 'select' || movingInstanceId) return;
    e.stopPropagation();
    startMovingPart(part.instanceId, 'click');
  };

  const handleConnectorClick = (e: ThreeEvent<MouseEvent>, conn: ConnectorDef) => {
    e.stopPropagation();
    if (toolMode === 'place') {
      attachPartToConnector(part.instanceId, conn.id);
    } else if (toolMode === 'mate') {
      selectConnectorForMate({ instanceId: part.instanceId, connectorId: conn.id });
    } else if (toolMode === 'joint') {
      selectConnectorForJoint({ instanceId: part.instanceId, connectorId: conn.id });
    } else {
      selectPart(part.instanceId);
    }
  };

  const emissiveColor = isColliding
    ? '#ef4444'
    : isSelected
      ? '#dc2626'
      : hoveredPart
        ? '#52525b'
        : '#000000';
  const emissiveIntensity = isColliding
    ? 0.55
    : isSelected
      ? 0.18
      : hoveredPart
        ? 0.08
        : 0;

  return (
    <group
      ref={groupRef}
      position={effectiveSolved.worldTransform.position}
      quaternion={effectiveSolved.worldTransform.quaternion}
      userData={{ instanceId: part.instanceId, dimmed }}
    >
      <mesh
        geometry={geometry}
        castShadow={!isGhost}
        receiveShadow={!dimmed}
        raycast={dimmed ? NOOP_RAYCAST : THREE.Mesh.prototype.raycast}
        onPointerDown={dimmed ? undefined : handleMeshPointerDown}
        onClick={dimmed ? undefined : handleMeshClick}
        onDoubleClick={dimmed ? undefined : handleDoubleClick}
        onPointerOver={(e) => {
          if (movingInstanceId || dimmed) return;
          e.stopPropagation();
          setHoveredPart(true);
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          setHoveredPart(false);
        }}
      >
        {isRubber ? (
          <meshStandardMaterial
            color={isColliding ? '#f87171' : displayColor}
            roughness={0.94}
            metalness={0.02}
            transparent={isGhost}
            opacity={isGhost ? 0.2 : 1}
            depthWrite={!isGhost}
            emissive={emissiveColor}
            emissiveIntensity={dimmed ? 0 : emissiveIntensity}
          />
        ) : (() => {
          const colorOpt = COLOR_BY_HEX[part.color.toUpperCase()];
          const isTrans = Boolean(colorOpt?.transparent);
          const baseOpacity = colorOpt?.opacity ?? 1;
          if (isTrans && !isGhost) {
            return (
              <meshPhysicalMaterial
                color={isColliding ? '#f87171' : displayColor}
                transparent
                opacity={baseOpacity}
                roughness={0.08}
                metalness={0.0}
                clearcoat={0.9}
                clearcoatRoughness={0.06}
                ior={1.5}
                depthWrite
                emissive={isColliding ? '#f87171' : emissiveIntensity > 0 ? emissiveColor : displayColor}
                emissiveIntensity={emissiveIntensity > 0 ? emissiveIntensity : 0.08}
              />
            );
          }
          return (
            <meshStandardMaterial
              color={isColliding ? '#f87171' : displayColor}
              roughness={0.34}
              metalness={0.04}
              transparent={isGhost}
              opacity={isGhost ? 0.2 : baseOpacity}
              depthWrite={!isGhost}
              emissive={emissiveColor}
              emissiveIntensity={dimmed ? 0 : emissiveIntensity}
            />
          );
        })()}
        {edgesGeometry && (
          <lineSegments geometry={edgesGeometry} raycast={() => null}>
            <lineBasicMaterial
              color={
                isColliding
                  ? '#fecaca'
                  : isSelected
                    ? '#dc2626'
                    : getEdgeColorForPartColor(displayColor)
              }
            />
          </lineSegments>
        )}
      </mesh>

      {/* Multi-color Accent Sub-Meshes (authentic motor rotors, hubs, sensors) */}
      {accentMeshes.map((accent, idx) => {
        if (accent.isRotor) {
          return (
            <MotorRotorMesh
              key={`acc_r_${idx}`}
              part={part}
              def={def}
              accent={accent}
              isBeingMoved={isGhost}
              isColliding={isColliding}
              emissiveColor={emissiveColor}
              emissiveIntensity={emissiveIntensity}
            />
          );
        }
        return (
          <mesh
            key={`acc_${idx}`}
            geometry={accent.geometry}
            castShadow={!isGhost}
            receiveShadow={!dimmed}
            raycast={() => null}
          >
            <meshStandardMaterial
              color={isColliding ? '#f87171' : accent.color}
              roughness={accent.roughness ?? 0.55}
              metalness={accent.metalness ?? 0.04}
              transparent={isGhost}
              opacity={isGhost ? 0.2 : 1}
              depthWrite={!isGhost}
              emissive={emissiveColor}
              emissiveIntensity={dimmed ? 0 : emissiveIntensity * 0.5}
            />
          </mesh>
        );
      })}

      {/* Active Motor / Axis Rotation Direction Indicator */}
      {driveIndicator && (
        <group
          position={driveIndicator.position}
          quaternion={driveIndicator.quaternion}
        >
          <group
            position={[0, 0, def.category === 'axle' ? (def.lengthStuds * 8) / 2 + 1.2 : 4.6]}
            rotation={[0, driveIndicator.direction === -1 ? Math.PI : 0, 0]}
          >
            <mesh geometry={DRIVE_ARC_GEOM} renderOrder={12}>
              <meshBasicMaterial
                color={isPlaying ? '#dc2626' : '#171717'}
                transparent
                opacity={isPlaying ? 0.95 : 0.78}
                depthTest={false}
                side={THREE.DoubleSide}
              />
            </mesh>
            <mesh
              geometry={DRIVE_CONE_GEOM}
              position={[Math.cos(Math.PI * 1.45) * 4.6, Math.sin(Math.PI * 1.45) * 4.6, 0]}
              rotation={[0, 0, Math.PI * 1.45]}
              renderOrder={12}
            >
              <meshBasicMaterial
                color={isPlaying ? '#dc2626' : '#171717'}
                transparent
                opacity={isPlaying ? 0.95 : 0.78}
                depthTest={false}
                side={THREE.DoubleSide}
              />
            </mesh>
          </group>
        </group>
      )}

      {/* Connector & Joint Origin Markers */}
      {showJointOrigins &&
        !isGhost &&
        def.connectors.map((conn) => {
          const pose = getConnectorOriginPose(conn);
          return (
            <group
              key={`jo_${conn.id}`}
              position={pose.position}
              quaternion={pose.quaternion}
            >
              <mesh geometry={ORIGIN_SPHERE_GEOM} material={ORIGIN_MAT} renderOrder={20} />
              <mesh geometry={Z_SHAFT_GEOM} material={Z_ARROW_MAT} renderOrder={20} />
              <mesh geometry={Z_CONE_GEOM} material={Z_ARROW_MAT} renderOrder={20} />
              <mesh geometry={X_TICK_GEOM} material={X_TICK_MAT} renderOrder={20} />
              <mesh geometry={Y_TICK_GEOM} material={Y_TICK_MAT} renderOrder={20} />
            </group>
          );
        })}

      {visibleConnectors.map((conn) => {
        const isMateFirst =
          mateFirstSelection?.instanceId === part.instanceId &&
          mateFirstSelection?.connectorId === conn.id;
        const isJoint1 =
          jointDraft.component1?.instanceId === part.instanceId &&
          jointDraft.component1?.connectorId === conn.id;
        const isJoint2 =
          jointDraft.component2?.instanceId === part.instanceId &&
          jointDraft.component2?.connectorId === conn.id;

        const isHovered = hoveredConnectorId === conn.id;
        const isPinned = isMateFirst || isJoint1 || isJoint2;

        const isJoint2Candidate =
          toolMode === 'joint' &&
          Boolean(jointDraft.component1) &&
          !jointDraft.component2 &&
          !isJoint1;

        const markerColor = isJoint1
          ? '#dc2626'
          : isJoint2 || isMateFirst
            ? '#16a34a'
            : toolMode === 'joint'
              ? isJoint2Candidate
                ? isHovered
                  ? '#22c55e'
                  : '#16a34a'
                : isHovered
                  ? '#ef4444'
                  : '#dc2626'
              : toolMode === 'mate'
                ? isHovered
                  ? '#16a34a'
                  : '#d97706'
                : toolMode === 'place'
                  ? isHovered
                    ? '#ef4444'
                    : '#dc2626'
                  : '#52525b';

        const ringQuat = computeConnectorOrientation(conn.localDirection);
        const radius = isPinned || isHovered ? 2.8 : 2.1;

        return (
          <group
            key={conn.id}
            position={conn.localPosition}
            quaternion={ringQuat}
          >
            <mesh
              onClick={(e) => handleConnectorClick(e, conn)}
              onPointerOver={(e) => {
                e.stopPropagation();
                setHoveredConnectorId(conn.id);
                document.body.style.cursor = 'pointer';
              }}
              onPointerOut={(e) => {
                e.stopPropagation();
                setHoveredConnectorId((prev) => (prev === conn.id ? null : prev));
                document.body.style.cursor = 'auto';
              }}
            >
              <sphereGeometry args={[2.6, 12, 12]} />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>

            <mesh>
              <torusGeometry args={[radius, isPinned || isHovered ? 0.42 : 0.28, 10, 24]} />
              <meshBasicMaterial
                color={markerColor}
                transparent
                opacity={isPinned || isHovered ? 0.98 : 0.72}
                depthTest={false}
              />
            </mesh>
            <mesh>
              <circleGeometry args={[isPinned ? 1.15 : 0.75, 16]} />
              <meshBasicMaterial
                color={markerColor}
                side={2}
                transparent
                opacity={isPinned || isHovered ? 0.9 : 0.45}
                depthTest={false}
              />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

export const PartMesh = memo(PartMeshInner);
