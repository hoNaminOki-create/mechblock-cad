import * as THREE from 'three';
import {
  buildJointOriginMatrix,
  evaluateForwardKinematics,
} from './kinematicsSolver';
import type {
  PartDefinition,
  PlacedPart,
  RootTransform,
  SolvedConnector,
  SolvedPart,
  SolvedScene,
} from '../types/cad';

export interface PartNode {
  instanceId: string;
  isGrounded: boolean;
  worldMatrix: THREE.Matrix4;
}

export interface JointEdge {
  partA: string;
  partB: string;
  /** trueなら剛体結合（rigid）、falseなら可動ジョイント（回転・スライダ等） */
  isLocked: boolean;
}

export interface SnapConnectorOptions {
  slideOffsetMm?: number;
  /** Default true (180° flip around connector Y so Z axes face each other). Pass false to align Z axes (MechBlock non-flipped convention). */
  flipZ?: boolean;
  /** 'flipThenRoll' = R_y(pi) * R_z(roll) (default); 'rollThenFlip' = T_z(slide) * R_z(roll) * (flipZ ? R_y(pi) : I) matching evaluateForwardKinematics. */
  order?: 'flipThenRoll' | 'rollThenFlip';
}

export interface JointConnectionAnalysis {
  partNodes: Map<string, PartNode>;
  joints: JointEdge[];
  solvedScene: SolvedScene;
  group1: Set<string>;
  group2: Set<string>;
  group1Grounded: boolean;
  group2Grounded: boolean;
  sameGroup: boolean;
  bothGrounded: boolean;
  useIK: boolean;
  movingSide: 1 | 2;
}

export interface MovableGroupInfo {
  groupIds: Set<string>;
  isGroundedGroup: boolean;
  partNodes: Map<string, PartNode>;
  joints: JointEdge[];
  solvedScene: SolvedScene;
}

/**
 * PlacedPart のマップからグラフノード（PartNode）と無向エッジ（JointEdge）を構築する。
 */
export function buildAssemblyGraph(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  solvedScene?: SolvedScene,
): {
  partNodes: Map<string, PartNode>;
  joints: JointEdge[];
  solvedScene: SolvedScene;
} {
  const resolvedScene =
    solvedScene ?? evaluateForwardKinematics(parts, catalog).solvedScene;
  const partNodes = new Map<string, PartNode>();
  const joints: JointEdge[] = [];

  for (const part of Object.values(parts)) {
    const solved = resolvedScene[part.instanceId];
    partNodes.set(part.instanceId, {
      instanceId: part.instanceId,
      isGrounded: Boolean(part.grounded),
      worldMatrix: (solved?.worldMatrix ?? new THREE.Matrix4()).clone(),
    });

    if (part.parentConnection && parts[part.parentConnection.parentInstanceId]) {
      const isLocked = part.parentConnection.jointType === 'rigid';
      joints.push({
        partA: part.parentConnection.parentInstanceId,
        partB: part.instanceId,
        isLocked,
      });
    }

    for (const sc of part.secondaryConstraints) {
      if (parts[sc.targetInstanceId]) {
        joints.push({
          partA: part.instanceId,
          partB: sc.targetInstanceId,
          isLocked: false,
        });
      }
    }
  }

  return { partNodes, joints, solvedScene: resolvedScene };
}

/**
 * 1. 指定したパーツと「剛体として一緒に動くパーツ群」をBFSで抽出する。
 * @param rigidOnly trueなら回転ジョイントで切り離し、falseなら繋がっている全パーツを1つの塊として取得
 */
export function getConnectedGroup(
  startPartId: string,
  parts: Map<string, PartNode>,
  joints: JointEdge[],
  rigidOnly: boolean = false,
): Set<string> {
  if (!parts.has(startPartId)) {
    return new Set<string>();
  }

  const visited = new Set<string>();
  const queue: string[] = [startPartId];
  visited.add(startPartId);

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    for (const joint of joints) {
      if (rigidOnly && !joint.isLocked) continue;

      let neighborId: string | null = null;
      if (joint.partA === currentId) neighborId = joint.partB;
      else if (joint.partB === currentId) neighborId = joint.partA;

      if (neighborId && !visited.has(neighborId) && parts.has(neighborId)) {
        visited.add(neighborId);
        queue.push(neighborId);
      }
    }
  }

  return visited;
}

/**
 * グループ内に空間固定 (Grounded) パーツが含まれているかを判定する。
 */
export function hasGroundedInGroup(
  groupIds: Set<string>,
  parts: Map<string, PartNode>,
): boolean {
  for (const id of groupIds) {
    if (parts.get(id)?.isGrounded) {
      return true;
    }
  }
  return false;
}

/**
 * コネクタ同士を接続する際に、移動側パーツの現在の向き（worldMatrix）から
 * 3D回転変化が最小となる `(flipped, angleOffset)` を閉形式で計算する。
 */
export function computeClosestJointAlignment(
  fixedConnWorld: SolvedConnector,
  movingConnWorld: SolvedConnector,
  options?: { snapAngleRad?: number; allowFlip?: boolean },
): { flipped: boolean; angleOffset: number } {
  const allowFlip = options?.allowFlip !== false;
  const snapRad = options?.snapAngleRad;

  const rFixed = new THREE.Matrix3().setFromMatrix4(fixedConnWorld.worldMatrix);
  const rMoving = new THREE.Matrix3().setFromMatrix4(movingConnWorld.worldMatrix);
  // Desired identity relation: R_fixed * R_z(theta) * F = R_moving  =>  R_rel = R_fixed^T * R_moving
  const rFixedT = rFixed.clone().transpose();
  const rRel = new THREE.Matrix3().multiplyMatrices(rFixedT, rMoving);
  const e = rRel.elements; // column-major: col0=(e0,e1,e2), col1=(e3,e4,e5), col2=(e6,e7,e8)

  const flipCandidates = allowFlip ? [false, true] : [false];
  let best = { flipped: false, angleOffset: 0, score: -Infinity };

  for (const flipped of flipCandidates) {
    // Let F = I (flipped=false) or R_y(pi)=diag(-1,1,-1) (flipped=true).
    // Maximize trace(R_rel^T * R_z(theta) * F):
    //   R_z(theta) * F has top-left 2x2:
    //     flipped=false: [[cos, -sin], [sin, cos]], (2,2)=1
    //     flipped=true:  [[-cos, -sin], [-sin, cos]], (2,2)=-1
    const s = flipped ? -1 : 1;
    const a = s * e[0] + e[4];
    const b = s * e[1] - e[3];
    let theta = Math.atan2(b, a);
    if (snapRad && snapRad > 0) {
      theta = Math.round(theta / snapRad) * snapRad;
    }
    // Normalize to (-pi, pi]
    while (theta > Math.PI) theta -= Math.PI * 2;
    while (theta <= -Math.PI) theta += Math.PI * 2;

    const score = a * Math.cos(theta) + b * Math.sin(theta) + s * e[8];
    if (score > best.score + 1e-9) {
      best = { flipped, angleOffset: Object.is(theta, -0) ? 0 : theta, score };
    }
  }

  return { flipped: best.flipped, angleOffset: best.angleOffset };
}

/**
 * コネクタBをコネクタAに一致させる差分同次変換行列 ΔM = M_target * (M_connectorB)^{-1} を計算する。
 */
export function computeConnectorSnapDelta(
  connectorAWorldMatrix: THREE.Matrix4,
  connectorBWorldMatrix: THREE.Matrix4,
  rollAngleRad: number = 0,
  options?: SnapConnectorOptions,
): THREE.Matrix4 {
  const slide = options?.slideOffsetMm ?? 0;
  const flipZ = options?.flipZ ?? true;
  const order = options?.order ?? 'flipThenRoll';

  const targetMatrix = connectorAWorldMatrix.clone();
  if (slide !== 0) {
    targetMatrix.multiply(new THREE.Matrix4().makeTranslation(0, 0, slide));
  }

  if (order === 'rollThenFlip') {
    if (rollAngleRad !== 0) {
      targetMatrix.multiply(new THREE.Matrix4().makeRotationZ(rollAngleRad));
    }
    if (flipZ) {
      targetMatrix.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
    }
  } else {
    if (flipZ) {
      targetMatrix.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
    }
    if (rollAngleRad !== 0) {
      targetMatrix.multiply(new THREE.Matrix4().makeRotationZ(rollAngleRad));
    }
  }

  const invConnectorB = connectorBWorldMatrix.clone().invert();
  return targetMatrix.multiply(invConnectorB);
}

/**
 * 2. コネクタBをコネクタAに一致させるため、Bが属するパーツ群（親・子すべて）を一括移動する。
 * グループ内に空間固定 (Grounded) パーツが含まれる場合は移動せず null を返す。
 */
export function snapGroupToConnector(
  connectorAWorldMatrix: THREE.Matrix4,
  connectorBWorldMatrix: THREE.Matrix4,
  movingGroupIds: Set<string>,
  parts: Map<string, PartNode>,
  rollAngleRad: number = 0,
  options?: SnapConnectorOptions,
): THREE.Matrix4 | null {
  if (hasGroundedInGroup(movingGroupIds, parts)) {
    console.warn(
      '固定されたパーツを含むグループは剛体移動できません。IKソルバーを使用してください。',
    );
    return null;
  }

  const deltaMatrix = computeConnectorSnapDelta(
    connectorAWorldMatrix,
    connectorBWorldMatrix,
    rollAngleRad,
    options,
  );

  for (const id of movingGroupIds) {
    const part = parts.get(id);
    if (part) {
      part.worldMatrix.premultiply(deltaMatrix);
    }
  }

  return deltaMatrix;
}

/**
 * 初期ワールド行列のマップに対し、ワールド平行移動行列 T(Δp) を左から掛けて返す。
 */
export function translateGroupMatrices(
  initialMatrices: Map<string, THREE.Matrix4>,
  deltaTranslation: THREE.Vector3,
  groupIds: Set<string>,
): Map<string, THREE.Matrix4> {
  const translateMatrix = new THREE.Matrix4().makeTranslation(
    deltaTranslation.x,
    deltaTranslation.y,
    deltaTranslation.z,
  );
  const result = new Map<string, THREE.Matrix4>();

  for (const id of groupIds) {
    const initMat = initialMatrices.get(id);
    if (!initMat) continue;
    result.set(id, initMat.clone().premultiply(translateMatrix));
  }

  return result;
}

/**
 * Returns all instance IDs reachable from `startId` via parent-child tree edges only
 * (ignoring secondary closed-loop constraints).
 */
export function getTreeComponentIds(
  parts: Record<string, PlacedPart>,
  startId: string,
): Set<string> {
  const childrenMap = new Map<string, string[]>();
  for (const p of Object.values(parts)) {
    const pid = p.parentConnection?.parentInstanceId;
    if (!pid || !parts[pid]) continue;
    let list = childrenMap.get(pid);
    if (!list) {
      list = [];
      childrenMap.set(pid, list);
    }
    list.push(p.instanceId);
  }

  const result = new Set<string>();
  const queue = [startId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (result.has(cur) || !parts[cur]) continue;
    result.add(cur);
    const parentId = parts[cur].parentConnection?.parentInstanceId;
    if (parentId && parts[parentId] && !result.has(parentId)) {
      queue.push(parentId);
    }
    for (const cid of childrenMap.get(cur) ?? []) {
      if (!result.has(cid)) queue.push(cid);
    }
  }
  return result;
}

export function hasGroundedInTree(
  treeIds: Set<string>,
  parts: Record<string, PlacedPart>,
): boolean {
  for (const id of treeIds) {
    if (parts[id]?.grounded) return true;
  }
  return false;
}

/**
 * 2パーツ間のジョイントについて、同一連結グループ（閉ループ -> IK）か、
 * 別グループ（剛体移動 -> ΔM一括移動）かを解析し、移動側を決定する。
 */
export function analyzeJointConnection(
  comp1Id: string,
  comp2Id: string,
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  solvedScene?: SolvedScene,
): JointConnectionAnalysis {
  const { partNodes, joints, solvedScene: resolvedScene } = buildAssemblyGraph(
    parts,
    catalog,
    solvedScene,
  );

  const tree1 = getTreeComponentIds(parts, comp1Id);
  const tree2 = getTreeComponentIds(parts, comp2Id);
  const tree1Grounded = hasGroundedInTree(tree1, parts);
  const tree2Grounded = hasGroundedInTree(tree2, parts);

  // Separate kinematic trees where at least one tree is ungrounded can always be directly parented
  if (!tree1.has(comp2Id) && (!tree1Grounded || !tree2Grounded)) {
    const movingSide: 1 | 2 = tree1Grounded
      ? 2
      : tree2Grounded
        ? 1
        : tree2.size < tree1.size
          ? 2
          : 1;
    return {
      partNodes,
      joints,
      solvedScene: resolvedScene,
      group1: tree1,
      group2: tree2,
      group1Grounded: tree1Grounded,
      group2Grounded: tree2Grounded,
      sameGroup: false,
      bothGrounded: false,
      useIK: false,
      movingSide,
    };
  }

  const group1 = getConnectedGroup(comp1Id, partNodes, joints, false);
  const group2 = getConnectedGroup(comp2Id, partNodes, joints, false);

  const sameGroup = group1.has(comp2Id);
  const group1Grounded = hasGroundedInGroup(group1, partNodes);
  const group2Grounded = hasGroundedInGroup(group2, partNodes);
  const bothGrounded = group1Grounded && group2Grounded;
  const useIK = sameGroup || bothGrounded;

  let movingSide: 1 | 2 = 1;
  if (!useIK) {
    if (group1Grounded && !group2Grounded) {
      movingSide = 2;
    } else if (group2Grounded && !group1Grounded) {
      movingSide = 1;
    } else {
      movingSide = group2.size < group1.size ? 2 : 1;
    }
  }

  return {
    partNodes,
    joints,
    solvedScene: resolvedScene,
    group1,
    group2,
    group1Grounded,
    group2Grounded,
    sameGroup,
    bothGrounded,
    useIK,
    movingSide,
  };
}

/**
 * ドラッグ対象パーツが属する連結グループと固定有無を返す。
 */
export function getMovableGroupForDrag(
  partId: string,
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  solvedScene?: SolvedScene,
): MovableGroupInfo {
  const { partNodes, joints, solvedScene: resolvedScene } = buildAssemblyGraph(
    parts,
    catalog,
    solvedScene,
  );
  const groupIds = getConnectedGroup(partId, partNodes, joints, false);
  const isGroundedGroup = hasGroundedInGroup(groupIds, partNodes);
  return {
    groupIds,
    isGroundedGroup,
    partNodes,
    joints,
    solvedScene: resolvedScene,
  };
}

/**
 * 4x4 同次変換行列を RootTransform (position + 正規化 quaternion) に分解する。
 */
export function matrixToRootTransform(m: THREE.Matrix4): RootTransform {
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  m.decompose(pos, quat, scale);
  quat.normalize();
  return {
    position: [pos.x, pos.y, pos.z],
    quaternion: [quat.x, quat.y, quat.z, quat.w],
  };
}

/**
 * secondaryConstraints 等で繋がった移動グループ内の別ルート（parentConnectionを持たないパーツ）に対しても、
 * ΔM を左から掛けて rootTransform を更新し、グループ全体の相対配置を維持する。
 */
export function applyDeltaToExtraRoots(
  parts: Record<string, PlacedPart>,
  movingGroupIds: Set<string>,
  excludeInstanceId: string | null,
  deltaMatrix: THREE.Matrix4,
  solvedScene: SolvedScene,
): void {
  for (const id of movingGroupIds) {
    if (id === excludeInstanceId) continue;
    const part = parts[id];
    if (!part || part.parentConnection) continue;
    const oldSolved = solvedScene[id];
    if (!oldSolved) continue;
    const updatedMat = oldSolved.worldMatrix.clone().premultiply(deltaMatrix);
    part.rootTransform = matrixToRootTransform(updatedMat);
  }
}

/**
 * プレビュー用の部分ワールド行列マップを SolvedScene にオーバーレイする。
 */
export function applyPreviewMatricesToSolvedScene(
  baseSolvedScene: SolvedScene,
  previewMatrices: Record<string, THREE.Matrix4>,
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
): SolvedScene {
  const nextScene: SolvedScene = { ...baseSolvedScene };

  for (const [id, worldMatrix] of Object.entries(previewMatrices)) {
    const part = parts[id];
    const def = part ? catalog[part.partTypeId] : undefined;
    if (!part || !def) continue;

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    worldMatrix.decompose(pos, quat, scale);
    quat.normalize();

    const connectors: Record<string, SolvedConnector> = {};
    for (const connDef of def.connectors) {
      const localMat = buildJointOriginMatrix(connDef);
      const connWorldMat = new THREE.Matrix4().multiplyMatrices(worldMatrix, localMat);
      const e = connWorldMat.elements;
      const axis = new THREE.Vector3(e[8], e[9], e[10]).normalize();
      const up = new THREE.Vector3(e[4], e[5], e[6]).normalize();
      connectors[connDef.id] = {
        id: connDef.id,
        type: connDef.type,
        worldPosition: [e[12], e[13], e[14]],
        worldAxis: [axis.x, axis.y, axis.z],
        worldUp: [up.x, up.y, up.z],
        worldMatrix: connWorldMat,
      };
    }

    const updatedSolved: SolvedPart = {
      instanceId: id,
      worldMatrix: worldMatrix.clone(),
      worldTransform: {
        position: [pos.x, pos.y, pos.z],
        quaternion: [quat.x, quat.y, quat.z, quat.w],
        matrix: Array.from(worldMatrix.elements),
      },
      connectors,
    };
    nextScene[id] = updatedSolved;
  }

  return nextScene;
}
