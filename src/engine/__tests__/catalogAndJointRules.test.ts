import { beforeEach, describe, expect, it } from 'vitest';
import { PARTS_CATALOG, PARTS_LIST, STUD_PITCH } from '../../catalog/partsCatalog';
import { detectInterferences } from '../../solver/interferenceSolver';
import { areJointConnectorsCompatible } from '../../solver/mateSolver';
import { useCadStore } from '../../store/useCadStore';
import type { PartCategory, PlacedPart } from '../../types/cad';
import {
  computeAssembly,
  isAxleCrossLocked,
  normalizeAngle,
  resolveCoaxialDriveTarget,
  sanitizeJointTypeForConnectors,
} from '../kinematicsSolver';

describe('Technic Catalog Expansion, L-Beam Axle Holes, Floor & Opposite-Gender Joint Rules', () => {
  beforeEach(() => {
    useCadStore.getState().clearScene();
  });

  it('registers >= 420 unique Technic parts (exact 400 catalog parts + extra tires/wheels) covering all 11 categories', () => {
    expect(PARTS_LIST.length).toBeGreaterThanOrEqual(420);

    const seenIds = new Set<string>();
    const seenCatalogNums = new Set<number>();
    const categories = new Set<PartCategory>();
    for (const p of PARTS_LIST) {
      expect(seenIds.has(p.id)).toBe(false);
      seenIds.add(p.id);
      categories.add(p.category);
      if (p.catalogNumber !== undefined) {
        expect(seenCatalogNums.has(p.catalogNumber)).toBe(false);
        seenCatalogNums.add(p.catalogNumber);
      }
    }

    for (let n = 1; n <= 400; n++) {
      expect(seenCatalogNums.has(n)).toBe(true);
    }

    const expectedCats: PartCategory[] = [
      'beam',
      'frame',
      'brick',
      'axle',
      'pin',
      'connector',
      'gear',
      'wheel',
      'panel',
      'electronics',
      'slider',
    ];
    for (const cat of expectedCats) {
      expect(categories.has(cat)).toBe(true);
    }

    // Holed bricks & plates carry STUD + ANTI_STUD + holes
    const brick1x4 = PARTS_CATALOG.brick_1x4_holes;
    expect(brick1x4?.category).toBe('brick');
    expect(brick1x4.connectors.some((c) => c.type === 'STUD')).toBe(true);
    expect(brick1x4.connectors.some((c) => c.type === 'ANTI_STUD')).toBe(true);
    expect(brick1x4.connectors.filter((c) => c.type === 'PIN_HOLE')).toHaveLength(3);

    const plate2x4 = PARTS_CATALOG.plate_2x4_holes;
    expect(plate2x4?.category).toBe('brick');
    expect(plate2x4.connectors.some((c) => c.type === 'STUD')).toBe(true);
    expect(plate2x4.connectors.some((c) => c.type === 'ANTI_STUD')).toBe(true);
    expect(plate2x4.connectors.some((c) => c.type === 'PIN_HOLE')).toBe(true);
  });

  it('gives L-beams, thin beams, bent beams & axle brick authentic AXLE_HOLEs and joins rigid with axles', () => {
    expect(PARTS_CATALOG.beam_2x4_L.connectors[4].type).toBe('AXLE_HOLE');
    expect(PARTS_CATALOG.beam_3x3_thin_L.connectors[2].type).toBe('AXLE_HOLE');
    expect(PARTS_CATALOG.beam_3x3_thin_L.connectors[4].type).toBe('AXLE_HOLE');
    expect(PARTS_CATALOG.beam_3L_thin.connectors[0].type).toBe('AXLE_HOLE');
    expect(PARTS_CATALOG.beam_3L_thin.connectors[2].type).toBe('AXLE_HOLE');
    expect(PARTS_CATALOG.brick_1x2_axle.connectors.some((c) => c.type === 'AXLE_HOLE')).toBe(true);

    const store = useCadStore.getState();
    store.addRootPart('beam_2x4_L', '#C91A09', [0, 0, 0]);
    const lBeamId = useCadStore.getState().selectedInstanceId!;

    store.addRootPart('axle_4L', '#1B2A34', [60, 40, 0]);
    const axleId = useCadStore.getState().selectedInstanceId!;

    useCadStore.getState().openJointTool();
    useCadStore.getState().selectConnectorForJoint({ instanceId: lBeamId, connectorId: 'hole_4' });
    useCadStore.getState().selectConnectorForJoint({ instanceId: axleId, connectorId: 'axle_1' });

    const draft = useCadStore.getState().jointDraft;
    expect(draft.component2).toEqual({ instanceId: axleId, connectorId: 'axle_1' });
    expect(draft.jointType).toBe('rigid');

    useCadStore.getState().commitJoint();
    const after = useCadStore.getState();
    expect(after.parts[axleId].parentConnection?.parentInstanceId).toBe(lBeamId);
    expect(after.parts[axleId].parentConnection?.parentConnectorId).toBe('hole_4');
    expect(after.parts[axleId].parentConnection?.jointType).toBe('rigid');
  });

  it('enforces opposite-gender connector pairing in areJointConnectorsCompatible and selectConnectorForJoint', () => {
    // Reject same-gender / mismatched pairs
    expect(areJointConnectorsCompatible('PIN_HOLE', 'PIN_HOLE')).toBe(false);
    expect(areJointConnectorsCompatible('PIN', 'PIN')).toBe(false);
    expect(areJointConnectorsCompatible('AXLE_HOLE', 'PIN')).toBe(false);
    expect(areJointConnectorsCompatible('AXLE', 'AXLE')).toBe(false);
    expect(areJointConnectorsCompatible('STUD', 'STUD')).toBe(false);

    // Accept opposite-gender pairs
    expect(areJointConnectorsCompatible('PIN_HOLE', 'PIN')).toBe(true);
    expect(areJointConnectorsCompatible('PIN_HOLE', 'AXLE')).toBe(true);
    expect(areJointConnectorsCompatible('AXLE_HOLE', 'AXLE')).toBe(true);
    expect(areJointConnectorsCompatible('STUD', 'ANTI_STUD')).toBe(true);
    expect(areJointConnectorsCompatible('SLIDER_CARRIAGE', 'SLIDER_RAIL')).toBe(true);
    expect(areJointConnectorsCompatible('WHEEL_RIM', 'TIRE_BORE')).toBe(true);
    expect(areJointConnectorsCompatible('TIRE_BORE', 'PIN_HOLE')).toBe(false);

    // Verify store rejects PIN_HOLE + PIN_HOLE cleanly without setting component2
    const store = useCadStore.getState();
    store.addRootPart('beam_5L', '#6C6E68', [0, 0, 0]);
    const beam1Id = useCadStore.getState().selectedInstanceId!;
    store.addRootPart('beam_3L', '#F2CD37', [40, 20, 0]);
    const beam2Id = useCadStore.getState().selectedInstanceId!;

    useCadStore.getState().openJointTool();
    useCadStore.getState().selectConnectorForJoint({ instanceId: beam1Id, connectorId: 'hole_0' });
    useCadStore.getState().selectConnectorForJoint({ instanceId: beam2Id, connectorId: 'hole_0' });

    const s = useCadStore.getState();
    expect(s.jointDraft.component1).toEqual({ instanceId: beam1Id, connectorId: 'hole_0' });
    expect(s.jointDraft.component2).toBeNull();
    expect(s.statusMessage?.type).toBe('error');
  });

  it('attaches a tire onto a matching wheel rim rigidly with zero interference', () => {
    const store = useCadStore.getState();
    store.addRootPart('wheel_hub_30', '#A0A5A9', [0, 0, 0]);
    const wheelId = useCadStore.getState().selectedInstanceId!;
    store.addRootPart('tire_43_2x22', '#1B2A34', [60, 0, 0]);
    const tireId = useCadStore.getState().selectedInstanceId!;

    useCadStore.getState().openJointTool();
    useCadStore.getState().selectConnectorForJoint({ instanceId: wheelId, connectorId: 'rim' });
    useCadStore.getState().selectConnectorForJoint({ instanceId: tireId, connectorId: 'bore' });
    expect(useCadStore.getState().jointDraft.jointType).toBe('rigid');

    useCadStore.getState().commitJoint();
    const after = useCadStore.getState();
    expect(after.parts[tireId].parentConnection?.parentInstanceId).toBe(wheelId);
    expect(after.parts[tireId].parentConnection?.jointType).toBe('rigid');

    const collisions = detectInterferences(
      after.parts,
      after.computedAssembly.solvedScene,
      PARTS_CATALOG,
    );
    expect(collisions).toHaveLength(0);
  });

  it('defaults showFloor to true and toggles cleanly', () => {
    expect(useCadStore.getState().showFloor).toBe(true);
    useCadStore.getState().toggleShowFloor();
    expect(useCadStore.getState().showFloor).toBe(false);
    useCadStore.getState().toggleShowFloor();
    expect(useCadStore.getState().showFloor).toBe(true);
  });

  it('rotates both axles in gear_crank at -1/3 ratio with zero interference and no warm-start drift', () => {
    const store = useCadStore.getState();
    store.loadPreset('gear_crank');

    const initial = useCadStore.getState();
    expect(initial.parts.axle_in.driver?.enabled).toBe(true);
    expect(initial.parts.gear_in.driver).toBeUndefined();
    expect(initial.parts.gear_in.parentConnection?.jointType).toBe('rigid');
    expect(initial.parts.gear_out.parentConnection?.jointType).toBe('rigid');

    // Step through playback frames using advanceMotion + computeCurrentAssembly
    useCadStore.getState().setPlaying(true);
    const rpm = initial.parts.axle_in.driver!.rpm;
    const baseOutAngle = initial.parts.axle_out.parentConnection!.angleOffset;

    for (let i = 1; i <= 10; i++) {
      useCadStore.getState().advanceMotion(0.05);
      const res = useCadStore.getState().computeAssemblyNow();
      const t = useCadStore.getState().motionTimeSec;
      const expectedIn = normalizeAngle(((rpm * 6 * t) * Math.PI) / 180);
      const expectedOut = normalizeAngle(baseOutAngle - (((rpm * 6 * t) * Math.PI) / 180) / 3);

      expect(res.activeAnglesRad.axle_in).toBeCloseTo(expectedIn, 5);
      expect(res.activeAnglesRad.axle_out).toBeCloseTo(expectedOut, 5);
      expect(res.activeAnglesRad.gear_in).toBeCloseTo(0, 6);
      expect(res.activeAnglesRad.gear_out).toBeCloseTo(0, 6);
      expect(res.warnings).toHaveLength(0);

      const collisions = detectInterferences(
        useCadStore.getState().parts,
        res.solvedScene,
        PARTS_CATALOG,
      );
      expect(collisions).toHaveLength(0);
    }
  });

  it('propagates a compound 2-stage gear train across shared axles (+1, -1/3, +1/9)', () => {
    const parts: Record<string, PlacedPart> = {
      frame: {
        instanceId: 'frame',
        partTypeId: 'beam_11L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      axle_in: {
        instanceId: 'axle_in',
        partTypeId: 'axle_4L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'frame',
          parentConnectorId: 'hole_1',
          myConnectorId: 'axle_1',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 60, direction: 1 },
      },
      gear_in_8t: {
        instanceId: 'gear_in_8t',
        partTypeId: 'gear_8T',
        color: '#A0A5A9',
        parentConnection: {
          parentInstanceId: 'axle_in',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      axle_mid: {
        instanceId: 'axle_mid',
        partTypeId: 'axle_5L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'frame',
          parentConnectorId: 'hole_3',
          myConnectorId: 'axle_1',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      gear_mid_24t: {
        instanceId: 'gear_mid_24t',
        partTypeId: 'gear_24T',
        color: '#F2CD37',
        parentConnection: {
          parentInstanceId: 'axle_mid',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      gear_mid_8t: {
        instanceId: 'gear_mid_8t',
        partTypeId: 'gear_8T',
        color: '#A0A5A9',
        parentConnection: {
          parentInstanceId: 'axle_mid',
          parentConnectorId: 'axle_4',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      axle_out: {
        instanceId: 'axle_out',
        partTypeId: 'axle_5L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'frame',
          parentConnectorId: 'hole_5',
          myConnectorId: 'axle_1',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      gear_out_24t: {
        instanceId: 'gear_out_24t',
        partTypeId: 'gear_24T',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'axle_out',
          parentConnectorId: 'axle_4',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };

    // At 60 RPM, t = 0.25s => +PI/2 on axle_in => -PI/6 on axle_mid => +PI/18 on axle_out
    const res = computeAssembly(parts, PARTS_CATALOG, { timeSec: 0.25, seedBranches: true });
    expect(res.activeAnglesRad.axle_in).toBeCloseTo(Math.PI / 2, 5);
    expect(res.activeAnglesRad.axle_mid).toBeCloseTo(-Math.PI / 6, 5);
    expect(res.activeAnglesRad.axle_out).toBeCloseTo(Math.PI / 18, 5);
  });

  it('allows freewheeling clutch gear on an axle without rotating the axle', () => {
    const parts: Record<string, PlacedPart> = {
      frame: {
        instanceId: 'frame',
        partTypeId: 'beam_7L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      axle_in: {
        instanceId: 'axle_in',
        partTypeId: 'axle_4L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'frame',
          parentConnectorId: 'hole_1',
          myConnectorId: 'axle_1',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 60, direction: 1 },
      },
      gear_in: {
        instanceId: 'gear_in',
        partTypeId: 'gear_8T',
        color: '#A0A5A9',
        parentConnection: {
          parentInstanceId: 'axle_in',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      axle_out: {
        instanceId: 'axle_out',
        partTypeId: 'axle_4L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'frame',
          parentConnectorId: 'hole_3',
          myConnectorId: 'axle_1',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      clutch_gear_24t: {
        instanceId: 'clutch_gear_24t',
        partTypeId: 'gear_clutch_24T',
        color: '#F4F4F4',
        parentConnection: {
          parentInstanceId: 'axle_out',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center', // PIN_HOLE on AXLE -> revolute freewheel
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };

    // Distance between hole_1 and hole_3 is 2*STUD_PITCH = 16mm = pitchR(8T=4) + pitchR(24T=12)
    const res = computeAssembly(parts, PARTS_CATALOG, { timeSec: 0.25, seedBranches: true });
    expect(res.activeAnglesRad.axle_in).toBeCloseTo(Math.PI / 2, 5);
    expect(res.activeAnglesRad.clutch_gear_24t).toBeCloseTo(-Math.PI / 6, 5);
    expect(res.activeAnglesRad.axle_out).toBeCloseTo(0, 5);
    void STUD_PITCH;
  });

  it('enforces AXLE <-> AXLE_HOLE cross-lock and delegates gear driver to coaxial axle', () => {
    expect(isAxleCrossLocked('AXLE', 'AXLE_HOLE')).toBe(true);
    expect(isAxleCrossLocked('AXLE_HOLE', 'PIN')).toBe(false);
    expect(sanitizeJointTypeForConnectors('revolute', 'AXLE', 'AXLE_HOLE')).toBe('rigid');
    expect(sanitizeJointTypeForConnectors('cylindrical', 'AXLE_HOLE', 'AXLE')).toBe('slider');
    expect(sanitizeJointTypeForConnectors('revolute', 'PIN_HOLE', 'AXLE')).toBe('revolute');

    const store = useCadStore.getState();
    store.addRootPart('beam_5L', '#6C6E68', [0, 0, 0]);
    const beamId = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(beamId, 'hole_1', 'axle_4L', '#1B2A34', {
      myConnectorId: 'axle_1',
      jointType: 'revolute',
      slideOffset: 0,
    });
    const axleId = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(axleId, 'axle_3', 'gear_16T', '#A0A5A9', {
      myConnectorId: 'center',
      jointType: 'revolute', // should be sanitized to 'rigid'
      slideOffset: 0,
    });
    const gearId = useCadStore.getState().selectedInstanceId!;

    const st1 = useCadStore.getState();
    expect(st1.parts[gearId].parentConnection?.jointType).toBe('rigid');
    expect(resolveCoaxialDriveTarget(gearId, st1.parts, PARTS_CATALOG)).toBe(axleId);

    // Attempting to update jointType back to 'revolute' must keep it 'rigid'
    st1.updateParentConnection(gearId, { jointType: 'revolute' });
    expect(useCadStore.getState().parts[gearId].parentConnection?.jointType).toBe('rigid');

    // Enabling driver on the gear delegates to the coaxial rotatable axle
    useCadStore.getState().updatePartDriver(gearId, { enabled: true, rpm: 45, direction: 1 });
    const st2 = useCadStore.getState();
    expect(st2.parts[axleId].driver?.enabled).toBe(true);
    expect(st2.parts[axleId].driver?.rpm).toBe(45);
    expect(st2.parts[gearId].driver).toBeUndefined();
  });
});
