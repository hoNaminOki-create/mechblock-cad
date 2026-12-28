import type * as THREE from 'three';
import type { AssemblyComputeResult, PlacedPart } from '../types/cad';

export const partGroupRegistry = new Map<string, THREE.Group>();

export type LiveMotionListener = (timeSec: number, warnings: string[]) => void;

export interface LiveMotionBridgeState {
  active: boolean;
  timeSec: number;
  computedAssembly: AssemblyComputeResult | null;
  sourcePartsRef: Record<string, PlacedPart> | null;
  listeners: Set<LiveMotionListener>;
  lastNotifyMs: number;
  lastWarningsKey: string;
}

export const liveMotionBridge: LiveMotionBridgeState = {
  active: false,
  timeSec: 0,
  computedAssembly: null,
  sourcePartsRef: null,
  listeners: new Set<LiveMotionListener>(),
  lastNotifyMs: 0,
  lastWarningsKey: '',
};

export function setLiveMotionFrame(
  timeSec: number,
  computedAssembly: AssemblyComputeResult,
  sourcePartsRef: Record<string, PlacedPart>,
): void {
  liveMotionBridge.active = true;
  liveMotionBridge.timeSec = timeSec;
  liveMotionBridge.computedAssembly = computedAssembly;
  liveMotionBridge.sourcePartsRef = sourcePartsRef;

  const solvedScene = computedAssembly.solvedScene;
  for (const [instanceId, group] of partGroupRegistry) {
    const solved = solvedScene[instanceId];
    if (!solved) continue;
    const p = solved.worldTransform.position;
    const q = solved.worldTransform.quaternion;
    group.position.set(p[0], p[1], p[2]);
    group.quaternion.set(q[0], q[1], q[2], q[3]);
  }

  if (liveMotionBridge.listeners.size > 0) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const warnings = computedAssembly.warnings;
    const warningsKey = warnings.join('\n');
    if (
      liveMotionBridge.lastNotifyMs === 0 ||
      warningsKey !== liveMotionBridge.lastWarningsKey ||
      now - liveMotionBridge.lastNotifyMs >= 66
    ) {
      liveMotionBridge.lastNotifyMs = now;
      liveMotionBridge.lastWarningsKey = warningsKey;
      for (const listener of liveMotionBridge.listeners) {
        listener(timeSec, warnings);
      }
    }
  }
}

export function clearLiveMotionFrame(): void {
  liveMotionBridge.active = false;
  liveMotionBridge.timeSec = 0;
  liveMotionBridge.computedAssembly = null;
  liveMotionBridge.sourcePartsRef = null;
  liveMotionBridge.lastNotifyMs = 0;
  liveMotionBridge.lastWarningsKey = '';
}

export function subscribeLiveMotion(cb: LiveMotionListener): () => void {
  liveMotionBridge.listeners.add(cb);
  return () => {
    liveMotionBridge.listeners.delete(cb);
  };
}
