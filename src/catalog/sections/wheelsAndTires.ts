import type { PartDefinition } from '../../types/cad';
import { axleHole, pinHole, tireBoreConn, wheelRimConn } from '../partFactory';

const STUD_PITCH = 8.0;
const SUB_WHEEL = 'ホイール・タイヤ（定番形状）';
const SUB_WHEEL_EXTRA = 'ホイール・タイヤ（追加定番）';

function makeWheel(
  id: string,
  name: string,
  outerDiameterMm: number,
  widthMm: number,
  hubType: 'axle' | 'pin' | '3pin' | '6pin' | 'moto' | 'idler',
  catalogNumber: number,
  subcategory = SUB_WHEEL,
  meta?: { designId?: string; elementId?: string; elementIdsByColor?: Record<string, string> },
): PartDefinition {
  const pinHoleZ = -(widthMm / 2) + 4.0;
  const connectors =
    id === 'wheel_hub_18'
      ? [
          pinHole('center', '中心ピン穴 (+4mm)', [0, 0, 4.0]),
          pinHole('center_b', '中心ピン穴 (-4mm)', [0, 0, -4.0]),
          wheelRimConn('rim', 'タイヤ装着リム'),
        ]
      : [
          hubType === 'pin' || hubType === 'idler'
            ? pinHole('center', '中心ピン穴', [0, 0, pinHoleZ])
            : axleHole('center', '中心アクスル穴', [0, 0, 0]),
          wheelRimConn('rim', 'タイヤ装着リム'),
        ];

  if (hubType === '3pin' || hubType === '6pin') {
    const r = hubType === '6pin' ? 1.5 * STUD_PITCH : STUD_PITCH;
    connectors.push(
      pinHole('pin_0', 'ハブ穴 1', [r, 0, pinHoleZ]),
      pinHole('pin_1', 'ハブ穴 2', [-r, 0, pinHoleZ]),
      pinHole('pin_2', 'ハブ穴 3', [0, r, pinHoleZ]),
    );
  }

  return {
    id,
    name,
    category: 'wheel',
    lengthStuds: Math.max(2, Math.round(outerDiameterMm / STUD_PITCH)),
    catalogNumber,
    ...(meta?.designId ? { designId: meta.designId } : {}),
    ...(meta?.elementId ? { elementId: meta.elementId } : {}),
    ...(meta?.elementIdsByColor ? { elementIdsByColor: meta.elementIdsByColor } : {}),
    subcategory,
    connectors,
    geometrySpec: {
      kind: 'wheel_hub',
      outerRadiusMm: outerDiameterMm / 2,
      outerDiameterMm,
      widthMm,
      hubType,
    },
  };
}

function makeTire(
  id: string,
  name: string,
  outerDiameterMm: number,
  innerDiameterMm: number,
  widthMm: number,
  treadPattern: 'onroad' | 'offroad' | 'balloon' | 'truck' | 'tractor' | 'slick' | 'moto' | 'mini',
  catalogNumber: number,
  subcategory = SUB_WHEEL,
  meta?: { designId?: string; elementId?: string; elementIdsByColor?: Record<string, string> },
): PartDefinition {
  return {
    id,
    name,
    category: 'wheel',
    lengthStuds: Math.max(2, Math.round(outerDiameterMm / STUD_PITCH)),
    catalogNumber,
    ...(meta?.designId ? { designId: meta.designId } : {}),
    ...(meta?.elementId ? { elementId: meta.elementId } : {}),
    ...(meta?.elementIdsByColor ? { elementIdsByColor: meta.elementIdsByColor } : {}),
    subcategory,
    connectors: [tireBoreConn('bore', 'ホイール装着穴')],
    geometrySpec: {
      kind: 'tire',
      outerDiameterMm,
      innerDiameterMm,
      widthMm,
      treadPattern,
    },
  };
}

const RAW_WHEELS_AND_TIRES_PARTS: PartDefinition[] = [
  // 14. ホイール・タイヤ（定番形状） #286 - #300
  makeWheel('wheel_hub_18', 'ホイール 18 x 14（ピン穴）', 18.0, 14.0, 'pin', 286),
  makeWheel('wheel_hub_30', 'ホイール 30.4 x 14（十字穴）', 30.4, 14.0, 'axle', 287),
  makeWheel('wheel_hub_30_20_pin', 'ホイール 30.4 x 20（ピン穴）', 30.4, 20.0, 'pin', 288),
  makeWheel('wheel_hub_43', 'ホイール 43.2 x 26（3ピン穴）', 43.2, 26.0, '3pin', 289),
  makeWheel('wheel_hub_56', 'ホイール 56 x 34（6ピン穴）', 56.0, 34.0, '6pin', 290),
  makeWheel('wheel_hub_75', 'ホイール 75 x 43（大型スポーツカー用）', 75.0, 43.0, '6pin', 291),
  makeTire('tire_30_4x14', 'タイヤ 30.4 x 14（オンロード）', 30.4, 18.0, 14.0, 'onroad', 292),
  makeTire('tire_43_2x22', 'タイヤ 43.2 x 22（オンロード）', 43.2, 30.4, 22.0, 'onroad', 293),
  makeTire('tire_49_5x20', 'タイヤ 49.5 x 20（トラック用）', 49.5, 30.4, 20.0, 'truck', 294),
  makeTire('tire_56x26', 'タイヤ 56 x 26（バルーン）', 56.0, 30.4, 26.0, 'balloon', 295),
  makeTire('tire_62_4x20', 'タイヤ 62.4 x 20（SUV・トラック用）', 62.4, 43.2, 20.0, 'truck', 296),
  makeTire('tire_68_7x34', 'タイヤ 68.7 x 34（オフロード）', 68.7, 43.2, 34.0, 'offroad', 297),
  makeTire('tire_81_6x38', 'タイヤ 81.6 x 38（大型オフロード）', 81.6, 56.0, 38.0, 'offroad', 298),
  makeTire('tire_94_3x38', 'タイヤ 94.3 x 38（トラクター・建機用）', 94.3, 56.0, 38.0, 'tractor', 299),
  makeTire('tire_107x44', 'タイヤ 107 x 44（大型建機・クローラー用）', 107.0, 56.0, 44.0, 'tractor', 300),

  // 追加定番タイヤ・ホイール #401 - #424 (17 tires + 7 wheels)
  makeTire('tire_17_5x6', 'タイヤ 17.5 x 6（ミニホイール/ローラー用）', 17.5, 11.0, 6.0, 'mini', 401, SUB_WHEEL_EXTRA),
  makeTire('tire_24x14', 'タイヤ 24 x 14（小型・18×14ホイール用・89201 / 4639695）', 24.0, 18.0, 14.0, 'onroad', 402, SUB_WHEEL_EXTRA, { designId: '89201', elementId: '4639695', elementIdsByColor: { BLK: '4639695' } }),
  makeTire('tire_30_4x20', 'タイヤ 30.4 x 20（小型オフロード/バギー用）', 30.4, 18.0, 20.0, 'offroad', 403, SUB_WHEEL_EXTRA),
  makeTire('tire_36_8x14', 'タイヤ 36.8 x 14（薄型スリック・レーサー用）', 36.8, 30.4, 14.0, 'slick', 404, SUB_WHEEL_EXTRA),
  makeTire('tire_37x18R', 'タイヤ 37 x 18R（小型トラック/バギー用）', 37.0, 18.0, 18.0, 'offroad', 405, SUB_WHEEL_EXTRA),
  makeTire('tire_43_2x14', 'タイヤ 43.2 x 14（ナロー・オンロード）', 43.2, 30.4, 14.0, 'onroad', 406, SUB_WHEEL_EXTRA),
  makeTire('tire_43_2x26', 'タイヤ 43.2 x 26（ワイド・バルーン）', 43.2, 18.0, 26.0, 'balloon', 407, SUB_WHEEL_EXTRA),
  makeTire('tire_49_5x14', 'タイヤ 49.5 x 14（薄型・プルバック/レーサー用）', 49.5, 30.4, 14.0, 'slick', 408, SUB_WHEEL_EXTRA),
  makeTire('tire_56x28_zr', 'タイヤ 56 x 28（ZR スポーツカー用）', 56.0, 30.4, 28.0, 'onroad', 409, SUB_WHEEL_EXTRA),
  makeTire('tire_68_8x24', 'タイヤ 68.8 x 24（クラシック・トラック用）', 68.8, 43.2, 24.0, 'truck', 411, SUB_WHEEL_EXTRA),
  makeTire('tire_68_8x36_zr', 'タイヤ 68.8 x 36（ZR ワイドスポーツカー用）', 68.8, 43.2, 36.0, 'slick', 412, SUB_WHEEL_EXTRA),
  makeTire('tire_81_6x15_moto', 'タイヤ 81.6 x 15（バイク用・スリック）', 81.6, 62.0, 15.0, 'moto', 413, SUB_WHEEL_EXTRA),
  makeTire('tire_81_6x44_supercar', 'タイヤ 81.6 x 44（大型スーパーカー用・ロープロファイル）', 81.6, 56.0, 44.0, 'slick', 414, SUB_WHEEL_EXTRA),
  makeTire('tire_94_2x22_moto', 'タイヤ 94.2 x 22（大型バイク用・ワイド）', 94.2, 75.0, 22.0, 'moto', 415, SUB_WHEEL_EXTRA),
  makeTire('tire_94_8x44_crawler', 'タイヤ 94.8 x 44（大型クローラー/ディフェンダー用）', 94.8, 56.0, 44.0, 'offroad', 416, SUB_WHEEL_EXTRA),

  makeWheel('wheel_18x14_axle', 'ホイール 18 x 14（十字穴・55981 / 6109682）', 18.0, 14.0, 'axle', 418, SUB_WHEEL_EXTRA, { designId: '55981', elementId: '6109682', elementIdsByColor: { BLK: '6109682' } }),
  makeWheel('wheel_30_4x20_axle', 'ホイール 30.4 x 20（十字穴）', 30.4, 20.0, 'axle', 419, SUB_WHEEL_EXTRA),
  makeWheel('wheel_43_2x26_axle', 'ホイール 43.2 x 26（十字穴）', 43.2, 26.0, 'axle', 420, SUB_WHEEL_EXTRA),
  makeWheel('wheel_56x26_racing', 'ホイール 56 x 26（レーシング・6ピン穴）', 56.0, 26.0, '6pin', 421, SUB_WHEEL_EXTRA),
  makeWheel('wheel_75x17_moto', 'ホイール バイク用（スポーク・75mm）', 75.0, 17.0, 'moto', 423, SUB_WHEEL_EXTRA),
  makeWheel('wheel_idler_track', 'キャタピラ・アイドラーホイール（ガイド輪）', 30.0, 20.0, 'idler', 424, SUB_WHEEL_EXTRA),

  // 追加ホイール・ゴムタイヤ・ゴムパーツ #440 - #451
  makeWheel('wheel_hub_11', 'ホイール 11 x 6（ミニローラー用・ピン穴）', 11.0, 6.0, 'pin', 440, SUB_WHEEL_EXTRA),
  makeWheel('wheel_62x17_moto', 'ホイール バイク用（スポーク・62mm）', 62.0, 17.0, 'moto', 441, SUB_WHEEL_EXTRA),
  makeWheel('wheel_43_2x14_narrow', 'ホイール 43.2 x 14（ナロー・十字穴）', 43.2, 14.0, 'axle', 442, SUB_WHEEL_EXTRA),
  makeTire('tire_24x12_balloon', 'ゴムタイヤ 24 x 12（バルーン・小型オフロード）', 24.0, 18.0, 12.0, 'balloon', 443, SUB_WHEEL_EXTRA),
  makeTire('tire_37x14_onroad', 'ゴムタイヤ 37 x 14（小型オンロード）', 37.0, 18.0, 14.0, 'onroad', 444, SUB_WHEEL_EXTRA),
  makeTire('tire_56x28_offroad', 'ゴムタイヤ 56 x 28（中径オフロード・ブロック）', 56.0, 30.4, 28.0, 'offroad', 445, SUB_WHEEL_EXTRA),
  makeTire('tire_62_4x20_offroad', 'ゴムタイヤ 62.4 x 20（オフロード・ブロック）', 62.4, 43.2, 20.0, 'offroad', 446, SUB_WHEEL_EXTRA),
  makeTire('tire_75x28_slick', 'ゴムタイヤ 75 x 28（スポーツカー・ロープロファイル）', 75.0, 56.0, 28.0, 'slick', 447, SUB_WHEEL_EXTRA),
  makeTire('tire_107x44_offroad', 'ゴムタイヤ 107 x 44（超大型オフロード・クローラー）', 107.0, 56.0, 44.0, 'offroad', 448, SUB_WHEEL_EXTRA),
  {
    id: 'rubber_damper_2L',
    name: 'ゴムダンパー（柔軟アクスルコネクタ 2L・45590）',
    category: 'wheel',
    lengthStuds: 2,
    catalogNumber: 449,
    subcategory: SUB_WHEEL_EXTRA,
    connectors: [
      axleHole('axle_l', 'アクスル穴 左', [-0.5 * STUD_PITCH, 0, 0]),
      axleHole('axle_r', 'アクスル穴 右', [0.5 * STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'rubber_damper', lengthStuds: 2 },
  },
  {
    id: 'rubber_tread_band_small',
    name: 'ゴムキャタピラベルト 小（幅15mm・クローラー用）',
    category: 'wheel',
    lengthStuds: 7,
    catalogNumber: 450,
    subcategory: SUB_WHEEL_EXTRA,
    connectors: [
      pinHole('guide_l', 'スプロケット側 左', [-2 * STUD_PITCH, 0, 0]),
      pinHole('guide_r', 'スプロケット側 右', [2 * STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'rubber_track_belt', widthMm: 15, spanStuds: 4, outerRadiusMm: 11 },
  },
  {
    id: 'rubber_tread_band_large',
    name: 'ゴムキャタピラベルト 大（幅24mm・建機用）',
    category: 'wheel',
    lengthStuds: 10,
    catalogNumber: 451,
    subcategory: SUB_WHEEL_EXTRA,
    connectors: [
      pinHole('guide_l', 'スプロケット側 左', [-3 * STUD_PITCH, 0, 0]),
      pinHole('guide_r', 'スプロケット側 右', [3 * STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'rubber_track_belt', widthMm: 24, spanStuds: 6, outerRadiusMm: 15 },
  },
];

function getWheelGroupRank(part: PartDefinition): number {
  const kind = part.geometrySpec?.kind;
  if (kind === 'wheel_hub') return 0;
  if (kind === 'tire') return 1;
  return 2;
}

export const WHEELS_AND_TIRES_PARTS: PartDefinition[] = [...RAW_WHEELS_AND_TIRES_PARTS].sort(
  (a, b) => {
    const groupDiff = getWheelGroupRank(a) - getWheelGroupRank(b);
    if (groupDiff !== 0) return groupDiff;
    if (a.geometrySpec?.kind === 'wheel_hub' || a.geometrySpec?.kind === 'tire') {
      const dA = a.geometrySpec?.outerDiameterMm ?? 0;
      const dB = b.geometrySpec?.outerDiameterMm ?? 0;
      if (dA !== dB) return dA - dB;
      const wA = a.geometrySpec?.widthMm ?? 0;
      const wB = b.geometrySpec?.widthMm ?? 0;
      if (wA !== wB) return wA - wB;
    }
    return (a.catalogNumber ?? 0) - (b.catalogNumber ?? 0);
  },
);
