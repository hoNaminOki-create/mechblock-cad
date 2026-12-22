import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { isHalfThicknessPart, PARTS_CATALOG, PARTS_LIST } from '../../catalog/partsCatalog';
import { getPartAccentMeshes, getPartGeometry } from '../../scene/partGeometries';
import {
  computeFlushPinSlideOffset,
  detectInterferences,
} from '../../solver/interferenceSolver';
import { computeClosestJointAlignment } from '../groupTransform';
import {
  computeAssembly,
  findBestMultiPinAngleOffset,
  isAxleOutOfPinHole,
  snapSlideOffsetMm,
} from '../kinematicsSolver';
import {
  createInitialMindstormsProgram,
  stepMindstormsProgram,
} from '../mindstormsProgram';
import type { PlacedPart } from '../../types/cad';

describe('Google Doc part & spec fixes verification', () => {
  it('3L pin has only ONE stop collar at z = -4mm (none at z = +4mm)', () => {
    const geom = getPartGeometry('pin_3L_smooth');
    const pos = geom.attributes.position;
    let maxRadNearNeg4 = 0;
    let maxRadNearPos4 = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const r = Math.hypot(x, y);
      if (z >= -4.6 && z <= -3.4) maxRadNearNeg4 = Math.max(maxRadNearNeg4, r);
      if (z >= 3.4 && z <= 4.6) maxRadNearPos4 = Math.max(maxRadNearPos4, r);
    }
    expect(maxRadNearNeg4).toBeGreaterThan(2.8);
    expect(maxRadNearPos4).toBeLessThan(2.6);
  });

  it('41678 (6259823) top pin holes at (±4, 8) are unobstructed and central gap is open', () => {
    const geom = getPartGeometry('conn_perp_double_split_41678');
    const pos = geom.attributes.position;
    let holeBlockedTris = 0;
    let centerGapTris = 0;
    for (let i = 0; i < pos.count; i += 3) {
      const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
      const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
      if (Math.abs(cx) < 2.5 && Math.abs(cy) < 2.5) centerGapTris += 1;
      const dL = Math.hypot(cx + 4, cy - 8);
      const dR = Math.hypot(cx - 4, cy - 8);
      if (dL < 2.1 || dR < 2.1) holeBlockedTris += 1;
    }
    expect(centerGapTris).toBe(0);
    expect(holeBlockedTris).toBe(0);
  });

  it('removes bogus gears and 5L flip-flop from PARTS_LIST while preserving legacy catalog lookup', () => {
    const listIds = new Set(PARTS_LIST.map((p) => p.id));
    expect(listIds.has('gear_12T_flat')).toBe(false);
    expect(listIds.has('gear_20T_flat')).toBe(false);
    expect(listIds.has('beam_flipflop_5L')).toBe(false);
    // Authentic flat spur gears remain
    expect(listIds.has('gear_8T')).toBe(true);
    expect(listIds.has('gear_16T')).toBe(true);
    expect(listIds.has('gear_24T')).toBe(true);
    expect(listIds.has('gear_40T')).toBe(true);
    // Official flip-flop 15L (71710) remains
    expect(listIds.has('beam_flipflop_15L')).toBe(true);
    // Legacy saves still resolve
    expect(PARTS_CATALOG.gear_12T_flat).toBeDefined();
    expect(PARTS_CATALOG.gear_20T_flat).toBeDefined();
  });

  it('gear_worm 2L has stud-aligned hole_a (-4mm), hole_b (+4mm), legacy center, and pitchRadius 4.0', () => {
    const worm = PARTS_CATALOG.gear_worm;
    expect(worm.connectors.find((c) => c.id === 'hole_a')?.localPosition[2]).toBeCloseTo(-4.0, 3);
    expect(worm.connectors.find((c) => c.id === 'hole_b')?.localPosition[2]).toBeCloseTo(4.0, 3);
    expect(worm.connectors.find((c) => c.id === 'center')?.localPosition[2]).toBeCloseTo(0, 3);
    expect(worm.connectors.find((c) => c.type === 'GEAR')?.gearParams?.pitchRadius).toBeCloseTo(4.0, 3);
  });

  it('frames have authentic perpendicular hole axes (Z/Y/X)', () => {
    const f7x11 = PARTS_CATALOG.frame_7x11;
    expect(f7x11.connectors.some((c) => Math.abs(c.localDirection[1]) > 0.9)).toBe(true);
    expect(f7x11.connectors.some((c) => Math.abs(c.localDirection[0]) > 0.9)).toBe(true);
    expect(f7x11.connectors.some((c) => Math.abs(c.localDirection[2]) > 0.9)).toBe(true);

    const f11x15 = PARTS_CATALOG.frame_11x15;
    expect(f11x15.connectors.some((c) => Math.abs(c.localDirection[1]) > 0.9)).toBe(true);
    expect(f11x15.connectors.some((c) => Math.abs(c.localDirection[0]) > 0.9)).toBe(true);

    const f3x13 = PARTS_CATALOG.frame_3x13;
    expect(f3x13.connectors.some((c) => Math.abs(c.localDirection[0]) > 0.9)).toBe(true);

    const f3x19 = PARTS_CATALOG.frame_3x19;
    expect(f3x19.connectors.filter((c) => Math.abs(c.localDirection[0]) > 0.9).length).toBeGreaterThanOrEqual(4);

    const f7x15 = PARTS_CATALOG.frame_7x15;
    expect(f7x15.connectors.some((c) => Math.abs(c.localDirection[1]) > 0.9)).toBe(true);
    expect(f7x15.connectors.filter((c) => Math.abs(c.localDirection[0]) > 0.9).length).toBeGreaterThan(10);
  });

  it('registers Mindstorms parts and provides multi-color accent meshes with rotating rotors', () => {
    for (const id of [
      'mindstorms_ev3_brick',
      'mindstorms_nxt_brick',
      'motor_nxt_servo',
      'mindstorms_51515_hub',
      'ev3_color_sensor',
      'ev3_ultrasonic_sensor',
      'ev3_touch_sensor',
      'ev3_gyro_sensor',
    ]) {
      expect(PARTS_CATALOG[id], `Missing ${id}`).toBeDefined();
      const accents = getPartAccentMeshes(id);
      expect(accents.length, `Missing accents for ${id}`).toBeGreaterThan(0);
    }

    for (const motorId of ['motor_m_pf', 'motor_l_pf', 'motor_xl_pf', 'motor_ev3_large', 'motor_nxt_servo', 'motor_angular_large']) {
      const accents = getPartAccentMeshes(motorId);
      expect(accents.some((a) => a.isRotor && a.rotorAxis), `Missing rotor for ${motorId}`).toBe(true);
    }
  });

  it('4211888 (pin_double_32138) seats both pins into beam holes with zero false interference', () => {
    const beam: PlacedPart = {
      instanceId: 'beam',
      partTypeId: 'beam_5L',
      color: '#A0A5A9',
      grounded: true,
      rootTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
      parentConnection: null,
      secondaryConstraints: [],
    };
    const mp = findBestMultiPinAngleOffset(
      beam,
      'hole_1',
      'pin_double_32138',
      'pin_a1',
      PARTS_CATALOG,
      { beam },
      0,
      0,
      false,
    );
    expect(mp.matchedPinCount).toBeGreaterThanOrEqual(2);

    const parts: Record<string, PlacedPart> = {
      beam,
      dbl: {
        instanceId: 'dbl',
        partTypeId: 'pin_double_32138',
        color: '#A0A5A9',
        parentConnection: {
          parentInstanceId: 'beam',
          parentConnectorId: 'hole_1',
          myConnectorId: 'pin_a1',
          jointType: 'rigid',
          angleOffset: mp.angleOffset,
          slideOffset: 0,
          flipped: false,
        },
        secondaryConstraints: [],
      },
    };
    const solved = computeAssembly(parts, PARTS_CATALOG, { timeSec: 0 }).solvedScene;
    const hits = detectInterferences(parts, solved, PARTS_CATALOG);
    expect(hits).toHaveLength(0);
  });

  it('propagates rotation to ungrounded root meshed gears and slider axles in round holes', () => {
    const parts: Record<string, PlacedPart> = {
      frame: {
        instanceId: 'frame',
        partTypeId: 'beam_5L',
        color: '#A0A5A9',
        grounded: true,
        rootTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
      ax1: {
        instanceId: 'ax1',
        partTypeId: 'axle_3L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'frame',
          parentConnectorId: 'hole_1',
          myConnectorId: 'axle_1',
          jointType: 'slider',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 60, direction: 1, mode: 'continuous' },
      },
      g1: {
        instanceId: 'g1',
        partTypeId: 'gear_8T',
        color: '#A0A5A9',
        parentConnection: {
          parentInstanceId: 'ax1',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      g2_root: {
        instanceId: 'g2_root',
        partTypeId: 'gear_8T',
        color: '#6C6E68',
        rootTransform: { position: [0, 0, 8], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
    };
    const t0 = computeAssembly(parts, PARTS_CATALOG, { timeSec: 0 });
    const t1 = computeAssembly(parts, PARTS_CATALOG, { timeSec: 0.25 });
    expect(Math.abs(t1.activeAnglesRad.ax1 - t0.activeAnglesRad.ax1)).toBeGreaterThan(0.5);
    const q0 = new THREE.Quaternion(...t0.solvedScene.g2_root.worldTransform.quaternion);
    const q1 = new THREE.Quaternion(...t1.solvedScene.g2_root.worldTransform.quaternion);
    expect(q0.angleTo(q1)).toBeGreaterThan(0.5);
  });

  it('computes minimal-rotation joint alignment via computeClosestJointAlignment', () => {
    const fixedMat = new THREE.Matrix4();
    const rot90 = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
    const fixedConn = {
      id: 'a',
      type: 'PIN_HOLE' as const,
      worldPosition: [0, 0, 0] as [number, number, number],
      worldAxis: [0, 0, 1] as [number, number, number],
      worldUp: [0, 1, 0] as [number, number, number],
      worldMatrix: fixedMat,
    };
    const movingConn = {
      ...fixedConn,
      id: 'b',
      worldMatrix: rot90,
    };
    const align = computeClosestJointAlignment(fixedConn, movingConn);
    expect(align.flipped).toBe(false);
    expect(align.angleOffset).toBeCloseTo(Math.PI / 2, 4);
  });

  it('supports 2mm half-thickness stepping and axle out-of-hole auto-detach detection', () => {
    expect(isHalfThicknessPart(PARTS_CATALOG.bush_half)).toBe(true);
    expect(isHalfThicknessPart(PARTS_CATALOG.beam_5L_thin)).toBe(true);
    expect(isHalfThicknessPart(PARTS_CATALOG.beam_5L)).toBe(false);
    expect(snapSlideOffsetMm(2.1, { stepMm: 2 })).toBe(2);

    const pin3 = PARTS_CATALOG.pin_3L;
    const pinMid = pin3.connectors.find((c) => c.id === 'pin_mid')!;
    expect(computeFlushPinSlideOffset(pinMid, PARTS_CATALOG.bush_half, true)).toBe(-2);

    const baseParts: Record<string, PlacedPart> = {
      beam: {
        instanceId: 'beam',
        partTypeId: 'beam_5L',
        color: '#A0A5A9',
        grounded: true,
        rootTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
      ax: {
        instanceId: 'ax',
        partTypeId: 'axle_3L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'beam',
          parentConnectorId: 'hole_1',
          myConnectorId: 'axle_1',
          jointType: 'slider',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };
    const solvedIn = computeAssembly(baseParts, PARTS_CATALOG, { timeSec: 0 }).solvedScene;
    expect(isAxleOutOfPinHole(baseParts.beam, baseParts.ax, PARTS_CATALOG, solvedIn)).toBe(false);

    baseParts.ax.parentConnection!.slideOffset = 28;
    const solvedOut = computeAssembly(baseParts, PARTS_CATALOG, { timeSec: 0 }).solvedScene;
    expect(isAxleOutOfPinHole(baseParts.beam, baseParts.ax, PARTS_CATALOG, solvedOut)).toBe(true);
  });

  it('steps Mindstorms program correctly and emits motor commands', () => {
    const initial = { ...createInitialMindstormsProgram(), running: true };
    const t1 = stepMindstormsProgram(initial, 0.1);
    expect(t1.nextState.displayText).toBe('SWING FWD');
    expect(t1.portCommands.A?.speedRpm).toBe(60);
    expect(t1.portCommands.A?.enabled).toBe(true);
  });
});
