import type { PartDefinition } from '../../types/cad';
import { pinHole } from '../partFactory';

const STUD_PITCH = 8.0;
const SUB_PANEL = 'パネル・外装（カーブ・フラット・フェアリング）';

function makeCurvedPanel(
  id: string,
  name: string,
  widthStuds: number,
  heightStuds: number,
  catalogNumber: number,
  holeCount = 4,
): PartDefinition {
  const halfW = ((widthStuds - 1) / 2) * STUD_PITCH;
  const y = -((heightStuds - 1) / 2) * STUD_PITCH;
  const connectors = [];
  for (let i = 0; i < holeCount; i++) {
    const t = holeCount <= 1 ? 0.5 : i / (holeCount - 1);
    const x = -halfW + t * halfW * 2;
    connectors.push(pinHole(`hole_${i}`, `マウント穴 #${i + 1}`, [x, y, 0]));
  }
  return {
    id,
    name,
    category: 'panel',
    lengthStuds: widthStuds,
    catalogNumber,
    subcategory: SUB_PANEL,
    connectors,
    geometrySpec: { kind: 'curved_panel', widthStuds, heightStuds },
  };
}

function makeFlatPanel(
  id: string,
  name: string,
  widthStuds: number,
  heightStuds: number,
  catalogNumber: number,
): PartDefinition {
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
    id,
    name,
    category: 'panel',
    lengthStuds: widthStuds,
    catalogNumber,
    subcategory: SUB_PANEL,
    connectors: coords.map(([x, y], i) => pinHole(`hole_${i}`, `固定穴 #${i + 1}`, [x, y, 0])),
    geometrySpec: { kind: 'panel', widthStuds, heightStuds },
  };
}

function makeTaperedPanel(
  id: string,
  name: string,
  widthStuds: number,
  heightStuds: number,
  side: 'L' | 'R',
  catalogNumber: number,
): PartDefinition {
  const halfW = ((widthStuds - 1) / 2) * STUD_PITCH;
  const halfH = ((heightStuds - 1) / 2) * STUD_PITCH;
  return {
    id,
    name,
    category: 'panel',
    lengthStuds: widthStuds,
    catalogNumber,
    subcategory: SUB_PANEL,
    connectors: [
      pinHole('hole_0', '基部穴 1', [-halfW, -halfH, 0]),
      pinHole('hole_1', '基部穴 2', [0, -halfH, 0]),
      pinHole('hole_2', '先端穴', [halfW, -halfH, 0]),
      pinHole('hole_3', '上端穴', [side === 'L' ? -halfW : halfW, halfH, 0]),
    ],
    geometrySpec: { kind: 'tapered_panel', widthStuds, heightStuds, side },
  };
}

function makeFairing(
  id: string,
  name: string,
  widthStuds: number,
  heightStuds: number,
  side: 'L' | 'R',
  catalogNumber: number,
): PartDefinition {
  const halfW = ((widthStuds - 1) / 2) * STUD_PITCH;
  return {
    id,
    name,
    category: 'panel',
    lengthStuds: widthStuds,
    catalogNumber,
    subcategory: SUB_PANEL,
    connectors: [
      pinHole('hole_0', 'マウント穴 A', [-halfW * 0.7, 0, 0]),
      pinHole('hole_1', 'マウント穴 B', [halfW * 0.7, 0, 0]),
    ],
    geometrySpec: { kind: 'fairing', widthStuds, heightStuds, side },
  };
}

function makeWheelArch(
  id: string,
  name: string,
  widthStuds: number,
  heightStuds: number,
  variant: 'round' | 'angular',
  catalogNumber: number,
): PartDefinition {
  const halfW = ((widthStuds - 1) / 2) * STUD_PITCH;
  return {
    id,
    name,
    category: 'panel',
    lengthStuds: widthStuds,
    catalogNumber,
    subcategory: SUB_PANEL,
    connectors: [
      pinHole('hole_l', '左端マウント穴', [-halfW, -0.5 * STUD_PITCH, 0]),
      pinHole('hole_mid', '頂部マウント穴', [0, STUD_PITCH, 0]),
      pinHole('hole_r', '右端マウント穴', [halfW, -0.5 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'wheel_arch', widthStuds, heightStuds, variant },
  };
}

export const PANELS_PARTS: PartDefinition[] = [
  // 15. パネル・外装（カーブ・フラット・フェアリング） #301 - #345
  makeCurvedPanel('panel_curved_3x11', 'カーブパネル 3 x 11（ピン穴×10）', 11, 3, 301, 5),
  makeCurvedPanel('panel_curved_5x11', 'カーブパネル 5 x 11（ピン穴×10）', 11, 5, 302, 5),
  makeCurvedPanel('panel_curved_3x7', 'カーブパネル 3 x 7', 7, 3, 303, 4),
  makeCurvedPanel('panel_curved_3x5', 'カーブパネル 3 x 5', 5, 3, 304, 3),
  makeCurvedPanel('panel_curved_2x5', 'カーブパネル 2 x 5', 5, 2, 305, 3),
  makeCurvedPanel('panel_curved_7x11', 'カーブパネル 7 x 11', 11, 7, 306, 5),
  makeCurvedPanel('panel_curved_3x13', 'カーブパネル 3 x 13', 13, 3, 307, 5),
  makeCurvedPanel('panel_curved_2x3', 'カーブパネル 2 x 3（コーナー）', 3, 2, 308, 2),

  makeFlatPanel('panel_3x11', 'フラットパネル 3 x 11', 11, 3, 309),
  makeFlatPanel('panel_5x11', 'フラットパネル 5 x 11', 11, 5, 310),
  makeFlatPanel('panel_3x7', 'フラットパネル 3 x 7', 7, 3, 311),
  makeFlatPanel('panel_3x5', 'フラットパネル 3 x 5', 5, 3, 312),
  makeFlatPanel('panel_2x3', 'フラットパネル 2 x 3', 3, 2, 313),
  makeFlatPanel('panel_5x7', 'フラットパネル 5 x 7', 7, 5, 314),
  makeFlatPanel('panel_7x11', 'フラットパネル 7 x 11', 11, 7, 315),

  makeTaperedPanel('panel_tapered_3x11_L', 'テーパードパネル 3 x 11（左）', 11, 3, 'L', 316),
  makeTaperedPanel('panel_tapered_3x11_R', 'テーパードパネル 3 x 11（右）', 11, 3, 'R', 317),
  makeTaperedPanel('panel_tapered_5x11_L', 'テーパードパネル 5 x 11（左）', 11, 5, 'L', 318),
  makeTaperedPanel('panel_tapered_5x11_R', 'テーパードパネル 5 x 11（右）', 11, 5, 'R', 319),
  makeTaperedPanel('panel_tapered_2x5_L', 'テーパードパネル 2 x 5（左）', 5, 2, 'L', 320),
  makeTaperedPanel('panel_tapered_2x5_R', 'テーパードパネル 2 x 5（右）', 5, 2, 'R', 321),

  makeFairing('fairing_1_R', 'フェアリング #1（小・右）', 5, 2, 'R', 322),
  makeFairing('fairing_2_L', 'フェアリング #2（小・左）', 5, 2, 'L', 323),
  makeFairing('fairing_3_R', 'フェアリング #3（小・ロング・右）', 7, 2, 'R', 324),
  makeFairing('fairing_4_L', 'フェアリング #4（小・ロング・左）', 7, 2, 'L', 325),
  makeFairing('fairing_5_R', 'フェアリング #5（大・ロング・右）', 11, 3, 'R', 326),
  makeFairing('fairing_6_L', 'フェアリング #6（大・ロング・左）', 11, 3, 'L', 327),
  makeFairing('fairing_7_R', 'フェアリング #7（極小・右）', 3, 2, 'R', 328),
  makeFairing('fairing_8_L', 'フェアリング #8（極小・左）', 3, 2, 'L', 329),
  makeFairing('fairing_13_R', 'フェアリング #13（大型カーブ・右）', 9, 3, 'R', 330),
  makeFairing('fairing_14_L', 'フェアリング #14（大型カーブ・左）', 9, 3, 'L', 331),
  makeFairing('fairing_17_R', 'フェアリング #17（中型・右）', 7, 3, 'R', 332),
  makeFairing('fairing_18_L', 'フェアリング #18（中型・左）', 7, 3, 'L', 333),
  makeFairing('fairing_21_R', 'フェアリング #21（極小カーブ・右）', 5, 2, 'R', 334),
  makeFairing('fairing_22_L', 'フェアリング #22（極小カーブ・左）', 5, 2, 'L', 335),

  {
    id: 'panel_plate_1x2x1',
    name: 'パネル プレート 1 x 2 x 1（L字）',
    category: 'panel',
    lengthStuds: 2,
    catalogNumber: 336,
    subcategory: SUB_PANEL,
    connectors: [
      pinHole('hole_0', '穴 1', [-0.5 * STUD_PITCH, 0, 0]),
      pinHole('hole_1', '穴 2', [0.5 * STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'panel_plate', widthStuds: 2, heightStuds: 1 },
  },
  {
    id: 'panel_plate_1x4x1',
    name: 'パネル プレート 1 x 4 x 1',
    category: 'panel',
    lengthStuds: 4,
    catalogNumber: 337,
    subcategory: SUB_PANEL,
    connectors: [
      pinHole('hole_0', '穴 1', [-1.5 * STUD_PITCH, 0, 0]),
      pinHole('hole_1', '穴 2', [-0.5 * STUD_PITCH, 0, 0]),
      pinHole('hole_2', '穴 3', [0.5 * STUD_PITCH, 0, 0]),
      pinHole('hole_3', '穴 4', [1.5 * STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'panel_plate', widthStuds: 4, heightStuds: 1 },
  },

  makeWheelArch('wheel_arch_9x2', 'ホイールアーチ（フェンダー）9 x 2（小）', 9, 2, 'round', 338),
  makeWheelArch('wheel_arch_11x3', 'ホイールアーチ（フェンダー）11 x 3（中）', 11, 3, 'round', 339),
  makeWheelArch('wheel_arch_13x2', 'ホイールアーチ（フェンダー）13 x 2（中・角型）', 13, 2, 'angular', 340),
  makeWheelArch('wheel_arch_15x2', 'ホイールアーチ（フェンダー）15 x 2（大・スポーツカー用）', 15, 2, 'round', 341),
  makeWheelArch('wheel_arch_15x3', 'ホイールアーチ（フェンダー）15 x 3（大・SUV用）', 15, 3, 'angular', 342),

  {
    id: 'mudguard_3x7',
    name: 'マッドガード（泥除け）3 x 7',
    category: 'panel',
    lengthStuds: 7,
    catalogNumber: 343,
    subcategory: SUB_PANEL,
    connectors: [
      pinHole('hole_0', '左穴', [-2 * STUD_PITCH, 0, 0]),
      pinHole('hole_1', '右穴', [2 * STUD_PITCH, 0, 0]),
    ],
    geometrySpec: { kind: 'wheel_arch', widthStuds: 7, heightStuds: 3, variant: 'angular' },
  },
  {
    id: 'seat_panel_3x6',
    name: 'シートパネル 3 x 6（バケットシート）',
    category: 'panel',
    lengthStuds: 6,
    catalogNumber: 344,
    subcategory: SUB_PANEL,
    connectors: [
      pinHole('hole_0', '座面固定穴 左', [-STUD_PITCH, -1.5 * STUD_PITCH, 0]),
      pinHole('hole_1', '座面固定穴 右', [STUD_PITCH, -1.5 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'seat_panel' },
  },
  {
    id: 'cowl_panel_5x7',
    name: 'カウルパネル（ボンネット用 5 x 7）',
    category: 'panel',
    lengthStuds: 7,
    catalogNumber: 345,
    subcategory: SUB_PANEL,
    connectors: [
      pinHole('hole_0', '前マウント左', [-2 * STUD_PITCH, -1.5 * STUD_PITCH, 0]),
      pinHole('hole_1', '前マウント右', [2 * STUD_PITCH, -1.5 * STUD_PITCH, 0]),
      pinHole('hole_2', '後マウント左', [-2 * STUD_PITCH, 1.5 * STUD_PITCH, 0]),
      pinHole('hole_3', '後マウント右', [2 * STUD_PITCH, 1.5 * STUD_PITCH, 0]),
    ],
    geometrySpec: { kind: 'cowl_panel' },
  },
];
