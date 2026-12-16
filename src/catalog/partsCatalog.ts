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

const PIN_AND_BUSH_COLORS: Record<string, string[]> = {
  pin_2L: ['BLK', 'BLU'],
  pin_2L_smooth: ['LBG', 'TAN'],
  pin_3L: ['BLU', 'BLK', 'LBG'],
  pin_3L_smooth: ['TAN', 'LBG'],
  pin_3L_stop: ['LBG', 'RED', 'BLK', 'TAN'],
  pin_3L_bush: ['LBG', 'RED', 'BLK', 'TAN'],
  pin_half: ['BLU', 'LBG', 'TAN'],
  pin_half_smooth: ['LBG', 'TAN', 'BLU'],
  pin_with_axle: ['BLU', 'BLK'],
  pin_2L_axle_smooth: ['TAN'],
  pin_3L_axle_1L: ['DBG', 'BLK'],
  pin_3L_axle_2L: ['BLK'],
  pin_bar_holder: ['BLK', 'DBG', 'LBG'],
  pin_towball: ['DBG', 'LBG', 'BLK'],
  pin_towball_axle: ['DBG', 'LBG', 'BLK'],
  bush_1L: ['LBG', 'YEL', 'RED', 'DBG'],
  bush_half: ['YEL', 'LBG', 'RED'],
  bush_2L_axle: ['LBG', 'DBG', 'BLK', 'YEL', 'RED'],
  spacer_half: ['LBG', 'DBG', 'BLK', 'YEL', 'RED'],
  spacer_1L: ['LBG', 'DBG', 'BLK', 'YEL', 'RED'],
  spacer_2L: ['LBG', 'DBG', 'BLK', 'YEL', 'RED'],
};

const AXLE_SPECIFIC_COLORS: Record<string, string[]> = {
  axle_2L: ['RED', 'BLK'],
  axle_3L: ['LBG', 'YEL', 'BLK'],
  axle_5L: ['LBG', 'YEL', 'BLK'],
  axle_7L: ['LBG', 'YEL', 'BLK'],
  axle_9L: ['LBG', 'YEL', 'BLK'],
  axle_3L_stop: ['DBG', 'RBR', 'TAN', 'BLK'],
  axle_4L_stop: ['DBG', 'RBR', 'TAN', 'BLK'],
  axle_5L_stop: ['DBG', 'RBR', 'TAN', 'BLK'],
  axle_5_5L_stop: ['DBG', 'RBR', 'TAN', 'BLK'],
  axle_4L_center_stop: ['DBG', 'RBR', 'TAN', 'BLK'],
  axle_3L_stud: ['DBG', 'RBR', 'TAN', 'BLK'],
};

const GEAR_SPECIFIC_COLORS: Record<string, string[]> = {
  gear_8T: ['LBG', 'DBG'],
  gear_16T: ['LBG', 'DBG'],
  gear_24T: ['LBG', 'DBG'],
  gear_40T: ['LBG', 'DBG'],
  gear_clutch_16T: ['RED', 'DBG', 'LBG', 'AZR'],
  gear_clutch_20T: ['RED', 'DBG', 'LBG', 'AZR'],
  gear_clutch_24T: ['WHT', 'LBG'],
  knob_wheel: ['BLK', 'YEL', 'RED', 'LBG'],
  gear_banana_35T: ['YEL', 'BLK'],
  driving_ring_2L: ['RED', 'LBG', 'DBG', 'ORG'],
  driving_ring_3L: ['RED', 'LBG', 'DBG', 'ORG'],
  changeover_catch: ['RED', 'LBG', 'DBG', 'ORG'],
  rotary_catch: ['RED', 'LBG', 'DBG', 'ORG'],
  pulley_wedge_24: ['LBG', 'DBG', 'BLK', 'YEL'],
  sprocket_wheel: ['LBG', 'DBG', 'BLK', 'YEL'],
};

function getAuthenticColorCodes(def: PartDefinition): string[] {
  if (def.availableColors && def.availableColors.length > 0) {
    return def.availableColors;
  }

  if (PIN_AND_BUSH_COLORS[def.id]) return PIN_AND_BUSH_COLORS[def.id];
  if (AXLE_SPECIFIC_COLORS[def.id]) return AXLE_SPECIFIC_COLORS[def.id];
  if (GEAR_SPECIFIC_COLORS[def.id]) return GEAR_SPECIFIC_COLORS[def.id];

  switch (def.category) {
    case 'pin':
      return ['BLK', 'BLU', 'LBG', 'DBG', 'TAN'];
    case 'axle':
      return ['BLK'];
    case 'gear':
      if (
        def.id.includes('bevel') ||
        def.id.includes('crown') ||
        def.id === 'gear_28T' ||
        def.id === 'gear_36T'
      ) {
        return ['BLK', 'TAN', 'DBG', 'LBG'];
      }
      if (
        def.id.includes('worm') ||
        def.id.includes('rack') ||
        def.id.includes('turntable') ||
        def.id.includes('diff')
      ) {
        return ['DBG', 'LBG', 'BLK', 'RED', 'YEL'];
      }
      return ['LBG', 'DBG', 'BLK'];
    case 'beam':
      if (def.geometrySpec?.thin || def.geometrySpec?.flipFlop || def.id.includes('thin')) {
        return ['DBG', 'LBG', 'BLK', 'WHT', 'RED', 'BLU', 'YEL', 'ORG', 'LIM'];
      }
      return ['DBG', 'LBG', 'BLK', 'WHT', 'RED', 'BLU', 'YEL', 'ORG', 'LIM', 'GRN', 'AZR', 'DRD', 'DBL'];
    case 'brick':
      return ['DBG', 'LBG', 'BLK', 'WHT', 'RED', 'BLU', 'YEL', 'ORG', 'TAN', 'GRN', 'RBR'];
    case 'frame':
      return ['LBG', 'DBG', 'BLK', 'YEL', 'RED', 'WHT'];
    case 'connector':
      return ['LBG', 'DBG', 'BLK', 'RED', 'BLU', 'YEL', 'ORG', 'WHT'];
    case 'slider':
      if (def.id.startsWith('motor_') || def.id.startsWith('battery_')) {
        return ['LBG', 'DBG'];
      }
      if (def.id.startsWith('pneumatic_')) {
        return ['YEL', 'DBG', 'LBG', 'BLK', 'BLU'];
      }
      if (def.id.startsWith('engine_')) {
        return ['LBG', 'DBG', 'YEL', 'BLK'];
      }
      if (def.id.startsWith('panel_')) {
        return ['ORG', 'RED', 'BLU', 'YEL', 'BLK', 'WHT', 'LIM', 'DBG', 'LBG', 'GRN', 'AZR', 'DRD'];
      }
      return ['LBG', 'DBG', 'BLK', 'YEL', 'RED', 'WHT', 'ORG'];
  }
}

function assignAuthenticColors(def: PartDefinition): PartDefinition {
  return {
    ...def,
    availableColors: getAuthenticColorCodes(def),
  };
}

/**
 * Returns the authentic LEGO ColorOptions produced for the given PartDefinition.
 */
export function getAvailableColorsForPart(def?: PartDefinition): ColorOption[] {
  if (!def) return PART_COLORS;
  const codes = getAuthenticColorCodes(def);
  const resolved = codes
    .map((code) => PART_COLORS.find((c) => c.code === code))
    .filter((c): c is ColorOption => Boolean(c));
  return resolved.length > 0 ? resolved : PART_COLORS;
}

export function getDefaultColorHexForPart(def?: PartDefinition): string {
  const available = getAvailableColorsForPart(def);
  return available[0]?.hex ?? PART_COLORS[0].hex;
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

function createSliderRailDefinition(lengthStuds: number): PartDefinition {
  const endOffset = ((lengthStuds - 1) / 2) * STUD_PITCH;
  return {
    id: `slider_rail_${lengthStuds}L`,
    name: `スライダレール ${lengthStuds}L`,
    category: 'slider',
    lengthStuds,
    connectors: [
      {
        id: 'hole_left',
        label: '左端マウント穴',
        type: 'PIN_HOLE',
        localPosition: [-endOffset, 0, 0],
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
        localPosition: [endOffset, 0, 0],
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

function createRareTechnicCustomDefinitions(): PartDefinition[] {
  const pinHole = (
    id: string,
    label: string,
    pos: [number, number, number],
    dir: [number, number, number] = [0, 0, 1],
    up: [number, number, number] = [0, 1, 0],
  ): ConnectorDef => ({
    id,
    label,
    type: 'PIN_HOLE',
    localPosition: pos,
    localDirection: unitVec(...dir),
    localUp: unitVec(...up),
  });

  const axleHole = (
    id: string,
    label: string,
    pos: [number, number, number],
    dir: [number, number, number] = [0, 0, 1],
    up: [number, number, number] = [0, 1, 0],
  ): ConnectorDef => ({
    id,
    label,
    type: 'AXLE_HOLE',
    localPosition: pos,
    localDirection: unitVec(...dir),
    localUp: unitVec(...up),
  });

  const pinMale = (
    id: string,
    label: string,
    pos: [number, number, number],
    dir: [number, number, number] = [0, 0, 1],
    up: [number, number, number] = [0, 1, 0],
  ): ConnectorDef => ({
    id,
    label,
    type: 'PIN',
    localPosition: pos,
    localDirection: unitVec(...dir),
    localUp: unitVec(...up),
    length: STUD_PITCH,
  });

  return [
    // Rare & specialized beams
    {
      id: 'beam_double_bent_11_5',
      name: 'ダブルベントビーム 11.5L (32009)',
      category: 'beam',
      lengthStuds: 12,
      connectors: [
        axleHole('hole_0', '端アクスル穴 #1', [-4 * STUD_PITCH, 0, 0]),
        pinHole('hole_1', '横穴 #2', [-3 * STUD_PITCH, 0, 0]),
        pinHole('hole_2', '横穴 #3', [-2 * STUD_PITCH, 0, 0]),
        pinHole('hole_3', '横穴 #4', [-STUD_PITCH, 0, 0]),
        pinHole('hole_4', '中央ベント穴 #5', [0, 0, 0]),
        pinHole('hole_5', '斜め穴 #6', [0.8 * STUD_PITCH, 0.6 * STUD_PITCH, 0]),
        pinHole('hole_6', '斜め穴 #7', [1.6 * STUD_PITCH, 1.2 * STUD_PITCH, 0]),
        pinHole('hole_7', '縦穴 #8', [1.6 * STUD_PITCH, 2.2 * STUD_PITCH, 0]),
        axleHole('hole_8', '端アクスル穴 #9', [1.6 * STUD_PITCH, 3.2 * STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'double_bent_beam' },
    },
    {
      id: 'triangle_thin_3x3',
      name: '薄型三角ビーム 3×3L (99773)',
      category: 'beam',
      lengthStuds: 3,
      connectors: [
        pinHole('hole_0', '左穴', [-STUD_PITCH, -0.58 * STUD_PITCH, 0]),
        pinHole('hole_1', '右穴', [STUD_PITCH, -0.58 * STUD_PITCH, 0]),
        pinHole('hole_2', '上頂点穴', [0, 1.15 * STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'triangle_beam', thin: true, lengthStuds: 3 },
    },
    {
      id: 'beam_quarter_ellipse',
      name: '薄型クォーター楕円ビーム 3×3 (32249)',
      category: 'beam',
      lengthStuds: 3,
      connectors: [
        axleHole('hole_0', '中心アクスル穴', [0, 0, 0]),
        pinHole('hole_1', '底辺穴', [STUD_PITCH, 0, 0]),
        axleHole('hole_2', '右端アクスル穴', [2 * STUD_PITCH, 0, 0]),
        pinHole('hole_3', '弧穴 #4', [1.41 * STUD_PITCH, 1.41 * STUD_PITCH, 0]),
        axleHole('hole_4', '上端アクスル穴', [0, 2 * STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'quarter_ellipse', thin: true },
    },
    {
      id: 'beam_biscuit_3x3',
      name: 'ビスケットビーム 3×3L (71711)',
      category: 'beam',
      lengthStuds: 3,
      connectors: [
        pinHole('hole_center', '中央穴', [0, 0, 0]),
        pinHole('hole_left', '左穴', [-STUD_PITCH, 0, 0]),
        pinHole('hole_right', '右穴', [STUD_PITCH, 0, 0]),
        pinHole('hole_up', '上穴', [0, STUD_PITCH, 0]),
        pinHole('hole_down', '下穴', [0, -STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'biscuit_beam' },
    },
    {
      id: 'beam_dogbone_3L',
      name: 'ドッグボーンHビーム 3L',
      category: 'beam',
      lengthStuds: 3,
      connectors: [
        pinHole('hole_0', '左端穴 (Z)', [-STUD_PITCH, 0, 0]),
        pinHole('hole_1', '中央垂直穴 (Y)', [0, 0, 0], [0, 1, 0], [0, 0, 1]),
        pinHole('hole_2', '右端穴 (Z)', [STUD_PITCH, 0, 0]),
      ],
      geometrySpec: { kind: 'flipflop_beam', lengthStuds: 3 },
    },
    {
      id: 'beam_dogbone_5L',
      name: 'ドッグボーンHビーム 5L',
      category: 'beam',
      lengthStuds: 5,
      connectors: [
        pinHole('hole_0', '左端穴 (Z)', [-2 * STUD_PITCH, 0, 0]),
        pinHole('hole_1', '垂直穴 #2 (Y)', [-STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
        pinHole('hole_2', '中央穴 (Z)', [0, 0, 0]),
        pinHole('hole_3', '垂直穴 #4 (Y)', [STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
        pinHole('hole_4', '右端穴 (Z)', [2 * STUD_PITCH, 0, 0]),
      ],
      geometrySpec: { kind: 'flipflop_beam', lengthStuds: 5 },
    },

    // Additional frames
    {
      id: 'frame_3x7_H',
      name: 'H型フレーム 3×7L',
      category: 'frame',
      lengthStuds: 7,
      connectors: [
        ...[-3, -2, -1, 0, 1, 2, 3].flatMap((y, yi) => [
          pinHole(`hole_l_${yi}`, `左脚穴 #${yi + 1}`, [-STUD_PITCH, y * STUD_PITCH, 0]),
          pinHole(`hole_r_${yi}`, `右脚穴 #${yi + 1}`, [STUD_PITCH, y * STUD_PITCH, 0]),
        ]),
        pinHole('hole_mid', '中央クロスバー穴', [0, 0, 0]),
      ],
      geometrySpec: { kind: 'h_frame', rows: 7 },
    },
    {
      id: 'frame_5x5_gearbox',
      name: 'ギアボックスフレーム 5×5 (65803)',
      category: 'frame',
      lengthStuds: 5,
      connectors: [
        pinHole('hole_0', '角穴 (-2,-2)', [-2 * STUD_PITCH, -2 * STUD_PITCH, 0]),
        pinHole('hole_1', '辺穴 (0,-2)', [0, -2 * STUD_PITCH, 0]),
        pinHole('hole_2', '角穴 (2,-2)', [2 * STUD_PITCH, -2 * STUD_PITCH, 0]),
        pinHole('hole_3', '辺穴 (-2,0)', [-2 * STUD_PITCH, 0, 0]),
        pinHole('hole_4', '辺穴 (2,0)', [2 * STUD_PITCH, 0, 0]),
        pinHole('hole_5', '角穴 (-2,2)', [-2 * STUD_PITCH, 2 * STUD_PITCH, 0]),
        pinHole('hole_6', '辺穴 (0,2)', [0, 2 * STUD_PITCH, 0]),
        pinHole('hole_7', '角穴 (2,2)', [2 * STUD_PITCH, 2 * STUD_PITCH, 0]),
        pinHole('side_l', '側面穴 左', [-2.5 * STUD_PITCH, 0, 0], [1, 0, 0], [0, 1, 0]),
        pinHole('side_r', '側面穴 右', [2.5 * STUD_PITCH, 0, 0], [1, 0, 0], [0, 1, 0]),
        pinHole('side_b', '側面穴 下', [0, -2.5 * STUD_PITCH, 0], [0, 1, 0], [0, 0, 1]),
        pinHole('side_t', '側面穴 上', [0, 2.5 * STUD_PITCH, 0], [0, 1, 0], [0, 0, 1]),
      ],
      geometrySpec: { kind: 'open_frame', cols: 5, rows: 5 },
    },
    {
      id: 'frame_3x3_diff_cage',
      name: 'デフケージ 3×3L (65414)',
      category: 'frame',
      lengthStuds: 3,
      connectors: [
        pinHole('hole_0', '角穴 (-1,-1)', [-STUD_PITCH, -STUD_PITCH, 0]),
        pinHole('hole_1', '角穴 (1,-1)', [STUD_PITCH, -STUD_PITCH, 0]),
        pinHole('hole_2', '角穴 (-1,1)', [-STUD_PITCH, STUD_PITCH, 0]),
        pinHole('hole_3', '角穴 (1,1)', [STUD_PITCH, STUD_PITCH, 0]),
        pinHole('side_l', '直交軸穴 左', [-1.5 * STUD_PITCH, 0, 0], [1, 0, 0], [0, 1, 0]),
        pinHole('side_r', '直交軸穴 右', [1.5 * STUD_PITCH, 0, 0], [1, 0, 0], [0, 1, 0]),
      ],
      geometrySpec: { kind: 'open_frame', cols: 3, rows: 3 },
    },

    // Rare connectors
    {
      id: 'conn_perp_2x2_fork',
      name: 'フォーク型直交コネクタ 2×2 (41678)',
      category: 'connector',
      lengthStuds: 2,
      connectors: [
        pinHole('hole_z', 'Z方向ピン穴', [0, 0, 0]),
        axleHole('axle_y', 'Y方向アクスル穴', [STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
      ],
      geometrySpec: { kind: 'perp_connector', variant: 'perp_1x1' },
    },
    {
      id: 'conn_perp_double_3L',
      name: 'L型4ピン直交ブロック 3×3L (48989)',
      category: 'connector',
      lengthStuds: 3,
      connectors: [
        pinHole('hole_l', '左ピン穴', [-STUD_PITCH, 0, 0]),
        pinHole('hole_r', '右ピン穴', [STUD_PITCH, 0, 0]),
        pinMale('pin_a', '垂直ピン A', [0, 0, STUD_PITCH * 0.6], [0, 0, 1]),
        pinMale('pin_b', '垂直ピン B', [0, 0, -STUD_PITCH * 0.6], [0, 0, -1]),
      ],
      geometrySpec: { kind: 'perp_connector', variant: 'double_pin_3L' },
    },
    {
      id: 'conn_cross_3L_4pin',
      name: '4ピン付クロスコネクタ 3L (32184)',
      category: 'connector',
      lengthStuds: 3,
      connectors: [
        pinHole('hole_mid', '中央ピン穴', [0, 0, 0]),
        axleHole('axle_l', '左アクスル穴', [-STUD_PITCH, 0, 0]),
        axleHole('axle_r', '右アクスル穴', [STUD_PITCH, 0, 0]),
        pinHole('hole_perp', '直交ピン穴', [0, STUD_PITCH, 0], [0, 1, 0], [0, 0, 1]),
      ],
      geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
    },
    {
      id: 'conn_pin_2L_perp_axle',
      name: 'アクスル＆ピン穴直交ブロック (6536)',
      category: 'connector',
      lengthStuds: 2,
      connectors: [
        axleHole('axle_z', 'アクスル穴', [0, 0, 0]),
        pinHole('hole_y', '直交ピン穴', [STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
      ],
      geometrySpec: { kind: 'perp_connector', variant: 'cross_block' },
    },
    {
      id: 'conn_3way_hub',
      name: '3方向アクスルハブ 120° (57585)',
      category: 'connector',
      lengthStuds: 2,
      connectors: [
        axleHole('axle_0', 'アクスル口 1 (0°)', [STUD_PITCH, 0, 0], [1, 0, 0], [0, 0, 1]),
        axleHole(
          'axle_1',
          'アクスル口 2 (120°)',
          [-0.5 * STUD_PITCH, 0.866 * STUD_PITCH, 0],
          [-0.5, 0.866, 0],
          [0, 0, 1],
        ),
        axleHole(
          'axle_2',
          'アクスル口 3 (240°)',
          [-0.5 * STUD_PITCH, -0.866 * STUD_PITCH, 0],
          [-0.5, -0.866, 0],
          [0, 0, 1],
        ),
      ],
      geometrySpec: { kind: 'multi_hub', variant: '3way' },
    },
    {
      id: 'conn_4way_hub',
      name: '4方向アクスルハブ 90° (10288)',
      category: 'connector',
      lengthStuds: 2,
      connectors: [
        axleHole('axle_px', '+X アクスル口', [STUD_PITCH, 0, 0], [1, 0, 0], [0, 0, 1]),
        axleHole('axle_nx', '-X アクスル口', [-STUD_PITCH, 0, 0], [-1, 0, 0], [0, 0, 1]),
        axleHole('axle_py', '+Y アクスル口', [0, STUD_PITCH, 0], [0, 1, 0], [0, 0, 1]),
        axleHole('axle_ny', '-Y アクスル口', [0, -STUD_PITCH, 0], [0, -1, 0], [0, 0, 1]),
        pinHole('center_pin', '中心ピン穴', [0, 0, 0]),
      ],
      geometrySpec: { kind: 'multi_hub', variant: '4way' },
    },
    {
      id: 'conn_t_bar',
      name: 'T型アクスルコネクタ (32069)',
      category: 'connector',
      lengthStuds: 2,
      connectors: [
        pinHole('hole_center', '中央ピン穴', [0, 0, 0]),
        axleHole('axle_left', '左アクスル口', [-STUD_PITCH, 0, 0], [-1, 0, 0], [0, 0, 1]),
        axleHole('axle_right', '右アクスル口', [STUD_PITCH, 0, 0], [1, 0, 0], [0, 0, 1]),
        axleHole('axle_down', '下アクスル口', [0, -STUD_PITCH, 0], [0, -1, 0], [0, 0, 1]),
      ],
      geometrySpec: { kind: 'multi_hub', variant: 't_bar' },
    },
    {
      id: 'conn_triple_pin_3L',
      name: '3ピン縦列コネクタ 3L (32557)',
      category: 'connector',
      lengthStuds: 3,
      connectors: [
        pinHole('hole_0', '端穴 #1', [-STUD_PITCH, 0, 0]),
        pinHole('hole_1', '中央穴 #2', [0, 0, 0]),
        pinHole('hole_2', '端穴 #3', [STUD_PITCH, 0, 0]),
        pinMale('pin_top', '側面ピン', [0, 0.5 * STUD_PITCH, 0.5 * STUD_PITCH]),
      ],
      geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
    },
    {
      id: 'conn_offset_2x2',
      name: 'オフセット直交コネクタ 2×2 (44809)',
      category: 'connector',
      lengthStuds: 2,
      connectors: [
        pinHole('hole_a', '穴 A', [0, 0, 0]),
        pinHole('hole_b', '直交穴 B', [STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
      ],
      geometrySpec: { kind: 'perp_connector', variant: 'cross_block' },
    },
    {
      id: 'conn_toggle_joint',
      name: 'トグルジョイントコネクタ (32126)',
      category: 'connector',
      lengthStuds: 2,
      connectors: [
        axleHole('axle_a', 'アクスル口', [-STUD_PITCH * 0.6, 0, 0], [-1, 0, 0], [0, 0, 1]),
        pinHole('hole_b', 'ピン穴', [STUD_PITCH * 0.6, 0, 0]),
      ],
      geometrySpec: { kind: 'toggle_joint' },
    },
    {
      id: 'conn_ball_socket',
      name: 'ボールソケットカップ (92906)',
      category: 'connector',
      lengthStuds: 2,
      connectors: [
        axleHole('axle_a', 'アクスル側', [0, 0, -0.5 * STUD_PITCH]),
        pinHole('socket_b', 'ボール受け穴', [0, 0, 0.5 * STUD_PITCH]),
      ],
      geometrySpec: { kind: 'ball_socket' },
    },
    {
      id: 'conn_axle_joiner_perp',
      name: '直交アクスルジョイナー 2L (32291)',
      category: 'connector',
      lengthStuds: 2,
      connectors: [
        axleHole('axle_z', 'Zアクスル穴', [0, 0, 0]),
        pinHole('hole_y1', 'ピン穴 1', [-0.65 * STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
        pinHole('hole_y2', 'ピン穴 2', [0.65 * STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
      ],
      geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
    },
    {
      id: 'conn_double_pin_bush_3L',
      name: 'ダブルピン＆センターブッシュ 3L (87082)',
      category: 'connector',
      lengthStuds: 3,
      connectors: [
        pinHole('hole_0', 'ピン穴 1', [-STUD_PITCH, 0, 0]),
        pinHole('hole_1', '中央ピン穴', [0, 0, 0]),
        pinHole('hole_2', 'ピン穴 2', [STUD_PITCH, 0, 0]),
      ],
      geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
    },

    // Rare gears & transmission
    {
      id: 'gear_worm_1L',
      name: 'ウォームギア 1L (27938)',
      category: 'gear',
      lengthStuds: 1,
      connectors: [axleHole('center', '中心アクスル穴', [0, 0, 0])],
      geometrySpec: { kind: 'worm_gear', lengthStuds: 1 },
    },
    {
      id: 'gear_diff_28T',
      name: 'デファレンシャルギア 28T (62821)',
      category: 'gear',
      lengthStuds: 4,
      connectors: [
        axleHole('axle_l', '出力アクスル穴 左', [0, 0, -1.5 * STUD_PITCH]),
        axleHole('axle_r', '出力アクスル穴 右', [0, 0, 1.5 * STUD_PITCH]),
        {
          id: 'teeth',
          label: 'リングギア (28T)',
          type: 'GEAR',
          localPosition: [0, 0, -1.2 * STUD_PITCH],
          localDirection: [0, 0, 1],
          localUp: [0, 1, 0],
          gearParams: { teeth: 28, pitchRadius: 14, module: 1 },
        },
      ],
      geometrySpec: { kind: 'differential', teeth: 28 },
    },
    {
      id: 'gear_diff_24_16',
      name: 'デファレンシャルギア 24/16T (6573)',
      category: 'gear',
      lengthStuds: 4,
      connectors: [
        axleHole('axle_l', '出力アクスル穴 左', [0, 0, -1.4 * STUD_PITCH]),
        axleHole('axle_r', '出力アクスル穴 右', [0, 0, 1.4 * STUD_PITCH]),
        {
          id: 'teeth',
          label: 'リングギア (24T)',
          type: 'GEAR',
          localPosition: [0, 0, 0],
          localDirection: [0, 0, 1],
          localUp: [0, 1, 0],
          gearParams: { teeth: 24, pitchRadius: 12, module: 1 },
        },
      ],
      geometrySpec: { kind: 'differential', teeth: 24 },
    },
    {
      id: 'turntable_56T',
      name: '大型ターンテーブル 56T (99009)',
      category: 'gear',
      lengthStuds: 7,
      connectors: [
        pinHole('center', '中心ピン穴', [0, 0, 0]),
        pinHole('mount_0', '固定穴 #1', [2 * STUD_PITCH, 2 * STUD_PITCH, 0]),
        pinHole('mount_1', '固定穴 #2', [-2 * STUD_PITCH, 2 * STUD_PITCH, 0]),
        pinHole('mount_2', '固定穴 #3', [-2 * STUD_PITCH, -2 * STUD_PITCH, 0]),
        pinHole('mount_3', '固定穴 #4', [2 * STUD_PITCH, -2 * STUD_PITCH, 0]),
        {
          id: 'teeth',
          label: '外歯 (56T)',
          type: 'GEAR',
          localPosition: [0, 0, 0],
          localDirection: [0, 0, 1],
          localUp: [0, 1, 0],
          gearParams: { teeth: 56, pitchRadius: 28, module: 1 },
        },
      ],
      geometrySpec: { kind: 'turntable', teeth: 56 },
    },
    {
      id: 'turntable_60T',
      name: '大型ターンテーブル 60T (18938)',
      category: 'gear',
      lengthStuds: 8,
      connectors: [
        pinHole('center', '中心ピン穴', [0, 0, 0]),
        pinHole('mount_0', '固定穴 #1', [2.5 * STUD_PITCH, 2.5 * STUD_PITCH, 0]),
        pinHole('mount_1', '固定穴 #2', [-2.5 * STUD_PITCH, 2.5 * STUD_PITCH, 0]),
        pinHole('mount_2', '固定穴 #3', [-2.5 * STUD_PITCH, -2.5 * STUD_PITCH, 0]),
        pinHole('mount_3', '固定穴 #4', [2.5 * STUD_PITCH, -2.5 * STUD_PITCH, 0]),
        {
          id: 'teeth',
          label: '外歯 (60T)',
          type: 'GEAR',
          localPosition: [0, 0, 0],
          localDirection: [0, 0, 1],
          localUp: [0, 1, 0],
          gearParams: { teeth: 60, pitchRadius: 30, module: 1 },
        },
      ],
      geometrySpec: { kind: 'turntable', teeth: 60 },
    },
    {
      id: 'driving_ring_2L',
      name: 'ドライビングリング 2L (6539)',
      category: 'gear',
      lengthStuds: 2,
      connectors: [axleHole('center', 'スライドアクスル穴', [0, 0, 0])],
      geometrySpec: { kind: 'driving_ring', lengthStuds: 2 },
    },
    {
      id: 'driving_ring_3L',
      name: 'ドライビングリング 3L (18947)',
      category: 'gear',
      lengthStuds: 3,
      connectors: [axleHole('center', 'スライドアクスル穴', [0, 0, 0])],
      geometrySpec: { kind: 'driving_ring', lengthStuds: 3 },
    },
    {
      id: 'changeover_catch',
      name: 'チェンジオーバーキャッチ (6641)',
      category: 'gear',
      lengthStuds: 3,
      connectors: [
        axleHole('pivot', 'シフト軸穴', [0, 0, 0]),
        pinHole('lever', 'レバーピン穴', [0, 2 * STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'gear_shifter', variant: 'catch' },
    },
    {
      id: 'rotary_catch',
      name: 'ロータリーチェンジオーバーカム (35188)',
      category: 'gear',
      lengthStuds: 2,
      connectors: [axleHole('center', 'カム軸穴', [0, 0, 0])],
      geometrySpec: { kind: 'gear_shifter', variant: 'rotary' },
    },
    {
      id: 'gear_banana_35T',
      name: 'バナナラックギア 1/4円弧 35T (24121)',
      category: 'gear',
      lengthStuds: 5,
      connectors: [
        pinHole('hole_0', '端ピン穴 A', [4 * STUD_PITCH, 0, 0]),
        pinHole('hole_1', '端ピン穴 B', [0, 4 * STUD_PITCH, 0]),
        pinHole('hole_mid', '中間ピン穴', [2.8 * STUD_PITCH, 2.8 * STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'banana_gear' },
    },
    {
      id: 'pulley_wedge_24',
      name: 'ウェッジベルトプーリー 24mm (4185)',
      category: 'gear',
      lengthStuds: 3,
      connectors: [
        axleHole('center', '中心アクスル穴', [0, 0, 0]),
        pinHole('pin_0', '周囲穴 #1', [STUD_PITCH, 0, 0]),
        pinHole('pin_1', '周囲穴 #2', [-STUD_PITCH, 0, 0]),
      ],
      geometrySpec: { kind: 'pulley' },
    },
    {
      id: 'sprocket_wheel',
      name: 'チェーンスプロケット 6歯 (57519)',
      category: 'gear',
      lengthStuds: 3,
      connectors: [axleHole('center', '中心アクスル穴', [0, 0, 0])],
      geometrySpec: { kind: 'sprocket' },
    },

    // Mechanisms, suspension, engine, pneumatics, PF & panels
    {
      id: 'universal_joint_4L',
      name: 'ユニバーサルジョイント 4L (9244)',
      category: 'slider',
      lengthStuds: 4,
      connectors: [
        axleHole('axle_a', 'アクスル穴 A', [0, 0, -1.5 * STUD_PITCH]),
        axleHole('axle_b', 'アクスル穴 B', [0, 0, 1.5 * STUD_PITCH]),
      ],
      geometrySpec: { kind: 'universal_joint', lengthStuds: 4 },
    },
    {
      id: 'cv_joint_male',
      name: 'CVジョイント（オス側・92906）',
      category: 'slider',
      lengthStuds: 3,
      connectors: [axleHole('axle_a', 'アクスル穴', [0, 0, -STUD_PITCH])],
      geometrySpec: { kind: 'cv_joint', variant: 'male' },
    },
    {
      id: 'cv_joint_female',
      name: 'CVジョイントハブ（メス側・92907）',
      category: 'slider',
      lengthStuds: 3,
      connectors: [axleHole('axle_a', 'アクスル穴', [0, 0, -STUD_PITCH])],
      geometrySpec: { kind: 'cv_joint', variant: 'female' },
    },
    {
      id: 'shock_absorber_9L',
      name: '大型ショックアブソーバ 9.5L (2909)',
      category: 'slider',
      lengthStuds: 9,
      connectors: [
        pinHole('hole_a', 'マウント穴 A', [-4 * STUD_PITCH, 0, 0]),
        pinHole('hole_b', 'マウント穴 B', [4 * STUD_PITCH, 0, 0]),
      ],
      geometrySpec: { kind: 'shock_absorber', lengthStuds: 9 },
    },
    {
      id: 'linear_actuator_large',
      name: '大型リニアアクチュエータ (61927)',
      category: 'slider',
      lengthStuds: 11,
      connectors: [
        pinHole('mount_base', '基部ピン穴', [-5 * STUD_PITCH, 0, 0]),
        axleHole('drive_axle', '駆動アクスル穴', [-3.5 * STUD_PITCH, 0, 0], [1, 0, 0], [0, 1, 0]),
        pinHole('mount_tip', '先端ピン穴', [5 * STUD_PITCH, 0, 0]),
      ],
      geometrySpec: { kind: 'linear_actuator', lengthStuds: 11 },
    },
    {
      id: 'pneumatic_cylinder_2x11',
      name: 'ニューマティックシリンダー 2×11 (19467)',
      category: 'slider',
      lengthStuds: 11,
      connectors: [
        pinHole('mount_base', '基部マウント穴', [-5 * STUD_PITCH, 0, 0]),
        pinHole('mount_tip', 'ロッド先端穴', [5 * STUD_PITCH, 0, 0]),
      ],
      geometrySpec: { kind: 'pneumatic', variant: 'cylinder' },
    },
    {
      id: 'pneumatic_pump_6L',
      name: 'ニューマティックポンプ 6L (19475)',
      category: 'slider',
      lengthStuds: 6,
      connectors: [
        pinHole('mount_base', '基部マウント穴', [-2.5 * STUD_PITCH, 0, 0]),
        pinHole('mount_tip', 'ポンプ先端穴', [2.5 * STUD_PITCH, 0, 0]),
      ],
      geometrySpec: { kind: 'pneumatic', variant: 'pump' },
    },
    {
      id: 'pneumatic_switch',
      name: 'ニューマティック切替バルブ (4694b)',
      category: 'slider',
      lengthStuds: 3,
      connectors: [
        pinHole('mount_0', '固定穴 #1', [-STUD_PITCH, 0, 0]),
        pinHole('mount_1', '固定穴 #2', [STUD_PITCH, 0, 0]),
        axleHole('lever_axle', '切替レバー軸', [0, 1.2 * STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'pneumatic', variant: 'switch' },
    },
    {
      id: 'engine_cylinder',
      name: 'エンジンシリンダーブロック (2850)',
      category: 'slider',
      lengthStuds: 2,
      connectors: [
        pinHole('mount_l', '側面マウント左', [-STUD_PITCH, 0, 0]),
        pinHole('mount_r', '側面マウント右', [STUD_PITCH, 0, 0]),
      ],
      geometrySpec: { kind: 'engine_part', variant: 'cylinder' },
    },
    {
      id: 'engine_piston',
      name: 'エンジンピストン (2851)',
      category: 'slider',
      lengthStuds: 1,
      connectors: [pinHole('wrist_pin', 'ピストンピン穴', [0, -0.4 * STUD_PITCH, 0])],
      geometrySpec: { kind: 'engine_part', variant: 'piston' },
    },
    {
      id: 'engine_conrod',
      name: 'エンジンコンロッド 3L (2852)',
      category: 'slider',
      lengthStuds: 3,
      connectors: [
        pinHole('hole_small', 'ピストン側小端穴', [0, STUD_PITCH, 0]),
        pinHole('hole_big', 'クランク側大端穴', [0, -STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'engine_part', variant: 'conrod' },
    },
    {
      id: 'engine_crankshaft',
      name: 'エンジンクランクシャフト (2853)',
      category: 'slider',
      lengthStuds: 2,
      connectors: [
        axleHole('main_journal', '主軸アクスル穴', [0, 0, 0]),
        pinMale('crank_pin', 'クランクピン', [0, STUD_PITCH * 0.7, 0]),
      ],
      geometrySpec: { kind: 'engine_part', variant: 'crankshaft' },
    },
    {
      id: 'steering_link_9L',
      name: 'ステアリングリンク 9L (2739a)',
      category: 'slider',
      lengthStuds: 9,
      connectors: [
        pinHole('hole_left', '左端穴', [-4 * STUD_PITCH, 0, 0]),
        pinHole('hole_right', '右端穴', [4 * STUD_PITCH, 0, 0]),
      ],
      geometrySpec: { kind: 'steering_link' },
    },
    {
      id: 'steering_portal_hub',
      name: 'ステアリングハブ＆ナックル (92908)',
      category: 'slider',
      lengthStuds: 3,
      connectors: [
        axleHole('wheel_axle', 'ホイール軸穴', [0, 0, 0]),
        pinHole('kingpin_top', '上キングピン穴', [0, STUD_PITCH, 0], [0, 1, 0], [0, 0, 1]),
        pinHole('kingpin_bot', '下キングピン穴', [0, -STUD_PITCH, 0], [0, 1, 0], [0, 0, 1]),
        pinHole('tie_rod', 'タイロッド穴', [STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
      ],
      geometrySpec: { kind: 'suspension_arm', variant: 'hub' },
    },
    {
      id: 'suspension_arm_6L',
      name: 'サスペンションウィッシュボーンアーム 6L (32294)',
      category: 'slider',
      lengthStuds: 6,
      connectors: [
        pinHole('inner_a', '内側ピボット A', [-2.5 * STUD_PITCH, -STUD_PITCH, 0]),
        pinHole('inner_b', '内側ピボット B', [-2.5 * STUD_PITCH, STUD_PITCH, 0]),
        pinHole('outer', '外側ボール/ハブ穴', [2.5 * STUD_PITCH, 0, 0]),
      ],
      geometrySpec: { kind: 'suspension_arm', variant: 'wishbone' },
    },
    {
      id: 'wheel_hub_43',
      name: 'ホイールハブ 43mm (44772)',
      category: 'slider',
      lengthStuds: 5,
      connectors: [
        axleHole('center', '中心アクスル穴', [0, 0, 0]),
        pinHole('pin_0', 'ハブ穴 1', [STUD_PITCH, 0, 0]),
        pinHole('pin_1', 'ハブ穴 2', [-STUD_PITCH, 0, 0]),
        pinHole('pin_2', 'ハブ穴 3', [0, STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'wheel_hub', outerRadiusMm: 21.5 },
    },
    {
      id: 'wheel_hub_56',
      name: '大型レーシングホイール 56mm (15038)',
      category: 'slider',
      lengthStuds: 7,
      connectors: [
        axleHole('center', '中心アクスル穴', [0, 0, 0]),
        pinHole('pin_0', 'ハブ穴 1', [1.5 * STUD_PITCH, 0, 0]),
        pinHole('pin_1', 'ハブ穴 2', [-1.5 * STUD_PITCH, 0, 0]),
        pinHole('pin_2', 'ハブ穴 3', [0, 1.5 * STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'wheel_hub', outerRadiusMm: 28.0 },
    },
    {
      id: 'panel_curved_3x11',
      name: 'カーブパネル 3×11 (62531)',
      category: 'slider',
      lengthStuds: 11,
      connectors: [
        pinHole('hole_0', '左端穴', [-5 * STUD_PITCH, -STUD_PITCH, 0]),
        pinHole('hole_1', '左中穴', [-2 * STUD_PITCH, -STUD_PITCH, 0]),
        pinHole('hole_2', '右中穴', [2 * STUD_PITCH, -STUD_PITCH, 0]),
        pinHole('hole_3', '右端穴', [5 * STUD_PITCH, -STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'curved_panel', widthStuds: 11, heightStuds: 3 },
    },
    {
      id: 'panel_curved_5x11',
      name: 'ワイドカーブパネル 5×11 (11954)',
      category: 'slider',
      lengthStuds: 11,
      connectors: [
        pinHole('hole_0', '左端穴', [-5 * STUD_PITCH, -1.5 * STUD_PITCH, 0]),
        pinHole('hole_1', '中央穴', [0, -1.5 * STUD_PITCH, 0]),
        pinHole('hole_2', '右端穴', [5 * STUD_PITCH, -1.5 * STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'curved_panel', widthStuds: 11, heightStuds: 5 },
    },
    {
      id: 'motor_m_pf',
      name: 'PF Mモーター (8883)',
      category: 'slider',
      lengthStuds: 6,
      connectors: [
        axleHole('output_axle', '出力アクスル穴', [3 * STUD_PITCH, 0, 0], [1, 0, 0], [0, 1, 0]),
        pinHole('mount_0', '前面マウント穴 左', [2.5 * STUD_PITCH, STUD_PITCH, 0]),
        pinHole('mount_1', '前面マウント穴 右', [2.5 * STUD_PITCH, -STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'pf_motor', variant: 'm' },
    },
    {
      id: 'motor_l_pf',
      name: 'PF Lモーター (88003)',
      category: 'slider',
      lengthStuds: 7,
      connectors: [
        axleHole('output_axle', '出力アクスル穴', [3.5 * STUD_PITCH, 0, 0], [1, 0, 0], [0, 1, 0]),
        pinHole('mount_0', 'マウント穴 #1', [3 * STUD_PITCH, STUD_PITCH, 0]),
        pinHole('mount_1', 'マウント穴 #2', [3 * STUD_PITCH, -STUD_PITCH, 0]),
        pinHole('mount_2', '側面マウント穴', [0, -STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'pf_motor', variant: 'l' },
    },
    {
      id: 'motor_xl_pf',
      name: 'PF XLモーター (8882)',
      category: 'slider',
      lengthStuds: 6,
      connectors: [
        axleHole('output_axle', '出力アクスル穴', [3 * STUD_PITCH, 0, 0], [1, 0, 0], [0, 1, 0]),
        pinHole('mount_0', 'マウント穴 #1', [2.5 * STUD_PITCH, 2 * STUD_PITCH, 0]),
        pinHole('mount_1', 'マウント穴 #2', [2.5 * STUD_PITCH, -2 * STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'pf_motor', variant: 'xl' },
    },
    {
      id: 'battery_box_4x8',
      name: 'PF バッテリーボックス 4×8 (8881)',
      category: 'slider',
      lengthStuds: 8,
      connectors: [
        pinHole('mount_0', '左下マウント穴', [-3 * STUD_PITCH, -1.5 * STUD_PITCH, 0]),
        pinHole('mount_1', '右下マウント穴', [3 * STUD_PITCH, -1.5 * STUD_PITCH, 0]),
        pinHole('mount_2', '左上マウント穴', [-3 * STUD_PITCH, 1.5 * STUD_PITCH, 0]),
        pinHole('mount_3', '右上マウント穴', [3 * STUD_PITCH, 1.5 * STUD_PITCH, 0]),
      ],
      geometrySpec: { kind: 'battery_box' },
    },
  ];
}

export const PARAMETRIC_PART_SPECS: ParametricPartSpec[] = [
  // Thick straight beams (2L..15L) + axle-ended & flip-flop beams
  ...[2, 3, 4, 5, 6, 7, 8, 9, 11, 13, 15].map(
    (lengthStuds): ParametricPartSpec => ({ kind: 'straight_beam', lengthStuds }),
  ),
  {
    kind: 'straight_beam',
    id: 'beam_2L_axle_pin',
    name: '厚型ビーム 2L (片側アクスル穴・60483)',
    lengthStuds: 2,
    axleHoleIndices: [0],
  },
  {
    kind: 'straight_beam',
    id: 'beam_1x2_double_axle',
    name: 'ダブルアクスルビーム 2L',
    lengthStuds: 2,
    axleHoleIndices: [0, 1],
  },
  {
    kind: 'straight_beam',
    id: 'beam_3L_axle_ends',
    name: '両端アクスル穴ビーム 3L',
    lengthStuds: 3,
    axleHoleIndices: [0, 2],
  },
  ...[3, 5, 7, 9, 11, 15].map(
    (lengthStuds): ParametricPartSpec => ({ kind: 'straight_beam', lengthStuds, flipFlop: true }),
  ),

  // Thin straight beams (2L..9L) with authentic axle holes at ends
  ...[2, 3, 4, 5, 6, 7, 9].map(
    (lengthStuds): ParametricPartSpec => ({
      kind: 'straight_beam',
      lengthStuds,
      thin: true,
      axleHoleIndices: [0, lengthStuds - 1],
    }),
  ),

  // L-beams & bent beams (with authentic axle holes!)
  {
    kind: 'bent_beam',
    id: 'beam_2x3_L',
    name: 'L字ビーム 2×3L (端アクスル穴)',
    armAStuds: 3,
    armBStuds: 2,
    angleDeg: 90,
    axleHoleIndices: [3],
  },
  {
    kind: 'bent_beam',
    id: 'beam_2x4_L',
    name: 'L字ビーム 2×4L (端アクスル穴)',
    armAStuds: 4,
    armBStuds: 2,
    angleDeg: 90,
    axleHoleIndices: [4],
  },
  {
    kind: 'bent_beam',
    id: 'beam_3x5_L',
    name: 'L字ビーム 3×5L',
    armAStuds: 5,
    armBStuds: 3,
    angleDeg: 90,
  },
  {
    kind: 'bent_beam',
    id: 'beam_4x4_L',
    name: 'L字ビーム 4×4L',
    armAStuds: 4,
    armBStuds: 4,
    angleDeg: 90,
  },
  {
    kind: 'bent_beam',
    id: 'beam_3x3_thin_L',
    name: '薄型L字ビーム 3×3L (両端アクスル穴)',
    armAStuds: 3,
    armBStuds: 3,
    angleDeg: 90,
    thin: true,
    axleHoleIndices: [2, 4],
  },
  {
    kind: 'bent_beam',
    id: 'beam_2x4_thin_L',
    name: '薄型L字ビーム 2×4L (両端アクスル穴)',
    armAStuds: 4,
    armBStuds: 2,
    angleDeg: 90,
    thin: true,
    axleHoleIndices: [3, 4],
  },
  {
    kind: 'bent_beam',
    id: 'beam_3x5_thin_L',
    name: '薄型L字ビーム 3×5L (端アクスル穴)',
    armAStuds: 5,
    armBStuds: 3,
    angleDeg: 90,
    thin: true,
    axleHoleIndices: [4, 6],
  },
  {
    kind: 'bent_beam',
    id: 'beam_3x7_bent',
    name: 'ベントビーム 3×7L (53°・両端アクスル)',
    armAStuds: 3,
    armBStuds: 5,
    angleDeg: 53.13,
    axleHoleIndices: [0, 6],
  },
  {
    kind: 'bent_beam',
    id: 'beam_4x6_bent',
    name: 'ベントビーム 4×6L (53°・両端アクスル)',
    armAStuds: 4,
    armBStuds: 3,
    angleDeg: 53.13,
    axleHoleIndices: [0, 5],
  },
  {
    kind: 'bent_beam',
    id: 'beam_4x4_bent',
    name: 'ベントビーム 4×4 (32348・53°)',
    armAStuds: 4,
    armBStuds: 4,
    angleDeg: 53.13,
    axleHoleIndices: [0, 6],
  },
  {
    kind: 'bent_beam',
    id: 'beam_3x5_bent_45',
    name: 'ベントビーム 3×5 (45°)',
    armAStuds: 3,
    armBStuds: 3,
    angleDeg: 45,
    axleHoleIndices: [0, 4],
  },

  // Open frames
  { kind: 'open_frame', id: 'frame_5x7', name: 'フレーム 5×7', cols: 7, rows: 5 },
  { kind: 'open_frame', id: 'frame_5x11', name: 'フレーム 5×11', cols: 11, rows: 5 },
  { kind: 'open_frame', id: 'frame_7x11', name: '大型フレーム 7×11 (39794)', cols: 11, rows: 7 },
  { kind: 'open_frame', id: 'frame_11x15', name: '大型フレーム 11×15 (39790)', cols: 15, rows: 11 },

  // Holed bricks & plates (Technic Bricks & Holed Plates)
  { kind: 'holed_brick', id: 'brick_1x1_hole', name: '穴あきブロック 1×1 (6541)', lengthStuds: 1 },
  ...[2, 4, 6, 8, 10, 12, 14, 16].map(
    (lengthStuds): ParametricPartSpec => ({ kind: 'holed_brick', lengthStuds }),
  ),
  {
    kind: 'holed_brick',
    id: 'brick_1x2_2holes',
    name: '穴あきブロック 1×2 (2穴・32000)',
    lengthStuds: 2,
    holeLayout: 'on_studs',
  },
  {
    kind: 'holed_brick',
    id: 'brick_1x2_axle',
    name: 'アクスル穴付ブロック 1×2 (32064)',
    lengthStuds: 2,
    holeLayout: 'center_axle',
  },
  {
    kind: 'holed_brick',
    id: 'brick_1x2_pin',
    name: 'ピン付ブロック 1×2 (2458)',
    lengthStuds: 2,
    holeLayout: 'side_pin',
  },
  {
    kind: 'holed_brick',
    id: 'brick_2x2_hole',
    name: '穴あきブロック 2×2',
    widthStuds: 2,
    lengthStuds: 2,
  },
  {
    kind: 'holed_brick',
    id: 'brick_4x6_open',
    name: 'オープンセンターブロック 4×6 (32531)',
    widthStuds: 4,
    lengthStuds: 6,
    holeLayout: 'open_frame',
  },
  {
    kind: 'holed_brick',
    id: 'brick_6x8_open',
    name: 'オープンセンターブロック 6×8 (32532)',
    widthStuds: 6,
    lengthStuds: 8,
    holeLayout: 'open_frame',
  },
  { kind: 'holed_plate', id: 'plate_2x2_hole', name: '穴あきプレート 2×2 (2444)', widthStuds: 2, lengthStuds: 2 },
  { kind: 'holed_plate', id: 'plate_2x4_holes', name: '穴あきプレート 2×4 (3709)', widthStuds: 2, lengthStuds: 4 },
  { kind: 'holed_plate', id: 'plate_2x6_holes', name: '穴あきプレート 2×6 (32001)', widthStuds: 2, lengthStuds: 6 },
  { kind: 'holed_plate', id: 'plate_2x8_holes', name: '穴あきプレート 2×8 (3738)', widthStuds: 2, lengthStuds: 8 },
  { kind: 'holed_plate', id: 'plate_1x5_axle_ends', name: '両端アクスル穴プレート 1×5 (32124)', widthStuds: 1, lengthStuds: 5, axleEndHoles: true },

  // Pins, bushes & spacers
  { kind: 'pin', id: 'pin_2L', name: 'コネクタピン 2L', lengthStuds: 2, variant: 'standard', friction: true },
  { kind: 'pin', id: 'pin_2L_smooth', name: '低摩擦ピン 2L', lengthStuds: 2, variant: 'standard', friction: false },
  { kind: 'pin', id: 'pin_3L', name: 'コネクタピン 3L', lengthStuds: 3, variant: 'standard', hasStop: false },
  { kind: 'pin', id: 'pin_3L_smooth', name: '低摩擦ピン 3L (32556)', lengthStuds: 3, variant: 'standard', friction: false },
  { kind: 'pin', id: 'pin_3L_stop', name: 'ストップ付ピン 3L', lengthStuds: 3, variant: 'standard', hasStop: true },
  { kind: 'pin', id: 'pin_3L_bush', name: 'ブッシュ付ピン 3L', lengthStuds: 3, variant: 'long_bush', hasStop: true },
  { kind: 'pin', id: 'pin_half', name: 'ハーフピン 1.5L', lengthStuds: 1.5, variant: 'half' },
  { kind: 'pin', id: 'pin_half_smooth', name: '低摩擦ハーフピン (4274)', lengthStuds: 1.5, variant: 'half', friction: false },
  { kind: 'pin', id: 'pin_with_axle', name: 'アクスルピン 2L', lengthStuds: 2, variant: 'axle_pin' },
  { kind: 'pin', id: 'pin_2L_axle_smooth', name: '低摩擦アクスルピン 2L (3749)', lengthStuds: 2, variant: 'axle_pin', friction: false },
  { kind: 'pin', id: 'pin_3L_axle_1L', name: 'ロングピン2L+アクスル1L (11214)', lengthStuds: 3, variant: 'axle_pin_3L_1a' },
  { kind: 'pin', id: 'pin_3L_axle_2L', name: 'ピン1L+ロングアクスル2L (18651)', lengthStuds: 3, variant: 'axle_pin_3L_2a' },
  { kind: 'pin', id: 'pin_bar_holder', name: 'バー穴付ピン (15100)', lengthStuds: 1.5, variant: 'pin_bar_holder' },
  { kind: 'pin', id: 'pin_towball', name: 'ボールジョイントピン', lengthStuds: 2, variant: 'towball' },
  { kind: 'pin', id: 'pin_towball_axle', name: 'ボール付アクスル (2736)', lengthStuds: 2, variant: 'towball_axle' },
  { kind: 'bush', id: 'bush_1L', name: 'ブッシュ 1L', lengthStuds: 1, outerDiameterStuds: 0.9, holeType: 'AXLE_HOLE' },
  { kind: 'bush', id: 'bush_half', name: 'ハーフブッシュ 0.5L', lengthStuds: 0.5, outerDiameterStuds: 0.9, holeType: 'AXLE_HOLE' },
  { kind: 'bush', id: 'bush_2L_axle', name: 'ロングブッシュ 2L', lengthStuds: 2, outerDiameterStuds: 0.9, holeType: 'AXLE_HOLE' },
  { kind: 'bush', id: 'spacer_half', name: 'スペーサー 0.5L', lengthStuds: 0.5, outerDiameterStuds: 0.9, holeType: 'PIN_HOLE', isSpacer: true },
  { kind: 'bush', id: 'spacer_1L', name: 'スペーサー 1L', lengthStuds: 1, outerDiameterStuds: 0.9, holeType: 'PIN_HOLE', isSpacer: true },
  { kind: 'bush', id: 'spacer_2L', name: 'スペーサー 2L', lengthStuds: 2, outerDiameterStuds: 0.9, holeType: 'PIN_HOLE', isSpacer: true },

  // Axles
  ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 16].map(
    (lengthStuds): ParametricPartSpec => ({ kind: 'axle', lengthStuds }),
  ),
  ...[3, 4, 5, 5.5, 8].map(
    (lengthStuds): ParametricPartSpec => ({
      kind: 'axle',
      lengthStuds,
      id: lengthStuds === 5.5 ? 'axle_5_5L_stop' : `axle_${lengthStuds}L_stop`,
      name: `ストップ付アクスル ${lengthStuds}L`,
      hasStop: true,
    }),
  ),
  { kind: 'axle', lengthStuds: 3, hasStudEnd: true },
  { kind: 'axle', lengthStuds: 4, centerStop: true },

  // Spur, bevel, double-bevel, crown & clutch gears
  ...[8, 12, 16, 20, 24, 28, 36, 40].map(
    (teeth): ParametricPartSpec => ({ kind: 'gear', teeth }),
  ),
  ...[12, 20, 36].map(
    (teeth): ParametricPartSpec => ({ kind: 'gear', teeth, bevel: true }),
  ),
  ...[12, 20, 36].map(
    (teeth): ParametricPartSpec => ({ kind: 'gear', teeth, doubleBevel: true }),
  ),
  { kind: 'gear', teeth: 24, crown: true },
  ...[16, 20, 24].map(
    (teeth): ParametricPartSpec => ({ kind: 'gear', teeth, clutch: true }),
  ),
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
  createGearRackDefinition(7),
  createGearRackDefinition(10),
  createGearRackDefinition(13),
  createGearRackDefinition(14),
  createKnobWheelDefinition(),
  createTurntableDefinition(),
  createSliderRailDefinition(7),
  createSliderRailDefinition(11),
  createSliderRailDefinition(15),
  createPistonBlockDefinition(),
  createUniversalJointDefinition(),
  createShockAbsorberDefinition(),
  createLinearActuatorDefinition(),
  createCrankCamDefinition(),
  createSteeringLinkDefinition(),
  createPanelDefinition(3, 2),
  createPanelDefinition(5, 2),
  createPanelDefinition(5, 3),
  createPanelDefinition(7, 3),
  createPanelDefinition(11, 3),
  createPanelDefinition(11, 5),
  createWheelHubDefinition(),
  ...createRareTechnicCustomDefinitions(),
];

export const PARTS_LIST: PartDefinition[] = [
  ...createPartsFromSpecs(PARAMETRIC_PART_SPECS),
  ...CUSTOM_PART_DEFINITIONS.map(ensurePartJointOriginMatrices),
].map(assignAuthenticColors);

export const PARTS_CATALOG: Record<string, PartDefinition> = Object.fromEntries(
  PARTS_LIST.map((part) => [part.id, part]),
);
