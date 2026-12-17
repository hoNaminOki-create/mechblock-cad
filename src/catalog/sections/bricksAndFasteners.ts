import type { PartDefinition } from '../../types/cad';
import { createPartsFromSpecs, type ParametricPartSpec } from '../partFactory';

const SUB_BRICK = 'テクニックブロック・プレート';
const SUB_AXLE = 'アクスル（十字軸）';
const SUB_PIN = 'ピン（コネクターペグ）';
const SUB_BUSH = 'ブッシュ・スペーサー';

const BRICKS_AND_FASTENERS_SPECS: ParametricPartSpec[] = [
  // 5. テクニックブロック（ポッチ＋穴付き） #64 - #93
  { kind: 'holed_brick', id: 'brick_1x1_hole', name: 'テクニックブロック 1 x 1（丸穴）', lengthStuds: 1, catalogNumber: 64, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x2_hole', name: 'テクニックブロック 1 x 2（丸穴×1）', lengthStuds: 2, catalogNumber: 65, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x2_2holes', name: 'テクニックブロック 1 x 2（丸穴×2）', lengthStuds: 2, holeLayout: 'on_studs', catalogNumber: 66, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x2_axle', name: 'テクニックブロック 1 x 2（十字穴×1）', lengthStuds: 2, holeLayout: 'center_axle', catalogNumber: 67, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x4_holes', name: 'テクニックブロック 1 x 4（丸穴×3）', lengthStuds: 4, catalogNumber: 68, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x6_holes', name: 'テクニックブロック 1 x 6（丸穴×5）', lengthStuds: 6, catalogNumber: 69, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x8_holes', name: 'テクニックブロック 1 x 8（丸穴×7）', lengthStuds: 8, catalogNumber: 70, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x10_holes', name: 'テクニックブロック 1 x 10（丸穴×9）', lengthStuds: 10, catalogNumber: 71, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x12_holes', name: 'テクニックブロック 1 x 12（丸穴×11）', lengthStuds: 12, catalogNumber: 72, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x14_holes', name: 'テクニックブロック 1 x 14（丸穴×13）', lengthStuds: 14, catalogNumber: 73, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x16_holes', name: 'テクニックブロック 1 x 16（丸穴×15）', lengthStuds: 16, catalogNumber: 74, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_2x2_hole', name: 'テクニックブロック 2 x 2（ピン穴付き）', widthStuds: 2, lengthStuds: 2, catalogNumber: 75, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_2x2_ball', name: 'テクニックブロック 2 x 2（ボールジョイント付き）', widthStuds: 2, lengthStuds: 2, holeLayout: 'ball', catalogNumber: 76, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_2x2_socket', name: 'テクニックブロック 2 x 2（ソケット付き）', widthStuds: 2, lengthStuds: 2, holeLayout: 'socket', catalogNumber: 77, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_2x4_holes', name: 'テクニックブロック 2 x 4（丸穴×3）', widthStuds: 2, lengthStuds: 4, catalogNumber: 78, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_2x6_holes', name: 'テクニックブロック 2 x 6（丸穴×5）', widthStuds: 2, lengthStuds: 6, catalogNumber: 79, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x2_pin', name: 'テクニックブロック 1 x 2（ピン付き・片側）', lengthStuds: 2, holeLayout: 'side_pin', catalogNumber: 80, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x2_double_pin', name: 'テクニックブロック 1 x 2（ピン付き・両側）', lengthStuds: 2, holeLayout: 'double_side_pin', catalogNumber: 81, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x2_vertical_axle', name: 'テクニックブロック 1 x 2（クロス穴・垂直）', lengthStuds: 2, holeLayout: 'vertical_axle', catalogNumber: 82, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_2x2_turntable_base', name: 'テクニックブロック 2 x 2（ターンテーブルベース用）', widthStuds: 2, lengthStuds: 2, holeLayout: 'turntable_base', catalogNumber: 83, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_4x6_open', name: 'テクニックブロック 4 x 6（オープンセンター）', widthStuds: 4, lengthStuds: 6, holeLayout: 'open_frame', catalogNumber: 84, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_1x2_holes', name: 'テクニックプレート 1 x 2（丸穴×1）', widthStuds: 1, lengthStuds: 2, catalogNumber: 85, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_1x3_holes', name: 'テクニックプレート 1 x 3（丸穴×2）', widthStuds: 1, lengthStuds: 3, catalogNumber: 86, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_1x4_holes', name: 'テクニックプレート 1 x 4（丸穴×3）', widthStuds: 1, lengthStuds: 4, catalogNumber: 87, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_1x6_holes', name: 'テクニックプレート 1 x 6（丸穴×5）', widthStuds: 1, lengthStuds: 6, catalogNumber: 88, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_1x8_holes', name: 'テクニックプレート 1 x 8（丸穴×7）', widthStuds: 1, lengthStuds: 8, catalogNumber: 89, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_1x10_holes', name: 'テクニックプレート 1 x 10（丸穴×9）', widthStuds: 1, lengthStuds: 10, catalogNumber: 90, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_2x4_holes', name: 'テクニックプレート 2 x 4（丸穴×3）', widthStuds: 2, lengthStuds: 4, catalogNumber: 91, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_2x6_holes', name: 'テクニックプレート 2 x 6（丸穴×5）', widthStuds: 2, lengthStuds: 6, catalogNumber: 92, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_2x8_holes', name: 'テクニックプレート 2 x 8（丸穴×7）', widthStuds: 2, lengthStuds: 8, catalogNumber: 93, subcategory: SUB_BRICK },

  // 6. アクスル（十字軸） #94 - #116
  { kind: 'axle', lengthStuds: 2, id: 'axle_2L', name: 'アクスル 2L（溝付き）', grooved: true, catalogNumber: 94, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 3, id: 'axle_3L', name: 'アクスル 3L', catalogNumber: 95, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 4, id: 'axle_4L', name: 'アクスル 4L', catalogNumber: 96, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 5, id: 'axle_5L', name: 'アクスル 5L', catalogNumber: 97, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 6, id: 'axle_6L', name: 'アクスル 6L', catalogNumber: 98, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 7, id: 'axle_7L', name: 'アクスル 7L', catalogNumber: 99, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 8, id: 'axle_8L', name: 'アクスル 8L', catalogNumber: 100, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 9, id: 'axle_9L', name: 'アクスル 9L', catalogNumber: 101, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 10, id: 'axle_10L', name: 'アクスル 10L', catalogNumber: 102, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 12, id: 'axle_12L', name: 'アクスル 12L', catalogNumber: 103, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 16, id: 'axle_16L', name: 'アクスル 16L', catalogNumber: 104, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 32, id: 'axle_32L', name: 'アクスル 32L', catalogNumber: 105, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 3, id: 'axle_3L_stop', name: 'ストッパー付きアクスル 3L', hasStop: true, catalogNumber: 106, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 4, id: 'axle_4L_stop', name: 'ストッパー付きアクスル 4L', hasStop: true, catalogNumber: 107, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 5.5, id: 'axle_5_5L_stop', name: 'ストッパー付きアクスル 5.5L（中間ストッパー）', hasStop: true, centerStop: true, catalogNumber: 108, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 8, id: 'axle_8L_stop', name: 'ストッパー付きアクスル 8L', hasStop: true, catalogNumber: 109, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 3, id: 'axle_3L_stud', name: 'スタッド付きアクスル 3L', hasStudEnd: true, catalogNumber: 110, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 7, flex: true, id: 'flex_axle_7L', name: 'フレックスアクスル 7L', catalogNumber: 111, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 11, flex: true, id: 'flex_axle_11L', name: 'フレックスアクスル 11L', catalogNumber: 112, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 12, flex: true, id: 'flex_axle_12L', name: 'フレックスアクスル 12L', catalogNumber: 113, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 14, flex: true, id: 'flex_axle_14L', name: 'フレックスアクスル 14L', catalogNumber: 114, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 16, flex: true, id: 'flex_axle_16L', name: 'フレックスアクスル 16L', catalogNumber: 115, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 19, flex: true, id: 'flex_axle_19L', name: 'フレックスアクスル 19L', catalogNumber: 116, subcategory: SUB_AXLE },

  // 7. ピン（コネクターペグ） #117 - #138
  { kind: 'pin', id: 'pin_2L', name: 'ピン 2L（摩擦あり）', lengthStuds: 2, variant: 'standard', friction: true, catalogNumber: 117, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_2L_smooth', name: 'ピン 2L（摩擦なし）', lengthStuds: 2, variant: 'standard', friction: false, catalogNumber: 118, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3L', name: 'ピン 3L（摩擦あり）', lengthStuds: 3, variant: 'standard', friction: true, catalogNumber: 119, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3L_smooth', name: 'ピン 3L（摩擦なし）', lengthStuds: 3, variant: 'standard', friction: false, catalogNumber: 120, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3L_bush', name: 'ピン 3L（ブッシュ付き・摩擦あり）', lengthStuds: 3, variant: 'long_bush', hasStop: true, friction: true, catalogNumber: 121, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3L_bush_smooth', name: 'ピン 3L（ブッシュ付き・摩擦なし）', lengthStuds: 3, variant: 'long_bush', hasStop: true, friction: false, catalogNumber: 122, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3_4', name: 'ピン 3/4（摩擦なし）', lengthStuds: 1.5, variant: 'three_quarter', friction: false, catalogNumber: 123, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_half_smooth', name: 'ハーフピン（スタッド付き・摩擦なし）', lengthStuds: 1.5, variant: 'half', friction: false, catalogNumber: 124, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_half', name: 'スタッド付きピン（摩擦あり）', lengthStuds: 1.5, variant: 'half', friction: true, catalogNumber: 125, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_with_axle', name: '十字軸付きピン 2L（摩擦あり）', lengthStuds: 2, variant: 'axle_pin', friction: true, catalogNumber: 126, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_2L_axle_smooth', name: '十字軸付きピン 2L（摩擦なし）', lengthStuds: 2, variant: 'axle_pin', friction: false, catalogNumber: 127, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3L_axle_2L', name: '十字軸付きロングピン 3L（アクスル2L＋ピン1L）', lengthStuds: 3, variant: 'axle_pin_3L_2a', catalogNumber: 128, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3L_axle_1L', name: '十字軸付きロングピン 3L（アクスル1L＋ピン2L）', lengthStuds: 3, variant: 'axle_pin_3L_1a', catalogNumber: 129, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_towball', name: 'ボール付きピン（摩擦あり）', lengthStuds: 2, variant: 'towball', friction: true, catalogNumber: 130, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_towball_smooth', name: 'ボール付きピン（摩擦なし）', lengthStuds: 2, variant: 'towball', friction: false, catalogNumber: 131, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_bar_3L', name: 'バー付きピン（3Lバー）', lengthStuds: 3, variant: 'bar_3L', catalogNumber: 132, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_clip', name: 'クリップ付きピン', lengthStuds: 2, variant: 'clip', catalogNumber: 133, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_double_1x2_plate', name: 'ダブルピン（1x2 プレート状ベース）', lengthStuds: 2, variant: 'double_plate', catalogNumber: 134, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_double_3L_hole', name: 'ダブルピン（3L ピン穴付き）', lengthStuds: 3, variant: 'double_3L_hole', catalogNumber: 135, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_axle_mid_hole', name: '十字軸付きピン（中央ピン穴付き）', lengthStuds: 2, variant: 'axle_mid_hole', catalogNumber: 136, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_rubber_axle', name: 'ラバーピン（アクスル付き）', lengthStuds: 2, variant: 'rubber_axle', catalogNumber: 137, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_1_5L', name: 'ピン 1.5L（片側ハーフ）', lengthStuds: 1.5, variant: 'pin_1_5L', catalogNumber: 138, subcategory: SUB_PIN },

  // 8. ブッシュ・スペーサー #139 - #144
  { kind: 'bush', id: 'bush_1L', name: 'ブッシュ 1L', lengthStuds: 1, outerDiameterStuds: 0.9, holeType: 'AXLE_HOLE', catalogNumber: 139, subcategory: SUB_BUSH },
  { kind: 'bush', id: 'bush_half', name: 'ハーフブッシュ 0.5L', lengthStuds: 0.5, outerDiameterStuds: 0.9, holeType: 'AXLE_HOLE', catalogNumber: 140, subcategory: SUB_BUSH },
  { kind: 'bush', id: 'bush_half_toothed', name: '歯付きハーフブッシュ', lengthStuds: 0.5, outerDiameterStuds: 0.95, holeType: 'AXLE_HOLE', toothed: true, catalogNumber: 141, subcategory: SUB_BUSH },
  { kind: 'bush', id: 'bush_axle_conn_pin_hole', name: 'アクスルコネクター・ブッシュ（ピン穴付き）', lengthStuds: 2, outerDiameterStuds: 0.95, holeType: 'AXLE_HOLE', pinHole: true, catalogNumber: 142, subcategory: SUB_BUSH },
  { kind: 'bush', id: 'bush_rubber', name: 'ラバーブッシュ（ダンパー用）', lengthStuds: 1, outerDiameterStuds: 1.0, holeType: 'AXLE_HOLE', rubber: true, catalogNumber: 143, subcategory: SUB_BUSH },
  { kind: 'bush', id: 'spacer_ring_3L', name: 'スペーサーリング（3L チューブ状）', lengthStuds: 3, outerDiameterStuds: 0.9, holeType: 'PIN_HOLE', isSpacer: true, catalogNumber: 144, subcategory: SUB_BUSH },
];

export const BRICKS_AND_FASTENERS_PARTS: PartDefinition[] = createPartsFromSpecs(
  BRICKS_AND_FASTENERS_SPECS,
);
