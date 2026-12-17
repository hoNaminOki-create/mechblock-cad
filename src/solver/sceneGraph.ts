import type * as THREE from 'three';
import {
  buildJointOriginMatrix,
  evaluateForwardKinematics,
} from '../engine/kinematicsSolver';
import type {
  ConnectorDef,
  PartDefinition,
  PlacedPart,
  SolvedScene,
} from '../types/cad';

export function buildConnectorLocalMatrix(connector: ConnectorDef): THREE.Matrix4 {
  return buildJointOriginMatrix(connector);
}

/**
 * Resolves world transforms and connector poses for every placed part via THREE.Matrix4 FK.
 */
export function solveSceneGraph(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
): SolvedScene {
  return evaluateForwardKinematics(parts, catalog).solvedScene;
}

/**
 * Walks up `parentConnection` links to find the root instanceId of a connected assembly.
 */
export function getRootInstanceId(
  parts: Record<string, PlacedPart>,
  instanceId: string,
): string {
  let cur = instanceId;
  const visited = new Set<string>();
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const parentId = parts[cur]?.parentConnection?.parentInstanceId;
    if (!parentId || !parts[parentId]) return cur;
    cur = parentId;
  }
  return cur;
}

/**
 * Re-roots the connected component containing `newRootId` so `newRootId` becomes the root
 * while preserving the exact world transforms of every part in the sub-assembly.
 */
export function rerootSubtreeAt(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  newRootId: string,
): Record<string, PlacedPart> {
  const target = parts[newRootId];
  if (!target || !target.parentConnection) {
    return parts;
  }

  const solved = solveSceneGraph(parts, catalog);
  const nextParts: Record<string, PlacedPart> = {};
  for (const [id, p] of Object.entries(parts)) {
    nextParts[id] = {
      ...p,
      parentConnection: p.parentConnection ? { ...p.parentConnection } : null,
      rootTransform: p.rootTransform
        ? {
            position: [...p.rootTransform.position],
            quaternion: [...p.rootTransform.quaternion],
          }
        : undefined,
    };
  }

  // Collect chain [newRootId, p_k, ..., oldRoot]
  const chain: string[] = [];
  let cur: string | undefined = newRootId;
  const visited = new Set<string>();
  while (cur && parts[cur] && !visited.has(cur)) {
    visited.add(cur);
    chain.push(cur);
    const parentId: string | undefined = parts[cur].parentConnection?.parentInstanceId;
    cur = parentId && parts[parentId] ? parentId : undefined;
  }

  // Invert every parent-child edge along the chain
  for (let i = 0; i < chain.length - 1; i++) {
    const childId = chain[i];
    const parentId = chain[i + 1];
    const oldPc = parts[childId].parentConnection;
    if (!oldPc) continue;

    const flipped = Boolean(oldPc.flipped);
    const parentDef = catalog[parts[parentId]?.partTypeId ?? ''];
    const childDef = catalog[parts[childId]?.partTypeId ?? ''];
    const newParentConn = childDef?.connectors.find((c) => c.id === oldPc.myConnectorId);
    const newChildConn = parentDef?.connectors.find((c) => c.id === oldPc.parentConnectorId);
    let nextJointType = oldPc.jointType;
    if (
      nextJointType === 'rigid' &&
      parentDef?.category !== 'pin' &&
      ((newParentConn?.type === 'PIN' && newChildConn?.type === 'PIN_HOLE') ||
        (newParentConn?.type === 'PIN_HOLE' && newChildConn?.type === 'PIN'))
    ) {
      nextJointType = 'revolute';
    }

    nextParts[parentId].rootTransform = undefined;
    nextParts[parentId].parentConnection = {
      parentInstanceId: childId,
      parentConnectorId: oldPc.myConnectorId,
      myConnectorId: oldPc.parentConnectorId,
      jointType: nextJointType,
      angleOffset: flipped ? oldPc.angleOffset : -oldPc.angleOffset,
      slideOffset: flipped ? oldPc.slideOffset : -oldPc.slideOffset,
      flipped,
    };
  }

  const newRootSolved = solved[newRootId];
  nextParts[newRootId].parentConnection = null;
  if (newRootSolved) {
    nextParts[newRootId].rootTransform = {
      position: [...newRootSolved.worldTransform.position],
      quaternion: [...newRootSolved.worldTransform.quaternion],
    };
  }

  return nextParts;
}
