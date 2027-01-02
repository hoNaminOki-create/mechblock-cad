import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getAvailableColorsForPart,
  getColorByCode,
  PARTS_CATALOG,
} from '../../catalog/partsCatalog';
import { useCadStore } from '../../store/useCadStore';
import { assembleSet42088WithActions } from '../buildSet42088';
import {
  computeAssembly,
  computeDriverCycleSec,
  computeDriverDeltaRad,
  computeDriverTimeForDeg,
  snapSlideOffsetMm,
} from '../kinematicsSolver';

describe('LEGO Technic 42088 Cherry Picker & CAD UX improvements', () => {
  beforeEach(() => {
    useCadStore.getState().clearScene();
    useCadStore.getState().setAutoPinJoinEnabled(true);
  });

  it('assembles 42088 Cherry Picker via real CAD store actions with authentic colors and closed-loop leveling', () => {
    const store = useCadStore.getState();
    const ids = assembleSet42088WithActions({
      clearScene: store.clearScene,
      setAutoPinJoinEnabled: store.setAutoPinJoinEnabled,
      addRootPart: store.addRootPart,
      attachPartToConnector: store.attachPartToConnector,
      openJointTool: store.openJointTool,
      selectConnectorForJoint: store.selectConnectorForJoint,
      commitJoint: store.commitJoint,
      updatePartDriver: store.updatePartDriver,
      getSelectedId: () => useCadStore.getState().selectedInstanceId,
    });

    const next = useCadStore.getState();
    const partList = Object.values(next.parts);
    expect(partList.length).toBeGreaterThanOrEqual(20);
    expect(next.parts[ids.chassisId]?.grounded).toBe(true);
    expect(next.parts[ids.crankLBeamId]?.parentConnection?.parentConnectorId).toBe(
      'axle_3',
    );
    expect(next.parts[ids.parallelArmId]?.secondaryConstraints.length).toBeGreaterThan(0);

    // Every assembled part must use an authentic color for its mold
    for (const part of partList) {
      const def = PARTS_CATALOG[part.partTypeId];
      expect(def).toBeDefined();
      const allowedHexes = new Set(
        getAvailableColorsForPart(def).map((c) => c.hex.toUpperCase()),
      );
      expect(allowedHexes.has(part.color.toUpperCase())).toBe(true);
    }

    // Verify self-leveling basket attitude stays horizontal throughout boom elevation
    const upRef = new THREE.Vector3(0, 1, 0);
    const baseline = computeAssembly(next.parts, PARTS_CATALOG, {
      timeSec: 0,
      seedBranches: true,
    });
    const baseBasketQuat = new THREE.Quaternion(
      ...baseline.solvedScene[ids.basketId].worldTransform.quaternion,
    );
    const baseUp = upRef.clone().applyQuaternion(baseBasketQuat);

    for (const t of [0.1, 0.25, 0.75, 1.25, 1.75, 2.5, 4.0]) {
      const frame = computeAssembly(next.parts, PARTS_CATALOG, {
        timeSec: t,
        seedBranches: true,
      });
      const q = new THREE.Quaternion(
        ...frame.solvedScene[ids.basketId].worldTransform.quaternion,
      );
      const curUp = upRef.clone().applyQuaternion(q);
      expect(frame.warnings.length).toBe(0);
      expect(baseUp.dot(curUp)).toBeGreaterThan(0.999);
    }
  });

  it('loads cherry_picker_42088 preset cleanly and advances motion without warnings', () => {
    const store = useCadStore.getState();
    store.loadPreset('cherry_picker_42088');
    const state = useCadStore.getState();

    expect(state.activePresetId).toBe('cherry_picker_42088');
    expect(Object.keys(state.parts).length).toBe(157);
    expect(Object.keys(state.submodels).length).toBe(2);
    expect(state.motionStudyMode).toBe('timeline');
    expect(state.motionTimelineTracks.length).toBe(2);
    expect(state.computedAssembly.warnings.length).toBe(0);

    for (const p of Object.values(state.parts)) {
      const def = PARTS_CATALOG[p.partTypeId];
      const allowed = new Set(
        getAvailableColorsForPart(def).map((c) => c.hex.toUpperCase()),
      );
      expect(allowed.has(p.color.toUpperCase())).toBe(true);
    }

    store.setPlaying(true);
    store.advanceMotion(0.05);
    store.advanceMotion(0.05);
    const after = useCadStore.getState();
    expect(after.motionTimeSec).toBeCloseTo(0.1, 4);
    expect(after.computedAssembly.warnings.length).toBe(0);
  });

  it('auto-joins aligned pin & nearby beam hole only when autoPinJoinEnabled is ON', () => {
    const blk = getColorByCode('BLK').hex;
    const red = getColorByCode('RED').hex;

    // 1) Enabled: add beam_5L (grounded) + pin_2L at hole_2 (pin_b is at x=0, y=0, z=+8)
    // Then add root beam_3L positioned so its hole_1 lies right at pin_b (0, 0, +8)
    const store = useCadStore.getState();
    store.setAutoPinJoinEnabled(true);
    store.addRootPart('beam_5L', blk, [0, 0, 0]);
    const baseId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(baseId, 'hole_2', 'pin_2L', blk, {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
      slideOffset: 0,
    });

    // Place a root beam_3L whose hole_1 is at [0, 0, 8] -> root center at [0, 0, 8]
    store.addRootPart('beam_3L', red, [0, 0, 8]);
    const joinedBeamId = useCadStore.getState().selectedInstanceId!;
    expect(useCadStore.getState().parts[joinedBeamId]?.parentConnection).not.toBeNull();

    // 2) Disabled: same setup must stay an independent root
    store.clearScene();
    store.setAutoPinJoinEnabled(false);
    store.addRootPart('beam_5L', blk, [0, 0, 0]);
    const baseOffId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(baseOffId, 'hole_2', 'pin_2L', blk, {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
      slideOffset: 0,
    });
    store.addRootPart('beam_3L', red, [0, 0, 8]);
    const freeBeamId = useCadStore.getState().selectedInstanceId!;
    expect(useCadStore.getState().parts[freeBeamId]?.parentConnection).toBeNull();
  });

  it('restricts part colors to authentic LEGO colors only', () => {
    const store = useCadStore.getState();
    const lime = getColorByCode('LIM').hex;
    const red = getColorByCode('RED').hex;

    // wheel_hub_30 does not exist in LIME; placing or updating should enforce an authentic color
    store.startPlacingPart('wheel_hub_30');
    store.setActiveColor(lime);
    expect(useCadStore.getState().activeColor.toUpperCase()).not.toBe(lime.toUpperCase());

    store.addRootPart('wheel_hub_30', lime, [0, 0, 0]);
    const wheelId = useCadStore.getState().selectedInstanceId!;
    const wheel = useCadStore.getState().parts[wheelId];
    const allowedWheel = getAvailableColorsForPart(PARTS_CATALOG.wheel_hub_30).map((c) =>
      c.hex.toUpperCase(),
    );
    expect(allowedWheel).toContain(wheel.color.toUpperCase());

    store.updatePartColor(wheelId, red);
    expect(allowedWheel).toContain(
      useCadStore.getState().parts[wheelId].color.toUpperCase(),
    );
  });

  it('supports marquee multi-selection, batch color/delete, and 4mm grid-snapped group drag', () => {
    const blk = getColorByCode('BLK').hex;
    const org = getColorByCode('ORG').hex;
    const store = useCadStore.getState();

    store.addRootPart('beam_5L', blk, [0, 0, 0]);
    const id1 = useCadStore.getState().selectedInstanceId!;
    store.addRootPart('beam_5L', blk, [0, 24, 0]);
    const id2 = useCadStore.getState().selectedInstanceId!;

    store.setSelectedParts([id1, id2]);
    expect(useCadStore.getState().selectedInstanceIds).toEqual([id1, id2]);

    // Dragging non-grounded id2 while both are selected moves id2 with 4mm grid snap
    store.startGroupDrag(id2);
    store.updateGroupDrag([6.2, 6.1, 0], { snapToGrid: true });
    store.endGroupDrag();
    const pos2 = useCadStore.getState().computedAssembly.solvedScene[id2].worldTransform.position;
    expect(pos2[0]).toBeCloseTo(8, 3);
    expect(pos2[1]).toBeCloseTo(32, 3);

    // Batch authentic color update
    store.updateSelectedPartsColor(org);
    expect(useCadStore.getState().parts[id1].color.toUpperCase()).toBe(org.toUpperCase());
    expect(useCadStore.getState().parts[id2].color.toUpperCase()).toBe(org.toUpperCase());

    // Batch delete clears selected parts
    store.deleteSelectedParts();
    expect(Object.keys(useCadStore.getState().parts).length).toBe(0);
    expect(useCadStore.getState().selectedInstanceIds).toEqual([]);
  });

  it('snaps axial slide offsets to 4mm / 8mm notches and 0.5mm when fine=true', () => {
    expect(snapSlideOffsetMm(6.1, { stepMm: 4 })).toBe(8);
    expect(snapSlideOffsetMm(5.8, { stepMm: 4 })).toBe(4);
    expect(snapSlideOffsetMm(-1.2, { stepMm: 4 })).toBe(0);
    expect(snapSlideOffsetMm(11.9, { stepMm: 8 })).toBe(8);
    expect(snapSlideOffsetMm(12.1, { stepMm: 8 })).toBe(16);
    expect(snapSlideOffsetMm(6.3, { stepMm: 8, fine: true })).toBe(6.5);
    expect(snapSlideOffsetMm(-0.1, { fine: true })).toBe(0);
  });

  it('supports pingpong and clamp driver limits with accurate scrubber inverse mapping', () => {
    // 10 RPM = 60 deg/s; span [-15, 45] => 60 deg span => cycleSec = 2s
    const pingDriver = {
      enabled: true,
      rpm: 10,
      direction: 1 as const,
      mode: 'pingpong' as const,
      minDeg: -15,
      maxDeg: 45,
    };
    expect(computeDriverCycleSec(pingDriver)).toBeCloseTo(2, 4);
    expect((computeDriverDeltaRad(pingDriver, 0) * 180) / Math.PI).toBeCloseTo(0, 4);
    expect((computeDriverDeltaRad(pingDriver, 0.75) * 180) / Math.PI).toBeCloseTo(45, 4);
    expect((computeDriverDeltaRad(pingDriver, 1.5) * 180) / Math.PI).toBeCloseTo(0, 4);
    expect((computeDriverDeltaRad(pingDriver, 1.75) * 180) / Math.PI).toBeCloseTo(-15, 4);
    expect((computeDriverDeltaRad(pingDriver, 2.0) * 180) / Math.PI).toBeCloseTo(0, 4);

    // Reverse initial direction still stays inside [-15, 45]
    const pingRev = { ...pingDriver, direction: -1 as const };
    expect((computeDriverDeltaRad(pingRev, 0.25) * 180) / Math.PI).toBeCloseTo(-15, 4);
    expect((computeDriverDeltaRad(pingRev, 1.25) * 180) / Math.PI).toBeCloseTo(45, 4);

    // Scrubber inverse lookup recovers any target degree in [minDeg, maxDeg]
    for (const deg of [-15, -5, 0, 20, 45]) {
      const t = computeDriverTimeForDeg(pingDriver, deg);
      const resolved = (computeDriverDeltaRad(pingDriver, t) * 180) / Math.PI;
      expect(resolved).toBeCloseTo(deg, 4);
    }

    // Clamp mode stops smoothly at limit
    const clampDriver = {
      enabled: true,
      rpm: 10,
      direction: 1 as const,
      mode: 'clamp' as const,
      minDeg: -20,
      maxDeg: 35,
    };
    expect((computeDriverDeltaRad(clampDriver, 0.25) * 180) / Math.PI).toBeCloseTo(15, 4);
    expect((computeDriverDeltaRad(clampDriver, 5.0) * 180) / Math.PI).toBeCloseTo(35, 4);
  });
});
