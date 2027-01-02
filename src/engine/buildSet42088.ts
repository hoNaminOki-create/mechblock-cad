import { getColorByCode } from '../catalog/partsCatalog';
import set42088DemoData from './presets/set42088Demo.json';
import { normalizeMotionTrack, type MotionTimelineTrack } from './motionTimeline';
import type {
  ConnectorRef,
  JointType,
  MotionDriver,
  PlacedPart,
  SubmodelDefinition,
} from '../types/cad';

export interface PresetMotionTimeline {
  mode: 'driver' | 'timeline';
  durationSec: number;
  loop: boolean;
  expanded: boolean;
  playbackSpeed: number;
  selectedTrackId: string | null;
  tracks: MotionTimelineTrack[];
}

export interface Set42088CadActions {
  clearScene: () => void;
  setAutoPinJoinEnabled?: (enabled: boolean) => void;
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
  openJointTool: () => void;
  selectConnectorForJoint: (ref: ConnectorRef) => void;
  commitJoint: () => void;
  updatePartDriver: (instanceId: string, driver: MotionDriver | null) => void;
  getSelectedId: () => string | null;
}

const BLK = getColorByCode('BLK').hex;
const ORG = getColorByCode('ORG').hex;
const LBG = getColorByCode('LBG').hex;
const YEL = getColorByCode('YEL').hex;

/**
 * Builds LEGO Technic 42088 Cherry Picker using real user CAD store operations
 * (addRootPart, attachPartToConnector, selectConnectorForJoint, commitJoint, updatePartDriver)
 * with authentic LEGO colors for every part.
 */
export function assembleSet42088WithActions(api: Set42088CadActions): {
  chassisId: string;
  mainBoomId: string;
  parallelArmId: string;
  basketMountId: string;
  basketId: string;
  crankLBeamId: string;
} {
  api.clearScene();
  // Build deterministic hierarchy explicitly via CAD joint actions
  api.setAutoPinJoinEnabled?.(false);

  // 1. Grounded chassis spine (15L Black beam)
  api.addRootPart('beam_15L', BLK, [0, 0, 0]);
  const chassisId = api.getSelectedId()!;

  // 2. Front & rear wheel axles (7L Black axles) + 4 wheels
  api.attachPartToConnector(chassisId, 'hole_12', 'axle_7L', BLK, {
    myConnectorId: 'axle_3',
    jointType: 'revolute',
    slideOffset: 0,
  });
  const frontAxleId = api.getSelectedId()!;
  api.attachPartToConnector(frontAxleId, 'axle_6', 'wheel_hub_30', BLK, {
    myConnectorId: 'center',
    jointType: 'rigid',
    slideOffset: 0,
  });
  api.attachPartToConnector(frontAxleId, 'axle_0', 'wheel_hub_30', BLK, {
    myConnectorId: 'center',
    jointType: 'rigid',
    slideOffset: 0,
    flipped: true,
  });

  api.attachPartToConnector(chassisId, 'hole_2', 'axle_7L', BLK, {
    myConnectorId: 'axle_3',
    jointType: 'revolute',
    slideOffset: 0,
  });
  const rearAxleId = api.getSelectedId()!;
  api.attachPartToConnector(rearAxleId, 'axle_6', 'wheel_hub_30', BLK, {
    myConnectorId: 'center',
    jointType: 'rigid',
    slideOffset: 0,
  });
  api.attachPartToConnector(rearAxleId, 'axle_0', 'wheel_hub_30', BLK, {
    myConnectorId: 'center',
    jointType: 'rigid',
    slideOffset: 0,
    flipped: true,
  });

  // 3. Orange side body rail & front cab brick + yellow warning beacon
  api.attachPartToConnector(chassisId, 'hole_4', 'pin_2L', BLK, {
    myConnectorId: 'pin_a',
    jointType: 'rigid',
    slideOffset: 0,
  });
  const pinRailId = api.getSelectedId()!;
  api.attachPartToConnector(pinRailId, 'pin_b', 'beam_11L', ORG, {
    myConnectorId: 'hole_2',
    jointType: 'rigid',
    slideOffset: 0,
  });
  const sideRailId = api.getSelectedId()!;

  api.attachPartToConnector(sideRailId, 'hole_9', 'pin_2L', BLK, {
    myConnectorId: 'pin_a',
    jointType: 'rigid',
    slideOffset: 0,
  });
  const pinCabId = api.getSelectedId()!;
  api.attachPartToConnector(pinCabId, 'pin_b', 'brick_1x4_holes', ORG, {
    myConnectorId: 'hole_1',
    jointType: 'rigid',
    slideOffset: 0,
  });
  const cabBrickId = api.getSelectedId()!;

  // Yellow hazard beacon stacked on top stud of cab (STUD <-> ANTI_STUD)
  api.attachPartToConnector(cabBrickId, 'stud_2', 'plate_2x2_hole', YEL, {
    myConnectorId: 'antistud_0',
    jointType: 'rigid',
    slideOffset: 0,
  });

  // 4. Lifting Gear Train (8T -> 24T reduction + knob crank + 2x4 L-beam handle via AXLE_HOLE)
  api.attachPartToConnector(chassisId, 'hole_3', 'axle_4L', BLK, {
    myConnectorId: 'axle_1',
    jointType: 'revolute',
    slideOffset: 0,
  });
  const gearAxleInId = api.getSelectedId()!;
  api.attachPartToConnector(gearAxleInId, 'axle_0', 'gear_8T', LBG, {
    myConnectorId: 'center',
    jointType: 'rigid',
    slideOffset: 0,
  });
  api.attachPartToConnector(gearAxleInId, 'axle_3', 'knob_wheel', BLK, {
    myConnectorId: 'center',
    jointType: 'rigid',
    slideOffset: 0,
  });

  api.attachPartToConnector(chassisId, 'hole_5', 'axle_4L', BLK, {
    myConnectorId: 'axle_1',
    jointType: 'revolute',
    slideOffset: 0,
  });
  const gearAxleOutId = api.getSelectedId()!;
  api.attachPartToConnector(gearAxleOutId, 'axle_0', 'gear_24T', LBG, {
    myConnectorId: 'center',
    jointType: 'rigid',
    slideOffset: 0,
  });
  // Attach L-beam 2x4L via its AXLE_HOLE (hole_4) onto output axle
  api.attachPartToConnector(gearAxleOutId, 'axle_3', 'beam_2x4_L', ORG, {
    myConnectorId: 'hole_4',
    jointType: 'rigid',
    angleOffset: Math.PI / 4,
    slideOffset: 0,
  });
  const crankLBeamId = api.getSelectedId()!;

  // 5. Rear Turret Support Column (3L Black vertical rigid beam at hole_1)
  api.attachPartToConnector(chassisId, 'hole_1', 'pin_2L', BLK, {
    myConnectorId: 'pin_a',
    jointType: 'rigid',
    slideOffset: 0,
  });
  const pinTowerId = api.getSelectedId()!;
  api.attachPartToConnector(pinTowerId, 'pin_b', 'beam_3L', BLK, {
    myConnectorId: 'hole_0',
    jointType: 'rigid',
    angleOffset: Math.PI / 2,
    slideOffset: 0,
  });
  const towerColId = api.getSelectedId()!;

  // 6. Main Boom (11L Orange) + Driven Elevation Axis + Self-Leveling Basket Mount (3L Black)
  api.attachPartToConnector(towerColId, 'hole_0', 'pin_2L', BLK, {
    myConnectorId: 'pin_a',
    jointType: 'rigid',
    slideOffset: 0,
  });
  const pinBoomLowId = api.getSelectedId()!;

  api.attachPartToConnector(pinBoomLowId, 'pin_b', 'beam_11L', ORG, {
    myConnectorId: 'hole_0',
    jointType: 'revolute',
    angleOffset: (-55 * Math.PI) / 180,
    slideOffset: 0,
  });
  const mainBoomId = api.getSelectedId()!;
  api.updatePartDriver(mainBoomId, {
    enabled: true,
    rpm: 10,
    direction: 1,
    mode: 'pingpong',
    minDeg: -15,
    maxDeg: 45,
  });

  api.attachPartToConnector(mainBoomId, 'hole_10', 'pin_2L', BLK, {
    myConnectorId: 'pin_a',
    jointType: 'rigid',
    slideOffset: 0,
  });
  const pinBoomTipId = api.getSelectedId()!;

  api.attachPartToConnector(pinBoomTipId, 'pin_b', 'beam_3L', BLK, {
    myConnectorId: 'hole_0',
    jointType: 'revolute',
    angleOffset: (55 * Math.PI) / 180,
    slideOffset: 0,
  });
  const basketMountId = api.getSelectedId()!;

  // Flipped pin at top of basket mount (pin_b sits on z = +16 mm coplanar with parallel arm)
  api.attachPartToConnector(basketMountId, 'hole_2', 'pin_2L', BLK, {
    myConnectorId: 'pin_a',
    jointType: 'rigid',
    flipped: true,
    slideOffset: 0,
  });
  const pinBasketTopId = api.getSelectedId()!;

  // 7. Upper Parallel Linkage Arm (11L Black) from tower_col.hole_2
  api.attachPartToConnector(towerColId, 'hole_2', 'pin_2L', BLK, {
    myConnectorId: 'pin_a',
    jointType: 'rigid',
    slideOffset: 0,
  });
  const pinBoomHighId = api.getSelectedId()!;

  api.attachPartToConnector(pinBoomHighId, 'pin_b', 'beam_11L', BLK, {
    myConnectorId: 'hole_0',
    jointType: 'revolute',
    angleOffset: (-55 * Math.PI) / 180,
    slideOffset: 0,
  });
  const parallelArmId = api.getSelectedId()!;

  // 8. Operator Work Basket (2x4L Orange frame + 3L Black guardrail) mounted rigidly to basketMount
  api.attachPartToConnector(basketMountId, 'hole_0', 'pin_2L', BLK, {
    myConnectorId: 'pin_a',
    jointType: 'rigid',
    slideOffset: 0,
  });
  const pinBasketId = api.getSelectedId()!;
  api.attachPartToConnector(pinBasketId, 'pin_b', 'beam_2x4_L', ORG, {
    myConnectorId: 'hole_0',
    jointType: 'rigid',
    angleOffset: -Math.PI / 2,
    slideOffset: 0,
  });
  const basketId = api.getSelectedId()!;
  api.attachPartToConnector(basketId, 'hole_4', 'pin_with_axle', BLK, {
    myConnectorId: 'axle_b',
    jointType: 'rigid',
    flipped: true,
    slideOffset: 0,
  });
  const pinBasketGuardId = api.getSelectedId()!;
  api.attachPartToConnector(pinBasketGuardId, 'pin_a', 'beam_3L', BLK, {
    myConnectorId: 'hole_0',
    jointType: 'rigid',
    slideOffset: 0,
  });

  // 9. Close the 4-bar parallel linkage loop via real Joint (J) tool: parallel_arm.hole_10 <-> pin_basket_top.pin_b
  api.openJointTool();
  api.selectConnectorForJoint({ instanceId: parallelArmId, connectorId: 'hole_10' });
  api.selectConnectorForJoint({ instanceId: pinBasketTopId, connectorId: 'pin_b' });
  api.commitJoint();

  return {
    chassisId,
    mainBoomId,
    parallelArmId,
    basketMountId,
    basketId,
    crankLBeamId,
  };
}

/**
 * Loads the LEGO Technic 42088 demo preset from the user-provided model file
 * (`src/engine/presets/set42088Demo.json`).
 */
export function createSet42088PresetParts(): {
  parts: Record<string, PlacedPart>;
  submodels: Record<string, SubmodelDefinition>;
  motionTimeline?: PresetMotionTimeline;
  selectedId: string;
  info: string;
} {
  const rawParts = set42088DemoData.parts as unknown as Record<string, PlacedPart>;
  const cloned: Record<string, PlacedPart> = {};
  for (const [id, p] of Object.entries(rawParts)) {
    cloned[id] = {
      ...p,
      parentConnection: p.parentConnection ? { ...p.parentConnection } : null,
      rootTransform: p.rootTransform
        ? {
            position: [...p.rootTransform.position] as [number, number, number],
            quaternion: [...p.rootTransform.quaternion] as [number, number, number, number],
          }
        : undefined,
      secondaryConstraints: Array.isArray(p.secondaryConstraints)
        ? p.secondaryConstraints.map((sc) => ({ ...sc }))
        : [],
      driver: p.driver ? { ...p.driver } : undefined,
    };
  }
  const rawSubmodels = (
    set42088DemoData as { submodels?: Record<string, SubmodelDefinition> }
  ).submodels;
  const clonedSubmodels: Record<string, SubmodelDefinition> = {};
  if (rawSubmodels && typeof rawSubmodels === 'object') {
    for (const [smId, sm] of Object.entries(rawSubmodels)) {
      if (!sm || !Array.isArray(sm.memberIds)) continue;
      const validMembers = sm.memberIds.filter((mid) => Boolean(cloned[mid]));
      if (validMembers.length === 0) continue;
      const rootInstanceId = validMembers.includes(sm.rootInstanceId)
        ? sm.rootInstanceId
        : validMembers[0];
      clonedSubmodels[smId] = {
        id: sm.id ?? smId,
        name: sm.name ?? smId,
        memberIds: validMembers,
        rootInstanceId,
        collapsed: sm.collapsed,
      };
    }
  }
  const rawMt = (
    set42088DemoData as {
      motionTimeline?: {
        mode?: 'driver' | 'timeline';
        durationSec?: number;
        loop?: boolean;
        expanded?: boolean;
        playbackSpeed?: number;
        selectedTrackId?: string | null;
        tracks?: MotionTimelineTrack[];
      };
    }
  ).motionTimeline;
  let motionTimeline: PresetMotionTimeline | undefined;
  if (rawMt && typeof rawMt === 'object') {
    const tracks = Array.isArray(rawMt.tracks)
      ? rawMt.tracks
          .filter(
            (t): t is MotionTimelineTrack =>
              Boolean(t && typeof t.instanceId === 'string' && cloned[t.instanceId]),
          )
          .map((t, idx) =>
            normalizeMotionTrack({
              ...t,
              id: typeof t.id === 'string' && t.id.trim().length > 0 ? t.id : `preset_track_${idx}`,
              property: t.property === 'slide_mm' ? 'slide_mm' : 'rotation_deg',
              easing: t.easing === 'ease_in_out' ? 'ease_in_out' : 'linear',
              inputMode:
                t.inputMode === 'delta'
                  ? 'delta'
                  : t.inputMode === 'speed'
                    ? 'speed'
                    : undefined,
            }),
          )
      : [];
    const mode: 'driver' | 'timeline' =
      rawMt.mode === 'timeline'
        ? 'timeline'
        : rawMt.mode === 'driver'
          ? 'driver'
          : tracks.length > 0
            ? 'timeline'
            : 'driver';
    const maxTrackEnd = tracks.reduce((acc, t) => Math.max(acc, t.endSec), 0);
    const baseDur =
      typeof rawMt.durationSec === 'number' && Number.isFinite(rawMt.durationSec)
        ? rawMt.durationSec
        : 6;
    const durationSec = Math.max(0.5, Math.min(120, Math.max(baseDur, Math.ceil(maxTrackEnd))));
    const selectedTrackId =
      typeof rawMt.selectedTrackId === 'string' &&
      tracks.some((t) => t.id === rawMt.selectedTrackId)
        ? rawMt.selectedTrackId
        : (tracks[0]?.id ?? null);
    motionTimeline = {
      mode,
      durationSec,
      loop: typeof rawMt.loop === 'boolean' ? rawMt.loop : true,
      expanded: typeof rawMt.expanded === 'boolean' ? rawMt.expanded : mode === 'timeline',
      playbackSpeed:
        typeof rawMt.playbackSpeed === 'number' && Number.isFinite(rawMt.playbackSpeed)
          ? Math.max(0.1, Math.min(10, rawMt.playbackSpeed))
          : 1.0,
      selectedTrackId,
      tracks,
    };
  }
  const defaultSelected = cloned.pin_my27lci0_31
    ? 'pin_my27lci0_31'
    : Object.keys(cloned)[0] ?? '';
  return {
    selectedId: defaultSelected,
    info: 'LEGO Technic 42088 高所作業車 (Cherry Picker) デモモデルを読み込みました。',
    parts: cloned,
    submodels: clonedSubmodels,
    ...(motionTimeline ? { motionTimeline } : {}),
  };
}
