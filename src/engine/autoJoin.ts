import * as THREE from 'three';
import { isHalfThicknessPart } from '../catalog/partsCatalog';
import {
  computeFlushPinSlideOffset,
  detectInterferences,
  hasNewInterferences,
} from '../solver/interferenceSolver';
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
  applyDeltaToExtraRoots,
  computeConnectorSnapDelta,
  getTreeComponentIds,
  hasGroundedInTree,
} from './groupTransform';
import {
  evaluateForwardKinematics,
  snapSlideOffsetMm,
  solveMultiJoint,
} from './kinematicsSolver';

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

function isStudType(t: ConnectorType): boolean {
  return t === 'STUD' || t === 'ANTI_STUD';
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
  _fastenerLengthMm?: number,
  fastenerDef?: PartDefinition,
  holeDef?: PartDefinition,
): JointType {
  if (fastenerType === 'AXLE' && holeType === 'AXLE_HOLE') {
    if (
      fastenerDef?.geometrySpec?.kind === 'worm_gear' ||
      holeDef?.geometrySpec?.kind === 'worm_gear'
    ) {
      return 'slider';
    }
    return 'rigid';
  }
  if (fastenerType === 'AXLE' && holeType === 'PIN_HOLE') {
    return 'cylindrical';
  }
  if (fastenerType === 'STUD' || fastenerType === 'ANTI_STUD' || holeType === 'STUD' || holeType === 'ANTI_STUD') {
    return 'rigid';
  }
  if (fastenerType === 'PIN' && holeType === 'PIN_HOLE') {
    return fastenerDef?.friction === true ? 'rigid' : 'revolute';
  }
  return 'revolute';
}

function snapAutoConnectionOffsets(
  fastenerType: ConnectorType,
  holeType: ConnectorType,
  pinIsParent: boolean,
  pinConnDef: PartDefinition['connectors'][number] | undefined,
  holeDef: PartDefinition | undefined,
  rawAngle: number,
  rawSlide: number,
  flipped: boolean,
  fastenerDef?: PartDefinition,
): { angleOffset: number; slideOffset: number } {
  let slideOffset = rawSlide;
  let angleOffset = rawAngle;

  if (fastenerType === 'STUD' || fastenerType === 'ANTI_STUD' || holeType === 'STUD' || holeType === 'ANTI_STUD') {
    return {
      angleOffset: Math.round(rawAngle / (Math.PI / 2)) * (Math.PI / 2),
      slideOffset: 0,
    };
  }
  if (fastenerType === 'PIN' && holeType === 'PIN_HOLE') {
    if (pinConnDef && holeDef) {
      const flush = computeFlushPinSlideOffset(pinConnDef, holeDef, pinIsParent);
      slideOffset = pinIsParent || !flipped ? flush : -flush;
    } else {
      slideOffset = 0;
    }
  } else if (fastenerType === 'AXLE') {
    const useHalfStep = isHalfThicknessPart(holeDef) || isHalfThicknessPart(fastenerDef);
    slideOffset = useHalfStep
      ? snapSlideOffsetMm(rawSlide, { stepMm: 2 })
      : Math.abs(rawSlide) <= 2.0
        ? 0
        : snapSlideOffsetMm(rawSlide, { stepMm: 4 });
    if (holeType === 'AXLE_HOLE') {
      angleOffset = Math.round(rawAngle / (Math.PI / 2)) * (Math.PI / 2);
    }
  }

  return { angleOffset, slideOffset };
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

  const RADIAL_TOL_MM = 3.5;
  const AXIAL_TOL_MM = 5.5;
  const AXIS_DOT_MIN = 0.92;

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
      if (!isFastenerType(connDefA.type) && !isHoleType(connDefA.type) && !isStudType(connDefA.type)) continue;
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
        if (directNeighborPairs.has(pairKey)) {
          // If a multi-pin part (e.g. 4211888) has a second pin aligned with another hole of the same beam,
          // upgrade the existing parent-child joint to 'rigid' (two-point lock).
          const solvedBCheck = solvedScene[otherId];
          const defBCheck = catalog[partB.partTypeId];
          if (solvedBCheck && defBCheck) {
            for (const connDefBCheck of defBCheck.connectors) {
              if (occupied.has(makeOccKey(otherId, connDefBCheck.id))) continue;
              const oneFastOneHole =
                (isFastenerType(connA.type) && isHoleType(connDefBCheck.type)) ||
                (isHoleType(connA.type) && isFastenerType(connDefBCheck.type));
              if (!oneFastOneHole) continue;
              const connBCheck = solvedBCheck.connectors[connDefBCheck.id];
              if (!connBCheck) continue;
              axB.set(...connBCheck.worldAxis).normalize();
              if (Math.abs(axA.dot(axB)) < AXIS_DOT_MIN) continue;
              pB.set(...connBCheck.worldPosition);
              diff.subVectors(pB, pA);
              const axial = Math.abs(diff.dot(axA));
              diff.addScaledVector(axA, -diff.dot(axA));
              if (axial <= AXIAL_TOL_MM && diff.length() <= 1.2) {
                const primaryChildId =
                  partA.parentConnection?.parentInstanceId === otherId
                    ? targetId
                    : partB.parentConnection?.parentInstanceId === targetId
                      ? otherId
                      : null;
                const primaryPc =
                  primaryChildId === targetId
                    ? partA.parentConnection
                    : primaryChildId === otherId
                      ? partB.parentConnection
                      : null;
                let isNonCoaxialLock = false;
                if (primaryChildId && primaryPc) {
                  const primarySolved = solvedScene[primaryChildId]?.connectors[primaryPc.myConnectorId];
                  if (primarySolved) {
                    const pPrimary = new THREE.Vector3(...primarySolved.worldPosition);
                    const axPrimary = new THREE.Vector3(...primarySolved.worldAxis).normalize();
                    if (Math.abs(axA.dot(axPrimary)) < 0.98) {
                      isNonCoaxialLock = true;
                    } else {
                      const offset = pA.clone().sub(pPrimary);
                      offset.addScaledVector(axPrimary, -offset.dot(axPrimary));
                      isNonCoaxialLock = offset.length() > 1.5;
                    }
                  }
                }
                if (!isNonCoaxialLock) continue;
                if (partA.parentConnection?.parentInstanceId === otherId && partA.parentConnection.jointType !== 'rigid') {
                  partA.parentConnection.jointType = 'rigid';
                  joinedCount += 1;
                } else if (partB.parentConnection?.parentInstanceId === targetId && partB.parentConnection.jointType !== 'rigid') {
                  partB.parentConnection.jointType = 'rigid';
                  joinedCount += 1;
                }
                occupied.add(makeOccKey(targetId, connDefA.id));
                occupied.add(makeOccKey(otherId, connDefBCheck.id));
                break;
              }
            }
          }
          continue;
        }

        const solvedB = solvedScene[otherId];
        const defB = catalog[partB.partTypeId];
        if (!solvedB || !defB) continue;

        for (const connDefB of defB.connectors) {
          if (occupied.has(makeOccKey(otherId, connDefB.id))) continue;
          if (!areJointConnectorsCompatible(connA.type, connDefB.type)) continue;

          // Ensure strictly one fastener<->hole OR one STUD<->ANTI_STUD pair
          const oneFastenerOneHole =
            (isFastenerType(connA.type) && isHoleType(connDefB.type)) ||
            (isHoleType(connA.type) && isFastenerType(connDefB.type));
          const oneStudOneAntiStud =
            (connA.type === 'STUD' && connDefB.type === 'ANTI_STUD') ||
            (connA.type === 'ANTI_STUD' && connDefB.type === 'STUD');
          if (!oneFastenerOneHole && !oneStudOneAntiStud) continue;

          const connB = solvedB.connectors[connDefB.id];
          if (!connB) continue;

          axB.set(...connB.worldAxis).normalize();
          if (Math.abs(axA.dot(axB)) < AXIS_DOT_MIN) continue;

          pB.set(...connB.worldPosition);
          diff.subVectors(pB, pA);
          const axial = Math.abs(diff.dot(axA));
          const axialLimit = oneStudOneAntiStud ? 2.5 : AXIAL_TOL_MM;
          if (axial > axialLimit) continue;

          diff.addScaledVector(axA, -diff.dot(axA));
          const radial = diff.length();
          const radialLimit = oneStudOneAntiStud ? 2.5 : RADIAL_TOL_MM;
          if (radial > radialLimit) continue;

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

      const aIsPrimary = isFastenerType(connA.type) || connA.type === 'STUD';
      const fastenerId = aIsPrimary ? targetId : bestCandidate.otherId;
      const fastenerConnId = aIsPrimary ? connDefA.id : bestCandidate.otherConnId;
      const fastenerType = aIsPrimary ? connA.type : bestCandidate.otherType;
      const holeId = aIsPrimary ? bestCandidate.otherId : targetId;
      const holeConnId = aIsPrimary ? bestCandidate.otherConnId : connDefA.id;
      const holeType = aIsPrimary ? bestCandidate.otherType : connA.type;

      const fastenerTree = getTreeComponentIds(workingParts, fastenerId);
      const holeTree = getTreeComponentIds(workingParts, holeId);
      const sameTree = fastenerTree.has(holeId);

      const holeTreeGrounded = hasGroundedInTree(holeTree, workingParts);
      const fastenerTreeGrounded = hasGroundedInTree(fastenerTree, workingParts);

      const holePart = workingParts[holeId];
      const fastenerPart = workingParts[fastenerId];
      const holeConnSolved = solvedScene[holeId]?.connectors[holeConnId];
      const fastenerConnSolved = solvedScene[fastenerId]?.connectors[fastenerConnId];
      if (!holePart || !fastenerPart || !holeConnSolved || !fastenerConnSolved) continue;

      const fastenerDef = catalog[fastenerPart.partTypeId];
      const holeDef = catalog[holePart.partTypeId];
      const fastenerConnDef = fastenerDef?.connectors.find((c) => c.id === fastenerConnId);
      const jointType = inferAutoJointType(
        fastenerType,
        holeType,
        fastenerConnDef?.length,
        fastenerDef,
        holeDef,
      );

      if (!sameTree && !holeTreeGrounded && !holePart.grounded) {
        const rel = computeRelativeConnectionParams(
          fastenerConnSolved.worldMatrix,
          holeConnSolved.worldMatrix,
        );
        const snapped = snapAutoConnectionOffsets(
          fastenerType,
          holeType,
          true,
          fastenerConnDef,
          holeDef,
          rel.angleOffset,
          rel.slideOffset,
          rel.flipped,
          fastenerDef,
        );

        let candidateParts = clonePartsMap(workingParts);
        if (candidateParts[holeId]?.parentConnection) {
          candidateParts = rerootSubtreeAt(candidateParts, catalog, holeId);
        }
        const deltaMat = computeConnectorSnapDelta(
          fastenerConnSolved.worldMatrix,
          holeConnSolved.worldMatrix,
          snapped.angleOffset,
          {
            slideOffsetMm: snapped.slideOffset,
            flipZ: rel.flipped,
            order: 'rollThenFlip',
          },
        );
        candidateParts[holeId].rootTransform = undefined;
        candidateParts[holeId].parentConnection = {
          parentInstanceId: fastenerId,
          parentConnectorId: fastenerConnId,
          myConnectorId: holeConnId,
          jointType,
          angleOffset: snapped.angleOffset,
          slideOffset: snapped.slideOffset,
          ...(fastenerType === 'AXLE' ? { axleSlideMode: 'snapped' as const } : {}),
          flipped: rel.flipped,
        };
        applyDeltaToExtraRoots(candidateParts, holeTree, holeId, deltaMat, solvedScene);

        const beforeCol = detectInterferences(workingParts, solvedScene, catalog);
        const candSolved = evaluateForwardKinematics(candidateParts, catalog).solvedScene;
        const afterCol = detectInterferences(candidateParts, candSolved, catalog);
        if (hasNewInterferences(beforeCol, afterCol)) continue;

        workingParts = candidateParts;
      } else if (!sameTree && !fastenerTreeGrounded && !fastenerPart.grounded) {
        const rel = computeRelativeConnectionParams(
          holeConnSolved.worldMatrix,
          fastenerConnSolved.worldMatrix,
        );
        const snapped = snapAutoConnectionOffsets(
          fastenerType,
          holeType,
          false,
          fastenerConnDef,
          holeDef,
          rel.angleOffset,
          rel.slideOffset,
          rel.flipped,
          fastenerDef,
        );

        let candidateParts = clonePartsMap(workingParts);
        if (candidateParts[fastenerId]?.parentConnection) {
          candidateParts = rerootSubtreeAt(candidateParts, catalog, fastenerId);
        }
        const deltaMat = computeConnectorSnapDelta(
          holeConnSolved.worldMatrix,
          fastenerConnSolved.worldMatrix,
          snapped.angleOffset,
          {
            slideOffsetMm: snapped.slideOffset,
            flipZ: rel.flipped,
            order: 'rollThenFlip',
          },
        );
        candidateParts[fastenerId].rootTransform = undefined;
        candidateParts[fastenerId].parentConnection = {
          parentInstanceId: holeId,
          parentConnectorId: holeConnId,
          myConnectorId: fastenerConnId,
          jointType,
          angleOffset: snapped.angleOffset,
          slideOffset: snapped.slideOffset,
          ...(fastenerType === 'AXLE' ? { axleSlideMode: 'snapped' as const } : {}),
          flipped: rel.flipped,
        };
        applyDeltaToExtraRoots(candidateParts, fastenerTree, fastenerId, deltaMat, solvedScene);

        const beforeCol = detectInterferences(workingParts, solvedScene, catalog);
        const candSolved = evaluateForwardKinematics(candidateParts, catalog).solvedScene;
        const afterCol = detectInterferences(candidateParts, candSolved, catalog);
        if (hasNewInterferences(beforeCol, afterCol)) continue;

        workingParts = candidateParts;
      } else {
        const multiRes = solveMultiJoint(
          workingParts,
          catalog,
          { instanceId: fastenerId, connectorId: fastenerConnId },
          { instanceId: holeId, connectorId: holeConnId },
          { jointType, solutionIndex: 0 },
        );
        if (!multiRes.ok || multiRes.residualErrorMm > 0.1) continue;

        let candidateParts = clonePartsMap(workingParts);
        if (multiRes.rerootAtId) {
          candidateParts = rerootSubtreeAt(candidateParts, catalog, multiRes.rerootAtId);
        }
        for (const mv of multiRes.moves) {
          const p = candidateParts[mv.instanceId];
          if (!p) continue;
          if (p.parentConnection) {
            if (mv.angleOffset !== undefined) p.parentConnection.angleOffset = mv.angleOffset;
            if (mv.slideOffset !== undefined) p.parentConnection.slideOffset = mv.slideOffset;
          } else if (mv.rootTransform) {
            p.rootTransform = {
              position: [...mv.rootTransform.position],
              quaternion: [...mv.rootTransform.quaternion],
            };
          }
        }
        const ownerPart = candidateParts[multiRes.constraintOwnerId];
        if (!ownerPart) continue;
        ownerPart.secondaryConstraints.push(multiRes.constraint);

        const beforeCol = detectInterferences(workingParts, solvedScene, catalog);
        const candSolved = evaluateForwardKinematics(candidateParts, catalog).solvedScene;
        const afterCol = detectInterferences(candidateParts, candSolved, catalog);
        if (hasNewInterferences(beforeCol, afterCol)) continue;

        workingParts = candidateParts;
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
