import * as THREE from 'three';
import { STUD_PITCH } from '../catalog/partsCatalog';
import {
  evaluateForwardKinematics,
  normalizeAngle,
  solveKinematicsDLS,
  solveMultiJoint,
} from '../engine/kinematicsSolver';
import type {
  ConnectorRef,
  ConnectorType,
  DistanceMeasurement,
  MateAngleUpdate,
  MateResult,
  PartDefinition,
  PlacedPart,
  SliderMateResult,
} from '../types/cad';
import { solveSceneGraph } from './sceneGraph';

const STANDARD_BEAM_LENGTHS = [3, 5, 7, 9, 11, 13, 15];
const EPS = 1e-4;
const CONVERGENCE_TOL_MM = 0.05;

export { normalizeAngle, solveMultiJoint };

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
    pair === 'TIRE_BORE+WHEEL_RIM' ||
    pair === 'GEAR+GEAR'
  );
}

/**
 * Joint (J) ツール用の厳密な凹凸・種別マッチング判定。
 * ビーム等の穴 (PIN_HOLE) に対してはピン/アクスル (PIN/AXLE)、
 * アクスル穴 (AXLE_HOLE) に対してはアクスル (AXLE) のように、必ず対応する相手側のみを許可する。
 */
export function areJointConnectorsCompatible(a: ConnectorType, b: ConnectorType): boolean {
  const pair = [a, b].sort().join('+');
  return (
    pair === 'PIN+PIN_HOLE' ||
    pair === 'AXLE+AXLE_HOLE' ||
    pair === 'AXLE+PIN_HOLE' ||
    pair === 'ANTI_STUD+STUD' ||
    pair === 'SLIDER_CARRIAGE+SLIDER_RAIL' ||
    pair === 'TIRE_BORE+WHEEL_RIM'
  );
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

function perpendicularDistance(
  a: THREE.Vector3,
  b: THREE.Vector3,
  axis: THREE.Vector3,
): number {
  const diff = a.clone().sub(b);
  diff.addScaledVector(axis, -diff.dot(axis));
  return diff.length();
}

/**
 * Solves a 2-link closed-loop mate or 1-link target alignment via unified DLS/LM IK.
 * Replaces Law of Cosines with full 3D THREE.Matrix4 numerical Jacobian DLS.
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

  const catA = catalog[partA.partTypeId]?.category;
  const catB = catalog[partB.partTypeId]?.category;
  const isFastenerA = catA === 'pin' || catA === 'axle';
  const isFastenerB = catB === 'pin' || catB === 'axle';

  const delegateToMultiJoint = (): MateResult => {
    const multi = solveMultiJoint(parts, catalog, selA, selB, { solutionIndex });
    if (multi.ok) {
      return {
        ok: true,
        updates: multi.moves
          .filter((m) => m.angleOffset !== undefined)
          .map((m) => ({ instanceId: m.instanceId, angleOffset: m.angleOffset! })),
        residualErrorMm: multi.residualErrorMm,
        hasAlternateSolution: multi.hasAlternateSolution,
        measurement: multi.measurement,
      };
    }
    return {
      ok: false,
      reason: multi.reason,
      measurement: multi.measurement,
      closestUpdates: multi.closestMoves
        ?.filter((m) => m.angleOffset !== undefined)
        .map((m) => ({ instanceId: m.instanceId, angleOffset: m.angleOffset! })),
      residualErrorMm: multi.residualErrorMm,
    };
  };

  if (isFastenerA || isFastenerB) {
    return delegateToMultiJoint();
  }

  // Case B: One revolute link + one fixed/root part
  if (!hasPivotA || !hasPivotB) {
    const movingPart = hasPivotA ? partA : partB;
    const movingConn = hasPivotA ? connA : connB;
    const fixedConn = hasPivotA ? connB : connA;

    const pc = movingPart.parentConnection!;
    const pivotConn = solved[pc.parentInstanceId]?.connectors[pc.parentConnectorId];
    if (!pivotConn) {
      return { ok: false, reason: '親ピボット情報が取得できませんでした。', measurement };
    }

    const pivot = new THREE.Vector3(...pivotConn.worldPosition);
    const axis = new THREE.Vector3(...pivotConn.worldAxis).normalize();
    const tip = new THREE.Vector3(...movingConn.worldPosition);
    const target = new THREE.Vector3(...fixedConn.worldPosition);

    const r = perpendicularDistance(tip, pivot, axis);
    const d = perpendicularDistance(target, pivot, axis);
    if (r < EPS || d < EPS) {
      return delegateToMultiJoint();
    }

    const dls = solveKinematicsDLS(parts, catalog, {
      extraConstraints: [
        {
          instanceIdA: selA.instanceId,
          connectorIdA: selA.connectorId,
          instanceIdB: selB.instanceId,
          connectorIdB: selB.connectorId,
          kind: 'revolute_mate',
          solutionIndex,
        },
      ],
      activeDofInstanceIds: new Set([movingPart.instanceId]),
      seedBranches: true,
    });

    const newAngle = dls.angles[movingPart.instanceId] ?? pc.angleOffset;
    if (dls.residualErrorMm > CONVERGENCE_TOL_MM) {
      const distInfo = measureConnectorDistance(pivotConn.worldPosition, fixedConn.worldPosition);
      return {
        ok: false,
        reason: `リンク半径 (${r.toFixed(2)} mm) と目標距離 (${d.toFixed(2)} mm) が一致しないため完全合致できません（最近接誤差 ${dls.residualErrorMm.toFixed(2)} mm）。`,
        measurement: distInfo,
        closestUpdates: [{ instanceId: movingPart.instanceId, angleOffset: newAngle }],
        residualErrorMm: dls.residualErrorMm,
      };
    }

    return {
      ok: true,
      updates: [{ instanceId: movingPart.instanceId, angleOffset: newAngle }],
      residualErrorMm: dls.residualErrorMm,
      hasAlternateSolution: false,
      measurement,
    };
  }

  // Case A: Both parts are links -> unified DLS/LM solver
  const pcA = partA.parentConnection!;
  const pcB = partB.parentConnection!;
  const pivotConnA = solved[pcA.parentInstanceId]?.connectors[pcA.parentConnectorId];
  const pivotConnB = solved[pcB.parentInstanceId]?.connectors[pcB.parentConnectorId];

  if (!pivotConnA || !pivotConnB) {
    return { ok: false, reason: '親ピボットの解決に失敗しました。', measurement };
  }

  const axisA = new THREE.Vector3(...pivotConnA.worldAxis).normalize();
  const P1 = new THREE.Vector3(...pivotConnA.worldPosition);
  const P2 = new THREE.Vector3(...pivotConnB.worldPosition);
  const A = new THREE.Vector3(...connA.worldPosition);
  const B = new THREE.Vector3(...connB.worldPosition);

  const r1 = perpendicularDistance(A, P1, axisA);
  const r2 = perpendicularDistance(B, P2, axisA);
  const d = perpendicularDistance(P2, P1, axisA);

  const P2Proj = P2.clone().addScaledVector(axisA, -P2.clone().sub(P1).dot(axisA));
  const pivotMeasurement = measureConnectorDistance(
    [P1.x, P1.y, P1.z],
    [P2Proj.x, P2Proj.y, P2Proj.z],
  );

  if (r1 < EPS || r2 < EPS) {
    return delegateToMultiJoint();
  }

  if (d < EPS && Math.abs(axisA.dot(new THREE.Vector3(...pivotConnB.worldAxis))) > 0.99) {
    return {
      ok: false,
      reason: '2つのリンクの支点が同軸上にあるため交点を一意に決定できません。',
      measurement: pivotMeasurement,
    };
  }

  const dls = solveKinematicsDLS(parts, catalog, {
    extraConstraints: [
      {
        instanceIdA: selA.instanceId,
        connectorIdA: selA.connectorId,
        instanceIdB: selB.instanceId,
        connectorIdB: selB.connectorId,
        kind: 'revolute_mate',
        solutionIndex,
      },
    ],
    activeDofInstanceIds: new Set([partA.instanceId, partB.instanceId]),
    seedBranches: true,
    maxIterations: 60,
  });

  const newAngleA = dls.angles[partA.instanceId] ?? pcA.angleOffset;
  const newAngleB = dls.angles[partB.instanceId] ?? pcB.angleOffset;
  const updates: MateAngleUpdate[] = [
    { instanceId: partA.instanceId, angleOffset: newAngleA },
    { instanceId: partB.instanceId, angleOffset: newAngleB },
  ];

  if (dls.residualErrorMm > CONVERGENCE_TOL_MM) {
    return {
      ok: false,
      reason: `リンクが届きません (支点間距離 ${d.toFixed(2)} mm / 有効範囲 ${Math.abs(r1 - r2).toFixed(2)}〜${(r1 + r2).toFixed(2)} mm)。`,
      measurement: pivotMeasurement,
      closestUpdates: updates,
      residualErrorMm: dls.residualErrorMm,
    };
  }

  // Check alternate solution without Law of Cosines: non-collinearity of intersection relative to P1-P2
  const verified = evaluateForwardKinematics(parts, catalog, {
    [partA.instanceId]: { angleOffset: newAngleA },
    [partB.instanceId]: { angleOffset: newAngleB },
  }).solvedScene;
  const interPos = new THREE.Vector3(...verified[partA.instanceId].connectors[selA.connectorId].worldPosition);
  const v1 = interPos.clone().sub(P1);
  v1.addScaledVector(axisA, -v1.dot(axisA));
  const v2 = P2.clone().sub(P1);
  v2.addScaledVector(axisA, -v2.dot(axisA));
  const crossLen = new THREE.Vector3().crossVectors(v1, v2).length();
  const hasAlternateSolution = crossLen > 1e-3 * v1.length() * v2.length();

  return {
    ok: true,
    updates,
    residualErrorMm: dls.residualErrorMm,
    hasAlternateSolution,
    measurement: pivotMeasurement,
  };
}

/**
 * Solves a slider-crank closed loop between a rotating connecting rod (`rodSel`)
 * and a sliding carriage/piston (`pistonSel`) via unified DLS/LM IK.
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

  const solved = solveSceneGraph(parts, catalog);
  const rodPc = rod.parentConnection;
  const pistonPc = piston.parentConnection;
  const pivotConn = solved[rodPc.parentInstanceId]?.connectors[rodPc.parentConnectorId];
  const rodTipConn = solved[rod.instanceId]?.connectors[rodSel.connectorId];
  const railConn = solved[pistonPc.parentInstanceId]?.connectors[pistonPc.parentConnectorId];
  const pistonConn = solved[piston.instanceId]?.connectors[pistonSel.connectorId];

  if (!pivotConn || !rodTipConn || !railConn || !pistonConn) {
    return { ok: false, reason: 'スライダ・クランクのコネクタ参照が無効です。' };
  }

  const axis = new THREE.Vector3(...pivotConn.worldAxis).normalize();
  const P1 = new THREE.Vector3(...pivotConn.worldPosition);
  const A = new THREE.Vector3(...rodTipConn.worldPosition);
  const railAxis = new THREE.Vector3(...railConn.worldAxis).normalize();

  const L = perpendicularDistance(A, P1, axis);
  if (L < EPS) {
    return { ok: false, reason: 'コンロッドの有効長が 0 mm です。' };
  }

  const railInPlane = railAxis.clone().addScaledVector(axis, -railAxis.dot(axis));
  if (railInPlane.lengthSq() < EPS) {
    return { ok: false, reason: 'スライダ軌道が回転平面と直交しています。' };
  }

  const dls = solveKinematicsDLS(parts, catalog, {
    extraConstraints: [
      {
        instanceIdA: rodSel.instanceId,
        connectorIdA: rodSel.connectorId,
        instanceIdB: pistonSel.instanceId,
        connectorIdB: pistonSel.connectorId,
        kind: 'slider_mate',
        solutionIndex,
      },
    ],
    activeDofInstanceIds: new Set([rod.instanceId, piston.instanceId]),
    seedBranches: true,
    maxIterations: 60,
  });

  if (dls.residualErrorMm > CONVERGENCE_TOL_MM) {
    return {
      ok: false,
      reason: `コンロッド長 (${L.toFixed(1)} mm) が不足しておりピストンに届きません。`,
    };
  }

  return {
    ok: true,
    rodInstanceId: rod.instanceId,
    rodAngleOffset: dls.angles[rod.instanceId] ?? rodPc.angleOffset,
    pistonInstanceId: piston.instanceId,
    pistonSlideOffset: dls.slides[piston.instanceId] ?? pistonPc.slideOffset,
    residualErrorMm: dls.residualErrorMm,
  };
}

/**
 * Attempts `solveTwoLinkMate` directly; if the two links cannot reach from their current
 * upstream joint configuration, includes revolute ancestors in the unified DLS solver
 * so upstream joints (e.g., crank arm) adjust naturally into a valid closed-loop configuration.
 */
export function solveClosedLoopWithAncestors(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  selA: ConnectorRef,
  selB: ConnectorRef,
  solutionIndex: 0 | 1 = 0,
): MateResult {
  const multi = solveMultiJoint(parts, catalog, selA, selB, { solutionIndex });
  if (multi.ok) {
    const updates: MateAngleUpdate[] = multi.moves
      .filter((m) => m.angleOffset !== undefined)
      .map((m) => ({ instanceId: m.instanceId, angleOffset: m.angleOffset! }));
    return {
      ok: true,
      updates,
      residualErrorMm: multi.residualErrorMm,
      hasAlternateSolution: multi.hasAlternateSolution,
      measurement: multi.measurement,
    };
  }

  return {
    ok: false,
    reason: multi.reason,
    measurement: multi.measurement,
    closestUpdates: multi.closestMoves
      ?.filter((m) => m.angleOffset !== undefined)
      .map((m) => ({ instanceId: m.instanceId, angleOffset: m.angleOffset! })),
    residualErrorMm: multi.residualErrorMm,
  };
}
