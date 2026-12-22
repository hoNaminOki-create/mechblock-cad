import { useEffect, useState } from 'react';
import {
  snapSlideOffsetMm,
  type SlideNotchStepMm,
} from '../engine/kinematicsSolver';

interface SlideOffsetControlProps {
  label?: string;
  valueMm: number;
  minMm?: number;
  maxMm?: number;
  defaultStepMm?: SlideNotchStepMm;
  freeMode?: boolean;
  accentClass?: string;
  disabled?: boolean;
  onChange: (mm: number) => void;
  onCommitStart?: () => void;
  onQuickCommit?: (mm: number) => void;
}

const QUICK_STEPS_STANDARD = [-8, -4, 0, 4, 8] as const;
const QUICK_STEPS_HALF = [-4, -2, 0, 2, 4] as const;

export function SlideOffsetControl({
  label = '軸挿入 / スライド',
  valueMm,
  minMm = -40,
  maxMm = 40,
  defaultStepMm = 4,
  freeMode = false,
  accentClass = 'accent-red-600',
  disabled = false,
  onChange,
  onCommitStart,
  onQuickCommit,
}: SlideOffsetControlProps) {
  const [notchStep, setNotchStep] = useState<SlideNotchStepMm>(defaultStepMm);
  const [altHeld, setAltHeld] = useState(false);

  useEffect(() => {
    setNotchStep(defaultStepMm);
  }, [defaultStepMm]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => setAltHeld(e.altKey);
    const onBlur = () => setAltHeld(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const tickStep = Math.max(2, notchStep);
  const tickCount = Math.min(41, Math.floor((maxMm - minMm) / tickStep) + 1);
  const ticks = Array.from({ length: tickCount }, (_, i) => minMm + i * tickStep);
  const quickSteps = notchStep === 2 ? QUICK_STEPS_HALF : QUICK_STEPS_STANDARD;
  const commitQuick = onQuickCommit ?? onChange;
  const cycleNotchStep = () =>
    setNotchStep((prev) => (prev === 2 ? 4 : prev === 4 ? 8 : 2));

  return (
    <div className={`space-y-1.5 ${disabled ? 'opacity-45 pointer-events-none' : ''}`}>
      <div className="flex items-center justify-between gap-1 text-xs">
        <div className="flex items-center gap-1 min-w-0">
          <span className="text-neutral-700 font-medium truncate">{label}</span>
          {(altHeld || freeMode) && (
            <span className="px-1 py-0.2 rounded bg-red-50 text-red-700 border border-red-300 text-[9px] font-mono shrink-0">
              {freeMode ? '自由0.5mm' : 'Alt微調整'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {!freeMode && (
            <button
              type="button"
              disabled={disabled}
              onClick={cycleNotchStep}
              title="ノッチ吸着刻みを 2mm (0.25L) / 4mm (0.5L) / 8mm (1L) で切替（Alt押下で0.5mm微調整）"
              className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-neutral-900 hover:bg-neutral-800 text-white border border-neutral-900 cursor-pointer"
            >
              {notchStep === 2 ? '2mm (0.25L)' : notchStep === 4 ? '4mm (0.5L)' : '8mm (1L)'}
            </button>
          )}
          <input
            type="number"
            step={0.5}
            disabled={disabled}
            value={Number(valueMm.toFixed(1))}
            onFocus={() => onCommitStart?.()}
            onChange={(e) => {
              const v = Number.parseFloat(e.target.value);
              if (!Number.isNaN(v)) {
                onChange(Math.max(minMm, Math.min(maxMm, v)));
              }
            }}
            className="w-14 px-1 py-0.5 text-right text-xs font-mono bg-white border border-neutral-300 rounded text-neutral-900"
          />
          <span className="text-[11px] text-neutral-500">mm</span>
        </div>
      </div>

      <div className="relative">
        <input
          type="range"
          min={minMm}
          max={maxMm}
          step={0.5}
          disabled={disabled}
          value={Math.max(minMm, Math.min(maxMm, valueMm))}
          onPointerDown={() => onCommitStart?.()}
          onChange={(e) => {
            const raw = Number.parseFloat(e.target.value);
            const snapped = freeMode
              ? Math.round(raw * 2) / 2
              : snapSlideOffsetMm(raw, {
                  stepMm: notchStep,
                  fine: altHeld,
                });
            onChange(Math.max(minMm, Math.min(maxMm, snapped)));
          }}
          className={`w-full cursor-pointer ${accentClass}`}
        />
        <div className="flex justify-between px-1 -mt-0.5 pointer-events-none">
          {ticks.map((t) => {
            const isMajor = t === 0 || t % 8 === 0;
            return (
              <span
                key={t}
                className={`block w-px ${
                  t === 0
                    ? 'h-2 bg-red-600'
                    : isMajor
                      ? 'h-1.5 bg-neutral-400'
                      : 'h-1 bg-neutral-300'
                }`}
              />
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-5 gap-1">
        {quickSteps.map((delta) => (
          <button
            key={delta}
            type="button"
            disabled={disabled}
            onClick={() => {
              const target =
                delta === 0
                  ? 0
                  : freeMode
                    ? Math.round((valueMm + delta) * 2) / 2
                    : snapSlideOffsetMm(valueMm + delta, {
                        stepMm: notchStep,
                        fine: altHeld,
                      });
              commitQuick(Math.max(minMm, Math.min(maxMm, target)));
            }}
            className="py-0.5 text-[10px] font-mono rounded bg-neutral-100 hover:bg-neutral-200 text-neutral-800 border border-neutral-300 cursor-pointer"
          >
            {delta === 0 ? '0mm' : `${delta > 0 ? '+' : ''}${delta}`}
          </button>
        ))}
      </div>
    </div>
  );
}
