import { useMemo, useState } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { Edges } from '@react-three/drei';
import * as THREE from 'three';
import { PARTS_CATALOG } from '../catalog/partsCatalog';
import { areConnectorsCompatible } from '../solver/mateSolver';
import { useCadStore } from '../store/useCadStore';
import type { ConnectorDef, PlacedPart, SolvedPart } from '../types/cad';
import { getPartGeometry } from './partGeometries';

interface PartMeshProps {
  part: PlacedPart;
  solved: SolvedPart;
  isColliding?: boolean;
}

const zAxis = new THREE.Vector3(0, 0, 1);

function computeConnectorOrientation(
  dir: [number, number, number],
): [number, number, number, number] {
  const v = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(zAxis, v);
  return [q.x, q.y, q.z, q.w];
}

export function PartMesh({ part, solved, isColliding = false }: PartMeshProps) {
  const [hoveredPart, setHoveredPart] = useState(false);
  const [hoveredConnectorId, setHoveredConnectorId] = useState<string | null>(null);

  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const movingInstanceId = useCadStore((s) => s.movingInstanceId);
  const toolMode = useCadStore((s) => s.toolMode);
  const activePartTypeId = useCadStore((s) => s.activePartTypeId);
  const mateFirstSelection = useCadStore((s) => s.mateFirstSelection);
  const jointDraft = useCadStore((s) => s.jointDraft);
  const showEdges = useCadStore((s) => s.showEdges);

  const selectPart = useCadStore((s) => s.selectPart);
  const startMovingPart = useCadStore((s) => s.startMovingPart);
  const openContextMenu = useCadStore((s) => s.openContextMenu);
  const closeContextMenu = useCadStore((s) => s.closeContextMenu);
  const attachPartToConnector = useCadStore((s) => s.attachPartToConnector);
  const selectConnectorForMate = useCadStore((s) => s.selectConnectorForMate);
  const selectConnectorForJoint = useCadStore((s) => s.selectConnectorForJoint);

  const def = PARTS_CATALOG[part.partTypeId];
  const activeDef = PARTS_CATALOG[activePartTypeId];
  const geometry = useMemo(() => getPartGeometry(part.partTypeId), [part.partTypeId]);
  const isSelected = selectedInstanceId === part.instanceId;
  const isBeingMoved = movingInstanceId === part.instanceId;

  const visibleConnectors = useMemo(() => {
    if (!def || isBeingMoved) return [];
    if (toolMode === 'place' && activeDef) {
      return def.connectors.filter((c) =>
        activeDef.connectors.some((ac) => areConnectorsCompatible(c.type, ac.type)),
      );
    }
    if (toolMode === 'mate') {
      return def.connectors.filter(
        (c) =>
          c.type === 'PIN_HOLE' ||
          c.type === 'AXLE_HOLE' ||
          c.type === 'SLIDER_CARRIAGE',
      );
    }
    if (toolMode === 'joint') {
      return def.connectors.filter((c) => c.type !== 'GEAR');
    }
    if (toolMode === 'select' && isSelected) {
      return def.connectors;
    }
    return [];
  }, [toolMode, activeDef, def, isSelected, isBeingMoved]);

  if (!def) return null;

  const handleMeshPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (toolMode !== 'select' || movingInstanceId) return;

    if (e.button === 0) {
      e.stopPropagation();
      closeContextMenu();
      selectPart(part.instanceId);

      const startX = e.clientX;
      const startY = e.clientY;

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };

      const onMove = (ev: PointerEvent) => {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) >= 5) {
          cleanup();
          startMovingPart(part.instanceId, 'drag');
        }
      };

      const onUp = () => {
        cleanup();
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    if (e.button === 2) {
      e.stopPropagation();
      const startX = e.clientX;
      const startY = e.clientY;

      const onUp = (ev: PointerEvent) => {
        if (ev.button !== 2) return;
        window.removeEventListener('pointerup', onUp);
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) {
          openContextMenu(ev.clientX, ev.clientY, part.instanceId);
        }
      };

      window.addEventListener('pointerup', onUp);
    }
  };

  const handleMeshClick = (e: ThreeEvent<MouseEvent>) => {
    if (toolMode !== 'select' || movingInstanceId) return;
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
      ? '#38bdf8'
      : hoveredPart
        ? '#94a3b8'
        : '#000000';
  const emissiveIntensity = isColliding
    ? 0.55
    : isSelected
      ? 0.22
      : hoveredPart
        ? 0.1
        : 0;

  return (
    <group
      position={solved.worldTransform.position}
      quaternion={solved.worldTransform.quaternion}
    >
      <mesh
        geometry={geometry}
        onPointerDown={handleMeshPointerDown}
        onClick={handleMeshClick}
        onDoubleClick={handleDoubleClick}
        onPointerOver={(e) => {
          if (movingInstanceId) return;
          e.stopPropagation();
          setHoveredPart(true);
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          setHoveredPart(false);
        }}
      >
        <meshLambertMaterial
          color={isColliding ? '#f87171' : part.color}
          transparent={isBeingMoved}
          opacity={isBeingMoved ? 0.2 : 1}
          emissive={emissiveColor}
          emissiveIntensity={emissiveIntensity}
        />
        {showEdges && !isBeingMoved && (
          <Edges
            threshold={28}
            color={isColliding ? '#fecaca' : isSelected ? '#7dd3fc' : '#0f172a'}
          />
        )}
      </mesh>

      {/* Active Motor Driver Indicator Ring */}
      {part.driver?.enabled && !isBeingMoved && (
        <mesh position={[0, 0, 4.3]}>
          <ringGeometry args={[2.5, 3.2, 24]} />
          <meshBasicMaterial color="#10b981" side={2} transparent opacity={0.85} />
        </mesh>
      )}

      {/* Connector & Joint Origin Markers */}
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

        const markerColor = isJoint1
          ? '#a855f7'
          : isJoint2 || isMateFirst
            ? '#22c55e'
            : toolMode === 'joint'
              ? isHovered
                ? '#c084fc'
                : '#8b5cf6'
              : toolMode === 'mate'
                ? isHovered
                  ? '#4ade80'
                  : '#f59e0b'
                : toolMode === 'place'
                  ? isHovered
                    ? '#38bdf8'
                    : '#0ea5e9'
                  : '#cbd5e1';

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
