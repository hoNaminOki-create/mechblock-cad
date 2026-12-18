import type { PartDefinition } from '../../types/cad';
import { createPartsFromSpecs, type ParametricPartSpec } from '../partFactory';

const SUB_BRICK = 'テクニックブロック・プレート';
const SUB_AXLE = 'アクスル（十字軸）';
const SUB_PIN = 'ピン（コネクターペグ）';
const SUB_BUSH = 'ブッシュ・スペーサー';

const BRICKS_AND_FASTENERS_SPECS: ParametricPartSpec[] = [
  // 5. テクニックブロック（ポッチ＋穴付き） #64 - #93
  { kind: 'holed_brick', id: 'brick_1x1_hole', name: 'テクニックブロック 1 x 1（丸穴）', lengthStuds: 1, catalogNumber: 64, designId: '6541', elementId: '4211412', subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x1_axle', name: 'テクニック ブロック 1 x 1（軸穴・6327811）', lengthStuds: 1, holeLayout: 'center_axle', catalogNumber: 462, designId: '73230', elementId: '6327811', subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x2_hole', name: 'テクニックブロック 1 x 2（丸穴×1）', lengthStuds: 2, catalogNumber: 65, designId: '3700', elementId: '4211413', subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x2_2holes', name: 'テクニックブロック 1 x 2（丸穴×2）', lengthStuds: 2, holeLayout: 'on_studs', catalogNumber: 66, designId: '32000', elementId: '4211440', subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x2_axle', name: 'テクニックブロック 1 x 2（十字穴×1）', lengthStuds: 2, holeLayout: 'center_axle', catalogNumber: 67, designId: '32064', elementId: '4211441', subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x4_holes', name: 'テクニックブロック 1 x 4（丸穴×3）', lengthStuds: 4, catalogNumber: 68, designId: '3701', elementId: '4211414', subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x6_holes', name: 'テクニックブロック 1 x 6（丸穴×5）', lengthStuds: 6, catalogNumber: 69, designId: '3894', elementId: '4211415', subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x8_holes', name: 'テクニックブロック 1 x 8（丸穴×7）', lengthStuds: 8, catalogNumber: 70, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x10_holes', name: 'テクニックブロック 1 x 10（丸穴×9）', lengthStuds: 10, catalogNumber: 71, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x12_holes', name: 'テクニックブロック 1 x 12（丸穴×11）', lengthStuds: 12, catalogNumber: 72, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x14_holes', name: 'テクニックブロック 1 x 14（丸穴×13）', lengthStuds: 14, catalogNumber: 73, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x16_holes', name: 'テクニックブロック 1 x 16（丸穴×15）', lengthStuds: 16, catalogNumber: 74, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_2x2_hole', name: 'テクニックブロック 2 x 2（ピン穴付き）', widthStuds: 2, lengthStuds: 2, catalogNumber: 75, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_2x2_ball', name: 'テクニックブロック 2 x 2（ボールジョイント付き）', widthStuds: 2, lengthStuds: 2, holeLayout: 'ball', catalogNumber: 76, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_2x2_socket', name: 'テクニックブロック 2 x 2（ソケット付き）', widthStuds: 2, lengthStuds: 2, holeLayout: 'socket', catalogNumber: 77, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x2_pin', name: 'テクニックブロック 1 x 2（ピン付き・片側）', lengthStuds: 2, holeLayout: 'side_pin', catalogNumber: 80, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x2_double_pin', name: 'テクニックブロック 1 x 2（ピン付き・両側）', lengthStuds: 2, holeLayout: 'double_side_pin', catalogNumber: 81, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_1x2_vertical_axle', name: 'テクニックブロック 1 x 2（クロス穴・垂直）', lengthStuds: 2, holeLayout: 'vertical_axle', catalogNumber: 82, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_2x2_turntable_base', name: 'テクニックブロック 2 x 2（ターンテーブルベース用）', widthStuds: 2, lengthStuds: 2, holeLayout: 'turntable_base', catalogNumber: 83, subcategory: SUB_BRICK },
  { kind: 'holed_brick', id: 'brick_4x6_open', name: 'テクニックブロック 4 x 6（オープンセンター）', widthStuds: 4, lengthStuds: 6, holeLayout: 'open_frame', catalogNumber: 84, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_1x4_holes', name: 'テクニックプレート 1 x 4（丸穴×3）', widthStuds: 1, lengthStuds: 4, catalogNumber: 87, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_1x6_holes', name: 'テクニックプレート 1 x 6（丸穴×5）', widthStuds: 1, lengthStuds: 6, catalogNumber: 88, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_1x8_holes', name: 'テクニックプレート 1 x 8（丸穴×7）', widthStuds: 1, lengthStuds: 8, catalogNumber: 89, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_2x4_holes', name: 'テクニックプレート 2 x 4（丸穴×3）', widthStuds: 2, lengthStuds: 4, catalogNumber: 91, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_2x6_holes', name: 'テクニックプレート 2 x 6（丸穴×5）', widthStuds: 2, lengthStuds: 6, catalogNumber: 92, subcategory: SUB_BRICK },
  { kind: 'holed_plate', id: 'plate_2x8_holes', name: 'テクニックプレート 2 x 8（丸穴×7）', widthStuds: 2, lengthStuds: 8, catalogNumber: 93, subcategory: SUB_BRICK },

  // 6. アクスル（十字軸） #94 - #116
  { kind: 'axle', lengthStuds: 2, id: 'axle_2L', name: 'アクスル 2L（溝付き）', grooved: true, catalogNumber: 94, designId: '32062', elementId: '4142865', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 3, id: 'axle_3L', name: 'アクスル 3L', catalogNumber: 95, designId: '4519', elementId: '4211815', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 4, id: 'axle_4L', name: 'アクスル 4L', catalogNumber: 96, designId: '3705', elementId: '370526', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 5, id: 'axle_5L', name: 'アクスル 5L', catalogNumber: 97, designId: '32073', elementId: '4211639', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 6, id: 'axle_6L', name: 'アクスル 6L', catalogNumber: 98, designId: '3706', elementId: '370626', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 7, id: 'axle_7L', name: 'アクスル 7L', catalogNumber: 99, designId: '44294', elementId: '4211805', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 8, id: 'axle_8L', name: 'アクスル 8L', catalogNumber: 100, designId: '3707', elementId: '370726', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 9, id: 'axle_9L', name: 'アクスル 9L', catalogNumber: 101, designId: '60485', elementId: '4535768', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 10, id: 'axle_10L', name: 'アクスル 10L', catalogNumber: 102, designId: '3737', elementId: '373726', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 12, id: 'axle_12L', name: 'アクスル 12L', catalogNumber: 103, designId: '3708', elementId: '370826', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 16, id: 'axle_16L', name: 'アクスル 16L', catalogNumber: 104, designId: '50451', elementId: '4221970', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 32, id: 'axle_32L', name: 'アクスル 32L', catalogNumber: 105, designId: '50450', elementId: '4221971', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 3, id: 'axle_3L_stop', name: 'ストッパー付きアクスル 3L', hasStop: true, catalogNumber: 106, designId: '24316', elementId: '6130007', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 4, id: 'axle_4L_stop', name: 'ストッパー付きアクスル 4L', hasStop: true, catalogNumber: 107, designId: '87083', elementId: '4560177', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 5.5, id: 'axle_5_5L_stop', name: 'ストッパー付きアクスル 5.5L（中間ストッパー）', hasStop: true, centerStop: true, catalogNumber: 108, designId: '32209', elementId: '4211563', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 8, id: 'axle_8L_stop', name: 'ストッパー付きアクスル 8L', hasStop: true, catalogNumber: 109, designId: '55013', elementId: '4508553', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 3, id: 'axle_3L_stud', name: 'スタッド付きアクスル 3L', hasStudEnd: true, catalogNumber: 110, designId: '6587', elementId: '4109810', subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 7, flex: true, id: 'flex_axle_7L', name: 'フレックスアクスル 7L', catalogNumber: 111, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 11, flex: true, id: 'flex_axle_11L', name: 'フレックスアクスル 11L', catalogNumber: 112, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 12, flex: true, id: 'flex_axle_12L', name: 'フレックスアクスル 12L', catalogNumber: 113, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 14, flex: true, id: 'flex_axle_14L', name: 'フレックスアクスル 14L', catalogNumber: 114, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 16, flex: true, id: 'flex_axle_16L', name: 'フレックスアクスル 16L', catalogNumber: 115, subcategory: SUB_AXLE },
  { kind: 'axle', lengthStuds: 19, flex: true, id: 'flex_axle_19L', name: 'フレックスアクスル 19L', catalogNumber: 116, subcategory: SUB_AXLE },

  // 7. ピン（コネクターペグ） #117 - #138 + Doc 4560175 / 4211888 / 65098
  { kind: 'pin', id: 'pin_2L', name: 'テクニック ピン 2L（摩擦あり・4121715）', lengthStuds: 2, variant: 'standard', friction: true, catalogNumber: 117, designId: '2780', elementId: '4121715', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_2L_smooth', name: 'テクニック ピン 2L（摩擦なし・4211807）', lengthStuds: 2, variant: 'standard', friction: false, catalogNumber: 118, designId: '3673', elementId: '4211807', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3L', name: 'テクニック ピン 3L（摩擦あり・4514553）', lengthStuds: 3, variant: 'standard', friction: true, catalogNumber: 119, designId: '6558', elementId: '4514553', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3L_smooth', name: 'テクニック ピン 3L（摩擦なし・4211860）', lengthStuds: 3, variant: 'standard', friction: false, catalogNumber: 120, designId: '32556', elementId: '4211860', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3L_bush', name: 'テクニック ピン 3L（ブッシュ付き・4211866）', lengthStuds: 3, variant: 'long_bush', hasStop: true, friction: true, catalogNumber: 121, designId: '32054', elementId: '4211866', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3L_center_hole', name: 'テクニック ピン 3L - センターピンホール (4560175)', lengthStuds: 3, variant: 'center_pin_hole', friction: true, catalogNumber: 460, designId: '87082', elementId: '4560175', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_double_32138', name: 'テクニック ピン 3L ダブル - 軸穴付き (4211888)', lengthStuds: 3, variant: 'double_axle_32138', friction: true, catalogNumber: 475, designId: '32138', elementId: '4211888', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_double_65098', name: 'テクニック ピン 3L ダブル - 強化版 (65098)', lengthStuds: 3, variant: 'double_axle_65098', friction: true, catalogNumber: 461, designId: '65098', elementId: '6315899', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3_4', name: 'テクニック ピン 3/4（摩擦なし・4140806）', lengthStuds: 1.5, variant: 'three_quarter', friction: false, catalogNumber: 123, designId: '32002', elementId: '4140806', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_half_smooth', name: 'テクニック ピン 1/2（摩擦なし・4211483）', lengthStuds: 1.5, variant: 'half', friction: false, catalogNumber: 124, designId: '4274', elementId: '4211483', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_half', name: 'テクニック ピン 1/2（摩擦あり・6008527）', lengthStuds: 1.5, variant: 'half', friction: true, catalogNumber: 125, designId: '89678', elementId: '6008527', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_with_axle', name: 'テクニック 十字軸 1L - フリクションピン (4206482)', lengthStuds: 2, variant: 'axle_pin', friction: true, catalogNumber: 126, designId: '43093', elementId: '4206482', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_2L_axle_smooth', name: 'テクニック 十字軸 1L - ピン摩擦なし (4211805)', lengthStuds: 2, variant: 'axle_pin', friction: false, catalogNumber: 127, designId: '3749', elementId: '4211805', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3L_axle_2L', name: 'テクニック 十字軸 2L - フリクションピン (6102991)', lengthStuds: 3, variant: 'axle_pin_3L_2a', catalogNumber: 128, designId: '18651', elementId: '6102991', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_3L_axle_1L', name: 'テクニック 十字軸 1L - 2Lフリクションピン (6031821)', lengthStuds: 3, variant: 'axle_pin_3L_1a', catalogNumber: 129, designId: '11214', elementId: '6031821', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_towball', name: 'ボール付きピン（摩擦あり・6628）', lengthStuds: 2, variant: 'towball', friction: true, catalogNumber: 130, designId: '6628', elementId: '4184169', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_towball_smooth', name: 'ボール付きピン（摩擦なし）', lengthStuds: 2, variant: 'towball', friction: false, catalogNumber: 131, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_bar_3L', name: 'バー付きピン（3Lバー）', lengthStuds: 3, variant: 'bar_3L', catalogNumber: 132, designId: '61184', elementId: '4542031', subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_double_1x2_plate', name: 'ダブルピン（1x2 プレート状ベース）', lengthStuds: 2, variant: 'double_plate', catalogNumber: 134, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_double_3L_hole', name: 'ダブルピン（3L ピン穴付き）', lengthStuds: 3, variant: 'double_3L_hole', catalogNumber: 135, subcategory: SUB_PIN },
  { kind: 'pin', id: 'pin_rubber_axle', name: 'ラバーピン（アクスル付き）', lengthStuds: 2, variant: 'rubber_axle', catalogNumber: 137, subcategory: SUB_PIN },

  // 8. ブッシュ・スペーサー #139 - #144
  { kind: 'bush', id: 'bush_1L', name: 'ブッシュ 1L', lengthStuds: 1, outerDiameterStuds: 0.9, holeType: 'AXLE_HOLE', catalogNumber: 139, designId: '3713', elementId: '4211622', subcategory: SUB_BUSH },
  { kind: 'bush', id: 'bush_half', name: 'ハーフブッシュ 0.5L', lengthStuds: 0.5, outerDiameterStuds: 0.9, holeType: 'AXLE_HOLE', catalogNumber: 140, designId: '4265c', elementId: '4239601', subcategory: SUB_BUSH },
  { kind: 'bush', id: 'bush_half_toothed', name: '歯付きハーフブッシュ', lengthStuds: 0.5, outerDiameterStuds: 0.95, holeType: 'AXLE_HOLE', toothed: true, catalogNumber: 141, subcategory: SUB_BUSH },
  { kind: 'bush', id: 'bush_axle_conn_pin_hole', name: 'アクスルコネクター・ブッシュ（ピン穴付き）', lengthStuds: 2, outerDiameterStuds: 0.95, holeType: 'AXLE_HOLE', pinHole: true, catalogNumber: 142, subcategory: SUB_BUSH },
  { kind: 'bush', id: 'bush_rubber', name: 'ラバーブッシュ（ダンパー用）', lengthStuds: 1, outerDiameterStuds: 1.0, holeType: 'AXLE_HOLE', rubber: true, catalogNumber: 143, subcategory: SUB_BUSH },
];

export const BRICKS_AND_FASTENERS_PARTS: PartDefinition[] = createPartsFromSpecs(
  BRICKS_AND_FASTENERS_SPECS,
);
