import { getColorByCode } from '../catalog/partsCatalog';
import type {
  ConnectorRef,
  JointType,
  MotionDriver,
  PlacedPart,
} from '../types/cad';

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
 * Generates deterministic PlacedPart record for the 'cherry_picker_42088' preset
 * (matching assembleSet42088WithActions cleanly without requiring live store mutation).
 */
export function createSet42088PresetParts(): {
  parts: Record<string, PlacedPart>;
  selectedId: string;
  info: string;
} {
  return {
    selectedId: 'main_boom',
    info: 'LEGO Technic 42088 高所作業車 (Cherry Picker) を読み込みました。平行リンクでバケットが水平を保ちます（Spaceキーで昇降）。',
    parts: {
      chassis: {
        instanceId: 'chassis',
        partTypeId: 'beam_15L',
        color: BLK,
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      axle_front: {
        instanceId: 'axle_front',
        partTypeId: 'axle_7L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'chassis',
          parentConnectorId: 'hole_12',
          myConnectorId: 'axle_3',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      wheel_fl: {
        instanceId: 'wheel_fl',
        partTypeId: 'wheel_hub_30',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'axle_front',
          parentConnectorId: 'axle_6',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      wheel_fr: {
        instanceId: 'wheel_fr',
        partTypeId: 'wheel_hub_30',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'axle_front',
          parentConnectorId: 'axle_0',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
          flipped: true,
        },
        secondaryConstraints: [],
      },
      axle_rear: {
        instanceId: 'axle_rear',
        partTypeId: 'axle_7L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'chassis',
          parentConnectorId: 'hole_2',
          myConnectorId: 'axle_3',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      wheel_rl: {
        instanceId: 'wheel_rl',
        partTypeId: 'wheel_hub_30',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'axle_rear',
          parentConnectorId: 'axle_6',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      wheel_rr: {
        instanceId: 'wheel_rr',
        partTypeId: 'wheel_hub_30',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'axle_rear',
          parentConnectorId: 'axle_0',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
          flipped: true,
        },
        secondaryConstraints: [],
      },
      pin_rail: {
        instanceId: 'pin_rail',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'chassis',
          parentConnectorId: 'hole_4',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      side_rail: {
        instanceId: 'side_rail',
        partTypeId: 'beam_11L',
        color: ORG,
        parentConnection: {
          parentInstanceId: 'pin_rail',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_2',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_cab: {
        instanceId: 'pin_cab',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'side_rail',
          parentConnectorId: 'hole_9',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      cab_brick: {
        instanceId: 'cab_brick',
        partTypeId: 'brick_1x4_holes',
        color: ORG,
        parentConnection: {
          parentInstanceId: 'pin_cab',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_1',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      warning_beacon: {
        instanceId: 'warning_beacon',
        partTypeId: 'plate_2x2_hole',
        color: YEL,
        parentConnection: {
          parentInstanceId: 'cab_brick',
          parentConnectorId: 'stud_2',
          myConnectorId: 'antistud_0',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      gear_axle_in: {
        instanceId: 'gear_axle_in',
        partTypeId: 'axle_4L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'chassis',
          parentConnectorId: 'hole_3',
          myConnectorId: 'axle_1',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      gear_8t_in: {
        instanceId: 'gear_8t_in',
        partTypeId: 'gear_8T',
        color: LBG,
        parentConnection: {
          parentInstanceId: 'gear_axle_in',
          parentConnectorId: 'axle_0',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      hand_knob: {
        instanceId: 'hand_knob',
        partTypeId: 'knob_wheel',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'gear_axle_in',
          parentConnectorId: 'axle_3',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      gear_axle_out: {
        instanceId: 'gear_axle_out',
        partTypeId: 'axle_4L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'chassis',
          parentConnectorId: 'hole_5',
          myConnectorId: 'axle_1',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      gear_24t_out: {
        instanceId: 'gear_24t_out',
        partTypeId: 'gear_24T',
        color: LBG,
        parentConnection: {
          parentInstanceId: 'gear_axle_out',
          parentConnectorId: 'axle_0',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      crank_l_beam: {
        instanceId: 'crank_l_beam',
        partTypeId: 'beam_2x4_L',
        color: ORG,
        parentConnection: {
          parentInstanceId: 'gear_axle_out',
          parentConnectorId: 'axle_3',
          myConnectorId: 'hole_4',
          jointType: 'rigid',
          angleOffset: Math.PI / 4,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_tower: {
        instanceId: 'pin_tower',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'chassis',
          parentConnectorId: 'hole_1',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      tower_col: {
        instanceId: 'tower_col',
        partTypeId: 'beam_3L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'pin_tower',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'rigid',
          angleOffset: Math.PI / 2,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_boom_low: {
        instanceId: 'pin_boom_low',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'tower_col',
          parentConnectorId: 'hole_0',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      main_boom: {
        instanceId: 'main_boom',
        partTypeId: 'beam_11L',
        color: ORG,
        parentConnection: {
          parentInstanceId: 'pin_boom_low',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: (-55 * Math.PI) / 180,
          slideOffset: 0,
        },
        secondaryConstraints: [],
        driver: {
          enabled: true,
          rpm: 10,
          direction: 1,
          mode: 'pingpong',
          minDeg: -15,
          maxDeg: 45,
        },
      },
      pin_boom_tip: {
        instanceId: 'pin_boom_tip',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'main_boom',
          parentConnectorId: 'hole_10',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      basket_mount: {
        instanceId: 'basket_mount',
        partTypeId: 'beam_3L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'pin_boom_tip',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: (55 * Math.PI) / 180,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_basket_top: {
        instanceId: 'pin_basket_top',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'basket_mount',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
          flipped: true,
        },
        secondaryConstraints: [],
      },
      pin_boom_high: {
        instanceId: 'pin_boom_high',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'tower_col',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      parallel_arm: {
        instanceId: 'parallel_arm',
        partTypeId: 'beam_11L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'pin_boom_high',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: (-55 * Math.PI) / 180,
          slideOffset: 0,
        },
        secondaryConstraints: [
          {
            kind: 'revolute_mate',
            myConnectorId: 'hole_10',
            targetInstanceId: 'pin_basket_top',
            targetConnectorId: 'pin_b',
            solutionIndex: 0,
          },
        ],
      },
      pin_basket: {
        instanceId: 'pin_basket',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'basket_mount',
          parentConnectorId: 'hole_0',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      basket_frame: {
        instanceId: 'basket_frame',
        partTypeId: 'beam_2x4_L',
        color: ORG,
        parentConnection: {
          parentInstanceId: 'pin_basket',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'rigid',
          angleOffset: -Math.PI / 2,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_basket_guard: {
        instanceId: 'pin_basket_guard',
        partTypeId: 'pin_with_axle',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'basket_frame',
          parentConnectorId: 'hole_4',
          myConnectorId: 'axle_b',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
          flipped: true,
        },
        secondaryConstraints: [],
      },
      basket_guard: {
        instanceId: 'basket_guard',
        partTypeId: 'beam_3L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'pin_basket_guard',
          parentConnectorId: 'pin_a',
          myConnectorId: 'hole_0',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    },
  };
}
