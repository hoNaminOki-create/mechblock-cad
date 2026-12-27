import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { beforeEach, describe, expect, it } from 'vitest';
import { getColorByCode, PARTS_CATALOG, STUD_PITCH } from '../../catalog/partsCatalog';
import { getPartGeometry } from '../../scene/partGeometries';
import { detectInterferences } from '../../solver/interferenceSolver';
import { areConnectorsCompatible } from '../../solver/mateSolver';
import { solveMotionFrame } from '../../solver/motionSolver';
import { solveSceneGraph } from '../../solver/sceneGraph';
import { useCadStore } from '../../store/useCadStore';
import type { PlacedPart } from '../../types/cad';
import {
  computeIdealGearCenterDistance,
  findMeshedGearPartners,
  findParallelGearMeshSnap,
} from '../gearMesh';
import {
  alignMeshingGearPhases,
  computeAssembly,
  normalizeAngle,
  solveMultiJoint,
} from '../kinematicsSolver';

const BLK = getColorByCode('BLK').hex;
const DBG = getColorByCode('DBG').hex;
const LBG = getColorByCode('LBG').hex;
const RED = getColorByCode('RED').hex;
const BLU = getColorByCode('BLU').hex;
const YEL = getColorByCode('YEL').hex;

function computeParallelPhaseError(
  parts: Record<string, PlacedPart>,
  gearAId: string,
  gearBId: string,
): number {
  const solved = solveSceneGraph(parts, PARTS_CATALOG);
  const defA = PARTS_CATALOG[parts[gearAId].partTypeId];
  const defB = PARTS_CATALOG[parts[gearBId].partTypeId];
  const connA = defA.connectors.find((c) => c.type === 'GEAR')!;
  const connB = defB.connectors.find((c) => c.type === 'GEAR')!;
  const scA = solved[gearAId].connectors[connA.id];
  const scB = solved[gearBId].connectors[connB.id];

  const posA = new THREE.Vector3(...scA.worldPosition);
  const posB = new THREE.Vector3(...scB.worldPosition);
  const axA = new THREE.Vector3(...scA.worldAxis).normalize();
  const axB = new THREE.Vector3(...scB.worldAxis).normalize();

  const u = posB.clone().sub(posA);
  u.addScaledVector(axA, -u.dot(axA)).normalize();
  const eA = scA.worldMatrix.elements;
  const xA = new THREE.Vector3(eA[0], eA[1], eA[2]).normalize();
  const yA = new THREE.Vector3(eA[4], eA[5], eA[6]).normalize();
  const eB = scB.worldMatrix.elements;
  const xB = new THREE.Vector3(eB[0], eB[1], eB[2]).normalize();
  const yB = new THREE.Vector3(eB[4], eB[5], eB[6]).normalize();

  const thetaA = Math.atan2(u.dot(yA), u.dot(xA));
  const negU = u.clone().negate();
  const thetaB = Math.atan2(negU.dot(yB), negU.dot(xB));
  const s = axA.dot(axB) >= 0 ? 1 : -1;
  return Math.abs(
    normalizeAngle(
      connA.gearParams!.teeth * thetaA + s * connB.gearParams!.teeth * thetaB - Math.PI,
    ),
  );
}

const visualBvhCache = new Map<string, { geom: THREE.BufferGeometry; bvh: MeshBVH }>();

function getVisualBvh(partTypeId: string): { geom: THREE.BufferGeometry; bvh: MeshBVH } {
  const cached = visualBvhCache.get(partTypeId);
  if (cached) return cached;
  const geom = getPartGeometry(partTypeId).clone();
  geom.computeBoundingBox();
  const bvh = new MeshBVH(geom);
  geom.boundsTree = bvh;
  const entry = { geom, bvh };
  visualBvhCache.set(partTypeId, entry);
  return entry;
}

function visualGeometriesIntersect(
  partTypeA: string,
  matA: THREE.Matrix4,
  partTypeB: string,
  matB: THREE.Matrix4,
): boolean {
  const a = getVisualBvh(partTypeA);
  const b = getVisualBvh(partTypeB);
  const invA = matA.clone().invert();
  const bToA = new THREE.Matrix4().multiplyMatrices(invA, matB);
  return a.bvh.intersectsGeometry(b.geom, bToA);
}

describe('Physics Collision Stop, Upstream Multi-Joint, Gear Meshing & Flush Pin Auto-Join', () => {
  beforeEach(() => {
    useCadStore.getState().clearScene();
    useCadStore.getState().setAutoPinJoinEnabled(true);
  });

  // 1. Contact / Collision Detection & Penetration Prevention
  it('detects direct parent-child beam overlap and stops group drag + inspector edits before collision', () => {
    // 1a. Direct parent-child beam overlap at slideOffset = 0 is detected
    const overlapParts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_7L',
        color: DBG,
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      child: {
        instanceId: 'child',
        partTypeId: 'beam_5L',
        color: RED,
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_2',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: Math.PI / 4,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };
    const overlapSolved = solveSceneGraph(overlapParts, PARTS_CATALOG);
    expect(detectInterferences(overlapParts, overlapSolved, PARTS_CATALOG)).toHaveLength(1);

    // 1b. Group drag stops before colliding with grounded obstacle
    const store = useCadStore.getState();
    store.addRootPart('beam_7L', DBG, [0, 0, 0]);
    const wallId = useCadStore.getState().selectedInstanceId!;
    store.addRootPart('beam_5L', RED, [4, 32, 0]);
    const moverId = useCadStore.getState().selectedInstanceId!;

    expect(useCadStore.getState().startGroupDrag(moverId)).toBe(true);
    // Drag straight down onto wall at Y = 0
    useCadStore.getState().updateGroupDrag([0, -32, 0]);
    expect(useCadStore.getState().groupDrag?.isBlockedByCollision).toBe(true);
    useCadStore.getState().endGroupDrag();

    const afterDrag = useCadStore.getState();
    const moverPos = afterDrag.computedAssembly.solvedScene[moverId].worldTransform.position;
    // Stopped above wall (Y > 0), zero interferences
    expect(moverPos[1]).toBeGreaterThan(4);
    expect(
      detectInterferences(
        afterDrag.parts,
        afterDrag.computedAssembly.solvedScene,
        PARTS_CATALOG,
      ),
    ).toHaveLength(0);
    void wallId;

    // 1c. updateParentConnection blocks rotating a beam into an obstacle beam
    store.clearScene();
    store.setAutoPinJoinEnabled(false);
    store.addRootPart('beam_7L', DBG, [0, 0, 0]);
    const base2 = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(base2, 'hole_0', 'pin_2L', BLK, {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
    });
    const pinWall = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(pinWall, 'pin_b', 'beam_5L', BLU, {
      myConnectorId: 'hole_0',
      jointType: 'rigid',
      angleOffset: Math.PI / 2,
      slideOffset: 0,
    });
    store.attachPartToConnector(base2, 'hole_4', 'pin_2L', BLK, {
      myConnectorId: 'pin_a',
      jointType: 'rigid',
    });
    const pinSwing = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(pinSwing, 'pin_b', 'beam_5L', RED, {
      myConnectorId: 'hole_0',
      jointType: 'revolute',
      angleOffset: Math.PI / 2,
      slideOffset: 0,
    });
    const swingingId = useCadStore.getState().selectedInstanceId!;

    // Rotate swinging arm toward angle = PI (directly into blue beam at x=0..0, y=0..32)
    useCadStore.getState().updateParentConnection(swingingId, { angleOffset: Math.PI });
    const afterRotate = useCadStore.getState();
    expect(afterRotate.parts[swingingId].parentConnection?.angleOffset).toBeCloseTo(
      Math.PI / 2,
      5,
    );
    expect(
      detectInterferences(
        afterRotate.parts,
        afterRotate.computedAssembly.solvedScene,
        PARTS_CATALOG,
      ),
    ).toHaveLength(0);
  });

  // 2. Solving Joints Requiring Movement of Upstream Ancestor Structures
  it('moves multi-hop upstream structures and handles non-root grounded parts when closing joints', () => {
    // 2a. 3-link serial chain where grandparent & parent point far away (-X / -Y)
    const parts: Record<string, PlacedPart> = {
      base: {
        instanceId: 'base',
        partTypeId: 'beam_11L',
        color: DBG,
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      pin_base_2: {
        instanceId: 'pin_base_2',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_2', // (-24, 0)
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_base_8: {
        instanceId: 'pin_base_8',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'base',
          parentConnectorId: 'hole_8', // (+24, 0) -> dist 48mm from hole_2
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      arm1: {
        instanceId: 'arm1',
        partTypeId: 'beam_5L',
        color: YEL,
        parentConnection: {
          parentInstanceId: 'pin_base_2',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: Math.PI, // points left (-56, 0)
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      arm2: {
        instanceId: 'arm2',
        partTypeId: 'beam_5L',
        color: RED,
        parentConnection: {
          parentInstanceId: 'arm1',
          parentConnectorId: 'hole_4',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0, // points further left (-88, 0)
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
      arm3: {
        instanceId: 'arm3',
        partTypeId: 'beam_3L',
        color: BLU,
        parentConnection: {
          parentInstanceId: 'arm2',
          parentConnectorId: 'hole_4',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: -STUD_PITCH,
        },
        secondaryConstraints: [],
      },
    };

    const res = solveMultiJoint(
      parts,
      PARTS_CATALOG,
      { instanceId: 'arm3', connectorId: 'hole_2' },
      { instanceId: 'pin_base_8', connectorId: 'pin_b' },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.residualErrorMm).toBeLessThan(1e-4);
    expect(res.moves.some((m) => m.instanceId === 'arm1')).toBe(true);

    // 2b. Non-root grounded part reroot: base (root, NOT grounded) -> mid (grounded!) -> tip
    const nonRootGrounded: Record<string, PlacedPart> = {
      free_top: {
        instanceId: 'free_top',
        partTypeId: 'beam_7L',
        color: YEL,
        grounded: false,
        parentConnection: null,
        secondaryConstraints: [],
      },
      anchored_mid: {
        instanceId: 'anchored_mid',
        partTypeId: 'beam_5L',
        color: DBG,
        grounded: true,
        parentConnection: {
          parentInstanceId: 'free_top',
          parentConnectorId: 'hole_0',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: Math.PI / 2,
          slideOffset: STUD_PITCH,
        },
        secondaryConstraints: [],
      },
      pin_mid_4: {
        instanceId: 'pin_mid_4',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'anchored_mid',
          parentConnectorId: 'hole_4',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      rocker_on_mid: {
        instanceId: 'rocker_on_mid',
        partTypeId: 'beam_5L',
        color: BLU,
        grounded: false,
        parentConnection: {
          parentInstanceId: 'pin_mid_4',
          parentConnectorId: 'pin_b',
          myConnectorId: 'hole_0',
          jointType: 'revolute',
          angleOffset: Math.PI / 2,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      pin_rocker_end: {
        instanceId: 'pin_rocker_end',
        partTypeId: 'pin_2L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'rocker_on_mid',
          parentConnectorId: 'hole_4',
          myConnectorId: 'pin_a',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
          flipped: true,
        },
        secondaryConstraints: [],
      },
    };

    const resNonRoot = solveMultiJoint(
      nonRootGrounded,
      PARTS_CATALOG,
      { instanceId: 'free_top', connectorId: 'hole_6' },
      { instanceId: 'pin_rocker_end', connectorId: 'pin_b' },
    );
    expect(resNonRoot.ok).toBe(true);
    if (!resNonRoot.ok) return;
    expect(resNonRoot.rerootAtId).toBe('anchored_mid');
    expect(resNonRoot.residualErrorMm).toBeLessThan(1e-4);

    // 2c. Reverse assembly: pin attached as child of beam defaults to revolute (not rigid)
    const store = useCadStore.getState();
    store.clearScene();
    store.setAutoPinJoinEnabled(false);
    store.addRootPart('beam_7L', DBG, [0, 0, 0]);
    const bId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(bId, 'hole_1', 'pin_2L', BLK, { myConnectorId: 'pin_a' });
    const pinId = useCadStore.getState().selectedInstanceId!;
    expect(useCadStore.getState().parts[pinId].parentConnection?.jointType).toBe('revolute');
  });

  // 3. Gear Meshing (Tooth-to-Valley Alignment, Manual Rotate, Drag IK, 90° Bevel & Worm)
  it('auto-aligns meshing spur gear phases, propagates manual & drag rotations, and drives 90° bevel & worm gears', () => {
    const store = useCadStore.getState();
    store.setAutoPinJoinEnabled(false);

    // 3a. 8T + 24T + 16T + 20T phase alignment & manual rotation
    store.addRootPart('beam_11L', DBG, [0, 0, 0]);
    const frameId = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(frameId, 'hole_1', 'axle_3L', BLK, {
      myConnectorId: 'axle_1',
      jointType: 'revolute',
      slideOffset: 0,
    });
    const ax1 = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(ax1, 'axle_2', 'gear_8T', LBG, {
      myConnectorId: 'center',
      jointType: 'rigid',
      slideOffset: 0,
    });
    const g8 = useCadStore.getState().selectedInstanceId!;

    store.attachPartToConnector(frameId, 'hole_3', 'axle_3L', BLK, {
      myConnectorId: 'axle_1',
      jointType: 'revolute',
      slideOffset: 0,
    });
    const ax2 = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(ax2, 'axle_2', 'gear_24T', YEL, {
      myConnectorId: 'center',
      jointType: 'rigid',
      slideOffset: 0,
    });
    const g24 = useCadStore.getState().selectedInstanceId!;

    // Verify 8T <-> 24T auto tooth-to-valley phase alignment
    const stAfterPlace = useCadStore.getState();
    expect(computeParallelPhaseError(stAfterPlace.parts, g8, g24)).toBeLessThan(1e-3);
    expect(
      detectInterferences(
        stAfterPlace.parts,
        stAfterPlace.computedAssembly.solvedScene,
        PARTS_CATALOG,
      ),
    ).toHaveLength(0);

    // Manual Inspector rotation on ax1 by +60 deg -> ax2 rotates by -20 deg (-1/3)
    const beforeAx2Angle = stAfterPlace.parts[ax2].parentConnection!.angleOffset;
    useCadStore.getState().updateParentConnection(ax1, { angleOffset: Math.PI / 3 });
    const afterManual = useCadStore.getState();
    expect(afterManual.parts[ax2].parentConnection!.angleOffset).toBeCloseTo(
      normalizeAngle(beforeAx2Angle - Math.PI / 9),
      4,
    );

    // 16T + 16T and 12T + 20T phase alignment
    store.clearScene();
    store.addRootPart('beam_9L', DBG, [0, 0, 0]);
    const f2 = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(f2, 'hole_1', 'axle_3L', BLK, {
      myConnectorId: 'axle_1',
      jointType: 'revolute',
      slideOffset: 0,
    });
    const a16a = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(a16a, 'axle_2', 'gear_16T', LBG, {
      myConnectorId: 'center',
      jointType: 'rigid',
      slideOffset: 0,
    });
    const g16a = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(f2, 'hole_3', 'axle_3L', BLK, {
      myConnectorId: 'axle_1',
      jointType: 'revolute',
      slideOffset: 0,
    });
    const a16b = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(a16b, 'axle_2', 'gear_16T', LBG, {
      myConnectorId: 'center',
      jointType: 'rigid',
      slideOffset: 0,
    });
    const g16b = useCadStore.getState().selectedInstanceId!;
    expect(computeParallelPhaseError(useCadStore.getState().parts, g16a, g16b)).toBeLessThan(
      1e-3,
    );

    // 3b. 3D kinematic drag rotates follower gear via computeAssembly softTargets
    useCadStore.getState().loadPreset('gear_crank');
    const gearCrankParts = useCadStore.getState().parts;
    const baseOut = gearCrankParts.axle_out.parentConnection!.angleOffset;
    const dragRes = computeAssembly(gearCrankParts, PARTS_CATALOG, {
      softTargets: [
        {
          instanceId: 'rocker',
          localPoint: [16, 0, 0],
          targetWorldPosition: [30, 38, 8],
          weight: 0.25,
        },
      ],
      seedBranches: false,
    });
    const dOut = normalizeAngle(dragRes.activeAnglesRad.axle_out - baseOut);
    expect(Math.abs(dOut)).toBeGreaterThan(0.05);
    expect(dragRes.activeAnglesRad.axle_in).toBeCloseTo(-3 * dOut, 3);

    // 3c. 90-degree double bevel gear mesh (12T -> 20T)
    const bevelParts: Record<string, PlacedPart> = {
      frame_z: {
        instanceId: 'frame_z',
        partTypeId: 'beam_5L',
        color: DBG,
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      frame_y: {
        instanceId: 'frame_y',
        partTypeId: 'beam_5L',
        color: DBG,
        grounded: true,
        rootTransform: {
          position: [0, 16, 0],
          quaternion: [Math.sin(Math.PI / 4), 0, 0, Math.cos(Math.PI / 4)],
        },
        parentConnection: null,
        secondaryConstraints: [],
      },
      ax_x: {
        instanceId: 'ax_x',
        partTypeId: 'axle_4L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'frame_z',
          parentConnectorId: 'hole_2',
          myConnectorId: 'axle_1',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 60, direction: 1 },
      },
      bevel_12: {
        instanceId: 'bevel_12',
        partTypeId: 'double_bevel_12T',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'ax_x',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      ax_y: {
        instanceId: 'ax_y',
        partTypeId: 'axle_4L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'frame_y',
          parentConnectorId: 'hole_2',
          myConnectorId: 'axle_1',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      bevel_20: {
        instanceId: 'bevel_20',
        partTypeId: 'double_bevel_20T',
        color: DBG,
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
    const bevelFrame = solveMotionFrame(bevelParts, PARTS_CATALOG, 0.25);
    expect(bevelFrame.activeAnglesRad.ax_x).toBeCloseTo(Math.PI / 2, 4);
    expect(Math.abs(bevelFrame.activeAnglesRad.ax_y)).toBeCloseTo(
      (Math.PI / 2) * (12 / 20),
      4,
    );

    // 3d. 90-degree worm gear driving 24T spur gear (ratio 1:24)
    const wormParts: Record<string, PlacedPart> = {
      frame: {
        instanceId: 'frame',
        partTypeId: 'beam_5L',
        color: DBG,
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      worm_mount: {
        instanceId: 'worm_mount',
        partTypeId: 'beam_3L',
        color: DBG,
        rootTransform: {
          position: [-8, 16.5, 0],
          quaternion: [0, Math.sin(Math.PI / 4), 0, Math.cos(Math.PI / 4)],
        },
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      worm_drive_axle: {
        instanceId: 'worm_drive_axle',
        partTypeId: 'axle_4L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'worm_mount',
          parentConnectorId: 'hole_1',
          myConnectorId: 'axle_1',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
        driver: { enabled: true, rpm: 60, direction: 1 },
      },
      worm_axle: {
        instanceId: 'worm_axle',
        partTypeId: 'axle_3L',
        color: BLK,
        parentConnection: {
          parentInstanceId: 'frame',
          parentConnectorId: 'hole_2',
          myConnectorId: 'axle_1',
          jointType: 'revolute',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      worm: {
        instanceId: 'worm',
        partTypeId: 'gear_worm',
        color: DBG,
        parentConnection: {
          parentInstanceId: 'worm_drive_axle',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      spur_24: {
        instanceId: 'spur_24',
        partTypeId: 'gear_24T',
        color: LBG,
        parentConnection: {
          parentInstanceId: 'worm_axle',
          parentConnectorId: 'axle_1',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
    };
    const wormFrame = solveMotionFrame(wormParts, PARTS_CATALOG, 1.0); // 1 rev = 2*PI
    expect(Math.abs(wormFrame.activeAnglesRad.worm_axle)).toBeCloseTo(
      (2 * Math.PI) / 24,
      4,
    );
  });

  // 4. Flush Pin Seating (Exact 0mm offset, no collar overlap on pin_3L_bush)
  it('seats beams flush on pins (0mm offset, 8mm Z gap) and omits pin_a on bush head', () => {
    expect(PARTS_CATALOG.pin_3L_bush.connectors.some((c) => c.id === 'pin_a')).toBe(false);
    expect(PARTS_CATALOG.pin_3L_bush.connectors.map((c) => c.id)).toEqual([
      'bush_axle_hole',
      'pin_mid',
      'pin_b',
    ]);
    expect(PARTS_CATALOG.pin_3L_bush.connectors[0].type).toBe('AXLE_HOLE');

    const store = useCadStore.getState();
    store.addRootPart('beam_5L', DBG, [0, 0, 0]);
    const baseId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(baseId, 'hole_2', 'pin_2L', BLK, { myConnectorId: 'pin_a' });
    const pinId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(pinId, 'pin_b', 'beam_3L', RED);
    const topId = useCadStore.getState().selectedInstanceId!;

    const st = useCadStore.getState();
    expect(st.parts[topId].parentConnection?.slideOffset).toBe(0);
    const zBase = st.computedAssembly.solvedScene[baseId].worldTransform.position[2];
    const zTop = st.computedAssembly.solvedScene[topId].worldTransform.position[2];
    expect(Math.abs(zTop - zBase)).toBeCloseTo(STUD_PITCH, 5);
    expect(
      detectInterferences(st.parts, st.computedAssembly.solvedScene, PARTS_CATALOG),
    ).toHaveLength(0);
  });

  // 5. Proximity Auto-Join Between Pin and Beam Hole via Group Drag & Kinematic Drag
  it('auto-joins pin and beam hole cleanly when dragged close via group drag or kinematic drag', () => {
    // 5a. Group drag bringing beam-mounted pin close to grounded beam hole
    const store = useCadStore.getState();
    store.setAutoPinJoinEnabled(true);
    store.addRootPart('beam_5L', DBG, [0, 0, 0]);
    const groundedId = useCadStore.getState().selectedInstanceId!;

    store.addRootPart('beam_5L', RED, [24, 32, 8]);
    const freeBeamId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(freeBeamId, 'hole_2', 'pin_2L', BLK, {
      myConnectorId: 'pin_b',
    });
    const freePinId = useCadStore.getState().selectedInstanceId!;
    // Pin's pin_a sits at (24, 32, 0). Grounded hole_2 sits at (0, 0, 0).

    expect(useCadStore.getState().startGroupDrag(freeBeamId)).toBe(true);
    // Drag group within 3mm of grounded.hole_2 -> magnetic snap & pin auto-join!
    useCadStore.getState().updateGroupDrag([-22, -30, 0]);
    expect(useCadStore.getState().groupDrag?.snapTarget).not.toBeNull();
    useCadStore.getState().endGroupDrag();

    const afterGroupSnap = useCadStore.getState();
    expect(afterGroupSnap.parts[freePinId].parentConnection).not.toBeNull();
    const pGround = afterGroupSnap.computedAssembly.solvedScene[groundedId].worldTransform.position;
    const pFree = afterGroupSnap.computedAssembly.solvedScene[freeBeamId].worldTransform.position;
    expect(Math.hypot(pFree[0] - pGround[0], pFree[1] - pGround[1])).toBeLessThan(1e-3);
    expect(Math.abs(pFree[2] - pGround[2])).toBeCloseTo(STUD_PITCH, 4);
    expect(
      detectInterferences(
        afterGroupSnap.parts,
        afterGroupSnap.computedAssembly.solvedScene,
        PARTS_CATALOG,
      ),
    ).toHaveLength(0);

    // 5b. Kinematic drag swinging a movable arm's hole onto an exposed pin triggers auto-join
    store.clearScene();
    store.setAutoPinJoinEnabled(true);
    store.addRootPart('beam_7L', DBG, [0, 0, 0]);
    const baseId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(baseId, 'hole_0', 'pin_2L', BLK, { myConnectorId: 'pin_a' });
    const pivotPin = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(pivotPin, 'pin_b', 'beam_5L', RED, {
      myConnectorId: 'hole_0',
      jointType: 'revolute',
      angleOffset: Math.PI / 4, // tilted up at 45 deg
    });
    const armId = useCadStore.getState().selectedInstanceId!;
    // Target pin at hole_4 (32mm away from hole_0 along +X), flush with arm Z=+8
    store.attachPartToConnector(baseId, 'hole_4', 'pin_2L', BLK, { myConnectorId: 'pin_a' });
    const targetPinId = useCadStore.getState().selectedInstanceId!;

    const targetPos =
      useCadStore.getState().computedAssembly.solvedScene[targetPinId].connectors.pin_b
        .worldPosition;
    useCadStore.getState().startKinematicDrag(armId, [16, 0, 0], [targetPos[0], targetPos[1], targetPos[2]]);
    useCadStore.getState().updateKinematicDragTarget([targetPos[0], targetPos[1], targetPos[2]]);
    useCadStore.getState().computeAssemblyNow();
    useCadStore.getState().endKinematicDrag();

    const afterKin = useCadStore.getState();
    const hasJoinedConstraint =
      afterKin.parts[armId].secondaryConstraints.length > 0 ||
      afterKin.parts[targetPinId].secondaryConstraints.length > 0;
    expect(hasJoinedConstraint).toBe(true);
  });

  // 6. Strict 3D Visual-Mesh Non-Intersection Across Full 360° Rotation
  it('involute gear visual meshes interlock with zero 3D BVH tooth intersection across 360°', () => {
    const pairs: [string, number, string, number][] = [
      ['gear_8T', 8, 'gear_24T', 24],
      ['gear_8T', 8, 'gear_40T', 40],
      ['gear_16T', 16, 'gear_16T', 16],
      ['gear_16T', 16, 'gear_clutch_16T', 16],
      ['double_bevel_12T', 12, 'double_bevel_20T', 20],
      ['double_bevel_20T', 20, 'gear_28T', 28],
      ['gear_24T', 24, 'gear_40T', 40],
    ];

    const steps = 36;
    for (const [typeA, teethA, typeB, teethB] of pairs) {
      const centerDist = (teethA + teethB) / 2;
      for (let k = 0; k < steps; k++) {
        const thetaA = (k / steps) * Math.PI * 2;
        const thetaB = Math.PI / teethB - (teethA / teethB) * thetaA;
        const matA = new THREE.Matrix4().makeRotationZ(thetaA);
        const matB = new THREE.Matrix4()
          .makeRotationZ(thetaB)
          .setPosition(centerDist, 0, 0);
        const hits = visualGeometriesIntersect(typeA, matA, typeB, matB);
        expect(hits, `${typeA} + ${typeB} clipped at step ${k} (${((thetaA * 180) / Math.PI).toFixed(1)}°)`).toBe(false);
      }
    }

    // Sanity check: intentionally misphased tooth-on-tooth 8T + 24T DOES intersect (proves BVH check is real)
    const misA = new THREE.Matrix4().makeRotationZ(0);
    const misB = new THREE.Matrix4().makeRotationZ(0).setPosition(16, 0, 0);
    expect(visualGeometriesIntersect('gear_8T', misA, 'gear_24T', misB)).toBe(true);
  });

  // 7. gear_crank Preset End-to-End Meshing Verification
  it('keeps gear_crank 8T + 24T interlocked at t=0, playback, manual rotation, and 3D drag', () => {
    const store = useCadStore.getState();
    store.loadPreset('gear_crank');

    const checkCurrentState = (label: string) => {
      const st = useCadStore.getState();
      const solved = st.computedAssembly.solvedScene;
      expect(st.computedAssembly.residualErrorMm, `${label} residual`).toBeLessThan(0.05);
      expect(
        computeParallelPhaseError(
          {
            ...st.parts,
            axle_in: {
              ...st.parts.axle_in,
              parentConnection: {
                ...st.parts.axle_in.parentConnection!,
                angleOffset: st.computedAssembly.activeAnglesRad.axle_in,
              },
            },
            axle_out: {
              ...st.parts.axle_out,
              parentConnection: {
                ...st.parts.axle_out.parentConnection!,
                angleOffset: st.computedAssembly.activeAnglesRad.axle_out,
              },
            },
          },
          'gear_in',
          'gear_out',
        ),
        `${label} phase error`,
      ).toBeLessThan(1e-4);

      const matIn = solved.gear_in.worldMatrix;
      const matOut = solved.gear_out.worldMatrix;
      expect(
        visualGeometriesIntersect('gear_8T', matIn, 'gear_24T', matOut),
        `${label} 3D visual gear intersection`,
      ).toBe(false);
    };

    // 7a. t = 0 initial load: axle_out must stay at exact PI/24 (not twisted by DLS)
    expect(useCadStore.getState().computedAssembly.activeAnglesRad.axle_out).toBeCloseTo(
      Math.PI / 24,
      5,
    );
    checkCurrentState('t=0');

    // 7b. Playback across full 360° input rotation (24 frames; at 90 rpm, 1 rev = 0.6667s)
    for (let f = 1; f <= 24; f++) {
      useCadStore.getState().setMotionTimeSec((f / 24) * (60 / 90));
      checkCurrentState(`playback frame ${f}`);
    }

    // 7c. Manual rotation via updateParentConnection & setDrivenAxisAngle
    useCadStore.getState().resetMotion();
    useCadStore.getState().updateParentConnection('axle_in', { angleOffset: 0.45 }, true);
    checkCurrentState('updateParentConnection(0.45)');

    useCadStore.getState().setDrivenAxisAngle('axle_in', 72);
    checkCurrentState('setDrivenAxisAngle(72)');

    // 7d. 3D kinematic drag on coupler
    const stBeforeDrag = useCadStore.getState();
    const curCouplerEnd =
      stBeforeDrag.computedAssembly.solvedScene.coupler.connectors.hole_3.worldPosition;
    useCadStore.getState().startKinematicDrag('coupler', [0, 0, 0], [
      curCouplerEnd[0],
      curCouplerEnd[1] + 5,
      curCouplerEnd[2],
    ]);
    useCadStore.getState().updateKinematicDragTarget([
      curCouplerEnd[0],
      curCouplerEnd[1] + 5,
      curCouplerEnd[2],
    ]);
    useCadStore.getState().computeAssemblyNow();
    checkCurrentState('kinematicDrag active');
    useCadStore.getState().endKinematicDrag();
    checkCurrentState('kinematicDrag ended');
  });

  // 8. Center-to-Center Distance Gear Meshing & Snapping
  it('computes ideal center distances, snaps gears to D = rA + rB, and meshes diagonal pairs across 360°', () => {
    expect(computeIdealGearCenterDistance(PARTS_CATALOG.gear_8T, PARTS_CATALOG.gear_24T)).toBe(16);
    expect(computeIdealGearCenterDistance(PARTS_CATALOG.double_bevel_12T, PARTS_CATALOG.double_bevel_20T)).toBe(16);
    expect(computeIdealGearCenterDistance(PARTS_CATALOG.gear_16T, PARTS_CATALOG.gear_24T)).toBe(20);
    expect(computeIdealGearCenterDistance(PARTS_CATALOG.gear_24T, PARTS_CATALOG.gear_40T)).toBe(32);
    expect(computeIdealGearCenterDistance(PARTS_CATALOG.double_bevel_12T, PARTS_CATALOG.gear_24T)).toBe(18);

    // 8a. findParallelGearMeshSnap snaps free 24T near 8T to exact 16.0mm + interlocked phase
    const store = useCadStore.getState();
    store.addRootPart('gear_8T', LBG, [0, 0, 8]);
    const g8Id = useCadStore.getState().selectedInstanceId!;
    const stBefore = useCadStore.getState();
    const candMat = new THREE.Matrix4().makeTranslation(18.5, 0.3, 4);
    const snap = findParallelGearMeshSnap(
      PARTS_CATALOG.gear_24T,
      candMat,
      stBefore.parts,
      PARTS_CATALOG,
      stBefore.computedAssembly.solvedScene,
    );
    expect(snap).not.toBeNull();
    expect(snap!.idealCenterDist).toBe(16);
    expect(Math.hypot(snap!.snappedCenter[0], snap!.snappedCenter[1])).toBeCloseTo(16, 4);
    expect(snap!.snappedCenter[2]).toBeCloseTo(8, 4);

    store.addRootPart('gear_24T', YEL, snap!.snappedCenter, snap!.snappedQuaternion);
    const g24Id = useCadStore.getState().selectedInstanceId!;
    const stAfterSnap = useCadStore.getState();
    const partners = findMeshedGearPartners(
      g24Id,
      stAfterSnap.parts,
      PARTS_CATALOG,
      stAfterSnap.computedAssembly.solvedScene,
    );
    expect(partners).toHaveLength(1);
    expect(partners[0].idealCenterDist).toBe(16);
    expect(partners[0].actualCenterDist).toBeCloseTo(16, 3);
    expect(computeParallelPhaseError(stAfterSnap.parts, g8Id, g24Id)).toBeLessThan(1e-4);
    expect(
      visualGeometriesIntersect(
        'gear_8T',
        stAfterSnap.computedAssembly.solvedScene[g8Id].worldMatrix,
        'gear_24T',
        stAfterSnap.computedAssembly.solvedScene[g24Id].worldMatrix,
      ),
    ).toBe(false);

    // 8b. Group drag of free 16T near grounded 8T snaps to exact D = 12.0mm (4 + 8)
    store.clearScene();
    store.addRootPart('gear_8T', LBG, [0, 0, 0]);
    const base8Id = useCadStore.getState().selectedInstanceId!;
    store.addRootPart('gear_16T', YEL, [30, 0, 0]);
    const free16Id = useCadStore.getState().selectedInstanceId!;
    expect(useCadStore.getState().startGroupDrag(free16Id)).toBe(true);
    useCadStore.getState().updateGroupDrag([-16.2, 0.2, 0]); // moves to ~(13.8, 0.2, 0), within capture of 12mm
    useCadStore.getState().endGroupDrag();
    const afterDrag = useCadStore.getState();
    const p16 = afterDrag.computedAssembly.solvedScene[free16Id].worldTransform.position;
    expect(Math.hypot(p16[0], p16[1])).toBeCloseTo(12, 3);
    expect(computeParallelPhaseError(afterDrag.parts, base8Id, free16Id)).toBeLessThan(1e-4);
    expect(
      visualGeometriesIntersect(
        'gear_8T',
        afterDrag.computedAssembly.solvedScene[base8Id].worldMatrix,
        'gear_16T',
        afterDrag.computedAssembly.solvedScene[free16Id].worldMatrix,
      ),
    ).toBe(false);

    // 8c. Diagonal LEGO center distance: 12T + 24T at (2, 1) studs = 17.8885mm (nominal 18.0mm)
    const diagParts: Record<string, PlacedPart> = {
      frame: {
        instanceId: 'frame',
        partTypeId: 'beam_5L',
        color: DBG,
        grounded: true,
        parentConnection: null,
        secondaryConstraints: [],
      },
      ax12: {
        instanceId: 'ax12',
        partTypeId: 'axle_3L',
        color: BLK,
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
      g12: {
        instanceId: 'g12',
        partTypeId: 'double_bevel_12T',
        color: LBG,
        parentConnection: {
          parentInstanceId: 'ax12',
          parentConnectorId: 'axle_2',
          myConnectorId: 'center',
          jointType: 'rigid',
          angleOffset: 0,
          slideOffset: 0,
        },
        secondaryConstraints: [],
      },
      g24: {
        instanceId: 'g24',
        partTypeId: 'gear_24T',
        color: YEL,
        rootTransform: {
          position: [8, 8, 8], // hole_1 is at (-8, 0, 0); gear g12 is at (-8, 0, 8) -> Δ=(16, 8) => 17.8885mm!
          quaternion: [0, 0, 0, 1],
        },
        parentConnection: null,
        secondaryConstraints: [],
      },
    };
    const alignedDiag = alignMeshingGearPhasesPublic(diagParts);
    const diagRes = computeAssembly(alignedDiag, PARTS_CATALOG, { timeSec: 0, seedBranches: true });
    expect(findMeshedGearPartners('g12', alignedDiag, PARTS_CATALOG, diagRes.solvedScene)).toHaveLength(1);
    expect(
      visualGeometriesIntersect(
        'double_bevel_12T',
        diagRes.solvedScene.g12.worldMatrix,
        'gear_24T',
        diagRes.solvedScene.g24.worldMatrix,
      ),
    ).toBe(false);
  });

  // 9. Replacing with Frictionless Axle-Pin (pin_2L_axle_smooth)
  it('supports replacing gear_crank axles with pin_2L_axle_smooth manually and in-place', () => {
    // 9a. Connector compatibility rules
    expect(areConnectorsCompatible('AXLE_HOLE', 'PIN')).toBe(false);
    expect(areConnectorsCompatible('AXLE_HOLE', 'AXLE')).toBe(true);
    expect(areConnectorsCompatible('PIN_HOLE', 'PIN')).toBe(true);
    expect(PARTS_CATALOG.pin_2L_axle_smooth.friction).toBe(false);

    const store = useCadStore.getState();
    store.addRootPart('gear_8T', LBG, [0, 0, 0]);
    const gearId = useCadStore.getState().selectedInstanceId!;
    store.attachPartToConnector(gearId, 'center', 'pin_2L_axle_smooth', DBG);
    const mountedOnGearId = useCadStore.getState().selectedInstanceId!;
    const mountedOnGear = useCadStore.getState().parts[mountedOnGearId];
    expect(mountedOnGear.parentConnection?.myConnectorId).toBe('axle_b');
    expect(mountedOnGear.parentConnection?.jointType).toBe('rigid');

    // 9b-1. Replacing axle_out with pin_2L_axle_smooth via autoPinJoin auto-parents gear_out as rigid child
    store.loadPreset('gear_crank');
    useCadStore.getState().detachJoint('gear_out');
    useCadStore.getState().deletePart('axle_out');
    useCadStore.getState().attachPartToConnector('base_frame', 'hole_3', 'pin_2L_axle_smooth', DBG, {
      angleOffset: Math.PI / 24,
    });
    const autoPinAxleId = useCadStore.getState().selectedInstanceId!;
    const afterAuto = useCadStore.getState();
    expect(afterAuto.parts[autoPinAxleId].parentConnection?.myConnectorId).toBe('pin_a');
    expect(afterAuto.parts[autoPinAxleId].parentConnection?.jointType).toBe('revolute');
    expect(afterAuto.parts.gear_out.parentConnection?.parentInstanceId).toBe(autoPinAxleId);
    expect(afterAuto.parts.gear_out.parentConnection?.parentConnectorId).toBe('axle_b');
    expect(afterAuto.parts.gear_out.parentConnection?.myConnectorId).toBe('center');
    expect(afterAuto.parts.gear_out.parentConnection?.jointType).toBe('rigid');
    expect(afterAuto.computedAssembly.residualErrorMm).toBeLessThan(0.05);

    // 9b-2. Manual replacement when gear_out was moved aside before attaching pin_2L_axle_smooth
    store.loadPreset('gear_crank');
    useCadStore.getState().detachJoint('gear_out');
    useCadStore.getState().deletePart('axle_out');
    useCadStore.getState().updateRootTransform('gear_out', { position: [-8, 12, 8] }, true);
    useCadStore.getState().attachPartToConnector('base_frame', 'hole_3', 'pin_2L_axle_smooth', DBG, {
      angleOffset: Math.PI / 24,
    });
    const pinAxleId = useCadStore.getState().selectedInstanceId!;
    expect(useCadStore.getState().parts[pinAxleId].parentConnection?.myConnectorId).toBe('pin_a');
    expect(useCadStore.getState().parts[pinAxleId].parentConnection?.jointType).toBe('revolute');

    useCadStore.getState().openJointTool();
    useCadStore.getState().selectConnectorForJoint({ instanceId: 'gear_out', connectorId: 'center' });
    useCadStore.getState().selectConnectorForJoint({ instanceId: pinAxleId, connectorId: 'axle_b' });
    expect(useCadStore.getState().jointDraft.mode).toBe('replace');
    useCadStore.getState().commitJoint();

    const afterManual = useCadStore.getState();
    expect(afterManual.parts.gear_out.parentConnection?.parentInstanceId).toBe(pinAxleId);
    expect(afterManual.parts.gear_out.parentConnection?.parentConnectorId).toBe('axle_b');
    expect(afterManual.parts.gear_out.parentConnection?.myConnectorId).toBe('center');
    expect(afterManual.parts.gear_out.parentConnection?.jointType).toBe('rigid');
    expect(afterManual.computedAssembly.residualErrorMm).toBeLessThan(0.05);

    // Play a full revolution and verify smooth interlocking with pin_2L_axle_smooth
    for (let f = 0; f <= 12; f++) {
      useCadStore.getState().setMotionTimeSec((f / 12) * (60 / 90));
      const st = useCadStore.getState();
      expect(st.computedAssembly.residualErrorMm).toBeLessThan(0.05);
      expect(
        visualGeometriesIntersect(
          'gear_8T',
          st.computedAssembly.solvedScene.gear_in.worldMatrix,
          'gear_24T',
          st.computedAssembly.solvedScene.gear_out.worldMatrix,
        ),
      ).toBe(false);
    }

    // 9c. In-place replacePartType on both axle_in and axle_out in gear_crank
    store.loadPreset('gear_crank');
    useCadStore.getState().replacePartType('axle_in', 'pin_2L_axle_smooth');
    useCadStore.getState().replacePartType('axle_out', 'pin_2L_axle_smooth');

    const afterSwap = useCadStore.getState();
    expect(afterSwap.parts.axle_in.partTypeId).toBe('pin_2L_axle_smooth');
    expect(afterSwap.parts.axle_in.driver?.enabled).toBe(true);
    expect(afterSwap.parts.axle_in.parentConnection?.myConnectorId).toBe('pin_a');
    expect(afterSwap.parts.axle_in.parentConnection?.jointType).toBe('revolute');
    expect(afterSwap.parts.gear_in.parentConnection?.parentConnectorId).toBe('axle_b');
    expect(afterSwap.parts.gear_in.parentConnection?.jointType).toBe('rigid');
    expect(afterSwap.parts.axle_out.partTypeId).toBe('pin_2L_axle_smooth');
    expect(afterSwap.parts.axle_out.parentConnection?.myConnectorId).toBe('pin_a');
    expect(afterSwap.parts.axle_out.parentConnection?.jointType).toBe('revolute');
    expect(afterSwap.parts.gear_out.parentConnection?.parentConnectorId).toBe('axle_b');
    expect(afterSwap.parts.gear_out.parentConnection?.jointType).toBe('rigid');

    for (let f = 0; f <= 24; f++) {
      useCadStore.getState().setMotionTimeSec((f / 24) * (60 / 90));
      const st = useCadStore.getState();
      expect(st.computedAssembly.residualErrorMm).toBeLessThan(0.05);
      expect(
        visualGeometriesIntersect(
          'gear_8T',
          st.computedAssembly.solvedScene.gear_in.worldMatrix,
          'gear_24T',
          st.computedAssembly.solvedScene.gear_out.worldMatrix,
        ),
      ).toBe(false);
    }
  });
});

function alignMeshingGearPhasesPublic(
  parts: Record<string, PlacedPart>,
): Record<string, PlacedPart> {
  return alignMeshingGearPhases(parts, PARTS_CATALOG, ['g24']);
}
