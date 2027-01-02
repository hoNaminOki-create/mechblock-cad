import { describe, expect, it } from 'vitest';
import { PARTS_CATALOG, PARTS_LIST } from '../../catalog/partsCatalog';
import { getPartCollisionGeometry, getPartGeometry } from '../../scene/partGeometries';

function countTrianglesNearHole(
  partId: string,
  cx: number,
  cy: number,
  cz: number,
  axis: 'x' | 'y' | 'z',
  radius = 1.9,
): number {
  const geom = getPartGeometry(partId);
  const pos = geom.attributes.position;
  let hits = 0;
  for (let i = 0; i < pos.count; i += 3) {
    const mx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const my = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const mz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const d =
      axis === 'z'
        ? Math.hypot(mx - cx, my - cy)
        : axis === 'x'
          ? Math.hypot(my - cy, mz - cz)
          : Math.hypot(mx - cx, mz - cz);
    if (d < radius) hits++;
  }
  return hits;
}

describe('LDraw-verified Technic catalog additions & geometry fixes', () => {
  const NEW_PART_IDS = [
    'beam_5L_thin_32017',
    'beam_2x5_quarter_thick',
    'beam_triangle_3x5_thin_v2',
    'beam_3_blade_rotor_32125',
    'conn_cross_63869',
    'conn_bent_2x2_44809',
    'conn_hub_2axle_180_27940',
    'conn_hub_3axle_57585',
    'conn_quad_axle_11272',
    'conn_axle_bush_32039',
    'conn_cross_1x3_32068',
    'conn_toggle_smooth_32126',
    'conn_bent_split_92907',
    'conn_bar_2tube_24122',
    'axle_5L_stop',
    'axle_1L_towball',
    'pin_towball_bar_80477',
    'brick_1x2_plate_73109',
    'gear_12T_heavy_69778',
    'gear_20T_heavy_69779',
    'gear_14T_bevel',
    'gear_28T_db_freewheel_65413',
    'turntable_60T_18938',
    'steering_link_3L_ball_32174',
    'steering_arm_3ball_15460',
    'panel_curved_3x13',
  ] as const;

  it('registers all 26 new official LEGO Technic parts with valid unique metadata & BVH geometries', () => {
    const listIds = new Set(PARTS_LIST.map((p) => p.id));
    for (const id of NEW_PART_IDS) {
      expect(listIds.has(id), `${id} missing from PARTS_LIST`).toBe(true);
      const def = PARTS_CATALOG[id];
      expect(def.designId, `${id} missing designId`).toBeTruthy();

      const vis = getPartGeometry(id);
      const col = getPartCollisionGeometry(id);
      expect(vis.attributes.position.count, `${id} empty visual`).toBeGreaterThan(0);
      expect(col.attributes.position.count, `${id} empty collision`).toBeGreaterThan(0);
      expect(col.boundsTree, `${id} missing BVH`).toBeDefined();

      const pos = vis.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i))).toBe(true);
        expect(Number.isFinite(pos.getY(i))).toBe(true);
        expect(Number.isFinite(pos.getZ(i))).toBe(true);
      }
    }
  });

  it('preserves legacy-only IDs outside PARTS_LIST', () => {
    const listIds = new Set(PARTS_LIST.map((p) => p.id));
    expect(listIds.has('gear_12T_flat')).toBe(false);
    expect(listIds.has('gear_20T_flat')).toBe(false);
    expect(listIds.has('beam_flipflop_5L')).toBe(false);
    expect(PARTS_CATALOG.conn_axle_3L_pin_hole.connectors.some((c) => c.id === 'axle_hole_b')).toBe(true);
  });

  it('fixes conn_block_39793 to authentic 5 Z-axis + 4 X-axis holes with unobstructed bores', () => {
    const def = PARTS_CATALOG.conn_block_39793;
    const zHoles = def.connectors.filter((c) => Math.abs(c.localDirection[2]) > 0.9);
    const xHoles = def.connectors.filter((c) => Math.abs(c.localDirection[0]) > 0.9);
    expect(zHoles).toHaveLength(5);
    expect(xHoles).toHaveLength(4);
    for (const h of zHoles) {
      expect(countTrianglesNearHole('conn_block_39793', h.localPosition[0], h.localPosition[1], h.localPosition[2], 'z')).toBe(0);
    }
  });

  it('fixes beam_double_bent_11_5 (32009) to 10 holes with unobstructed counterbored bores', () => {
    const def = PARTS_CATALOG.beam_double_bent_11_5;
    expect(def.connectors).toHaveLength(10);
    expect(def.connectors[0].type).toBe('AXLE_HOLE');
    expect(def.connectors[9].type).toBe('AXLE_HOLE');
    for (const c of def.connectors) {
      expect(
        countTrianglesNearHole('beam_double_bent_11_5', c.localPosition[0], c.localPosition[1], c.localPosition[2], 'z', 1.6),
        `blocked bore at ${c.id}`,
      ).toBe(0);
    }
  });

  it('fixes beam_2x3_L_oval (71708) to thick quarter-ellipse with corner axle hole + 3 pin holes', () => {
    const def = PARTS_CATALOG.beam_2x3_L_oval;
    expect(def.geometrySpec?.kind).toBe('quarter_ellipse_beam');
    expect(def.geometrySpec?.thin).toBe(false);
    expect(def.connectors.filter((c) => c.type === 'AXLE_HOLE')).toHaveLength(1);
    expect(def.connectors.filter((c) => c.type === 'PIN_HOLE')).toHaveLength(3);
  });

  it('configures gear_28T_db_freewheel_65413 with a round PIN_HOLE center bore', () => {
    const def = PARTS_CATALOG.gear_28T_db_freewheel_65413;
    expect(def.connectors.find((c) => c.id === 'center')?.type).toBe('PIN_HOLE');
  });

  it('fixes conn_3way_hub to designId 10288 with center pin hole + 3 radial axle sleeves', () => {
    const def = PARTS_CATALOG.conn_3way_hub;
    expect(def.designId).toBe('10288');
    expect(def.connectors.filter((c) => c.type === 'PIN_HOLE')).toHaveLength(1);
    expect(def.connectors.filter((c) => c.type === 'AXLE_HOLE')).toHaveLength(3);
    expect(countTrianglesNearHole('conn_3way_hub', 0, 0, 0, 'z')).toBe(0);
  });
});
