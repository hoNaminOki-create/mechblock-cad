import type { ConnectorDef, PartDefinition } from '../types/cad';
import {
  createPartsFromSpecs,
  ensurePartJointOriginMatrices,
  STUD_PITCH,
  type ParametricPartSpec,
} from './partFactory';

export { STUD_PITCH };
export const BEAM_THICKNESS = 7.6;
export const THIN_BEAM_THICKNESS = 3.8;
export const HOLE_RADIUS = 2.4;

export interface ColorOption {
  code: string;
  name: string;
  hex: string;
}

export const PART_COLORS: ColorOption[] = [
  { code: 'DBG', name: 'Dark Bluish Gray', hex: '#6C6E68' },
  { code: 'LBG', name: 'Light Bluish Gray', hex: '#A0A5A9' },
  { code: 'BLK', name: 'Black', hex: '#1B2A34' },
  { code: 'WHT', name: 'White', hex: '#F4F4F4' },
  { code: 'RED', name: 'Red', hex: '#C91A09' },
  { code: 'BLU', name: 'Blue', hex: '#0055BF' },
  { code: 'YEL', name: 'Yellow', hex: '#F2CD37' },
  { code: 'ORG', name: 'Orange', hex: '#FE8A18' },
  { code: 'LIM', name: 'Lime', hex: '#BBE90B' },
  { code: 'TAN', name: 'Tan', hex: '#E4CD9E' },
  { code: 'DTN', name: 'Dark Tan', hex: '#958A73' },
  { code: 'RBR', name: 'Reddish Brown', hex: '#582A12' },
  { code: 'DRD', name: 'Dark Red', hex: '#720E0F' },
  { code: 'DBL', name: 'Dark Blue', hex: '#0A3463' },
  { code: 'GRN', name: 'Green', hex: '#237841' },
  { code: 'AZR', name: 'Medium Azure', hex: '#36AEBF' },
];

export const COLOR_BY_HEX: Record<string, ColorOption> = Object.fromEntries(
  PART_COLORS.map((c) => [c.hex.toUpperCase(), c]),
);

export function getColorByCode(code: string): ColorOption {
  return PART_COLORS.find((c) => c.code === code) ?? PART_COLORS[0];
}

function unitVec(x: number, y: number, z: number): [number, number, number] {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

// ---------- Custom Non-Parametric Beams ----------

function createTBeam3x3Definition(): PartDefinition {
  const coords: [number, number, string][] = [
    [-STUD_PITCH, 0, '左穴 #1'],
    [0, 0, '中央交点穴 #2'],
    [STUD_PITCH, 0, '右穴 #3'],
    [0, -STUD_PITCH, '下穴 #4'],
    [0, -2 * STUD_PITCH, '先端穴 #5'],
  ];
  return {
    id: 'beam_3x3_T',
    name: 'T字ビーム 3×3L',
    category: 'beam',
    lengthStuds: 3,
    connectors: coords.map(([x, y, label], i) => ({
      id: `hole_${i}`,
      label,
      type: 'PIN_HOLE',
      localPosition: [x, y, 0],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
    })),
    geometrySpec: { kind: 't_beam' },
  };
}

function createTriangleLiftarmDefinition(): PartDefinition {
  const coords: [number, number, string][] = [
    [-2 * STUD_PITCH, -STUD_PITCH, '左頂点穴'],
    [-STUD_PITCH, -STUD_PITCH, '底辺穴 #2'],
    [0, -STUD_PITCH, '底辺中央穴'],
    [STUD_PITCH, -STUD_PITCH, '底辺穴 #4'],
    [2 * STUD_PITCH, -STUD_PITCH, '右頂点穴'],
    [0, 0, '中央穴'],
    [0, STUD_PITCH, '上頂点穴'],
  ];
  return {
    id: 'triangle_thin',
    name: '三角ビーム 3×5L',
    category: 'beam',
    lengthStuds: 5,
    connectors: coords.map(([x, y, label], i) => ({
      id: `hole_${i}`,
      label,
      type: 'PIN_HOLE',
      localPosition: [x, y, 0],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
    })),
    geometrySpec: { kind: 'triangle_beam', thin: true },
  };
}

// ---------- Custom Frames ----------

function createHFrame3x5Definition(): PartDefinition {
  const coords: [number, number][] = [];
  for (let x = -1; x <= 1; x++) {
    for (let y = -2; y <= 2; y++) {
      if (x === 0 && y !== 0) continue; // H-shape: center crossbar at y=0, outer legs at x=±1
      coords.push([x * STUD_PITCH, y * STUD_PITCH]);
    }
  }
  return {
    id: 'frame_3x5_H',
    name: 'H型フレーム 3×5L',
    category: 'frame',
    lengthStuds: 5,
    connectors: coords.map(([x, y], i) => ({
      id: `hole_${i}`,
      label: `穴 #${i + 1}`,
      type: 'PIN_HOLE',
      localPosition: [x, y, 0],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
    })),
    geometrySpec: { kind: 'h_frame' },
  };
}

// ---------- Connectors ----------

function createAxleJoinerDefinition(lengthStuds: number): PartDefinition {
  const half = ((lengthStuds - 1) * STUD_PITCH) / 2;
  const connectors: ConnectorDef[] = [
    {
      id: 'axle_hole_a',
      label: 'アクスル穴 A',
      type: 'AXLE_HOLE',
      localPosition: [0, 0, -half],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
    },
    {
      id: 'axle_hole_b',
      label: 'アクスル穴 B',
      type: 'AXLE_HOLE',
      localPosition: [0, 0, half],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
    },
  ];
  if (lengthStuds >= 3) {
    connectors.push({
      id: 'pin_hole_mid',
      label: '中央ピン穴',
      type: 'PIN_HOLE',
      localPosition: [0, 0, 0],
      localDirection: [0, 1, 0],
      localUp: [0, 0, 1],
    });
  }
  return {
    id: `conn_axle_${lengthStuds}L`,
    name: `アクスルジョイナー ${lengthStuds}L`,
    category: 'connector',
    lengthStuds,
    connectors,
    geometrySpec: { kind: 'axle_joiner' },
  };
}

function createAngleConnectorDefinition(num: number, angleDeg: number): PartDefinition {
  const rad = (angleDeg * Math.PI) / 180;
  const dir2 = unitVec(Math.cos(rad), Math.sin(rad), 0);
  const armDist = 9.0;

  return {
    id: `conn_angle_${num}`,
    name: `アングルコネクタ #${num} (${angleDeg}°)`,
    category: 'connector',
    lengthStuds: 2,
    connectors: [
      {
        id: 'center_pin',
        label: '中央ピン穴',
        type: 'PIN_HOLE',
        localPosition: [0, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
      {
        id: 'axle_1',
        label: 'アクスル口 1',
        type: 'AXLE_HOLE',
        localPosition: [-armDist, 0, 0],
        localDirection: [-1, 0, 0],
        localUp: [0, 0, 1],
      },
      {
        id: 'axle_2',
        label: 'アクスル口 2',
        type: 'AXLE_HOLE',
        localPosition: [armDist * dir2[0], armDist * dir2[1], 0],
        localDirection: angleDeg === 0 ? [-1, 0, 0] : dir2,
        localUp: [0, 0, 1],
      },
    ],
    geometrySpec: { kind: 'angle_connector', angleDeg },
  };
}

function createPerpConnectorDefinition(
  id: string,
  name: string,
  variant: 'perp_1x1' | 'perp_3L' | 'cross_block' | 'double_pin_3L',
): PartDefinition {
  if (variant === 'perp_1x1') {
    return {
      id,
      name,
      category: 'connector',
      lengthStuds: 1,
      connectors: [
        {
          id: 'pin_hole',
          label: 'ピン穴',
          type: 'PIN_HOLE',
          localPosition: [0, 0, 0],
          localDirection: [0, 0, 1],
          localUp: [0, 1, 0],
        },
        {
          id: 'axle_hole',
          label: '直交アクスル穴',
          type: 'AXLE_HOLE',
          localPosition: [STUD_PITCH, 0, 0],
          localDirection: [0, 1, 0],
          localUp: [0, 0, 1],
        },
      ],
      geometrySpec: { kind: 'perp_connector', variant },
    };
  }

  if (variant === 'perp_3L') {
    return {
      id,
      name,
      category: 'connector',
      lengthStuds: 3,
      connectors: [
        {
          id: 'hole_left',
          label: '左ピン穴',
          type: 'PIN_HOLE',
          localPosition: [-STUD_PITCH, 0, 0],
          localDirection: [0, 0, 1],
          localUp: [0, 1, 0],
        },
        {
          id: 'axle_mid',
          label: '中央直交アクスル穴',
          type: 'AXLE_HOLE',
          localPosition: [0, 0, 0],
          localDirection: [0, 1, 0],
          localUp: [0, 0, 1],
        },
        {
          id: 'hole_right',
          label: '右ピン穴',
          type: 'PIN_HOLE',
          localPosition: [STUD_PITCH, 0, 0],
          localDirection: [0, 0, 1],
          localUp: [0, 1, 0],
        },
      ],
      geometrySpec: { kind: 'perp_connector', variant },
    };
  }

  if (variant === 'cross_block') {
    return {
      id,
      name,
      category: 'connector',
      lengthStuds: 2,
      connectors: [
        {
          id: 'hole_z',
          label: 'Z方向ピン穴',
          type: 'PIN_HOLE',
          localPosition: [0, 0, 0],
          localDirection: [0, 0, 1],
          localUp: [0, 1, 0],
        },
        {
          id: 'hole_y',
          label: 'Y方向ピン穴',
          type: 'PIN_HOLE',
          localPosition: [STUD_PITCH, 0, 0],
          localDirection: [0, 1, 0],
          localUp: [0, 0, 1],
        },
      ],
      geometrySpec: { kind: 'perp_connector', variant },
    };
  }

  // double_pin_3L
  return {
    id,
    name,
    category: 'connector',
    lengthStuds: 3,
    connectors: [
      {
        id: 'pin_a',
        label: 'ピン A',
        type: 'PIN',
        localPosition: [-STUD_PITCH, 0, STUD_PITCH / 2],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
      {
        id: 'axle_mid',
        label: '中央アクスル穴',
        type: 'AXLE_HOLE',
        localPosition: [0, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
      {
        id: 'pin_b',
        label: 'ピン B',
        type: 'PIN',
        localPosition: [STUD_PITCH, 0, STUD_PITCH / 2],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
    ],
    geometrySpec: { kind: 'perp_connector', variant },
  };
}

// ---------- Custom Gears & Transmission ----------

function createWormGearDefinition(): PartDefinition {
  return {
    id: 'gear_worm',
    name: 'ウォームギア 2L',
    category: 'gear',
    lengthStuds: 2,
    connectors: [
      {
        id: 'center',
        label: '中心アクスル穴',
        type: 'AXLE_HOLE',
        localPosition: [0, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
    ],
    geometrySpec: { kind: 'worm_gear' },
  };
}

function createGearRackDefinition(lengthStuds: number): PartDefinition {
  const connectors: ConnectorDef[] = [];
  const halfSpan = (lengthStuds - 1) / 2;
  for (let i = 0; i < lengthStuds; i += 2) {
    connectors.push({
      id: `hole_${i}`,
      label: `マウント穴 #${i + 1}`,
      type: 'PIN_HOLE',
      localPosition: [(i - halfSpan) * STUD_PITCH, -2.0, 0],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
    });
  }
  return {
    id: `gear_rack_${lengthStuds}L`,
    name: `ギアラック ${lengthStuds}L`,
    category: 'gear',
    lengthStuds,
    connectors,
    geometrySpec: { kind: 'gear_rack' },
  };
}

function createKnobWheelDefinition(): PartDefinition {
  return {
    id: 'knob_wheel',
    name: 'ノブホイール (4葉)',
    category: 'gear',
    lengthStuds: 2,
    connectors: [
      {
        id: 'center',
        label: '中心アクスル穴',
        type: 'AXLE_HOLE',
        localPosition: [0, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
      {
        id: 'teeth',
        label: '4葉ノブ噛み合い',
        type: 'GEAR',
        localPosition: [0, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
        gearParams: { teeth: 4, pitchRadius: 8.0, module: 4.0 },
      },
    ],
    geometrySpec: { kind: 'knob_wheel' },
  };
}

function createTurntableDefinition(): PartDefinition {
  const connectors: ConnectorDef[] = [
    {
      id: 'center',
      label: '中心ピン穴',
      type: 'PIN_HOLE',
      localPosition: [0, 0, 0],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
    },
    {
      id: 'teeth',
      label: 'ターンテーブル外歯 (28T)',
      type: 'GEAR',
      localPosition: [0, 0, 0],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
      gearParams: { teeth: 28, pitchRadius: 14.0, module: 1.0 },
    },
  ];
  const r = STUD_PITCH;
  [
    [r, r],
    [-r, r],
    [-r, -r],
    [r, -r],
  ].forEach(([x, y], i) => {
    connectors.push({
      id: `mount_${i}`,
      label: `フランジ穴 #${i + 1}`,
      type: 'PIN_HOLE',
      localPosition: [x, y, 0],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
    });
  });

  return {
    id: 'turntable_28T',
    name: 'ターンテーブル 28T',
    category: 'gear',
    lengthStuds: 4,
    connectors,
    geometrySpec: { kind: 'turntable', teeth: 28 },
  };
}

// ---------- Mechanisms, Sliders & Panels ----------

function createSliderRail11LDefinition(): PartDefinition {
  return {
    id: 'slider_rail_11L',
    name: 'スライダレール 11L',
    category: 'slider',
    lengthStuds: 11,
    connectors: [
      {
        id: 'hole_left',
        label: '左端マウント穴',
        type: 'PIN_HOLE',
        localPosition: [-5 * STUD_PITCH, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
      {
        id: 'rail_track',
        label: 'スライド軌道',
        type: 'SLIDER_RAIL',
        localPosition: [0, 0, 0],
        localDirection: [1, 0, 0],
        localUp: [0, 1, 0],
      },
      {
        id: 'hole_right',
        label: '右端マウント穴',
        type: 'PIN_HOLE',
        localPosition: [5 * STUD_PITCH, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
    ],
    geometrySpec: { kind: 'slider_rail' },
  };
}

function createPistonBlockDefinition(): PartDefinition {
  return {
    id: 'piston_block',
    name: 'ピストンブロック',
    category: 'slider',
    lengthStuds: 1,
    connectors: [
      {
        id: 'carriage',
        label: 'キャリッジ嵌合',
        type: 'SLIDER_CARRIAGE',
        localPosition: [0, 0, 0],
        localDirection: [1, 0, 0],
        localUp: [0, 1, 0],
      },
      {
        id: 'pin_hole',
        label: 'コンロッド接続穴',
        type: 'PIN_HOLE',
        localPosition: [0, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
    ],
    geometrySpec: { kind: 'piston_block' },
  };
}

function createUniversalJointDefinition(): PartDefinition {
  return {
    id: 'universal_joint_3L',
    name: 'ユニバーサルジョイント 3L',
    category: 'slider',
    lengthStuds: 3,
    connectors: [
      {
        id: 'axle_a',
        label: 'アクスル穴 A',
        type: 'AXLE_HOLE',
        localPosition: [0, 0, -1.2 * STUD_PITCH],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
      {
        id: 'axle_b',
        label: 'アクスル穴 B',
        type: 'AXLE_HOLE',
        localPosition: [0, 0, 1.2 * STUD_PITCH],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
    ],
    geometrySpec: { kind: 'universal_joint' },
  };
}

function createShockAbsorberDefinition(): PartDefinition {
  return {
    id: 'shock_absorber_6L',
    name: 'ショックアブソーバ 6.5L',
    category: 'slider',
    lengthStuds: 6,
    connectors: [
      {
        id: 'hole_a',
        label: 'マウント穴 A',
        type: 'PIN_HOLE',
        localPosition: [-2.5 * STUD_PITCH, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
      {
        id: 'hole_b',
        label: 'マウント穴 B',
        type: 'PIN_HOLE',
        localPosition: [2.5 * STUD_PITCH, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
    ],
    geometrySpec: { kind: 'shock_absorber' },
  };
}

function createLinearActuatorDefinition(): PartDefinition {
  return {
    id: 'linear_actuator_mini',
    name: 'リニアアクチュエータ (小型)',
    category: 'slider',
    lengthStuds: 7,
    connectors: [
      {
        id: 'mount_base',
        label: '基部ピン穴',
        type: 'PIN_HOLE',
        localPosition: [-3 * STUD_PITCH, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
      {
        id: 'drive_axle',
        label: '駆動アクスル穴',
        type: 'AXLE_HOLE',
        localPosition: [-2 * STUD_PITCH, 0, 0],
        localDirection: [1, 0, 0],
        localUp: [0, 1, 0],
      },
      {
        id: 'mount_tip',
        label: '先端ピン穴',
        type: 'PIN_HOLE',
        localPosition: [3 * STUD_PITCH, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
    ],
    geometrySpec: { kind: 'linear_actuator' },
  };
}

function createCrankCamDefinition(): PartDefinition {
  return {
    id: 'crank_cam',
    name: 'クランクカム 3L',
    category: 'slider',
    lengthStuds: 3,
    connectors: [
      {
        id: 'axle_center',
        label: '中心アクスル穴',
        type: 'AXLE_HOLE',
        localPosition: [-STUD_PITCH / 2, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
      {
        id: 'pin_offset',
        label: '偏心ピン穴',
        type: 'PIN_HOLE',
        localPosition: [STUD_PITCH / 2, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
    ],
    geometrySpec: { kind: 'crank_cam' },
  };
}

function createSteeringLinkDefinition(): PartDefinition {
  return {
    id: 'steering_link_6L',
    name: 'ステアリングリンク 6L',
    category: 'slider',
    lengthStuds: 6,
    connectors: [
      {
        id: 'hole_left',
        label: '左端穴',
        type: 'PIN_HOLE',
        localPosition: [-2.5 * STUD_PITCH, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
      {
        id: 'hole_right',
        label: '右端穴',
        type: 'PIN_HOLE',
        localPosition: [2.5 * STUD_PITCH, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
    ],
    geometrySpec: { kind: 'steering_link' },
  };
}

function createPanelDefinition(widthStuds: number, heightStuds: number): PartDefinition {
  const halfW = ((widthStuds - 1) / 2) * STUD_PITCH;
  const halfH = ((heightStuds - 1) / 2) * STUD_PITCH;
  const coords: [number, number][] = [
    [-halfW, -halfH],
    [0, -halfH],
    [halfW, -halfH],
    [-halfW, halfH],
    [halfW, halfH],
  ];
  return {
    id: `panel_${heightStuds}x${widthStuds}`,
    name: `パネル ${heightStuds}×${widthStuds}`,
    category: 'slider',
    lengthStuds: widthStuds,
    connectors: coords.map(([x, y], i) => ({
      id: `hole_${i}`,
      label: `固定穴 #${i + 1}`,
      type: 'PIN_HOLE',
      localPosition: [x, y, 0],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
    })),
    geometrySpec: { kind: 'panel', widthStuds, heightStuds },
  };
}

function createWheelHubDefinition(): PartDefinition {
  return {
    id: 'wheel_hub_30',
    name: 'ホイールハブ 30mm',
    category: 'slider',
    lengthStuds: 4,
    connectors: [
      {
        id: 'center',
        label: '中心アクスル穴',
        type: 'AXLE_HOLE',
        localPosition: [0, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
      {
        id: 'pin_0',
        label: 'ハブ穴 1',
        type: 'PIN_HOLE',
        localPosition: [STUD_PITCH, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
      {
        id: 'pin_1',
        label: 'ハブ穴 2',
        type: 'PIN_HOLE',
        localPosition: [-STUD_PITCH, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
    ],
    geometrySpec: { kind: 'wheel_hub' },
  };
}

export const PARAMETRIC_PART_SPECS: ParametricPartSpec[] = [
  // Thick straight beams
  ...[2, 3, 4, 5, 6, 7, 9, 11, 13, 15].map(
    (lengthStuds): ParametricPartSpec => ({ kind: 'straight_beam', lengthStuds }),
  ),
  // Thin straight beams
  ...[2, 3, 4, 5, 6, 7].map(
    (lengthStuds): ParametricPartSpec => ({ kind: 'straight_beam', lengthStuds, thin: true }),
  ),
  // L-beams & bent beams
  { kind: 'bent_beam', id: 'beam_2x3_L', name: 'L字ビーム 2×3L', armAStuds: 3, armBStuds: 2, angleDeg: 90 },
  { kind: 'bent_beam', id: 'beam_2x4_L', name: 'L字ビーム 2×4L', armAStuds: 4, armBStuds: 2, angleDeg: 90 },
  { kind: 'bent_beam', id: 'beam_3x5_L', name: 'L字ビーム 3×5L', armAStuds: 5, armBStuds: 3, angleDeg: 90 },
  { kind: 'bent_beam', id: 'beam_4x4_L', name: 'L字ビーム 4×4L', armAStuds: 4, armBStuds: 4, angleDeg: 90 },
  { kind: 'bent_beam', id: 'beam_3x3_thin_L', name: '薄型L字ビーム 3×3L', armAStuds: 3, armBStuds: 3, angleDeg: 90, thin: true },
  { kind: 'bent_beam', id: 'beam_3x7_bent', name: 'ベントビーム 3×7L (53°)', armAStuds: 3, armBStuds: 5, angleDeg: 53.13 },
  { kind: 'bent_beam', id: 'beam_4x6_bent', name: 'ベントビーム 4×6L (53°)', armAStuds: 4, armBStuds: 3, angleDeg: 53.13 },

  // Open frames & holed bricks
  { kind: 'open_frame', id: 'frame_5x7', name: 'フレーム 5×7', cols: 7, rows: 5 },
  { kind: 'open_frame', id: 'frame_5x11', name: 'フレーム 5×11', cols: 11, rows: 5 },
  ...[2, 4, 6, 8].map((lengthStuds): ParametricPartSpec => ({ kind: 'holed_brick', lengthStuds })),

  // Pins, bushes & spacers
  { kind: 'pin', id: 'pin_2L', name: 'コネクタピン 2L', lengthStuds: 2, variant: 'standard', friction: true },
  { kind: 'pin', id: 'pin_2L_smooth', name: '低摩擦ピン 2L', lengthStuds: 2, variant: 'standard', friction: false },
  { kind: 'pin', id: 'pin_3L', name: 'コネクタピン 3L', lengthStuds: 3, variant: 'standard', hasStop: false },
  { kind: 'pin', id: 'pin_3L_stop', name: 'ストップ付ピン 3L', lengthStuds: 3, variant: 'standard', hasStop: true },
  { kind: 'pin', id: 'pin_3L_bush', name: 'ブッシュ付ピン 3L', lengthStuds: 3, variant: 'long_bush', hasStop: true },
  { kind: 'pin', id: 'pin_half', name: 'ハーフピン 1.5L', lengthStuds: 1.5, variant: 'half' },
  { kind: 'pin', id: 'pin_with_axle', name: 'アクスルピン 2L', lengthStuds: 2, variant: 'axle_pin' },
  { kind: 'pin', id: 'pin_towball', name: 'ボールジョイントピン', lengthStuds: 2, variant: 'towball' },
  { kind: 'bush', id: 'bush_1L', name: 'ブッシュ 1L', lengthStuds: 1, outerDiameterStuds: 0.9, holeType: 'AXLE_HOLE' },
  { kind: 'bush', id: 'bush_half', name: 'ハーフブッシュ 0.5L', lengthStuds: 0.5, outerDiameterStuds: 0.9, holeType: 'AXLE_HOLE' },
  { kind: 'bush', id: 'spacer_half', name: 'スペーサー 0.5L', lengthStuds: 0.5, outerDiameterStuds: 0.9, holeType: 'PIN_HOLE', isSpacer: true },
  { kind: 'bush', id: 'spacer_1L', name: 'スペーサー 1L', lengthStuds: 1, outerDiameterStuds: 0.9, holeType: 'PIN_HOLE', isSpacer: true },
  { kind: 'bush', id: 'spacer_2L', name: 'スペーサー 2L', lengthStuds: 2, outerDiameterStuds: 0.9, holeType: 'PIN_HOLE', isSpacer: true },

  // Axles
  ...[2, 3, 4, 5, 6, 7, 8, 10, 12].map(
    (lengthStuds): ParametricPartSpec => ({ kind: 'axle', lengthStuds }),
  ),
  { kind: 'axle', lengthStuds: 3, hasStop: true },
  { kind: 'axle', lengthStuds: 4, hasStop: true },

  // Spur, bevel & clutch gears
  ...[8, 12, 16, 20, 24, 28, 36, 40].map(
    (teeth): ParametricPartSpec => ({ kind: 'gear', teeth }),
  ),
  ...[12, 20, 36].map(
    (teeth): ParametricPartSpec => ({ kind: 'gear', teeth, bevel: true }),
  ),
  { kind: 'gear', teeth: 16, clutch: true },
];

const CUSTOM_PART_DEFINITIONS: PartDefinition[] = [
  createTBeam3x3Definition(),
  createTriangleLiftarmDefinition(),
  createHFrame3x5Definition(),
  createAxleJoinerDefinition(2),
  createAxleJoinerDefinition(3),
  createAngleConnectorDefinition(1, 0),
  createAngleConnectorDefinition(2, 180),
  createAngleConnectorDefinition(3, 157.5),
  createAngleConnectorDefinition(4, 135),
  createAngleConnectorDefinition(5, 112.5),
  createAngleConnectorDefinition(6, 90),
  createPerpConnectorDefinition('conn_perp_1x1', '直交コネクタ 1×1', 'perp_1x1'),
  createPerpConnectorDefinition('conn_perp_3L', '直交ピンブロック 3L', 'perp_3L'),
  createPerpConnectorDefinition('conn_cross_block', 'クロス穴ブロック 2L', 'cross_block'),
  createPerpConnectorDefinition('conn_double_pin_3L', 'ダブルピンコネクタ 3L', 'double_pin_3L'),
  createWormGearDefinition(),
  createGearRackDefinition(4),
  createGearRackDefinition(10),
  createKnobWheelDefinition(),
  createTurntableDefinition(),
  createSliderRail11LDefinition(),
  createPistonBlockDefinition(),
  createUniversalJointDefinition(),
  createShockAbsorberDefinition(),
  createLinearActuatorDefinition(),
  createCrankCamDefinition(),
  createSteeringLinkDefinition(),
  createPanelDefinition(5, 3),
  createPanelDefinition(11, 3),
  createWheelHubDefinition(),
];

export const PARTS_LIST: PartDefinition[] = [
  ...createPartsFromSpecs(PARAMETRIC_PART_SPECS),
  ...CUSTOM_PART_DEFINITIONS.map(ensurePartJointOriginMatrices),
];

export const PARTS_CATALOG: Record<string, PartDefinition> = Object.fromEntries(
  PARTS_LIST.map((part) => [part.id, part]),
);
