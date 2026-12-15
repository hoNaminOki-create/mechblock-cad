import { mat4, quat, vec3 } from 'gl-matrix';
import type {
  ConnectorDef,
  PartDefinition,
  PlacedPart,
  SolvedConnector,
  SolvedScene,
} from '../types/cad';

const EPS = 1e-6;

/**
 * Constructs a right-handed column-major 4x4 local transform matrix for a connector.
 * Local Z aligns with `localDirection`, local Y aligns with orthogonalized `localUp`.
 */
export function buildConnectorLocalMatrix(connector: ConnectorDef): mat4 {
  const zAxis = vec3.fromValues(
    connector.localDirection[0],
    connector.localDirection[1],
    connector.localDirection[2],
  );
  if (vec3.length(zAxis) < EPS) {
    vec3.set(zAxis, 0, 0, 1);
  } else {
    vec3.normalize(zAxis, zAxis);
  }

  const upHint = connector.localUp
    ? vec3.fromValues(connector.localUp[0], connector.localUp[1], connector.localUp[2])
    : vec3.fromValues(0, 1, 0);

  const xAxis = vec3.create();
  vec3.cross(xAxis, upHint, zAxis);

  if (vec3.length(xAxis) < EPS) {
    // Fallback if upHint is collinear with zAxis
    const altUp = Math.abs(zAxis[1]) < 0.9 ? vec3.fromValues(0, 1, 0) : vec3.fromValues(1, 0, 0);
    vec3.cross(xAxis, altUp, zAxis);
  }
  vec3.normalize(xAxis, xAxis);

  const yAxis = vec3.create();
  vec3.cross(yAxis, zAxis, xAxis);
  vec3.normalize(yAxis, yAxis);

  const [px, py, pz] = connector.localPosition;

  const m = mat4.fromValues(
    xAxis[0], xAxis[1], xAxis[2], 0,
    yAxis[0], yAxis[1], yAxis[2], 0,
    zAxis[0], zAxis[1], zAxis[2], 0,
    px, py, pz, 1,
  );
  return m;
}

function getWorldTransformFromMatrix(m: mat4): {
  position: [number, number, number];
  quaternion: [number, number, number, number];
  matrix: number[];
} {
  const pos = vec3.create();
  const q = quat.create();
  mat4.getTranslation(pos, m);
  mat4.getRotation(q, m);
  quat.normalize(q, q);

  return {
    position: [pos[0], pos[1], pos[2]],
    quaternion: [q[0], q[1], q[2], q[3]],
    matrix: Array.from(m),
  };
}

function solveConnectorsWorld(
  partWorldMatrix: mat4,
  def: PartDefinition,
): Record<string, SolvedConnector> {
  const result: Record<string, SolvedConnector> = {};

  for (const conn of def.connectors) {
    const localMat = buildConnectorLocalMatrix(conn);
    const worldMat = mat4.create();
    mat4.multiply(worldMat, partWorldMatrix, localMat);

    // Column 3 = position, Column 2 = world Z axis, Column 1 = world Y axis
    const worldPosition: [number, number, number] = [worldMat[12], worldMat[13], worldMat[14]];
    const axis = vec3.fromValues(worldMat[8], worldMat[9], worldMat[10]);
    vec3.normalize(axis, axis);
    const up = vec3.fromValues(worldMat[4], worldMat[5], worldMat[6]);
    vec3.normalize(up, up);

    result[conn.id] = {
      id: conn.id,
      type: conn.type,
      worldPosition,
      worldAxis: [axis[0], axis[1], axis[2]],
      worldUp: [up[0], up[1], up[2]],
    };
  }

  return result;
}

/**
 * Resolves world transforms and connector poses for every placed part via parent-child traversal.
 */
export function solveSceneGraph(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
): SolvedScene {
  const solved: SolvedScene = {};
  const worldMatrices: Record<string, mat4> = {};
  const visiting = new Set<string>();

  function resolvePart(instanceId: string): mat4 | null {
    if (worldMatrices[instanceId]) {
      return worldMatrices[instanceId];
    }
    if (visiting.has(instanceId)) {
      return null; // Cycle guard
    }

    const part = parts[instanceId];
    if (!part) return null;

    const def = catalog[part.partTypeId];
    if (!def) return null;

    visiting.add(instanceId);
    let worldMat: mat4;

    if (!part.parentConnection) {
      worldMat = mat4.create();
      if (part.rootTransform) {
        const q = quat.fromValues(
          part.rootTransform.quaternion[0],
          part.rootTransform.quaternion[1],
          part.rootTransform.quaternion[2],
          part.rootTransform.quaternion[3],
        );
        const t = vec3.fromValues(
          part.rootTransform.position[0],
          part.rootTransform.position[1],
          part.rootTransform.position[2],
        );
        mat4.fromRotationTranslation(worldMat, q, t);
      }
    } else {
      const pc = part.parentConnection;
      const parentPart = parts[pc.parentInstanceId];
      const parentDef = parentPart ? catalog[parentPart.partTypeId] : undefined;
      const parentWorld = parentPart ? resolvePart(pc.parentInstanceId) : null;

      const parentConnDef = parentDef?.connectors.find((c) => c.id === pc.parentConnectorId);
      const myConnDef = def.connectors.find((c) => c.id === pc.myConnectorId);

      if (!parentWorld || !parentConnDef || !myConnDef) {
        // Fallback to identity if parent reference is broken
        worldMat = mat4.create();
      } else {
        const tParentConn = buildConnectorLocalMatrix(parentConnDef);
        const tMyConn = buildConnectorLocalMatrix(myConnDef);
        const tMyConnInv = mat4.create();
        mat4.invert(tMyConnInv, tMyConn);

        const tPc = mat4.create();
        mat4.multiply(tPc, parentWorld, tParentConn);

        const tConn = mat4.create();
        mat4.translate(tConn, tConn, [0, 0, pc.slideOffset]);
        mat4.rotateZ(tConn, tConn, pc.angleOffset);
        if (pc.flipped) {
          mat4.rotateY(tConn, tConn, Math.PI);
        }

        worldMat = mat4.create();
        mat4.multiply(worldMat, tPc, tConn);
        mat4.multiply(worldMat, worldMat, tMyConnInv);
      }
    }

    visiting.delete(instanceId);
    worldMatrices[instanceId] = worldMat;
    solved[instanceId] = {
      instanceId,
      worldTransform: getWorldTransformFromMatrix(worldMat),
      connectors: solveConnectorsWorld(worldMat, def),
    };

    return worldMat;
  }

  for (const instanceId of Object.keys(parts)) {
    resolvePart(instanceId);
  }

  return solved;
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
    nextParts[parentId].rootTransform = undefined;
    nextParts[parentId].parentConnection = {
      parentInstanceId: childId,
      parentConnectorId: oldPc.myConnectorId,
      myConnectorId: oldPc.parentConnectorId,
      jointType: oldPc.jointType,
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
