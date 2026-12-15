import { vec3 } from 'gl-matrix';
import { STUD_PITCH } from '../catalog/partsCatalog';
import type {
  ConnectorRef,
  ConnectorType,
  DistanceMeasurement,
  MateResult,
  PartDefinition,
  PlacedPart,
  SliderMateResult,
} from '../types/cad';
import { solveSceneGraph } from './sceneGraph';

const STANDARD_BEAM_LENGTHS = [3, 5, 7, 9, 11, 13, 15];
const EPS = 1e-4;

export function areConnectorsCompatible(a: ConnectorType, b: ConnectorType): boolean {
  const pair = [a, b].sort().join('+');
  return (
    pair === 'PIN+PIN_HOLE' ||
    pair === 'AXLE+AXLE_HOLE' ||
    pair === 'AXLE+PIN_HOLE' ||
    pair === 'AXLE_HOLE+PIN' ||
    pair === 'PIN_HOLE+PIN_HOLE' ||
    pair === 'ANTI_STUD+STUD' ||
    pair === 'SLIDER_CARRIAGE+SLIDER_RAIL' ||
    pair === 'GEAR+GEAR'
  );
}

export function normalizeAngle(rad: number): number {
  let a = (rad + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

export function measureConnectorDistance(
  posA: [number, number, number],
  posB: [number, number, number],
): DistanceMeasurement {
  const dx = posB[0] - posA[0];
  const dy = posB[1] - posA[1];
  const dz = posB[2] - posA[2];
  const distanceMm = Math.hypot(dx, dy, dz);
  const distanceStuds = distanceMm / STUD_PITCH;

  const suggestedBeamLengths = [...STANDARD_BEAM_LENGTHS]
    .sort((la, lb) => {
      const spanA = (la - 1) * STUD_PITCH;
      const spanB = (lb - 1) * STUD_PITCH;
      return Math.abs(spanA - distanceMm) - Math.abs(spanB - distanceMm);
    })
    .slice(0, 3);

  return { distanceMm, distanceStuds, suggestedBeamLengths };
}

function isAncestor(
  parts: Record<string, PlacedPart>,
  potentialAncestorId: string,
  nodeId: string,
): boolean {
  let cur = parts[nodeId]?.parentConnection?.parentInstanceId;
  const visited = new Set<string>();
  while (cur && !visited.has(cur)) {
    if (cur === potentialAncestorId) return true;
    visited.add(cur);
    cur = parts[cur]?.parentConnection?.parentInstanceId;
  }
  return false;
}

function buildPlaneBasis(normal: vec3): { u: vec3; v: vec3; n: vec3 } {
  const n = vec3.normalize(vec3.create(), normal);
  const hint = Math.abs(n[0]) < 0.9 ? vec3.fromValues(1, 0, 0) : vec3.fromValues(0, 1, 0);
  const v = vec3.normalize(vec3.create(), vec3.cross(vec3.create(), n, hint));
  const u = vec3.normalize(vec3.create(), vec3.cross(vec3.create(), v, n));
  return { u, v, n };
}

function projectToPlane(point: vec3, u: vec3, v: vec3): [number, number] {
  return [vec3.dot(point, u), vec3.dot(point, v)];
}

function computeDeltaAngleForTarget(
  pivot: vec3,
  currentTip: vec3,
  targetTip: vec3,
  partPivotAxis: vec3,
  planeBasis: { u: vec3; v: vec3; n: vec3 },
): number {
  const curVec = vec3.sub(vec3.create(), currentTip, pivot);
  const tgtVec = vec3.sub(vec3.create(), targetTip, pivot);
  const [cx, cy] = projectToPlane(curVec, planeBasis.u, planeBasis.v);
  const [tx, ty] = projectToPlane(tgtVec, planeBasis.u, planeBasis.v);

  const thetaCur = Math.atan2(cy, cx);
  const thetaTgt = Math.atan2(ty, tx);
  const deltaPlane = normalizeAngle(thetaTgt - thetaCur);

  const axisSign = vec3.dot(partPivotAxis, planeBasis.n) >= 0 ? 1 : -1;
  return deltaPlane * axisSign;
}

/**
 * Solves a 2-link closed-loop mate (Law of Cosines) or 1-link target alignment.
 * Computes exact `angleOffset` updates so `selA` and `selB` coincide coaxially.
 */
export function solveTwoLinkMate(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  selA: ConnectorRef,
  selB: ConnectorRef,
  solutionIndex: 0 | 1 = 0,
): MateResult {
  if (selA.instanceId === selB.instanceId) {
    return { ok: false, reason: '同じパーツ内のコネクタ同士は合致できません。' };
  }

  const partA = parts[selA.instanceId];
  const partB = parts[selB.instanceId];
  if (!partA || !partB) {
    return { ok: false, reason: '選択されたパーツが見つかりません。' };
  }

  if (
    isAncestor(parts, selA.instanceId, selB.instanceId) ||
    isAncestor(parts, selB.instanceId, selA.instanceId)
  ) {
    return {
      ok: false,
      reason: '親子関係にあるパーツ同士は閉ループ合致できません（独立した2リンクを選択してください）。',
    };
  }

  const solved = solveSceneGraph(parts, catalog);
  const solvedA = solved[selA.instanceId];
  const solvedB = solved[selB.instanceId];
  const connA = solvedA?.connectors[selA.connectorId];
  const connB = solvedB?.connectors[selB.connectorId];

  if (!connA || !connB) {
    return { ok: false, reason: '指定されたコネクタが見つかりません。' };
  }

  const measurement = measureConnectorDistance(connA.worldPosition, connB.worldPosition);

  const hasPivotA = Boolean(partA.parentConnection);
  const hasPivotB = Boolean(partB.parentConnection);

  if (!hasPivotA && !hasPivotB) {
    return {
      ok: false,
      reason: 'ルートパーツ同士（回転軸なし）は角度合致できません。',
      measurement,
    };
  }

  // Case B: One revolute link + one fixed/root part
  if (!hasPivotA || !hasPivotB) {
    const movingPart = hasPivotA ? partA : partB;
    const movingSel = hasPivotA ? selA : selB;
    const movingSolved = hasPivotA ? solvedA : solvedB;
    const fixedConn = hasPivotA ? connB : connA;

    const pc = movingPart.parentConnection!;
    const parentSolved = solved[pc.parentInstanceId];
    const pivotConn = parentSolved?.connectors[pc.parentConnectorId];
    const movingConn = movingSolved.connectors[movingSel.connectorId];

    if (!pivotConn || !movingConn) {
      return { ok: false, reason: '親ピボット情報が取得できませんでした。', measurement };
    }

    const pivot = vec3.fromValues(...pivotConn.worldPosition);
    const axis = vec3.fromValues(...pivotConn.worldAxis);
    const tip = vec3.fromValues(...movingConn.worldPosition);
    const target = vec3.fromValues(...fixedConn.worldPosition);
    const basis = buildPlaneBasis(axis);

    const [px, py] = projectToPlane(pivot, basis.u, basis.v);
    const [tx, ty] = projectToPlane(tip, basis.u, basis.v);
    const [fx, fy] = projectToPlane(target, basis.u, basis.v);

    const r = Math.hypot(tx - px, ty - py);
    const d = Math.hypot(fx - px, fy - py);
    if (r < EPS || d < EPS) {
      return { ok: false, reason: 'ピボットと同軸の穴は回転合致できません。', measurement };
    }

    const delta = computeDeltaAngleForTarget(pivot, tip, target, axis, basis);
    const newAngle = normalizeAngle(pc.angleOffset + delta);
    const updatedParts: Record<string, PlacedPart> = {
      ...parts,
      [movingPart.instanceId]: {
        ...movingPart,
        parentConnection: { ...pc, angleOffset: newAngle },
      },
    };
    const verified = solveSceneGraph(updatedParts, catalog);
    const vMoving = verified[movingPart.instanceId].connectors[movingSel.connectorId].worldPosition;
    const diff = vec3.sub(
      vec3.create(),
      vec3.fromValues(...vMoving),
      vec3.fromValues(...fixedConn.worldPosition),
    );
    const perpDiff = vec3.scaleAndAdd(
      vec3.create(),
      diff,
      basis.n,
      -vec3.dot(diff, basis.n),
    );
    const residualErrorMm = vec3.length(perpDiff);

    if (residualErrorMm > 0.05) {
      const distInfo = measureConnectorDistance(pivotConn.worldPosition, fixedConn.worldPosition);
      return {
        ok: false,
        reason: `リンク半径 (${r.toFixed(2)} mm) と目標距離 (${d.toFixed(2)} mm) が一致しないため完全合致できません。`,
        measurement: distInfo,
      };
    }

    return {
      ok: true,
      updates: [{ instanceId: movingPart.instanceId, angleOffset: newAngle }],
      residualErrorMm,
      hasAlternateSolution: false,
      measurement,
    };
  }

  // Case A: Both parts are revolute links -> 2-link intersection via Law of Cosines
  const pcA = partA.parentConnection!;
  const pcB = partB.parentConnection!;
  const pivotConnA = solved[pcA.parentInstanceId]?.connectors[pcA.parentConnectorId];
  const pivotConnB = solved[pcB.parentInstanceId]?.connectors[pcB.parentConnectorId];

  if (!pivotConnA || !pivotConnB) {
    return { ok: false, reason: '親ピボットの解決に失敗しました。', measurement };
  }

  const axisA = vec3.fromValues(...pivotConnA.worldAxis);
  const axisB = vec3.fromValues(...pivotConnB.worldAxis);
  if (Math.abs(vec3.dot(axisA, axisB)) < 0.999) {
    return {
      ok: false,
      reason: '2つの回転軸が平行ではないため、平面2リンク合致ソルバーを適用できません。',
      measurement,
    };
  }

  const basis = buildPlaneBasis(axisA);
  const P1 = vec3.fromValues(...pivotConnA.worldPosition);
  const P2 = vec3.fromValues(...pivotConnB.worldPosition);
  const A = vec3.fromValues(...connA.worldPosition);
  const B = vec3.fromValues(...connB.worldPosition);

  const [p1x, p1y] = projectToPlane(P1, basis.u, basis.v);
  const [p2x, p2y] = projectToPlane(P2, basis.u, basis.v);
  const [ax, ay] = projectToPlane(A, basis.u, basis.v);
  const [bx, by] = projectToPlane(B, basis.u, basis.v);

  const r1 = Math.hypot(ax - p1x, ay - p1y);
  const r2 = Math.hypot(bx - p2x, by - p2y);
  const d = Math.hypot(p2x - p1x, p2y - p1y);

  const pivotMeasurement = measureConnectorDistance(
    [p1x, p1y, 0],
    [p2x, p2y, 0],
  );

  if (r1 < EPS || r2 < EPS) {
    return {
      ok: false,
      reason: 'ピボット中心と同じ穴が選択されています（アーム長が 0 mm です）。',
      measurement: pivotMeasurement,
    };
  }

  if (d < EPS) {
    return {
      ok: false,
      reason: '2つのリンクの支点が同軸上にあるため交点を一意に決定できません。',
      measurement: pivotMeasurement,
    };
  }

  if (d > r1 + r2 + 1e-6 || d < Math.abs(r1 - r2) - 1e-6) {
    return {
      ok: false,
      reason: `リンクが届きません (支点間距離 ${d.toFixed(2)} mm / 有効範囲 ${Math.abs(r1 - r2).toFixed(2)}〜${(r1 + r2).toFixed(2)} mm)。`,
      measurement: pivotMeasurement,
    };
  }

  const cosAlphaRaw = (r1 * r1 + d * d - r2 * r2) / (2 * r1 * d);
  const cosAlpha = Math.max(-1, Math.min(1, cosAlphaRaw));
  const alpha = Math.acos(cosAlpha);
  const phi = Math.atan2(p2y - p1y, p2x - p1x);

  const sign = solutionIndex === 0 ? 1 : -1;
  const targetAngleFromP1 = phi + sign * alpha;

  const ix = p1x + r1 * Math.cos(targetAngleFromP1);
  const iy = p1y + r1 * Math.sin(targetAngleFromP1);

  // Reconstruct 3D target point in plane (offset along n doesn't affect in-plane projection)
  const intersectionPoint = vec3.create();
  vec3.scaleAndAdd(intersectionPoint, intersectionPoint, basis.u, ix);
  vec3.scaleAndAdd(intersectionPoint, intersectionPoint, basis.v, iy);

  const deltaA = computeDeltaAngleForTarget(P1, A, intersectionPoint, axisA, basis);
  const deltaB = computeDeltaAngleForTarget(P2, B, intersectionPoint, axisB, basis);

  const newAngleA = normalizeAngle(pcA.angleOffset + deltaA);
  const newAngleB = normalizeAngle(pcB.angleOffset + deltaB);

  // Verify against full SceneGraph
  const candidateParts: Record<string, PlacedPart> = {
    ...parts,
    [partA.instanceId]: {
      ...partA,
      parentConnection: { ...pcA, angleOffset: newAngleA },
    },
    [partB.instanceId]: {
      ...partB,
      parentConnection: { ...pcB, angleOffset: newAngleB },
    },
  };

  const verified = solveSceneGraph(candidateParts, catalog);
  const vPosA = vec3.fromValues(...verified[partA.instanceId].connectors[selA.connectorId].worldPosition);
  const vPosB = vec3.fromValues(...verified[partB.instanceId].connectors[selB.connectorId].worldPosition);
  const diff = vec3.sub(vec3.create(), vPosB, vPosA);
  const perpDiff = vec3.scaleAndAdd(vec3.create(), diff, basis.n, -vec3.dot(diff, basis.n));
  const residualErrorMm = vec3.length(perpDiff);

  return {
    ok: true,
    updates: [
      { instanceId: partA.instanceId, angleOffset: newAngleA },
      { instanceId: partB.instanceId, angleOffset: newAngleB },
    ],
    residualErrorMm,
    hasAlternateSolution: alpha > 1e-4 && Math.abs(Math.PI - alpha) > 1e-4,
    measurement: pivotMeasurement,
  };
}

/**
 * Solves a slider-crank closed loop between a rotating connecting rod (`rodSel`)
 * and a sliding carriage/piston (`pistonSel`) constrained to a SLIDER_RAIL.
 */
export function solveSliderCrank(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  rodSel: ConnectorRef,
  pistonSel: ConnectorRef,
  solutionIndex: 0 | 1 = 0,
): SliderMateResult {
  const rod = parts[rodSel.instanceId];
  const piston = parts[pistonSel.instanceId];
  if (!rod?.parentConnection || !piston?.parentConnection) {
    return {
      ok: false,
      reason: 'コンロッドとピストンの両方に親接続が必要です。',
    };
  }

  // Evaluate scene with piston at slideOffset = 0 to establish rail origin P_s0
  const zeroSlideParts: Record<string, PlacedPart> = {
    ...parts,
    [piston.instanceId]: {
      ...piston,
      parentConnection: { ...piston.parentConnection, slideOffset: 0 },
    },
  };

  const solved = solveSceneGraph(zeroSlideParts, catalog);
  const rodPc = rod.parentConnection;
  const pistonPc = piston.parentConnection;

  const pivotConn = solved[rodPc.parentInstanceId]?.connectors[rodPc.parentConnectorId];
  const rodTipConn = solved[rod.instanceId]?.connectors[rodSel.connectorId];
  const railConn = solved[pistonPc.parentInstanceId]?.connectors[pistonPc.parentConnectorId];
  const pistonConn0 = solved[piston.instanceId]?.connectors[pistonSel.connectorId];

  if (!pivotConn || !rodTipConn || !railConn || !pistonConn0) {
    return { ok: false, reason: 'スライダ・クランクのコネクタ参照が無効です。' };
  }

  const axis = vec3.fromValues(...pivotConn.worldAxis);
  const basis = buildPlaneBasis(axis);

  const P1 = vec3.fromValues(...pivotConn.worldPosition);
  const A = vec3.fromValues(...rodTipConn.worldPosition);
  const Ps0 = vec3.fromValues(...pistonConn0.worldPosition);
  const railAxis = vec3.fromValues(...railConn.worldAxis);

  const [p1x, p1y] = projectToPlane(P1, basis.u, basis.v);
  const [ax, ay] = projectToPlane(A, basis.u, basis.v);
  const [psx, psy] = projectToPlane(Ps0, basis.u, basis.v);
  const [dx, dy] = projectToPlane(railAxis, basis.u, basis.v);

  const L = Math.hypot(ax - p1x, ay - p1y);
  if (L < EPS) {
    return { ok: false, reason: 'コンロッドの有効長が 0 mm です。' };
  }

  const aCoeff = dx * dx + dy * dy;
  if (aCoeff < EPS) {
    return { ok: false, reason: 'スライダ軌道が回転平面と直交しています。' };
  }

  const wx = psx - p1x;
  const wy = psy - p1y;
  const bCoeff = wx * dx + wy * dy;
  const cCoeff = wx * wx + wy * wy - L * L;
  const disc = bCoeff * bCoeff - aCoeff * cCoeff;

  if (disc < -1e-6) {
    return {
      ok: false,
      reason: `コンロッド長 (${L.toFixed(1)} mm) が不足しておりピストンに届きません。`,
    };
  }

  const sqrtDisc = Math.sqrt(Math.max(0, disc));
  const s = (-bCoeff + (solutionIndex === 0 ? sqrtDisc : -sqrtDisc)) / aCoeff;

  const targetPoint = vec3.scaleAndAdd(vec3.create(), Ps0, railAxis, s);
  const deltaRod = computeDeltaAngleForTarget(P1, A, targetPoint, axis, basis);
  const rodAngleOffset = normalizeAngle(rodPc.angleOffset + deltaRod);

  const verifyParts: Record<string, PlacedPart> = {
    ...parts,
    [rod.instanceId]: {
      ...rod,
      parentConnection: { ...rodPc, angleOffset: rodAngleOffset },
    },
    [piston.instanceId]: {
      ...piston,
      parentConnection: { ...pistonPc, slideOffset: s },
    },
  };
  const verified = solveSceneGraph(verifyParts, catalog);
  const vRod = vec3.fromValues(...verified[rod.instanceId].connectors[rodSel.connectorId].worldPosition);
  const vPiston = vec3.fromValues(
    ...verified[piston.instanceId].connectors[pistonSel.connectorId].worldPosition,
  );
  const diff = vec3.sub(vec3.create(), vPiston, vRod);
  const perpDiff = vec3.scaleAndAdd(vec3.create(), diff, basis.n, -vec3.dot(diff, basis.n));
  const residualErrorMm = vec3.length(perpDiff);

  return {
    ok: true,
    rodInstanceId: rod.instanceId,
    rodAngleOffset,
    pistonInstanceId: piston.instanceId,
    pistonSlideOffset: s,
    residualErrorMm,
  };
}

/**
 * Attempts `solveTwoLinkMate` directly; if the two links cannot reach from their current
 * upstream joint configuration, sweeps revolute ancestors (e.g., crank arm) to move
 * related parts into a valid closed-loop configuration.
 */
export function solveClosedLoopWithAncestors(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  selA: ConnectorRef,
  selB: ConnectorRef,
  solutionIndex: 0 | 1 = 0,
): MateResult {
  const direct = solveTwoLinkMate(parts, catalog, selA, selB, solutionIndex);
  if (direct.ok) return direct;

  // Collect ancestors of selA and selB (excluding the two tips themselves)
  const getAncestors = (startId: string): string[] => {
    const res: string[] = [];
    let cur = parts[startId]?.parentConnection?.parentInstanceId;
    const seen = new Set<string>([startId]);
    while (cur && parts[cur] && !seen.has(cur) && res.length < 4) {
      seen.add(cur);
      res.push(cur);
      cur = parts[cur].parentConnection?.parentInstanceId;
    }
    return res;
  };

  const ancA = getAncestors(selA.instanceId);
  const ancB = getAncestors(selB.instanceId);
  const setA = new Set(ancA);
  const setB = new Set(ancB);

  // Prefer non-common revolute ancestors closest to the link
  const candidates = [
    ...ancA.filter((id) => !setB.has(id)),
    ...ancB.filter((id) => !setA.has(id)),
  ].filter((id) => {
    const pc = parts[id]?.parentConnection;
    if (!pc) return false;
    const jt = pc.jointType ?? 'revolute';
    return jt === 'revolute' || jt === 'cylindrical';
  });

  if (candidates.length === 0) return direct;

  // Order angle deltas by smallest magnitude first
  const deltas: number[] = [];
  for (let step = 1; step <= 18; step++) {
    const rad = (step * 10 * Math.PI) / 180;
    deltas.push(rad, -rad);
  }

  for (const ancId of candidates) {
    const ancPart = parts[ancId];
    const origAngle = ancPart.parentConnection!.angleOffset;

    for (const d of deltas) {
      const testedAngle = normalizeAngle(origAngle + d);
      const testParts: Record<string, PlacedPart> = {
        ...parts,
        [ancId]: {
          ...ancPart,
          parentConnection: {
            ...ancPart.parentConnection!,
            angleOffset: testedAngle,
          },
        },
      };

      const res = solveTwoLinkMate(testParts, catalog, selA, selB, solutionIndex);
      if (res.ok && res.residualErrorMm < 1e-4) {
        return {
          ...res,
          updates: [{ instanceId: ancId, angleOffset: testedAngle }, ...res.updates],
        };
      }
    }
  }

  return direct;
}
