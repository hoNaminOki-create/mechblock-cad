import type { PartDefinition } from '../../types/cad';
import {
  axleHole,
  createPartsFromSpecs,
  pinHole,
  type ParametricPartSpec,
} from '../partFactory';

const STUD_PITCH = 8.0;

const SUB_BEAM_THICK = 'ビーム（ストレート・厚型）';
const SUB_BEAM_THIN = 'ビーム（薄型・Thin）';
const SUB_BEAM_BENT = 'ビーム（角度付き・L字・T字）';
const SUB_FRAME = 'フレーム・特殊ビーム';

const BEAM_SPECS: ParametricPartSpec[] = [
  // 1. ビーム / リフトアーム（ストレート・厚型） #1 - #18
  { kind: 'straight_beam', lengthStuds: 2, id: 'beam_2L', name: 'リフトアーム 1 x 2 厚型（穴×2）', catalogNumber: 1, designId: '43857', elementId: '4211613', elementIdsByColor: { ORG: '6057526', LBG: '4211613' }, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 2, id: 'beam_2L_axle_pin', name: 'リフトアーム 1 x 2 厚型（丸穴・十字穴）', axleHoleIndices: [0], catalogNumber: 3, designId: '60483', elementId: '4610357', subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 3, id: 'beam_3L', name: 'リフトアーム 1 x 3 厚型', catalogNumber: 4, designId: '32523', elementId: '4211611', elementIdsByColor: { BLK: '4121667', LBG: '4211611' }, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 5, id: 'beam_5L', name: 'リフトアーム 1 x 5 厚型', catalogNumber: 6, designId: '32316', elementId: '4211610', elementIdsByColor: { WHT: '6259826', LBG: '4211610' }, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 7, id: 'beam_7L', name: 'リフトアーム 1 x 7 厚型', catalogNumber: 8, designId: '32524', elementId: '4211609', elementIdsByColor: { WHT: '6176554', LBG: '4211609' }, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 9, id: 'beam_9L', name: 'リフトアーム 1 x 9 厚型', catalogNumber: 9, designId: '40490', elementId: '4211608', elementIdsByColor: { BLK: '4645732', LBG: '4211608' }, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 11, id: 'beam_11L', name: 'リフトアーム 1 x 11 厚型', catalogNumber: 10, designId: '32525', elementId: '4211607', subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 13, id: 'beam_13L', name: 'リフトアーム 1 x 13 厚型', catalogNumber: 11, designId: '41239', elementId: '4211606', elementIdsByColor: { ORG: '4629802', LBG: '4211606' }, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 15, id: 'beam_15L', name: 'リフトアーム 1 x 15 厚型', catalogNumber: 12, designId: '32278', elementId: '4211605', subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 15, flipFlop: true, id: 'beam_flipflop_15L', name: 'リフトアーム 1 x 15 交互穴（Flip-Flop Beam）', catalogNumber: 13, designId: '71710', subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 11, flipFlop: true, id: 'beam_flipflop_11L', name: 'リフトアーム 1 x 11 交互穴', catalogNumber: 14, designId: '73507', subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 9, flipFlop: true, id: 'beam_flipflop_9L', name: 'リフトアーム 1 x 9 交互穴', catalogNumber: 15, subcategory: SUB_BEAM_THICK },
  { kind: 'straight_beam', lengthStuds: 7, flipFlop: true, id: 'beam_flipflop_7L', name: 'リフトアーム 1 x 7 交互穴', catalogNumber: 16, designId: '2391', subcategory: SUB_BEAM_THICK },

  // 2. ビーム / リフトアーム（薄型・Thin） #19 - #34
  { kind: 'straight_beam', lengthStuds: 2, thin: true, axleHoleIndices: [0, 1], id: 'beam_2L_thin', name: 'リフトアーム 1 x 2 薄型（十字穴×2）', catalogNumber: 20, designId: '41677', subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 3, thin: true, axleHoleIndices: [0, 2], id: 'beam_3L_thin', name: 'リフトアーム 1 x 3 薄型（両端十字穴・6632）', catalogNumber: 23, designId: '6632', elementId: '4107828', elementIdsByColor: { BLK: '4107828' }, subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 4, thin: true, axleHoleIndices: [0, 3], id: 'beam_4L_thin', name: 'リフトアーム 1 x 4 薄型（両端十字穴）', catalogNumber: 24, designId: '32449', subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 5, thin: true, axleHoleIndices: [0, 4], id: 'beam_5L_thin', name: 'リフトアーム 1 x 5 薄型（両端十字穴）', catalogNumber: 26, designId: '11478', subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 5, thin: true, id: 'beam_5L_thin_32017', name: 'リフトアーム 1 x 5 薄型（丸穴×5・32017）', catalogNumber: 500, designId: '32017', subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 6, thin: true, id: 'beam_6L_thin', name: 'リフトアーム 1 x 6 薄型（丸穴×6）', catalogNumber: 27, designId: '32063', subcategory: SUB_BEAM_THIN },
  { kind: 'straight_beam', lengthStuds: 7, thin: true, id: 'beam_7L_thin', name: 'リフトアーム 1 x 7 薄型（丸穴×7）', catalogNumber: 28, designId: '32065', subcategory: SUB_BEAM_THIN },
  { kind: 'bent_beam', id: 'beam_3x3_thin_L', name: 'リフトアーム 1 x 3 x 3 薄型 L字', armAStuds: 3, armBStuds: 3, angleDeg: 90, thin: true, axleHoleIndices: [0, 2, 4], catalogNumber: 30, designId: '32056', subcategory: SUB_BEAM_THIN },
  // #32 is custom triangle_thin

  // 3. ビーム / リフトアーム（角度付き・L字・T字） #35 - #46
  { kind: 'bent_beam', id: 'beam_2x4_L', name: 'リフトアーム L字 2 x 4 厚型', armAStuds: 4, armBStuds: 2, angleDeg: 90, axleHoleIndices: [3], catalogNumber: 35, designId: '32140', elementId: '4112287', elementIdsByColor: { BLK: '4112287', ORG: '4508664' }, subcategory: SUB_BEAM_BENT },
  { kind: 'bent_beam', id: 'beam_3x5_L', name: 'リフトアーム L字 3 x 5 厚型', armAStuds: 5, armBStuds: 3, angleDeg: 90, catalogNumber: 36, designId: '32526', subcategory: SUB_BEAM_BENT },
  // #37 is custom beam_3x3_T
  { kind: 'bent_beam', id: 'beam_4x4_bent', name: 'リフトアーム ベント 1 x 7（4-4 角度付き）', armAStuds: 4, armBStuds: 4, angleDeg: 53.13, axleHoleIndices: [0, 6], catalogNumber: 38, designId: '32348', subcategory: SUB_BEAM_BENT },
  { kind: 'bent_beam', id: 'beam_4x6_bent', name: 'リフトアーム ベント 1 x 9（6-4 角度付き）', armAStuds: 4, armBStuds: 6, angleDeg: 53.13, axleHoleIndices: [0, 8], catalogNumber: 39, designId: '6629', subcategory: SUB_BEAM_BENT },
  { kind: 'bent_beam', id: 'beam_7x3_bent', name: 'リフトアーム ベント 1 x 9（7-3 角度付き）', armAStuds: 7, armBStuds: 3, angleDeg: 53.13, axleHoleIndices: [0, 8], catalogNumber: 40, designId: '32271', subcategory: SUB_BEAM_BENT },
  // #41 is custom beam_double_bent_11_5

  // 4. フレーム（オープンフレーム・特殊ビーム） #47 - #53 + Brickers
  { kind: 'open_frame', id: 'frame_5x7', name: 'オープンフレーム 5 x 7', cols: 7, rows: 5, frameVariant: '5x7_64179', catalogNumber: 47, designId: '64179', subcategory: SUB_FRAME },
  { kind: 'open_frame', id: 'frame_5x11', name: 'オープンフレーム 5 x 11 (H型)', cols: 11, rows: 5, frameVariant: '5x11_64178', catalogNumber: 48, designId: '64178', subcategory: SUB_FRAME },
  { kind: 'open_frame', id: 'frame_7x11', name: 'オープンフレーム 7 x 11', cols: 11, rows: 7, catalogNumber: 49, designId: '39794', subcategory: SUB_FRAME },
  { kind: 'open_frame', id: 'frame_11x15', name: 'オープンフレーム 11 x 15', cols: 15, rows: 11, catalogNumber: 50, designId: '39790', subcategory: SUB_FRAME },
  { kind: 'open_frame', id: 'frame_3x13', name: 'リフトアーム フレーム 3 x 13 - オープンセンター (4526)', cols: 13, rows: 3, catalogNumber: 470, designId: '4526', subcategory: SUB_FRAME },
  { kind: 'open_frame', id: 'frame_3x19', name: 'オープンフレーム 3 x 19', cols: 19, rows: 3, frameVariant: '3x19_67491', catalogNumber: 52, designId: '67491', subcategory: SUB_FRAME },
  { kind: 'open_frame', id: 'frame_7x15', name: 'オープンフレーム 7 x 15 (79766)', cols: 15, rows: 7, frameVariant: '7x15_79766', catalogNumber: 53, designId: '79766', subcategory: SUB_FRAME },
  { kind: 'holed_brick', id: 'frame_4x4_brick', name: 'テクニック ブロック 4 x 4 - オープンセンター (32324)', widthStuds: 4, lengthStuds: 4, holeLayout: 'open_frame', catalogNumber: 471, designId: '32324', subcategory: SUB_FRAME },
  { kind: 'holed_brick', id: 'frame_6x8_brick', name: 'テクニック ブロック 6 x 8 - オープンセンター (32532)', widthStuds: 6, lengthStuds: 8, holeLayout: 'open_frame', catalogNumber: 472, designId: '32532', subcategory: SUB_FRAME },
];

const CUSTOM_BEAMS_AND_FRAMES: PartDefinition[] = [
  {
    id: 'beam_3x3_quarter_thin',
    name: 'リフトアーム 3 x 3 薄型 1/4円弧（32249 / 4505842）',
    category: 'beam',
    lengthStuds: 3,
    catalogNumber: 33,
    designId: '32249',
    elementId: '4505842',
    elementIdsByColor: { BLK: '4505842' },
    subcategory: SUB_BEAM_THIN,
    connectors: [
      axleHole('hole_corner', '角十字穴', [0, 0, 0]),
      pinHole('hole_x1', '底辺ピン穴', [STUD_PITCH, 0, 0]),
      axleHole('hole_x2', '底辺端十字穴', [2 * STUD_PITCH, 0, 0]),
      pinHole('hole_y1', '縦辺ピン穴', [0, STUD_PITCH, 0]),
      axleHole('hole_y2', '縦辺端十字穴', [0, 2 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'quarter_ellipse_beam', armAStuds: 3, armBStuds: 3, thin: true },
  },
  {
    id: 'beam_3x5_quarter_thin',
    name: 'リフトアーム 3 x 5 薄型 1/4楕円（32250 / 4128557）',
    category: 'beam',
    lengthStuds: 5,
    catalogNumber: 34,
    designId: '32250',
    elementId: '4128557',
    elementIdsByColor: { BLK: '4128557' },
    subcategory: SUB_BEAM_THIN,
    connectors: [
      axleHole('hole_corner', '角十字穴', [0, 0, 0]),
      pinHole('hole_x1', '底辺ピン穴 #1', [STUD_PITCH, 0, 0]),
      pinHole('hole_x2', '底辺ピン穴 #2', [2 * STUD_PITCH, 0, 0]),
      pinHole('hole_x3', '底辺ピン穴 #3', [3 * STUD_PITCH, 0, 0]),
      axleHole('hole_x4', '底辺端十字穴', [4 * STUD_PITCH, 0, 0]),
      pinHole('hole_y1', '縦辺ピン穴', [0, STUD_PITCH, 0]),
      axleHole('hole_y2', '縦辺端十字穴', [0, 2 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'quarter_ellipse_beam', armAStuds: 5, armBStuds: 3, thin: true },
  },
  // #32
  {
    id: 'triangle_thin',
    name: 'リフトアーム 3 x 5 薄型 トライアングル（三角）',
    category: 'beam',
    lengthStuds: 5,
    catalogNumber: 32,
    designId: '2905',
    subcategory: SUB_BEAM_THIN,
    connectors: [
      pinHole('hole_0', '左頂点穴', [-2 * STUD_PITCH, -STUD_PITCH, 0]),
      pinHole('hole_1', '底辺穴 #2', [-STUD_PITCH, -STUD_PITCH, 0]),
      pinHole('hole_2', '底辺中央穴', [0, -STUD_PITCH, 0]),
      pinHole('hole_3', '底辺穴 #4', [STUD_PITCH, -STUD_PITCH, 0]),
      pinHole('hole_4', '右頂点穴', [2 * STUD_PITCH, -STUD_PITCH, 0]),
      pinHole('hole_5', '上頂点穴', [0, STUD_PITCH, 0]),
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
    designId: '60484',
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
  // #41 (32009.dat: 7 holes along long arm, 45° diagonal jump (+2,+2), 3 holes along upper arm)
  {
    id: 'beam_double_bent_11_5',
    name: 'リフトアーム ベント 1 x 11.5（ダブルベント・32009）',
    category: 'beam',
    lengthStuds: 12,
    catalogNumber: 41,
    designId: '32009',
    subcategory: SUB_BEAM_BENT,
    connectors: [
      axleHole('hole_0', '端アクスル穴 #1', [-6 * STUD_PITCH, 0, 0]),
      pinHole('hole_1', '横穴 #2', [-5 * STUD_PITCH, 0, 0]),
      pinHole('hole_2', '横穴 #3', [-4 * STUD_PITCH, 0, 0]),
      pinHole('hole_3', '横穴 #4', [-3 * STUD_PITCH, 0, 0]),
      pinHole('hole_4', '横穴 #5', [-2 * STUD_PITCH, 0, 0]),
      pinHole('hole_5', '横穴 #6', [-1 * STUD_PITCH, 0, 0]),
      pinHole('hole_6', '中央ベント穴 #7', [0, 0, 0]),
      pinHole('hole_7', '上ベント穴 #8', [2 * STUD_PITCH, 2 * STUD_PITCH, 0]),
      pinHole('hole_8', '上横穴 #9', [3 * STUD_PITCH, 2 * STUD_PITCH, 0]),
      axleHole('hole_9', '端アクスル穴 #10', [4 * STUD_PITCH, 2 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'double_bent_beam' },
  },
  // Authentic LEGO 71708 (71708.dat): Thick 2x3 L-shape quarter ellipse
  {
    id: 'beam_2x3_L_oval',
    name: 'リフトアーム 2 x 3 厚型 1/4楕円（71708）',
    category: 'beam',
    lengthStuds: 3,
    catalogNumber: 469,
    designId: '71708',
    subcategory: SUB_BEAM_BENT,
    connectors: [
      axleHole('hole_0', '角十字穴', [0, 0, 0]),
      pinHole('hole_1', '短辺ピン穴', [STUD_PITCH, 0, 0]),
      pinHole('hole_2', '長辺ピン穴 #1', [0, STUD_PITCH, 0]),
      pinHole('hole_3', '長辺ピン穴 #2', [0, 2 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'quarter_ellipse_beam', armAStuds: 2, armBStuds: 3, thin: false },
  },
  // Authentic LEGO 80286 (80286.dat): Thick 2x5 L-shape quarter ellipse
  {
    id: 'beam_2x5_quarter_thick',
    name: 'リフトアーム 2 x 5 厚型 1/4楕円（80286）',
    category: 'beam',
    lengthStuds: 5,
    catalogNumber: 501,
    designId: '80286',
    subcategory: SUB_BEAM_BENT,
    connectors: [
      axleHole('hole_0', '角十字穴', [0, 0, 0]),
      pinHole('hole_1', '短辺ピン穴', [STUD_PITCH, 0, 0]),
      pinHole('hole_2', '長辺ピン穴 #1', [0, STUD_PITCH, 0]),
      pinHole('hole_3', '長辺ピン穴 #2', [0, 2 * STUD_PITCH, 0]),
      pinHole('hole_4', '長辺ピン穴 #3', [0, 3 * STUD_PITCH, 0]),
      pinHole('hole_5', '長辺端ピン穴', [0, 4 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'quarter_ellipse_beam', armAStuds: 2, armBStuds: 5, thin: false },
  },
  // Authentic LEGO 99773 (99773.dat): Thin 3x5 Triangle Type 2
  {
    id: 'beam_triangle_3x5_thin_v2',
    name: 'リフトアーム 3 x 5 薄型 トライアングル Type 2（99773）',
    category: 'beam',
    lengthStuds: 5,
    catalogNumber: 502,
    designId: '99773',
    subcategory: SUB_BEAM_THIN,
    connectors: [
      axleHole('hole_0', '左頂点十字穴', [-2 * STUD_PITCH, -STUD_PITCH, 0]),
      pinHole('hole_1', '底辺穴 #2', [-STUD_PITCH, -STUD_PITCH, 0]),
      pinHole('hole_2', '底辺中央穴', [0, -STUD_PITCH, 0]),
      pinHole('hole_3', '底辺穴 #4', [STUD_PITCH, -STUD_PITCH, 0]),
      axleHole('hole_4', '右頂点十字穴', [2 * STUD_PITCH, -STUD_PITCH, 0]),
      pinHole('hole_5', '上頂点ピン穴', [0, STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'triangle_beam', thin: true, variant: 'cutout_v2' },
  },
  // Authentic LEGO 32125 (32125.dat): 3-Blade Rotor Hub
  {
    id: 'beam_3_blade_rotor_32125',
    name: 'テクニック 3ブレード ローターハブ（32125）',
    category: 'beam',
    lengthStuds: 5,
    catalogNumber: 503,
    designId: '32125',
    subcategory: SUB_FRAME,
    connectors: [
      axleHole('center', '中心十字穴', [0, 0, 0]),
      ...[0, 1, 2].flatMap((arm) => {
        const ang = (arm * Math.PI * 2) / 3;
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        return [
          pinHole(`arm_${arm}_0`, `アーム${arm + 1} 内側穴`, [c * 1.5 * STUD_PITCH, s * 1.5 * STUD_PITCH, 0]),
          pinHole(`arm_${arm}_1`, `アーム${arm + 1} 外側穴`, [c * 2.5 * STUD_PITCH, s * 2.5 * STUD_PITCH, 0]),
        ];
      }),
    ],
    geometrySpec: { kind: 'rotor_3blade_32125' },
  },
  // #54
  {
    id: 'frame_3x5_H',
    name: 'Hフレーム 3 x 5（中央垂直穴付き・14720）',
    category: 'frame',
    lengthStuds: 5,
    catalogNumber: 54,
    designId: '14720',
    elementId: '6055623',
    subcategory: SUB_FRAME,
    connectors: [
      // Authentic LEGO 14720 (14720.dat): two 3L Z-holed end beams (y=+-2) + 3L X-holed central spine (x=0, y=-1..1)
      ...[-1, 0, 1].flatMap((x, xi) => [
        pinHole(`hole_t_${xi}`, `上ビーム穴 #${xi + 1}`, [x * STUD_PITCH, 2 * STUD_PITCH, 0]),
        pinHole(`hole_b_${xi}`, `下ビーム穴 #${xi + 1}`, [x * STUD_PITCH, -2 * STUD_PITCH, 0]),
      ]),
      ...[-1, 0, 1].map((y, yi) =>
        pinHole(`hole_c_${yi}`, `中央垂直穴 #${yi + 1} (X)`, [0, y * STUD_PITCH, 0], [1, 0, 0], [0, 1, 0]),
      ),
    ],
    geometrySpec: { kind: 'h_frame', rows: 5 },
  },
  // #61 (Authentic LEGO 6575 Technic Cam: thin 4mm eccentric cam lobe)
  {
    id: 'crank_cam',
    name: 'テクニック カム（6575）',
    category: 'frame',
    lengthStuds: 2,
    catalogNumber: 61,
    designId: '6575',
    subcategory: SUB_FRAME,
    connectors: [
      axleHole('axle_center', '中心アクスル穴', [-STUD_PITCH / 2, 0, 0]),
      pinHole('pin_offset', '偏心ピン穴', [STUD_PITCH / 2, 0, 0]),
    ],
    geometrySpec: { kind: 'crank_cam', thin: true },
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
];

export const BEAMS_AND_FRAMES_PARTS: PartDefinition[] = [
  ...createPartsFromSpecs(BEAM_SPECS),
  ...CUSTOM_BEAMS_AND_FRAMES,
];
