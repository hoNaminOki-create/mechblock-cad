import { memo, useEffect, useMemo, useRef } from 'react';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import {
  COLOR_BY_HEX,
  getEdgeColorForPartColor,
  isRubberPart,
  PARTS_CATALOG,
} from '../catalog/partsCatalog';
import { mergeNormalized } from './geometryUtils';
import { liveMotionBridge, partGroupRegistry } from './liveMotionBridge';
import {
  getPartAccentMeshes,
  getPartEdgesGeometry,
  getPartGeometry,
} from './partGeometries';
import { useCadStore } from '../store/useCadStore';
import type {
  PartDefinition,
  PlacedPart,
  SoftTargetConstraint,
  SolvedScene,
  SubmodelDefinition,
  ToolMode,
} from '../types/cad';

const NOOP_RAYCAST = () => null;

export interface SubmodelRenderContext {
  activeSubmodelId: string | null;
  toolMode: ToolMode;
  isPlaying: boolean;
  gravityEnabled?: boolean;
  movingInstanceId: string | null;
  dragTarget: SoftTargetConstraint | null;
}

/**
 * Determines whether a submodel can be safely rendered as a single merged SubmodelMesh.
 */
export function canRenderSubmodelMerged(
  submodel: SubmodelDefinition,
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  ctx: SubmodelRenderContext,
): boolean {
  if (submodel.collapsed === false) return false;
  if (ctx.activeSubmodelId === submodel.id) return false;
  if (ctx.toolMode !== 'select') return false;

  const validMemberIds = submodel.memberIds.filter((id) => Boolean(parts[id]));
  if (validMemberIds.length < 2) return false;
  if (!parts[submodel.rootInstanceId]) return false;

  const memberSet = new Set(validMemberIds);
  if (ctx.movingInstanceId && memberSet.has(ctx.movingInstanceId)) return false;
  if (ctx.dragTarget && memberSet.has(ctx.dragTarget.instanceId)) return false;

  if (ctx.isPlaying) {
    // Only merge during playback when the submodel behaves as a single rigid body
    for (const id of validMemberIds) {
      const part = parts[id];
      const accents = getPartAccentMeshes(part.partTypeId);
      if (accents.some((a) => a.isRotor)) return false;

      if (part.parentConnection && memberSet.has(part.parentConnection.parentInstanceId)) {
        const jt = part.parentConnection.jointType ?? 'revolute';
        if (jt !== 'rigid') {
          if (ctx.gravityEnabled && (jt === 'revolute' || jt === 'cylindrical')) return false;
          if (part.driver?.enabled) return false;
          if (part.secondaryConstraints.length > 0) return false;
          const def = catalog[part.partTypeId];
          if (def?.connectors.some((c) => c.type === 'GEAR')) return false;
        }
      }
      for (const sc of part.secondaryConstraints) {
        if (!memberSet.has(sc.targetInstanceId)) return false;
      }
    }
  }

  return true;
}

function addVertexColorAttribute(
  geom: THREE.BufferGeometry,
  colorHex: string,
): THREE.BufferGeometry {
  const g = geom.clone();
  const pos = g.attributes.position;
  const count = pos ? pos.count : 0;
  const c = new THREE.Color(colorHex);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

export interface SubmodelMergedGeometries {
  plasticGeom: THREE.BufferGeometry | null;
  rubberGeom: THREE.BufferGeometry | null;
  translucentBuckets: { color: string; opacity: number; geometry: THREE.BufferGeometry }[];
  edgesGeom: THREE.BufferGeometry | null;
  memberCount: number;
}

function mergeLineGeometries(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (geoms.length === 0) return null;
  let totalVerts = 0;
  for (const g of geoms) {
    totalVerts += g.attributes.position.count;
  }
  const positions = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (const g of geoms) {
    const posArr = g.attributes.position.array as Float32Array;
    const colArr = g.attributes.color.array as Float32Array;
    positions.set(posArr, offset);
    colors.set(colArr, offset);
    offset += posArr.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return out;
}

/**
 * Merges all member part meshes (and edges) of a submodel into rootInstanceId's local frame
 * for drastically fewer draw calls and faster rendering.
 */
export function buildSubmodelMergedGeometries(
  submodel: SubmodelDefinition,
  parts: Record<string, PlacedPart>,
  solvedScene: SolvedScene,
  showEdges: boolean,
): SubmodelMergedGeometries {
  const rootSolved = solvedScene[submodel.rootInstanceId];
  if (!rootSolved) {
    return { plasticGeom: null, rubberGeom: null, translucentBuckets: [], edgesGeom: null, memberCount: 0 };
  }

  const rootInv = rootSolved.worldMatrix.clone().invert();
  const relMat = new THREE.Matrix4();

  const plasticParts: THREE.BufferGeometry[] = [];
  const rubberParts: THREE.BufferGeometry[] = [];
  const translucentMap = new Map<string, { color: string; opacity: number; geoms: THREE.BufferGeometry[] }>();
  const edgeParts: THREE.BufferGeometry[] = [];

  let memberCount = 0;
  for (const id of submodel.memberIds) {
    const part = parts[id];
    const solved = solvedScene[id];
    const def = part ? PARTS_CATALOG[part.partTypeId] : undefined;
    if (!part || !solved || !def) continue;
    memberCount += 1;

    relMat.multiplyMatrices(rootInv, solved.worldMatrix);

    const isRubber = isRubberPart(def);
    const displayColor =
      isRubber && part.color.toUpperCase() === '#1B2A34' ? '#20252a' : part.color;
    const colorOpt = COLOR_BY_HEX[part.color.toUpperCase()];
    const isTrans = !isRubber && Boolean(colorOpt?.transparent);

    const baseGeom = getPartGeometry(part.partTypeId);
    const transformed = baseGeom.clone();
    transformed.applyMatrix4(relMat);

    if (isTrans) {
      const opacity = colorOpt?.opacity ?? 0.6;
      const key = `${displayColor.toUpperCase()}_${opacity}`;
      let bucket = translucentMap.get(key);
      if (!bucket) {
        bucket = { color: displayColor, opacity, geoms: [] };
        translucentMap.set(key, bucket);
      }
      bucket.geoms.push(transformed);
    } else {
      const colored = addVertexColorAttribute(transformed, displayColor);
      transformed.dispose();
      if (isRubber) {
        rubberParts.push(colored);
      } else {
        plasticParts.push(colored);
      }
    }

    // Include accent sub-meshes
    const accents = getPartAccentMeshes(part.partTypeId);
    for (const acc of accents) {
      const accTransformed = acc.geometry.clone();
      accTransformed.applyMatrix4(relMat);
      const accColored = addVertexColorAttribute(accTransformed, acc.color);
      accTransformed.dispose();
      plasticParts.push(accColored);
    }

    if (showEdges) {
      const srcEdge = getPartEdgesGeometry(part.partTypeId, isRubber ? 50 : 42);
      const edgeCopy = srcEdge.clone();
      edgeCopy.applyMatrix4(relMat);
      const coloredEdge = addVertexColorAttribute(
        edgeCopy,
        getEdgeColorForPartColor(displayColor),
      );
      edgeCopy.dispose();
      edgeParts.push(coloredEdge);
    }
  }

  const mergeWithColors = (list: THREE.BufferGeometry[]): THREE.BufferGeometry | null => {
    if (list.length === 0) return null;
    // Preserve color attribute by merging manually after ensuring non-indexed + normal + color
    let totalVerts = 0;
    const prepared: THREE.BufferGeometry[] = [];
    for (const src of list) {
      const g = src.index ? src.toNonIndexed() : src;
      if (g !== src) src.dispose();
      if (!g.attributes.normal) g.computeVertexNormals();
      totalVerts += g.attributes.position.count;
      prepared.push(g);
    }
    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);
    let offset = 0;
    for (const g of prepared) {
      const pArr = g.attributes.position.array as Float32Array;
      const nArr = g.attributes.normal.array as Float32Array;
      const cArr = g.attributes.color.array as Float32Array;
      positions.set(pArr, offset);
      normals.set(nArr, offset);
      colors.set(cArr, offset);
      offset += pArr.length;
      g.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    out.computeBoundingBox();
    out.computeBoundingSphere();
    return out;
  };

  const plasticGeom = mergeWithColors(plasticParts);
  const rubberGeom = mergeWithColors(rubberParts);
  const translucentBuckets = Array.from(translucentMap.values()).map((b) => {
    const geometry = mergeNormalized(b.geoms);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return {
      color: b.color,
      opacity: b.opacity,
      geometry,
    };
  });
  const edgesGeom = mergeLineGeometries(edgeParts);

  return { plasticGeom, rubberGeom, translucentBuckets, edgesGeom, memberCount };
}

interface SubmodelMeshProps {
  submodel: SubmodelDefinition;
  parts: Record<string, PlacedPart>;
  solvedScene: SolvedScene;
  isSelected: boolean;
  isColliding?: boolean;
  showEdges: boolean;
  dimmed?: boolean;
}

function SubmodelMeshInner({
  submodel,
  parts,
  solvedScene,
  isSelected,
  isColliding = false,
  showEdges,
  dimmed = false,
}: SubmodelMeshProps) {
  const { camera, gl, raycaster } = useThree();
  const groupRef = useRef<THREE.Group | null>(null);
  const selectSubmodel = useCadStore((s) => s.selectSubmodel);
  const enterSubmodel = useCadStore((s) => s.enterSubmodel);
  const openContextMenu = useCadStore((s) => s.openContextMenu);
  const closeContextMenu = useCadStore((s) => s.closeContextMenu);
  const startGroupDrag = useCadStore((s) => s.startGroupDrag);
  const updateGroupDrag = useCadStore((s) => s.updateGroupDrag);
  const endGroupDrag = useCadStore((s) => s.endGroupDrag);

  useEffect(() => {
    const grp = groupRef.current;
    if (!grp) return;
    partGroupRegistry.set(submodel.rootInstanceId, grp);
    return () => {
      if (partGroupRegistry.get(submodel.rootInstanceId) === grp) {
        partGroupRegistry.delete(submodel.rootInstanceId);
      }
    };
  }, [submodel.rootInstanceId]);

  const poseKey = useMemo(() => {
    const rootSolved = solvedScene[submodel.rootInstanceId];
    if (!rootSolved) return '';
    const rootInv = rootSolved.worldMatrix.clone().invert();
    const rel = new THREE.Matrix4();
    return submodel.memberIds
      .map((id) => {
        const p = parts[id];
        const s = solvedScene[id];
        if (!p || !s) return '';
        rel.multiplyMatrices(rootInv, s.worldMatrix);
        const e = rel.elements;
        return `${id}:${p.partTypeId}:${p.color}:${e[0].toFixed(2)},${e[5].toFixed(2)},${e[10].toFixed(2)},${e[12].toFixed(2)},${e[13].toFixed(2)},${e[14].toFixed(2)}`;
      })
      .join('|');
  }, [submodel.memberIds, submodel.rootInstanceId, parts, solvedScene]);

  const merged = useMemo(
    () => buildSubmodelMergedGeometries(submodel, parts, solvedScene, showEdges && !dimmed),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [poseKey, showEdges, dimmed],
  );

  useEffect(() => {
    return () => {
      merged.plasticGeom?.dispose();
      merged.rubberGeom?.dispose();
      merged.edgesGeom?.dispose();
      for (const b of merged.translucentBuckets) b.geometry.dispose();
    };
  }, [merged]);

  const rootSolved =
    (liveMotionBridge.active &&
      liveMotionBridge.sourcePartsRef === parts &&
      liveMotionBridge.computedAssembly?.solvedScene[submodel.rootInstanceId]) ||
    solvedScene[submodel.rootInstanceId];

  if (!rootSolved || merged.memberCount === 0) return null;

  const emissiveColor = isColliding ? '#ef4444' : isSelected ? '#dc2626' : '#000000';
  const emissiveIntensity = dimmed ? 0 : isColliding ? 0.5 : isSelected ? 0.16 : 0;

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (dimmed) return;
    if (e.button === 0) {
      if (e.altKey || e.nativeEvent.altKey) return;
      e.stopPropagation();
      closeContextMenu();
      if (e.ctrlKey || e.metaKey || e.shiftKey) {
        const cur = useCadStore.getState();
        const curSet = new Set(cur.selectedInstanceIds);
        const allSelected = submodel.memberIds.every((id) => curSet.has(id));
        if (allSelected && !e.shiftKey) {
          for (const id of submodel.memberIds) curSet.delete(id);
        } else {
          for (const id of submodel.memberIds) curSet.add(id);
        }
        cur.setSelectedParts(Array.from(curSet));
        return;
      }
      selectSubmodel(submodel.id);

      const startX = e.clientX;
      const startY = e.clientY;
      const hitWorld = e.point.clone();
      const camDir = new THREE.Vector3();
      camera.getWorldDirection(camDir);
      const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, hitWorld);
      const ndc = new THREE.Vector2();
      const hitPoint = new THREE.Vector3();
      let dragging = false;

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };

      const onMove = (ev: PointerEvent) => {
        if (!dragging) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
          if (!startGroupDrag(submodel.rootInstanceId)) {
            cleanup();
            return;
          }
          dragging = true;
        }
        const rect = gl.domElement.getBoundingClientRect();
        ndc.set(
          ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
          -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
        );
        raycaster.setFromCamera(ndc, camera);
        if (raycaster.ray.intersectPlane(dragPlane, hitPoint)) {
          updateGroupDrag(
            [
              hitPoint.x - hitWorld.x,
              hitPoint.y - hitWorld.y,
              hitPoint.z - hitWorld.z,
            ],
            { snapToGrid: !ev.altKey },
          );
        }
      };

      const onUp = () => {
        cleanup();
        if (dragging) endGroupDrag();
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    if (e.button === 2) {
      const startX = e.clientX;
      const startY = e.clientY;
      const onUp = (ev: PointerEvent) => {
        if (ev.button !== 2) return;
        window.removeEventListener('pointerup', onUp);
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5 && !ev.shiftKey) {
          openContextMenu(ev.clientX, ev.clientY, submodel.rootInstanceId);
        }
      };
      window.addEventListener('pointerup', onUp);
    }
  };

  return (
    <group
      ref={groupRef}
      position={rootSolved.worldTransform.position}
      quaternion={rootSolved.worldTransform.quaternion}
      userData={{ instanceId: submodel.rootInstanceId, submodelId: submodel.id, dimmed }}
    >
      {merged.plasticGeom && (
        <mesh
          geometry={merged.plasticGeom}
          castShadow={!dimmed}
          receiveShadow={!dimmed}
          raycast={dimmed ? NOOP_RAYCAST : THREE.Mesh.prototype.raycast}
          onPointerDown={handlePointerDown}
          onClick={(e) => {
            if (dimmed || e.ctrlKey || e.metaKey || e.shiftKey) return;
            e.stopPropagation();
            selectSubmodel(submodel.id);
          }}
          onDoubleClick={(e) => {
            if (dimmed) return;
            e.stopPropagation();
            enterSubmodel(submodel.id);
          }}
        >
          <meshStandardMaterial
            vertexColors
            roughness={0.34}
            metalness={0.04}
            transparent={dimmed}
            opacity={dimmed ? 0.22 : 1}
            depthWrite={!dimmed}
            emissive={emissiveColor}
            emissiveIntensity={emissiveIntensity}
          />
        </mesh>
      )}
      {merged.rubberGeom && (
        <mesh
          geometry={merged.rubberGeom}
          castShadow={!dimmed}
          receiveShadow={!dimmed}
          raycast={dimmed ? NOOP_RAYCAST : THREE.Mesh.prototype.raycast}
          onPointerDown={handlePointerDown}
          onClick={(e) => {
            if (dimmed || e.ctrlKey || e.metaKey || e.shiftKey) return;
            e.stopPropagation();
            selectSubmodel(submodel.id);
          }}
          onDoubleClick={(e) => {
            if (dimmed) return;
            e.stopPropagation();
            enterSubmodel(submodel.id);
          }}
        >
          <meshStandardMaterial
            vertexColors
            roughness={0.94}
            metalness={0.02}
            transparent={dimmed}
            opacity={dimmed ? 0.22 : 1}
            depthWrite={!dimmed}
            emissive={emissiveColor}
            emissiveIntensity={emissiveIntensity}
          />
        </mesh>
      )}
      {merged.translucentBuckets.map((b, idx) => (
        <mesh
          key={`sm_tr_${idx}`}
          geometry={b.geometry}
          castShadow={!dimmed}
          receiveShadow={!dimmed}
          raycast={dimmed ? NOOP_RAYCAST : THREE.Mesh.prototype.raycast}
          onPointerDown={handlePointerDown}
          onClick={(e) => {
            if (dimmed || e.ctrlKey || e.metaKey || e.shiftKey) return;
            e.stopPropagation();
            selectSubmodel(submodel.id);
          }}
          onDoubleClick={(e) => {
            if (dimmed) return;
            e.stopPropagation();
            enterSubmodel(submodel.id);
          }}
        >
          <meshPhysicalMaterial
            color={isColliding ? '#f87171' : b.color}
            transparent
            opacity={dimmed ? Math.min(0.18, b.opacity * 0.4) : b.opacity}
            roughness={0.08}
            metalness={0.0}
            clearcoat={0.9}
            clearcoatRoughness={0.06}
            ior={1.5}
            depthWrite={!dimmed}
            emissive={emissiveIntensity > 0 ? emissiveColor : b.color}
            emissiveIntensity={emissiveIntensity > 0 ? emissiveIntensity : dimmed ? 0 : 0.08}
          />
        </mesh>
      ))}
      {merged.edgesGeom && !dimmed && (
        <lineSegments geometry={merged.edgesGeom} raycast={() => null}>
          <lineBasicMaterial
            color={isColliding ? '#fecaca' : isSelected ? '#dc2626' : '#ffffff'}
            vertexColors={!isColliding && !isSelected}
          />
        </lineSegments>
      )}
    </group>
  );
}

export const SubmodelMesh = memo(SubmodelMeshInner);
