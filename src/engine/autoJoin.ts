import * as THREE from 'three';
import { areJointConnectorsCompatible } from '../solver/mateSolver';
import { rerootSubtreeAt } from '../solver/sceneGraph';
import type {
  ConnectorType,
  JointType,
  PartDefinition,
  PlacedPart,
  SolvedScene,
} from '../types/cad';
import {
  buildAssemblyGraph,
  getConnectedGroup,
  hasGroundedInGroup,
} from './groupTransform';
import { evaluateForwardKinematics } from './kinematicsSolver';

export interface AutoJoinResult {
  parts: Record<string, PlacedPart>;
  joinedCount: number;
  messages: string[];
}

function isFastenerType(t: ConnectorType): boolean {
  return t === 'PIN' || t === 'AXLE';
}

function isHoleType(t: ConnectorType): boolean {
  return t === 'PIN_HOLE' || t === 'AXLE_HOLE';
}

function makeOccKey(instanceId: string, connectorId: string): string {
  return `${instanceId}::${connectorId}`;
}

function clonePartsMap(parts: Record<string, PlacedPart>): Record<string, PlacedPart> {
  return JSON.parse(JSON.stringify(parts)) as Record<string, PlacedPart>;
}

function computeRelativeConnectionParams(
  parentConnWorld: THREE.Matrix4,
  childConnWorld: THREE.Matrix4,
): { angleOffset: number; slideOffset: number; flipped: boolean } {
  const rel = parentConnWorld.clone().invert().multiply(childConnWorld);
  const e = rel.elements;
  const flipped = e[10] < 0;
  const slideOffset = Math.round(e[14] * 100) / 100;
  const angleOffset = Math.atan2(-e[4], e[5]);
  return { angleOffset, slideOffset, flipped };
}

function inferAutoJointType(
  fastenerType: ConnectorType,
  holeType: ConnectorType,
  fastenerCategory?: PartDefinition['category'],
): JointType {
  if (fastenerType === 'AXLE' && holeType === 'AXLE_HOLE') return 'rigid';
  if (fastenerType === 'AXLE' && holeType === 'PIN_HOLE') return 'cylindrical';
  if (fastenerCategory === 'pin' && fastenerType === 'PIN' && holeType === 'PIN_HOLE') {
    return 'revolute';
  }
  return 'revolute';
}

/**
 * Finds nearby unoccupied fastener <-> hole connector pairs overlapping in 3D space
 * and automatically joins them (either via tree re-rooting or closed-loop secondary constraint).
 */
export function autoJoinNearbyFasteners(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  targetInstanceIds: string[],
  initialSolvedScene?: SolvedScene,
): AutoJoinResult {
  let workingParts = clonePartsMap(parts);
  let solvedScene =
    initialSolvedScene ?? evaluateForwardKinematics(workingParts, catalog).solvedScene;

  const occupied = new Set<string>();
  const directNeighborPairs = new Set<string>();

  const recordDirectPair = (a: string, b: string) => {
    directNeighborPairs.add(a < b ? `${a}|${b}` : `${b}|${a}`);
  };

  for (const p of Object.values(workingParts)) {
    if (p.parentConnection) {
      occupied.add(makeOccKey(p.instanceId, p.parentConnection.myConnectorId));
      occupied.add(
        makeOccKey(p.parentConnection.parentInstanceId, p.parentConnection.parentConnectorId),
      );
      recordDirectPair(p.instanceId, p.parentConnection.parentInstanceId);
    }
    for (const sc of p.secondaryConstraints) {
      occupied.add(makeOccKey(p.instanceId, sc.myConnectorId));
      occupied.add(makeOccKey(sc.targetInstanceId, sc.targetConnectorId));
      recordDirectPair(p.instanceId, sc.targetInstanceId);
    }
  }

  let joinedCount = 0;
  const messages: string[] = [];

  const RADIAL_TOL_MM = 2.2;
  const AXIAL_TOL_MM = 4.5;
  const AXIS_DOT_MIN = 0.96;

  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const axA = new THREE.Vector3();
  const axB = new THREE.Vector3();
  const diff = new THREE.Vector3();

  const targetSet = new Set(targetInstanceIds);

  for (const targetId of targetSet) {
    const partA = workingParts[targetId];
    const solvedA = solvedScene[targetId];
    const defA = partA ? catalog[partA.partTypeId] : undefined;
    if (!partA || !solvedA || !defA) continue;

    for (const connDefA of defA.connectors) {
      if (!isFastenerType(connDefA.type) && !isHoleType(connDefA.type)) continue;
      if (occupied.has(makeOccKey(targetId, connDefA.id))) continue;

      const connA = solvedA.connectors[connDefA.id];
      if (!connA) continue;

      pA.set(...connA.worldPosition);
      axA.set(...connA.worldAxis).normalize();

      let bestCandidate: {
        otherId: string;
        otherConnId: string;
        otherType: ConnectorType;
        distSq: number;
      } | null = null;

      for (const [otherId, partB] of Object.entries(workingParts)) {
        if (otherId === targetId) continue;
        const pairKey = targetId < otherId ? `${targetId}|${otherId}` : `${otherId}|${targetId}`;
        if (directNeighborPairs.has(pairKey)) continue;

        const solvedB = solvedScene[otherId];
        const defB = catalog[partB.partTypeId];
        if (!solvedB || !defB) continue;

        for (const connDefB of defB.connectors) {
          if (occupied.has(makeOccKey(otherId, connDefB.id))) continue;
          if (!areJointConnectorsCompatible(connA.type, connDefB.type)) continue;

          // Ensure strictly one fastener (PIN/AXLE) and one hole (PIN_HOLE/AXLE_HOLE)
          const oneFastenerOneHole =
            (isFastenerType(connA.type) && isHoleType(connDefB.type)) ||
            (isHoleType(connA.type) && isFastenerType(connDefB.type));
          if (!oneFastenerOneHole) continue;

          const connB = solvedB.connectors[connDefB.id];
          if (!connB) continue;

          axB.set(...connB.worldAxis).normalize();
          if (Math.abs(axA.dot(axB)) < AXIS_DOT_MIN) continue;

          pB.set(...connB.worldPosition);
          diff.subVectors(pB, pA);
          const axial = Math.abs(diff.dot(axA));
          if (axial > AXIAL_TOL_MM) continue;

          diff.addScaledVector(axA, -diff.dot(axA));
          const radial = diff.length();
          if (radial > RADIAL_TOL_MM) continue;

          const distSq = radial * radial + axial * axial * 0.25;
          if (!bestCandidate || distSq < bestCandidate.distSq) {
            bestCandidate = {
              otherId,
              otherConnId: connDefB.id,
              otherType: connDefB.type,
              distSq,
            };
          }
        }
      }

      if (!bestCandidate) continue;

      const aIsFastener = isFastenerType(connA.type);
      const fastenerId = aIsFastener ? targetId : bestCandidate.otherId;
      const fastenerConnId = aIsFastener ? connDefA.id : bestCandidate.otherConnId;
      const fastenerType = aIsFastener ? connA.type : bestCandidate.otherType;
      const holeId = aIsFastener ? bestCandidate.otherId : targetId;
      const holeConnId = aIsFastener ? bestCandidate.otherConnId : connDefA.id;
      const holeType = aIsFastener ? bestCandidate.otherType : connA.type;

      const { partNodes, joints } = buildAssemblyGraph(workingParts, catalog, solvedScene);
      const fastenerGroup = getConnectedGroup(fastenerId, partNodes, joints, false);
      const holeGroup = getConnectedGroup(holeId, partNodes, joints, false);
      const sameGroup = fastenerGroup.has(holeId);

      const holeGrounded = hasGroundedInGroup(holeGroup, partNodes);
      const fastenerGrounded = hasGroundedInGroup(fastenerGroup, partNodes);

      const holePart = workingParts[holeId];
      const fastenerPart = workingParts[fastenerId];
      const holeConnSolved = solvedScene[holeId]?.connectors[holeConnId];
      const fastenerConnSolved = solvedScene[fastenerId]?.connectors[fastenerConnId];
      if (!holePart || !fastenerPart || !holeConnSolved || !fastenerConnSolved) continue;

      const fastenerDef = catalog[fastenerPart.partTypeId];
      const holeDef = catalog[holePart.partTypeId];
      const jointType = inferAutoJointType(fastenerType, holeType, fastenerDef?.category);

      if (!sameGroup && !holeGrounded && !holePart.grounded) {
        const rel = computeRelativeConnectionParams(
          fastenerConnSolved.worldMatrix,
          holeConnSolved.worldMatrix,
        );
        if (holePart.parentConnection) {
          workingParts = rerootSubtreeAt(workingParts, catalog, holeId);
        }
        workingParts[holeId].rootTransform = undefined;
        workingParts[holeId].parentConnection = {
          parentInstanceId: fastenerId,
          parentConnectorId: fastenerConnId,
          myConnectorId: holeConnId,
          jointType,
          angleOffset: rel.angleOffset,
          slideOffset: rel.slideOffset,
          flipped: rel.flipped,
        };
      } else if (!sameGroup && !fastenerGrounded && !fastenerPart.grounded) {
        const rel = computeRelativeConnectionParams(
          holeConnSolved.worldMatrix,
          fastenerConnSolved.worldMatrix,
        );
        if (fastenerPart.parentConnection) {
          workingParts = rerootSubtreeAt(workingParts, catalog, fastenerId);
        }
        workingParts[fastenerId].rootTransform = undefined;
        workingParts[fastenerId].parentConnection = {
          parentInstanceId: holeId,
          parentConnectorId: holeConnId,
          myConnectorId: fastenerConnId,
          jointType,
          angleOffset: rel.angleOffset,
          slideOffset: rel.slideOffset,
          flipped: rel.flipped,
        };
      } else {
        const ownerId = holePart.grounded && !fastenerPart.grounded ? fastenerId : holeId;
        const ownerConn = ownerId === holeId ? holeConnId : fastenerConnId;
        const tgtId = ownerId === holeId ? fastenerId : holeId;
        const tgtConn = ownerId === holeId ? fastenerConnId : holeConnId;
        workingParts[ownerId].secondaryConstraints.push({
          kind: 'revolute_mate',
          myConnectorId: ownerConn,
          targetInstanceId: tgtId,
          targetConnectorId: tgtConn,
          solutionIndex: 0,
        });
      }

      occupied.add(makeOccKey(fastenerId, fastenerConnId));
      occupied.add(makeOccKey(holeId, holeConnId));
      recordDirectPair(fastenerId, holeId);
      joinedCount += 1;
      messages.push(`${fastenerDef?.name ?? fastenerId} ↔ ${holeDef?.name ?? holeId}`);

      solvedScene = evaluateForwardKinematics(workingParts, catalog).solvedScene;
    }
  }

  return {
    parts: workingParts,
    joinedCount,
    messages,
  };
}
