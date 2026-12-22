import type {
  MindstormsPort,
  MindstormsProgramState,
  MindstormsProgramStep,
} from '../types/cad';

export const MINDSTORMS_PORTS: MindstormsPort[] = ['A', 'B', 'C', 'D'];

export type MindstormsPresetId = 'swing' | 'sequence' | 'sensor_rhythm';

let stepSeq = 1;
export function nextMindstormsStepId(): string {
  return `ms_step_${Date.now()}_${stepSeq++}`;
}

export function createMindstormsPresetSteps(preset: MindstormsPresetId): MindstormsProgramStep[] {
  switch (preset) {
    case 'swing':
      return [
        { id: nextMindstormsStepId(), kind: 'hub_display', message: 'SWING FWD' },
        { id: nextMindstormsStepId(), kind: 'motor_run', port: 'A', speedRpm: 60, durationSec: 1.5 },
        { id: nextMindstormsStepId(), kind: 'motor_stop', port: 'A', durationSec: 0.3 },
        { id: nextMindstormsStepId(), kind: 'hub_display', message: 'SWING REV' },
        { id: nextMindstormsStepId(), kind: 'motor_run', port: 'A', speedRpm: -60, durationSec: 1.5 },
        { id: nextMindstormsStepId(), kind: 'motor_stop', port: 'A', durationSec: 0.3 },
      ];
    case 'sequence':
      return [
        { id: nextMindstormsStepId(), kind: 'hub_display', message: 'PORT A ON' },
        { id: nextMindstormsStepId(), kind: 'motor_run', port: 'A', speedRpm: 75, durationSec: 1.5 },
        { id: nextMindstormsStepId(), kind: 'hub_display', message: 'PORT B ON' },
        { id: nextMindstormsStepId(), kind: 'motor_run', port: 'B', speedRpm: -60, durationSec: 1.5 },
        { id: nextMindstormsStepId(), kind: 'wait', durationSec: 0.8 },
        { id: nextMindstormsStepId(), kind: 'motor_stop', port: 'A', durationSec: 0.1 },
        { id: nextMindstormsStepId(), kind: 'motor_stop', port: 'B', durationSec: 0.1 },
        { id: nextMindstormsStepId(), kind: 'hub_display', message: 'DONE' },
      ];
    case 'sensor_rhythm':
      return [
        { id: nextMindstormsStepId(), kind: 'hub_display', message: 'SCAN...' },
        { id: nextMindstormsStepId(), kind: 'motor_angle', port: 'A', speedRpm: 90, targetDeg: 90 },
        { id: nextMindstormsStepId(), kind: 'wait', durationSec: 0.5 },
        { id: nextMindstormsStepId(), kind: 'hub_display', message: 'DETECTED!' },
        { id: nextMindstormsStepId(), kind: 'motor_angle', port: 'A', speedRpm: 90, targetDeg: -90 },
        { id: nextMindstormsStepId(), kind: 'wait', durationSec: 0.5 },
      ];
  }
}

export function createInitialMindstormsProgram(): MindstormsProgramState {
  return {
    running: false,
    loop: true,
    portBindings: { A: null, B: null, C: null, D: null },
    steps: createMindstormsPresetSteps('swing'),
    activeStepIndex: 0,
    stepElapsedSec: 0,
    displayText: 'READY',
  };
}

export interface MindstormsTickOutput {
  nextState: MindstormsProgramState;
  portCommands: Partial<Record<MindstormsPort, { enabled: boolean; speedRpm: number }>>;
}

function getStepDurationSec(step: MindstormsProgramStep): number {
  if (step.kind === 'hub_display') return 0.05;
  if (step.kind === 'motor_angle') {
    const speed = Math.max(10, Math.abs(step.speedRpm ?? 60));
    const deg = Math.abs(step.targetDeg ?? 90);
    // 1 RPM = 6 deg/sec
    return Math.max(0.15, deg / (speed * 6));
  }
  return Math.max(0.05, step.durationSec ?? 0.5);
}

/**
 * Advances the Mindstorms step program by `dtSec` and emits motor commands for any triggered steps.
 */
export function stepMindstormsProgram(
  state: MindstormsProgramState,
  dtSec: number,
): MindstormsTickOutput {
  if (!state.running || state.steps.length === 0) {
    return { nextState: state, portCommands: {} };
  }

  let idx = Math.max(0, Math.min(state.activeStepIndex, state.steps.length - 1));
  let elapsed = state.stepElapsedSec + Math.max(0, dtSec);
  let displayText = state.displayText;
  let running: boolean = state.running;
  const portCommands: Partial<Record<MindstormsPort, { enabled: boolean; speedRpm: number }>> = {};

  const applyStepStart = (step: MindstormsProgramStep) => {
    if (step.kind === 'hub_display') {
      displayText = step.message ?? '';
    } else if (step.kind === 'motor_run' && step.port) {
      const speed = step.speedRpm ?? 60;
      portCommands[step.port] = { enabled: speed !== 0, speedRpm: speed };
    } else if (step.kind === 'motor_angle' && step.port) {
      const mag = Math.max(10, Math.abs(step.speedRpm ?? 60));
      const sign = (step.targetDeg ?? 90) >= 0 ? 1 : -1;
      portCommands[step.port] = { enabled: true, speedRpm: sign * mag };
    } else if (step.kind === 'motor_stop' && step.port) {
      portCommands[step.port] = { enabled: false, speedRpm: 0 };
    }
  };

  if (state.stepElapsedSec === 0) {
    applyStepStart(state.steps[idx]);
  }

  let guard = 0;
  while (running && guard < 16) {
    guard += 1;
    const cur = state.steps[idx];
    const dur = getStepDurationSec(cur);
    if (elapsed < dur) break;

    // On motor_angle completion, stop that port automatically
    if (cur.kind === 'motor_angle' && cur.port) {
      portCommands[cur.port] = { enabled: false, speedRpm: 0 };
    }

    elapsed -= dur;
    idx += 1;
    if (idx >= state.steps.length) {
      if (state.loop) {
        idx = 0;
      } else {
        running = false;
        idx = state.steps.length - 1;
        elapsed = 0;
        displayText = 'STOPPED';
        break;
      }
    }
    applyStepStart(state.steps[idx]);
  }

  return {
    nextState: {
      ...state,
      running,
      activeStepIndex: idx,
      stepElapsedSec: elapsed,
      displayText,
    },
    portCommands,
  };
}
