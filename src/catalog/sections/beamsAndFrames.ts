import type { PartDefinition } from '../../types/cad';
import {
  axleHole,
  createPartsFromSpecs,
  pinHole,
  pinMale,
  type ParametricPartSpec,
} from '../partFactory';

const STUD_PITCH = 8.0;

const SUB_BEAM_THICK = 'ビーム（ストレート・厚型）';
const SUB_BEAM_THIN = 'ビーム（薄型・Thin）';
const SUB_BEAM_BENT = 'ビーム（角度付き・L字・T字）';
const SUB_FRAME = 'フレーム・特殊ビーム';

const BEAM_SPECS: ParametricPartSpec[] = [
  // 1. ビーム / リフトアーム（ストレート・厚型） #1 - #18
  { kind: 'straight_beam', lengthStuds: 2, id: 'beam_2L', name: 'リフトアーム 1 x 2 厚型（穴×2）', catalogNumber: 1, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 2, id: 'beam_1x2_double_axle', name: 'リフトアーム 1 x 2 厚型（十字穴×2）', axleHoleIndices: [0, 1], catalogNumber: 2, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 2, id: 'beam_2L_axle_pin', name: 'リフトアーム 1 x 2 厚型（丸穴・十字穴）', axleHoleIndices: [0], catalogNumber: 3, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 3, id: 'beam_3L', name: 'リフトアーム 1 x 3 厚型', catalogNumber: 4, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 4, id: 'beam_4L', name: 'リフトアーム 1 x 4 厚型', catalogNumber: 5, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 5, id: 'beam_5L', name: 'リフトアーム 1 x 5 厚型', catalogNumber: 6, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 6, id: 'beam_6L', name: 'リフトアーム 1 x 6 厚型', catalogNumber: 7, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 7, id: 'beam_7L', name: 'リフトアーム 1 x 7 厚型', catalogNumber: 8, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 9, id: 'beam_9L', name: 'リフトアーム 1 x 9 厚型', catalogNumber: 9, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 11, id: 'beam_11L', name: 'リフトアーム 1 x 11 厚型', catalogNumber: 10, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 13, id: 'beam_13L', name: 'リフトアーム 1 x 13 厚型', catalogNumber: 11, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 15, id: 'beam_15L', name: 'リフトアーム 1 x 15 厚型', catalogNumber: 12, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 15, flipFlop: true, id: 'beam_flipflop_15L', name: 'リフトアーム 1 x 15 交互穴（Flip-Flop Beam）', catalogNumber: 13, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 11, flipFlop: true, id: 'beam_flipflop_11L', name: 'リフトアーム 1 x 11 交互穴', catalogNumber: 14, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 9, flipFlop: true, id: 'beam_flipflop_9L', name: 'リフトアーム 1 x 9 交互穴', catalogNumber: 15, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 7, flipFlop: true, id: 'beam_flipflop_7L', name: 'リフトアーム 1 x 7 交互穴', catalogNumber: 16, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 5, flipFlop: true, id: 'beam_flipflop_5L', name: 'リフトアーム 1 x 5 交互穴', catalogNumber: 17, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 3, flipFlop: true, id: 'beam_flipflop_3L', name: 'リフトアーム 1 x 3 交互穴', catalogNumber: 18, subcategory: SUB_BEAM_THICK },

  // 2. ビーム / リフトアーム（薄型・Thin） #19 - #34
  { kind: 'straight_beam', lengthStuds: 2, thin: true, id: 'beam_2L_thin_pins', name: 'リフトアーム 1 x 2 薄型（丸穴×2）', catalogNumber: 19, subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 2, thin: true, axleHoleIndices: [0, 1], id: 'beam_2L_thin', name: 'リフトアーム 1 x 2 薄型（十字穴×2）', catalogNumber: 20, subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 2, thin: true, axleHoleIndices: [0], id: 'beam_2L_thin_axle_pin', name: 'リフトアーム 1 x 2 薄型（丸穴・十字穴）', catalogNumber: 21, subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 3, thin: true, id: 'beam_3L_thin_pins', name: 'リフトアーム 1 x 3 薄型（丸穴×3）', catalogNumber: 22, subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 3, thin: true, axleHoleIndices: [0, 2], id: 'beam_3L_thin', name: 'リフトアーム 1 x 3 薄型（両端十字穴）', catalogNumber: 23, subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 4, thin: true, axleHoleIndices: [0, 3], id: 'beam_4L_thin', name: 'リフトアーム 1 x 4 薄型（両端十字穴）', catalogNumber: 24, subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 5, thin: true, id: 'beam_5L_thin_pins', name: 'リフトアーム 1 x 5 薄型（丸穴×5）', catalogNumber: 25, subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 5, thin: true, axleHoleIndices: [0, 4], id: 'beam_5L_thin', name: 'リフトアーム 1 x 5 薄型（両端十字穴）', catalogNumber: 26, subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 6, thin: true, axleHoleIndices: [0, 5], id: 'beam_6L_thin', name: 'リフトアーム 1 x 6 薄型', catalogNumber: 27, subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 7, thin: true, axleHoleIndices: [0, 6], id: 'beam_7L_thin', name: 'リフトアーム 1 x 7 薄型', catalogNumber: 28, subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 9, thin: true, axleHoleIndices: [0, 8], id: 'beam_9L_thin', name: 'リフトアーム 1 x 9 薄型', catalogNumber: 29, subcategory: SUB_BEAM_THIN },
  { kind: 'bent_beam', id: 'beam_3x3_thin_L', name: 'リフトアーム 1 x 3 x 3 薄型 L字', armAStuds: 3, armBStuds: 3, angleDeg: 90, thin: true, axleHoleIndices: [2, 4], catalogNumber: 30, subcategory: SUB_BEAM_THIN },
  { kind: 'bent_beam', id: 'beam_4x4_thin_L', name: 'リフトアーム 1 x 4 x 4 薄型 L字', armAStuds: 4, armBStuds: 4, angleDeg: 90, thin: true, axleHoleIndices: [3, 6], catalogNumber: 31, subcategory: SUB_BEAM_THIN },
  // #32 is custom triangle_thin
  { kind: 'bent_beam', id: 'beam_3x5_thin_bent', name: 'リフトアーム 3 x 5 薄型 ベント（角度付き）', armAStuds: 3, armBStuds: 3, angleDeg: 45, thin: true, axleHoleIndices: [0, 4], catalogNumber: 33, subcategory: SUB_BEAM_THIN },
  { kind: 'bent_beam', id: 'beam_1x6_thin_crank', name: 'リフトアーム 1 x 6 薄型 ベント（クランク型）', armAStuds: 4, armBStuds: 3, angleDeg: 53.13, thin: true, axleHoleIndices: [0, 5], catalogNumber: 34, subcategory: SUB_BEAM_THIN },

  // 3. ビーム / リフトアーム（角度付き・L字・T字） #35 - #46
  { kind: 'bent_beam', id: 'beam_2x4_L', name: 'リフトアーム L字 2 x 4 厚型', armAStuds: 4, armBStuds: 2, angleDeg: 90, axleHoleIndices: [4], catalogNumber: 35, subcategory: SUB_BEAM_BENT },
  { kind: 'bent_beam', id: 'beam_3x5_L', name: 'リフトアーム L字 3 x 5 厚型', armAStuds: 5, armBStuds: 3, angleDeg: 90, catalogNumber: 36, subcategory: SUB_BEAM_BENT },
  // #37 is custom beam_3x3_T
  { kind: 'bent_beam', id: 'beam_4x4_bent', name: 'リフトアーム ベント 1 x 7（4-4 角度付き）', armAStuds: 4, armBStuds: 4, angleDeg: 53.13, axleHoleIndices: [0, 6], catalogNumber: 38, subcategory: SUB_BEAM_BENT },
  { kind: 'bent_beam', id: 'beam_4x6_bent', name: 'リフトアーム ベント 1 x 9（6-4 角度付き）', armAStuds: 4, armBStuds: 6, angleDeg: 53.13, axleHoleIndices: [0, 8], catalogNumber: 39, subcategory: SUB_BEAM_BENT },
  { kind: 'bent_beam', id: 'beam_7x3_bent', name: 'リフトアーム ベント 1 x 9（7-3 角度付き）', armAStuds: 7, armBStuds: 3, angleDeg: 53.13, axleHoleIndices: [0, 8], catalogNumber: 40, subcategory: SUB_BEAM_BENT },
  // #41 is custom beam_double_bent_11_5
  { kind: 'bent_beam', id: 'beam_4x6_11_bent', name: 'リフトアーム ベント 1 x 11（4-6 角度付き）', armAStuds: 6, armBStuds: 5, angleDeg: 53.13, axleHoleIndices: [0, 9], catalogNumber: 42, subcategory: SUB_BEAM_BENT },
  { kind: 'bent_beam', id: 'beam_3x7_bent', name: 'リフトアーム ベント 3 x 7（角度付き）', armAStuds: 3, armBStuds: 5, angleDeg: 53.13, axleHoleIndices: [0, 6], catalogNumber: 43, subcategory: SUB_BEAM_BENT },
  { kind: 'bent_beam', id: 'beam_3x5_bent_90_offset', name: 'リフトアーム ベント 3 x 5（90度オフセット）', armAStuds: 3, armBStuds: 3, angleDeg: 90, axleHoleIndices: [4], catalogNumber: 44, subcategory: SUB_BEAM_BENT },

  // 4. フレーム（オープンフレーム・特殊ビーム） #47 - #53
  { kind: 'open_frame', id: 'frame_5x7', name: 'オープンフレーム 5 x 7', cols: 7, rows: 5, catalogNumber: 47, subcategory: SUB_FRAME },
  { kind: 'open_frame', id: 'frame_5x11', name: 'オープンフレーム 5 x 11', cols: 11, rows: 5, catalogNumber: 48, subcategory: SUB_FRAME },
  { kind: 'open_frame', id: 'frame_7x11', name: 'オープンフレーム 7 x 11', cols: 11, rows: 7, catalogNumber: 49, subcategory: SUB_FRAME },
  { kind: 'open_frame', id: 'frame_11x15', name: 'オープンフレーム 11 x 15', cols: 15, rows: 11, catalogNumber: 50, subcategory: SUB_FRAME },
  { kind: 'open_frame', id: 'frame_3x11', name: 'オープンフレーム 3 x 11', cols: 11, rows: 3, catalogNumber: 51, subcategory: SUB_FRAME },
  { kind: 'open_frame', id: 'frame_3x19', name: 'オープンフレーム 3 x 19', cols: 19, rows: 3, catalogNumber: 52, subcategory: SUB_FRAME },
  { kind: 'open_frame', id: 'frame_7x15', name: 'オープンフレーム 7 x 15', cols: 15, rows: 7, catalogNumber: 53, subcategory: SUB_FRAME },
  { kind: 'open_frame', id: 'frame_5x7_outer_pins', name: 'フレーム 5 x 7（外周ピン穴付き）', cols: 7, rows: 5, sideHoles: true, catalogNumber: 55, subcategory: SUB_FRAME },
];

const CUSTOM_BEAMS_AND_FRAMES: PartDefinition[] = [
  // #32
  {
    id: 'triangle_thin',
    name: 'リフトアーム 3 x 5 薄型 トライアングル（三角）',
    category: 'beam',
    lengthStuds: 5,
    catalogNumber: 32,
    subcategory: SUB_BEAM_THIN,
    connectors: [
      pinHole('hole_0', '左頂点穴', [-2 * STUD_PITCH, -STUD_PITCH, 0]),
      pinHole('hole_1', '底辺穴 #2', [-STUD_PITCH, -STUD_PITCH, 0]),
      pinHole('hole_2', '底辺中央穴', [0, -STUD_PITCH, 0]),
      pinHole('hole_3', '底辺穴 #4', [STUD_PITCH, -STUD_PITCH, 0]),
      pinHole('hole_4', '右頂点穴', [2 * STUD_PITCH, -STUD_PITCH, 0]),
      pinHole('hole_5', '中央穴', [0, 0, 0]),
      pinHole('hole_6', '上頂点穴', [0, STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'triangle_beam', thin: true },
  },
  // #37
  {
    id: 'beam_3x3_T',
    name: 'リフトアーム T字 3 x 3 厚型',
    category: 'beam',
    lengthStuds: 3,
    catalogNumber: 37,
    subcategory: SUB_BEAM_BENT,
    connectors: [
      pinHole('hole_0', '左穴 #1', [-STUD_PITCH, 0, 0]),
      pinHole('hole_1', '中央交点穴 #2', [0, 0, 0]),
      pinHole('hole_2', '右穴 #3', [STUD_PITCH, 0, 0]),
      pinHole('hole_3', '下穴 #4', [0, -STUD_PITCH, 0]),
      pinHole('hole_4', '先端穴 #5', [0, -2 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 't_beam' },
  },
  // #41
  {
    id: 'beam_double_bent_11_5',
    name: 'リフトアーム ベント 1 x 11.5（ダブルベント）',
    category: 'beam',
    lengthStuds: 12,
    catalogNumber: 41,
    subcategory: SUB_BEAM_BENT,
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
  // #45
  {
    id: 'beam_5L_perp_ends',
    name: 'リフトアーム 1 x 5（両端垂直穴付き）',
    category: 'beam',
    lengthStuds: 5,
    catalogNumber: 45,
    subcategory: SUB_BEAM_BENT,
    connectors: [
      pinHole('hole_0', '左端垂直穴 (Y)', [-2 * STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
      pinHole('hole_1', '穴 #2', [-STUD_PITCH, 0, 0]),
      pinHole('hole_2', '中央穴 #3', [0, 0, 0]),
      pinHole('hole_3', '穴 #4', [STUD_PITCH, 0, 0]),
      pinHole('hole_4', '右端垂直穴 (Y)', [2 * STUD_PITCH, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'flipflop_beam', lengthStuds: 5 },
  },
  // #46
  {
    id: 'beam_3L_mid_perp',
    name: 'リフトアーム 1 x 3（中央垂直穴付き）',
    category: 'beam',
    lengthStuds: 3,
    catalogNumber: 46,
    subcategory: SUB_BEAM_BENT,
    connectors: [
      pinHole('hole_0', '左端穴 (Z)', [-STUD_PITCH, 0, 0]),
      pinHole('hole_1', '中央垂直穴 (Y)', [0, 0, 0], [0, 1, 0], [0, 0, 1]),
      pinHole('hole_2', '右端穴 (Z)', [STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'flipflop_beam', lengthStuds: 3 },
  },
  // #54
  {
    id: 'frame_3x5_H',
    name: 'Hフレーム 3 x 5（中央垂直穴付き）',
    category: 'frame',
    lengthStuds: 5,
    catalogNumber: 54,
    subcategory: SUB_FRAME,
    connectors: [
      ...[-2, -1, 0, 1, 2].flatMap((y, yi) => [
        pinHole(`hole_l_${yi}`, `左脚穴 #${yi + 1}`, [-STUD_PITCH, y * STUD_PITCH, 0]),
        pinHole(`hole_r_${yi}`, `右脚穴 #${yi + 1}`, [STUD_PITCH, y * STUD_PITCH, 0]),
      ]),
      pinHole('hole_mid', '中央垂直穴 (Y)', [0, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'h_frame', rows: 5 },
  },
  // #56
  {
    id: 'frame_dogbone_3x5',
    name: 'ドッグボーンフレーム 3 x 5（H型フラット）',
    category: 'frame',
    lengthStuds: 5,
    catalogNumber: 56,
    subcategory: SUB_FRAME,
    connectors: [
      ...[-2, -1, 0, 1, 2].flatMap((y, yi) => [
        pinHole(`hole_l_${yi}`, `左脚穴 #${yi + 1}`, [-STUD_PITCH, y * STUD_PITCH, 0]),
        pinHole(`hole_r_${yi}`, `右脚穴 #${yi + 1}`, [STUD_PITCH, y * STUD_PITCH, 0]),
      ]),
      pinHole('hole_mid', '中央クロスバー穴', [0, 0, 0]),
    ],
    geometrySpec: { kind: 'h_frame', rows: 5 },
  },
  // #57
  {
    id: 'frame_3x7_H',
    name: 'ドッグボーンフレーム 3 x 7',
    category: 'frame',
    lengthStuds: 7,
    catalogNumber: 57,
    subcategory: SUB_FRAME,
    connectors: [
      ...[-3, -2, -1, 0, 1, 2, 3].flatMap((y, yi) => [
        pinHole(`hole_l_${yi}`, `左脚穴 #${yi + 1}`, [-STUD_PITCH, y * STUD_PITCH, 0]),
        pinHole(`hole_r_${yi}`, `右脚穴 #${yi + 1}`, [STUD_PITCH, y * STUD_PITCH, 0]),
      ]),
      pinHole('hole_mid', '中央クロスバー穴', [0, 0, 0]),
    ],
    geometrySpec: { kind: 'h_frame', rows: 7 },
  },
  // #58
  {
    id: 'beam_2x4_compound',
    name: 'リフトアーム 2 x 4（ピン穴・十字穴複合）',
    category: 'frame',
    lengthStuds: 4,
    catalogNumber: 58,
    subcategory: SUB_FRAME,
    connectors: [
      pinHole('hole_0', '角穴 (-1.5,-0.5)', [-1.5 * STUD_PITCH, -0.5 * STUD_PITCH, 0]),
      axleHole('hole_1', '十字穴 (-0.5,-0.5)', [-0.5 * STUD_PITCH, -0.5 * STUD_PITCH, 0]),
      pinHole('hole_2', '穴 (0.5,-0.5)', [0.5 * STUD_PITCH, -0.5 * STUD_PITCH, 0]),
      pinHole('hole_3', '角穴 (1.5,-0.5)', [1.5 * STUD_PITCH, -0.5 * STUD_PITCH, 0]),
      pinHole('hole_4', '角穴 (-1.5,0.5)', [-1.5 * STUD_PITCH, 0.5 * STUD_PITCH, 0]),
      pinHole('hole_5', '穴 (-0.5,0.5)', [-0.5 * STUD_PITCH, 0.5 * STUD_PITCH, 0]),
      axleHole('hole_6', '十字穴 (0.5,0.5)', [0.5 * STUD_PITCH, 0.5 * STUD_PITCH, 0]),
      pinHole('hole_7', '角穴 (1.5,0.5)', [1.5 * STUD_PITCH, 0.5 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'panel', widthStuds: 4, heightStuds: 2 },
  },
  // #59
  {
    id: 'beam_1x3_socket',
    name: 'リフトアーム 1 x 3（ボールジョイントソケット付き）',
    category: 'frame',
    lengthStuds: 3,
    catalogNumber: 59,
    subcategory: SUB_FRAME,
    connectors: [
      pinHole('hole_0', '左穴', [-STUD_PITCH, 0, 0]),
      pinHole('hole_1', '中央穴', [0, 0, 0]),
      pinHole('socket_2', 'ボールソケット端', [STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'straight_beam', lengthStuds: 3 },
  },
  // #60
  {
    id: 'beam_1x5_ball',
    name: 'リフトアーム 1 x 5（ボールジョイント付き）',
    category: 'frame',
    lengthStuds: 5,
    catalogNumber: 60,
    subcategory: SUB_FRAME,
    connectors: [
      pinHole('hole_0', '穴 #1', [-2 * STUD_PITCH, 0, 0]),
      pinHole('hole_1', '穴 #2', [-STUD_PITCH, 0, 0]),
      pinHole('hole_2', '中央穴 #3', [0, 0, 0]),
      pinHole('hole_3', '穴 #4', [STUD_PITCH, 0, 0]),
      pinMale('ball_4', '先端ボールジョイント', [2.4 * STUD_PITCH, 0, 0], [1, 0, 0], [0, 1, 0]),
    ],
    geometrySpec: { kind: 'straight_beam', lengthStuds: 5 },
  },
  // #61
  {
    id: 'crank_cam',
    name: 'カム（Cam）3L',
    category: 'frame',
    lengthStuds: 3,
    catalogNumber: 61,
    subcategory: SUB_FRAME,
    connectors: [
      axleHole('axle_center', '中心アクスル穴', [-STUD_PITCH / 2, 0, 0]),
      pinHole('pin_offset', '偏心ピン穴', [STUD_PITCH / 2, 0, 0]),
    ],
    geometrySpec: { kind: 'crank_cam' },
  },
  // #62
  {
    id: 'rotor_blade',
    name: 'ローターブレード（ヘリコプター用）',
    category: 'frame',
    lengthStuds: 15,
    catalogNumber: 62,
    subcategory: SUB_FRAME,
    connectors: [
      pinHole('root_0', '基部マウント穴 #1', [-6.5 * STUD_PITCH, 0, 0]),
      pinHole('root_1', '基部マウント穴 #2', [-5.5 * STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'rotor_blade' },
  },
  // #63
  {
    id: 'crank_arm_1x2',
    name: 'クランクアーム 1 x 2',
    category: 'frame',
    lengthStuds: 2,
    catalogNumber: 63,
    subcategory: SUB_FRAME,
    connectors: [
      axleHole('axle_0', 'アクスル穴', [-0.5 * STUD_PITCH, 0, 0]),
      pinHole('hole_1', 'クランクピン穴', [0.5 * STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'crank_arm' },
  },
];

export const BEAMS_AND_FRAMES_PARTS: PartDefinition[] = [
  ...createPartsFromSpecs(BEAM_SPECS),
  ...CUSTOM_BEAMS_AND_FRAMES,
];
