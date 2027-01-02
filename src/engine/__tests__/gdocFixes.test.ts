import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  formatPartCode,
  getAvailableColorsForPart,
  getColorOpacity,
  isHalfThicknessPart,
  isTranslucentColorHex,
  PART_COLORS,
  PARTS_CATALOG,
  PARTS_LIST,
  searchMatchesPart,
  TRANSLUCENT_COLOR_CODES,
} from '../../catalog/partsCatalog';
import { autoJoinNearbyFasteners } from '../autoJoin';
import { areConnectorsCompatible } from '../../solver/mateSolver';
import {
  getPartAccentMeshes,
  getPartCollisionGeometry,
  getPartEdgesGeometry,
  getPartGeometry,
} from '../../scene/partGeometries';
import {
  applySimpleGravityPass,
  computeAssemblyMinY,
  STUDIO_FLOOR_Y,
} from '../simpleGravity';
import {
  clearLiveMotionFrame,
  liveMotionBridge,
  partGroupRegistry,
} from '../../scene/liveMotionBridge';
import {
  buildSubmodelMergedGeometries,
  canRenderSubmodelMerged,
} from '../../scene/SubmodelMesh';
import { applyPalette, GIFEncoder, quantize } from 'gifenc';
import {
  computeGifRenderSpec,
  computeStudioVideoFrame,
  computeVideoFrameTiming,
} from '../../scene/studioRenderer';
import {
  computeFlushPinSlideOffset,
  detectInterferences,
} from '../../solver/interferenceSolver';
import { computeClosestJointAlignment } from '../groupTransform';
import {
  computeAssembly,
  findBestMultiPinAngleOffset,
  isAxleOutOfPinHole,
  isFastenerOutOfHole,
  isFrictionPinJoint,
  propagateCoaxialHingeDelta,
  snapSlideOffsetMm,
} from '../kinematicsSolver';
import {
  applyMotionTimelineAtTime,
  computeTimelineAssembly,
  evaluateTrackValue,
  getDrivenJointCandidates,
  normalizeMotionTrack,
} from '../motionTimeline';
import { buildPartDefinitionFromGrid } from '../../parts/loadCustomParts';
import { mergeNormalized, stripOpenFaces } from '../../scene/geometryUtils';
import { useCadStore } from '../../store/useCadStore';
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

  it('frames have authentic alternating & sideways hole axes matching official LDraw molds', () => {
    const countAxis = (id: string, axis: 0 | 1 | 2) =>
      PARTS_CATALOG[id].connectors.filter((c) => Math.abs(c.localDirection[axis]) > 0.9).length;

    // 64179 (5x7): 20 holes total — Z & Y alternating on long rails, 3 X holes on each short rail
    expect(PARTS_CATALOG.frame_5x7.connectors).toHaveLength(20);
    expect(countAxis('frame_5x7', 2)).toBe(8);
    expect(countAxis('frame_5x7', 1)).toBe(6);
    expect(countAxis('frame_5x7', 0)).toBe(6);

    // 64178 (5x11): 28 holes total — Y outer ears + alternating Z/Y inner rails + X crossbars
    expect(PARTS_CATALOG.frame_5x11.connectors).toHaveLength(28);
    expect(countAxis('frame_5x11', 2)).toBe(8);
    expect(countAxis('frame_5x11', 1)).toBe(14);
    expect(countAxis('frame_5x11', 0)).toBe(6);

    // 39794 (7x11) & 39790 (11x15): alternating Z/Y/X around entire perimeter
    for (const fid of ['frame_7x11', 'frame_11x15'] as const) {
      expect(countAxis(fid, 2)).toBeGreaterThan(0);
      expect(countAxis(fid, 1)).toBeGreaterThan(0);
      expect(countAxis(fid, 0)).toBeGreaterThan(0);
    }

    // 4526 (3x13) & 67491 (3x19): alternating Z/Y long rails, X short ends, Z internal crossbars
    for (const [fid, barCount] of [
      ['frame_3x13', 1],
      ['frame_3x19', 2],
    ] as const) {
      expect(countAxis(fid, 1)).toBeGreaterThan(0);
      expect(countAxis(fid, 0)).toBe(2);
      const crossbarHoles = PARTS_CATALOG[fid].connectors.filter(
        (c) => Math.abs(c.localPosition[1]) < 0.1 && Math.abs(c.localPosition[0]) < 30,
      );
      expect(crossbarHoles).toHaveLength(barCount);
      expect(crossbarHoles.every((c) => Math.abs(c.localDirection[2]) > 0.9)).toBe(true);
    }

    // 79766 (7x15): 4 Z AXLE_HOLE corners + Z/Y/X perimeter PIN_HOLEs
    const f7x15 = PARTS_CATALOG.frame_7x15;
    expect(f7x15.connectors.filter((c) => c.type === 'AXLE_HOLE' && Math.abs(c.localDirection[2]) > 0.9)).toHaveLength(4);
    expect(countAxis('frame_7x15', 1)).toBe(6);
    expect(countAxis('frame_7x15', 0)).toBe(6);

    // 14720 (3x5 H): 6 Z holes on the two 3L end beams + 3 X holes on the center spine
    expect(countAxis('frame_3x5_H', 2)).toBe(6);
    expect(countAxis('frame_3x5_H', 0)).toBe(3);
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

  it('deduplicates 4211888 in PARTS_LIST while keeping legacy pin_double_65098 lookup', () => {
    const double4211888 = PARTS_LIST.filter(
      (p) => p.elementId === '4211888' || p.designId === '32138' || p.designId === '65098',
    );
    expect(double4211888).toHaveLength(1);
    expect(double4211888[0].id).toBe('pin_double_32138');
    expect(PARTS_CATALOG.pin_double_65098).toBeDefined();
  });

  it('removes holes from gear racks and fixes 28T double bevel elementId & crown 24T', () => {
    for (const rackId of ['gear_rack_4L', 'gear_rack_7L', 'gear_rack_13L', 'gear_rack_14L'] as const) {
      const rack = PARTS_CATALOG[rackId];
      expect(rack.connectors.filter((c) => c.type === 'PIN_HOLE')).toHaveLength(0);
      expect(rack.connectors.filter((c) => c.type === 'ANTI_STUD').length).toBeGreaterThan(0);
      const geom = getPartGeometry(rackId);
      expect(geom.attributes.position.count).toBeGreaterThan(0);
    }
    expect(PARTS_CATALOG.gear_28T.elementId).toBe('6259270');
    expect(PARTS_CATALOG.crown_24T.designId).toBe('3650');
    expect(PARTS_CATALOG.crown_24T.connectors.filter((c) => c.type === 'PIN_HOLE')).toHaveLength(0);
  });

  it('defaults axle+worm gear to slider and axle+pin_hole to cylindrical (rotation+slider)', () => {
    useCadStore.getState().clearScene();
    useCadStore.getState().addRootPart('axle_5L', '#1B2A34', [0, 0, 0]);
    const axleId = Object.keys(useCadStore.getState().parts)[0];

    useCadStore.getState().attachPartToConnector(axleId, 'axle_2', 'gear_worm', '#6C6E68');
    const wormPart = Object.values(useCadStore.getState().parts).find((p) => p.partTypeId === 'gear_worm');
    expect(wormPart?.parentConnection?.jointType).toBe('slider');

    useCadStore.getState().attachPartToConnector(axleId, 'axle_4', 'beam_3L', '#A0A5A9');
    const beamPart = Object.values(useCadStore.getState().parts).find((p) => p.partTypeId === 'beam_3L');
    expect(beamPart?.parentConnection?.jointType).toBe('cylindrical');
  });

  it('leaves both joint captures unselected by default in openJointToolForPart', () => {
    useCadStore.getState().clearScene();
    useCadStore.getState().addRootPart('beam_5L', '#A0A5A9', [0, 0, 0]);
    const id = Object.keys(useCadStore.getState().parts)[0];
    useCadStore.getState().openJointToolForPart(id);
    const { jointDraft } = useCadStore.getState();
    expect(jointDraft.component1).toBeNull();
    expect(jointDraft.component2).toBeNull();
  });

  it('auto-detaches a PIN when it slides completely out of a PIN_HOLE', () => {
    useCadStore.getState().clearScene();
    useCadStore.getState().addRootPart('beam_5L', '#A0A5A9', [0, 0, 0]);
    const beamId = Object.keys(useCadStore.getState().parts)[0];
    useCadStore.getState().attachPartToConnector(beamId, 'hole_2', 'pin_2L', '#1B2A34');
    const pinId = Object.keys(useCadStore.getState().parts).find((k) => k !== beamId)!;

    const before = useCadStore.getState();
    expect(isFastenerOutOfHole(before.parts[beamId], before.parts[pinId], PARTS_CATALOG, before.computedAssembly.solvedScene, { checkAnyJointType: true })).toBe(false);

    useCadStore.getState().updateParentConnection(pinId, { slideOffset: 40 }, false);
    const after = useCadStore.getState();
    expect(after.parts[pinId].parentConnection).toBeNull();
  });

  it('replaces any part universally while preserving compatible joints and detaching incompatible ones', () => {
    useCadStore.getState().clearScene();
    useCadStore.getState().addRootPart('beam_5L', '#C91A09', [0, 0, 0]);
    const beamId = Object.keys(useCadStore.getState().parts)[0];
    useCadStore.getState().attachPartToConnector(beamId, 'hole_0', 'pin_2L', '#1B2A34');
    const pinId = Object.keys(useCadStore.getState().parts).find((k) => k !== beamId)!;

    // Replace beam_5L with beam_7L: pin stays attached!
    useCadStore.getState().replacePartType(beamId, 'beam_7L');
    expect(useCadStore.getState().parts[beamId].partTypeId).toBe('beam_7L');
    expect(useCadStore.getState().parts[pinId].parentConnection?.parentInstanceId).toBe(beamId);

    // Replace beam_7L with axle_3L (incompatible with PIN): gracefully detaches pin instead of failing!
    useCadStore.getState().replacePartType(beamId, 'axle_3L');
    expect(useCadStore.getState().parts[beamId].partTypeId).toBe('axle_3L');
    expect(useCadStore.getState().parts[pinId].parentConnection).toBeNull();
  });

  it('orders linear actuators first in electronics with multi-color realism and upgrades NXT Servo Motor & EV3 Large Motor', () => {
    const elecIds = PARTS_LIST.filter((p) => p.category === 'electronics').map((p) => p.id);
    const laIdx = elecIds.indexOf('linear_actuator_large');
    const pneuIdx = elecIds.indexOf('pneumatic_cylinder_1x5');
    expect(laIdx).toBeGreaterThanOrEqual(0);
    expect(laIdx).toBeLessThan(pneuIdx);
    expect(elecIds.slice(0, 4)).toEqual([
      'linear_actuator_large',
      'linear_actuator_long',
      'linear_actuator_mini',
      'linear_actuator_bracket',
    ]);

    const laAccents = getPartAccentMeshes('linear_actuator_large');
    expect(laAccents.length).toBeGreaterThanOrEqual(3);
    expect(laAccents.some((a) => a.color === '#C8CDD2')).toBe(true); // chrome rod
    expect(laAccents.some((a) => a.color === '#6C6E68')).toBe(true); // DBG head/collar
    expect(laAccents.some((a) => a.color === '#FE8A18')).toBe(true); // orange drive collar
    expect(laAccents.some((a) => a.color === '#1B2A34')).toBe(true); // black seal

    for (const id of ['linear_actuator_large', 'linear_actuator_long', 'linear_actuator_mini'] as const) {
      const def = PARTS_CATALOG[id];
      const drive = def.connectors.find((c) => c.id === 'drive_axle')!;
      const mount = def.connectors.find((c) => c.id === 'mount_base')!;
      expect(drive.localDirection[0]).toBeCloseTo(-1, 3);
      expect(mount.localPosition[0]).toBeGreaterThan(drive.localPosition[0]);
    }

    const nxt = PARTS_CATALOG.motor_nxt_servo;
    expect(nxt.designId).toBe('53787');
    for (const cid of [
      'output_axle',
      'mount_top_0',
      'mount_top_1',
      'mount_top_2',
      'mount_bot_0',
      'mount_bot_1',
      'mount_bot_2',
      'mount_rear_0',
      'mount_rear_1',
    ]) {
      expect(nxt.connectors.some((c) => c.id === cid), `missing ${cid}`).toBe(true);
    }
    const nxtAccents = getPartAccentMeshes('motor_nxt_servo');
    expect(nxtAccents.length).toBeGreaterThanOrEqual(3);
    expect(nxtAccents.some((a) => a.color === '#FE8A18' && a.isRotor)).toBe(true);
    expect(nxtAccents.some((a) => a.color === '#6C6E68')).toBe(true);

    const p32291 = PARTS_CATALOG.conn_perp_double_2x2;
    expect(p32291.designId).toBe('32291');
    expect(p32291.elementId).toBe('4140430');
    expect(p32291.connectors.filter((c) => c.type === 'PIN_HOLE' && Math.abs(c.localDirection[2]) > 0.9)).toHaveLength(2);
    expect(p32291.connectors.filter((c) => c.type === 'AXLE_HOLE' && Math.abs(c.localDirection[0]) > 0.9)).toHaveLength(1);
    expect(getPartGeometry('conn_perp_double_2x2').attributes.position.count).toBeGreaterThan(0);

    // Every Element ID visible in the uploaded LEGO 42088 inventory photo must resolve via searchMatchesPart
    const photo42088ElementIds = [
      '6173116', '6261372', '6259826', '6176554', '4514554', '4142865', '4504380', '4206482',
      '302323',  '6055065', '4514553', '362323',  '4107085', '4177431', '4121715', '4140430',
      '4505842', '4128557', '4107828', '4112287', '6109682', '6089119', '4107765', '4121667',
      '4639695', '370526',  '4645732', '6240030', '6208450', '6135092', '6259825', '6135090',
      '6057526', '6259823', '6259824', '6143033', '4508664', '4629802', '6171764', '6240227',
      '4211573', '4560175', '4211483', '6185471', '4211553', '6168633', '4211815', '4211888',
      '4211639', '6133119', '4499858',
    ];
    for (const elId of photo42088ElementIds) {
      const hit = PARTS_LIST.find((p) => searchMatchesPart(p, elId));
      expect(hit, `42088 Element ID ${elId} not found in PARTS_LIST`).toBeDefined();
    }

    for (const newId of [
      'beam_3x3_quarter_thin',
      'beam_3x5_quarter_thin',
      'conn_hub_2axle_90_10197',
      'conn_perp_offset_2pin',
      'conn_perp_double_parallel_3L',
      'plate_1x2',
      'plate_1x3',
      'plate_round_1x1',
      'slope_cheese_1x1',
      'slope_curved_1x2',
      'plate_1x2_pin_hole_18677',
      'beacon_light_58176',
    ]) {
      const geom = getPartGeometry(newId);
      const pos = geom.attributes.position;
      expect(pos.count, `empty geom ${newId}`).toBeGreaterThan(0);
      for (let i = 0; i < pos.array.length; i++) {
        expect(Number.isFinite(pos.array[i]), `non-finite vertex in ${newId}`).toBe(true);
      }
    }

    const ev3 = PARTS_CATALOG.motor_ev3_large;
    expect(ev3.designId).toBe('95658');
    expect(ev3.connectors.some((c) => c.id === 'mount_front_0')).toBe(true);
    const ev3Accents = getPartAccentMeshes('motor_ev3_large');
    expect(ev3Accents.some((a) => a.color === '#6C6E68')).toBe(true);
    expect(ev3Accents.some((a) => a.color === '#1B2A34')).toBe(true);
    expect(ev3Accents.some((a) => a.color === '#C91A09' && a.isRotor)).toBe(true);
  });

  it('builds counterbored seamless beam geometry and strips open interior faces', () => {
    const beamGeom = getPartGeometry('beam_5L');
    const bPos = beamGeom.attributes.position;
    expect(bPos.count).toBeGreaterThan(200);
    for (let i = 0; i < bPos.array.length; i++) {
      expect(Number.isFinite(bPos.array[i])).toBe(true);
    }

    const box = new THREE.BoxGeometry(8, 8, 8);
    const before = box.index ? box.index.count / 3 : box.attributes.position.count / 3;
    const stripped = stripOpenFaces(
      box,
      { negX: true, posX: true },
      { xMin: -4, xMax: 4, yMin: -4, yMax: 4, zMin: -4, zMax: 4 },
    );
    const after = stripped.index ? stripped.index.count / 3 : stripped.attributes.position.count / 3;
    expect(before).toBe(12);
    expect(after).toBe(8);
    box.dispose();
    stripped.dispose();
  });

  it('builds valid custom_grid part geometry and preserves smooth vertex normals in mergeNormalized', () => {
    const customDef = buildPartDefinitionFromGrid({
      id: 'test_grid_l',
      name: 'テストグリッドL',
      category: 'beam',
      cells: [
        { x: 0, y: 0, kind: 'PIN_HOLE', axis: 'Z' },
        { x: 1, y: 0, kind: 'AXLE_HOLE', axis: 'Z' },
        { x: 0, y: 1, kind: 'PIN_HOLE', axis: 'Y' },
      ],
    });
    expect(customDef.connectors).toHaveLength(3);
    expect(customDef.geometrySpec?.kind).toBe('custom_grid');

    // Verify curved CylinderGeometry keeps smooth (averaged) radial normals across mergeNormalized
    const cyl = new THREE.CylinderGeometry(5, 5, 10, 16, 1, true);
    const merged = mergeNormalized([cyl]);
    const pos = merged.attributes.position;
    const norm = merged.attributes.normal;
    let maxNormalDiffAtSharedPos = 0;
    const seen = new Map<string, THREE.Vector3>();
    for (let i = 0; i < pos.count; i++) {
      const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
      const n = new THREE.Vector3(norm.getX(i), norm.getY(i), norm.getZ(i));
      const prev = seen.get(key);
      if (prev) {
        maxNormalDiffAtSharedPos = Math.max(maxNormalDiffAtSharedPos, prev.distanceTo(n));
      } else {
        seen.set(key, n);
      }
    }
    expect(maxNormalDiffAtSharedPos).toBeLessThan(0.01);
    cyl.dispose();
    merged.dispose();
  });

  it('assigns unique official LEGO Color IDs and formats/searches parts as DesignID-ColorID', () => {
    const expectedIds: Record<string, string> = {
      DBG: '199',
      LBG: '194',
      BLK: '26',
      WHT: '1',
      RED: '21',
      BLU: '23',
      YEL: '24',
      ORG: '106',
      LIM: '119',
      TAN: '5',
      DTN: '138',
      RBR: '192',
      DRD: '154',
      DBL: '140',
      GRN: '28',
      AZR: '322',
      TCL: '40',
      TRD: '41',
      TOR: '182',
      TNO: '47',
      TYL: '44',
      TGN: '311',
      TBL: '42',
      TDB: '43',
    };
    const seenIds = new Set<string>();
    for (const c of PART_COLORS) {
      expect(c.legoColorId).toBe(expectedIds[c.code]);
      expect(seenIds.has(c.legoColorId)).toBe(false);
      seenIds.add(c.legoColorId);
    }

    expect(formatPartCode(PARTS_CATALOG.beam_2x4_L, '#1B2A34')).toBe('32140-26');
    expect(formatPartCode(PARTS_CATALOG.beam_2x4_L, '#FE8A18')).toBe('32140-106');
    expect(formatPartCode(PARTS_CATALOG.beam_5L, '#A0A5A9')).toBe('32316-194');
    expect(formatPartCode(PARTS_CATALOG.pin_3L, '#0055BF')).toBe('6558-23');
    const nxtMotor = PARTS_CATALOG.motor_nxt ?? PARTS_CATALOG.motor_nxt_servo;
    expect(formatPartCode(nxtMotor, '#F4F4F4')).toBe('53787-1');

    for (const part of PARTS_LIST) {
      const code = formatPartCode(part);
      expect(code, `Invalid code for ${part.id}: ${code}`).toMatch(/^[^-\s]+(?:-[^-\s]+)*-\d+$/);
      expect(code).not.toContain('undefined');
    }

    expect(searchMatchesPart(PARTS_CATALOG.beam_2x4_L, '32140-106')).toBe(true);
    expect(searchMatchesPart(PARTS_CATALOG.beam_2x4_L, '32140-26')).toBe(true);
    expect(searchMatchesPart(PARTS_CATALOG.pin_3L, '6558-23')).toBe(true);
    // Preserve legacy designId & elementId search
    expect(searchMatchesPart(PARTS_CATALOG.beam_2x4_L, '32140')).toBe(true);
    expect(searchMatchesPart(PARTS_CATALOG.beam_2x4_L, '4508664')).toBe(true);
  });

  it('18677 (6168633) matches beam height (7.6mm) excluding studs with hole_under at y = -2.2', () => {
    const def = PARTS_CATALOG.plate_1x2_pin_hole_18677;
    const hole = def.connectors.find((c) => c.id === 'hole_under');
    expect(hole?.localPosition[1]).toBeCloseTo(-2.2, 3);

    const geom = getPartGeometry('plate_1x2_pin_hole_18677');
    const pos = geom.attributes.position;
    let yMin = Infinity;
    let yMaxNoStuds = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < yMin) yMin = y;
      // Studs sit above y = 1.6mm
      if (y <= 1.65 && y > yMaxNoStuds) yMaxNoStuds = y;
    }
    expect(Math.abs((yMaxNoStuds - yMin) - 7.6)).toBeLessThan(0.2);
  });

  it('pin_half & pin_half_smooth have 1L beam pin side (-8mm) and plate stud side (+0.5..+2.3mm)', () => {
    for (const id of ['pin_half', 'pin_half_smooth'] as const) {
      const def = PARTS_CATALOG[id];
      const pinA = def.connectors.find((c) => c.id === 'pin_a');
      const studB = def.connectors.find((c) => c.id === 'stud_b');
      expect(pinA?.length).toBeCloseTo(8, 2);
      expect(studB?.type).toBe('STUD');
      expect(studB?.localPosition[2]).toBeCloseTo(0.5, 2);

      const geom = getPartGeometry(id);
      geom.computeBoundingBox();
      const bb = geom.boundingBox!;
      expect(bb.min.z).toBeCloseTo(-8.0, 1);
      expect(bb.max.z).toBeCloseTo(2.3, 1);
    }
    expect(PARTS_CATALOG.pin_half.friction).toBe(true);
    expect(PARTS_CATALOG.pin_half_smooth.friction).toBe(false);
    expect(PARTS_CATALOG.pin_3L_axle_2L.friction).toBe(true);
    expect(PARTS_CATALOG.pin_3L_axle_1L.friction).toBe(true);
  });

  it('conn_pole_reverser_6553 (4107765) is 3L (24.0mm) long with axle_stem at y = +16mm', () => {
    const def = PARTS_CATALOG.conn_pole_reverser_6553;
    expect(def.lengthStuds).toBe(3);
    expect(def.connectors.find((c) => c.id === 'axle_stem')?.localPosition).toEqual([0, 16, 0]);

    const geom = getPartGeometry('conn_pole_reverser_6553');
    geom.computeBoundingBox();
    const bb = geom.boundingBox!;
    const ySpan = bb.max.y - bb.min.y;
    expect(Math.abs(ySpan - 24.0)).toBeLessThan(0.2);
  });

  it('groups pure System parts under system (通常パーツ) with no Technic connectors', () => {
    const systemIds = [
      'plate_1x2',
      'plate_1x3',
      'plate_round_1x1',
      'slope_cheese_1x1',
      'slope_curved_1x2',
    ] as const;
    const technicTypes = new Set(['PIN_HOLE', 'AXLE_HOLE', 'PIN', 'AXLE', 'GEAR', 'SLIDER_RAIL', 'SLIDER_CARRIAGE', 'WHEEL_RIM', 'TIRE_BORE']);
    for (const id of systemIds) {
      const def = PARTS_CATALOG[id];
      expect(def.category).toBe('system');
      expect(def.connectors.some((c) => technicTypes.has(c.type))).toBe(false);
    }
    expect(PARTS_CATALOG.plate_1x2_pin_hole_18677.category).toBe('brick');
    expect(PARTS_CATALOG.beacon_light_58176.category).toBe('system');
  });

  it('blocks power/rotation transmission across friction pin joints while allowing smooth pins', () => {
    const pinFric = PARTS_CATALOG.pin_2L;
    const pinSmooth = PARTS_CATALOG.pin_2L_smooth;
    const gear8 = PARTS_CATALOG.gear_8T;
    const beam = PARTS_CATALOG.beam_5L;
    expect(
      isFrictionPinJoint(
        pinFric,
        pinFric.connectors.find((c) => c.id === 'pin_a'),
        beam,
        beam.connectors.find((c) => c.id === 'hole_0'),
      ),
    ).toBe(true);
    expect(
      isFrictionPinJoint(
        pinSmooth,
        pinSmooth.connectors.find((c) => c.id === 'pin_a'),
        beam,
        beam.connectors.find((c) => c.id === 'hole_0'),
      ),
    ).toBe(false);

    const buildScene = (pinTypeId: 'pin_2L' | 'pin_2L_smooth'): Record<string, PlacedPart> => ({
      beam: {
        instanceId: 'beam',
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
          parentInstanceId: 'beam',
          parentConnectorId: 'hole_1',
          myConnectorId: 'axle_1',
          jointType: 'revolute',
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
      p2: {
        instanceId: 'p2',
        partTypeId: pinTypeId,
        color: pinTypeId === 'pin_2L' ? '#1B2A34' : '#A0A5A9',
        parentConnection: {
          parentInstanceId: 'beam',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      g2: {
        instanceId: 'g2',
        partTypeId: 'gear_8T',
        color: '#6C6E68',
        parentConnection: {
          parentInstanceId: 'p2',
          parentConnectorId: 'pin_b',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    });
    expect(gear8).toBeDefined();

    const fricRes = computeAssembly(buildScene('pin_2L'), PARTS_CATALOG, { timeSec: 0.25 });
    expect(Math.abs(fricRes.activeAnglesRad.ax1)).toBeGreaterThan(0.5);
    expect(Math.abs(fricRes.activeAnglesRad.p2 ?? 0)).toBeGreaterThan(0.5);

    const smoothRes = computeAssembly(buildScene('pin_2L_smooth'), PARTS_CATALOG, { timeSec: 0.25 });
    expect(Math.abs(smoothRes.activeAnglesRad.ax1)).toBeGreaterThan(0.5);
    expect(Math.abs(smoothRes.activeAnglesRad.p2 ?? 0)).toBeGreaterThan(0.5);

    // crank_rocker preset now rotates continuously even though crank uses pin_2L
    useCadStore.getState().loadPreset('crank_rocker');
    const crParts = useCadStore.getState().parts;
    const cr0 = computeAssembly(crParts, PARTS_CATALOG, { timeSec: 0, seedBranches: true });
    const cr1 = computeAssembly(crParts, PARTS_CATALOG, { timeSec: 0.1, seedBranches: true });
    expect(Math.abs((cr1.activeAnglesRad.crank ?? 0) - (cr0.activeAnglesRad.crank ?? 0))).toBeGreaterThan(0.2);
  });

  it('evaluates motion timeline tracks (linear & ease_in_out) and propagates gear rotation', () => {
    const linTrack = {
      id: 't1',
      instanceId: 'ax1',
      property: 'rotation_deg' as const,
      startSec: 1,
      endSec: 3,
      fromValue: 0,
      toValue: 180,
      easing: 'linear' as const,
    };
    expect(evaluateTrackValue(linTrack, 0)).toBe(0);
    expect(evaluateTrackValue(linTrack, 2)).toBeCloseTo(90, 5);
    expect(evaluateTrackValue(linTrack, 5)).toBe(180);

    const smoothTrack = { ...linTrack, easing: 'ease_in_out' as const };
    expect(evaluateTrackValue(smoothTrack, 1.5)).toBeCloseTo(180 * (0.25 * 0.25 * (3 - 0.5)), 5);
    expect(evaluateTrackValue(smoothTrack, 2)).toBeCloseTo(90, 5);

    const scene: Record<string, PlacedPart> = {
      beam: {
        instanceId: 'beam',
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
          parentInstanceId: 'beam',
          parentConnectorId: 'hole_1',
          myConnectorId: 'axle_1',
          jointType: 'cylindrical',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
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
      g2: {
        instanceId: 'g2',
        partTypeId: 'gear_8T',
        color: '#6C6E68',
        rootTransform: { position: [0, 0, 8], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
    };
    const applied = applyMotionTimelineAtTime(
      scene,
      [
        linTrack,
        {
          id: 't2',
          instanceId: 'ax1',
          property: 'slide_mm',
          startSec: 1,
          endSec: 3,
          fromValue: 0,
          toValue: 8,
          easing: 'linear',
        },
      ],
      2,
      PARTS_CATALOG,
    );
    expect(applied.ax1.parentConnection?.angleOffset).toBeCloseTo(Math.PI / 2, 4);
    expect(applied.ax1.parentConnection?.slideOffset).toBeCloseTo(4, 4);
    const qCur = new THREE.Quaternion(...applied.g2.rootTransform!.quaternion);
    expect(qCur.angleTo(new THREE.Quaternion(0, 0, 0, 1))).toBeGreaterThan(0.5);
  });

  it('adds 8 unique official translucent LEGO colors to system, brick, and panel parts', () => {
    expect(TRANSLUCENT_COLOR_CODES).toHaveLength(8);
    const transColors = PART_COLORS.filter((c) => c.transparent);
    expect(transColors).toHaveLength(8);

    const seenHex = new Set<string>();
    const seenIds = new Set<string>();
    for (const c of PART_COLORS) {
      expect(seenHex.has(c.hex.toUpperCase())).toBe(false);
      expect(seenIds.has(c.legoColorId)).toBe(false);
      seenHex.add(c.hex.toUpperCase());
      seenIds.add(c.legoColorId);
    }

    expect(isTranslucentColorHex('#EEF6FF')).toBe(true);
    expect(isTranslucentColorHex('#1B2A34')).toBe(false);
    expect(getColorOpacity('#EEF6FF')).toBeCloseTo(0.45, 2);
    expect(getColorOpacity('#1B2A34')).toBe(1);

    for (const pid of ['plate_round_1x1', 'beacon_light_58176', 'slope_cheese_1x1'] as const) {
      const colors = getAvailableColorsForPart(PARTS_CATALOG[pid]);
      expect(colors.some((c) => c.transparent)).toBe(true);
    }
  });

  it('fixes 11477 (slope_curved_1x2) stepped underside profile and connectors', () => {
    const def = PARTS_CATALOG.slope_curved_1x2;
    expect(def.connectors.find((c) => c.id === 'anti_0')?.localPosition).toEqual([4, -3.2, 0]);
    expect(def.connectors.find((c) => c.id === 'anti_1')?.localPosition).toEqual([-4, 0, 0]);

    const geom = getPartGeometry('slope_curved_1x2');
    const pos = geom.attributes.position;
    let rearMinY = Infinity;
    let frontMinY = Infinity;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      if (x < -1.0 && y < rearMinY) rearMinY = y;
      if (x > 1.0 && y < frontMinY) frontMinY = y;
    }
    expect(rearMinY).toBeGreaterThanOrEqual(-0.1);
    expect(frontMinY).toBeCloseTo(-3.2, 1);
  });

  it('restricts pin_3L_bush (6143033) bush head to AXLE_HOLE only', () => {
    const def = PARTS_CATALOG.pin_3L_bush;
    const bushHole = def.connectors.find((c) => c.id === 'bush_axle_hole');
    expect(bushHole).toBeDefined();
    expect(bushHole?.type).toBe('AXLE_HOLE');
    expect(bushHole?.localPosition[2]).toBeCloseTo(-8, 2);
    expect(areConnectorsCompatible(bushHole!.type, 'AXLE')).toBe(true);
    expect(areConnectorsCompatible(bushHole!.type, 'PIN')).toBe(false);
  });

  it('defaults both friction pins and smooth pins to revolute while keeping friction pin children stationary during motion', () => {
    useCadStore.getState().clearScene();
    useCadStore.getState().addRootPart('beam_5L', '#A0A5A9', [0, 0, 0]);
    const beamId = Object.keys(useCadStore.getState().parts)[0];

    useCadStore.getState().attachPartToConnector(beamId, 'hole_0', 'pin_2L', '#1B2A34');
    const fricPin = Object.values(useCadStore.getState().parts).find((p) => p.partTypeId === 'pin_2L')!;
    expect(fricPin.parentConnection?.jointType).toBe('revolute');

    useCadStore.getState().attachPartToConnector(beamId, 'hole_2', 'pin_2L_smooth', '#A0A5A9');
    const smoothPin = Object.values(useCadStore.getState().parts).find((p) => p.partTypeId === 'pin_2L_smooth')!;
    expect(smoothPin.parentConnection?.jointType).toBe('revolute');

    // Attach a beam onto pin_2L's free end and spin pin_2L: the child beam must stay stationary
    useCadStore.getState().attachPartToConnector(fricPin.instanceId, 'pin_b', 'beam_3L', '#C91A09');
    const parts = JSON.parse(JSON.stringify(useCadStore.getState().parts)) as Record<string, PlacedPart>;
    const childBeamId = Object.values(parts).find((p) => p.partTypeId === 'beam_3L')!.instanceId;
    parts[fricPin.instanceId].driver = { enabled: true, rpm: 30, direction: 1, mode: 'continuous' };
    const f0 = computeAssembly(parts, PARTS_CATALOG, { timeSec: 0, seedBranches: true });
    const f1 = computeAssembly(parts, PARTS_CATALOG, { timeSec: 0.5, seedBranches: true });
    const qChild0 = new THREE.Quaternion(...f0.solvedScene[childBeamId].worldTransform.quaternion);
    const qChild1 = new THREE.Quaternion(...f1.solvedScene[childBeamId].worldTransform.quaternion);
    expect(qChild0.angleTo(qChild1)).toBeLessThan(1e-3);
  });

  it('auto-joins aligned System STUD <-> ANTI_STUD parts without interference', () => {
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'plate_1x2',
        color: '#0055BF',
        grounded: true,
        rootTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
      top: {
        instanceId: 'top',
        partTypeId: 'plate_round_1x1',
        color: '#F2CD37',
        rootTransform: { position: [4, 3.2, 0], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
    };
    const res = autoJoinNearbyFasteners(parts, PARTS_CATALOG, ['top']);
    expect(res.joinedCount).toBe(1);
    expect(res.parts.top.parentConnection?.parentInstanceId).toBe('base');
    expect(res.parts.top.parentConnection?.jointType).toBe('rigid');
  });

  it('synchronously rotates coaxial coupled multi-hinge joints via propagateCoaxialHingeDelta', () => {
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
      arm1: {
        instanceId: 'arm1',
        partTypeId: 'beam_3L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'frame',
          parentConnectorId: 'hole_2',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 8,
        },
        secondaryConstraints: [],
      },
      arm2: {
        instanceId: 'arm2',
        partTypeId: 'beam_3L',
        color: '#0055BF',
        parentConnection: {
          parentInstanceId: 'frame',
          parentConnectorId: 'hole_2',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 16,
        },
        secondaryConstraints: [
          {
            myConnectorId: 'hole_2',
            targetInstanceId: 'arm1',
            targetConnectorId: 'hole_2',
            kind: 'revolute_mate',
          },
        ],
      },
    };

    const delta = Math.PI / 4;
    const synced = propagateCoaxialHingeDelta(parts, PARTS_CATALOG, 'arm1', delta);
    expect(synced.rotatedIds.has('arm1')).toBe(true);
    expect(synced.rotatedIds.has('arm2')).toBe(true);
    expect(synced.parts.arm2.parentConnection?.angleOffset).toBeCloseTo(delta, 4);
  });

  it('spins pin_my27lci0_31 (6089119) in the 42088 demo without rotating pin_my27l7pr_30 or the rest of the assembly', () => {
    useCadStore.getState().loadPreset('cherry_picker_42088');
    const parts = JSON.parse(JSON.stringify(useCadStore.getState().parts)) as Record<string, PlacedPart>;
    expect(Object.keys(parts)).toHaveLength(157);
    expect(parts.pin_my27lci0_31?.partTypeId).toBe('pin_3L_axle_2L');

    parts.pin_my27lci0_31.driver = {
      enabled: true,
      rpm: 30,
      direction: 1,
      mode: 'continuous',
    };

    const f0 = computeAssembly(parts, PARTS_CATALOG, { timeSec: 0, seedBranches: true });
    const f1 = computeAssembly(parts, PARTS_CATALOG, { timeSec: 0.5, seedBranches: true });
    expect(f1.warnings).toEqual([]);

    const qPin0 = new THREE.Quaternion(...f0.solvedScene.pin_my27lci0_31.worldTransform.quaternion);
    const qPin1 = new THREE.Quaternion(...f1.solvedScene.pin_my27lci0_31.worldTransform.quaternion);
    expect(qPin0.angleTo(qPin1)).toBeGreaterThan(0.5);

    const stationaryIds = [
      'pin_my27l7pr_30',
      'beam_my27iaaw_23',
      'beam_my27vfz0_39',
      'connector_my27lurv_32',
      'connector_my27m15d_33',
      'beam_my27dhqu_19',
    ] as const;
    for (const id of stationaryIds) {
      const q0 = new THREE.Quaternion(...f0.solvedScene[id].worldTransform.quaternion);
      const q1 = new THREE.Quaternion(...f1.solvedScene[id].worldTransform.quaternion);
      const p0 = new THREE.Vector3(...f0.solvedScene[id].worldTransform.position);
      const p1 = new THREE.Vector3(...f1.solvedScene[id].worldTransform.position);
      expect(q0.angleTo(q1), `${id} rotated unexpectedly`).toBeLessThan(1e-3);
      expect(p0.distanceTo(p1), `${id} moved unexpectedly`).toBeLessThan(0.05);
    }
  });

  it('removes fictional conn_perp_3L, adds conn_angle_1_axle, and resizes beacon_light_58176', () => {
    expect(PARTS_CATALOG.conn_perp_3L).toBeUndefined();
    expect(PARTS_LIST.some((p) => p.id === 'conn_perp_3L')).toBe(false);

    const a1a = PARTS_CATALOG.conn_angle_1_axle;
    expect(a1a).toBeDefined();
    expect(a1a.connectors.find((c) => c.id === 'center_axle')?.type).toBe('AXLE_HOLE');
    expect(a1a.connectors.find((c) => c.id === 'axle_1')?.type).toBe('AXLE_HOLE');
    const a1aGeom = getPartGeometry('conn_angle_1_axle');
    expect(a1aGeom.attributes.position.count).toBeGreaterThan(0);

    const beaconGeom = getPartGeometry('beacon_light_58176');
    const bPos = beaconGeom.attributes.position;
    let maxDomeR = 0;
    let maxStemR = 0;
    let minY = Infinity;
    for (let i = 0; i < bPos.count; i++) {
      const y = bPos.getY(i);
      const r = Math.hypot(bPos.getX(i), bPos.getZ(i));
      if (y < minY) minY = y;
      if (y > 0.2) maxDomeR = Math.max(maxDomeR, r);
      if (y < -0.5) maxStemR = Math.max(maxStemR, r);
    }
    expect(maxDomeR * 2).toBeCloseTo(8.0, 1);
    expect(maxStemR).toBeCloseTo(1.55, 1);
    expect(minY).toBeCloseTo(-6.4, 1);
  });

  it('beacon_light_58176 has updated joint captures and zero interference with pins/beams', () => {
    const beaconDef = PARTS_CATALOG.beacon_light_58176;
    const pinBore = beaconDef.connectors.find((c) => c.id === 'pin_bore');
    const pinStem = beaconDef.connectors.find((c) => c.id === 'pin_stem');
    const anti0 = beaconDef.connectors.find((c) => c.id === 'anti_0');

    expect(pinBore?.type).toBe('PIN_HOLE');
    expect(pinBore?.localPosition).toEqual([0, -4.0, 0]);
    expect(pinStem?.type).toBe('PIN');
    expect(pinStem?.localPosition).toEqual([0, -4.0, 0]);
    expect(anti0?.type).toBe('ANTI_STUD');
    expect(anti0?.localPosition).toEqual([0, 0, 0]);

    // Case 1: Attach beacon_light_58176 onto pin_2L stuck in beam_5L (pin_bore <-> pin_b)
    const pin2lParts: Record<string, PlacedPart> = {
      beam: {
        instanceId: 'beam',
        partTypeId: 'beam_5L',
        color: '#FE8A18',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin: {
        instanceId: 'pin',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'beam',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      beacon: {
        instanceId: 'beacon',
        partTypeId: 'beacon_light_58176',
        color: '#F08F1C',
        parentConnection: {
          parentInstanceId: 'pin',
          parentConnectorId: 'pin_b',
          myConnectorId: 'pin_bore',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };
    const pin2lSolved = computeAssembly(pin2lParts, PARTS_CATALOG).solvedScene;
    expect(pin2lSolved.beacon.worldTransform.position[2]).toBeGreaterThanOrEqual(8.0 - 1e-3);
    expect(detectInterferences(pin2lParts, pin2lSolved, PARTS_CATALOG)).toEqual([]);

    // Case 2: Joint beacon_light_58176 onto pin_half stuck in beam_5L via selectConnectorForJoint + commitJoint
    const store = useCadStore.getState();
    store.clearScene();
    store.setAutoPinJoinEnabled(false);
    store.addRootPart('beam_5L', '#FE8A18', [0, 0, 0]);
    const beamId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(beamId, 'hole_2', 'pin_half', '#0055BF', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
      slideOffset: 0,
    });
    const pinHalfId = useCadStore.getState().selectedInstanceId!;
    store.addRootPart('beacon_light_58176', '#F08F1C', [0, 0, 32]);
    const beaconId = useCadStore.getState().selectedInstanceId!;

    store.openJointTool();
    store.selectConnectorForJoint({ instanceId: beaconId, connectorId: 'anti_0' });
    store.selectConnectorForJoint({ instanceId: pinHalfId, connectorId: 'stud_b' });
    expect(useCadStore.getState().jointDraft.flipped).toBe(true);
    store.commitJoint();

    const afterState = useCadStore.getState();
    expect(afterState.computedAssembly.solvedScene[beaconId].worldTransform.position[2]).toBeGreaterThan(4.0);
    expect(detectInterferences(afterState.parts, afterState.computedAssembly.solvedScene, PARTS_CATALOG)).toEqual([]);

    // Case 3: Beacon never reports interference with pins (pin_2L, pin_3L, pin_half) even when overlapping
    for (const pinTypeId of ['pin_2L', 'pin_3L', 'pin_half'] as const) {
      const overlapParts: Record<string, PlacedPart> = {
        pin: {
          instanceId: 'pin',
          partTypeId: pinTypeId,
          color: '#1B2A34',
          grounded: true,
          rootTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
          parentConnection: null,
          secondaryConstraints: [],
        },
        beacon: {
          instanceId: 'beacon',
          partTypeId: 'beacon_light_58176',
          color: '#F08F1C',
          rootTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
          parentConnection: null,
          secondaryConstraints: [],
        },
      };
      const overlapSolved = computeAssembly(overlapParts, PARTS_CATALOG).solvedScene;
      expect(detectInterferences(overlapParts, overlapSolved, PARTS_CATALOG)).toEqual([]);
    }
  });

  it('offsets pin-mounted wheel joint captures by thickness and centers wheel_hub_18 on 2L pin', () => {
    // wheel_hub_18 has symmetric +/-4mm pin connectors so it centers at z=0 of a 2L pin
    const wh18 = PARTS_CATALOG.wheel_hub_18;
    expect(wh18.connectors.find((c) => c.id === 'center')?.type).toBe('PIN_HOLE');
    expect(wh18.connectors.find((c) => c.id === 'center')?.localPosition).toEqual([0, 0, 4.0]);
    expect(wh18.connectors.find((c) => c.id === 'center_b')?.type).toBe('PIN_HOLE');
    expect(wh18.connectors.find((c) => c.id === 'center_b')?.localPosition).toEqual([0, 0, -4.0]);

    const centeredOn2L: Record<string, PlacedPart> = {
      pin: {
        instanceId: 'pin',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      wheel: {
        instanceId: 'wheel',
        partTypeId: 'wheel_hub_18',
        color: '#A0A5A9',
        parentConnection: {
          parentInstanceId: 'pin',
          parentConnectorId: 'pin_b',
          myConnectorId: 'center',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };
    const centeredSolved = computeAssembly(centeredOn2L, PARTS_CATALOG).solvedScene;
    expect(centeredSolved.wheel.worldTransform.position[2]).toBeCloseTo(0, 4);
    expect(detectInterferences(centeredOn2L, centeredSolved, PARTS_CATALOG)).toEqual([]);

    for (const id of ['wheel_hub_11', 'wheel_hub_30_20_pin', 'wheel_idler_track'] as const) {
      const def = PARTS_CATALOG[id];
      const w = def.geometrySpec?.widthMm ?? 0;
      const center = def.connectors.find((c) => c.id === 'center');
      expect(center?.type).toBe('PIN_HOLE');
      expect(center?.localPosition[2]).toBeCloseTo(-(w / 2) + 4.0, 5);
    }

    for (const id of ['wheel_hub_43', 'wheel_hub_56', 'wheel_hub_75', 'wheel_56x26_racing'] as const) {
      const def = PARTS_CATALOG[id];
      const w = def.geometrySpec?.widthMm ?? 0;
      for (const pinId of ['pin_0', 'pin_1', 'pin_2'] as const) {
        const pinConn = def.connectors.find((c) => c.id === pinId);
        expect(pinConn?.type).toBe('PIN_HOLE');
        expect(pinConn?.localPosition[2]).toBeCloseTo(-(w / 2) + 4.0, 5);
      }
    }

    const pairs = [
      { wheelId: 'wheel_hub_18', tireId: 'tire_24x14', myConnId: 'center_b' },
      { wheelId: 'wheel_hub_30_20_pin', tireId: 'tire_30_4x20', myConnId: 'center' },
    ];
    for (const { wheelId, tireId, myConnId } of pairs) {
      const wheelW = PARTS_CATALOG[wheelId].geometrySpec?.widthMm ?? 0;
      const tireW = PARTS_CATALOG[tireId].geometrySpec?.widthMm ?? 0;
      const parts: Record<string, PlacedPart> = {
        beam: {
          instanceId: 'beam',
          partTypeId: 'beam_5L',
          color: '#6C6E68',
          grounded: true,
          parentConnection: null,
          secondaryConstraints: [],
        },
        pin: {
          instanceId: 'pin',
          partTypeId: 'pin_2L',
          color: '#A0A5A9',
          parentConnection: {
            parentInstanceId: 'beam',
            parentConnectorId: 'hole_2',
            myConnectorId: 'pin_a',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        wheel: {
          instanceId: 'wheel',
          partTypeId: wheelId,
          color: '#A0A5A9',
          parentConnection: {
            parentInstanceId: 'pin',
            parentConnectorId: 'pin_b',
            myConnectorId: myConnId,
            jointType: 'revolute',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        tire: {
          instanceId: 'tire',
          partTypeId: tireId,
          color: '#1B2A34',
          parentConnection: {
            parentInstanceId: 'wheel',
            parentConnectorId: 'rim',
            myConnectorId: 'bore',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
      };
      const solved = computeAssembly(parts, PARTS_CATALOG).solvedScene;
      const wheelInnerZ = solved.wheel.worldTransform.position[2] - wheelW / 2;
      const tireInnerZ = solved.tire.worldTransform.position[2] - tireW / 2;
      expect(wheelInnerZ).toBeGreaterThanOrEqual(3.8 - 1e-3);
      expect(tireInnerZ).toBeGreaterThanOrEqual(3.8 - 1e-3);
      expect(detectInterferences(parts, solved, PARTS_CATALOG)).toEqual([]);
    }
  });

  it('sorts tires and wheels in PARTS_LIST by outer diameter ascending then width ascending', () => {
    const tires = PARTS_LIST.filter((p) => p.geometrySpec?.kind === 'tire');
    const wheels = PARTS_LIST.filter((p) => p.geometrySpec?.kind === 'wheel_hub');
    expect(tires.length).toBeGreaterThan(10);
    expect(wheels.length).toBeGreaterThan(5);

    const assertSorted = (items: typeof tires) => {
      for (let i = 1; i < items.length; i++) {
        const prevD = items[i - 1].geometrySpec?.outerDiameterMm ?? 0;
        const curD = items[i].geometrySpec?.outerDiameterMm ?? 0;
        const prevW = items[i - 1].geometrySpec?.widthMm ?? 0;
        const curW = items[i].geometrySpec?.widthMm ?? 0;
        if (prevD === curD) {
          expect(prevW).toBeLessThanOrEqual(curW);
        } else {
          expect(prevD).toBeLessThan(curD);
        }
      }
    };

    assertSorted(wheels);
    assertSorted(tires);
  });

  it('advanceMotionLive bypasses Zustand updates, mutates registered THREE.Group, and flushes cleanly', () => {
    const store = useCadStore.getState();
    store.loadPreset('motor_drive_demo');
    const beforeState = useCadStore.getState();
    const initialAssemblyRef = beforeState.computedAssembly;
    const initialVersion = beforeState.computeVersion;
    const driverPart = Object.values(beforeState.parts).find((p) => p.driver?.enabled)!;
    expect(driverPart).toBeDefined();

    const dummyGroup = new THREE.Group();
    const initialQuat = new THREE.Quaternion(
      ...beforeState.computedAssembly.solvedScene[driverPart.instanceId].worldTransform.quaternion,
    );
    dummyGroup.quaternion.copy(initialQuat);
    partGroupRegistry.set(driverPart.instanceId, dummyGroup);

    try {
      store.setPlaying(true);
      store.advanceMotionLive(0.05);
      store.advanceMotionLive(0.05);

      const midState = useCadStore.getState();
      expect(midState.computedAssembly).toBe(initialAssemblyRef);
      expect(midState.computeVersion).toBe(initialVersion);
      expect(liveMotionBridge.active).toBe(true);
      expect(liveMotionBridge.timeSec).toBeCloseTo(0.1, 5);
      expect(dummyGroup.quaternion.angleTo(initialQuat)).toBeGreaterThan(0.05);

      // setPlaying(false) flushes live frame into Zustand
      store.setPlaying(false);
      const afterPause = useCadStore.getState();
      expect(liveMotionBridge.active).toBe(false);
      expect(afterPause.motionTimeSec).toBeCloseTo(0.1, 5);
      expect(afterPause.computedAssembly).not.toBe(initialAssemblyRef);
      expect(afterPause.computeVersion).toBe(initialVersion + 1);

      // togglePlay (true -> false) also flushes live frame
      store.togglePlay();
      store.advanceMotionLive(0.05);
      expect(liveMotionBridge.timeSec).toBeCloseTo(0.15, 5);
      store.togglePlay();
      expect(liveMotionBridge.active).toBe(false);
      expect(useCadStore.getState().motionTimeSec).toBeCloseTo(0.15, 5);

      // applyCurrentMotionPose reads liveMotionBridge.timeSec when active
      store.setPlaying(true);
      store.advanceMotionLive(0.05);
      const liveAngle =
        liveMotionBridge.computedAssembly!.activeAnglesRad[driverPart.instanceId];
      store.applyCurrentMotionPose();
      expect(liveMotionBridge.active).toBe(false);
      expect(useCadStore.getState().motionTimeSec).toBe(0);
      expect(
        useCadStore.getState().parts[driverPart.instanceId].parentConnection?.angleOffset,
      ).toBeCloseTo(liveAngle, 5);
    } finally {
      partGroupRegistry.delete(driverPart.instanceId);
      clearLiveMotionFrame();
    }
  });

  it('caches shared native THREE.EdgesGeometry instances via getPartEdgesGeometry', () => {
    const e1 = getPartEdgesGeometry('beam_5L', 42);
    const e2 = getPartEdgesGeometry('beam_5L', 42);
    const eRubber = getPartEdgesGeometry('tire_30_4x14', 50);

    expect(e1).toBe(e2);
    expect(e1.attributes.position.count).toBeGreaterThan(0);
    expect(eRubber.attributes.position.count).toBeGreaterThan(0);
  });

  it('solveKinematicsDLS / computeAssembly preserves accuracy with relevant-DOF pruning', () => {
    useCadStore.getState().loadPreset('crank_rocker');
    const baseParts: Record<string, PlacedPart> = JSON.parse(
      JSON.stringify(useCadStore.getState().parts),
    );
    // Add unrelated revolute branches that do NOT participate in any closed loop
    baseParts.extra_pin = {
      instanceId: 'extra_pin',
      partTypeId: 'pin_2L_smooth',
      color: '#A0A5A9',
      parentConnection: {
        parentInstanceId: Object.values(baseParts).find((p) => p.grounded)!.instanceId,
        parentConnectorId: 'hole_1',
        myConnectorId: 'pin_a',
        jointType: 'revolute',
        angleOffset: 0.3,
        slideOffset: 0,
      },
      secondaryConstraints: [],
    };
    baseParts.extra_arm = {
      instanceId: 'extra_arm',
      partTypeId: 'beam_3L',
      color: '#0055BF',
      parentConnection: {
        parentInstanceId: 'extra_pin',
        parentConnectorId: 'pin_b',
        myConnectorId: 'hole_0',
        jointType: 'revolute',
        angleOffset: -0.5,
        slideOffset: 0,
      },
      secondaryConstraints: [],
    };

    const res = computeAssembly(baseParts, PARTS_CATALOG, {
      timeSec: 0.35,
      seedBranches: true,
    });
    expect(res.residualErrorMm).toBeLessThan(0.05);
    // Unrelated revolute branch stays untouched
    expect(res.activeAnglesRad.extra_pin).toBeCloseTo(0.3, 6);
    expect(res.activeAnglesRad.extra_arm).toBeCloseTo(-0.5, 6);

    // Soft-target drag IK on the extra arm still moves it cleanly
    const dragRes = computeAssembly(baseParts, PARTS_CATALOG, {
      softTargets: [
        {
          instanceId: 'extra_arm',
          localPoint: [8, 0, 0],
          targetWorldPosition: [20, 20, 8],
          weight: 0.25,
        },
      ],
      seedBranches: false,
      maxIterations: 25,
    });
    expect(Math.abs(dragRes.activeAnglesRad.extra_arm - -0.5)).toBeGreaterThan(0.05);
    expect(dragRes.residualErrorMm).toBeLessThan(0.05);
  });

  it('fixes beam_3x5_quarter_thin (32250) missing holes + thin ~4mm curve and beam_3x3_thin_L corner axle hole', () => {
    const q5 = PARTS_CATALOG.beam_3x5_quarter_thin;
    expect(q5.connectors.map((c) => c.id)).toEqual([
      'hole_corner',
      'hole_x1',
      'hole_x2',
      'hole_x3',
      'hole_x4',
      'hole_y1',
      'hole_y2',
    ]);
    expect(q5.connectors.find((c) => c.id === 'hole_x1')?.localPosition).toEqual([8, 0, 0]);
    expect(q5.connectors.find((c) => c.id === 'hole_x2')?.localPosition).toEqual([16, 0, 0]);

    const q5Geom = getPartGeometry('beam_3x5_quarter_thin');
    expect(q5Geom.attributes.position.count).toBeGreaterThan(0);

    // Verify 3x3 thin quarter-ellipse also builds valid geometry
    const q3Geom = getPartGeometry('beam_3x3_quarter_thin');
    expect(q3Geom.attributes.position.count).toBeGreaterThan(0);

    // Verify 1x3x3 thin L-beam corner hole_0 is an AXLE_HOLE
    const l33 = PARTS_CATALOG.beam_3x3_thin_L;
    expect(l33.connectors[0].type).toBe('AXLE_HOLE');
    expect(l33.connectors[2].type).toBe('AXLE_HOLE');
    expect(l33.connectors[4].type).toBe('AXLE_HOLE');
  });

  it('supports Studio-style submodels with merged geometry, JSON persistence, and collision skipping', () => {
    const store = useCadStore.getState();
    store.clearScene();
    store.setAutoPinJoinEnabled(false);

    store.addRootPart('beam_5L', '#C91A09', [0, 0, 0]);
    const b1 = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(b1, 'hole_2', 'pin_2L', '#1B2A34', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
    });
    const p1 = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(p1, 'pin_b', 'beam_3L', '#F2CD37', {
      myConnectorId: 'hole_0',
      jointType: 'rigid',
    });
    const b2 = useCadStore.getState().selectedInstanceId!;

    const smId = store.createSubmodel([b1, p1, b2], 'ユニットA');
    expect(smId).toBeTruthy();

    let st = useCadStore.getState();
    const sm = st.submodels[smId!];
    expect(sm.name).toBe('ユニットA');
    expect(sm.memberIds).toHaveLength(3);
    expect(sm.collapsed).toBe(true);

    // Merged geometry builds cleanly into 1 plastic mesh + 1 edges mesh
    expect(
      canRenderSubmodelMerged(sm, st.parts, PARTS_CATALOG, {
        activeSubmodelId: null,
        toolMode: 'select',
        isPlaying: false,
        movingInstanceId: null,
        dragTarget: null,
      }),
    ).toBe(true);
    const merged = buildSubmodelMergedGeometries(sm, st.parts, st.computedAssembly.solvedScene, true);
    expect(merged.plasticGeom).not.toBeNull();
    expect(merged.plasticGeom!.attributes.color).toBeDefined();
    expect(merged.edgesGeom).not.toBeNull();
    expect(merged.memberCount).toBe(3);
    merged.plasticGeom?.dispose();
    merged.edgesGeom?.dispose();

    // Enter / exit edit mode
    store.enterSubmodel(smId!);
    expect(useCadStore.getState().activeSubmodelId).toBe(smId);
    store.exitSubmodel();
    expect(useCadStore.getState().activeSubmodelId).toBeNull();

    // Duplicate submodel creates independent copy
    const smCopyId = store.duplicateSubmodel(smId!);
    expect(smCopyId).toBeTruthy();
    st = useCadStore.getState();
    expect(Object.keys(st.submodels)).toHaveLength(2);
    expect(Object.keys(st.parts)).toHaveLength(6);

    // Export / import preserves submodels
    const json = store.exportProjectJson();
    store.clearScene();
    expect(Object.keys(useCadStore.getState().submodels)).toHaveLength(0);
    store.importProjectJson(json);
    st = useCadStore.getState();
    expect(Object.keys(st.submodels)).toHaveLength(2);
    expect(Object.keys(st.parts)).toHaveLength(6);

    // detectInterferences skips internal pairs inside a collapsed submodel
    const firstSm = Object.values(st.submodels)[0];
    const memberSet = new Set(firstSm.memberIds);
    const colsWithSubmodel = detectInterferences(
      st.parts,
      st.computedAssembly.solvedScene,
      PARTS_CATALOG,
      { [firstSm.id]: firstSm },
    );
    expect(
      colsWithSubmodel.filter(
        (pair) => memberSet.has(pair.instanceIdA) && memberSet.has(pair.instanceIdB),
      ),
    ).toEqual([]);

    // Ungroup keeps parts; deleteSubmodel removes both submodel and its parts
    store.ungroupSubmodel(firstSm.id);
    st = useCadStore.getState();
    expect(Object.keys(st.submodels)).toHaveLength(1);
    expect(Object.keys(st.parts)).toHaveLength(6);

    const remainingSmId = Object.keys(st.submodels)[0];
    store.deleteSubmodel(remainingSmId);
    st = useCadStore.getState();
    expect(Object.keys(st.submodels)).toHaveLength(0);
    expect(Object.keys(st.parts)).toHaveLength(3);
  });

  it('connects two submodels via Joint tool, drag-and-snap, and computes raycast bounds on merged meshes', () => {
    const store = useCadStore.getState();
    store.clearScene();
    store.setAutoPinJoinEnabled(false);

    // Submodel A (grounded beam + pin + translucent beacon)
    store.addRootPart('beam_5L', '#6C6E68', [0, 0, 0]);
    const aBeam = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(aBeam, 'hole_4', 'pin_2L', '#1B2A34', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
    });
    const aPin = useCadStore.getState().selectedInstanceId!;
    store.addRootPart('beacon_light_58176', '#F08F1C', [0, 24, 0]);
    const aBeacon = useCadStore.getState().selectedInstanceId!;
    const smAId = store.createSubmodel([aBeam, aPin, aBeacon], 'SM-A')!;

    // Verify boundingBox & boundingSphere exist on both plastic & translucent merged geometries
    let st = useCadStore.getState();
    const mergedA = buildSubmodelMergedGeometries(
      st.submodels[smAId],
      st.parts,
      st.computedAssembly.solvedScene,
      true,
    );
    expect(mergedA.plasticGeom?.boundingBox).not.toBeNull();
    expect(mergedA.plasticGeom?.boundingSphere).not.toBeNull();
    expect(mergedA.translucentBuckets.length).toBe(1);
    expect(mergedA.translucentBuckets[0].geometry.boundingBox).not.toBeNull();
    expect(mergedA.translucentBuckets[0].geometry.boundingSphere).not.toBeNull();
    mergedA.plasticGeom?.dispose();
    mergedA.edgesGeom?.dispose();
    for (const b of mergedA.translucentBuckets) b.geometry.dispose();

    // Submodel B (beam + rigidly attached child beam + unparented internal helper beam)
    store.addRootPart('beam_5L', '#C91A09', [80, 0, 0]);
    const bBeam = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(bBeam, 'hole_4', 'pin_2L', '#A0A5A9', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
    });
    const bPin = useCadStore.getState().selectedInstanceId!;
    store.addRootPart('beam_3L', '#F2CD37', [80, 16, 0]);
    const bLoose = useCadStore.getState().selectedInstanceId!;
    const smBId = store.createSubmodel([bBeam, bPin, bLoose], 'SM-B')!;

    // Record relative offset of bLoose to bBeam before Joint
    const solvedBefore = useCadStore.getState().computedAssembly.solvedScene;
    const relLooseBefore = new THREE.Vector3(...solvedBefore[bLoose].worldTransform.position).sub(
      new THREE.Vector3(...solvedBefore[bBeam].worldTransform.position),
    );

    // Connect Submodel B (bBeam.hole_0) to Submodel A (aPin.pin_b) via Joint tool
    store.openJointToolForPart(bBeam);
    expect(useCadStore.getState().selectedInstanceIds).toHaveLength(3);
    store.selectConnectorForJoint({ instanceId: bBeam, connectorId: 'hole_0' });
    store.selectConnectorForJoint({ instanceId: aPin, connectorId: 'pin_b' });
    store.updateJointDraft({ jointType: 'revolute', angleOffsetDeg: 0 });
    store.commitJoint();

    st = useCadStore.getState();
    expect(st.parts[bBeam].parentConnection?.parentInstanceId).toBe(aPin);
    expect(st.parts[bBeam].parentConnection?.jointType).toBe('revolute');
    expect(st.submodels[smBId].rootInstanceId).toBe(bBeam);

    // Unparented member bLoose inside Submodel B moved rigidly with bBeam!
    const solvedAfter = st.computedAssembly.solvedScene;
    const relLooseAfter = new THREE.Vector3(...solvedAfter[bLoose].worldTransform.position).sub(
      new THREE.Vector3(...solvedAfter[bBeam].worldTransform.position),
    );
    expect(relLooseAfter.length()).toBeCloseTo(relLooseBefore.length(), 3);

    // Both submodels stay lightweight merged even during playback (revolute is between them, not inside)
    for (const smId of [smAId, smBId]) {
      expect(
        canRenderSubmodelMerged(st.submodels[smId], st.parts, PARTS_CATALOG, {
          activeSubmodelId: null,
          toolMode: 'select',
          isPlaying: true,
          movingInstanceId: null,
          dragTarget: null,
        }),
      ).toBe(true);
    }

    // Drag-and-snap STUD <-> ANTI_STUD between two plate submodels succeeds with zero false collision
    store.clearScene();
    store.setAutoPinJoinEnabled(false);
    store.addRootPart('plate_1x2', '#0055BF', [0, 0, 0]);
    const pA1 = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(pA1, 'stud_1', 'plate_round_1x1', '#F2CD37', {
      myConnectorId: 'anti_0',
      jointType: 'rigid',
    });
    const pA2 = useCadStore.getState().selectedInstanceId!;
    store.createSubmodel([pA1, pA2], 'Plate-A');

    store.addRootPart('plate_1x2', '#C91A09', [0, 10, 0]);
    const pB1 = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(pB1, 'stud_0', 'plate_round_1x1', '#F4F4F4', {
      myConnectorId: 'anti_0',
      jointType: 'rigid',
    });
    const pB2 = useCadStore.getState().selectedInstanceId!;
    store.createSubmodel([pB1, pB2], 'Plate-B');

    expect(store.startGroupDrag(pB1)).toBe(true);
    // Move pB1.anti_0 close to pA1.stud_0 (delta y = 3.2 - 10 = -6.8)
    store.updateGroupDrag([0, -6.8, 0], { snapToGrid: false });
    expect(useCadStore.getState().groupDrag?.snapTarget).not.toBeNull();
    expect(useCadStore.getState().groupDrag?.snapTarget?.flipped).toBe(true);
    store.endGroupDrag();
    expect(useCadStore.getState().parts[pB1].parentConnection?.parentInstanceId).toBe(pA1);
  });

  it('supports multi-track independent rotations, sliders, sequential clips, mute, loop, pose bake, and JSON round-trip', () => {
    const deg2rad = (d: number) => (d * Math.PI) / 180;
    const rad2deg = (r: number) => (r * 180) / Math.PI;

    // 1. Engine test: 2 independent rotations + 1 slider + sequential clip on same axis + muted clip
    const scene: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_7L',
        color: '#6C6E68',
        grounded: true,
        rootTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
      axisA: {
        instanceId: 'axisA',
        partTypeId: 'axle_4L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_0',
          myConnectorId: 'axle_0',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      axisB: {
        instanceId: 'axisB',
        partTypeId: 'axle_4L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_3',
          myConnectorId: 'axle_0',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      sliderC: {
        instanceId: 'sliderC',
        partTypeId: 'axle_4L',
        color: '#A0A5A9',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_6',
          myConnectorId: 'axle_0',
          jointType: 'slider',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };

    const tracks = [
      normalizeMotionTrack({
        id: 'tA1',
        instanceId: 'axisA',
        property: 'rotation_deg',
        startSec: 0,
        endSec: 2,
        fromValue: 0,
        toValue: 0,
        inputMode: 'speed',
        speedPerSec: 90,
        easing: 'linear',
      }),
      normalizeMotionTrack({
        id: 'tB1',
        instanceId: 'axisB',
        property: 'rotation_deg',
        startSec: 2,
        endSec: 4,
        fromValue: 0,
        toValue: 0,
        inputMode: 'speed',
        speedPerSec: 180,
        easing: 'linear',
      }),
      normalizeMotionTrack({
        id: 'tC1',
        instanceId: 'sliderC',
        property: 'slide_mm',
        startSec: 1,
        endSec: 3,
        fromValue: 0,
        toValue: 0,
        inputMode: 'speed',
        speedPerSec: 10,
        easing: 'linear',
      }),
      normalizeMotionTrack({
        id: 'tA2',
        instanceId: 'axisA',
        property: 'rotation_deg',
        startSec: 2.5,
        endSec: 4.5,
        fromValue: 0,
        toValue: -45,
        inputMode: 'delta',
        easing: 'linear',
      }),
      normalizeMotionTrack({
        id: 'tMuted',
        instanceId: 'axisB',
        property: 'rotation_deg',
        startSec: 0,
        endSec: 4,
        fromValue: 0,
        toValue: 720,
        enabled: false,
        easing: 'linear',
      }),
    ];

    expect(tracks[0].toValue).toBeCloseTo(180, 4);
    expect(tracks[1].toValue).toBeCloseTo(360, 4);
    expect(tracks[2].toValue).toBeCloseTo(20, 4);
    expect(tracks[3].speedPerSec).toBeCloseTo(-22.5, 4);

    const r0 = computeTimelineAssembly(scene, tracks, 0, PARTS_CATALOG);
    expect(rad2deg(r0.activeAnglesRad.axisA)).toBeCloseTo(0, 3);
    expect(rad2deg(r0.activeAnglesRad.axisB)).toBeCloseTo(0, 3);
    expect(r0.activeSlidesMm.sliderC).toBeCloseTo(0, 3);

    const r1 = computeTimelineAssembly(scene, tracks, 1, PARTS_CATALOG);
    expect(rad2deg(r1.activeAnglesRad.axisA)).toBeCloseTo(90, 3);
    expect(rad2deg(r1.activeAnglesRad.axisB)).toBeCloseTo(0, 3);
    expect(r1.activeSlidesMm.sliderC).toBeCloseTo(0, 3);

    const r2 = computeTimelineAssembly(scene, tracks, 2, PARTS_CATALOG);
    expect(rad2deg(r2.activeAnglesRad.axisA)).toBeCloseTo(180, 3);
    expect(rad2deg(r2.activeAnglesRad.axisB)).toBeCloseTo(0, 3);
    expect(r2.activeSlidesMm.sliderC).toBeCloseTo(10, 3);

    const r3 = computeTimelineAssembly(scene, tracks, 3, PARTS_CATALOG, { prevResult: r2 });
    // Axis A holds +180° from tA1 and adds -11.25° from tA2 (0.5s out of 2s of -45°)
    expect(rad2deg(r3.activeAnglesRad.axisA)).toBeCloseTo(168.75, 2);
    expect(rad2deg(r3.activeAnglesRad.axisB)).toBeCloseTo(180, 2);
    expect(r3.activeSlidesMm.sliderC).toBeCloseTo(20, 3);

    const r4 = computeTimelineAssembly(scene, tracks, 4, PARTS_CATALOG, { prevResult: r3 });
    expect(rad2deg(r4.activeAnglesRad.axisB)).toBeCloseTo(360, 2);
    expect(r4.activeSlidesMm.sliderC).toBeCloseTo(20, 3);

    const r45 = computeTimelineAssembly(scene, tracks, 4.5, PARTS_CATALOG, { prevResult: r4 });
    // Sequential clips on axisA accumulate: +180° - 45° = +135°
    expect(rad2deg(r45.activeAnglesRad.axisA)).toBeCloseTo(135, 2);

    // 2. Store integration: driven-only restriction, sequential chain, speed resize, toggle OFF/ON, pose bake, JSON round-trip
    const store = useCadStore.getState();
    store.clearScene();
    store.setAutoPinJoinEnabled(false);
    store.addRootPart('beam_7L', '#6C6E68', [0, 0, 0]);
    const baseId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(baseId, 'hole_0', 'axle_4L', '#1B2A34', {
      myConnectorId: 'axle_0',
      jointType: 'revolute',
    });
    const axA = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(baseId, 'hole_3', 'axle_4L', '#1B2A34', {
      myConnectorId: 'axle_0',
      jointType: 'revolute',
    });
    const axB = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(baseId, 'hole_5', 'axle_4L', '#A0A5A9', {
      myConnectorId: 'axle_0',
      jointType: 'slider',
    });
    const slC = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(baseId, 'hole_6', 'axle_4L', '#C91A09', {
      myConnectorId: 'axle_0',
      jointType: 'revolute',
    });
    const axOff = useCadStore.getState().selectedInstanceId!;

    // No part has drive ON yet -> adding tracks must be rejected
    expect(
      getDrivenJointCandidates(
        useCadStore.getState().parts,
        PARTS_CATALOG,
        useCadStore.getState().computedAssembly.solvedScene,
      ),
    ).toHaveLength(0);
    expect(store.addMotionTimelineTrack()).toBeNull();
    expect(store.addMotionTimelineTrack({ instanceId: axOff })).toBeNull();

    // Enable drive ONLY on axA, axB, and slider slC (keep axOff OFF)
    store.updatePartDriver(axA, { enabled: true, rpm: 30, direction: 1 });
    store.updatePartDriver(axB, { enabled: true, rpm: 30, direction: 1 });
    store.updatePartDriver(slC, { enabled: true, rpm: 30, direction: 1 });

    const drivenCands = getDrivenJointCandidates(
      useCadStore.getState().parts,
      PARTS_CATALOG,
      useCadStore.getState().computedAssembly.solvedScene,
    );
    const drivenIds = drivenCands.map((c) => c.instanceId);
    expect(drivenIds).toContain(axA);
    expect(drivenIds).toContain(axB);
    expect(drivenIds).toContain(slC);
    expect(drivenIds).not.toContain(axOff);

    // Requesting a non-driven part explicitly is rejected
    expect(store.addMotionTimelineTrack({ instanceId: axOff })).toBeNull();

    const t1Id = store.addMotionTimelineTrack({
      instanceId: axA,
      property: 'rotation_deg',
      startSec: 0,
      endSec: 2,
      inputMode: 'speed',
      speedPerSec: 90,
    });
    expect(t1Id).not.toBeNull();
    expect(useCadStore.getState().motionStudyMode).toBe('timeline');

    // Resizing duration in speed mode recalculates toValue automatically
    store.updateMotionTimelineTrack(t1Id!, { endSec: 3 });
    const resized = useCadStore.getState().motionTimelineTracks.find((t) => t.id === t1Id)!;
    expect(resized.toValue).toBeCloseTo(270, 3);

    // One-click sequential add picks another driven axis (never axOff) and starts right after t1
    const t2Id = store.addSequentialTrackAfter(t1Id!);
    expect(t2Id).not.toBeNull();
    const t2 = useCadStore.getState().motionTimelineTracks.find((t) => t.id === t2Id)!;
    expect(t2.instanceId).not.toBe(axOff);
    expect(t2.instanceId).not.toBe(axA);
    expect(t2.startSec).toBeCloseTo(3, 3);
    expect(t2.endSec).toBeCloseTo(6, 3);

    // Turning drive OFF on axB excludes it from timeline evaluation immediately
    store.updateMotionTimelineTrack(t2Id!, {
      instanceId: axB,
      property: 'rotation_deg',
      startSec: 0,
      endSec: 2,
      inputMode: 'speed',
      speedPerSec: 90,
    });
    store.setMotionTimeSec(1);
    expect(rad2deg(useCadStore.getState().computedAssembly.activeAnglesRad[axB])).toBeCloseTo(90, 2);
    store.updatePartDriver(axB, { enabled: false, rpm: 30, direction: 1 });
    expect(rad2deg(useCadStore.getState().computedAssembly.activeAnglesRad[axB])).toBeCloseTo(0, 2);
    expect(rad2deg(useCadStore.getState().computedAssembly.activeAnglesRad[axA])).toBeCloseTo(90, 2);
    // Turning drive back ON restores its timeline motion
    store.updatePartDriver(axB, { enabled: true, rpm: 30, direction: 1 });
    expect(rad2deg(useCadStore.getState().computedAssembly.activeAnglesRad[axB])).toBeCloseTo(90, 2);

    // Scrub & bake pose into base parts (180° wraps to ±180° modulo 360°)
    store.setMotionTimeSec(2);
    expect(Math.abs(rad2deg(useCadStore.getState().computedAssembly.activeAnglesRad[axA]))).toBeCloseTo(180, 2);
    store.applyCurrentMotionPose();
    expect(Math.abs(useCadStore.getState().parts[axA].parentConnection?.angleOffset ?? 0)).toBeCloseTo(deg2rad(180), 3);

    // JSON round-trip preserves full timeline state: tracks, metadata, mode, duration, loop, expanded, playbackSpeed, selectedTrackId
    store.setMotionTimelineLoop(false);
    store.setPlaybackSpeed(1.5);
    store.setMotionTimelineExpanded(true);
    store.selectMotionTrack(t2Id);
    store.updateMotionTimelineTrack(t1Id!, { easing: 'ease_in_out', label: 'ブーム上昇' });
    const savedTracks = useCadStore.getState().motionTimelineTracks;
    const savedT1 = savedTracks.find((t) => t.id === t1Id)!;
    const json = store.exportProjectJson();
    store.clearScene();
    expect(useCadStore.getState().motionTimelineTracks).toHaveLength(0);
    store.importProjectJson(json);
    const afterImport = useCadStore.getState();
    expect(afterImport.motionStudyMode).toBe('timeline');
    expect(afterImport.motionTimelineLoop).toBe(false);
    expect(afterImport.motionTimelineExpanded).toBe(true);
    expect(afterImport.motionBarOpen).toBe(true);
    expect(afterImport.playbackSpeed).toBeCloseTo(1.5, 4);
    expect(afterImport.selectedMotionTrackId).toBe(t2Id);
    expect(afterImport.motionTimelineTracks).toHaveLength(2);
    expect(afterImport.motionTimelineDurationSec).toBeGreaterThanOrEqual(6);
    const importedT1 = afterImport.motionTimelineTracks.find((t) => t.id === t1Id)!;
    expect(importedT1.inputMode).toBe(savedT1.inputMode);
    expect(importedT1.speedPerSec).toBeCloseTo(savedT1.speedPerSec ?? 0, 3);
    expect(importedT1.easing).toBe('ease_in_out');
    expect(importedT1.enabled).toBe(savedT1.enabled);
    expect(importedT1.fromValue).toBeCloseTo(savedT1.fromValue, 3);
    expect(importedT1.toValue).toBeCloseTo(savedT1.toValue, 3);
    expect(importedT1.startSec).toBeCloseTo(savedT1.startSec, 3);
    expect(importedT1.endSec).toBeCloseTo(savedT1.endSec, 3);
    expect(importedT1.label).toBe('ブーム上昇');

    // Timeline mode with 0 tracks still preserves mode and duration on save/import
    const emptyTimelineJson = JSON.stringify({
      ...JSON.parse(json),
      motionTimeline: {
        mode: 'timeline',
        durationSec: 12.5,
        loop: true,
        tracks: [],
      },
    });
    store.importProjectJson(emptyTimelineJson);
    expect(useCadStore.getState().motionStudyMode).toBe('timeline');
    expect(useCadStore.getState().motionTimelineDurationSec).toBeCloseTo(12.5, 3);
    expect(useCadStore.getState().motionTimelineExpanded).toBe(true);
    expect(useCadStore.getState().motionBarOpen).toBe(true);

    // Legacy file with motionTimeline.tracks and no explicit `expanded` defaults expanded & bar open
    const legacyObj = JSON.parse(json);
    delete legacyObj.motionTimeline.expanded;
    delete legacyObj.motionTimeline.mode;
    store.setMotionTimelineExpanded(false);
    store.importProjectJson(JSON.stringify(legacyObj));
    expect(useCadStore.getState().motionStudyMode).toBe('timeline');
    expect(useCadStore.getState().motionTimelineExpanded).toBe(true);
    expect(useCadStore.getState().motionBarOpen).toBe(true);

    // Non-looping advance stops at durationSec
    store.setMotionTimeSec(afterImport.motionTimelineDurationSec - 0.01);
    store.setPlaying(true);
    store.advanceMotionLive(0.05);
    expect(useCadStore.getState().isPlaying).toBe(false);
    expect(useCadStore.getState().motionTimeSec).toBeCloseTo(afterImport.motionTimelineDurationSec, 3);
    clearLiveMotionFrame();
  });

  it('implements Level-1 simple gravity: floor grounding snap, free-hinge droop, and ungrounded component settlement', () => {
    const store = useCadStore.getState();
    store.clearScene();
    store.setAutoPinJoinEnabled(false);

    // 1. snapAssemblyToFloor shifts a floating beam flush to STUDIO_FLOOR_Y
    store.addRootPart('beam_5L', '#6C6E68', [0, 30, 0]);
    const baseId = useCadStore.getState().selectedInstanceId!;
    store.snapAssemblyToFloor();
    let st = useCadStore.getState();
    const minAfterSnap = computeAssemblyMinY(st.parts, st.computedAssembly.solvedScene);
    expect(minAfterSnap).not.toBeNull();
    expect(minAfterSnap!).toBeCloseTo(STUDIO_FLOOR_Y, 2);

    // 2. Free smooth-pin revolute beam droops toward -Y when gravityEnabled is true
    store.attachPartToConnector(baseId, 'hole_4', 'pin_2L_smooth', '#A0A5A9', {
      myConnectorId: 'pin_a',
      jointType: 'revolute',
    });
    const smoothPinId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(smoothPinId, 'pin_b', 'beam_7L', '#C91A09', {
      myConnectorId: 'hole_0',
      jointType: 'revolute',
      angleOffset: 0, // horizontal initially (+X)
    });
    const freeArmId = useCadStore.getState().selectedInstanceId!;

    // Friction-pin beam must NOT droop under simple gravity
    store.attachPartToConnector(baseId, 'hole_0', 'pin_2L', '#1B2A34', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
    });
    const fricPinId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(fricPinId, 'pin_b', 'beam_7L', '#0055BF', {
      myConnectorId: 'hole_0',
      jointType: 'revolute',
      angleOffset: 0,
    });
    const fricArmId = useCadStore.getState().selectedInstanceId!;

    // Ungrounded floating part settles down onto STUDIO_FLOOR_Y
    store.addRootPart('beam_3L', '#F2CD37', [80, 40, 0]);
    const floatId = useCadStore.getState().selectedInstanceId!;
    useCadStore.setState((s) => ({
      parts: {
        ...s.parts,
        [floatId]: { ...s.parts[floatId], grounded: false },
      },
    }));

    st = useCadStore.getState();
    const res = applySimpleGravityPass(st.parts, PARTS_CATALOG, st.computedAssembly, {
      floorY: STUDIO_FLOOR_Y,
    });
    const pivotY = res.solvedScene[smoothPinId].connectors.pin_b.worldPosition[1];
    const freeTipY = res.solvedScene[freeArmId].connectors.hole_6.worldPosition[1];
    // Free smooth-pin arm droops straight down (~-48mm below pivot)
    expect(freeTipY).toBeLessThan(pivotY - 40);

    const fricPivotY = res.solvedScene[fricPinId].connectors.pin_b.worldPosition[1];
    const fricTipY = res.solvedScene[fricArmId].connectors.hole_6.worldPosition[1];
    // Friction-pin arm stays horizontal
    expect(Math.abs(fricTipY - fricPivotY)).toBeLessThan(0.5);

    const floatMinY = computeAssemblyMinY(st.parts, res.solvedScene, [floatId]);
    expect(floatMinY!).toBeCloseTo(STUDIO_FLOOR_Y, 2);

    // Store toggleGravity flips state cleanly
    store.toggleGravity();
    expect(useCadStore.getState().gravityEnabled).toBe(true);
    store.toggleGravity();
    expect(useCadStore.getState().gravityEnabled).toBe(false);
  });

  it('droops 42088 basket hinge with self-contained internal closed loop while preserving boundary-crossing loops', () => {
    const store = useCadStore.getState();

    // 1. Real 42088 preset: connector_my6w5txb_36 sits on red axle axle_my6w350x_30 (cylindrical)
    //    and contains the internal loop axle_my6wa4h9_47 <-> beam_my6wbg31_53 completely inside its subtree.
    store.loadPreset('cherry_picker_42088');
    const before = useCadStore.getState().computedAssembly;
    const angleBefore = before.activeAnglesRad.connector_my6w5txb_36;
    const basketYBefore = before.solvedScene.beam_my6w8k78_41.worldTransform.position[1];

    const pABefore = new THREE.Vector3(...before.solvedScene.axle_my6wa4h9_47.connectors.axle_2.worldPosition);
    const pBBefore = new THREE.Vector3(...before.solvedScene.beam_my6wbg31_53.connectors.hole_x2.worldPosition);
    const loopDistBefore = pABefore.distanceTo(pBBefore);

    store.toggleGravity();
    expect(useCadStore.getState().gravityEnabled).toBe(true);
    const after = useCadStore.getState().computedAssembly;
    const angleAfter = after.activeAnglesRad.connector_my6w5txb_36;
    const basketYAfter = after.solvedScene.beam_my6w8k78_41.worldTransform.position[1];

    expect(Math.abs(angleAfter - angleBefore)).toBeGreaterThan(0.05);
    expect(basketYAfter).toBeLessThan(basketYBefore);

    // Internal basket closed loop stays rigidly intact (zero deformation vs before gravity)
    const pA = new THREE.Vector3(...after.solvedScene.axle_my6wa4h9_47.connectors.axle_2.worldPosition);
    const pB = new THREE.Vector3(...after.solvedScene.beam_my6wbg31_53.connectors.hole_x2.worldPosition);
    expect(pA.distanceTo(pB)).toBeCloseTo(loopDistBefore, 4);

    // Timeline playback at t = 2.0s keeps zero warnings and keeps internal loop rigidly intact
    store.setMotionTimeSec(2.0);
    const at2 = useCadStore.getState().computedAssembly;
    expect(at2.warnings).toEqual([]);
    const pA2 = new THREE.Vector3(...at2.solvedScene.axle_my6wa4h9_47.connectors.axle_2.worldPosition);
    const pB2 = new THREE.Vector3(...at2.solvedScene.beam_my6wbg31_53.connectors.hole_x2.worldPosition);
    expect(pA2.distanceTo(pB2)).toBeCloseTo(loopDistBefore, 4);

    // Submodel containing internal non-rigid joint unmerges during playback when gravityEnabled is true
    const basketSm = Object.values(useCadStore.getState().submodels).find((sm) =>
      sm.memberIds.includes('connector_my6w5txb_36'),
    );
    expect(basketSm).toBeDefined();
    expect(
      canRenderSubmodelMerged(basketSm!, useCadStore.getState().parts, PARTS_CATALOG, {
        activeSubmodelId: null,
        toolMode: 'select',
        isPlaying: true,
        gravityEnabled: true,
        movingInstanceId: null,
        dragTarget: null,
      }),
    ).toBe(false);

    // 2. Boundary-crossing loop (crank_rocker) MUST stay excluded from simple gravity droop
    store.loadPreset('crank_rocker');
    const crRes = useCadStore.getState().computedAssembly;
    expect(crRes.residualErrorMm).toBeLessThan(0.05);
    expect(crRes.warnings).toEqual([]);

    // Reset gravityEnabled back to default OFF for subsequent tests
    store.toggleGravity();
    expect(useCadStore.getState().gravityEnabled).toBe(false);
  });

  it('reflects simple gravity in studio render frame evaluation for timeline and turntable modes', () => {
    const store = useCadStore.getState();
    store.loadPreset('cherry_picker_42088');
    const { parts, motionTimelineTracks } = useCadStore.getState();
    expect(motionTimelineTracks).toHaveLength(2);

    // Timeline mode at t = 0s
    const noGrav0 = computeStudioVideoFrame(
      parts,
      { animationMode: 'timeline', timelineTracks: motionTimelineTracks, gravityEnabled: false },
      0,
    );
    const grav0 = computeStudioVideoFrame(
      parts,
      { animationMode: 'timeline', timelineTracks: motionTimelineTracks, gravityEnabled: true },
      0,
    );
    const loopDist0 = new THREE.Vector3(...noGrav0.solvedScene.axle_my6wa4h9_47.connectors.axle_2.worldPosition).distanceTo(
      new THREE.Vector3(...noGrav0.solvedScene.beam_my6wbg31_53.connectors.hole_x2.worldPosition),
    );
    expect(grav0.warnings).toEqual([]);
    expect(grav0.solvedScene.beam_my6w8k78_41.worldTransform.position[1]).toBeLessThan(
      noGrav0.solvedScene.beam_my6w8k78_41.worldTransform.position[1],
    );
    expect(
      new THREE.Vector3(...grav0.solvedScene.axle_my6wa4h9_47.connectors.axle_2.worldPosition).distanceTo(
        new THREE.Vector3(...grav0.solvedScene.beam_my6wbg31_53.connectors.hole_x2.worldPosition),
      ),
    ).toBeCloseTo(loopDist0, 4);

    // Timeline mode at t = 3.0s
    const noGrav3 = computeStudioVideoFrame(
      parts,
      { animationMode: 'timeline', timelineTracks: motionTimelineTracks, gravityEnabled: false },
      3.0,
    );
    const grav3 = computeStudioVideoFrame(
      parts,
      { animationMode: 'timeline', timelineTracks: motionTimelineTracks, gravityEnabled: true },
      3.0,
    );
    expect(grav3.warnings).toEqual([]);
    expect(grav3.solvedScene.beam_my6w8k78_41.worldTransform.position[1]).toBeLessThan(
      noGrav3.solvedScene.beam_my6w8k78_41.worldTransform.position[1],
    );
    expect(
      new THREE.Vector3(...grav3.solvedScene.axle_my6wa4h9_47.connectors.axle_2.worldPosition).distanceTo(
        new THREE.Vector3(...grav3.solvedScene.beam_my6wbg31_53.connectors.hole_x2.worldPosition),
      ),
    ).toBeCloseTo(loopDist0, 4);

    // Turntable mode at t = 0s
    const noGravTurn = computeStudioVideoFrame(
      parts,
      { animationMode: 'turntable', gravityEnabled: false },
      0,
    );
    const gravTurn = computeStudioVideoFrame(
      parts,
      { animationMode: 'turntable', gravityEnabled: true },
      0,
    );
    expect(gravTurn.warnings).toEqual([]);
    expect(gravTurn.solvedScene.beam_my6w8k78_41.worldTransform.position[1]).toBeLessThan(
      noGravTurn.solvedScene.beam_my6w8k78_41.worldTransform.position[1],
    );
  });

  it('computes exact deterministic video timestamps for 60fps/30fps and optimizes GIF specs', () => {
    // 5s @ 60fps => exact 300 frames, totalDurationUs === 5_000_000
    const t60 = computeVideoFrameTiming(5, 60);
    expect(t60.totalFrames).toBe(300);
    expect(t60.totalDurationUs).toBe(5_000_000);
    expect(t60.timestampsUs[0]).toBe(0);
    expect(t60.timestampsUs[299] + t60.durationsUs[299]).toBe(5_000_000);
    for (let i = 1; i < t60.totalFrames; i++) {
      expect(t60.timestampsUs[i]).toBeGreaterThan(t60.timestampsUs[i - 1]);
      expect(t60.timestampsUs[i - 1] + t60.durationsUs[i - 1]).toBe(t60.timestampsUs[i]);
    }

    // 5s @ 30fps => exact 150 frames, totalDurationUs === 5_000_000
    const t30 = computeVideoFrameTiming(5, 30);
    expect(t30.totalFrames).toBe(150);
    expect(t30.totalDurationUs).toBe(5_000_000);

    // 6.5s @ 60fps => exact 390 frames, totalDurationUs === 6_500_000
    const t65 = computeVideoFrameTiming(6.5, 60);
    expect(t65.totalFrames).toBe(390);
    expect(t65.totalDurationUs).toBe(6_500_000);

    // GIF spec caps width <= 720 (even), fps <= 20 (delayMs >= 50ms), exact duration
    const gifSpec = computeGifRenderSpec(1920, 1080, 5, 60);
    expect(gifSpec.width).toBe(720);
    expect(gifSpec.height % 2).toBe(0);
    expect(gifSpec.height).toBeGreaterThanOrEqual(404);
    expect(gifSpec.height).toBeLessThanOrEqual(406);
    expect(gifSpec.fps).toBe(20);
    expect(gifSpec.delayMs).toBe(50);
    expect(gifSpec.totalFrames).toBe(100);
    expect(gifSpec.totalFrames * gifSpec.delayMs).toBe(5000);

    // Verify gifenc encodes a sample RGBA frame into a valid GIF89a header
    const w = 4;
    const h = 4;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 220;
      rgba[i * 4 + 1] = 38;
      rgba[i * 4 + 2] = 38;
      rgba[i * 4 + 3] = 255;
    }
    const palette = quantize(rgba, 256);
    const indexed = applyPalette(rgba, palette);
    const gif = GIFEncoder();
    gif.writeFrame(indexed, w, h, { palette, delay: 50, repeat: 0 });
    gif.finish();
    const bytes = gif.bytes();
    const header = String.fromCharCode(...bytes.slice(0, 6));
    expect(header).toBe('GIF89a');
    expect(bytes.length).toBeGreaterThan(20);
  });

  it('applies all 7 Google Doc parts fixes and adds 18939 turntable family & 18942 gear rack', () => {
    const listIds = new Set(PARTS_LIST.map((p) => p.id));

    // 2. triangle_thin (2905): 6 holes (no center [0,0,0] hole) + dual open cutout windows
    const tri = PARTS_CATALOG.triangle_thin;
    expect(tri.designId).toBe('2905');
    expect(tri.connectors).toHaveLength(6);
    expect(
      tri.connectors.some(
        (c) => Math.abs(c.localPosition[0]) < 0.1 && Math.abs(c.localPosition[1]) < 0.1,
      ),
    ).toBe(false);
    const triGeom = getPartGeometry('triangle_thin');
    expect(triGeom.attributes.position.count).toBeGreaterThan(0);
    // Verify hanger cutout windows are open (no triangles inside x in [4.5..7.5], y in [-3.2..-1.8])
    const tPos = triGeom.attributes.position;
    let windowHits = 0;
    for (let i = 0; i < tPos.count; i += 3) {
      const mx = (tPos.getX(i) + tPos.getX(i + 1) + tPos.getX(i + 2)) / 3;
      const my = (tPos.getY(i) + tPos.getY(i + 1) + tPos.getY(i + 2)) / 3;
      if (Math.abs(mx) > 4.5 && Math.abs(mx) < 7.5 && my > -3.2 && my < -1.8) {
        windowHits++;
      }
    }
    expect(windowHits).toBe(0);

    // 3. crank_cam (6575): thin ~4mm eccentric cam with designId 6575
    const cam = PARTS_CATALOG.crank_cam;
    expect(cam.designId).toBe('6575');
    const camGeom = getPartGeometry('crank_cam');
    camGeom.computeBoundingBox();
    const camDepth = camGeom.boundingBox!.max.z - camGeom.boundingBox!.min.z;
    expect(camDepth).toBeGreaterThan(3.0);
    expect(camDepth).toBeLessThan(5.0);
    expect(PARTS_CATALOG.engine_camshaft.designId).toBeUndefined();

    // 4. brick_1x2_vertical_axle removed from PARTS_LIST but kept in PARTS_CATALOG as legacy
    expect(listIds.has('brick_1x2_vertical_axle')).toBe(false);
    expect(PARTS_CATALOG.brick_1x2_vertical_axle).toBeDefined();

    // 5. beacon_light_58176 classified under system (通常パーツ)
    expect(PARTS_CATALOG.beacon_light_58176.category).toBe('system');
    expect(PARTS_CATALOG.beacon_light_58176.subcategory).toBe('通常パーツ');

    // 6. axle_5_5L_stop (32209): stop collar positioned at 1L from short end (~z=-13.2mm, NOT z=0)
    const axleGeom = getPartGeometry('axle_5_5L_stop');
    const aPos = axleGeom.attributes.position;
    let maxRAtStop = 0;
    let maxRAtCenter = 0;
    for (let i = 0; i < aPos.count; i++) {
      const r = Math.hypot(aPos.getX(i), aPos.getY(i));
      const z = aPos.getZ(i);
      if (Math.abs(z - -13.2) < 1.5) maxRAtStop = Math.max(maxRAtStop, r);
      if (Math.abs(z) < 1.5) maxRAtCenter = Math.max(maxRAtCenter, r);
    }
    expect(maxRAtStop).toBeGreaterThan(2.9);
    expect(maxRAtCenter).toBeLessThan(2.6);

    // 7. 18939 turntable family & 18942 gear rack registered with valid BVH geometries
    for (const id of [
      'turntable_60T_base_18939',
      'turntable_60T_18938',
      'gear_rack_1x14x2_18942',
    ] as const) {
      expect(listIds.has(id)).toBe(true);
      const col = getPartCollisionGeometry(id);
      expect(col.boundsTree).toBeDefined();
      expect(col.attributes.position.count).toBeGreaterThan(0);
    }
    expect(PARTS_CATALOG.turntable_60T_base_18939.connectors.filter((c) => c.id.startsWith('mount_'))).toHaveLength(8);
    expect(PARTS_CATALOG.turntable_60T_18938.connectors.filter((c) => c.id.startsWith('mount_'))).toHaveLength(8);
    expect(PARTS_CATALOG.gear_rack_1x14x2_18942.connectors.filter((c) => c.type === 'AXLE_HOLE')).toHaveLength(4);
    expect(PARTS_CATALOG.gear_rack_1x14x2_18942.connectors.filter((c) => c.type === 'PIN_HOLE')).toHaveLength(7);

    // 18939 base & 18938 top mate coaxially as a revolute joint
    const store = useCadStore.getState();
    store.clearScene();
    store.setAutoPinJoinEnabled(false);
    store.addRootPart('turntable_60T_base_18939', '#A0A5A9', [0, 0, 0]);
    const baseTt = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(baseTt, 'turntable_axis', 'turntable_60T_18938', '#1B2A34', {
      myConnectorId: 'center',
      jointType: 'revolute',
    });
    const topTt = useCadStore.getState().selectedInstanceId!;
    expect(useCadStore.getState().parts[topTt].parentConnection?.jointType).toBe('revolute');
    expect(useCadStore.getState().computedAssembly.warnings).toEqual([]);
  });
});
