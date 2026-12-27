import type { PartDefinition, PlacedPart } from '../types/cad';
import {
  counterRotateCoaxialFreeChildren,
  propagateCoaxialHingeDelta,
  propagateManualGearDelta,
} from './kinematicsSolver';

export type MotionTrackProperty = 'rotation_deg' | 'slide_mm';
export type MotionTrackEasing = 'linear' | 'ease_in_out';

export interface MotionTimelineTrack {
  id: string;
  instanceId: string;
  property: MotionTrackProperty;
  startSec: number;
  endSec: number;
  fromValue: number;
  toValue: number;
  easing: MotionTrackEasing;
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
 * Applies all motion timeline tracks to a cloned `parts` record at `timeSec`,
 * propagating rotation deltas through meshed gear trains.
 */
export function applyMotionTimelineAtTime(
  parts: Record<string, PlacedPart>,
  tracks: MotionTimelineTrack[],
  timeSec: number,
  catalog: Record<string, PartDefinition>,
): Record<string, PlacedPart> {
  if (tracks.length === 0) return parts;

  let working: Record<string, PlacedPart> = { ...parts };
  const rotationDeltasRad: Array<{ instanceId: string; deltaRad: number }> = [];

  for (const track of tracks) {
    const orig = working[track.instanceId];
    if (!orig?.parentConnection) continue;
    const value = evaluateTrackValue(track, timeSec);
    if (Math.abs(value) < 1e-9) continue;

    const cloned: PlacedPart = {
      ...orig,
      parentConnection: { ...orig.parentConnection },
    };
    if (track.property === 'rotation_deg') {
      const deltaRad = (value * Math.PI) / 180;
      cloned.parentConnection!.angleOffset += deltaRad;
      rotationDeltasRad.push({ instanceId: track.instanceId, deltaRad });
    } else {
      cloned.parentConnection!.slideOffset += value;
    }
    working[track.instanceId] = cloned;
  }

  for (const { instanceId, deltaRad } of rotationDeltasRad) {
    working = counterRotateCoaxialFreeChildren(working, catalog, instanceId, deltaRad).parts;
    working = propagateCoaxialHingeDelta(working, catalog, instanceId, deltaRad).parts;
    working = propagateManualGearDelta(working, catalog, instanceId, deltaRad);
  }

  return working;
}
