import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Cpu,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { isMotorPart, PARTS_CATALOG } from '../catalog/partsCatalog';
import { MINDSTORMS_PORTS, type MindstormsPresetId } from '../engine/mindstormsProgram';
import { useCadStore } from '../store/useCadStore';
import type { MindstormsPort, MindstormsStepKind } from '../types/cad';

const STEP_KIND_LABELS: Record<MindstormsStepKind, string> = {
  motor_run: 'モーター回転',
  motor_angle: '角度指定回転',
  wait: '待機',
  motor_stop: 'モーター停止',
  hub_display: '画面表示',
};

export function MotorControlPanel() {
  const [tab, setTab] = useState<'motors' | 'program'>('motors');

  const open = useCadStore((s) => s.motorControlPanelOpen);
  const parts = useCadStore((s) => s.parts);
  const program = useCadStore((s) => s.mindstormsProgram);
  const setOpen = useCadStore((s) => s.setMotorControlPanelOpen);
  const setMotorSpeed = useCadStore((s) => s.setMotorSpeed);
  const jogMotorAngle = useCadStore((s) => s.jogMotorAngle);
  const stopAllMotors = useCadStore((s) => s.stopAllMotors);
  const updateProgram = useCadStore((s) => s.updateMindstormsProgram);
  const setPortBinding = useCadStore((s) => s.setMindstormsPortBinding);
  const addStep = useCadStore((s) => s.addMindstormsStep);
  const updateStep = useCadStore((s) => s.updateMindstormsStep);
  const removeStep = useCadStore((s) => s.removeMindstormsStep);
  const moveStep = useCadStore((s) => s.moveMindstormsStep);
  const loadPreset = useCadStore((s) => s.loadMindstormsPreset);
  const startProgram = useCadStore((s) => s.startMindstormsProgram);
  const stopProgram = useCadStore((s) => s.stopMindstormsProgram);
  const spawnEv3Demo = useCadStore((s) => s.spawnEv3DemoAssembly);

  if (!open) return null;

  const motors = Object.values(parts).filter((p) => isMotorPart(PARTS_CATALOG[p.partTypeId]));
  const hubs = Object.values(parts).filter((p) => PARTS_CATALOG[p.partTypeId]?.mindstormsHub);

  const getPortForMotor = (instanceId: string): MindstormsPort | null => {
    for (const port of MINDSTORMS_PORTS) {
      if (program.portBindings[port] === instanceId) return port;
    }
    return null;
  };

  return (
    <aside className="fixed top-12 right-3 z-40 w-[340px] max-h-[calc(100vh-88px)] flex flex-col rounded-xl bg-white border border-neutral-300 shadow-2xl overflow-hidden text-neutral-900">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 bg-neutral-950 text-white shrink-0">
        <div className="flex items-center gap-1.5 text-xs font-bold">
          <Cpu className="w-4 h-4 text-red-400" />
          <span>モーター / マインドストーム</span>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-neutral-400 hover:text-white cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-2 border-b border-neutral-200 bg-neutral-100 text-xs font-medium shrink-0">
        <button
          type="button"
          onClick={() => setTab('motors')}
          className={`py-1.5 cursor-pointer ${
            tab === 'motors'
              ? 'bg-white text-red-600 border-b-2 border-red-600 font-semibold'
              : 'text-neutral-600 hover:text-neutral-950'
          }`}
        >
          モーター操作 ({motors.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('program')}
          className={`py-1.5 cursor-pointer ${
            tab === 'program'
              ? 'bg-white text-red-600 border-b-2 border-red-600 font-semibold'
              : 'text-neutral-600 hover:text-neutral-950'
          }`}
        >
          プログラム ({hubs.length > 0 ? 'Hub接続' : 'EV3'})
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
        {tab === 'motors' ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={stopAllMotors}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded bg-neutral-900 hover:bg-neutral-800 text-white font-semibold cursor-pointer"
              >
                <Square className="w-3 h-3" />
                <span>全モーター停止 (ALL STOP)</span>
              </button>
            </div>

            {motors.length === 0 ? (
              <div className="p-3 rounded-lg bg-neutral-50 border border-neutral-200 text-center space-y-2">
                <p className="text-[11px] text-neutral-600">
                  シーン内にモーターがありません。パーツ一覧から追加するか、EV3デモセットを配置してください。
                </p>
                <button
                  type="button"
                  onClick={spawnEv3Demo}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>EV3デモセット配置</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {motors.map((m) => {
                  const def = PARTS_CATALOG[m.partTypeId];
                  const port = getPortForMotor(m.instanceId);
                  const signedRpm = m.driver?.enabled
                    ? m.driver.rpm * (m.driver.direction ?? 1)
                    : 0;
                  return (
                    <div
                      key={m.instanceId}
                      className={`p-2.5 rounded-lg border space-y-2 ${
                        m.driver?.enabled
                          ? 'bg-red-50/60 border-red-300'
                          : 'bg-neutral-50 border-neutral-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-neutral-900 truncate">
                            {port && (
                              <span className="inline-block mr-1 px-1.5 py-0.2 rounded bg-neutral-900 text-white text-[10px] font-mono">
                                {port}
                              </span>
                            )}
                            {def?.name ?? m.partTypeId}
                          </div>
                          <div className="text-[10px] font-mono text-neutral-500">
                            {signedRpm} RPM {m.driver?.enabled ? '● 回転中' : '○ 停止'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setMotorSpeed(
                              m.instanceId,
                              m.driver?.enabled
                                ? 0
                                : (m.driver?.rpm || def?.motorSpec?.defaultRpm || 60) *
                                    (m.driver?.direction ?? 1),
                              !m.driver?.enabled,
                            )
                          }
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer shrink-0 ${
                            m.driver?.enabled
                              ? 'bg-red-600 text-white border-red-600'
                              : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                          }`}
                        >
                          {m.driver?.enabled ? 'ON' : 'OFF'}
                        </button>
                      </div>

                      <input
                        type="range"
                        min={-180}
                        max={180}
                        step={5}
                        value={signedRpm}
                        onChange={(e) => {
                          const v = Number.parseFloat(e.target.value);
                          setMotorSpeed(m.instanceId, v, v !== 0);
                        }}
                        className="w-full accent-red-600 cursor-pointer"
                      />

                      <div className="grid grid-cols-5 gap-1">
                        {[-90, -45, 0, 45, 90].map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => setMotorSpeed(m.instanceId, v, v !== 0)}
                            className="py-0.5 text-[10px] font-mono rounded bg-white hover:bg-neutral-200 border border-neutral-300 cursor-pointer"
                          >
                            {v > 0 ? `+${v}` : v}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center justify-between gap-1 pt-0.5">
                        <span className="text-[10px] text-neutral-500">角度ジョグ:</span>
                        <div className="flex gap-1">
                          {[-90, -45, 45, 90].map((deg) => (
                            <button
                              key={deg}
                              type="button"
                              onClick={() => jogMotorAngle(m.instanceId, deg)}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-mono rounded bg-neutral-100 hover:bg-neutral-200 border border-neutral-300 cursor-pointer"
                            >
                              {deg < 0 ? (
                                <RotateCcw className="w-2.5 h-2.5" />
                              ) : (
                                <RotateCw className="w-2.5 h-2.5" />
                              )}
                              {deg > 0 ? `+${deg}°` : `${deg}°`}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <>
            {/* Virtual Mindstorms LCD Screen */}
            <div className="rounded-lg bg-[#8FA08F] border-2 border-neutral-700 p-2.5 text-neutral-950 font-mono shadow-inner">
              <div className="flex items-center justify-between text-[9px] opacity-75 border-b border-neutral-700/40 pb-1 mb-1">
                <span>{hubs.length > 0 ? (PARTS_CATALOG[hubs[0].partTypeId]?.designId ?? 'HUB') : 'EV3 SIM'}</span>
                <span>{program.running ? '▶ RUN' : '■ STOP'}</span>
              </div>
              <div className="text-sm font-bold tracking-wide min-h-[22px] text-center">
                {program.displayText || 'READY'}
              </div>
              <div className="text-[9px] text-center opacity-75 mt-0.5">
                Step {Math.min(program.activeStepIndex + 1, Math.max(1, program.steps.length))} /{' '}
                {program.steps.length}
              </div>
            </div>

            {/* Run / Stop / Loop / Demo */}
            <div className="flex items-center gap-1.5">
              {program.running ? (
                <button
                  type="button"
                  onClick={stopProgram}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded bg-neutral-900 hover:bg-neutral-800 text-white font-semibold cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                  <span>停止</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={startProgram}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
                >
                  <Play className="w-3 h-3" />
                  <span>プログラム実行</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => updateProgram({ loop: !program.loop })}
                className={`px-2 py-1.5 rounded text-[11px] font-medium border cursor-pointer ${
                  program.loop
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-600 border-neutral-300'
                }`}
              >
                ループ
              </button>
            </div>

            {motors.length === 0 && (
              <button
                type="button"
                onClick={spawnEv3Demo}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-medium cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>EV3デモセットをワンクリック配置</span>
              </button>
            )}

            {/* Port Bindings */}
            <div className="space-y-1">
              <div className="text-[10px] font-semibold text-neutral-600">ポート割当 (A〜D)</div>
              <div className="grid grid-cols-2 gap-1.5">
                {MINDSTORMS_PORTS.map((port) => (
                  <label key={port} className="flex items-center gap-1 text-[10px]">
                    <span className="w-4 h-4 rounded bg-neutral-900 text-white font-mono flex items-center justify-center shrink-0">
                      {port}
                    </span>
                    <select
                      value={program.portBindings[port] ?? ''}
                      onChange={(e) => setPortBinding(port, e.target.value || null)}
                      className="flex-1 min-w-0 px-1 py-0.5 rounded border border-neutral-300 bg-white text-[10px]"
                    >
                      <option value="">未接続</option>
                      {motors.map((m) => (
                        <option key={m.instanceId} value={m.instanceId}>
                          {PARTS_CATALOG[m.partTypeId]?.name ?? m.partTypeId}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </div>

            {/* Presets */}
            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-[10px] text-neutral-500 mr-0.5">例:</span>
              {(
                [
                  { id: 'swing', label: '往復スイング' },
                  { id: 'sequence', label: '順次駆動' },
                  { id: 'sensor_rhythm', label: '角度リズム' },
                ] as { id: MindstormsPresetId; label: string }[]
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => loadPreset(p.id)}
                  className="px-1.5 py-0.5 rounded text-[10px] bg-neutral-100 hover:bg-neutral-200 border border-neutral-300 cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>

            {/* Step List */}
            <div className="space-y-1.5">
              {program.steps.map((st, idx) => {
                const isActive = program.running && program.activeStepIndex === idx;
                return (
                  <div
                    key={st.id}
                    className={`p-2 rounded border space-y-1.5 ${
                      isActive ? 'bg-red-50 border-red-400' : 'bg-neutral-50 border-neutral-200'
                    }`}
                  >
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] font-mono text-neutral-400 w-4">{idx + 1}</span>
                      <select
                        value={st.kind}
                        onChange={(e) =>
                          updateStep(st.id, { kind: e.target.value as MindstormsStepKind })
                        }
                        className="flex-1 px-1 py-0.5 rounded border border-neutral-300 bg-white text-[10px] font-medium"
                      >
                        {(Object.keys(STEP_KIND_LABELS) as MindstormsStepKind[]).map((k) => (
                          <option key={k} value={k}>
                            {STEP_KIND_LABELS[k]}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => moveStep(st.id, -1)}
                        className="p-0.5 text-neutral-400 hover:text-neutral-900 cursor-pointer"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveStep(st.id, 1)}
                        className="p-0.5 text-neutral-400 hover:text-neutral-900 cursor-pointer"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeStep(st.id)}
                        className="p-0.5 text-neutral-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 text-[10px] pl-4 flex-wrap">
                      {(st.kind === 'motor_run' ||
                        st.kind === 'motor_angle' ||
                        st.kind === 'motor_stop') && (
                        <select
                          value={st.port ?? 'A'}
                          onChange={(e) =>
                            updateStep(st.id, { port: e.target.value as MindstormsPort })
                          }
                          className="px-1 py-0.5 rounded border border-neutral-300 bg-white font-mono"
                        >
                          {MINDSTORMS_PORTS.map((port) => (
                            <option key={port} value={port}>
                              Port {port}
                            </option>
                          ))}
                        </select>
                      )}
                      {(st.kind === 'motor_run' || st.kind === 'motor_angle') && (
                        <label className="flex items-center gap-0.5">
                          <input
                            type="number"
                            value={st.speedRpm ?? 60}
                            onChange={(e) =>
                              updateStep(st.id, {
                                speedRpm: Number.parseFloat(e.target.value) || 0,
                              })
                            }
                            className="w-12 px-1 py-0.5 rounded border border-neutral-300 bg-white font-mono text-right"
                          />
                          <span>RPM</span>
                        </label>
                      )}
                      {st.kind === 'motor_angle' && (
                        <label className="flex items-center gap-0.5">
                          <input
                            type="number"
                            value={st.targetDeg ?? 90}
                            onChange={(e) =>
                              updateStep(st.id, {
                                targetDeg: Number.parseFloat(e.target.value) || 0,
                              })
                            }
                            className="w-12 px-1 py-0.5 rounded border border-neutral-300 bg-white font-mono text-right"
                          />
                          <span>°</span>
                        </label>
                      )}
                      {(st.kind === 'motor_run' ||
                        st.kind === 'wait' ||
                        st.kind === 'motor_stop') && (
                        <label className="flex items-center gap-0.5">
                          <input
                            type="number"
                            step={0.1}
                            value={st.durationSec ?? 1.0}
                            onChange={(e) =>
                              updateStep(st.id, {
                                durationSec: Math.max(0.1, Number.parseFloat(e.target.value) || 0.5),
                              })
                            }
                            className="w-12 px-1 py-0.5 rounded border border-neutral-300 bg-white font-mono text-right"
                          />
                          <span>秒</span>
                        </label>
                      )}
                      {st.kind === 'hub_display' && (
                        <input
                          type="text"
                          value={st.message ?? ''}
                          onChange={(e) => updateStep(st.id, { message: e.target.value })}
                          placeholder="LCDテキスト"
                          className="flex-1 min-w-[120px] px-1.5 py-0.5 rounded border border-neutral-300 bg-white font-mono"
                        />
                      )}
                    </div>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => addStep({ kind: 'motor_run', port: 'A', speedRpm: 60, durationSec: 1.0 })}
                className="w-full flex items-center justify-center gap-1 py-1.5 rounded border border-dashed border-neutral-400 text-neutral-700 hover:bg-neutral-100 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>ステップを追加</span>
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
