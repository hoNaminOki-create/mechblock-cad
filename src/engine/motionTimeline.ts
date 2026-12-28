import type {
  AssemblyComputeResult,
  JointType,
  PartDefinition,
  PlacedPart,
  SolvedScene,
} from '../types/cad';
import { isMotorPart } from '../catalog/partsCatalog';
import {
  computeAssembly,
  counterRotateCoaxialFreeChildren,
  propagateCoaxialHingeDelta,
  propagateManualGearDelta,
  resolveCoaxialDriveTarget,
} from './kinematicsSolver';

export type MotionTrackProperty = 'rotation_deg' | 'slide_mm';
export type MotionTrackEasing = 'linear' | 'ease_in_out';
export type MotionTrackInputMode = 'speed' | 'delta';

export interface MotionTimelineTrack {
  id: string;
  instanceId: string;
  property: MotionTrackProperty;
  startSec: number;
  endSec: number;
  fromValue: number;
  toValue: number;
  easing: MotionTrackEasing;
  inputMode?: MotionTrackInputMode;
  speedPerSec?: number;
  enabled?: boolean;
  color?: string;
  label?: string;
}

export interface MotionTimelineApplyResult {
  parts: Record<string, PlacedPart>;
  lockedInstanceIds: Set<string>;
  activeTrackIds: string[];
}

export interface MovableJointCandidate {
  instanceId: string;
  label: string;
  jointType: JointType;
  defaultProperty: MotionTrackProperty;
  supportedProperties: MotionTrackProperty[];
  viaMotorId?: string;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Normalizes a track's timing bounds and keeps `speedPerSec` and `toValue` synchronized.
 */
export function normalizeMotionTrack(track: MotionTimelineTrack): MotionTimelineTrack {
  const rawStart = Number.isFinite(track.startSec) ? track.startSec : 0;
  const rawEnd = Number.isFinite(track.endSec) ? track.endSec : rawStart + 1;
  const startSec = Math.max(0, round3(rawStart));
  const endSec = Math.max(round3(startSec + 0.05), round3(rawEnd));
  const duration = endSec - startSec;
  const fromValue = Number.isFinite(track.fromValue) ? round3(track.fromValue) : 0;
  let toValue = Number.isFinite(track.toValue) ? round3(track.toValue) : 0;
  let speedPerSec = track.speedPerSec;

  if (
    track.inputMode === 'speed' &&
    typeof speedPerSec === 'number' &&
    Number.isFinite(speedPerSec)
  ) {
    speedPerSec = round3(speedPerSec);
    toValue = round3(fromValue + speedPerSec * duration);
  } else if (duration > 1e-6) {
    speedPerSec = round3((toValue - fromValue) / duration);
  } else {
    speedPerSec = 0;
  }

  return {
    ...track,
    startSec,
    endSec,
    fromValue,
    toValue,
    speedPerSec,
  };
}

/**
 * Evaluates a single motion timeline track value at `timeSec`.
 * Clamps to `fromValue` before `startSec` and `toValue` after `endSec`.
 */
export function evaluateTrackValue(track: MotionTimelineTrack, timeSec: number): number {
  const start = Math.min(track.startSec, track.endSec);
  const end = Math.max(track.startSec, track.endSec);
  if (timeSec <= start) return track.fromValue;
  if (timeSec >= end || end - start < 1e-6) return track.toValue;
  const rawU = Math.max(0, Math.min(1, (timeSec - start) / (end - start)));
  const u = track.easing === 'ease_in_out' ? rawU * rawU * (3 - 2 * rawU) : rawU;
  return track.fromValue + (track.toValue - track.fromValue) * u;
}

/**
 * Applies all enabled motion timeline tracks additively at `timeSec`,
 * locking timeline-controlled joints so closed-loop IK respects commanded values,
 * and propagating rotation deltas through coaxial hinges and meshed gear trains.
 */
export function applyMotionTimelineDetailed(
  parts: Record<string, PlacedPart>,
  tracks: MotionTimelineTrack[],
  timeSec: number,
  catalog: Record<string, PartDefinition>,
): MotionTimelineApplyResult {
  const lockedInstanceIds = new Set<string>();
  const activeTrackIds: string[] = [];

  if (tracks.length === 0) {
    return { parts, lockedInstanceIds, activeTrackIds };
  }

  let working: Record<string, PlacedPart> = { ...parts };
  const rotationDeltasByPart = new Map<string, number>();

  for (const track of tracks) {
    if (track.enabled === false) continue;
    const orig = working[track.instanceId];
    if (!orig?.parentConnection) continue;

    lockedInstanceIds.add(track.instanceId);
    const start = Math.min(track.startSec, track.endSec);
    const end = Math.max(track.startSec, track.endSec);
    if (timeSec >= start && timeSec <= end) {
      activeTrackIds.push(track.id);
    }

    const value = evaluateTrackValue(track, timeSec);
    if (Math.abs(value) < 1e-9) continue;

    const cloned: PlacedPart = {
      ...orig,
      parentConnection: { ...orig.parentConnection },
    };
    if (track.property === 'rotation_deg') {
      const deltaRad = (value * Math.PI) / 180;
      cloned.parentConnection!.angleOffset += deltaRad;
      rotationDeltasByPart.set(
        track.instanceId,
        (rotationDeltasByPart.get(track.instanceId) ?? 0) + deltaRad,
      );
    } else {
      cloned.parentConnection!.slideOffset += value;
    }
    working[track.instanceId] = cloned;
  }

  for (const [instanceId, deltaRad] of rotationDeltasByPart.entries()) {
    if (Math.abs(deltaRad) < 1e-9) continue;
    working = counterRotateCoaxialFreeChildren(working, catalog, instanceId, deltaRad).parts;
    working = propagateCoaxialHingeDelta(working, catalog, instanceId, deltaRad).parts;
    working = propagateManualGearDelta(working, catalog, instanceId, deltaRad);
  }

  return { parts: working, lockedInstanceIds, activeTrackIds };
}

/**
 * Applies all motion timeline tracks to a cloned `parts` record at `timeSec`,
 * propagating rotation deltas through meshed gear trains.
 */
export function applyMotionTimelineAtTime(
  parts: Record<string, PlacedPart>,
  tracks: MotionTimelineTrack[],
  timeSec: number,
  catalog: Record<string, PartDefinition>,
): Record<string, PlacedPart> {
  return applyMotionTimelineDetailed(parts, tracks, timeSec, catalog).parts;
}

/**
 * Evaluates a full assembly frame for timeline mode at `timeSec`.
 * Passes `timeSec: 0` to `computeAssembly` so `part.driver` does not double-rotate
 * timeline-controlled joints, and locks every enabled track's target joint for IK.
 */
export function computeTimelineAssembly(
  parts: Record<string, PlacedPart>,
  tracks: MotionTimelineTrack[],
  timeSec: number,
  catalog: Record<string, PartDefinition>,
  options?: { prevResult?: AssemblyComputeResult | null },
): AssemblyComputeResult {
  const detailed = applyMotionTimelineDetailed(parts, tracks, timeSec, catalog);
  const prev = options?.prevResult ?? null;

  if (prev && timeSec > 0) {
    const skipWarmIds = new Set<string>(detailed.lockedInstanceIds);
    for (const [id, p] of Object.entries(detailed.parts)) {
      const def = catalog[p.partTypeId];
      if (def?.connectors.some((c) => c.type === 'GEAR')) {
        skipWarmIds.add(id);
        const driveTarget = resolveCoaxialDriveTarget(
          id,
          detailed.parts,
          catalog,
          prev.solvedScene,
        );
        if (driveTarget) skipWarmIds.add(driveTarget);
      }
    }
    const warmOverrides: Record<string, { angleOffset?: number; slideOffset?: number }> = {};
    for (const [id, p] of Object.entries(detailed.parts)) {
      if (!p.parentConnection || skipWarmIds.has(id)) continue;
      warmOverrides[id] = {
        angleOffset: prev.activeAnglesRad[id] ?? p.parentConnection.angleOffset,
        slideOffset: prev.activeSlidesMm[id] ?? p.parentConnection.slideOffset,
      };
    }
    const warmRes = computeAssembly(detailed.parts, catalog, {
      timeSec: 0,
      lockedInstanceIds: detailed.lockedInstanceIds,
      seedBranches: false,
      initialStateOverrides: warmOverrides,
      maxIterations: 15,
    });
    if (warmRes.residualErrorMm <= 0.05) {
      return warmRes;
    }
  }

  return computeAssembly(detailed.parts, catalog, {
    timeSec: 0,
    lockedInstanceIds: detailed.lockedInstanceIds,
    seedBranches: true,
  });
}

/**
 * Returns deduplicated movable joint targets suitable for motion timeline tracks,
 * including axles/shafts resolved from motors.
 */
export function getMovableJointCandidates(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  solvedScene: SolvedScene,
): MovableJointCandidate[] {
  const byId = new Map<string, MovableJointCandidate>();
  const allParts = Object.values(parts);

  // First include directly movable connected parts
  for (const part of allParts) {
    if (!part.parentConnection || part.grounded) continue;
    const def = catalog[part.partTypeId];
    const jt: JointType = part.parentConnection.jointType ?? 'rigid';
    const supportedProperties: MotionTrackProperty[] =
      jt === 'cylindrical'
        ? ['rotation_deg', 'slide_mm']
        : jt === 'slider'
          ? ['slide_mm']
          : ['rotation_deg'];
    const defaultProperty: MotionTrackProperty =
      jt === 'slider' ? 'slide_mm' : 'rotation_deg';
    byId.set(part.instanceId, {
      instanceId: part.instanceId,
      label: def?.name ?? part.partTypeId,
      jointType: jt,
      defaultProperty,
      supportedProperties,
    });
  }

  // Annotate candidates that are driven by a motor for easier identification
  for (const part of allParts) {
    const def = catalog[part.partTypeId];
    if (!isMotorPart(def)) continue;
    const targetId = resolveCoaxialDriveTarget(part.instanceId, parts, catalog, solvedScene);
    if (!targetId) continue;
    const target = parts[targetId];
    if (!target?.parentConnection || target.grounded) continue;
    const existing = byId.get(targetId);
    const targetDef = catalog[target.partTypeId];
    const baseLabel = targetDef?.name ?? target.partTypeId;
    if (existing) {
      if (!existing.viaMotorId) {
        existing.viaMotorId = part.instanceId;
        existing.label = `${baseLabel} (${def?.name ?? 'モーター'})`;
      }
    } else {
      byId.set(targetId, {
        instanceId: targetId,
        label: `${baseLabel} (${def?.name ?? 'モーター'})`,
        jointType: target.parentConnection.jointType ?? 'rigid',
        defaultProperty:
          target.parentConnection.jointType === 'slider' ? 'slide_mm' : 'rotation_deg',
        supportedProperties:
          target.parentConnection.jointType === 'cylindrical'
            ? ['rotation_deg', 'slide_mm']
            : target.parentConnection.jointType === 'slider'
              ? ['slide_mm']
              : ['rotation_deg'],
        viaMotorId: part.instanceId,
      });
    }
  }

  // Sort: motor-driven first, then revolute/cylindrical/slider, then rigid
  const rank = (c: MovableJointCandidate): number => {
    if (c.viaMotorId) return 0;
    if (c.jointType === 'revolute') return 1;
    if (c.jointType === 'cylindrical') return 2;
    if (c.jointType === 'slider') return 3;
    return 4;
  };
  return Array.from(byId.values()).sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, 'ja'));
}

/**
 * Returns the set of instanceIds whose drive is currently turned ON (`driver.enabled === true`),
 * including child axles plugged into a driven motor's `motorOutput` connector.
 * Fast allocation-free check when `solvedScene` is omitted.
 */
export function getDrivenInstanceIdSet(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  solvedScene?: SolvedScene,
): Set<string> {
  const driven = new Set<string>();
  const allParts = Object.values(parts);

  for (const part of allParts) {
    if (!part.driver?.enabled) continue;
    if (part.parentConnection && !part.grounded) {
      driven.add(part.instanceId);
    }
    const def = catalog[part.partTypeId];
    if (isMotorPart(def) || def?.connectors.some((c) => c.motorOutput)) {
      if (solvedScene) {
        const targetId = resolveCoaxialDriveTarget(part.instanceId, parts, catalog, solvedScene);
        const target = targetId ? parts[targetId] : undefined;
        if (target?.parentConnection && !target.grounded) {
          driven.add(target.instanceId);
        }
      } else {
        for (const child of allParts) {
          if (child.parentConnection?.parentInstanceId !== part.instanceId) continue;
          const pConn = def?.connectors.find(
            (c) => c.id === child.parentConnection!.parentConnectorId,
          );
          if (pConn?.motorOutput && !child.grounded) {
            driven.add(child.instanceId);
          }
        }
      }
    }
  }

  return driven;
}

/**
 * Returns deduplicated joint targets whose drive is currently turned ON (`driver.enabled === true`),
 * suitable for the Motion Study Timeline Editor and RenderModal.
 */
export function getDrivenJointCandidates(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  solvedScene: SolvedScene,
): MovableJointCandidate[] {
  const byId = new Map<string, MovableJointCandidate>();
  const allParts = Object.values(parts);

  const register = (instanceId: string, viaMotorId?: string, motorName?: string) => {
    const part = parts[instanceId];
    if (!part?.parentConnection || part.grounded) return;
    const def = catalog[part.partTypeId];
    const jt: JointType = part.parentConnection.jointType ?? 'rigid';
    const baseLabel = def?.name ?? part.partTypeId;
    const existing = byId.get(instanceId);
    if (existing) {
      if (viaMotorId && !existing.viaMotorId) {
        existing.viaMotorId = viaMotorId;
        existing.label = `${baseLabel} (${motorName ?? 'モーター'})`;
      }
      return;
    }
    const supportedProperties: MotionTrackProperty[] =
      jt === 'cylindrical'
        ? ['rotation_deg', 'slide_mm']
        : jt === 'slider'
          ? ['slide_mm']
          : ['rotation_deg'];
    const defaultProperty: MotionTrackProperty =
      jt === 'slider' ? 'slide_mm' : 'rotation_deg';
    byId.set(instanceId, {
      instanceId,
      label: viaMotorId ? `${baseLabel} (${motorName ?? 'モーター'})` : baseLabel,
      jointType: jt,
      defaultProperty,
      supportedProperties,
      viaMotorId,
    });
  };

  for (const part of allParts) {
    if (!part.driver?.enabled) continue;
    const def = catalog[part.partTypeId];
    if (isMotorPart(def) || def?.connectors.some((c) => c.motorOutput)) {
      const targetId = resolveCoaxialDriveTarget(part.instanceId, parts, catalog, solvedScene);
      if (targetId) {
        register(targetId, part.instanceId, def?.name ?? 'モーター');
      }
    }
    register(part.instanceId);
  }

  // Also annotate driven axles attached to a motor (even if drive is toggled on the axle itself)
  for (const part of allParts) {
    const def = catalog[part.partTypeId];
    if (!isMotorPart(def)) continue;
    const targetId = resolveCoaxialDriveTarget(part.instanceId, parts, catalog, solvedScene);
    if (!targetId) continue;
    const existing = byId.get(targetId);
    if (existing && !existing.viaMotorId) {
      const targetDef = catalog[parts[targetId]?.partTypeId];
      existing.viaMotorId = part.instanceId;
      existing.label = `${targetDef?.name ?? targetId} (${def?.name ?? 'モーター'})`;
    }
  }

  const rank = (c: MovableJointCandidate): number => {
    if (c.viaMotorId) return 0;
    if (c.jointType === 'revolute') return 1;
    if (c.jointType === 'cylindrical') return 2;
    if (c.jointType === 'slider') return 3;
    return 4;
  };
  return Array.from(byId.values()).sort(
    (a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, 'ja'),
  );
}
