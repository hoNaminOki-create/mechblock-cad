import { vec3 } from 'gl-matrix';
import type {
  MotionDriver,
  MotionFrameResult,
  PartDefinition,
  PlacedPart,
} from '../types/cad';
import { normalizeAngle, solveSliderCrank, solveTwoLinkMate } from './mateSolver';
import { solveSceneGraph } from './sceneGraph';

const AXIS_PARALLEL_DOT = 0.995;
const GEAR_AXIAL_TOLERANCE_MM = 5.0;
const GEAR_RADIAL_TOLERANCE_MM = 0.65;

export function computeDriverDeltaRad(driver: MotionDriver, timeSec: number): number {
  if (!driver.enabled) return 0;
  const omega = (driver.rpm * 2 * Math.PI) / 60;
  return driver.direction * omega * timeSec;
}

interface GearNode {
  instanceId: string;
  teeth: number;
  pitchRadius: number;
  position: vec3;
  axis: vec3;
}

function getEffectiveGearDelta(
  gearId: string,
  parts: Record<string, PlacedPart>,
  drivenDeltas: Record<string, number>,
  baseSolved: ReturnType<typeof solveSceneGraph>,
  gearAxis: vec3,
): number {
  let total = 0;
  let curId: string | undefined = gearId;
  const visited = new Set<string>();

  while (curId && !visited.has(curId)) {
    visited.add(curId);
    const delta = drivenDeltas[curId];
    if (delta !== undefined && delta !== 0) {
      const p = parts[curId];
      const pc = p?.parentConnection;
      if (pc) {
        const pivotAxisArr = baseSolved[pc.parentInstanceId]?.connectors[pc.parentConnectorId]?.worldAxis;
        if (pivotAxisArr) {
          const pivotAxis = vec3.fromValues(...pivotAxisArr);
          const dot = vec3.dot(pivotAxis, gearAxis);
          if (Math.abs(dot) > AXIS_PARALLEL_DOT) {
            total += delta * (dot >= 0 ? 1 : -1);
          }
        }
      }
    }
    curId = parts[curId]?.parentConnection?.parentInstanceId;
  }

  return total;
}

/**
 * Computes the complete kinematic state of the assembly at `timeSec`:
 * 1. Applies all enabled MotionDrivers.
 * 2. Propagates rotation across meshing gear pairs via BFS.
 * 3. Solves all closed-loop secondary constraints (4-bar & slider-crank).
 */
export function solveMotionFrame(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  timeSec: number,
): MotionFrameResult {
  const workingParts: Record<string, PlacedPart> = {};
  for (const [id, p] of Object.entries(parts)) {
    workingParts[id] = {
      ...p,
      parentConnection: p.parentConnection ? { ...p.parentConnection } : null,
    };
  }

  const warnings: string[] = [];
  const drivenDeltas: Record<string, number> = {};

  // 1. Apply enabled drivers
  for (const part of Object.values(workingParts)) {
    if (part.driver?.enabled && part.parentConnection) {
      const delta = computeDriverDeltaRad(part.driver, timeSec);
      part.parentConnection.angleOffset = normalizeAngle(
        part.parentConnection.angleOffset + delta,
      );
      drivenDeltas[part.instanceId] = delta;
    }
  }

  // 2. Automatic gear mesh propagation
  const baseSolved = solveSceneGraph(parts, catalog);
  const gearNodes: GearNode[] = [];

  for (const part of Object.values(parts)) {
    const def = catalog[part.partTypeId];
    const solvedPart = baseSolved[part.instanceId];
    if (!def || !solvedPart) continue;

    for (const connDef of def.connectors) {
      if (connDef.type === 'GEAR' && connDef.gearParams) {
        const sc = solvedPart.connectors[connDef.id];
        if (!sc) continue;
        gearNodes.push({
          instanceId: part.instanceId,
          teeth: connDef.gearParams.teeth,
          pitchRadius: connDef.gearParams.pitchRadius,
          position: vec3.fromValues(...sc.worldPosition),
          axis: vec3.normalize(vec3.create(), vec3.fromValues(...sc.worldAxis)),
        });
      }
    }
  }

  if (gearNodes.length > 1) {
    const gearDeltas: Record<string, number> = {};
    const queue: GearNode[] = [];

    for (const node of gearNodes) {
      const eff = getEffectiveGearDelta(node.instanceId, parts, drivenDeltas, baseSolved, node.axis);
      if (Math.abs(eff) > 1e-9) {
        gearDeltas[node.instanceId] = eff;
        queue.push(node);
      }
    }

    while (queue.length > 0) {
      const cur = queue.shift()!;
      const curDelta = gearDeltas[cur.instanceId];

      for (const neighbor of gearNodes) {
        if (neighbor.instanceId === cur.instanceId) continue;
        if (gearDeltas[neighbor.instanceId] !== undefined) continue;

        const axisDot = vec3.dot(cur.axis, neighbor.axis);
        if (Math.abs(axisDot) < AXIS_PARALLEL_DOT) continue;

        const diff = vec3.sub(vec3.create(), neighbor.position, cur.position);
        const axialOffset = Math.abs(vec3.dot(diff, cur.axis));
        if (axialOffset > GEAR_AXIAL_TOLERANCE_MM) continue;

        const perp = vec3.scaleAndAdd(
          vec3.create(),
          diff,
          cur.axis,
          -vec3.dot(diff, cur.axis),
        );
        const centerDist = vec3.length(perp);
        const expectedDist = cur.pitchRadius + neighbor.pitchRadius;

        if (Math.abs(centerDist - expectedDist) > GEAR_RADIAL_TOLERANCE_MM) continue;

        const ratio = cur.teeth / neighbor.teeth;
        const axisSign = axisDot >= 0 ? 1 : -1;
        const neighborDelta = -curDelta * ratio * axisSign;
        gearDeltas[neighbor.instanceId] = neighborDelta;

        const nPart = workingParts[neighbor.instanceId];
        if (nPart?.parentConnection) {
          nPart.parentConnection.angleOffset = normalizeAngle(
            nPart.parentConnection.angleOffset + neighborDelta,
          );
        }
        queue.push(neighbor);
      }
    }
  }

  // 3. Iterative multi-joint relaxation for closed-loop secondary constraints
  const constrainedParts = Object.values(workingParts).filter(
    (p) => p.secondaryConstraints.length > 0,
  );
  if (constrainedParts.length > 0) {
    const MAX_JOINT_ITERATIONS = 6;
    let finalPassWarnings: string[] = [];

    for (let iter = 0; iter < MAX_JOINT_ITERATIONS; iter++) {
      let maxDelta = 0;
      const passWarnings: string[] = [];

      for (const part of constrainedParts) {
        for (const constraint of part.secondaryConstraints) {
          if (constraint.kind === 'slider_mate') {
            const res = solveSliderCrank(
              workingParts,
              catalog,
              { instanceId: part.instanceId, connectorId: constraint.myConnectorId },
              { instanceId: constraint.targetInstanceId, connectorId: constraint.targetConnectorId },
              constraint.solutionIndex ?? 0,
            );
            if (!res.ok) {
              passWarnings.push(res.reason);
            } else {
              const rodPart = workingParts[res.rodInstanceId];
              const pistonPart = workingParts[res.pistonInstanceId];
              if (rodPart?.parentConnection) {
                maxDelta = Math.max(
                  maxDelta,
                  Math.abs(rodPart.parentConnection.angleOffset - res.rodAngleOffset),
                );
                rodPart.parentConnection.angleOffset = res.rodAngleOffset;
              }
              if (pistonPart?.parentConnection) {
                maxDelta = Math.max(
                  maxDelta,
                  Math.abs(pistonPart.parentConnection.slideOffset - res.pistonSlideOffset),
                );
                pistonPart.parentConnection.slideOffset = res.pistonSlideOffset;
              }
            }
          } else {
            const res = solveTwoLinkMate(
              workingParts,
              catalog,
              { instanceId: part.instanceId, connectorId: constraint.myConnectorId },
              { instanceId: constraint.targetInstanceId, connectorId: constraint.targetConnectorId },
              constraint.solutionIndex ?? 0,
            );
            if (!res.ok) {
              passWarnings.push(res.reason);
            } else {
              for (const upd of res.updates) {
                const target = workingParts[upd.instanceId];
                if (target?.parentConnection) {
                  maxDelta = Math.max(
                    maxDelta,
                    Math.abs(target.parentConnection.angleOffset - upd.angleOffset),
                  );
                  target.parentConnection.angleOffset = upd.angleOffset;
                }
              }
            }
          }
        }
      }

      finalPassWarnings = passWarnings;
      if (maxDelta < 1e-6) {
        break;
      }
    }

    warnings.push(...finalPassWarnings);
  }

  const solvedScene = solveSceneGraph(workingParts, catalog);
  const activeAnglesRad: Record<string, number> = {};
  const activeSlidesMm: Record<string, number> = {};

  for (const p of Object.values(workingParts)) {
    if (p.parentConnection) {
      activeAnglesRad[p.instanceId] = p.parentConnection.angleOffset;
      activeSlidesMm[p.instanceId] = p.parentConnection.slideOffset;
    }
  }

  return {
    solvedScene,
    activeAnglesRad,
    activeSlidesMm,
    warnings,
  };
}
