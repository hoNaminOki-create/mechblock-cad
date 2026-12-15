import type { ConnectorDef, PartDefinition } from '../types/cad';

export const STUD_PITCH = 8.0;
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

// ---------- Beams ----------

function createBeamDefinition(lengthStuds: number, thin = false): PartDefinition {
  const connectors: ConnectorDef[] = [];
  const halfSpan = (lengthStuds - 1) / 2;

  for (let i = 0; i < lengthStuds; i++) {
    const x = (i - halfSpan) * STUD_PITCH;
    connectors.push({
      id: `hole_${i}`,
      label: `穴 #${i + 1}`,
      type: 'PIN_HOLE',
      localPosition: [x, 0, 0],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
    });
  }

  return {
    id: thin ? `beam_${lengthStuds}L_thin` : `beam_${lengthStuds}L`,
    name: thin ? `薄型ビーム ${lengthStuds}L` : `ビーム ${lengthStuds}L`,
    category: 'beam',
    lengthStuds,
    connectors,
    geometrySpec: { kind: 'straight_beam', thin },
  };
}

function createBentBeamDefinition(
  id: string,
  name: string,
  armAStuds: number,
  armBStuds: number,
  angleDeg: number,
  thin = false,
): PartDefinition {
  const connectors: ConnectorDef[] = [];
  // Corner/bend at [0, 0, 0], armA extends along -X (when angle != 90) or +X (when 90)
  const rad = (angleDeg * Math.PI) / 180;
  let idx = 0;

  if (Math.abs(angleDeg - 90) < 0.01) {
    // Classic L-beam: [0,0] corner, armA along +X, armB along +Y
    for (let i = 0; i < armAStuds; i++) {
      connectors.push({
        id: `hole_${idx++}`,
        label: i === 0 ? 'コーナー穴 #1' : `横穴 #${idx}`,
        type: 'PIN_HOLE',
        localPosition: [i * STUD_PITCH, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      });
    }
    for (let j = 1; j < armBStuds; j++) {
      connectors.push({
        id: `hole_${idx++}`,
        label: `縦穴 #${idx}`,
        type: 'PIN_HOLE',
        localPosition: [0, j * STUD_PITCH, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      });
    }
  } else {
    // Bent liftarm: armA goes along -X from 0, armB goes along angleDeg from +X
    for (let i = armAStuds - 1; i >= 0; i--) {
      connectors.push({
        id: `hole_${idx++}`,
        label: i === 0 ? 'ベント中央穴' : `左腕穴 #${idx}`,
        type: 'PIN_HOLE',
        localPosition: [-i * STUD_PITCH, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      });
    }
    const dirX = Math.cos(rad);
    const dirY = Math.sin(rad);
    for (let j = 1; j < armBStuds; j++) {
      connectors.push({
        id: `hole_${idx++}`,
        label: `右腕穴 #${idx}`,
        type: 'PIN_HOLE',
        localPosition: [j * STUD_PITCH * dirX, j * STUD_PITCH * dirY, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      });
    }
  }

  return {
    id,
    name,
    category: 'beam',
    lengthStuds: armAStuds + armBStuds - 1,
    connectors,
    geometrySpec: {
      kind: 'bent_beam',
      armAStuds,
      armBStuds,
      angleDeg,
      thin,
    },
  };
}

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

// ---------- Frames & Holed Bricks ----------

function createOpenFrameDefinition(
  id: string,
  name: string,
  cols: number,
  rows: number,
): PartDefinition {
  const connectors: ConnectorDef[] = [];
  const halfX = (cols - 1) / 2;
  const halfY = (rows - 1) / 2;
  let idx = 0;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const isEdge = r === 0 || r === rows - 1 || c === 0 || c === cols - 1;
      if (!isEdge) continue;
      connectors.push({
        id: `hole_${idx++}`,
        label: `枠穴 (${c + 1},${r + 1})`,
        type: 'PIN_HOLE',
        localPosition: [(c - halfX) * STUD_PITCH, (r - halfY) * STUD_PITCH, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      });
    }
  }

  return {
    id,
    name,
    category: 'frame',
    lengthStuds: Math.max(cols, rows),
    connectors,
    geometrySpec: { kind: 'open_frame', cols, rows },
  };
}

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

function createHoledBrickDefinition(lengthStuds: number): PartDefinition {
  const connectors: ConnectorDef[] = [];
  const halfSpan = (lengthStuds - 1) / 2;
  const holeCount = Math.max(1, lengthStuds - 1);
  const holeOffset = (holeCount - 1) / 2;

  for (let i = 0; i < holeCount; i++) {
    connectors.push({
      id: `hole_${i}`,
      label: `側面穴 #${i + 1}`,
      type: 'PIN_HOLE',
      localPosition: [(i - holeOffset) * STUD_PITCH, 0, 0],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
    });
  }
  for (let s = 0; s < lengthStuds; s++) {
    connectors.push({
      id: `stud_${s}`,
      label: `ポッチ #${s + 1}`,
      type: 'STUD',
      localPosition: [(s - halfSpan) * STUD_PITCH, 4.8, 0],
      localDirection: [0, 1, 0],
      localUp: [0, 0, 1],
    });
  }

  return {
    id: lengthStuds === 2 ? 'brick_1x2_hole' : `brick_1x${lengthStuds}_holes`,
    name: `穴あきブロック 1×${lengthStuds}`,
    category: 'frame',
    lengthStuds,
    connectors,
    geometrySpec: { kind: 'holed_brick' },
  };
}

// ---------- Pins & Bushes ----------

function createPin2LDefinition(): PartDefinition {
  return {
    id: 'pin_2L',
    name: 'コネクタピン 2L',
    category: 'pin',
    lengthStuds: 2,
    connectors: [
      {
        id: 'pin_a',
        label: 'ピン側 A',
        type: 'PIN',
        localPosition: [0, 0, -STUD_PITCH / 2],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
        length: STUD_PITCH,
      },
      {
        id: 'pin_b',
        label: 'ピン側 B',
        type: 'PIN',
        localPosition: [0, 0, STUD_PITCH / 2],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
        length: STUD_PITCH,
      },
    ],
    geometrySpec: { kind: 'pin_standard' },
  };
}

function createPin3LDefinition(withStop = false): PartDefinition {
  return {
    id: withStop ? 'pin_3L_stop' : 'pin_3L',
    name: withStop ? 'ストップ付ピン 3L' : 'コネクタピン 3L',
    category: 'pin',
    lengthStuds: 3,
    connectors: [
      {
        id: 'pin_a',
        label: 'ピン側 A (-8mm)',
        type: 'PIN',
        localPosition: [0, 0, -STUD_PITCH],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
        length: STUD_PITCH,
      },
      {
        id: 'pin_mid',
        label: 'ピン中央 (0mm)',
        type: 'PIN',
        localPosition: [0, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
        length: STUD_PITCH,
      },
      {
        id: 'pin_b',
        label: 'ピン側 B (+8mm)',
        type: 'PIN',
        localPosition: [0, 0, STUD_PITCH],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
        length: STUD_PITCH,
      },
    ],
    geometrySpec: { kind: 'pin_standard', hasStop: withStop },
  };
}

function createPinHalfDefinition(): PartDefinition {
  return {
    id: 'pin_half',
    name: 'ハーフピン 1.5L',
    category: 'pin',
    lengthStuds: 1.5,
    connectors: [
      {
        id: 'pin_a',
        label: 'ピン側',
        type: 'PIN',
        localPosition: [0, 0, -2.0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
        length: 8.0,
      },
      {
        id: 'stud_b',
        label: 'ポッチ側',
        type: 'STUD',
        localPosition: [0, 0, 3.0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
    ],
    geometrySpec: { kind: 'pin_half' },
  };
}

function createPinWithAxleDefinition(): PartDefinition {
  return {
    id: 'pin_with_axle',
    name: 'アクスルピン 2L',
    category: 'pin',
    lengthStuds: 2,
    connectors: [
      {
        id: 'pin_a',
        label: 'ピン側 (-4mm)',
        type: 'PIN',
        localPosition: [0, 0, -STUD_PITCH / 2],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
        length: STUD_PITCH,
      },
      {
        id: 'axle_b',
        label: 'アクスル側 (+4mm)',
        type: 'AXLE',
        localPosition: [0, 0, STUD_PITCH / 2],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
        length: STUD_PITCH,
      },
    ],
    geometrySpec: { kind: 'pin_with_axle' },
  };
}

function createPinTowballDefinition(): PartDefinition {
  return {
    id: 'pin_towball',
    name: 'ボールジョイントピン',
    category: 'pin',
    lengthStuds: 2,
    connectors: [
      {
        id: 'pin_a',
        label: 'ピン側 (-4mm)',
        type: 'PIN',
        localPosition: [0, 0, -STUD_PITCH / 2],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
      {
        id: 'ball_b',
        label: 'ボール先端 (+5mm)',
        type: 'PIN',
        localPosition: [0, 0, 5.0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      },
    ],
    geometrySpec: { kind: 'pin_towball' },
  };
}

function createBushDefinition(half = false): PartDefinition {
  return {
    id: half ? 'bush_half' : 'bush_1L',
    name: half ? 'ハーフブッシュ 0.5L' : 'ブッシュ 1L',
    category: 'pin',
    lengthStuds: half ? 0.5 : 1,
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
    geometrySpec: { kind: 'bush', thin: half },
  };
}

// ---------- Axles ----------

function createAxleDefinition(lengthStuds: number, hasStop = false): PartDefinition {
  const connectors: ConnectorDef[] = [];
  const halfSpan = (lengthStuds - 1) / 2;

  for (let i = 0; i < lengthStuds; i++) {
    const z = (i - halfSpan) * STUD_PITCH;
    connectors.push({
      id: `axle_${i}`,
      label: `軸ポイント #${i + 1}`,
      type: 'AXLE',
      localPosition: [0, 0, z],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
      length: lengthStuds * STUD_PITCH,
    });
  }

  return {
    id: hasStop ? `axle_${lengthStuds}L_stop` : `axle_${lengthStuds}L`,
    name: hasStop ? `ストップ付アクスル ${lengthStuds}L` : `アクスル ${lengthStuds}L`,
    category: 'axle',
    lengthStuds,
    connectors,
    geometrySpec: { kind: 'axle', hasStop },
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

// ---------- Gears & Transmission ----------

function createGearDefinition(teeth: number, clutch = false): PartDefinition {
  const pitchRadius = teeth / 2;
  const connectors: ConnectorDef[] = [
    {
      id: 'center',
      label: clutch ? 'クラッチ丸穴' : '中心アクスル穴',
      type: clutch ? 'PIN_HOLE' : 'AXLE_HOLE',
      localPosition: [0, 0, 0],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
    },
    {
      id: 'teeth',
      label: `歯車 (${teeth}T)`,
      type: 'GEAR',
      localPosition: [0, 0, 0],
      localDirection: [0, 0, 1],
      localUp: [0, 1, 0],
      gearParams: {
        teeth,
        pitchRadius,
        module: 1.0,
      },
    },
  ];

  if (teeth >= 24) {
    const radialOffsets: [number, number, string][] = [
      [STUD_PITCH, 0, '右穴 (r=8mm)'],
      [0, STUD_PITCH, '上穴 (r=8mm)'],
      [-STUD_PITCH, 0, '左穴 (r=8mm)'],
      [0, -STUD_PITCH, '下穴 (r=8mm)'],
    ];
    radialOffsets.forEach(([x, y, label], idx) => {
      connectors.push({
        id: `radial_${idx}`,
        label,
        type: 'PIN_HOLE',
        localPosition: [x, y, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
      });
    });
  }

  return {
    id: clutch ? `gear_clutch_${teeth}T` : `gear_${teeth}T`,
    name: clutch ? `クラッチギア ${teeth}T` : `ギア ${teeth}T`,
    category: 'gear',
    lengthStuds: Math.max(1, Math.round(teeth / 8)),
    connectors,
    geometrySpec: { kind: 'spur_gear', teeth },
  };
}

function createBevelGearDefinition(teeth: number): PartDefinition {
  const pitchRadius = teeth / 2;
  return {
    id: `bevel_${teeth}T`,
    name: `かさ歯車 ${teeth}T`,
    category: 'gear',
    lengthStuds: Math.max(1, Math.round(teeth / 8)),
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
        label: `かさ歯車 (${teeth}T)`,
        type: 'GEAR',
        localPosition: [0, 0, 0],
        localDirection: [0, 0, 1],
        localUp: [0, 1, 0],
        gearParams: { teeth, pitchRadius, module: 1.0 },
      },
    ],
    geometrySpec: { kind: 'bevel_gear', teeth },
  };
}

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

export const PARTS_LIST: PartDefinition[] = [
  // Beams (Thick, Thin, Angled/L/T/Triangle)
  createBeamDefinition(2),
  createBeamDefinition(3),
  createBeamDefinition(4),
  createBeamDefinition(5),
  createBeamDefinition(6),
  createBeamDefinition(7),
  createBeamDefinition(9),
  createBeamDefinition(11),
  createBeamDefinition(13),
  createBeamDefinition(15),
  createBeamDefinition(2, true),
  createBeamDefinition(3, true),
  createBeamDefinition(4, true),
  createBeamDefinition(5, true),
  createBeamDefinition(6, true),
  createBeamDefinition(7, true),
  createBentBeamDefinition('beam_2x4_L', 'L字ビーム 2×4L', 4, 2, 90),
  createBentBeamDefinition('beam_3x5_L', 'L字ビーム 3×5L', 5, 3, 90),
  createBentBeamDefinition('beam_3x3_thin_L', '薄型L字ビーム 3×3L', 3, 3, 90, true),
  createBentBeamDefinition('beam_3x7_bent', 'ベントビーム 3×7L (53°)', 3, 5, 53.13),
  createBentBeamDefinition('beam_4x6_bent', 'ベントビーム 4×6L (53°)', 4, 3, 53.13),
  createTBeam3x3Definition(),
  createTriangleLiftarmDefinition(),

  // Frames & Holed Bricks
  createOpenFrameDefinition('frame_5x7', 'フレーム 5×7', 7, 5),
  createOpenFrameDefinition('frame_5x11', 'フレーム 5×11', 11, 5),
  createHFrame3x5Definition(),
  createHoledBrickDefinition(2),
  createHoledBrickDefinition(4),
  createHoledBrickDefinition(6),
  createHoledBrickDefinition(8),

  // Pins & Bushes
  createPin2LDefinition(),
  createPin3LDefinition(false),
  createPin3LDefinition(true),
  createPinHalfDefinition(),
  createPinWithAxleDefinition(),
  createPinTowballDefinition(),
  createBushDefinition(false),
  createBushDefinition(true),

  // Axles
  createAxleDefinition(2),
  createAxleDefinition(3),
  createAxleDefinition(4),
  createAxleDefinition(5),
  createAxleDefinition(6),
  createAxleDefinition(7),
  createAxleDefinition(8),
  createAxleDefinition(10),
  createAxleDefinition(12),
  createAxleDefinition(3, true),
  createAxleDefinition(4, true),

  // Connectors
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

  // Gears & Transmission
  createGearDefinition(8),
  createGearDefinition(12),
  createGearDefinition(16),
  createGearDefinition(20),
  createGearDefinition(24),
  createGearDefinition(36),
  createGearDefinition(40),
  createBevelGearDefinition(12),
  createBevelGearDefinition(20),
  createBevelGearDefinition(36),
  createGearDefinition(16, true),
  createWormGearDefinition(),
  createGearRackDefinition(4),
  createGearRackDefinition(10),
  createKnobWheelDefinition(),
  createTurntableDefinition(),

  // Mechanisms, Sliders & Panels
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

export const PARTS_CATALOG: Record<string, PartDefinition> = Object.fromEntries(
  PARTS_LIST.map((part) => [part.id, part]),
);
