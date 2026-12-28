import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Film,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Zap,
} from 'lucide-react';
import { isMotorPart, PARTS_CATALOG } from '../catalog/partsCatalog';
import {
  computeDriverCycleSec,
  computeDriverDeltaRad,
  computeDriverTimeForDeg,
  getDriverLimitsDeg,
  resolveCoaxialDriveTarget,
} from '../engine/kinematicsSolver';
import { getDrivenInstanceIdSet } from '../engine/motionTimeline';
import { subscribeLiveMotion } from '../scene/liveMotionBridge';
import { useCadStore } from '../store/useCadStore';
import type { MotionPlayMode } from '../types/cad';
import { AngleDial } from './AngleDial';
import { MotionTimelineEditor } from './MotionTimelineEditor';

const MODE_ORDER: MotionPlayMode[] = ['continuous', 'pingpong', 'clamp'];
const MODE_LABEL: Record<MotionPlayMode, string> = {
  continuous: '連続',
  pingpong: '往復',
  clamp: 'リミット',
};

export function MotionTimeline() {
  const parts = useCadStore((s) => s.parts);
  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const isPlaying = useCadStore((s) => s.isPlaying);
  const motionTimeSec = useCadStore((s) => s.motionTimeSec);
  const playbackSpeed = useCadStore((s) => s.playbackSpeed);
  const computedAssembly = useCadStore((s) => s.computedAssembly);
  const motionBarOpen = useCadStore((s) => s.motionBarOpen);
  const motionStudyMode = useCadStore((s) => s.motionStudyMode);
  const motionTimelineTracks = useCadStore((s) => s.motionTimelineTracks);
  const motionTimelineDurationSec = useCadStore((s) => s.motionTimelineDurationSec);
  const motionTimelineLoop = useCadStore((s) => s.motionTimelineLoop);
  const motionTimelineExpanded = useCadStore((s) => s.motionTimelineExpanded);
  const [liveState, setLiveState] = useState<{
    timeSec: number;
    warnings: string[];
  } | null>(null);

  useEffect(() => {
    if (!isPlaying) {
      setLiveState(null);
      return;
    }
    return subscribeLiveMotion((timeSec, warnings) => {
      setLiveState({ timeSec, warnings });
    });
  }, [isPlaying]);

  const effectiveTimeSec = isPlaying && liveState ? liveState.timeSec : motionTimeSec;

  const togglePlay = useCadStore((s) => s.togglePlay);
  const toggleMotionBar = useCadStore((s) => s.toggleMotionBar);
  const setMotionTimeSec = useCadStore((s) => s.setMotionTimeSec);
  const setPlaying = useCadStore((s) => s.setPlaying);
  const setPlaybackSpeed = useCadStore((s) => s.setPlaybackSpeed);
  const stepMotionDeg = useCadStore((s) => s.stepMotionDeg);
  const resetMotion = useCadStore((s) => s.resetMotion);
  const updatePartDriver = useCadStore((s) => s.updatePartDriver);
  const applyCurrentMotionPose = useCadStore((s) => s.applyCurrentMotionPose);
  const enableDriverAndPlay = useCadStore((s) => s.enableDriverAndPlay);
  const selectPart = useCadStore((s) => s.selectPart);
  const setMotionStudyMode = useCadStore((s) => s.setMotionStudyMode);
  const setMotionTimelineExpanded = useCadStore((s) => s.setMotionTimelineExpanded);
  const setMotionTimelineDurationSec = useCadStore((s) => s.setMotionTimelineDurationSec);
  const setMotionTimelineLoop = useCadStore((s) => s.setMotionTimelineLoop);
  const addMotionTimelineTrack = useCadStore((s) => s.addMotionTimelineTrack);

  const activeDrivers = useMemo(
    () => Object.values(parts).filter((p) => p.driver?.enabled),
    [parts],
  );
  const drivenIds = useMemo(
    () => getDrivenInstanceIdSet(parts, PARTS_CATALOG, computedAssembly.solvedScene),
    [parts, computedAssembly.solvedScene],
  );
  const drivenTracks = useMemo(
    () => motionTimelineTracks.filter((t) => drivenIds.has(t.instanceId)),
    [motionTimelineTracks, drivenIds],
  );
  const hasEnabledTrack = useMemo(
    () => drivenTracks.some((t) => t.enabled !== false),
    [drivenTracks],
  );

  // Pick selected part if it's a driver (or its coaxial drive axle), else first enabled driver
  const primaryDriverEntry = useMemo(() => {
    const sel = selectedInstanceId ? parts[selectedInstanceId] : undefined;
    if (sel?.driver?.enabled) return sel;
    if (sel) {
      const targetId = resolveCoaxialDriveTarget(
        sel.instanceId,
        parts,
        PARTS_CATALOG,
        computedAssembly.solvedScene,
      );
      if (targetId && parts[targetId]?.driver?.enabled) return parts[targetId];
    }
    return Object.values(parts).find((p) => p.driver?.enabled);
  }, [parts, selectedInstanceId, computedAssembly.solvedScene]);

  const frameWarnings = isPlaying && liveState ? liveState.warnings : computedAssembly.warnings;

  const primaryDriver = primaryDriverEntry?.driver;
  const driverRpm = primaryDriver && primaryDriver.rpm > 0 ? primaryDriver.rpm : 30;
  const playMode: MotionPlayMode = primaryDriver?.mode ?? 'continuous';
  const limits = primaryDriver
    ? getDriverLimitsDeg(primaryDriver)
    : { minDeg: 0, maxDeg: 360 };
  const cycleSec = primaryDriver ? computeDriverCycleSec(primaryDriver) : 2;

  const currentAngleDeg = useMemo(() => {
    if (!primaryDriver) return 0;
    const rad = computeDriverDeltaRad(primaryDriver, effectiveTimeSec);
    const deg = (rad * 180) / Math.PI;
    if (playMode !== 'continuous') {
      return deg;
    }
    const norm = deg % 360;
    return norm < 0 ? norm + 360 : norm;
  }, [primaryDriver, effectiveTimeSec, playMode]);

  const quickCandidate = useMemo(() => {
    if (primaryDriverEntry) return null;
    const sel = selectedInstanceId ? parts[selectedInstanceId] : undefined;
    if (sel) {
      const targetId = resolveCoaxialDriveTarget(
        sel.instanceId,
        parts,
        PARTS_CATALOG,
        computedAssembly.solvedScene,
      );
      if (targetId) return parts[targetId] ?? null;
    }
    const motor = Object.values(parts).find((p) => isMotorPart(PARTS_CATALOG[p.partTypeId]));
    if (motor) {
      const mTarget = resolveCoaxialDriveTarget(
        motor.instanceId,
        parts,
        PARTS_CATALOG,
        computedAssembly.solvedScene,
      );
      if (mTarget) return parts[mTarget] ?? null;
    }
    return (
      Object.values(parts).find((p) => {
        const jt = p.parentConnection?.jointType;
        return !p.grounded && (jt === 'revolute' || jt === 'cylindrical');
      }) ?? null
    );
  }, [primaryDriverEntry, selectedInstanceId, parts, computedAssembly.solvedScene]);

  const isTimelineMode = motionStudyMode === 'timeline';

  return (
    <>
      {motionBarOpen && (
        <section className="h-11 border-t border-neutral-200 bg-white text-neutral-900 px-2.5 flex items-center gap-2 shrink-0 overflow-x-auto">
          {isTimelineMode ? (
            <>
              {/* Timeline Transport Controls */}
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={resetMotion}
                  title="0.00秒へリセット"
                  className="p-1.5 rounded-md text-neutral-700 hover:bg-neutral-100 border border-neutral-200 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setMotionTimeSec(Math.max(0, effectiveTimeSec - 0.1));
                  }}
                  title="-0.1秒"
                  className="px-1.5 py-1 rounded-md text-[10px] font-mono text-neutral-700 hover:bg-neutral-100 border border-neutral-200 cursor-pointer"
                >
                  -0.1s
                </button>
                <button
                  type="button"
                  onClick={togglePlay}
                  disabled={!hasEnabledTrack}
                  title="再生 / 停止 (Space)"
                  className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer disabled:opacity-30 shadow-xs border ${
                    isPlaying
                      ? 'bg-neutral-900 text-white border-neutral-900 hover:bg-neutral-800'
                      : 'bg-red-600 hover:bg-red-700 text-white border-red-600'
                  }`}
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{isPlaying ? '停止' : '再生'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setMotionTimeSec(Math.min(motionTimelineDurationSec, effectiveTimeSec + 0.1));
                  }}
                  title="+0.1秒"
                  className="px-1.5 py-1 rounded-md text-[10px] font-mono text-neutral-700 hover:bg-neutral-100 border border-neutral-200 cursor-pointer"
                >
                  +0.1s
                </button>
                <button
                  type="button"
                  onClick={() => setMotionTimelineLoop(!motionTimelineLoop)}
                  title={motionTimelineLoop ? 'ループ再生: ON' : 'ループ再生: OFF'}
                  className={`p-1.5 rounded-md border cursor-pointer ${
                    motionTimelineLoop
                      ? 'bg-red-50 text-red-600 border-red-300'
                      : 'text-neutral-500 hover:bg-neutral-100 border-neutral-200'
                  }`}
                >
                  <Repeat className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Timecode Readout */}
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-neutral-900 text-white font-mono text-xs shrink-0">
                <span>{effectiveTimeSec.toFixed(2)}s</span>
                <span className="text-neutral-400">/</span>
                <span className="text-neutral-300">{motionTimelineDurationSec.toFixed(2)}s</span>
              </div>

              {/* Speed & Duration */}
              <div className="flex items-center gap-1.5 text-[11px] shrink-0">
                <div className="flex items-center bg-neutral-100 p-0.5 rounded border border-neutral-200">
                  {[0.5, 1, 2].map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setPlaybackSpeed(spd)}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer ${
                        Math.abs(playbackSpeed - spd) < 1e-3
                          ? 'bg-neutral-900 text-white'
                          : 'text-neutral-600 hover:text-neutral-900'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>

                <label className="flex items-center gap-1 text-[10px] text-neutral-600">
                  <span>全長</span>
                  <input
                    type="number"
                    min={0.5}
                    max={120}
                    step={0.5}
                    value={motionTimelineDurationSec}
                    onChange={(e) => {
                      const v = Number.parseFloat(e.target.value);
                      if (Number.isFinite(v)) setMotionTimelineDurationSec(v);
                    }}
                    className="w-12 px-1 py-0.5 text-right font-mono bg-white border border-neutral-300 rounded text-neutral-900"
                  />
                  <span>s</span>
                </label>
              </div>

              <div className="flex-1" />

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setMotionStudyMode('driver')}
                  className="px-2 py-1 rounded-md text-[10px] font-medium bg-neutral-100 hover:bg-neutral-200 text-neutral-700 border border-neutral-200 cursor-pointer whitespace-nowrap"
                >
                  簡単駆動へ
                </button>
                <button
                  type="button"
                  onClick={applyCurrentMotionPose}
                  title="現在のタイムライン位置の姿勢をモデルの基本姿勢として確定"
                  className="flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium bg-neutral-900 hover:bg-neutral-800 text-white cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                  <span>姿勢確定</span>
                </button>
                <button
                  type="button"
                  disabled={drivenIds.size === 0}
                  onClick={() => addMotionTimelineTrack()}
                  className="flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold bg-neutral-100 hover:bg-red-50 hover:text-red-700 hover:border-red-300 text-neutral-800 border border-neutral-300 disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>クリップ追加</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1 shrink-0">
                <span className="hidden md:inline text-[10px] font-bold text-red-600 uppercase tracking-wider mr-0.5">
                  駆動
                </span>

                <button
                  type="button"
                  onClick={resetMotion}
                  title="0°へリセット"
                  className="p-1.5 rounded-md text-neutral-700 hover:bg-neutral-100 border border-neutral-200 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => stepMotionDeg(-5)}
                  disabled={!primaryDriver}
                  title="-5°ステップ"
                  className="px-1.5 py-1 rounded-md text-[11px] font-mono text-neutral-700 hover:bg-neutral-100 border border-neutral-200 disabled:opacity-30 cursor-pointer"
                >
                  -5°
                </button>

                <button
                  type="button"
                  onClick={() => stepMotionDeg(-1)}
                  disabled={!primaryDriver}
                  title="-1°"
                  className="p-1 rounded-md text-neutral-700 hover:bg-neutral-100 disabled:opacity-30 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={togglePlay}
                  disabled={!primaryDriver}
                  title="再生 / 停止 (Space)"
                  className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer disabled:opacity-30 shadow-xs border ${
                    isPlaying
                      ? 'bg-neutral-900 text-white border-neutral-900 hover:bg-neutral-800'
                      : 'bg-red-600 hover:bg-red-700 text-white border-red-600'
                  }`}
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{isPlaying ? '停止' : '回転'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => stepMotionDeg(1)}
                  disabled={!primaryDriver}
                  title="+1°"
                  className="p-1 rounded-md text-neutral-700 hover:bg-neutral-100 disabled:opacity-30 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => stepMotionDeg(5)}
                  disabled={!primaryDriver}
                  title="+5°ステップ"
                  className="px-1.5 py-1 rounded-md text-[11px] font-mono text-neutral-700 hover:bg-neutral-100 border border-neutral-200 disabled:opacity-30 cursor-pointer"
                >
                  +5°
                </button>
              </div>

              {/* Live Angle Dial + Freely Editable Scrubber */}
              <div
                className="flex-1 flex items-center gap-2.5 min-w-40 bg-neutral-50 border border-neutral-200 rounded-lg px-2.5 py-1"
                title={`1サイクル周期: ${cycleSec.toFixed(1)} 秒`}
              >
                <AngleDial
                  angleDeg={currentAngleDeg}
                  size={30}
                  accentColor={primaryDriver ? '#dc2626' : '#a3a3a3'}
                />
                <input
                  type="range"
                  min={playMode === 'continuous' ? 0 : limits.minDeg}
                  max={playMode === 'continuous' ? 360 : limits.maxDeg}
                  step={0.5}
                  disabled={!primaryDriver}
                  value={currentAngleDeg}
                  onChange={(e) => {
                    if (!primaryDriver) return;
                    setPlaying(false);
                    const deg = Number.parseFloat(e.target.value);
                    setMotionTimeSec(computeDriverTimeForDeg(primaryDriver, deg));
                  }}
                  className="flex-1 accent-red-600 cursor-pointer disabled:opacity-30"
                />
                {playMode !== 'continuous' && (
                  <span className="hidden lg:inline text-[10px] font-mono text-red-600 font-medium shrink-0">
                    [{limits.minDeg}°〜{limits.maxDeg}°]
                  </span>
                )}
                <div className="flex items-center gap-0.5 shrink-0">
                  <input
                    type="number"
                    step={1}
                    disabled={!primaryDriver}
                    value={Number(currentAngleDeg.toFixed(1))}
                    onChange={(e) => {
                      if (!primaryDriver) return;
                      const deg = Number.parseFloat(e.target.value);
                      if (!Number.isNaN(deg)) {
                        setPlaying(false);
                        setMotionTimeSec(computeDriverTimeForDeg(primaryDriver, deg));
                      }
                    }}
                    className="w-15 px-1.5 py-0.5 text-right text-xs font-mono bg-white border border-neutral-300 rounded text-neutral-900 disabled:opacity-30"
                  />
                  <span className="text-xs text-neutral-500">°</span>
                </div>
              </div>

              {/* Inline Editable Driver RPM / Direction + Apply Pose */}
              {primaryDriverEntry && primaryDriver ? (
                <div className="flex items-center gap-1.5 shrink-0 text-xs">
                  {activeDrivers.length > 1 ? (
                    <select
                      value={primaryDriverEntry.instanceId}
                      onChange={(e) => selectPart(e.target.value)}
                      className="hidden xl:block px-1.5 py-0.5 rounded bg-white border border-neutral-300 text-[11px] text-neutral-900 max-w-36"
                    >
                      {activeDrivers.map((d) => (
                        <option key={d.instanceId} value={d.instanceId}>
                          {PARTS_CATALOG[d.partTypeId]?.name ?? d.instanceId}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-[11px] text-neutral-700 hidden xl:inline font-medium truncate max-w-36">
                      {PARTS_CATALOG[primaryDriverEntry.partTypeId]?.name}
                    </span>
                  )}

                  <div className="flex items-center gap-0.5 bg-neutral-100 p-0.5 rounded-md border border-neutral-200">
                    {[15, 30, 60].map((presetRpm) => (
                      <button
                        key={presetRpm}
                        type="button"
                        onClick={() =>
                          updatePartDriver(primaryDriverEntry.instanceId, {
                            ...primaryDriver,
                            rpm: presetRpm,
                          })
                        }
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer border ${
                          Math.round(driverRpm) === presetRpm
                            ? 'bg-red-600 text-white border-red-600'
                            : 'text-neutral-600 hover:text-neutral-950 border-transparent'
                        }`}
                      >
                        {presetRpm}
                      </button>
                    ))}
                    <input
                      type="number"
                      min={1}
                      max={300}
                      step={5}
                      value={driverRpm}
                      onChange={(e) => {
                        const rpm = Number.parseFloat(e.target.value);
                        if (!Number.isNaN(rpm) && rpm > 0) {
                          updatePartDriver(primaryDriverEntry.instanceId, {
                            ...primaryDriver,
                            rpm,
                          });
                        }
                      }}
                      className="w-10 px-1 py-0.5 text-right text-[11px] font-mono bg-white border border-neutral-300 rounded text-neutral-900"
                    />
                    <span className="text-[10px] text-neutral-500 pr-1">RPM</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const nextMode =
                        MODE_ORDER[(MODE_ORDER.indexOf(playMode) + 1) % MODE_ORDER.length];
                      updatePartDriver(primaryDriverEntry.instanceId, {
                        ...primaryDriver,
                        mode: nextMode,
                        minDeg:
                          nextMode === 'continuous'
                            ? primaryDriver.minDeg
                            : (primaryDriver.minDeg ?? -45),
                        maxDeg:
                          nextMode === 'continuous'
                            ? primaryDriver.maxDeg
                            : (primaryDriver.maxDeg ?? 45),
                      });
                    }}
                    title="再生モード切替（連続 / 往復Ping-Pong / リミット停止）"
                    className={`px-2 py-1 rounded-md text-[10px] font-medium border cursor-pointer ${
                      playMode !== 'continuous'
                        ? 'bg-red-50 text-red-700 border-red-300'
                        : 'bg-neutral-100 hover:bg-neutral-200 text-neutral-800 border-neutral-300'
                    }`}
                  >
                    {MODE_LABEL[playMode]}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      updatePartDriver(primaryDriverEntry.instanceId, {
                        ...primaryDriver,
                        direction: primaryDriver.direction === 1 ? -1 : 1,
                      })
                    }
                    title="回転方向を反転"
                    className="px-2 py-1 rounded-md text-[10px] font-mono bg-neutral-100 hover:bg-neutral-200 text-neutral-800 border border-neutral-300 cursor-pointer"
                  >
                    {primaryDriver.direction === 1 ? '↺ CCW' : '↻ CW'}
                  </button>

                  <button
                    type="button"
                    onClick={applyCurrentMotionPose}
                    title="現在の回転姿勢をモデルの基本姿勢として確定・編集可能にする"
                    className="flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium bg-neutral-900 hover:bg-neutral-800 text-white cursor-pointer"
                  >
                    <Check className="w-3 h-3" />
                    <span>姿勢確定</span>
                  </button>
                </div>
              ) : quickCandidate ? (
                <button
                  type="button"
                  onClick={() => {
                    const pDef = PARTS_CATALOG[quickCandidate.partTypeId];
                    enableDriverAndPlay(quickCandidate.instanceId, pDef?.motorSpec);
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-red-600 hover:bg-red-700 text-white cursor-pointer shrink-0"
                >
                  <Zap className="w-3 h-3" />
                  <span>駆動軸を自動ONにして回転</span>
                </button>
              ) : (
                <span className="text-[11px] text-neutral-500 shrink-0">
                  回転可能な軸またはモーターを選択すると駆動できます
                </span>
              )}
            </>
          )}

          {frameWarnings.length > 0 && (
            <span className="text-[10px] px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-300 truncate max-w-40 shrink-0">
              {frameWarnings[0]}
            </span>
          )}

          {/* Bottom-Right Docked Timeline Editor Toggle */}
          <button
            type="button"
            onClick={() => {
              if (!isTimelineMode) {
                setMotionStudyMode('timeline');
                setMotionTimelineExpanded(true);
              } else {
                setMotionTimelineExpanded(!motionTimelineExpanded);
              }
            }}
            title="画面右下にタイムライン編集パネルを開閉"
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer shrink-0 whitespace-nowrap ${
              isTimelineMode && motionTimelineExpanded
                ? 'bg-red-600 text-white border-red-600'
                : 'bg-neutral-900 hover:bg-neutral-800 text-white border-neutral-900'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            <span>タイムライン編集</span>
            {drivenTracks.length > 0 && (
              <span className="px-1 rounded-full bg-white/25 text-[9px] font-mono">
                {drivenTracks.length}
              </span>
            )}
            {isTimelineMode && motionTimelineExpanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronUp className="w-3 h-3" />
            )}
          </button>

          <button
            type="button"
            onClick={toggleMotionBar}
            title="モーションバーを閉じる"
            className="p-1 rounded text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 cursor-pointer shrink-0"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </section>
      )}

      {/* Bottom-Right Floating Timeline Editor Panel */}
      {isTimelineMode && motionTimelineExpanded && <MotionTimelineEditor />}
    </>
  );
}
