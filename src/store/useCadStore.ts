import { create } from 'zustand';
import * as THREE from 'three';
import {
  getAvailableColorsForPart,
  getColorByCode,
  getDefaultColorHexForPart,
  isHalfThicknessPart,
  PARTS_CATALOG,
  STUD_PITCH,
} from '../catalog/partsCatalog';
import { autoJoinNearbyFasteners } from '../engine/autoJoin';
import {
  findParallelGearMeshSnap,
  getGearConnectorSpec,
} from '../engine/gearMesh';
import { createSet42088PresetParts, type PresetMotionTimeline } from '../engine/buildSet42088';
import { applySimpleGravityPass, snapPartsToFloor, STUDIO_FLOOR_Y } from '../engine/simpleGravity';
import {
  analyzeJointConnection,
  applyDeltaToExtraRoots,
  applyPreviewMatricesToSolvedScene,
  buildAssemblyGraph,
  computeClosestJointAlignment,
  computeConnectorSnapDelta,
  getConnectedGroup,
  getMovableGroupForDrag,
  hasGroundedInGroup,
  matrixToRootTransform,
  snapGroupToConnector,
  translateGroupMatrices,
  type PartNode,
} from '../engine/groupTransform';
import {
  alignMeshingGearPhases,
  buildJointOriginMatrix,
  computeAssembly,
  computeDriverDeltaRad,
  computeDriverTimeForDeg,
  counterRotateCoaxialFreeChildren,
  findBestMultiPinAngleOffset,
  getDriverLimitsDeg,
  isFastenerOutOfHole,
  propagateCoaxialHingeDelta,
  propagateManualGearDelta,
  resolveCoaxialDriveTarget,
  sanitizeJointTypeForConnectors,
  solveMultiJoint,
} from '../engine/kinematicsSolver';
import {
  clearLiveMotionFrame,
  liveMotionBridge,
  setLiveMotionFrame,
} from '../scene/liveMotionBridge';
import {
  computeTimelineAssembly,
  getDrivenInstanceIdSet,
  getDrivenJointCandidates,
  normalizeMotionTrack,
  type MotionTimelineTrack,
  type MotionTrackProperty,
} from '../engine/motionTimeline';
import {
  createInitialMindstormsProgram,
  createMindstormsPresetSteps,
  nextMindstormsStepId,
  stepMindstormsProgram,
  type MindstormsPresetId,
} from '../engine/mindstormsProgram';
import {
  computeFlushPinSlideOffset,
  detectInterferences,
  findCollisionFreeConnectorOffset,
  findCollisionFreeRootPosition,
  hasGroupInterference,
  hasNewInterferences,
} from '../solver/interferenceSolver';
import {
  areConnectorsCompatible,
  areJointConnectorsCompatible,
  formatConnectorMismatchReason,
} from '../solver/mateSolver';
import {
  rerootSubtreeAt,
  solveSceneGraph,
} from '../solver/sceneGraph';
import type {
  AssemblyComputeResult,
  CameraPreset,
  ConnectorDef,
  ConnectorRef,
  JointDraft,
  JointType,
  MindstormsPort,
  MindstormsProgramState,
  MindstormsProgramStep,
  MotionDriver,
  ParentConnection,
  PartDefinition,
  PlacedPart,
  PresetId,
  RootTransform,
  SoftTargetConstraint,
  SolvedScene,
  SubmodelDefinition,
  ToolMode,
} from '../types/cad';

const MAX_HISTORY = 50;

export interface StatusMessage {
  type: 'info' | 'success' | 'error';
  text: string;
  suggestions?: string[];
}

export interface GroupDragSnapTarget {
  movingInstanceId?: string;
  parentInstanceId: string;
  parentConnectorId: string;
  myConnectorId: string;
  angleOffset?: number;
  slideOffset: number;
  flipped: boolean;
  snapPos: [number, number, number];
  snapAxis: [number, number, number];
}

export interface GroupDragState {
  grabbedInstanceId: string;
  movingGroupIds: string[];
  initialMatrices: Record<string, THREE.Matrix4>;
  previewMatrices: Record<string, THREE.Matrix4>;
  deltaTranslation: [number, number, number];
  snapTarget: GroupDragSnapTarget | null;
  lastValidDelta?: [number, number, number];
  lastValidPreviewMatrices?: Record<string, THREE.Matrix4>;
  initialColliding?: boolean;
  isBlockedByCollision?: boolean;
}

function transformSelectedPartsByMatrix(
  baseParts: Record<string, PlacedPart>,
  baseSolvedScene: SolvedScene,
  selectedIds: string[],
  deltaMatrix: THREE.Matrix4,
): { nextParts: Record<string, PlacedPart>; movedAllIds: Set<string>; movedAny: boolean } {
  const validIds = selectedIds.filter((id) => Boolean(baseParts[id]));
  if (validIds.length === 0) {
    return { nextParts: baseParts, movedAllIds: new Set<string>(), movedAny: false };
  }

  const selectedSet = new Set(validIds);
  const nextParts = cloneParts(baseParts);
  const boundaryRootIds = new Set<string>();
  const movedAllIds = new Set<string>(validIds);

  // Include descendants of selected parts only if they are already inside the tree of a selected root
  const childrenMap = new Map<string, string[]>();
  for (const p of Object.values(nextParts)) {
    const pid = p.parentConnection?.parentInstanceId;
    if (!pid || !nextParts[pid]) continue;
    let list = childrenMap.get(pid);
    if (!list) {
      list = [];
      childrenMap.set(pid, list);
    }
    list.push(p.instanceId);
  }

  // Find every top-level root inside selectedSet (either root or whose parent is NOT selected)
  for (const id of validIds) {
    const part = nextParts[id];
    if (!part) continue;
    if (!part.parentConnection || !selectedSet.has(part.parentConnection.parentInstanceId)) {
      boundaryRootIds.add(id);
    }
  }

  // Expand movedAllIds to full subtrees of boundaryRootIds (preserving internal joints rigidly)
  const queue = Array.from(boundaryRootIds);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    movedAllIds.add(cur);
    for (const cid of childrenMap.get(cur) ?? []) {
      if (!movedAllIds.has(cid)) queue.push(cid);
    }
  }

  // If moving a partial subset detached from an unselected parent, bake its world matrix & prune cross-boundary constraints
  for (const id of boundaryRootIds) {
    const part = nextParts[id];
    if (!part || !part.parentConnection) continue;
    const baseMat = baseSolvedScene[id]?.worldMatrix;
    if (baseMat) {
      part.rootTransform = matrixToRootTransform(baseMat);
    }
    part.parentConnection = null;
  }
  pruneCrossBoundarySecondaryConstraints(nextParts, movedAllIds);

  const pVec = new THREE.Vector3();
  const qVec = new THREE.Quaternion();
  const sVec = new THREE.Vector3();

  for (const rootId of boundaryRootIds) {
    const cur = nextParts[rootId];
    if (!cur || cur.parentConnection) continue;
    const baseMat =
      baseSolvedScene[rootId]?.worldMatrix.clone() ??
      new THREE.Matrix4().compose(
        new THREE.Vector3(...(cur.rootTransform?.position ?? [0, 0, 0])),
        new THREE.Quaternion(...(cur.rootTransform?.quaternion ?? [0, 0, 0, 1])).normalize(),
        new THREE.Vector3(1, 1, 1),
      );
    const nextMat = new THREE.Matrix4().multiplyMatrices(deltaMatrix, baseMat);
    nextMat.decompose(pVec, qVec, sVec);
    qVec.normalize();
    nextParts[rootId] = {
      ...cur,
      rootTransform: {
        position: [pVec.x, pVec.y, pVec.z],
        quaternion: [qVec.x, qVec.y, qVec.z, qVec.w],
      },
    };
  }

  return { nextParts, movedAllIds, movedAny: boundaryRootIds.size > 0 };
}

export const PRESET_LABELS: { id: PresetId; label: string; description: string }[] = [
  {
    id: 'crank_rocker',
    label: 'クランク・ロッカー (4節)',
    description: '回転クランクで揺動レバーを駆動する基本4節リンク機構',
  },
  {
    id: 'slider_crank',
    label: 'ピストン・クランク',
    description: 'クランク回転をピストン往復運動へ変換するスライダクランク',
  },
  {
    id: 'gear_crank',
    label: 'ギア駆動クランク (8T→24T)',
    description: '1:3 減速歯車列を介してクランクを回す複合機構',
  },
  {
    id: 'motor_drive_demo',
    label: 'モーター減速タイヤ駆動 (Lモーター)',
    description: 'Lモーターから 8T→24T 減速でオフロードタイヤを回す実機駆動モデル',
  },
  {
    id: 'mate_demo',
    label: '2点合致デモ',
    description: '未接続の2リンクを「2点合致」で斜めに繋ぐ練習用モデル',
  },
  {
    id: 'cherry_picker_42088',
    label: '42088 高所作業車 (Cherry Picker)',
    description: '平行リンクでバケット水平を保つチェリーピッカー（実操作構築済）',
  },
];

const INITIAL_JOINT_DRAFT: JointDraft = {
  component1: null,
  component2: null,
  mode: 'replace',
  jointType: 'revolute',
  angleOffsetDeg: 0,
  slideOffsetMm: 0,
  axleSlideMode: 'snapped',
  flipped: false,
  solutionIndex: 0,
  isPreviewAnimating: false,
};

interface CadState {
  parts: Record<string, PlacedPart>;
  selectedInstanceId: string | null;
  selectedInstanceIds: string[];
  toolMode: ToolMode;
  activePartTypeId: string;
  activeColor: string;
  activePresetId: PresetId;
  mateFirstSelection: ConnectorRef | null;
  statusMessage: StatusMessage | null;
  past: Record<string, PlacedPart>[];
  future: Record<string, PlacedPart>[];

  // Motion Study state
  isPlaying: boolean;
  motionTimeSec: number;
  playbackSpeed: number;
  motionStudyMode: 'driver' | 'timeline';
  motionTimelineTracks: MotionTimelineTrack[];
  motionTimelineDurationSec: number;
  motionTimelineLoop: boolean;
  motionTimelineExpanded: boolean;
  selectedMotionTrackId: string | null;

  // BVH Interference toggle & CAD View options
  interferenceEnabled: boolean;
  gravityEnabled: boolean;
  showEdges: boolean;
  showFloor: boolean;
  autoPinJoinEnabled: boolean;
  showTransformGizmo: boolean;
  showJointOrigins: boolean;
  cameraPreset: { preset: CameraPreset; seq: number };

  // Compute Pipeline (Dirty Flag -> Compute) & Soft-Target Drag IK
  isDirty: boolean;
  computeVersion: number;
  computedAssembly: AssemblyComputeResult;
  dragTarget: SoftTargetConstraint | null;
  groupDrag: GroupDragState | null;

  // Fusion-style Joint draft & Context Menu
  jointDraft: JointDraft;
  contextMenu: { x: number; y: number; instanceId: string } | null;

  // Studio-style placement & move state
  movingInstanceId: string | null;
  moveMode: 'drag' | 'click' | null;
  placeMode: 'drag' | 'click' | null;
  placeConnectorIndex: number;
  placeAngleOffset: number;
  placeSlideOffset: number;
  placeFlipped: boolean;
  placeOrientationQuat: [number, number, number, number];
  multiGizmoMode: 'translate' | 'rotate' | 'off';
  clipboard: {
    parts: {
      tempKey: string;
      partTypeId: string;
      color: string;
      worldPos: [number, number, number];
      worldQuat: [number, number, number, number];
      parentTempKey?: string;
      parentConnection?: ParentConnection;
    }[];
  } | null;

  // Minimal UI collapsible panels & modals
  submodels: Record<string, SubmodelDefinition>;
  activeSubmodelId: string | null;
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
  motionBarOpen: boolean;
  renderModalOpen: boolean;
  partBuilderModalOpen: boolean;
  catalogVersion: number;
  partReplaceRequestSeq: number;

  setToolMode: (mode: ToolMode) => void;
  toggleLeftPanel: () => void;
  toggleRightPanel: () => void;
  toggleMotionBar: () => void;
  setRenderModalOpen: (open: boolean) => void;
  setPartBuilderModalOpen: (open: boolean) => void;
  bumpCatalogVersion: () => void;
  setStatus: (type: StatusMessage['type'], text: string) => void;
  requestOpenPartReplace: (instanceId: string) => void;
  setMultiGizmoMode: (mode: 'translate' | 'rotate' | 'off') => void;
  attachAxleToMotorOutput: (motorInstanceId: string) => void;
  attachMatchingPartToWheelOrTire: (instanceId: string, targetPartTypeId: string) => void;
  enableDriverAndPlay: (targetInstanceId: string, motorSpec?: { defaultRpm: number; defaultMode?: 'continuous' | 'pingpong' | 'clamp'; defaultMinDeg?: number; defaultMaxDeg?: number }) => void;
  setActivePartTypeId: (partTypeId: string) => void;
  setActiveColor: (color: string) => void;
  selectPart: (instanceId: string | null) => void;
  createSubmodel: (memberIds: string[], name?: string) => string | null;
  ungroupSubmodel: (submodelId: string) => void;
  enterSubmodel: (submodelId: string) => void;
  exitSubmodel: () => void;
  renameSubmodel: (submodelId: string, name: string) => void;
  toggleSubmodelCollapsed: (submodelId: string) => void;
  duplicateSubmodel: (submodelId: string) => string | null;
  deleteSubmodel: (submodelId: string) => void;
  selectSubmodel: (submodelId: string) => void;
  setSelectedParts: (instanceIds: string[]) => void;
  togglePartSelection: (instanceId: string) => void;
  deleteSelectedParts: () => void;
  updateSelectedPartsColor: (color: string) => void;
  clearStatus: () => void;
  toggleInterference: () => void;
  toggleGravity: () => void;
  snapAssemblyToFloor: () => void;
  toggleShowEdges: () => void;
  toggleShowFloor: () => void;
  toggleAutoPinJoin: () => void;
  setAutoPinJoinEnabled: (enabled: boolean) => void;
  toggleTransformGizmo: () => void;
  toggleShowJointOrigins: () => void;
  togglePartGrounded: (instanceId: string) => void;
  markDirty: () => void;
  computeAssemblyNow: () => AssemblyComputeResult;
  startKinematicDrag: (
    instanceId: string,
    localPoint: [number, number, number],
    initialWorldTarget: [number, number, number],
  ) => void;
  updateKinematicDragTarget: (targetWorldPosition: [number, number, number]) => void;
  endKinematicDrag: () => void;
  cancelKinematicDrag: () => void;
  startGroupDrag: (instanceId: string) => boolean;
  updateGroupDrag: (
    deltaTranslation: [number, number, number],
    options?: { snapToGrid?: boolean },
  ) => void;
  endGroupDrag: () => void;
  cancelGroupDrag: () => void;
  setCameraPreset: (preset: CameraPreset) => void;

  loadPreset: (presetId: PresetId) => void;
  loadDemoAssembly: () => void;
  clearScene: () => void;
  addRootPart: (
    partTypeId?: string,
    color?: string,
    position?: [number, number, number],
    quaternionOverride?: [number, number, number, number],
  ) => void;
  replacePartType: (instanceId: string, newPartTypeId: string) => void;
  replaceSelectedPartsType: (newPartTypeId: string) => void;
  attachPartToConnector: (
    parentInstanceId: string,
    parentConnectorId: string,
    partTypeId?: string,
    color?: string,
    overrides?: {
      myConnectorId?: string;
      angleOffset?: number;
      slideOffset?: number;
      flipped?: boolean;
      jointType?: JointType;
      rejectOnCollision?: boolean;
    },
  ) => void;
  updateParentConnection: (
    instanceId: string,
    patch: Partial<ParentConnection>,
    recordHistory?: boolean,
  ) => void;
  updateRootTransform: (
    instanceId: string,
    patch: { position?: [number, number, number]; quaternion?: [number, number, number, number] },
    recordHistory?: boolean,
  ) => void;
  finalizeRootTransform: (instanceId: string) => void;
  updatePartDriver: (instanceId: string, driver: MotionDriver | null) => void;
  pushHistorySnapshot: () => void;
  updatePartColor: (instanceId: string, color: string) => void;
  deletePart: (instanceId: string) => void;

  // Studio move / place / duplicate / orientation
  startPlacingPart: (partTypeId: string, mode?: 'drag' | 'click') => void;
  startMovingPart: (instanceId: string, mode?: 'drag' | 'click') => void;
  cancelMovingPart: () => void;
  commitMoveToConnector: (
    parentInstanceId: string,
    parentConnectorId: string,
    myConnectorId?: string,
    overrides?: { slideOffset?: number; flipped?: boolean; rejectOnCollision?: boolean },
  ) => void;
  commitMoveToRootPosition: (
    position: [number, number, number],
    quaternionOverride?: [number, number, number, number],
  ) => void;
  duplicateSelectedPart: () => void;
  copySelectedParts: () => void;
  pasteCopiedParts: () => void;
  translateSelectedParts: (
    delta: [number, number, number],
    recordHistory?: boolean,
  ) => void;
  rotateSelectedParts: (
    axis: 'X' | 'Y' | 'Z',
    angleRad: number,
    recordHistory?: boolean,
  ) => void;
  applyDeltaMatrixToSelectedParts: (
    deltaMatrix: THREE.Matrix4,
    baseParts: Record<string, PlacedPart>,
    baseSolvedScene: SolvedScene,
  ) => void;
  finalizeSelectedPartsTransform: () => void;
  rotatePlacement: (deltaRad: number) => void;
  rotatePlacementAxis: (axis: 'X' | 'Y' | 'Z', deltaRad: number) => void;
  slidePlacement: (deltaMm: number) => void;
  cyclePlacementConnector: () => void;
  togglePlacementFlip: () => void;

  // Fusion-style Joint & Context Menu actions
  openContextMenu: (x: number, y: number, instanceId: string) => void;
  closeContextMenu: () => void;
  openJointTool: () => void;
  openJointToolForPart: (instanceId: string) => void;
  editExistingJoint: (instanceId: string) => void;
  detachJoint: (instanceId: string) => void;
  removeSecondaryConstraint: (instanceId: string, index: number) => void;
  selectConnectorForJoint: (ref: ConnectorRef) => void;
  updateJointDraft: (patch: Partial<JointDraft>) => void;
  commitJoint: () => void;
  cancelJoint: () => void;

  // Mate actions
  selectConnectorForMate: (ref: ConnectorRef) => void;
  flipMateSolution: (instanceId: string, constraintIndex?: number) => void;

  // Motion Study actions
  togglePlay: () => void;
  setPlaying: (playing: boolean) => void;
  setMotionTimeSec: (t: number) => void;
  scrubMotionTimeLive: (t: number) => void;
  advanceMotion: (deltaSec: number) => void;
  advanceMotionLive: (deltaSec: number) => void;
  flushLiveMotionToStore: () => void;
  stepMotionDeg: (deltaDeg: number) => void;
  resetMotion: () => void;
  setPlaybackSpeed: (speed: number) => void;
  applyCurrentMotionPose: () => void;
  setDrivenAxisAngle: (instanceId: string, angleDeg: number) => void;
  setMotionStudyMode: (mode: 'driver' | 'timeline') => void;
  setMotionTimelineExpanded: (expanded: boolean) => void;
  setMotionTimelineDurationSec: (sec: number) => void;
  setMotionTimelineLoop: (loop: boolean) => void;
  selectMotionTrack: (trackId: string | null) => void;
  addMotionTimelineTrack: (partial?: Partial<MotionTimelineTrack>) => string | null;
  addSequentialTrackAfter: (
    prevTrackId: string,
    nextInstanceId?: string,
    nextProperty?: MotionTrackProperty,
  ) => string | null;
  updateMotionTimelineTrack: (id: string, patch: Partial<MotionTimelineTrack>) => void;
  removeMotionTimelineTrack: (id: string) => void;
  duplicateMotionTimelineTrack: (id: string) => string | null;
  setMotionLaneEnabled: (
    instanceId: string,
    property: MotionTrackProperty,
    enabled: boolean,
  ) => void;
  clearMotionTimelineTracks: () => void;

  motorControlPanelOpen: boolean;
  motorManualAnglesRad: Record<string, number>;
  mindstormsProgram: MindstormsProgramState;
  setMotorControlPanelOpen: (open: boolean) => void;
  setMotorSpeed: (instanceId: string, speedRpm: number, enabled?: boolean) => void;
  jogMotorAngle: (instanceId: string, deltaDeg: number) => void;
  stopAllMotors: () => void;
  updateMindstormsProgram: (patch: Partial<MindstormsProgramState>) => void;
  setMindstormsPortBinding: (port: MindstormsPort, instanceId: string | null) => void;
  addMindstormsStep: (step?: Partial<MindstormsProgramStep>) => void;
  updateMindstormsStep: (stepId: string, patch: Partial<MindstormsProgramStep>) => void;
  removeMindstormsStep: (stepId: string) => void;
  moveMindstormsStep: (stepId: string, dir: -1 | 1) => void;
  loadMindstormsPreset: (preset: MindstormsPresetId) => void;
  startMindstormsProgram: () => void;
  stopMindstormsProgram: () => void;
  tickMindstormsProgram: (dtSec: number) => void;
  spawnEv3DemoAssembly: () => void;

  undo: () => void;
  redo: () => void;
  exportProjectJson: () => string;
  importProjectJson: (jsonText: string) => void;
}

function cloneParts(parts: Record<string, PlacedPart>): Record<string, PlacedPart> {
  return JSON.parse(JSON.stringify(parts)) as Record<string, PlacedPart>;
}

function pruneSubmodelsForParts(
  submodels: Record<string, SubmodelDefinition>,
  parts: Record<string, PlacedPart>,
  activeSubmodelId: string | null,
): { submodels: Record<string, SubmodelDefinition>; activeSubmodelId: string | null } {
  let changed = false;
  const next: Record<string, SubmodelDefinition> = {};
  for (const [id, sm] of Object.entries(submodels)) {
    const validMembers = sm.memberIds.filter((mid) => Boolean(parts[mid]));
    if (validMembers.length === 0) {
      changed = true;
      continue;
    }
    const nextRoot = parts[sm.rootInstanceId] ? sm.rootInstanceId : validMembers[0];
    if (validMembers.length !== sm.memberIds.length || nextRoot !== sm.rootInstanceId) {
      changed = true;
      next[id] = { ...sm, memberIds: validMembers, rootInstanceId: nextRoot };
    } else {
      next[id] = sm;
    }
  }
  const nextActive =
    activeSubmodelId && next[activeSubmodelId] ? activeSubmodelId : null;
  if (!changed && nextActive === activeSubmodelId) {
    return { submodels, activeSubmodelId };
  }
  return { submodels: next, activeSubmodelId: nextActive };
}

function pickSubmodelRootId(
  memberIds: string[],
  parts: Record<string, PlacedPart>,
): string {
  const memberSet = new Set(memberIds);
  const grounded = memberIds.find((id) => parts[id]?.grounded);
  if (grounded) return grounded;
  const trueRoot = memberIds.find((id) => !parts[id]?.parentConnection);
  if (trueRoot) return trueRoot;
  const boundaryRoot = memberIds.find(
    (id) =>
      parts[id]?.parentConnection &&
      !memberSet.has(parts[id]!.parentConnection!.parentInstanceId),
  );
  return boundaryRoot ?? memberIds[0];
}

/**
 * 移動・再接続された部分木または連結グループ (`movingGroupIds`) と、
 * それ以外の静止側パーツとの間を結んでいた secondaryConstraints を解除する。
 * （例: ピンを別の穴へ移動した際に、元のビームとの古い閉ループ拘束が残ってピン無しジョイントになるのを防ぐ）
 */
function pruneCrossBoundarySecondaryConstraints(
  parts: Record<string, PlacedPart>,
  movingGroupIds: Set<string>,
): void {
  for (const part of Object.values(parts)) {
    if (part.secondaryConstraints.length === 0) continue;
    const ownerInGroup = movingGroupIds.has(part.instanceId);
    part.secondaryConstraints = part.secondaryConstraints.filter((sc) => {
      const targetInGroup = movingGroupIds.has(sc.targetInstanceId);
      return ownerInGroup === targetInGroup;
    });
  }
}

/**
 * プロジェクト読み込み時に、物理的な締結ペアを持たない不正な secondaryConstraints
 * （PIN_HOLE 同士の直接接続など）を除去する。
 */
function sanitizeIncompatibleSecondaryConstraints(
  parts: Record<string, PlacedPart>,
): Record<string, PlacedPart> {
  const nextParts = cloneParts(parts);
  for (const part of Object.values(nextParts)) {
    if (part.secondaryConstraints.length === 0) continue;
    const ownerDef = PARTS_CATALOG[part.partTypeId];
    part.secondaryConstraints = part.secondaryConstraints.filter((sc) => {
      const targetPart = nextParts[sc.targetInstanceId];
      const targetDef = targetPart ? PARTS_CATALOG[targetPart.partTypeId] : undefined;
      const connA = ownerDef?.connectors.find((c) => c.id === sc.myConnectorId);
      const connB = targetDef?.connectors.find((c) => c.id === sc.targetConnectorId);
      return Boolean(connA && connB && areJointConnectorsCompatible(connA.type, connB.type));
    });
  }
  return nextParts;
}

let idCounter = 1;
function createInstanceId(prefix: string): string {
  const id = `${prefix}_${Date.now().toString(36)}_${idCounter}`;
  idCounter += 1;
  return id;
}

const DBG = getColorByCode('DBG').hex;
const LBG = getColorByCode('LBG').hex;
const BLK = getColorByCode('BLK').hex;
const RED = getColorByCode('RED').hex;
const BLU = getColorByCode('BLU').hex;
const YEL = getColorByCode('YEL').hex;
const ORG = getColorByCode('ORG').hex;

function resolveValidColorHex(partTypeId: string, desiredColor: string): string {
  const def = PARTS_CATALOG[partTypeId];
  const valid = getAvailableColorsForPart(def);
  if (valid.some((c) => c.hex.toUpperCase() === desiredColor.toUpperCase())) {
    return desiredColor;
  }
  return getDefaultColorHexForPart(def);
}

function createPresetParts(presetId: PresetId): {
  parts: Record<string, PlacedPart>;
  submodels?: Record<string, SubmodelDefinition>;
  motionTimeline?: PresetMotionTimeline;
  selectedId: string;
  info: string;
} {
  if (presetId === 'cherry_picker_42088') {
    return createSet42088PresetParts();
  }
  if (presetId === 'slider_crank') {
    return {
      selectedId: 'crank_arm',
      info: 'ピストン・クランク機構を読み込みました（ピン締結・干渉ゼロ）。Spaceキーで動作します。',
      parts: {
        base_rail: {
          instanceId: 'base_rail',
          partTypeId: 'slider_rail_11L',
          color: DBG,
          grounded: true,
          parentConnection: null,
          secondaryConstraints: [],
        },
        pin_crank: {
          instanceId: 'pin_crank',
          partTypeId: 'pin_2L',
          color: BLK,
          parentConnection: {
            parentInstanceId: 'base_rail',
            parentConnectorId: 'hole_left',
            myConnectorId: 'pin_a',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        crank_arm: {
          instanceId: 'crank_arm',
          partTypeId: 'beam_3L',
          color: RED,
          parentConnection: {
            parentInstanceId: 'pin_crank',
            parentConnectorId: 'pin_b',
            myConnectorId: 'hole_0',
            jointType: 'revolute',
            angleOffset: (30 * Math.PI) / 180,
            slideOffset: 0,
          },
          secondaryConstraints: [],
          driver: { enabled: true, rpm: 40, direction: 1 },
        },
        pin_rod: {
          instanceId: 'pin_rod',
          partTypeId: 'pin_2L',
          color: BLK,
          parentConnection: {
            parentInstanceId: 'crank_arm',
            parentConnectorId: 'hole_2',
            myConnectorId: 'pin_a',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        conrod: {
          instanceId: 'conrod',
          partTypeId: 'beam_7L',
          color: YEL,
          parentConnection: {
            parentInstanceId: 'pin_rod',
            parentConnectorId: 'pin_b',
            myConnectorId: 'hole_0',
            jointType: 'revolute',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [
            {
              kind: 'slider_mate',
              myConnectorId: 'hole_6',
              targetInstanceId: 'pin_piston',
              targetConnectorId: 'pin_b',
              solutionIndex: 0,
            },
          ],
        },
        piston: {
          instanceId: 'piston',
          partTypeId: 'piston_block',
          color: ORG,
          parentConnection: {
            parentInstanceId: 'base_rail',
            parentConnectorId: 'rail_track',
            myConnectorId: 'carriage',
            jointType: 'slider',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        pin_piston: {
          instanceId: 'pin_piston',
          partTypeId: 'pin_3L',
          color: BLK,
          parentConnection: {
            parentInstanceId: 'piston',
            parentConnectorId: 'pin_hole',
            myConnectorId: 'pin_a',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
      },
    };
  }

  if (presetId === 'motor_drive_demo') {
    const motorDriveParts: Record<string, PlacedPart> = {
      motor_main: {
        instanceId: 'motor_main',
        partTypeId: 'motor_l_pu',
        color: LBG,
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      axle_in: {
        instanceId: 'axle_in',
        partTypeId: 'axle_3L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'motor_main',
          parentConnectorId: 'output_axle',
          myConnectorId: 'axle_0',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 4,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 45, direction: 1 },
      },
      gear_in: {
        instanceId: 'gear_in',
        partTypeId: 'gear_8T',
        color: LBG,
        parentConnection: {
          parentInstanceId: 'axle_in',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      support_beam: {
        instanceId: 'support_beam',
        partTypeId: 'beam_5L',
        color: DBG,
        grounded: true,
        rootTransform: {
          position: [40, 8, 0],
          quaternion: [0.5, 0.5, 0.5, 0.5],
        },
        parentConnection: null,
        secondaryConstraints: [],
      },
      axle_out: {
        instanceId: 'axle_out',
        partTypeId: 'axle_7L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'support_beam',
          parentConnectorId: 'hole_3',
          myConnectorId: 'axle_1',
          jointType: 'revolute',
          angleOffset: Math.PI / 24,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      gear_out: {
        instanceId: 'gear_out',
        partTypeId: 'gear_24T',
        color: YEL,
        parentConnection: {
          parentInstanceId: 'axle_out',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      wheel_out: {
        instanceId: 'wheel_out',
        partTypeId: 'wheel_hub_43',
        color: LBG,
        parentConnection: {
          parentInstanceId: 'axle_out',
          parentConnectorId: 'axle_5',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 4,
        },
        secondaryConstraints: [],
      },
      tire_out: {
        instanceId: 'tire_out',
        partTypeId: 'tire_68_7x34',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'wheel_out',
          parentConnectorId: 'rim',
          myConnectorId: 'bore',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };
    return {
      selectedId: 'motor_main',
      info: 'Lモーター減速タイヤ駆動 (8T → 24T, 出力15 RPM) を読み込みました。Spaceキーまたは「駆動」タブで回転できます。',
      parts: alignMeshingGearPhases(motorDriveParts, PARTS_CATALOG, ['gear_out']),
    };
  }

  if (presetId === 'gear_crank') {
    return {
      selectedId: 'axle_in',
      info: 'ギア駆動クランク機構 (8T → 24T, 十字軸連動・干渉ゼロ) を読み込みました。Spaceキーで動作します。',
      parts: {
        base_frame: {
          instanceId: 'base_frame',
          partTypeId: 'beam_11L',
          color: DBG,
          grounded: true,
          parentConnection: null,
          secondaryConstraints: [],
        },
        axle_in: {
          instanceId: 'axle_in',
          partTypeId: 'axle_4L',
          color: BLK,
          parentConnection: {
            parentInstanceId: 'base_frame',
            parentConnectorId: 'hole_1',
            myConnectorId: 'axle_2',
            jointType: 'revolute',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
          driver: { enabled: true, rpm: 90, direction: 1 },
        },
        gear_in: {
          instanceId: 'gear_in',
          partTypeId: 'gear_8T',
          color: LBG,
          parentConnection: {
            parentInstanceId: 'axle_in',
            parentConnectorId: 'axle_3',
            myConnectorId: 'center',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        axle_out: {
          instanceId: 'axle_out',
          partTypeId: 'axle_4L',
          color: BLK,
          parentConnection: {
            parentInstanceId: 'base_frame',
            parentConnectorId: 'hole_3',
            myConnectorId: 'axle_2',
            jointType: 'revolute',
            angleOffset: Math.PI / 24,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        gear_out: {
          instanceId: 'gear_out',
          partTypeId: 'gear_24T',
          color: YEL,
          parentConnection: {
            parentInstanceId: 'axle_out',
            parentConnectorId: 'axle_3',
            myConnectorId: 'center',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        pin_crank: {
          instanceId: 'pin_crank',
          partTypeId: 'pin_2L',
          color: BLK,
          parentConnection: {
            parentInstanceId: 'gear_out',
            parentConnectorId: 'radial_0',
            myConnectorId: 'pin_a',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        coupler: {
          instanceId: 'coupler',
          partTypeId: 'beam_7L',
          color: RED,
          parentConnection: {
            parentInstanceId: 'pin_crank',
            parentConnectorId: 'pin_b',
            myConnectorId: 'hole_0',
            jointType: 'revolute',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [
            {
              kind: 'revolute_mate',
              myConnectorId: 'hole_6',
              targetInstanceId: 'pin_joint_end',
              targetConnectorId: 'pin_b',
              solutionIndex: 0,
            },
          ],
        },
        pin_rocker: {
          instanceId: 'pin_rocker',
          partTypeId: 'pin_2L',
          color: BLK,
          parentConnection: {
            parentInstanceId: 'base_frame',
            parentConnectorId: 'hole_9',
            myConnectorId: 'pin_a',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        rocker: {
          instanceId: 'rocker',
          partTypeId: 'beam_5L',
          color: BLU,
          parentConnection: {
            parentInstanceId: 'pin_rocker',
            parentConnectorId: 'pin_b',
            myConnectorId: 'hole_0',
            jointType: 'revolute',
            angleOffset: Math.PI / 2,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        pin_joint_end: {
          instanceId: 'pin_joint_end',
          partTypeId: 'pin_2L',
          color: BLK,
          parentConnection: {
            parentInstanceId: 'rocker',
            parentConnectorId: 'hole_4',
            myConnectorId: 'pin_a',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
      },
    };
  }

  if (presetId === 'mate_demo') {
    return {
      selectedId: 'arm_left',
      info: '2点合致デモを読み込みました。「2点合致 (Mate)」モードで赤ビーム先端の穴と青ビーム先端のピンをクリックしてください。',
      parts: {
        base_beam: {
          instanceId: 'base_beam',
          partTypeId: 'beam_9L',
          color: DBG,
          grounded: true,
          parentConnection: null,
          secondaryConstraints: [],
        },
        pin_left: {
          instanceId: 'pin_left',
          partTypeId: 'pin_3L',
          color: BLK,
          parentConnection: {
            parentInstanceId: 'base_beam',
            parentConnectorId: 'hole_0',
            myConnectorId: 'pin_a',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        arm_left: {
          instanceId: 'arm_left',
          partTypeId: 'beam_7L',
          color: RED,
          parentConnection: {
            parentInstanceId: 'pin_left',
            parentConnectorId: 'pin_b',
            myConnectorId: 'hole_0',
            jointType: 'revolute',
            angleOffset: (35 * Math.PI) / 180,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        pin_right: {
          instanceId: 'pin_right',
          partTypeId: 'pin_2L',
          color: BLK,
          parentConnection: {
            parentInstanceId: 'base_beam',
            parentConnectorId: 'hole_6',
            myConnectorId: 'pin_a',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        arm_right: {
          instanceId: 'arm_right',
          partTypeId: 'beam_5L',
          color: BLU,
          parentConnection: {
            parentInstanceId: 'pin_right',
            parentConnectorId: 'pin_b',
            myConnectorId: 'hole_0',
            jointType: 'revolute',
            angleOffset: (65 * Math.PI) / 180,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        pin_mate: {
          instanceId: 'pin_mate',
          partTypeId: 'pin_2L',
          color: BLK,
          parentConnection: {
            parentInstanceId: 'arm_right',
            parentConnectorId: 'hole_4',
            myConnectorId: 'pin_a',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
      },
    };
  }

  // Default: 'crank_rocker'
  return {
    selectedId: 'crank',
    info: 'クランク・ロッカー機構 (4節リンク・ピン締結) を読み込みました。Spaceキーまたは下部の再生ボタンで動作します。',
    parts: {
      base_frame: {
        instanceId: 'base_frame',
        partTypeId: 'beam_11L',
        color: DBG,
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin_crank: {
        instanceId: 'pin_crank',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'base_frame',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      crank: {
        instanceId: 'crank',
        partTypeId: 'beam_3L',
        color: YEL,
        parentConnection: {
          parentInstanceId: 'pin_crank',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: (35 * Math.PI) / 180,
          slideOffset: 0,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 30, direction: 1 },
      },
      pin_coupler: {
        instanceId: 'pin_coupler',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'crank',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      coupler: {
        instanceId: 'coupler',
        partTypeId: 'beam_7L',
        color: RED,
        parentConnection: {
          parentInstanceId: 'pin_coupler',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [
          {
            kind: 'revolute_mate',
            myConnectorId: 'hole_6',
            targetInstanceId: 'pin_joint_end',
            targetConnectorId: 'pin_b',
            solutionIndex: 0,
          },
        ],
      },
      pin_rocker: {
        instanceId: 'pin_rocker',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'base_frame',
          parentConnectorId: 'hole_8',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      rocker: {
        instanceId: 'rocker',
        partTypeId: 'beam_5L',
        color: BLU,
        parentConnection: {
          parentInstanceId: 'pin_rocker',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: Math.PI / 2,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_joint_end: {
        instanceId: 'pin_joint_end',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'rocker',
          parentConnectorId: 'hole_4',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    },
  };
}

export function collectSubtreeIds(
  parts: Record<string, PlacedPart>,
  rootId: string,
): Set<string> {
  const toDelete = new Set<string>([rootId]);
  let added = true;
  while (added) {
    added = false;
    for (const part of Object.values(parts)) {
      if (
        !toDelete.has(part.instanceId) &&
        part.parentConnection &&
        toDelete.has(part.parentConnection.parentInstanceId)
      ) {
        toDelete.add(part.instanceId);
        added = true;
      }
    }
  }
  return toDelete;
}

export function collectOccupiedConnectorKeys(
  parts: Record<string, PlacedPart>,
  movingIds?: Set<string>,
): Set<string> {
  const occupied = new Set<string>();
  for (const p of Object.values(parts)) {
    if (p.parentConnection) {
      const childMoving = movingIds?.has(p.instanceId) ?? false;
      const parentMoving = movingIds?.has(p.parentConnection.parentInstanceId) ?? false;
      if (!childMoving) {
        occupied.add(`${p.instanceId}::${p.parentConnection.myConnectorId}`);
      }
      if (childMoving === parentMoving) {
        occupied.add(
          `${p.parentConnection.parentInstanceId}::${p.parentConnection.parentConnectorId}`,
        );
      }
    }
    for (const sc of p.secondaryConstraints) {
      const ownerMoving = movingIds?.has(p.instanceId) ?? false;
      const targetMoving = movingIds?.has(sc.targetInstanceId) ?? false;
      if (ownerMoving === targetMoving) {
        occupied.add(`${p.instanceId}::${sc.myConnectorId}`);
        occupied.add(`${sc.targetInstanceId}::${sc.targetConnectorId}`);
      }
    }
  }
  return occupied;
}

function isExactMatingPair(a: ConnectorDef['type'], b: ConnectorDef['type']): boolean {
  const pair = [a, b].sort().join('+');
  return (
    pair === 'PIN+PIN_HOLE' ||
    pair === 'AXLE+AXLE_HOLE' ||
    pair === 'ANTI_STUD+STUD' ||
    pair === 'TIRE_BORE+WHEEL_RIM' ||
    pair === 'SLIDER_CARRIAGE+SLIDER_RAIL'
  );
}

export function pickCompatibleConnector(
  childConnectors: ConnectorDef[],
  parentConnType: ConnectorDef['type'],
  connectorIndex: number,
  occupiedConnectorIds?: Set<string>,
): ConnectorDef | undefined {
  const allCompatible = childConnectors.filter((c) =>
    areConnectorsCompatible(parentConnType, c.type),
  );
  if (allCompatible.length === 0) return undefined;
  const freeCompatible = occupiedConnectorIds
    ? allCompatible.filter((c) => !occupiedConnectorIds.has(c.id))
    : allCompatible;
  const freeExact = freeCompatible.filter((c) => isExactMatingPair(parentConnType, c.type));
  const allExact = allCompatible.filter((c) => isExactMatingPair(parentConnType, c.type));
  const pool =
    freeExact.length > 0
      ? freeExact
      : freeCompatible.length > 0
        ? freeCompatible
        : allExact.length > 0
          ? allExact
          : allCompatible;
  const idx = ((connectorIndex % pool.length) + pool.length) % pool.length;
  return pool[idx];
}

function inferDefaultJointType(
  conn1Type: ConnectorDef['type'],
  conn2Type: ConnectorDef['type'],
  _childCategory?: PlacedPart['partTypeId'] extends string ? string : never,
  _conn1LengthMm?: number,
  _conn2LengthMm?: number,
  isMotorOutput = false,
  part1Def?: PartDefinition,
  part2Def?: PartDefinition,
): JointType {
  if (isMotorOutput) return 'revolute';
  if (conn1Type === 'SLIDER_CARRIAGE' || conn2Type === 'SLIDER_RAIL') return 'slider';
  if (
    (conn1Type === 'AXLE' && conn2Type === 'AXLE_HOLE') ||
    (conn1Type === 'AXLE_HOLE' && conn2Type === 'AXLE')
  ) {
    if (
      part1Def?.geometrySpec?.kind === 'worm_gear' ||
      part2Def?.geometrySpec?.kind === 'worm_gear'
    ) {
      return 'slider';
    }
    return 'rigid';
  }
  if (
    (conn1Type === 'STUD' && conn2Type === 'ANTI_STUD') ||
    (conn1Type === 'ANTI_STUD' && conn2Type === 'STUD')
  ) {
    return 'rigid';
  }
  if (
    (conn1Type === 'TIRE_BORE' && conn2Type === 'WHEEL_RIM') ||
    (conn1Type === 'WHEEL_RIM' && conn2Type === 'TIRE_BORE')
  ) {
    return 'rigid';
  }
  if (conn1Type === 'AXLE' || conn2Type === 'AXLE') {
    return 'cylindrical';
  }
  if (
    (conn1Type === 'PIN' && conn2Type === 'PIN_HOLE') ||
    (conn1Type === 'PIN_HOLE' && conn2Type === 'PIN')
  ) {
    return 'revolute';
  }
  return 'revolute';
}

function pruneDetachedFastenerSecondaryConstraints(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  solvedScene: SolvedScene,
): number {
  let removed = 0;
  const tmpAxis = new THREE.Vector3();
  const tmpOrigin = new THREE.Vector3();
  const tmpHoleLocal = new THREE.Vector3();
  const tmpRel = new THREE.Vector3();
  const tmpRad = new THREE.Vector3();
  for (const p of Object.values(parts)) {
    if (p.secondaryConstraints.length === 0) continue;
    const myDef = catalog[p.partTypeId];
    if (!myDef) continue;
    p.secondaryConstraints = p.secondaryConstraints.filter((sc) => {
      const targetPart = parts[sc.targetInstanceId];
      const targetDef = targetPart ? catalog[targetPart.partTypeId] : undefined;
      if (!targetPart || !targetDef) {
        removed += 1;
        return false;
      }
      const myConn = myDef.connectors.find((c) => c.id === sc.myConnectorId);
      const tConn = targetDef.connectors.find((c) => c.id === sc.targetConnectorId);
      if (!myConn || !tConn) {
        removed += 1;
        return false;
      }
      const isFastenerHole =
        ((myConn.type === 'PIN' || myConn.type === 'AXLE') &&
          (tConn.type === 'PIN_HOLE' || tConn.type === 'AXLE_HOLE')) ||
        ((tConn.type === 'PIN' || tConn.type === 'AXLE') &&
          (myConn.type === 'PIN_HOLE' || myConn.type === 'AXLE_HOLE'));
      if (!isFastenerHole) return true;

      const fastenerIsMe = myConn.type === 'PIN' || myConn.type === 'AXLE';
      const fPart = fastenerIsMe ? p : targetPart;
      const fDef = fastenerIsMe ? myDef : targetDef;
      const fConn = fastenerIsMe ? myConn : tConn;
      const hPart = fastenerIsMe ? targetPart : p;
      const hDef = fastenerIsMe ? targetDef : myDef;
      const hConn = fastenerIsMe ? tConn : myConn;
      const fSolved = solvedScene[fPart.instanceId];
      const hSolved = solvedScene[hPart.instanceId]?.connectors[hConn.id];
      if (!fSolved || !hSolved) return true;

      const fInv = fSolved.worldMatrix.clone().invert();
      tmpHoleLocal.set(...hSolved.worldPosition).applyMatrix4(fInv);
      tmpAxis.set(...fConn.localDirection).normalize();
      tmpOrigin.set(...fConn.localPosition);
      tmpRel.subVectors(tmpHoleLocal, tmpOrigin);
      const sAlong = tmpRel.dot(tmpAxis);
      tmpRad.copy(tmpRel).addScaledVector(tmpAxis, -sAlong);
      if (tmpRad.length() > 4.0) {
        removed += 1;
        return false;
      }
      if (sc.kind === 'slider_mate') {
        const sHole = tmpHoleLocal.dot(tmpAxis);
        const halfLen = (fDef.lengthStuds * 8.0) / 2;
        const holeHalf = isHalfThicknessPart(hDef) ? 1.9 : 3.8;
        if (sHole + holeHalf < -halfLen - 0.5 || sHole - holeHalf > halfLen + 0.5) {
          removed += 1;
          return false;
        }
      }
      return true;
    });
  }
  return removed;
}

export function hasGroundedInComponent(
  parts: Record<string, PlacedPart>,
  instanceId: string,
  solvedScene?: SolvedScene,
): boolean {
  const { partNodes, joints } = buildAssemblyGraph(parts, PARTS_CATALOG, solvedScene);
  const group = getConnectedGroup(instanceId, partNodes, joints, false);
  return hasGroundedInGroup(group, partNodes);
}

/**
 * Studio移動ツールで movingId を移動する際の対象パーツID集合を返す。
 * 固定パーツに繋がったグループ内の非固定子パーツを掴んだ場合はその部分木だけを切り離して移動し、
 * 非固定グループを掴んだ場合は親・子を含む連結グループ全体を剛体移動する。
 */
export function expandGroupWithSubmodels(
  baseGroupIds: Set<string>,
  parts: Record<string, PlacedPart>,
  submodels: Record<string, SubmodelDefinition>,
  activeSubmodelId: string | null,
  excludeIds?: Set<string>,
): Set<string> {
  const expanded = new Set<string>(baseGroupIds);
  if (activeSubmodelId !== null) return expanded;
  const smList = Object.values(submodels);
  if (smList.length === 0) return expanded;

  let changed = true;
  while (changed) {
    changed = false;
    for (const sm of smList) {
      const validMembers = sm.memberIds.filter((id) => Boolean(parts[id]));
      if (validMembers.length === 0) continue;
      const intersects = validMembers.some((id) => expanded.has(id));
      if (!intersects) continue;
      const blocked = validMembers.some(
        (id) => Boolean(parts[id]?.grounded) || Boolean(excludeIds?.has(id)),
      );
      if (blocked) continue;
      for (const id of validMembers) {
        if (!expanded.has(id)) {
          expanded.add(id);
          changed = true;
        }
      }
    }
  }
  return expanded;
}

export function getMovingGroupIdsForMoveTool(
  parts: Record<string, PlacedPart>,
  movingId: string,
  solvedScene?: SolvedScene,
  submodels?: Record<string, SubmodelDefinition>,
  activeSubmodelId: string | null = null,
): { movingGroupIds: Set<string>; detachesFromGrounded: boolean } {
  const { groupIds, isGroundedGroup } = getMovableGroupForDrag(
    movingId,
    parts,
    PARTS_CATALOG,
    solvedScene,
  );
  if (isGroundedGroup && !parts[movingId]?.grounded) {
    const baseSub = collectSubtreeIds(parts, movingId);
    const expanded = submodels
      ? expandGroupWithSubmodels(baseSub, parts, submodels, activeSubmodelId)
      : baseSub;
    return {
      movingGroupIds: expanded,
      detachesFromGrounded: true,
    };
  }
  const expanded = submodels
    ? expandGroupWithSubmodels(groupIds, parts, submodels, activeSubmodelId)
    : groupIds;
  return {
    movingGroupIds: expanded,
    detachesFromGrounded: false,
  };
}

function ensureAtLeastOneGrounded(
  parts: Record<string, PlacedPart>,
): Record<string, PlacedPart> {
  const values = Object.values(parts);
  if (values.length === 0) return parts;
  if (values.some((p) => p.grounded)) return parts;
  const candidate = values.find((p) => !p.parentConnection) ?? values[0];
  return {
    ...parts,
    [candidate.instanceId]: {
      ...candidate,
      grounded: true,
    },
  };
}

function computeWithState(
  parts: Record<string, PlacedPart>,
  timeSec = 0,
  lockedInstanceIds?: Set<string>,
  gravityEnabled = false,
): AssemblyComputeResult {
  const res = computeAssembly(parts, PARTS_CATALOG, {
    timeSec,
    seedBranches: true,
    ...(lockedInstanceIds ? { lockedInstanceIds } : {}),
  });
  return gravityEnabled
    ? applySimpleGravityPass(parts, PARTS_CATALOG, res, {
        floorY: STUDIO_FLOOR_Y,
        lockedInstanceIds,
      })
    : res;
}

function computeMotionFrameForState(
  state: Pick<CadState, 'parts' | 'motionStudyMode' | 'motionTimelineTracks'> & {
    gravityEnabled?: boolean;
  },
  timeSec: number,
  prevResult?: AssemblyComputeResult | null,
): AssemblyComputeResult {
  let result: AssemblyComputeResult;
  let gravityLockedIds: Set<string> | undefined;
  if (state.motionStudyMode === 'timeline') {
    const drivenIds = getDrivenInstanceIdSet(state.parts, PARTS_CATALOG);
    const drivenTracks = state.motionTimelineTracks.filter((t) => drivenIds.has(t.instanceId));
    gravityLockedIds = new Set(drivenTracks.filter((t) => t.enabled !== false).map((t) => t.instanceId));
    result = computeTimelineAssembly(
      state.parts,
      drivenTracks,
      timeSec,
      PARTS_CATALOG,
      { prevResult: prevResult ?? null },
    );
  } else if (prevResult && timeSec > 0) {
    const skipWarmIds = new Set<string>();
    for (const [id, p] of Object.entries(state.parts)) {
      const def = PARTS_CATALOG[p.partTypeId];
      const hasGear = Boolean(def?.connectors.some((c) => c.type === 'GEAR'));
      if (p.driver?.enabled || hasGear) {
        skipWarmIds.add(id);
        const driveTarget = resolveCoaxialDriveTarget(
          id,
          state.parts,
          PARTS_CATALOG,
          prevResult.solvedScene,
        );
        if (driveTarget) skipWarmIds.add(driveTarget);
      }
    }
    const warmOverrides: Record<string, { angleOffset?: number; slideOffset?: number }> = {};
    for (const [id, p] of Object.entries(state.parts)) {
      if (!p.parentConnection || skipWarmIds.has(id)) continue;
      warmOverrides[id] = {
        angleOffset: prevResult.activeAnglesRad[id] ?? p.parentConnection.angleOffset,
        slideOffset: prevResult.activeSlidesMm[id] ?? p.parentConnection.slideOffset,
      };
    }
    const warmRes = computeAssembly(state.parts, PARTS_CATALOG, {
      timeSec,
      seedBranches: false,
      initialStateOverrides: warmOverrides,
      maxIterations: 15,
    });
    result =
      warmRes.residualErrorMm <= 0.05
        ? warmRes
        : computeAssembly(state.parts, PARTS_CATALOG, {
            timeSec,
            seedBranches: true,
          });
  } else {
    result = computeAssembly(state.parts, PARTS_CATALOG, {
      timeSec,
      seedBranches: true,
    });
  }
  if (state.gravityEnabled) {
    return applySimpleGravityPass(state.parts, PARTS_CATALOG, result, {
      floorY: STUDIO_FLOOR_Y,
      lockedInstanceIds: gravityLockedIds,
    });
  }
  return result;
}

const TRACK_PALETTE = [
  '#dc2626',
  '#2563eb',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#0891b2',
  '#db2777',
  '#4f46e5',
];

function pickTrackColor(
  tracks: MotionTimelineTrack[],
  instanceId: string,
  property: MotionTrackProperty,
): string {
  const sameLane = tracks.find((t) => t.instanceId === instanceId && t.property === property);
  if (sameLane?.color) return sameLane.color;
  const usedLanes = new Set(tracks.map((t) => `${t.instanceId}:${t.property}`));
  return TRACK_PALETTE[usedLanes.size % TRACK_PALETTE.length];
}

const initialPreset = createPresetParts('crank_rocker');
const initialComputed = computeWithState(initialPreset.parts, 0);

export const useCadStore = create<CadState>((set, get) => ({
  parts: initialPreset.parts,
  selectedInstanceId: initialPreset.selectedId,
  selectedInstanceIds: initialPreset.selectedId ? [initialPreset.selectedId] : [],
  toolMode: 'select',
  activePartTypeId: 'beam_5L',
  activeColor: DBG,
  activePresetId: 'crank_rocker',
  mateFirstSelection: null,
  statusMessage: { type: 'info', text: initialPreset.info },
  past: [],
  future: [],

  isPlaying: false,
  motionTimeSec: 0,
  playbackSpeed: 1.0,
  motionStudyMode: 'driver',
  motionTimelineTracks: [],
  motionTimelineDurationSec: 6,
  motionTimelineLoop: true,
  motionTimelineExpanded: false,
  selectedMotionTrackId: null,
  interferenceEnabled: true,
  gravityEnabled: false,
  showEdges: true,
  showFloor: true,
  autoPinJoinEnabled: true,
  showTransformGizmo: false,
  showJointOrigins: false,
  cameraPreset: { preset: 'iso', seq: 0 },
  isDirty: false,
  computeVersion: 1,
  computedAssembly: initialComputed,
  dragTarget: null,
  groupDrag: null,
  jointDraft: { ...INITIAL_JOINT_DRAFT },
  contextMenu: null,

  movingInstanceId: null,
  moveMode: null,
  placeMode: null,
  placeConnectorIndex: 0,
  placeAngleOffset: 0,
  placeSlideOffset: 0,
  placeFlipped: false,
  placeOrientationQuat: [0, 0, 0, 1],
  multiGizmoMode: 'translate',
  clipboard: null,
  submodels: {},
  activeSubmodelId: null,
  leftPanelOpen: true,
  rightPanelOpen: true,
  motionBarOpen: true,
  renderModalOpen: false,
  partBuilderModalOpen: false,
  catalogVersion: 0,
  partReplaceRequestSeq: 0,
  motorControlPanelOpen: false,
  motorManualAnglesRad: {},
  mindstormsProgram: createInitialMindstormsProgram(),

  setMotorControlPanelOpen: (open) => set({ motorControlPanelOpen: open }),
  setMotorSpeed: (instanceId, speedRpm, enabled) => {
    set((prev) => {
      const target = prev.parts[instanceId];
      if (!target) return prev;
      const absRpm = Math.abs(speedRpm);
      const isEnabled = enabled ?? absRpm > 0;
      const direction: 1 | -1 = speedRpm < 0 ? -1 : 1;
      const nextDriver: MotionDriver = {
        enabled: isEnabled && absRpm > 0,
        rpm: Math.max(0, Math.min(180, absRpm || (target.driver?.rpm ?? 45))),
        direction: speedRpm === 0 ? (target.driver?.direction ?? 1) : direction,
        mode: target.driver?.mode ?? 'continuous',
        ...(target.driver?.minDeg !== undefined ? { minDeg: target.driver.minDeg } : {}),
        ...(target.driver?.maxDeg !== undefined ? { maxDeg: target.driver.maxDeg } : {}),
      };
      const nextParts: Record<string, PlacedPart> = {
        ...prev.parts,
        [instanceId]: { ...target, driver: nextDriver },
      };
      const anyActive = Object.values(nextParts).some((p) => p.driver?.enabled);
      const computed = computeWithState(nextParts, prev.motionTimeSec);
      return {
        parts: nextParts,
        isPlaying: isEnabled && absRpm > 0 ? true : anyActive ? prev.isPlaying : false,
        computedAssembly: computed,
        computeVersion: prev.computeVersion + 1,
      };
    });
  },
  jogMotorAngle: (instanceId, deltaDeg) => {
    const state = get();
    const motorPart = state.parts[instanceId];
    if (!motorPart) return;
    const def = PARTS_CATALOG[motorPart.partTypeId];
    const deltaRad = (deltaDeg * Math.PI) / 180;
    // Check if an axle is plugged into motorOutput; if so rotate it directly (driving connected gears!)
    const outputChild = Object.values(state.parts).find((c) => {
      if (c.parentConnection?.parentInstanceId !== instanceId) return false;
      const pConn = def?.connectors.find((cn) => cn.id === c.parentConnection!.parentConnectorId);
      return Boolean(pConn?.motorOutput);
    });
    if (outputChild?.parentConnection) {
      state.updateParentConnection(
        outputChild.instanceId,
        { angleOffset: outputChild.parentConnection.angleOffset + deltaRad },
        true,
      );
    }
    set((prev) => ({
      motorManualAnglesRad: {
        ...prev.motorManualAnglesRad,
        [instanceId]: (prev.motorManualAnglesRad[instanceId] ?? 0) + deltaRad,
      },
    }));
  },
  stopAllMotors: () => {
    set((prev) => {
      const effectiveTimeSec =
        liveMotionBridge.active && liveMotionBridge.sourcePartsRef === prev.parts
          ? liveMotionBridge.timeSec
          : prev.motionTimeSec;
      clearLiveMotionFrame();
      const nextParts = cloneParts(prev.parts);
      for (const p of Object.values(nextParts)) {
        if (p.driver?.enabled) {
          p.driver = { ...p.driver, enabled: false };
        }
      }
      return {
        parts: nextParts,
        isPlaying: false,
        motionTimeSec: effectiveTimeSec,
        mindstormsProgram: { ...prev.mindstormsProgram, running: false, displayText: 'STOPPED' },
        computedAssembly: computeWithState(nextParts, effectiveTimeSec),
        computeVersion: prev.computeVersion + 1,
      };
    });
  },
  updateMindstormsProgram: (patch) =>
    set((prev) => ({ mindstormsProgram: { ...prev.mindstormsProgram, ...patch } })),
  setMindstormsPortBinding: (port, instanceId) =>
    set((prev) => ({
      mindstormsProgram: {
        ...prev.mindstormsProgram,
        portBindings: { ...prev.mindstormsProgram.portBindings, [port]: instanceId },
      },
    })),
  addMindstormsStep: (step) =>
    set((prev) => ({
      mindstormsProgram: {
        ...prev.mindstormsProgram,
        steps: [
          ...prev.mindstormsProgram.steps,
          {
            id: nextMindstormsStepId(),
            kind: step?.kind ?? 'motor_run',
            port: step?.port ?? 'A',
            speedRpm: step?.speedRpm ?? 60,
            durationSec: step?.durationSec ?? 1.0,
            targetDeg: step?.targetDeg ?? 90,
            message: step?.message ?? 'HELLO',
          },
        ],
      },
    })),
  updateMindstormsStep: (stepId, patch) =>
    set((prev) => ({
      mindstormsProgram: {
        ...prev.mindstormsProgram,
        steps: prev.mindstormsProgram.steps.map((st) =>
          st.id === stepId ? { ...st, ...patch } : st,
        ),
      },
    })),
  removeMindstormsStep: (stepId) =>
    set((prev) => ({
      mindstormsProgram: {
        ...prev.mindstormsProgram,
        steps: prev.mindstormsProgram.steps.filter((st) => st.id !== stepId),
        activeStepIndex: 0,
      },
    })),
  moveMindstormsStep: (stepId, dir) =>
    set((prev) => {
      const arr = [...prev.mindstormsProgram.steps];
      const idx = arr.findIndex((st) => st.id === stepId);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= arr.length) return prev;
      [arr[idx], arr[nextIdx]] = [arr[nextIdx], arr[idx]];
      return { mindstormsProgram: { ...prev.mindstormsProgram, steps: arr } };
    }),
  loadMindstormsPreset: (preset) =>
    set((prev) => ({
      mindstormsProgram: {
        ...prev.mindstormsProgram,
        running: false,
        steps: createMindstormsPresetSteps(preset),
        activeStepIndex: 0,
        stepElapsedSec: 0,
        displayText: 'READY',
      },
    })),
  startMindstormsProgram: () =>
    set((prev) => {
      const nextBindings = { ...prev.mindstormsProgram.portBindings };
      // Auto-bind unbound ports to available motors in scene order
      const motorIds = Object.values(prev.parts)
        .filter((p) => PARTS_CATALOG[p.partTypeId]?.connectors.some((c) => c.motorOutput))
        .map((p) => p.instanceId);
      const ports: MindstormsPort[] = ['A', 'B', 'C', 'D'];
      let cursor = 0;
      for (const port of ports) {
        if (!nextBindings[port] || !prev.parts[nextBindings[port]!]) {
          nextBindings[port] = null;
          while (cursor < motorIds.length && Object.values(nextBindings).includes(motorIds[cursor])) {
            cursor += 1;
          }
          if (cursor < motorIds.length) {
            nextBindings[port] = motorIds[cursor++];
          }
        }
      }
      return {
        isPlaying: true,
        mindstormsProgram: {
          ...prev.mindstormsProgram,
          portBindings: nextBindings,
          running: true,
          activeStepIndex: 0,
          stepElapsedSec: 0,
          displayText: 'RUNNING',
        },
        statusMessage: {
          type: 'success',
          text: 'マインドストーム プログラムを実行中...',
        },
      };
    }),
  stopMindstormsProgram: () => {
    get().stopAllMotors();
  },
  tickMindstormsProgram: (dtSec) => {
    const prev = get();
    if (!prev.mindstormsProgram.running) return;
    const { nextState, portCommands } = stepMindstormsProgram(prev.mindstormsProgram, dtSec);
    const cmdEntries = Object.entries(portCommands) as [
      MindstormsPort,
      { enabled: boolean; speedRpm: number },
    ][];
    if (cmdEntries.length === 0) {
      set({ mindstormsProgram: nextState });
      return;
    }
    let changed = false;
    const nextParts = cloneParts(prev.parts);
    for (const [port, cmd] of cmdEntries) {
      const mId = nextState.portBindings[port];
      if (!mId || !nextParts[mId]) continue;
      changed = true;
      nextParts[mId].driver = {
        enabled: cmd.enabled && cmd.speedRpm !== 0,
        rpm: Math.max(0, Math.min(180, Math.abs(cmd.speedRpm))),
        direction: cmd.speedRpm < 0 ? -1 : 1,
        mode: 'continuous',
      };
    }
    const effectiveTimeSec =
      liveMotionBridge.active && liveMotionBridge.sourcePartsRef === prev.parts
        ? liveMotionBridge.timeSec
        : prev.motionTimeSec;
    if (changed) {
      clearLiveMotionFrame();
    }
    set({
      mindstormsProgram: nextState,
      ...(changed
        ? {
            parts: nextParts,
            motionTimeSec: effectiveTimeSec,
            computedAssembly: computeWithState(nextParts, effectiveTimeSec),
            computeVersion: prev.computeVersion + 1,
          }
        : {}),
    });
  },
  spawnEv3DemoAssembly: () => {
    get().pushHistorySnapshot();
    const ev3Id = createInstanceId('electronics');
    const motorAId = createInstanceId('electronics');
    const motorBId = createInstanceId('electronics');
    const axleAId = createInstanceId('axle');
    const gearAId = createInstanceId('gear');
    const gearBId = createInstanceId('gear');
    const sensorId = createInstanceId('electronics');

    const nextParts: Record<string, PlacedPart> = {
      ...get().parts,
      [ev3Id]: {
        instanceId: ev3Id,
        partTypeId: 'mindstorms_ev3_brick',
        color: '#F4F4F4',
        grounded: true,
        rootTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
      [motorAId]: {
        instanceId: motorAId,
        partTypeId: 'motor_ev3_large',
        color: '#F4F4F4',
        grounded: true,
        rootTransform: { position: [72, -16, 0], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
        driver: { enabled: false, rpm: 60, direction: 1, mode: 'continuous' },
      },
      [axleAId]: {
        instanceId: axleAId,
        partTypeId: 'axle_5L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: motorAId,
          parentConnectorId: 'output_axle',
          myConnectorId: 'axle_2',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
          axleSlideMode: 'snapped',
        },
        secondaryConstraints: [],
      },
      [gearAId]: {
        instanceId: gearAId,
        partTypeId: 'gear_16T',
        color: '#A0A5A9',
        parentConnection: {
          parentInstanceId: axleAId,
          parentConnectorId: 'axle_4',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
          axleSlideMode: 'snapped',
        },
        secondaryConstraints: [],
      },
      [gearBId]: {
        instanceId: gearBId,
        partTypeId: 'gear_16T',
        color: '#6C6E68',
        grounded: true,
        rootTransform: { position: [108, -16, 16], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
      [motorBId]: {
        instanceId: motorBId,
        partTypeId: 'motor_ev3_medium',
        color: '#F4F4F4',
        grounded: true,
        rootTransform: { position: [-78, -20, 0], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
        driver: { enabled: false, rpm: 75, direction: 1, mode: 'continuous' },
      },
      [sensorId]: {
        instanceId: sensorId,
        partTypeId: 'ev3_ultrasonic_sensor',
        color: '#F4F4F4',
        grounded: true,
        rootTransform: { position: [0, 68, 8], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
    };
    const aligned = alignMeshingGearPhases(nextParts, PARTS_CATALOG, [gearAId, gearBId]);
    const computed = computeWithState(aligned, 0);
    set((prev) => ({
      parts: aligned,
      selectedInstanceId: ev3Id,
      selectedInstanceIds: [ev3Id],
      motorControlPanelOpen: true,
      mindstormsProgram: {
        ...prev.mindstormsProgram,
        portBindings: { A: motorAId, B: motorBId, C: null, D: null },
        displayText: 'EV3 READY',
      },
      computedAssembly: computed,
      computeVersion: prev.computeVersion + 1,
      statusMessage: {
        type: 'success',
        text: 'EV3デモセットを配置しました（ポートA: ラージモーター / ポートB: ミディアムモーター）。',
      },
    }));
  },

  toggleLeftPanel: () => set((s) => ({ leftPanelOpen: !s.leftPanelOpen })),
  toggleRightPanel: () => set((s) => ({ rightPanelOpen: !s.rightPanelOpen })),
  toggleMotionBar: () => set((s) => ({ motionBarOpen: !s.motionBarOpen })),
  setRenderModalOpen: (open) => {
    if (open) {
      get().flushLiveMotionToStore();
    }
    set({ renderModalOpen: open });
  },
  setPartBuilderModalOpen: (open) => set({ partBuilderModalOpen: open }),
  bumpCatalogVersion: () => set((s) => ({ catalogVersion: s.catalogVersion + 1 })),
  setStatus: (type, text) => set({ statusMessage: { type, text } }),
  requestOpenPartReplace: (instanceId) =>
    set((s) => ({
      selectedInstanceId: instanceId,
      selectedInstanceIds: [instanceId],
      rightPanelOpen: true,
      contextMenu: null,
      partReplaceRequestSeq: s.partReplaceRequestSeq + 1,
    })),
  setMultiGizmoMode: (mode) => set({ multiGizmoMode: mode }),

  setToolMode: (mode) => {
    if (mode === 'joint') {
      get().openJointTool();
      return;
    }
    set({
      toolMode: mode,
      placeMode: mode === 'place' ? 'click' : null,
      mateFirstSelection: null,
      movingInstanceId: null,
      moveMode: null,
      groupDrag: null,
      contextMenu: null,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      placeConnectorIndex: 0,
      placeAngleOffset: 0,
      placeSlideOffset: 0,
      placeFlipped: false,
      statusMessage:
        mode === 'place'
          ? {
              type: 'info',
              text: '配置モード (Studio操作): 左クリックで連続配置 / 右クリック・Escで終了 / ←→回転 / Tab穴切替',
            }
          : mode === 'mate'
            ? { type: 'info', text: '2点合致モード: 1つ目の穴をクリックしてください。' }
            : null,
    });
  },

  setActivePartTypeId: (partTypeId) =>
    set((s) => ({
      activePartTypeId: partTypeId,
      activeColor: resolveValidColorHex(partTypeId, s.activeColor),
      placeConnectorIndex: 0,
      placeAngleOffset: 0,
      placeSlideOffset: 0,
      placeFlipped: false,
    })),

  setActiveColor: (color) =>
    set((s) => ({
      activeColor: resolveValidColorHex(s.activePartTypeId, color),
    })),

  selectPart: (instanceId) =>
    set({
      selectedInstanceId: instanceId,
      selectedInstanceIds: instanceId ? [instanceId] : [],
    }),

  setSelectedParts: (instanceIds) => {
    const state = get();
    const unique = Array.from(new Set(instanceIds)).filter((id) => Boolean(state.parts[id]));
    set({
      selectedInstanceIds: unique,
      selectedInstanceId: unique.length > 0 ? unique[unique.length - 1] : null,
    });
  },

  togglePartSelection: (instanceId) => {
    const state = get();
    if (!state.parts[instanceId]) return;
    const exists = state.selectedInstanceIds.includes(instanceId);
    const nextIds = exists
      ? state.selectedInstanceIds.filter((id) => id !== instanceId)
      : [...state.selectedInstanceIds, instanceId];
    set({
      selectedInstanceIds: nextIds,
      selectedInstanceId: nextIds.length > 0 ? nextIds[nextIds.length - 1] : null,
    });
  },

  deleteSelectedParts: () => {
    const state = get();
    const seeds =
      state.selectedInstanceIds.length > 0
        ? state.selectedInstanceIds
        : state.selectedInstanceId
          ? [state.selectedInstanceId]
          : [];
    const validSeeds = seeds.filter((id) => Boolean(state.parts[id]));
    if (validSeeds.length === 0) return;

    state.pushHistorySnapshot();
    const toDelete = new Set<string>();
    for (const seed of validSeeds) {
      for (const id of collectSubtreeIds(state.parts, seed)) {
        toDelete.add(id);
      }
    }

    const nextParts: Record<string, PlacedPart> = {};
    for (const [id, part] of Object.entries(state.parts)) {
      if (toDelete.has(id)) continue;
      nextParts[id] = {
        ...part,
        secondaryConstraints: part.secondaryConstraints.filter(
          (sc) => !toDelete.has(sc.targetInstanceId),
        ),
      };
    }

    const finalParts = ensureAtLeastOneGrounded(nextParts);
    const computed = computeWithState(finalParts, 0);
    set((prev) => {
      const pruned = pruneSubmodelsForParts(prev.submodels, finalParts, prev.activeSubmodelId);
      const prunedTracks = prev.motionTimelineTracks.filter((t) => Boolean(finalParts[t.instanceId]));
      const nextSelectedTrackId =
        prev.selectedMotionTrackId && prunedTracks.some((t) => t.id === prev.selectedMotionTrackId)
          ? prev.selectedMotionTrackId
          : null;
      return {
        parts: finalParts,
        submodels: pruned.submodels,
        activeSubmodelId: pruned.activeSubmodelId,
        motionTimelineTracks: prunedTracks,
        selectedMotionTrackId: nextSelectedTrackId,
        selectedInstanceId: null,
        selectedInstanceIds: [],
        contextMenu: null,
        isPlaying: false,
        motionTimeSec: 0,
        dragTarget: null,
        groupDrag: null,
        isDirty: false,
        computeVersion: prev.computeVersion + 1,
        computedAssembly: computed,
        movingInstanceId:
          state.movingInstanceId && toDelete.has(state.movingInstanceId)
            ? null
            : state.movingInstanceId,
        moveMode:
          state.movingInstanceId && toDelete.has(state.movingInstanceId)
            ? null
            : state.moveMode,
        mateFirstSelection:
          state.mateFirstSelection && toDelete.has(state.mateFirstSelection.instanceId)
            ? null
            : state.mateFirstSelection,
        statusMessage: {
          type: 'info',
          text: `${toDelete.size} 個のパーツを一括削除しました。`,
        },
      };
    });
  },

  updateSelectedPartsColor: (color) => {
    const state = get();
    const targets =
      state.selectedInstanceIds.length > 0
        ? state.selectedInstanceIds
        : state.selectedInstanceId
          ? [state.selectedInstanceId]
          : [];
    if (targets.length === 0) return;

    state.pushHistorySnapshot();
    set((prev) => {
      const nextParts = { ...prev.parts };
      let changed = 0;
      for (const id of targets) {
        const p = nextParts[id];
        if (!p) continue;
        const def = PARTS_CATALOG[p.partTypeId];
        const allowed = getAvailableColorsForPart(def);
        if (!allowed.some((c) => c.hex.toUpperCase() === color.toUpperCase())) continue;
        nextParts[id] = { ...p, color };
        changed++;
      }
      return {
        parts: nextParts,
        statusMessage:
          changed > 0
            ? { type: 'info', text: `${changed} 個のパーツカラーを更新しました。` }
            : prev.statusMessage,
      };
    });
  },

  clearStatus: () => set({ statusMessage: null }),

  toggleInterference: () =>
    set((s) => ({
      interferenceEnabled: !s.interferenceEnabled,
      statusMessage: {
        type: 'info',
        text: !s.interferenceEnabled
          ? '干渉判定 (BVH) を ON にしました。'
          : '干渉判定を OFF にしました。',
      },
    })),

  toggleGravity: () => {
    clearLiveMotionFrame();
    set((s) => {
      const nextGravity = !s.gravityEnabled;
      const computed = computeMotionFrameForState(
        {
          parts: s.parts,
          motionStudyMode: s.motionStudyMode,
          motionTimelineTracks: s.motionTimelineTracks,
          gravityEnabled: nextGravity,
        },
        s.motionTimeSec,
      );
      return {
        gravityEnabled: nextGravity,
        computedAssembly: computed,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
        statusMessage: {
          type: 'info',
          text: nextGravity
            ? '簡易重力 (Lv.1) をONにしました（フリーヒンジ垂れ下がり・非固定パーツ床接地）。'
            : '簡易重力 (Lv.1) をOFFにしました。',
        },
      };
    });
  },

  snapAssemblyToFloor: () => {
    const state = get();
    if (Object.keys(state.parts).length === 0) return;
    clearLiveMotionFrame();
    state.pushHistorySnapshot();
    const { parts: shifted, deltaY } = snapPartsToFloor(
      state.parts,
      PARTS_CATALOG,
      state.computedAssembly.solvedScene,
      STUDIO_FLOOR_Y,
    );
    const computed = computeMotionFrameForState(
      {
        parts: shifted,
        motionStudyMode: state.motionStudyMode,
        motionTimelineTracks: state.motionTimelineTracks,
        gravityEnabled: state.gravityEnabled,
      },
      state.motionTimeSec,
    );
    set((s) => ({
      parts: shifted,
      computedAssembly: computed,
      isDirty: false,
      computeVersion: s.computeVersion + 1,
      statusMessage: {
        type: 'success',
        text: `モデル全体を床面 (Y=${STUDIO_FLOOR_Y.toFixed(2)}mm) に接地スナップしました（ΔY=${deltaY >= 0 ? '+' : ''}${deltaY.toFixed(2)}mm）。`,
      },
    }));
  },

  toggleShowEdges: () => set((s) => ({ showEdges: !s.showEdges })),

  toggleShowFloor: () =>
    set((s) => ({
      showFloor: !s.showFloor,
      statusMessage: {
        type: 'info',
        text: !s.showFloor ? 'Studio 床ステージを表示しました。' : 'Studio 床ステージを非表示にしました。',
      },
    })),

  toggleAutoPinJoin: () =>
    set((s) => ({
      autoPinJoinEnabled: !s.autoPinJoinEnabled,
      statusMessage: {
        type: 'info',
        text: !s.autoPinJoinEnabled
          ? 'ピン・アクスル自動接合を ON にしました。'
          : 'ピン・アクスル自動接合を OFF にしました。',
      },
    })),

  setAutoPinJoinEnabled: (enabled) => set({ autoPinJoinEnabled: enabled }),

  toggleTransformGizmo: () => set((s) => ({ showTransformGizmo: !s.showTransformGizmo })),

  toggleShowJointOrigins: () =>
    set((s) => ({
      showJointOrigins: !s.showJointOrigins,
      statusMessage: {
        type: 'info',
        text: !s.showJointOrigins
          ? 'JointOrigin（位置・Z軸挿入方向）表示を ON にしました。'
          : 'JointOrigin 表示を OFF にしました。',
      },
    })),

  togglePartGrounded: (instanceId) => {
    const state = get();
    const target = state.parts[instanceId];
    if (!target) return;

    if (target.grounded) {
      const otherGrounded = Object.values(state.parts).some(
        (p) => p.instanceId !== instanceId && p.grounded,
      );
      if (!otherGrounded) {
        set({
          statusMessage: {
            type: 'error',
            text: 'アセンブリには最低1つの空間固定 (Grounded) パーツが必要です。先に別のパーツを固定してください。',
          },
        });
        return;
      }
    }

    state.pushHistorySnapshot();
    const nextParts = cloneParts(state.parts);
    nextParts[instanceId].grounded = !target.grounded;
    const computed = computeWithState(nextParts, 0);

    set((s) => ({
      parts: nextParts,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      groupDrag: null,
      isDirty: false,
      computeVersion: s.computeVersion + 1,
      computedAssembly: computed,
      contextMenu: null,
      statusMessage: {
        type: 'info',
        text: nextParts[instanceId].grounded
          ? 'パーツを空間固定 (Grounded) に設定しました。'
          : 'パーツの空間固定 (Grounded) を解除しました。',
      },
    }));
  },

  markDirty: () => set({ isDirty: true }),

  computeAssemblyNow: () => {
    clearLiveMotionFrame();
    const state = get();
    if (state.dragTarget) {
      const prev = state.computedAssembly;
      const overrides: Record<
        string,
        { angleOffset?: number; slideOffset?: number; rootTransform?: RootTransform }
      > = {};
      for (const [id, p] of Object.entries(state.parts)) {
        if (p.parentConnection) {
          overrides[id] = {
            angleOffset: prev.activeAnglesRad[id] ?? p.parentConnection.angleOffset,
            slideOffset: prev.activeSlidesMm[id] ?? p.parentConnection.slideOffset,
          };
        } else {
          overrides[id] = {
            rootTransform: prev.activeRootTransforms[id] ?? p.rootTransform,
          };
        }
      }
      const res = computeAssembly(state.parts, PARTS_CATALOG, {
        softTargets: [state.dragTarget],
        seedBranches: false,
        initialStateOverrides: overrides,
        maxIterations: 25,
      });

      let finalRes = res;
      if (state.interferenceEnabled) {
        const prevCols = detectInterferences(state.parts, prev.solvedScene, PARTS_CATALOG);
        const nextCols = detectInterferences(state.parts, res.solvedScene, PARTS_CATALOG);
        if (hasNewInterferences(prevCols, nextCols)) {
          let lo = 0;
          let hi = 1;
          let bestSafe: AssemblyComputeResult | null = null;
          for (let step = 0; step < 5; step++) {
            const mid = (lo + hi) * 0.5;
            const midOverrides: Record<
              string,
              { angleOffset?: number; slideOffset?: number; rootTransform?: RootTransform }
            > = {};
            for (const [id, p] of Object.entries(state.parts)) {
              if (p.parentConnection) {
                const a0 = prev.activeAnglesRad[id] ?? p.parentConnection.angleOffset;
                const a1 = res.activeAnglesRad[id] ?? a0;
                const s0 = prev.activeSlidesMm[id] ?? p.parentConnection.slideOffset;
                const s1 = res.activeSlidesMm[id] ?? s0;
                const da = Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0));
                midOverrides[id] = {
                  angleOffset: a0 + da * mid,
                  slideOffset: s0 + (s1 - s0) * mid,
                };
              } else {
                const r0 = prev.activeRootTransforms[id] ?? p.rootTransform;
                const r1 = res.activeRootTransforms[id] ?? r0;
                if (r0 && r1) {
                  midOverrides[id] = {
                    rootTransform: {
                      position: [
                        r0.position[0] + (r1.position[0] - r0.position[0]) * mid,
                        r0.position[1] + (r1.position[1] - r0.position[1]) * mid,
                        r0.position[2] + (r1.position[2] - r0.position[2]) * mid,
                      ],
                      quaternion: [...r0.quaternion] as [number, number, number, number],
                    },
                  };
                }
              }
            }
            const midEval = computeAssembly(state.parts, PARTS_CATALOG, {
              initialStateOverrides: midOverrides,
              seedBranches: false,
              maxIterations: 0,
            });
            const midCols = detectInterferences(state.parts, midEval.solvedScene, PARTS_CATALOG);
            if (hasNewInterferences(prevCols, midCols)) {
              hi = mid;
            } else {
              lo = mid;
              bestSafe = midEval;
            }
          }
          finalRes = bestSafe ?? prev;
        }
      }

      set((s) => ({
        computedAssembly: finalRes,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
      }));
      return finalRes;
    }

    if (state.isPlaying && state.motionTimeSec > 0) {
      const prev = state.computedAssembly;
      const skipWarmIds = new Set<string>();
      for (const [id, p] of Object.entries(state.parts)) {
        const def = PARTS_CATALOG[p.partTypeId];
        const hasGear = Boolean(def?.connectors.some((c) => c.type === 'GEAR'));
        if (p.driver?.enabled || hasGear) {
          skipWarmIds.add(id);
          const driveTarget = resolveCoaxialDriveTarget(
            id,
            state.parts,
            PARTS_CATALOG,
            prev.solvedScene,
          );
          if (driveTarget) skipWarmIds.add(driveTarget);
        }
      }
      const warmOverrides: Record<
        string,
        { angleOffset?: number; slideOffset?: number }
      > = {};
      for (const [id, p] of Object.entries(state.parts)) {
        if (!p.parentConnection || skipWarmIds.has(id)) continue;
        warmOverrides[id] = {
          angleOffset: prev.activeAnglesRad[id] ?? p.parentConnection.angleOffset,
          slideOffset: prev.activeSlidesMm[id] ?? p.parentConnection.slideOffset,
        };
      }
      const warmRes = computeAssembly(state.parts, PARTS_CATALOG, {
        timeSec: state.motionTimeSec,
        seedBranches: false,
        initialStateOverrides: warmOverrides,
      });
      const res =
        warmRes.residualErrorMm <= 0.05
          ? warmRes
          : computeAssembly(state.parts, PARTS_CATALOG, {
              timeSec: state.motionTimeSec,
              seedBranches: true,
            });
      set((s) => ({
        computedAssembly: res,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
      }));
      return res;
    }

    const res = computeAssembly(state.parts, PARTS_CATALOG, {
      timeSec: state.motionTimeSec,
      seedBranches: true,
    });
    set((s) => ({
      computedAssembly: res,
      isDirty: false,
      computeVersion: s.computeVersion + 1,
    }));
    return res;
  },

  startKinematicDrag: (instanceId, localPoint, initialWorldTarget) => {
    const state = get();
    const part = state.parts[instanceId];
    if (!part) return;
    if (part.grounded) {
      set({
        statusMessage: {
          type: 'info',
          text: '空間固定 (Grounded) パーツはドラッグ移動できません。',
        },
      });
      return;
    }

    if (state.isDirty) {
      state.computeAssemblyNow();
    }
    state.pushHistorySnapshot();

    set({
      isPlaying: false,
      selectedInstanceId: instanceId,
      contextMenu: null,
      dragTarget: {
        instanceId,
        localPoint,
        targetWorldPosition: initialWorldTarget,
        weight: 0.2,
      },
      isDirty: true,
    });
  },

  updateKinematicDragTarget: (targetWorldPosition) =>
    set((s) => {
      if (!s.dragTarget) return s;
      return {
        dragTarget: {
          ...s.dragTarget,
          targetWorldPosition,
        },
        isDirty: true,
      };
    }),

  endKinematicDrag: () => {
    const state = get();
    if (!state.dragTarget) return;
    const latest = state.isDirty ? state.computeAssemblyNow() : state.computedAssembly;

    let nextParts = cloneParts(state.parts);
    const movedIds = new Set<string>([state.dragTarget.instanceId]);
    for (const [id, p] of Object.entries(nextParts)) {
      if (p.parentConnection) {
        if (latest.activeAnglesRad[id] !== undefined) {
          if (Math.abs(latest.activeAnglesRad[id] - p.parentConnection.angleOffset) > 1e-4) {
            movedIds.add(id);
          }
          p.parentConnection.angleOffset = latest.activeAnglesRad[id];
        }
        if (latest.activeSlidesMm[id] !== undefined) {
          if (Math.abs(latest.activeSlidesMm[id] - p.parentConnection.slideOffset) > 1e-4) {
            movedIds.add(id);
          }
          p.parentConnection.slideOffset = latest.activeSlidesMm[id];
        }
      } else if (latest.activeRootTransforms[id]) {
        p.rootTransform = {
          position: [...latest.activeRootTransforms[id].position],
          quaternion: [...latest.activeRootTransforms[id].quaternion],
        };
      }
    }

    let autoJoinedCount = 0;
    let autoDetachedCount = 0;
    // Auto-detach any pin or axle joints that pulled/slid completely out of the hole
    for (const p of Object.values(nextParts)) {
      if (!p.parentConnection) continue;
      const parentP = nextParts[p.parentConnection.parentInstanceId];
      if (!parentP) continue;
      if (isFastenerOutOfHole(parentP, p, PARTS_CATALOG, latest.solvedScene)) {
        const solvedP = latest.solvedScene[p.instanceId];
        if (solvedP) {
          p.rootTransform = matrixToRootTransform(solvedP.worldMatrix);
        }
        p.parentConnection = null;
        p.grounded = false;
        autoDetachedCount += 1;
      }
    }
    autoDetachedCount += pruneDetachedFastenerSecondaryConstraints(
      nextParts,
      PARTS_CATALOG,
      latest.solvedScene,
    );
    if (state.autoPinJoinEnabled) {
      const aj = autoJoinNearbyFasteners(nextParts, PARTS_CATALOG, Array.from(movedIds));
      if (aj.joinedCount > 0) {
        nextParts = ensureAtLeastOneGrounded(aj.parts);
        autoJoinedCount = aj.joinedCount;
      }
    }

    const finalComputed = computeWithState(nextParts, 0);
    set((s) => ({
      parts: nextParts,
      dragTarget: null,
      isPlaying: false,
      motionTimeSec: 0,
      isDirty: false,
      computeVersion: s.computeVersion + 1,
      computedAssembly: finalComputed,
      ...(autoDetachedCount > 0
        ? {
            statusMessage: {
              type: 'info' as const,
              text: 'アクスルが穴から外れたため接続を解除しました。',
            },
          }
        : autoJoinedCount > 0
          ? {
              statusMessage: {
                type: 'success' as const,
                text: `リンク移動を確定し、ピン自動接合を行いました（${autoJoinedCount} 箇所）。`,
              },
            }
          : {}),
    }));
  },

  cancelKinematicDrag: () => {
    const state = get();
    if (!state.dragTarget) return;
    const computed = computeWithState(state.parts, state.motionTimeSec);
    set((s) => ({
      dragTarget: null,
      isDirty: false,
      computeVersion: s.computeVersion + 1,
      computedAssembly: computed,
    }));
  },

  startGroupDrag: (instanceId) => {
    const state = get();
    const primary = getMovableGroupForDrag(
      instanceId,
      state.parts,
      PARTS_CATALOG,
      state.computedAssembly.solvedScene,
    );
    if (primary.isGroundedGroup || primary.groupIds.size === 0) {
      return false;
    }

    let combinedGroup = expandGroupWithSubmodels(
      primary.groupIds,
      state.parts,
      state.submodels,
      state.activeSubmodelId,
    );
    if (
      state.selectedInstanceIds.length > 1 &&
      state.selectedInstanceIds.includes(instanceId)
    ) {
      for (const selId of state.selectedInstanceIds) {
        if (combinedGroup.has(selId)) continue;
        const extra = getMovableGroupForDrag(
          selId,
          state.parts,
          PARTS_CATALOG,
          primary.solvedScene,
        );
        if (!extra.isGroundedGroup) {
          for (const id of extra.groupIds) combinedGroup.add(id);
        }
      }
      combinedGroup = expandGroupWithSubmodels(
        combinedGroup,
        state.parts,
        state.submodels,
        state.activeSubmodelId,
      );
    }

    const initialMatrices: Record<string, THREE.Matrix4> = {};
    const previewMatrices: Record<string, THREE.Matrix4> = {};
    for (const id of combinedGroup) {
      const m = primary.solvedScene[id]?.worldMatrix;
      if (!m) continue;
      initialMatrices[id] = m.clone();
      previewMatrices[id] = m.clone();
    }

    const initialColliding = state.interferenceEnabled
      ? hasGroupInterference(combinedGroup, state.parts, primary.solvedScene, PARTS_CATALOG)
      : false;

    set({
      isPlaying: false,
      selectedInstanceId: instanceId,
      selectedInstanceIds:
        state.selectedInstanceIds.includes(instanceId) && state.selectedInstanceIds.length > 1
          ? state.selectedInstanceIds
          : [instanceId],
      contextMenu: null,
      dragTarget: null,
      groupDrag: {
        grabbedInstanceId: instanceId,
        movingGroupIds: Array.from(combinedGroup),
        initialMatrices,
        previewMatrices,
        deltaTranslation: [0, 0, 0],
        snapTarget: null,
        lastValidDelta: [0, 0, 0],
        lastValidPreviewMatrices: previewMatrices,
        initialColliding,
        isBlockedByCollision: false,
      },
    });
    return true;
  },

  updateGroupDrag: (deltaTranslation, options) => {
    const state = get();
    const gd = state.groupDrag;
    if (!gd) return;

    const effectiveDelta: [number, number, number] = options?.snapToGrid
      ? [
          Math.round(deltaTranslation[0] / 4) * 4,
          Math.round(deltaTranslation[1] / 4) * 4,
          Math.round(deltaTranslation[2] / 4) * 4,
        ]
      : deltaTranslation;

    const groupSet = new Set(gd.movingGroupIds);
    const initialMap = new Map<string, THREE.Matrix4>();
    for (const [id, m] of Object.entries(gd.initialMatrices)) {
      initialMap.set(id, m);
    }

    const rawDeltaVec = new THREE.Vector3(...deltaTranslation);
    const rawTranslatedMap = translateGroupMatrices(initialMap, rawDeltaVec, groupSet);
    const solvedScene = state.computedAssembly.solvedScene;
    const occupiedKeys = collectOccupiedConnectorKeys(state.parts, groupSet);

    let bestMatch: {
      score: number;
      movingInstanceId: string;
      movingDef: NonNullable<typeof PARTS_CATALOG[string]>;
      parentInstanceId: string;
      parentDef: NonNullable<typeof PARTS_CATALOG[string]>;
      parentConnectorId: string;
      parentConnDef: ConnectorDef;
      parentConnWorldMatrix: THREE.Matrix4;
      parentConnType: ConnectorDef['type'];
      snapPos: [number, number, number];
      snapAxis: [number, number, number];
      myConnectorId: string;
      myConnDef: ConnectorDef;
      myConnType: ConnectorDef['type'];
      myConnInitialWorldMatrix: THREE.Matrix4;
      myConnTranslatedMatrix: THREE.Matrix4;
    } | null = null;

    const SNAP_RADIUS_MM = 8.0;
    const myConnPos = new THREE.Vector3();
    const otherConnPos = new THREE.Vector3();
    const myConnAxis = new THREE.Vector3();
    const otherConnAxis = new THREE.Vector3();

    for (const memberId of gd.movingGroupIds) {
      const memberPart = state.parts[memberId];
      const memberDef = memberPart ? PARTS_CATALOG[memberPart.partTypeId] : undefined;
      const memberInitMat = gd.initialMatrices[memberId];
      const memberTranslated = rawTranslatedMap.get(memberId);
      if (!memberPart || !memberDef || !memberInitMat || !memberTranslated) continue;

      for (const myConn of memberDef.connectors) {
        if (myConn.type === 'GEAR') continue;
        if (occupiedKeys.has(`${memberId}::${myConn.id}`)) continue;

        const localMat = buildJointOriginMatrix(myConn);
        const translatedConnMat = new THREE.Matrix4().multiplyMatrices(memberTranslated, localMat);
        myConnPos.setFromMatrixPosition(translatedConnMat);
        const te = translatedConnMat.elements;
        myConnAxis.set(te[8], te[9], te[10]).normalize();

        for (const otherId of Object.keys(state.parts)) {
          if (groupSet.has(otherId)) continue;
          const otherPart = state.parts[otherId];
          const otherDef = otherPart ? PARTS_CATALOG[otherPart.partTypeId] : undefined;
          const otherSolved = solvedScene[otherId];
          if (!otherPart || !otherDef || !otherSolved) continue;

          for (const otherConn of Object.values(otherSolved.connectors)) {
            if (otherConn.type === 'GEAR') continue;
            if (occupiedKeys.has(`${otherId}::${otherConn.id}`)) continue;
            if (!areConnectorsCompatible(otherConn.type, myConn.type)) continue;

            otherConnPos.set(...otherConn.worldPosition);
            const dist = myConnPos.distanceTo(otherConnPos);
            if (dist > SNAP_RADIUS_MM) continue;

            otherConnAxis.set(...otherConn.worldAxis).normalize();
            if (Math.abs(myConnAxis.dot(otherConnAxis)) < 0.75) continue;

            const otherConnDef = otherDef.connectors.find((c) => c.id === otherConn.id);
            if (!otherConnDef) continue;

            const isFastenerMatch =
              (myConn.type === 'PIN' && otherConn.type === 'PIN_HOLE') ||
              (myConn.type === 'PIN_HOLE' && otherConn.type === 'PIN') ||
              (myConn.type === 'AXLE' && (otherConn.type === 'PIN_HOLE' || otherConn.type === 'AXLE_HOLE')) ||
              (otherConn.type === 'AXLE' && (myConn.type === 'PIN_HOLE' || myConn.type === 'AXLE_HOLE'));
            const score = isFastenerMatch ? dist - 1.2 : dist;

            if (!bestMatch || score < bestMatch.score) {
              const myConnInitialWorldMatrix = new THREE.Matrix4().multiplyMatrices(
                memberInitMat,
                localMat,
              );
              bestMatch = {
                score,
                movingInstanceId: memberId,
                movingDef: memberDef,
                parentInstanceId: otherId,
                parentDef: otherDef,
                parentConnectorId: otherConn.id,
                parentConnDef: otherConnDef,
                parentConnWorldMatrix: otherConn.worldMatrix,
                parentConnType: otherConn.type,
                snapPos: [...otherConn.worldPosition],
                snapAxis: [...otherConn.worldAxis],
                myConnectorId: myConn.id,
                myConnDef: myConn,
                myConnType: myConn.type,
                myConnInitialWorldMatrix,
                myConnTranslatedMatrix: translatedConnMat,
              };
            }
          }
        }
      }
    }

    let previewMatrices: Record<string, THREE.Matrix4> = {};
    let snapTarget: GroupDragSnapTarget | null = null;
    let finalDelta: [number, number, number] = effectiveDelta;
    let nextLastValidDelta = gd.lastValidDelta ?? [0, 0, 0];
    let nextLastValidMatrices = gd.lastValidPreviewMatrices;
    let isBlockedByCollision = false;

    const testMatricesCollide = (
      candMatrices: Record<string, THREE.Matrix4>,
      extraExcludedPair?: { instanceIdA: string; instanceIdB: string },
    ): boolean => {
      if (!state.interferenceEnabled || gd.initialColliding) return false;
      const previewSolved = applyPreviewMatricesToSolvedScene(
        solvedScene,
        candMatrices,
        state.parts,
        PARTS_CATALOG,
      );
      return hasGroupInterference(
        groupSet,
        state.parts,
        previewSolved,
        PARTS_CATALOG,
        extraExcludedPair,
      );
    };

    if (bestMatch) {
      const mAx = new THREE.Vector3(
        bestMatch.myConnTranslatedMatrix.elements[8],
        bestMatch.myConnTranslatedMatrix.elements[9],
        bestMatch.myConnTranslatedMatrix.elements[10],
      ).normalize();
      const oAx = new THREE.Vector3(...bestMatch.snapAxis).normalize();
      const isStudSnap =
        (bestMatch.parentConnType === 'STUD' && bestMatch.myConnType === 'ANTI_STUD') ||
        (bestMatch.parentConnType === 'ANTI_STUD' && bestMatch.myConnType === 'STUD');
      const defaultFlipped = isStudSnap ? true : mAx.dot(oAx) < 0;

      const rel = bestMatch.parentConnWorldMatrix
        .clone()
        .invert()
        .multiply(bestMatch.myConnTranslatedMatrix);
      let angleOffset = Math.atan2(-rel.elements[4], rel.elements[5]);
      if (
        (bestMatch.parentConnType === 'AXLE' && bestMatch.myConnType === 'AXLE_HOLE') ||
        (bestMatch.parentConnType === 'AXLE_HOLE' && bestMatch.myConnType === 'AXLE')
      ) {
        angleOffset = Math.round(angleOffset / (Math.PI / 2)) * (Math.PI / 2);
      }

      const isPinMate =
        (bestMatch.parentConnType === 'PIN' && bestMatch.myConnType === 'PIN_HOLE') ||
        (bestMatch.parentConnType === 'PIN_HOLE' && bestMatch.myConnType === 'PIN');

      const snapCandidates: { slideOffset: number; flipped: boolean }[] = [];
      if (isPinMate) {
        const pinIsParent = bestMatch.parentConnType === 'PIN';
        const flush = computeFlushPinSlideOffset(
          pinIsParent ? bestMatch.parentConnDef : bestMatch.myConnDef,
          pinIsParent ? bestMatch.movingDef : bestMatch.parentDef,
          pinIsParent,
        );
        const sA = pinIsParent || !defaultFlipped ? flush : -flush;
        const sB = pinIsParent || defaultFlipped ? flush : -flush;
        snapCandidates.push(
          { slideOffset: sA, flipped: defaultFlipped },
          { slideOffset: sB, flipped: !defaultFlipped },
        );
      } else {
        snapCandidates.push(
          { slideOffset: 0, flipped: defaultFlipped },
          { slideOffset: 0, flipped: !defaultFlipped },
        );
      }

      for (const cand of snapCandidates) {
        const workingNodes = new Map<string, PartNode>();
        for (const id of groupSet) {
          const initM = gd.initialMatrices[id];
          if (!initM) continue;
          workingNodes.set(id, {
            instanceId: id,
            isGrounded: false,
            worldMatrix: initM.clone(),
          });
        }

        const deltaMat = snapGroupToConnector(
          bestMatch.parentConnWorldMatrix,
          bestMatch.myConnInitialWorldMatrix,
          groupSet,
          workingNodes,
          angleOffset,
          { slideOffsetMm: cand.slideOffset, flipZ: cand.flipped, order: 'rollThenFlip' },
        );
        if (!deltaMat) continue;

        const candMatrices: Record<string, THREE.Matrix4> = {};
        for (const id of groupSet) {
          const node = workingNodes.get(id);
          if (node) candMatrices[id] = node.worldMatrix;
        }
        if (
          !testMatricesCollide(candMatrices, {
            instanceIdA: bestMatch.movingInstanceId,
            instanceIdB: bestMatch.parentInstanceId,
          })
        ) {
          previewMatrices = candMatrices;
          snapTarget = {
            movingInstanceId: bestMatch.movingInstanceId,
            parentInstanceId: bestMatch.parentInstanceId,
            parentConnectorId: bestMatch.parentConnectorId,
            myConnectorId: bestMatch.myConnectorId,
            angleOffset,
            slideOffset: cand.slideOffset,
            flipped: cand.flipped,
            snapPos: bestMatch.snapPos,
            snapAxis: bestMatch.snapAxis,
          };
          finalDelta = deltaTranslation;
          nextLastValidDelta = deltaTranslation;
          nextLastValidMatrices = candMatrices;
          break;
        }
      }
    }

    if (!snapTarget) {
      const buildTranslatedRecord = (d: [number, number, number]): Record<string, THREE.Matrix4> => {
        const map = translateGroupMatrices(initialMap, new THREE.Vector3(...d), groupSet);
        const rec: Record<string, THREE.Matrix4> = {};
        for (const [id, m] of map.entries()) rec[id] = m;
        return rec;
      };

      const targetMats = buildTranslatedRecord(effectiveDelta);
      let appliedGearSnap = false;

      // Center-to-center gear meshing snap when dragging a free gear group near another gear
      for (const memberId of gd.movingGroupIds) {
        const memberPart = state.parts[memberId];
        const memberDef = memberPart ? PARTS_CATALOG[memberPart.partTypeId] : undefined;
        const memberMat = targetMats[memberId];
        if (!memberDef || !memberMat || !getGearConnectorSpec(memberDef)) continue;

        const gearSnap = findParallelGearMeshSnap(
          memberDef,
          memberMat,
          state.parts,
          PARTS_CATALOG,
          solvedScene,
          groupSet,
        );
        if (!gearSnap) continue;

        const curPos = new THREE.Vector3().setFromMatrixPosition(memberMat);
        const gearSnappedDelta: [number, number, number] = [
          effectiveDelta[0] + (gearSnap.snappedCenter[0] - curPos.x),
          effectiveDelta[1] + (gearSnap.snappedCenter[1] - curPos.y),
          effectiveDelta[2] + (gearSnap.snappedCenter[2] - curPos.z),
        ];
        const snappedMats = buildTranslatedRecord(gearSnappedDelta);
        if (groupSet.size === 1) {
          snappedMats[memberId] = new THREE.Matrix4().compose(
            new THREE.Vector3(...gearSnap.snappedCenter),
            new THREE.Quaternion(...gearSnap.snappedQuaternion).normalize(),
            new THREE.Vector3(1, 1, 1),
          );
        }
        if (!testMatricesCollide(snappedMats)) {
          previewMatrices = snappedMats;
          finalDelta = gearSnappedDelta;
          nextLastValidDelta = gearSnappedDelta;
          nextLastValidMatrices = snappedMats;
          appliedGearSnap = true;
          break;
        }
      }

      if (!appliedGearSnap) {
        if (!testMatricesCollide(targetMats)) {
          previewMatrices = targetMats;
          finalDelta = effectiveDelta;
          nextLastValidDelta = effectiveDelta;
          nextLastValidMatrices = targetMats;
        } else {
        isBlockedByCollision = true;
        const lastD = gd.lastValidDelta ?? [0, 0, 0];
        const slideChoices: [number, number, number][] = [
          [effectiveDelta[0], effectiveDelta[1], lastD[2]],
          [effectiveDelta[0], lastD[1], effectiveDelta[2]],
          [lastD[0], effectiveDelta[1], effectiveDelta[2]],
          [effectiveDelta[0], lastD[1], lastD[2]],
          [lastD[0], effectiveDelta[1], lastD[2]],
          [lastD[0], lastD[1], effectiveDelta[2]],
        ];

        let resolvedMats: Record<string, THREE.Matrix4> | null = null;
        let resolvedD: [number, number, number] = lastD;

        for (const sd of slideChoices) {
          if (
            Math.hypot(sd[0] - lastD[0], sd[1] - lastD[1], sd[2] - lastD[2]) < 1e-4
          ) {
            continue;
          }
          const mats = buildTranslatedRecord(sd);
          if (!testMatricesCollide(mats)) {
            resolvedMats = mats;
            resolvedD = sd;
            break;
          }
        }

        if (!resolvedMats) {
          let lo = 0;
          let hi = 1;
          for (let step = 0; step < 6; step++) {
            const mid = (lo + hi) * 0.5;
            const md: [number, number, number] = [
              lastD[0] + (effectiveDelta[0] - lastD[0]) * mid,
              lastD[1] + (effectiveDelta[1] - lastD[1]) * mid,
              lastD[2] + (effectiveDelta[2] - lastD[2]) * mid,
            ];
            const mats = buildTranslatedRecord(md);
            if (testMatricesCollide(mats)) {
              hi = mid;
            } else {
              lo = mid;
              resolvedMats = mats;
              resolvedD = md;
            }
          }
        }

        if (resolvedMats) {
          previewMatrices = resolvedMats;
          finalDelta = resolvedD;
          nextLastValidDelta = resolvedD;
          nextLastValidMatrices = resolvedMats;
        } else {
          previewMatrices = gd.lastValidPreviewMatrices ?? gd.previewMatrices;
          finalDelta = lastD;
        }
      }
      }
    }

    set((s) => {
      if (!s.groupDrag) return s;
      return {
        groupDrag: {
          ...s.groupDrag,
          deltaTranslation: finalDelta,
          previewMatrices,
          snapTarget,
          lastValidDelta: nextLastValidDelta,
          lastValidPreviewMatrices: nextLastValidMatrices,
          isBlockedByCollision,
        },
      };
    });
  },

  endGroupDrag: () => {
    const state = get();
    const gd = state.groupDrag;
    if (!gd) return;

    const moveDist = Math.hypot(
      gd.deltaTranslation[0],
      gd.deltaTranslation[1],
      gd.deltaTranslation[2],
    );
    if (!gd.snapTarget && moveDist < 1e-4) {
      set({ groupDrag: null });
      return;
    }

    state.pushHistorySnapshot();
    const groupSet = new Set(gd.movingGroupIds);
    let nextParts = cloneParts(state.parts);
    pruneCrossBoundarySecondaryConstraints(nextParts, groupSet);
    const solvedScene = state.computedAssembly.solvedScene;
    let statusText = `${groupSet.size} 個の連結パーツを剛体として一体移動しました。`;

    if (gd.snapTarget) {
      const st = gd.snapTarget;
      const grabId = st.movingInstanceId ?? gd.grabbedInstanceId;
      const grabbedPart = nextParts[grabId];
      const targetSolved = solvedScene[st.parentInstanceId];
      const targetConnSolved = targetSolved?.connectors[st.parentConnectorId];
      const grabbedDef = grabbedPart ? PARTS_CATALOG[grabbedPart.partTypeId] : undefined;
      const myConnDef = grabbedDef?.connectors.find((c) => c.id === st.myConnectorId);
      const myInitialMat = gd.initialMatrices[grabId];

      if (grabbedPart && targetConnSolved && myConnDef && grabbedDef && myInitialMat) {
        const myConnInitialWorldMatrix = new THREE.Matrix4().multiplyMatrices(
          myInitialMat,
          buildJointOriginMatrix(myConnDef),
        );
        const snapAngle = st.angleOffset ?? 0;
        const deltaMatrix = computeConnectorSnapDelta(
          targetConnSolved.worldMatrix,
          myConnInitialWorldMatrix,
          snapAngle,
          { slideOffsetMm: st.slideOffset, flipZ: st.flipped, order: 'rollThenFlip' },
        );

        if (grabbedPart.parentConnection) {
          nextParts = rerootSubtreeAt(nextParts, PARTS_CATALOG, grabId);
        }

        const updatedGrabbed = nextParts[grabId];
        if (updatedGrabbed) {
          const snapParentConnDef = PARTS_CATALOG[nextParts[st.parentInstanceId]?.partTypeId ?? '']?.connectors.find(
            (c) => c.id === st.parentConnectorId,
          );
          const rawSnapJt = inferDefaultJointType(
            myConnDef.type,
            targetConnSolved.type,
            grabbedDef.category,
            myConnDef.length,
            snapParentConnDef?.length,
            Boolean(myConnDef.motorOutput || snapParentConnDef?.motorOutput),
            grabbedDef,
            PARTS_CATALOG[nextParts[st.parentInstanceId]?.partTypeId ?? ''],
          );
          updatedGrabbed.grounded = false;
          updatedGrabbed.rootTransform = undefined;
          updatedGrabbed.parentConnection = {
            parentInstanceId: st.parentInstanceId,
            parentConnectorId: st.parentConnectorId,
            myConnectorId: st.myConnectorId,
            jointType: sanitizeJointTypeForConnectors(
              rawSnapJt,
              snapParentConnDef?.type,
              myConnDef.type,
              snapParentConnDef,
              myConnDef,
            ),
            angleOffset: snapAngle,
            slideOffset: st.slideOffset,
            flipped: st.flipped,
          };
        }

        applyDeltaToExtraRoots(nextParts, groupSet, grabId, deltaMatrix, solvedScene);
        const parentDef = PARTS_CATALOG[nextParts[st.parentInstanceId]?.partTypeId ?? ''];
        statusText =
          groupSet.size > 1
            ? `${groupSet.size} 個の連結パーツを一体移動し、${parentDef?.name ?? st.parentInstanceId} にスナップ接続しました。`
            : `${grabbedDef.name} を ${parentDef?.name ?? st.parentInstanceId} にスナップ接続しました。`;
      }
    } else {
      for (const id of groupSet) {
        const p = nextParts[id];
        if (!p || p.parentConnection) continue;
        const m = gd.previewMatrices[id];
        if (m) {
          p.rootTransform = matrixToRootTransform(m);
        }
      }
    }

    let finalParts = ensureAtLeastOneGrounded(nextParts);
    if (state.autoPinJoinEnabled) {
      const aj = autoJoinNearbyFasteners(finalParts, PARTS_CATALOG, gd.movingGroupIds);
      if (aj.joinedCount > 0) {
        finalParts = ensureAtLeastOneGrounded(aj.parts);
        statusText += `（ピン自動接合: ${aj.joinedCount} 箇所）`;
      }
    }
    finalParts = alignMeshingGearPhases(finalParts, PARTS_CATALOG, gd.movingGroupIds);
    const computed = computeWithState(finalParts, 0);
    set((s) => ({
      parts: finalParts,
      groupDrag: null,
      dragTarget: null,
      isPlaying: false,
      motionTimeSec: 0,
      isDirty: false,
      computeVersion: s.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: { type: 'success', text: statusText },
    }));
  },

  cancelGroupDrag: () => set({ groupDrag: null }),

  setCameraPreset: (preset) =>
    set((s) => ({
      cameraPreset: { preset, seq: s.cameraPreset.seq + 1 },
    })),

  pushHistorySnapshot: () => {
    const { parts, past } = get();
    const nextPast = [...past, cloneParts(parts)].slice(-MAX_HISTORY);
    set({ past: nextPast, future: [] });
  },

  loadPreset: (presetId) => {
    clearLiveMotionFrame();
    get().pushHistorySnapshot();
    const preset = createPresetParts(presetId);
    const mt = preset.motionTimeline;
    const loadedMode: 'driver' | 'timeline' = mt?.mode ?? 'driver';
    const loadedTracks = mt?.tracks ?? [];
    const loadedDuration = mt?.durationSec ?? 6;
    const loadedLoop = mt?.loop ?? true;
    const loadedExpanded = mt?.expanded ?? false;
    const loadedPlaybackSpeed = mt?.playbackSpeed ?? 1.0;
    const loadedSelectedTrackId = mt?.selectedTrackId ?? (loadedTracks[0]?.id ?? null);
    const computed = computeMotionFrameForState(
      {
        parts: preset.parts,
        motionStudyMode: loadedMode,
        motionTimelineTracks: loadedTracks,
        gravityEnabled: get().gravityEnabled,
      },
      0,
    );
    set((s) => ({
      parts: preset.parts,
      submodels: preset.submodels ?? {},
      activeSubmodelId: null,
      selectedInstanceId: preset.selectedId,
      selectedInstanceIds: preset.selectedId ? [preset.selectedId] : [],
      activePresetId: presetId,
      toolMode: 'select',
      placeMode: null,
      movingInstanceId: null,
      moveMode: null,
      groupDrag: null,
      contextMenu: null,
      mateFirstSelection: null,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      isPlaying: false,
      motionTimeSec: 0,
      motionStudyMode: loadedMode,
      motionTimelineTracks: loadedTracks,
      motionTimelineDurationSec: loadedDuration,
      motionTimelineLoop: loadedLoop,
      motionTimelineExpanded: loadedExpanded,
      playbackSpeed: loadedPlaybackSpeed,
      selectedMotionTrackId: loadedSelectedTrackId,
      motionBarOpen: loadedMode === 'timeline' || loadedTracks.length > 0 ? true : s.motionBarOpen,
      dragTarget: null,
      isDirty: false,
      computeVersion: s.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: { type: 'info', text: preset.info },
    }));
  },

  loadDemoAssembly: () => {
    get().loadPreset('mate_demo');
  },

  clearScene: () => {
    clearLiveMotionFrame();
    get().pushHistorySnapshot();
    const computed = computeWithState({}, 0);
    set((s) => ({
      parts: {},
      submodels: {},
      activeSubmodelId: null,
      selectedInstanceId: null,
      selectedInstanceIds: [],
      placeMode: null,
      movingInstanceId: null,
      moveMode: null,
      groupDrag: null,
      contextMenu: null,
      mateFirstSelection: null,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      isPlaying: false,
      motionTimeSec: 0,
      motionStudyMode: 'driver',
      motionTimelineTracks: [],
      selectedMotionTrackId: null,
      dragTarget: null,
      isDirty: false,
      computeVersion: s.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: {
        type: 'info',
        text: 'シーンをクリアしました。左パネルからパーツを選択して配置できます。',
      },
    }));
  },

  addRootPart: (partTypeId, color, position, quaternionOverride) => {
    const state = get();
    const typeId = partTypeId ?? state.activePartTypeId;
    const partColor = resolveValidColorHex(typeId, color ?? state.activeColor);
    const def = PARTS_CATALOG[typeId];
    if (!def) return;

    const existingRoots = Object.values(state.parts).filter((p) => !p.parentConnection).length;
    const instanceId = createInstanceId(def.category);

    const angle = state.placeAngleOffset;
    const qz = Math.sin(angle / 2);
    const qw = Math.cos(angle / 2);
    const basePos: [number, number, number] = position ?? [0, existingRoots * 16, 0];
    const baseQuat: [number, number, number, number] = quaternionOverride ?? [0, 0, qz, qw];

    let resolvedRootPos = basePos;
    let hasCollision = false;
    if (state.interferenceEnabled) {
      if (quaternionOverride) {
        const probeId = '__root_quat_probe__';
        const probeParts: Record<string, PlacedPart> = {
          ...state.parts,
          [probeId]: {
            instanceId: probeId,
            partTypeId: typeId,
            color: partColor,
            rootTransform: {
              position: basePos,
              quaternion: baseQuat,
            },
            parentConnection: null,
            secondaryConstraints: [],
          },
        };
        const probeSolved = solveSceneGraph(probeParts, PARTS_CATALOG);
        const beforeCols = detectInterferences(
          state.parts,
          state.computedAssembly.solvedScene,
          PARTS_CATALOG,
        );
        const afterCols = detectInterferences(probeParts, probeSolved, PARTS_CATALOG);
        if (!hasNewInterferences(beforeCols, afterCols)) {
          resolvedRootPos = basePos;
          hasCollision = false;
        } else {
          const fallback = findCollisionFreeRootPosition(
            state.parts,
            PARTS_CATALOG,
            typeId,
            partColor,
            basePos,
            angle,
          );
          resolvedRootPos = fallback.position;
          hasCollision = fallback.hasCollision;
        }
      } else {
        const resolvedRoot = findCollisionFreeRootPosition(
          state.parts,
          PARTS_CATALOG,
          typeId,
          partColor,
          basePos,
          angle,
        );
        resolvedRootPos = resolvedRoot.position;
        hasCollision = resolvedRoot.hasCollision;
      }
    }

    if (state.interferenceEnabled && hasCollision) {
      set({
        statusMessage: {
          type: 'error',
          text: '他のパーツと接触・干渉するためこの位置には配置できません。',
        },
      });
      return;
    }

    state.pushHistorySnapshot();
    const newPart: PlacedPart = {
      instanceId,
      partTypeId: typeId,
      color: partColor,
      rootTransform: {
        position: resolvedRootPos,
        quaternion: baseQuat,
      },
      parentConnection: null,
      secondaryConstraints: [],
    };

    set((prev) => {
      let nextParts = ensureAtLeastOneGrounded({ ...prev.parts, [instanceId]: newPart });
      let autoNote = '';
      if (prev.autoPinJoinEnabled) {
        const aj = autoJoinNearbyFasteners(nextParts, PARTS_CATALOG, [instanceId]);
        if (aj.joinedCount > 0) {
          nextParts = ensureAtLeastOneGrounded(aj.parts);
          autoNote = `（ピン自動接合: ${aj.joinedCount} 箇所）`;
        }
      }
      nextParts = alignMeshingGearPhases(nextParts, PARTS_CATALOG, [instanceId]);
      const computed = computeWithState(nextParts, 0);
      const nextSubmodels =
        prev.activeSubmodelId && prev.submodels[prev.activeSubmodelId]
          ? {
              ...prev.submodels,
              [prev.activeSubmodelId]: {
                ...prev.submodels[prev.activeSubmodelId],
                memberIds: [
                  ...prev.submodels[prev.activeSubmodelId].memberIds,
                  instanceId,
                ],
              },
            }
          : prev.submodels;
      return {
        parts: nextParts,
        submodels: nextSubmodels,
        selectedInstanceId: instanceId,
        selectedInstanceIds: [instanceId],
        isPlaying: false,
        motionTimeSec: 0,
        dragTarget: null,
        isDirty: false,
        computeVersion: prev.computeVersion + 1,
        computedAssembly: computed,
        statusMessage: {
          type: 'success',
          text: `${def.name} を配置しました。` + autoNote,
        },
      };
    });
  },

  attachPartToConnector: (parentInstanceId, parentConnectorId, partTypeId, color, overrides) => {
    const state = get();
    const typeId = partTypeId ?? state.activePartTypeId;
    const partColor = resolveValidColorHex(typeId, color ?? state.activeColor);
    const parentPart = state.parts[parentInstanceId];
    if (!parentPart) return;

    const parentDef = PARTS_CATALOG[parentPart.partTypeId];
    const childDef = PARTS_CATALOG[typeId];
    const parentConn = parentDef?.connectors.find((c) => c.id === parentConnectorId);
    if (!parentDef || !childDef || !parentConn) return;

    const compatibleConn = overrides?.myConnectorId
      ? childDef.connectors.find((c) => c.id === overrides.myConnectorId)
      : pickCompatibleConnector(childDef.connectors, parentConn.type, state.placeConnectorIndex);

    if (!compatibleConn) {
      set({
        statusMessage: {
          type: 'error',
          text: `${childDef.name} には ${parentConn.type} と接続可能なコネクタがありません。`,
        },
      });
      return;
    }

    if (!areConnectorsCompatible(parentConn.type, compatibleConn.type)) {
      set({
        statusMessage: {
          type: 'error',
          text: formatConnectorMismatchReason(parentConn.type, compatibleConn.type),
        },
      });
      return;
    }

    const desiredAngle = overrides?.angleOffset ?? state.placeAngleOffset;
    const desiredFlipped = overrides?.flipped ?? state.placeFlipped;
    const isPinMate =
      (parentConn.type === 'PIN' && compatibleConn.type === 'PIN_HOLE') ||
      (parentConn.type === 'PIN_HOLE' && compatibleConn.type === 'PIN');
    const pinIsParent = parentConn.type === 'PIN';
    const baseSlide = isPinMate
      ? (() => {
          const flush = computeFlushPinSlideOffset(
            pinIsParent ? parentConn : compatibleConn,
            pinIsParent ? childDef : parentDef,
            pinIsParent,
          );
          return pinIsParent || !desiredFlipped ? flush : -flush;
        })()
      : 0;
    const desiredSlide = overrides?.slideOffset ?? baseSlide + state.placeSlideOffset;

    const resolvedOffset =
      state.interferenceEnabled && (overrides?.slideOffset === undefined || overrides?.rejectOnCollision)
        ? findCollisionFreeConnectorOffset(
            state.parts,
            PARTS_CATALOG,
            typeId,
            partColor,
            parentInstanceId,
            parentConnectorId,
            compatibleConn.id,
            desiredAngle,
            desiredSlide,
            desiredFlipped,
          )
        : { slideOffset: desiredSlide, flipped: desiredFlipped, angleOffset: desiredAngle, hasCollision: false };

    if (
      state.interferenceEnabled &&
      (overrides?.rejectOnCollision || overrides?.slideOffset === undefined) &&
      resolvedOffset.hasCollision
    ) {
      set({
        statusMessage: {
          type: 'error',
          text: '他のパーツと接触・干渉するためこの位置には配置できません。',
        },
      });
      return;
    }

    state.pushHistorySnapshot();
    const instanceId = createInstanceId(childDef.category);

    let resolvedAngle =
      overrides?.angleOffset === undefined ? resolvedOffset.angleOffset : desiredAngle;
    let multiPinMatched = 1;
    const isMultiPinToHole =
      childDef.connectors.filter((c) => c.type === 'PIN').length >= 2 &&
      (parentConn.type === 'PIN_HOLE' || parentConn.type === 'AXLE_HOLE');
    if (isMultiPinToHole && overrides?.angleOffset === undefined) {
      const mp = findBestMultiPinAngleOffset(
        parentPart,
        parentConnectorId,
        typeId,
        compatibleConn.id,
        PARTS_CATALOG,
        state.parts,
        desiredAngle,
        resolvedOffset.slideOffset,
        resolvedOffset.flipped,
      );
      resolvedAngle = mp.angleOffset;
      multiPinMatched = mp.matchedPinCount;
    }

    const rawJointType =
      overrides?.jointType ??
      (multiPinMatched >= 2
        ? 'rigid'
        : inferDefaultJointType(
            compatibleConn.type,
            parentConn.type,
            childDef.category,
            compatibleConn.length,
            parentConn.length,
            Boolean(compatibleConn.motorOutput || parentConn.motorOutput),
            childDef,
            parentDef,
          ));
    const jointType = sanitizeJointTypeForConnectors(
      rawJointType,
      parentConn.type,
      compatibleConn.type,
      parentConn,
      compatibleConn,
    );

    const involvesAxle = parentConn.type === 'AXLE' || compatibleConn.type === 'AXLE';
    const newPart: PlacedPart = {
      instanceId,
      partTypeId: typeId,
      color: partColor,
      parentConnection: {
        parentInstanceId,
        parentConnectorId,
        myConnectorId: compatibleConn.id,
        jointType,
        angleOffset: resolvedAngle,
        slideOffset: resolvedOffset.slideOffset,
        ...(involvesAxle ? { axleSlideMode: 'snapped' as const } : {}),
        flipped: resolvedOffset.flipped,
      },
      secondaryConstraints: [],
    };

    set((prev) => {
      let nextParts: Record<string, PlacedPart> = { ...prev.parts, [instanceId]: newPart };
      let autoNote = '';
      if (prev.autoPinJoinEnabled) {
        const aj = autoJoinNearbyFasteners(nextParts, PARTS_CATALOG, [instanceId]);
        if (aj.joinedCount > 0) {
          nextParts = aj.parts;
          autoNote = `（ピン自動接合: ${aj.joinedCount} 箇所）`;
        }
      }
      nextParts = alignMeshingGearPhases(nextParts, PARTS_CATALOG, [instanceId]);
      const computed = computeWithState(nextParts, 0);
      const nextSubmodels =
        prev.activeSubmodelId && prev.submodels[prev.activeSubmodelId]
          ? {
              ...prev.submodels,
              [prev.activeSubmodelId]: {
                ...prev.submodels[prev.activeSubmodelId],
                memberIds: [
                  ...prev.submodels[prev.activeSubmodelId].memberIds,
                  instanceId,
                ],
              },
            }
          : prev.submodels;
      return {
        parts: nextParts,
        submodels: nextSubmodels,
        selectedInstanceId: instanceId,
        selectedInstanceIds: [instanceId],
        isPlaying: false,
        motionTimeSec: 0,
        dragTarget: null,
        isDirty: false,
        computeVersion: prev.computeVersion + 1,
        computedAssembly: computed,
        statusMessage: {
          type: resolvedOffset.hasCollision ? 'info' : 'success',
          text:
            (resolvedOffset.hasCollision
              ? `${childDef.name} を接続しました（他のパーツと接触しています）。`
              : `${childDef.name} を ${parentDef.name} (${parentConn.label ?? parentConn.id}) にスナップ接続しました。`) +
            autoNote,
        },
      };
    });
  },

  updateParentConnection: (instanceId, patch, recordHistory = false) => {
    const state = get();
    const target = state.parts[instanceId];
    if (!target || !target.parentConnection) return;

    if (recordHistory) {
      state.pushHistorySnapshot();
    }

    set((prev) => {
      const current = prev.parts[instanceId];
      if (!current || !current.parentConnection) return prev;
      const mergedPc = {
        ...current.parentConnection,
        ...patch,
      };
      const parentPart = prev.parts[mergedPc.parentInstanceId];
      const parentConnDef = parentPart
        ? PARTS_CATALOG[parentPart.partTypeId]?.connectors.find(
            (c) => c.id === mergedPc.parentConnectorId,
          )
        : undefined;
      const myConnDef = PARTS_CATALOG[current.partTypeId]?.connectors.find(
        (c) => c.id === mergedPc.myConnectorId,
      );
      if (mergedPc.jointType) {
        mergedPc.jointType = sanitizeJointTypeForConnectors(
          mergedPc.jointType,
          parentConnDef?.type,
          myConnDef?.type,
          parentConnDef,
          myConnDef,
        );
      }
      let nextParts: Record<string, PlacedPart> = {
        ...prev.parts,
        [instanceId]: {
          ...current,
          parentConnection: mergedPc,
        },
      };
      const deltaAngle =
        patch.angleOffset !== undefined
          ? patch.angleOffset - current.parentConnection.angleOffset
          : 0;
      let lockedForCompute: Set<string> | undefined;
      if (Math.abs(deltaAngle) > 1e-7) {
        const freeKids = counterRotateCoaxialFreeChildren(
          nextParts,
          PARTS_CATALOG,
          instanceId,
          deltaAngle,
          prev.computedAssembly.solvedScene,
        );
        nextParts = freeKids.parts;
        const coaxial = propagateCoaxialHingeDelta(
          nextParts,
          PARTS_CATALOG,
          instanceId,
          deltaAngle,
          prev.computedAssembly.solvedScene,
        );
        nextParts = coaxial.parts;
        lockedForCompute = new Set<string>([
          ...coaxial.rotatedIds,
          ...freeKids.counterRotatedIds,
        ]);
        nextParts = propagateManualGearDelta(nextParts, PARTS_CATALOG, instanceId, deltaAngle);
      }

      let computed = computeWithState(nextParts, 0, lockedForCompute);
      if (prev.interferenceEnabled) {
        const beforeCols = detectInterferences(
          prev.parts,
          prev.computedAssembly.solvedScene,
          PARTS_CATALOG,
        );
        const afterCols = detectInterferences(nextParts, computed.solvedScene, PARTS_CATALOG);
        if (hasNewInterferences(beforeCols, afterCols)) {
          return {
            statusMessage: {
              type: 'info',
              text: '他のパーツと接触・干渉するためこれ以上動かせません。',
            },
          };
        }
      }

      if (recordHistory) {
        const subtreeIds = Array.from(collectSubtreeIds(nextParts, instanceId));
        if (prev.autoPinJoinEnabled) {
          const aj = autoJoinNearbyFasteners(nextParts, PARTS_CATALOG, subtreeIds);
          if (aj.joinedCount > 0) {
            nextParts = ensureAtLeastOneGrounded(aj.parts);
          }
        }
        nextParts = alignMeshingGearPhases(nextParts, PARTS_CATALOG, subtreeIds);
        computed = computeWithState(nextParts, 0, lockedForCompute);
      }

      // Auto-detach if a pin or axle slid completely out of the hole
      const updatedChild = nextParts[instanceId];
      const updatedParent = updatedChild?.parentConnection
        ? nextParts[updatedChild.parentConnection.parentInstanceId]
        : undefined;
      if (
        updatedChild &&
        updatedParent &&
        patch.slideOffset !== undefined &&
        isFastenerOutOfHole(updatedParent, updatedChild, PARTS_CATALOG, computed.solvedScene, {
          checkAnyJointType: true,
        })
      ) {
        const solvedChild = computed.solvedScene[instanceId];
        if (solvedChild) {
          updatedChild.rootTransform = matrixToRootTransform(solvedChild.worldMatrix);
        }
        updatedChild.parentConnection = null;
        updatedChild.grounded = false;
        pruneDetachedFastenerSecondaryConstraints(nextParts, PARTS_CATALOG, computed.solvedScene);
        computed = computeWithState(nextParts, 0);
        return {
          isPlaying: false,
          motionTimeSec: 0,
          dragTarget: null,
          isDirty: false,
          computeVersion: prev.computeVersion + 1,
          computedAssembly: computed,
          parts: nextParts,
          statusMessage: {
            type: 'info',
            text: 'ピン・アクスルが穴から外れたためジョイントを解除しました。',
          },
        };
      }
      pruneDetachedFastenerSecondaryConstraints(nextParts, PARTS_CATALOG, computed.solvedScene);

      return {
        isPlaying: false,
        motionTimeSec: 0,
        dragTarget: null,
        isDirty: false,
        computeVersion: prev.computeVersion + 1,
        computedAssembly: computed,
        parts: nextParts,
      };
    });
  },

  updateRootTransform: (instanceId, patch, recordHistory = false) => {
    const state = get();
    const target = state.parts[instanceId];
    if (!target || target.parentConnection) return;

    if (recordHistory) {
      state.pushHistorySnapshot();
    }

    set((prev) => {
      const current = prev.parts[instanceId];
      if (!current || current.parentConnection) return prev;
      const curRoot = current.rootTransform ?? {
        position: [0, 0, 0] as [number, number, number],
        quaternion: [0, 0, 0, 1] as [number, number, number, number],
      };
      let nextParts: Record<string, PlacedPart> = {
        ...prev.parts,
        [instanceId]: {
          ...current,
          rootTransform: {
            position: patch.position ?? curRoot.position,
            quaternion: patch.quaternion ?? curRoot.quaternion,
          },
        },
      };
      let computed = computeWithState(nextParts, 0);

      if (prev.interferenceEnabled) {
        const beforeCols = detectInterferences(
          prev.parts,
          prev.computedAssembly.solvedScene,
          PARTS_CATALOG,
        );
        const afterCols = detectInterferences(nextParts, computed.solvedScene, PARTS_CATALOG);
        if (hasNewInterferences(beforeCols, afterCols)) {
          return {
            statusMessage: {
              type: 'info',
              text: '他のパーツと接触・干渉するため移動を停止しました。',
            },
          };
        }
      }

      if (recordHistory) {
        const subtreeIds = Array.from(collectSubtreeIds(nextParts, instanceId));
        if (prev.autoPinJoinEnabled) {
          const aj = autoJoinNearbyFasteners(nextParts, PARTS_CATALOG, subtreeIds);
          if (aj.joinedCount > 0) {
            nextParts = ensureAtLeastOneGrounded(aj.parts);
          }
        }
        nextParts = alignMeshingGearPhases(nextParts, PARTS_CATALOG, subtreeIds);
        computed = computeWithState(nextParts, 0);
      }

      return {
        isPlaying: false,
        motionTimeSec: 0,
        dragTarget: null,
        isDirty: false,
        computeVersion: prev.computeVersion + 1,
        computedAssembly: computed,
        parts: nextParts,
      };
    });
  },

  finalizeRootTransform: (instanceId) => {
    const state = get();
    if (!state.parts[instanceId]) return;
    let nextParts = cloneParts(state.parts);
    const subtreeIds = Array.from(collectSubtreeIds(nextParts, instanceId));
    let autoJoinedCount = 0;
    const prunedCount = pruneDetachedFastenerSecondaryConstraints(
      nextParts,
      PARTS_CATALOG,
      state.computedAssembly.solvedScene,
    );
    if (state.autoPinJoinEnabled) {
      const aj = autoJoinNearbyFasteners(nextParts, PARTS_CATALOG, subtreeIds);
      if (aj.joinedCount > 0) {
        nextParts = ensureAtLeastOneGrounded(aj.parts);
        autoJoinedCount = aj.joinedCount;
      }
    }
    const aligned = alignMeshingGearPhases(nextParts, PARTS_CATALOG, subtreeIds);
    if (aligned !== nextParts || autoJoinedCount > 0 || prunedCount > 0) {
      const computed = computeWithState(aligned, 0);
      set((prev) => ({
        parts: aligned,
        isPlaying: false,
        motionTimeSec: 0,
        dragTarget: null,
        isDirty: false,
        computeVersion: prev.computeVersion + 1,
        computedAssembly: computed,
        ...(autoJoinedCount > 0
          ? {
              statusMessage: {
                type: 'success' as const,
                text: `位置を確定し、ピン自動接合を行いました（${autoJoinedCount} 箇所）。`,
              },
            }
          : {}),
      }));
    }
  },

  updatePartDriver: (instanceId, driver) => {
    const state = get();
    if (!state.parts[instanceId]) return;
    const resolvedTarget =
      driver !== null
        ? (resolveCoaxialDriveTarget(
            instanceId,
            state.parts,
            PARTS_CATALOG,
            state.computedAssembly.solvedScene,
          ) ?? instanceId)
        : instanceId;
    state.pushHistorySnapshot();
    set((prev) => {
      const nextParts: Record<string, PlacedPart> = {
        ...prev.parts,
        [resolvedTarget]: {
          ...prev.parts[resolvedTarget],
          driver,
        },
      };
      if (resolvedTarget !== instanceId && prev.parts[instanceId]?.driver) {
        nextParts[instanceId] = {
          ...prev.parts[instanceId],
          driver: null,
        };
      }
      const computed =
        prev.motionStudyMode === 'timeline'
          ? computeMotionFrameForState({ ...prev, parts: nextParts }, prev.motionTimeSec)
          : computeWithState(nextParts, prev.motionTimeSec);
      let nextSelectedTrackId = prev.selectedMotionTrackId;
      if (nextSelectedTrackId) {
        const drivenIds = getDrivenInstanceIdSet(nextParts, PARTS_CATALOG);
        const selTrack = prev.motionTimelineTracks.find((t) => t.id === nextSelectedTrackId);
        if (!selTrack || !drivenIds.has(selTrack.instanceId)) {
          nextSelectedTrackId = null;
        }
      }
      return {
        parts: nextParts,
        selectedMotionTrackId: nextSelectedTrackId,
        isDirty: false,
        computeVersion: prev.computeVersion + 1,
        computedAssembly: computed,
      };
    });
  },

  updatePartColor: (instanceId, color) => {
    const target = get().parts[instanceId];
    if (!target) return;
    const validColor = resolveValidColorHex(target.partTypeId, color);
    get().pushHistorySnapshot();
    set((prev) => ({
      parts: {
        ...prev.parts,
        [instanceId]: { ...prev.parts[instanceId], color: validColor },
      },
    }));
  },

  deletePart: (instanceId) => {
    const state = get();
    if (!state.parts[instanceId]) return;
    state.pushHistorySnapshot();

    const toDelete = collectSubtreeIds(state.parts, instanceId);
    const nextParts: Record<string, PlacedPart> = {};
    for (const [id, part] of Object.entries(state.parts)) {
      if (toDelete.has(id)) continue;
      nextParts[id] = {
        ...part,
        secondaryConstraints: part.secondaryConstraints.filter(
          (sc) => !toDelete.has(sc.targetInstanceId),
        ),
      };
    }

    const finalParts = ensureAtLeastOneGrounded(nextParts);
    const computed = computeWithState(finalParts, 0);
    set((prev) => {
      const pruned = pruneSubmodelsForParts(prev.submodels, finalParts, prev.activeSubmodelId);
      const prunedTracks = prev.motionTimelineTracks.filter((t) => Boolean(finalParts[t.instanceId]));
      const nextSelectedTrackId =
        prev.selectedMotionTrackId && prunedTracks.some((t) => t.id === prev.selectedMotionTrackId)
          ? prev.selectedMotionTrackId
          : null;
      return {
        parts: finalParts,
        submodels: pruned.submodels,
        activeSubmodelId: pruned.activeSubmodelId,
        motionTimelineTracks: prunedTracks,
        selectedMotionTrackId: nextSelectedTrackId,
        contextMenu: null,
        isPlaying: false,
        motionTimeSec: 0,
        dragTarget: null,
        groupDrag: null,
        isDirty: false,
        computeVersion: prev.computeVersion + 1,
        computedAssembly: computed,
        movingInstanceId:
          state.movingInstanceId && toDelete.has(state.movingInstanceId)
            ? null
            : state.movingInstanceId,
        moveMode:
          state.movingInstanceId && toDelete.has(state.movingInstanceId)
            ? null
            : state.moveMode,
        selectedInstanceId:
          state.selectedInstanceId && toDelete.has(state.selectedInstanceId)
            ? null
            : state.selectedInstanceId,
        selectedInstanceIds: state.selectedInstanceIds.filter((id) => !toDelete.has(id)),
        mateFirstSelection:
          state.mateFirstSelection && toDelete.has(state.mateFirstSelection.instanceId)
            ? null
            : state.mateFirstSelection,
        statusMessage: {
          type: 'info',
          text: `${toDelete.size} 個のパーツを削除しました。`,
        },
      };
    });
  },

  startPlacingPart: (partTypeId, mode = 'click') => {
    const def = PARTS_CATALOG[partTypeId];
    set((s) => ({
      activePartTypeId: partTypeId,
      activeColor: resolveValidColorHex(partTypeId, s.activeColor),
      toolMode: 'place',
      placeMode: mode,
      movingInstanceId: null,
      moveMode: null,
      groupDrag: null,
      contextMenu: null,
      mateFirstSelection: null,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      placeConnectorIndex: 0,
      placeAngleOffset: 0,
      placeSlideOffset: 0,
      placeFlipped: false,
      placeOrientationQuat: [0, 0, 0, 1],
      statusMessage: {
        type: 'info',
        text:
          mode === 'drag'
            ? `${def?.name ?? partTypeId} をドラッグ中: 3Dビュー内で離すと配置・スナップ（矢印キーで回転、Tabで穴切替）`
            : `${def?.name ?? partTypeId} を配置中: 左クリックで配置 / 右クリック・Escで終了 / 矢印キーで回転`,
      },
    }));
  },

  startMovingPart: (instanceId, mode = 'click') => {
    const state = get();
    const part = state.parts[instanceId];
    if (!part) return;

    const def = PARTS_CATALOG[part.partTypeId];
    const pc = part.parentConnection;
    const myIdx = pc && def ? Math.max(0, def.connectors.findIndex((c) => c.id === pc.myConnectorId)) : 0;
    const solvedQuat: [number, number, number, number] =
      state.computedAssembly.solvedScene[instanceId]?.worldTransform.quaternion ??
      part.rootTransform?.quaternion ??
      [0, 0, 0, 1];

    set({
      toolMode: 'select',
      movingInstanceId: instanceId,
      moveMode: mode,
      groupDrag: null,
      contextMenu: null,
      selectedInstanceId: instanceId,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      isPlaying: false,
      motionTimeSec: 0,
      placeConnectorIndex: myIdx,
      placeAngleOffset: pc?.angleOffset ?? 0,
      placeSlideOffset: pc?.slideOffset ?? 0,
      placeFlipped: Boolean(pc?.flipped),
      placeOrientationQuat: [solvedQuat[0], solvedQuat[1], solvedQuat[2], solvedQuat[3]],
      statusMessage: {
        type: 'info',
        text:
          mode === 'drag'
            ? `${def?.name ?? instanceId} をドラッグ移動中: コネクタに近づけて離すとスナップ（矢印キーで回転、Tabで穴切替）`
            : `${def?.name ?? instanceId} を移動中: クリックで配置・スナップ（矢印キーで回転、Tabで穴切替、Escでキャンセル）`,
      },
    });
  },

  cancelMovingPart: () =>
    set({
      movingInstanceId: null,
      moveMode: null,
      statusMessage: { type: 'info', text: '移動をキャンセルしました。' },
    }),

  commitMoveToConnector: (parentInstanceId, parentConnectorId, myConnectorId, overrides) => {
    const state = get();
    const movingId = state.movingInstanceId;
    if (!movingId) return;

    const movingPart = state.parts[movingId];
    const parentPart = state.parts[parentInstanceId];
    if (!movingPart || !parentPart) return;

    const solvedScene = state.computedAssembly.solvedScene;
    const { movingGroupIds, detachesFromGrounded } = getMovingGroupIdsForMoveTool(
      state.parts,
      movingId,
      solvedScene,
    );
    if (movingGroupIds.has(parentInstanceId)) {
      set({
        statusMessage: { type: 'error', text: '同じ連結グループのパーツには接続できません。' },
      });
      return;
    }

    const parentDef = PARTS_CATALOG[parentPart.partTypeId];
    const movingDef = PARTS_CATALOG[movingPart.partTypeId];
    const parentConn = parentDef?.connectors.find((c) => c.id === parentConnectorId);
    if (!parentDef || !movingDef || !parentConn) return;

    const chosenConn = myConnectorId
      ? movingDef.connectors.find((c) => c.id === myConnectorId)
      : pickCompatibleConnector(movingDef.connectors, parentConn.type, state.placeConnectorIndex);

    if (!chosenConn) return;

    if (!areConnectorsCompatible(parentConn.type, chosenConn.type)) {
      set({
        statusMessage: {
          type: 'error',
          text: formatConnectorMismatchReason(parentConn.type, chosenConn.type),
        },
      });
      return;
    }

    const filteredParts: Record<string, PlacedPart> = {};
    for (const [id, p] of Object.entries(state.parts)) {
      if (!movingGroupIds.has(id)) filteredParts[id] = p;
    }

    const desiredAngle = state.placeAngleOffset;
    const desiredFlipped = overrides?.flipped ?? state.placeFlipped;
    const isPinMate =
      (parentConn.type === 'PIN' && chosenConn.type === 'PIN_HOLE') ||
      (parentConn.type === 'PIN_HOLE' && chosenConn.type === 'PIN');
    const pinIsParent = parentConn.type === 'PIN';
    const baseSlide = isPinMate
      ? (() => {
          const flush = computeFlushPinSlideOffset(
            pinIsParent ? parentConn : chosenConn,
            pinIsParent ? movingDef : parentDef,
            pinIsParent,
          );
          return pinIsParent || !desiredFlipped ? flush : -flush;
        })()
      : 0;
    const desiredSlide = overrides?.slideOffset ?? (isPinMate ? baseSlide : state.placeSlideOffset);

    const resolvedOffset =
      state.interferenceEnabled && (overrides?.slideOffset === undefined || overrides?.rejectOnCollision)
        ? findCollisionFreeConnectorOffset(
            filteredParts,
            PARTS_CATALOG,
            movingPart.partTypeId,
            movingPart.color,
            parentInstanceId,
            parentConnectorId,
            chosenConn.id,
            desiredAngle,
            desiredSlide,
            desiredFlipped,
            {
              movingInstanceId: movingId,
              movingGroupIds,
              fullParts: state.parts,
              baseSolvedScene: solvedScene,
            },
          )
        : { slideOffset: desiredSlide, flipped: desiredFlipped, angleOffset: desiredAngle, hasCollision: false };

    if (
      state.interferenceEnabled &&
      (overrides?.rejectOnCollision || overrides?.slideOffset === undefined) &&
      resolvedOffset.hasCollision
    ) {
      set({
        statusMessage: {
          type: 'error',
          text: '他のパーツと接触・干渉するためこの位置には移動・接続できません。',
        },
      });
      return;
    }

    state.pushHistorySnapshot();
    let nextParts = cloneParts(state.parts);
    pruneCrossBoundarySecondaryConstraints(nextParts, movingGroupIds);
    if (!detachesFromGrounded && nextParts[movingId]?.parentConnection) {
      nextParts = rerootSubtreeAt(nextParts, PARTS_CATALOG, movingId);
    }

    let resolvedAngle = resolvedOffset.angleOffset;
    let multiPinMatched = 1;
    const isMultiPinToHole =
      movingDef.connectors.filter((c) => c.type === 'PIN').length >= 2 &&
      (parentConn.type === 'PIN_HOLE' || parentConn.type === 'AXLE_HOLE');
    if (isMultiPinToHole) {
      const mp = findBestMultiPinAngleOffset(
        parentPart,
        parentConnectorId,
        movingPart.partTypeId,
        chosenConn.id,
        PARTS_CATALOG,
        filteredParts,
        desiredAngle,
        resolvedOffset.slideOffset,
        resolvedOffset.flipped,
      );
      resolvedAngle = mp.angleOffset;
      multiPinMatched = mp.matchedPinCount;
    }

    const parentConnWorldMatrix = solvedScene[parentInstanceId]?.connectors[parentConnectorId]?.worldMatrix;
    const movingConnWorldMatrix = solvedScene[movingId]?.connectors[chosenConn.id]?.worldMatrix;
    const deltaMatrix =
      parentConnWorldMatrix && movingConnWorldMatrix
        ? computeConnectorSnapDelta(
            parentConnWorldMatrix,
            movingConnWorldMatrix,
            resolvedAngle,
            {
              slideOffsetMm: resolvedOffset.slideOffset,
              flipZ: Boolean(resolvedOffset.flipped),
              order: 'rollThenFlip',
            },
          )
        : null;

    const existingJointType =
      movingPart.parentConnection?.jointType &&
      movingPart.parentConnection.jointType !== 'rigid'
        ? movingPart.parentConnection.jointType
        : undefined;
    const rawJointType =
      multiPinMatched >= 2
        ? 'rigid'
        : existingJointType ??
          inferDefaultJointType(
            chosenConn.type,
            parentConn.type,
            movingDef.category,
            chosenConn.length,
            parentConn.length,
            Boolean(chosenConn.motorOutput || parentConn.motorOutput),
            movingDef,
            parentDef,
          );
    const sanitizedJointType = sanitizeJointTypeForConnectors(
      rawJointType,
      parentConn.type,
      chosenConn.type,
      parentConn,
      chosenConn,
    );
    const involvesAxle = parentConn.type === 'AXLE' || chosenConn.type === 'AXLE';

    nextParts[movingId] = {
      ...nextParts[movingId],
      grounded: false,
      rootTransform: undefined,
      parentConnection: {
        parentInstanceId,
        parentConnectorId,
        myConnectorId: chosenConn.id,
        jointType: sanitizedJointType,
        angleOffset: resolvedAngle,
        slideOffset: resolvedOffset.slideOffset,
        ...(involvesAxle ? { axleSlideMode: 'snapped' as const } : {}),
        flipped: resolvedOffset.flipped,
      },
    };
    if (deltaMatrix) {
      applyDeltaToExtraRoots(nextParts, movingGroupIds, movingId, deltaMatrix, solvedScene);
    }
    let finalParts = ensureAtLeastOneGrounded(nextParts);
    let autoJoinedCount = 0;
    if (state.autoPinJoinEnabled) {
      const aj = autoJoinNearbyFasteners(finalParts, PARTS_CATALOG, Array.from(movingGroupIds));
      if (aj.joinedCount > 0) {
        finalParts = ensureAtLeastOneGrounded(aj.parts);
        autoJoinedCount = aj.joinedCount;
      }
    }
    finalParts = alignMeshingGearPhases(finalParts, PARTS_CATALOG, Array.from(movingGroupIds));
    const computed = computeWithState(finalParts, 0);

    set((prev) => ({
      parts: finalParts,
      movingInstanceId: null,
      moveMode: null,
      groupDrag: null,
      selectedInstanceId: movingId,
      selectedInstanceIds: [movingId],
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: {
        type: 'success',
        text:
          (movingGroupIds.size > 1
            ? `${movingGroupIds.size} 個の連結パーツを ${parentDef.name} に剛体移動・再接続しました。`
            : `${movingDef.name} を ${parentDef.name} に移動・再接続しました。`) +
          (autoJoinedCount > 0 ? `（ピン自動接合: ${autoJoinedCount} 箇所）` : ''),
      },
    }));
  },

  commitMoveToRootPosition: (position, quaternionOverride) => {
    const state = get();
    const movingId = state.movingInstanceId;
    if (!movingId || !state.parts[movingId]) return;

    const solvedScene = state.computedAssembly.solvedScene;
    const { movingGroupIds, detachesFromGrounded } = getMovingGroupIdsForMoveTool(
      state.parts,
      movingId,
      solvedScene,
    );
    const oldMovingMatrix = solvedScene[movingId]?.worldMatrix.clone() ?? new THREE.Matrix4();

    let previewParts = cloneParts(state.parts);
    pruneCrossBoundarySecondaryConstraints(previewParts, movingGroupIds);
    if (!detachesFromGrounded && previewParts[movingId]?.parentConnection) {
      previewParts = rerootSubtreeAt(previewParts, PARTS_CATALOG, movingId);
    }

    const angle = state.placeAngleOffset;
    const qz = Math.sin(angle / 2);
    const qw = Math.cos(angle / 2);
    const nextQuat: [number, number, number, number] = quaternionOverride ?? [0, 0, qz, qw];
    previewParts[movingId] = {
      ...previewParts[movingId],
      parentConnection: null,
      rootTransform: {
        position,
        quaternion: nextQuat,
      },
    };

    const newMovingMatrix = new THREE.Matrix4().compose(
      new THREE.Vector3(position[0], position[1], position[2]),
      new THREE.Quaternion(...nextQuat).normalize(),
      new THREE.Vector3(1, 1, 1),
    );
    const deltaMatrix = newMovingMatrix.multiply(oldMovingMatrix.invert());
    applyDeltaToExtraRoots(previewParts, movingGroupIds, movingId, deltaMatrix, solvedScene);

    if (state.interferenceEnabled) {
      const probeSolved = solveSceneGraph(previewParts, PARTS_CATALOG);
      if (hasGroupInterference(movingGroupIds, previewParts, probeSolved, PARTS_CATALOG)) {
        set({
          statusMessage: {
            type: 'error',
            text: '他のパーツと接触・干渉するためこの位置には移動できません。',
          },
        });
        return;
      }
    }

    state.pushHistorySnapshot();
    let finalParts = ensureAtLeastOneGrounded(previewParts);
    let autoJoinedCount = 0;
    if (state.autoPinJoinEnabled) {
      const aj = autoJoinNearbyFasteners(finalParts, PARTS_CATALOG, Array.from(movingGroupIds));
      if (aj.joinedCount > 0) {
        finalParts = ensureAtLeastOneGrounded(aj.parts);
        autoJoinedCount = aj.joinedCount;
      }
    }
    finalParts = alignMeshingGearPhases(finalParts, PARTS_CATALOG, Array.from(movingGroupIds));
    const computed = computeWithState(finalParts, 0);
    set((prev) => ({
      parts: finalParts,
      movingInstanceId: null,
      moveMode: null,
      groupDrag: null,
      selectedInstanceId: movingId,
      selectedInstanceIds: [movingId],
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: {
        type: 'success',
        text:
          (movingGroupIds.size > 1
            ? `${movingGroupIds.size} 個の連結パーツを新しい位置へ剛体移動しました。`
            : 'パーツを新しい位置へ移動しました。') +
          (autoJoinedCount > 0 ? `（ピン自動接合: ${autoJoinedCount} 箇所）` : ''),
      },
    }));
  },

  replacePartType: (instanceId, newPartTypeId) => {
    const state = get();
    const target = state.parts[instanceId];
    const oldDef = target ? PARTS_CATALOG[target.partTypeId] : undefined;
    const newDef = PARTS_CATALOG[newPartTypeId];
    if (!target || !oldDef || !newDef || target.partTypeId === newPartTypeId) return;

    const prevSolved = state.computedAssembly.solvedScene;
    const nextParts = cloneParts(state.parts);
    const replaced = nextParts[instanceId];
    replaced.partTypeId = newPartTypeId;
    replaced.color = resolveValidColorHex(newPartTypeId, replaced.color);

    let detachedCount = 0;
    const usedNewConnIds = new Set<string>();
    const pickNearestCompatibleConn = (
      otherConnType: ConnectorDef['type'],
      preferredOldConnId: string,
      avoidUsed: boolean,
    ): ConnectorDef | undefined => {
      // Prefer exact same connectorId on the new part if compatible
      const sameIdConn = newDef.connectors.find(
        (c) =>
          c.id === preferredOldConnId &&
          areConnectorsCompatible(otherConnType, c.type) &&
          (!avoidUsed || !usedNewConnIds.has(c.id)),
      );
      if (sameIdConn) return sameIdConn;

      const oldConn = oldDef.connectors.find((c) => c.id === preferredOldConnId);
      const exactMatches = newDef.connectors.filter(
        (c) =>
          isExactMatingPair(otherConnType, c.type) && (!avoidUsed || !usedNewConnIds.has(c.id)),
      );
      const allMatches = newDef.connectors.filter(
        (c) =>
          areConnectorsCompatible(otherConnType, c.type) &&
          (!avoidUsed || !usedNewConnIds.has(c.id)),
      );
      const pool = exactMatches.length > 0 ? exactMatches : allMatches;
      if (pool.length === 0) return undefined;
      if (!oldConn) return pool[0];
      return [...pool].sort((a, b) => {
        const da = Math.hypot(
          a.localPosition[0] - oldConn.localPosition[0],
          a.localPosition[1] - oldConn.localPosition[1],
          a.localPosition[2] - oldConn.localPosition[2],
        );
        const db = Math.hypot(
          b.localPosition[0] - oldConn.localPosition[0],
          b.localPosition[1] - oldConn.localPosition[1],
          b.localPosition[2] - oldConn.localPosition[2],
        );
        return da - db;
      })[0];
    };

    if (replaced.parentConnection) {
      const pc = replaced.parentConnection;
      const parentPart = nextParts[pc.parentInstanceId];
      const parentDef = parentPart ? PARTS_CATALOG[parentPart.partTypeId] : undefined;
      const parentConn = parentDef?.connectors.find((c) => c.id === pc.parentConnectorId);
      const mappedConn = parentConn
        ? pickNearestCompatibleConn(parentConn.type, pc.myConnectorId, false)
        : undefined;
      if (!parentDef || !parentConn || !mappedConn) {
        // Gracefully detach incompatible parent joint preserving world pose
        const worldSolved = prevSolved[instanceId];
        if (worldSolved) {
          replaced.rootTransform = matrixToRootTransform(worldSolved.worldMatrix);
        }
        replaced.parentConnection = null;
        detachedCount += 1;
      } else {
        usedNewConnIds.add(mappedConn.id);
        pc.myConnectorId = mappedConn.id;
        const rawJt = inferDefaultJointType(
          mappedConn.type,
          parentConn.type,
          newDef.category,
          mappedConn.length,
          parentConn.length,
          Boolean(mappedConn.motorOutput || parentConn.motorOutput),
          newDef,
          parentDef,
        );
        pc.jointType = sanitizeJointTypeForConnectors(
          rawJt,
          parentConn.type,
          mappedConn.type,
          parentConn,
          mappedConn,
        );
        const isPinMate =
          (parentConn.type === 'PIN' && mappedConn.type === 'PIN_HOLE') ||
          (parentConn.type === 'PIN_HOLE' && mappedConn.type === 'PIN');
        if (isPinMate) {
          const pinIsParent = parentConn.type === 'PIN';
          const flush = computeFlushPinSlideOffset(
            pinIsParent ? parentConn : mappedConn,
            pinIsParent ? newDef : parentDef,
            pinIsParent,
          );
          pc.slideOffset = pinIsParent || !pc.flipped ? flush : -flush;
        } else if (newDef.category === 'pin' || oldDef.category === 'pin') {
          pc.slideOffset = 0;
        }
      }
    }

    const childIds: string[] = [];
    for (const child of Object.values(nextParts)) {
      if (child.parentConnection?.parentInstanceId !== instanceId) continue;
      childIds.push(child.instanceId);
      const cPc = child.parentConnection;
      const childDef = PARTS_CATALOG[child.partTypeId];
      const childConn = childDef?.connectors.find((c) => c.id === cPc.myConnectorId);
      const mappedParentConn = childConn
        ? pickNearestCompatibleConn(childConn.type, cPc.parentConnectorId, true) ??
          pickNearestCompatibleConn(childConn.type, cPc.parentConnectorId, false)
        : undefined;
      if (!childDef || !childConn || !mappedParentConn) {
        // Gracefully detach incompatible child joint preserving world pose
        const childSolved = prevSolved[child.instanceId];
        if (childSolved) {
          child.rootTransform = matrixToRootTransform(childSolved.worldMatrix);
        }
        child.parentConnection = null;
        detachedCount += 1;
        continue;
      }
      usedNewConnIds.add(mappedParentConn.id);
      cPc.parentConnectorId = mappedParentConn.id;
      const rawChildJt = inferDefaultJointType(
        childConn.type,
        mappedParentConn.type,
        childDef.category,
        childConn.length,
        mappedParentConn.length,
        Boolean(childConn.motorOutput || mappedParentConn.motorOutput),
        childDef,
        newDef,
      );
      cPc.jointType = sanitizeJointTypeForConnectors(
        rawChildJt,
        mappedParentConn.type,
        childConn.type,
        mappedParentConn,
        childConn,
      );
      const isPinMate =
        (mappedParentConn.type === 'PIN' && childConn.type === 'PIN_HOLE') ||
        (mappedParentConn.type === 'PIN_HOLE' && childConn.type === 'PIN');
      if (isPinMate) {
        const pinIsParent = mappedParentConn.type === 'PIN';
        const flush = computeFlushPinSlideOffset(
          pinIsParent ? mappedParentConn : childConn,
          pinIsParent ? childDef : newDef,
          pinIsParent,
        );
        cPc.slideOffset = pinIsParent || !cPc.flipped ? flush : -flush;
      } else if (newDef.category === 'pin' || oldDef.category === 'pin') {
        cPc.slideOffset = 0;
      }
    }

    // Remap secondaryConstraints owned by or targeting `instanceId`, removing any without a valid replacement
    for (const p of Object.values(nextParts)) {
      if (p.secondaryConstraints.length === 0) continue;
      if (p.instanceId === instanceId) {
        p.secondaryConstraints = p.secondaryConstraints.filter((sc) => {
          const targetPart = nextParts[sc.targetInstanceId];
          const targetConn = targetPart
            ? PARTS_CATALOG[targetPart.partTypeId]?.connectors.find(
                (c) => c.id === sc.targetConnectorId,
              )
            : undefined;
          const mapped = targetConn
            ? pickNearestCompatibleConn(targetConn.type, sc.myConnectorId, true) ??
              pickNearestCompatibleConn(targetConn.type, sc.myConnectorId, false)
            : undefined;
          if (!mapped) {
            detachedCount += 1;
            return false;
          }
          usedNewConnIds.add(mapped.id);
          sc.myConnectorId = mapped.id;
          return true;
        });
      } else {
        p.secondaryConstraints = p.secondaryConstraints.filter((sc) => {
          if (sc.targetInstanceId !== instanceId) return true;
          const ownerConn = PARTS_CATALOG[p.partTypeId]?.connectors.find(
            (c) => c.id === sc.myConnectorId,
          );
          const mapped = ownerConn
            ? pickNearestCompatibleConn(ownerConn.type, sc.targetConnectorId, true) ??
              pickNearestCompatibleConn(ownerConn.type, sc.targetConnectorId, false)
            : undefined;
          if (!mapped) {
            detachedCount += 1;
            return false;
          }
          usedNewConnIds.add(mapped.id);
          sc.targetConnectorId = mapped.id;
          return true;
        });
      }
    }

    const finalParts = alignMeshingGearPhases(nextParts, PARTS_CATALOG, [instanceId, ...childIds]);
    const computed = computeWithState(finalParts, 0);

    state.pushHistorySnapshot();
    set((prev) => ({
      parts: finalParts,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: {
        type: 'success',
        text:
          detachedCount > 0
            ? `${oldDef.name} を ${newDef.name} に置き換えました（非互換の接続 ${detachedCount} 件を解除）。`
            : `${oldDef.name} を ${newDef.name} に置き換えました。`,
      },
    }));
  },

  replaceSelectedPartsType: (newPartTypeId) => {
    const state = get();
    const newDef = PARTS_CATALOG[newPartTypeId];
    if (!newDef) return;
    const ids =
      state.selectedInstanceIds.length > 0
        ? state.selectedInstanceIds
        : state.selectedInstanceId
          ? [state.selectedInstanceId]
          : [];
    const targets = ids.filter(
      (id) => state.parts[id] && state.parts[id].partTypeId !== newPartTypeId,
    );
    if (targets.length === 0) return;

    state.pushHistorySnapshot();
    let totalReplaced = 0;
    let totalDetached = 0;
    const prevSolved = state.computedAssembly.solvedScene;
    const nextParts = cloneParts(state.parts);
    const affectedIds: string[] = [];

    for (const instanceId of targets) {
      const replaced = nextParts[instanceId];
      const oldDef = replaced ? PARTS_CATALOG[replaced.partTypeId] : undefined;
      if (!replaced || !oldDef) continue;
      replaced.partTypeId = newPartTypeId;
      replaced.color = resolveValidColorHex(newPartTypeId, replaced.color);
      totalReplaced += 1;
      affectedIds.push(instanceId);

      const used = new Set<string>();
      const pick = (otherType: ConnectorDef['type'], oldId: string, avoidUsed: boolean) => {
        const same = newDef.connectors.find(
          (c) =>
            c.id === oldId &&
            areConnectorsCompatible(otherType, c.type) &&
            (!avoidUsed || !used.has(c.id)),
        );
        if (same) return same;
        const pool = newDef.connectors.filter(
          (c) => areConnectorsCompatible(otherType, c.type) && (!avoidUsed || !used.has(c.id)),
        );
        return pool[0];
      };

      if (replaced.parentConnection) {
        const pc = replaced.parentConnection;
        const parentPart = nextParts[pc.parentInstanceId];
        const parentDef = parentPart ? PARTS_CATALOG[parentPart.partTypeId] : undefined;
        const parentConn = parentDef?.connectors.find((c) => c.id === pc.parentConnectorId);
        const mapped = parentConn ? pick(parentConn.type, pc.myConnectorId, false) : undefined;
        if (!parentDef || !parentConn || !mapped) {
          if (prevSolved[instanceId]) {
            replaced.rootTransform = matrixToRootTransform(prevSolved[instanceId].worldMatrix);
          }
          replaced.parentConnection = null;
          totalDetached += 1;
        } else {
          used.add(mapped.id);
          pc.myConnectorId = mapped.id;
          pc.jointType = sanitizeJointTypeForConnectors(
            inferDefaultJointType(
              mapped.type,
              parentConn.type,
              newDef.category,
              mapped.length,
              parentConn.length,
              Boolean(mapped.motorOutput || parentConn.motorOutput),
              newDef,
              parentDef,
            ),
            parentConn.type,
            mapped.type,
            parentConn,
            mapped,
          );
        }
      }

      for (const child of Object.values(nextParts)) {
        if (child.parentConnection?.parentInstanceId !== instanceId) continue;
        affectedIds.push(child.instanceId);
        const cPc = child.parentConnection;
        const childDef = PARTS_CATALOG[child.partTypeId];
        const childConn = childDef?.connectors.find((c) => c.id === cPc.myConnectorId);
        const mapped = childConn
          ? pick(childConn.type, cPc.parentConnectorId, true) ??
            pick(childConn.type, cPc.parentConnectorId, false)
          : undefined;
        if (!childDef || !childConn || !mapped) {
          if (prevSolved[child.instanceId]) {
            child.rootTransform = matrixToRootTransform(prevSolved[child.instanceId].worldMatrix);
          }
          child.parentConnection = null;
          totalDetached += 1;
        } else {
          used.add(mapped.id);
          cPc.parentConnectorId = mapped.id;
        }
      }
    }

    const finalParts = alignMeshingGearPhases(nextParts, PARTS_CATALOG, affectedIds);
    const computed = computeWithState(finalParts, 0);
    set((prev) => ({
      parts: finalParts,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: {
        type: 'success',
        text:
          totalDetached > 0
            ? `${totalReplaced} 個のパーツを ${newDef.name} に置き換えました（非互換の接続 ${totalDetached} 件を解除）。`
            : `${totalReplaced} 個のパーツを ${newDef.name} に置き換えました。`,
      },
    }));
  },

  copySelectedParts: () => {
    const state = get();
    const ids =
      state.selectedInstanceIds.length > 0
        ? state.selectedInstanceIds
        : state.selectedInstanceId
          ? [state.selectedInstanceId]
          : [];
    const validIds = ids.filter((id) => Boolean(state.parts[id]));
    if (validIds.length === 0) return;

    const selectedSet = new Set(validIds);
    const solvedScene = state.computedAssembly.solvedScene;
    const copied = validIds.map((id) => {
      const p = state.parts[id];
      const solved = solvedScene[id];
      const pos: [number, number, number] = solved
        ? [...solved.worldTransform.position]
        : [...(p.rootTransform?.position ?? [0, 0, 0])];
      const quat: [number, number, number, number] = solved
        ? [...solved.worldTransform.quaternion]
        : [...(p.rootTransform?.quaternion ?? [0, 0, 0, 1])];
      const parentInSet =
        p.parentConnection && selectedSet.has(p.parentConnection.parentInstanceId);
      return {
        tempKey: id,
        partTypeId: p.partTypeId,
        color: p.color,
        worldPos: pos,
        worldQuat: quat,
        ...(parentInSet && p.parentConnection
          ? {
              parentTempKey: p.parentConnection.parentInstanceId,
              parentConnection: { ...p.parentConnection },
            }
          : {}),
      };
    });

    set({
      clipboard: { parts: copied },
      statusMessage: {
        type: 'info',
        text:
          copied.length === 1
            ? `${PARTS_CATALOG[copied[0].partTypeId]?.name ?? copied[0].partTypeId} をコピーしました（Ctrl+V で同じ向きのまま自由配置）`
            : `${copied.length} 個のパーツをコピーしました（Ctrl+V で貼り付け）`,
      },
    });
  },

  pasteCopiedParts: () => {
    const state = get();
    const clip = state.clipboard;
    if (!clip || clip.parts.length === 0) return;

    state.pushHistorySnapshot();

    if (clip.parts.length === 1) {
      const item = clip.parts[0];
      const def = PARTS_CATALOG[item.partTypeId];
      if (!def) return;
      const newId = createInstanceId(def.category);
      const offsetPos: [number, number, number] = [
        item.worldPos[0] + STUD_PITCH * 2,
        item.worldPos[1],
        item.worldPos[2],
      ];
      const nextParts: Record<string, PlacedPart> = {
        ...cloneParts(state.parts),
        [newId]: {
          instanceId: newId,
          partTypeId: item.partTypeId,
          color: item.color,
          grounded: false,
          parentConnection: null,
          rootTransform: {
            position: offsetPos,
            quaternion: [...item.worldQuat],
          },
          secondaryConstraints: [],
        },
      };
      const finalParts = ensureAtLeastOneGrounded(nextParts);
      const computed = computeWithState(finalParts, 0);

      set((prev) => ({
        parts: finalParts,
        activePartTypeId: item.partTypeId,
        activeColor: item.color,
        toolMode: 'select',
        movingInstanceId: newId,
        moveMode: 'click',
        placeMode: null,
        groupDrag: null,
        contextMenu: null,
        selectedInstanceId: newId,
        selectedInstanceIds: [newId],
        jointDraft: { ...INITIAL_JOINT_DRAFT },
        isPlaying: false,
        motionTimeSec: 0,
        placeConnectorIndex: 0,
        placeAngleOffset: 0,
        placeSlideOffset: 0,
        placeFlipped: false,
        placeOrientationQuat: [...item.worldQuat],
        isDirty: false,
        computeVersion: prev.computeVersion + 1,
        computedAssembly: computed,
        statusMessage: {
          type: 'info',
          text: `${def.name} を同じ向きで貼り付け中: クリックで自由配置（矢印キーで回転、Escでその場に確定）`,
        },
      }));
      return;
    }

    // Multi-part paste preserving all relative positions, orientations, and internal joints
    const idMap = new Map<string, string>();
    const nextParts = cloneParts(state.parts);
    const createdIds: string[] = [];

    for (const item of clip.parts) {
      const def = PARTS_CATALOG[item.partTypeId];
      if (!def) continue;
      const newId = createInstanceId(def.category);
      idMap.set(item.tempKey, newId);
      createdIds.push(newId);
    }

    for (const item of clip.parts) {
      const newId = idMap.get(item.tempKey);
      if (!newId) continue;
      const mappedParentId = item.parentTempKey ? idMap.get(item.parentTempKey) : undefined;
      if (mappedParentId && item.parentConnection) {
        nextParts[newId] = {
          instanceId: newId,
          partTypeId: item.partTypeId,
          color: item.color,
          grounded: false,
          parentConnection: {
            ...item.parentConnection,
            parentInstanceId: mappedParentId,
          },
          secondaryConstraints: [],
        };
      } else {
        nextParts[newId] = {
          instanceId: newId,
          partTypeId: item.partTypeId,
          color: item.color,
          grounded: false,
          parentConnection: null,
          rootTransform: {
            position: [
              item.worldPos[0] + STUD_PITCH * 2,
              item.worldPos[1],
              item.worldPos[2],
            ],
            quaternion: [...item.worldQuat],
          },
          secondaryConstraints: [],
        };
      }
    }

    const finalParts = ensureAtLeastOneGrounded(nextParts);
    const computed = computeWithState(finalParts, 0);
    set((prev) => ({
      parts: finalParts,
      selectedInstanceIds: createdIds,
      selectedInstanceId: createdIds[createdIds.length - 1] ?? null,
      toolMode: 'select',
      movingInstanceId: null,
      moveMode: null,
      groupDrag: null,
      isPlaying: false,
      motionTimeSec: 0,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: {
        type: 'success',
        text: `${createdIds.length} 個のパーツを同じ向きで貼り付けました。矢印キーやギズモで移動・回転できます。`,
      },
    }));
  },

  duplicateSelectedPart: () => {
    const state = get();
    state.copySelectedParts();
    state.pasteCopiedParts();
  },

  translateSelectedParts: (delta, recordHistory = true) => {
    const state = get();
    const ids =
      state.selectedInstanceIds.length > 0
        ? state.selectedInstanceIds
        : state.selectedInstanceId
          ? [state.selectedInstanceId]
          : [];
    const validIds = ids.filter((id) => Boolean(state.parts[id]));
    if (validIds.length === 0) return;

    const deltaMat = new THREE.Matrix4().makeTranslation(delta[0], delta[1], delta[2]);
    const solvedScene = state.computedAssembly.solvedScene;
    const { nextParts, movedAllIds, movedAny } = transformSelectedPartsByMatrix(
      state.parts,
      solvedScene,
      validIds,
      deltaMat,
    );
    if (!movedAny) return;

    if (recordHistory) state.pushHistorySnapshot();
    const finalParts = alignMeshingGearPhases(nextParts, PARTS_CATALOG, Array.from(movedAllIds));
    const computed = computeWithState(finalParts, 0);
    set((prev) => ({
      parts: finalParts,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
    }));
  },

  rotateSelectedParts: (axis, angleRad, recordHistory = true) => {
    const state = get();
    const ids =
      state.selectedInstanceIds.length > 0
        ? state.selectedInstanceIds
        : state.selectedInstanceId
          ? [state.selectedInstanceId]
          : [];
    const validIds = ids.filter((id) => Boolean(state.parts[id]));
    if (validIds.length === 0) return;

    const solvedScene = state.computedAssembly.solvedScene;

    // Pivot around centroid of the selected parts
    const pivot = new THREE.Vector3();
    let count = 0;
    for (const id of validIds) {
      const s = solvedScene[id];
      if (!s) continue;
      pivot.x += s.worldTransform.position[0];
      pivot.y += s.worldTransform.position[1];
      pivot.z += s.worldTransform.position[2];
      count++;
    }
    if (count > 0) pivot.divideScalar(count);

    const axisVec =
      axis === 'X'
        ? new THREE.Vector3(1, 0, 0)
        : axis === 'Y'
          ? new THREE.Vector3(0, 1, 0)
          : new THREE.Vector3(0, 0, 1);
    const deltaMat = new THREE.Matrix4()
      .makeTranslation(pivot.x, pivot.y, pivot.z)
      .multiply(new THREE.Matrix4().makeRotationAxis(axisVec, angleRad))
      .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));

    const { nextParts, movedAllIds, movedAny } = transformSelectedPartsByMatrix(
      state.parts,
      solvedScene,
      validIds,
      deltaMat,
    );
    if (!movedAny) return;

    if (recordHistory) state.pushHistorySnapshot();
    const finalParts = alignMeshingGearPhases(nextParts, PARTS_CATALOG, Array.from(movedAllIds));
    const computed = computeWithState(finalParts, 0);
    set((prev) => ({
      parts: finalParts,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
    }));
  },

  applyDeltaMatrixToSelectedParts: (deltaMatrix, baseParts, baseSolvedScene) => {
    const state = get();
    const ids =
      state.selectedInstanceIds.length > 0
        ? state.selectedInstanceIds
        : state.selectedInstanceId
          ? [state.selectedInstanceId]
          : [];
    const { nextParts, movedAny } = transformSelectedPartsByMatrix(
      baseParts,
      baseSolvedScene,
      ids,
      deltaMatrix,
    );
    if (!movedAny) return;

    const computed = computeWithState(nextParts, 0);
    set((prev) => ({
      parts: nextParts,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
    }));
  },

  finalizeSelectedPartsTransform: () => {
    const state = get();
    const ids =
      state.selectedInstanceIds.length > 0
        ? state.selectedInstanceIds
        : state.selectedInstanceId
          ? [state.selectedInstanceId]
          : [];
    if (ids.length === 0) return;

    const solvedScene = state.computedAssembly.solvedScene;
    const allIds = new Set<string>();
    for (const id of ids) {
      for (const subId of collectSubtreeIds(state.parts, id)) {
        allIds.add(subId);
      }
      const grp = getMovableGroupForDrag(id, state.parts, PARTS_CATALOG, solvedScene);
      for (const gId of grp.groupIds) allIds.add(gId);
    }

    let nextParts = cloneParts(state.parts);
    pruneDetachedFastenerSecondaryConstraints(nextParts, PARTS_CATALOG, solvedScene);
    let autoJoinedCount = 0;
    if (state.autoPinJoinEnabled) {
      const aj = autoJoinNearbyFasteners(nextParts, PARTS_CATALOG, Array.from(allIds));
      if (aj.joinedCount > 0) {
        nextParts = ensureAtLeastOneGrounded(aj.parts);
        autoJoinedCount = aj.joinedCount;
      }
    }
    nextParts = alignMeshingGearPhases(nextParts, PARTS_CATALOG, Array.from(allIds));
    const computed = computeWithState(nextParts, 0);
    set((prev) => ({
      parts: nextParts,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
      ...(autoJoinedCount > 0
        ? {
            statusMessage: {
              type: 'success',
              text: `一括配置でピン自動接合（${autoJoinedCount} 箇所）を接続しました。`,
            },
          }
        : {}),
    }));
  },

  rotatePlacement: (deltaRad) =>
    set((s) => {
      const qCur = new THREE.Quaternion(...s.placeOrientationQuat).normalize();
      const qDelta = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 0, 1),
        deltaRad,
      );
      const qNext = qDelta.multiply(qCur).normalize();
      return {
        placeAngleOffset: s.placeAngleOffset + deltaRad,
        placeOrientationQuat: [qNext.x, qNext.y, qNext.z, qNext.w],
      };
    }),

  rotatePlacementAxis: (axis, deltaRad) =>
    set((s) => {
      const axisVec =
        axis === 'X'
          ? new THREE.Vector3(1, 0, 0)
          : axis === 'Y'
            ? new THREE.Vector3(0, 1, 0)
            : new THREE.Vector3(0, 0, 1);
      const qCur = new THREE.Quaternion(...s.placeOrientationQuat).normalize();
      const qDelta = new THREE.Quaternion().setFromAxisAngle(axisVec, deltaRad);
      const qNext = qDelta.multiply(qCur).normalize();
      return {
        ...(axis === 'Z' ? { placeAngleOffset: s.placeAngleOffset + deltaRad } : {}),
        placeOrientationQuat: [qNext.x, qNext.y, qNext.z, qNext.w],
      };
    }),

  slidePlacement: (deltaMm) =>
    set((s) => ({ placeSlideOffset: s.placeSlideOffset + deltaMm })),

  cyclePlacementConnector: () =>
    set((s) => ({ placeConnectorIndex: s.placeConnectorIndex + 1 })),

  togglePlacementFlip: () =>
    set((s) => ({ placeFlipped: !s.placeFlipped })),

  openContextMenu: (x, y, instanceId) =>
    set({
      selectedInstanceId: instanceId,
      contextMenu: { x, y, instanceId },
    }),

  closeContextMenu: () => set({ contextMenu: null }),

  openJointTool: () =>
    set({
      toolMode: 'joint',
      placeMode: null,
      movingInstanceId: null,
      moveMode: null,
      groupDrag: null,
      contextMenu: null,
      mateFirstSelection: null,
      isPlaying: false,
      motionTimeSec: 0,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      statusMessage: {
        type: 'info',
        text: 'Joint (J): 1つ目（動かす側）のジョイント原点（コネクタ）をクリックしてください。',
      },
    }),

  openJointToolForPart: (instanceId) => {
    const state = get();
    const part = state.parts[instanceId];
    if (!part) return;
    const owningSm =
      state.activeSubmodelId === null
        ? Object.values(state.submodels).find((sm) => sm.memberIds.includes(instanceId))
        : undefined;
    const validSmIds = owningSm
      ? owningSm.memberIds.filter((id) => Boolean(state.parts[id]))
      : null;
    set({
      toolMode: 'joint',
      placeMode: null,
      movingInstanceId: null,
      moveMode: null,
      groupDrag: null,
      contextMenu: null,
      mateFirstSelection: null,
      selectedInstanceId: instanceId,
      ...(validSmIds && validSmIds.length > 0 ? { selectedInstanceIds: validSmIds } : {}),
      isPlaying: false,
      motionTimeSec: 0,
      jointDraft: {
        ...INITIAL_JOINT_DRAFT,
        mode: part.parentConnection ? 'add' : 'replace',
        component1: null,
        component2: null,
      },
      statusMessage: {
        type: 'info',
        text: owningSm
          ? `ジョイント: サブモデル「${owningSm.name}」のコネクタを選択し、次に接続先（別サブモデルやパーツ）のコネクタをクリックしてください。`
          : 'ジョイント: 2つのジョイントキャプチャ（緑丸）を順番にクリックしてください。',
      },
    });
  },

  editExistingJoint: (instanceId) => {
    const state = get();
    const part = state.parts[instanceId];
    if (!part?.parentConnection) return;
    const pc = part.parentConnection;

    set({
      toolMode: 'joint',
      placeMode: null,
      movingInstanceId: null,
      moveMode: null,
      groupDrag: null,
      contextMenu: null,
      mateFirstSelection: null,
      selectedInstanceId: instanceId,
      isPlaying: false,
      motionTimeSec: 0,
      jointDraft: {
        component1: { instanceId, connectorId: pc.myConnectorId },
        component2: { instanceId: pc.parentInstanceId, connectorId: pc.parentConnectorId },
        mode: 'replace',
        jointType: pc.jointType ?? 'revolute',
        angleOffsetDeg: Number(((pc.angleOffset * 180) / Math.PI).toFixed(2)),
        slideOffsetMm: pc.slideOffset,
        flipped: Boolean(pc.flipped),
        solutionIndex: 0,
        isPreviewAnimating: false,
      },
      statusMessage: {
        type: 'info',
        text: '既存ジョイントを編集中です。種類やオフセットを変更して「OK」を押してください。',
      },
    });
  },

  detachJoint: (instanceId) => {
    const state = get();
    const part = state.parts[instanceId];
    if (!part?.parentConnection) {
      set({ contextMenu: null });
      return;
    }

    const fullSolved = solveSceneGraph(state.parts, PARTS_CATALOG);
    const solved = fullSolved[instanceId];
    if (!solved) return;

    state.pushHistorySnapshot();
    const nextParts = cloneParts(state.parts);
    const subtreeIds = collectSubtreeIds(nextParts, instanceId);
    const targetPart = nextParts[instanceId];

    // Check if instanceId is held by a closed-loop secondaryConstraint to another part outside its subtree.
    // If so, promote that physical constraint into parentConnection instead of floating the part with a stale constraint.
    let promoted = false;
    const tryPromote = (
      otherId: string,
      otherConnId: string,
      myConnId: string,
    ): boolean => {
      if (subtreeIds.has(otherId)) return false;
      const otherPart = nextParts[otherId];
      const otherConnWorld = fullSolved[otherId]?.connectors[otherConnId]?.worldMatrix;
      const myConnWorld = solved.connectors[myConnId]?.worldMatrix;
      if (!otherPart || !otherConnWorld || !myConnWorld) return false;

      const otherDef = PARTS_CATALOG[otherPart.partTypeId];
      const myDef = PARTS_CATALOG[targetPart.partTypeId];
      const otherConnDef = otherDef?.connectors.find((c) => c.id === otherConnId);
      const myConnDef = myDef?.connectors.find((c) => c.id === myConnId);
      if (
        !otherConnDef ||
        !myConnDef ||
        !areJointConnectorsCompatible(otherConnDef.type, myConnDef.type)
      ) {
        return false;
      }

      const rel = otherConnWorld.clone().invert().multiply(myConnWorld);
      const e = rel.elements;
      const flipped = e[10] < 0;
      const slideOffset = Math.round(e[14] * 100) / 100;
      const angleOffset = Math.atan2(-e[4], e[5]);
      const rawJt = inferDefaultJointType(
        myConnDef.type,
        otherConnDef.type,
        myDef.category,
        myConnDef.length,
        otherConnDef.length,
        Boolean(myConnDef.motorOutput || otherConnDef.motorOutput),
        myDef,
        otherDef,
      );
      const jointType = sanitizeJointTypeForConnectors(
        rawJt,
        otherConnDef.type,
        myConnDef.type,
        otherConnDef,
        myConnDef,
      );

      targetPart.rootTransform = undefined;
      targetPart.parentConnection = {
        parentInstanceId: otherId,
        parentConnectorId: otherConnId,
        myConnectorId: myConnId,
        jointType,
        angleOffset,
        slideOffset,
        flipped,
      };
      return true;
    };

    for (let i = 0; i < targetPart.secondaryConstraints.length; i++) {
      const sc = targetPart.secondaryConstraints[i];
      if (tryPromote(sc.targetInstanceId, sc.targetConnectorId, sc.myConnectorId)) {
        targetPart.secondaryConstraints.splice(i, 1);
        promoted = true;
        break;
      }
    }

    if (!promoted) {
      for (const other of Object.values(nextParts)) {
        if (subtreeIds.has(other.instanceId)) continue;
        const idx = other.secondaryConstraints.findIndex(
          (sc) => sc.targetInstanceId === instanceId,
        );
        if (idx >= 0) {
          const sc = other.secondaryConstraints[idx];
          if (tryPromote(other.instanceId, sc.myConnectorId, sc.targetConnectorId)) {
            other.secondaryConstraints.splice(idx, 1);
            promoted = true;
            break;
          }
        }
      }
    }

    if (!promoted) {
      nextParts[instanceId] = {
        ...nextParts[instanceId],
        parentConnection: null,
        rootTransform: {
          position: [...solved.worldTransform.position],
          quaternion: [...solved.worldTransform.quaternion],
        },
      };
    }

    const computed = computeWithState(nextParts, 0);
    set((prev) => ({
      parts: nextParts,
      contextMenu: null,
      selectedInstanceId: instanceId,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: {
        type: 'info',
        text: promoted
          ? '主ジョイントを解除し、締結されていた別側ジョイントへ接続を切り替えました。'
          : 'ジョイントを解除し、現在の空間位置でルートパーツ化しました。',
      },
    }));
  },

  removeSecondaryConstraint: (instanceId, index) => {
    const state = get();
    const part = state.parts[instanceId];
    if (!part || index < 0 || index >= part.secondaryConstraints.length) return;
    state.pushHistorySnapshot();
    const nextParts = cloneParts(state.parts);
    nextParts[instanceId].secondaryConstraints = nextParts[
      instanceId
    ].secondaryConstraints.filter((_, i) => i !== index);
    const computed = computeWithState(nextParts, 0);
    set((prev) => ({
      parts: nextParts,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: { type: 'info', text: '追加ジョイント（拘束）を削除しました。' },
    }));
  },

  selectConnectorForJoint: (ref) => {
    const state = get();
    const { component1 } = state.jointDraft;

    if (!component1) {
      const part1 = state.parts[ref.instanceId];
      const conn1 = part1
        ? PARTS_CATALOG[part1.partTypeId]?.connectors.find((c) => c.id === ref.connectorId)
        : undefined;
      const hasParent = Boolean(part1?.parentConnection);
      const nextHint =
        conn1?.type === 'PIN_HOLE'
          ? 'コンポーネント1（穴）を選択しました。次に接続するピンまたはアクスルをクリックしてください。'
          : conn1?.type === 'AXLE_HOLE'
            ? 'コンポーネント1（アクスル穴）を選択しました。次に接続するアクスルをクリックしてください。'
            : conn1?.type === 'PIN'
              ? 'コンポーネント1（ピン）を選択しました。次にビームやブロックの穴をクリックしてください。'
              : conn1?.type === 'AXLE'
                ? 'コンポーネント1（アクスル）を選択しました。次にアクスル穴またはピン穴をクリックしてください。'
                : conn1?.type === 'STUD' || conn1?.type === 'ANTI_STUD'
                  ? '対応するポッチ/裏面を選択してください。'
                  : conn1?.type === 'WHEEL_RIM'
                    ? 'コンポーネント1（ホイールリム）を選択しました。次に装着するタイヤを選択してください。'
                    : conn1?.type === 'TIRE_BORE'
                      ? 'コンポーネント1（タイヤ）を選択しました。次に装着先のホイールを選択してください。'
                      : 'コンポーネント1を選択しました。次に接続先の対応コネクタをクリックしてください。';
      set({
        jointDraft: {
          ...state.jointDraft,
          component1: ref,
          mode: hasParent ? 'add' : 'replace',
        },
        statusMessage: {
          type: 'info',
          text: nextHint,
        },
      });
      return;
    }

    if (component1.instanceId === ref.instanceId) {
      set({
        statusMessage: {
          type: 'error',
          text: '同じパーツ同士でジョイントは作成できません。別のパーツを選択してください。',
        },
      });
      return;
    }

    const part1 = state.parts[component1.instanceId];
    const part2 = state.parts[ref.instanceId];
    const conn1 = part1
      ? PARTS_CATALOG[part1.partTypeId]?.connectors.find((c) => c.id === component1.connectorId)
      : undefined;
    const conn2 = part2
      ? PARTS_CATALOG[part2.partTypeId]?.connectors.find((c) => c.id === ref.connectorId)
      : undefined;

    if (!conn1 || !conn2 || !areJointConnectorsCompatible(conn1.type, conn2.type)) {
      set({
        statusMessage: {
          type: 'error',
          text: formatConnectorMismatchReason(conn1?.type, conn2?.type),
        },
      });
      return;
    }

    const part1Def = part1 ? PARTS_CATALOG[part1.partTypeId] : undefined;
    const part2Def = part2 ? PARTS_CATALOG[part2.partTypeId] : undefined;
    const childCat = part1Def?.category;
    const jointType =
      conn1 && conn2
        ? sanitizeJointTypeForConnectors(
            inferDefaultJointType(
              conn1.type,
              conn2.type,
              childCat,
              conn1.length,
              conn2.length,
              Boolean(conn1.motorOutput || conn2.motorOutput),
              part1Def,
              part2Def,
            ),
            conn1.type,
            conn2.type,
            conn1,
            conn2,
          )
        : 'revolute';
    const slideOffsetMm = 0;

    const analysis = analyzeJointConnection(
      component1.instanceId,
      ref.instanceId,
      state.parts,
      PARTS_CATALOG,
      state.computedAssembly.solvedScene,
    );
    const mode: 'add' | 'replace' = analysis.useIK ? 'add' : 'replace';

    let previewMsg: StatusMessage;
    if (mode === 'add') {
      const previewRes = solveMultiJoint(state.parts, PARTS_CATALOG, component1, ref, {
        jointType,
        solutionIndex: 0,
      });
      if (previewRes.ok) {
        previewMsg = {
          type: 'success',
          text: `追加ジョイント（複数ジョイント）をプレビュー中: ${previewRes.movedPartCount} 個のパーツを動かして接続可能（誤差: ${previewRes.residualErrorMm.toExponential(2)} mm）。「OK」で確定します。`,
        };
      } else {
        previewMsg = {
          type: 'error',
          text: previewRes.reason,
          suggestions: previewRes.measurement?.suggestedBeamLengths.map(
            (len) => `${len}L (穴間 ${((len - 1) * STUD_PITCH).toFixed(0)} mm)`,
          ),
        };
      }
    } else {
      const movingGroup =
        analysis.movingSide === 2 ? analysis.group2 : analysis.group1;
      previewMsg = {
        type: 'success',
        text:
          movingGroup.size > 1
            ? `${movingGroup.size} 個の連結パーツを剛体として一括移動して接続します。種類やオフセットを調整して「OK」を押してください。`
            : 'ジョイント設定をプレビュー中です。種類やオフセットを調整して「OK」を押してください。',
      };
    }

    // Compute closest orientation to keep the moving part's existing world pose as unchanged as possible
    let initialAngleOffsetDeg = 0;
    let initialFlipped = false;
    if (mode === 'replace') {
      const movingRef = analysis.movingSide === 2 ? ref : component1;
      const fixedRef = analysis.movingSide === 2 ? component1 : ref;
      const fixedSolved = state.computedAssembly.solvedScene[fixedRef.instanceId]?.connectors[fixedRef.connectorId];
      const movingSolved = state.computedAssembly.solvedScene[movingRef.instanceId]?.connectors[movingRef.connectorId];
      if (fixedSolved && movingSolved) {
        const isAxleToAxleHole =
          (conn1.type === 'AXLE' && conn2.type === 'AXLE_HOLE') ||
          (conn1.type === 'AXLE_HOLE' && conn2.type === 'AXLE');
        const closest = computeClosestJointAlignment(fixedSolved, movingSolved, {
          snapAngleRad: isAxleToAxleHole ? Math.PI / 2 : undefined,
        });
        initialAngleOffsetDeg = Math.round(((closest.angleOffset * 180) / Math.PI) * 10) / 10;
        const isStudAntiStud =
          (conn1.type === 'STUD' && conn2.type === 'ANTI_STUD') ||
          (conn1.type === 'ANTI_STUD' && conn2.type === 'STUD');
        initialFlipped = isStudAntiStud ? true : closest.flipped;
      }
    }

    set({
      jointDraft: {
        ...state.jointDraft,
        component2: ref,
        mode,
        jointType,
        slideOffsetMm,
        axleSlideMode: 'snapped',
        angleOffsetDeg: initialAngleOffsetDeg,
        flipped: initialFlipped,
        solutionIndex: 0,
      },
      statusMessage: previewMsg,
    });
  },

  updateJointDraft: (patch) =>
    set((s) => ({
      jointDraft: { ...s.jointDraft, ...patch },
    })),

  commitJoint: () => {
    const state = get();
    const {
      component1,
      component2,
      mode,
      jointType,
      angleOffsetDeg,
      slideOffsetMm,
      axleSlideMode,
      flipped,
      solutionIndex,
    } = state.jointDraft;
    if (!component1 || !component2) return;

    const comp1Part = state.parts[component1.instanceId];
    const comp2Part = state.parts[component2.instanceId];
    if (!comp1Part || !comp2Part) return;

    const conn1Def = PARTS_CATALOG[comp1Part.partTypeId]?.connectors.find(
      (c) => c.id === component1.connectorId,
    );
    const conn2Def = PARTS_CATALOG[comp2Part.partTypeId]?.connectors.find(
      (c) => c.id === component2.connectorId,
    );
    if (!conn1Def || !conn2Def || !areJointConnectorsCompatible(conn1Def.type, conn2Def.type)) {
      set({
        statusMessage: {
          type: 'error',
          text: formatConnectorMismatchReason(conn1Def?.type, conn2Def?.type),
        },
      });
      return;
    }

    const analysis = analyzeJointConnection(
      component1.instanceId,
      component2.instanceId,
      state.parts,
      PARTS_CATALOG,
      state.computedAssembly.solvedScene,
    );
    const effectiveMode: 'add' | 'replace' =
      mode === 'add' || analysis.useIK ? 'add' : 'replace';

    // Multi-joint mode: solve across all movable DOFs in the assembly while keeping primary tree intact
    if (effectiveMode === 'add') {
      const multiRes = solveMultiJoint(state.parts, PARTS_CATALOG, component1, component2, {
        jointType,
        solutionIndex,
      });

      if (!multiRes.ok) {
        const suggestions = multiRes.measurement
          ? multiRes.measurement.suggestedBeamLengths.map(
              (len) => `${len}L (穴間 ${((len - 1) * STUD_PITCH).toFixed(0)} mm)`,
            )
          : undefined;
        set({
          statusMessage: {
            type: 'error',
            text: multiRes.reason,
            suggestions,
          },
        });
        return;
      }

      state.pushHistorySnapshot();
      let nextParts = cloneParts(state.parts);
      if (multiRes.rerootAtId) {
        nextParts = rerootSubtreeAt(nextParts, PARTS_CATALOG, multiRes.rerootAtId);
      }
      const movedIds = new Set<string>([multiRes.constraintOwnerId]);
      for (const mv of multiRes.moves) {
        movedIds.add(mv.instanceId);
        const p = nextParts[mv.instanceId];
        if (!p) continue;
        if (p.parentConnection) {
          if (mv.angleOffset !== undefined) p.parentConnection.angleOffset = mv.angleOffset;
          if (mv.slideOffset !== undefined) p.parentConnection.slideOffset = mv.slideOffset;
        } else if (mv.rootTransform) {
          p.rootTransform = {
            position: [...mv.rootTransform.position],
            quaternion: [...mv.rootTransform.quaternion],
          };
        }
      }

      const ownerPart = nextParts[multiRes.constraintOwnerId];
      if (ownerPart) {
        ownerPart.secondaryConstraints = [
          ...ownerPart.secondaryConstraints.filter(
            (c) =>
              !(
                c.myConnectorId === multiRes.constraint.myConnectorId &&
                c.targetInstanceId === multiRes.constraint.targetInstanceId &&
                c.targetConnectorId === multiRes.constraint.targetConnectorId
              ),
          ),
          multiRes.constraint,
        ];
      }

      let finalParts = nextParts;
      let autoNote = '';
      if (state.autoPinJoinEnabled) {
        const aj = autoJoinNearbyFasteners(finalParts, PARTS_CATALOG, Array.from(movedIds));
        if (aj.joinedCount > 0) {
          finalParts = ensureAtLeastOneGrounded(aj.parts);
          autoNote = `（ピン自動接合: ${aj.joinedCount} 箇所）`;
        }
      }
      finalParts = alignMeshingGearPhases(finalParts, PARTS_CATALOG, Array.from(movedIds));

      const computed = computeWithState(finalParts, 0);
      set((prev) => ({
        parts: finalParts,
        toolMode: 'select',
        selectedInstanceId: multiRes.constraintOwnerId,
        selectedInstanceIds: [multiRes.constraintOwnerId],
        jointDraft: { ...INITIAL_JOINT_DRAFT },
        isPlaying: false,
        motionTimeSec: 0,
        dragTarget: null,
        isDirty: false,
        computeVersion: prev.computeVersion + 1,
        computedAssembly: computed,
        statusMessage: {
          type: 'success',
          text:
            `複数ジョイント（閉ループ）を追加しました（${multiRes.movedPartCount} パーツ移動 / 誤差: ${multiRes.residualErrorMm.toExponential(2)} mm）` +
            autoNote,
        },
      }));
      return;
    }

    const moveComp2Instead = !analysis.sameGroup && analysis.movingSide === 2;
    const movingRef = moveComp2Instead ? component2 : component1;
    const fixedRef = moveComp2Instead ? component1 : component2;
    const baseMovingGroupIds =
      analysis.movingSide === 2 ? analysis.group2 : analysis.group1;
    const fixedGroupIds =
      analysis.movingSide === 2 ? analysis.group1 : analysis.group2;

    state.pushHistorySnapshot();
    const baseParts = cloneParts(state.parts);
    const movingGroupIds = !analysis.sameGroup
      ? expandGroupWithSubmodels(
          baseMovingGroupIds,
          baseParts,
          state.submodels,
          state.activeSubmodelId,
          fixedGroupIds,
        )
      : baseMovingGroupIds;
    const nextParts =
      !analysis.sameGroup && baseParts[movingRef.instanceId]?.parentConnection
        ? rerootSubtreeAt(baseParts, PARTS_CATALOG, movingRef.instanceId)
        : baseParts;

    const target = nextParts[movingRef.instanceId];
    if (!target) return;

    const staticPartsForCollision: Record<string, PlacedPart> = {};
    for (const [id, p] of Object.entries(nextParts)) {
      if (analysis.sameGroup) {
        if (id !== movingRef.instanceId) staticPartsForCollision[id] = p;
      } else if (!movingGroupIds.has(id)) {
        staticPartsForCollision[id] = p;
      }
    }

    const desiredAngle = (angleOffsetDeg * Math.PI) / 180;
    const isFreeAxleSlide =
      axleSlideMode === 'free' &&
      (conn1Def.type === 'AXLE' || conn2Def.type === 'AXLE');
    const resolvedOffset =
      state.interferenceEnabled && slideOffsetMm === 0 && !isFreeAxleSlide
        ? findCollisionFreeConnectorOffset(
            staticPartsForCollision,
            PARTS_CATALOG,
            target.partTypeId,
            target.color,
            fixedRef.instanceId,
            fixedRef.connectorId,
            movingRef.connectorId,
            desiredAngle,
            slideOffsetMm,
            flipped,
            !analysis.sameGroup
              ? {
                  movingInstanceId: movingRef.instanceId,
                  movingGroupIds,
                  fullParts: baseParts,
                  baseSolvedScene: analysis.solvedScene,
                }
              : undefined,
          )
        : { slideOffset: slideOffsetMm, flipped, angleOffset: desiredAngle, hasCollision: false };

    let rigidDeltaMatrix: THREE.Matrix4 | null = null;
    if (!analysis.sameGroup) {
      const fixedConnWorld =
        analysis.solvedScene[fixedRef.instanceId]?.connectors[fixedRef.connectorId]?.worldMatrix;
      const movingConnWorld =
        analysis.solvedScene[movingRef.instanceId]?.connectors[movingRef.connectorId]?.worldMatrix;
      if (fixedConnWorld && movingConnWorld) {
        rigidDeltaMatrix = snapGroupToConnector(
          fixedConnWorld,
          movingConnWorld,
          movingGroupIds,
          analysis.partNodes,
          desiredAngle,
          {
            slideOffsetMm: resolvedOffset.slideOffset,
            flipZ: Boolean(resolvedOffset.flipped),
            order: 'rollThenFlip',
          },
        );
      }
    }

    const fixedConn = PARTS_CATALOG[nextParts[fixedRef.instanceId]?.partTypeId ?? '']?.connectors.find(
      (c) => c.id === fixedRef.connectorId,
    );
    const movingConn = PARTS_CATALOG[target.partTypeId]?.connectors.find(
      (c) => c.id === movingRef.connectorId,
    );
    const sanitizedJointType = sanitizeJointTypeForConnectors(
      jointType,
      fixedConn?.type,
      movingConn?.type,
      fixedConn,
      movingConn,
    );

    const involvesAxle = fixedConn?.type === 'AXLE' || movingConn?.type === 'AXLE';
    target.grounded = false;
    target.rootTransform = undefined;
    target.parentConnection = {
      parentInstanceId: fixedRef.instanceId,
      parentConnectorId: fixedRef.connectorId,
      myConnectorId: movingRef.connectorId,
      jointType: sanitizedJointType,
      angleOffset: desiredAngle,
      slideOffset: resolvedOffset.slideOffset,
      ...(involvesAxle ? { axleSlideMode: axleSlideMode ?? 'snapped' } : {}),
      flipped: resolvedOffset.flipped,
    };
    if (!analysis.sameGroup && rigidDeltaMatrix) {
      applyDeltaToExtraRoots(
        nextParts,
        movingGroupIds,
        movingRef.instanceId,
        rigidDeltaMatrix,
        analysis.solvedScene,
      );
    }
    let finalParts = ensureAtLeastOneGrounded(nextParts);
    let autoNote = '';
    if (state.autoPinJoinEnabled) {
      const aj = autoJoinNearbyFasteners(finalParts, PARTS_CATALOG, Array.from(movingGroupIds));
      if (aj.joinedCount > 0) {
        finalParts = ensureAtLeastOneGrounded(aj.parts);
        autoNote = `（ピン自動接合: ${aj.joinedCount} 箇所）`;
      }
    }
    finalParts = alignMeshingGearPhases(finalParts, PARTS_CATALOG, Array.from(movingGroupIds));
    const computed = computeWithState(finalParts, 0);
    const movingSm =
      Object.values(state.submodels).find((sm) => sm.memberIds.includes(movingRef.instanceId)) ??
      null;
    const fixedSm =
      Object.values(state.submodels).find((sm) => sm.memberIds.includes(fixedRef.instanceId)) ??
      null;
    const shouldUpdateMovingRoot =
      !analysis.sameGroup && movingSm !== null && movingSm.rootInstanceId !== movingRef.instanceId;

    set((prev) => ({
      parts: finalParts,
      ...(shouldUpdateMovingRoot && movingSm && prev.submodels[movingSm.id]
        ? {
            submodels: {
              ...prev.submodels,
              [movingSm.id]: {
                ...prev.submodels[movingSm.id],
                rootInstanceId: movingRef.instanceId,
              },
            },
          }
        : {}),
      toolMode: 'select',
      selectedInstanceId: movingRef.instanceId,
      selectedInstanceIds: movingSm ? [...movingSm.memberIds] : [movingRef.instanceId],
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      groupDrag: null,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: {
        type: 'success',
        text:
          (movingSm && fixedSm && movingSm.id !== fixedSm.id
            ? `サブモデル「${movingSm.name}」と「${fixedSm.name}」をジョイント (${jointType.toUpperCase()}) で接続しました。`
            : !analysis.sameGroup && movingGroupIds.size > 1
              ? `${movingGroupIds.size} 個の連結パーツを剛体移動してジョイント (${jointType.toUpperCase()}) を確定しました。`
              : !analysis.sameGroup
                ? `別パーツを移動してジョイント (${jointType.toUpperCase()}) を確定しました。`
                : `ジョイント (${jointType.toUpperCase()}) を確定しました。`) + autoNote,
      },
    }));
  },

  cancelJoint: () =>
    set({
      toolMode: 'select',
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      statusMessage: { type: 'info', text: 'ジョイント作成をキャンセルしました。' },
    }),

  selectConnectorForMate: (ref) => {
    const state = get();
    const first = state.mateFirstSelection;

    if (!first) {
      const part1 = state.parts[ref.instanceId];
      const conn1 = part1
        ? PARTS_CATALOG[part1.partTypeId]?.connectors.find((c) => c.id === ref.connectorId)
        : undefined;
      const hint =
        conn1?.type === 'PIN_HOLE'
          ? '1点目（穴）を選択しました。接続先のピンまたはアクスルをクリックしてください（Escでキャンセル）。'
          : conn1?.type === 'AXLE_HOLE'
            ? '1点目（十字穴）を選択しました。接続先のアクスル（十字軸）をクリックしてください（Escでキャンセル）。'
            : conn1?.type === 'PIN'
              ? '1点目（ピン）を選択しました。接続先の穴（ビーム等）をクリックしてください（Escでキャンセル）。'
              : conn1?.type === 'AXLE'
                ? '1点目（アクスル）を選択しました。接続先の穴をクリックしてください（Escでキャンセル）。'
                : '1点目を選択しました。対応する接続先コネクタをクリックしてください（Escでキャンセル）。';
      set({
        mateFirstSelection: ref,
        statusMessage: {
          type: 'info',
          text: hint,
        },
      });
      return;
    }

    if (first.instanceId === ref.instanceId && first.connectorId === ref.connectorId) {
      set({
        mateFirstSelection: null,
        statusMessage: { type: 'info', text: '1点目の選択を解除しました。' },
      });
      return;
    }

    const partFirstObj = state.parts[first.instanceId];
    const partSecondObj = state.parts[ref.instanceId];
    if (!partFirstObj || !partSecondObj) return;

    const conn1 = PARTS_CATALOG[partFirstObj.partTypeId]?.connectors.find(
      (c) => c.id === first.connectorId,
    );
    const conn2 = PARTS_CATALOG[partSecondObj.partTypeId]?.connectors.find(
      (c) => c.id === ref.connectorId,
    );
    if (!conn1 || !conn2 || !areJointConnectorsCompatible(conn1.type, conn2.type)) {
      set({
        mateFirstSelection: null,
        statusMessage: {
          type: 'error',
          text: formatConnectorMismatchReason(conn1?.type, conn2?.type),
        },
      });
      return;
    }

    const result = solveMultiJoint(state.parts, PARTS_CATALOG, first, ref, { solutionIndex: 0 });

    if (!result.ok) {
      const suggestions = result.measurement
        ? result.measurement.suggestedBeamLengths.map(
            (len) => `${len}L (穴間 ${((len - 1) * STUD_PITCH).toFixed(0)} mm)`,
          )
        : undefined;
      set({
        mateFirstSelection: null,
        statusMessage: {
          type: 'error',
          text: result.reason,
          suggestions,
        },
      });
      return;
    }

    state.pushHistorySnapshot();
    let nextParts = cloneParts(state.parts);
    if (result.rerootAtId) {
      nextParts = rerootSubtreeAt(nextParts, PARTS_CATALOG, result.rerootAtId);
    }
    for (const mv of result.moves) {
      const p = nextParts[mv.instanceId];
      if (!p) continue;
      if (p.parentConnection) {
        if (mv.angleOffset !== undefined) p.parentConnection.angleOffset = mv.angleOffset;
        if (mv.slideOffset !== undefined) p.parentConnection.slideOffset = mv.slideOffset;
      } else if (mv.rootTransform) {
        p.rootTransform = {
          position: [...mv.rootTransform.position],
          quaternion: [...mv.rootTransform.quaternion],
        };
      }
    }

    const ownerPart = nextParts[result.constraintOwnerId];
    if (ownerPart) {
      ownerPart.secondaryConstraints = [
        ...ownerPart.secondaryConstraints.filter(
          (c) =>
            !(
              c.myConnectorId === result.constraint.myConnectorId &&
              c.targetInstanceId === result.constraint.targetInstanceId &&
              c.targetConnectorId === result.constraint.targetConnectorId
            ),
        ),
        result.constraint,
      ];
    }

    const computed = computeWithState(nextParts, 0);
    set((prev) => ({
      parts: nextParts,
      mateFirstSelection: null,
      selectedInstanceId: result.constraintOwnerId,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: {
        type: 'success',
        text: `2点合致完了！ 平面残差誤差: ${result.residualErrorMm.toExponential(2)} mm`,
      },
    }));
  },

  flipMateSolution: (instanceId, constraintIndex = 0) => {
    const state = get();
    const part = state.parts[instanceId];
    if (!part || !part.secondaryConstraints[constraintIndex]) return;

    const constraint = part.secondaryConstraints[constraintIndex];
    const nextSolution: 0 | 1 = constraint.solutionIndex === 1 ? 0 : 1;

    const result = solveMultiJoint(
      state.parts,
      PARTS_CATALOG,
      { instanceId: part.instanceId, connectorId: constraint.myConnectorId },
      { instanceId: constraint.targetInstanceId, connectorId: constraint.targetConnectorId },
      {
        jointType: constraint.kind === 'slider_mate' ? 'slider' : 'revolute',
        solutionIndex: nextSolution,
        excludeConstraint: { ownerId: instanceId, index: constraintIndex },
      },
    );

    if (!result.ok) {
      set({ statusMessage: { type: 'error', text: result.reason } });
      return;
    }

    state.pushHistorySnapshot();
    let nextParts = cloneParts(state.parts);
    if (result.rerootAtId) {
      nextParts = rerootSubtreeAt(nextParts, PARTS_CATALOG, result.rerootAtId);
    }
    for (const mv of result.moves) {
      const p = nextParts[mv.instanceId];
      if (!p) continue;
      if (p.parentConnection) {
        if (mv.angleOffset !== undefined) p.parentConnection.angleOffset = mv.angleOffset;
        if (mv.slideOffset !== undefined) p.parentConnection.slideOffset = mv.slideOffset;
      } else if (mv.rootTransform) {
        p.rootTransform = {
          position: [...mv.rootTransform.position],
          quaternion: [...mv.rootTransform.quaternion],
        };
      }
    }
    nextParts[instanceId].secondaryConstraints[constraintIndex].solutionIndex = nextSolution;

    const computed = computeWithState(nextParts, 0);
    set((prev) => ({
      parts: nextParts,
      contextMenu: null,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: {
        type: 'success',
        text: `合致解を切り替えました (解 #${nextSolution + 1}, 誤差: ${result.residualErrorMm.toExponential(2)} mm)`,
      },
    }));
  },

  togglePlay: () =>
    set((s) => {
      if (s.isPlaying) {
        const hasLive =
          liveMotionBridge.active &&
          liveMotionBridge.computedAssembly &&
          liveMotionBridge.sourcePartsRef === s.parts;
        const flushedTime = hasLive ? liveMotionBridge.timeSec : s.motionTimeSec;
        const flushedAssembly = hasLive ? liveMotionBridge.computedAssembly! : s.computedAssembly;
        clearLiveMotionFrame();
        return {
          isPlaying: false,
          movingInstanceId: null,
          moveMode: null,
          groupDrag: null,
          ...(hasLive
            ? {
                motionTimeSec: flushedTime,
                computedAssembly: flushedAssembly,
                isDirty: false,
                computeVersion: s.computeVersion + 1,
              }
            : {}),
        };
      }
      if (
        s.motionStudyMode === 'timeline' &&
        s.motionTimeSec >= s.motionTimelineDurationSec - 1e-3
      ) {
        clearLiveMotionFrame();
        const resetComputed = computeMotionFrameForState(s, 0);
        return {
          isPlaying: true,
          motionTimeSec: 0,
          computedAssembly: resetComputed,
          computeVersion: s.computeVersion + 1,
          movingInstanceId: null,
          moveMode: null,
          groupDrag: null,
        };
      }
      return {
        isPlaying: true,
        movingInstanceId: null,
        moveMode: null,
        groupDrag: null,
      };
    }),

  attachAxleToMotorOutput: (motorInstanceId) => {
    const state = get();
    const motorPart = state.parts[motorInstanceId];
    const motorDef = motorPart ? PARTS_CATALOG[motorPart.partTypeId] : undefined;
    if (!motorPart || !motorDef) return;
    const outConn =
      motorDef.connectors.find(
        (c) =>
          c.motorOutput &&
          !Object.values(state.parts).some(
            (p) =>
              p.parentConnection?.parentInstanceId === motorInstanceId &&
              p.parentConnection.parentConnectorId === c.id,
          ),
      ) ?? motorDef.connectors.find((c) => c.motorOutput);
    if (!outConn) return;

    state.attachPartToConnector(motorInstanceId, outConn.id, 'axle_4L', BLK, {
      myConnectorId: 'axle_0',
      slideOffset: 4,
      jointType: 'revolute',
    });
    const after = get();
    const addedAxleId = Object.values(after.parts).find(
      (p) =>
        p.parentConnection?.parentInstanceId === motorInstanceId &&
        p.parentConnection.parentConnectorId === outConn.id,
    )?.instanceId;
    if (addedAxleId && motorDef.motorSpec) {
      after.updatePartDriver(addedAxleId, {
        enabled: true,
        rpm: motorDef.motorSpec.defaultRpm,
        direction: 1,
        mode: motorDef.motorSpec.defaultMode ?? 'continuous',
        minDeg: motorDef.motorSpec.defaultMinDeg,
        maxDeg: motorDef.motorSpec.defaultMaxDeg,
      });
    }
    set({
      selectedInstanceId: motorInstanceId,
      selectedInstanceIds: [motorInstanceId],
      statusMessage: {
        type: 'success',
        text: `${motorDef.name} の出力軸に 4Lアクスルを接続し、駆動ONに設定しました。`,
      },
    });
  },

  attachMatchingPartToWheelOrTire: (instanceId, targetPartTypeId) => {
    const state = get();
    const basePart = state.parts[instanceId];
    const baseDef = basePart ? PARTS_CATALOG[basePart.partTypeId] : undefined;
    const targetDef = PARTS_CATALOG[targetPartTypeId];
    if (!basePart || !baseDef || !targetDef) return;
    const isBaseWheel = baseDef.geometrySpec?.kind === 'wheel_hub';
    const baseConn = baseDef.connectors.find(
      (c) => c.type === (isBaseWheel ? 'WHEEL_RIM' : 'TIRE_BORE'),
    );
    const targetConn = targetDef.connectors.find(
      (c) => c.type === (isBaseWheel ? 'TIRE_BORE' : 'WHEEL_RIM'),
    );
    if (!baseConn || !targetConn) return;
    state.attachPartToConnector(
      instanceId,
      baseConn.id,
      targetPartTypeId,
      getDefaultColorHexForPart(targetDef),
      {
        myConnectorId: targetConn.id,
        slideOffset: 0,
        jointType: 'rigid',
        rejectOnCollision: false,
      },
    );
  },

  enableDriverAndPlay: (targetInstanceId, motorSpec) => {
    const state = get();
    const resolvedId =
      resolveCoaxialDriveTarget(
        targetInstanceId,
        state.parts,
        PARTS_CATALOG,
        state.computedAssembly.solvedScene,
      ) ?? targetInstanceId;
    const targetPart = state.parts[resolvedId];
    if (!targetPart) return;
    const existing = targetPart.driver;
    state.updatePartDriver(resolvedId, {
      enabled: true,
      rpm: existing?.rpm ?? motorSpec?.defaultRpm ?? 45,
      direction: existing?.direction ?? 1,
      mode: existing?.mode ?? motorSpec?.defaultMode ?? 'continuous',
      minDeg: existing?.minDeg ?? motorSpec?.defaultMinDeg,
      maxDeg: existing?.maxDeg ?? motorSpec?.defaultMaxDeg,
    });
    set({ isPlaying: true });
  },
  setPlaying: (playing) => {
    if (!playing) {
      set((s) => {
        const hasLive =
          liveMotionBridge.active &&
          liveMotionBridge.computedAssembly &&
          liveMotionBridge.sourcePartsRef === s.parts;
        const flushedTime = hasLive ? liveMotionBridge.timeSec : s.motionTimeSec;
        const flushedAssembly = hasLive ? liveMotionBridge.computedAssembly! : s.computedAssembly;
        clearLiveMotionFrame();
        return {
          isPlaying: false,
          ...(hasLive
            ? {
                motionTimeSec: flushedTime,
                computedAssembly: flushedAssembly,
                isDirty: false,
                computeVersion: s.computeVersion + 1,
              }
            : {}),
        };
      });
      return;
    }
    set((s) => {
      if (
        s.motionStudyMode === 'timeline' &&
        s.motionTimeSec >= s.motionTimelineDurationSec - 1e-3
      ) {
        clearLiveMotionFrame();
        return {
          isPlaying: true,
          motionTimeSec: 0,
          computedAssembly: computeMotionFrameForState(s, 0),
          computeVersion: s.computeVersion + 1,
        };
      }
      return { isPlaying: true };
    });
  },
  setMotionTimeSec: (t) =>
    set((s) => {
      clearLiveMotionFrame();
      const clampedT =
        s.motionStudyMode === 'timeline'
          ? Math.max(0, Math.min(s.motionTimelineDurationSec, t))
          : Math.max(0, t);
      const computed = computeMotionFrameForState(s, clampedT);
      return {
        motionTimeSec: clampedT,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
        computedAssembly: computed,
      };
    }),
  scrubMotionTimeLive: (t) => {
    const state = get();
    const clampedT =
      state.motionStudyMode === 'timeline'
        ? Math.max(0, Math.min(state.motionTimelineDurationSec, t))
        : Math.max(0, t);
    const hasLive =
      liveMotionBridge.active &&
      liveMotionBridge.computedAssembly !== null &&
      liveMotionBridge.sourcePartsRef === state.parts;
    const prev = hasLive ? liveMotionBridge.computedAssembly! : state.computedAssembly;
    const res = computeMotionFrameForState(state, clampedT, prev);
    setLiveMotionFrame(clampedT, res, state.parts);
  },
  advanceMotion: (deltaSec) => {
    clearLiveMotionFrame();
    const state = get();
    const dt = Math.min(deltaSec, 0.05) * state.playbackSpeed;
    const rawNext = state.motionTimeSec + dt;
    let nextTimeSec = rawNext;
    let prevForCompute: AssemblyComputeResult | null = state.computedAssembly;
    let stopAtEnd = false;

    if (state.motionStudyMode === 'timeline') {
      const dur = Math.max(0.1, state.motionTimelineDurationSec);
      if (rawNext >= dur) {
        if (state.motionTimelineLoop) {
          nextTimeSec = rawNext % dur;
          prevForCompute = null;
        } else {
          nextTimeSec = dur;
          stopAtEnd = true;
        }
      }
    }

    const res = computeMotionFrameForState(state, nextTimeSec, prevForCompute);
    set((s) => ({
      isPlaying: stopAtEnd ? false : s.isPlaying,
      motionTimeSec: nextTimeSec,
      computedAssembly: res,
      isDirty: false,
      computeVersion: s.computeVersion + 1,
    }));
  },
  advanceMotionLive: (deltaSec) => {
    const state = get();
    const hasLive =
      liveMotionBridge.active &&
      liveMotionBridge.computedAssembly !== null &&
      liveMotionBridge.sourcePartsRef === state.parts;
    const baseTimeSec = hasLive ? liveMotionBridge.timeSec : state.motionTimeSec;
    const prev = hasLive ? liveMotionBridge.computedAssembly! : state.computedAssembly;
    const dt = Math.min(deltaSec, 0.05) * state.playbackSpeed;
    const rawNext = baseTimeSec + dt;

    if (state.motionStudyMode === 'timeline') {
      const dur = Math.max(0.1, state.motionTimelineDurationSec);
      if (rawNext >= dur) {
        if (state.motionTimelineLoop) {
          const wrappedTime = rawNext % dur;
          const res = computeMotionFrameForState(state, wrappedTime, null);
          setLiveMotionFrame(wrappedTime, res, state.parts);
          return;
        }
        const finalRes = computeMotionFrameForState(state, dur, prev);
        clearLiveMotionFrame();
        set((s) => ({
          isPlaying: false,
          motionTimeSec: dur,
          computedAssembly: finalRes,
          isDirty: false,
          computeVersion: s.computeVersion + 1,
        }));
        return;
      }
    }

    const res = computeMotionFrameForState(state, rawNext, prev);
    setLiveMotionFrame(rawNext, res, state.parts);
  },
  flushLiveMotionToStore: () => {
    const state = get();
    if (
      liveMotionBridge.active &&
      liveMotionBridge.computedAssembly &&
      liveMotionBridge.sourcePartsRef === state.parts
    ) {
      const flushedTime = liveMotionBridge.timeSec;
      const flushedAssembly = liveMotionBridge.computedAssembly;
      clearLiveMotionFrame();
      set((s) => ({
        motionTimeSec: flushedTime,
        computedAssembly: flushedAssembly,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
      }));
    } else {
      clearLiveMotionFrame();
    }
  },
  stepMotionDeg: (deltaDeg) => {
    const state = get();
    const effectiveTimeSec =
      liveMotionBridge.active && liveMotionBridge.sourcePartsRef === state.parts
        ? liveMotionBridge.timeSec
        : state.motionTimeSec;
    clearLiveMotionFrame();
    const sel = state.selectedInstanceId ? state.parts[state.selectedInstanceId] : undefined;
    const driveTargetId = sel
      ? resolveCoaxialDriveTarget(
          sel.instanceId,
          state.parts,
          PARTS_CATALOG,
          state.computedAssembly.solvedScene,
        )
      : null;
    const primaryDriver =
      (sel?.driver?.enabled ? sel.driver : undefined) ??
      (driveTargetId && state.parts[driveTargetId]?.driver?.enabled
        ? state.parts[driveTargetId]!.driver
        : undefined) ??
      Object.values(state.parts).find((p) => p.driver?.enabled)?.driver;
    const rpm = primaryDriver && primaryDriver.rpm > 0 ? primaryDriver.rpm : 30;
    const mode = primaryDriver?.mode ?? 'continuous';
    let nextT: number;
    if (primaryDriver && mode !== 'continuous') {
      const curDeg =
        (computeDriverDeltaRad(primaryDriver, effectiveTimeSec) * 180) / Math.PI;
      const { minDeg, maxDeg } = getDriverLimitsDeg(primaryDriver);
      const targetDeg = Math.max(minDeg, Math.min(maxDeg, curDeg + deltaDeg));
      nextT = computeDriverTimeForDeg(primaryDriver, targetDeg);
    } else {
      const secPerDeg = 60 / (rpm * 360);
      nextT = Math.max(0, effectiveTimeSec + deltaDeg * secPerDeg);
    }
    const computed = computeWithState(state.parts, nextT);
    set((s) => ({
      isPlaying: false,
      motionTimeSec: nextT,
      isDirty: false,
      computeVersion: s.computeVersion + 1,
      computedAssembly: computed,
    }));
  },
  resetMotion: () =>
    set((s) => {
      clearLiveMotionFrame();
      return {
        isPlaying: false,
        motionTimeSec: 0,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
        computedAssembly: computeMotionFrameForState(s, 0),
      };
    }),
  setPlaybackSpeed: (speed) => set({ playbackSpeed: speed }),

  applyCurrentMotionPose: () => {
    const state = get();
    const effectiveTimeSec =
      liveMotionBridge.active && liveMotionBridge.sourcePartsRef === state.parts
        ? liveMotionBridge.timeSec
        : state.motionTimeSec;
    clearLiveMotionFrame();
    const frame = computeMotionFrameForState(state, effectiveTimeSec);
    state.pushHistorySnapshot();
    const nextParts = cloneParts(state.parts);
    for (const [id, p] of Object.entries(nextParts)) {
      if (p.parentConnection) {
        if (frame.activeAnglesRad[id] !== undefined) {
          p.parentConnection.angleOffset = frame.activeAnglesRad[id];
        }
        if (frame.activeSlidesMm[id] !== undefined) {
          p.parentConnection.slideOffset = frame.activeSlidesMm[id];
        }
      }
    }
    const computed = computeWithState(nextParts, 0);
    set((s) => ({
      parts: nextParts,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: s.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: {
        type: 'success',
        text: '現在のモーション姿勢をモデルに適用しました。',
      },
    }));
  },

  setMotionStudyMode: (mode) =>
    set((s) => {
      if (s.motionStudyMode === mode) return {};
      clearLiveMotionFrame();
      const nextState = { ...s, motionStudyMode: mode };
      const clampedT =
        mode === 'timeline'
          ? Math.max(0, Math.min(s.motionTimelineDurationSec, s.motionTimeSec))
          : s.motionTimeSec;
      return {
        motionStudyMode: mode,
        isPlaying: false,
        motionTimeSec: clampedT,
        motionBarOpen: true,
        ...(mode === 'timeline' ? { motionTimelineExpanded: true } : {}),
        computedAssembly: computeMotionFrameForState(nextState, clampedT),
        isDirty: false,
        computeVersion: s.computeVersion + 1,
      };
    }),

  setMotionTimelineExpanded: (expanded) => set({ motionTimelineExpanded: expanded }),

  setMotionTimelineDurationSec: (sec) =>
    set((s) => {
      const nextDur = Math.max(0.5, Math.min(120, Math.round(sec * 10) / 10));
      const clampedT =
        s.motionStudyMode === 'timeline' ? Math.min(s.motionTimeSec, nextDur) : s.motionTimeSec;
      return {
        motionTimelineDurationSec: nextDur,
        motionTimeSec: clampedT,
      };
    }),

  setMotionTimelineLoop: (loop) => set({ motionTimelineLoop: loop }),

  selectMotionTrack: (trackId) => set({ selectedMotionTrackId: trackId }),

  addMotionTimelineTrack: (partial) => {
    const state = get();
    const candidates = getDrivenJointCandidates(
      state.parts,
      PARTS_CATALOG,
      state.computedAssembly.solvedScene,
    );
    const drivenIds = new Set(candidates.map((c) => c.instanceId));

    let targetId: string | null = null;
    if (partial?.instanceId) {
      if (drivenIds.has(partial.instanceId)) {
        targetId = partial.instanceId;
      } else {
        set({
          statusMessage: {
            type: 'info',
            text: '駆動ONのパーツのみタイムラインで操作できます。右パネルの「駆動」タブで駆動をONにしてください。',
          },
        });
        return null;
      }
    } else if (state.selectedInstanceId && state.parts[state.selectedInstanceId]) {
      const resolved = resolveCoaxialDriveTarget(
        state.selectedInstanceId,
        state.parts,
        PARTS_CATALOG,
        state.computedAssembly.solvedScene,
      );
      if (resolved && drivenIds.has(resolved)) {
        targetId = resolved;
      } else if (drivenIds.has(state.selectedInstanceId)) {
        targetId = state.selectedInstanceId;
      }
    }
    if (!targetId) {
      targetId = candidates[0]?.instanceId ?? null;
    }
    if (!targetId) {
      set({
        statusMessage: {
          type: 'info',
          text: '駆動ONのパーツがありません。右パネルの「駆動」タブで対象パーツの駆動をONにしてください。',
        },
      });
      return null;
    }

    const targetPart = state.parts[targetId];
    const jt = targetPart?.parentConnection?.jointType;
    const property: MotionTrackProperty =
      partial?.property ?? (jt === 'slider' ? 'slide_mm' : 'rotation_deg');
    const startSec =
      partial?.startSec !== undefined
        ? Math.max(0, Math.round(partial.startSec * 100) / 100)
        : Math.round(state.motionTimeSec * 10) / 10;
    const endSec =
      partial?.endSec !== undefined
        ? Math.max(startSec + 0.05, partial.endSec)
        : Math.round((startSec + 2) * 100) / 100;
    const inputMode = partial?.inputMode ?? 'speed';
    const defaultSpeed = property === 'slide_mm' ? 8 : 90;
    const speedPerSec = partial?.speedPerSec ?? defaultSpeed;
    const fromValue = partial?.fromValue ?? 0;
    const toValue =
      partial?.toValue ??
      (inputMode === 'speed' ? fromValue + speedPerSec * (endSec - startSec) : property === 'slide_mm' ? 16 : 180);

    const newTrack = normalizeMotionTrack({
      id: `track_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      instanceId: targetId,
      property,
      startSec,
      endSec,
      fromValue,
      toValue,
      easing: partial?.easing ?? 'linear',
      inputMode,
      speedPerSec,
      enabled: partial?.enabled ?? true,
      color: partial?.color ?? pickTrackColor(state.motionTimelineTracks, targetId, property),
      label: partial?.label,
    });

    clearLiveMotionFrame();
    set((s) => {
      const nextTracks = [...s.motionTimelineTracks, newTrack];
      const nextDuration = Math.max(s.motionTimelineDurationSec, Math.ceil(newTrack.endSec));
      const nextState = {
        ...s,
        motionStudyMode: 'timeline' as const,
        motionTimelineTracks: nextTracks,
      };
      return {
        motionStudyMode: 'timeline',
        motionBarOpen: true,
        motionTimelineExpanded: true,
        motionTimelineTracks: nextTracks,
        motionTimelineDurationSec: nextDuration,
        selectedMotionTrackId: newTrack.id,
        isPlaying: false,
        computedAssembly: computeMotionFrameForState(nextState, s.motionTimeSec),
        isDirty: false,
        computeVersion: s.computeVersion + 1,
      };
    });
    return newTrack.id;
  },

  addSequentialTrackAfter: (prevTrackId, nextInstanceId, nextProperty) => {
    const state = get();
    const prev = state.motionTimelineTracks.find((t) => t.id === prevTrackId);
    if (!prev) return null;
    const duration = Math.max(0.5, Math.round((prev.endSec - prev.startSec) * 100) / 100);
    const startSec = prev.endSec;
    const endSec = Math.round((startSec + duration) * 100) / 100;

    let targetId = nextInstanceId;
    if (!targetId) {
      const candidates = getDrivenJointCandidates(
        state.parts,
        PARTS_CATALOG,
        state.computedAssembly.solvedScene,
      );
      const other = candidates.find((c) => c.instanceId !== prev.instanceId);
      targetId =
        other?.instanceId ??
        (candidates.some((c) => c.instanceId === prev.instanceId) ? prev.instanceId : undefined);
    }
    if (!targetId) {
      set({
        statusMessage: {
          type: 'info',
          text: '駆動ONのパーツがありません。右パネルの「駆動」タブで対象パーツの駆動をONにしてください。',
        },
      });
      return null;
    }

    const targetPart = state.parts[targetId];
    const jt = targetPart?.parentConnection?.jointType;
    const property: MotionTrackProperty =
      nextProperty ?? (jt === 'slider' ? 'slide_mm' : 'rotation_deg');
    const speedPerSec = property === 'slide_mm' ? 8 : 90;

    return state.addMotionTimelineTrack({
      instanceId: targetId,
      property,
      startSec,
      endSec,
      fromValue: 0,
      inputMode: 'speed',
      speedPerSec,
      easing: prev.easing,
    });
  },

  updateMotionTimelineTrack: (id, patch) => {
    clearLiveMotionFrame();
    set((s) => {
      let updatedEndSec = 0;
      const nextTracks = s.motionTimelineTracks.map((t) => {
        if (t.id !== id) return t;
        const merged = normalizeMotionTrack({ ...t, ...patch });
        updatedEndSec = merged.endSec;
        return merged;
      });
      const nextDuration = Math.max(s.motionTimelineDurationSec, Math.ceil(updatedEndSec));
      const nextState = { ...s, motionTimelineTracks: nextTracks };
      return {
        motionTimelineTracks: nextTracks,
        motionTimelineDurationSec: nextDuration,
        computedAssembly:
          s.motionStudyMode === 'timeline'
            ? computeMotionFrameForState(nextState, s.motionTimeSec)
            : s.computedAssembly,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
      };
    });
  },

  removeMotionTimelineTrack: (id) => {
    clearLiveMotionFrame();
    set((s) => {
      const nextTracks = s.motionTimelineTracks.filter((t) => t.id !== id);
      const nextSelected = s.selectedMotionTrackId === id ? null : s.selectedMotionTrackId;
      const nextState = { ...s, motionTimelineTracks: nextTracks };
      return {
        motionTimelineTracks: nextTracks,
        selectedMotionTrackId: nextSelected,
        computedAssembly:
          s.motionStudyMode === 'timeline'
            ? computeMotionFrameForState(nextState, s.motionTimeSec)
            : s.computedAssembly,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
      };
    });
  },

  duplicateMotionTimelineTrack: (id) => {
    const state = get();
    const orig = state.motionTimelineTracks.find((t) => t.id === id);
    if (!orig) return null;
    const duration = Math.max(0.1, orig.endSec - orig.startSec);
    return state.addMotionTimelineTrack({
      ...orig,
      id: undefined,
      startSec: orig.endSec,
      endSec: Math.round((orig.endSec + duration) * 100) / 100,
    });
  },

  setMotionLaneEnabled: (instanceId, property, enabled) => {
    clearLiveMotionFrame();
    set((s) => {
      const nextTracks = s.motionTimelineTracks.map((t) =>
        t.instanceId === instanceId && t.property === property ? { ...t, enabled } : t,
      );
      const nextState = { ...s, motionTimelineTracks: nextTracks };
      return {
        motionTimelineTracks: nextTracks,
        computedAssembly:
          s.motionStudyMode === 'timeline'
            ? computeMotionFrameForState(nextState, s.motionTimeSec)
            : s.computedAssembly,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
      };
    });
  },

  clearMotionTimelineTracks: () => {
    clearLiveMotionFrame();
    set((s) => {
      const nextState = { ...s, motionTimelineTracks: [] };
      return {
        motionTimelineTracks: [],
        selectedMotionTrackId: null,
        isPlaying: false,
        motionTimeSec: 0,
        computedAssembly:
          s.motionStudyMode === 'timeline'
            ? computeMotionFrameForState(nextState, 0)
            : s.computedAssembly,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
      };
    });
  },

  setDrivenAxisAngle: (instanceId, angleDeg) => {
    const state = get();
    const resolvedId =
      resolveCoaxialDriveTarget(
        instanceId,
        state.parts,
        PARTS_CATALOG,
        state.computedAssembly.solvedScene,
      ) ?? instanceId;
    const part = state.parts[resolvedId];
    if (!part?.parentConnection) return;
    state.pushHistorySnapshot();
    const nextAngleRad = (angleDeg * Math.PI) / 180;
    const deltaAngle = nextAngleRad - part.parentConnection.angleOffset;
    let nextParts = cloneParts(state.parts);
    nextParts[resolvedId].parentConnection!.angleOffset = nextAngleRad;
    if (Math.abs(deltaAngle) > 1e-7) {
      nextParts = propagateManualGearDelta(nextParts, PARTS_CATALOG, resolvedId, deltaAngle);
    }
    const lockedIds = new Set<string>([resolvedId]);
    const computed = computeWithState(nextParts, 0, lockedIds);
    set((s) => ({
      parts: nextParts,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: s.computeVersion + 1,
      computedAssembly: computed,
    }));
  },

  undo: () => {
    clearLiveMotionFrame();
    const { past, future, parts, computeVersion } = get();
    if (past.length === 0) return;
    const previous = ensureAtLeastOneGrounded(cloneParts(past[past.length - 1]));
    const nextPast = past.slice(0, -1);
    const computed = computeWithState(previous, 0);
    set({
      parts: previous,
      past: nextPast,
      future: [cloneParts(parts), ...future].slice(0, MAX_HISTORY),
      selectedInstanceIds: [],
      mateFirstSelection: null,
      movingInstanceId: null,
      moveMode: null,
      groupDrag: null,
      contextMenu: null,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: computeVersion + 1,
      computedAssembly: computed,
      statusMessage: { type: 'info', text: '操作を元に戻しました (Undo)' },
    });
  },

  redo: () => {
    clearLiveMotionFrame();
    const { past, future, parts, computeVersion } = get();
    if (future.length === 0) return;
    const next = ensureAtLeastOneGrounded(cloneParts(future[0]));
    const nextFuture = future.slice(1);
    const computed = computeWithState(next, 0);
    set({
      parts: next,
      past: [...past, cloneParts(parts)].slice(-MAX_HISTORY),
      future: nextFuture,
      selectedInstanceIds: [],
      mateFirstSelection: null,
      movingInstanceId: null,
      moveMode: null,
      groupDrag: null,
      contextMenu: null,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: computeVersion + 1,
      computedAssembly: computed,
      statusMessage: { type: 'info', text: '操作をやり直しました (Redo)' },
    });
  },

  exportProjectJson: () => {
    const {
      parts,
      submodels,
      motionStudyMode,
      motionTimelineDurationSec,
      motionTimelineLoop,
      motionTimelineExpanded,
      playbackSpeed,
      selectedMotionTrackId,
      motionTimelineTracks,
    } = get();
    return JSON.stringify(
      {
        app: 'mechblock-cad',
        version: 2,
        exportedAt: new Date().toISOString(),
        parts,
        submodels,
        motionTimeline: {
          mode: motionStudyMode,
          durationSec: motionTimelineDurationSec,
          loop: motionTimelineLoop,
          expanded: motionTimelineExpanded,
          playbackSpeed,
          selectedTrackId: selectedMotionTrackId,
          tracks: motionTimelineTracks,
        },
      },
      null,
      2,
    );
  },

  createSubmodel: (memberIds, name) => {
    const state = get();
    const uniqueValid = Array.from(new Set(memberIds)).filter((id) => Boolean(state.parts[id]));
    if (uniqueValid.length < 2) {
      set({
        statusMessage: {
          type: 'error',
          text: 'サブモデル化するには 2 個以上のパーツを選択してください。',
        },
      });
      return null;
    }

    state.pushHistorySnapshot();
    const memberSet = new Set(uniqueValid);
    const cleanedSubmodels: Record<string, SubmodelDefinition> = {};
    for (const [id, sm] of Object.entries(state.submodels)) {
      const remaining = sm.memberIds.filter((mid) => !memberSet.has(mid) && Boolean(state.parts[mid]));
      if (remaining.length === 0) continue;
      cleanedSubmodels[id] = {
        ...sm,
        memberIds: remaining,
        rootInstanceId: remaining.includes(sm.rootInstanceId) ? sm.rootInstanceId : remaining[0],
      };
    }

    const submodelId = createInstanceId('submodel');
    const existingCount = Object.keys(cleanedSubmodels).length;
    const trimmedName = name?.trim();
    const submodelName = trimmedName || `サブモデル ${existingCount + 1}`;
    const rootInstanceId = pickSubmodelRootId(uniqueValid, state.parts);

    cleanedSubmodels[submodelId] = {
      id: submodelId,
      name: submodelName,
      memberIds: uniqueValid,
      rootInstanceId,
      collapsed: true,
    };

    set({
      submodels: cleanedSubmodels,
      activeSubmodelId: null,
      selectedInstanceId: rootInstanceId,
      selectedInstanceIds: uniqueValid,
      contextMenu: null,
      statusMessage: {
        type: 'success',
        text: `「${submodelName}」(${uniqueValid.length}パーツ) をサブモデル化しました（統合メッシュで軽量描画中）。`,
      },
    });
    return submodelId;
  },

  ungroupSubmodel: (submodelId) => {
    const state = get();
    const sm = state.submodels[submodelId];
    if (!sm) return;
    state.pushHistorySnapshot();
    const next = { ...state.submodels };
    delete next[submodelId];
    set({
      submodels: next,
      activeSubmodelId: state.activeSubmodelId === submodelId ? null : state.activeSubmodelId,
      contextMenu: null,
      statusMessage: {
        type: 'info',
        text: `サブモデル「${sm.name}」を解除しました。`,
      },
    });
  },

  enterSubmodel: (submodelId) => {
    const state = get();
    const sm = state.submodels[submodelId];
    if (!sm) return;
    set({
      activeSubmodelId: submodelId,
      toolMode: 'select',
      selectedInstanceId: sm.rootInstanceId,
      selectedInstanceIds: [sm.rootInstanceId],
      contextMenu: null,
      statusMessage: {
        type: 'info',
        text: `サブモデル「${sm.name}」を編集中です（Escでメインモデルへ戻る）。`,
      },
    });
  },

  exitSubmodel: () => {
    const state = get();
    if (!state.activeSubmodelId) return;
    const sm = state.submodels[state.activeSubmodelId];
    set({
      activeSubmodelId: null,
      selectedInstanceId: sm?.rootInstanceId ?? state.selectedInstanceId,
      selectedInstanceIds: sm ? [...sm.memberIds] : state.selectedInstanceIds,
      contextMenu: null,
      statusMessage: {
        type: 'info',
        text: 'メインモデルへ戻りました。',
      },
    });
  },

  renameSubmodel: (submodelId, name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    set((s) => {
      const sm = s.submodels[submodelId];
      if (!sm) return s;
      return {
        submodels: {
          ...s.submodels,
          [submodelId]: { ...sm, name: trimmed },
        },
      };
    });
  },

  toggleSubmodelCollapsed: (submodelId) =>
    set((s) => {
      const sm = s.submodels[submodelId];
      if (!sm) return s;
      const nextCollapsed = sm.collapsed === false ? true : false;
      return {
        submodels: {
          ...s.submodels,
          [submodelId]: { ...sm, collapsed: nextCollapsed },
        },
        statusMessage: {
          type: 'info',
          text: nextCollapsed
            ? `「${sm.name}」を軽量統合表示にしました。`
            : `「${sm.name}」を展開表示にしました。`,
        },
      };
    }),

  duplicateSubmodel: (submodelId) => {
    const state = get();
    const sm = state.submodels[submodelId];
    if (!sm) return null;
    const validIds = sm.memberIds.filter((id) => Boolean(state.parts[id]));
    if (validIds.length === 0) return null;

    state.pushHistorySnapshot();
    const idMap = new Map<string, string>();
    for (const oldId of validIds) {
      const def = PARTS_CATALOG[state.parts[oldId].partTypeId];
      idMap.set(oldId, createInstanceId(def?.category ?? 'part'));
    }

    const nextParts = cloneParts(state.parts);
    const solvedScene = state.computedAssembly.solvedScene;
    const newMemberIds: string[] = [];

    for (const oldId of validIds) {
      const orig = state.parts[oldId];
      const newId = idMap.get(oldId)!;
      newMemberIds.push(newId);

      const parentInSet =
        orig.parentConnection && idMap.has(orig.parentConnection.parentInstanceId);
      let newPart: PlacedPart;

      if (parentInSet && orig.parentConnection) {
        newPart = {
          instanceId: newId,
          partTypeId: orig.partTypeId,
          color: orig.color,
          grounded: false,
          parentConnection: {
            ...orig.parentConnection,
            parentInstanceId: idMap.get(orig.parentConnection.parentInstanceId)!,
          },
          secondaryConstraints: orig.secondaryConstraints
            .filter((sc) => idMap.has(sc.targetInstanceId))
            .map((sc) => ({
              ...sc,
              targetInstanceId: idMap.get(sc.targetInstanceId)!,
            })),
          driver: orig.driver ? { ...orig.driver } : undefined,
        };
      } else {
        const solved = solvedScene[oldId];
        const pos: [number, number, number] = solved
          ? [
              solved.worldTransform.position[0] + STUD_PITCH * 2,
              solved.worldTransform.position[1],
              solved.worldTransform.position[2],
            ]
          : [
              (orig.rootTransform?.position[0] ?? 0) + STUD_PITCH * 2,
              orig.rootTransform?.position[1] ?? 0,
              orig.rootTransform?.position[2] ?? 0,
            ];
        const quat: [number, number, number, number] = solved
          ? [...solved.worldTransform.quaternion]
          : orig.rootTransform
            ? [...orig.rootTransform.quaternion]
            : [0, 0, 0, 1];
        newPart = {
          instanceId: newId,
          partTypeId: orig.partTypeId,
          color: orig.color,
          grounded: false,
          rootTransform: { position: pos, quaternion: quat },
          parentConnection: null,
          secondaryConstraints: orig.secondaryConstraints
            .filter((sc) => idMap.has(sc.targetInstanceId))
            .map((sc) => ({
              ...sc,
              targetInstanceId: idMap.get(sc.targetInstanceId)!,
            })),
          driver: orig.driver ? { ...orig.driver } : undefined,
        };
      }

      nextParts[newId] = newPart;
    }

    const newSubmodelId = createInstanceId('submodel');
    const newRootId = idMap.get(sm.rootInstanceId) ?? newMemberIds[0];
    const computed = computeWithState(nextParts, 0);

    set((prev) => ({
      parts: nextParts,
      submodels: {
        ...prev.submodels,
        [newSubmodelId]: {
          id: newSubmodelId,
          name: `${sm.name} (コピー)`,
          memberIds: newMemberIds,
          rootInstanceId: newRootId,
          collapsed: sm.collapsed ?? true,
        },
      },
      activeSubmodelId: null,
      selectedInstanceId: newRootId,
      selectedInstanceIds: newMemberIds,
      contextMenu: null,
      isPlaying: false,
      motionTimeSec: 0,
      dragTarget: null,
      isDirty: false,
      computeVersion: prev.computeVersion + 1,
      computedAssembly: computed,
      statusMessage: {
        type: 'success',
        text: `サブモデル「${sm.name}」を複製しました。`,
      },
    }));
    return newSubmodelId;
  },

  deleteSubmodel: (submodelId) => {
    const state = get();
    const sm = state.submodels[submodelId];
    if (!sm) return;
    state.pushHistorySnapshot();
    const toDelete = new Set(sm.memberIds);
    const nextParts: Record<string, PlacedPart> = {};
    for (const [id, part] of Object.entries(state.parts)) {
      if (toDelete.has(id)) continue;
      nextParts[id] = {
        ...part,
        secondaryConstraints: part.secondaryConstraints.filter(
          (sc) => !toDelete.has(sc.targetInstanceId),
        ),
        ...(part.parentConnection && toDelete.has(part.parentConnection.parentInstanceId)
          ? {
              parentConnection: null,
              rootTransform: state.computedAssembly.solvedScene[id]
                ? matrixToRootTransform(state.computedAssembly.solvedScene[id].worldMatrix)
                : part.rootTransform,
            }
          : {}),
      };
    }
    const finalParts = ensureAtLeastOneGrounded(nextParts);
    const computed = computeWithState(finalParts, 0);
    set((prev) => {
      const nextSubmodels = { ...prev.submodels };
      delete nextSubmodels[submodelId];
      const pruned = pruneSubmodelsForParts(nextSubmodels, finalParts, prev.activeSubmodelId);
      return {
        parts: finalParts,
        submodels: pruned.submodels,
        activeSubmodelId: pruned.activeSubmodelId,
        selectedInstanceId: null,
        selectedInstanceIds: [],
        contextMenu: null,
        isPlaying: false,
        motionTimeSec: 0,
        dragTarget: null,
        groupDrag: null,
        isDirty: false,
        computeVersion: prev.computeVersion + 1,
        computedAssembly: computed,
        statusMessage: {
          type: 'info',
          text: `サブモデル「${sm.name}」を削除しました。`,
        },
      };
    });
  },

  selectSubmodel: (submodelId) => {
    const state = get();
    const sm = state.submodels[submodelId];
    if (!sm) return;
    const validIds = sm.memberIds.filter((id) => Boolean(state.parts[id]));
    if (validIds.length === 0) return;
    set({
      selectedInstanceId: sm.rootInstanceId && state.parts[sm.rootInstanceId] ? sm.rootInstanceId : validIds[0],
      selectedInstanceIds: validIds,
      contextMenu: null,
    });
  },

  importProjectJson: (jsonText) => {
    try {
      const parsed = JSON.parse(jsonText) as {
        parts?: Record<string, PlacedPart>;
        submodels?: Record<string, SubmodelDefinition>;
        motionTimeline?: {
          mode?: 'driver' | 'timeline';
          durationSec?: number;
          loop?: boolean;
          expanded?: boolean;
          playbackSpeed?: number;
          selectedTrackId?: string | null;
          tracks?: MotionTimelineTrack[];
        };
      };
      if (!parsed || typeof parsed.parts !== 'object' || parsed.parts === null) {
        throw new Error('Invalid project structure');
      }
      get().pushHistorySnapshot();
      clearLiveMotionFrame();
      const loadedParts = ensureAtLeastOneGrounded(
        sanitizeIncompatibleSecondaryConstraints(parsed.parts),
      );
      const rawSubmodels =
        parsed.submodels && typeof parsed.submodels === 'object' ? parsed.submodels : {};
      const pruned = pruneSubmodelsForParts(rawSubmodels, loadedParts, null);
      const rawMt = parsed.motionTimeline;
      const nowMs = Date.now();
      const loadedTracks = Array.isArray(rawMt?.tracks)
        ? rawMt.tracks
            .filter(
              (t): t is MotionTimelineTrack =>
                Boolean(t && typeof t.instanceId === 'string' && loadedParts[t.instanceId]),
            )
            .map((t, idx) =>
              normalizeMotionTrack({
                id:
                  typeof t.id === 'string' && t.id.trim().length > 0
                    ? t.id
                    : `track_import_${idx}_${nowMs}`,
                instanceId: t.instanceId,
                property: t.property === 'slide_mm' ? 'slide_mm' : 'rotation_deg',
                startSec: t.startSec,
                endSec: t.endSec,
                fromValue: t.fromValue,
                toValue: t.toValue,
                easing: t.easing === 'ease_in_out' ? 'ease_in_out' : 'linear',
                inputMode:
                  t.inputMode === 'delta'
                    ? 'delta'
                    : t.inputMode === 'speed'
                      ? 'speed'
                      : undefined,
                speedPerSec: t.speedPerSec,
                enabled: t.enabled,
                color: t.color,
                label: t.label,
              }),
            )
        : [];
      const loadedMode: 'driver' | 'timeline' =
        rawMt?.mode === 'timeline'
          ? 'timeline'
          : rawMt?.mode === 'driver'
            ? 'driver'
            : loadedTracks.length > 0
              ? 'timeline'
              : 'driver';
      const maxTrackEndSec = loadedTracks.reduce(
        (maxEnd, t) => Math.max(maxEnd, t.endSec),
        0,
      );
      const baseDuration =
        typeof rawMt?.durationSec === 'number' && Number.isFinite(rawMt.durationSec)
          ? rawMt.durationSec
          : 6;
      const loadedDuration = Math.max(
        0.5,
        Math.min(120, Math.max(baseDuration, Math.ceil(maxTrackEndSec))),
      );
      const loadedLoop = typeof rawMt?.loop === 'boolean' ? rawMt.loop : true;
      const loadedPlaybackSpeed =
        typeof rawMt?.playbackSpeed === 'number' && Number.isFinite(rawMt.playbackSpeed)
          ? Math.max(0.1, Math.min(10, rawMt.playbackSpeed))
          : 1.0;
      const loadedExpanded =
        typeof rawMt?.expanded === 'boolean'
          ? rawMt.expanded
          : loadedMode === 'timeline' || loadedTracks.length > 0;
      const loadedSelectedTrackId =
        typeof rawMt?.selectedTrackId === 'string' &&
        loadedTracks.some((t) => t.id === rawMt.selectedTrackId)
          ? rawMt.selectedTrackId
          : (loadedTracks[0]?.id ?? null);
      const ids = Object.keys(loadedParts);
      const computed = computeMotionFrameForState(
        {
          parts: loadedParts,
          motionStudyMode: loadedMode,
          motionTimelineTracks: loadedTracks,
        },
        0,
      );
      set((s) => ({
        parts: loadedParts,
        submodels: pruned.submodels,
        activeSubmodelId: null,
        selectedInstanceId: ids[0] ?? null,
        selectedInstanceIds: ids[0] ? [ids[0]] : [],
        mateFirstSelection: null,
        movingInstanceId: null,
        moveMode: null,
        groupDrag: null,
        contextMenu: null,
        jointDraft: { ...INITIAL_JOINT_DRAFT },
        isPlaying: false,
        motionTimeSec: 0,
        motionStudyMode: loadedMode,
        motionTimelineTracks: loadedTracks,
        motionTimelineDurationSec: loadedDuration,
        motionTimelineLoop: loadedLoop,
        motionTimelineExpanded: loadedExpanded,
        playbackSpeed: loadedPlaybackSpeed,
        selectedMotionTrackId: loadedSelectedTrackId,
        motionBarOpen:
          loadedMode === 'timeline' || loadedTracks.length > 0 ? true : s.motionBarOpen,
        dragTarget: null,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
        computedAssembly: computed,
        statusMessage: {
          type: 'success',
          text:
            loadedTracks.length > 0
              ? `${ids.length} 個のパーツとタイムライン（${loadedTracks.length} クリップ）を読み込みました。`
              : `${ids.length} 個のパーツを読み込みました。`,
        },
      }));
    } catch {
      set({
        statusMessage: {
          type: 'error',
          text: 'プロジェクトファイルの読み込みに失敗しました（JSON形式を確認してください）。',
        },
      });
    }
  },
}));
