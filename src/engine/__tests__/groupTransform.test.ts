import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import { PARTS_CATALOG } from '../../catalog/partsCatalog';
import { useCadStore } from '../../store/useCadStore';
import type { PlacedPart } from '../../types/cad';
import {
  buildAssemblyGraph,
  getConnectedGroup,
  snapGroupToConnector,
} from '../groupTransform';
import {
  buildJointOriginMatrix,
  computeAssembly,
} from '../kinematicsSolver';

function makeThreePartSubAssembly(prefix: string, rootPos: [number, number, number], angleRad = 0): Record<string, PlacedPart> {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), angleRad);
  return {
    [`${prefix}_beamA`]: {
      instanceId: `${prefix}_beamA`,
      partTypeId: 'beam_5L',
      color: '#B40000',
      grounded: false,
      rootTransform: {
        position: rootPos,
        quaternion: [q.x, q.y, q.z, q.w],
      },
      parentConnection: null,
      secondaryConstraints: [],
    },
    [`${prefix}_pin1`]: {
      instanceId: `${prefix}_pin1`,
      partTypeId: 'pin_2L',
      color: '#1B2A34',
      parentConnection: {
        parentInstanceId: `${prefix}_beamA`,
        parentConnectorId: 'hole_4',
        myConnectorId: 'pin_a',
        jointType: 'rigid',
        angleOffset: 0,
        slideOffset: 0,
      },
      secondaryConstraints: [],
    },
    [`${prefix}_beamB`]: {
      instanceId: `${prefix}_beamB`,
      partTypeId: 'beam_5L',
      color: '#F2CD37',
      parentConnection: {
        parentInstanceId: `${prefix}_pin1`,
        parentConnectorId: 'pin_b',
        myConnectorId: 'hole_0',
        jointType: 'revolute',
        angleOffset: Math.PI / 3,
        slideOffset: 0,
      },
      secondaryConstraints: [],
    },
  };
}

function relativeMatrixError(
  aBefore: THREE.Matrix4,
  bBefore: THREE.Matrix4,
  aAfter: THREE.Matrix4,
  bAfter: THREE.Matrix4,
): number {
  const relBefore = aBefore.clone().invert().multiply(bBefore);
  const relAfter = aAfter.clone().invert().multiply(bAfter);
  let maxDiff = 0;
  for (let i = 0; i < 16; i++) {
    maxDiff = Math.max(maxDiff, Math.abs(relBefore.elements[i] - relAfter.elements[i]));
  }
  return maxDiff;
}

describe('groupTransform (BFS connected groups & rigid Matrix4 premultiply)', () => {
  beforeEach(() => {
    useCadStore.getState().clearScene();
  });

  it('extracts connected components via BFS for both rigidOnly=false and rigidOnly=true', () => {
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_9L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin_fixed: {
        instanceId: 'pin_fixed',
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
      arm_rot: {
        instanceId: 'arm_rot',
        partTypeId: 'beam_5L',
        color: '#B40000',
        parentConnection: {
          parentInstanceId: 'pin_fixed',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [
          {
            kind: 'revolute_mate',
            myConnectorId: 'hole_4',
            targetInstanceId: 'link_extra',
            targetConnectorId: 'hole_0',
            solutionIndex: 0,
          },
        ],
      },
      link_extra: {
        instanceId: 'link_extra',
        partTypeId: 'beam_3L',
        color: '#0055BF',
        rootTransform: { position: [40, 20, 0], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
      ...makeThreePartSubAssembly('sub', [80, 60, 0]),
    };

    const { partNodes, joints } = buildAssemblyGraph(parts, PARTS_CATALOG);

    // rigidOnly = false follows parentConnection + secondaryConstraints
    const baseGroup = getConnectedGroup('arm_rot', partNodes, joints, false);
    expect(Array.from(baseGroup).sort()).toEqual([
      'arm_rot',
      'base',
      'link_extra',
      'pin_fixed',
    ]);

    const subGroup = getConnectedGroup('sub_beamB', partNodes, joints, false);
    expect(Array.from(subGroup).sort()).toEqual([
      'sub_beamA',
      'sub_beamB',
      'sub_pin1',
    ]);

    // rigidOnly = true stops at revolute joint & secondaryConstraint, following only rigid edges
    const rigidFromBase = getConnectedGroup('base', partNodes, joints, true);
    expect(Array.from(rigidFromBase).sort()).toEqual(['base', 'pin_fixed']);

    const rigidFromSubA = getConnectedGroup('sub_beamA', partNodes, joints, true);
    expect(Array.from(rigidFromSubA).sort()).toEqual(['sub_beamA', 'sub_pin1']);

    const rigidFromSubB = getConnectedGroup('sub_beamB', partNodes, joints, true);
    expect(Array.from(rigidFromSubB)).toEqual(['sub_beamB']);
  });

  it('snapGroupToConnector aligns connector cleanly, flips Z by default, and preserves all relative transforms', () => {
    const parts: Record<string, PlacedPart> = {
      grounded_base: {
        instanceId: 'grounded_base',
        partTypeId: 'beam_9L',
        color: '#6C6E68',
        grounded: true,
        rootTransform: { position: [-10, 5, 0], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
      ...makeThreePartSubAssembly('sub', [70, 50, 16], 0.45),
    };

    const { partNodes, joints, solvedScene } = buildAssemblyGraph(parts, PARTS_CATALOG);
    const movingGroup = getConnectedGroup('sub_beamB', partNodes, joints, false);

    const beforeA = partNodes.get('sub_beamA')!.worldMatrix.clone();
    const beforePin = partNodes.get('sub_pin1')!.worldMatrix.clone();
    const beforeB = partNodes.get('sub_beamB')!.worldMatrix.clone();

    const connAWorld = solvedScene.grounded_base.connectors.hole_8.worldMatrix.clone();
    const connBWorld = solvedScene.sub_beamB.connectors.hole_4.worldMatrix.clone();

    // Default flipZ=true + rollAngleRad
    const roll = Math.PI / 6;
    const delta = snapGroupToConnector(connAWorld, connBWorld, movingGroup, partNodes, roll);
    expect(delta).not.toBeNull();

    // Check internal relative transforms of all 3 moving parts stayed invariant (< 1e-5)
    const afterA = partNodes.get('sub_beamA')!.worldMatrix;
    const afterPin = partNodes.get('sub_pin1')!.worldMatrix;
    const afterB = partNodes.get('sub_beamB')!.worldMatrix;
    expect(relativeMatrixError(beforeA, beforePin, afterA, afterPin)).toBeLessThan(1e-5);
    expect(relativeMatrixError(beforeA, beforeB, afterA, afterB)).toBeLessThan(1e-5);
    expect(relativeMatrixError(beforePin, beforeB, afterPin, afterB)).toBeLessThan(1e-5);

    // Check connector B world pose now coincides with connector A with Z flipped 180 deg
    const hole4Def = PARTS_CATALOG.beam_5L.connectors.find((c) => c.id === 'hole_4')!;
    const newConnBWorld = afterB.clone().multiply(buildJointOriginMatrix(hole4Def));
    const posA = new THREE.Vector3().setFromMatrixPosition(connAWorld);
    const posB = new THREE.Vector3().setFromMatrixPosition(newConnBWorld);
    expect(posA.distanceTo(posB)).toBeLessThan(1e-5);

    const zA = new THREE.Vector3(
      connAWorld.elements[8],
      connAWorld.elements[9],
      connAWorld.elements[10],
    ).normalize();
    const zB = new THREE.Vector3(
      newConnBWorld.elements[8],
      newConnBWorld.elements[9],
      newConnBWorld.elements[10],
    ).normalize();
    expect(zA.dot(zB)).toBeCloseTo(-1, 5);

    // Guard check: grounded group refuses to move rigidly
    const groundedGroup = getConnectedGroup('grounded_base', partNodes, joints, false);
    const beforeGrounded = partNodes.get('grounded_base')!.worldMatrix.clone();
    const blockedDelta = snapGroupToConnector(connBWorld, connAWorld, groundedGroup, partNodes, 0);
    expect(blockedDelta).toBeNull();
    expect(
      relativeMatrixError(
        beforeGrounded,
        beforeGrounded,
        partNodes.get('grounded_base')!.worldMatrix,
        partNodes.get('grounded_base')!.worldMatrix,
      ),
    ).toBe(0);
  });

  it('useCadStore routes Case A (separate groups -> rigid ΔM) vs Case B (same group -> IK) and preserves parent+child intact', () => {
    const parts: Record<string, PlacedPart> = {
      grounded_base: {
        instanceId: 'grounded_base',
        partTypeId: 'beam_9L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin_base: {
        instanceId: 'pin_base',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'grounded_base',
          parentConnectorId: 'hole_8',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_left: {
        instanceId: 'pin_left',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'grounded_base',
          parentConnectorId: 'hole_0',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      ...makeThreePartSubAssembly('sub', [60, 40, 0], 0.6),
    };

    const computed = computeAssembly(parts, PARTS_CATALOG);
    const beforeFK = computed.solvedScene;
    const beforeA = beforeFK.sub_beamA.worldMatrix.clone();
    const beforePin = beforeFK.sub_pin1.worldMatrix.clone();
    const beforeB = beforeFK.sub_beamB.worldMatrix.clone();

    useCadStore.setState({
      parts,
      toolMode: 'joint',
      computedAssembly: computed,
    });

    // Select child part's connector (sub_beamB.hole_4) and connect to pin_base.pin_b -> Case A
    useCadStore.getState().selectConnectorForJoint({
      instanceId: 'sub_beamB',
      connectorId: 'hole_4',
    });
    useCadStore.getState().selectConnectorForJoint({
      instanceId: 'pin_base',
      connectorId: 'pin_b',
    });

    const draftAfterSelect = useCadStore.getState().jointDraft;
    expect(draftAfterSelect.mode).toBe('replace');

    useCadStore.getState().commitJoint();

    const afterState = useCadStore.getState();
    const afterSolved = afterState.computedAssembly.solvedScene;

    // Connectors should coincide with pin_base.pin_b
    const expectedPos = new THREE.Vector3(
      ...afterSolved.pin_base.connectors.pin_b.worldPosition,
    );
    const actualBConnPos = new THREE.Vector3(
      ...afterSolved.sub_beamB.connectors.hole_4.worldPosition,
    );
    expect(actualBConnPos.distanceTo(expectedPos)).toBeLessThan(1e-4);

    // Entire sub-assembly (sub_beamA, sub_pin1, sub_beamB) moved rigidly preserving internal relative matrices!
    expect(
      relativeMatrixError(
        beforeA,
        beforePin,
        afterSolved.sub_beamA.worldMatrix,
        afterSolved.sub_pin1.worldMatrix,
      ),
    ).toBeLessThan(1e-4);
    expect(
      relativeMatrixError(
        beforeA,
        beforeB,
        afterSolved.sub_beamA.worldMatrix,
        afterSolved.sub_beamB.worldMatrix,
      ),
    ).toBeLessThan(1e-4);

    // Now grounded_base and sub_beamA are in the SAME connected group -> next joint triggers Case B ('add' / IK)
    useCadStore.getState().openJointTool();
    useCadStore.getState().selectConnectorForJoint({
      instanceId: 'sub_beamA',
      connectorId: 'hole_0',
    });
    useCadStore.getState().selectConnectorForJoint({
      instanceId: 'pin_left',
      connectorId: 'pin_b',
    });
    expect(useCadStore.getState().jointDraft.mode).toBe('add');
  });

  it('useCadStore moves smaller ungrounded group in Case A when neither group is grounded', () => {
    const parts: Record<string, PlacedPart> = {
      // Root anchor elsewhere so grounded invariant holds
      anchor: {
        instanceId: 'anchor',
        partTypeId: 'beam_3L',
        color: '#6C6E68',
        grounded: true,
        rootTransform: { position: [-100, 0, 0], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
      // Larger ungrounded group (3 parts)
      ...makeThreePartSubAssembly('big', [0, 0, 0], 0),
      // Smaller ungrounded group (2 parts)
      small_beam: {
        instanceId: 'small_beam',
        partTypeId: 'beam_5L',
        color: '#0055BF',
        grounded: false,
        rootTransform: { position: [80, 40, 0], quaternion: [0, 0, 0, 1] },
        parentConnection: null,
        secondaryConstraints: [],
      },
      small_pin: {
        instanceId: 'small_pin',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'small_beam',
          parentConnectorId: 'hole_0',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };

    const computed = computeAssembly(parts, PARTS_CATALOG);
    const fk = computed.solvedScene;
    const bigPosBefore = new THREE.Vector3(...fk.big_beamA.worldTransform.position);

    useCadStore.setState({
      parts,
      toolMode: 'joint',
      computedAssembly: computed,
    });

    // Even if user clicks big_beamA first and small_pin second, small group (size 2) moves to big (size 3)!
    useCadStore.getState().selectConnectorForJoint({
      instanceId: 'big_beamA',
      connectorId: 'hole_0',
    });
    useCadStore.getState().selectConnectorForJoint({
      instanceId: 'small_pin',
      connectorId: 'pin_b',
    });
    expect(useCadStore.getState().jointDraft.mode).toBe('replace');
    useCadStore.getState().commitJoint();

    const afterFK = useCadStore.getState().computedAssembly.solvedScene;
    const bigPosAfter = new THREE.Vector3(...afterFK.big_beamA.worldTransform.position);
    expect(bigPosBefore.distanceTo(bigPosAfter)).toBeLessThan(1e-4);
    expect(useCadStore.getState().parts.small_pin.parentConnection?.parentInstanceId).toBe(
      'big_beamA',
    );
  });

  it('startGroupDrag / updateGroupDrag / endGroupDrag rigidly translates ungrounded group and snaps cleanly without tearing apart', () => {
    const parts: Record<string, PlacedPart> = {
      grounded_base: {
        instanceId: 'grounded_base',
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
          parentInstanceId: 'grounded_base',
          parentConnectorId: 'hole_0',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      ...makeThreePartSubAssembly('free', [30, 35, 0], 0.35),
    };

    const computed = computeAssembly(parts, PARTS_CATALOG);
    const beforeFK = computed.solvedScene;
    useCadStore.setState({
      parts,
      toolMode: 'select',
      interferenceEnabled: false,
      computedAssembly: computed,
    });

    // Grounded assembly part returns false for startGroupDrag (uses IK drag instead)
    expect(useCadStore.getState().startGroupDrag('base_pin')).toBe(false);

    // Grab child part free_beamB -> entire 3-part free group moves together!
    const started = useCadStore.getState().startGroupDrag('free_beamB');
    expect(started).toBe(true);

    // 1. Free translation (far from connectors)
    const delta = new THREE.Vector3(24, 18, 0);
    useCadStore.getState().updateGroupDrag([delta.x, delta.y, delta.z]);
    expect(useCadStore.getState().groupDrag?.snapTarget).toBeNull();
    useCadStore.getState().endGroupDrag();

    const afterTranslateFK = useCadStore.getState().computedAssembly.solvedScene;
    for (const id of ['free_beamA', 'free_pin1', 'free_beamB']) {
      const pBefore = new THREE.Vector3(...beforeFK[id].worldTransform.position);
      const pAfter = new THREE.Vector3(...afterTranslateFK[id].worldTransform.position);
      expect(pAfter.clone().sub(pBefore).distanceTo(delta)).toBeLessThan(1e-4);
    }

      // 2. Dragging close to base_pin_right.pin_b triggers rigid group snap & reroot
    const partsWithPin = useCadStore.getState().parts;
    useCadStore.setState({ parts: partsWithPin });
    const pinAttachParts = {
      ...partsWithPin,
      base_pin_right: {
        instanceId: 'base_pin_right',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'grounded_base',
          parentConnectorId: 'hole_8',
          myConnectorId: 'pin_a',
          jointType: 'rigid' as const,
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };
    const recomputedWithPin = computeAssembly(pinAttachParts, PARTS_CATALOG);
    useCadStore.setState({
      parts: pinAttachParts,
      computedAssembly: recomputedWithPin,
    });

    const snapBeforeFK = useCadStore.getState().computedAssembly.solvedScene;
    const beforeA = snapBeforeFK.free_beamA.worldMatrix.clone();
    const beforePin = snapBeforeFK.free_pin1.worldMatrix.clone();
    const beforeB = snapBeforeFK.free_beamB.worldMatrix.clone();

    const connBPos = new THREE.Vector3(...snapBeforeFK.free_beamB.connectors.hole_4.worldPosition);
    const targetPinRightPos = new THREE.Vector3(
      ...snapBeforeFK.base_pin_right.connectors.pin_b.worldPosition,
    );
    const snapDelta = targetPinRightPos.clone().sub(connBPos); // brings hole_4 onto pin_b (< 8 mm)

    expect(useCadStore.getState().startGroupDrag('free_beamB')).toBe(true);
    useCadStore.getState().updateGroupDrag([snapDelta.x, snapDelta.y, snapDelta.z]);
    expect(useCadStore.getState().groupDrag?.snapTarget).not.toBeNull();
    useCadStore.getState().endGroupDrag();

    const afterSnapFK = useCadStore.getState().computedAssembly.solvedScene;
    expect(
      relativeMatrixError(
        beforeA,
        beforePin,
        afterSnapFK.free_beamA.worldMatrix,
        afterSnapFK.free_pin1.worldMatrix,
      ),
    ).toBeLessThan(1e-4);
    expect(
      relativeMatrixError(
        beforeA,
        beforeB,
        afterSnapFK.free_beamA.worldMatrix,
        afterSnapFK.free_beamB.worldMatrix,
      ),
    ).toBeLessThan(1e-4);
    expect(useCadStore.getState().parts.free_beamB.parentConnection?.parentInstanceId).toBe(
      'base_pin_right',
    );
  });

  it('Studio move tool keeps ungrounded parent+children rigidly attached via rerootSubtreeAt', () => {
    const parts: Record<string, PlacedPart> = {
      grounded_base: {
        instanceId: 'grounded_base',
        partTypeId: 'beam_9L',
        color: '#6C6E68',
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      base_pin_right: {
        instanceId: 'base_pin_right',
        partTypeId: 'pin_2L',
        color: '#1B2A34',
        parentConnection: {
          parentInstanceId: 'grounded_base',
          parentConnectorId: 'hole_8',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      ...makeThreePartSubAssembly('sub', [50, 30, 0], 0.25),
    };

    const computed = computeAssembly(parts, PARTS_CATALOG);
    const beforeFK = computed.solvedScene;
    const beforeA = beforeFK.sub_beamA.worldMatrix.clone();
    const beforePin = beforeFK.sub_pin1.worldMatrix.clone();
    const beforeB = beforeFK.sub_beamB.worldMatrix.clone();

    useCadStore.setState({
      parts,
      toolMode: 'select',
      interferenceEnabled: false,
      computedAssembly: computed,
    });

    useCadStore.getState().startMovingPart('sub_beamB', 'click');
    useCadStore.getState().commitMoveToConnector('base_pin_right', 'pin_b', 'hole_4', {
      slideOffset: 0,
      flipped: false,
    });

    const afterFK = useCadStore.getState().computedAssembly.solvedScene;
    expect(
      relativeMatrixError(
        beforeA,
        beforePin,
        afterFK.sub_beamA.worldMatrix,
        afterFK.sub_pin1.worldMatrix,
      ),
    ).toBeLessThan(1e-4);
    expect(
      relativeMatrixError(
        beforeA,
        beforeB,
        afterFK.sub_beamA.worldMatrix,
        afterFK.sub_beamB.worldMatrix,
      ),
    ).toBeLessThan(1e-4);
    expect(useCadStore.getState().parts.sub_beamA.parentConnection?.parentInstanceId).toBe(
      'sub_pin1',
    );
  });
});
