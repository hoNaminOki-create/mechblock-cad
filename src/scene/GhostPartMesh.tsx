import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { PARTS_CATALOG } from '../catalog/partsCatalog';
import {
  buildGearNodeInfo,
  collectGearNodes,
  computeGearPhaseDeltaRad,
  evaluateGearPairMesh,
  findParallelGearMeshSnap,
  getGearConnectorSpec,
} from '../engine/gearMesh';
import { computeConnectorSnapDelta } from '../engine/groupTransform';
import { buildJointOriginMatrix } from '../engine/kinematicsSolver';
import {
  computeFlushPinSlideOffset,
  findCollisionFreeConnectorOffset,
  findCollisionFreeRootPosition,
} from '../solver/interferenceSolver';
import { areJointConnectorsCompatible } from '../solver/mateSolver';
import { solveSceneGraph } from '../solver/sceneGraph';
import {
  collectOccupiedConnectorKeys,
  getMovingGroupIdsForMoveTool,
  pickCompatibleConnector,
  useCadStore,
} from '../store/useCadStore';
import type { PlacedPart, SolvedScene } from '../types/cad';
import { dragPlacementBridge } from './dragPlacementBridge';
import { getPartGeometry } from './partGeometries';

interface GhostPartMeshProps {
  solvedScene: SolvedScene;
}

type SnapTarget =
  | {
      kind: 'connector';
      parentInstanceId: string;
      parentConnectorId: string;
      myConnectorId: string;
      slideOffset: number;
      flipped: boolean;
      hasCollision: boolean;
      snapPos: [number, number, number];
      snapQuat: [number, number, number, number];
      worldPos: [number, number, number];
      worldQuat: [number, number, number, number];
    }
  | {
      kind: 'free';
      hasCollision: boolean;
      worldPos: [number, number, number];
      worldQuat: [number, number, number, number];
      isGearMeshSnap?: boolean;
    };

const SNAP_RAY_RADIUS_MM = 7.5;
const tmpVec = new THREE.Vector3();
const tmpHit = new THREE.Vector3();
const tmpAxis = new THREE.Vector3();
const tmpNdc = new THREE.Vector2();
const tmpCamDir = new THREE.Vector3();
const tmpAnchor = new THREE.Vector3();
const tmpPlaneNormal = new THREE.Vector3();
const tmpWorkplane = new THREE.Plane();
const zAxis = new THREE.Vector3(0, 0, 1);
const tmpMat = new THREE.Matrix4();
const tmpPos = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpScale = new THREE.Vector3();

/**
 * Computes a camera-adaptive dominant-axis placement plane anchored at the active/selected part
 * or scene centroid, preventing grazing-angle intersections from shooting parts deep into space.
 */
function buildAdaptiveWorkplane(
  camera: THREE.Camera,
  parts: Record<string, PlacedPart>,
  solvedScene: SolvedScene,
  anchorInstanceId: string | null,
  slideOffset: number,
): { plane: THREE.Plane; normal: THREE.Vector3; anchor: THREE.Vector3; dominantAxis: 'x' | 'y' | 'z' } {
  camera.getWorldDirection(tmpCamDir);
  const ax = Math.abs(tmpCamDir.x);
  const ay = Math.abs(tmpCamDir.y);
  const az = Math.abs(tmpCamDir.z);

  let dominantAxis: 'x' | 'y' | 'z' = 'z';
  if (ax >= ay && ax >= az) {
    dominantAxis = 'x';
    tmpPlaneNormal.set(tmpCamDir.x > 0 ? -1 : 1, 0, 0);
  } else if (ay >= ax && ay >= az) {
    dominantAxis = 'y';
    tmpPlaneNormal.set(0, tmpCamDir.y > 0 ? -1 : 1, 0);
  } else {
    dominantAxis = 'z';
    tmpPlaneNormal.set(0, 0, tmpCamDir.z > 0 ? -1 : 1);
  }

  tmpAnchor.set(0, 0, 0);
  if (anchorInstanceId && solvedScene[anchorInstanceId]) {
    const p = solvedScene[anchorInstanceId].worldTransform.position;
    tmpAnchor.set(p[0], p[1], p[2]);
  } else {
    const partIds = Object.keys(parts);
    if (partIds.length > 0) {
      let count = 0;
      for (const id of partIds) {
        const s = solvedScene[id];
        if (!s) continue;
        tmpAnchor.x += s.worldTransform.position[0];
        tmpAnchor.y += s.worldTransform.position[1];
        tmpAnchor.z += s.worldTransform.position[2];
        count++;
      }
      if (count > 0) tmpAnchor.divideScalar(count);
    }
  }

  const shiftedAnchor = tmpAnchor.clone().addScaledVector(tmpPlaneNormal, slideOffset);
  tmpWorkplane.setFromNormalAndCoplanarPoint(tmpPlaneNormal, shiftedAnchor);
  return {
    plane: tmpWorkplane,
    normal: tmpPlaneNormal.clone(),
    anchor: tmpAnchor.clone(),
    dominantAxis,
  };
}

function clampAndSnapOnPlane(
  hit: THREE.Vector3,
  anchor: THREE.Vector3,
  camera: THREE.Camera,
  dominantAxis: 'x' | 'y' | 'z',
  slideOffset: number,
  showFloor: boolean,
): [number, number, number] {
  const camDist = Math.max(40, camera.position.distanceTo(anchor));
  const maxRadius = Math.max(160, camDist * 1.35);
  const offset = hit.clone().sub(anchor);
  const len = offset.length();
  const clamped = len > maxRadius ? anchor.clone().addScaledVector(offset, maxRadius / len) : hit.clone();

  let x = clamped.x;
  let y = clamped.y;
  let z = clamped.z;

  if (dominantAxis === 'x') {
    y = Math.round(y / 4) * 4;
    z = Math.round(z / 4) * 4;
    x = Math.round((anchor.x + (slideOffset !== 0 ? clamped.x - anchor.x : 0)) / 4) * 4;
  } else if (dominantAxis === 'y') {
    x = Math.round(x / 4) * 4;
    z = Math.round(z / 4) * 4;
    y = Math.round((anchor.y + (slideOffset !== 0 ? clamped.y - anchor.y : 0)) / 4) * 4;
  } else {
    x = Math.round(x / 4) * 4;
    y = Math.round(y / 4) * 4;
    z = Math.round((anchor.z + (slideOffset !== 0 ? clamped.z - anchor.z : 0)) / 4) * 4;
  }

  if (showFloor && y < -24) {
    y = -24;
  }
  return [x, y, z];
}

function applyMatrixToGroup(group: THREE.Group, mat: THREE.Matrix4): void {
  mat.decompose(tmpPos, tmpQuat, tmpScale);
  tmpQuat.normalize();
  group.position.copy(tmpPos);
  group.quaternion.copy(tmpQuat);
  group.visible = true;
}

export function GhostPartMesh({ solvedScene }: GhostPartMeshProps) {
  const { gl, camera, raycaster, pointer } = useThree();

  const toolMode = useCadStore((s) => s.toolMode);
  const placeMode = useCadStore((s) => s.placeMode);
  const movingInstanceId = useCadStore((s) => s.movingInstanceId);
  const moveMode = useCadStore((s) => s.moveMode);
  const parts = useCadStore((s) => s.parts);
  const activePartTypeId = useCadStore((s) => s.activePartTypeId);
  const activeColor = useCadStore((s) => s.activeColor);
  const interferenceEnabled = useCadStore((s) => s.interferenceEnabled);
  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const showFloor = useCadStore((s) => s.showFloor);
  const placeConnectorIndex = useCadStore((s) => s.placeConnectorIndex);
  const placeAngleOffset = useCadStore((s) => s.placeAngleOffset);
  const placeSlideOffset = useCadStore((s) => s.placeSlideOffset);
  const placeFlipped = useCadStore((s) => s.placeFlipped);
  const placeOrientationQuat = useCadStore((s) => s.placeOrientationQuat);

  const isActive = toolMode === 'place' || movingInstanceId !== null;
  const ghostPartTypeId = movingInstanceId
    ? parts[movingInstanceId]?.partTypeId ?? activePartTypeId
    : activePartTypeId;
  const ghostColor = movingInstanceId
    ? parts[movingInstanceId]?.color ?? activeColor
    : activeColor;

  const geometry = useMemo(() => getPartGeometry(ghostPartTypeId), [ghostPartTypeId]);

  const ghostGroupRef = useRef<THREE.Group>(null);
  const ghostMatRef = useRef<THREE.MeshLambertMaterial>(null);
  const memberGroupRefs = useRef<Record<string, THREE.Group | null>>({});
  const memberMatRefs = useRef<Record<string, THREE.MeshLambertMaterial | null>>({});
  const snapRingRef = useRef<THREE.Mesh>(null);
  const snapRingMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const snapTargetRef = useRef<SnapTarget | null>(null);
  const pointerDownPos = useRef<{ x: number; y: number; button: number } | null>(null);
  const cursorNdcRef = useRef<{ x: number; y: number; inside: boolean; hasMoved: boolean }>({
    x: 0,
    y: 0,
    inside: false,
    hasMoved: false,
  });

  const connOffsetCacheRef = useRef<{
    key: string;
    result: { slideOffset: number; flipped: boolean; hasCollision: boolean };
  } | null>(null);
  const rootPosCacheRef = useRef<{
    key: string;
    result: { position: [number, number, number]; hasCollision: boolean };
  } | null>(null);
  const frameEvalKeyRef = useRef<string>('');
  const evaluateAtCursorRef = useRef<() => SnapTarget | null>(() => null);

  const excludedIds = useMemo(() => {
    if (!movingInstanceId) return new Set<string>();
    return getMovingGroupIdsForMoveTool(parts, movingInstanceId, solvedScene).movingGroupIds;
  }, [movingInstanceId, parts, solvedScene]);

  const movingGroupMembers = useMemo(() => {
    if (!movingInstanceId) return [];
    const list: {
      instanceId: string;
      color: string;
      geometry: THREE.BufferGeometry;
    }[] = [];
    for (const id of excludedIds) {
      const p = parts[id];
      if (!p) continue;
      list.push({
        instanceId: id,
        color: p.color,
        geometry: getPartGeometry(p.partTypeId),
      });
    }
    return list;
  }, [movingInstanceId, excludedIds, parts]);

  const initialWorldMatrices = useMemo(() => {
    const map = new Map<string, THREE.Matrix4>();
    if (!movingInstanceId) return map;
    for (const id of excludedIds) {
      const m = solvedScene[id]?.worldMatrix;
      if (m) map.set(id, m.clone());
    }
    return map;
  }, [movingInstanceId, excludedIds, solvedScene]);

  const nonExcludedParts = useMemo(() => {
    if (excludedIds.size === 0) return parts;
    const filtered: Record<string, PlacedPart> = {};
    for (const [id, p] of Object.entries(parts)) {
      if (!excludedIds.has(id)) filtered[id] = p;
    }
    return filtered;
  }, [parts, excludedIds]);

  const occupiedKeys = useMemo(
    () => collectOccupiedConnectorKeys(parts, excludedIds),
    [parts, excludedIds],
  );

  const movingSelfOccupied = useMemo(() => {
    const set = new Set<string>();
    if (!movingInstanceId) return set;
    const prefix = `${movingInstanceId}::`;
    for (const k of occupiedKeys) {
      if (k.startsWith(prefix)) {
        set.add(k.slice(prefix.length));
      }
    }
    return set;
  }, [movingInstanceId, occupiedKeys]);

  // Reset per-snap caches when scene or placement params change
  useEffect(() => {
    connOffsetCacheRef.current = null;
    rootPosCacheRef.current = null;
  }, [nonExcludedParts, ghostPartTypeId, interferenceEnabled, placeAngleOffset, placeSlideOffset, placeFlipped]);

  const evaluateAtCurrentCursor = (): SnapTarget | null => {
    if (!isActive) return null;

    const hideAllGhosts = () => {
      if (ghostGroupRef.current) ghostGroupRef.current.visible = false;
      for (const g of Object.values(memberGroupRefs.current)) {
        if (g) g.visible = false;
      }
    };

    const setAllEmissive = (hex: string) => {
      if (ghostMatRef.current) ghostMatRef.current.emissive.set(hex);
      for (const m of Object.values(memberMatRefs.current)) {
        if (m) m.emissive.set(hex);
      }
    };

    const ghostDef = PARTS_CATALOG[ghostPartTypeId];
    if (!ghostDef) return null;

    const cursor = cursorNdcRef.current;
    if (cursor.hasMoved && !cursor.inside) {
      hideAllGhosts();
      if (snapRingRef.current) snapRingRef.current.visible = false;
      snapTargetRef.current = null;
      return null;
    }

    if (cursor.hasMoved) {
      tmpNdc.set(cursor.x, cursor.y);
      raycaster.setFromCamera(tmpNdc, camera);
    } else {
      raycaster.setFromCamera(pointer, camera);
    }

    const ray = raycaster.ray;

    let bestDistScore = Infinity;
    let bestConnector: {
      parentInstanceId: string;
      parentConnectorId: string;
      parentConnPos: [number, number, number];
      parentConnAxis: [number, number, number];
      myConnectorId: string;
      baseSlide: number;
    } | null = null;

    for (const part of Object.values(nonExcludedParts)) {
      const solved = solvedScene[part.instanceId];
      if (!solved) continue;
      const parentDef = PARTS_CATALOG[part.partTypeId];

      for (const conn of Object.values(solved.connectors)) {
        if (conn.type === 'GEAR') continue;
        if (occupiedKeys.has(`${part.instanceId}::${conn.id}`)) continue;

        const compatible = pickCompatibleConnector(
          ghostDef.connectors,
          conn.type,
          placeConnectorIndex,
          movingInstanceId ? movingSelfOccupied : undefined,
        );
        if (!compatible) continue;

        tmpVec.set(conn.worldPosition[0], conn.worldPosition[1], conn.worldPosition[2]);
        const perpDist = ray.distanceToPoint(tmpVec);
        if (perpDist > SNAP_RAY_RADIUS_MM) continue;

        const camDist = ray.origin.distanceTo(tmpVec);
        const score = perpDist * 10 + camDist * 0.02;
        if (score < bestDistScore) {
          bestDistScore = score;
          const isPinMate =
            (conn.type === 'PIN' && compatible.type === 'PIN_HOLE') ||
            (conn.type === 'PIN_HOLE' && compatible.type === 'PIN');
          const pinIsParent = conn.type === 'PIN';
          const parentConnDef = parentDef?.connectors.find((c) => c.id === conn.id);
          const baseSlide =
            isPinMate && parentDef && parentConnDef
              ? (() => {
                  const flush = computeFlushPinSlideOffset(
                    pinIsParent ? parentConnDef : compatible,
                    pinIsParent ? ghostDef : parentDef,
                    pinIsParent,
                  );
                  return pinIsParent || !placeFlipped ? flush : -flush;
                })()
              : 0;
          bestConnector = {
            parentInstanceId: part.instanceId,
            parentConnectorId: conn.id,
            parentConnPos: conn.worldPosition,
            parentConnAxis: conn.worldAxis,
            myConnectorId: compatible.id,
            baseSlide,
          };
        }
      }
    }

    // Compute camera-adaptive dominant-axis placement plane anchored at moving/selected part or scene centroid
    const workplaneInfo = buildAdaptiveWorkplane(
      camera,
      nonExcludedParts,
      solvedScene,
      movingInstanceId ?? selectedInstanceId,
      placeSlideOffset,
    );

    // Proximity magnetic snap for fastener <-> hole when hovering near adaptive workplane
    if (!bestConnector && ray.intersectPlane(workplaneInfo.plane, tmpHit)) {
      const [gx, gy, gz] = clampAndSnapOnPlane(
        tmpHit,
        workplaneInfo.anchor,
        camera,
        workplaneInfo.dominantAxis,
        placeSlideOffset,
        showFloor,
      );
      const qz = Math.sin(placeAngleOffset / 2);
      const qw = Math.cos(placeAngleOffset / 2);
      const freePartMat = new THREE.Matrix4().compose(
        new THREE.Vector3(gx, gy, gz),
        new THREE.Quaternion(0, 0, qz, qw).normalize(),
        new THREE.Vector3(1, 1, 1),
      );

      let bestProxDist = 8.0;
      for (const myConn of ghostDef.connectors) {
        if (movingInstanceId && movingSelfOccupied.has(myConn.id)) continue;
        if (
          myConn.type !== 'PIN' &&
          myConn.type !== 'PIN_HOLE' &&
          myConn.type !== 'AXLE' &&
          myConn.type !== 'AXLE_HOLE'
        ) {
          continue;
        }
        const myWorldMat = new THREE.Matrix4().multiplyMatrices(
          freePartMat,
          buildJointOriginMatrix(myConn),
        );
        tmpVec.setFromMatrixPosition(myWorldMat);

        for (const part of Object.values(nonExcludedParts)) {
          const solved = solvedScene[part.instanceId];
          const pDef = PARTS_CATALOG[part.partTypeId];
          if (!solved || !pDef) continue;

          for (const conn of Object.values(solved.connectors)) {
            if (occupiedKeys.has(`${part.instanceId}::${conn.id}`)) continue;
            if (!areJointConnectorsCompatible(conn.type, myConn.type)) continue;

            const d = tmpVec.distanceTo(
              tmpPos.set(conn.worldPosition[0], conn.worldPosition[1], conn.worldPosition[2]),
            );
            if (d < bestProxDist) {
              bestProxDist = d;
              const isPinMate =
                (conn.type === 'PIN' && myConn.type === 'PIN_HOLE') ||
                (conn.type === 'PIN_HOLE' && myConn.type === 'PIN');
              const pinIsParent = conn.type === 'PIN';
              const parentConnDef = pDef.connectors.find((c) => c.id === conn.id);
              const baseSlide =
                isPinMate && parentConnDef
                  ? (() => {
                      const flush = computeFlushPinSlideOffset(
                        pinIsParent ? parentConnDef : myConn,
                        pinIsParent ? ghostDef : pDef,
                        pinIsParent,
                      );
                      return pinIsParent || !placeFlipped ? flush : -flush;
                    })()
                  : 0;
              bestConnector = {
                parentInstanceId: part.instanceId,
                parentConnectorId: conn.id,
                parentConnPos: conn.worldPosition,
                parentConnAxis: conn.worldAxis,
                myConnectorId: myConn.id,
                baseSlide,
              };
            }
          }
        }
      }
    }

    if (bestConnector) {
      const parentPart = nonExcludedParts[bestConnector.parentInstanceId];
      if (parentPart) {
        const desiredSlide = bestConnector.baseSlide + placeSlideOffset;
        const cacheKey = `${bestConnector.parentInstanceId}_${bestConnector.parentConnectorId}_${bestConnector.myConnectorId}_${placeAngleOffset.toFixed(4)}_${desiredSlide.toFixed(2)}_${placeFlipped}_${interferenceEnabled}_${movingInstanceId ?? 'new'}`;

        let resolved = connOffsetCacheRef.current?.key === cacheKey
          ? connOffsetCacheRef.current.result
          : null;

        if (!resolved) {
          resolved = interferenceEnabled
            ? findCollisionFreeConnectorOffset(
                nonExcludedParts,
                PARTS_CATALOG,
                ghostPartTypeId,
                ghostColor,
                bestConnector.parentInstanceId,
                bestConnector.parentConnectorId,
                bestConnector.myConnectorId,
                placeAngleOffset,
                desiredSlide,
                placeFlipped,
                movingInstanceId && excludedIds.size > 1
                  ? {
                      movingInstanceId,
                      movingGroupIds: excludedIds,
                      fullParts: parts,
                      baseSolvedScene: solvedScene,
                    }
                  : undefined,
              )
            : { slideOffset: desiredSlide, flipped: placeFlipped, hasCollision: false };
          connOffsetCacheRef.current = { key: cacheKey, result: resolved };
        }

        const tempParts: Record<string, PlacedPart> = {};
        let cur: PlacedPart | undefined = parentPart;
        const guard = new Set<string>();
        while (cur && !guard.has(cur.instanceId)) {
          guard.add(cur.instanceId);
          tempParts[cur.instanceId] = cur;
          cur = cur.parentConnection
            ? nonExcludedParts[cur.parentConnection.parentInstanceId]
            : undefined;
        }
        tempParts.__ghost__ = {
          instanceId: '__ghost__',
          partTypeId: ghostPartTypeId,
          color: ghostColor,
          parentConnection: {
            parentInstanceId: bestConnector.parentInstanceId,
            parentConnectorId: bestConnector.parentConnectorId,
            myConnectorId: bestConnector.myConnectorId,
            angleOffset: placeAngleOffset,
            slideOffset: resolved.slideOffset,
            flipped: resolved.flipped,
          },
          secondaryConstraints: [],
        };

        const solvedGhost = solveSceneGraph(tempParts, PARTS_CATALOG).__ghost__;
        if (solvedGhost) {
          let wp = solvedGhost.worldTransform.position;
          let wq = solvedGhost.worldTransform.quaternion;
          let isMeshedPreview = false;

          const ghostGearSpec = getGearConnectorSpec(ghostDef);
          if (ghostGearSpec) {
            const ghostGearNode = buildGearNodeInfo(
              '__ghost__',
              ghostDef,
              solvedGhost,
              ghostGearSpec.connector,
            );
            if (ghostGearNode) {
              const existingGearNodes = collectGearNodes(
                nonExcludedParts,
                PARTS_CATALOG,
                solvedScene,
              );
              for (const refNode of existingGearNodes) {
                const rel = evaluateGearPairMesh(refNode, ghostGearNode);
                if (
                  !rel ||
                  (rel.kind !== 'parallel' &&
                    rel.kind !== 'bevel90' &&
                    rel.kind !== 'bevel_angled')
                ) {
                  continue;
                }
                const delta = computeGearPhaseDeltaRad(refNode, ghostGearNode, rel.kind);
                if (delta !== null) {
                  isMeshedPreview = true;
                  if (Math.abs(delta) > 1e-4) {
                    const gMat = new THREE.Matrix4().compose(
                      new THREE.Vector3(...wp),
                      new THREE.Quaternion(...wq).normalize(),
                      new THREE.Vector3(1, 1, 1),
                    );
                    const pivot = ghostGearNode.position;
                    const rotMat = new THREE.Matrix4()
                      .makeTranslation(pivot.x, pivot.y, pivot.z)
                      .multiply(new THREE.Matrix4().makeRotationAxis(ghostGearNode.axis, delta))
                      .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
                    const adjusted = new THREE.Matrix4().multiplyMatrices(rotMat, gMat);
                    const adjPos = new THREE.Vector3();
                    const adjQuat = new THREE.Quaternion();
                    const adjScale = new THREE.Vector3();
                    adjusted.decompose(adjPos, adjQuat, adjScale);
                    adjQuat.normalize();
                    wp = [adjPos.x, adjPos.y, adjPos.z];
                    wq = [adjQuat.x, adjQuat.y, adjQuat.z, adjQuat.w];
                  }
                  break;
                }
              }
            }
          }

          if (movingInstanceId) {
            const parentConnWorld =
              solvedScene[bestConnector.parentInstanceId]?.connectors[
                bestConnector.parentConnectorId
              ]?.worldMatrix;
            const myConnDef = ghostDef.connectors.find(
              (c) => c.id === bestConnector.myConnectorId,
            );
            const movingInitMat = initialWorldMatrices.get(movingInstanceId);
            if (parentConnWorld && myConnDef && movingInitMat) {
              const myConnInitMat = new THREE.Matrix4().multiplyMatrices(
                movingInitMat,
                buildJointOriginMatrix(myConnDef),
              );
              const deltaMatrix = computeConnectorSnapDelta(
                parentConnWorld,
                myConnInitMat,
                placeAngleOffset,
                {
                  slideOffsetMm: resolved.slideOffset,
                  flipZ: Boolean(resolved.flipped),
                  order: 'rollThenFlip',
                },
              );
              for (const m of movingGroupMembers) {
                const grp = memberGroupRefs.current[m.instanceId];
                const initMat = initialWorldMatrices.get(m.instanceId);
                if (!grp || !initMat) continue;
                tmpMat.multiplyMatrices(deltaMatrix, initMat);
                applyMatrixToGroup(grp, tmpMat);
              }
            }
          } else if (ghostGroupRef.current) {
            ghostGroupRef.current.visible = true;
            ghostGroupRef.current.position.set(wp[0], wp[1], wp[2]);
            ghostGroupRef.current.quaternion.set(wq[0], wq[1], wq[2], wq[3]);
          }

          setAllEmissive(resolved.hasCollision ? '#ef4444' : isMeshedPreview ? '#16a34a' : '#dc2626');

          if (snapRingRef.current) {
            snapRingRef.current.visible = true;
            snapRingRef.current.position.set(...bestConnector.parentConnPos);
            tmpAxis.set(...bestConnector.parentConnAxis).normalize();
            snapRingRef.current.quaternion.setFromUnitVectors(zAxis, tmpAxis);
            if (snapRingMatRef.current) {
              snapRingMatRef.current.color.set(isMeshedPreview ? '#16a34a' : '#dc2626');
            }
          }

          snapTargetRef.current = {
            kind: 'connector',
            parentInstanceId: bestConnector.parentInstanceId,
            parentConnectorId: bestConnector.parentConnectorId,
            myConnectorId: bestConnector.myConnectorId,
            slideOffset: resolved.slideOffset,
            flipped: resolved.flipped,
            hasCollision: resolved.hasCollision,
            snapPos: bestConnector.parentConnPos,
            snapQuat: [0, 0, 0, 1],
            worldPos: wp,
            worldQuat: wq,
          };
          return snapTargetRef.current;
        }
      }
    }

    if (snapRingRef.current) {
      snapRingRef.current.visible = false;
    }

    if (ray.intersectPlane(workplaneInfo.plane, tmpHit)) {
      const [gx, gy, gz] = clampAndSnapOnPlane(
        tmpHit,
        workplaneInfo.anchor,
        camera,
        workplaneInfo.dominantAxis,
        placeSlideOffset,
        showFloor,
      );
      const baseQuat: [number, number, number, number] = [
        placeOrientationQuat[0],
        placeOrientationQuat[1],
        placeOrientationQuat[2],
        placeOrientationQuat[3],
      ];

      // Center-to-center gear meshing snap when placing/moving a gear near an existing gear
      const freeCandidateMat = new THREE.Matrix4().compose(
        new THREE.Vector3(gx, gy, gz),
        new THREE.Quaternion(...baseQuat).normalize(),
        new THREE.Vector3(1, 1, 1),
      );
      const gearSnap = getGearConnectorSpec(ghostDef)
        ? findParallelGearMeshSnap(
            ghostDef,
            freeCandidateMat,
            nonExcludedParts,
            PARTS_CATALOG,
            solvedScene,
          )
        : null;

      let finalWorldPos: [number, number, number] = [gx, gy, gz];
      let finalWorldQuat: [number, number, number, number] = baseQuat;
      let hasCollision = false;
      let isGearMeshSnap = false;

      if (gearSnap) {
        finalWorldPos = gearSnap.snappedCenter;
        finalWorldQuat = gearSnap.snappedQuaternion;
        isGearMeshSnap = true;
        if (snapRingRef.current) {
          snapRingRef.current.visible = true;
          snapRingRef.current.position.set(...gearSnap.pitchContactPoint);
          tmpAxis.set(...gearSnap.snappedAxis).normalize();
          snapRingRef.current.quaternion.setFromUnitVectors(zAxis, tmpAxis);
          if (snapRingMatRef.current) {
            snapRingMatRef.current.color.set('#34d399');
          }
        }
      } else {
        const normalKey = `${workplaneInfo.normal.x.toFixed(0)},${workplaneInfo.normal.y.toFixed(0)},${workplaneInfo.normal.z.toFixed(0)}`;
        const quatKey = baseQuat.map((v) => v.toFixed(4)).join(',');
        const cacheKey = `${gx}_${gy}_${gz}_${normalKey}_${quatKey}_${interferenceEnabled}`;
        let resolvedRoot = rootPosCacheRef.current?.key === cacheKey
          ? rootPosCacheRef.current.result
          : null;

        if (!resolvedRoot) {
          resolvedRoot = interferenceEnabled
            ? findCollisionFreeRootPosition(
                nonExcludedParts,
                PARTS_CATALOG,
                ghostPartTypeId,
                ghostColor,
                [gx, gy, gz],
                placeAngleOffset,
                baseQuat,
                [workplaneInfo.normal.x, workplaneInfo.normal.y, workplaneInfo.normal.z],
              )
            : { position: [gx, gy, gz], hasCollision: false };
          rootPosCacheRef.current = { key: cacheKey, result: resolvedRoot };
        }
        finalWorldPos = resolvedRoot.position;
        hasCollision = resolvedRoot.hasCollision;
      }

      if (movingInstanceId) {
        const targetMovingMat = new THREE.Matrix4().compose(
          new THREE.Vector3(...finalWorldPos),
          new THREE.Quaternion(...finalWorldQuat).normalize(),
          new THREE.Vector3(1, 1, 1),
        );
        const movingInitMat = initialWorldMatrices.get(movingInstanceId);
        if (movingInitMat) {
          const deltaMatrix = targetMovingMat.multiply(movingInitMat.clone().invert());
          for (const m of movingGroupMembers) {
            const grp = memberGroupRefs.current[m.instanceId];
            const initMat = initialWorldMatrices.get(m.instanceId);
            if (!grp || !initMat) continue;
            tmpMat.multiplyMatrices(deltaMatrix, initMat);
            applyMatrixToGroup(grp, tmpMat);
          }
        }
      } else if (ghostGroupRef.current) {
        ghostGroupRef.current.visible = true;
        ghostGroupRef.current.position.set(...finalWorldPos);
        ghostGroupRef.current.quaternion.set(...finalWorldQuat);
      }

      setAllEmissive(hasCollision ? '#ef4444' : isGearMeshSnap ? '#16a34a' : '#dc2626');

      snapTargetRef.current = {
        kind: 'free',
        hasCollision,
        worldPos: finalWorldPos,
        worldQuat: finalWorldQuat,
        isGearMeshSnap,
      };
      return snapTargetRef.current;
    } else {
      hideAllGhosts();
      snapTargetRef.current = null;
      return null;
    }
  };

  evaluateAtCursorRef.current = evaluateAtCurrentCursor;

  useFrame(() => {
    if (!isActive) return;
    const c = cursorNdcRef.current;
    const key = [
      c.inside ? 1 : 0,
      c.x.toFixed(4),
      c.y.toFixed(4),
      camera.position.x.toFixed(2),
      camera.position.y.toFixed(2),
      camera.position.z.toFixed(2),
      camera.quaternion.x.toFixed(4),
      camera.quaternion.y.toFixed(4),
      camera.quaternion.z.toFixed(4),
      camera.quaternion.w.toFixed(4),
      ghostPartTypeId,
      placeAngleOffset.toFixed(4),
      placeSlideOffset.toFixed(2),
      placeFlipped ? 1 : 0,
      placeConnectorIndex,
      movingInstanceId ?? '',
      Object.keys(parts).length,
    ].join('|');
    if (key === frameEvalKeyRef.current) return;
    frameEvalKeyRef.current = key;
    evaluateAtCursorRef.current();
  });

  useEffect(() => {
    if (!isActive) {
      snapTargetRef.current = null;
      cursorNdcRef.current.hasMoved = false;
      dragPlacementBridge.active = false;
      dragPlacementBridge.partTypeId = null;
      return;
    }

    const dom = gl.domElement;

    const updateNdcFromCoords = (clientX: number, clientY: number) => {
      const rect = dom.getBoundingClientRect();
      const inside =
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom;
      const nx = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ny = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      cursorNdcRef.current = { x: nx, y: ny, inside, hasMoved: true };
    };

    const updateNdcFromEvent = (e: PointerEvent) => {
      updateNdcFromCoords(e.clientX, e.clientY);
    };

    if (placeMode === 'drag' && dragPlacementBridge.active) {
      updateNdcFromCoords(dragPlacementBridge.clientX, dragPlacementBridge.clientY);
    }

    window.addEventListener('pointermove', updateNdcFromEvent);

    const commitTarget = (target: SnapTarget) => {
      const store = useCadStore.getState();
      if (store.movingInstanceId) {
        if (target.kind === 'connector') {
          store.commitMoveToConnector(
            target.parentInstanceId,
            target.parentConnectorId,
            target.myConnectorId,
            {
              slideOffset: target.slideOffset,
              flipped: target.flipped,
              rejectOnCollision: true,
            },
          );
        } else {
          store.commitMoveToRootPosition(
            target.worldPos,
            target.worldQuat,
          );
        }
      } else if (store.toolMode === 'place') {
        if (target.kind === 'connector') {
          store.attachPartToConnector(
            target.parentInstanceId,
            target.parentConnectorId,
            store.activePartTypeId,
            store.activeColor,
            {
              myConnectorId: target.myConnectorId,
              slideOffset: target.slideOffset,
              flipped: target.flipped,
              rejectOnCollision: true,
            },
          );
        } else {
          store.addRootPart(
            store.activePartTypeId,
            store.activeColor,
            target.worldPos,
            target.worldQuat,
          );
        }
      }
    };

    if ((movingInstanceId && moveMode === 'drag') || (toolMode === 'place' && placeMode === 'drag')) {
      const handleDragDrop = (e: PointerEvent) => {
        if (e.button !== 0) return;
        updateNdcFromEvent(e);
        dragPlacementBridge.active = false;
        dragPlacementBridge.partTypeId = null;
        const store = useCadStore.getState();
        const target =
          snapTargetRef.current ??
          (cursorNdcRef.current.inside ? evaluateAtCursorRef.current() : null);

        if (store.movingInstanceId) {
          if (target) commitTarget(target);
          else store.cancelMovingPart();
        } else if (store.toolMode === 'place') {
          if (cursorNdcRef.current.inside && target) {
            commitTarget(target);
          }
          store.setToolMode('select');
        }
      };
      window.addEventListener('pointerup', handleDragDrop);
      return () => {
        window.removeEventListener('pointermove', updateNdcFromEvent);
        window.removeEventListener('pointerup', handleDragDrop);
      };
    }

    const handlePointerDown = (e: PointerEvent) => {
      if (e.button === 0 || e.button === 2) {
        pointerDownPos.current = { x: e.clientX, y: e.clientY, button: e.button };
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (!pointerDownPos.current || pointerDownPos.current.button !== e.button) return;
      const dist = Math.hypot(
        e.clientX - pointerDownPos.current.x,
        e.clientY - pointerDownPos.current.y,
      );
      pointerDownPos.current = null;
      if (dist > 5) return;

      const store = useCadStore.getState();
      if (e.button === 2) {
        if (store.movingInstanceId) {
          store.cancelMovingPart();
        } else {
          store.setToolMode('select');
        }
        return;
      }

      if (e.button === 0) {
        const target = snapTargetRef.current;
        if (!target) return;
        commitTarget(target);
      }
    };

    dom.addEventListener('pointerdown', handlePointerDown);
    dom.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', updateNdcFromEvent);
      dom.removeEventListener('pointerdown', handlePointerDown);
      dom.removeEventListener('pointerup', handlePointerUp);
    };
  }, [gl, isActive, movingInstanceId, moveMode, toolMode, placeMode]);

  if (!isActive) return null;

  return (
    <>
      {movingInstanceId && movingGroupMembers.length > 0 ? (
        movingGroupMembers.map((member) => (
          <group
            key={`ghost_${member.instanceId}`}
            ref={(el) => {
              memberGroupRefs.current[member.instanceId] = el;
            }}
            visible={false}
          >
            <mesh geometry={member.geometry}>
              <meshLambertMaterial
                ref={(el) => {
                  memberMatRefs.current[member.instanceId] = el;
                }}
                color={member.color}
                transparent
                opacity={0.55}
                depthWrite={false}
                emissive="#dc2626"
                emissiveIntensity={0.22}
              />
            </mesh>
          </group>
        ))
      ) : (
        <group ref={ghostGroupRef} visible={false}>
          <mesh geometry={geometry}>
            <meshLambertMaterial
              ref={ghostMatRef}
              color={ghostColor}
              transparent
              opacity={0.55}
              depthWrite={false}
              emissive="#dc2626"
              emissiveIntensity={0.22}
            />
          </mesh>
        </group>
      )}

      <mesh ref={snapRingRef} visible={false}>
        <torusGeometry args={[3.4, 0.45, 12, 32]} />
        <meshBasicMaterial
          ref={snapRingMatRef}
          color="#dc2626"
          transparent
          opacity={0.9}
          depthTest={false}
        />
      </mesh>
    </>
  );
}
