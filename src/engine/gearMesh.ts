import * as THREE from 'three';
import type { ConnectorDef, PartDefinition, PlacedPart, SolvedScene } from '../types/cad';

export const GEAR_AXIS_PARALLEL_DOT = 0.99;
export const GEAR_AXIAL_TOLERANCE_MM = 5.0;
export const GEAR_RADIAL_TOLERANCE_MM = 0.75;
export const GEAR_SNAP_CAPTURE_MM = 6.5;

export interface GearConnectorSpec {
  connector: ConnectorDef;
  teeth: number;
  module: number;
  pitchRadius: number;
  isBevelLike: boolean;
  isCrown: boolean;
  isKnob: boolean;
  isWorm: boolean;
}

export interface GearNodeInfo {
  instanceId: string;
  partTypeId: string;
  connectorId: string;
  teeth: number;
  module: number;
  pitchRadius: number;
  isBevelLike: boolean;
  isCrown?: boolean;
  isKnob?: boolean;
  isWorm: boolean;
  lengthStuds: number;
  position: THREE.Vector3;
  axis: THREE.Vector3;
  worldMatrix: THREE.Matrix4;
}

export type GearMeshKind = 'parallel' | 'bevel90' | 'bevel_angled' | 'worm';

export interface GearMeshRelation {
  kind: GearMeshKind;
  ratio: number;
  idealCenterDist: number;
  actualCenterDist: number;
  centerDistError: number;
}

export interface GearMeshSnapResult {
  refInstanceId: string;
  refTeeth: number;
  movingTeeth: number;
  idealCenterDist: number;
  snappedCenter: [number, number, number];
  snappedQuaternion: [number, number, number, number];
  pitchContactPoint: [number, number, number];
  snappedAxis: [number, number, number];
  deltaAngleRad: number;
}

export interface MeshedGearPartnerInfo {
  partnerId: string;
  partnerName: string;
  partnerTeeth: number;
  myTeeth: number;
  kind: GearMeshRelation['kind'];
  ratio: number;
  idealCenterDist: number;
  actualCenterDist: number;
  centerDistError: number;
}

function normalizeAngleRad(rad: number): number {
  return Math.atan2(Math.sin(rad), Math.cos(rad));
}

function buildConnectorLocalMat(c: ConnectorDef): THREE.Matrix4 {
  if (c.localMatrix && c.localMatrix.length === 16) {
    return new THREE.Matrix4().fromArray(c.localMatrix);
  }
  const zAxis = new THREE.Vector3(...c.localDirection);
  if (zAxis.lengthSq() < 1e-8) zAxis.set(0, 0, 1);
  else zAxis.normalize();

  const upHint = new THREE.Vector3(...(c.localUp ?? [0, 1, 0]));
  const xAxis = new THREE.Vector3().crossVectors(upHint, zAxis);
  if (xAxis.lengthSq() < 1e-8) {
    const altUp = Math.abs(zAxis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    xAxis.crossVectors(altUp, zAxis);
  }
  xAxis.normalize();
  const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
  const mat = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  mat.setPosition(...c.localPosition);
  return mat;
}

export function isBevelLikeGearDef(def: PartDefinition): boolean {
  const kind = def.geometrySpec?.kind;
  const variant = def.geometrySpec?.variant;
  return (
    kind === 'knob_wheel' ||
    kind === 'crown_gear' ||
    kind === 'differential' ||
    (kind === 'bevel_gear' &&
      (variant === 'bevel' || variant === 'double_bevel' || variant === 'crown'))
  );
}

export function isCrownGearDef(def: PartDefinition): boolean {
  return def.geometrySpec?.kind === 'crown_gear' || def.geometrySpec?.variant === 'crown';
}

export function isKnobWheelDef(def: PartDefinition): boolean {
  return def.geometrySpec?.kind === 'knob_wheel';
}

export function isWormGearDef(def: PartDefinition): boolean {
  return def.geometrySpec?.kind === 'worm_gear';
}

export function getGearConnectorSpec(def: PartDefinition | undefined): GearConnectorSpec | null {
  if (!def) return null;
  const conn = def.connectors.find((c) => c.type === 'GEAR' && c.gearParams);
  if (!conn?.gearParams) return null;
  const module = conn.gearParams.module ?? 1.0;
  const pitchRadius = conn.gearParams.pitchRadius ?? (conn.gearParams.teeth * module) / 2;
  return {
    connector: conn,
    teeth: conn.gearParams.teeth,
    module,
    pitchRadius,
    isBevelLike: isBevelLikeGearDef(def),
    isCrown: isCrownGearDef(def),
    isKnob: isKnobWheelDef(def),
    isWorm: isWormGearDef(def),
  };
}

/**
 * Computes the ideal pitch-circle center-to-center distance (mm) between two gears:
 * - Parallel spur / double-bevel / turntable / diff: rA + rB
 * - Worm + spur (90° skew): rWorm + rSpur
 * - Orthogonal 90° bevel-like gears: hypot(rA, rB)
 */
export function computeIdealGearCenterDistance(
  defA: PartDefinition | undefined,
  defB: PartDefinition | undefined,
  arrangement: 'parallel' | 'bevel90' = 'parallel',
): number | null {
  const specA = getGearConnectorSpec(defA);
  const specB = getGearConnectorSpec(defB);
  if (!specA || !specB) return null;
  if (specA.isWorm && specB.isWorm) return null;
  if (specA.isWorm !== specB.isWorm) {
    return specA.pitchRadius + specB.pitchRadius;
  }
  if (Math.abs(specA.module - specB.module) > 0.05) return null;
  if (arrangement === 'bevel90') {
    if (!specA.isBevelLike || !specB.isBevelLike) return null;
    return Math.hypot(specA.pitchRadius, specB.pitchRadius);
  }
  return specA.pitchRadius + specB.pitchRadius;
}

export function collectGearNodes(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  solvedScene: SolvedScene,
): GearNodeInfo[] {
  const gearNodes: GearNodeInfo[] = [];
  for (const part of Object.values(parts)) {
    const def = catalog[part.partTypeId];
    const solvedPart = solvedScene[part.instanceId];
    if (!def || !solvedPart) continue;
    const isBevelLike = isBevelLikeGearDef(def);
    const isCrown = isCrownGearDef(def);
    const isKnob = isKnobWheelDef(def);
    const isWorm = isWormGearDef(def);
    for (const connDef of def.connectors) {
      if (connDef.type === 'GEAR' && connDef.gearParams) {
        const sc = solvedPart.connectors[connDef.id];
        if (!sc) continue;
        const module = connDef.gearParams.module ?? 1.0;
        const pitchRadius =
          connDef.gearParams.pitchRadius ?? (connDef.gearParams.teeth * module) / 2;
        gearNodes.push({
          instanceId: part.instanceId,
          partTypeId: part.partTypeId,
          connectorId: connDef.id,
          teeth: connDef.gearParams.teeth,
          module,
          pitchRadius,
          isBevelLike,
          isCrown,
          isKnob,
          isWorm,
          lengthStuds: def.lengthStuds,
          position: new THREE.Vector3(...sc.worldPosition),
          axis: new THREE.Vector3(...sc.worldAxis).normalize(),
          worldMatrix: sc.worldMatrix.clone(),
        });
      }
    }
  }
  return gearNodes;
}

export function computeAxisIntersection(
  posA: THREE.Vector3,
  axA: THREE.Vector3,
  posB: THREE.Vector3,
  axB: THREE.Vector3,
): {
  intersection: THREE.Vector3;
  closestA: THREE.Vector3;
  closestB: THREE.Vector3;
  axisDist: number;
} | null {
  const dot = axA.dot(axB);
  const cross = new THREE.Vector3().crossVectors(axA, axB);
  const crossLen = cross.length();
  if (crossLen < 1e-4) return null;
  const diff = posB.clone().sub(posA);
  const axisDist = Math.abs(diff.dot(cross)) / crossLen;
  const denom = 1 - dot * dot;
  if (denom < 1e-4) return null;
  const dDotA = diff.dot(axA);
  const dDotB = diff.dot(axB);
  const s = (dDotA - dot * dDotB) / denom;
  const t = (dot * dDotA - dDotB) / denom;
  const cA = posA.clone().addScaledVector(axA, s);
  const cB = posB.clone().addScaledVector(axB, t);
  return {
    intersection: cA.clone().add(cB).multiplyScalar(0.5),
    closestA: cA,
    closestB: cB,
    axisDist,
  };
}

interface NonParallelContactResult {
  contactPoint: THREE.Vector3;
  contactGap: number;
  idealCenterDist: number;
  actualCenterDist: number;
  sign: number;
}

function canMeshNonParallel(cur: GearNodeInfo, neighbor: GearNodeInfo, absDot: number): boolean {
  if (cur.isWorm || neighbor.isWorm) return false;
  if (Math.abs(cur.module - neighbor.module) > 0.05) return false;
  const curIsKnob = Boolean(cur.isKnob || cur.partTypeId.includes('knob_wheel'));
  const neiIsKnob = Boolean(neighbor.isKnob || neighbor.partTypeId.includes('knob_wheel'));
  if (curIsKnob || neiIsKnob) {
    return curIsKnob && neiIsKnob && absDot <= 0.25;
  }
  const curIsCrown = Boolean(cur.isCrown || cur.partTypeId.includes('crown'));
  const neiIsCrown = Boolean(neighbor.isCrown || neighbor.partTypeId.includes('crown'));
  if (curIsCrown || neiIsCrown) return true;
  if (cur.isBevelLike && neighbor.isBevelLike) return true;
  // A bevel/double-bevel gear can also transmit orthogonally with a spur gear when pitch circles meet
  if ((cur.isBevelLike || neighbor.isBevelLike) && absDot <= 0.25) return true;
  return false;
}

function computeNonParallelGearContact(
  cur: GearNodeInfo,
  neighbor: GearNodeInfo,
): NonParallelContactResult | null {
  const res = computeAxisIntersection(
    cur.position,
    cur.axis,
    neighbor.position,
    neighbor.axis,
  );
  if (!res) return null;
  const { intersection, axisDist } = res;
  if (axisDist > 2.6) return null;

  const actualCenterDist = cur.position.distanceTo(neighbor.position);
  if (actualCenterDist < Math.max(cur.pitchRadius, neighbor.pitchRadius) * 0.65) {
    return null;
  }

  const offset1 = cur.position.clone().sub(intersection);
  const offset2 = neighbor.position.clone().sub(intersection);
  const proj1 = offset1.dot(cur.axis);
  const proj2 = offset2.dot(neighbor.axis);

  const e1Candidates =
    Math.abs(proj1) < 1.0
      ? [cur.axis.clone(), cur.axis.clone().negate()]
      : [cur.axis.clone().multiplyScalar(proj1 >= 0 ? 1 : -1)];
  const e2Candidates =
    Math.abs(proj2) < 1.0
      ? [neighbor.axis.clone(), neighbor.axis.clone().negate()]
      : [neighbor.axis.clone().multiplyScalar(proj2 >= 0 ? 1 : -1)];

  let bestGap = Infinity;
  let bestP: THREE.Vector3 | null = null;
  let bestIdealCenterDist = Math.hypot(cur.pitchRadius, neighbor.pitchRadius);

  for (const e1 of e1Candidates) {
    for (const e2 of e2Candidates) {
      const cosT = e1.dot(e2);
      const n1 = e2.clone().addScaledVector(e1, -cosT);
      const n2 = e1.clone().addScaledVector(e2, -cosT);
      if (n1.lengthSq() < 1e-6 || n2.lengthSq() < 1e-6) continue;
      n1.normalize();
      n2.normalize();

      const q1 = cur.position.clone().addScaledVector(n1, cur.pitchRadius);
      const q2 = neighbor.position.clone().addScaledVector(n2, neighbor.pitchRadius);
      const gap = q1.distanceTo(q2);
      if (gap < bestGap) {
        bestGap = gap;
        bestP = q1.clone().add(q2).multiplyScalar(0.5);

        const sinT = Math.sqrt(Math.max(1e-4, 1 - cosT * cosT));
        const d1Ideal = (neighbor.pitchRadius + cur.pitchRadius * cosT) / sinT;
        const d2Ideal = (cur.pitchRadius + neighbor.pitchRadius * cosT) / sinT;
        bestIdealCenterDist = e1
          .clone()
          .multiplyScalar(d1Ideal)
          .distanceTo(e2.clone().multiplyScalar(d2Ideal));
      }
    }
  }

  if (!bestP || bestGap > 3.2) return null;

  const rCur = bestP.clone().sub(cur.position);
  const rNei = bestP.clone().sub(neighbor.position);
  const tCur = new THREE.Vector3().crossVectors(cur.axis, rCur);
  const tNei = new THREE.Vector3().crossVectors(neighbor.axis, rNei);
  if (tCur.lengthSq() < 1e-6 || tNei.lengthSq() < 1e-6) return null;

  const sign = tCur.dot(tNei) >= 0 ? 1 : -1;
  return {
    contactPoint: bestP,
    contactGap: bestGap,
    idealCenterDist: bestIdealCenterDist,
    actualCenterDist,
    sign,
  };
}

/**
 * Evaluates whether two gear nodes mesh based on their axis alignment and pitch-circle
 * center-to-center distance (`rA + rB` for parallel spur, 90°/angled bevel intersection, or worm skew distance).
 */
export function evaluateGearPairMesh(
  cur: GearNodeInfo,
  neighbor: GearNodeInfo,
): GearMeshRelation | null {
  const axisDot = cur.axis.dot(neighbor.axis);
  const absDot = Math.abs(axisDot);

  // 1. Parallel coplanar spur / double-bevel / turntable / differential gears
  if (absDot >= GEAR_AXIS_PARALLEL_DOT) {
    if (cur.isWorm || neighbor.isWorm) return null;
    if (Math.abs(cur.module - neighbor.module) > 0.05) return null;
    const diff = neighbor.position.clone().sub(cur.position);
    const axialOffset = Math.abs(diff.dot(cur.axis));
    if (axialOffset > GEAR_AXIAL_TOLERANCE_MM) return null;
    const perp = diff.addScaledVector(cur.axis, -diff.dot(cur.axis));
    const actualCenterDist = perp.length();
    const idealCenterDist = cur.pitchRadius + neighbor.pitchRadius;
    const centerDistError = Math.abs(actualCenterDist - idealCenterDist);
    if (centerDistError > GEAR_RADIAL_TOLERANCE_MM) return null;
    const axisSign = axisDot >= 0 ? 1 : -1;
    return {
      kind: 'parallel',
      ratio: -(cur.teeth / neighbor.teeth) * axisSign,
      idealCenterDist,
      actualCenterDist,
      centerDistError,
    };
  }

  // 2. Non-backdrivable worm gear driving a spur/bevel gear (~90° skew by r_worm + r_spur)
  if (absDot <= 0.12 && cur.isWorm && !neighbor.isWorm) {
    const res = computeAxisIntersection(
      cur.position,
      cur.axis,
      neighbor.position,
      neighbor.axis,
    );
    if (!res) return null;
    const { closestA, closestB, axisDist } = res;
    const axialOnSpur = Math.abs(closestB.clone().sub(neighbor.position).dot(neighbor.axis));
    const axialOnWorm = Math.abs(closestA.clone().sub(cur.position).dot(cur.axis));
    const wormHalfLen = (cur.lengthStuds * 8.0) / 2 + 1.5;
    if (axialOnSpur > 5.0 || axialOnWorm > wormHalfLen) return null;
    const idealCenterDist = cur.pitchRadius + neighbor.pitchRadius;
    const centerDistError = Math.abs(axisDist - idealCenterDist);
    if (centerDistError > 1.5) return null;

    const tSpur = new THREE.Vector3().crossVectors(
      neighbor.axis,
      closestA.clone().sub(closestB),
    );
    if (tSpur.lengthSq() < 1e-6) return null;
    const sign = tSpur.dot(cur.axis) >= 0 ? 1 : -1;
    return {
      kind: 'worm',
      ratio: sign * (1 / neighbor.teeth),
      idealCenterDist,
      actualCenterDist: axisDist,
      centerDistError,
    };
  }

  // 3. Generalized non-parallel gears (90° orthogonal & arbitrary angled intersecting bevel/crown/diff)
  if (absDot < 0.985 && canMeshNonParallel(cur, neighbor, absDot)) {
    const contact = computeNonParallelGearContact(cur, neighbor);
    if (!contact) return null;
    const kind: GearMeshKind = absDot <= 0.12 ? 'bevel90' : 'bevel_angled';
    return {
      kind,
      ratio: contact.sign * (cur.teeth / neighbor.teeth),
      idealCenterDist: contact.idealCenterDist,
      actualCenterDist: contact.actualCenterDist,
      centerDistError: contact.contactGap,
    };
  }

  return null;
}

/**
 * Computes the angular correction (radians around `targetNode.axis`) needed so
 * `targetNode`'s teeth interlock cleanly in the opposite valleys of `refNode`.
 */
export function computeGearPhaseDeltaRad(
  refNode: GearNodeInfo,
  targetNode: GearNodeInfo,
  relKind: 'parallel' | 'bevel90' | 'bevel_angled',
): number | null {
  const eA = refNode.worldMatrix.elements;
  const xA = new THREE.Vector3(eA[0], eA[1], eA[2]).normalize();
  const yA = new THREE.Vector3(eA[4], eA[5], eA[6]).normalize();
  const eB = targetNode.worldMatrix.elements;
  const xB = new THREE.Vector3(eB[0], eB[1], eB[2]).normalize();
  const yB = new THREE.Vector3(eB[4], eB[5], eB[6]).normalize();

  if (relKind === 'parallel') {
    const u = targetNode.position.clone().sub(refNode.position);
    u.addScaledVector(refNode.axis, -u.dot(refNode.axis));
    if (u.lengthSq() < 1e-6) return null;
    u.normalize();

    const thetaA = Math.atan2(u.dot(yA), u.dot(xA));
    const negU = u.clone().negate();
    const thetaB = Math.atan2(negU.dot(yB), negU.dot(xB));
    const s = refNode.axis.dot(targetNode.axis) >= 0 ? 1 : -1;
    const err = normalizeAngleRad(
      refNode.teeth * thetaA + s * targetNode.teeth * thetaB - Math.PI,
    );
    return Math.abs(err) > 1e-4 ? (s * err) / targetNode.teeth : 0;
  }

  const contact = computeNonParallelGearContact(refNode, targetNode);
  if (!contact) return null;

  const uA = contact.contactPoint.clone().sub(refNode.position);
  uA.addScaledVector(refNode.axis, -uA.dot(refNode.axis));
  const uB = contact.contactPoint.clone().sub(targetNode.position);
  uB.addScaledVector(targetNode.axis, -uB.dot(targetNode.axis));
  if (uA.lengthSq() < 1e-6 || uB.lengthSq() < 1e-6) return null;
  uA.normalize();
  uB.normalize();

  const tA = new THREE.Vector3().crossVectors(refNode.axis, uA);
  const tB = new THREE.Vector3().crossVectors(targetNode.axis, uB);
  const sNonPar = tA.dot(tB) >= 0 ? 1 : -1;
  const thetaA = Math.atan2(uA.dot(yA), uA.dot(xA));
  const thetaB = Math.atan2(uB.dot(yB), uB.dot(xB));
  const err = normalizeAngleRad(
    refNode.teeth * thetaA - sNonPar * targetNode.teeth * thetaB - Math.PI,
  );
  return Math.abs(err) > 1e-4 ? -(sNonPar * err) / targetNode.teeth : 0;
}

/**
 * Finds the best parallel gear center-to-center snap (`D = rA + rB`) near `candidateWorldMatrix`,
 * returning exact coplanar center coordinates, interlocked quaternion, and pitch contact point.
 */
export function findParallelGearMeshSnap(
  movingDef: PartDefinition,
  candidateWorldMatrix: THREE.Matrix4,
  existingParts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  solvedScene: SolvedScene,
  excludeIds?: Set<string>,
  captureRadiusMm = GEAR_SNAP_CAPTURE_MM,
): GearMeshSnapResult | null {
  const movingSpec = getGearConnectorSpec(movingDef);
  if (!movingSpec || movingSpec.isWorm) return null;

  const gearLocalMat = buildConnectorLocalMat(movingSpec.connector);
  const candConnWorld = new THREE.Matrix4().multiplyMatrices(candidateWorldMatrix, gearLocalMat);
  const ce = candConnWorld.elements;
  const candPos = new THREE.Vector3(ce[12], ce[13], ce[14]);
  const candAx = new THREE.Vector3(ce[8], ce[9], ce[10]).normalize();

  const gearNodes = collectGearNodes(existingParts, catalog, solvedScene);
  let bestScore = Infinity;
  let bestResult: GearMeshSnapResult | null = null;

  for (const refNode of gearNodes) {
    if (excludeIds?.has(refNode.instanceId)) continue;
    if (refNode.isWorm) continue;
    if (Math.abs(refNode.module - movingSpec.module) > 0.05) continue;

    const axisDot = refNode.axis.dot(candAx);
    const absDot = Math.abs(axisDot);

    // Orthogonal 90° bevel / crown / double-bevel snap
    if (
      absDot <= 0.25 &&
      ((movingSpec.isBevelLike &&
        refNode.isBevelLike &&
        movingSpec.isKnob === Boolean(refNode.isKnob)) ||
        ((movingSpec.isCrown || Boolean(refNode.isCrown)) &&
          !movingSpec.isKnob &&
          !Boolean(refNode.isKnob)))
    ) {
      const targetAx = candAx
        .clone()
        .addScaledVector(refNode.axis, -candAx.dot(refNode.axis));
      if (targetAx.lengthSq() > 1e-4) {
        targetAx.normalize();
        const delta = candPos.clone().sub(refNode.position);
        const signRef = delta.dot(refNode.axis) >= 0 ? 1 : -1;
        const signCand = delta.dot(targetAx) >= 0 ? 1 : -1;
        const snappedGearPos = refNode.position
          .clone()
          .addScaledVector(refNode.axis, signRef * movingSpec.pitchRadius)
          .addScaledVector(targetAx, signCand * refNode.pitchRadius);
        const snapErr = candPos.distanceTo(snappedGearPos);
        if (snapErr <= captureRadiusMm && snapErr < bestScore) {
          bestScore = snapErr;
          const alignQuat = new THREE.Quaternion().setFromUnitVectors(candAx, targetAx);
          const alignedPartMat = new THREE.Matrix4()
            .makeRotationFromQuaternion(alignQuat)
            .multiply(candidateWorldMatrix);
          const alignedConnWorld = new THREE.Matrix4().multiplyMatrices(alignedPartMat, gearLocalMat);
          const acPos = new THREE.Vector3().setFromMatrixPosition(alignedConnWorld);
          const shift = snappedGearPos.clone().sub(acPos);
          alignedPartMat.elements[12] += shift.x;
          alignedPartMat.elements[13] += shift.y;
          alignedPartMat.elements[14] += shift.z;
          alignedConnWorld.multiplyMatrices(alignedPartMat, gearLocalMat);

          const tempTargetNode: GearNodeInfo = {
            instanceId: '__snap_preview__',
            partTypeId: movingDef.id,
            connectorId: movingSpec.connector.id,
            teeth: movingSpec.teeth,
            module: movingSpec.module,
            pitchRadius: movingSpec.pitchRadius,
            isBevelLike: movingSpec.isBevelLike,
            isCrown: movingSpec.isCrown,
            isKnob: movingSpec.isKnob,
            isWorm: movingSpec.isWorm,
            lengthStuds: movingDef.lengthStuds,
            position: snappedGearPos,
            axis: targetAx.clone(),
            worldMatrix: alignedConnWorld,
          };

          const deltaAngleRad = computeGearPhaseDeltaRad(refNode, tempTargetNode, 'bevel90') ?? 0;
          let finalPartMat = alignedPartMat;
          if (Math.abs(deltaAngleRad) > 1e-6) {
            const rotAboutGearAxis = new THREE.Matrix4()
              .makeTranslation(snappedGearPos.x, snappedGearPos.y, snappedGearPos.z)
              .multiply(new THREE.Matrix4().makeRotationAxis(targetAx, deltaAngleRad))
              .multiply(
                new THREE.Matrix4().makeTranslation(
                  -snappedGearPos.x,
                  -snappedGearPos.y,
                  -snappedGearPos.z,
                ),
              );
            finalPartMat = new THREE.Matrix4().multiplyMatrices(rotAboutGearAxis, alignedPartMat);
          }

          const pos = new THREE.Vector3();
          const quat = new THREE.Quaternion();
          const scale = new THREE.Vector3();
          finalPartMat.decompose(pos, quat, scale);
          quat.normalize();

          const pitchContact = refNode.position
            .clone()
            .addScaledVector(refNode.axis, signRef * movingSpec.pitchRadius)
            .addScaledVector(targetAx, signCand * refNode.pitchRadius);

          bestResult = {
            refInstanceId: refNode.instanceId,
            refTeeth: refNode.teeth,
            movingTeeth: movingSpec.teeth,
            idealCenterDist: Math.hypot(refNode.pitchRadius, movingSpec.pitchRadius),
            snappedCenter: [pos.x, pos.y, pos.z],
            snappedQuaternion: [quat.x, quat.y, quat.z, quat.w],
            pitchContactPoint: [pitchContact.x, pitchContact.y, pitchContact.z],
            snappedAxis: [targetAx.x, targetAx.y, targetAx.z],
            deltaAngleRad,
          };
        }
      }
      continue;
    }

    if (absDot < 0.95) continue;

    const diff = candPos.clone().sub(refNode.position);
    const axialDist = Math.abs(diff.dot(refNode.axis));
    if (axialDist > 12.0) continue;

    const radialVec = diff.clone().addScaledVector(refNode.axis, -diff.dot(refNode.axis));
    const radialDist = radialVec.length();
    if (radialDist < 1e-4) continue;

    const idealCenterDist = refNode.pitchRadius + movingSpec.pitchRadius;
    const radialErr = Math.abs(radialDist - idealCenterDist);
    if (radialErr > captureRadiusMm) continue;

    const score = radialErr + axialDist * 0.15;
    if (score >= bestScore) continue;
    bestScore = score;

    // Build stable orthonormal basis in refNode's gear plane anchored to world axes
    const refHint =
      Math.abs(refNode.axis.x) < 0.9
        ? new THREE.Vector3(1, 0, 0)
        : new THREE.Vector3(0, 1, 0);
    const b1 = refHint
      .clone()
      .addScaledVector(refNode.axis, -refHint.dot(refNode.axis))
      .normalize();
    const b2 = new THREE.Vector3().crossVectors(refNode.axis, b1).normalize();

    let ang = Math.atan2(radialVec.dot(b2), radialVec.dot(b1));
    const nearestCardinal = Math.round(ang / (Math.PI / 2)) * (Math.PI / 2);
    if (Math.abs(ang - nearestCardinal) <= (6 * Math.PI) / 180) {
      ang = nearestCardinal;
    } else {
      const nearest15 = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
      if (Math.abs(ang - nearest15) <= (4 * Math.PI) / 180) {
        ang = nearest15;
      }
    }

    const u = b1
      .clone()
      .multiplyScalar(Math.cos(ang))
      .addScaledVector(b2, Math.sin(ang))
      .normalize();
    const snappedGearPos = refNode.position.clone().addScaledVector(u, idealCenterDist);

    // Align candidate part matrix so its GEAR connector sits cleanly on snappedGearPos & coplanar
    const targetAx = axisDot >= 0 ? refNode.axis : refNode.axis.clone().negate();
    const alignQuat = new THREE.Quaternion().setFromUnitVectors(candAx, targetAx);
    const alignedPartMat = new THREE.Matrix4()
      .makeRotationFromQuaternion(alignQuat)
      .multiply(candidateWorldMatrix);
    const alignedConnWorld = new THREE.Matrix4().multiplyMatrices(alignedPartMat, gearLocalMat);
    const acPos = new THREE.Vector3().setFromMatrixPosition(alignedConnWorld);
    const shift = snappedGearPos.clone().sub(acPos);
    alignedPartMat.elements[12] += shift.x;
    alignedPartMat.elements[13] += shift.y;
    alignedPartMat.elements[14] += shift.z;
    alignedConnWorld.multiplyMatrices(alignedPartMat, gearLocalMat);

    const tempTargetNode: GearNodeInfo = {
      instanceId: '__snap_preview__',
      partTypeId: movingDef.id,
      connectorId: movingSpec.connector.id,
      teeth: movingSpec.teeth,
      module: movingSpec.module,
      pitchRadius: movingSpec.pitchRadius,
      isBevelLike: movingSpec.isBevelLike,
      isWorm: movingSpec.isWorm,
      lengthStuds: movingDef.lengthStuds,
      position: snappedGearPos,
      axis: targetAx.clone().normalize(),
      worldMatrix: alignedConnWorld,
    };

    const deltaAngleRad = computeGearPhaseDeltaRad(refNode, tempTargetNode, 'parallel') ?? 0;
    let finalPartMat = alignedPartMat;
    if (Math.abs(deltaAngleRad) > 1e-6) {
      const rotAboutGearAxis = new THREE.Matrix4()
        .makeTranslation(snappedGearPos.x, snappedGearPos.y, snappedGearPos.z)
        .multiply(new THREE.Matrix4().makeRotationAxis(targetAx, deltaAngleRad))
        .multiply(new THREE.Matrix4().makeTranslation(-snappedGearPos.x, -snappedGearPos.y, -snappedGearPos.z));
      finalPartMat = new THREE.Matrix4().multiplyMatrices(rotAboutGearAxis, alignedPartMat);
    }

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    finalPartMat.decompose(pos, quat, scale);
    quat.normalize();

    const pitchContact = refNode.position.clone().addScaledVector(u, refNode.pitchRadius);

    bestResult = {
      refInstanceId: refNode.instanceId,
      refTeeth: refNode.teeth,
      movingTeeth: movingSpec.teeth,
      idealCenterDist,
      snappedCenter: [pos.x, pos.y, pos.z],
      snappedQuaternion: [quat.x, quat.y, quat.z, quat.w],
      pitchContactPoint: [pitchContact.x, pitchContact.y, pitchContact.z],
      snappedAxis: [refNode.axis.x, refNode.axis.y, refNode.axis.z],
      deltaAngleRad,
    };
  }

  return bestResult;
}

/**
 * Returns all gears currently meshing with `instanceId` along with their
 * ideal vs. actual center-to-center distance and speed ratio.
 */
export function findMeshedGearPartners(
  instanceId: string,
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  solvedScene: SolvedScene,
): MeshedGearPartnerInfo[] {
  const nodes = collectGearNodes(parts, catalog, solvedScene);
  const myNodes = nodes.filter((n) => n.instanceId === instanceId);
  if (myNodes.length === 0) return [];

  const results: MeshedGearPartnerInfo[] = [];
  const seenPartners = new Set<string>();

  for (const myNode of myNodes) {
    for (const other of nodes) {
      if (other.instanceId === instanceId || seenPartners.has(other.instanceId)) continue;
      const rel = evaluateGearPairMesh(myNode, other) ?? evaluateGearPairMesh(other, myNode);
      if (!rel) continue;
      seenPartners.add(other.instanceId);
      const otherDef = catalog[parts[other.instanceId]?.partTypeId ?? ''];
      results.push({
        partnerId: other.instanceId,
        partnerName: otherDef?.name ?? other.partTypeId,
        partnerTeeth: other.teeth,
        myTeeth: myNode.teeth,
        kind: rel.kind,
        ratio:
          evaluateGearPairMesh(myNode, other)?.ratio ??
          (rel.ratio !== 0 ? 1 / rel.ratio : 0),
        idealCenterDist: rel.idealCenterDist,
        actualCenterDist: rel.actualCenterDist,
        centerDistError: rel.centerDistError,
      });
    }
  }

  return results;
}
