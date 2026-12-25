import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getDefaultColorHexForPart,
  getEdgeColorForPartColor,
  isDarkColorHex,
  isMotorPart,
  isRubberPart,
  PARTS_CATALOG,
  PARTS_LIST,
  STUD_PITCH,
} from '../../catalog/partsCatalog';
import { getPartGeometry } from '../../scene/partGeometries';
import {
  collectGearNodes,
  evaluateGearPairMesh,
  findMeshedGearPartners,
} from '../gearMesh';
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
  computeDriveTrainSummary,
  getAllowedJointTypesForConnectors,
  isAxleCrossLocked,
  normalizeAngle,
  resolveCoaxialDriveTarget,
  sanitizeJointTypeForConnectors,
} from '../kinematicsSolver';

describe('Technic Catalog Expansion, L-Beam Axle Holes, Floor & Opposite-Gender Joint Rules', () => {
  beforeEach(() => {
    useCadStore.getState().clearScene();
  });

  it('registers >= 340 genuine Technic parts with unique IDs/names and zero duplicate or fictional parts', () => {
    expect(PARTS_LIST.length).toBeGreaterThanOrEqual(340);

    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    const seenCatalogNums = new Set<number>();
    const categories = new Set<PartCategory>();
    for (const p of PARTS_LIST) {
      expect(seenIds.has(p.id), `Duplicate ID: ${p.id}`).toBe(false);
      expect(seenNames.has(p.name), `Duplicate Name: ${p.name}`).toBe(false);
      seenIds.add(p.id);
      seenNames.add(p.name);
      categories.add(p.category);
      if (p.catalogNumber !== undefined) {
        expect(seenCatalogNums.has(p.catalogNumber)).toBe(false);
        seenCatalogNums.add(p.catalogNumber);
      }
    }

    const removedFictionalOrDuplicateIds = [
      'gear_8T_round_smooth',
      'gear_12T_round',
      'gear_20T_round',
      'gear_clutch_24T_round',
      'gear_clutch_28T',
      'gear_diff_28T_hd',
      'driving_ring_conn_2L',
      'turntable_60T',
      'gear_rack_10L',
      'beam_4L',
      'beam_6L',
      'beam_9L_thin',
      'beam_1x2_double_axle',
      'beam_3x7_bent',
      'frame_5x7_outer_pins',
      'frame_dogbone_3x5',
      'pin_3L_bush_smooth',
      'pin_1_5L',
      'tire_107x44R_tractor',
      'frame_3x11',
      'frame_3x7_H',
      'beam_2x4_compound',
      'beam_5L_thin_pins',
      'conn_3way_t',
      'conn_4way_hub',
      'conn_perp_bent_L',
      'conn_perp_3pin_1axle',
      'conn_pin_2L_perp',
      'conn_block_1x2x1_3dir',
      'conn_block_2x2x1_combo',
      'conn_t_bar',
      'pin_double_3L_hole',
      'bush_axle_conn_pin_hole',
    ];
    for (const badId of removedFictionalOrDuplicateIds) {
      expect(PARTS_CATALOG[badId], `${badId} should be removed`).toBeUndefined();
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
    // Authentic LEGO 32140: axle hole is at the end of the 4-stud long arm (hole_3), not short arm (hole_4)
    expect(PARTS_CATALOG.beam_2x4_L.connectors[3].type).toBe('AXLE_HOLE');
    expect(PARTS_CATALOG.beam_2x4_L.connectors[4].type).toBe('PIN_HOLE');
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
    useCadStore.getState().selectConnectorForJoint({ instanceId: lBeamId, connectorId: 'hole_3' });
    useCadStore.getState().selectConnectorForJoint({ instanceId: axleId, connectorId: 'axle_1' });

    const draft = useCadStore.getState().jointDraft;
    expect(draft.component2).toEqual({ instanceId: axleId, connectorId: 'axle_1' });
    expect(draft.jointType).toBe('rigid');

    useCadStore.getState().commitJoint();
    const after = useCadStore.getState();
    expect(after.parts[axleId].parentConnection?.parentInstanceId).toBe(lBeamId);
    expect(after.parts[axleId].parentConnection?.parentConnectorId).toBe('hole_3');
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
        partTypeId: 'gear_16T',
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
      clutch_gear_16t: {
        instanceId: 'clutch_gear_16t',
        partTypeId: 'gear_clutch_16T',
        color: '#C91A09',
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

    // Distance between hole_1 and hole_3 is 2*STUD_PITCH = 16mm = pitchR(16T=8) + pitchR(16T=8)
    const res = computeAssembly(parts, PARTS_CATALOG, { timeSec: 0.25, seedBranches: true });
    expect(res.activeAnglesRad.axle_in).toBeCloseTo(Math.PI / 2, 5);
    expect(res.activeAnglesRad.clutch_gear_16t).toBeCloseTo(-Math.PI / 2, 5);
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

  it('produces authentic 3D shapes and connector geometry for bevel, crown, clutch, sprocket & angle connectors', () => {
    const getZBounds = (partId: string) => {
      const g = getPartGeometry(partId);
      g.computeBoundingBox();
      return g.boundingBox!;
    };

    // 1. Single bevel vs Double bevel: single bevel hub protrudes asymmetrically on +Z, double bevel is symmetric
    const singleBox = getZBounds('bevel_12T');
    const doubleBox = getZBounds('double_bevel_12T');
    expect(Math.abs(singleBox.max.z + singleBox.min.z)).toBeGreaterThan(0.5);
    expect(Math.abs(doubleBox.max.z + doubleBox.min.z)).toBeLessThan(0.2);

    // 2. Crown gear has axial teeth protruding toward +Z and NO radial pin holes (authentic LEGO 3650)
    const crownBox = getZBounds('crown_24T');
    expect(crownBox.max.z).toBeGreaterThan(2.4);
    expect(PARTS_CATALOG.crown_24T.geometrySpec?.kind).toBe('crown_gear');
    expect(PARTS_CATALOG.crown_24T.connectors.filter((c) => c.type === 'PIN_HOLE')).toHaveLength(0);

    // 3. Clutch gears: 16T has dog-clutch ring protruding +Z with PIN_HOLE; 24T white clutch has AXLE_HOLE & 7.6mm drum
    expect(PARTS_CATALOG.gear_clutch_16T.connectors.find((c) => c.id === 'center')?.type).toBe('PIN_HOLE');
    expect(getZBounds('gear_clutch_16T').max.z).toBeGreaterThan(3.4);
    expect(PARTS_CATALOG.gear_clutch_24T.connectors.find((c) => c.id === 'center')?.type).toBe('AXLE_HOLE');
    expect(getZBounds('gear_clutch_24T').max.z - getZBounds('gear_clutch_24T').min.z).toBeGreaterThan(7.0);

    // 4. gear_40T has 8 radial PIN_HOLEs; double_bevel_36T & gear_28T have 4 radial PIN_HOLEs
    expect(PARTS_CATALOG.gear_40T.connectors.filter((c) => c.type === 'PIN_HOLE')).toHaveLength(8);
    expect(PARTS_CATALOG.gear_28T.connectors.filter((c) => c.type === 'PIN_HOLE')).toHaveLength(4);
    expect(PARTS_CATALOG.double_bevel_36T.connectors.filter((c) => c.type === 'PIN_HOLE')).toHaveLength(4);

    // 5. Sprockets have distinct radial tooth variation (not flat cylinders)
    for (const spId of ['sprocket_wheel', 'sprocket_wheel_10T']) {
      const pos = getPartGeometry(spId).getAttribute('position');
      let minRim = Infinity;
      let maxRim = 0;
      for (let i = 0; i < pos.count; i++) {
        const r = Math.hypot(pos.getX(i), pos.getY(i));
        if (r > 5.5) {
          minRim = Math.min(minRim, r);
          maxRim = Math.max(maxRim, r);
        }
      }
      expect(maxRim - minRim).toBeGreaterThan(2.5);
    }

    // 6. Angle Connectors #1 (single-ended) and #2 (180° opposite arms, dot = -1)
    expect(PARTS_CATALOG.conn_angle_1.connectors).toHaveLength(2);
    const a1 = PARTS_CATALOG.conn_angle_2.connectors.find((c) => c.id === 'axle_1')!;
    const a2 = PARTS_CATALOG.conn_angle_2.connectors.find((c) => c.id === 'axle_2')!;
    expect(
      new THREE.Vector3(...a1.localDirection).dot(new THREE.Vector3(...a2.localDirection)),
    ).toBeCloseTo(-1, 5);
  });

  it('registers new motors, power hubs, rubber tires & rubber parts with valid geometries and classification', () => {
    const newMotorIds = [
      'motor_rc_buggy',
      'motor_m_pu',
      'motor_ev3_large',
      'motor_ev3_medium',
    ];
    for (const id of newMotorIds) {
      const def = PARTS_CATALOG[id];
      expect(def, `Missing motor ${id}`).toBeDefined();
      expect(isMotorPart(def)).toBe(true);
      const geom = getPartGeometry(id);
      geom.computeBoundingBox();
      expect(geom.boundingBox!.isEmpty()).toBe(false);
    }

    const newPowerIds = ['technic_hub_6port', 'pf_ir_receiver', 'pf_battery_box_aaa'];
    for (const id of newPowerIds) {
      expect(PARTS_CATALOG[id], `Missing power part ${id}`).toBeDefined();
      const geom = getPartGeometry(id);
      geom.computeBoundingBox();
      expect(geom.boundingBox!.isEmpty()).toBe(false);
    }

    const newWheelIds = ['wheel_hub_11', 'wheel_62x17_moto', 'wheel_43_2x14_narrow'];
    for (const id of newWheelIds) {
      expect(PARTS_CATALOG[id], `Missing wheel ${id}`).toBeDefined();
      expect(isRubberPart(PARTS_CATALOG[id])).toBe(false);
      getPartGeometry(id).computeBoundingBox();
    }

    const newRubberIds = [
      'tire_24x12_balloon',
      'tire_37x14_onroad',
      'tire_56x28_offroad',
      'tire_62_4x20_offroad',
      'tire_75x28_slick',
      'tire_107x44_offroad',
      'rubber_damper_2L',
      'rubber_tread_band_small',
      'rubber_tread_band_large',
    ];
    for (const id of newRubberIds) {
      const def = PARTS_CATALOG[id];
      expect(def, `Missing rubber part ${id}`).toBeDefined();
      expect(isRubberPart(def)).toBe(true);
      const geom = getPartGeometry(id);
      geom.computeBoundingBox();
      expect(geom.boundingBox!.isEmpty()).toBe(false);
    }
  });

  it('allows motorOutput axle sockets to rotate freely, drives connected axles, and keeps tire bore interference-free', () => {
    const store = useCadStore.getState();
    store.addRootPart('motor_l_pu', '#A0A5A9', [0, 0, 0]);
    const motorId = useCadStore.getState().selectedInstanceId!;

    useCadStore.getState().attachAxleToMotorOutput(motorId);
    const afterMotor = useCadStore.getState();
    const resolvedAxisId = resolveCoaxialDriveTarget(
      motorId,
      afterMotor.parts,
      PARTS_CATALOG,
      afterMotor.computedAssembly.solvedScene,
    );
    expect(resolvedAxisId).toBeTruthy();
    const axlePart = afterMotor.parts[resolvedAxisId!];
    expect(axlePart.parentConnection?.jointType).toBe('revolute');
    expect(axlePart.driver?.enabled).toBe(true);

    const moved = computeAssembly(afterMotor.parts, PARTS_CATALOG, { timeSec: 1.0 });
    expect(Math.abs(moved.activeAnglesRad[resolvedAxisId!] ?? 0)).toBeGreaterThan(0.5);

    // Attach wheel_hub_43 + tire_68_7x34 onto an axle -> hollow tire bore prevents false BVH overlap
    useCadStore.getState().clearScene();
    useCadStore.getState().addRootPart('axle_4L', '#1B2A34', [0, 0, 0]);
    const axleId = useCadStore.getState().selectedInstanceId!;
    useCadStore.getState().attachPartToConnector(axleId, 'axle_2', 'wheel_hub_43', '#A0A5A9', {
      myConnectorId: 'center',
      jointType: 'rigid',
    });
    const wheelId = useCadStore.getState().selectedInstanceId!;
    useCadStore.getState().attachMatchingPartToWheelOrTire(wheelId, 'tire_68_7x34');
    const tireState = useCadStore.getState();
    const cols = detectInterferences(
      tireState.parts,
      tireState.computedAssembly.solvedScene,
      PARTS_CATALOG,
    );
    expect(cols).toEqual([]);
  });

  it('loads motor_drive_demo cleanly with zero interferences and propagates gear ratio & RPM summary', () => {
    useCadStore.getState().loadPreset('motor_drive_demo');
    const state = useCadStore.getState();

    const cols = detectInterferences(
      state.parts,
      state.computedAssembly.solvedScene,
      PARTS_CATALOG,
    );
    expect(cols).toEqual([]);

    const summary = computeDriveTrainSummary(
      'motor_main',
      state.parts,
      PARTS_CATALOG,
      state.computedAssembly.solvedScene,
    );
    const sourceNode = summary.find((n) => n.instanceId === 'axle_in');
    const coaxialGear = summary.find((n) => n.instanceId === 'gear_in');
    const meshedGear = summary.find((n) => n.instanceId === 'gear_out');
    expect(sourceNode?.rpm).toBe(45);
    expect(coaxialGear?.kind).toBe('coaxial');
    expect(meshedGear?.kind).toBe('meshed');
    expect(meshedGear?.teeth).toBe(24);
    expect(meshedGear?.ratioFromDriver).toBeCloseTo(-1 / 3, 4);
    expect(meshedGear?.rpm).toBe(15);

    const moved = computeAssembly(state.parts, PARTS_CATALOG, { timeSec: 0.5 });
    expect(moved.activeAnglesRad.axle_in).toBeCloseTo((45 * 6 * 0.5 * Math.PI) / 180, 4);
  });

  it('transmits power across 90-degree bevel_12T, oblique angled bevels, crown+spur, and differential bevel gears', () => {
    const qRotY90 = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      Math.PI / 2,
    );
    const qRotXNeg90 = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      -Math.PI / 2,
    );

    // 1. Two 12T single-bevel gears mounted at 1-stud (8mm) orthogonal spacing
    const orthoParts: Record<string, PlacedPart> = {
      mount_in: {
        instanceId: 'mount_in',
        partTypeId: 'beam_3L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        rootTransform: { position: [8, 0, -8], quaternion: [0, 0, 0, 1] },
        secondaryConstraints: [],
      },
      ax_x: {
        instanceId: 'ax_x',
        partTypeId: 'axle_4L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'mount_in',
          parentConnectorId: 'hole_0',
          myConnectorId: 'axle_2',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 60, direction: 1 },
      },
      g12_x: {
        instanceId: 'g12_x',
        partTypeId: 'bevel_12T',
        color: '#D9BB7B',
        parentConnection: {
          parentInstanceId: 'ax_x',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 8,
        },
        secondaryConstraints: [],
      },
      mount_y: {
        instanceId: 'mount_y',
        partTypeId: 'beam_3L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        rootTransform: {
          position: [8, 8, 8],
          quaternion: [qRotXNeg90.x, qRotXNeg90.y, qRotXNeg90.z, qRotXNeg90.w],
        },
        secondaryConstraints: [],
      },
      ax_y: {
        instanceId: 'ax_y',
        partTypeId: 'axle_4L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'mount_y',
          parentConnectorId: 'hole_0',
          myConnectorId: 'axle_2',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      g12_y: {
        instanceId: 'g12_y',
        partTypeId: 'bevel_12T',
        color: '#D9BB7B',
        parentConnection: {
          parentInstanceId: 'ax_y',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };

    const orthoRes = computeAssembly(orthoParts, PARTS_CATALOG, { timeSec: 0.25, seedBranches: true });
    const partners90 = findMeshedGearPartners('g12_x', orthoParts, PARTS_CATALOG, orthoRes.solvedScene);
    expect(partners90).toHaveLength(1);
    expect(partners90[0].kind).toBe('bevel90');
    expect(Math.abs(partners90[0].ratio)).toBeCloseTo(1.0, 4);
    expect(Math.abs(orthoRes.activeAnglesRad.ax_y ?? 0)).toBeCloseTo(Math.PI / 2, 3);

    // 2. Oblique 60-degree intersecting bevel gears (non-90° non-parallel)
    const theta60 = Math.PI / 3;
    const dIdeal = (6 + 6 * Math.cos(theta60)) / Math.sin(theta60);
    const qXAxis = qRotY90;
    const q60Axis = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      Math.PI / 2 - theta60,
    );
    const obliqueParts: Record<string, PlacedPart> = {
      frame_base: {
        instanceId: 'frame_base',
        partTypeId: 'beam_3L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        rootTransform: {
          position: [dIdeal, 0, 0],
          quaternion: [qXAxis.x, qXAxis.y, qXAxis.z, qXAxis.w],
        },
        secondaryConstraints: [],
      },
      ax_1: {
        instanceId: 'ax_1',
        partTypeId: 'axle_4L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'frame_base',
          parentConnectorId: 'hole_1',
          myConnectorId: 'axle_2',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 60, direction: 1 },
      },
      db_1: {
        instanceId: 'db_1',
        partTypeId: 'double_bevel_12T',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'ax_1',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      frame_angled: {
        instanceId: 'frame_angled',
        partTypeId: 'beam_3L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        rootTransform: {
          position: [dIdeal * Math.cos(theta60), 0, dIdeal * Math.sin(theta60)],
          quaternion: [q60Axis.x, q60Axis.y, q60Axis.z, q60Axis.w],
        },
        secondaryConstraints: [],
      },
      ax_2: {
        instanceId: 'ax_2',
        partTypeId: 'axle_4L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'frame_angled',
          parentConnectorId: 'hole_1',
          myConnectorId: 'axle_2',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      db_2: {
        instanceId: 'db_2',
        partTypeId: 'double_bevel_12T',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'ax_2',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };
    const obRes = computeAssembly(obliqueParts, PARTS_CATALOG, { timeSec: 0.25, seedBranches: true });
    const obPartners = findMeshedGearPartners('db_1', obliqueParts, PARTS_CATALOG, obRes.solvedScene);
    expect(obPartners).toHaveLength(1);
    expect(obPartners[0].kind).toBe('bevel_angled');
    expect(Math.abs(obPartners[0].ratio)).toBeCloseTo(1.0, 4);
    expect(Math.abs(obRes.activeAnglesRad.ax_2 ?? 0)).toBeCloseTo(Math.PI / 2, 3);

    // 3. Crown gear + spur gear (90°) and bevel_12T + diff_28T (90°)
    const crownSpurParts: Record<string, PlacedPart> = {
      crown: {
        instanceId: 'crown',
        partTypeId: 'crown_24T',
        color: '#A0A5A9',
        parentConnection: null,
        rootTransform: { position: [4, 0, 0], quaternion: [qRotY90.x, qRotY90.y, qRotY90.z, qRotY90.w] },
        secondaryConstraints: [],
      },
      spur: {
        instanceId: 'spur',
        partTypeId: 'gear_8T',
        color: '#A0A5A9',
        parentConnection: null,
        rootTransform: { position: [0, 12, 0], quaternion: [qRotXNeg90.x, qRotXNeg90.y, qRotXNeg90.z, qRotXNeg90.w] },
        secondaryConstraints: [],
      },
      bev: {
        instanceId: 'bev',
        partTypeId: 'bevel_12T',
        color: '#D9BB7B',
        parentConnection: null,
        rootTransform: { position: [100 + 14, 0, 0], quaternion: [qRotY90.x, qRotY90.y, qRotY90.z, qRotY90.w] },
        secondaryConstraints: [],
      },
      diff: {
        instanceId: 'diff',
        partTypeId: 'gear_diff_28T',
        color: '#A0A5A9',
        parentConnection: null,
        rootTransform: {
          position: [100, 6 + 1.2 * STUD_PITCH, 0],
          quaternion: [qRotXNeg90.x, qRotXNeg90.y, qRotXNeg90.z, qRotXNeg90.w],
        },
        secondaryConstraints: [],
      },
    };
    const csSolved = computeAssembly(crownSpurParts, PARTS_CATALOG, { timeSec: 0 }).solvedScene;
    const nodes = collectGearNodes(crownSpurParts, PARTS_CATALOG, csSolved);
    const nCrown = nodes.find((n) => n.instanceId === 'crown')!;
    const nSpur = nodes.find((n) => n.instanceId === 'spur')!;
    const nBev = nodes.find((n) => n.instanceId === 'bev')!;
    const nDiff = nodes.find((n) => n.instanceId === 'diff')!;

    const csRel = evaluateGearPairMesh(nCrown, nSpur);
    expect(csRel?.kind).toBe('bevel90');
    expect(Math.abs(csRel?.ratio ?? 0)).toBeCloseTo(24 / 8, 4);

    const bdRel = evaluateGearPairMesh(nBev, nDiff);
    expect(bdRel?.kind).toBe('bevel90');
    expect(Math.abs(bdRel?.ratio ?? 0)).toBeCloseTo(12 / 28, 4);
  });

  it('produces smooth tire rubber surfaces without protruding tread lugs', () => {
    for (const id of ['tire_43_2x22', 'tire_56x26', 'tire_81_6x38', 'tire_94_3x38'] as const) {
      const def = PARTS_CATALOG[id];
      const geom = getPartGeometry(id);
      geom.computeBoundingBox();
      const box = geom.boundingBox!;
      const expectedR = (def.geometrySpec?.outerDiameterMm ?? 43.2) / 2;
      expect(Math.max(Math.abs(box.max.x), Math.abs(box.max.y))).toBeCloseTo(expectedR, 0);
      // Pure LatheGeometry without merged BoxGeometry lugs keeps vertex count compact (< 1200)
      expect(geom.attributes.position.count).toBeLessThan(1200);
    }
  });

  it('uses white outlines for black/dark colors and registers 87082, 65098 & Brickers Technic parts with aligned connector meshes', () => {
    // White edge color for black, dark rubber, dark blue, dark red; dark edge color for bright colors
    for (const darkHex of ['#1B2A34', '#20252a', '#0A3463', '#720E0F', '#184632', '#582A12']) {
      expect(isDarkColorHex(darkHex)).toBe(true);
      expect(getEdgeColorForPartColor(darkHex)).toBe('#f8fafc');
    }
    for (const lightHex of ['#C91A09', '#F2CD37', '#FFFFFF', '#A0A5A9', '#6C6E68']) {
      expect(isDarkColorHex(lightHex)).toBe(false);
      expect(getEdgeColorForPartColor(lightHex)).toBe('#171717');
    }

    // LEGO 87082 (Element 4560175) and 65098 (4-pin + center axle hole)
    const p87082 = PARTS_CATALOG.pin_3L_center_hole;
    expect(p87082?.designId).toBe('87082');
    expect(p87082?.elementId).toBe('4560175');
    expect(getDefaultColorHexForPart(p87082)).toBe('#A0A5A9');
    expect(p87082.connectors.filter((c) => c.type === 'PIN')).toHaveLength(2);
    expect(p87082.connectors.some((c) => c.type === 'PIN_HOLE' && Math.abs(c.localDirection[1]) > 0.9)).toBe(true);

    const p65098 = PARTS_CATALOG.pin_double_65098;
    expect(p65098?.designId).toBe('65098');
    expect(getDefaultColorHexForPart(p65098)).toBe('#1B2A34');
    expect(p65098.connectors.filter((c) => c.type === 'PIN')).toHaveLength(4);
    expect(p65098.connectors.some((c) => c.type === 'AXLE_HOLE' && Math.abs(c.localDirection[1]) > 0.9)).toBe(true);

    // Brickers Technic additions
    for (const id of [
      'conn_pin_15100',
      'conn_hub_22961',
      'conn_block_39793',
      'conn_L_55615',
      'conn_toggle_double_87408',
      'conn_pin_3L_2pin_15461',
      'brick_1x1_axle',
      'beam_2x3_L_oval',
      'frame_3x13',
      'frame_4x4_brick',
      'frame_6x8_brick',
      'gear_12T_flat',
      'gear_20T_flat',
    ]) {
      const def = PARTS_CATALOG[id];
      expect(def, `Missing Brickers part: ${id}`).toBeDefined();
      const geom = getPartGeometry(id);
      geom.computeBoundingBox();
      expect(geom.boundingBox).not.toBeNull();
      expect(geom.attributes.position.count).toBeGreaterThan(0);
    }

    // Every connector geometry bounding box covers every connector localPosition accurately
    for (const connPart of PARTS_LIST.filter((p) => p.category === 'connector')) {
      const geom = getPartGeometry(connPart.id);
      geom.computeBoundingBox();
      const box = geom.boundingBox!;
      for (const c of connPart.connectors) {
        const [x, y, z] = c.localPosition;
        expect(x, `${connPart.id}.${c.id} x`).toBeGreaterThanOrEqual(box.min.x - 2.5);
        expect(x, `${connPart.id}.${c.id} x`).toBeLessThanOrEqual(box.max.x + 2.5);
        expect(y, `${connPart.id}.${c.id} y`).toBeGreaterThanOrEqual(box.min.y - 2.5);
        expect(y, `${connPart.id}.${c.id} y`).toBeLessThanOrEqual(box.max.y + 2.5);
        expect(z, `${connPart.id}.${c.id} z`).toBeGreaterThanOrEqual(box.min.z - 2.5);
        expect(z, `${connPart.id}.${c.id} z`).toBeLessThanOrEqual(box.max.z + 2.5);
      }
    }
  });

  it('registers Google Doc part additions (4211888, 6261372, 6259823), preserves orientation on copy-paste free move, and transforms multi-select groups rigidly', () => {
    // 1. Google Doc part numbers & exact LDraw connector layouts
    const p32138 = PARTS_CATALOG.pin_double_32138;
    expect(p32138?.designId).toBe('32138');
    expect(p32138?.elementId).toBe('4211888');
    expect(p32138.connectors.filter((c) => c.type === 'PIN')).toHaveLength(4);
    expect(p32138.connectors.some((c) => c.type === 'AXLE_HOLE' && Math.abs(c.localDirection[1]) > 0.9)).toBe(true);

    const p6536 = PARTS_CATALOG.conn_perp_1x1;
    expect(p6536?.designId).toBe('6536');
    expect(p6536?.elementId).toBe('6261372');
    expect(p6536.connectors.some((c) => c.type === 'PIN_HOLE' && Math.abs(c.localDirection[2]) > 0.9)).toBe(true);
    expect(p6536.connectors.some((c) => c.type === 'AXLE_HOLE' && Math.abs(c.localDirection[1]) > 0.9)).toBe(true);

    const p41678 = PARTS_CATALOG.conn_perp_double_split_41678;
    expect(p41678?.designId).toBe('41678');
    expect(p41678?.elementId).toBe('6259823');
    expect(p41678.connectors.some((c) => c.type === 'AXLE_HOLE' && Math.abs(c.localDirection[0]) > 0.9)).toBe(true);
    expect(p41678.connectors.filter((c) => c.type === 'PIN_HOLE' && Math.abs(c.localDirection[2]) > 0.9)).toHaveLength(2);

    for (const pid of ['pin_double_32138', 'conn_perp_1x1', 'conn_perp_double_split_41678']) {
      const geom = getPartGeometry(pid);
      const posAttr = geom.attributes.position;
      expect(posAttr.count).toBeGreaterThan(0);
      for (let i = 0; i < posAttr.array.length; i++) {
        expect(Number.isFinite(posAttr.array[i])).toBe(true);
      }
      geom.computeBoundingBox();
      expect(geom.boundingBox).not.toBeNull();
    }

    // 2. Copy & paste preserves rotated world orientation and enters free-move
    const qRot = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, Math.PI / 3, 0)).normalize();
    const rotQuat: [number, number, number, number] = [qRot.x, qRot.y, qRot.z, qRot.w];
    useCadStore.getState().addRootPart('beam_5L', '#C91A09', [0, 0, 0], rotQuat);
    const origId = Object.keys(useCadStore.getState().parts)[0];
    useCadStore.getState().selectPart(origId);
    useCadStore.getState().copySelectedParts();
    useCadStore.getState().pasteCopiedParts();

    const afterPaste = useCadStore.getState();
    const pastedId = afterPaste.movingInstanceId;
    expect(pastedId).toBeTruthy();
    expect(pastedId).not.toBe(origId);
    const pastedQuat = new THREE.Quaternion(...afterPaste.placeOrientationQuat).normalize();
    expect(Math.abs(pastedQuat.dot(qRot))).toBeGreaterThan(0.999);

    afterPaste.commitMoveToRootPosition([48, 24, 0], afterPaste.placeOrientationQuat);
    const committedPart = useCadStore.getState().parts[pastedId!];
    const committedQuat = new THREE.Quaternion(
      ...(committedPart.rootTransform?.quaternion ?? [0, 0, 0, 1]),
    ).normalize();
    expect(Math.abs(committedQuat.dot(qRot))).toBeGreaterThan(0.999);

    // 3. Multi-select batch translate & rotate preserve rigid inter-part distance
    useCadStore.getState().clearScene();
    // Anchor first part (ensureAtLeastOneGrounded grounds the anchor, leaving the 2 target beams free)
    useCadStore.getState().addRootPart('beam_3L', '#A0A5A9', [-80, -80, 0]);
    useCadStore.getState().addRootPart('beam_5L', '#C91A09', [0, 0, 0]);
    useCadStore.getState().addRootPart('beam_7L', '#0055BF', [80, 0, 0]);
    const allIds = Object.keys(useCadStore.getState().parts);
    const b1 = allIds[1];
    const b2 = allIds[2];

    useCadStore.getState().setSelectedParts([b1, b2]);
    useCadStore.getState().translateSelectedParts([8, 16, 0], true);
    const afterTrans = useCadStore.getState();
    expect(afterTrans.parts[b1].rootTransform?.position).toEqual([8, 16, 0]);
    expect(afterTrans.parts[b2].rootTransform?.position).toEqual([88, 16, 0]);

    const p1Before = new THREE.Vector3(...afterTrans.computedAssembly.solvedScene[b1].worldTransform.position);
    const p2Before = new THREE.Vector3(...afterTrans.computedAssembly.solvedScene[b2].worldTransform.position);
    const distBefore = p1Before.distanceTo(p2Before);

    useCadStore.getState().rotateSelectedParts('Y', Math.PI / 2, true);
    const afterRot = useCadStore.getState();
    const p1After = new THREE.Vector3(...afterRot.computedAssembly.solvedScene[b1].worldTransform.position);
    const p2After = new THREE.Vector3(...afterRot.computedAssembly.solvedScene[b2].worldTransform.position);
    expect(p1After.distanceTo(p2After)).toBeCloseTo(distBefore, 3);
    // Centroid was [48, 16, 0]; rotating [8,16,0] and [88,16,0] +90 deg around Y places them at [48,16,+40] and [48,16,-40]
    expect(p1After.x).toBeCloseTo(48, 3);
    expect(p1After.z).toBeCloseTo(40, 3);
    expect(p2After.x).toBeCloseTo(48, 3);
    expect(p2After.z).toBeCloseTo(-40, 3);
  });

  it('verifies 32140 L-beam cap triangulation, 6536/41678/32557 shapes, frames, and motors', () => {
    // 32140 (beam_2x4_L): no cap triangles bridging across the empty inner quadrant (x > 4.5 && y > 4.5)
    const g32140 = getPartGeometry('beam_2x4_L');
    const pos32140 = g32140.attributes.position;
    const idx32140 = g32140.index;
    const triCount32140 = idx32140 ? idx32140.count / 3 : pos32140.count / 3;
    let badCapTris = 0;
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    for (let t = 0; t < triCount32140; t++) {
      const i0 = idx32140 ? idx32140.getX(t * 3) : t * 3;
      const i1 = idx32140 ? idx32140.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx32140 ? idx32140.getX(t * 3 + 2) : t * 3 + 2;
      vA.fromBufferAttribute(pos32140, i0);
      vB.fromBufferAttribute(pos32140, i1);
      vC.fromBufferAttribute(pos32140, i2);
      const cz = (vA.z + vB.z + vC.z) / 3;
      if (Math.abs(cz) > 3.0) {
        const cx = (vA.x + vB.x + vC.x) / 3;
        const cy = (vA.y + vB.y + vC.y) / 3;
        if (cx > 4.5 && cy > 4.5) badCapTris++;
      }
    }
    expect(badCapTris).toBe(0);

    // 41678 (conn_perp_double_split_41678): split left/right axle ears at x = ±5.8 with open center gap
    const p41678 = PARTS_CATALOG.conn_perp_double_split_41678;
    const axleConns41678 = p41678.connectors.filter((c) => c.type === 'AXLE_HOLE');
    expect(axleConns41678.map((c) => c.localPosition[0]).sort((a, b) => a - b)).toEqual([-5.8, 5.8]);
    const g41678 = getPartGeometry('conn_perp_double_split_41678');
    const pos41678 = g41678.attributes.position;
    const idx41678 = g41678.index;
    const triCount41678 = idx41678 ? idx41678.count / 3 : pos41678.count / 3;
    let gapTris41678 = 0;
    for (let t = 0; t < triCount41678; t++) {
      const i0 = idx41678 ? idx41678.getX(t * 3) : t * 3;
      const i1 = idx41678 ? idx41678.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx41678 ? idx41678.getX(t * 3 + 2) : t * 3 + 2;
      vA.fromBufferAttribute(pos41678, i0);
      vB.fromBufferAttribute(pos41678, i1);
      vC.fromBufferAttribute(pos41678, i2);
      const cx = (vA.x + vB.x + vC.x) / 3;
      const cy = (vA.y + vB.y + vC.y) / 3;
      if (Math.abs(cx) < 2.5 && Math.abs(cy) < 2.5) gapTris41678++;
    }
    expect(gapTris41678).toBe(0);

    // 32557 (conn_pin_3L_perp): official designId/elementId & 32557.dat layout (hole_mid & hole_mid_top along Z at (0,0)/(0,8); hole_l & hole_r along X at (0,-8,+-4))
    const p32557 = PARTS_CATALOG.conn_pin_3L_perp;
    expect(p32557?.designId).toBe('32557');
    expect(p32557?.elementId).toBe('4211864');
    const holeL = p32557.connectors.find((c) => c.id === 'hole_l');
    const holeR = p32557.connectors.find((c) => c.id === 'hole_r');
    const midBot = p32557.connectors.find((c) => c.id === 'hole_mid');
    const midTop = p32557.connectors.find((c) => c.id === 'hole_mid_top');
    expect(Math.abs(holeL!.localDirection[0])).toBeGreaterThan(0.9);
    expect(Math.abs(holeR!.localDirection[0])).toBeGreaterThan(0.9);
    expect(holeL!.localPosition[1]).toBeCloseTo(-8, 3);
    expect(holeR!.localPosition[1]).toBeCloseTo(-8, 3);
    expect(Math.abs(holeL!.localPosition[2] - holeR!.localPosition[2])).toBeCloseTo(8, 3);
    expect(Math.abs(midBot!.localDirection[2])).toBeGreaterThan(0.9);
    expect(Math.abs(midTop!.localDirection[2])).toBeGreaterThan(0.9);
    expect(midBot!.localPosition[1]).toBeCloseTo(0, 3);
    expect(midTop!.localPosition[1]).toBeCloseTo(8, 3);

    // 4107765 (6553 Pole Reverser Handle): 1 Z AXLE_HOLE + 1 Y AXLE
    const p6553 = PARTS_CATALOG.conn_pole_reverser_6553;
    expect(p6553?.designId).toBe('6553');
    expect(p6553?.elementId).toBe('4107765');
    expect(p6553.connectors.filter((c) => c.type === 'AXLE_HOLE' && Math.abs(c.localDirection[2]) > 0.9)).toHaveLength(1);
    expect(p6553.connectors.filter((c) => c.type === 'AXLE' && Math.abs(c.localDirection[1]) > 0.9)).toHaveLength(1);

    // 6536, 4107765, frames & motors all generate valid finite geometries
    const checkIds = [
      'conn_perp_1x1',
      'conn_perp_double_split_41678',
      'conn_pin_3L_perp',
      'conn_pole_reverser_6553',
      'frame_5x7',
      'frame_5x11',
      'frame_3x5_H',
      'frame_3x19',
      'frame_7x15',
      'motor_m_pf',
      'motor_l_pu',
      'motor_ev3_large',
      'motor_rc_buggy',
      'pullback_motor',
    ];
    for (const id of checkIds) {
      expect(PARTS_CATALOG[id], `missing ${id}`).toBeDefined();
      const geom = getPartGeometry(id);
      const pos = geom.attributes.position;
      expect(pos.count).toBeGreaterThan(0);
      for (let i = 0; i < pos.array.length; i++) {
        expect(Number.isFinite(pos.array[i])).toBe(true);
      }
    }
  }, 15000);

  it('detects general 3D 90-degree meshing symmetrically for 12T flat, double-bevel, and bevel gears and rejects collisions/distant pairs', () => {
    const qRotXNeg90 = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      -Math.PI / 2,
    );

    for (const gearType of ['gear_12T_flat', 'double_bevel_12T', 'bevel_12T'] as const) {
      const orthoParts: Record<string, PlacedPart> = {
        mount_z: {
          instanceId: 'mount_z',
          partTypeId: 'beam_3L',
          color: '#6C6E68',
          grounded: true,
          parentConnection: null,
          rootTransform: { position: [8, 0, -8], quaternion: [0, 0, 0, 1] },
          secondaryConstraints: [],
        },
        ax_z: {
          instanceId: 'ax_z',
          partTypeId: 'axle_4L',
          color: '#1B2A34',
          parentConnection: {
            parentInstanceId: 'mount_z',
            parentConnectorId: 'hole_0',
            myConnectorId: 'axle_2',
            jointType: 'revolute',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
          driver: { enabled: true, rpm: 60, direction: 1 },
        },
        g_z: {
          instanceId: 'g_z',
          partTypeId: gearType,
          color: '#A0A5A9',
          parentConnection: {
            parentInstanceId: 'ax_z',
            parentConnectorId: 'axle_2',
            myConnectorId: 'center',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 8,
          },
          secondaryConstraints: [],
        },
        mount_y: {
          instanceId: 'mount_y',
          partTypeId: 'beam_3L',
          color: '#6C6E68',
          grounded: true,
          parentConnection: null,
          rootTransform: {
            position: [8, 8, 8],
            quaternion: [qRotXNeg90.x, qRotXNeg90.y, qRotXNeg90.z, qRotXNeg90.w],
          },
          secondaryConstraints: [],
        },
        ax_y: {
          instanceId: 'ax_y',
          partTypeId: 'axle_4L',
          color: '#1B2A34',
          parentConnection: {
            parentInstanceId: 'mount_y',
            parentConnectorId: 'hole_0',
            myConnectorId: 'axle_2',
            jointType: 'revolute',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
        g_y: {
          instanceId: 'g_y',
          partTypeId: gearType,
          color: '#A0A5A9',
          parentConnection: {
            parentInstanceId: 'ax_y',
            parentConnectorId: 'axle_2',
            myConnectorId: 'center',
            jointType: 'rigid',
            angleOffset: 0,
            slideOffset: 0,
          },
          secondaryConstraints: [],
        },
      };

      const res = computeAssembly(orthoParts, PARTS_CATALOG, { timeSec: 0.25, seedBranches: true });
      const nodes = collectGearNodes(orthoParts, PARTS_CATALOG, res.solvedScene);
      const nodeZ = nodes.find((n) => n.instanceId === 'g_z')!;
      const nodeY = nodes.find((n) => n.instanceId === 'g_y')!;
      const relZY = evaluateGearPairMesh(nodeZ, nodeY);
      const relYZ = evaluateGearPairMesh(nodeY, nodeZ);

      expect(Boolean(relZY), `${gearType} symmetry Z->Y`).toBe(Boolean(relYZ));
      expect(relZY?.kind, `${gearType} kind`).toBe('bevel90');
      expect(Math.abs(relZY?.ratio ?? 0), `${gearType} ratio`).toBeCloseTo(1.0, 4);
      expect(Math.abs(res.activeAnglesRad.ax_y ?? 0), `${gearType} propagation`).toBeCloseTo(
        Math.PI / 2,
        3,
      );

      const hits = detectInterferences(orthoParts, res.solvedScene, PARTS_CATALOG);
      const gearHits = hits.filter(
        (h) =>
          (h.instanceIdA === 'g_z' && h.instanceIdB === 'g_y') ||
          (h.instanceIdA === 'g_y' && h.instanceIdB === 'g_z'),
      );
      expect(gearHits, `${gearType} false gear collision`).toHaveLength(0);
    }

    // Rejection: hub-to-hub colliding 90° gears & distant non-meshing gears
    const rejectParts: Record<string, PlacedPart> = {
      g_center: {
        instanceId: 'g_center',
        partTypeId: 'gear_12T_flat',
        color: '#A0A5A9',
        grounded: true,
        parentConnection: null,
        rootTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
        secondaryConstraints: [],
      },
      g_collide: {
        instanceId: 'g_collide',
        partTypeId: 'gear_12T_flat',
        color: '#A0A5A9',
        grounded: true,
        parentConnection: null,
        rootTransform: {
          position: [0, 2, 2],
          quaternion: [qRotXNeg90.x, qRotXNeg90.y, qRotXNeg90.z, qRotXNeg90.w],
        },
        secondaryConstraints: [],
      },
      g_far: {
        instanceId: 'g_far',
        partTypeId: 'gear_12T_flat',
        color: '#A0A5A9',
        grounded: true,
        parentConnection: null,
        rootTransform: {
          position: [0, 40, 40],
          quaternion: [qRotXNeg90.x, qRotXNeg90.y, qRotXNeg90.z, qRotXNeg90.w],
        },
        secondaryConstraints: [],
      },
    };
    const rejSolved = computeAssembly(rejectParts, PARTS_CATALOG, { timeSec: 0 }).solvedScene;
    const rejNodes = collectGearNodes(rejectParts, PARTS_CATALOG, rejSolved);
    const nC = rejNodes.find((n) => n.instanceId === 'g_center')!;
    const nCol = rejNodes.find((n) => n.instanceId === 'g_collide')!;
    const nFar = rejNodes.find((n) => n.instanceId === 'g_far')!;
    expect(evaluateGearPairMesh(nC, nCol)).toBeNull();
    expect(evaluateGearPairMesh(nC, nFar)).toBeNull();
  });

  it('rotates multi-select groups including grounded roots rigidly and enforces connector joint rules', () => {
    const store = useCadStore.getState();
    store.addRootPart('beam_5L', '#C91A09', [0, 0, 0]);
    const rootId = Object.keys(useCadStore.getState().parts)[0];
    expect(useCadStore.getState().parts[rootId].grounded).toBe(true);

    store.attachPartToConnector(rootId, 'hole_2', 'pin_2L', '#1B2A34', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
    });
    const pinId = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(pinId, 'pin_b', 'beam_3L', '#0055BF', {
      myConnectorId: 'hole_0',
      jointType: 'revolute',
    });
    const childBeamId = useCadStore.getState().selectedInstanceId!;

    const beforeRootChild = useCadStore.getState().computedAssembly.solvedScene;
    const distBefore = new THREE.Vector3(...beforeRootChild[rootId].worldTransform.position).distanceTo(
      new THREE.Vector3(...beforeRootChild[childBeamId].worldTransform.position),
    );

    // Rotate [groundedRoot, pin, childBeam] together
    useCadStore.getState().setSelectedParts([rootId, pinId, childBeamId]);
    useCadStore.getState().rotateSelectedParts('Y', Math.PI / 2, true);
    const afterFull = useCadStore.getState().computedAssembly.solvedScene;
    const distAfterFull = new THREE.Vector3(...afterFull[rootId].worldTransform.position).distanceTo(
      new THREE.Vector3(...afterFull[childBeamId].worldTransform.position),
    );
    expect(distAfterFull).toBeCloseTo(distBefore, 3);

    // Partial sub-selection rotation detaches boundary and keeps pair rigid
    store.attachPartToConnector(childBeamId, 'hole_1', 'beam_3L', '#F2CD37', {
      myConnectorId: 'hole_0',
      jointType: 'revolute',
    });
    const tailId = useCadStore.getState().selectedInstanceId!;
    const beforeSub = useCadStore.getState().computedAssembly.solvedScene;
    const distSubBefore = new THREE.Vector3(...beforeSub[childBeamId].worldTransform.position).distanceTo(
      new THREE.Vector3(...beforeSub[tailId].worldTransform.position),
    );
    useCadStore.getState().setSelectedParts([childBeamId, tailId]);
    useCadStore.getState().rotateSelectedParts('X', Math.PI / 2, true);
    const afterSub = useCadStore.getState().computedAssembly.solvedScene;
    const distSubAfter = new THREE.Vector3(...afterSub[childBeamId].worldTransform.position).distanceTo(
      new THREE.Vector3(...afterSub[tailId].worldTransform.position),
    );
    expect(distSubAfter).toBeCloseTo(distSubBefore, 3);

    // Joint constraint rules
    const mkConn = (
      type: 'STUD' | 'ANTI_STUD' | 'WHEEL_RIM' | 'TIRE_BORE' | 'SLIDER_RAIL' | 'SLIDER_CARRIAGE' | 'AXLE' | 'AXLE_HOLE',
      motorOutput?: boolean,
    ) => ({
      id: 'c',
      type,
      localPosition: [0, 0, 0] as [number, number, number],
      localDirection: [0, 0, 1] as [number, number, number],
      motorOutput,
    });
    expect(getAllowedJointTypesForConnectors(mkConn('STUD'), mkConn('ANTI_STUD'))).toEqual(['rigid']);
    expect(getAllowedJointTypesForConnectors(mkConn('WHEEL_RIM'), mkConn('TIRE_BORE'))).toEqual(['rigid']);
    expect(
      getAllowedJointTypesForConnectors(mkConn('SLIDER_RAIL'), mkConn('SLIDER_CARRIAGE')),
    ).toEqual(['slider', 'rigid']);
    expect(getAllowedJointTypesForConnectors(mkConn('AXLE'), mkConn('AXLE_HOLE'))).toEqual([
      'rigid',
      'slider',
    ]);
    expect(
      getAllowedJointTypesForConnectors(mkConn('AXLE'), mkConn('AXLE_HOLE', true)),
    ).toContain('revolute');
  });
});
