import * as THREE from 'three';
import { getPartGeometry } from '../scene/partGeometries';
import type {
  AssemblyComputeResult,
  PartDefinition,
  PlacedPart,
  RootTransform,
  SolvedScene,
} from '../types/cad';
import {
  evaluateForwardKinematics,
  isAxleCrossLocked,
  isFrictionPinJoint,
  normalizeAngle,
  sanitizeJointTypeForConnectors,
} from './kinematicsSolver';

/**
 * Matches the StudioFloor build mat surface height in `CadViewport.tsx`.
 */
export const STUDIO_FLOOR_Y = -24.06;

const _corners = [
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
];
const _box = new THREE.Box3();
const _vPivot = new THREE.Vector3();
const _vAxis = new THREE.Vector3();
const _vCom = new THREE.Vector3();
const _vPartPos = new THREE.Vector3();
const _vR = new THREE.Vector3();
const _vRPerp = new THREE.Vector3();
const _vG = new THREE.Vector3(0, -1, 0);
const _vGPerp = new THREE.Vector3();
const _vCross = new THREE.Vector3();

/**
 * Computes the minimum world Y coordinate across the specified parts using their
 * transformed bounding boxes. Returns `null` if no valid parts are found.
 */
export function computeAssemblyMinY(
  parts: Record<string, PlacedPart>,
  solvedScene: SolvedScene,
  targetIds?: Iterable<string>,
): number | null {
  let minY = Infinity;
  const entries: PlacedPart[] = targetIds
    ? Array.from(targetIds)
        .map((id) => parts[id])
        .filter((p): p is PlacedPart => Boolean(p))
    : Object.values(parts);

  for (const part of entries) {
    const solved = solvedScene[part.instanceId];
    if (!solved) continue;
    const geom = getPartGeometry(part.partTypeId);
    if (!geom.boundingBox) {
      geom.computeBoundingBox();
    }
    const bb = geom.boundingBox;
    if (!bb || bb.isEmpty()) {
      const y = solved.worldTransform.position[1];
      if (Number.isFinite(y) && y < minY) minY = y;
      continue;
    }

    const { min, max } = bb;
    _corners[0].set(min.x, min.y, min.z);
    _corners[1].set(min.x, min.y, max.z);
    _corners[2].set(min.x, max.y, min.z);
    _corners[3].set(min.x, max.y, max.z);
    _corners[4].set(max.x, min.y, min.z);
    _corners[5].set(max.x, min.y, max.z);
    _corners[6].set(max.x, max.y, min.z);
    _corners[7].set(max.x, max.y, max.z);

    for (let i = 0; i < 8; i++) {
      _corners[i].applyMatrix4(solved.worldMatrix);
      if (_corners[i].y < minY) {
        minY = _corners[i].y;
      }
    }
  }

  // Keep _box referenced only if needed; avoid unused var
  void _box;
  return Number.isFinite(minY) ? minY : null;
}

/**
 * Shifts all root parts vertically so the lowest point of the assembly sits flush on `floorY`.
 */
export function snapPartsToFloor(
  parts: Record<string, PlacedPart>,
  _catalog: Record<string, PartDefinition>,
  solvedScene: SolvedScene,
  floorY = STUDIO_FLOOR_Y,
): { parts: Record<string, PlacedPart>; deltaY: number } {
  const minY = computeAssemblyMinY(parts, solvedScene);
  if (minY === null) {
    return { parts, deltaY: 0 };
  }
  const deltaY = floorY - minY;
  if (Math.abs(deltaY) < 1e-6) {
    return { parts, deltaY: 0 };
  }

  const shifted: Record<string, PlacedPart> = {};
  for (const [id, p] of Object.entries(parts)) {
    if (!p.parentConnection) {
      const rt = p.rootTransform ?? {
        position: [0, 0, 0] as [number, number, number],
        quaternion: [0, 0, 0, 1] as [number, number, number, number],
      };
      shifted[id] = {
        ...p,
        rootTransform: {
          position: [rt.position[0], rt.position[1] + deltaY, rt.position[2]],
          quaternion: [...rt.quaternion] as [number, number, number, number],
        },
      };
    } else {
      shifted[id] = p;
    }
  }
  return { parts: shifted, deltaY };
}

function collectDescendants(rootId: string, childrenMap: Map<string, string[]>): string[] {
  const result: string[] = [];
  const visited = new Set<string>();
  const stack: string[] = [rootId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    result.push(cur);
    const kids = childrenMap.get(cur);
    if (kids) {
      for (const kid of kids) {
        if (!visited.has(kid)) stack.push(kid);
      }
    }
  }
  return result;
}

function markAncestors(
  startId: string,
  parts: Record<string, PlacedPart>,
  target: Set<string>,
): void {
  let cur: string | undefined = startId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    target.add(cur);
    cur = parts[cur]?.parentConnection?.parentInstanceId;
  }
}

function getEffectiveJointTypeForGravity(
  part: PlacedPart,
  def: PartDefinition | undefined,
  parentConnType?: PartDefinition['connectors'][number]['type'],
  myConnType?: PartDefinition['connectors'][number]['type'],
  isMotorOutputMate = false,
) {
  const isPinMate =
    (parentConnType === 'PIN' && myConnType === 'PIN_HOLE') ||
    (parentConnType === 'PIN_HOLE' && myConnType === 'PIN');
  const rawJointType = part.parentConnection?.jointType
    ? part.parentConnection.jointType
    : isMotorOutputMate
      ? 'revolute'
      : parentConnType === 'SLIDER_RAIL' || myConnType === 'SLIDER_CARRIAGE'
        ? 'slider'
        : parentConnType === 'WHEEL_RIM' || myConnType === 'TIRE_BORE'
          ? 'rigid'
          : isPinMate
            ? 'revolute'
            : def?.category === 'pin'
              ? 'rigid'
              : 'revolute';
  return sanitizeJointTypeForConnectors(rawJointType, parentConnType, myConnType);
}

/**
 * Applies Level-1 Simple Gravity (pure kinematics, zero physics engine):
 * 1. Droops unconstrained free smooth-pin revolute/cylindrical hinges toward -Y
 *    (skips grounded, locked, driven, friction-pin, axle-locked, gear, and closed-loop parts).
 * 2. Settles any completely ungrounded connected component onto `floorY`.
 */
export function applySimpleGravityPass(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  baseResult: AssemblyComputeResult,
  options?: { floorY?: number; lockedInstanceIds?: Set<string> },
): AssemblyComputeResult {
  const floorY = options?.floorY ?? STUDIO_FLOOR_Y;
  const lockedIds = options?.lockedInstanceIds ?? new Set<string>();
  const partList = Object.values(parts);
  if (partList.length === 0) return baseResult;

  // Build parent -> children map & undirected adjacency for connected components
  const childrenMap = new Map<string, string[]>();
  const adj = new Map<string, Set<string>>();
  for (const p of partList) {
    adj.set(p.instanceId, new Set());
  }
  for (const p of partList) {
    const pid = p.parentConnection?.parentInstanceId;
    if (pid && parts[pid]) {
      const list = childrenMap.get(pid);
      if (list) list.push(p.instanceId);
      else childrenMap.set(pid, [p.instanceId]);
      adj.get(pid)!.add(p.instanceId);
      adj.get(p.instanceId)!.add(pid);
    }
    for (const sc of p.secondaryConstraints) {
      if (parts[sc.targetInstanceId]) {
        adj.get(p.instanceId)!.add(sc.targetInstanceId);
        adj.get(sc.targetInstanceId)!.add(p.instanceId);
      }
    }
  }

  // Exclude closed-loop participants (and their ancestors) so loops never break
  const closedLoopIds = new Set<string>();
  for (const p of partList) {
    if (p.secondaryConstraints.length > 0) {
      markAncestors(p.instanceId, parts, closedLoopIds);
      for (const sc of p.secondaryConstraints) {
        if (parts[sc.targetInstanceId]) {
          markAncestors(sc.targetInstanceId, parts, closedLoopIds);
        }
      }
    }
  }

  // Exclude gear/driven/locked parts from drooping
  const gearOrDrivenIds = new Set<string>();
  for (const p of partList) {
    const def = catalog[p.partTypeId];
    if (p.driver?.enabled || lockedIds.has(p.instanceId)) {
      gearOrDrivenIds.add(p.instanceId);
    }
    if (def?.connectors.some((c) => c.type === 'GEAR')) {
      gearOrDrivenIds.add(p.instanceId);
    }
  }

  // Topological order (parents before children)
  const topoOrder: string[] = [];
  const queue: string[] = [];
  for (const p of partList) {
    if (!p.parentConnection || !parts[p.parentConnection.parentInstanceId]) {
      queue.push(p.instanceId);
    }
  }
  const seenTopo = new Set<string>();
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (seenTopo.has(cur)) continue;
    seenTopo.add(cur);
    topoOrder.push(cur);
    const kids = childrenMap.get(cur);
    if (kids) {
      for (const kid of kids) {
        if (!seenTopo.has(kid)) queue.push(kid);
      }
    }
  }
  for (const p of partList) {
    if (!seenTopo.has(p.instanceId)) topoOrder.push(p.instanceId);
  }

  // Start overrides from baseResult solved state
  const angleOverrides: Record<string, number> = { ...baseResult.activeAnglesRad };
  const slideOverrides: Record<string, number> = { ...baseResult.activeSlidesMm };
  const rootOverrides: Record<string, RootTransform> = {};
  for (const [id, rt] of Object.entries(baseResult.activeRootTransforms)) {
    rootOverrides[id] = {
      position: [...rt.position] as [number, number, number],
      quaternion: [...rt.quaternion] as [number, number, number, number],
    };
  }

  const buildFkOverrides = () => {
    const ov: Record<
      string,
      { angleOffset?: number; slideOffset?: number; rootTransform?: RootTransform }
    > = {};
    for (const p of partList) {
      const id = p.instanceId;
      if (p.parentConnection) {
        ov[id] = {
          angleOffset: angleOverrides[id] ?? p.parentConnection.angleOffset,
          slideOffset: slideOverrides[id] ?? p.parentConnection.slideOffset,
        };
      } else if (rootOverrides[id] ?? p.rootTransform) {
        ov[id] = {
          rootTransform: rootOverrides[id] ?? p.rootTransform,
        };
      }
    }
    return ov;
  };

  let curSolved = baseResult.solvedScene;
  let curMatrices = baseResult.partMatrices;
  let anyAngleChanged = false;

  // Precompute eligible free hinges & their subtrees
  const eligibleHinges: { id: string; subtree: string[] }[] = [];
  for (const id of topoOrder) {
    const p = parts[id];
    const pc = p?.parentConnection;
    if (!pc || p.grounded) continue;
    if (lockedIds.has(id) || gearOrDrivenIds.has(id) || closedLoopIds.has(id)) continue;
    const parent = parts[pc.parentInstanceId];
    if (!parent) continue;
    const def = catalog[p.partTypeId];
    const parentDef = catalog[parent.partTypeId];
    const myConn = def?.connectors.find((c) => c.id === pc.myConnectorId);
    const parentConn = parentDef?.connectors.find((c) => c.id === pc.parentConnectorId);
    if (!myConn || !parentConn) continue;

    const jt = getEffectiveJointTypeForGravity(
      p,
      def,
      parentConn.type,
      myConn.type,
      Boolean(parentConn.motorOutput || myConn.motorOutput),
    );
    if (jt !== 'revolute' && jt !== 'cylindrical') continue;
    if (isFrictionPinJoint(parentDef, parentConn, def, myConn)) continue;
    if (isAxleCrossLocked(parentConn.type, myConn.type, parentConn, myConn)) continue;

    const subtree = collectDescendants(id, childrenMap);
    // Do not droop if any descendant is grounded, driven, locked, or in a closed loop
    if (
      subtree.some(
        (sid) =>
          parts[sid]?.grounded ||
          closedLoopIds.has(sid) ||
          gearOrDrivenIds.has(sid) ||
          lockedIds.has(sid),
      )
    ) {
      continue;
    }

    eligibleHinges.push({ id, subtree });
  }

  // Pass A: 2 iterations of free-hinge gravity droop
  if (eligibleHinges.length > 0) {
    for (let pass = 0; pass < 2; pass++) {
      let changedThisPass = false;
      for (const { id, subtree } of eligibleHinges) {
        const p = parts[id];
        const pc = p.parentConnection!;
        const parentSolved = curSolved[pc.parentInstanceId];
        const parentConnSolved = parentSolved?.connectors[pc.parentConnectorId];
        if (!parentConnSolved) continue;

        _vPivot.set(
          parentConnSolved.worldPosition[0],
          parentConnSolved.worldPosition[1],
          parentConnSolved.worldPosition[2],
        );
        _vAxis
          .set(
            parentConnSolved.worldAxis[0],
            parentConnSolved.worldAxis[1],
            parentConnSolved.worldAxis[2],
          )
          .normalize();

        // Gravity projection perpendicular to hinge axis
        const gDotA = _vG.dot(_vAxis);
        _vGPerp.copy(_vG).addScaledVector(_vAxis, -gDotA);
        if (_vGPerp.length() < 0.1) continue;
        _vGPerp.normalize();

        // Weighted subtree center of mass
        _vCom.set(0, 0, 0);
        let totalWeight = 0;
        for (const sid of subtree) {
          const sp = curSolved[sid];
          if (!sp) continue;
          const w = Math.max(1, catalog[parts[sid].partTypeId]?.lengthStuds ?? 1);
          _vPartPos.set(
            sp.worldTransform.position[0],
            sp.worldTransform.position[1],
            sp.worldTransform.position[2],
          );
          _vCom.addScaledVector(_vPartPos, w);
          totalWeight += w;
        }
        if (totalWeight <= 0) continue;
        _vCom.divideScalar(totalWeight);

        _vR.subVectors(_vCom, _vPivot);
        const rDotA = _vR.dot(_vAxis);
        _vRPerp.copy(_vR).addScaledVector(_vAxis, -rDotA);
        if (_vRPerp.length() <= 1.0) continue;
        _vRPerp.normalize();

        _vCross.crossVectors(_vRPerp, _vGPerp);
        const deltaRad = Math.atan2(_vAxis.dot(_vCross), _vRPerp.dot(_vGPerp));
        if (Math.abs(deltaRad) < 1e-4) continue;

        const curAngle = angleOverrides[id] ?? pc.angleOffset;
        let nextAngle = normalizeAngle(curAngle + deltaRad);
        if (pc.limits) {
          if (typeof pc.limits.min === 'number') nextAngle = Math.max(pc.limits.min, nextAngle);
          if (typeof pc.limits.max === 'number') nextAngle = Math.min(pc.limits.max, nextAngle);
        }
        if (Math.abs(nextAngle - curAngle) > 1e-4) {
          angleOverrides[id] = nextAngle;
          changedThisPass = true;
          anyAngleChanged = true;
          const fk = evaluateForwardKinematics(parts, catalog, buildFkOverrides());
          curSolved = fk.solvedScene;
          curMatrices = fk.partMatrices;
        }
      }

      if (!changedThisPass) {
        break;
      }
    }
  }

  // Pass B: Settle completely ungrounded connected components onto `floorY`
  const visitedComp = new Set<string>();
  let anyRootShifted = false;
  for (const p of partList) {
    if (visitedComp.has(p.instanceId)) continue;
    const compIds: string[] = [];
    const stack = [p.instanceId];
    let hasGrounded = false;
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (visitedComp.has(cur)) continue;
      visitedComp.add(cur);
      compIds.push(cur);
      if (parts[cur]?.grounded) hasGrounded = true;
      const neighbors = adj.get(cur);
      if (neighbors) {
        for (const n of neighbors) {
          if (!visitedComp.has(n)) stack.push(n);
        }
      }
    }
    if (hasGrounded) continue;

    const minY = computeAssemblyMinY(parts, curSolved, compIds);
    if (minY !== null && minY > floorY + 1e-3) {
      const deltaY = floorY - minY;
      for (const cid of compIds) {
        const cp = parts[cid];
        if (!cp || cp.parentConnection) continue;
        const baseRt = rootOverrides[cid] ?? cp.rootTransform ?? {
          position: [0, 0, 0] as [number, number, number],
          quaternion: [0, 0, 0, 1] as [number, number, number, number],
        };
        rootOverrides[cid] = {
          position: [baseRt.position[0], baseRt.position[1] + deltaY, baseRt.position[2]],
          quaternion: [...baseRt.quaternion] as [number, number, number, number],
        };
        anyRootShifted = true;
      }
    }
  }

  if (anyRootShifted) {
    const fk = evaluateForwardKinematics(parts, catalog, buildFkOverrides());
    curSolved = fk.solvedScene;
    curMatrices = fk.partMatrices;
  }

  if (!anyAngleChanged && !anyRootShifted) {
    return baseResult;
  }

  return {
    ...baseResult,
    solvedScene: curSolved,
    partMatrices: curMatrices,
    activeAnglesRad: angleOverrides,
    activeSlidesMm: slideOverrides,
    activeRootTransforms: rootOverrides,
  };
}
