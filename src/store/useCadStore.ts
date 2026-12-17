import { create } from 'zustand';
import * as THREE from 'three';
import {
  getAvailableColorsForPart,
  getColorByCode,
  getDefaultColorHexForPart,
  PARTS_CATALOG,
  STUD_PITCH,
} from '../catalog/partsCatalog';
import { autoJoinNearbyFasteners } from '../engine/autoJoin';
import { createSet42088PresetParts } from '../engine/buildSet42088';
import {
  analyzeJointConnection,
  applyDeltaToExtraRoots,
  buildAssemblyGraph,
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
  buildJointOriginMatrix,
  computeAssembly,
  computeDriverDeltaRad,
  computeDriverTimeForDeg,
  getDriverLimitsDeg,
  resolveCoaxialDriveTarget,
  sanitizeJointTypeForConnectors,
  solveMultiJoint,
} from '../engine/kinematicsSolver';
import {
  findCollisionFreeConnectorOffset,
  findCollisionFreeRootPosition,
} from '../solver/interferenceSolver';
import {
  areConnectorsCompatible,
  areJointConnectorsCompatible,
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
  MotionDriver,
  ParentConnection,
  PlacedPart,
  PresetId,
  RootTransform,
  SoftTargetConstraint,
  SolvedScene,
  ToolMode,
} from '../types/cad';

const MAX_HISTORY = 50;

export interface StatusMessage {
  type: 'info' | 'success' | 'error';
  text: string;
  suggestions?: string[];
}

export interface GroupDragSnapTarget {
  parentInstanceId: string;
  parentConnectorId: string;
  myConnectorId: string;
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

  // BVH Interference toggle & CAD View options
  interferenceEnabled: boolean;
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

  setToolMode: (mode: ToolMode) => void;
  setActivePartTypeId: (partTypeId: string) => void;
  setActiveColor: (color: string) => void;
  selectPart: (instanceId: string | null) => void;
  setSelectedParts: (instanceIds: string[]) => void;
  togglePartSelection: (instanceId: string) => void;
  deleteSelectedParts: () => void;
  updateSelectedPartsColor: (color: string) => void;
  clearStatus: () => void;
  toggleInterference: () => void;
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
  ) => void;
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
    overrides?: { slideOffset?: number; flipped?: boolean },
  ) => void;
  commitMoveToRootPosition: (position: [number, number, number]) => void;
  duplicateSelectedPart: () => void;
  rotatePlacement: (deltaRad: number) => void;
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
  advanceMotion: (deltaSec: number) => void;
  stepMotionDeg: (deltaDeg: number) => void;
  resetMotion: () => void;
  setPlaybackSpeed: (speed: number) => void;
  applyCurrentMotionPose: () => void;
  setDrivenAxisAngle: (instanceId: string, angleDeg: number) => void;

  undo: () => void;
  redo: () => void;
  exportProjectJson: () => string;
  importProjectJson: (jsonText: string) => void;
}

function cloneParts(parts: Record<string, PlacedPart>): Record<string, PlacedPart> {
  return JSON.parse(JSON.stringify(parts)) as Record<string, PlacedPart>;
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
              targetInstanceId: 'piston',
              targetConnectorId: 'pin_hole',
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
              targetInstanceId: 'rocker',
              targetConnectorId: 'hole_4',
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
      info: '2点合致デモを読み込みました。「2点合致 (Mate)」モードで赤ビーム先端と青ビーム先端をクリックしてください。',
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
          partTypeId: 'pin_2L',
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
            angleOffset: (130 * Math.PI) / 180,
            slideOffset: STUD_PITCH,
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
            targetInstanceId: 'rocker',
            targetConnectorId: 'hole_4',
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

export function pickCompatibleConnector(
  childConnectors: ConnectorDef[],
  parentConnType: ConnectorDef['type'],
  connectorIndex: number,
): ConnectorDef | undefined {
  const compatible = childConnectors.filter((c) =>
    areConnectorsCompatible(parentConnType, c.type),
  );
  if (compatible.length === 0) return undefined;
  const idx = ((connectorIndex % compatible.length) + compatible.length) % compatible.length;
  return compatible[idx];
}

function inferDefaultJointType(
  conn1Type: ConnectorDef['type'],
  conn2Type: ConnectorDef['type'],
  childCategory?: PlacedPart['partTypeId'] extends string ? string : never,
): JointType {
  if (conn1Type === 'SLIDER_CARRIAGE' || conn2Type === 'SLIDER_RAIL') return 'slider';
  if (
    (conn1Type === 'AXLE' && conn2Type === 'AXLE_HOLE') ||
    (conn1Type === 'AXLE_HOLE' && conn2Type === 'AXLE')
  ) {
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
  if (conn1Type === 'AXLE' || conn2Type === 'AXLE') return 'cylindrical';
  if (childCategory === 'pin' && conn1Type === 'PIN' && conn2Type === 'PIN_HOLE') {
    return 'rigid';
  }
  return 'revolute';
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
export function getMovingGroupIdsForMoveTool(
  parts: Record<string, PlacedPart>,
  movingId: string,
  solvedScene?: SolvedScene,
): { movingGroupIds: Set<string>; detachesFromGrounded: boolean } {
  const { groupIds, isGroundedGroup } = getMovableGroupForDrag(
    movingId,
    parts,
    PARTS_CATALOG,
    solvedScene,
  );
  if (isGroundedGroup && !parts[movingId]?.grounded) {
    return {
      movingGroupIds: collectSubtreeIds(parts, movingId),
      detachesFromGrounded: true,
    };
  }
  return {
    movingGroupIds: groupIds,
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
): AssemblyComputeResult {
  return computeAssembly(parts, PARTS_CATALOG, {
    timeSec,
    seedBranches: true,
  });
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
  interferenceEnabled: true,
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
    set((prev) => ({
      parts: finalParts,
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
    }));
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
      set((s) => ({
        computedAssembly: res,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
      }));
      return res;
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

    const nextParts = cloneParts(state.parts);
    for (const [id, p] of Object.entries(nextParts)) {
      if (p.parentConnection) {
        if (latest.activeAnglesRad[id] !== undefined) {
          p.parentConnection.angleOffset = latest.activeAnglesRad[id];
        }
        if (latest.activeSlidesMm[id] !== undefined) {
          p.parentConnection.slideOffset = latest.activeSlidesMm[id];
        }
      } else if (latest.activeRootTransforms[id]) {
        p.rootTransform = {
          position: [...latest.activeRootTransforms[id].position],
          quaternion: [...latest.activeRootTransforms[id].quaternion],
        };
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

    const combinedGroup = new Set<string>(primary.groupIds);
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
    }

    const initialMatrices: Record<string, THREE.Matrix4> = {};
    const previewMatrices: Record<string, THREE.Matrix4> = {};
    for (const id of combinedGroup) {
      const m = primary.solvedScene[id]?.worldMatrix;
      if (!m) continue;
      initialMatrices[id] = m.clone();
      previewMatrices[id] = m.clone();
    }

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
    const gridDeltaVec = new THREE.Vector3(...effectiveDelta);
    const translatedMap = translateGroupMatrices(initialMap, gridDeltaVec, groupSet);
    const grabbedTranslated = rawTranslatedMap.get(gd.grabbedInstanceId);
    const grabbedPart = state.parts[gd.grabbedInstanceId];
    const grabbedDef = grabbedPart ? PARTS_CATALOG[grabbedPart.partTypeId] : undefined;

    let bestMatch: {
      dist: number;
      parentInstanceId: string;
      parentConnectorId: string;
      parentConnWorldMatrix: THREE.Matrix4;
      parentConnType: ConnectorDef['type'];
      snapPos: [number, number, number];
      snapAxis: [number, number, number];
      myConnectorId: string;
      myConnType: ConnectorDef['type'];
      myConnInitialWorldMatrix: THREE.Matrix4;
    } | null = null;

    const SNAP_RADIUS_MM = 7.5;
    if (grabbedTranslated && grabbedDef) {
      const solvedScene = state.computedAssembly.solvedScene;
      const grabbedInitial = gd.initialMatrices[gd.grabbedInstanceId];
      if (grabbedInitial) {
        const myConnPos = new THREE.Vector3();
        const otherConnPos = new THREE.Vector3();

        for (const myConn of grabbedDef.connectors) {
          if (myConn.type === 'GEAR') continue;
          const localMat = buildJointOriginMatrix(myConn);
          const translatedConnMat = new THREE.Matrix4().multiplyMatrices(
            grabbedTranslated,
            localMat,
          );
          myConnPos.setFromMatrixPosition(translatedConnMat);

          for (const otherId of Object.keys(state.parts)) {
            if (groupSet.has(otherId)) continue;
            const otherSolved = solvedScene[otherId];
            if (!otherSolved) continue;

            for (const otherConn of Object.values(otherSolved.connectors)) {
              if (!areConnectorsCompatible(otherConn.type, myConn.type)) continue;
              otherConnPos.set(...otherConn.worldPosition);
              const dist = myConnPos.distanceTo(otherConnPos);
              if (dist <= SNAP_RADIUS_MM && (!bestMatch || dist < bestMatch.dist)) {
                const myConnInitialWorldMatrix = new THREE.Matrix4().multiplyMatrices(
                  grabbedInitial,
                  localMat,
                );
                bestMatch = {
                  dist,
                  parentInstanceId: otherId,
                  parentConnectorId: otherConn.id,
                  parentConnWorldMatrix: otherConn.worldMatrix,
                  parentConnType: otherConn.type,
                  snapPos: [...otherConn.worldPosition],
                  snapAxis: [...otherConn.worldAxis],
                  myConnectorId: myConn.id,
                  myConnType: myConn.type,
                  myConnInitialWorldMatrix,
                };
              }
            }
          }
        }
      }
    }

    const previewMatrices: Record<string, THREE.Matrix4> = {};
    let snapTarget: GroupDragSnapTarget | null = null;

    if (bestMatch) {
      const slideOffset =
        bestMatch.parentConnType === 'PIN_HOLE' && bestMatch.myConnType === 'PIN_HOLE'
          ? STUD_PITCH
          : 0;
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
        0,
        { slideOffsetMm: slideOffset, flipZ: false, order: 'rollThenFlip' },
      );

      if (deltaMat) {
        for (const id of groupSet) {
          const node = workingNodes.get(id);
          if (node) previewMatrices[id] = node.worldMatrix;
        }
        snapTarget = {
          parentInstanceId: bestMatch.parentInstanceId,
          parentConnectorId: bestMatch.parentConnectorId,
          myConnectorId: bestMatch.myConnectorId,
          slideOffset,
          flipped: false,
          snapPos: bestMatch.snapPos,
          snapAxis: bestMatch.snapAxis,
        };
      }
    }

    if (!snapTarget) {
      for (const [id, m] of translatedMap.entries()) {
        previewMatrices[id] = m;
      }
    }

    set((s) => {
      if (!s.groupDrag) return s;
      return {
        groupDrag: {
          ...s.groupDrag,
          deltaTranslation: snapTarget ? deltaTranslation : effectiveDelta,
          previewMatrices,
          snapTarget,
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
    const solvedScene = state.computedAssembly.solvedScene;
    let statusText = `${groupSet.size} 個の連結パーツを剛体として一体移動しました。`;

    if (gd.snapTarget) {
      const st = gd.snapTarget;
      const grabId = gd.grabbedInstanceId;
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
        const deltaMatrix = computeConnectorSnapDelta(
          targetConnSolved.worldMatrix,
          myConnInitialWorldMatrix,
          0,
          { slideOffsetMm: st.slideOffset, flipZ: st.flipped, order: 'rollThenFlip' },
        );

        if (grabbedPart.parentConnection) {
          nextParts = rerootSubtreeAt(nextParts, PARTS_CATALOG, grabId);
        }

        const updatedGrabbed = nextParts[grabId];
        if (updatedGrabbed) {
          updatedGrabbed.grounded = false;
          updatedGrabbed.rootTransform = undefined;
          updatedGrabbed.parentConnection = {
            parentInstanceId: st.parentInstanceId,
            parentConnectorId: st.parentConnectorId,
            myConnectorId: st.myConnectorId,
            jointType: inferDefaultJointType(
              myConnDef.type,
              targetConnSolved.type,
              grabbedDef.category,
            ),
            angleOffset: 0,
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
    get().pushHistorySnapshot();
    const preset = createPresetParts(presetId);
    const computed = computeWithState(preset.parts, 0);
    set((s) => ({
      parts: preset.parts,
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
    get().pushHistorySnapshot();
    const computed = computeWithState({}, 0);
    set((s) => ({
      parts: {},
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

  addRootPart: (partTypeId, color, position) => {
    const state = get();
    const typeId = partTypeId ?? state.activePartTypeId;
    const partColor = resolveValidColorHex(typeId, color ?? state.activeColor);
    const def = PARTS_CATALOG[typeId];
    if (!def) return;

    state.pushHistorySnapshot();
    const existingRoots = Object.values(state.parts).filter((p) => !p.parentConnection).length;
    const instanceId = createInstanceId(def.category);

    const angle = state.placeAngleOffset;
    const qz = Math.sin(angle / 2);
    const qw = Math.cos(angle / 2);
    const basePos: [number, number, number] = position ?? [0, existingRoots * 16, 0];

    const resolvedRoot = state.interferenceEnabled
      ? findCollisionFreeRootPosition(
          state.parts,
          PARTS_CATALOG,
          typeId,
          partColor,
          basePos,
          angle,
        )
      : { position: basePos, hasCollision: false };

    const newPart: PlacedPart = {
      instanceId,
      partTypeId: typeId,
      color: partColor,
      rootTransform: {
        position: resolvedRoot.position,
        quaternion: [0, 0, qz, qw],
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
      const computed = computeWithState(nextParts, 0);
      return {
        parts: nextParts,
        selectedInstanceId: instanceId,
        selectedInstanceIds: [instanceId],
        isPlaying: false,
        motionTimeSec: 0,
        dragTarget: null,
        isDirty: false,
        computeVersion: prev.computeVersion + 1,
        computedAssembly: computed,
        statusMessage: {
          type: resolvedRoot.hasCollision ? 'info' : 'success',
          text:
            (resolvedRoot.hasCollision
              ? `${def.name} を配置しました（周辺パーツとの干渉を確認してください）。`
              : `${def.name} を干渉のない位置へ配置しました。`) + autoNote,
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

    state.pushHistorySnapshot();
    const instanceId = createInstanceId(childDef.category);
    const baseSlide =
      parentConn.type === 'PIN_HOLE' && compatibleConn.type === 'PIN_HOLE' ? STUD_PITCH : 0;
    const desiredAngle = overrides?.angleOffset ?? state.placeAngleOffset;
    const desiredSlide = overrides?.slideOffset ?? baseSlide + state.placeSlideOffset;
    const desiredFlipped = overrides?.flipped ?? state.placeFlipped;

    const resolvedOffset =
      state.interferenceEnabled && overrides?.slideOffset === undefined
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
        : { slideOffset: desiredSlide, flipped: desiredFlipped, hasCollision: false };

    const rawJointType =
      overrides?.jointType ??
      inferDefaultJointType(compatibleConn.type, parentConn.type, childDef.category);
    const jointType = sanitizeJointTypeForConnectors(
      rawJointType,
      parentConn.type,
      compatibleConn.type,
    );

    const newPart: PlacedPart = {
      instanceId,
      partTypeId: typeId,
      color: partColor,
      parentConnection: {
        parentInstanceId,
        parentConnectorId,
        myConnectorId: compatibleConn.id,
        jointType,
        angleOffset: desiredAngle,
        slideOffset: resolvedOffset.slideOffset,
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
      const computed = computeWithState(nextParts, 0);
      return {
        parts: nextParts,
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
        );
      }
      const nextParts = {
        ...prev.parts,
        [instanceId]: {
          ...current,
          parentConnection: mergedPc,
        },
      };
      const computed = computeWithState(nextParts, 0);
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
      const nextParts = {
        ...prev.parts,
        [instanceId]: {
          ...current,
          rootTransform: {
            position: patch.position ?? curRoot.position,
            quaternion: patch.quaternion ?? curRoot.quaternion,
          },
        },
      };
      const computed = computeWithState(nextParts, 0);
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
      const computed = computeWithState(nextParts, prev.motionTimeSec);
      return {
        parts: nextParts,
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
    set((prev) => ({
      parts: finalParts,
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
    }));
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
      statusMessage: {
        type: 'info',
        text:
          mode === 'drag'
            ? `${def?.name ?? partTypeId} をドラッグ中: 3Dビュー内で離すと配置・スナップ（←→で回転、Tabで穴切替）`
            : `${def?.name ?? partTypeId} を配置中: 左クリックで配置 / 右クリック・Escで終了 / ←→で回転`,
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
      statusMessage: {
        type: 'info',
        text:
          mode === 'drag'
            ? `${def?.name ?? instanceId} をドラッグ移動中: コネクタに近づけて離すとスナップ（←/→で90°回転、Tabで穴切替）`
            : `${def?.name ?? instanceId} を移動中: 接続先をクリックしてスナップ（←/→で90°回転、Tabで穴切替、Escでキャンセル）`,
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

    const filteredParts: Record<string, PlacedPart> = {};
    for (const [id, p] of Object.entries(state.parts)) {
      if (!movingGroupIds.has(id)) filteredParts[id] = p;
    }

    const desiredSlide = overrides?.slideOffset ?? state.placeSlideOffset;
    const desiredFlipped = overrides?.flipped ?? state.placeFlipped;
    const resolvedOffset =
      state.interferenceEnabled && overrides?.slideOffset === undefined
        ? findCollisionFreeConnectorOffset(
            filteredParts,
            PARTS_CATALOG,
            movingPart.partTypeId,
            movingPart.color,
            parentInstanceId,
            parentConnectorId,
            chosenConn.id,
            state.placeAngleOffset,
            desiredSlide,
            desiredFlipped,
          )
        : { slideOffset: desiredSlide, flipped: desiredFlipped, hasCollision: false };

    state.pushHistorySnapshot();
    let nextParts = cloneParts(state.parts);
    if (!detachesFromGrounded && nextParts[movingId]?.parentConnection) {
      nextParts = rerootSubtreeAt(nextParts, PARTS_CATALOG, movingId);
    }

    const parentConnWorldMatrix = solvedScene[parentInstanceId]?.connectors[parentConnectorId]?.worldMatrix;
    const movingConnWorldMatrix = solvedScene[movingId]?.connectors[chosenConn.id]?.worldMatrix;
    const deltaMatrix =
      parentConnWorldMatrix && movingConnWorldMatrix
        ? computeConnectorSnapDelta(
            parentConnWorldMatrix,
            movingConnWorldMatrix,
            state.placeAngleOffset,
            {
              slideOffsetMm: resolvedOffset.slideOffset,
              flipZ: Boolean(resolvedOffset.flipped),
              order: 'rollThenFlip',
            },
          )
        : null;

    nextParts[movingId] = {
      ...nextParts[movingId],
      grounded: false,
      rootTransform: undefined,
      parentConnection: {
        parentInstanceId,
        parentConnectorId,
        myConnectorId: chosenConn.id,
        jointType:
          movingPart.parentConnection?.jointType ??
          inferDefaultJointType(chosenConn.type, parentConn.type, movingDef.category),
        angleOffset: state.placeAngleOffset,
        slideOffset: resolvedOffset.slideOffset,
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

  commitMoveToRootPosition: (position) => {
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

    state.pushHistorySnapshot();
    let nextParts = cloneParts(state.parts);
    if (!detachesFromGrounded && nextParts[movingId]?.parentConnection) {
      nextParts = rerootSubtreeAt(nextParts, PARTS_CATALOG, movingId);
    }

    const angle = state.placeAngleOffset;
    const qz = Math.sin(angle / 2);
    const qw = Math.cos(angle / 2);
    nextParts[movingId] = {
      ...nextParts[movingId],
      parentConnection: null,
      rootTransform: {
        position,
        quaternion: [0, 0, qz, qw],
      },
    };

    const newMovingMatrix = new THREE.Matrix4().compose(
      new THREE.Vector3(position[0], position[1], position[2]),
      new THREE.Quaternion(0, 0, qz, qw).normalize(),
      new THREE.Vector3(1, 1, 1),
    );
    const deltaMatrix = newMovingMatrix.multiply(oldMovingMatrix.invert());
    applyDeltaToExtraRoots(nextParts, movingGroupIds, movingId, deltaMatrix, solvedScene);

    let finalParts = ensureAtLeastOneGrounded(nextParts);
    let autoJoinedCount = 0;
    if (state.autoPinJoinEnabled) {
      const aj = autoJoinNearbyFasteners(finalParts, PARTS_CATALOG, Array.from(movingGroupIds));
      if (aj.joinedCount > 0) {
        finalParts = ensureAtLeastOneGrounded(aj.parts);
        autoJoinedCount = aj.joinedCount;
      }
    }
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

  duplicateSelectedPart: () => {
    const state = get();
    const selectedId = state.selectedInstanceId;
    if (!selectedId) return;
    const selected = state.parts[selectedId];
    if (!selected) return;

    set({
      activePartTypeId: selected.partTypeId,
      activeColor: selected.color,
      toolMode: 'place',
      placeMode: 'click',
      movingInstanceId: null,
      moveMode: null,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      placeConnectorIndex: 0,
      placeAngleOffset: selected.parentConnection?.angleOffset ?? 0,
      placeSlideOffset: 0,
      placeFlipped: Boolean(selected.parentConnection?.flipped),
      statusMessage: {
        type: 'info',
        text: '複製配置モード: 接続先をクリックすると同じパーツを配置できます。',
      },
    });
  },

  rotatePlacement: (deltaRad) =>
    set((s) => ({ placeAngleOffset: s.placeAngleOffset + deltaRad })),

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
    const def = PARTS_CATALOG[part.partTypeId];
    const defaultConn = def?.connectors.find((c) => c.type !== 'GEAR') ?? def?.connectors[0];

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
        ...INITIAL_JOINT_DRAFT,
        mode: part.parentConnection ? 'add' : 'replace',
        component1: defaultConn ? { instanceId, connectorId: defaultConn.id } : null,
      },
      statusMessage: {
        type: 'info',
        text: `${def?.name ?? instanceId} をコンポーネント1に設定しました。接続先（親側）のコネクタをクリックしてください。`,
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

    const solved = solveSceneGraph(state.parts, PARTS_CATALOG)[instanceId];
    if (!solved) return;

    state.pushHistorySnapshot();
    const nextParts = cloneParts(state.parts);
    nextParts[instanceId] = {
      ...nextParts[instanceId],
      parentConnection: null,
      rootTransform: {
        position: [...solved.worldTransform.position],
        quaternion: [...solved.worldTransform.quaternion],
      },
    };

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
        text: 'ジョイントを解除し、現在の空間位置でルートパーツ化しました。',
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
      const mismatchReason =
        conn1?.type === 'PIN_HOLE' && conn2?.type === 'PIN_HOLE'
          ? 'ビーム等の穴同士は直接ジョイントできません。もう一方はピンまたはアクスルを選択してください。'
          : conn1?.type === 'AXLE_HOLE' && conn2?.type !== 'AXLE'
            ? 'アクスル穴（十字穴）にはアクスル（十字軸）を選択してください。'
            : conn1?.type === 'PIN' && conn2?.type === 'PIN'
              ? 'ピン同士は直接ジョイントできません。もう一方はビームやブロックの穴を選択してください。'
              : 'このコネクタ同士はジョイントできません。対応するオス/メス（穴とピン・アクスル等）を選択してください。';
      set({
        statusMessage: {
          type: 'error',
          text: mismatchReason,
        },
      });
      return;
    }

    const childCat = part1 ? PARTS_CATALOG[part1.partTypeId]?.category : undefined;
    const jointType =
      conn1 && conn2
        ? sanitizeJointTypeForConnectors(
            inferDefaultJointType(conn1.type, conn2.type, childCat),
            conn1.type,
            conn2.type,
          )
        : 'revolute';
    const slideOffsetMm =
      conn1?.type === 'PIN_HOLE' && conn2?.type === 'PIN_HOLE' ? STUD_PITCH : 0;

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

    set({
      jointDraft: {
        ...state.jointDraft,
        component2: ref,
        mode,
        jointType,
        slideOffsetMm,
        angleOffsetDeg: 0,
        flipped: false,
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
      flipped,
      solutionIndex,
    } = state.jointDraft;
    if (!component1 || !component2) return;

    const comp1Part = state.parts[component1.instanceId];
    const comp2Part = state.parts[component2.instanceId];
    if (!comp1Part || !comp2Part) return;

    // Multi-joint mode: solve across all movable DOFs in the assembly while keeping primary tree intact
    if (mode === 'add') {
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
      const nextParts = cloneParts(state.parts);
      for (const mv of multiRes.moves) {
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

      const computed = computeWithState(nextParts, 0);
      set((prev) => ({
        parts: nextParts,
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
          text: `複数ジョイント（閉ループ）を追加しました（${multiRes.movedPartCount} パーツ移動 / 誤差: ${multiRes.residualErrorMm.toExponential(2)} mm）`,
        },
      }));
      return;
    }

    // Primary joint / Sub-assembly join: keep grounded assembly fixed and rigidly transform non-grounded group by ΔM
    const analysis = analyzeJointConnection(
      component1.instanceId,
      component2.instanceId,
      state.parts,
      PARTS_CATALOG,
      state.computedAssembly.solvedScene,
    );
    if (analysis.sameGroup) {
      const subtree = collectSubtreeIds(state.parts, component1.instanceId);
      if (subtree.has(component2.instanceId)) {
        set({
          statusMessage: {
            type: 'error',
            text: '循環参照になるため「追加 (複数ジョイント)」モードに切り替えてください。',
          },
        });
        return;
      }
    }

    const moveComp2Instead = !analysis.sameGroup && analysis.movingSide === 2;
    const movingRef = moveComp2Instead ? component2 : component1;
    const fixedRef = moveComp2Instead ? component1 : component2;
    const movingGroupIds =
      analysis.movingSide === 2 ? analysis.group2 : analysis.group1;

    state.pushHistorySnapshot();
    const baseParts = cloneParts(state.parts);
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
    const resolvedOffset =
      state.interferenceEnabled && slideOffsetMm === 0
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
          )
        : { slideOffset: slideOffsetMm, flipped, hasCollision: false };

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
    );

    target.grounded = false;
    target.rootTransform = undefined;
    target.parentConnection = {
      parentInstanceId: fixedRef.instanceId,
      parentConnectorId: fixedRef.connectorId,
      myConnectorId: movingRef.connectorId,
      jointType: sanitizedJointType,
      angleOffset: desiredAngle,
      slideOffset: resolvedOffset.slideOffset,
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
    const finalParts = ensureAtLeastOneGrounded(nextParts);
    const computed = computeWithState(finalParts, 0);

    set((prev) => ({
      parts: finalParts,
      toolMode: 'select',
      selectedInstanceId: movingRef.instanceId,
      selectedInstanceIds: [movingRef.instanceId],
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
          !analysis.sameGroup && movingGroupIds.size > 1
            ? `${movingGroupIds.size} 個の連結パーツを剛体移動してジョイント (${jointType.toUpperCase()}) を確定しました。`
            : !analysis.sameGroup
              ? `別パーツを移動してジョイント (${jointType.toUpperCase()}) を確定しました。`
              : `ジョイント (${jointType.toUpperCase()}) を確定しました。`,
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
      set({
        mateFirstSelection: ref,
        statusMessage: {
          type: 'info',
          text: '1点目を選択しました。接続先の2つ目の穴をクリックしてください（Escでキャンセル）。',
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
    const nextParts = cloneParts(state.parts);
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
    const nextParts = cloneParts(state.parts);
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
    set((s) => ({
      isPlaying: !s.isPlaying,
      movingInstanceId: null,
      moveMode: null,
      groupDrag: null,
    })),
  setPlaying: (playing) => set({ isPlaying: playing }),
  setMotionTimeSec: (t) =>
    set((s) => {
      const nextT = Math.max(0, t);
      const computed = computeWithState(s.parts, nextT);
      return {
        motionTimeSec: nextT,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
        computedAssembly: computed,
      };
    }),
  advanceMotion: (deltaSec) =>
    set((s) => ({
      motionTimeSec: s.motionTimeSec + Math.min(deltaSec, 0.05) * s.playbackSpeed,
      isDirty: true,
    })),
  stepMotionDeg: (deltaDeg) => {
    const state = get();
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
        (computeDriverDeltaRad(primaryDriver, state.motionTimeSec) * 180) / Math.PI;
      const { minDeg, maxDeg } = getDriverLimitsDeg(primaryDriver);
      const targetDeg = Math.max(minDeg, Math.min(maxDeg, curDeg + deltaDeg));
      nextT = computeDriverTimeForDeg(primaryDriver, targetDeg);
    } else {
      const secPerDeg = 60 / (rpm * 360);
      nextT = Math.max(0, state.motionTimeSec + deltaDeg * secPerDeg);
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
    set((s) => ({
      isPlaying: false,
      motionTimeSec: 0,
      isDirty: false,
      computeVersion: s.computeVersion + 1,
      computedAssembly: computeWithState(s.parts, 0),
    })),
  setPlaybackSpeed: (speed) => set({ playbackSpeed: speed }),

  applyCurrentMotionPose: () => {
    const state = get();
    const frame = computeWithState(state.parts, state.motionTimeSec);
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
    const nextParts = cloneParts(state.parts);
    nextParts[resolvedId].parentConnection!.angleOffset = (angleDeg * Math.PI) / 180;
    const computed = computeWithState(nextParts, 0);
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
    const { parts } = get();
    return JSON.stringify(
      {
        app: 'mechblock-cad',
        version: 2,
        exportedAt: new Date().toISOString(),
        parts,
      },
      null,
      2,
    );
  },

  importProjectJson: (jsonText) => {
    try {
      const parsed = JSON.parse(jsonText) as { parts?: Record<string, PlacedPart> };
      if (!parsed || typeof parsed.parts !== 'object' || parsed.parts === null) {
        throw new Error('Invalid project structure');
      }
      get().pushHistorySnapshot();
      const loadedParts = ensureAtLeastOneGrounded(parsed.parts);
      const ids = Object.keys(loadedParts);
      const computed = computeWithState(loadedParts, 0);
      set((s) => ({
        parts: loadedParts,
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
        dragTarget: null,
        isDirty: false,
        computeVersion: s.computeVersion + 1,
        computedAssembly: computed,
        statusMessage: {
          type: 'success',
          text: `${ids.length} 個のパーツを読み込みました。`,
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
