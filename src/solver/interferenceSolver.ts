import * as THREE from 'three';
import { isHalfThicknessPart, STUD_PITCH } from '../catalog/partsCatalog';
import {
  buildGearNodeInfo,
  evaluateGearPairMesh,
} from '../engine/gearMesh';
import {
  applyDeltaToExtraRoots,
  computeConnectorSnapDelta,
} from '../engine/groupTransform';
import { getPartCollisionGeometry } from '../scene/partGeometries';
import type {
  ConnectorDef,
  ConnectorType,
  InterferencePair,
  PartDefinition,
  PlacedPart,
  SolvedPart,
  SolvedScene,
  SubmodelDefinition,
} from '../types/cad';
import { rerootSubtreeAt, solveSceneGraph } from './sceneGraph';

const AXIS_DOT_THRESHOLD = 0.99;
const COAXIAL_RADIAL_TOL_MM = 0.6;

function isValidMatingTypePair(typeA: ConnectorType, typeB: ConnectorType): boolean {
  const pair = [typeA, typeB].sort().join('+');
  return (
    pair === 'AXLE+AXLE_HOLE' ||
    pair === 'AXLE+PIN_HOLE' ||
    pair === 'PIN+PIN_HOLE' ||
    pair === 'ANTI_STUD+STUD' ||
    pair === 'TIRE_BORE+WHEEL_RIM' ||
    pair === 'SLIDER_CARRIAGE+SLIDER_RAIL'
  );
}

function isLegitimateDirectMate(
  partA: PlacedPart,
  partB: PlacedPart,
  defA: PartDefinition,
  defB: PartDefinition,
): boolean {
  if (partA.parentConnection?.parentInstanceId === partB.instanceId) {
    const connB = defB.connectors.find(
      (c) => c.id === partA.parentConnection!.parentConnectorId,
    );
    const connA = defA.connectors.find(
      (c) => c.id === partA.parentConnection!.myConnectorId,
    );
    if (connA && connB && isValidMatingTypePair(connA.type, connB.type)) {
      return true;
    }
  }
  if (partB.parentConnection?.parentInstanceId === partA.instanceId) {
    const connA = defA.connectors.find(
      (c) => c.id === partB.parentConnection!.parentConnectorId,
    );
    const connB = defB.connectors.find(
      (c) => c.id === partB.parentConnection!.myConnectorId,
    );
    if (connA && connB && isValidMatingTypePair(connA.type, connB.type)) {
      return true;
    }
  }
  return false;
}

function hasSecondaryLink(
  partA: PlacedPart,
  partB: PlacedPart,
  defA: PartDefinition,
  defB: PartDefinition,
): boolean {
  const checkConstraints = (
    owner: PlacedPart,
    ownerDef: PartDefinition,
    target: PlacedPart,
    targetDef: PartDefinition,
  ): boolean => {
    for (const sc of owner.secondaryConstraints) {
      if (sc.targetInstanceId !== target.instanceId) continue;
      const connOwner = ownerDef.connectors.find((c) => c.id === sc.myConnectorId);
      const connTarget = targetDef.connectors.find((c) => c.id === sc.targetConnectorId);
      if (connOwner && connTarget && isValidMatingTypePair(connOwner.type, connTarget.type)) {
        return true;
      }
    }
    return false;
  };

  return (
    checkConstraints(partA, defA, partB, defB) ||
    checkConstraints(partB, defB, partA, defA)
  );
}

function toGearNodeInfo(
  instanceId: string,
  def: PartDefinition,
  solved: SolvedPart,
) {
  return buildGearNodeInfo(instanceId, def, solved);
}

function areMeshingGears(
  partA: PlacedPart,
  partB: PlacedPart,
  defA: PartDefinition,
  defB: PartDefinition,
  solvedA: SolvedPart,
  solvedB: SolvedPart,
): boolean {
  if (defA.category !== 'gear' || defB.category !== 'gear') return false;
  const nodeA = toGearNodeInfo(partA.instanceId, defA, solvedA);
  const nodeB = toGearNodeInfo(partB.instanceId, defB, solvedB);
  if (!nodeA || !nodeB) return false;
  return (
    evaluateGearPairMesh(nodeA, nodeB) !== null ||
    evaluateGearPairMesh(nodeB, nodeA) !== null
  );
}

function isPinOrAxleInHole(
  pinPart: PlacedPart,
  pinDef: PartDefinition,
  pinSolved: SolvedPart,
  otherDef: PartDefinition,
  otherSolved: SolvedPart,
): boolean {
  const isFastenerPart =
    pinDef.category === 'pin' ||
    pinDef.category === 'axle' ||
    pinDef.geometrySpec?.kind === 'pin_double_block' ||
    pinDef.geometrySpec?.kind === 'beacon_light';
  if (!isFastenerPart) return false;

  const pinConns = pinDef.connectors.filter((c) => c.type === 'PIN' || c.type === 'AXLE');
  if (pinConns.length === 0) return false;

  const holes = otherDef.connectors
    .filter((c) => c.type === 'PIN_HOLE' || c.type === 'AXLE_HOLE')
    .map((c) => {
      const sc = otherSolved.connectors[c.id];
      if (!sc) return null;
      return {
        def: c,
        pos: new THREE.Vector3(...sc.worldPosition),
        axis: new THREE.Vector3(...sc.worldAxis).normalize(),
      };
    })
    .filter((h): h is NonNullable<typeof h> => h !== null);

  if (holes.length === 0) return false;

  const tmpDiff = new THREE.Vector3();
  const tmpRad = new THREE.Vector3();
  let matchedCount = 0;
  let overlappingCount = 0;

  for (const pConnDef of pinConns) {
    const psc = pinSolved.connectors[pConnDef.id];
    if (!psc) continue;
    const pinPos = new THREE.Vector3(...psc.worldPosition);
    const pinAxis = new THREE.Vector3(...psc.worldAxis).normalize();
    const halfLen = (pConnDef.length ?? STUD_PITCH) / 2 + 1.0;

    // Determine if this pin overlaps the other part's hole slab along any matching axis
    let matchedThis = false;
    let overlapsSlab = false;
    for (const h of holes) {
      if (Math.abs(pinAxis.dot(h.axis)) < AXIS_DOT_THRESHOLD) continue;
      tmpDiff.subVectors(h.pos, pinPos);
      const axial = Math.abs(tmpDiff.dot(pinAxis));
      if (axial > halfLen + 4.5) continue;
      overlapsSlab = true;
      tmpRad.copy(tmpDiff).addScaledVector(pinAxis, -tmpDiff.dot(pinAxis));
      if (axial <= halfLen + 1.0 && tmpRad.length() <= COAXIAL_RADIAL_TOL_MM + 0.05) {
        matchedThis = true;
        break;
      }
    }

    if (matchedThis) {
      matchedCount += 1;
      overlappingCount += 1;
    } else if (overlapsSlab && pinConns.length > 1) {
      // Multi-pin part: check if this unmatched pin actually sits inside the partner's hole plane/body bounds
      const otherMatInv = new THREE.Matrix4().fromArray(otherSolved.worldTransform.matrix).invert();
      const localPin = pinPos.clone().applyMatrix4(otherMatInv);
      const otherGeom = getPartCollisionGeometry(otherDef.id);
      if (otherGeom.boundingBox) {
        const expanded = otherGeom.boundingBox.clone().expandByScalar(1.5);
        if (expanded.containsPoint(localPin)) {
          overlappingCount += 1;
        }
      }
    }
  }

  void pinPart;
  if (pinConns.length > 1) {
    return matchedCount > 0 && matchedCount === overlappingCount;
  }
  return matchedCount > 0;
}

function shouldExcludePair(
  partA: PlacedPart,
  partB: PlacedPart,
  defA: PartDefinition,
  defB: PartDefinition,
  solvedA: SolvedPart,
  solvedB: SolvedPart,
): boolean {
  const isBeaconA = defA.id === 'beacon_light_58176' || defA.geometrySpec?.kind === 'beacon_light';
  const isBeaconB = defB.id === 'beacon_light_58176' || defB.geometrySpec?.kind === 'beacon_light';
  if ((isBeaconA && defB.category === 'pin') || (isBeaconB && defA.category === 'pin')) {
    return true;
  }
  if (isLegitimateDirectMate(partA, partB, defA, defB)) {
    // For multi-pin connector blocks (e.g. 4211888 / 32138 / 65098) mated directly to a beam,
    // verify secondary pins aren't ramming into solid beam plastic.
    const aMultiPin =
      defA.geometrySpec?.kind === 'pin_double_block' &&
      defA.connectors.filter((c) => c.type === 'PIN').length >= 2;
    const bMultiPin =
      defB.geometrySpec?.kind === 'pin_double_block' &&
      defB.connectors.filter((c) => c.type === 'PIN').length >= 2;
    if (aMultiPin && (defB.category === 'beam' || defB.category === 'frame')) {
      return isPinOrAxleInHole(partA, defA, solvedA, defB, solvedB);
    }
    if (bMultiPin && (defA.category === 'beam' || defA.category === 'frame')) {
      return isPinOrAxleInHole(partB, defB, solvedB, defA, solvedA);
    }
    return true;
  }
  if (hasSecondaryLink(partA, partB, defA, defB)) return true;
  if (areMeshingGears(partA, partB, defA, defB, solvedA, solvedB)) return true;
  if (isPinOrAxleInHole(partA, defA, solvedA, defB, solvedB)) return true;
  if (isPinOrAxleInHole(partB, defB, solvedB, defA, solvedA)) return true;
  return false;
}

export function getInterferencePairKey(pair: InterferencePair): string {
  return pair.instanceIdA < pair.instanceIdB
    ? `${pair.instanceIdA}|${pair.instanceIdB}`
    : `${pair.instanceIdB}|${pair.instanceIdA}`;
}

export function hasNewInterferences(
  before: InterferencePair[],
  after: InterferencePair[],
): boolean {
  if (after.length === 0) return false;
  const beforeKeys = new Set(before.map(getInterferencePairKey));
  return after.some((pair) => !beforeKeys.has(getInterferencePairKey(pair)));
}

/**
 * Runs BVH-accelerated mesh interference detection across all placed parts,
 * excluding intentional parent-child, meshing gear, and coaxial pin/hole mates.
 */
export function detectInterferences(
  parts: Record<string, PlacedPart>,
  solvedScene: SolvedScene,
  catalog: Record<string, PartDefinition>,
  submodels?: Record<string, SubmodelDefinition>,
): InterferencePair[] {
  const partList = Object.values(parts);
  if (partList.length < 2) return [];

  const memberSubmodelMap = new Map<string, string>();
  if (submodels) {
    for (const sm of Object.values(submodels)) {
      if (sm.collapsed === false) continue;
      for (const id of sm.memberIds) {
        memberSubmodelMap.set(id, sm.id);
      }
    }
  }

  const entries = partList
    .map((part) => {
      const def = catalog[part.partTypeId];
      const solved = solvedScene[part.instanceId];
      if (!def || !solved) return null;

      const geom = getPartCollisionGeometry(part.partTypeId);
      const worldMat = new THREE.Matrix4().fromArray(solved.worldTransform.matrix);
      const invWorldMat = worldMat.clone().invert();
      const worldBox = (geom.boundingBox ?? new THREE.Box3()).clone().applyMatrix4(worldMat);

      return { part, def, solved, geom, worldMat, invWorldMat, worldBox };
    })
    .filter((e): e is NonNullable<typeof e> => e !== null);

  const pairs: InterferencePair[] = [];
  const bToA = new THREE.Matrix4();

  for (let i = 0; i < entries.length; i++) {
    const a = entries[i];
    const bvhA = a.geom.boundsTree;
    if (!bvhA) continue;

    for (let j = i + 1; j < entries.length; j++) {
      const b = entries[j];

      if (memberSubmodelMap.size > 0) {
        const smA = memberSubmodelMap.get(a.part.instanceId);
        if (smA && smA === memberSubmodelMap.get(b.part.instanceId)) {
          continue;
        }
      }

      // Broadphase world AABB check
      if (!a.worldBox.intersectsBox(b.worldBox)) continue;

      if (shouldExcludePair(a.part, b.part, a.def, b.def, a.solved, b.solved)) {
        continue;
      }

      // Narrowphase MeshBVH intersection test
      bToA.multiplyMatrices(a.invWorldMat, b.worldMat);
      if (bvhA.intersectsGeometry(b.geom, bToA)) {
        pairs.push({
          instanceIdA: a.part.instanceId,
          instanceIdB: b.part.instanceId,
        });
      }
    }
  }

  return pairs;
}

/**
 * Fast 1-vs-N BVH check for a single candidate part against all other parts in the scene.
 */
export function hasPartInterference(
  candidateId: string,
  parts: Record<string, PlacedPart>,
  solvedScene: SolvedScene,
  catalog: Record<string, PartDefinition>,
): boolean {
  const candPart = parts[candidateId];
  const candDef = candPart ? catalog[candPart.partTypeId] : undefined;
  const candSolved = solvedScene[candidateId];
  if (!candPart || !candDef || !candSolved) return false;

  const candGeom = getPartCollisionGeometry(candPart.partTypeId);
  const candBvh = candGeom.boundsTree;
  if (!candBvh) return false;

  const candWorldMat = new THREE.Matrix4().fromArray(candSolved.worldTransform.matrix);
  const candInvWorldMat = candWorldMat.clone().invert();
  const candBox = (candGeom.boundingBox ?? new THREE.Box3()).clone().applyMatrix4(candWorldMat);
  const bToA = new THREE.Matrix4();

  for (const other of Object.values(parts)) {
    if (other.instanceId === candidateId) continue;
    const otherDef = catalog[other.partTypeId];
    const otherSolved = solvedScene[other.instanceId];
    if (!otherDef || !otherSolved) continue;

    const otherGeom = getPartCollisionGeometry(other.partTypeId);
    const otherWorldMat = new THREE.Matrix4().fromArray(otherSolved.worldTransform.matrix);
    const otherBox = (otherGeom.boundingBox ?? new THREE.Box3())
      .clone()
      .applyMatrix4(otherWorldMat);

    if (!candBox.intersectsBox(otherBox)) continue;
    if (shouldExcludePair(candPart, other, candDef, otherDef, candSolved, otherSolved)) {
      continue;
    }

    bToA.multiplyMatrices(candInvWorldMat, otherWorldMat);
    if (candBvh.intersectsGeometry(otherGeom, bToA)) {
      return true;
    }
  }

  return false;
}

/**
 * Checks whether any part in `groupIds` interferes with any other part in the scene
 * (outside the group, or inside the group when not a valid mate).
 */
export function hasGroupInterference(
  groupIds: Set<string>,
  parts: Record<string, PlacedPart>,
  solvedScene: SolvedScene,
  catalog: Record<string, PartDefinition>,
  extraExcludedPair?: { instanceIdA: string; instanceIdB: string },
): boolean {
  if (groupIds.size === 0) return false;

  const groupEntries: {
    part: PlacedPart;
    def: PartDefinition;
    solved: SolvedPart;
    geom: THREE.BufferGeometry;
    worldMat: THREE.Matrix4;
    invWorldMat: THREE.Matrix4;
    worldBox: THREE.Box3;
  }[] = [];
  const otherEntries: typeof groupEntries = [];

  for (const part of Object.values(parts)) {
    const def = catalog[part.partTypeId];
    const solved = solvedScene[part.instanceId];
    if (!def || !solved) continue;
    const geom = getPartCollisionGeometry(part.partTypeId);
    const worldMat = new THREE.Matrix4().fromArray(solved.worldTransform.matrix);
    const invWorldMat = worldMat.clone().invert();
    const worldBox = (geom.boundingBox ?? new THREE.Box3()).clone().applyMatrix4(worldMat);
    const entry = { part, def, solved, geom, worldMat, invWorldMat, worldBox };
    if (groupIds.has(part.instanceId)) {
      groupEntries.push(entry);
    } else {
      otherEntries.push(entry);
    }
  }

  const bToA = new THREE.Matrix4();
  for (const a of groupEntries) {
    const bvhA = a.geom.boundsTree;
    if (!bvhA) continue;
    for (const b of otherEntries) {
      if (
        extraExcludedPair &&
        ((a.part.instanceId === extraExcludedPair.instanceIdA &&
          b.part.instanceId === extraExcludedPair.instanceIdB) ||
          (a.part.instanceId === extraExcludedPair.instanceIdB &&
            b.part.instanceId === extraExcludedPair.instanceIdA))
      ) {
        continue;
      }
      if (!a.worldBox.intersectsBox(b.worldBox)) continue;
      if (shouldExcludePair(a.part, b.part, a.def, b.def, a.solved, b.solved)) {
        continue;
      }
      bToA.multiplyMatrices(a.invWorldMat, b.worldMat);
      if (bvhA.intersectsGeometry(b.geom, bToA)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Computes the exact flush slideOffset (mm) when seating a hole onto a pin connector.
 * Thin beams seat flush against the pin collar (-2mm/+2mm toward center) on 1L pin segments;
 * standard-thickness parts seat directly centered at 0mm.
 */
export function computeFlushPinSlideOffset(
  pinConnDef: ConnectorDef,
  otherDef: PartDefinition,
  pinIsParent: boolean,
): number {
  const isHalfThick = isHalfThicknessPart(otherDef);
  if (!isHalfThick) return 0;

  const pinLen = pinConnDef.length ?? STUD_PITCH;
  if (pinLen < 7.0) return 0;

  const z = pinConnDef.localPosition[2];
  // 3L pin pin_mid sits at z = 0 while its single stop collar is at z = -4.0mm:
  // seat half-thickness part flush against the collar (+2mm from -4 => -2mm from 0)
  if (Math.abs(z) < 0.5 && pinConnDef.id === 'pin_mid') {
    return pinIsParent ? -2.0 : 2.0;
  }
  if (Math.abs(z) < 3.5) return 0;

  const signTowardCenter = z > 0 ? -1 : 1;
  return (pinIsParent ? signTowardCenter : -signTowardCenter) * 2.0;
}

export interface MovingGroupCollisionContext {
  movingInstanceId: string;
  movingGroupIds: Set<string>;
  fullParts: Record<string, PlacedPart>;
  baseSolvedScene: SolvedScene;
}

/**
 * Finds the nearest non-colliding `(slideOffset, flipped)` when snapping a part (or group) onto a connector.
 */
export function findCollisionFreeConnectorOffset(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  candidatePartTypeId: string,
  candidateColor: string,
  parentInstanceId: string,
  parentConnectorId: string,
  myConnectorId: string,
  preferredAngle: number,
  preferredSlide: number,
  preferredFlipped: boolean,
  movingGroup?: MovingGroupCollisionContext,
): { slideOffset: number; flipped: boolean; angleOffset: number; hasCollision: boolean } {
  const parentPart = parts[parentInstanceId];
  const parentDef = parentPart ? catalog[parentPart.partTypeId] : undefined;
  const childDef = catalog[candidatePartTypeId];
  const parentConn = parentDef?.connectors.find((c) => c.id === parentConnectorId);
  const myConn = childDef?.connectors.find((c) => c.id === myConnectorId);

  if (!parentPart || !parentConn || !myConn || !childDef || !parentDef) {
    return { slideOffset: preferredSlide, flipped: preferredFlipped, angleOffset: preferredAngle, hasCollision: false };
  }

  const isPinHoleMate =
    (parentConn.type === 'PIN' && myConn.type === 'PIN_HOLE') ||
    (parentConn.type === 'PIN_HOLE' && myConn.type === 'PIN');
  const isStudMate =
    (parentConn.type === 'STUD' && myConn.type === 'ANTI_STUD') ||
    (parentConn.type === 'ANTI_STUD' && myConn.type === 'STUD');
  const isNoSlideMate =
    (parentConn.type === 'WHEEL_RIM' && myConn.type === 'TIRE_BORE') ||
    (parentConn.type === 'TIRE_BORE' && myConn.type === 'WHEEL_RIM') ||
    isStudMate;

  const eitherHalfThick = isHalfThicknessPart(parentDef) || isHalfThicknessPart(childDef);
  const rawCandidates: { slideOffset: number; flipped: boolean; angleOffset?: number }[] = [];
  if (isPinHoleMate) {
    const pinIsParent = parentConn.type === 'PIN';
    const flush = computeFlushPinSlideOffset(
      pinIsParent ? parentConn : myConn,
      pinIsParent ? childDef : parentDef,
      pinIsParent,
    );
    rawCandidates.push(
      { slideOffset: preferredSlide, flipped: preferredFlipped },
      { slideOffset: preferredSlide, flipped: !preferredFlipped },
      { slideOffset: flush, flipped: preferredFlipped },
      { slideOffset: flush, flipped: !preferredFlipped },
      ...(eitherHalfThick
        ? [
            { slideOffset: 2, flipped: preferredFlipped },
            { slideOffset: -2, flipped: preferredFlipped },
            { slideOffset: 4, flipped: preferredFlipped },
            { slideOffset: -4, flipped: preferredFlipped },
            { slideOffset: 6, flipped: preferredFlipped },
            { slideOffset: -6, flipped: preferredFlipped },
          ]
        : []),
      { slideOffset: 0, flipped: preferredFlipped },
      { slideOffset: 0, flipped: !preferredFlipped },
    );
  } else if (isStudMate) {
    for (const rot of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      rawCandidates.push({
        slideOffset: preferredSlide,
        flipped: preferredFlipped,
        angleOffset: preferredAngle + rot,
      });
    }
    for (const rot of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      rawCandidates.push({
        slideOffset: preferredSlide,
        flipped: !preferredFlipped,
        angleOffset: preferredAngle + rot,
      });
    }
    if (!preferredFlipped) {
      for (const rot of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        rawCandidates.push({
          slideOffset: preferredSlide,
          flipped: true,
          angleOffset: preferredAngle + rot,
        });
      }
    }
  } else if (isNoSlideMate) {
    rawCandidates.push(
      { slideOffset: preferredSlide, flipped: preferredFlipped },
      { slideOffset: preferredSlide, flipped: !preferredFlipped },
    );
  } else {
    rawCandidates.push(
      { slideOffset: preferredSlide, flipped: preferredFlipped },
      { slideOffset: preferredSlide, flipped: !preferredFlipped },
      ...(eitherHalfThick
        ? [
            { slideOffset: preferredSlide + 2, flipped: preferredFlipped },
            { slideOffset: preferredSlide - 2, flipped: preferredFlipped },
            { slideOffset: preferredSlide + 4, flipped: preferredFlipped },
            { slideOffset: preferredSlide - 4, flipped: preferredFlipped },
            { slideOffset: preferredSlide + 6, flipped: preferredFlipped },
            { slideOffset: preferredSlide - 6, flipped: preferredFlipped },
          ]
        : []),
      { slideOffset: preferredSlide + STUD_PITCH, flipped: preferredFlipped },
      { slideOffset: preferredSlide - STUD_PITCH, flipped: preferredFlipped },
      { slideOffset: preferredSlide + STUD_PITCH * 2, flipped: preferredFlipped },
      { slideOffset: preferredSlide - STUD_PITCH * 2, flipped: preferredFlipped },
    );
  }

  const seen = new Set<string>();
  const candidates = rawCandidates.filter((c) => {
    const ang = c.angleOffset ?? preferredAngle;
    const k = `${c.slideOffset.toFixed(2)}_${c.flipped}_${ang.toFixed(3)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  if (movingGroup && movingGroup.movingGroupIds.size > 1) {
    const rerootedBase = movingGroup.fullParts[movingGroup.movingInstanceId]?.parentConnection
      ? rerootSubtreeAt(movingGroup.fullParts, catalog, movingGroup.movingInstanceId)
      : movingGroup.fullParts;
    const parentConnWorld =
      movingGroup.baseSolvedScene[parentInstanceId]?.connectors[parentConnectorId]?.worldMatrix;
    const movingConnWorld =
      movingGroup.baseSolvedScene[movingGroup.movingInstanceId]?.connectors[myConnectorId]?.worldMatrix;

    for (const cand of candidates) {
      const candAngle = cand.angleOffset ?? preferredAngle;
      const testParts: Record<string, PlacedPart> = {};
      for (const [id, p] of Object.entries(rerootedBase)) {
        testParts[id] = {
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
      const movingTarget = testParts[movingGroup.movingInstanceId];
      if (!movingTarget) continue;
      movingTarget.grounded = false;
      movingTarget.rootTransform = undefined;
      movingTarget.parentConnection = {
        parentInstanceId,
        parentConnectorId,
        myConnectorId,
        angleOffset: candAngle,
        slideOffset: cand.slideOffset,
        flipped: cand.flipped,
      };
      if (parentConnWorld && movingConnWorld) {
        const deltaMat = computeConnectorSnapDelta(
          parentConnWorld,
          movingConnWorld,
          candAngle,
          {
            slideOffsetMm: cand.slideOffset,
            flipZ: cand.flipped,
            order: 'rollThenFlip',
          },
        );
        applyDeltaToExtraRoots(
          testParts,
          movingGroup.movingGroupIds,
          movingGroup.movingInstanceId,
          deltaMat,
          movingGroup.baseSolvedScene,
        );
      }
      const solved = solveSceneGraph(testParts, catalog);
      if (!hasGroupInterference(movingGroup.movingGroupIds, testParts, solved, catalog)) {
        return { slideOffset: cand.slideOffset, flipped: cand.flipped, angleOffset: candAngle, hasCollision: false };
      }
    }

    return { slideOffset: preferredSlide, flipped: preferredFlipped, angleOffset: preferredAngle, hasCollision: true };
  }

  const tempId = '__collision_probe__';
  for (const cand of candidates) {
    const candAngle = cand.angleOffset ?? preferredAngle;
    const testParts: Record<string, PlacedPart> = {
      ...parts,
      [tempId]: {
        instanceId: tempId,
        partTypeId: candidatePartTypeId,
        color: candidateColor,
        parentConnection: {
          parentInstanceId,
          parentConnectorId,
          myConnectorId,
          angleOffset: candAngle,
          slideOffset: cand.slideOffset,
          flipped: cand.flipped,
        },
        secondaryConstraints: [],
      },
    };
    const solved = solveSceneGraph(testParts, catalog);
    if (!hasPartInterference(tempId, testParts, solved, catalog)) {
      return { slideOffset: cand.slideOffset, flipped: cand.flipped, angleOffset: candAngle, hasCollision: false };
    }
  }

  return { slideOffset: preferredSlide, flipped: preferredFlipped, angleOffset: preferredAngle, hasCollision: true };
}

/**
 * Finds the nearest non-colliding layer for placing a free root part along `preferredNormal`
 * (defaults to +Z toward camera first so parts don't retreat deep behind existing parts).
 */
export function findCollisionFreeRootPosition(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  candidatePartTypeId: string,
  candidateColor: string,
  basePosition: [number, number, number],
  angleOffset: number,
  quaternionOverride?: [number, number, number, number],
  preferredNormal: [number, number, number] = [0, 0, 1],
): { position: [number, number, number]; hasCollision: boolean } {
  const nLen = Math.hypot(preferredNormal[0], preferredNormal[1], preferredNormal[2]) || 1;
  const nx = preferredNormal[0] / nLen;
  const ny = preferredNormal[1] / nLen;
  const nz = preferredNormal[2] / nLen;
  const offsets = [0, STUD_PITCH, -STUD_PITCH, STUD_PITCH * 2, -STUD_PITCH * 2, STUD_PITCH * 3, -STUD_PITCH * 3];
  const tempId = '__collision_probe_root__';
  const qz = Math.sin(angleOffset / 2);
  const qw = Math.cos(angleOffset / 2);
  const quat: [number, number, number, number] = quaternionOverride ?? [0, 0, qz, qw];

  for (const d of offsets) {
    const pos: [number, number, number] = [
      basePosition[0] + nx * d,
      basePosition[1] + ny * d,
      basePosition[2] + nz * d,
    ];
    const testParts: Record<string, PlacedPart> = {
      ...parts,
      [tempId]: {
        instanceId: tempId,
        partTypeId: candidatePartTypeId,
        color: candidateColor,
        rootTransform: {
          position: pos,
          quaternion: quat,
        },
        parentConnection: null,
        secondaryConstraints: [],
      },
    };
    const solved = solveSceneGraph(testParts, catalog);
    if (!hasPartInterference(tempId, testParts, solved, catalog)) {
      return { position: pos, hasCollision: false };
    }
  }

  return { position: basePosition, hasCollision: true };
}
