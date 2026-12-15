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
import { computeDriverDeltaRad, solveMotionFrame } from '../solver/motionSolver';
import { useCadStore } from '../store/useCadStore';

export function MotionTimeline() {
  const parts = useCadStore((s) => s.parts);
  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const isPlaying = useCadStore((s) => s.isPlaying);
  const motionTimeSec = useCadStore((s) => s.motionTimeSec);

  const togglePlay = useCadStore((s) => s.togglePlay);
  const setMotionTimeSec = useCadStore((s) => s.setMotionTimeSec);
  const setPlaying = useCadStore((s) => s.setPlaying);
  const stepMotionDeg = useCadStore((s) => s.stepMotionDeg);
  const resetMotion = useCadStore((s) => s.resetMotion);
  const updatePartDriver = useCadStore((s) => s.updatePartDriver);
  const applyCurrentMotionPose = useCadStore((s) => s.applyCurrentMotionPose);

  // Pick selected part if it's a driver, else first enabled driver
  const primaryDriverEntry = useMemo(() => {
    const sel = selectedInstanceId ? parts[selectedInstanceId] : undefined;
    if (sel?.driver?.enabled) return sel;
    return Object.values(parts).find((p) => p.driver?.enabled);
  }, [parts, selectedInstanceId]);

  const frame = useMemo(
    () => solveMotionFrame(parts, PARTS_CATALOG, motionTimeSec),
    [parts, motionTimeSec],
  );

  const primaryDriver = primaryDriverEntry?.driver;
  const driverRpm = primaryDriver && primaryDriver.rpm > 0 ? primaryDriver.rpm : 30;
  const cycleSec = 60 / driverRpm;

  const currentAngleDeg = useMemo(() => {
    if (!primaryDriver) return 0;
    const rad = computeDriverDeltaRad(primaryDriver, motionTimeSec);
    const deg = ((rad * 180) / Math.PI) % 360;
    return deg < 0 ? deg + 360 : deg;
  }, [primaryDriver, motionTimeSec]);

  return (
    <section className="h-11 border-t border-slate-800 bg-slate-900/95 px-3 flex items-center gap-3 shrink-0">
      <div className="flex items-center gap-1.5 shrink-0">
        <span className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wider mr-1">
          軸回転モーション
        </span>

        <button
          type="button"
          onClick={resetMotion}
          title="0°へリセット"
          className="p-1.5 rounded text-slate-300 hover:bg-slate-800 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => stepMotionDeg(-1)}
          disabled={!primaryDriver}
          title="-1°"
          className="p-1 rounded text-slate-300 hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={togglePlay}
          disabled={!primaryDriver}
          title="再生 / 停止 (Space)"
          className={`flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold transition-colors cursor-pointer disabled:opacity-30 ${
            isPlaying
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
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
          className="p-1 rounded text-slate-300 hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Freely Editable Axis Angle Scrubber + Numeric Degree Input */}
      <div className="flex-1 flex items-center gap-2 min-w-0">
        <input
          type="range"
          min={0}
          max={360}
          step={0.5}
          disabled={!primaryDriver}
          value={currentAngleDeg}
          onChange={(e) => {
            setPlaying(false);
            const deg = Number.parseFloat(e.target.value);
            setMotionTimeSec((deg / 360) * cycleSec);
          }}
          className="flex-1 accent-emerald-500 cursor-pointer disabled:opacity-30"
        />
        <div className="flex items-center gap-0.5 shrink-0">
          <input
            type="number"
            step={1}
            disabled={!primaryDriver}
            value={Number(currentAngleDeg.toFixed(1))}
            onChange={(e) => {
              const deg = Number.parseFloat(e.target.value);
              if (!Number.isNaN(deg)) {
                setPlaying(false);
                const norm = ((deg % 360) + 360) % 360;
                setMotionTimeSec((norm / 360) * cycleSec);
              }
            }}
            className="w-14 px-1.5 py-0.5 text-right text-xs font-mono bg-slate-950 border border-slate-700 rounded text-slate-100 disabled:opacity-30"
          />
          <span className="text-xs text-slate-400">°</span>
        </div>
      </div>

      {/* Inline Editable Driver RPM / Direction + Apply Pose */}
      {primaryDriverEntry && primaryDriver ? (
        <div className="flex items-center gap-2 shrink-0 text-xs">
          <span className="text-[11px] text-slate-400 hidden md:inline">
            {PARTS_CATALOG[primaryDriverEntry.partTypeId]?.name}
          </span>

          <div className="flex items-center gap-1">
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
              className="w-12 px-1.5 py-0.5 text-right text-xs font-mono bg-slate-950 border border-slate-700 rounded text-slate-100"
            />
            <span className="text-[11px] text-slate-400">RPM</span>
          </div>

          <button
            type="button"
            onClick={() =>
              updatePartDriver(primaryDriverEntry.instanceId, {
                ...primaryDriver,
                direction: primaryDriver.direction === 1 ? -1 : 1,
              })
            }
            title="回転方向を反転"
            className="px-2 py-0.5 rounded text-[11px] font-mono bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
          >
            {primaryDriver.direction === 1 ? 'CCW (+)' : 'CW (-)'}
          </button>

          <button
            type="button"
            onClick={applyCurrentMotionPose}
            title="現在の回転姿勢をモデルの基本姿勢として確定・編集可能にする"
            className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-sky-600/80 hover:bg-sky-500 text-white cursor-pointer"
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

      {frame.warnings.length > 0 && (
        <span className="text-[11px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 truncate max-w-44">
          {frame.warnings[0]}
        </span>
      )}
    </section>
  );
}
