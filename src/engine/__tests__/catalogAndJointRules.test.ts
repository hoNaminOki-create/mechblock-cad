import { beforeEach, describe, expect, it } from 'vitest';
import { PARTS_CATALOG, PARTS_LIST } from '../../catalog/partsCatalog';
import { areJointConnectorsCompatible } from '../../solver/mateSolver';
import { useCadStore } from '../../store/useCadStore';
import type { PartCategory } from '../../types/cad';

describe('Technic Catalog Expansion, L-Beam Axle Holes, Floor & Opposite-Gender Joint Rules', () => {
  beforeEach(() => {
    useCadStore.getState().clearScene();
  });

  it('registers >= 165 unique Technic parts covering all 8 categories including bricks', () => {
    expect(PARTS_LIST.length).toBeGreaterThanOrEqual(165);

    const seenIds = new Set<string>();
    const categories = new Set<PartCategory>();
    for (const p of PARTS_LIST) {
      expect(seenIds.has(p.id)).toBe(false);
      seenIds.add(p.id);
      categories.add(p.category);
    }

    const expectedCats: PartCategory[] = [
      'beam',
      'brick',
      'frame',
      'pin',
      'axle',
      'connector',
      'gear',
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

  it('defaults showFloor to true and toggles cleanly', () => {
    expect(useCadStore.getState().showFloor).toBe(true);
    useCadStore.getState().toggleShowFloor();
    expect(useCadStore.getState().showFloor).toBe(false);
    useCadStore.getState().toggleShowFloor();
    expect(useCadStore.getState().showFloor).toBe(true);
  });
});
