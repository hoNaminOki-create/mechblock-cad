import * as THREE from 'three';
import { STUD_PITCH } from '../catalog/partsCatalog';
import { getPartCollisionGeometry } from '../scene/partGeometries';
import type {
  InterferencePair,
  PartDefinition,
  PlacedPart,
  SolvedPart,
  SolvedScene,
} from '../types/cad';
import { solveSceneGraph } from './sceneGraph';

const AXIS_DOT_THRESHOLD = 0.99;
const COAXIAL_RADIAL_TOL_MM = 0.6;
const GEAR_AXIAL_TOL_MM = 5.0;
const GEAR_RADIAL_TOL_MM = 0.75;

function isDirectParentChild(a: PlacedPart, b: PlacedPart): boolean {
  return (
    a.parentConnection?.parentInstanceId === b.instanceId ||
    b.parentConnection?.parentInstanceId === a.instanceId
  );
}

function hasSecondaryLink(a: PlacedPart, b: PlacedPart): boolean {
  return (
    a.secondaryConstraints.some((sc) => sc.targetInstanceId === b.instanceId) ||
    b.secondaryConstraints.some((sc) => sc.targetInstanceId === a.instanceId)
  );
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
  if (Math.abs(axA.dot(axB)) < AXIS_DOT_THRESHOLD) return false;

  const posA = new THREE.Vector3(...scA.worldPosition);
  const posB = new THREE.Vector3(...scB.worldPosition);
  const diff = posB.clone().sub(posA);
  const axial = Math.abs(diff.dot(axA));
  if (axial > GEAR_AXIAL_TOL_MM) return false;

  const radial = diff.sub(axA.clone().multiplyScalar(diff.dot(axA))).length();
  const expected = gearDefA.gearParams.pitchRadius + gearDefB.gearParams.pitchRadius;
  return Math.abs(radial - expected) <= GEAR_RADIAL_TOL_MM;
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
  if (isDirectParentChild(partA, partB)) return true;
  if (hasSecondaryLink(partA, partB)) return true;
  if (areMeshingGears(defA, defB, solvedA, solvedB)) return true;
  if (isPinOrAxleInHole(partA, defA, solvedA, defB, solvedB)) return true;
  if (isPinOrAxleInHole(partB, defB, solvedB, defA, solvedA)) return true;
  return false;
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
 * Finds the nearest non-colliding `(slideOffset, flipped)` when snapping a part onto a connector.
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
): { slideOffset: number; flipped: boolean; hasCollision: boolean } {
  const parentPart = parts[parentInstanceId];
  const parentDef = parentPart ? catalog[parentPart.partTypeId] : undefined;
  const childDef = catalog[candidatePartTypeId];
  const parentConn = parentDef?.connectors.find((c) => c.id === parentConnectorId);
  const myConn = childDef?.connectors.find((c) => c.id === myConnectorId);

  if (!parentPart || !parentConn || !myConn) {
    return { slideOffset: preferredSlide, flipped: preferredFlipped, hasCollision: false };
  }

  const candidates: { slideOffset: number; flipped: boolean }[] = [];
  if (parentConn.type === 'PIN_HOLE' && myConn.type === 'PIN_HOLE') {
    const slides = [
      preferredSlide,
      preferredSlide > 0 ? -STUD_PITCH : STUD_PITCH,
      STUD_PITCH * 2,
      -STUD_PITCH * 2,
      STUD_PITCH * 3,
      -STUD_PITCH * 3,
    ];
    for (const s of slides) {
      candidates.push({ slideOffset: s, flipped: preferredFlipped });
    }
  } else {
    candidates.push(
      { slideOffset: preferredSlide, flipped: preferredFlipped },
      { slideOffset: preferredSlide, flipped: !preferredFlipped },
      { slideOffset: preferredSlide + STUD_PITCH, flipped: preferredFlipped },
      { slideOffset: preferredSlide - STUD_PITCH, flipped: preferredFlipped },
      { slideOffset: preferredSlide + STUD_PITCH * 2, flipped: preferredFlipped },
      { slideOffset: preferredSlide - STUD_PITCH * 2, flipped: preferredFlipped },
    );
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
