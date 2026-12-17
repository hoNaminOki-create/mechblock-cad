import { describe, expect, it } from 'vitest';
import { PARTS_CATALOG, PARTS_LIST, STUD_PITCH } from '../../catalog/partsCatalog';
import { getPartCollisionGeometry, getPartGeometry } from '../../scene/partGeometries';
import { useCadStore } from '../../store/useCadStore';
import type { PlacedPart } from '../../types/cad';
import {
  detectInterferences,
  findCollisionFreeConnectorOffset,
} from '../interferenceSolver';
import { solveTwoLinkMate } from '../mateSolver';
import { solveMotionFrame } from '../motionSolver';
import {
  getRootInstanceId,
  rerootSubtreeAt,
  solveSceneGraph,
} from '../sceneGraph';

describe('solveSceneGraph', () => {
  it('places root part at origin and snaps child along Z with slideOffset and arbitrary angle', () => {
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_7L',
        color: '#4b5563',
        parentConnection: null,
        secondaryConstraints: [],
      },
      arm: {
        instanceId: 'arm',
        partTypeId: 'beam_5L',
        color: '#dc2626',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_0', // x = -24mm
          myConnectorId: 'hole_0',     // x = -16mm
          angleOffset: (37.5 * Math.PI) / 180,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
    };

    const solved = solveSceneGraph(parts, PARTS_CATALOG);
    const baseHole0 = solved.base.connectors.hole_0.worldPosition;
    const armHole0 = solved.arm.connectors.hole_0.worldPosition;

    expect(baseHole0[0]).toBeCloseTo(-24, 6);
    expect(armHole0[0]).toBeCloseTo(-24, 6);
    expect(armHole0[1]).toBeCloseTo(0, 6);
    expect(armHole0[2]).toBeCloseTo(8, 6);

    // hole_4 is 4 studs = 32mm away from hole_0 at 37.5 deg
    const armHole4 = solved.arm.connectors.hole_4.worldPosition;
    const rad = (37.5 * Math.PI) / 180;
    expect(armHole4[0]).toBeCloseTo(-24 + 32 * Math.cos(rad), 5);
    expect(armHole4[1]).toBeCloseTo(32 * Math.sin(rad), 5);
    expect(armHole4[2]).toBeCloseTo(8, 5);
  });

  it('resolves a 3-level chain (beam -> pin -> beam)', () => {
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_5L',
        color: '#4b5563',
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin1: {
        instanceId: 'pin1',
        partTypeId: 'pin_2L',
        color: '#1e293b',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_2', // center (0,0,0)
          myConnectorId: 'pin_a',      // z = -4mm
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      link: {
        instanceId: 'link',
        partTypeId: 'beam_3L',
        color: '#2563eb',
        parentConnection: {
          parentInstanceId: 'pin1',
          parentConnectorId: 'pin_b',  // z = +4mm -> world z = +8mm
          myConnectorId: 'hole_1',     // center (0,0,0)
          angleOffset: Math.PI / 2,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };

    const solved = solveSceneGraph(parts, PARTS_CATALOG);
    expect(solved.link.worldTransform.position[0]).toBeCloseTo(0, 6);
    expect(solved.link.worldTransform.position[1]).toBeCloseTo(0, 6);
    expect(solved.link.worldTransform.position[2]).toBeCloseTo(8, 6);

    // At +90 deg, hole_2 (local x = +8) moves to world y = +8
    const hole2 = solved.link.connectors.hole_2.worldPosition;
    expect(hole2[0]).toBeCloseTo(0, 6);
    expect(hole2[1]).toBeCloseTo(8, 6);
    expect(hole2[2]).toBeCloseTo(8, 6);
  });
});

describe('solveTwoLinkMate', () => {
  function createLinkage(
    baseHolesGap: number,
    link1Id: string,
    link2Id: string,
    angle1 = 0.4,
    angle2 = 2.1,
  ): Record<string, PlacedPart> {
    const tipConn1 =
      link1Id === 'beam_3L' ? 'hole_2' : link1Id === 'beam_5L' ? 'hole_4' : 'hole_6';
    return {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_9L',
        color: '#4b5563',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin_base_1: {
        instanceId: 'pin_base_1',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_0',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      link1: {
        instanceId: 'link1',
        partTypeId: link1Id,
        color: '#dc2626',
        parentConnection: {
          parentInstanceId: 'pin_base_1',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: angle1,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin1: {
        instanceId: 'pin1',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'link1',
          parentConnectorId: tipConn1,
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_base_2: {
        instanceId: 'pin_base_2',
        partTypeId: 'pin_3L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: `hole_${baseHolesGap}`,
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      link2: {
        instanceId: 'link2',
        partTypeId: link2Id,
        color: '#2563eb',
        parentConnection: {
          parentInstanceId: 'pin_base_2',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: angle2,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };
  }

  it('solves exact 3-4-5 right triangle with < 1e-5 mm error', () => {
    // base gap = 5 studs (40mm), link1 = 5L (hole_0..hole_4 = 32mm = 4 studs), link2 = 5L (hole_0..hole_3 = 24mm = 3 studs)
    const parts = createLinkage(5, 'beam_5L', 'beam_5L');
    const result = solveTwoLinkMate(
      parts,
      PARTS_CATALOG,
      { instanceId: 'pin1', connectorId: 'pin_b' }, // 4 studs = 32mm
      { instanceId: 'link2', connectorId: 'hole_3' }, // 3 studs = 24mm
      0,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.residualErrorMm).toBeLessThan(1e-5);
    expect(result.hasAlternateSolution).toBe(true);
  });

  it('solves non-integer irrational diagonal triangle for both solutionIndex 0 and 1', () => {
    // base = 6 studs (48mm), link1 = 4 studs (32mm, beam_5L hole_4), link2 = 5 studs (40mm, beam_7L hole_5)
    const parts = createLinkage(6, 'beam_5L', 'beam_7L');

    for (const solutionIndex of [0, 1] as const) {
      const result = solveTwoLinkMate(
        parts,
        PARTS_CATALOG,
        { instanceId: 'pin1', connectorId: 'pin_b' },
        { instanceId: 'link2', connectorId: 'hole_5' },
        solutionIndex,
      );

      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.residualErrorMm).toBeLessThan(1e-5);

      const updated: Record<string, PlacedPart> = { ...parts };
      for (const u of result.updates) {
        updated[u.instanceId] = {
          ...updated[u.instanceId],
          parentConnection: {
            ...updated[u.instanceId].parentConnection!,
            angleOffset: u.angleOffset,
          },
        };
      }
      const solved = solveSceneGraph(updated, PARTS_CATALOG);
      const pos1 = solved.pin1.connectors.pin_b.worldPosition;
      const pos2 = solved.link2.connectors.hole_5.worldPosition;
      const inPlaneDist = Math.hypot(pos1[0] - pos2[0], pos1[1] - pos2[1]);
      expect(inPlaneDist).toBeLessThan(1e-5);

      // Verify solution 0 sits above (y > 0) and solution 1 sits below (y < 0)
      if (solutionIndex === 0) {
        expect(pos1[1]).toBeGreaterThan(0);
      } else {
        expect(pos1[1]).toBeLessThan(0);
      }
    }
  });

  it('returns unreachable error with beam length suggestions when links cannot reach', () => {
    // base = 8 studs (64mm), link1 = 2 studs (16mm), link2 = 2 studs (16mm) -> max 32mm < 64mm
    const parts = createLinkage(8, 'beam_3L', 'beam_3L', Math.PI / 2, Math.PI / 2);
    const result = solveTwoLinkMate(
      parts,
      PARTS_CATALOG,
      { instanceId: 'pin1', connectorId: 'pin_b' },
      { instanceId: 'link2', connectorId: 'hole_2' },
      0,
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.measurement?.distanceMm).toBeCloseTo(64, 5);
    expect(result.measurement?.suggestedBeamLengths).toContain(9);
  });
});

describe('solveMotionFrame', () => {
  it('solves 4-bar crank-rocker across full 360 degree rotation with < 1e-5 mm error', () => {
    const parts: Record<string, PlacedPart> = {
      base_frame: {
        instanceId: 'base_frame',
        partTypeId: 'beam_11L',
        color: '#6C6E68',
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin_crank: {
        instanceId: 'pin_crank',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base_frame',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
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
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 60, direction: 1 },
      },
      pin_coupler: {
        instanceId: 'pin_coupler',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'crank',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      coupler: {
        instanceId: 'coupler',
        partTypeId: 'beam_7L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'pin_coupler',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [
          {
            kind: 'revolute_mate',
            myConnectorId: 'hole_6',
            targetInstanceId: 'rocker',
            targetConnectorId: 'hole_4',
            solutionIndex: 0,
          },
        ],
      },
      pin_rocker: {
        instanceId: 'pin_rocker',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base_frame',
          parentConnectorId: 'hole_8',
          myConnectorId: 'pin_a',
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
          angleOffset: Math.PI / 2,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
    };

    for (let step = 0; step < 12; step++) {
      const t = step / 12; // 1 rev at 60 RPM = 1.0 sec
      const frame = solveMotionFrame(parts, PARTS_CATALOG, t);
      expect(frame.warnings).toEqual([]);
      const pCoupler = frame.solvedScene.coupler.connectors.hole_6.worldPosition;
      const pRocker = frame.solvedScene.rocker.connectors.hole_4.worldPosition;
      const inPlaneErr = Math.hypot(pCoupler[0] - pRocker[0], pCoupler[1] - pRocker[1]);
      expect(inPlaneErr).toBeLessThan(1e-5);
    }
  });

  it('solves slider-crank piston mechanism across 360 degrees with exact stroke 2*r', () => {
    const parts: Record<string, PlacedPart> = {
      base_rail: {
        instanceId: 'base_rail',
        partTypeId: 'slider_rail_11L',
        color: '#6C6E68',
        parentConnection: null,
        secondaryConstraints: [],
      },
      crank_arm: {
        instanceId: 'crank_arm',
        partTypeId: 'beam_3L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'base_rail',
          parentConnectorId: 'hole_left',
          myConnectorId: 'hole_0',
          angleOffset: 0,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 60, direction: 1 },
      },
      conrod: {
        instanceId: 'conrod',
        partTypeId: 'beam_7L',
        color: '#F2CD37',
        parentConnection: {
          parentInstanceId: 'crank_arm',
          parentConnectorId: 'hole_2',
          myConnectorId: 'hole_0',
          angleOffset: 0,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [
          {
            kind: 'slider_mate',
            myConnectorId: 'hole_6',
            targetInstanceId: 'piston',
            targetConnectorId: 'pin_hole',
            solutionIndex: 0,
          },
        ],
      },
      piston: {
        instanceId: 'piston',
        partTypeId: 'piston_block',
        color: '#FE8A18',
        parentConnection: {
          parentInstanceId: 'base_rail',
          parentConnectorId: 'rail_track',
          myConnectorId: 'carriage',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };

    const slides: number[] = [];
    for (let step = 0; step < 12; step++) {
      const t = step / 12;
      const frame = solveMotionFrame(parts, PARTS_CATALOG, t);
      expect(frame.warnings).toEqual([]);
      const pRod = frame.solvedScene.conrod.connectors.hole_6.worldPosition;
      const pPiston = frame.solvedScene.piston.connectors.pin_hole.worldPosition;
      const inPlaneErr = Math.hypot(pRod[0] - pPiston[0], pRod[1] - pPiston[1]);
      expect(inPlaneErr).toBeLessThan(1e-5);
      slides.push(frame.activeSlidesMm.piston);
    }

    const stroke = Math.max(...slides) - Math.min(...slides);
    // Crank radius = 2 studs = 16mm -> full stroke = 32mm
    expect(stroke).toBeCloseTo(32, 4);
  });

  it('propagates gear mesh ratio (8T -> 24T yields -1/3 output angle)', () => {
    const parts: Record<string, PlacedPart> = {
      frame: {
        instanceId: 'frame',
        partTypeId: 'beam_7L',
        color: '#6C6E68',
        parentConnection: null,
        secondaryConstraints: [],
      },
      gear_in: {
        instanceId: 'gear_in',
        partTypeId: 'gear_8T',
        color: '#A0A5A9',
        parentConnection: {
          parentInstanceId: 'frame',
          parentConnectorId: 'hole_1',
          myConnectorId: 'center',
          angleOffset: 0,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 60, direction: 1 },
      },
      gear_out: {
        instanceId: 'gear_out',
        partTypeId: 'gear_24T',
        color: '#F2CD37',
        parentConnection: {
          parentInstanceId: 'frame',
          parentConnectorId: 'hole_3', // 2 studs = 16mm = 4mm + 12mm
          myConnectorId: 'center',
          angleOffset: 0,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
    };

    // At 60 RPM, t = 0.25s => +90 deg (+PI/2 rad) on gear_in => -30 deg (-PI/6 rad) on gear_out
    const frame = solveMotionFrame(parts, PARTS_CATALOG, 0.25);
    expect(frame.activeAnglesRad.gear_in).toBeCloseTo(Math.PI / 2, 6);
    expect(frame.activeAnglesRad.gear_out).toBeCloseTo(-Math.PI / 6, 6);
  });
});

describe('detectInterferences (BVH)', () => {
  it('reports 0 interferences across 360 degree rotation for clean crank-rocker assembly', () => {
    const parts: Record<string, PlacedPart> = {
      base_frame: {
        instanceId: 'base_frame',
        partTypeId: 'beam_11L',
        color: '#6C6E68',
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin_crank: {
        instanceId: 'pin_crank',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base_frame',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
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
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 60, direction: 1 },
      },
      pin_coupler: {
        instanceId: 'pin_coupler',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'crank',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      coupler: {
        instanceId: 'coupler',
        partTypeId: 'beam_7L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'pin_coupler',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [
          {
            kind: 'revolute_mate',
            myConnectorId: 'hole_6',
            targetInstanceId: 'rocker',
            targetConnectorId: 'hole_4',
            solutionIndex: 0,
          },
        ],
      },
      pin_rocker: {
        instanceId: 'pin_rocker',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base_frame',
          parentConnectorId: 'hole_8',
          myConnectorId: 'pin_a',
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
          angleOffset: Math.PI / 2,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_joint_end: {
        instanceId: 'pin_joint_end',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'rocker',
          parentConnectorId: 'hole_4',
          myConnectorId: 'pin_a',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };

    for (let step = 0; step < 8; step++) {
      const frame = solveMotionFrame(parts, PARTS_CATALOG, step / 8);
      const collisions = detectInterferences(parts, frame.solvedScene, PARTS_CATALOG);
      expect(collisions).toEqual([]);
    }
  });

  it('detects collision when two independent beams intersect in the same Z plane', () => {
    const parts: Record<string, PlacedPart> = {
      beam_a: {
        instanceId: 'beam_a',
        partTypeId: 'beam_7L',
        color: '#6C6E68',
        parentConnection: null,
        secondaryConstraints: [],
      },
      beam_b: {
        instanceId: 'beam_b',
        partTypeId: 'beam_7L',
        color: '#C91A09',
        rootTransform: {
          position: [0, 0, 0],
          quaternion: [0, 0, Math.sin(Math.PI / 4), Math.cos(Math.PI / 4)],
        },
        parentConnection: null,
        secondaryConstraints: [],
      },
    };

    const solved = solveSceneGraph(parts, PARTS_CATALOG);
    const collisions = detectInterferences(parts, solved, PARTS_CATALOG);
    expect(collisions.length).toBe(1);
    expect(collisions[0]).toEqual({ instanceIdA: 'beam_a', instanceIdB: 'beam_b' });
  });

  it('reports 0 interferences across 360 degrees for all store motion presets', () => {
    for (const presetId of ['crank_rocker', 'slider_crank', 'gear_crank'] as const) {
      useCadStore.getState().loadPreset(presetId);
      const parts = useCadStore.getState().parts;
      for (let step = 0; step < 8; step++) {
        const frame = solveMotionFrame(parts, PARTS_CATALOG, step * 0.25);
        expect(frame.warnings).toEqual([]);
        const collisions = detectInterferences(parts, frame.solvedScene, PARTS_CATALOG);
        expect(collisions).toEqual([]);
      }
    }
  });

  it('solves multi-joint dual closed-loop assembly (4-bar + secondary slider-crank) simultaneously', () => {
    // Base frame (beam_11L) drives:
    // Loop 1: crank (hole_2, r=16mm) -> coupler_a (7L) -> rocker (hole_8, 5L)
    // Loop 2: rocker (hole_2, r=16mm) -> conrod_b (7L) -> piston_b on slider_rail_11L
    const parts: Record<string, PlacedPart> = {
      base_frame: {
        instanceId: 'base_frame',
        partTypeId: 'beam_11L',
        color: '#6C6E68',
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin_crank: {
        instanceId: 'pin_crank',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base_frame',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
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
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 60, direction: 1 },
      },
      pin_coupler: {
        instanceId: 'pin_coupler',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'crank',
          parentConnectorId: 'hole_2',
          myConnectorId: 'pin_a',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      coupler: {
        instanceId: 'coupler',
        partTypeId: 'beam_7L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'pin_coupler',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [
          {
            kind: 'revolute_mate',
            myConnectorId: 'hole_6',
            targetInstanceId: 'rocker',
            targetConnectorId: 'hole_4',
            solutionIndex: 0,
          },
        ],
      },
      pin_rocker: {
        instanceId: 'pin_rocker',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base_frame',
          parentConnectorId: 'hole_8',
          myConnectorId: 'pin_a',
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
          angleOffset: Math.PI / 2,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      // Second closed loop attached to base_frame.hole_0 and crank.hole_1 (r=8mm)
      rail_b: {
        instanceId: 'rail_b',
        partTypeId: 'slider_rail_11L',
        color: '#6C6E68',
        parentConnection: {
          parentInstanceId: 'base_frame',
          parentConnectorId: 'hole_2',
          myConnectorId: 'hole_left',
          angleOffset: 0,
          slideOffset: -STUD_PITCH,
        },
        secondaryConstraints: [],
      },
      piston_b: {
        instanceId: 'piston_b',
        partTypeId: 'piston_block',
        color: '#FE8A18',
        parentConnection: {
          parentInstanceId: 'rail_b',
          parentConnectorId: 'rail_track',
          myConnectorId: 'carriage',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      conrod_b: {
        instanceId: 'conrod_b',
        partTypeId: 'beam_5L',
        color: '#237841',
        parentConnection: {
          parentInstanceId: 'crank',
          parentConnectorId: 'hole_1',
          myConnectorId: 'hole_0',
          angleOffset: 0,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [
          {
            kind: 'slider_mate',
            myConnectorId: 'hole_4',
            targetInstanceId: 'piston_b',
            targetConnectorId: 'pin_hole',
            solutionIndex: 0,
          },
        ],
      },
    };

    for (let step = 0; step < 8; step++) {
      const frame = solveMotionFrame(parts, PARTS_CATALOG, step / 8);
      expect(frame.warnings).toEqual([]);

      const p1a = frame.solvedScene.coupler.connectors.hole_6.worldPosition;
      const p1b = frame.solvedScene.rocker.connectors.hole_4.worldPosition;
      expect(Math.hypot(p1a[0] - p1b[0], p1a[1] - p1b[1])).toBeLessThan(1e-5);

      const p2a = frame.solvedScene.conrod_b.connectors.hole_4.worldPosition;
      const p2b = frame.solvedScene.piston_b.connectors.pin_hole.worldPosition;
      expect(Math.hypot(p2a[0] - p2b[0], p2a[1] - p2b[1])).toBeLessThan(1e-5);
    }
  });
});

describe('PARTS_LIST & procedural geometry integrity', () => {
  it('generates valid non-NaN 3D geometries, BVH boundsTrees, and unit connectors for all >= 340 genuine parts', () => {
    expect(PARTS_LIST.length).toBeGreaterThanOrEqual(340);

    for (const part of PARTS_LIST) {
      expect(part.connectors.length).toBeGreaterThanOrEqual(1);
      for (const conn of part.connectors) {
        const dirLen = Math.hypot(...conn.localDirection);
        expect(dirLen).toBeCloseTo(1, 5);
      }

      const geom = getPartGeometry(part.id);
      const posAttr = geom.getAttribute('position');
      expect(posAttr.count).toBeGreaterThan(0);
      const arr = posAttr.array as ArrayLike<number>;
      let allFinite = true;
      for (let i = 0; i < arr.length; i++) {
        if (!Number.isFinite(arr[i])) {
          allFinite = false;
          break;
        }
      }
      expect(allFinite).toBe(true);

      const colGeom = getPartCollisionGeometry(part.id);
      expect(colGeom.boundsTree).toBeDefined();
    }
  }, 30000);
});

describe('Sub-assembly re-rooting, multi-part Joint, and collision-free auto-placement', () => {
  it('rerootSubtreeAt preserves exact world transforms across a flipped 3-part chain', () => {
    const parts: Record<string, PlacedPart> = {
      rootA: {
        instanceId: 'rootA',
        partTypeId: 'beam_7L',
        color: '#6C6E68',
        rootTransform: { position: [12, -8, 4], quaternion: [0, 0, Math.sin(0.25), Math.cos(0.25)] },
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin1: {
        instanceId: 'pin1',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'rootA',
          parentConnectorId: 'hole_5',
          myConnectorId: 'pin_a',
          angleOffset: 0.3,
          slideOffset: 0,
          flipped: true,
        },
        secondaryConstraints: [],
      },
      armB: {
        instanceId: 'armB',
        partTypeId: 'beam_5L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'pin1',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_1',
          angleOffset: -0.7,
          slideOffset: 8,
          flipped: false,
        },
        secondaryConstraints: [],
      },
    };

    const before = solveSceneGraph(parts, PARTS_CATALOG);
    const rerooted = rerootSubtreeAt(parts, PARTS_CATALOG, 'armB');
    expect(getRootInstanceId(rerooted, 'rootA')).toBe('armB');
    const after = solveSceneGraph(rerooted, PARTS_CATALOG);

    for (const id of ['rootA', 'pin1', 'armB']) {
      const p0 = before[id].worldTransform.position;
      const p1 = after[id].worldTransform.position;
      expect(Math.hypot(p0[0] - p1[0], p0[1] - p1[1], p0[2] - p1[2])).toBeLessThan(1e-5);
    }
  });

  it('joining a part from a separate sub-assembly moves the entire sub-assembly intact', () => {
    useCadStore.getState().clearScene();
    const store = useCadStore.getState();
    store.addRootPart('beam_7L', '#6C6E68', [0, 0, 0]);
    const baseId = useCadStore.getState().selectedInstanceId!;

    // Build second independent sub-assembly at [80, 40, 0]
    store.addRootPart('beam_5L', '#0055BF', [80, 40, 0]);
    const subRootId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(subRootId, 'hole_4', 'beam_3L', '#F2CD37', {
      myConnectorId: 'hole_0',
      slideOffset: 8,
    });
    const subChildId = useCadStore.getState().selectedInstanceId!;

    // Attach a pin to baseId.hole_0 so Joint connects opposite-gender hole <-> pin
    store.attachPartToConnector(baseId, 'hole_0', 'pin_2L', '#1B2A34', {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
    });
    const basePinId = useCadStore.getState().selectedInstanceId!;

    // Join subChildId (hole_2) onto basePinId (pin_b)
    useCadStore.getState().openJointTool();
    useCadStore.getState().selectConnectorForJoint({ instanceId: subChildId, connectorId: 'hole_2' });
    useCadStore.getState().selectConnectorForJoint({ instanceId: basePinId, connectorId: 'pin_b' });
    useCadStore.getState().commitJoint();

    const finalParts = useCadStore.getState().parts;
    // subRootId must still be connected to subChildId and moved into place near baseId
    expect(getRootInstanceId(finalParts, subRootId)).toBe(baseId);
    const solved = solveSceneGraph(finalParts, PARTS_CATALOG);
    const childPos = solved[subChildId].worldTransform.position;
    expect(Math.hypot(childPos[0], childPos[1])).toBeLessThan(40);
  });

  it('findCollisionFreeConnectorOffset avoids overlapping an existing beam at +8mm', () => {
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_7L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin_occ: {
        instanceId: 'pin_occ',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_0',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      occupier: {
        instanceId: 'occupier',
        partTypeId: 'beam_7L',
        color: '#C91A09',
        parentConnection: {
          parentInstanceId: 'pin_occ',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      axle_mount: {
        instanceId: 'axle_mount',
        partTypeId: 'axle_5L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_2',
          myConnectorId: 'axle_2',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };

    // axle_mount.axle_3 sits at z=+8mm right in the occupier beam plane; solver must slide away to avoid collision
    const res = findCollisionFreeConnectorOffset(
      parts,
      PARTS_CATALOG,
      'beam_5L',
      '#0055BF',
      'axle_mount',
      'axle_3',
      'hole_0',
      0,
      0,
      false,
    );

    expect(res.hasCollision).toBe(false);
    expect(Math.abs(res.slideOffset)).toBe(STUD_PITCH);
  });
});
