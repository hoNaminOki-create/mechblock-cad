import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createPartsFromSpecs, STUD_PITCH } from '../../catalog/partFactory';
import { PARTS_CATALOG, PARTS_LIST } from '../../catalog/partsCatalog';
import { getPartCollisionGeometry, getPartGeometry } from '../../scene/partGeometries';
import { solveTwoLinkMate } from '../../solver/mateSolver';
import { solveMotionFrame } from '../../solver/motionSolver';
import { getRootInstanceId } from '../../solver/sceneGraph';
import { useCadStore } from '../../store/useCadStore';
import type { PlacedPart } from '../../types/cad';
import {
  buildJointOriginMatrix,
  computeAssembly,
  evaluateForwardKinematics,
  solveKinematicsDLS,
  solveMultiJoint,
} from '../kinematicsSolver';

describe('kinematicsSolver (THREE.Matrix4 + DLS/LM)', () => {
  it('provides valid orthonormal determinant +1 localMatrix on every catalog connector', () => {
    for (const part of PARTS_LIST) {
      for (const conn of part.connectors) {
        expect(conn.localMatrix).toBeDefined();
        expect(conn.localMatrix).toHaveLength(16);
        const mat = buildJointOriginMatrix(conn);
        const upper3 = new THREE.Matrix3().setFromMatrix4(mat);
        expect(upper3.determinant()).toBeCloseTo(1, 5);

        const pos = new THREE.Vector3().setFromMatrixPosition(mat);
        expect(pos.x).toBeCloseTo(conn.localPosition[0], 5);
        expect(pos.y).toBeCloseTo(conn.localPosition[1], 5);
        expect(pos.z).toBeCloseTo(conn.localPosition[2], 5);
      }
    }
  });

  it('converges on tilted 3D non-integer assemblies with bent beams via numerical Jacobian DLS', () => {
    const qTilted = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35, -0.45, 0.72));
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_9L',
        color: '#6C6E68',
        grounded: true,
        rootTransform: {
          position: [12.34, -5.67, 3.21],
          quaternion: [qTilted.x, qTilted.y, qTilted.z, qTilted.w],
        },
        parentConnection: null,
        secondaryConstraints: [],
      },
      armA: {
        instanceId: 'armA',
        partTypeId: 'beam_7x3_bent',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_0',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0.5,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
      armB: {
        instanceId: 'armB',
        partTypeId: 'beam_7L',
        color: '#0055BF',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_6',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 2.0,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
    };

    const dls = solveKinematicsDLS(parts, PARTS_CATALOG, {
      extraConstraints: [
        {
          instanceIdA: 'armA',
          connectorIdA: 'hole_8',
          instanceIdB: 'armB',
          connectorIdB: 'hole_5',
          kind: 'revolute_mate',
          solutionIndex: 0,
        },
      ],
      seedBranches: true,
      maxIterations: 60,
    });

    expect(dls.converged).toBe(true);
    expect(dls.residualErrorMm).toBeLessThan(1e-4);

    const fk = evaluateForwardKinematics(parts, PARTS_CATALOG, {
      armA: { angleOffset: dls.angles.armA },
      armB: { angleOffset: dls.angles.armB },
    });
    const pA = new THREE.Vector3(...fk.solvedScene.armA.connectors.hole_8.worldPosition);
    const pB = new THREE.Vector3(...fk.solvedScene.armB.connectors.hole_5.worldPosition);
    expect(pA.distanceTo(pB)).toBeLessThan(1e-4);
  });

  it('converges without divergence to the nearest colinear pose when targets are physically unreachable', () => {
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_9L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      link1: {
        instanceId: 'link1',
        partTypeId: 'beam_3L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_0',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0.7,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
      pin1: {
        instanceId: 'pin1',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'link1',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      link2: {
        instanceId: 'link2',
        partTypeId: 'beam_3L',
        color: '#0055BF',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_8', // 64mm apart; max reach = 16 + 16 = 32mm
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 2.2,
          slideOffset: STUD_PITCH * 2,
        },
        secondaryConstraints: [],
      },
    };

    const dls = solveKinematicsDLS(parts, PARTS_CATALOG, {
      extraConstraints: [
        {
          instanceIdA: 'pin1',
          connectorIdA: 'pin_b',
          instanceIdB: 'link2',
          connectorIdB: 'hole_2',
          kind: 'revolute_mate',
          solutionIndex: 0,
        },
      ],
      seedBranches: true,
      maxIterations: 60,
    });

    expect(Number.isFinite(dls.angles.link1)).toBe(true);
    expect(Number.isFinite(dls.angles.link2)).toBe(true);
    // Theoretical minimum distance is 64 - (16 + 16) = 32mm
    expect(dls.residualErrorMm).toBeCloseTo(32.0, 2);

    const mateRes = solveTwoLinkMate(
      parts,
      PARTS_CATALOG,
      { instanceId: 'pin1', connectorId: 'pin_b' },
      { instanceId: 'link2', connectorId: 'hole_2' },
    );
    expect(mateRes.ok).toBe(false);
    if (!mateRes.ok) {
      expect(mateRes.closestUpdates).toHaveLength(2);
      expect(mateRes.residualErrorMm).toBeCloseTo(32.0, 2);
    }
  });
});

describe('computeAssembly Soft-Target Drag IK & Grounded Pipeline', () => {
  it('drags rocker in crank_rocker while keeping base_frame grounded and closed-loop intact', () => {
    useCadStore.getState().loadPreset('crank_rocker');
    const parts = useCadStore.getState().parts;
    const initial = computeAssembly(parts, PARTS_CATALOG);
    const initialBaseMatrix = initial.partMatrices.base_frame.clone();
    const initialRockerTip = new THREE.Vector3(
      ...initial.solvedScene.rocker.connectors.hole_4.worldPosition,
    );
    const initialCrankAngle = initial.activeAnglesRad.crank;

    // Pull rocker tip slightly in -X/+Y direction
    const targetPos: [number, number, number] = [
      initialRockerTip.x - 10,
      initialRockerTip.y - 6,
      initialRockerTip.z,
    ];

    const dragged = computeAssembly(parts, PARTS_CATALOG, {
      softTargets: [
        {
          instanceId: 'rocker',
          localPoint: [16, 0, 0], // hole_4 of centered beam_5L
          targetWorldPosition: targetPos,
          weight: 0.2,
        },
      ],
      seedBranches: false,
    });

    // Grounded part never moves
    expect(dragged.partMatrices.base_frame.equals(initialBaseMatrix)).toBe(true);
    // Closed-loop constraint remains tight
    expect(dragged.residualErrorMm).toBeLessThan(0.1);
    // Crank rotated to follow the drag
    expect(Math.abs(dragged.activeAnglesRad.crank - initialCrankAngle)).toBeGreaterThan(0.05);
    // Rocker moved closer to target
    const newTip = new THREE.Vector3(
      ...dragged.solvedScene.rocker.connectors.hole_4.worldPosition,
    );
    expect(newTip.distanceTo(new THREE.Vector3(...targetPos))).toBeLessThan(
      initialRockerTip.distanceTo(new THREE.Vector3(...targetPos)),
    );

    // Extreme unreachable drag target never diverges
    const extreme = computeAssembly(parts, PARTS_CATALOG, {
      softTargets: [
        {
          instanceId: 'rocker',
          localPoint: [16, 0, 0],
          targetWorldPosition: [250, 250, 0],
          weight: 0.2,
        },
      ],
      seedBranches: false,
    });
    expect(extreme.residualErrorMm).toBeLessThan(0.1);
    expect(Number.isFinite(extreme.activeAnglesRad.crank)).toBe(true);
  });

  it('drags piston in slider_crank and drives crank_arm + conrod naturally', () => {
    useCadStore.getState().loadPreset('slider_crank');
    const parts = useCadStore.getState().parts;
    const initial = computeAssembly(parts, PARTS_CATALOG);
    const initialBaseMat = initial.partMatrices.base_rail.clone();
    const initialPistonX = initial.solvedScene.piston.worldTransform.position[0];

    const dragged = computeAssembly(parts, PARTS_CATALOG, {
      softTargets: [
        {
          instanceId: 'piston',
          localPoint: [0, 0, 0],
          targetWorldPosition: [initialPistonX - 18, 0, 0],
          weight: 0.25,
        },
      ],
      seedBranches: false,
    });

    expect(dragged.partMatrices.base_rail.equals(initialBaseMat)).toBe(true);
    expect(dragged.residualErrorMm).toBeLessThan(0.1);
    expect(dragged.solvedScene.piston.worldTransform.position[0]).toBeLessThan(initialPistonX - 5);
  });

  it('enforces Grounded invariant and Dirty Flag -> Compute lifecycle in store', () => {
    useCadStore.getState().loadPreset('crank_rocker');
    let state = useCadStore.getState();
    expect(state.parts.base_frame.grounded).toBe(true);
    expect(state.isDirty).toBe(false);

    // Cannot unground the sole grounded part
    state.togglePartGrounded('base_frame');
    expect(useCadStore.getState().parts.base_frame.grounded).toBe(true);

    // Ground another part, then unground base_frame
    useCadStore.getState().togglePartGrounded('crank');
    expect(useCadStore.getState().parts.crank.grounded).toBe(true);
    useCadStore.getState().togglePartGrounded('base_frame');
    expect(useCadStore.getState().parts.base_frame.grounded).toBe(false);

    // Deleting grounded crank reassigns grounded automatically
    useCadStore.getState().deletePart('crank');
    const afterDelete = useCadStore.getState().parts;
    expect(Object.values(afterDelete).some((p) => p.grounded)).toBe(true);

    // Dirty Flag -> Compute cycle during kinematic drag
    useCadStore.getState().loadPreset('crank_rocker');
    const prevVer = useCadStore.getState().computeVersion;
    useCadStore.getState().startKinematicDrag('rocker', [16, 0, 0], [30, 30, 0]);
    expect(useCadStore.getState().isDirty).toBe(true);
    useCadStore.getState().updateKinematicDragTarget([20, 25, 0]);
    expect(useCadStore.getState().isDirty).toBe(true);

    useCadStore.getState().computeAssemblyNow();
    state = useCadStore.getState();
    expect(state.isDirty).toBe(false);
    expect(state.computeVersion).toBeGreaterThan(prevVer);
    expect(state.computedAssembly.residualErrorMm).toBeLessThan(0.1);

    useCadStore.getState().endKinematicDrag();
    expect(useCadStore.getState().dragTarget).toBeNull();
    expect(useCadStore.getState().isDirty).toBe(false);
  });
});

describe('Parametric part factory', () => {
  it('generates stud-parameterized spacers, pins, L-beams, and gears with JointOrigin matrices and BVH', () => {
    const generated = createPartsFromSpecs([
      { kind: 'bush', id: 'test_spacer_2L', name: 'テストスペーサー 2L', lengthStuds: 2, holeType: 'PIN_HOLE', isSpacer: true },
      { kind: 'bent_beam', id: 'test_2x3_L', name: 'テストL字 2x3', armAStuds: 3, armBStuds: 2, angleDeg: 90 },
      { kind: 'gear', teeth: 28, id: 'test_gear_28T' },
    ]);

    expect(generated).toHaveLength(3);
    const [spacer, lbeam, gear] = generated;
    expect(spacer.connectors[1].localPosition[2]).toBeCloseTo(-4, 5);
    expect(spacer.connectors[2].localPosition[2]).toBeCloseTo(4, 5);
    expect(lbeam.connectors).toHaveLength(4);
    expect(gear.connectors.some((c) => c.type === 'GEAR' && c.gearParams?.teeth === 28)).toBe(true);

    for (const id of ['spacer_half', 'spacer_1L', 'spacer_2L', 'pin_2L_smooth', 'pin_3L_bush', 'beam_2x3_L', 'beam_4x4_L', 'gear_28T']) {
      expect(PARTS_CATALOG[id]).toBeDefined();
      const geom = getPartGeometry(id);
      expect(geom.getAttribute('position').count).toBeGreaterThan(0);
      const col = getPartCollisionGeometry(id);
      expect(col.boundsTree).toBeDefined();
    }
  });
});

describe('Fusion-style Multi-Joint (solveMultiJoint & Store Joint workflow)', () => {
  it('closes a serial 4-bar chain onto a grounded base in both selection orders and runs 360deg motion', () => {
    for (const order of ['rocker_to_base', 'base_to_rocker'] as const) {
      useCadStore.getState().clearScene();
      const store = useCadStore.getState();

      // Build serial chain via real pins: base(11L) -> pin -> crank(3L) -> pin -> coupler(7L) -> pin -> rocker(5L)
      store.addRootPart('beam_11L', '#6C6E68', [0, 0, 0]);
      const baseId = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(baseId, 'hole_2', 'pin_2L', '#1B2A34', {
        myConnectorId: 'pin_a',
        jointType: 'rigid',
        slideOffset: 0,
      });
      const pinBase2Id = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(pinBase2Id, 'pin_b', 'beam_3L', '#F2CD37', {
        myConnectorId: 'hole_0',
        jointType: 'revolute',
        angleOffset: Math.PI / 3,
        slideOffset: 0,
      });
      const crankId = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(crankId, 'hole_2', 'pin_2L', '#1B2A34', {
        myConnectorId: 'pin_a',
        jointType: 'rigid',
        slideOffset: 0,
      });
      const pinCrankTipId = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(pinCrankTipId, 'pin_b', 'beam_7L', '#C91A09', {
        myConnectorId: 'hole_0',
        jointType: 'revolute',
        angleOffset: -0.4,
        slideOffset: 0,
      });
      const couplerId = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(couplerId, 'hole_6', 'pin_2L', '#1B2A34', {
        myConnectorId: 'pin_a',
        jointType: 'rigid',
        flipped: true,
        slideOffset: 0,
      });
      const pinCouplerEndId = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(pinCouplerEndId, 'pin_b', 'beam_5L', '#0055BF', {
        myConnectorId: 'hole_4',
        jointType: 'revolute',
        angleOffset: -1.1,
        slideOffset: 0,
      });
      const rockerId = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(baseId, 'hole_8', 'pin_2L', '#1B2A34', {
        myConnectorId: 'pin_a',
        jointType: 'rigid',
        slideOffset: 0,
      });
      const pinBase8Id = useCadStore.getState().selectedInstanceId!;

      useCadStore.getState().openJointTool();
      if (order === 'rocker_to_base') {
        useCadStore.getState().selectConnectorForJoint({ instanceId: rockerId, connectorId: 'hole_0' });
        useCadStore.getState().selectConnectorForJoint({ instanceId: pinBase8Id, connectorId: 'pin_b' });
      } else {
        useCadStore.getState().selectConnectorForJoint({ instanceId: pinBase8Id, connectorId: 'pin_b' });
        useCadStore.getState().selectConnectorForJoint({ instanceId: rockerId, connectorId: 'hole_0' });
      }
      expect(useCadStore.getState().jointDraft.mode).toBe('add');
      useCadStore.getState().commitJoint();

      const state = useCadStore.getState();
      expect(state.parts[baseId].grounded).toBe(true);
      expect(state.computedAssembly.residualErrorMm).toBeLessThan(1e-4);

      const pRocker0 = new THREE.Vector3(...state.computedAssembly.solvedScene[rockerId].connectors.hole_0.worldPosition);
      const pBase8 = new THREE.Vector3(...state.computedAssembly.solvedScene[baseId].connectors.hole_8.worldPosition);
      expect(Math.hypot(pRocker0.x - pBase8.x, pRocker0.y - pBase8.y)).toBeLessThan(1e-4);

      // Drive crank 360 degrees
      useCadStore.getState().updatePartDriver(crankId, { enabled: true, rpm: 60, direction: 1 });
      const drivenParts = useCadStore.getState().parts;
      for (let step = 0; step < 8; step++) {
        const frame = solveMotionFrame(drivenParts, PARTS_CATALOG, step / 8);
        expect(frame.warnings).toEqual([]);
        const a = frame.solvedScene[rockerId].connectors.hole_0.worldPosition;
        const b = frame.solvedScene[baseId].connectors.hole_8.worldPosition;
        expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1e-4);
      }
    }
  });

  it('creates multi-joint through rigid pins attached to links', () => {
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_9L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      linkA: {
        instanceId: 'linkA',
        partTypeId: 'beam_5L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_0',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0.4,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
      pinA: {
        instanceId: 'pinA',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'linkA',
          parentConnectorId: 'hole_4',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      linkB: {
        instanceId: 'linkB',
        partTypeId: 'beam_7L',
        color: '#0055BF',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_6',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 2.1,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
    };

    const res = solveMultiJoint(
      parts,
      PARTS_CATALOG,
      { instanceId: 'pinA', connectorId: 'pin_b' },
      { instanceId: 'linkB', connectorId: 'hole_5' },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.residualErrorMm).toBeLessThan(1e-4);
    expect(res.movedPartCount).toBe(2);
  });

  it('escapes collinear dead-center singularity when both links point 180 degrees opposite', () => {
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_9L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin_link1: {
        instanceId: 'pin_link1',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_1',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      link1: {
        instanceId: 'link1',
        partTypeId: 'beam_5L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'pin_link1',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: Math.PI, // straight left (-X)
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin1_tip: {
        instanceId: 'pin1_tip',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'link1',
          parentConnectorId: 'hole_4',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_link2: {
        instanceId: 'pin_link2',
        partTypeId: 'pin_3L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_7',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      link2: {
        instanceId: 'link2',
        partTypeId: 'beam_5L',
        color: '#0055BF',
        parentConnection: {
          parentInstanceId: 'pin_link2',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0, // straight right (+X) -> pure collinear dead-center!
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };

    const res = solveMultiJoint(
      parts,
      PARTS_CATALOG,
      { instanceId: 'pin1_tip', connectorId: 'pin_b' },
      { instanceId: 'link2', connectorId: 'hole_4' },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.residualErrorMm).toBeLessThan(1e-4);
  });

  it('moves an upstream crank arm to bring an unreachable coupler into joint reach', () => {
    // base holes: hole_0 (-40), hole_2 (-24), hole_8 (+24)
    // crank (beam_3L, r=16) at hole_2 pointing at PI (-X -> tip at -40, dist to +24 is 64mm!)
    // coupler (beam_5L, L=32) + rocker (beam_3L, r=16): max 32+16=48 < 64mm!
    // Must rotate crank toward +X (tip at -8, dist to +24 is 32mm <= 48mm) to close!
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_11L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      crank: {
        instanceId: 'crank',
        partTypeId: 'beam_3L',
        color: '#F2CD37',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_2',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: Math.PI,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
      coupler: {
        instanceId: 'coupler',
        partTypeId: 'beam_5L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'crank',
          parentConnectorId: 'hole_2',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
      pin_coupler_end: {
        instanceId: 'pin_coupler_end',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'coupler',
          parentConnectorId: 'hole_4',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      rocker: {
        instanceId: 'rocker',
        partTypeId: 'beam_3L',
        color: '#0055BF',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_8',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: Math.PI / 2,
          slideOffset: STUD_PITCH * 2,
        },
        secondaryConstraints: [],
      },
    };

    const res = solveMultiJoint(
      parts,
      PARTS_CATALOG,
      { instanceId: 'pin_coupler_end', connectorId: 'pin_b' },
      { instanceId: 'rocker', connectorId: 'hole_2' },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.residualErrorMm).toBeLessThan(1e-4);
    expect(res.moves.some((m) => m.instanceId === 'crank')).toBe(true);
  });

  it('commits slider + revolute multi-joint via store and persists both slideOffset and angleOffset', () => {
    useCadStore.getState().clearScene();
    useCadStore.getState().setAutoPinJoinEnabled(false);
    const store = useCadStore.getState();

    store.addRootPart('slider_rail_11L', '#6C6E68', [0, 0, 0]);
    const railId = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(railId, 'hole_left', 'pin_2L', '#1B2A34', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
      slideOffset: 0,
    });
    const pinCrankId = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(pinCrankId, 'pin_b', 'beam_3L', '#C91A09', {
      myConnectorId: 'hole_0',
      jointType: 'revolute',
      angleOffset: Math.PI / 4,
      slideOffset: 0,
    });
    const crankId = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(crankId, 'hole_2', 'pin_2L', '#1B2A34', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
      slideOffset: 0,
    });
    const pinRodId = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(pinRodId, 'pin_b', 'beam_7L', '#F2CD37', {
      myConnectorId: 'hole_0',
      jointType: 'revolute',
      angleOffset: 0,
      slideOffset: 0,
    });
    const conrodId = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(railId, 'rail_track', 'piston_block', '#FE8A18', {
      myConnectorId: 'carriage',
      jointType: 'slider',
      angleOffset: 0,
      slideOffset: 0,
    });
    const pistonId = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(pistonId, 'pin_hole', 'pin_3L', '#1B2A34', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
      slideOffset: 0,
    });
    const pinPistonId = useCadStore.getState().selectedInstanceId!;

    useCadStore.getState().openJointTool();
    useCadStore.getState().selectConnectorForJoint({ instanceId: conrodId, connectorId: 'hole_6' });
    useCadStore.getState().selectConnectorForJoint({ instanceId: pinPistonId, connectorId: 'pin_b' });
    useCadStore.getState().commitJoint();

    const finalState = useCadStore.getState();
    expect(finalState.computedAssembly.residualErrorMm).toBeLessThan(1e-4);
    const pRod = finalState.computedAssembly.solvedScene[conrodId].connectors.hole_6.worldPosition;
    const pPist = finalState.computedAssembly.solvedScene[pinPistonId].connectors.pin_b.worldPosition;
    expect(Math.hypot(pRod[0] - pPist[0], pRod[1] - pPist[1])).toBeLessThan(1e-4);
    expect(finalState.parts[pistonId].parentConnection?.slideOffset).not.toBe(0);
  });

  it('adds a second closed-loop multi-joint while preserving the first closed loop', () => {
    useCadStore.getState().loadPreset('crank_rocker');
    useCadStore.getState().setAutoPinJoinEnabled(false);
    const store = useCadStore.getState();

    // Add a rail (via pin on base_frame.hole_2) + piston + second conrod off crank.hole_1, then close loop 2 via Joint tool
    store.attachPartToConnector('base_frame', 'hole_2', 'pin_2L', '#1B2A34', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
      flipped: true,
      slideOffset: 0,
    });
    const pinRail2Id = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(pinRail2Id, 'pin_b', 'slider_rail_11L', '#6C6E68', {
      myConnectorId: 'hole_left',
      jointType: 'rigid',
      angleOffset: 0,
      slideOffset: 0,
    });
    const rail2Id = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(rail2Id, 'rail_track', 'piston_block', '#FE8A18', {
      myConnectorId: 'carriage',
      jointType: 'slider',
      angleOffset: 0,
      slideOffset: 0,
    });
    const piston2Id = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector('crank', 'hole_1', 'pin_2L', '#1B2A34', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
      slideOffset: 0,
    });
    const pinConrod2Id = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(pinConrod2Id, 'pin_b', 'beam_5L', '#237841', {
      myConnectorId: 'hole_0',
      jointType: 'revolute',
      angleOffset: 0,
      slideOffset: 0,
    });
    const conrod2Id = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(piston2Id, 'pin_hole', 'pin_2L', '#1B2A34', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
      slideOffset: 0,
    });
    const pinPiston2Id = useCadStore.getState().selectedInstanceId!;

    useCadStore.getState().openJointTool();
    useCadStore.getState().selectConnectorForJoint({ instanceId: conrod2Id, connectorId: 'hole_4' });
    useCadStore.getState().selectConnectorForJoint({ instanceId: pinPiston2Id, connectorId: 'pin_b' });
    useCadStore.getState().commitJoint();

    const s = useCadStore.getState();
    expect(s.computedAssembly.residualErrorMm).toBeLessThan(1e-4);
    const p1a = s.computedAssembly.solvedScene.coupler.connectors.hole_6.worldPosition;
    const p1b = s.computedAssembly.solvedScene.pin_joint_end.connectors.pin_b.worldPosition;
    expect(Math.hypot(p1a[0] - p1b[0], p1a[1] - p1b[1])).toBeLessThan(1e-4);

    const p2a = s.computedAssembly.solvedScene[conrod2Id].connectors.hole_4.worldPosition;
    const p2b = s.computedAssembly.solvedScene[pinPiston2Id].connectors.pin_b.worldPosition;
    expect(Math.hypot(p2a[0] - p2b[0], p2a[1] - p2b[1])).toBeLessThan(1e-4);
  });

  it('keeps grounded assembly fixed and moves non-grounded sub-assembly when grounded part is selected first', () => {
    useCadStore.getState().clearScene();
    const store = useCadStore.getState();

    store.addRootPart('beam_7L', '#6C6E68', [0, 0, 0]);
    const groundedId = useCadStore.getState().selectedInstanceId!;
    expect(useCadStore.getState().parts[groundedId].grounded).toBe(true);

    store.addRootPart('beam_5L', '#0055BF', [96, 48, 0]);
    const floatRootId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(floatRootId, 'hole_4', 'beam_3L', '#F2CD37', {
      myConnectorId: 'hole_0',
      slideOffset: STUD_PITCH,
    });
    const floatChildId = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(groundedId, 'hole_0', 'pin_2L', '#1B2A34', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
    });
    const groundedPinId = useCadStore.getState().selectedInstanceId!;

    useCadStore.getState().openJointTool();
    useCadStore.getState().selectConnectorForJoint({ instanceId: groundedPinId, connectorId: 'pin_b' });
    useCadStore.getState().selectConnectorForJoint({ instanceId: floatChildId, connectorId: 'hole_2' });
    useCadStore.getState().commitJoint();

    const finalParts = useCadStore.getState().parts;
    expect(finalParts[groundedId].grounded).toBe(true);
    expect(finalParts[groundedId].parentConnection).toBeNull();
    expect(getRootInstanceId(finalParts, floatChildId)).toBe(groundedId);
    expect(getRootInstanceId(finalParts, floatRootId)).toBe(groundedId);
  });

  it('respects joint angle limits during multi-joint solving', () => {
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_9L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      link1: {
        instanceId: 'link1',
        partTypeId: 'beam_5L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_0',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0.2,
          slideOffset: STUD_PITCH,
          limits: { min: 0, max: 0.3 }, // tightly clamped: cannot reach upper intersection (~0.88 rad)
        },
        secondaryConstraints: [],
      },
      link2: {
        instanceId: 'link2',
        partTypeId: 'beam_7L',
        color: '#0055BF',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_6',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 2.0,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
    };

    const res = solveMultiJoint(
      parts,
      PARTS_CATALOG,
      { instanceId: 'link1', connectorId: 'hole_4' },
      { instanceId: 'link2', connectorId: 'hole_5' },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      const link1Move = res.closestMoves?.find((m) => m.instanceId === 'link1');
      if (link1Move?.angleOffset !== undefined) {
        expect(link1Move.angleOffset).toBeGreaterThanOrEqual(-1e-6);
        expect(link1Move.angleOffset).toBeLessThanOrEqual(0.3 + 1e-6);
      }
    }
  });

  it('connects red_beam.hole_0 to pin_coupler.pin_b with revolute pins (screenshot topology, both orders) and runs 360deg motion', () => {
    for (const order of ['red_to_pin', 'pin_to_red'] as const) {
      useCadStore.getState().clearScene();
      const store = useCadStore.getState();

      // Replicate exact screenshot build: base -> yellow crank -> pin_coupler, base -> blue rocker -> pin_top -> red_beam
      store.addRootPart('beam_11L', '#6C6E68', [0, 0, 0]);
      const baseId = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(baseId, 'hole_2', 'pin_2L', '#1B2A34', {
        myConnectorId: 'pin_a',
        jointType: 'revolute', // legacy manual pin jointType
      });
      const pinCrankId = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(pinCrankId, 'pin_b', 'beam_3L', '#F2CD37', {
        myConnectorId: 'hole_0',
        jointType: 'revolute',
        angleOffset: (35 * Math.PI) / 180,
      });
      const crankId = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(crankId, 'hole_2', 'pin_2L', '#1B2A34', {
        myConnectorId: 'pin_a',
        jointType: 'revolute',
      });
      const pinCouplerId = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(baseId, 'hole_8', 'pin_2L', '#1B2A34', {
        myConnectorId: 'pin_a',
        jointType: 'revolute',
      });
      const pinRockerId = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(pinRockerId, 'pin_b', 'beam_5L', '#0055BF', {
        myConnectorId: 'hole_0',
        jointType: 'revolute',
        angleOffset: Math.PI / 2,
      });
      const rockerId = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(rockerId, 'hole_4', 'pin_2L', '#1B2A34', {
        myConnectorId: 'pin_a',
        jointType: 'revolute',
      });
      const pinTopId = useCadStore.getState().selectedInstanceId!;

      store.attachPartToConnector(pinTopId, 'pin_b', 'beam_7L', '#C91A09', {
        myConnectorId: 'hole_6',
        jointType: 'revolute',
        angleOffset: -Math.PI * 0.75,
      });
      const redId = useCadStore.getState().selectedInstanceId!;

      useCadStore.getState().openJointTool();
      if (order === 'red_to_pin') {
        useCadStore.getState().selectConnectorForJoint({ instanceId: redId, connectorId: 'hole_0' });
        useCadStore.getState().selectConnectorForJoint({ instanceId: pinCouplerId, connectorId: 'pin_b' });
      } else {
        useCadStore.getState().selectConnectorForJoint({ instanceId: pinCouplerId, connectorId: 'pin_b' });
        useCadStore.getState().selectConnectorForJoint({ instanceId: redId, connectorId: 'hole_0' });
      }
      expect(useCadStore.getState().jointDraft.mode).toBe('add');
      useCadStore.getState().commitJoint();

      const state = useCadStore.getState();
      expect(state.computedAssembly.residualErrorMm).toBeLessThan(1e-4);

      const pRed0 = state.computedAssembly.solvedScene[redId].connectors.hole_0.worldPosition;
      const pPinB = state.computedAssembly.solvedScene[pinCouplerId].connectors.pin_b.worldPosition;
      expect(Math.hypot(pRed0[0] - pPinB[0], pRed0[1] - pPinB[1])).toBeLessThan(1e-4);

      // Drive yellow crank 360 degrees and verify 2-link serial arm (blue rocker + red coupler) follows cleanly
      useCadStore.getState().updatePartDriver(crankId, { enabled: true, rpm: 60, direction: 1 });
      const drivenParts = useCadStore.getState().parts;
      for (let step = 0; step < 8; step++) {
        const frame = solveMotionFrame(drivenParts, PARTS_CATALOG, step / 8);
        expect(frame.warnings).toEqual([]);
        const a = frame.solvedScene[redId].connectors.hole_0.worldPosition;
        const b = frame.solvedScene[pinCouplerId].connectors.pin_b.worldPosition;
        expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1e-4);
      }
    }
  });

  it('coordinates 3 parts (yellow crank + blue rocker + red coupler) when 2 parts alone cannot reach', () => {
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_11L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin_crank: {
        instanceId: 'pin_crank',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      crank: {
        instanceId: 'crank',
        partTypeId: 'beam_3L',
        color: '#F2CD37',
        parentConnection: {
          parentInstanceId: 'pin_crank',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: Math.PI, // far left (-40, 0)
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_coupler: {
        instanceId: 'pin_coupler',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'crank',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_rocker: {
        instanceId: 'pin_rocker',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_8',
          myConnectorId: 'pin_a',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      rocker: {
        instanceId: 'rocker',
        partTypeId: 'beam_5L',
        color: '#0055BF',
        parentConnection: {
          parentInstanceId: 'pin_rocker',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0, // tilted far right (+56, 0) -> dist from crank tip (-40,0) is 96mm > red 48mm!
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_top: {
        instanceId: 'pin_top',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'rocker',
          parentConnectorId: 'hole_4',
          myConnectorId: 'pin_a',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      red_beam: {
        instanceId: 'red_beam',
        partTypeId: 'beam_7L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'pin_top',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_6',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };

    const res = solveMultiJoint(
      parts,
      PARTS_CATALOG,
      { instanceId: 'red_beam', connectorId: 'hole_0' },
      { instanceId: 'pin_coupler', connectorId: 'pin_b' },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.residualErrorMm).toBeLessThan(1e-4);
    expect(res.movedPartCount).toBeGreaterThanOrEqual(2);
    expect(res.moves.some((m) => m.instanceId === 'rocker')).toBe(true);
  });

  it('moves belonging beam system when an axle (cylindrical) connector is selected for multi-joint', () => {
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_9L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      yellow_arm: {
        instanceId: 'yellow_arm',
        partTypeId: 'beam_5L',
        color: '#F2CD37',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_0',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0.4,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
      axle_tip: {
        instanceId: 'axle_tip',
        partTypeId: 'axle_4L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'yellow_arm',
          parentConnectorId: 'hole_4',
          myConnectorId: 'axle_1',
          jointType: 'cylindrical',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      red_arm: {
        instanceId: 'red_arm',
        partTypeId: 'beam_7L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_6',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 2.1,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
    };

    const res = solveMultiJoint(
      parts,
      PARTS_CATALOG,
      { instanceId: 'axle_tip', connectorId: 'axle_2' },
      { instanceId: 'red_arm', connectorId: 'hole_5' },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.residualErrorMm).toBeLessThan(1e-4);
    expect(res.moves.some((m) => m.instanceId === 'yellow_arm')).toBe(true);
    expect(res.moves.some((m) => m.instanceId === 'red_arm')).toBe(true);
    expect(res.moves.some((m) => m.instanceId === 'axle_tip')).toBe(false);
  });

  it('resolves solveTwoLinkMate directly on pins (pin-to-hole and pin-to-pin) by moving parent beams', () => {
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_9L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      armA: {
        instanceId: 'armA',
        partTypeId: 'beam_5L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_0',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0.4,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
      pinA: {
        instanceId: 'pinA',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'armA',
          parentConnectorId: 'hole_4',
          myConnectorId: 'pin_a',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      armB: {
        instanceId: 'armB',
        partTypeId: 'beam_7L',
        color: '#0055BF',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_6',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 2.1,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
      pinB: {
        instanceId: 'pinB',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'armB',
          parentConnectorId: 'hole_5',
          myConnectorId: 'pin_a',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };

    const pinToHole = solveTwoLinkMate(
      parts,
      PARTS_CATALOG,
      { instanceId: 'pinA', connectorId: 'pin_b' },
      { instanceId: 'armB', connectorId: 'hole_5' },
    );
    expect(pinToHole.ok).toBe(true);
    if (pinToHole.ok) {
      expect(pinToHole.residualErrorMm).toBeLessThan(1e-4);
      expect(pinToHole.updates.some((u) => u.instanceId === 'armA')).toBe(true);
      expect(pinToHole.updates.some((u) => u.instanceId === 'armB')).toBe(true);
    }

    const pinToPin = solveTwoLinkMate(
      parts,
      PARTS_CATALOG,
      { instanceId: 'pinA', connectorId: 'pin_b' },
      { instanceId: 'pinB', connectorId: 'pin_b' },
    );
    expect(pinToPin.ok).toBe(false);

    const holeToHole = solveTwoLinkMate(
      parts,
      PARTS_CATALOG,
      { instanceId: 'armA', connectorId: 'hole_4' },
      { instanceId: 'armB', connectorId: 'hole_5' },
    );
    expect(holeToHole.ok).toBe(false);
  });

  it('keeps grounded base and its mounted pin stationary while moving the opposite beam system', () => {
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_9L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      base_pin: {
        instanceId: 'base_pin',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_4', // (0, 0, 0)
          myConnectorId: 'pin_a',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      arm: {
        instanceId: 'arm',
        partTypeId: 'beam_5L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_0', // (-32, 0, 0) -> dist 32mm = 4 studs = hole_4 of arm!
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: Math.PI / 2,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
    };

    const res = solveTwoLinkMate(
      parts,
      PARTS_CATALOG,
      { instanceId: 'base_pin', connectorId: 'pin_b' },
      { instanceId: 'arm', connectorId: 'hole_4' },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.residualErrorMm).toBeLessThan(1e-4);
    expect(res.updates.some((u) => u.instanceId === 'arm')).toBe(true);
    expect(res.updates.some((u) => u.instanceId === 'base')).toBe(false);
    expect(res.updates.some((u) => u.instanceId === 'base_pin')).toBe(false);
  });
});
