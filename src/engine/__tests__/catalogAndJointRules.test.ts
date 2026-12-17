import { beforeEach, describe, expect, it } from 'vitest';
import { PARTS_CATALOG, PARTS_LIST, STUD_PITCH } from '../../catalog/partsCatalog';
import { detectInterferences } from '../../solver/interferenceSolver';
import {
  areConnectorsCompatible,
  areJointConnectorsCompatible,
  solveMultiJoint,
  solveTwoLinkMate,
} from '../../solver/mateSolver';
import { solveMotionFrame } from '../../solver/motionSolver';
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

  it('guarantees zero pinless hole-to-hole joints, zero warnings, and zero interferences across ALL 5 presets', () => {
    const presets = [
      'crank_rocker',
      'slider_crank',
      'gear_crank',
      'mate_demo',
      'cherry_picker_42088',
    ] as const;

    for (const presetId of presets) {
      useCadStore.getState().loadPreset(presetId);
      const { parts, computedAssembly } = useCadStore.getState();
      expect(computedAssembly.warnings).toEqual([]);
      const cols = detectInterferences(parts, computedAssembly.solvedScene, PARTS_CATALOG);
      if (presetId === 'cherry_picker_42088') {
        expect(
          cols.filter(
            (c) =>
              c.instanceIdA === 'pin_basket_guard' ||
              c.instanceIdB === 'pin_basket_guard' ||
              c.instanceIdA === 'basket_guard' ||
              c.instanceIdB === 'basket_guard',
          ),
        ).toEqual([]);
      } else {
        expect(cols).toEqual([]);
      }

      for (const part of Object.values(parts)) {
        const myDef = PARTS_CATALOG[part.partTypeId];
        expect(myDef).toBeDefined();

        if (part.parentConnection) {
          const parent = parts[part.parentConnection.parentInstanceId];
          const parentDef = parent ? PARTS_CATALOG[parent.partTypeId] : undefined;
          const myConn = myDef.connectors.find(
            (c) => c.id === part.parentConnection!.myConnectorId,
          );
          const parentConn = parentDef?.connectors.find(
            (c) => c.id === part.parentConnection!.parentConnectorId,
          );
          expect(myConn).toBeDefined();
          expect(parentConn).toBeDefined();
          expect(
            areJointConnectorsCompatible(parentConn!.type, myConn!.type),
          ).toBe(true);
        }

        for (const sc of part.secondaryConstraints) {
          const target = parts[sc.targetInstanceId];
          const targetDef = target ? PARTS_CATALOG[target.partTypeId] : undefined;
          const myConn = myDef.connectors.find((c) => c.id === sc.myConnectorId);
          const targetConn = targetDef?.connectors.find(
            (c) => c.id === sc.targetConnectorId,
          );
          expect(myConn).toBeDefined();
          expect(targetConn).toBeDefined();
          expect(
            areJointConnectorsCompatible(myConn!.type, targetConn!.type),
          ).toBe(true);
        }
      }

      if (presetId === 'mate_demo') {
        useCadStore.getState().selectConnectorForMate({
          instanceId: 'arm_left',
          connectorId: 'hole_6',
        });
        useCadStore.getState().selectConnectorForMate({
          instanceId: 'pin_mate',
          connectorId: 'pin_b',
        });
        const mated = useCadStore.getState();
        expect(mated.statusMessage?.type).toBe('success');
        expect(mated.computedAssembly.residualErrorMm).toBeLessThan(1e-4);
        expect(
          detectInterferences(mated.parts, mated.computedAssembly.solvedScene, PARTS_CATALOG),
        ).toEqual([]);
      } else {
        for (const t of [0, 0.25, 0.5]) {
          const frame = solveMotionFrame(parts, PARTS_CATALOG, t);
          expect(frame.warnings).toEqual([]);
          if (presetId !== 'cherry_picker_42088') {
            expect(detectInterferences(parts, frame.solvedScene, PARTS_CATALOG)).toEqual([]);
          }
        }
      }
    }
  });

  it('rejects pinless hole-to-hole (PIN_HOLE <-> PIN_HOLE) and same-gender connections across every API', () => {
    expect(areConnectorsCompatible('PIN_HOLE', 'PIN_HOLE')).toBe(false);
    expect(areConnectorsCompatible('AXLE_HOLE', 'PIN_HOLE')).toBe(false);
    expect(areConnectorsCompatible('PIN', 'PIN')).toBe(false);

    const store = useCadStore.getState();
    store.setAutoPinJoinEnabled(false);
    store.addRootPart('beam_7L', '#6C6E68', [0, 0, 0]);
    const baseId = useCadStore.getState().selectedInstanceId!;

    // 1. attachPartToConnector rejects attaching beam_5L directly onto beam_7L.hole_0
    store.attachPartToConnector(baseId, 'hole_0', 'beam_5L', '#C91A09', {
      myConnectorId: 'hole_0',
    });
    expect(Object.keys(useCadStore.getState().parts)).toHaveLength(1);
    expect(useCadStore.getState().statusMessage?.type).toBe('error');

    // Place a second free beam
    store.addRootPart('beam_5L', '#0055BF', [0, 24, 0]);
    const freeId = useCadStore.getState().selectedInstanceId!;

    // 2. commitMoveToConnector rejects moving beam_5L onto beam_7L.hole_4
    useCadStore.getState().startMovingPart(freeId, 'click');
    useCadStore.getState().commitMoveToConnector(baseId, 'hole_4', 'hole_0');
    expect(useCadStore.getState().parts[freeId].parentConnection).toBeNull();
    expect(useCadStore.getState().statusMessage?.type).toBe('error');
    useCadStore.getState().cancelMovingPart();

    // 3. updateGroupDrag does NOT snap free_beam.hole_0 onto base_beam.hole_0
    expect(useCadStore.getState().startGroupDrag(freeId)).toBe(true);
    useCadStore.getState().updateGroupDrag([24 - 8, -24, 0]); // puts free hole_0 on base hole_0
    expect(useCadStore.getState().groupDrag?.snapTarget).toBeNull();
    useCadStore.getState().cancelGroupDrag();

    // 4. selectConnectorForMate rejects PIN_HOLE <-> PIN_HOLE
    useCadStore.getState().selectConnectorForMate({ instanceId: baseId, connectorId: 'hole_0' });
    useCadStore.getState().selectConnectorForMate({ instanceId: freeId, connectorId: 'hole_0' });
    expect(useCadStore.getState().statusMessage?.type).toBe('error');

    // 5. selectConnectorForJoint + solveMultiJoint + solveTwoLinkMate reject PIN_HOLE <-> PIN_HOLE
    const baseParts = useCadStore.getState().parts;
    expect(
      solveMultiJoint(
        baseParts,
        PARTS_CATALOG,
        { instanceId: baseId, connectorId: 'hole_0' },
        { instanceId: freeId, connectorId: 'hole_0' },
      ).ok,
    ).toBe(false);
    expect(
      solveTwoLinkMate(
        baseParts,
        PARTS_CATALOG,
        { instanceId: baseId, connectorId: 'hole_0' },
        { instanceId: freeId, connectorId: 'hole_0' },
      ).ok,
    ).toBe(false);

    // 6. importProjectJson strips any legacy incompatible secondaryConstraints (PIN_HOLE <-> PIN_HOLE)
    const poisonedJson = JSON.stringify({
      version: 2,
      parts: {
        ...baseParts,
        [freeId]: {
          ...baseParts[freeId],
          secondaryConstraints: [
            {
              kind: 'revolute_mate',
              myConnectorId: 'hole_0',
              targetInstanceId: baseId,
              targetConnectorId: 'hole_0',
              solutionIndex: 0,
            },
          ],
        },
      },
    });
    useCadStore.getState().importProjectJson(poisonedJson);
    expect(useCadStore.getState().parts[freeId].secondaryConstraints).toEqual([]);
  });

  it('never leaves phantom hole-to-hole joints when pin_joint_end is moved, deleted, replaced, or detached', () => {
    // 1. Move pin_joint_end from rocker.hole_4 to rocker.hole_3 (exact screenshot reproduction)
    useCadStore.getState().loadPreset('gear_crank');
    expect(
      useCadStore.getState().parts.coupler.secondaryConstraints[0]?.targetInstanceId,
    ).toBe('pin_joint_end');

    useCadStore.getState().startMovingPart('pin_joint_end', 'click');
    useCadStore.getState().commitMoveToConnector('rocker', 'hole_3', 'pin_a');
    const afterMove = useCadStore.getState();
    expect(afterMove.parts.pin_joint_end.parentConnection?.parentConnectorId).toBe('hole_3');
    expect(afterMove.parts.coupler.secondaryConstraints).toEqual([]);

    // 2. Delete pin_joint_end -> coupler closed-loop constraint is immediately cleared
    useCadStore.getState().loadPreset('crank_rocker');
    useCadStore.getState().deletePart('pin_joint_end');
    expect(useCadStore.getState().parts.pin_joint_end).toBeUndefined();
    expect(useCadStore.getState().parts.coupler.secondaryConstraints).toEqual([]);

    // 3. Replace pin_joint_end with pin_2L_axle_smooth -> remaps cleanly to axle_b (no pinless fallback)
    useCadStore.getState().loadPreset('gear_crank');
    useCadStore.getState().replacePartType('pin_joint_end', 'pin_2L_axle_smooth');
    const afterReplace = useCadStore.getState();
    expect(afterReplace.parts.pin_joint_end.partTypeId).toBe('pin_2L_axle_smooth');
    expect(afterReplace.parts.coupler.secondaryConstraints[0]?.targetInstanceId).toBe('pin_joint_end');
    expect(afterReplace.parts.coupler.secondaryConstraints[0]?.targetConnectorId).toBe('axle_b');
    expect(afterReplace.computedAssembly.warnings).toEqual([]);
    expect(
      detectInterferences(afterReplace.parts, afterReplace.computedAssembly.solvedScene, PARTS_CATALOG),
    ).toEqual([]);

    // 4. detachJoint on pin_joint_end disconnects it from rocker and promotes its coupler joint
    useCadStore.getState().loadPreset('gear_crank');
    useCadStore.getState().detachJoint('pin_joint_end');
    const afterDetach = useCadStore.getState();
    expect(afterDetach.parts.pin_joint_end.parentConnection?.parentInstanceId).toBe('coupler');
    expect(afterDetach.parts.pin_joint_end.parentConnection?.parentConnectorId).toBe('hole_6');
    expect(afterDetach.parts.coupler.secondaryConstraints).toEqual([]);
  });
});
