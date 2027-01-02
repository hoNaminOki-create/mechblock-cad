import type { PartDefinition } from '../types/cad';
import {
  createPartsFromSpecs,
  ensurePartJointOriginMatrices,
  STUD_PITCH,
  type ParametricPartSpec,
} from './partFactory';
import { BEAMS_AND_FRAMES_PARTS } from './sections/beamsAndFrames';
import { BRICKS_AND_FASTENERS_PARTS } from './sections/bricksAndFasteners';
import { CONNECTORS_PARTS } from './sections/connectors';
import { GEARS_AND_DRIVETRAIN_PARTS } from './sections/gearsAndDrivetrain';
import { PANELS_PARTS } from './sections/panels';
import { PNEUMATICS_ELECTRONICS_AND_SPECIAL_PARTS } from './sections/pneumaticsElectronicsAndSpecial';
import { SUSPENSION_AND_ENGINE_PARTS } from './sections/suspensionAndEngine';
import { WHEELS_AND_TIRES_PARTS } from './sections/wheelsAndTires';
import { loadCustomParts } from '../parts/loadCustomParts';

export { STUD_PITCH };
export const BEAM_THICKNESS = 7.6;
export const THIN_BEAM_THICKNESS = 3.8;
export const HOLE_RADIUS = 2.4;

export interface ColorOption {
  code: string;
  name: string;
  hex: string;
  legoColorId: string;
  transparent?: boolean;
  opacity?: number;
}

export const PART_COLORS: ColorOption[] = [
  { code: 'DBG', name: 'Dark Bluish Gray', hex: '#6C6E68', legoColorId: '199' },
  { code: 'LBG', name: 'Light Bluish Gray', hex: '#A0A5A9', legoColorId: '194' },
  { code: 'BLK', name: 'Black', hex: '#1B2A34', legoColorId: '26' },
  { code: 'WHT', name: 'White', hex: '#F4F4F4', legoColorId: '1' },
  { code: 'RED', name: 'Red', hex: '#C91A09', legoColorId: '21' },
  { code: 'BLU', name: 'Blue', hex: '#0055BF', legoColorId: '23' },
  { code: 'YEL', name: 'Yellow', hex: '#F2CD37', legoColorId: '24' },
  { code: 'ORG', name: 'Orange', hex: '#FE8A18', legoColorId: '106' },
  { code: 'LIM', name: 'Lime', hex: '#BBE90B', legoColorId: '119' },
  { code: 'TAN', name: 'Tan', hex: '#E4CD9E', legoColorId: '5' },
  { code: 'DTN', name: 'Dark Tan', hex: '#958A73', legoColorId: '138' },
  { code: 'RBR', name: 'Reddish Brown', hex: '#582A12', legoColorId: '192' },
  { code: 'DRD', name: 'Dark Red', hex: '#720E0F', legoColorId: '154' },
  { code: 'DBL', name: 'Dark Blue', hex: '#0A3463', legoColorId: '140' },
  { code: 'GRN', name: 'Green', hex: '#237841', legoColorId: '28' },
  { code: 'AZR', name: 'Medium Azure', hex: '#36AEBF', legoColorId: '322' },
  // Official LEGO Translucent colors
  { code: 'TCL', name: 'Trans-Clear', hex: '#EEF6FF', legoColorId: '40', transparent: true, opacity: 0.45 },
  { code: 'TRD', name: 'Trans-Red', hex: '#E01B24', legoColorId: '41', transparent: true, opacity: 0.62 },
  { code: 'TOR', name: 'Trans-Orange', hex: '#F08F1C', legoColorId: '182', transparent: true, opacity: 0.62 },
  { code: 'TNO', name: 'Trans-Neon Orange', hex: '#FF800D', legoColorId: '47', transparent: true, opacity: 0.65 },
  { code: 'TYL', name: 'Trans-Yellow', hex: '#F5CD2F', legoColorId: '44', transparent: true, opacity: 0.62 },
  { code: 'TGN', name: 'Trans-Bright Green', hex: '#48C774', legoColorId: '311', transparent: true, opacity: 0.62 },
  { code: 'TBL', name: 'Trans-Light Blue', hex: '#7CE0F4', legoColorId: '42', transparent: true, opacity: 0.62 },
  { code: 'TDB', name: 'Trans-Dark Blue', hex: '#1A45B8', legoColorId: '43', transparent: true, opacity: 0.62 },
];

export const TRANSLUCENT_COLOR_CODES = ['TCL', 'TRD', 'TOR', 'TNO', 'TYL', 'TGN', 'TBL', 'TDB'] as const;

export const COLOR_BY_HEX: Record<string, ColorOption> = Object.fromEntries(
  PART_COLORS.map((c) => [c.hex.toUpperCase(), c]),
);

export const COLOR_BY_LEGO_ID: Record<string, ColorOption> = Object.fromEntries(
  PART_COLORS.map((c) => [c.legoColorId, c]),
);

export function isTranslucentColorHex(hex?: string): boolean {
  if (!hex) return false;
  return Boolean(COLOR_BY_HEX[hex.trim().toUpperCase()]?.transparent);
}

export function getColorOpacity(hex?: string): number {
  if (!hex) return 1;
  return COLOR_BY_HEX[hex.trim().toUpperCase()]?.opacity ?? 1;
}

export function getColorByCode(code: string): ColorOption {
  return PART_COLORS.find((c) => c.code === code) ?? PART_COLORS[0];
}

/**
 * Resolves a ColorOption by hex (`#1B2A34`), 3-letter code (`BLK`), or official LEGO Color ID (`26`).
 */
export function resolveColorOption(hexOrCode?: string): ColorOption | undefined {
  if (!hexOrCode) return undefined;
  const trimmed = hexOrCode.trim();
  if (!trimmed) return undefined;
  const upper = trimmed.toUpperCase();
  if (upper.startsWith('#')) {
    return COLOR_BY_HEX[upper];
  }
  return (
    COLOR_BY_LEGO_ID[trimmed] ??
    PART_COLORS.find((c) => c.code === upper)
  );
}

/**
 * Returns the canonical shape ID (`DesignID`) for a part definition.
 * Falls back to `X0000` (using `catalogNumber`) or `def.id` when no official Design ID is set.
 */
export function getShapeDesignId(def: PartDefinition): string {
  const raw = def.designId?.trim();
  if (raw) return raw;
  if (def.catalogNumber != null) {
    return `X${String(def.catalogNumber).padStart(4, '0')}`;
  }
  return def.id;
}

/**
 * Formats a part code using the `<DesignID>-<ColorID>` convention (e.g. `32140-106`).
 */
export function formatPartCode(def: PartDefinition, hexOrCode?: string): string {
  const shapeId = getShapeDesignId(def);
  const resolved = resolveColorOption(hexOrCode);
  if (resolved) {
    return `${shapeId}-${resolved.legoColorId}`;
  }
  if (hexOrCode && hexOrCode.trim().startsWith('#')) {
    const hexSuffix = hexOrCode.trim().replace('#', '').toUpperCase();
    if (hexSuffix) {
      return `${shapeId}-${hexSuffix}`;
    }
  }
  const fallback = getAvailableColorsForPart(def)[0] ?? PART_COLORS[0];
  return `${shapeId}-${fallback.legoColorId}`;
}

/**
 * Resolves the color-specific LEGO Element ID for a part (accepting hex like '#1B2A34' or code like 'BLK'),
 * falling back to `def.elementId`.
 */
export function getElementIdForPartColor(def: PartDefinition, hexOrCode?: string): string | undefined {
  if (hexOrCode && def.elementIdsByColor) {
    const upper = hexOrCode.toUpperCase();
    const code = upper.startsWith('#') ? COLOR_BY_HEX[upper]?.code : upper;
    if (code && def.elementIdsByColor[code]) {
      return def.elementIdsByColor[code];
    }
  }
  return def.elementId;
}

/**
 * Case-insensitive search matcher checking part name, id, `<DesignID>-<ColorID>`, designId,
 * elementId, all color-specific elementIdsByColor values, subcategory, and catalogNumber.
 */
export function searchMatchesPart(def: PartDefinition, queryLower: string): boolean {
  if (!queryLower) return true;
  const shapeIdLower = getShapeDesignId(def).toLowerCase();
  if (
    def.name.toLowerCase().includes(queryLower) ||
    def.id.toLowerCase().includes(queryLower) ||
    shapeIdLower.includes(queryLower) ||
    (def.elementId ?? '').toLowerCase().includes(queryLower) ||
    (def.designId ?? '').toLowerCase().includes(queryLower) ||
    (def.subcategory ?? '').toLowerCase().includes(queryLower) ||
    String(def.catalogNumber ?? '').includes(queryLower)
  ) {
    return true;
  }
  for (const c of getAvailableColorsForPart(def)) {
    if (`${shapeIdLower}-${c.legoColorId}`.includes(queryLower)) {
      return true;
    }
  }
  if (def.elementIdsByColor) {
    for (const elId of Object.values(def.elementIdsByColor)) {
      if (elId.toLowerCase().includes(queryLower)) return true;
    }
  }
  return false;
}

const PIN_AND_BUSH_COLORS: Record<string, string[]> = {
  pin_2L: ['BLK', 'BLU'],
  pin_2L_smooth: ['LBG', 'TAN'],
  pin_3L: ['BLU', 'BLK', 'LBG'],
  pin_3L_smooth: ['TAN', 'LBG'],
  pin_3L_bush: ['LBG', 'RED', 'BLK', 'TAN', 'ORG'],
  pin_3L_center_hole: ['LBG', 'BLK', 'DBG'],
  pin_double_32138: ['LBG', 'BLK', 'DBG'],
  pin_double_65098: ['BLK', 'LBG', 'DBG'],
  pin_3_4: ['TAN', 'LBG', 'DBG'],
  pin_half: ['BLU', 'LBG', 'TAN'],
  pin_half_smooth: ['LBG', 'TAN', 'BLU'],
  pin_with_axle: ['BLU', 'BLK'],
  pin_2L_axle_smooth: ['TAN'],
  pin_3L_axle_1L: ['DBG', 'BLK'],
  pin_3L_axle_2L: ['BLK'],
  pin_bar_holder: ['BLK', 'DBG', 'LBG'],
  pin_towball: ['DBG', 'LBG', 'BLK'],
  pin_towball_smooth: ['DBG', 'LBG', 'BLK'],
  pin_towball_bar_80477: ['DBG', 'BLK', 'LBG'],
  pin_rubber_axle: ['BLK'],
  bush_1L: ['LBG', 'YEL', 'RED', 'DBG'],
  bush_half: ['YEL', 'LBG', 'RED'],
  bush_half_toothed: ['LBG', 'DBG', 'YEL'],
  bush_rubber: ['BLK'],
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
  axle_5L_stop: ['DBG', 'RBR', 'BLK', 'TAN'],
  axle_5_5L_stop: ['DBG', 'RBR', 'TAN', 'BLK'],
  axle_8L_stop: ['DBG', 'RBR', 'TAN', 'BLK'],
  axle_3L_stud: ['DBG', 'RBR', 'TAN', 'BLK'],
  axle_1L_towball: ['LBG', 'DBG', 'BLK'],
};

const GEAR_SPECIFIC_COLORS: Record<string, string[]> = {
  gear_8T: ['LBG', 'DBG'],
  gear_12T_heavy_69778: ['BLU', 'BLK', 'DBG', 'LBG'],
  gear_14T_bevel: ['DBG', 'LBG', 'BLK'],
  gear_16T: ['LBG', 'DBG'],
  gear_20T_heavy_69779: ['AZR', 'BLK', 'DBG', 'LBG'],
  gear_24T: ['LBG', 'DBG'],
  gear_40T: ['LBG', 'DBG'],
  gear_clutch_16T: ['RED', 'DBG', 'LBG', 'AZR'],
  gear_clutch_20T: ['RED', 'DBG', 'LBG', 'AZR'],
  gear_clutch_24T: ['WHT', 'LBG'],
  gear_28T: ['LBG', 'BLK', 'DBG'],
  gear_28T_db_freewheel_65413: ['RED', 'DBG', 'LBG', 'BLK'],
  turntable_60T_18938: ['BLK', 'DBG', 'LBG'],
  turntable_60T_base_18939: ['LBG', 'DBG', 'BLK'],
  gear_rack_1x14x2_18942: ['DBG', 'LBG', 'BLK', 'YEL'],
  knob_wheel: ['BLK', 'YEL', 'RED', 'LBG'],
  gear_banana_35T: ['YEL', 'BLK'],
  driving_ring_2L: ['RED', 'LBG', 'DBG', 'ORG'],
  driving_ring_3L: ['RED', 'LBG', 'DBG', 'ORG'],
  changeover_catch: ['RED', 'LBG', 'DBG', 'ORG'],
  rotary_catch: ['RED', 'LBG', 'DBG', 'ORG'],
  wave_selector: ['ORG', 'RED', 'DBG', 'LBG'],
  pulley_wedge_24: ['LBG', 'DBG', 'BLK', 'YEL'],
  sprocket_wheel: ['LBG', 'DBG', 'BLK', 'YEL'],
  sprocket_wheel_10T: ['LBG', 'DBG', 'BLK', 'YEL'],
};

function getAuthenticColorCodes(def: PartDefinition): string[] {
  if (def.availableColors && def.availableColors.length > 0) {
    return def.availableColors;
  }

  if (PIN_AND_BUSH_COLORS[def.id]) return PIN_AND_BUSH_COLORS[def.id];
  if (AXLE_SPECIFIC_COLORS[def.id]) return AXLE_SPECIFIC_COLORS[def.id];
  if (GEAR_SPECIFIC_COLORS[def.id]) return GEAR_SPECIFIC_COLORS[def.id];

  // Rubber parts
  if (
    def.id === 'rubber_track_pad' ||
    def.id === 'rubber_damper_2L' ||
    def.id === 'rubber_tread_band_small' ||
    def.id === 'rubber_tread_band_large'
  ) {
    return ['BLK'];
  }
  if (def.id.startsWith('rubber_belt_')) {
    return ['BLK', 'DBG', 'WHT', 'RED', 'YEL'];
  }
  if (def.id === 'motor_rc_buggy') {
    return ['DBG', 'BLK', 'LBG'];
  }
  if (
    def.id === 'motor_ev3_large' ||
    def.id === 'motor_ev3_medium' ||
    def.id === 'mindstorms_ev3_brick' ||
    def.id === 'mindstorms_nxt_brick' ||
    def.id === 'motor_nxt_servo' ||
    def.id === 'ev3_color_sensor' ||
    def.id === 'ev3_ultrasonic_sensor' ||
    def.id === 'ev3_touch_sensor' ||
    def.id === 'ev3_gyro_sensor'
  ) {
    return ['WHT', 'LBG', 'DBG'];
  }
  if (def.id === 'technic_hub_6port' || def.id === 'mindstorms_51515_hub') {
    return ['WHT', 'AZR', 'LBG'];
  }
  if (def.id === 'pf_ir_receiver') {
    return ['LBG', 'DBG'];
  }

  switch (def.category) {
    case 'pin':
      return ['BLK', 'BLU', 'LBG', 'DBG', 'TAN'];
    case 'axle':
      if (def.geometrySpec?.flex) {
        return ['BLK', 'LBG', 'DBG', 'RED', 'YEL', 'WHT', 'BLU', 'ORG', 'LIM'];
      }
      return ['BLK'];
    case 'gear':
      if (
        def.id.includes('bevel') ||
        def.id.includes('crown') ||
        def.id === 'gear_28T'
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
    case 'system':
      return ['DBG', 'LBG', 'BLK', 'WHT', 'RED', 'BLU', 'YEL', 'ORG', 'TAN', 'GRN', 'RBR', ...TRANSLUCENT_COLOR_CODES];
    case 'frame':
      return ['LBG', 'DBG', 'BLK', 'YEL', 'RED', 'WHT'];
    case 'connector':
      return ['LBG', 'DBG', 'BLK', 'RED', 'BLU', 'YEL', 'ORG', 'WHT'];
    case 'wheel':
      if (def.geometrySpec?.kind === 'tire') {
        return ['BLK'];
      }
      return ['LBG', 'DBG', 'BLK', 'WHT', 'YEL', 'RED'];
    case 'panel':
      return ['ORG', 'RED', 'BLU', 'YEL', 'BLK', 'WHT', 'LIM', 'DBG', 'LBG', 'GRN', 'AZR', 'DRD', 'DBL', ...TRANSLUCENT_COLOR_CODES];
    case 'electronics':
      if (def.id.startsWith('pneumatic_')) {
        return ['YEL', 'DBG', 'LBG', 'BLK', 'BLU'];
      }
      if (def.id.startsWith('linear_actuator_')) {
        return ['LBG', 'DBG'];
      }
      return ['LBG', 'DBG', 'WHT', 'BLK'];
    case 'slider':
      if (def.id.startsWith('engine_')) {
        return ['LBG', 'DBG', 'YEL', 'BLK'];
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

export function isDarkColorHex(hex: string): boolean {
  const cleaned = hex.trim().replace('#', '');
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : cleaned;
  if (full.length !== 6) return false;
  const r = Number.parseInt(full.slice(0, 2), 16) / 255;
  const g = Number.parseInt(full.slice(2, 4), 16) / 255;
  const b = Number.parseInt(full.slice(4, 6), 16) / 255;
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const maxC = Math.max(r, g, b);
  return luminance < 0.22 || (luminance < 0.36 && maxC < 0.44);
}

export function getEdgeColorForPartColor(hex: string): string {
  return isDarkColorHex(hex) ? '#f8fafc' : '#171717';
}

export function isRubberPart(def?: PartDefinition): boolean {
  if (!def) return false;
  const kind = def.geometrySpec?.kind;
  if (
    kind === 'tire' ||
    kind === 'rubber_belt' ||
    kind === 'rubber_pad' ||
    kind === 'rubber_damper' ||
    kind === 'rubber_track_belt'
  ) {
    return true;
  }
  return (
    def.id === 'bush_rubber' ||
    def.id === 'pin_rubber_axle' ||
    def.id === 'rubber_track_pad'
  );
}

export function isMotorPart(def?: PartDefinition): boolean {
  return Boolean(def?.connectors.some((c) => c.motorOutput));
}

export function isHalfThicknessPart(def?: PartDefinition): boolean {
  if (!def) return false;
  return (
    Boolean(def.geometrySpec?.thin) ||
    (def.geometrySpec?.kind === 'bush' && def.lengthStuds <= 0.6)
  );
}

const BUILTIN_PARTS_LIST: PartDefinition[] = [
  ...BEAMS_AND_FRAMES_PARTS,
  ...BRICKS_AND_FASTENERS_PARTS,
  ...CONNECTORS_PARTS,
  ...GEARS_AND_DRIVETRAIN_PARTS,
  ...SUSPENSION_AND_ENGINE_PARTS,
  ...WHEELS_AND_TIRES_PARTS,
  ...PANELS_PARTS,
  ...PNEUMATICS_ELECTRONICS_AND_SPECIAL_PARTS,
]
  .map(ensurePartJointOriginMatrices)
  .map(assignAuthenticColors);

const CUSTOM_PARTS_LIST: PartDefinition[] = loadCustomParts()
  .map(ensurePartJointOriginMatrices)
  .map(assignAuthenticColors);

const customIdSet = new Set(CUSTOM_PARTS_LIST.map((p) => p.id));

export const PARTS_LIST: PartDefinition[] = [
  ...BUILTIN_PARTS_LIST.filter((p) => !customIdSet.has(p.id)),
  ...CUSTOM_PARTS_LIST,
];

const LEGACY_COMPAT_SPECS: ParametricPartSpec[] = [
  { kind: 'bent_beam', id: 'beam_2x3_L', name: 'L字ビーム 2×3L (端アクスル穴)', armAStuds: 3, armBStuds: 2, angleDeg: 90, axleHoleIndices: [3] },
  { kind: 'bent_beam', id: 'beam_4x4_L', name: 'L字ビーム 4×4L', armAStuds: 4, armBStuds: 4, angleDeg: 90 },
  { kind: 'holed_plate', id: 'plate_2x2_hole', name: '穴あきプレート 2×2 (2444)', widthStuds: 2, lengthStuds: 2 },
  { kind: 'bush', id: 'spacer_half', name: 'スペーサー 0.5L', lengthStuds: 0.5, outerDiameterStuds: 0.9, holeType: 'PIN_HOLE', isSpacer: true },
  { kind: 'bush', id: 'spacer_1L', name: 'スペーサー 1L', lengthStuds: 1, outerDiameterStuds: 0.9, holeType: 'PIN_HOLE', isSpacer: true },
  { kind: 'bush', id: 'spacer_2L', name: 'スペーサー 2L', lengthStuds: 2, outerDiameterStuds: 0.9, holeType: 'PIN_HOLE', isSpacer: true },
  { kind: 'straight_beam', lengthStuds: 5, flipFlop: true, id: 'beam_flipflop_5L', name: 'リフトアーム 1 x 5 交互穴 (Legacy)', catalogNumber: 17 },
  { kind: 'gear', teeth: 12, id: 'gear_12T_flat', name: '平歯車 12歯 (Legacy)', catalogNumber: 473, designId: '69778', elementId: '6327549' },
  { kind: 'gear', teeth: 20, id: 'gear_20T_flat', name: '平歯車 20歯 (Legacy)', catalogNumber: 474, designId: '69779', elementId: '6327550' },
  { kind: 'holed_brick', id: 'brick_1x2_vertical_axle', name: 'テクニックブロック 1 x 2（クロス穴・垂直 / Legacy）', lengthStuds: 2, holeLayout: 'vertical_axle', catalogNumber: 82, subcategory: 'テクニックブロック・プレート' },
  { kind: 'pin', id: 'pin_double_65098', name: 'テクニック ピン 3L ダブル - 強化版 (65098 / Legacy)', lengthStuds: 3, variant: 'double_axle_65098', friction: true, catalogNumber: 461, designId: '65098', elementId: '6315899', subcategory: 'ピン（コネクターペグ）' },
];

const LEGACY_COMPAT_DEFS: PartDefinition[] = [
  ...createPartsFromSpecs(LEGACY_COMPAT_SPECS),
  {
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
  },
  {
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
  },
];

const LEGACY_COMPAT_PARTS: PartDefinition[] = LEGACY_COMPAT_DEFS
  .map(ensurePartJointOriginMatrices)
  .map(assignAuthenticColors);

export const PARTS_CATALOG: Record<string, PartDefinition> = {
  ...Object.fromEntries(LEGACY_COMPAT_PARTS.map((part) => [part.id, part])),
  ...Object.fromEntries(PARTS_LIST.map((part) => [part.id, part])),
};

export function registerRuntimeCustomPart(rawDef: PartDefinition): PartDefinition {
  const def = assignAuthenticColors(ensurePartJointOriginMatrices(rawDef));
  PARTS_CATALOG[def.id] = def;
  const existingIdx = PARTS_LIST.findIndex((p) => p.id === def.id);
  if (existingIdx >= 0) {
    PARTS_LIST[existingIdx] = def;
  } else {
    PARTS_LIST.push(def);
  }
  return def;
}
