import type { PartDefinition } from '../../types/cad';
import { axleHole, pinHole, pinMale } from '../partFactory';

const STUD_PITCH = 8.0;
const SUB_CONN = 'コネクター（アクスル・アングル・垂直）';

function unitVec(x: number, y: number, z: number): [number, number, number] {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

function makeAxleJoiner(
  id: string,
  name: string,
  lengthStuds: number,
  catalogNumber: number,
  options?: { midPinHole?: boolean; grooved?: boolean },
): PartDefinition {
  const half = ((lengthStuds - 1) * STUD_PITCH) / 2;
  const connectors = [
    axleHole('axle_hole_a', 'アクスル穴 A', [0, 0, -half]),
    axleHole('axle_hole_b', 'アクスル穴 B', [0, 0, half]),
  ];
  if (options?.midPinHole) {
    connectors.push(pinHole('pin_hole_mid', '中央ピン穴', [0, 0, 0], [0, 1, 0], [0, 0, 1]));
  }
  return {
    id,
    name,
    category: 'connector',
    lengthStuds,
    catalogNumber,
    subcategory: SUB_CONN,
    connectors,
    geometrySpec: { kind: 'axle_joiner', grooved: Boolean(options?.grooved) },
  };
}

function makeAngleConnector(
  id: string,
  name: string,
  angleDeg: number,
  catalogNumber: number,
  roundEnds = false,
): PartDefinition {
  const rad = (angleDeg * Math.PI) / 180;
  const dir2 = unitVec(Math.cos(rad), Math.sin(rad), 0);
  const armDist = 9.0;
  const endConn = roundEnds ? pinHole : axleHole;

  return {
    id,
    name,
    category: 'connector',
    lengthStuds: 2,
    catalogNumber,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('center_pin', '中央ピン穴', [0, 0, 0]),
      endConn('axle_1', roundEnds ? '丸穴 1' : 'アクスル口 1', [-armDist, 0, 0], [-1, 0, 0], [0, 0, 1]),
      endConn(
        'axle_2',
        roundEnds ? '丸穴 2' : 'アクスル口 2',
        [armDist * dir2[0], armDist * dir2[1], 0],
        angleDeg === 0 ? [-1, 0, 0] : dir2,
        [0, 0, 1],
      ),
    ],
    geometrySpec: { kind: 'angle_connector', angleDeg, roundHole: roundEnds },
  };
}

export const CONNECTORS_PARTS: PartDefinition[] = [
  // #145 - #149 Axle Joiners
  makeAxleJoiner('conn_axle_2L', 'アクスルコネクター 2L（スムーズ）', 2, 145),
  makeAxleJoiner('conn_axle_2L_grooved', 'アクスルコネクター 2L（溝あり）', 2, 146, { grooved: true }),
  makeAxleJoiner('conn_axle_3L', 'アクスルコネクター 3L（スムーズ）', 3, 147),
  makeAxleJoiner('conn_axle_3L_pin_hole', 'アクスルコネクター 3L（中央ピン穴付き）', 3, 148, { midPinHole: true }),
  makeAxleJoiner('conn_axle_2L_pin_hole', 'アクスルコネクター 2L（中央ピン穴付き）', 2, 149, { midPinHole: true }),

  // #150 - #158 Angle Connectors
  makeAngleConnector('conn_angle_1', 'アングルコネクター #1（0度 / ストレート）', 0, 150),
  makeAngleConnector('conn_angle_2', 'アングルコネクター #2（180度 / ストレート）', 180, 151),
  makeAngleConnector('conn_angle_3', 'アングルコネクター #3（157.5度）', 157.5, 152),
  makeAngleConnector('conn_angle_4', 'アングルコネクター #4（135度）', 135, 153),
  makeAngleConnector('conn_angle_5', 'アングルコネクター #5（112.5度）', 112.5, 154),
  makeAngleConnector('conn_angle_6', 'アングルコネクター #6（90度）', 90, 155),
  makeAngleConnector('conn_angle_round_180', 'アングルコネクター（丸穴・180度）', 180, 156, true),
  makeAngleConnector('conn_angle_round_135', 'アングルコネクター（丸穴・135度）', 135, 157, true),
  makeAngleConnector('conn_angle_round_90', 'アングルコネクター（丸穴・90度）', 90, 158, true),

  // #159 - #160 Multi-way Hubs
  {
    id: 'conn_3way_t',
    name: 'アングルコネクター 3ウェイ（T字）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 159,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_center', '中央ピン穴', [0, 0, 0]),
      axleHole('axle_left', '左アクスル口', [-STUD_PITCH, 0, 0], [-1, 0, 0], [0, 0, 1]),
      axleHole('axle_right', '右アクスル口', [STUD_PITCH, 0, 0], [1, 0, 0], [0, 0, 1]),
      axleHole('axle_down', '下アクスル口', [0, -STUD_PITCH, 0], [0, -1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'multi_hub', variant: 't_bar' },
  },
  {
    id: 'conn_4way_hub',
    name: 'アングルコネクター 4ウェイ（十字）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 160,
    subcategory: SUB_CONN,
    connectors: [
      axleHole('axle_px', '+X アクスル口', [STUD_PITCH, 0, 0], [1, 0, 0], [0, 0, 1]),
      axleHole('axle_nx', '-X アクスル口', [-STUD_PITCH, 0, 0], [-1, 0, 0], [0, 0, 1]),
      axleHole('axle_py', '+Y アクスル口', [0, STUD_PITCH, 0], [0, 1, 0], [0, 0, 1]),
      axleHole('axle_ny', '-Y アクスル口', [0, -STUD_PITCH, 0], [0, -1, 0], [0, 0, 1]),
      pinHole('center_pin', '中心ピン穴', [0, 0, 0]),
    ],
    geometrySpec: { kind: 'multi_hub', variant: '4way' },
  },

  // #161 - #169 Perpendicular Connectors
  {
    id: 'conn_perp_1x1',
    name: 'ペペンディキュラー（垂直）コネクター 1 x 2（ピン穴×1・十字穴×1）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 161,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('pin_hole', 'ピン穴', [0, 0, 0]),
      axleHole('axle_hole', '直交アクスル穴', [STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'perp_1x1' },
  },
  {
    id: 'conn_perp_3L',
    name: 'ペペンディキュラーコネクター 1 x 3（ピン穴×2・十字穴×1）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 162,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_left', '左ピン穴', [-STUD_PITCH, 0, 0]),
      axleHole('axle_mid', '中央直交アクスル穴', [0, 0, 0], [0, 1, 0], [0, 0, 1]),
      pinHole('hole_right', '右ピン穴', [STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
  },
  {
    id: 'conn_perp_3L_2axle',
    name: 'ペペンディキュラーコネクター 3L（ピン穴×2・両端十字穴）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 163,
    subcategory: SUB_CONN,
    connectors: [
      axleHole('axle_l', '左直交アクスル穴', [-STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
      pinHole('hole_mid_a', '中央ピン穴 A', [0, 0, 0]),
      pinHole('hole_mid_b', '中央ピン穴 B', [0, STUD_PITCH, 0]),
      axleHole('axle_r', '右直交アクスル穴', [STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
  },
  {
    id: 'conn_perp_3L_4pin',
    name: 'ペペンディキュラーコネクター 3L（ピン穴×4・両端十字穴）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 164,
    subcategory: SUB_CONN,
    connectors: [
      axleHole('axle_l', '左アクスル穴', [-STUD_PITCH, 0, 0]),
      axleHole('axle_r', '右アクスル穴', [STUD_PITCH, 0, 0]),
      pinHole('hole_mid', '中央ピン穴', [0, 0, 0]),
      pinHole('hole_top', '直交ピン穴 上', [0, STUD_PITCH, 0], [0, 1, 0], [0, 0, 1]),
      pinHole('hole_side_l', '直交ピン穴 左', [-0.5 * STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
      pinHole('hole_side_r', '直交ピン穴 右', [0.5 * STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
  },
  {
    id: 'conn_perp_double_2x2',
    name: 'ペペンディキュラーコネクター ダブル（ピン穴×2・十字穴×2）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 165,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_a', 'ピン穴 A', [-0.5 * STUD_PITCH, 0, 0]),
      pinHole('hole_b', 'ピン穴 B', [0.5 * STUD_PITCH, 0, 0]),
      axleHole('axle_a', '直交アクスル穴 A', [-0.5 * STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
      axleHole('axle_b', '直交アクスル穴 B', [0.5 * STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'cross_block' },
  },
  {
    id: 'conn_perp_double_parallel_3L',
    name: 'ペペンディキュラーコネクター ダブル（3L・平行十字穴×2）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 166,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_mid', '中央ピン穴', [0, 0, 0]),
      axleHole('axle_l', '左直交アクスル穴', [-STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
      axleHole('axle_r', '右直交アクスル穴', [STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
  },
  {
    id: 'conn_perp_bent_L',
    name: 'ペペンディキュラーコネクター ベント（L字・十字穴）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 167,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_corner', 'コーナーピン穴', [0, 0, 0]),
      axleHole('axle_a', 'アクスル口 A', [STUD_PITCH, 0, 0], [1, 0, 0], [0, 0, 1]),
      axleHole('axle_b', '直交アクスル口 B', [0, STUD_PITCH, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'cross_block' },
  },
  {
    id: 'conn_perp_offset_2pin',
    name: 'ペペンディキュラーコネクター（2ピン穴・1十字穴・オフセット）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 168,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_0', 'ピン穴 1', [-STUD_PITCH, 0, 0]),
      pinHole('hole_1', 'ピン穴 2', [0, 0, 0]),
      axleHole('axle_2', 'オフセット十字穴', [STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
  },
  {
    id: 'conn_perp_3pin_1axle',
    name: 'ペペンディキュラーコネクター（3ピン穴・1十字穴）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 169,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_0', 'ピン穴 1', [-STUD_PITCH, 0, 0]),
      pinHole('hole_1', '中央ピン穴', [0, 0, 0]),
      pinHole('hole_2', 'ピン穴 3', [STUD_PITCH, 0, 0]),
      axleHole('axle_perp', '直交十字穴', [0, STUD_PITCH, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
  },

  // #170 - #180 Pin Connectors & Blocks
  {
    id: 'conn_pin_2L_perp',
    name: 'ピンコネクター（2L・丸穴×2・垂直）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 170,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_z', 'Z方向ピン穴', [0, 0, 0]),
      pinHole('hole_y', 'Y方向ピン穴', [STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'cross_block' },
  },
  {
    id: 'conn_pin_3L_perp',
    name: 'ピンコネクター（3L・丸穴×3・垂直）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 171,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_l', '左ピン穴', [-STUD_PITCH, 0, 0]),
      pinHole('hole_mid', '中央直交ピン穴', [0, 0, 0], [0, 1, 0], [0, 0, 1]),
      pinHole('hole_r', '右ピン穴', [STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
  },
  {
    id: 'conn_pin_plate_1x2_1hole',
    name: 'ピンコネクター プレート 1 x 2（丸穴×1・ピン×2）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 172,
    subcategory: SUB_CONN,
    connectors: [
      pinMale('pin_a', 'ピン A', [-0.5 * STUD_PITCH, 0, 0.5 * STUD_PITCH]),
      pinMale('pin_b', 'ピン B', [0.5 * STUD_PITCH, 0, 0.5 * STUD_PITCH]),
      pinHole('hole_0', '側面丸穴', [0, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
  },
  {
    id: 'conn_pin_plate_1x2_2hole',
    name: 'ピンコネクター プレート 1 x 2（丸穴×2・ピン×2）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 173,
    subcategory: SUB_CONN,
    connectors: [
      pinMale('pin_a', 'ピン A', [-0.5 * STUD_PITCH, 0, 0.5 * STUD_PITCH]),
      pinMale('pin_b', 'ピン B', [0.5 * STUD_PITCH, 0, 0.5 * STUD_PITCH]),
      pinHole('hole_0', '直交丸穴 1', [-0.5 * STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
      pinHole('hole_1', '直交丸穴 2', [0.5 * STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
  },
  {
    id: 'conn_block_1x2x1_3dir',
    name: 'ピンコネクター ブロック 1 x 2 x 1（3方向ピン穴）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 174,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_z', 'Z方向ピン穴', [0, 0, 0]),
      pinHole('hole_y', 'Y方向ピン穴', [STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
      pinHole('hole_x', 'X方向ピン穴', [1.5 * STUD_PITCH, 0, 0], [1, 0, 0], [0, 1, 0]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'cross_block' },
  },
  {
    id: 'conn_block_2x2x1_combo',
    name: 'ピンコネクター ブロック 2 x 2 x 1（十字穴・ピン穴複合）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 175,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_0', 'ピン穴 1', [-0.5 * STUD_PITCH, 0, 0]),
      axleHole('axle_1', '十字穴', [0.5 * STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'cross_block' },
  },
  {
    id: 'conn_round_1L',
    name: 'ピンコネクター ラウンド 1L（スペーサー兼用）',
    category: 'connector',
    lengthStuds: 1,
    catalogNumber: 176,
    subcategory: SUB_CONN,
    connectors: [pinHole('center', '中心ピン穴', [0, 0, 0])],
    geometrySpec: { kind: 'bush', holeType: 'PIN_HOLE', isSpacer: true, outerDiameterStuds: 0.9 },
  },
  {
    id: 'conn_round_2L_grooved',
    name: 'ピンコネクター ラウンド 2L（溝あり）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 177,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_a', 'ピン穴 A', [0, 0, -0.5 * STUD_PITCH]),
      pinHole('hole_b', 'ピン穴 B', [0, 0, 0.5 * STUD_PITCH]),
    ],
    geometrySpec: { kind: 'bush', holeType: 'PIN_HOLE', isSpacer: true, outerDiameterStuds: 0.95, grooved: true },
  },
  {
    id: 'conn_round_2L_slotted',
    name: 'ピンコネクター ラウンド 2L（スロット付き）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 178,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_a', 'ピン穴 A', [0, 0, -0.5 * STUD_PITCH]),
      pinHole('hole_b', 'ピン穴 B', [0, 0, 0.5 * STUD_PITCH]),
    ],
    geometrySpec: { kind: 'bush', holeType: 'PIN_HOLE', isSpacer: true, outerDiameterStuds: 0.95 },
  },
  {
    id: 'conn_hub_1x3_3pin_perp',
    name: 'ピンコネクター ハブ 1 x 3（3ピン穴・垂直）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 179,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_0', 'ピン穴 1', [-STUD_PITCH, 0, 0]),
      pinHole('hole_1', '中央垂直ピン穴', [0, 0, 0], [0, 1, 0], [0, 0, 1]),
      pinHole('hole_2', 'ピン穴 3', [STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
  },
  {
    id: 'conn_hub_1x3_2pin_1axle',
    name: 'ピンコネクター ハブ 1 x 3（2ピン穴・1十字穴）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 180,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_0', 'ピン穴 1', [-STUD_PITCH, 0, 0]),
      pinHole('hole_1', 'ピン穴 2', [0, 0, 0]),
      axleHole('axle_2', '直交十字穴', [STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'perp_3L' },
  },

  // #181 - #194 Axle/Pin/Ball/Panel Connectors
  {
    id: 'conn_axle_2x3_L',
    name: '十字軸コネクター 2 x 3（L字・ピン穴付き）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 181,
    subcategory: SUB_CONN,
    connectors: [
      axleHole('axle_0', '十字穴', [-STUD_PITCH, 0, 0]),
      pinHole('hole_1', '角ピン穴', [0, 0, 0]),
      pinHole('hole_2', 'L側ピン穴', [0, STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'bent_beam', armAStuds: 2, armBStuds: 2, angleDeg: 90 },
  },
  {
    id: 'conn_double_pin_3L',
    name: '十字軸コネクター 1 x 3（ピン×2付き）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 182,
    subcategory: SUB_CONN,
    connectors: [
      pinMale('pin_a', 'ピン A', [-STUD_PITCH, 0, STUD_PITCH / 2]),
      axleHole('axle_mid', '中央アクスル穴', [0, 0, 0]),
      pinMale('pin_b', 'ピン B', [STUD_PITCH, 0, STUD_PITCH / 2]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'double_pin_3L' },
  },
  {
    id: 'conn_axle_1x2_2pin_90',
    name: '十字軸コネクター 1 x 2（ピン×2付き・90度）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 183,
    subcategory: SUB_CONN,
    connectors: [
      axleHole('axle_0', 'アクスル穴', [0, 0, 0]),
      pinMale('pin_a', 'ピン A', [STUD_PITCH, 0, 0.5 * STUD_PITCH]),
      pinMale('pin_b', 'ピン B', [STUD_PITCH, 0.5 * STUD_PITCH, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'cross_block' },
  },
  {
    id: 'conn_axle_1x2_2pin_parallel',
    name: '十字軸コネクター 1 x 2（ピン×2付き・平行）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 184,
    subcategory: SUB_CONN,
    connectors: [
      axleHole('axle_0', 'アクスル穴', [-0.5 * STUD_PITCH, 0, 0]),
      pinMale('pin_a', '平行ピン A', [0.5 * STUD_PITCH, 0, 0.5 * STUD_PITCH]),
      pinMale('pin_b', '平行ピン B', [0.5 * STUD_PITCH, 0, -0.5 * STUD_PITCH], [0, 0, -1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'perp_1x1' },
  },
  {
    id: 'conn_ball_socket',
    name: 'ボールソケット付き十字軸コネクター',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 185,
    subcategory: SUB_CONN,
    connectors: [
      axleHole('axle_a', 'アクスル側', [0, 0, -0.5 * STUD_PITCH]),
      pinHole('socket_b', 'ボール受け穴', [0, 0, 0.5 * STUD_PITCH]),
    ],
    geometrySpec: { kind: 'ball_socket' },
  },
  {
    id: 'conn_axle_ball_2L',
    name: 'ボール付き十字軸コネクター（2L）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 186,
    subcategory: SUB_CONN,
    connectors: [
      axleHole('axle_a', 'アクスル穴', [0, 0, -0.5 * STUD_PITCH]),
      pinMale('ball_b', 'ボール先端', [0, 0, 0.65 * STUD_PITCH]),
    ],
    geometrySpec: { kind: 'pin_towball', variant: 'towball_axle' },
  },
  {
    id: 'conn_angle_ball_90',
    name: 'ボール付きアングルコネクター（90度）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 187,
    subcategory: SUB_CONN,
    connectors: [
      axleHole('axle_a', 'アクスル口', [-STUD_PITCH, 0, 0], [-1, 0, 0], [0, 0, 1]),
      pinMale('ball_b', '直交ボール', [0, STUD_PITCH, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'toggle_joint' },
  },
  {
    id: 'conn_pin_ball_socket',
    name: 'ボールソケット付きピンコネクター',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 188,
    subcategory: SUB_CONN,
    connectors: [
      pinMale('pin_a', 'ピン側', [0, 0, -0.5 * STUD_PITCH], [0, 0, -1]),
      pinHole('socket_b', 'ボール受け穴', [0, 0, 0.5 * STUD_PITCH]),
    ],
    geometrySpec: { kind: 'ball_socket' },
  },
  {
    id: 'pin_bar_holder',
    name: 'ピンコネクター（バーホルダー付き）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 189,
    subcategory: SUB_CONN,
    connectors: [
      pinMale('pin_a', 'ピン側 (-4mm)', [0, 0, -0.5 * STUD_PITCH]),
      pinHole('hole_b', 'バー/ピン垂直穴', [0, 0, 0.65 * STUD_PITCH], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'pin_bar_holder', variant: 'pin_bar_holder' },
  },
  {
    id: 'conn_panel_1x2_2pin',
    name: 'パネル用コネクター（1 x 2・ピン×2・側面穴）',
    category: 'connector',
    lengthStuds: 2,
    catalogNumber: 190,
    subcategory: SUB_CONN,
    connectors: [
      pinMale('pin_a', 'ピン A', [-0.5 * STUD_PITCH, 0, 0.5 * STUD_PITCH]),
      pinMale('pin_b', 'ピン B', [0.5 * STUD_PITCH, 0, 0.5 * STUD_PITCH]),
      pinHole('hole_side', '側面穴', [0, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'double_pin_3L' },
  },
  {
    id: 'conn_3way_hub',
    name: 'コネクター ブロック 3 x 3（3方向十字穴）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 191,
    subcategory: SUB_CONN,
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
    id: 'conn_block_2x3_angled',
    name: 'コネクター ブロック 2 x 3（角度付き）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 192,
    subcategory: SUB_CONN,
    connectors: [
      axleHole('axle_a', 'アクスル口 A', [-STUD_PITCH * 0.6, 0, 0], [-1, 0, 0], [0, 0, 1]),
      pinHole('hole_b', 'ピン穴', [STUD_PITCH * 0.6, 0, 0]),
    ],
    geometrySpec: { kind: 'toggle_joint' },
  },
  {
    id: 'conn_liftarm_3pin',
    name: 'リフトアーム・コネクター（ピン×3付き）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 193,
    subcategory: SUB_CONN,
    connectors: [
      pinMale('pin_0', 'ピン #1', [-STUD_PITCH, 0, 0.5 * STUD_PITCH]),
      pinMale('pin_1', 'ピン #2', [0, 0, 0.5 * STUD_PITCH]),
      pinMale('pin_2', 'ピン #3', [STUD_PITCH, 0, 0.5 * STUD_PITCH]),
      pinHole('hole_mid', '中央穴', [0, 0, 0]),
    ],
    geometrySpec: { kind: 'perp_connector', variant: 'double_pin_3L' },
  },
  {
    id: 'conn_t_bar',
    name: 'ピンコネクター（T字・3L）',
    category: 'connector',
    lengthStuds: 3,
    catalogNumber: 194,
    subcategory: SUB_CONN,
    connectors: [
      pinHole('hole_center', '中央ピン穴', [0, 0, 0]),
      pinHole('hole_left', '左ピン穴', [-STUD_PITCH, 0, 0]),
      pinHole('hole_right', '右ピン穴', [STUD_PITCH, 0, 0]),
      pinHole('hole_down', '下ピン穴', [0, -STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'multi_hub', variant: 't_bar' },
  },
];
