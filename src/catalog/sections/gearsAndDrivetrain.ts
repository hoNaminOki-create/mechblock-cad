import type { PartDefinition } from '../../types/cad';
import {
  axleHole,
  createPartsFromSpecs,
  gearTeethConn,
  pinHole,
  type ParametricPartSpec,
} from '../partFactory';

const STUD_PITCH = 8.0;
const SUB_GEAR = 'ギア（歯車）';
const SUB_DRIVETRAIN = '駆動伝達・トランスミッション・ターンテーブル';

const GEAR_SPECS: ParametricPartSpec[] = [
  // 10. ギア（歯車） #195 - #216
  { kind: 'gear', teeth: 8, id: 'gear_8T', name: '平歯車 8歯（8T）', catalogNumber: 195, designId: '10928', elementId: '6012451', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 12, id: 'gear_12T_flat', name: '平歯車 12歯（12T フラット・6327549）', catalogNumber: 473, designId: '69778', elementId: '6327549', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 16, id: 'gear_16T', name: '平歯車 16歯（16T）', catalogNumber: 196, designId: '94925', elementId: '4640536', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 20, id: 'gear_20T_flat', name: '平歯車 20歯（20T フラット・6327550）', catalogNumber: 474, designId: '69779', elementId: '6327550', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 24, id: 'gear_24T', name: '平歯車 24歯（24T）', catalogNumber: 197, designId: '3648', elementId: '4514558', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 40, id: 'gear_40T', name: '平歯車 40歯（40T）', catalogNumber: 198, designId: '3649', elementId: '4285634', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 12, doubleBevel: true, id: 'double_bevel_12T', name: 'ダブルベベルギア 12歯（12T）', catalogNumber: 199, designId: '32270', elementId: '4177431', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 20, doubleBevel: true, id: 'double_bevel_20T', name: 'ダブルベベルギア 20歯（20T）', catalogNumber: 200, designId: '32269', elementId: '4177430', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 28, doubleBevel: true, id: 'gear_28T', name: 'ダブルベベルギア 28歯（28T）', catalogNumber: 201, designId: '46372', elementId: '6093977', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 36, doubleBevel: true, id: 'double_bevel_36T', name: 'ダブルベベルギア 36歯（36T）', catalogNumber: 202, designId: '32498', elementId: '4211566', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 12, bevel: true, id: 'bevel_12T', name: 'シングルベベルギア 12歯（12T）', catalogNumber: 203, designId: '6589', elementId: '4565452', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 20, bevel: true, id: 'bevel_20T', name: 'シングルベベルギア 20歯（20T）', catalogNumber: 204, designId: '32198', elementId: '4514554', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 16, clutch: true, id: 'gear_clutch_16T', name: 'クラッチギア 16歯（16T・丸穴）', catalogNumber: 205, designId: '18946', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 20, clutch: true, id: 'gear_clutch_20T', name: 'クラッチギア 20歯（20T・丸穴）', catalogNumber: 206, designId: '35185', subcategory: SUB_GEAR },
  { kind: 'gear', teeth: 24, clutch: true, whiteClutch: true, id: 'gear_clutch_24T', name: 'クラッチギア 24歯（24T・白クラッチ内蔵）', catalogNumber: 207, designId: '60c01', subcategory: SUB_GEAR },
  // #210 - #212 custom (worm 2L, worm 1L, knob wheel)
  { kind: 'gear', teeth: 24, crown: true, id: 'crown_24T', name: 'クラウンギア 24歯（24T）', catalogNumber: 216, subcategory: SUB_GEAR },
];

function makeGearRack(
  id: string,
  name: string,
  lengthStuds: number,
  catalogNumber: number,
): PartDefinition {
  const connectors = [];
  const halfSpan = (lengthStuds - 1) / 2;
  for (let i = 0; i < lengthStuds; i += 2) {
    connectors.push(
      pinHole(`hole_${i}`, `マウント穴 #${i + 1}`, [(i - halfSpan) * STUD_PITCH, -2.0, 0]),
    );
  }
  return {
    id,
    name,
    category: 'gear',
    lengthStuds,
    catalogNumber,
    subcategory: SUB_GEAR,
    connectors,
    geometrySpec: { kind: 'gear_rack' },
  };
}

function makeTurntable(
  id: string,
  name: string,
  teeth: number,
  lengthStuds: number,
  mountRadiusStuds: number,
  catalogNumber: number,
): PartDefinition {
  const r = mountRadiusStuds * STUD_PITCH;
  return {
    id,
    name,
    category: 'gear',
    lengthStuds,
    catalogNumber,
    subcategory: SUB_DRIVETRAIN,
    connectors: [
      pinHole('center', '中心ピン穴', [0, 0, 0]),
      gearTeethConn(teeth, teeth / 2, `ターンテーブル外歯 (${teeth}T)`),
      pinHole('mount_0', 'フランジ穴 #1', [r, r, 0]),
      pinHole('mount_1', 'フランジ穴 #2', [-r, r, 0]),
      pinHole('mount_2', 'フランジ穴 #3', [-r, -r, 0]),
      pinHole('mount_3', 'フランジ穴 #4', [r, -r, 0]),
    ],
    geometrySpec: { kind: 'turntable', teeth },
  };
}

const CUSTOM_GEARS_AND_DRIVETRAIN: PartDefinition[] = [
  // #210 - #212
  {
    id: 'gear_worm',
    name: 'ウォームギア 2L（従来型）',
    category: 'gear',
    lengthStuds: 2,
    catalogNumber: 210,
    subcategory: SUB_GEAR,
    connectors: [
      axleHole('center', '中心アクスル穴', [0, 0, 0]),
      gearTeethConn(1, 4.5, 'ウォーム歯 (2L)'),
    ],
    geometrySpec: { kind: 'worm_gear', lengthStuds: 2 },
  },
  {
    id: 'gear_worm_1L',
    name: 'ウォームギア 1L（小型）',
    category: 'gear',
    lengthStuds: 1,
    catalogNumber: 211,
    subcategory: SUB_GEAR,
    connectors: [
      axleHole('center', '中心アクスル穴', [0, 0, 0]),
      gearTeethConn(1, 4.5, 'ウォーム歯 (1L)'),
    ],
    geometrySpec: { kind: 'worm_gear', lengthStuds: 1 },
  },
  {
    id: 'knob_wheel',
    name: 'ノブホイール（4歯・90度伝達用）',
    category: 'gear',
    lengthStuds: 2,
    catalogNumber: 212,
    subcategory: SUB_GEAR,
    connectors: [
      axleHole('center', '中心アクスル穴', [0, 0, 0]),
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
  },

  // #217 - #223 Racks & Housing
  makeGearRack('gear_rack_4L', 'ラックギア 1 x 4', 4, 217),
  makeGearRack('gear_rack_7L', 'ラックギア 1 x 7（ハウジング付き）', 7, 218),
  makeGearRack('gear_rack_13L', 'ラックギア 1 x 13（ピン穴付き）', 13, 220),
  makeGearRack('gear_rack_14L', 'ラックギア 1 x 14（ピン穴付き）', 14, 221),
  {
    id: 'gear_banana_35T',
    name: 'カーブラックギア（11 x 11 円弧状）',
    category: 'gear',
    lengthStuds: 5,
    catalogNumber: 222,
    subcategory: SUB_GEAR,
    connectors: [
      pinHole('hole_0', '端ピン穴 A', [4 * STUD_PITCH, 0, 0]),
      pinHole('hole_1', '端ピン穴 B', [0, 4 * STUD_PITCH, 0]),
      pinHole('hole_mid', '中間ピン穴', [2.8 * STUD_PITCH, 2.8 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'banana_gear' },
  },
  {
    id: 'rack_housing_2x4',
    name: 'ラックギアハウジング 2 x 4',
    category: 'gear',
    lengthStuds: 4,
    catalogNumber: 223,
    subcategory: SUB_GEAR,
    connectors: [
      pinHole('hole_0', 'マウント穴 1', [-1.5 * STUD_PITCH, 0, 0]),
      pinHole('hole_1', 'マウント穴 2', [1.5 * STUD_PITCH, 0, 0]),
      axleHole('axle_pinion', 'ピニオン軸穴', [0, 0, 0], [0, 1, 0], [0, 0, 1]),
    ],
    geometrySpec: { kind: 'rack_housing' },
  },

  // 11. 駆動伝達・トランスミッション・ターンテーブル #224 - #248
  {
    id: 'gear_diff_24_16',
    name: 'デファレンシャルギア（24T/16T 3L幅）',
    category: 'gear',
    lengthStuds: 4,
    catalogNumber: 224,
    subcategory: SUB_DRIVETRAIN,
    connectors: [
      axleHole('axle_l', '出力アクスル穴 左', [0, 0, -1.4 * STUD_PITCH]),
      axleHole('axle_r', '出力アクスル穴 右', [0, 0, 1.4 * STUD_PITCH]),
      gearTeethConn(24, 12, 'リングギア (24T)'),
    ],
    geometrySpec: { kind: 'differential', teeth: 24 },
  },
  {
    id: 'gear_diff_28T',
    name: 'デファレンシャルギア（28T 新型・ベベル内蔵）',
    category: 'gear',
    lengthStuds: 4,
    catalogNumber: 225,
    subcategory: SUB_DRIVETRAIN,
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
    id: 'driving_ring_2L',
    name: 'ドライビングリング 2L（旧型）',
    category: 'gear',
    lengthStuds: 2,
    catalogNumber: 227,
    subcategory: SUB_DRIVETRAIN,
    connectors: [axleHole('center', 'スライドアクスル穴', [0, 0, 0])],
    geometrySpec: { kind: 'driving_ring', lengthStuds: 2 },
  },
  {
    id: 'driving_ring_3L',
    name: 'ドライビングリング 3L（新型）',
    category: 'gear',
    lengthStuds: 3,
    catalogNumber: 228,
    subcategory: SUB_DRIVETRAIN,
    connectors: [axleHole('center', 'スライドアクスル穴', [0, 0, 0])],
    geometrySpec: { kind: 'driving_ring', lengthStuds: 3 },
  },
  {
    id: 'driving_ring_conn_3L',
    name: 'ドライビングリング・コネクター 3L',
    category: 'gear',
    lengthStuds: 3,
    catalogNumber: 230,
    subcategory: SUB_DRIVETRAIN,
    connectors: [axleHole('center', '中心アクスル穴', [0, 0, 0])],
    geometrySpec: { kind: 'driving_ring_extender', lengthStuds: 3 },
  },
  {
    id: 'driving_ring_extender',
    name: 'ドライビングリング・エクステンダー',
    category: 'gear',
    lengthStuds: 1,
    catalogNumber: 231,
    subcategory: SUB_DRIVETRAIN,
    connectors: [axleHole('center', '中心アクスル穴', [0, 0, 0])],
    geometrySpec: { kind: 'driving_ring_extender', lengthStuds: 1 },
  },
  {
    id: 'changeover_catch',
    name: 'チェンジオーバーキャッチ（シフトフォーク）',
    category: 'gear',
    lengthStuds: 3,
    catalogNumber: 232,
    subcategory: SUB_DRIVETRAIN,
    connectors: [
      axleHole('pivot', 'シフト軸穴', [0, 0, 0]),
      pinHole('lever', 'レバーピン穴', [0, 2 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'gear_shifter', variant: 'catch' },
  },
  {
    id: 'rotary_catch',
    name: 'ロータリーキャッチ（ドラムシフター用）',
    category: 'gear',
    lengthStuds: 2,
    catalogNumber: 233,
    subcategory: SUB_DRIVETRAIN,
    connectors: [axleHole('center', 'カム軸穴', [0, 0, 0])],
    geometrySpec: { kind: 'gear_shifter', variant: 'rotary' },
  },
  {
    id: 'wave_selector',
    name: 'ウェーブセレクター（シフトドラム）',
    category: 'gear',
    lengthStuds: 3,
    catalogNumber: 234,
    subcategory: SUB_DRIVETRAIN,
    connectors: [axleHole('center', 'ドラム軸穴', [0, 0, 0])],
    geometrySpec: { kind: 'wave_selector' },
  },
  {
    id: 'gearbox_housing_2x4',
    name: 'ギアボックスハウジング（2 x 4）',
    category: 'gear',
    lengthStuds: 4,
    catalogNumber: 235,
    subcategory: SUB_DRIVETRAIN,
    connectors: [
      pinHole('hole_0', '角穴 1', [-1.5 * STUD_PITCH, -0.5 * STUD_PITCH, 0]),
      pinHole('hole_1', '角穴 2', [1.5 * STUD_PITCH, -0.5 * STUD_PITCH, 0]),
      pinHole('hole_2', '角穴 3', [-1.5 * STUD_PITCH, 0.5 * STUD_PITCH, 0]),
      pinHole('hole_3', '角穴 4', [1.5 * STUD_PITCH, 0.5 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'gearbox_housing' },
  },
  makeTurntable('turntable_28T', 'ターンテーブル 小（28T・上下セット）', 28, 4, 1, 236),
  makeTurntable('turntable_56T', 'ターンテーブル 大（56T・上下セット）', 56, 7, 2, 237),
  {
    id: 'chain_link',
    name: 'チェーンリンク（小）',
    category: 'gear',
    lengthStuds: 1,
    catalogNumber: 239,
    subcategory: SUB_DRIVETRAIN,
    connectors: [
      pinHole('link_a', 'リンク側 A', [-0.3 * STUD_PITCH, 0, 0]),
      pinHole('link_b', 'リンク側 B', [0.3 * STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'chain_link' },
  },
  {
    id: 'tread_link_5L',
    name: 'トレッドリンク（キャタピラ・幅広 5L）',
    category: 'gear',
    lengthStuds: 5,
    catalogNumber: 240,
    subcategory: SUB_DRIVETRAIN,
    connectors: [
      pinHole('link_a', 'リンク軸 A', [0, -0.4 * STUD_PITCH, 0]),
      pinHole('link_b', 'リンク軸 B', [0, 0.4 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'tread_link', widthStuds: 5 },
  },
  {
    id: 'tread_link_3L',
    name: 'トレッドリンク（キャタピラ・幅狭 3L）',
    category: 'gear',
    lengthStuds: 3,
    catalogNumber: 241,
    subcategory: SUB_DRIVETRAIN,
    connectors: [
      pinHole('link_a', 'リンク軸 A', [0, -0.4 * STUD_PITCH, 0]),
      pinHole('link_b', 'リンク軸 B', [0, 0.4 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'tread_link', widthStuds: 3 },
  },
  {
    id: 'sprocket_wheel',
    name: 'スプロケットホイール（小・6歯）',
    category: 'gear',
    lengthStuds: 3,
    catalogNumber: 242,
    subcategory: SUB_DRIVETRAIN,
    connectors: [axleHole('center', '中心アクスル穴', [0, 0, 0])],
    geometrySpec: { kind: 'sprocket', teeth: 6 },
  },
  {
    id: 'sprocket_wheel_10T',
    name: 'スプロケットホイール（大・10歯）',
    category: 'gear',
    lengthStuds: 4,
    catalogNumber: 243,
    subcategory: SUB_DRIVETRAIN,
    connectors: [axleHole('center', '中心アクスル穴', [0, 0, 0])],
    geometrySpec: { kind: 'sprocket', teeth: 10 },
  },
  {
    id: 'pulley_wedge_24',
    name: 'プーリーホイール（ウェッジベルトホイール 24mm）',
    category: 'gear',
    lengthStuds: 3,
    catalogNumber: 244,
    subcategory: SUB_DRIVETRAIN,
    connectors: [
      axleHole('center', '中心アクスル穴', [0, 0, 0]),
      pinHole('pin_0', '周囲穴 #1', [STUD_PITCH, 0, 0]),
      pinHole('pin_1', '周囲穴 #2', [-STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'pulley' },
  },
  {
    id: 'pulley_bush_small',
    name: 'プーリー（ブッシュ型・小）',
    category: 'gear',
    lengthStuds: 1,
    catalogNumber: 245,
    subcategory: SUB_DRIVETRAIN,
    connectors: [axleHole('center', '中心アクスル穴', [0, 0, 0])],
    geometrySpec: { kind: 'pulley', outerRadiusMm: 5.5 },
  },
  {
    id: 'rubber_belt_15',
    name: 'ラバーベルト（小・15mm）',
    category: 'gear',
    lengthStuds: 2,
    catalogNumber: 246,
    subcategory: SUB_DRIVETRAIN,
    connectors: [pinHole('center', 'ベルト中心', [0, 0, 0])],
    geometrySpec: { kind: 'rubber_belt', outerRadiusMm: 7.5 },
  },
  {
    id: 'rubber_belt_25',
    name: 'ラバーベルト（中・25mm）',
    category: 'gear',
    lengthStuds: 3,
    catalogNumber: 247,
    subcategory: SUB_DRIVETRAIN,
    connectors: [pinHole('center', 'ベルト中心', [0, 0, 0])],
    geometrySpec: { kind: 'rubber_belt', outerRadiusMm: 12.5 },
  },
  {
    id: 'rubber_belt_33',
    name: 'ラバーベルト（大・33mm）',
    category: 'gear',
    lengthStuds: 4,
    catalogNumber: 248,
    subcategory: SUB_DRIVETRAIN,
    connectors: [pinHole('center', 'ベルト中心', [0, 0, 0])],
    geometrySpec: { kind: 'rubber_belt', outerRadiusMm: 16.5 },
  },
];

export const GEARS_AND_DRIVETRAIN_PARTS: PartDefinition[] = [
  ...createPartsFromSpecs(GEAR_SPECS),
  ...CUSTOM_GEARS_AND_DRIVETRAIN,
];
