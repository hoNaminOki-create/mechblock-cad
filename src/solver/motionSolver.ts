import { computeAssembly, computeDriverDeltaRad } from '../engine/kinematicsSolver';
import type {
  MotionFrameResult,
  PartDefinition,
  PlacedPart,
} from '../types/cad';

export { computeDriverDeltaRad };

/**
 * Computes the complete kinematic state of the assembly at `timeSec`
 * via the unified computeAssembly pipeline.
 */
export function solveMotionFrame(
  parts: Record<string, PlacedPart>,
  catalog: Record<string, PartDefinition>,
  timeSec: number,
): MotionFrameResult {
  const result = computeAssembly(parts, catalog, {
    timeSec,
    seedBranches: true,
  });

  return {
    solvedScene: result.solvedScene,
    activeAnglesRad: result.activeAnglesRad,
    activeSlidesMm: result.activeSlidesMm,
    warnings: result.warnings,
  };
}
