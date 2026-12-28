import * as THREE from 'three';
import { isHalfThicknessPart } from '../catalog/partsCatalog';
import {
  collectGearNodes,
  computeGearPhaseDeltaRad,
  evaluateGearPairMesh,
  GEAR_AXIS_PARALLEL_DOT,
  type GearMeshRelation,
  type GearNodeInfo,
} from './gearMesh';
import {
  areJointConnectorsCompatible,
  formatConnectorMismatchReason,
} from '../solver/connectorRules';
import type {
  AssemblyComputeResult,
  ClosedLoopConstraint,
  ComputeAssemblyOptions,
  ConnectorDef,
  ConnectorRef,
  ConnectorType,
  DistanceMeasurement,
  DriveTrainNodeInfo,
  JointType,
  MotionDriver,
  MultiJointMove,
  MultiJointResult,
  PartDefinition,
  PlacedPart,
  RootTransform,
  SecondaryConstraint,
  SoftTargetConstraint,
  SolvedConnector,
  SolvedScene,
} from '../types/cad';

const EPS = 1e-6;
const AXIS_PARALLEL_DOT = 0.985;

const _vX = new THREE.Vector3();
const _vY = new THREE.Vector3();
const _vZ = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vAlt = new THREE.Vector3();
const _vPos = new THREE.Vector3();
const _vScale = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _mConn = new THREE.Matrix4();
const _mTemp = new THREE.Matrix4();

export function normalizeAngle(rad: number): number {
  let a = (rad + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

export type SlideNotchStepMm = 2 | 4 | 8;

/**
 * Snaps an axial slide offset to 2 mm (0.25 stud), 4 mm (0.5 stud), or 8 mm (1 stud) notches,
 * or 0.5 mm increments when `fine` (Alt-key precision) is true.
 */
export function snapSlideOffsetMm(
  rawMm: number,
  options?: { stepMm?: SlideNotchStepMm; fine?: boolean },
): number {
  const step = options?.fine ? 0.5 : (options?.stepMm ?? 4);
  const snapped = Math.round(rawMm / step) * step;
  return Object.is(snapped, -0) ? 0 : snapped;
}

export function getDriverLimitsDeg(driver: MotionDriver): {
  minDeg: number;
  maxDeg: number;
} {
  const mode = driver.mode ?? 'continuous';
  if (mode === 'continuous') {
    return { minDeg: 0, maxDeg: 360 };
  }
  const a = driver.minDeg ?? -45;
  const b = driver.maxDeg ?? 45;
  return a <= b ? { minDeg: a, maxDeg: b } : { minDeg: b, maxDeg: a };
}

export function computeDriverCycleSec(driver: MotionDriver): number {
  const rpm = Math.max(driver.rpm, 0.1);
  const degPerSec = rpm * 6;
  const mode = driver.mode ?? 'continuous';
  if (mode === 'continuous') {
    return 60 / rpm;
  }
  const { minDeg, maxDeg } = getDriverLimitsDeg(driver);
  const span = Math.max(0.5, maxDeg - minDeg);
  return mode === 'pingpong' ? (2 * span) / degPerSec : span / degPerSec;
}

export function computeDriverDeltaRad(driver: MotionDriver, timeSec: number): number {
  if (!driver.enabled) return 0;
  const degPerSec = driver.rpm * 6;
  const mode = driver.mode ?? 'continuous';

  if (mode === 'continuous') {
    return (driver.direction * degPerSec * timeSec * Math.PI) / 180;
  }

  const { minDeg, maxDeg } = getDriverLimitsDeg(driver);
  if (mode === 'clamp') {
    const rawDeg = driver.direction * degPerSec * timeSec;
    const clamped = Math.max(minDeg, Math.min(maxDeg, rawDeg));
    return (clamped * Math.PI) / 180;
  }

  // pingpong: triangle wave within [minDeg, maxDeg] starting near 0 in driver.direction
  const span = maxDeg - minDeg;
  if (span <= EPS) {
    return (minDeg * Math.PI) / 180;
  }
  const startDeg = Math.max(minDeg, Math.min(maxDeg, 0));
  const p0 =
    driver.direction === 1
      ? startDeg - minDeg
      : 2 * span - (startDeg - minDeg);
  const period = 2 * span;
  const phase = (((p0 + degPerSec * timeSec) % period) + period) % period;
  const deltaDeg = minDeg + (phase <= span ? phase : period - phase);
  return (deltaDeg * Math.PI) / 180;
}

export function computeDriverTimeForDeg(
  driver: MotionDriver,
  targetDeg: number,
): number {
  const degPerSec = Math.max(driver.rpm, 0.1) * 6;
  const mode = driver.mode ?? 'continuous';

  if (mode === 'continuous') {
    const signedDeg = driver.direction === 1 ? targetDeg : -targetDeg;
    const norm = ((signedDeg % 360) + 360) % 360;
    return norm / degPerSec;
  }

  const { minDeg, maxDeg } = getDriverLimitsDeg(driver);
  const clamped = Math.max(minDeg, Math.min(maxDeg, targetDeg));

  if (mode === 'clamp') {
    return Math.max(0, (clamped * driver.direction) / degPerSec);
  }

  const span = maxDeg - minDeg;
  if (span <= EPS) return 0;
  const startDeg = Math.max(minDeg, Math.min(maxDeg, 0));
  const p0 =
    driver.direction === 1
      ? startDeg - minDeg
      : 2 * span - (startDeg - minDeg);
  const period = 2 * span;
  const candA = (((clamped - minDeg) - p0) % period + period) % period;
  const candB = (((period - (clamped - minDeg)) - p0) % period + period) % period;
  const bestDelta = Math.min(candA, candB);
  return bestDelta / degPerSec;
}

/**
 * Constructs a right-handed column-major THREE.Matrix4 for a connector's JointOrigin.
 * Local Z aligns with `localDirection`, local Y aligns with orthogonalized `localUp`.
 */
export function buildJointOriginMatrix(connector: ConnectorDef): THREE.Matrix4 {
  if (connector.localMatrix && connector.localMatrix.length === 16) {
    return new THREE.Matrix4().fromArray(connector.localMatrix);
  }

  _vZ.set(connector.localDirection[0], connector.localDirection[1], connector.localDirection[2]);
  if (_vZ.lengthSq() < EPS * EPS) {
    _vZ.set(0, 0, 1);
  } else {
    _vZ.normalize();
  }

  if (connector.localUp) {
    _vUp.set(connector.localUp[0], connector.localUp[1], connector.localUp[2]);
  } else {
    _vUp.set(0, 1, 0);
  }

  _vX.crossVectors(_vUp, _vZ);
  if (_vX.lengthSq() < EPS * EPS) {
    if (Math.abs(_vZ.y) < 0.9) {
      _vAlt.set(0, 1, 0);
    } else {
      _vAlt.set(1, 0, 0);
    }
    _vX.crossVectors(_vAlt, _vZ);
  }
  _vX.normalize();

  _vY.crossVectors(_vZ, _vX).normalize();

  const mat = new THREE.Matrix4().makeBasis(_vX, _vY, _vZ);
  mat.setPosition(
    connector.localPosition[0],
    connector.localPosition[1],
    connector.localPosition[2],
  );
  return mat;
}

function setConnectionTransformMatrix(
  out: THREE.Matrix4,
  slideOffset: number,
  angleOffset: number,
  flipped: boolean,
): THREE.Matrix4 {
  const c = Math.cos(angleOffset);
  const s = Math.sin(angleOffset);
  const f = flipped ? -1 : 1;
  // T_z(slideOffset) * R_z(angleOffset) * (flipped ? R_y(PI) : I)
  return out.set(
    f * c, -s, 0, 0,
    f * s,  c, 0, 0,
    0,      0, f, slideOffset,
    0,      0, 0, 1,
  );
}

export interface StateOverride {
  angleOffset?: number;
  slideOffset?: number;
  rootTransform?: RootTransform;
}

interface PrecomputedPartInfo {
  instanceId: string;
  part: PlacedPart;
  def: PartDefinition;
  parentConnDef?: ConnectorDef;
  myConnDef?: ConnectorDef;
  parentConnMat: THREE.Matrix4 | null;
  myConnInvMat: THREE.Matrix4 | null;
  connectorLocalMats: Record<string, THREE.Matrix4>;
}

function buildPartInfos(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
): Record<string, PrecomputedPartInfo> {
  const infos: Record<string, PrecomputedPartInfo> = {};

  for (const part of Object.values(parts)) {
    const def = catalog[part.partTypeId];
    if (!def) continue;

    const connectorLocalMats: Record<string, THREE.Matrix4> = {};
    for (const c of def.connectors) {
      connectorLocalMats[c.id] = buildJointOriginMatrix(c);
    }

    let parentConnDef: ConnectorDef | undefined;
    let myConnDef: ConnectorDef | undefined;
    let parentConnMat: THREE.Matrix4 | null = null;
    let myConnInvMat: THREE.Matrix4 | null = null;

    if (part.parentConnection) {
      const pc = part.parentConnection;
      const parentPart = parts[pc.parentInstanceId];
      const parentDef = parentPart ? catalog[parentPart.partTypeId] : undefined;
      parentConnDef = parentDef?.connectors.find((c) => c.id === pc.parentConnectorId);
      myConnDef = def.connectors.find((c) => c.id === pc.myConnectorId);

      if (parentConnDef && myConnDef) {
        parentConnMat = buildJointOriginMatrix(parentConnDef);
        myConnInvMat = buildJointOriginMatrix(myConnDef).invert();
      }
    }

    infos[part.instanceId] = {
      instanceId: part.instanceId,
      part,
      def,
      parentConnDef,
      myConnDef,
      parentConnMat,
      myConnInvMat,
      connectorLocalMats,
    };
  }

  return infos;
}

function resolvePartMatrices(
  infos: Record<string, PrecomputedPartInfo>,
  angles: Record<string, number>,
  slides: Record<string, number>,
  roots: Record<string, RootTransform | undefined>,
  outMatrices: Record<string, THREE.Matrix4>,
): void {
  const resolved = new Set<string>();
  const visiting = new Set<string>();

  function resolve(id: string): THREE.Matrix4 | null {
    if (resolved.has(id)) return outMatrices[id];
    if (visiting.has(id)) return null;

    const info = infos[id];
    if (!info) return null;

    visiting.add(id);
    let mat = outMatrices[id];
    if (!mat) {
      mat = new THREE.Matrix4();
      outMatrices[id] = mat;
    }

    const pc = info.part.parentConnection;
    if (!pc) {
      const rt = roots[id] ?? info.part.rootTransform;
      if (rt) {
        _vPos.set(rt.position[0], rt.position[1], rt.position[2]);
        _quat.set(rt.quaternion[0], rt.quaternion[1], rt.quaternion[2], rt.quaternion[3]).normalize();
        _vScale.set(1, 1, 1);
        mat.compose(_vPos, _quat, _vScale);
      } else {
        mat.identity();
      }
    } else {
      const parentMat = resolve(pc.parentInstanceId);
      if (!parentMat || !info.parentConnMat || !info.myConnInvMat) {
        mat.identity();
      } else {
        const angle = angles[id] ?? pc.angleOffset;
        const slide = slides[id] ?? pc.slideOffset;
        setConnectionTransformMatrix(_mConn, slide, angle, Boolean(pc.flipped));
        _mTemp.multiplyMatrices(parentMat, info.parentConnMat);
        mat.multiplyMatrices(_mTemp, _mConn);
        mat.multiply(info.myConnInvMat);
      }
    }

    visiting.delete(id);
    resolved.add(id);
    return mat;
  }

  for (const id of Object.keys(infos)) {
    resolve(id);
  }
}

function buildRelevantTopoIds(
  parts: Record<string, PlacedPart>,
  infos: Record<string, PrecomputedPartInfo>,
  seedIds: Iterable<string>,
): { relevantIds: Set<string>; topoIds: string[] } {
  const relevantIds = new Set<string>();
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const topoIds: string[] = [];

  function visit(id: string): void {
    if (visited.has(id) || visiting.has(id)) return;
    const info = infos[id];
    const part = parts[id];
    if (!info || !part) return;
    visiting.add(id);
    relevantIds.add(id);
    const pid = part.parentConnection?.parentInstanceId;
    if (pid && infos[pid]) {
      visit(pid);
    }
    visiting.delete(id);
    visited.add(id);
    topoIds.push(id);
  }

  for (const id of seedIds) {
    visit(id);
  }

  return { relevantIds, topoIds };
}

function resolveTopoMatrices(
  topoIds: string[],
  infos: Record<string, PrecomputedPartInfo>,
  angles: Record<string, number>,
  slides: Record<string, number>,
  roots: Record<string, RootTransform | undefined>,
  outMatrices: Record<string, THREE.Matrix4>,
): void {
  for (let i = 0; i < topoIds.length; i++) {
    const id = topoIds[i];
    const info = infos[id];
    const mat = outMatrices[id];
    const pc = info.part.parentConnection;
    if (!pc) {
      const rt = roots[id] ?? info.part.rootTransform;
      if (rt) {
        _vPos.set(rt.position[0], rt.position[1], rt.position[2]);
        _quat.set(rt.quaternion[0], rt.quaternion[1], rt.quaternion[2], rt.quaternion[3]).normalize();
        _vScale.set(1, 1, 1);
        mat.compose(_vPos, _quat, _vScale);
      } else {
        mat.identity();
      }
    } else {
      const parentMat = outMatrices[pc.parentInstanceId];
      if (!parentMat || !info.parentConnMat || !info.myConnInvMat) {
        mat.identity();
      } else {
        const angle = angles[id] ?? pc.angleOffset;
        const slide = slides[id] ?? pc.slideOffset;
        setConnectionTransformMatrix(_mConn, slide, angle, Boolean(pc.flipped));
        _mTemp.multiplyMatrices(parentMat, info.parentConnMat);
        mat.multiplyMatrices(_mTemp, _mConn);
        mat.multiply(info.myConnInvMat);
      }
    }
  }
}

/**
 * Evaluates full forward kinematics for all parts and connectors using THREE.Matrix4.
 */
export function evaluateForwardKinematics(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  overrides?: Record<string, StateOverride>,
): { solvedScene: SolvedScene; partMatrices: Record<string, THREE.Matrix4> } {
  const infos = buildPartInfos(parts, catalog);
  const angles: Record<string, number> = {};
  const slides: Record<string, number> = {};
  const roots: Record<string, RootTransform | undefined> = {};

  for (const [id, part] of Object.entries(parts)) {
    const ov = overrides?.[id];
    if (part.parentConnection) {
      angles[id] = ov?.angleOffset ?? part.parentConnection.angleOffset;
      slides[id] = ov?.slideOffset ?? part.parentConnection.slideOffset;
    } else {
      roots[id] = ov?.rootTransform ?? part.rootTransform;
    }
  }

  const partMatrices: Record<string, THREE.Matrix4> = {};
  resolvePartMatrices(infos, angles, slides, roots, partMatrices);

  const solvedScene: SolvedScene = {};
  for (const [id, info] of Object.entries(infos)) {
    const worldMatrix = partMatrices[id] ?? new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    worldMatrix.decompose(pos, q, s);
    q.normalize();

    const connectors: Record<string, SolvedConnector> = {};
    for (const connDef of info.def.connectors) {
      const localMat = info.connectorLocalMats[connDef.id];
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

    solvedScene[id] = {
      instanceId: id,
      worldMatrix: worldMatrix.clone(),
      worldTransform: {
        position: [pos.x, pos.y, pos.z],
        quaternion: [q.x, q.y, q.z, q.w],
        matrix: Array.from(worldMatrix.elements),
      },
      connectors,
    };
  }

  return { solvedScene, partMatrices };
}

/**
 * Solves a symmetric positive-definite linear system A * x = b using Gaussian elimination with partial pivoting.
 */
function solveLinearSystem(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const mat = new Float64Array(n * n);
  mat.set(A);
  const rhs = new Float64Array(n);
  rhs.set(b);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(mat[col * n + col]);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(mat[row * n + col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = row;
      }
    }

    if (maxVal < 1e-12 || !Number.isFinite(maxVal)) {
      return null;
    }

    if (pivotRow !== col) {
      for (let k = col; k < n; k++) {
        const tmp = mat[col * n + k];
        mat[col * n + k] = mat[pivotRow * n + k];
        mat[pivotRow * n + k] = tmp;
      }
      const tmpB = rhs[col];
      rhs[col] = rhs[pivotRow];
      rhs[pivotRow] = tmpB;
    }

    const pivot = mat[col * n + col];
    for (let row = col + 1; row < n; row++) {
      const factor = mat[row * n + col] / pivot;
      if (factor === 0) continue;
      for (let k = col; k < n; k++) {
        mat[row * n + k] -= factor * mat[col * n + k];
      }
      rhs[row] -= factor * rhs[col];
    }
  }

  const x = new Float64Array(n);
  for (let row = n - 1; row >= 0; row--) {
    let sum = rhs[row];
    for (let k = row + 1; k < n; k++) {
      sum -= mat[row * n + k] * x[k];
    }
    const diag = mat[row * n + row];
    if (Math.abs(diag) < 1e-12) return null;
    const val = sum / diag;
    if (!Number.isFinite(val)) return null;
    x[row] = val;
  }

  return x;
}

interface DofVar {
  kind: 'angle' | 'slide' | 'root_x' | 'root_y' | 'root_z';
  instanceId: string;
}

/**
 * Returns true when a joint connects a friction pin (`friction: true`) to a `PIN_HOLE`.
 * Power/rotation is NOT transmitted across friction pin joints.
 */
export function isFrictionPinJoint(
  partADef?: PartDefinition,
  connA?: ConnectorDef,
  partBDef?: PartDefinition,
  connB?: ConnectorDef,
): boolean {
  if (!connA || !connB) return false;
  if (connA.type === 'PIN' && connB.type === 'PIN_HOLE' && partADef?.friction === true) return true;
  if (connB.type === 'PIN' && connA.type === 'PIN_HOLE' && partBDef?.friction === true) return true;
  return false;
}

export function isAxleCrossLocked(
  typeA?: ConnectorType,
  typeB?: ConnectorType,
  connA?: ConnectorDef,
  connB?: ConnectorDef,
): boolean {
  if (connA?.motorOutput || connB?.motorOutput) {
    return false;
  }
  return (
    (typeA === 'AXLE' && typeB === 'AXLE_HOLE') ||
    (typeA === 'AXLE_HOLE' && typeB === 'AXLE')
  );
}

export function getAllowedJointTypesForConnectors(
  connA?: ConnectorDef,
  connB?: ConnectorDef,
): JointType[] {
  const typeA = connA?.type;
  const typeB = connB?.type;
  if (!typeA || !typeB) {
    return ['rigid', 'revolute', 'slider', 'cylindrical'];
  }
  const pair = [typeA, typeB].sort().join('+');
  if (pair === 'ANTI_STUD+STUD' || pair === 'TIRE_BORE+WHEEL_RIM') {
    return ['rigid'];
  }
  if (pair === 'SLIDER_CARRIAGE+SLIDER_RAIL') {
    return ['slider', 'rigid'];
  }
  if (pair === 'AXLE+AXLE_HOLE') {
    if (connA?.motorOutput || connB?.motorOutput) {
      return ['revolute', 'cylindrical', 'rigid'];
    }
    return ['rigid', 'slider'];
  }
  if (pair === 'PIN+PIN_HOLE' || pair === 'AXLE+PIN_HOLE') {
    return ['revolute', 'rigid', 'cylindrical', 'slider'];
  }
  return ['rigid', 'revolute', 'slider', 'cylindrical'];
}

export function sanitizeJointTypeForConnectors(
  jointType: JointType,
  typeA?: ConnectorType,
  typeB?: ConnectorType,
  connA?: ConnectorDef,
  connB?: ConnectorDef,
): JointType {
  const resolvedA: ConnectorDef | undefined =
    connA ?? (typeA ? { id: '', type: typeA, localPosition: [0, 0, 0], localDirection: [0, 0, 1] } : undefined);
  const resolvedB: ConnectorDef | undefined =
    connB ?? (typeB ? { id: '', type: typeB, localPosition: [0, 0, 0], localDirection: [0, 0, 1] } : undefined);
  const allowed = getAllowedJointTypesForConnectors(resolvedA, resolvedB);
  if (allowed.includes(jointType)) return jointType;
  if (jointType === 'cylindrical' && allowed.includes('slider')) return 'slider';
  if (jointType === 'cylindrical' && allowed.includes('revolute')) return 'revolute';
  return allowed[0];
}

function getEffectiveJointType(
  part: PlacedPart,
  def: PartDefinition | undefined,
  parentConnDef?: ConnectorDef,
  myConnDef?: ConnectorDef,
  _parentDef?: PartDefinition,
): JointType {
  const isPinMate =
    (parentConnDef?.type === 'PIN' && myConnDef?.type === 'PIN_HOLE') ||
    (parentConnDef?.type === 'PIN_HOLE' && myConnDef?.type === 'PIN');
  const isMotorOutputMate = Boolean(parentConnDef?.motorOutput || myConnDef?.motorOutput);
  const rawJointType: JointType = part.parentConnection?.jointType
    ? part.parentConnection.jointType
    : isMotorOutputMate
      ? 'revolute'
      : parentConnDef?.type === 'SLIDER_RAIL' || myConnDef?.type === 'SLIDER_CARRIAGE'
        ? 'slider'
        : parentConnDef?.type === 'WHEEL_RIM' || myConnDef?.type === 'TIRE_BORE'
          ? 'rigid'
          : isPinMate
            ? 'revolute'
            : def?.category === 'pin'
              ? 'rigid'
              : 'revolute';
  return sanitizeJointTypeForConnectors(
    rawJointType,
    parentConnDef?.type,
    myConnDef?.type,
    parentConnDef,
    myConnDef,
  );
}

function getConnectorWorldPosAndAxis(
  partMat: THREE.Matrix4,
  localConnMat: THREE.Matrix4,
  outPos: THREE.Vector3,
  outAxis: THREE.Vector3,
): void {
  _mTemp.multiplyMatrices(partMat, localConnMat);
  const e = _mTemp.elements;
  outPos.set(e[12], e[13], e[14]);
  outAxis.set(e[8], e[9], e[10]).normalize();
}

function getDeltaAngleForDirection(
  pivot: THREE.Vector3,
  currentTip: THREE.Vector3,
  desiredDir: THREE.Vector3,
  pivotAxis: THREE.Vector3,
): number {
  const curVec = currentTip.clone().sub(pivot);
  const curPerp = curVec.clone().addScaledVector(pivotAxis, -curVec.dot(pivotAxis));
  const desPerp = desiredDir.clone().addScaledVector(pivotAxis, -desiredDir.dot(pivotAxis));
  if (curPerp.lengthSq() < 1e-8 || desPerp.lengthSq() < 1e-8) return 0;
  curPerp.normalize();
  desPerp.normalize();

  const cross = new THREE.Vector3().crossVectors(curPerp, desPerp);
  const sinVal = cross.dot(pivotAxis);
  const cosVal = curPerp.dot(desPerp);
  return Math.atan2(sinVal, cosVal);
}

function isFastenerCategory(category: PartDefinition['category']): boolean {
  return category === 'pin' || category === 'axle';
}

function isRedundantCoaxialFastener(
  id: string,
  parts: Record<string, PlacedPart>,
  infos: Record<string, PrecomputedPartInfo>,
): boolean {
  const info = infos[id];
  const part = parts[id];
  if (!info || !part?.parentConnection || !isFastenerCategory(info.def.category)) return false;
  const jt = getEffectiveJointType(part, info.def, info.parentConnDef, info.myConnDef);
  if (jt === 'rigid') return false;

  // Redundant only if every direct child connected to this pin/axle already has its own revolute/cylindrical joint
  let hasChild = false;
  for (const child of Object.values(parts)) {
    if (child.parentConnection?.parentInstanceId !== id) continue;
    const cInfo = infos[child.instanceId];
    if (!cInfo) continue;
    hasChild = true;
    const cJt = getEffectiveJointType(child, cInfo.def, cInfo.parentConnDef, cInfo.myConnDef);
    if (cJt !== 'revolute' && cJt !== 'cylindrical') {
      return false;
    }
  }
  return hasChild;
}

function findEffectiveMovableAncestor(
  startId: string,
  targetWorldPoint: THREE.Vector3,
  parts: Record<string, PlacedPart>,
  infos: Record<string, PrecomputedPartInfo>,
  mats: Record<string, THREE.Matrix4>,
  dofSet: Set<string>,
): string | null {
  let cur: string | undefined = startId;
  const visited = new Set<string>();
  const pivPos = new THREE.Vector3();
  const pivAxis = new THREE.Vector3();

  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const part: PlacedPart | undefined = parts[cur];
    if (!part) return null;
    if (part.grounded) return null;

    const info = infos[cur];
    const pc: PlacedPart['parentConnection'] = part.parentConnection;
    if (!pc || !info) return null;

    if (dofSet.has(cur) && !isRedundantCoaxialFastener(cur, parts, infos)) {
      const jt = getEffectiveJointType(part, info.def, info.parentConnDef, info.myConnDef);
      const isFastener = isFastenerCategory(info.def.category);

      if (jt === 'slider') {
        return cur;
      }

      if (jt === 'cylindrical' && !isFastener) {
        return cur;
      }

      if (jt === 'revolute' || (jt === 'cylindrical' && isFastener)) {
        const parentMat = mats[pc.parentInstanceId];
        const parentLocal = infos[pc.parentInstanceId]?.connectorLocalMats[pc.parentConnectorId];
        if (parentMat && parentLocal) {
          getConnectorWorldPosAndAxis(parentMat, parentLocal, pivPos, pivAxis);
          const diff = targetWorldPoint.clone().sub(pivPos);
          diff.addScaledVector(pivAxis, -diff.dot(pivAxis));
          if (diff.length() > 1e-3) {
            return cur;
          }
        }
      }
    }

    cur = pc.parentInstanceId;
  }
  return null;
}

function seedClosedLoopBranches(
  parts: Record<string, PlacedPart>,
  infos: Record<string, PrecomputedPartInfo>,
  constraints: ClosedLoopConstraint[],
  dofSet: Set<string>,
  angles: Record<string, number>,
  slides: Record<string, number>,
  roots: Record<string, RootTransform | undefined>,
  forceSeedLastConstraint = false,
): void {
  if (constraints.length === 0) return;

  const mats: Record<string, THREE.Matrix4> = {};
  const pA = new THREE.Vector3();
  const aA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const aB = new THREE.Vector3();
  const P0 = new THREE.Vector3();
  const ax0 = new THREE.Vector3();
  const P1 = new THREE.Vector3();
  const ax1 = new THREE.Vector3();
  const P2 = new THREE.Vector3();
  const ax2 = new THREE.Vector3();

  for (let ci = 0; ci < constraints.length; ci++) {
    const c = constraints[ci];
    const isLast = ci === constraints.length - 1;
    const infoA = infos[c.instanceIdA];
    const infoB = infos[c.instanceIdB];
    if (!infoA || !infoB) continue;
    const localA = infoA.connectorLocalMats[c.connectorIdA];
    const localB = infoB.connectorLocalMats[c.connectorIdB];
    if (!localA || !localB) continue;

    resolvePartMatrices(infos, angles, slides, roots, mats);
    getConnectorWorldPosAndAxis(mats[c.instanceIdA], localA, pA, aA);
    getConnectorWorldPosAndAxis(mats[c.instanceIdB], localB, pB, aB);

    const diff = pA.clone().sub(pB);
    const isParallel = Math.abs(aA.dot(aB)) > AXIS_PARALLEL_DOT;
    const errVec = isParallel
      ? diff.clone().addScaledVector(aA, -diff.dot(aA))
      : diff.clone();
    if (errVec.length() < 1.0 && !(forceSeedLastConstraint && isLast)) continue;

    const movableA = findEffectiveMovableAncestor(c.instanceIdA, pA, parts, infos, mats, dofSet);
    const movableB = findEffectiveMovableAncestor(c.instanceIdB, pB, parts, infos, mats, dofSet);
    const partA = movableA ? parts[movableA] : undefined;
    const partB = movableB ? parts[movableB] : undefined;
    const canMoveA = Boolean(movableA && partA?.parentConnection);
    const canMoveB = Boolean(movableB && partB?.parentConnection);
    const solSign = c.solutionIndex === 1 ? -1 : 1;

    if (c.kind === 'slider_mate') {
      const infoMA = movableA ? infos[movableA] : undefined;
      const infoMB = movableB ? infos[movableB] : undefined;
      const jtA =
        partA && infoMA
          ? getEffectiveJointType(partA, infoMA.def, infoMA.parentConnDef, infoMA.myConnDef)
          : 'rigid';
      const jtB =
        partB && infoMB
          ? getEffectiveJointType(partB, infoMB.def, infoMB.parentConnDef, infoMB.myConnDef)
          : 'rigid';
      const aIsSlider = jtA === 'slider' || jtA === 'cylindrical';
      const rodMoveId = aIsSlider ? movableB : movableA;
      const rodConnOwnerId = aIsSlider ? c.instanceIdB : c.instanceIdA;
      const rodConnId = aIsSlider ? c.connectorIdB : c.connectorIdA;
      const pistonMoveId = aIsSlider ? movableA : movableB;
      const pistonConnOwnerId = aIsSlider ? c.instanceIdA : c.instanceIdB;
      const pistonConnId = aIsSlider ? c.connectorIdA : c.connectorIdB;

      const rodPart = rodMoveId ? parts[rodMoveId] : undefined;
      const pistonPart = pistonMoveId ? parts[pistonMoveId] : undefined;
      if (!rodPart?.parentConnection || !pistonPart?.parentConnection) continue;

      const rodPivotInfo = infos[rodPart.parentConnection.parentInstanceId];
      const railInfo = infos[pistonPart.parentConnection.parentInstanceId];
      const rodPivotLocal = rodPivotInfo?.connectorLocalMats[rodPart.parentConnection.parentConnectorId];
      const railLocal = railInfo?.connectorLocalMats[pistonPart.parentConnection.parentConnectorId];
      const rodTipLocal = infos[rodConnOwnerId]?.connectorLocalMats[rodConnId];
      const pistonTipLocal = infos[pistonConnOwnerId]?.connectorLocalMats[pistonConnId];
      if (!rodPivotLocal || !railLocal || !rodTipLocal || !pistonTipLocal) continue;

      if (pistonMoveId && dofSet.has(pistonMoveId)) {
        slides[pistonMoveId] = 0;
        resolvePartMatrices(infos, angles, slides, roots, mats);
      }

      getConnectorWorldPosAndAxis(mats[rodPivotInfo.instanceId], rodPivotLocal, P1, ax1);
      getConnectorWorldPosAndAxis(mats[rodConnOwnerId], rodTipLocal, pA, aA);
      getConnectorWorldPosAndAxis(mats[railInfo.instanceId], railLocal, P2, ax2);
      getConnectorWorldPosAndAxis(mats[pistonConnOwnerId], pistonTipLocal, pB, aB);

      const railDir = ax2.clone().addScaledVector(ax1, -ax2.dot(ax1));
      const railDirLenSq = railDir.lengthSq();
      const armLen = pA.clone().sub(P1).addScaledVector(ax1, -(pA.clone().sub(P1).dot(ax1))).length();
      if (railDirLenSq > 1e-6 && pistonMoveId && dofSet.has(pistonMoveId)) {
        const sProj = P1.clone().sub(pB).dot(railDir) / railDirLenSq;
        const seededSlide = sProj + solSign * Math.max(armLen * 0.7, 8.0);
        slides[pistonMoveId] = seededSlide;
        resolvePartMatrices(infos, angles, slides, roots, mats);
        getConnectorWorldPosAndAxis(mats[pistonConnOwnerId], pistonTipLocal, pB, aB);
      }

      if (rodMoveId && dofSet.has(rodMoveId)) {
        const dirToPiston = pB.clone().sub(P1);
        const dAng = getDeltaAngleForDirection(P1, pA, dirToPiston, ax1);
        angles[rodMoveId] = normalizeAngle((angles[rodMoveId] ?? 0) + dAng);
      }
      void jtB;
      continue;
    }

    // revolute_mate branch seeding without Law of Cosines
    if (canMoveA && canMoveB && movableA && movableB && movableA !== movableB) {
      const pcA = partA!.parentConnection!;
      const pcB = partB!.parentConnection!;
      const pivAInfo = infos[pcA.parentInstanceId];
      const pivBInfo = infos[pcB.parentInstanceId];
      const pivALocal = pivAInfo?.connectorLocalMats[pcA.parentConnectorId];
      const pivBLocal = pivBInfo?.connectorLocalMats[pcB.parentConnectorId];
      if (!pivALocal || !pivBLocal) continue;

      getConnectorWorldPosAndAxis(mats[pivAInfo.instanceId], pivALocal, P1, ax1);
      getConnectorWorldPosAndAxis(mats[pivBInfo.instanceId], pivBLocal, P2, ax2);

      const chord = P2.clone().sub(P1);
      const u = chord.clone().addScaledVector(ax1, -chord.dot(ax1));
      if (u.lengthSq() > 1e-8) {
        u.normalize();
        const v = new THREE.Vector3().crossVectors(ax1, u).normalize();
        const dir1 = u.clone().addScaledVector(v, solSign);
        const dir2 = u.clone().negate().addScaledVector(v, solSign);

        const dA = getDeltaAngleForDirection(P1, pA, dir1, ax1);
        const dB = getDeltaAngleForDirection(P2, pB, dir2, ax2);
        angles[movableA] = normalizeAngle((angles[movableA] ?? 0) + dA);
        angles[movableB] = normalizeAngle((angles[movableB] ?? 0) + dB);
      }
    } else if (canMoveA || canMoveB) {
      const movingId = (canMoveA ? movableA : movableB)!;
      const connOwnerId = canMoveA ? c.instanceIdA : c.instanceIdB;
      const movingConnLocal = canMoveA ? localA : localB;
      const fixedPos = canMoveA ? pB : pA;
      const pc = parts[movingId].parentConnection!;
      const pivInfo = infos[pc.parentInstanceId];
      const pivLocal = pivInfo?.connectorLocalMats[pc.parentConnectorId];
      if (!pivLocal) continue;

      getConnectorWorldPosAndAxis(mats[pivInfo.instanceId], pivLocal, P1, ax1);

      // 2-link serial arm elbow seed when an upstream link (e.g. rocker -> red_beam) is also free
      const upperId = findEffectiveMovableAncestor(
        pc.parentInstanceId,
        P1,
        parts,
        infos,
        mats,
        dofSet,
      );
      if (upperId && upperId !== movingId && parts[upperId]?.parentConnection) {
        const upperPc = parts[upperId].parentConnection!;
        const upperPivInfo = infos[upperPc.parentInstanceId];
        const upperPivLocal = upperPivInfo?.connectorLocalMats[upperPc.parentConnectorId];
        if (upperPivLocal) {
          getConnectorWorldPosAndAxis(mats[upperPivInfo.instanceId], upperPivLocal, P0, ax0);
          const chord0 = fixedPos.clone().sub(P0);
          const u0 = chord0.clone().addScaledVector(ax0, -chord0.dot(ax0));
          if (u0.lengthSq() > 1e-8) {
            u0.normalize();
            const v0 = new THREE.Vector3().crossVectors(ax0, u0).normalize();
            const desiredUpperDir = u0.clone().addScaledVector(v0, solSign);
            const dUpper = getDeltaAngleForDirection(P0, P1, desiredUpperDir, ax0);
            angles[upperId] = normalizeAngle((angles[upperId] ?? 0) + dUpper);
            resolvePartMatrices(infos, angles, slides, roots, mats);
            getConnectorWorldPosAndAxis(mats[pivInfo.instanceId], pivLocal, P1, ax1);
          }
        }
      }

      getConnectorWorldPosAndAxis(mats[connOwnerId], movingConnLocal, pA, aA);
      const dAng = getDeltaAngleForDirection(P1, pA, fixedPos.clone().sub(P1), ax1);
      angles[movingId] = normalizeAngle((angles[movingId] ?? 0) + dAng);
    }
  }
}

export interface DlsSolveOutput {
  angles: Record<string, number>;
  slides: Record<string, number>;
  roots: Record<string, RootTransform | undefined>;
  converged: boolean;
  iterations: number;
  residualErrorMm: number;
  constraintErrorsMm: number[];
}

/**
 * Numerical-Jacobian Damped Least Squares (Levenberg-Marquardt) inverse kinematics solver.
 * Operates exclusively with THREE.Matrix4 forward kinematics and never diverges on unreachable targets.
 */
export interface InternalDlsOptions extends ComputeAssemblyOptions {
  forceSeedLastConstraint?: boolean;
}

export function solveKinematicsDLS(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  options: InternalDlsOptions = {},
): DlsSolveOutput {
  const infos = buildPartInfos(parts, catalog);
  const softTargets: SoftTargetConstraint[] = options.softTargets ?? [];
  const softTargetIds = new Set(softTargets.map((t) => t.instanceId));

  // Collect all closed-loop constraints
  const constraints: ClosedLoopConstraint[] = [];
  for (const part of Object.values(parts)) {
    for (const sc of part.secondaryConstraints) {
      constraints.push({
        instanceIdA: part.instanceId,
        connectorIdA: sc.myConnectorId,
        instanceIdB: sc.targetInstanceId,
        connectorIdB: sc.targetConnectorId,
        kind: sc.kind ?? 'revolute_mate',
        solutionIndex: sc.solutionIndex ?? 0,
      });
    }
  }
  if (options.extraConstraints) {
    constraints.push(...options.extraConstraints);
  }

  // Initial state vectors
  const angles: Record<string, number> = {};
  const slides: Record<string, number> = {};
  const roots: Record<string, RootTransform | undefined> = {};

  for (const [id, part] of Object.entries(parts)) {
    const ov = options.initialStateOverrides?.[id];
    if (part.parentConnection) {
      angles[id] = ov?.angleOffset ?? part.parentConnection.angleOffset;
      slides[id] = ov?.slideOffset ?? part.parentConnection.slideOffset;
    } else {
      const baseRt = ov?.rootTransform ?? part.rootTransform;
      roots[id] = baseRt
        ? {
            position: [...baseRt.position] as [number, number, number],
            quaternion: [...baseRt.quaternion] as [number, number, number, number],
          }
        : {
            position: [0, 0, 0],
            quaternion: [0, 0, 0, 1],
          };
    }
  }

  // Collect all part IDs that affect constraints or soft targets (their ancestor chains)
  const seedIds: string[] = [];
  for (const c of constraints) {
    seedIds.push(c.instanceIdA, c.instanceIdB);
  }
  for (const st of softTargets) {
    seedIds.push(st.instanceId);
  }
  const { relevantIds, topoIds } = buildRelevantTopoIds(parts, infos, seedIds);

  // Build state variable vector q (DOFs)
  const dofs: DofVar[] = [];
  const dofInstanceSet = new Set<string>();

  for (const [id, part] of Object.entries(parts)) {
    if (part.grounded) continue;
    if (options.lockedInstanceIds?.has(id)) continue;
    if (options.activeDofInstanceIds) {
      if (!options.activeDofInstanceIds.has(id)) continue;
    } else if (!relevantIds.has(id)) {
      continue;
    }

    const info = infos[id];
    if (!info) continue;

    if (part.parentConnection) {
      if (!options.activeDofInstanceIds && isRedundantCoaxialFastener(id, parts, infos)) continue;
      const jt = getEffectiveJointType(part, info.def, info.parentConnDef, info.myConnDef);
      if (jt === 'revolute' || jt === 'cylindrical') {
        dofs.push({ kind: 'angle', instanceId: id });
        dofInstanceSet.add(id);
      }
      if (jt === 'slider' || jt === 'cylindrical') {
        dofs.push({ kind: 'slide', instanceId: id });
        dofInstanceSet.add(id);
      }
    } else if (softTargetIds.has(id)) {
      dofs.push({ kind: 'root_x', instanceId: id });
      dofs.push({ kind: 'root_y', instanceId: id });
      dofs.push({ kind: 'root_z', instanceId: id });
      dofInstanceSet.add(id);
    }
  }

  if (options.seedBranches) {
    seedClosedLoopBranches(
      parts,
      infos,
      constraints,
      dofInstanceSet,
      angles,
      slides,
      roots,
      Boolean(options.forceSeedLastConstraint),
    );
  }

  const n = dofs.length;
  const hasSoft = softTargets.length > 0;
  const wHardBase = hasSoft ? 40.0 : 1.0;
  const wReg = options.regularizationWeight ?? (hasSoft ? 0.005 : 0);
  const m = constraints.length * 3 + softTargets.length * 3 + (wReg > 0 ? n : 0);

  if (n === 0 || (constraints.length === 0 && softTargets.length === 0)) {
    const errOut = computePureConstraintErrors(infos, constraints, angles, slides, roots);
    return {
      angles,
      slides,
      roots,
      converged: errOut.maxError <= 0.05,
      iterations: 0,
      residualErrorMm: errOut.maxError,
      constraintErrorsMm: errOut.errors,
    };
  }

  const q = new Float64Array(n);
  const qInit = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    const dof = dofs[j];
    let val = 0;
    if (dof.kind === 'angle') val = angles[dof.instanceId] ?? 0;
    else if (dof.kind === 'slide') val = slides[dof.instanceId] ?? 0;
    else if (dof.kind === 'root_x') val = roots[dof.instanceId]?.position[0] ?? 0;
    else if (dof.kind === 'root_y') val = roots[dof.instanceId]?.position[1] ?? 0;
    else if (dof.kind === 'root_z') val = roots[dof.instanceId]?.position[2] ?? 0;

    const lim = parts[dof.instanceId]?.parentConnection?.limits;
    if (lim && (dof.kind === 'angle' || dof.kind === 'slide')) {
      if (lim.min !== undefined && val < lim.min) val = lim.min;
      if (lim.max !== undefined && val > lim.max) val = lim.max;
    }

    q[j] = val;
    qInit[j] = val;
  }

  const writeQToState = (vecQ: Float64Array) => {
    for (let j = 0; j < n; j++) {
      const dof = dofs[j];
      const v = vecQ[j];
      if (dof.kind === 'angle') angles[dof.instanceId] = v;
      else if (dof.kind === 'slide') slides[dof.instanceId] = v;
      else if (dof.kind === 'root_x' && roots[dof.instanceId]) roots[dof.instanceId]!.position[0] = v;
      else if (dof.kind === 'root_y' && roots[dof.instanceId]) roots[dof.instanceId]!.position[1] = v;
      else if (dof.kind === 'root_z' && roots[dof.instanceId]) roots[dof.instanceId]!.position[2] = v;
    }
  };

  const mats: Record<string, THREE.Matrix4> = {};
  for (let i = 0; i < topoIds.length; i++) {
    mats[topoIds[i]] = new THREE.Matrix4();
  }
  const posA = new THREE.Vector3();
  const axA = new THREE.Vector3();
  const posB = new THREE.Vector3();
  const axB = new THREE.Vector3();
  const localPt = new THREE.Vector3();

  const evalResiduals = (vecQ: Float64Array, outE: Float64Array): number => {
    writeQToState(vecQ);
    resolveTopoMatrices(topoIds, infos, angles, slides, roots, mats);

    let row = 0;
    for (const c of constraints) {
      const infoA = infos[c.instanceIdA];
      const infoB = infos[c.instanceIdB];
      const localA = infoA?.connectorLocalMats[c.connectorIdA];
      const localB = infoB?.connectorLocalMats[c.connectorIdB];
      const matA = mats[c.instanceIdA];
      const matB = mats[c.instanceIdB];

      if (!localA || !localB || !matA || !matB) {
        outE[row++] = 0;
        outE[row++] = 0;
        outE[row++] = 0;
        continue;
      }

      getConnectorWorldPosAndAxis(matA, localA, posA, axA);
      getConnectorWorldPosAndAxis(matB, localB, posB, axB);

      let dx = posA.x - posB.x;
      let dy = posA.y - posB.y;
      let dz = posA.z - posB.z;

      const dot = axA.x * axB.x + axA.y * axB.y + axA.z * axB.z;
      if (Math.abs(dot) > AXIS_PARALLEL_DOT) {
        const proj = dx * axA.x + dy * axA.y + dz * axA.z;
        dx -= proj * axA.x;
        dy -= proj * axA.y;
        dz -= proj * axA.z;
      }

      const w = wHardBase * (c.weight ?? 1.0);
      outE[row++] = w * dx;
      outE[row++] = w * dy;
      outE[row++] = w * dz;
    }

    for (const st of softTargets) {
      const mat = mats[st.instanceId];
      if (!mat) {
        outE[row++] = 0;
        outE[row++] = 0;
        outE[row++] = 0;
        continue;
      }
      localPt.set(st.localPoint[0], st.localPoint[1], st.localPoint[2]).applyMatrix4(mat);
      const sdx = localPt.x - st.targetWorldPosition[0];
      const sdy = localPt.y - st.targetWorldPosition[1];
      const sdz = localPt.z - st.targetWorldPosition[2];
      const dist = Math.hypot(sdx, sdy, sdz);
      const clampScale = dist > 60 ? 60 / dist : 1.0;
      const w = (st.weight ?? 0.2) * clampScale;
      outE[row++] = w * sdx;
      outE[row++] = w * sdy;
      outE[row++] = w * sdz;
    }

    if (wReg > 0) {
      for (let j = 0; j < n; j++) {
        outE[row++] = wReg * (vecQ[j] - qInit[j]);
      }
    }

    let sumSq = 0;
    for (let i = 0; i < m; i++) {
      sumSq += outE[i] * outE[i];
    }
    return 0.5 * sumSq;
  };

  const eCur = new Float64Array(m);
  const ePlus = new Float64Array(m);
  const eMinus = new Float64Array(m);
  const eTrial = new Float64Array(m);
  const qTrial = new Float64Array(n);
  const J = new Float64Array(m * n);
  const H = new Float64Array(n * n);
  const Hdamped = new Float64Array(n * n);
  const grad = new Float64Array(n);
  const negGrad = new Float64Array(n);

  let Fcur = evalResiduals(q, eCur);
  let lambda = options.initialDamping ?? 1e-3;
  const maxIter = options.maxIterations ?? 40;
  let iterations = 0;
  let converged = false;

  for (let iter = 0; iter < maxIter; iter++) {
    iterations = iter + 1;

    if (Fcur < 1e-14) {
      converged = true;
      break;
    }

    // Central finite-difference Jacobian
    for (let j = 0; j < n; j++) {
      const h = dofs[j].kind === 'angle' ? 1e-5 : 1e-4;
      const orig = q[j];

      q[j] = orig + h;
      evalResiduals(q, ePlus);

      q[j] = orig - h;
      evalResiduals(q, eMinus);

      q[j] = orig;

      const inv2h = 1 / (2 * h);
      for (let i = 0; i < m; i++) {
        J[i * n + j] = (ePlus[i] - eMinus[i]) * inv2h;
      }
    }

    // H = J^T * J, grad = J^T * e
    H.fill(0);
    grad.fill(0);
    for (let i = 0; i < m; i++) {
      const ei = eCur[i];
      const rowOffset = i * n;
      for (let j = 0; j < n; j++) {
        const Jij = J[rowOffset + j];
        grad[j] += Jij * ei;
        for (let k = j; k < n; k++) {
          H[j * n + k] += Jij * J[rowOffset + k];
        }
      }
    }
    for (let j = 0; j < n; j++) {
      for (let k = 0; k < j; k++) {
        H[j * n + k] = H[k * n + j];
      }
      negGrad[j] = -grad[j];
    }

    let accepted = false;
    let stepTooSmall = false;

    for (let attempt = 0; attempt < 10; attempt++) {
      Hdamped.set(H);
      for (let j = 0; j < n; j++) {
        const diag = H[j * n + j];
        Hdamped[j * n + j] = diag + lambda * Math.max(diag, 1.0);
      }

      const delta = solveLinearSystem(Hdamped, negGrad, n);
      if (!delta) {
        lambda = Math.min(lambda * 10, 1e8);
        continue;
      }

      let maxStep = 0;
      for (let j = 0; j < n; j++) {
        const dof = dofs[j];
        const limit = dof.kind === 'angle' ? 0.6 : 40.0;
        const clamped = Math.max(-limit, Math.min(limit, delta[j]));
        let nextVal = q[j] + clamped;
        const lim = parts[dof.instanceId]?.parentConnection?.limits;
        if (lim && (dof.kind === 'angle' || dof.kind === 'slide')) {
          if (lim.min !== undefined && nextVal < lim.min) nextVal = lim.min;
          if (lim.max !== undefined && nextVal > lim.max) nextVal = lim.max;
        }
        qTrial[j] = nextVal;
        maxStep = Math.max(maxStep, Math.abs(nextVal - q[j]));
      }

      if (maxStep < 1e-8) {
        stepTooSmall = true;
        break;
      }

      const Ftrial = evalResiduals(qTrial, eTrial);
      if (Number.isFinite(Ftrial) && Ftrial < Fcur) {
        q.set(qTrial);
        eCur.set(eTrial);
        Fcur = Ftrial;
        lambda = Math.max(lambda * 0.3, 1e-7);
        accepted = true;
        break;
      }

      lambda = Math.min(lambda * 5.0, 1e8);
      if (lambda >= 1e8) break;
    }

    if (stepTooSmall) {
      converged = true;
      break;
    }

    if (!accepted && lambda >= 1e8) {
      // Local minimum reached (e.g., unreachable target) without divergence
      converged = true;
      break;
    }
  }

  writeQToState(q);
  for (const dof of dofs) {
    if (dof.kind === 'angle') {
      angles[dof.instanceId] = normalizeAngle(angles[dof.instanceId]);
    }
  }

  const errOut = computePureConstraintErrors(infos, constraints, angles, slides, roots);
  return {
    angles,
    slides,
    roots,
    converged: converged || errOut.maxError <= 0.05,
    iterations,
    residualErrorMm: errOut.maxError,
    constraintErrorsMm: errOut.errors,
  };
}

function computePureConstraintErrors(
  infos: Record<string, PrecomputedPartInfo>,
  constraints: ClosedLoopConstraint[],
  angles: Record<string, number>,
  slides: Record<string, number>,
  roots: Record<string, RootTransform | undefined>,
): { errors: number[]; maxError: number } {
  if (constraints.length === 0) return { errors: [], maxError: 0 };

  const mats: Record<string, THREE.Matrix4> = {};
  resolvePartMatrices(infos, angles, slides, roots, mats);

  const posA = new THREE.Vector3();
  const axA = new THREE.Vector3();
  const posB = new THREE.Vector3();
  const axB = new THREE.Vector3();

  const errors: number[] = [];
  let maxError = 0;

  for (const c of constraints) {
    const localA = infos[c.instanceIdA]?.connectorLocalMats[c.connectorIdA];
    const localB = infos[c.instanceIdB]?.connectorLocalMats[c.connectorIdB];
    const matA = mats[c.instanceIdA];
    const matB = mats[c.instanceIdB];
    if (!localA || !localB || !matA || !matB) {
      errors.push(0);
      continue;
    }
    getConnectorWorldPosAndAxis(matA, localA, posA, axA);
    getConnectorWorldPosAndAxis(matB, localB, posB, axB);

    const diff = posA.clone().sub(posB);
    if (Math.abs(axA.dot(axB)) > AXIS_PARALLEL_DOT) {
      diff.addScaledVector(axA, -diff.dot(axA));
    }
    const err = diff.length();
    errors.push(err);
    if (err > maxError) maxError = err;
  }

  return { errors, maxError };
}

function propagateGearTrainDeltas(
  workingParts: Record<string, PlacedPart>,
  baseAngles: Record<string, number>,
  catalog: Record<string, PartDefinition>,
  baseSolved: SolvedScene,
  drivenDeltas: Record<string, number>,
  rotatedTargets: Set<string>,
  lockedInstanceIds?: Set<string>,
): boolean {
  const gearNodes = collectGearNodes(workingParts, catalog, baseSolved);
  if (gearNodes.length < 2) return false;

  let propagatedAny = false;
  const gearDeltas: Record<string, number> = {};
  const queue: GearNodeInfo[] = [];

  for (const node of gearNodes) {
    const eff = getEffectiveGearDelta(
      node.instanceId,
      workingParts,
      drivenDeltas,
      baseSolved,
      node.axis,
      catalog,
    );
    const rotTarget = findCoaxialRotatableAncestor(
      node.instanceId,
      node.position,
      node.axis,
      workingParts,
      catalog,
      baseSolved,
    );
    const isSeeded =
      Math.abs(eff) > 1e-9 ||
      lockedInstanceIds?.has(node.instanceId) ||
      (rotTarget !== null &&
        (rotatedTargets.has(rotTarget.instanceId) ||
          Boolean(lockedInstanceIds?.has(rotTarget.instanceId))));
    if (isSeeded) {
      gearDeltas[node.instanceId] = eff;
      if (rotTarget && lockedInstanceIds?.has(rotTarget.instanceId)) {
        rotatedTargets.add(rotTarget.instanceId);
        lockPartAndAncestors(rotTarget.instanceId, workingParts, lockedInstanceIds);
        lockPartAndAncestors(node.instanceId, workingParts, lockedInstanceIds);
      }
      queue.push(node);
    }
  }

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curDelta = gearDeltas[cur.instanceId];

    for (const neighbor of gearNodes) {
      if (neighbor.instanceId === cur.instanceId) continue;
      if (gearDeltas[neighbor.instanceId] !== undefined) continue;

      const rel =
        evaluateGearPairMesh(cur, neighbor) ??
        (!cur.isWorm && !neighbor.isWorm
          ? (() => {
              const rev = evaluateGearPairMesh(neighbor, cur);
              return rev ? { ...rev, ratio: 1 / rev.ratio } : null;
            })()
          : null);
      if (!rel) continue;

      const neighborDelta = curDelta * rel.ratio;
      gearDeltas[neighbor.instanceId] = neighborDelta;

      const target = findCoaxialRotatableAncestor(
        neighbor.instanceId,
        neighbor.position,
        neighbor.axis,
        workingParts,
        catalog,
        baseSolved,
      );
      if (
        target &&
        !rotatedTargets.has(target.instanceId) &&
        workingParts[target.instanceId]?.parentConnection
      ) {
        rotatedTargets.add(target.instanceId);
        const appliedDelta = neighborDelta * target.axisSign;
        if (Math.abs(appliedDelta) > 1e-9) {
          const origBaseAngle =
            baseAngles[target.instanceId] ??
            workingParts[target.instanceId].parentConnection!.angleOffset;
          workingParts[target.instanceId].parentConnection!.angleOffset = normalizeAngle(
            origBaseAngle + appliedDelta,
          );
          drivenDeltas[target.instanceId] =
            (drivenDeltas[target.instanceId] ?? 0) + appliedDelta;
          propagatedAny = true;
        }
        if (lockedInstanceIds) {
          lockPartAndAncestors(target.instanceId, workingParts, lockedInstanceIds);
          lockPartAndAncestors(neighbor.instanceId, workingParts, lockedInstanceIds);
        }

        // Propagate to other gears sharing the newly rotated axle (compound gear train)
        for (const coGear of gearNodes) {
          if (gearDeltas[coGear.instanceId] !== undefined) continue;
          const coEff = getEffectiveGearDelta(
            coGear.instanceId,
            workingParts,
            drivenDeltas,
            baseSolved,
            coGear.axis,
            catalog,
          );
          const coTarget = findCoaxialRotatableAncestor(
            coGear.instanceId,
            coGear.position,
            coGear.axis,
            workingParts,
            catalog,
            baseSolved,
          );
          if (Math.abs(coEff) > 1e-9 || (coTarget && coTarget.instanceId === target.instanceId)) {
            gearDeltas[coGear.instanceId] = coEff;
            if (lockedInstanceIds) {
              lockPartAndAncestors(coGear.instanceId, workingParts, lockedInstanceIds);
            }
            queue.push(coGear);
          }
        }
      } else if (
        !target &&
        !rotatedTargets.has(neighbor.instanceId) &&
        !workingParts[neighbor.instanceId]?.parentConnection &&
        workingParts[neighbor.instanceId]?.rootTransform
      ) {
        // Root / directly-snapped gear without a parent axle: spin around its own gear axis
        const rootPart = workingParts[neighbor.instanceId];
        const rt = rootPart.rootTransform!;
        if (Math.abs(neighborDelta) > 1e-9) {
          rotatedTargets.add(neighbor.instanceId);
          const qRot = new THREE.Quaternion().setFromAxisAngle(
            neighbor.axis.clone().normalize(),
            neighborDelta,
          );
          const qCur = new THREE.Quaternion(
            rt.quaternion[0],
            rt.quaternion[1],
            rt.quaternion[2],
            rt.quaternion[3],
          );
          const qNext = qRot.multiply(qCur).normalize();
          rootPart.rootTransform = {
            position: [...rt.position],
            quaternion: [qNext.x, qNext.y, qNext.z, qNext.w],
          };
          drivenDeltas[neighbor.instanceId] =
            (drivenDeltas[neighbor.instanceId] ?? 0) + neighborDelta;
          propagatedAny = true;
        }
      }
      queue.push(neighbor);
    }
  }

  return propagatedAny;
}

function collectSubtreeIdsLocal(
  parts: Record<string, PlacedPart>,
  rootId: string,
): Set<string> {
  const result = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const p of Object.values(parts)) {
      if (p.parentConnection?.parentInstanceId === cur && !result.has(p.instanceId)) {
        result.add(p.instanceId);
        queue.push(p.instanceId);
      }
    }
  }
  return result;
}

/**
 * Counter-rotates direct coaxial free-bearing children (revolute/cylindrical, non-cross-locked,
 * non-motorOutput) when a shaft/pin rotates around its own axis so stationary parts mounted on
 * its free pin/round-hole bearing do not spin or drag connected closed-loop assemblies.
 */
export function counterRotateCoaxialFreeChildren(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  drivenInstanceId: string,
  deltaAngleRad: number,
  baseSolvedScene?: SolvedScene,
): { parts: Record<string, PlacedPart>; counterRotatedIds: Set<string> } {
  const counterRotatedIds = new Set<string>();
  if (Math.abs(deltaAngleRad) < 1e-9) {
    return { parts, counterRotatedIds };
  }

  const drivenPart = parts[drivenInstanceId];
  const drivenPc = drivenPart?.parentConnection;
  if (!drivenPart || !drivenPc) {
    return { parts, counterRotatedIds };
  }

  const solved = baseSolvedScene ?? evaluateForwardKinematics(parts, catalog).solvedScene;
  const pivotSolved = solved[drivenPc.parentInstanceId]?.connectors[drivenPc.parentConnectorId];
  if (!pivotSolved) {
    return { parts, counterRotatedIds };
  }

  const pivotPos = new THREE.Vector3(...pivotSolved.worldPosition);
  const pivotAxis = new THREE.Vector3(...pivotSolved.worldAxis).normalize();
  const drivenDef = catalog[drivenPart.partTypeId];
  const diff = new THREE.Vector3();
  let workingParts: Record<string, PlacedPart> | null = null;

  for (const [childId, child] of Object.entries(parts)) {
    const childPc = child.parentConnection;
    if (!childPc || childPc.parentInstanceId !== drivenInstanceId) continue;
    if (child.grounded) continue;

    const childDef = catalog[child.partTypeId];
    const parentConnDef = drivenDef?.connectors.find((c) => c.id === childPc.parentConnectorId);
    const myConnDef = childDef?.connectors.find((c) => c.id === childPc.myConnectorId);

    if (parentConnDef?.motorOutput || myConnDef?.motorOutput) continue;
    if (isAxleCrossLocked(parentConnDef?.type, myConnDef?.type, parentConnDef, myConnDef)) continue;

    const jt = getEffectiveJointType(child, childDef, parentConnDef, myConnDef, drivenDef);
    if (jt !== 'revolute' && jt !== 'cylindrical') continue;

    const childPivotSolved = solved[drivenInstanceId]?.connectors[childPc.parentConnectorId];
    if (!childPivotSolved) continue;

    const childPos = new THREE.Vector3(...childPivotSolved.worldPosition);
    const childAxis = new THREE.Vector3(...childPivotSolved.worldAxis).normalize();
    const axisDot = pivotAxis.dot(childAxis);
    if (Math.abs(axisDot) <= GEAR_AXIS_PARALLEL_DOT) continue;

    diff.subVectors(childPos, pivotPos);
    diff.addScaledVector(pivotAxis, -diff.dot(pivotAxis));
    if (diff.length() >= 0.6) continue;

    const axisSign = axisDot >= 0 ? 1 : -1;
    if (!workingParts) workingParts = { ...parts };
    workingParts[childId] = {
      ...child,
      parentConnection: {
        ...childPc,
        angleOffset: normalizeAngle(childPc.angleOffset - deltaAngleRad * axisSign),
      },
    };
    counterRotatedIds.add(childId);
  }

  return { parts: workingParts ?? parts, counterRotatedIds };
}

/**
 * Synchronously rotates any other coaxial revolute/cylindrical joints that belong to the same
 * closed-loop coupled assembly (bridged by secondaryConstraints) so multi-hinge assemblies
 * sharing one axis rotate rigidly without distorting their shape.
 */
export function propagateCoaxialHingeDelta(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  changedInstanceId: string,
  deltaAngleRad: number,
  baseSolvedScene?: SolvedScene,
): { parts: Record<string, PlacedPart>; rotatedIds: Set<string> } {
  const rotatedIds = new Set<string>([changedInstanceId]);
  if (Math.abs(deltaAngleRad) < 1e-9) {
    return { parts, rotatedIds };
  }

  const changedPart = parts[changedInstanceId];
  const changedPc = changedPart?.parentConnection;
  if (!changedPart || !changedPc) {
    return { parts, rotatedIds };
  }

  const solved = baseSolvedScene ?? evaluateForwardKinematics(parts, catalog).solvedScene;
  const pivotSolved = solved[changedPc.parentInstanceId]?.connectors[changedPc.parentConnectorId];
  if (!pivotSolved) {
    return { parts, rotatedIds };
  }

  const pivotPos = new THREE.Vector3(...pivotSolved.worldPosition);
  const pivotAxis = new THREE.Vector3(...pivotSolved.worldAxis).normalize();
  const changedSubtree = collectSubtreeIdsLocal(parts, changedInstanceId);

  // Build undirected adjacency of secondaryConstraints bridging different parts
  const secAdj = new Map<string, Set<string>>();
  const addSecEdge = (a: string, b: string) => {
    if (!secAdj.has(a)) secAdj.set(a, new Set());
    if (!secAdj.has(b)) secAdj.set(b, new Set());
    secAdj.get(a)!.add(b);
    secAdj.get(b)!.add(a);
  };
  for (const p of Object.values(parts)) {
    for (const sc of p.secondaryConstraints) {
      addSecEdge(p.instanceId, sc.targetInstanceId);
    }
  }

  // BFS from changedSubtree across secondaryConstraints (staying off grounded parts)
  // to find all parts transitively coupled to changedSubtree via closed loops
  const coupledIds = new Set<string>(changedSubtree);
  const queue = Array.from(changedSubtree);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const neighbors = secAdj.get(cur);
    if (neighbors) {
      for (const nb of neighbors) {
        if (!coupledIds.has(nb) && !parts[nb]?.grounded) {
          coupledIds.add(nb);
          queue.push(nb);
        }
      }
    }
    // Also traverse tree edges that stay within the same branch (non-grounded)
    const pCur = parts[cur];
    if (pCur?.parentConnection) {
      const pid = pCur.parentConnection.parentInstanceId;
      const pParent = parts[pid];
      if (pParent && !pParent.grounded && !coupledIds.has(pid)) {
        const pConnSolved = solved[pid]?.connectors[pCur.parentConnection.parentConnectorId];
        const isPivotOnSameAxis = (() => {
          if (!pConnSolved) return false;
          const op = new THREE.Vector3(...pConnSolved.worldPosition);
          const oa = new THREE.Vector3(...pConnSolved.worldAxis).normalize();
          if (Math.abs(oa.dot(pivotAxis)) <= GEAR_AXIS_PARALLEL_DOT) return false;
          const d = op.sub(pivotPos);
          d.addScaledVector(pivotAxis, -d.dot(pivotAxis));
          return d.length() < 0.6;
        })();
        if (!isPivotOnSameAxis) {
          coupledIds.add(pid);
          queue.push(pid);
        }
      }
    }
    for (const child of Object.values(parts)) {
      if (
        child.parentConnection?.parentInstanceId === cur &&
        !child.grounded &&
        !coupledIds.has(child.instanceId)
      ) {
        coupledIds.add(child.instanceId);
        queue.push(child.instanceId);
      }
    }
  }

  let workingParts: Record<string, PlacedPart> | null = null;
  const diff = new THREE.Vector3();

  for (const [otherId, otherPart] of Object.entries(parts)) {
    if (otherId === changedInstanceId || otherPart.grounded) continue;
    const otherPc = otherPart.parentConnection;
    if (!otherPc) continue;
    if (changedSubtree.has(otherId)) continue;
    if (!coupledIds.has(otherId)) continue;

    const otherDef = catalog[otherPart.partTypeId];
    const otherParentDef = catalog[parts[otherPc.parentInstanceId]?.partTypeId ?? ''];
    const otherParentConnDef = otherParentDef?.connectors.find((c) => c.id === otherPc.parentConnectorId);
    const otherMyConnDef = otherDef?.connectors.find((c) => c.id === otherPc.myConnectorId);
    const jt = getEffectiveJointType(otherPart, otherDef, otherParentConnDef, otherMyConnDef, otherParentDef);
    if (jt !== 'revolute' && jt !== 'cylindrical') continue;

    const otherPivotSolved = solved[otherPc.parentInstanceId]?.connectors[otherPc.parentConnectorId];
    if (!otherPivotSolved) continue;

    const otherPos = new THREE.Vector3(...otherPivotSolved.worldPosition);
    const otherAxis = new THREE.Vector3(...otherPivotSolved.worldAxis).normalize();
    const axisDot = pivotAxis.dot(otherAxis);
    if (Math.abs(axisDot) <= GEAR_AXIS_PARALLEL_DOT) continue;

    diff.subVectors(otherPos, pivotPos);
    diff.addScaledVector(pivotAxis, -diff.dot(pivotAxis));
    if (diff.length() >= 0.6) continue;

    const axisSign = axisDot >= 0 ? 1 : -1;
    if (!workingParts) workingParts = { ...parts };
    workingParts[otherId] = {
      ...otherPart,
      parentConnection: {
        ...otherPc,
        angleOffset: normalizeAngle(otherPc.angleOffset + deltaAngleRad * axisSign),
      },
    };
    rotatedIds.add(otherId);
  }

  return { parts: workingParts ?? parts, rotatedIds };
}

/**
 * Propagates a manual rotation delta applied to `changedInstanceId` (e.g., via Inspector slider)
 * to all meshing gears along connected parallel / bevel / worm gear trains.
 */
export function propagateManualGearDelta(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  changedInstanceId: string,
  deltaAngleRad: number,
): Record<string, PlacedPart> {
  if (Math.abs(deltaAngleRad) <= 1e-7) return parts;
  const baseSolved = evaluateForwardKinematics(parts, catalog).solvedScene;
  const nextParts: Record<string, PlacedPart> = {};
  const baseAngles: Record<string, number> = {};
  for (const [id, p] of Object.entries(parts)) {
    nextParts[id] = {
      ...p,
      parentConnection: p.parentConnection ? { ...p.parentConnection } : null,
      rootTransform: p.rootTransform
        ? {
            position: [...p.rootTransform.position],
            quaternion: [...p.rootTransform.quaternion],
          }
        : undefined,
    };
    if (p.parentConnection) {
      baseAngles[id] = p.parentConnection.angleOffset;
    }
  }

  const drivenDeltas: Record<string, number> = { [changedInstanceId]: deltaAngleRad };
  const rotatedTargets = new Set<string>([changedInstanceId]);
  const changed = propagateGearTrainDeltas(
    nextParts,
    baseAngles,
    catalog,
    baseSolved,
    drivenDeltas,
    rotatedTargets,
  );
  return changed ? nextParts : parts;
}

/**
 * Automatically adjusts gear tooth phase (`angleOffset` on coaxial rotatable joint) for newly placed
 * or moved gears so meshing parallel gear teeth sit cleanly inside opposite valleys (tooth-to-valley).
 */
export function alignMeshingGearPhases(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  targetInstanceIds: string[],
): Record<string, PlacedPart> {
  if (targetInstanceIds.length === 0) return parts;

  const workingParts: Record<string, PlacedPart> = {};
  for (const [id, p] of Object.entries(parts)) {
    workingParts[id] = {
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

  const targetSet = new Set(targetInstanceIds);
  let baseSolved = evaluateForwardKinematics(workingParts, catalog).solvedScene;
  let gearNodes = collectGearNodes(workingParts, catalog, baseSolved);
  if (gearNodes.length < 2) return parts;

  const targetGearIds = new Set<string>();
  for (const g of gearNodes) {
    if (targetSet.has(g.instanceId)) {
      targetGearIds.add(g.instanceId);
      continue;
    }
    const rot = findCoaxialRotatableAncestor(
      g.instanceId,
      g.position,
      g.axis,
      workingParts,
      catalog,
      baseSolved,
    );
    if (rot && targetSet.has(rot.instanceId)) {
      targetGearIds.add(g.instanceId);
    }
  }
  if (targetGearIds.size === 0) return parts;

  const fixedGearIds = new Set<string>();
  for (const g of gearNodes) {
    if (!targetGearIds.has(g.instanceId)) {
      fixedGearIds.add(g.instanceId);
    }
  }
  if (fixedGearIds.size === 0) return parts;

  const alignedTargets = new Set<string>();
  let anyUpdated = false;
  let progressed = true;

  while (progressed) {
    progressed = false;
    for (const tId of targetGearIds) {
      if (alignedTargets.has(tId)) continue;
      const gTarget = gearNodes.find((g) => g.instanceId === tId);
      if (!gTarget) continue;

      let refNode: GearNodeInfo | null = null;
      let refRel: GearMeshRelation | null = null;
      for (const fId of fixedGearIds) {
        const gRef = gearNodes.find((g) => g.instanceId === fId);
        if (!gRef) continue;
        const rel = evaluateGearPairMesh(gRef, gTarget);
        if (rel && (rel.kind === 'parallel' || rel.kind === 'bevel90' || rel.kind === 'bevel_angled')) {
          refNode = gRef;
          refRel = rel;
          break;
        }
      }
      if (!refNode || !refRel) continue;

      alignedTargets.add(tId);
      fixedGearIds.add(tId);
      progressed = true;

      const deltaGear =
        refRel.kind === 'parallel' || refRel.kind === 'bevel90' || refRel.kind === 'bevel_angled'
          ? computeGearPhaseDeltaRad(refNode, gTarget, refRel.kind)
          : null;

      if (deltaGear !== null && Math.abs(deltaGear) > 1e-6) {
        const rot = findCoaxialRotatableAncestor(
          gTarget.instanceId,
          gTarget.position,
          gTarget.axis,
          workingParts,
          catalog,
          baseSolved,
        );
        if (rot && workingParts[rot.instanceId]?.parentConnection) {
          const pc = workingParts[rot.instanceId].parentConnection!;
          pc.angleOffset = normalizeAngle(pc.angleOffset + deltaGear * rot.axisSign);
          anyUpdated = true;
          baseSolved = evaluateForwardKinematics(workingParts, catalog).solvedScene;
          gearNodes = collectGearNodes(workingParts, catalog, baseSolved);
        } else {
          // Walk rigid ancestors to rotate a non-grounded root gear into tooth-to-valley phase
          let curRootId: string | undefined = gTarget.instanceId;
          let canRotateRoot = true;
          const seen = new Set<string>();
          while (curRootId && workingParts[curRootId] && !seen.has(curRootId)) {
            seen.add(curRootId);
            const curP: PlacedPart = workingParts[curRootId];
            if (curP.grounded) {
              canRotateRoot = false;
              break;
            }
            if (!curP.parentConnection) break;
            const cDef = catalog[curP.partTypeId];
            const pPart = workingParts[curP.parentConnection.parentInstanceId];
            const pDef = pPart ? catalog[pPart.partTypeId] : undefined;
            const jt = getEffectiveJointType(
              curP,
              cDef,
              pDef?.connectors.find((c) => c.id === curP.parentConnection!.parentConnectorId),
              cDef?.connectors.find((c) => c.id === curP.parentConnection!.myConnectorId),
            );
            if (jt !== 'rigid') {
              canRotateRoot = false;
              break;
            }
            curRootId = curP.parentConnection.parentInstanceId;
          }
          const rootPart = curRootId ? workingParts[curRootId] : undefined;
          if (canRotateRoot && rootPart && !rootPart.grounded && !rootPart.parentConnection) {
            const solvedRoot = baseSolved[rootPart.instanceId];
            const basePos = rootPart.rootTransform?.position ??
              solvedRoot?.worldTransform.position ?? [0, 0, 0];
            const baseQuat = rootPart.rootTransform?.quaternion ??
              solvedRoot?.worldTransform.quaternion ?? [0, 0, 0, 1];
            const rootMat = new THREE.Matrix4().compose(
              new THREE.Vector3(...basePos),
              new THREE.Quaternion(...baseQuat).normalize(),
              new THREE.Vector3(1, 1, 1),
            );
            const rotMat = new THREE.Matrix4()
              .makeTranslation(gTarget.position.x, gTarget.position.y, gTarget.position.z)
              .multiply(new THREE.Matrix4().makeRotationAxis(gTarget.axis, deltaGear))
              .multiply(
                new THREE.Matrix4().makeTranslation(
                  -gTarget.position.x,
                  -gTarget.position.y,
                  -gTarget.position.z,
                ),
              );
            const nextRootMat = new THREE.Matrix4().multiplyMatrices(rotMat, rootMat);
            const nextPos = new THREE.Vector3();
            const nextQuat = new THREE.Quaternion();
            const nextScale = new THREE.Vector3();
            nextRootMat.decompose(nextPos, nextQuat, nextScale);
            nextQuat.normalize();
            rootPart.rootTransform = {
              position: [nextPos.x, nextPos.y, nextPos.z],
              quaternion: [nextQuat.x, nextQuat.y, nextQuat.z, nextQuat.w],
            };
            anyUpdated = true;
            baseSolved = evaluateForwardKinematics(workingParts, catalog).solvedScene;
            gearNodes = collectGearNodes(workingParts, catalog, baseSolved);
          }
        }
      }
    }
  }

  return anyUpdated ? workingParts : parts;
}

function findCoaxialRotatableAncestor(
  partId: string,
  targetPos: THREE.Vector3,
  targetAxis: THREE.Vector3,
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  baseSolved: SolvedScene,
): { instanceId: string; axisSign: 1 | -1 } | null {
  let curId: string | undefined = partId;
  const visited = new Set<string>();
  const pivotPos = new THREE.Vector3();
  const pivotAxis = new THREE.Vector3();
  const diff = new THREE.Vector3();

  while (curId && !visited.has(curId)) {
    visited.add(curId);
    const curPart: PlacedPart | undefined = parts[curId];
    if (!curPart || curPart.grounded || !curPart.parentConnection) return null;

    const pc: NonNullable<PlacedPart['parentConnection']> = curPart.parentConnection;
    const curDef = catalog[curPart.partTypeId];
    const parentPart = parts[pc.parentInstanceId];
    const parentDef = parentPart ? catalog[parentPart.partTypeId] : undefined;
    const parentConnDef = parentDef?.connectors.find((c) => c.id === pc.parentConnectorId);
    const myConnDef = curDef?.connectors.find((c) => c.id === pc.myConnectorId);

    // Friction pin joints do not transmit rotation/power from or to coaxial shafts/gears
    if (isFrictionPinJoint(parentDef, parentConnDef, curDef, myConnDef)) {
      return null;
    }

    const parentConnSolved = baseSolved[pc.parentInstanceId]?.connectors[pc.parentConnectorId];
    if (!parentConnSolved) return null;

    pivotPos.set(...parentConnSolved.worldPosition);
    pivotAxis.set(...parentConnSolved.worldAxis).normalize();

    const axisDot = pivotAxis.dot(targetAxis);
    if (Math.abs(axisDot) <= GEAR_AXIS_PARALLEL_DOT) return null;

    diff.subVectors(targetPos, pivotPos);
    diff.addScaledVector(pivotAxis, -diff.dot(pivotAxis));
    if (diff.length() >= 0.5) return null;

    const jt = getEffectiveJointType(curPart, curDef, parentConnDef, myConnDef);
    const isRoundHoleFastenerSlider =
      jt === 'slider' &&
      parentConnDef &&
      myConnDef &&
      ((parentConnDef.type === 'PIN_HOLE' && (myConnDef.type === 'AXLE' || myConnDef.type === 'PIN')) ||
        (myConnDef.type === 'PIN_HOLE' && (parentConnDef.type === 'AXLE' || parentConnDef.type === 'PIN')));
    if (jt === 'revolute' || jt === 'cylindrical' || isRoundHoleFastenerSlider) {
      return { instanceId: curId, axisSign: axisDot >= 0 ? 1 : -1 };
    }
    if (jt === 'rigid' || jt === 'slider') {
      curId = pc.parentInstanceId;
      continue;
    }
    return null;
  }

  return null;
}

/**
 * Resolves the coaxial rotatable ancestor joint (e.g., axle) that physically drives
 * `instanceId` along its mounting axis.
 */
export function resolveCoaxialDriveTarget(
  instanceId: string,
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  solvedScene?: SolvedScene,
): string | null {
  const part = parts[instanceId];
  const def = part ? catalog[part.partTypeId] : undefined;
  if (!part || !def) return null;

  // If a motor part itself is selected, resolve to the child axle plugged into its motorOutput socket
  if (def.connectors.some((c) => c.motorOutput)) {
    for (const child of Object.values(parts)) {
      if (child.parentConnection?.parentInstanceId !== instanceId) continue;
      const pConn = def.connectors.find((c) => c.id === child.parentConnection!.parentConnectorId);
      if (pConn?.motorOutput) {
        return child.instanceId;
      }
    }
  }

  if (part.grounded || !part.parentConnection) return null;

  const scene = solvedScene ?? evaluateForwardKinematics(parts, catalog).solvedScene;
  const solvedPart = scene[instanceId];
  if (!solvedPart) return null;

  const refConn =
    solvedPart.connectors[part.parentConnection.myConnectorId] ??
    (() => {
      const gearConn = def.connectors.find((c) => c.type === 'GEAR');
      return gearConn ? solvedPart.connectors[gearConn.id] : undefined;
    })() ??
    Object.values(solvedPart.connectors)[0];
  if (!refConn) return null;

  const targetPos = new THREE.Vector3(...refConn.worldPosition);
  const targetAxis = new THREE.Vector3(...refConn.worldAxis).normalize();
  const res = findCoaxialRotatableAncestor(
    instanceId,
    targetPos,
    targetAxis,
    parts,
    catalog,
    scene,
  );
  return res?.instanceId ?? null;
}

/**
 * Summarizes the drive shaft, coaxial parts, and meshed gear train speeds/ratios
 * driven by `driverInstanceId` for clear UI inspection.
 */
export function computeDriveTrainSummary(
  driverInstanceId: string,
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  solvedScene: SolvedScene,
): DriveTrainNodeInfo[] {
  const startPart = parts[driverInstanceId];
  if (!startPart) return [];

  const resolvedAxisId =
    resolveCoaxialDriveTarget(driverInstanceId, parts, catalog, solvedScene) ?? driverInstanceId;
  const axisPart = parts[resolvedAxisId];
  const driverCfg = axisPart?.driver?.enabled
    ? axisPart.driver
    : startPart.driver?.enabled
      ? startPart.driver
      : axisPart?.driver ?? startPart.driver;
  const baseRpm = driverCfg?.rpm ?? 30;

  const results: DriveTrainNodeInfo[] = [];
  const addedIds = new Set<string>();

  const pushNode = (
    id: string,
    kind: DriveTrainNodeInfo['kind'],
    ratio: number,
    teeth?: number,
  ) => {
    if (addedIds.has(id)) return;
    const p = parts[id];
    const d = p ? catalog[p.partTypeId] : undefined;
    if (!p || !d) return;
    addedIds.add(id);
    results.push({
      instanceId: id,
      name: d.name,
      kind,
      teeth,
      ratioFromDriver: ratio,
      rpm: Math.round(Math.abs(baseRpm * ratio) * 10) / 10,
    });
  };

  pushNode(resolvedAxisId, 'source', 1);
  if (driverInstanceId !== resolvedAxisId) {
    // Include motor or selected source if distinct from axis
    const sd = catalog[startPart.partTypeId];
    if (sd && sd.connectors.some((c) => c.motorOutput)) {
      // keep motor context clean; axis is already primary source
    }
  }

  // Collect coaxial parts mounted rigidly along the driven shaft
  for (const candidate of Object.values(parts)) {
    if (candidate.instanceId === resolvedAxisId || !candidate.parentConnection) continue;
    const cDef = catalog[candidate.partTypeId];
    const cSolved = solvedScene[candidate.instanceId];
    if (!cDef || !cSolved) continue;
    const refConn =
      cSolved.connectors[candidate.parentConnection.myConnectorId] ??
      Object.values(cSolved.connectors)[0];
    if (!refConn) continue;
    const coaxial = findCoaxialRotatableAncestor(
      candidate.instanceId,
      new THREE.Vector3(...refConn.worldPosition),
      new THREE.Vector3(...refConn.worldAxis).normalize(),
      parts,
      catalog,
      solvedScene,
    );
    if (coaxial?.instanceId === resolvedAxisId) {
      const gearSpec = cDef.connectors.find((c) => c.type === 'GEAR')?.gearParams;
      pushNode(candidate.instanceId, 'coaxial', 1, gearSpec?.teeth);
    }
  }

  // BFS across meshed gears
  const gearNodes = collectGearNodes(parts, catalog, solvedScene);
  if (gearNodes.length >= 2) {
    const shaftRatios = new Map<string, number>();
    shaftRatios.set(resolvedAxisId, 1);
    const gearRatio = new Map<string, number>();
    const queue: GearNodeInfo[] = [];

    for (const g of gearNodes) {
      const coaxial = findCoaxialRotatableAncestor(
        g.instanceId,
        g.position,
        g.axis,
        parts,
        catalog,
        solvedScene,
      );
      if (g.instanceId === resolvedAxisId || coaxial?.instanceId === resolvedAxisId) {
        gearRatio.set(g.instanceId, 1);
        queue.push(g);
      }
    }

    while (queue.length > 0) {
      const cur = queue.shift()!;
      const curRatio = gearRatio.get(cur.instanceId) ?? 1;

      for (const neighbor of gearNodes) {
        if (neighbor.instanceId === cur.instanceId) continue;
        if (gearRatio.has(neighbor.instanceId)) continue;
        const rel = evaluateGearPairMesh(cur, neighbor);
        if (!rel) continue;

        const nextRatio = curRatio * rel.ratio;
        gearRatio.set(neighbor.instanceId, nextRatio);
        pushNode(neighbor.instanceId, 'meshed', nextRatio, neighbor.teeth);

        const targetShaft = findCoaxialRotatableAncestor(
          neighbor.instanceId,
          neighbor.position,
          neighbor.axis,
          parts,
          catalog,
          solvedScene,
        );
        if (targetShaft) {
          shaftRatios.set(targetShaft.instanceId, nextRatio);
          // Any coaxial gears on targetShaft also share this shaft ratio
          for (const g2 of gearNodes) {
            if (gearRatio.has(g2.instanceId)) continue;
            const c2 = findCoaxialRotatableAncestor(
              g2.instanceId,
              g2.position,
              g2.axis,
              parts,
              catalog,
              solvedScene,
            );
            if (c2?.instanceId === targetShaft.instanceId) {
              gearRatio.set(g2.instanceId, nextRatio);
              pushNode(g2.instanceId, 'meshed', nextRatio, g2.teeth);
              queue.push(g2);
            }
          }
        }
        queue.push(neighbor);
      }
    }
  }

  return results;
}

function getEffectiveGearDelta(
  gearId: string,
  parts: Record<string, PlacedPart>,
  drivenDeltas: Record<string, number>,
  baseSolved: SolvedScene,
  gearAxis: THREE.Vector3,
  catalog?: Record<string, PartDefinition>,
): number {
  let total = 0;
  let curId: string | undefined = gearId;
  const visited = new Set<string>();

  while (curId && !visited.has(curId)) {
    visited.add(curId);
    const p: PlacedPart | undefined = parts[curId];
    const pc: PlacedPart['parentConnection'] | undefined = p?.parentConnection;
    if (pc && catalog) {
      const curDef = catalog[p!.partTypeId];
      const parentPart = parts[pc.parentInstanceId];
      const parentDef = parentPart ? catalog[parentPart.partTypeId] : undefined;
      const parentConnDef = parentDef?.connectors.find((c) => c.id === pc.parentConnectorId);
      const myConnDef = curDef?.connectors.find((c) => c.id === pc.myConnectorId);
      // Do not inherit upstream rotation across a friction pin joint
      if (isFrictionPinJoint(parentDef, parentConnDef, curDef, myConnDef)) {
        break;
      }
    }
    const delta = drivenDeltas[curId];
    if (delta !== undefined && delta !== 0) {
      if (pc) {
        const pivotAxisArr =
          baseSolved[pc.parentInstanceId]?.connectors[pc.parentConnectorId]?.worldAxis;
        if (pivotAxisArr) {
          const pivotAxis = new THREE.Vector3(...pivotAxisArr).normalize();
          const dot = pivotAxis.dot(gearAxis);
          if (Math.abs(dot) > GEAR_AXIS_PARALLEL_DOT) {
            total += delta * (dot >= 0 ? 1 : -1);
          }
        }
      }
    }
    curId = pc?.parentInstanceId;
  }

  return total;
}

function lockPartAndAncestors(
  instanceId: string,
  parts: Record<string, PlacedPart>,
  locked: Set<string>,
): void {
  let cur: string | undefined = instanceId;
  const guard = new Set<string>();
  while (cur && !guard.has(cur)) {
    guard.add(cur);
    locked.add(cur);
    cur = parts[cur]?.parentConnection?.parentInstanceId;
  }
}

/**
 * Fusion-inspired Compute Pipeline:
 * Evaluates drivers, gear mesh propagation, closed-loop constraints, and soft drag targets,
 * returning authoritative THREE.Matrix4 poses for the entire assembly.
 */
export function computeAssembly(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  options: ComputeAssemblyOptions = {},
): AssemblyComputeResult {
  const workingParts: Record<string, PlacedPart> = {};
  for (const [id, p] of Object.entries(parts)) {
    const ov = options.initialStateOverrides?.[id];
    workingParts[id] = {
      ...p,
      parentConnection: p.parentConnection
        ? {
            ...p.parentConnection,
            angleOffset: ov?.angleOffset ?? p.parentConnection.angleOffset,
            slideOffset: ov?.slideOffset ?? p.parentConnection.slideOffset,
          }
        : null,
      rootTransform: ov?.rootTransform
        ? {
            position: [...ov.rootTransform.position],
            quaternion: [...ov.rootTransform.quaternion],
          }
        : p.rootTransform
          ? {
              position: [...p.rootTransform.position],
              quaternion: [...p.rootTransform.quaternion],
            }
          : undefined,
    };
  }

  const lockedInstanceIds = new Set<string>(options.lockedInstanceIds ?? []);
  const hasSoftTargets = Boolean(options.softTargets && options.softTargets.length > 0);
  const timeSec = options.timeSec ?? 0;

  let hasAnyDriver = false;
  let gearPartCount = 0;
  for (const p of Object.values(workingParts)) {
    if (p.driver?.enabled) hasAnyDriver = true;
    const def = catalog[p.partTypeId];
    if (def?.connectors.some((c) => c.type === 'GEAR')) {
      gearPartCount++;
    }
  }

  // Apply MotionDrivers & Gear Mesh only when not dragging with soft targets
  if (!hasSoftTargets && hasAnyDriver) {
    const { solvedScene: preDriverSolved } = evaluateForwardKinematics(workingParts, catalog);
    const drivenDeltas: Record<string, number> = {};
    const rotatedTargets = new Set<string>();

    for (const part of Object.values(workingParts)) {
      if (!part.driver?.enabled) continue;
      const def = catalog[part.partTypeId];
      // Support driving directly from a grounded/unparented motor onto its motorOutput child axle(s)
      if (def?.connectors.some((c) => c.motorOutput)) {
        let droveMotorOutputChild = false;
        for (const child of Object.values(workingParts)) {
          if (child.parentConnection?.parentInstanceId !== part.instanceId) continue;
          const pConn = def.connectors.find((c) => c.id === child.parentConnection!.parentConnectorId);
          if (!pConn?.motorOutput) continue;
          const delta = computeDriverDeltaRad(part.driver, timeSec);
          const origBaseAngle =
            parts[child.instanceId]?.parentConnection?.angleOffset ??
            child.parentConnection.angleOffset;
          child.parentConnection.angleOffset = normalizeAngle(origBaseAngle + delta);
          drivenDeltas[child.instanceId] = (drivenDeltas[child.instanceId] ?? 0) + delta;
          rotatedTargets.add(child.instanceId);
          lockPartAndAncestors(child.instanceId, workingParts, lockedInstanceIds);
          droveMotorOutputChild = true;
        }
        if (droveMotorOutputChild) continue;
      }

      if (part.parentConnection) {
        const connSolved =
          preDriverSolved[part.instanceId]?.connectors[part.parentConnection.myConnectorId];
        let target: { instanceId: string; axisSign: 1 | -1 } | null = null;
        if (connSolved) {
          target = findCoaxialRotatableAncestor(
            part.instanceId,
            new THREE.Vector3(...connSolved.worldPosition),
            new THREE.Vector3(...connSolved.worldAxis).normalize(),
            workingParts,
            catalog,
            preDriverSolved,
          );
        }
        if (!target) {
          const parentPart = workingParts[part.parentConnection.parentInstanceId];
          const parentDef = parentPart ? catalog[parentPart.partTypeId] : undefined;
          const parentConnDef = parentDef?.connectors.find(
            (c) => c.id === part.parentConnection!.parentConnectorId,
          );
          const myConnDef = def?.connectors.find(
            (c) => c.id === part.parentConnection!.myConnectorId,
          );
          const jt = getEffectiveJointType(part, def, parentConnDef, myConnDef);
          const isRoundHoleFastenerSlider =
            jt === 'slider' &&
            parentConnDef &&
            myConnDef &&
            ((parentConnDef.type === 'PIN_HOLE' && (myConnDef.type === 'AXLE' || myConnDef.type === 'PIN')) ||
              (myConnDef.type === 'PIN_HOLE' && (parentConnDef.type === 'AXLE' || parentConnDef.type === 'PIN')));
          if (
            !isFrictionPinJoint(parentDef, parentConnDef, def, myConnDef) &&
            (jt === 'revolute' || jt === 'cylindrical' || isRoundHoleFastenerSlider)
          ) {
            target = { instanceId: part.instanceId, axisSign: 1 };
          }
        }

        if (target && workingParts[target.instanceId]?.parentConnection) {
          const delta = computeDriverDeltaRad(part.driver, timeSec);
          const appliedDelta = delta * target.axisSign;
          const origBaseAngle =
            parts[target.instanceId]?.parentConnection?.angleOffset ??
            workingParts[target.instanceId].parentConnection!.angleOffset;
          workingParts[target.instanceId].parentConnection!.angleOffset = normalizeAngle(
            origBaseAngle + appliedDelta,
          );
          drivenDeltas[target.instanceId] = (drivenDeltas[target.instanceId] ?? 0) + appliedDelta;
          rotatedTargets.add(target.instanceId);
          lockPartAndAncestors(target.instanceId, workingParts, lockedInstanceIds);
          lockPartAndAncestors(part.instanceId, workingParts, lockedInstanceIds);

          // Counter-rotate coaxial free-bearing children so they stay stationary in world space
          const freeKids = counterRotateCoaxialFreeChildren(
            workingParts,
            catalog,
            target.instanceId,
            appliedDelta,
            preDriverSolved,
          );
          if (freeKids.counterRotatedIds.size > 0) {
            for (const kidId of freeKids.counterRotatedIds) {
              const kidPc = freeKids.parts[kidId]?.parentConnection;
              if (kidPc && workingParts[kidId]?.parentConnection) {
                workingParts[kidId].parentConnection!.angleOffset = kidPc.angleOffset;
                lockedInstanceIds.add(kidId);
              }
            }
          }

          // Synchronously rotate any coaxial coupled hinges sharing the same rotation axis
          const coaxial = propagateCoaxialHingeDelta(
            workingParts,
            catalog,
            target.instanceId,
            appliedDelta,
            preDriverSolved,
          );
          if (coaxial.rotatedIds.size > 1) {
            for (const coId of coaxial.rotatedIds) {
              if (coId === target.instanceId) continue;
              const coPc = coaxial.parts[coId]?.parentConnection;
              if (coPc && workingParts[coId]?.parentConnection) {
                workingParts[coId].parentConnection!.angleOffset = coPc.angleOffset;
              }
              rotatedTargets.add(coId);
              drivenDeltas[coId] = (drivenDeltas[coId] ?? 0) + appliedDelta;
              lockPartAndAncestors(coId, workingParts, lockedInstanceIds);
            }
          }
        }
      }
    }

    if (gearPartCount >= 2 && (rotatedTargets.size > 0 || lockedInstanceIds.size > 0)) {
      const { solvedScene: baseSolved } = evaluateForwardKinematics(workingParts, catalog);
      const baseAngles: Record<string, number> = {};
      for (const [id, p] of Object.entries(parts)) {
        if (p.parentConnection) baseAngles[id] = p.parentConnection.angleOffset;
      }
      propagateGearTrainDeltas(
        workingParts,
        baseAngles,
        catalog,
        baseSolved,
        drivenDeltas,
        rotatedTargets,
        lockedInstanceIds,
      );
    }
  }

  const hasClosedLoops =
    Object.values(workingParts).some((p) => p.secondaryConstraints.length > 0) ||
    Boolean(options.extraConstraints && options.extraConstraints.length > 0);

  let dlsResult: DlsSolveOutput | null = null;
  if (hasClosedLoops || hasSoftTargets) {
    dlsResult = solveKinematicsDLS(workingParts, catalog, {
      ...options,
      lockedInstanceIds,
      initialStateOverrides: undefined, // workingParts already holds initialStateOverrides + driver updates
    });

    // Singularity escape for serial/collinear closed loops during compute
    if (!hasSoftTargets && hasClosedLoops && dlsResult.residualErrorMm > 0.05) {
      const movableIds = Object.keys(workingParts).filter((id) => {
        const p = workingParts[id];
        const info = catalog[p.partTypeId];
        if (!p.parentConnection || p.grounded || lockedInstanceIds.has(id)) return false;
        const jt = getEffectiveJointType(p, info);
        return jt !== 'rigid';
      });
      if (movableIds.length > 0) {
        for (const sign of [1, -1]) {
          const pertOverrides: Record<string, StateOverride> = {};
          movableIds.forEach((id, idx) => {
            const p = workingParts[id]!;
            const pc = p.parentConnection!;
            const kick = sign * (idx % 2 === 0 ? 0.45 : -0.85);
            pertOverrides[id] = {
              angleOffset: normalizeAngle(pc.angleOffset + kick),
              slideOffset: pc.slideOffset + (pc.jointType === 'slider' ? sign * 8 : 0),
            };
          });
          const retry = solveKinematicsDLS(workingParts, catalog, {
            ...options,
            lockedInstanceIds,
            initialStateOverrides: pertOverrides,
            seedBranches: false,
            maxIterations: 60,
          });
          if (retry.residualErrorMm < dlsResult.residualErrorMm) {
            dlsResult = retry;
          }
          if (dlsResult.residualErrorMm <= 1e-4) break;
        }
      }
    }

    for (const [id, part] of Object.entries(workingParts)) {
      if (part.parentConnection) {
        if (dlsResult.angles[id] !== undefined) {
          part.parentConnection.angleOffset = dlsResult.angles[id];
        }
        if (dlsResult.slides[id] !== undefined) {
          part.parentConnection.slideOffset = dlsResult.slides[id];
        }
      } else if (dlsResult.roots[id]) {
        part.rootTransform = dlsResult.roots[id];
      }
    }

    // Synchronize meshing gear trains whenever DLS rotated an unlocked gear shaft
    // (during 3D kinematic dragging or un-driven closed-loop solves)
    if (gearPartCount >= 2) {
      const { solvedScene: postDlsSolved } = evaluateForwardKinematics(workingParts, catalog);
      const gearNodes = collectGearNodes(workingParts, catalog, postDlsSolved);
      if (gearNodes.length >= 2) {
        const nodeShafts = new Map<string, string>();
        for (const node of gearNodes) {
          const rot = findCoaxialRotatableAncestor(
            node.instanceId,
            node.position,
            node.axis,
            workingParts,
            catalog,
            postDlsSolved,
          );
          if (rot) nodeShafts.set(node.instanceId, rot.instanceId);
        }

        const preDlsAngles: Record<string, number> = {};
        const postDlsAngles: Record<string, number> = {};
        const dlsDeltas: Record<string, number> = {};
        for (const [id, p] of Object.entries(workingParts)) {
          if (!p.parentConnection) continue;
          const origAngle =
            options.initialStateOverrides?.[id]?.angleOffset ??
            parts[id]?.parentConnection?.angleOffset ??
            p.parentConnection.angleOffset;
          preDlsAngles[id] = origAngle;
          postDlsAngles[id] = p.parentConnection.angleOffset;
          dlsDeltas[id] = normalizeAngle(p.parentConnection.angleOffset - origAngle);
        }

        // Build connected components of meshing gear shafts
        const adj = new Map<string, Set<string>>();
        const allShafts = new Set<string>(nodeShafts.values());
        for (const sId of allShafts) adj.set(sId, new Set<string>());

        for (let i = 0; i < gearNodes.length; i++) {
          for (let j = i + 1; j < gearNodes.length; j++) {
            const gA = gearNodes[i];
            const gB = gearNodes[j];
            const sA = nodeShafts.get(gA.instanceId);
            const sB = nodeShafts.get(gB.instanceId);
            if (!sA || !sB || sA === sB) continue;
            if (evaluateGearPairMesh(gA, gB) || evaluateGearPairMesh(gB, gA)) {
              adj.get(sA)!.add(sB);
              adj.get(sB)!.add(sA);
            }
          }
        }

        const softShaftId =
          hasSoftTargets && options.softTargets?.[0]
            ? (() => {
                const stId = options.softTargets![0].instanceId;
                const sp = postDlsSolved[stId];
                const conn = sp ? Object.values(sp.connectors)[0] : undefined;
                if (!conn) return stId;
                const anc = findCoaxialRotatableAncestor(
                  stId,
                  new THREE.Vector3(...conn.worldPosition),
                  new THREE.Vector3(...conn.worldAxis).normalize(),
                  workingParts,
                  catalog,
                  postDlsSolved,
                );
                return anc?.instanceId ?? stId;
              })()
            : null;

        const syncDeltas: Record<string, number> = {};
        const syncRotated = new Set<string>();
        const gearLocked = new Set<string>(lockedInstanceIds);
        const resetShafts = new Set<string>();
        const visitedShafts = new Set<string>();

        for (const startShaft of allShafts) {
          if (visitedShafts.has(startShaft)) continue;
          const comp: string[] = [];
          const stack = [startShaft];
          visitedShafts.add(startShaft);
          while (stack.length > 0) {
            const cur = stack.pop()!;
            comp.push(cur);
            for (const nxt of adj.get(cur) ?? []) {
              if (!visitedShafts.has(nxt)) {
                visitedShafts.add(nxt);
                stack.push(nxt);
              }
            }
          }
          if (comp.length < 2) continue;

          // Only process components that contain at least one unlocked, DLS-moved shaft
          const movedUnlocked = comp.filter(
            (id) => !lockedInstanceIds.has(id) && Math.abs(dlsDeltas[id] ?? 0) > 1e-6,
          );
          if (movedUnlocked.length === 0) continue;

          // Skip components where all shafts were already locked
          const primaryId =
            softShaftId && movedUnlocked.includes(softShaftId)
              ? softShaftId
              : movedUnlocked.reduce((best, id) =>
                  Math.abs(dlsDeltas[id] ?? 0) > Math.abs(dlsDeltas[best] ?? 0) ? id : best,
                );

          syncDeltas[primaryId] = dlsDeltas[primaryId];
          syncRotated.add(primaryId);
          lockPartAndAncestors(primaryId, workingParts, gearLocked);

          for (const otherId of comp) {
            if (otherId === primaryId || lockedInstanceIds.has(otherId)) continue;
            const pc = workingParts[otherId]?.parentConnection;
            if (!pc) continue;
            if (Math.abs(pc.angleOffset - preDlsAngles[otherId]) > 1e-6) {
              pc.angleOffset = preDlsAngles[otherId];
              resetShafts.add(otherId);
            }
          }
        }

        if (syncRotated.size > 0) {
          const { solvedScene: prePropSolved } = evaluateForwardKinematics(workingParts, catalog);
          const beforeTargets = new Set<string>(syncRotated);
          const propagated = propagateGearTrainDeltas(
            workingParts,
            preDlsAngles,
            catalog,
            prePropSolved,
            syncDeltas,
            syncRotated,
            gearLocked,
          );
          const changedFollowerTargets = Array.from(syncRotated).filter((id) => {
            if (!beforeTargets.has(id)) return true;
            return false;
          });
          const adjustedNonPrimary = new Set<string>(changedFollowerTargets);
          for (const rId of resetShafts) adjustedNonPrimary.add(rId);

          const hasDownstreamLoop = Array.from(adjustedNonPrimary).some((tId) => {
            const pc = workingParts[tId]?.parentConnection;
            if (!pc || Math.abs(pc.angleOffset - (postDlsAngles[tId] ?? pc.angleOffset)) <= 1e-6) {
              return false;
            }
            const stack = [tId];
            const seen = new Set<string>();
            while (stack.length > 0) {
              const cur = stack.pop()!;
              if (seen.has(cur)) continue;
              seen.add(cur);
              const p = workingParts[cur];
              if (!p) continue;
              if (p.secondaryConstraints.length > 0) return true;
              for (const other of Object.values(workingParts)) {
                if (other.secondaryConstraints.some((sc) => sc.targetInstanceId === cur)) {
                  return true;
                }
                if (other.parentConnection?.parentInstanceId === cur) {
                  stack.push(other.instanceId);
                }
              }
            }
            return false;
          });

          if ((propagated || resetShafts.size > 0) && hasClosedLoops && hasDownstreamLoop) {
            const followUp = solveKinematicsDLS(workingParts, catalog, {
              ...options,
              lockedInstanceIds: gearLocked,
              initialStateOverrides: undefined,
              seedBranches: false,
              maxIterations: 25,
            });
            dlsResult = followUp;
            for (const [id, part] of Object.entries(workingParts)) {
              if (part.parentConnection) {
                if (followUp.angles[id] !== undefined) {
                  part.parentConnection.angleOffset = followUp.angles[id];
                }
                if (followUp.slides[id] !== undefined) {
                  part.parentConnection.slideOffset = followUp.slides[id];
                }
              } else if (followUp.roots[id]) {
                part.rootTransform = followUp.roots[id];
              }
            }
          }
        }
      }
    }
  }

  const { solvedScene, partMatrices } = evaluateForwardKinematics(workingParts, catalog);

  const activeAnglesRad: Record<string, number> = {};
  const activeSlidesMm: Record<string, number> = {};
  const activeRootTransforms: Record<string, RootTransform> = {};

  for (const p of Object.values(workingParts)) {
    if (p.parentConnection) {
      activeAnglesRad[p.instanceId] = p.parentConnection.angleOffset;
      activeSlidesMm[p.instanceId] = p.parentConnection.slideOffset;
    } else if (p.rootTransform) {
      activeRootTransforms[p.instanceId] = {
        position: [...p.rootTransform.position],
        quaternion: [...p.rootTransform.quaternion],
      };
    }
  }

  const warnings: string[] = [];
  const residualErrorMm = dlsResult?.residualErrorMm ?? 0;
  if (hasClosedLoops && !hasSoftTargets && residualErrorMm > 0.1) {
    warnings.push(
      `閉ループ拘束の残差が大きいため最近接姿勢へ収束しました (誤差: ${residualErrorMm.toFixed(2)} mm)`,
    );
  }

  return {
    solvedScene,
    partMatrices,
    activeAnglesRad,
    activeSlidesMm,
    activeRootTransforms,
    converged: dlsResult ? dlsResult.converged : true,
    iterations: dlsResult ? dlsResult.iterations : 0,
    residualErrorMm,
    constraintErrorsMm: dlsResult ? dlsResult.constraintErrorsMm : [],
    warnings,
  };
}

const STANDARD_BEAM_LENGTHS = [3, 5, 7, 9, 11, 13, 15];
const MULTI_JOINT_TOL_MM = 0.05;

function measureDistanceStuds(
  posA: [number, number, number],
  posB: [number, number, number],
): DistanceMeasurement {
  const distanceMm = Math.hypot(
    posB[0] - posA[0],
    posB[1] - posA[1],
    posB[2] - posA[2],
  );
  const distanceStuds = distanceMm / 8.0;
  const suggestedBeamLengths = [...STANDARD_BEAM_LENGTHS]
    .sort((la, lb) => {
      const spanA = (la - 1) * 8.0;
      const spanB = (lb - 1) * 8.0;
      return Math.abs(spanA - distanceMm) - Math.abs(spanB - distanceMm);
    })
    .slice(0, 3);
  return { distanceMm, distanceStuds, suggestedBeamLengths };
}

export interface SolveMultiJointOptions {
  jointType?: JointType;
  solutionIndex?: 0 | 1;
  excludeConstraint?: { ownerId: string; index: number };
}

function getTreeRootIdLocal(parts: Record<string, PlacedPart>, startId: string): string {
  let cur = startId;
  const visited = new Set<string>();
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const parentId = parts[cur]?.parentConnection?.parentInstanceId;
    if (!parentId || !parts[parentId]) return cur;
    cur = parentId;
  }
  return cur;
}

function rerootSubtreeAtLocal(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  newRootId: string,
): Record<string, PlacedPart> {
  const target = parts[newRootId];
  if (!target || !target.parentConnection) return parts;

  const { solvedScene } = evaluateForwardKinematics(parts, catalog);
  const nextParts: Record<string, PlacedPart> = {};
  for (const [id, p] of Object.entries(parts)) {
    nextParts[id] = {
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

  const chain: string[] = [];
  let cur: string | undefined = newRootId;
  const visited = new Set<string>();
  while (cur && parts[cur] && !visited.has(cur)) {
    visited.add(cur);
    chain.push(cur);
    const parentId: string | undefined = parts[cur].parentConnection?.parentInstanceId;
    cur = parentId && parts[parentId] ? parentId : undefined;
  }

  for (let i = 0; i < chain.length - 1; i++) {
    const childId = chain[i];
    const parentId = chain[i + 1];
    const oldPc = parts[childId].parentConnection;
    if (!oldPc) continue;

    const flipped = Boolean(oldPc.flipped);
    const parentDef = catalog[parts[parentId]?.partTypeId ?? ''];
    const childDef = catalog[parts[childId]?.partTypeId ?? ''];
    const newParentConn = childDef?.connectors.find((c) => c.id === oldPc.myConnectorId);
    const newChildConn = parentDef?.connectors.find((c) => c.id === oldPc.parentConnectorId);
    let nextJointType = oldPc.jointType;
    if (
      nextJointType === 'rigid' &&
      ((newParentConn?.type === 'PIN' && newChildConn?.type === 'PIN_HOLE') ||
        (newParentConn?.type === 'PIN_HOLE' && newChildConn?.type === 'PIN'))
    ) {
      nextJointType = 'revolute';
    }

    nextParts[parentId].rootTransform = undefined;
    nextParts[parentId].parentConnection = {
      parentInstanceId: childId,
      parentConnectorId: oldPc.myConnectorId,
      myConnectorId: oldPc.parentConnectorId,
      jointType: nextJointType,
      angleOffset: flipped ? oldPc.angleOffset : -oldPc.angleOffset,
      slideOffset: flipped ? oldPc.slideOffset : -oldPc.slideOffset,
      flipped,
    };
  }

  const newRootSolved = solvedScene[newRootId];
  nextParts[newRootId].parentConnection = null;
  if (newRootSolved) {
    nextParts[newRootId].rootTransform = {
      position: [...newRootSolved.worldTransform.position],
      quaternion: [...newRootSolved.worldTransform.quaternion],
    };
  }

  return nextParts;
}

/**
 * Fusion (DCM) style multi-joint solver:
 * Moves all movable non-grounded parts within their joint limits by the minimum amount
 * needed to close the loop while satisfying all existing secondary constraints.
 */
export function solveMultiJoint(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  selA: ConnectorRef,
  selB: ConnectorRef,
  options: SolveMultiJointOptions = {},
): MultiJointResult {
  if (selA.instanceId === selB.instanceId) {
    return { ok: false, reason: '同じパーツ内のコネクタ同士は複数ジョイントにできません。' };
  }

  const origA = parts[selA.instanceId];
  const origB = parts[selB.instanceId];
  if (!origA || !origB) {
    return { ok: false, reason: '選択されたパーツが見つかりません。' };
  }

  // Clone parts and optionally exclude an existing constraint being flipped/edited
  let workingParts: Record<string, PlacedPart> = {};
  for (const [id, p] of Object.entries(parts)) {
    let scs = p.secondaryConstraints.map((sc) => ({ ...sc }));
    if (options.excludeConstraint && options.excludeConstraint.ownerId === id) {
      scs = scs.filter((_, idx) => idx !== options.excludeConstraint!.index);
    }
    workingParts[id] = {
      ...p,
      parentConnection: p.parentConnection ? { ...p.parentConnection } : null,
      secondaryConstraints: scs,
      rootTransform: p.rootTransform
        ? {
            position: [...p.rootTransform.position],
            quaternion: [...p.rootTransform.quaternion],
          }
        : undefined,
    };
  }

  // If a component has a sole grounded part that is NOT the tree root, reroot the solver copy at it
  // so former ancestor parts above that grounded part can move as children!
  let rerootAtId: string | undefined;
  const rootA = getTreeRootIdLocal(workingParts, selA.instanceId);
  const rootB = getTreeRootIdLocal(workingParts, selB.instanceId);
  const treeIds = new Set<string>();
  for (const id of Object.keys(workingParts)) {
    const r = getTreeRootIdLocal(workingParts, id);
    if (r === rootA || r === rootB) {
      treeIds.add(id);
    }
  }
  const groundedInSameRoots = Array.from(treeIds).filter((id) => workingParts[id]?.grounded);
  if (
    rootA === rootB &&
    groundedInSameRoots.length === 1 &&
    workingParts[groundedInSameRoots[0]]?.parentConnection
  ) {
    rerootAtId = groundedInSameRoots[0];
    workingParts = rerootSubtreeAtLocal(workingParts, catalog, rerootAtId);
  }

  const { solvedScene, partMatrices } = evaluateForwardKinematics(workingParts, catalog);
  const connA = solvedScene[selA.instanceId]?.connectors[selA.connectorId];
  const connB = solvedScene[selB.instanceId]?.connectors[selB.connectorId];
  if (!connA || !connB) {
    return { ok: false, reason: '指定されたコネクタが見つかりません。' };
  }

  const measurement = measureDistanceStuds(connA.worldPosition, connB.worldPosition);

  if (!areJointConnectorsCompatible(connA.type, connB.type)) {
    return {
      ok: false,
      reason: formatConnectorMismatchReason(connA.type, connB.type),
      measurement,
    };
  }

  // Determine all movable DOFs in the assembly (excluding redundant coaxial fasteners)
  const infos = buildPartInfos(workingParts, catalog);
  const allMovableSet = new Set<string>();
  for (const [id, p] of Object.entries(workingParts)) {
    if (p.grounded || !p.parentConnection) continue;
    const info = infos[id];
    if (!info) continue;
    if (isRedundantCoaxialFastener(id, workingParts, infos)) continue;
    const jt = getEffectiveJointType(p, info.def, info.parentConnDef, info.myConnDef);
    if (jt !== 'rigid') {
      allMovableSet.add(id);
    }
  }

  if (allMovableSet.size === 0) {
    return {
      ok: false,
      reason: '可動なジョイントが存在しないため位置合わせできません（空間固定を解除するか回転/スライダジョイントを追加してください）。',
      measurement,
    };
  }

  const posA3 = new THREE.Vector3(...connA.worldPosition);
  const posB3 = new THREE.Vector3(...connB.worldPosition);
  const movableA = findEffectiveMovableAncestor(
    selA.instanceId,
    posA3,
    workingParts,
    infos,
    partMatrices,
    allMovableSet,
  );
  const movableB = findEffectiveMovableAncestor(
    selB.instanceId,
    posB3,
    workingParts,
    infos,
    partMatrices,
    allMovableSet,
  );

  const infoMA = movableA ? infos[movableA] : undefined;
  const infoMB = movableB ? infos[movableB] : undefined;
  const jtA =
    movableA && infoMA
      ? getEffectiveJointType(workingParts[movableA], infoMA.def, infoMA.parentConnDef, infoMA.myConnDef)
      : 'rigid';
  const jtB =
    movableB && infoMB
      ? getEffectiveJointType(workingParts[movableB], infoMB.def, infoMB.parentConnDef, infoMB.myConnDef)
      : 'rigid';

  const isSliderLoop =
    options.jointType === 'slider' ||
    jtA === 'slider' ||
    jtB === 'slider';

  const kind: 'revolute_mate' | 'slider_mate' = isSliderLoop ? 'slider_mate' : 'revolute_mate';
  const solutionIndex: 0 | 1 = options.solutionIndex ?? 0;

  const newConstraint: ClosedLoopConstraint = {
    instanceIdA: selA.instanceId,
    connectorIdA: selA.connectorId,
    instanceIdB: selB.instanceId,
    connectorIdB: selB.connectorId,
    kind,
    solutionIndex,
  };

  // Stage 1: local DOFs (nearest effective movable ancestors + existing loop participants)
  const localDofSet = new Set<string>();
  if (movableA) localDofSet.add(movableA);
  if (movableB) localDofSet.add(movableB);
  for (const p of Object.values(workingParts)) {
    if (p.secondaryConstraints.length > 0) {
      for (const sc of p.secondaryConstraints) {
        const scA = solvedScene[p.instanceId]?.connectors[sc.myConnectorId];
        const scB = solvedScene[sc.targetInstanceId]?.connectors[sc.targetConnectorId];
        if (scA) {
          const mOwner = findEffectiveMovableAncestor(
            p.instanceId,
            new THREE.Vector3(...scA.worldPosition),
            workingParts,
            infos,
            partMatrices,
            allMovableSet,
          );
          if (mOwner) localDofSet.add(mOwner);
        }
        if (scB) {
          const mTgt = findEffectiveMovableAncestor(
            sc.targetInstanceId,
            new THREE.Vector3(...scB.worldPosition),
            workingParts,
            infos,
            partMatrices,
            allMovableSet,
          );
          if (mTgt) localDofSet.add(mTgt);
        }
      }
    }
  }

  interface CandidateRun {
    dls: DlsSolveOutput;
    displacement: number;
  }

  const runCandidate = (
    activeDofs: Set<string>,
    seedBranches: boolean,
    forceSeedLastConstraint: boolean,
    overrides?: Record<string, StateOverride>,
    maxIter = 60,
  ): CandidateRun => {
    let res = solveKinematicsDLS(workingParts, catalog, {
      extraConstraints: [newConstraint],
      activeDofInstanceIds: activeDofs,
      seedBranches,
      forceSeedLastConstraint,
      initialStateOverrides: overrides,
      regularizationWeight: 1e-3,
      maxIterations: maxIter,
    });

    if (res.residualErrorMm < 0.5) {
      const polishOverrides: Record<string, StateOverride> = {};
      for (const id of activeDofs) {
        if (workingParts[id]?.parentConnection) {
          polishOverrides[id] = {
            angleOffset: res.angles[id],
            slideOffset: res.slides[id],
          };
        }
      }
      const polished = solveKinematicsDLS(workingParts, catalog, {
        extraConstraints: [newConstraint],
        activeDofInstanceIds: activeDofs,
        seedBranches: false,
        initialStateOverrides: polishOverrides,
        regularizationWeight: 0,
        maxIterations: 35,
      });
      if (polished.residualErrorMm <= res.residualErrorMm) {
        res = polished;
      }
    }

    let displacement = 0;
    for (const id of activeDofs) {
      const pc = workingParts[id]?.parentConnection;
      if (!pc) continue;
      const da = normalizeAngle((res.angles[id] ?? pc.angleOffset) - pc.angleOffset);
      const ds = ((res.slides[id] ?? pc.slideOffset) - pc.slideOffset) / 16.0;
      displacement += da * da + ds * ds;
    }

    return { dls: res, displacement };
  };

  const isExplicitFlip = Boolean(options.excludeConstraint) || solutionIndex === 1;
  const stage1Candidates: CandidateRun[] = [];

  if (localDofSet.size > 0) {
    if (!isExplicitFlip) {
      stage1Candidates.push(runCandidate(localDofSet, false, false));
    }
    stage1Candidates.push(runCandidate(localDofSet, true, isExplicitFlip));

    const hasConverged1 = stage1Candidates.some((c) => c.dls.residualErrorMm <= MULTI_JOINT_TOL_MM);
    if (!hasConverged1) {
      for (const sign of [1, -1]) {
        const pert: Record<string, StateOverride> = {};
        let idx = 0;
        for (const id of localDofSet) {
          const pc = workingParts[id]?.parentConnection;
          if (!pc) continue;
          const jt = getEffectiveJointType(
            workingParts[id],
            infos[id]?.def,
            infos[id]?.parentConnDef,
            infos[id]?.myConnDef,
          );
          pert[id] = {
            angleOffset:
              jt === 'revolute' || jt === 'cylindrical'
                ? normalizeAngle(pc.angleOffset + sign * (idx % 2 === 0 ? 0.55 : -0.95))
                : pc.angleOffset,
            slideOffset:
              jt === 'slider' || jt === 'cylindrical'
                ? pc.slideOffset + sign * 10
                : pc.slideOffset,
          };
          idx++;
        }
        stage1Candidates.push(runCandidate(localDofSet, false, false, pert, 70));
      }
    }
  }

  const pickBest = (list: CandidateRun[]): CandidateRun | null => {
    if (list.length === 0) return null;
    const converged = list.filter((c) => c.dls.residualErrorMm <= MULTI_JOINT_TOL_MM);
    if (converged.length > 0) {
      // On explicit flip, ignore zero-displacement non-moves if a real alternate solution exists
      const filtered = isExplicitFlip
        ? converged.filter((c) => c.displacement > 1e-4)
        : converged;
      const pool = filtered.length > 0 ? filtered : converged;
      return pool.reduce((best, cur) => (cur.displacement < best.displacement ? cur : best));
    }
    return list.reduce((best, cur) =>
      cur.dls.residualErrorMm < best.dls.residualErrorMm ? cur : best,
    );
  };

  let best = pickBest(stage1Candidates);

  // Stage 2: Expand to ALL movable DOFs across the assembly (upstream cranks, intermediate links, sliders)
  if (
    (!best || best.dls.residualErrorMm > MULTI_JOINT_TOL_MM) &&
    allMovableSet.size > 0
  ) {
    const stage2Candidates: CandidateRun[] = [];
    if (!isExplicitFlip && allMovableSet.size > localDofSet.size) {
      stage2Candidates.push(runCandidate(allMovableSet, false, false, undefined, 70));
      stage2Candidates.push(runCandidate(allMovableSet, true, isExplicitFlip, undefined, 70));
    }

    // Collect full upstream movable chains from selA and selB toward their roots
    const chainA: string[] = [];
    const chainB: string[] = [];
    const collectChain = (startId: string, out: string[]) => {
      let cur: string | undefined = startId;
      const seen = new Set<string>();
      while (cur && workingParts[cur] && !seen.has(cur)) {
        seen.add(cur);
        if (allMovableSet.has(cur)) out.push(cur);
        cur = workingParts[cur].parentConnection?.parentInstanceId;
      }
    };
    collectChain(selA.instanceId, chainA);
    collectChain(selB.instanceId, chainB);

    // Multi-link geometric CCD seeding across the full serial chains (3 passes)
    const buildCcdSeed = (initialAngleBumpA = 0, initialAngleBumpB = 0): Record<string, StateOverride> => {
      const seedAngles: Record<string, number> = {};
      const seedSlides: Record<string, number> = {};
      const seedRoots: Record<string, RootTransform | undefined> = {};
      for (const [id, p] of Object.entries(workingParts)) {
        if (p.parentConnection) {
          seedAngles[id] = p.parentConnection.angleOffset;
          seedSlides[id] = p.parentConnection.slideOffset;
        } else {
          seedRoots[id] = p.rootTransform;
        }
      }
      if (chainA.length > 0 && initialAngleBumpA !== 0) {
        const lastA = chainA[chainA.length - 1];
        seedAngles[lastA] = normalizeAngle((seedAngles[lastA] ?? 0) + initialAngleBumpA);
      }
      if (chainB.length > 0 && initialAngleBumpB !== 0) {
        const lastB = chainB[chainB.length - 1];
        seedAngles[lastB] = normalizeAngle((seedAngles[lastB] ?? 0) + initialAngleBumpB);
      }

      const mats: Record<string, THREE.Matrix4> = {};
      const curTipA = new THREE.Vector3();
      const curAxA = new THREE.Vector3();
      const curTipB = new THREE.Vector3();
      const curAxB = new THREE.Vector3();
      const pivPos = new THREE.Vector3();
      const pivAx = new THREE.Vector3();
      const localA = infos[selA.instanceId]?.connectorLocalMats[selA.connectorId];
      const localB = infos[selB.instanceId]?.connectorLocalMats[selB.connectorId];

      const stepChainToward = (
        chain: string[],
        endOwnerId: string,
        endLocal: THREE.Matrix4,
        targetOwnerId: string,
        targetLocal: THREE.Matrix4,
      ) => {
        for (const dofId of chain) {
          const pc = workingParts[dofId]?.parentConnection;
          const info = infos[dofId];
          if (!pc || !info) continue;
          const jt = getEffectiveJointType(workingParts[dofId], info.def, info.parentConnDef, info.myConnDef);
          const pivInfo = infos[pc.parentInstanceId];
          const pivLocal = pivInfo?.connectorLocalMats[pc.parentConnectorId];
          if (!pivInfo || !pivLocal) continue;

          resolvePartMatrices(infos, seedAngles, seedSlides, seedRoots, mats);
          getConnectorWorldPosAndAxis(mats[endOwnerId], endLocal, curTipA, curAxA);
          getConnectorWorldPosAndAxis(mats[targetOwnerId], targetLocal, curTipB, curAxB);
          getConnectorWorldPosAndAxis(mats[pivInfo.instanceId], pivLocal, pivPos, pivAx);

          if (jt === 'revolute' || jt === 'cylindrical') {
            const desiredDir = curTipB.clone().sub(pivPos);
            const dAng = getDeltaAngleForDirection(pivPos, curTipA, desiredDir, pivAx);
            seedAngles[dofId] = normalizeAngle((seedAngles[dofId] ?? 0) + dAng);
          }
          if (jt === 'slider' || jt === 'cylindrical') {
            const deltaAlong = curTipB.clone().sub(curTipA).dot(pivAx);
            seedSlides[dofId] = (seedSlides[dofId] ?? 0) + deltaAlong;
          }
        }
      };

      if (localA && localB) {
        for (let pass = 0; pass < 3; pass++) {
          if (chainA.length > 0) {
            stepChainToward(chainA, selA.instanceId, localA, selB.instanceId, localB);
          }
          if (chainB.length > 0) {
            stepChainToward(chainB, selB.instanceId, localB, selA.instanceId, localA);
          }
        }
      }

      const ov: Record<string, StateOverride> = {};
      for (const id of allMovableSet) {
        ov[id] = { angleOffset: seedAngles[id], slideOffset: seedSlides[id] };
      }
      return ov;
    };

    stage2Candidates.push(runCandidate(allMovableSet, false, false, buildCcdSeed(0, 0), 80));
    stage2Candidates.push(
      runCandidate(allMovableSet, false, false, buildCcdSeed(Math.PI / 2, -Math.PI / 2), 80),
    );
    stage2Candidates.push(
      runCandidate(allMovableSet, false, false, buildCcdSeed(-Math.PI / 2, Math.PI / 2), 80),
    );

    // Zigzag perturbations across all movable DOFs to escape collinear dead-centers
    for (const sign of [1, -1]) {
      const pert: Record<string, StateOverride> = {};
      let idx = 0;
      for (const id of allMovableSet) {
        const pc = workingParts[id]?.parentConnection;
        if (!pc) continue;
        const jt = getEffectiveJointType(
          workingParts[id],
          infos[id]?.def,
          infos[id]?.parentConnDef,
          infos[id]?.myConnDef,
        );
        pert[id] = {
          angleOffset:
            jt === 'revolute' || jt === 'cylindrical'
              ? normalizeAngle(pc.angleOffset + sign * (idx % 2 === 0 ? 0.55 : -0.95))
              : pc.angleOffset,
          slideOffset:
            jt === 'slider' || jt === 'cylindrical'
              ? pc.slideOffset + sign * 12
              : pc.slideOffset,
        };
        idx++;
      }
      stage2Candidates.push(runCandidate(allMovableSet, false, false, pert, 80));
    }

    // Collect upstream movable ancestors and try quadrant + intermediate angle/slide kicks
    const upstreamAncestors: string[] = [];
    for (const cid of [...chainA, ...chainB]) {
      if (!upstreamAncestors.includes(cid)) upstreamAncestors.push(cid);
    }

    const bestSoFar = pickBest(stage2Candidates);
    if (!bestSoFar || bestSoFar.dls.residualErrorMm > MULTI_JOINT_TOL_MM) {
      for (const ancId of upstreamAncestors.slice(0, 6)) {
        const ancPc = workingParts[ancId]?.parentConnection;
        if (!ancPc) continue;
        const ancInfo = infos[ancId];
        const ancJt = getEffectiveJointType(
          workingParts[ancId],
          ancInfo?.def,
          ancInfo?.parentConnDef,
          ancInfo?.myConnDef,
        );
        const angleKicks =
          ancJt === 'revolute' || ancJt === 'cylindrical'
            ? [60, -60, 90, -90, 120, -120, 180]
            : [0];
        const slideKicks =
          ancJt === 'slider' || ancJt === 'cylindrical' ? [16, -16, 32, -32] : [0];

        for (const kickDeg of angleKicks) {
          for (const kickSlide of slideKicks) {
            if (kickDeg === 0 && kickSlide === 0) continue;
            const pert: Record<string, StateOverride> = {
              [ancId]: {
                angleOffset: normalizeAngle(ancPc.angleOffset + (kickDeg * Math.PI) / 180),
                slideOffset: ancPc.slideOffset + kickSlide,
              },
            };
            let idx = 0;
            for (const lid of localDofSet) {
              const lpc = workingParts[lid]?.parentConnection;
              if (!lpc || lid === ancId) continue;
              pert[lid] = {
                angleOffset: normalizeAngle(lpc.angleOffset + (idx % 2 === 0 ? 0.45 : -0.75)),
                slideOffset: lpc.slideOffset,
              };
              idx++;
            }
            stage2Candidates.push(runCandidate(allMovableSet, false, false, pert, 80));
          }
        }
      }

      // Paired kicks for the top 2 upstream ancestors simultaneously (handles 2-stage folded arms)
      const upPair = upstreamAncestors.filter((id) => !localDofSet.has(id)).slice(0, 2);
      if (upPair.length === 2) {
        const pc0 = workingParts[upPair[0]]?.parentConnection;
        const pc1 = workingParts[upPair[1]]?.parentConnection;
        if (pc0 && pc1) {
          for (const k0 of [-90, 90]) {
            for (const k1 of [-90, 90]) {
              const pert: Record<string, StateOverride> = {
                [upPair[0]]: {
                  angleOffset: normalizeAngle(pc0.angleOffset + (k0 * Math.PI) / 180),
                  slideOffset: pc0.slideOffset,
                },
                [upPair[1]]: {
                  angleOffset: normalizeAngle(pc1.angleOffset + (k1 * Math.PI) / 180),
                  slideOffset: pc1.slideOffset,
                },
              };
              stage2Candidates.push(runCandidate(allMovableSet, false, false, pert, 85));
            }
          }
        }
      }
    }

    const best2 = pickBest(stage2Candidates);
    if (best2) {
      if (
        !best ||
        (best2.dls.residualErrorMm <= MULTI_JOINT_TOL_MM &&
          best.dls.residualErrorMm > MULTI_JOINT_TOL_MM) ||
        (best2.dls.residualErrorMm < best.dls.residualErrorMm &&
          best.dls.residualErrorMm > MULTI_JOINT_TOL_MM)
      ) {
        best = best2;
      }
    }
  }

  if (!best) {
    return {
      ok: false,
      reason: 'ジョイントを解くための可動領域が見つかりませんでした。',
      measurement,
    };
  }

  const moves: MultiJointMove[] = [];
  for (const id of allMovableSet) {
    const pc = workingParts[id]?.parentConnection;
    if (!pc) continue;
    const nextAngle = best.dls.angles[id] ?? pc.angleOffset;
    const nextSlide = best.dls.slides[id] ?? pc.slideOffset;
    const dAng = Math.abs(normalizeAngle(nextAngle - pc.angleOffset));
    const dSlide = Math.abs(nextSlide - pc.slideOffset);
    if (dAng > 1e-6 || dSlide > 1e-5) {
      moves.push({
        instanceId: id,
        angleOffset: nextAngle,
        slideOffset: nextSlide,
      });
    }
  }

  if (best.dls.residualErrorMm > MULTI_JOINT_TOL_MM) {
    return {
      ok: false,
      reason: `パーツを動かしてもジョイント位置に届きません（最近接残差: ${best.dls.residualErrorMm.toFixed(2)} mm / 現在距離: ${measurement.distanceMm.toFixed(1)} mm）。`,
      measurement,
      closestMoves: moves,
      residualErrorMm: best.dls.residualErrorMm,
    };
  }

  // Choose constraint owner (prefer non-grounded child part; for slider_mate prefer rod over piston)
  let ownerRef = selA;
  let targetRef = selB;
  if (kind === 'slider_mate') {
    if (jtA === 'slider' && jtB !== 'slider') {
      ownerRef = selB;
      targetRef = selA;
    }
  } else if (
    (workingParts[selA.instanceId].grounded || !workingParts[selA.instanceId].parentConnection) &&
    !workingParts[selB.instanceId].grounded &&
    workingParts[selB.instanceId].parentConnection
  ) {
    ownerRef = selB;
    targetRef = selA;
  }

  const constraint: SecondaryConstraint = {
    kind,
    myConnectorId: ownerRef.connectorId,
    targetInstanceId: targetRef.instanceId,
    targetConnectorId: targetRef.connectorId,
    solutionIndex,
  };

  // Check if an alternate solution exists on the opposite branch
  let hasAlternateSolution = false;
  if (localDofSet.size >= 2 || kind === 'slider_mate') {
    const verified = evaluateForwardKinematics(
      workingParts,
      catalog,
      Object.fromEntries(moves.map((m) => [m.instanceId, { angleOffset: m.angleOffset, slideOffset: m.slideOffset }])),
    ).solvedScene;
    if (movableA && movableB && movableA !== movableB) {
      const pcA = workingParts[movableA]?.parentConnection;
      const pcB = workingParts[movableB]?.parentConnection;
      const pivA = pcA ? verified[pcA.parentInstanceId]?.connectors[pcA.parentConnectorId] : undefined;
      const pivB = pcB ? verified[pcB.parentInstanceId]?.connectors[pcB.parentConnectorId] : undefined;
      const inter = verified[selA.instanceId]?.connectors[selA.connectorId];
      if (pivA && pivB && inter) {
        const ax = new THREE.Vector3(...pivA.worldAxis).normalize();
        const P1 = new THREE.Vector3(...pivA.worldPosition);
        const P2 = new THREE.Vector3(...pivB.worldPosition);
        const I = new THREE.Vector3(...inter.worldPosition);
        const v1 = I.clone().sub(P1);
        v1.addScaledVector(ax, -v1.dot(ax));
        const v2 = P2.clone().sub(P1);
        v2.addScaledVector(ax, -v2.dot(ax));
        const crossLen = new THREE.Vector3().crossVectors(v1, v2).length();
        hasAlternateSolution = crossLen > 1e-3 * v1.length() * v2.length();
      }
    }
  }

  return {
    ok: true,
    moves,
    ...(rerootAtId ? { rerootAtId } : {}),
    constraintOwnerId: ownerRef.instanceId,
    constraint,
    residualErrorMm: best.dls.residualErrorMm,
    hasAlternateSolution,
    movedPartCount: moves.length,
    measurement,
  };
}

/**
 * Checks whether a pin or axle connected to a `PIN_HOLE` or `AXLE_HOLE` has slid or separated
 * outside the physical engagement span of the hole (should auto-detach).
 */
export function isFastenerOutOfHole(
  parentPart: PlacedPart,
  childPart: PlacedPart,
  catalog: Record<string, PartDefinition>,
  solvedScene: SolvedScene,
  options?: { checkAnyJointType?: boolean },
): boolean {
  const pc = childPart.parentConnection;
  if (!pc || pc.parentInstanceId !== parentPart.instanceId) return false;
  const parentDef = catalog[parentPart.partTypeId];
  const childDef = catalog[childPart.partTypeId];
  if (!parentDef || !childDef) return false;

  const pConn = parentDef.connectors.find((c) => c.id === pc.parentConnectorId);
  const cConn = childDef.connectors.find((c) => c.id === pc.myConnectorId);
  if (!pConn || !cConn) return false;

  const isFastenerHolePair =
    ((pConn.type === 'AXLE' || pConn.type === 'PIN') &&
      (cConn.type === 'PIN_HOLE' || cConn.type === 'AXLE_HOLE')) ||
    ((cConn.type === 'AXLE' || cConn.type === 'PIN') &&
      (pConn.type === 'PIN_HOLE' || pConn.type === 'AXLE_HOLE'));
  if (!isFastenerHolePair) return false;

  const fastenerIsParent = pConn.type === 'AXLE' || pConn.type === 'PIN';
  const fastenerPart = fastenerIsParent ? parentPart : childPart;
  const fastenerDef = fastenerIsParent ? parentDef : childDef;
  const holeDef = fastenerIsParent ? childDef : parentDef;
  const holeConnId = fastenerIsParent ? cConn.id : pConn.id;
  const fastenerConnDef = fastenerIsParent ? pConn : cConn;

  const fastenerSolved = solvedScene[fastenerPart.instanceId];
  const holePartSolved = solvedScene[fastenerIsParent ? childPart.instanceId : parentPart.instanceId];
  const holeConnSolved = holePartSolved?.connectors[holeConnId];
  if (!fastenerSolved || !holeConnSolved) return false;

  const fastenerInv = fastenerSolved.worldMatrix.clone().invert();
  const holeLocal = new THREE.Vector3(...holeConnSolved.worldPosition).applyMatrix4(fastenerInv);
  const fastenerLocalAxis = new THREE.Vector3(...fastenerConnDef.localDirection).normalize();
  const connOriginLocal = new THREE.Vector3(...fastenerConnDef.localPosition);
  const relHole = holeLocal.clone().sub(connOriginLocal);
  const sAlong = relHole.dot(fastenerLocalAxis);
  const radialVec = relHole.clone().addScaledVector(fastenerLocalAxis, -sAlong);
  const radialDist = radialVec.length();

  // Always detach if radially separated well outside the hole bore
  if (radialDist > 4.0) return true;

  const jt = getEffectiveJointType(childPart, childDef, pConn, cConn);
  if (!options?.checkAnyJointType && jt !== 'slider' && jt !== 'cylindrical') {
    return false;
  }

  // Compute physical fastener shaft span [shaftMin, shaftMax] along fastenerLocalAxis relative to origin (0)
  const sHole = holeLocal.dot(fastenerLocalAxis);
  let shaftMin: number;
  let shaftMax: number;

  if (fastenerDef.category === 'axle' || fastenerDef.category === 'pin') {
    // Straight axles and pins span their full length along local Z
    const halfLen = (fastenerDef.lengthStuds * 8.0) / 2;
    const isCoaxialStraight =
      Math.abs(connOriginLocal.x) < 0.5 &&
      Math.abs(connOriginLocal.y) < 0.5 &&
      Math.abs(fastenerLocalAxis.z) > 0.9;
    if (isCoaxialStraight) {
      shaftMin = -halfLen;
      shaftMax = halfLen;
    } else {
      const segHalf = (fastenerConnDef.length ?? 8.0) / 2;
      const baseS = connOriginLocal.dot(fastenerLocalAxis);
      shaftMin = baseS - segHalf;
      shaftMax = baseS + segHalf;
    }
  } else {
    const segHalf = (fastenerConnDef.length ?? 8.0) / 2;
    const baseS = connOriginLocal.dot(fastenerLocalAxis);
    shaftMin = baseS - segHalf;
    shaftMax = baseS + segHalf;
  }

  const holeHalfThick = isHalfThicknessPart(holeDef) ? 1.9 : 3.8;
  const margin = 0.5;
  return sHole + holeHalfThick < shaftMin - margin || sHole - holeHalfThick > shaftMax + margin;
}

/**
 * Checks whether an axle connected via `slider` or `cylindrical` joint to a round `PIN_HOLE`
 * has slid completely outside the thickness of the hole part (should auto-detach).
 */
export function isAxleOutOfPinHole(
  parentPart: PlacedPart,
  childPart: PlacedPart,
  catalog: Record<string, PartDefinition>,
  solvedScene: SolvedScene,
): boolean {
  return isFastenerOutOfHole(parentPart, childPart, catalog, solvedScene);
}

/**
 * For multi-pin connector blocks (e.g. 4211888 / 32138 / 65098) attaching to a beam/frame hole,
 * tests 90° roll increments `[0, π/2, π, -π/2]` around the primary pin and returns the angle
 * that seats the maximum number of sibling pins into partner holes.
 */
export function findBestMultiPinAngleOffset(
  parentPart: PlacedPart,
  parentConnId: string,
  childPartTypeId: string,
  childConnId: string,
  catalog: Record<string, PartDefinition>,
  baseParts: Record<string, PlacedPart>,
  preferredAngle: number,
  slideOffset: number,
  flipped: boolean,
): { angleOffset: number; matchedPinCount: number } {
  const childDef = catalog[childPartTypeId];
  const parentDef = catalog[parentPart.partTypeId];
  if (!childDef || !parentDef) return { angleOffset: preferredAngle, matchedPinCount: 1 };

  const childPins = childDef.connectors.filter((c) => c.type === 'PIN');
  if (childPins.length < 2) return { angleOffset: preferredAngle, matchedPinCount: 1 };

  const parentHoles = parentDef.connectors.filter(
    (c) => c.type === 'PIN_HOLE' || c.type === 'AXLE_HOLE',
  );
  if (parentHoles.length < 2) return { angleOffset: preferredAngle, matchedPinCount: 1 };

  const candidates = [
    preferredAngle,
    preferredAngle + Math.PI / 2,
    preferredAngle + Math.PI,
    preferredAngle - Math.PI / 2,
    0,
    Math.PI / 2,
    Math.PI,
    -Math.PI / 2,
  ];
  const probeId = '__multipin_probe__';
  let best = { angleOffset: preferredAngle, matchedPinCount: 1 };
  const tmpDiff = new THREE.Vector3();
  const tmpRad = new THREE.Vector3();

  for (const ang of candidates) {
    const testParts: Record<string, PlacedPart> = {
      ...baseParts,
      [probeId]: {
        instanceId: probeId,
        partTypeId: childPartTypeId,
        color: '#A0A5A9',
        parentConnection: {
          parentInstanceId: parentPart.instanceId,
          parentConnectorId: parentConnId,
          myConnectorId: childConnId,
          angleOffset: ang,
          slideOffset,
          flipped,
        },
        secondaryConstraints: [],
      },
    };
    const solved = evaluateForwardKinematics(testParts, catalog).solvedScene;
    const pSolved = solved[parentPart.instanceId];
    const cSolved = solved[probeId];
    if (!pSolved || !cSolved) continue;

    let matched = 0;
    for (const cp of childPins) {
      const csc = cSolved.connectors[cp.id];
      if (!csc) continue;
      const cpPos = new THREE.Vector3(...csc.worldPosition);
      const cpAxis = new THREE.Vector3(...csc.worldAxis).normalize();
      for (const ph of parentHoles) {
        const psc = pSolved.connectors[ph.id];
        if (!psc) continue;
        const phAxis = new THREE.Vector3(...psc.worldAxis).normalize();
        if (Math.abs(cpAxis.dot(phAxis)) < 0.98) continue;
        tmpDiff.subVectors(new THREE.Vector3(...psc.worldPosition), cpPos);
        const axial = Math.abs(tmpDiff.dot(cpAxis));
        tmpRad.copy(tmpDiff).addScaledVector(cpAxis, -tmpDiff.dot(cpAxis));
        if (axial <= 6.0 && tmpRad.length() <= 0.8) {
          matched += 1;
          break;
        }
      }
    }

    if (matched > best.matchedPinCount) {
      best = { angleOffset: ang, matchedPinCount: matched };
      if (matched >= 2) break;
    }
  }

  return best;
}
