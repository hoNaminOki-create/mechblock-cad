import { useMemo } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { PARTS_CATALOG } from '../catalog/partsCatalog';
import {
  computeDriverCycleSec,
  computeDriverDeltaRad,
  computeDriverTimeForDeg,
  getDriverLimitsDeg,
  resolveCoaxialDriveTarget,
} from '../engine/kinematicsSolver';
import { useCadStore } from '../store/useCadStore';
import type { MotionPlayMode } from '../types/cad';
import { AngleDial } from './AngleDial';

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
  const computedAssembly = useCadStore((s) => s.computedAssembly);

  const togglePlay = useCadStore((s) => s.togglePlay);
  const setMotionTimeSec = useCadStore((s) => s.setMotionTimeSec);
  const setPlaying = useCadStore((s) => s.setPlaying);
  const stepMotionDeg = useCadStore((s) => s.stepMotionDeg);
  const resetMotion = useCadStore((s) => s.resetMotion);
  const updatePartDriver = useCadStore((s) => s.updatePartDriver);
  const applyCurrentMotionPose = useCadStore((s) => s.applyCurrentMotionPose);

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

  const frameWarnings = computedAssembly.warnings;

  const primaryDriver = primaryDriverEntry?.driver;
  const driverRpm = primaryDriver && primaryDriver.rpm > 0 ? primaryDriver.rpm : 30;
  const playMode: MotionPlayMode = primaryDriver?.mode ?? 'continuous';
  const limits = primaryDriver
    ? getDriverLimitsDeg(primaryDriver)
    : { minDeg: 0, maxDeg: 360 };
  const cycleSec = primaryDriver ? computeDriverCycleSec(primaryDriver) : 2;

  const currentAngleDeg = useMemo(() => {
    if (!primaryDriver) return 0;
    const rad = computeDriverDeltaRad(primaryDriver, motionTimeSec);
    const deg = (rad * 180) / Math.PI;
    if (playMode !== 'continuous') {
      return deg;
    }
    const norm = deg % 360;
    return norm < 0 ? norm + 360 : norm;
  }, [primaryDriver, motionTimeSec, playMode]);

  return (
    <section className="h-14 border-t border-slate-800 bg-slate-900/95 px-3 flex items-center gap-3 shrink-0">
      <div className="flex items-center gap-1.5 shrink-0">
        <span className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wider mr-0.5">
          軸回転モーション
        </span>

        <button
          type="button"
          onClick={resetMotion}
          title="0°へリセット"
          className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800 border border-slate-800 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => stepMotionDeg(-5)}
          disabled={!primaryDriver}
          title="-5°ステップ"
          className="px-1.5 py-1 rounded-md text-[11px] font-mono text-slate-300 hover:bg-slate-800 border border-slate-800 disabled:opacity-30 cursor-pointer"
        >
          -5°
        </button>

        <button
          type="button"
          onClick={() => stepMotionDeg(-1)}
          disabled={!primaryDriver}
          title="-1°"
          className="p-1 rounded-md text-slate-300 hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={togglePlay}
          disabled={!primaryDriver}
          title="再生 / 停止 (Space)"
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer disabled:opacity-30 shadow-xs ${
            isPlaying
              ? 'bg-amber-500/25 text-amber-200 border border-amber-500/50'
              : 'bg-emerald-600 hover:bg-emerald-500 text-white'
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
          className="p-1 rounded-md text-slate-300 hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => stepMotionDeg(5)}
          disabled={!primaryDriver}
          title="+5°ステップ"
          className="px-1.5 py-1 rounded-md text-[11px] font-mono text-slate-300 hover:bg-slate-800 border border-slate-800 disabled:opacity-30 cursor-pointer"
        >
          +5°
        </button>
      </div>

      {/* Live Angle Dial + Freely Editable Scrubber */}
      <div
        className="flex-1 flex items-center gap-2.5 min-w-0 bg-slate-950/60 border border-slate-800/80 rounded-lg px-2.5 py-1"
        title={`1サイクル周期: ${cycleSec.toFixed(1)} 秒`}
      >
        <AngleDial
          angleDeg={currentAngleDeg}
          size={30}
          accentColor={primaryDriver ? '#10b981' : '#475569'}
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
          className="flex-1 accent-emerald-500 cursor-pointer disabled:opacity-30"
        />
        {playMode !== 'continuous' && (
          <span className="hidden lg:inline text-[10px] font-mono text-emerald-300/80 shrink-0">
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
            className="w-15 px-1.5 py-0.5 text-right text-xs font-mono bg-slate-900 border border-slate-700 rounded text-slate-100 disabled:opacity-30"
          />
          <span className="text-xs text-slate-400">°</span>
        </div>
      </div>

      {/* Inline Editable Driver RPM / Direction + Apply Pose */}
      {primaryDriverEntry && primaryDriver ? (
        <div className="flex items-center gap-2 shrink-0 text-xs">
          <span className="text-[11px] text-slate-300 hidden xl:inline font-medium">
            {PARTS_CATALOG[primaryDriverEntry.partTypeId]?.name}
          </span>

          <div className="flex items-center gap-1 bg-slate-950/70 p-0.5 rounded-md border border-slate-800">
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
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer ${
                  Math.round(driverRpm) === presetRpm
                    ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-500/40'
                    : 'text-slate-400 hover:text-slate-200'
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
              className="w-11 px-1 py-0.5 text-right text-xs font-mono bg-slate-900 border border-slate-700 rounded text-slate-100"
            />
            <span className="text-[10px] text-slate-400 pr-1">RPM</span>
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
                  nextMode === 'continuous' ? primaryDriver.minDeg : (primaryDriver.minDeg ?? -45),
                maxDeg:
                  nextMode === 'continuous' ? primaryDriver.maxDeg : (primaryDriver.maxDeg ?? 45),
              });
            }}
            title="再生モード切替（連続 / 往復Ping-Pong / リミット停止）"
            className={`px-2 py-1 rounded-md text-[11px] font-medium border cursor-pointer ${
              playMode === 'pingpong'
                ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/50'
                : playMode === 'clamp'
                  ? 'bg-amber-500/20 text-amber-200 border-amber-500/50'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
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
            className="px-2.5 py-1 rounded-md text-[11px] font-mono bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
          >
            {primaryDriver.direction === 1 ? 'CCW (+)' : 'CW (-)'}
          </button>

          <button
            type="button"
            onClick={applyCurrentMotionPose}
            title="現在の回転姿勢をモデルの基本姿勢として確定・編集可能にする"
            className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-sky-600/90 hover:bg-sky-500 text-white cursor-pointer"
          >
            <Check className="w-3 h-3" />
            <span>姿勢を確定</span>
          </button>
        </div>
      ) : (
        <span className="text-[11px] text-slate-500 shrink-0">
          右パネルまたは右クリックで軸に回転ドライバを設定できます
        </span>
      )}

      {frameWarnings.length > 0 && (
        <span className="text-[11px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 truncate max-w-44">
          {frameWarnings[0]}
        </span>
      )}
    </section>
  );
}
