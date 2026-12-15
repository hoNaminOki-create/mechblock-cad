import { create } from 'zustand';
import { getColorByCode, PARTS_CATALOG, STUD_PITCH } from '../catalog/partsCatalog';
import {
  findCollisionFreeConnectorOffset,
  findCollisionFreeRootPosition,
} from '../solver/interferenceSolver';
import {
  areConnectorsCompatible,
  solveClosedLoopWithAncestors,
  solveSliderCrank,
  solveTwoLinkMate,
} from '../solver/mateSolver';
import { solveMotionFrame } from '../solver/motionSolver';
import {
  getRootInstanceId,
  rerootSubtreeAt,
  solveSceneGraph,
} from '../solver/sceneGraph';
import type {
  CameraPreset,
  ConnectorDef,
  ConnectorRef,
  JointDraft,
  JointType,
  MotionDriver,
  ParentConnection,
  PlacedPart,
  PresetId,
  ToolMode,
} from '../types/cad';

const MAX_HISTORY = 50;

export interface StatusMessage {
  type: 'info' | 'success' | 'error';
  text: string;
  suggestions?: string[];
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
];

const INITIAL_JOINT_DRAFT: JointDraft = {
  component1: null,
  component2: null,
  mode: 'replace',
  jointType: 'revolute',
  angleOffsetDeg: 0,
  slideOffsetMm: 0,
  flipped: false,
  isPreviewAnimating: false,
};

interface CadState {
  parts: Record<string, PlacedPart>;
  selectedInstanceId: string | null;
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
  showTransformGizmo: boolean;
  cameraPreset: { preset: CameraPreset; seq: number };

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
  clearStatus: () => void;
  toggleInterference: () => void;
  toggleShowEdges: () => void;
  toggleTransformGizmo: () => void;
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

function createPresetParts(presetId: PresetId): {
  parts: Record<string, PlacedPart>;
  selectedId: string;
  info: string;
} {
  if (presetId === 'slider_crank') {
    return {
      selectedId: 'crank_arm',
      info: 'ピストン・クランク機構を読み込みました（ピン締結・干渉ゼロ）。Spaceキーで動作します。',
      parts: {
        base_rail: {
          instanceId: 'base_rail',
          partTypeId: 'slider_rail_11L',
          color: DBG,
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
      selectedId: 'gear_in',
      info: 'ギア駆動クランク機構 (8T → 24T, ピン締結・干渉ゼロ) を読み込みました。Spaceキーで動作します。',
      parts: {
        base_frame: {
          instanceId: 'base_frame',
          partTypeId: 'beam_11L',
          color: DBG,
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
        },
        gear_in: {
          instanceId: 'gear_in',
          partTypeId: 'gear_8T',
          color: LBG,
          parentConnection: {
            parentInstanceId: 'axle_in',
            parentConnectorId: 'axle_3',
            myConnectorId: 'center',
            jointType: 'revolute',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
          driver: { enabled: true, rpm: 90, direction: 1 },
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
            angleOffset: 0,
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
            jointType: 'revolute',
            angleOffset: Math.PI / 24,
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
): JointType {
  if (conn1Type === 'SLIDER_CARRIAGE' || conn2Type === 'SLIDER_RAIL') return 'slider';
  if (conn1Type === 'AXLE' || conn2Type === 'AXLE') return 'cylindrical';
  return 'revolute';
}

const initialPreset = createPresetParts('crank_rocker');

export const useCadStore = create<CadState>((set, get) => ({
  parts: initialPreset.parts,
  selectedInstanceId: initialPreset.selectedId,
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
  showTransformGizmo: false,
  cameraPreset: { preset: 'iso', seq: 0 },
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
    set({
      activePartTypeId: partTypeId,
      placeConnectorIndex: 0,
      placeAngleOffset: 0,
      placeSlideOffset: 0,
      placeFlipped: false,
    }),

  setActiveColor: (color) => set({ activeColor: color }),

  selectPart: (instanceId) => set({ selectedInstanceId: instanceId }),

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

  toggleTransformGizmo: () => set((s) => ({ showTransformGizmo: !s.showTransformGizmo })),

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
    set({
      parts: preset.parts,
      selectedInstanceId: preset.selectedId,
      activePresetId: presetId,
      toolMode: 'select',
      placeMode: null,
      movingInstanceId: null,
      moveMode: null,
      contextMenu: null,
      mateFirstSelection: null,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      isPlaying: false,
      motionTimeSec: 0,
      statusMessage: { type: 'info', text: preset.info },
    });
  },

  loadDemoAssembly: () => {
    get().loadPreset('mate_demo');
  },

  clearScene: () => {
    get().pushHistorySnapshot();
    set({
      parts: {},
      selectedInstanceId: null,
      placeMode: null,
      movingInstanceId: null,
      moveMode: null,
      contextMenu: null,
      mateFirstSelection: null,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      isPlaying: false,
      motionTimeSec: 0,
      statusMessage: {
        type: 'info',
        text: 'シーンをクリアしました。左パネルからパーツを選択して配置できます。',
      },
    });
  },

  addRootPart: (partTypeId, color, position) => {
    const state = get();
    const typeId = partTypeId ?? state.activePartTypeId;
    const partColor = color ?? state.activeColor;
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

    set((prev) => ({
      parts: { ...prev.parts, [instanceId]: newPart },
      selectedInstanceId: instanceId,
      isPlaying: false,
      motionTimeSec: 0,
      statusMessage: {
        type: resolvedRoot.hasCollision ? 'info' : 'success',
        text: resolvedRoot.hasCollision
          ? `${def.name} を配置しました（周辺パーツとの干渉を確認してください）。`
          : `${def.name} を干渉のない位置へ配置しました。`,
      },
    }));
  },

  attachPartToConnector: (parentInstanceId, parentConnectorId, partTypeId, color, overrides) => {
    const state = get();
    const typeId = partTypeId ?? state.activePartTypeId;
    const partColor = color ?? state.activeColor;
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

    const newPart: PlacedPart = {
      instanceId,
      partTypeId: typeId,
      color: partColor,
      parentConnection: {
        parentInstanceId,
        parentConnectorId,
        myConnectorId: compatibleConn.id,
        jointType: overrides?.jointType ?? inferDefaultJointType(compatibleConn.type, parentConn.type),
        angleOffset: desiredAngle,
        slideOffset: resolvedOffset.slideOffset,
        flipped: resolvedOffset.flipped,
      },
      secondaryConstraints: [],
    };

    set((prev) => ({
      parts: { ...prev.parts, [instanceId]: newPart },
      selectedInstanceId: instanceId,
      isPlaying: false,
      motionTimeSec: 0,
      statusMessage: {
        type: resolvedOffset.hasCollision ? 'info' : 'success',
        text: resolvedOffset.hasCollision
          ? `${childDef.name} を接続しました（他のパーツと接触しています）。`
          : `${childDef.name} を ${parentDef.name} (${parentConn.label ?? parentConn.id}) にスナップ接続しました。`,
      },
    }));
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
      return {
        isPlaying: false,
        motionTimeSec: 0,
        parts: {
          ...prev.parts,
          [instanceId]: {
            ...current,
            parentConnection: {
              ...current.parentConnection,
              ...patch,
            },
          },
        },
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
      return {
        isPlaying: false,
        motionTimeSec: 0,
        parts: {
          ...prev.parts,
          [instanceId]: {
            ...current,
            rootTransform: {
              position: patch.position ?? curRoot.position,
              quaternion: patch.quaternion ?? curRoot.quaternion,
            },
          },
        },
      };
    });
  },

  updatePartDriver: (instanceId, driver) => {
    const state = get();
    if (!state.parts[instanceId]) return;
    state.pushHistorySnapshot();
    set((prev) => ({
      parts: {
        ...prev.parts,
        [instanceId]: {
          ...prev.parts[instanceId],
          driver,
        },
      },
    }));
  },

  updatePartColor: (instanceId, color) => {
    const target = get().parts[instanceId];
    if (!target) return;
    get().pushHistorySnapshot();
    set((prev) => ({
      parts: {
        ...prev.parts,
        [instanceId]: { ...prev.parts[instanceId], color },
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

    set({
      parts: nextParts,
      contextMenu: null,
      isPlaying: false,
      motionTimeSec: 0,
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
      mateFirstSelection:
        state.mateFirstSelection && toDelete.has(state.mateFirstSelection.instanceId)
          ? null
          : state.mateFirstSelection,
      statusMessage: {
        type: 'info',
        text: `${toDelete.size} 個のパーツを削除しました。`,
      },
    });
  },

  startPlacingPart: (partTypeId, mode = 'click') => {
    const def = PARTS_CATALOG[partTypeId];
    set({
      activePartTypeId: partTypeId,
      toolMode: 'place',
      placeMode: mode,
      movingInstanceId: null,
      moveMode: null,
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
    });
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

    const subtree = collectSubtreeIds(state.parts, movingId);
    if (subtree.has(parentInstanceId)) {
      set({
        statusMessage: { type: 'error', text: '自分自身または子パーツには接続できません。' },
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
      if (!subtree.has(id)) filteredParts[id] = p;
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
    const nextParts = cloneParts(state.parts);
    nextParts[movingId] = {
      ...nextParts[movingId],
      rootTransform: undefined,
      parentConnection: {
        parentInstanceId,
        parentConnectorId,
        myConnectorId: chosenConn.id,
        jointType:
          movingPart.parentConnection?.jointType ??
          inferDefaultJointType(chosenConn.type, parentConn.type),
        angleOffset: state.placeAngleOffset,
        slideOffset: resolvedOffset.slideOffset,
        flipped: resolvedOffset.flipped,
      },
    };

    set({
      parts: nextParts,
      movingInstanceId: null,
      moveMode: null,
      selectedInstanceId: movingId,
      isPlaying: false,
      motionTimeSec: 0,
      statusMessage: {
        type: 'success',
        text: `${movingDef.name} を ${parentDef.name} に移動・再接続しました。`,
      },
    });
  },

  commitMoveToRootPosition: (position) => {
    const state = get();
    const movingId = state.movingInstanceId;
    if (!movingId || !state.parts[movingId]) return;

    state.pushHistorySnapshot();
    const nextParts = cloneParts(state.parts);
    const angle = state.placeAngleOffset;
    nextParts[movingId] = {
      ...nextParts[movingId],
      parentConnection: null,
      rootTransform: {
        position,
        quaternion: [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)],
      },
    };

    set({
      parts: nextParts,
      movingInstanceId: null,
      moveMode: null,
      selectedInstanceId: movingId,
      isPlaying: false,
      motionTimeSec: 0,
      statusMessage: { type: 'success', text: 'パーツを新しい位置へ移動しました。' },
    });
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

    set({
      parts: nextParts,
      contextMenu: null,
      selectedInstanceId: instanceId,
      isPlaying: false,
      motionTimeSec: 0,
      statusMessage: {
        type: 'info',
        text: 'ジョイントを解除し、現在の空間位置でルートパーツ化しました。',
      },
    });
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
    set({
      parts: nextParts,
      isPlaying: false,
      motionTimeSec: 0,
      statusMessage: { type: 'info', text: '追加ジョイント（拘束）を削除しました。' },
    });
  },

  selectConnectorForJoint: (ref) => {
    const state = get();
    const { component1 } = state.jointDraft;

    if (!component1) {
      const part1 = state.parts[ref.instanceId];
      const hasParent = Boolean(part1?.parentConnection);
      set({
        jointDraft: {
          ...state.jointDraft,
          component1: ref,
          mode: hasParent ? 'add' : 'replace',
        },
        statusMessage: {
          type: 'info',
          text: 'コンポーネント1を選択しました。次にコンポーネント2（固定・親側）のコネクタをクリックしてください。',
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

    const subtree = collectSubtreeIds(state.parts, component1.instanceId);
    if (subtree.has(ref.instanceId)) {
      set({
        statusMessage: {
          type: 'error',
          text: '子パーツを親（コンポーネント2）にはできません。選択順を逆にしてください。',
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

    const jointType =
      conn1 && conn2 ? inferDefaultJointType(conn1.type, conn2.type) : 'revolute';
    const slideOffsetMm =
      conn1?.type === 'PIN_HOLE' && conn2?.type === 'PIN_HOLE' ? STUD_PITCH : 0;

    const sameTree =
      getRootInstanceId(state.parts, component1.instanceId) ===
      getRootInstanceId(state.parts, ref.instanceId);
    const mode: 'add' | 'replace' =
      sameTree && part1?.parentConnection ? 'add' : 'replace';

    set({
      jointDraft: {
        ...state.jointDraft,
        component2: ref,
        mode,
        jointType,
        slideOffsetMm,
        angleOffsetDeg: 0,
        flipped: false,
      },
      statusMessage: {
        type: 'success',
        text:
          mode === 'add'
            ? '追加ジョイント（閉ループ）をプレビュー中です。「OK」で複数ジョイントとして確定します。'
            : 'ジョイント設定をプレビュー中です。種類やオフセットを調整して「OK」を押してください。',
      },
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
    } = state.jointDraft;
    if (!component1 || !component2) return;

    const comp1Part = state.parts[component1.instanceId];
    const comp2Part = state.parts[component2.instanceId];
    if (!comp1Part || !comp2Part) return;

    // Multi-joint mode: add a closed-loop secondary constraint while keeping existing parentConnection
    if (mode === 'add' && comp1Part.parentConnection) {
      const isFirstSlider =
        PARTS_CATALOG[
          state.parts[comp1Part.parentConnection.parentInstanceId]?.partTypeId ?? ''
        ]?.connectors.find((c) => c.id === comp1Part.parentConnection?.parentConnectorId)
          ?.type === 'SLIDER_RAIL';
      const isSecondSlider =
        PARTS_CATALOG[
          state.parts[comp2Part.parentConnection?.parentInstanceId ?? '']?.partTypeId ?? ''
        ]?.connectors.find((c) => c.id === comp2Part.parentConnection?.parentConnectorId)
          ?.type === 'SLIDER_RAIL';

      if (jointType === 'slider' || isFirstSlider || isSecondSlider) {
        const rodRef = isFirstSlider ? component2 : component1;
        const pistonRef = isFirstSlider ? component1 : component2;
        const sliderRes = solveSliderCrank(state.parts, PARTS_CATALOG, rodRef, pistonRef, 0);
        if (!sliderRes.ok) {
          set({ statusMessage: { type: 'error', text: sliderRes.reason } });
          return;
        }
        state.pushHistorySnapshot();
        const nextParts = cloneParts(state.parts);
        const rodPart = nextParts[sliderRes.rodInstanceId];
        const pistonPart = nextParts[sliderRes.pistonInstanceId];
        if (rodPart?.parentConnection) {
          rodPart.parentConnection.angleOffset = sliderRes.rodAngleOffset;
        }
        if (pistonPart?.parentConnection) {
          pistonPart.parentConnection.slideOffset = sliderRes.pistonSlideOffset;
        }
        rodPart.secondaryConstraints = [
          ...rodPart.secondaryConstraints.filter(
            (c) =>
              !(
                c.myConnectorId === rodRef.connectorId &&
                c.targetInstanceId === pistonRef.instanceId &&
                c.targetConnectorId === pistonRef.connectorId
              ),
          ),
          {
            kind: 'slider_mate',
            myConnectorId: rodRef.connectorId,
            targetInstanceId: pistonRef.instanceId,
            targetConnectorId: pistonRef.connectorId,
            solutionIndex: 0,
          },
        ];

        set({
          parts: nextParts,
          toolMode: 'select',
          selectedInstanceId: rodRef.instanceId,
          jointDraft: { ...INITIAL_JOINT_DRAFT },
          isPlaying: false,
          motionTimeSec: 0,
          statusMessage: {
            type: 'success',
            text: `複数ジョイント（スライダ）を追加しました（誤差: ${sliderRes.residualErrorMm.toExponential(2)} mm）`,
          },
        });
        return;
      }

      const mateRes = solveClosedLoopWithAncestors(
        state.parts,
        PARTS_CATALOG,
        component1,
        component2,
        0,
      );
      if (!mateRes.ok) {
        const suggestions = mateRes.measurement
          ? mateRes.measurement.suggestedBeamLengths.map(
              (len) => `${len}L (穴間 ${((len - 1) * STUD_PITCH).toFixed(0)} mm)`,
            )
          : undefined;
        set({
          statusMessage: {
            type: 'error',
            text: mateRes.reason,
            suggestions,
          },
        });
        return;
      }

      state.pushHistorySnapshot();
      const nextParts = cloneParts(state.parts);
      for (const upd of mateRes.updates) {
        const p = nextParts[upd.instanceId];
        if (p?.parentConnection) {
          p.parentConnection.angleOffset = upd.angleOffset;
        }
      }
      const target1 = nextParts[component1.instanceId];
      target1.secondaryConstraints = [
        ...target1.secondaryConstraints.filter(
          (c) =>
            !(
              c.myConnectorId === component1.connectorId &&
              c.targetInstanceId === component2.instanceId &&
              c.targetConnectorId === component2.connectorId
            ),
        ),
        {
          kind: 'revolute_mate',
          myConnectorId: component1.connectorId,
          targetInstanceId: component2.instanceId,
          targetConnectorId: component2.connectorId,
          solutionIndex: 0,
        },
      ];

      set({
        parts: nextParts,
        toolMode: 'select',
        selectedInstanceId: component1.instanceId,
        jointDraft: { ...INITIAL_JOINT_DRAFT },
        isPlaying: false,
        motionTimeSec: 0,
        statusMessage: {
          type: 'success',
          text: `複数ジョイント（閉ループ）を追加しました（誤差: ${mateRes.residualErrorMm.toExponential(2)} mm）`,
        },
      });
      return;
    }

    // Primary joint / Sub-assembly join: re-root component1's subtree so related parts move together!
    const root1 = getRootInstanceId(state.parts, component1.instanceId);
    const root2 = getRootInstanceId(state.parts, component2.instanceId);
    if (root1 === root2) {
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

    state.pushHistorySnapshot();
    const baseParts = cloneParts(state.parts);
    const nextParts =
      root1 !== root2 && baseParts[component1.instanceId]?.parentConnection
        ? rerootSubtreeAt(baseParts, PARTS_CATALOG, component1.instanceId)
        : baseParts;

    const target = nextParts[component1.instanceId];
    if (!target) return;

    const desiredAngle = (angleOffsetDeg * Math.PI) / 180;
    const resolvedOffset =
      state.interferenceEnabled && slideOffsetMm === 0
        ? findCollisionFreeConnectorOffset(
            nextParts,
            PARTS_CATALOG,
            target.partTypeId,
            target.color,
            component2.instanceId,
            component2.connectorId,
            component1.connectorId,
            desiredAngle,
            slideOffsetMm,
            flipped,
          )
        : { slideOffset: slideOffsetMm, flipped, hasCollision: false };

    target.rootTransform = undefined;
    target.parentConnection = {
      parentInstanceId: component2.instanceId,
      parentConnectorId: component2.connectorId,
      myConnectorId: component1.connectorId,
      jointType,
      angleOffset: desiredAngle,
      slideOffset: resolvedOffset.slideOffset,
      flipped: resolvedOffset.flipped,
    };

    set({
      parts: nextParts,
      toolMode: 'select',
      selectedInstanceId: component1.instanceId,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      isPlaying: false,
      motionTimeSec: 0,
      statusMessage: {
        type: 'success',
        text:
          root1 !== root2
            ? `別アセンブリ全体を移動してジョイント (${jointType.toUpperCase()}) を確定しました。`
            : `ジョイント (${jointType.toUpperCase()}) を確定しました。`,
      },
    });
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

    const isFirstSlider =
      PARTS_CATALOG[
        state.parts[partFirstObj.parentConnection?.parentInstanceId ?? '']?.partTypeId ?? ''
      ]?.connectors.find((c) => c.id === partFirstObj.parentConnection?.parentConnectorId)
        ?.type === 'SLIDER_RAIL';
    const isSecondSlider =
      PARTS_CATALOG[
        state.parts[partSecondObj.parentConnection?.parentInstanceId ?? '']?.partTypeId ?? ''
      ]?.connectors.find((c) => c.id === partSecondObj.parentConnection?.parentConnectorId)
        ?.type === 'SLIDER_RAIL';

    if (isFirstSlider || isSecondSlider) {
      const rodRef = isFirstSlider ? ref : first;
      const pistonRef = isFirstSlider ? first : ref;
      const sliderRes = solveSliderCrank(state.parts, PARTS_CATALOG, rodRef, pistonRef, 0);
      if (!sliderRes.ok) {
        set({
          mateFirstSelection: null,
          statusMessage: { type: 'error', text: sliderRes.reason },
        });
        return;
      }

      state.pushHistorySnapshot();
      const nextParts = cloneParts(state.parts);
      const rodPart = nextParts[sliderRes.rodInstanceId];
      const pistonPart = nextParts[sliderRes.pistonInstanceId];
      if (rodPart?.parentConnection) {
        rodPart.parentConnection.angleOffset = sliderRes.rodAngleOffset;
      }
      if (pistonPart?.parentConnection) {
        pistonPart.parentConnection.slideOffset = sliderRes.pistonSlideOffset;
      }
      rodPart.secondaryConstraints = [
        {
          kind: 'slider_mate',
          myConnectorId: rodRef.connectorId,
          targetInstanceId: pistonRef.instanceId,
          targetConnectorId: pistonRef.connectorId,
          solutionIndex: 0,
        },
      ];

      set({
        parts: nextParts,
        mateFirstSelection: null,
        selectedInstanceId: rodRef.instanceId,
        isPlaying: false,
        motionTimeSec: 0,
        statusMessage: {
          type: 'success',
          text: `スライダ合致完了！ 平面残差誤差: ${sliderRes.residualErrorMm.toExponential(2)} mm`,
        },
      });
      return;
    }

    const result = solveTwoLinkMate(state.parts, PARTS_CATALOG, first, ref, 0);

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
    for (const upd of result.updates) {
      const p = nextParts[upd.instanceId];
      if (p?.parentConnection) {
        p.parentConnection.angleOffset = upd.angleOffset;
      }
    }

    const partFirst = nextParts[first.instanceId];
    if (partFirst) {
      partFirst.secondaryConstraints = [
        ...partFirst.secondaryConstraints.filter(
          (c) =>
            !(
              c.myConnectorId === first.connectorId &&
              c.targetInstanceId === ref.instanceId &&
              c.targetConnectorId === ref.connectorId
            ),
        ),
        {
          kind: 'revolute_mate',
          myConnectorId: first.connectorId,
          targetInstanceId: ref.instanceId,
          targetConnectorId: ref.connectorId,
          solutionIndex: 0,
        },
      ];
    }

    set({
      parts: nextParts,
      mateFirstSelection: null,
      selectedInstanceId: first.instanceId,
      isPlaying: false,
      motionTimeSec: 0,
      statusMessage: {
        type: 'success',
        text: `2点合致完了！ 平面残差誤差: ${result.residualErrorMm.toExponential(2)} mm`,
      },
    });
  },

  flipMateSolution: (instanceId, constraintIndex = 0) => {
    const state = get();
    const part = state.parts[instanceId];
    if (!part || !part.secondaryConstraints[constraintIndex]) return;

    const constraint = part.secondaryConstraints[constraintIndex];
    const nextSolution: 0 | 1 = constraint.solutionIndex === 1 ? 0 : 1;

    if (constraint.kind === 'slider_mate') {
      const res = solveSliderCrank(
        state.parts,
        PARTS_CATALOG,
        { instanceId: part.instanceId, connectorId: constraint.myConnectorId },
        { instanceId: constraint.targetInstanceId, connectorId: constraint.targetConnectorId },
        nextSolution,
      );
      if (!res.ok) {
        set({ statusMessage: { type: 'error', text: res.reason } });
        return;
      }
      state.pushHistorySnapshot();
      const nextParts = cloneParts(state.parts);
      if (nextParts[res.rodInstanceId]?.parentConnection) {
        nextParts[res.rodInstanceId].parentConnection!.angleOffset = res.rodAngleOffset;
      }
      if (nextParts[res.pistonInstanceId]?.parentConnection) {
        nextParts[res.pistonInstanceId].parentConnection!.slideOffset = res.pistonSlideOffset;
      }
      nextParts[instanceId].secondaryConstraints[constraintIndex].solutionIndex = nextSolution;
      set({
        parts: nextParts,
        isPlaying: false,
        motionTimeSec: 0,
        statusMessage: {
          type: 'success',
          text: `スライダ合致解を切り替えました (解 #${nextSolution + 1})`,
        },
      });
      return;
    }

    const result = solveTwoLinkMate(
      state.parts,
      PARTS_CATALOG,
      { instanceId: part.instanceId, connectorId: constraint.myConnectorId },
      { instanceId: constraint.targetInstanceId, connectorId: constraint.targetConnectorId },
      nextSolution,
    );

    if (!result.ok) {
      set({ statusMessage: { type: 'error', text: result.reason } });
      return;
    }

    state.pushHistorySnapshot();
    const nextParts = cloneParts(state.parts);
    for (const upd of result.updates) {
      const p = nextParts[upd.instanceId];
      if (p?.parentConnection) {
        p.parentConnection.angleOffset = upd.angleOffset;
      }
    }
    nextParts[instanceId].secondaryConstraints[constraintIndex].solutionIndex = nextSolution;

    set({
      parts: nextParts,
      contextMenu: null,
      isPlaying: false,
      motionTimeSec: 0,
      statusMessage: {
        type: 'success',
        text: `合致解を切り替えました (解 #${nextSolution + 1}, 誤差: ${result.residualErrorMm.toExponential(2)} mm)`,
      },
    });
  },

  togglePlay: () => set((s) => ({ isPlaying: !s.isPlaying, movingInstanceId: null, moveMode: null })),
  setPlaying: (playing) => set({ isPlaying: playing }),
  setMotionTimeSec: (t) => set({ motionTimeSec: Math.max(0, t) }),
  advanceMotion: (deltaSec) =>
    set((s) => ({
      motionTimeSec: s.motionTimeSec + Math.min(deltaSec, 0.05) * s.playbackSpeed,
    })),
  stepMotionDeg: (deltaDeg) => {
    const state = get();
    const primaryDriver = Object.values(state.parts).find((p) => p.driver?.enabled)?.driver;
    const rpm = primaryDriver && primaryDriver.rpm > 0 ? primaryDriver.rpm : 30;
    const secPerDeg = 60 / (rpm * 360);
    set({
      isPlaying: false,
      motionTimeSec: Math.max(0, state.motionTimeSec + deltaDeg * secPerDeg),
    });
  },
  resetMotion: () => set({ isPlaying: false, motionTimeSec: 0 }),
  setPlaybackSpeed: (speed) => set({ playbackSpeed: speed }),

  applyCurrentMotionPose: () => {
    const state = get();
    const frame = solveMotionFrame(state.parts, PARTS_CATALOG, state.motionTimeSec);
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
    set({
      parts: nextParts,
      isPlaying: false,
      motionTimeSec: 0,
      statusMessage: {
        type: 'success',
        text: '現在のモーション姿勢をモデルに適用しました。',
      },
    });
  },

  setDrivenAxisAngle: (instanceId, angleDeg) => {
    const state = get();
    const part = state.parts[instanceId];
    if (!part?.parentConnection) return;
    state.pushHistorySnapshot();
    const nextParts = cloneParts(state.parts);
    nextParts[instanceId].parentConnection!.angleOffset = (angleDeg * Math.PI) / 180;
    set({
      parts: nextParts,
      isPlaying: false,
      motionTimeSec: 0,
    });
  },

  undo: () => {
    const { past, future, parts } = get();
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    const nextPast = past.slice(0, -1);
    set({
      parts: cloneParts(previous),
      past: nextPast,
      future: [cloneParts(parts), ...future].slice(0, MAX_HISTORY),
      mateFirstSelection: null,
      movingInstanceId: null,
      moveMode: null,
      contextMenu: null,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      isPlaying: false,
      motionTimeSec: 0,
      statusMessage: { type: 'info', text: '操作を元に戻しました (Undo)' },
    });
  },

  redo: () => {
    const { past, future, parts } = get();
    if (future.length === 0) return;
    const next = future[0];
    const nextFuture = future.slice(1);
    set({
      parts: cloneParts(next),
      past: [...past, cloneParts(parts)].slice(-MAX_HISTORY),
      future: nextFuture,
      mateFirstSelection: null,
      movingInstanceId: null,
      moveMode: null,
      contextMenu: null,
      jointDraft: { ...INITIAL_JOINT_DRAFT },
      isPlaying: false,
      motionTimeSec: 0,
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
      const ids = Object.keys(parsed.parts);
      set({
        parts: parsed.parts,
        selectedInstanceId: ids[0] ?? null,
        mateFirstSelection: null,
        movingInstanceId: null,
        moveMode: null,
        contextMenu: null,
        jointDraft: { ...INITIAL_JOINT_DRAFT },
        isPlaying: false,
        motionTimeSec: 0,
        statusMessage: {
          type: 'success',
          text: `${ids.length} 個のパーツを読み込みました。`,
        },
      });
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
