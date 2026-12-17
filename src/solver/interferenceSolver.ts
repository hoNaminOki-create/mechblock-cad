import * as THREE from 'three';
import { STUD_PITCH } from '../catalog/partsCatalog';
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
} from '../types/cad';
import { rerootSubtreeAt, solveSceneGraph } from './sceneGraph';

const AXIS_DOT_THRESHOLD = 0.99;
const COAXIAL_RADIAL_TOL_MM = 0.6;
const GEAR_AXIAL_TOL_MM = 5.0;
const GEAR_RADIAL_TOL_MM = 0.75;

function isValidMatingTypePair(typeA: ConnectorType, typeB: ConnectorType): boolean {
  const pair = [typeA, typeB].sort().join('+');
  return (
    pair === 'AXLE+AXLE_HOLE' ||
    pair === 'AXLE+PIN_HOLE' ||
    pair === 'AXLE_HOLE+PIN' ||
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
  solvedA: SolvedPart,
  solvedB: SolvedPart,
): boolean {
  const checkConstraints = (
    owner: PlacedPart,
    ownerDef: PartDefinition,
    ownerSolved: SolvedPart,
    target: PlacedPart,
    targetDef: PartDefinition,
    targetSolved: SolvedPart,
  ): boolean => {
    for (const sc of owner.secondaryConstraints) {
      if (sc.targetInstanceId !== target.instanceId) continue;
      if (sc.kind === 'slider_mate') return true;
      const connOwner = ownerDef.connectors.find((c) => c.id === sc.myConnectorId);
      const connTarget = targetDef.connectors.find((c) => c.id === sc.targetConnectorId);
      if (connOwner && connTarget && isValidMatingTypePair(connOwner.type, connTarget.type)) {
        return true;
      }
      // If two beams are connected by a secondary constraint across separate Z layers
      // (e.g. coupler at z=+16mm and rocker at z=+8mm), allow them without collision false positive.
      const scOwner = ownerSolved.connectors[sc.myConnectorId];
      const scTarget = targetSolved.connectors[sc.targetConnectorId];
      if (scOwner && scTarget) {
        const ax = new THREE.Vector3(...scOwner.worldAxis).normalize();
        const diff = new THREE.Vector3(...scTarget.worldPosition).sub(
          new THREE.Vector3(...scOwner.worldPosition),
        );
        if (Math.abs(diff.dot(ax)) >= 7.0) {
          return true;
        }
      }
    }
    return false;
  };

  return (
    checkConstraints(partA, defA, solvedA, partB, defB, solvedB) ||
    checkConstraints(partB, defB, solvedB, partA, defA, solvedA)
  );
}

function isBevelLikeGear(def: PartDefinition): boolean {
  const kind = def.geometrySpec?.kind;
  const variant = def.geometrySpec?.variant;
  return (
    kind === 'knob_wheel' ||
    (kind === 'bevel_gear' &&
      (variant === 'bevel' || variant === 'double_bevel' || variant === 'crown'))
  );
}

function isWormGear(def: PartDefinition): boolean {
  return def.geometrySpec?.kind === 'worm_gear';
}

function areMeshingGears(
  defA: PartDefinition,
  defB: PartDefinition,
  solvedA: SolvedPart,
  solvedB: SolvedPart,
): boolean {
  if (defA.category !== 'gear' || defB.category !== 'gear') return false;
  const gearDefA = defA.connectors.find((c) => c.type === 'GEAR' && c.gearParams);
  const gearDefB = defB.connectors.find((c) => c.type === 'GEAR' && c.gearParams);
  if (!gearDefA?.gearParams || !gearDefB?.gearParams) return false;

  const scA = solvedA.connectors[gearDefA.id];
  const scB = solvedB.connectors[gearDefB.id];
  if (!scA || !scB) return false;

  const axA = new THREE.Vector3(...scA.worldAxis).normalize();
  const axB = new THREE.Vector3(...scB.worldAxis).normalize();
  const posA = new THREE.Vector3(...scA.worldPosition);
  const posB = new THREE.Vector3(...scB.worldPosition);
  const diff = posB.clone().sub(posA);
  const dot = axA.dot(axB);

  // 1. Parallel spur / coplanar gears
  if (Math.abs(dot) >= AXIS_DOT_THRESHOLD) {
    if (isWormGear(defA) || isWormGear(defB)) return false;
    const axial = Math.abs(diff.dot(axA));
    if (axial > GEAR_AXIAL_TOL_MM) return false;
    const radial = diff.sub(axA.clone().multiplyScalar(diff.dot(axA))).length();
    const expected = gearDefA.gearParams.pitchRadius + gearDefB.gearParams.pitchRadius;
    return Math.abs(radial - expected) <= GEAR_RADIAL_TOL_MM;
  }

  // 2. 90-degree orthogonal bevel / double-bevel / crown / knob gears or worm-spur
  if (Math.abs(dot) <= 0.08) {
    const cross = new THREE.Vector3().crossVectors(axA, axB);
    const crossLen = cross.length();
    if (crossLen < 1e-4) return false;
    const axisDist = Math.abs(diff.dot(cross)) / crossLen;

    const denom = 1 - dot * dot;
    const dDotA = diff.dot(axA);
    const dDotB = diff.dot(axB);
    const s = (dDotA - dot * dDotB) / denom;
    const t = (dot * dDotA - dDotB) / denom;
    const closestA = posA.clone().addScaledVector(axA, s);
    const closestB = posB.clone().addScaledVector(axB, t);
    const intersection = closestA.clone().add(closestB).multiplyScalar(0.5);

    if (isBevelLikeGear(defA) && isBevelLikeGear(defB)) {
      if (axisDist > 1.5) return false;
      const distA = posA.distanceTo(intersection);
      const distB = posB.distanceTo(intersection);
      return (
        Math.abs(distA - gearDefB.gearParams.pitchRadius) <= 2.2 &&
        Math.abs(distB - gearDefA.gearParams.pitchRadius) <= 2.2
      );
    }

    if (isWormGear(defA) !== isWormGear(defB)) {
      const wormPos = isWormGear(defA) ? posA : posB;
      const wormAxis = isWormGear(defA) ? axA : axB;
      const wormClosest = isWormGear(defA) ? closestA : closestB;
      const wormDef = isWormGear(defA) ? defA : defB;
      const spurPos = isWormGear(defA) ? posB : posA;
      const spurAxis = isWormGear(defA) ? axB : axA;
      const spurClosest = isWormGear(defA) ? closestB : closestA;
      const spurParams = isWormGear(defA) ? gearDefB.gearParams : gearDefA.gearParams;
      const wormParams = isWormGear(defA) ? gearDefA.gearParams : gearDefB.gearParams;

      const axialOnSpur = Math.abs(spurClosest.clone().sub(spurPos).dot(spurAxis));
      const axialOnWorm = Math.abs(wormClosest.clone().sub(wormPos).dot(wormAxis));
      const wormHalfLen = (wormDef.lengthStuds * STUD_PITCH) / 2 + 1.5;
      if (axialOnSpur > 5.0 || axialOnWorm > wormHalfLen) return false;

      const expectedDist = spurParams.pitchRadius + wormParams.pitchRadius;
      return Math.abs(axisDist - expectedDist) <= 1.5;
    }
  }

  return false;
}

function isPinOrAxleInHole(
  pinPart: PlacedPart,
  pinDef: PartDefinition,
  pinSolved: SolvedPart,
  otherDef: PartDefinition,
  otherSolved: SolvedPart,
): boolean {
  if (pinDef.category !== 'pin' && pinDef.category !== 'axle') return false;
  const firstPinConn = Object.values(pinSolved.connectors)[0];
  if (!firstPinConn) return false;

  const pinPos = new THREE.Vector3(...pinSolved.worldTransform.position);
  const pinAxis = new THREE.Vector3(...firstPinConn.worldAxis).normalize();
  const halfLen = (pinDef.lengthStuds * 8.0) / 2 + 1.0;

  for (const connDef of otherDef.connectors) {
    if (connDef.type !== 'PIN_HOLE' && connDef.type !== 'AXLE_HOLE') continue;
    const sc = otherSolved.connectors[connDef.id];
    if (!sc) continue;

    const holeAxis = new THREE.Vector3(...sc.worldAxis).normalize();
    if (Math.abs(pinAxis.dot(holeAxis)) < AXIS_DOT_THRESHOLD) continue;

    const holePos = new THREE.Vector3(...sc.worldPosition);
    const diff = holePos.sub(pinPos);
    const axialDist = Math.abs(diff.dot(pinAxis));
    if (axialDist > halfLen) continue;

    const radialDist = diff.sub(pinAxis.clone().multiplyScalar(diff.dot(pinAxis))).length();
    if (radialDist <= COAXIAL_RADIAL_TOL_MM) {
      return true;
    }
  }

  void pinPart;
  return false;
}

function shouldExcludePair(
  partA: PlacedPart,
  partB: PlacedPart,
  defA: PartDefinition,
  defB: PartDefinition,
  solvedA: SolvedPart,
  solvedB: SolvedPart,
): boolean {
  if (isLegitimateDirectMate(partA, partB, defA, defB)) return true;
  if (hasSecondaryLink(partA, partB, defA, defB, solvedA, solvedB)) return true;
  if (areMeshingGears(defA, defB, solvedA, solvedB)) return true;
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
): InterferencePair[] {
  const partList = Object.values(parts);
  if (partList.length < 2) return [];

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
  const isThinBeam = Boolean(otherDef.geometrySpec?.thin);
  if (!isThinBeam) return 0;

  const pinLen = pinConnDef.length ?? STUD_PITCH;
  if (pinLen < 7.0) return 0;

  const z = pinConnDef.localPosition[2];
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
): { slideOffset: number; flipped: boolean; hasCollision: boolean } {
  const parentPart = parts[parentInstanceId];
  const parentDef = parentPart ? catalog[parentPart.partTypeId] : undefined;
  const childDef = catalog[candidatePartTypeId];
  const parentConn = parentDef?.connectors.find((c) => c.id === parentConnectorId);
  const myConn = childDef?.connectors.find((c) => c.id === myConnectorId);

  if (!parentPart || !parentConn || !myConn || !childDef || !parentDef) {
    return { slideOffset: preferredSlide, flipped: preferredFlipped, hasCollision: false };
  }

  const isPinHoleMate =
    (parentConn.type === 'PIN' && myConn.type === 'PIN_HOLE') ||
    (parentConn.type === 'PIN_HOLE' && myConn.type === 'PIN');
  const isNoSlideMate =
    (parentConn.type === 'WHEEL_RIM' && myConn.type === 'TIRE_BORE') ||
    (parentConn.type === 'TIRE_BORE' && myConn.type === 'WHEEL_RIM') ||
    (parentConn.type === 'STUD' && myConn.type === 'ANTI_STUD') ||
    (parentConn.type === 'ANTI_STUD' && myConn.type === 'STUD');

  const rawCandidates: { slideOffset: number; flipped: boolean }[] = [];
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
      { slideOffset: 0, flipped: preferredFlipped },
      { slideOffset: 0, flipped: !preferredFlipped },
    );
  } else if (isNoSlideMate) {
    rawCandidates.push(
      { slideOffset: preferredSlide, flipped: preferredFlipped },
      { slideOffset: preferredSlide, flipped: !preferredFlipped },
    );
  } else if (parentConn.type === 'PIN_HOLE' && myConn.type === 'PIN_HOLE') {
    const slides = [
      preferredSlide,
      preferredSlide > 0 ? -STUD_PITCH : STUD_PITCH,
      STUD_PITCH * 2,
      -STUD_PITCH * 2,
      STUD_PITCH * 3,
      -STUD_PITCH * 3,
    ];
    for (const s of slides) {
      rawCandidates.push({ slideOffset: s, flipped: preferredFlipped });
    }
    for (const s of slides.slice(0, 4)) {
      rawCandidates.push({ slideOffset: s, flipped: !preferredFlipped });
    }
  } else {
    rawCandidates.push(
      { slideOffset: preferredSlide, flipped: preferredFlipped },
      { slideOffset: preferredSlide, flipped: !preferredFlipped },
      { slideOffset: preferredSlide + STUD_PITCH, flipped: preferredFlipped },
      { slideOffset: preferredSlide - STUD_PITCH, flipped: preferredFlipped },
      { slideOffset: preferredSlide + STUD_PITCH * 2, flipped: preferredFlipped },
      { slideOffset: preferredSlide - STUD_PITCH * 2, flipped: preferredFlipped },
    );
  }

  const seen = new Set<string>();
  const candidates = rawCandidates.filter((c) => {
    const k = `${c.slideOffset.toFixed(2)}_${c.flipped}`;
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
        angleOffset: preferredAngle,
        slideOffset: cand.slideOffset,
        flipped: cand.flipped,
      };
      if (parentConnWorld && movingConnWorld) {
        const deltaMat = computeConnectorSnapDelta(
          parentConnWorld,
          movingConnWorld,
          preferredAngle,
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
        return { slideOffset: cand.slideOffset, flipped: cand.flipped, hasCollision: false };
      }
    }

    return { slideOffset: preferredSlide, flipped: preferredFlipped, hasCollision: true };
  }

  const tempId = '__collision_probe__';
  for (const cand of candidates) {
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
          angleOffset: preferredAngle,
          slideOffset: cand.slideOffset,
          flipped: cand.flipped,
        },
        secondaryConstraints: [],
      },
    };
    const solved = solveSceneGraph(testParts, catalog);
    if (!hasPartInterference(tempId, testParts, solved, catalog)) {
      return { slideOffset: cand.slideOffset, flipped: cand.flipped, hasCollision: false };
    }
  }

  return { slideOffset: preferredSlide, flipped: preferredFlipped, hasCollision: true };
}

/**
 * Finds the nearest non-colliding Z-layer for placing a free root part.
 */
export function findCollisionFreeRootPosition(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  candidatePartTypeId: string,
  candidateColor: string,
  basePosition: [number, number, number],
  angleOffset: number,
): { position: [number, number, number]; hasCollision: boolean } {
  const zOffsets = [0, STUD_PITCH, -STUD_PITCH, STUD_PITCH * 2, -STUD_PITCH * 2, STUD_PITCH * 3, -STUD_PITCH * 3];
  const tempId = '__collision_probe_root__';
  const qz = Math.sin(angleOffset / 2);
  const qw = Math.cos(angleOffset / 2);

  for (const dz of zOffsets) {
    const pos: [number, number, number] = [basePosition[0], basePosition[1], basePosition[2] + dz];
    const testParts: Record<string, PlacedPart> = {
      ...parts,
      [tempId]: {
        instanceId: tempId,
        partTypeId: candidatePartTypeId,
        color: candidateColor,
        rootTransform: {
          position: pos,
          quaternion: [0, 0, qz, qw],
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
