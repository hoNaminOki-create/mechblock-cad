import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  Film,
  Maximize2,
  Minimize2,
  Minus,
  MoveHorizontal,
  Plus,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import { PARTS_CATALOG } from '../catalog/partsCatalog';
import {
  getDrivenJointCandidates,
  type MotionTimelineTrack,
  type MotionTrackEasing,
  type MotionTrackInputMode,
  type MotionTrackProperty,
} from '../engine/motionTimeline';
import { subscribeLiveMotion } from '../scene/liveMotionBridge';
import { useCadStore } from '../store/useCadStore';

interface LaneGroup {
  key: string;
  instanceId: string;
  property: MotionTrackProperty;
  label: string;
  color: string;
  enabled: boolean;
  tracks: MotionTimelineTrack[];
}

interface DragState {
  mode: 'move' | 'resize-start' | 'resize-end';
  trackId: string;
  startX: number;
  origStart: number;
  origEnd: number;
  gridWidthPx: number;
}

const JOINT_TYPE_BADGE: Record<string, string> = {
  revolute: '回転',
  cylindrical: '円筒',
  slider: 'スライダ',
  rigid: '固定',
  ball: 'ボール',
};

function formatSigned(n: number, digits = 0): string {
  const rounded = Number(n.toFixed(digits));
  return rounded > 0 ? `+${rounded}` : `${rounded}`;
}

function getClipSummary(track: MotionTimelineTrack): { main: string; sub: string } {
  const dur = Math.max(0, track.endSec - track.startSec);
  const delta = track.toValue - track.fromValue;
  const unit = track.property === 'rotation_deg' ? '°' : 'mm';
  const speed =
    typeof track.speedPerSec === 'number'
      ? track.speedPerSec
      : dur > 1e-6
        ? delta / dur
        : 0;

  if (track.inputMode === 'delta') {
    return {
      main: `${formatSigned(delta, track.property === 'rotation_deg' ? 0 : 1)}${unit}`,
      sub: `${dur.toFixed(1)}s · ${formatSigned(speed, 1)}${unit}/s`,
    };
  }
  return {
    main: `${formatSigned(speed, 1)}${unit}/s`,
    sub: `${dur.toFixed(1)}s (${formatSigned(delta, track.property === 'rotation_deg' ? 0 : 1)}${unit})`,
  };
}

export function MotionTimelineEditor() {
  const parts = useCadStore((s) => s.parts);
  const solvedScene = useCadStore((s) => s.computedAssembly.solvedScene);
  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const isPlaying = useCadStore((s) => s.isPlaying);
  const motionTimeSec = useCadStore((s) => s.motionTimeSec);
  const motionBarOpen = useCadStore((s) => s.motionBarOpen);
  const tracks = useCadStore((s) => s.motionTimelineTracks);
  const durationSec = useCadStore((s) => s.motionTimelineDurationSec);
  const selectedTrackId = useCadStore((s) => s.selectedMotionTrackId);

  const selectPart = useCadStore((s) => s.selectPart);
  const selectMotionTrack = useCadStore((s) => s.selectMotionTrack);
  const setMotionTimelineExpanded = useCadStore((s) => s.setMotionTimelineExpanded);
  const addMotionTimelineTrack = useCadStore((s) => s.addMotionTimelineTrack);
  const addSequentialTrackAfter = useCadStore((s) => s.addSequentialTrackAfter);
  const updateMotionTimelineTrack = useCadStore((s) => s.updateMotionTimelineTrack);
  const removeMotionTimelineTrack = useCadStore((s) => s.removeMotionTimelineTrack);
  const duplicateMotionTimelineTrack = useCadStore((s) => s.duplicateMotionTimelineTrack);
  const setMotionLaneEnabled = useCadStore((s) => s.setMotionLaneEnabled);
  const setMotionTimeSec = useCadStore((s) => s.setMotionTimeSec);
  const scrubMotionTimeLive = useCadStore((s) => s.scrubMotionTimeLive);
  const setPlaying = useCadStore((s) => s.setPlaying);
  const exportProjectJson = useCadStore((s) => s.exportProjectJson);

  const handleSaveProject = () => {
    const json = exportProjectJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mechblock-design-${new Date().toISOString().slice(0, 10)}.gbc`;
    a.click();
    URL.revokeObjectURL(url);
    const trackCount = useCadStore.getState().motionTimelineTracks.length;
    useCadStore.setState({
      statusMessage: {
        type: 'success',
        text:
          trackCount > 0
            ? `プロジェクトを保存しました（タイムライン ${trackCount} クリップ含む）`
            : 'プロジェクトを保存しました（.gbc）',
      },
    });
  };

  const [zoom, setZoom] = useState(1);
  const [wide, setWide] = useState(false);
  const [dragging, setDragging] = useState<DragState | null>(null);
  const gridInnerRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);

  // Only parts whose drive is ON (`driver.enabled === true`) are editable here
  const candidates = useMemo(
    () => getDrivenJointCandidates(parts, PARTS_CATALOG, solvedScene),
    [parts, solvedScene],
  );

  const candidateById = useMemo(
    () => new Map(candidates.map((c) => [c.instanceId, c])),
    [candidates],
  );

  const drivenTracks = useMemo(
    () => tracks.filter((t) => candidateById.has(t.instanceId)),
    [tracks, candidateById],
  );

  const lanes = useMemo<LaneGroup[]>(() => {
    const map = new Map<string, LaneGroup>();
    for (const track of drivenTracks) {
      const cand = candidateById.get(track.instanceId);
      if (!cand) continue;
      const key = `${track.instanceId}:${track.property}`;
      const existing = map.get(key);
      if (existing) {
        existing.tracks.push(track);
        if (track.enabled !== false) existing.enabled = true;
      } else {
        map.set(key, {
          key,
          instanceId: track.instanceId,
          property: track.property,
          label: cand.label,
          color: track.color ?? '#dc2626',
          enabled: track.enabled !== false,
          tracks: [track],
        });
      }
    }
    return Array.from(map.values());
  }, [drivenTracks, candidateById]);

  const selectedTrack = useMemo(
    () => drivenTracks.find((t) => t.id === selectedTrackId) ?? null,
    [drivenTracks, selectedTrackId],
  );

  const safeDuration = Math.max(0.5, durationSec);

  // Sync playhead DOM left position smoothly without re-rendering all track bars during 60fps playback
  useEffect(() => {
    const updatePlayhead = (t: number) => {
      if (!playheadRef.current) return;
      const pct = Math.max(0, Math.min(100, (t / safeDuration) * 100));
      playheadRef.current.style.left = `${pct}%`;
    };
    updatePlayhead(motionTimeSec);
    if (!isPlaying && !scrubbingRef.current) return;
    return subscribeLiveMotion((t) => {
      updatePlayhead(t);
    });
  }, [isPlaying, motionTimeSec, safeDuration]);

  // Global pointer listeners for clip move/resize dragging
  useEffect(() => {
    if (!dragging) return;
    const handleMove = (e: PointerEvent) => {
      const dxPx = e.clientX - dragging.startX;
      const dtRaw = (dxPx / Math.max(1, dragging.gridWidthPx)) * safeDuration;
      const snapStep = e.altKey ? 0.01 : 0.1;
      const snap = (v: number) => Math.round(v / snapStep) * snapStep;
      const minLen = 0.1;

      if (dragging.mode === 'move') {
        const len = dragging.origEnd - dragging.origStart;
        const nextStart = Math.max(0, snap(dragging.origStart + dtRaw));
        updateMotionTimelineTrack(dragging.trackId, {
          startSec: nextStart,
          endSec: Number((nextStart + len).toFixed(3)),
        });
      } else if (dragging.mode === 'resize-start') {
        const nextStart = Math.max(
          0,
          Math.min(dragging.origEnd - minLen, snap(dragging.origStart + dtRaw)),
        );
        updateMotionTimelineTrack(dragging.trackId, {
          startSec: Number(nextStart.toFixed(3)),
        });
      } else {
        const nextEnd = Math.max(dragging.origStart + minLen, snap(dragging.origEnd + dtRaw));
        updateMotionTimelineTrack(dragging.trackId, {
          endSec: Number(nextEnd.toFixed(3)),
        });
      }
    };
    const handleUp = () => setDragging(null);
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [dragging, safeDuration, updateMotionTimelineTrack]);

  // Time ruler ticks
  const rulerTicks = useMemo(() => {
    const majorStep =
      safeDuration <= 8 ? 1 : safeDuration <= 20 ? 2 : safeDuration <= 60 ? 5 : 10;
    const subStep = majorStep === 1 ? 0.5 : majorStep / 2;
    const ticks: Array<{ time: number; major: boolean }> = [];
    for (let t = 0; t <= safeDuration + 1e-6; t += subStep) {
      const rounded = Math.round(t * 100) / 100;
      const isMajor = Math.abs(rounded / majorStep - Math.round(rounded / majorStep)) < 1e-4;
      ticks.push({ time: rounded, major: isMajor });
    }
    return ticks;
  }, [safeDuration]);

  const computeTimeFromPointer = (clientX: number): number => {
    const el = gridInnerRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return Math.round(ratio * safeDuration * 100) / 100;
  };

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (isPlaying) setPlaying(false);
    scrubbingRef.current = true;
    const initialT = computeTimeFromPointer(e.clientX);
    scrubMotionTimeLive(initialT);
    if (playheadRef.current) {
      playheadRef.current.style.left = `${Math.max(0, Math.min(100, (initialT / safeDuration) * 100))}%`;
    }

    const handleMove = (ev: PointerEvent) => {
      const t = computeTimeFromPointer(ev.clientX);
      scrubMotionTimeLive(t);
      if (playheadRef.current) {
        playheadRef.current.style.left = `${Math.max(0, Math.min(100, (t / safeDuration) * 100))}%`;
      }
    };
    const handleUp = (ev: PointerEvent) => {
      scrubbingRef.current = false;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      setMotionTimeSec(computeTimeFromPointer(ev.clientX));
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const startClipDrag = (
    e: React.PointerEvent,
    track: MotionTimelineTrack,
    mode: DragState['mode'],
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    selectMotionTrack(track.id);
    selectPart(track.instanceId);
    const width = gridInnerRef.current?.getBoundingClientRect().width ?? 500;
    setDragging({
      mode,
      trackId: track.id,
      startX: e.clientX,
      origStart: track.startSec,
      origEnd: track.endSec,
      gridWidthPx: width,
    });
  };

  const selectedTrackDuration = selectedTrack
    ? Math.max(0.05, Number((selectedTrack.endSec - selectedTrack.startSec).toFixed(2)))
    : 0;
  const selectedTrackDelta = selectedTrack
    ? Number((selectedTrack.toValue - selectedTrack.fromValue).toFixed(2))
    : 0;
  const selectedTrackSpeed = selectedTrack
    ? Number(
        (
          selectedTrack.speedPerSec ??
          selectedTrackDelta / Math.max(0.05, selectedTrackDuration)
        ).toFixed(2),
      )
    : 0;
  const selectedUnit = selectedTrack?.property === 'slide_mm' ? 'mm' : '°';
  const selectedInputMode: MotionTrackInputMode = selectedTrack?.inputMode ?? 'speed';
  const selectedCand = selectedTrack ? candidateById.get(selectedTrack.instanceId) : undefined;
  const supportedProps = selectedCand?.supportedProperties ?? ['rotation_deg'];

  return (
    <aside
      className={`fixed right-3 z-30 ${
        motionBarOpen ? 'bottom-[74px]' : 'bottom-[30px]'
      } ${
        wide ? 'w-[min(860px,calc(100vw-24px))]' : 'w-[min(640px,calc(100vw-24px))]'
      } max-h-[52vh] rounded-xl border border-neutral-300 bg-white shadow-2xl overflow-hidden flex flex-col text-neutral-900`}
    >
      {/* Header Bar */}
      <div className="bg-neutral-950 text-white px-3 py-1.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Film className="w-3.5 h-3.5 text-red-400 shrink-0" />
          <span className="text-xs font-bold whitespace-nowrap">タイムライン編集</span>
          <span className="px-1.5 py-0.5 rounded-full bg-white/15 text-[10px] font-mono whitespace-nowrap">
            駆動ON: {candidates.length}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={candidates.length === 0}
            onClick={() => addMotionTimelineTrack()}
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white text-[10px] font-semibold cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>クリップ追加</span>
          </button>
          <button
            type="button"
            onClick={handleSaveProject}
            title="タイムライン込みでプロジェクト保存 (.gbc)"
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-white text-[10px] font-semibold cursor-pointer"
          >
            <Download className="w-3 h-3" />
            <span>保存</span>
          </button>
          <button
            type="button"
            onClick={() => setWide((w) => !w)}
            title={wide ? '標準幅に戻す' : '横幅を広げる'}
            className="p-1 rounded text-neutral-300 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            {wide ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setMotionTimelineExpanded(false)}
            title="タイムライン編集を閉じる"
            className="p-1 rounded text-neutral-300 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Selected Clip Inspector Strip */}
      <div className="min-h-9 px-2.5 py-1 border-b border-neutral-200 bg-white flex flex-wrap items-center gap-1.5 text-[11px] shrink-0">
        {selectedTrack ? (
          <>
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: selectedTrack.color ?? '#dc2626' }}
            />
            <select
              value={selectedTrack.instanceId}
              onChange={(e) => {
                const nextId = e.target.value;
                const cand = candidateById.get(nextId);
                updateMotionTimelineTrack(selectedTrack.id, {
                  instanceId: nextId,
                  property: cand?.defaultProperty ?? selectedTrack.property,
                });
                selectPart(nextId);
              }}
              className="px-1.5 py-0.5 rounded bg-neutral-50 border border-neutral-300 text-[11px] max-w-44"
            >
              {candidates.map((c) => (
                <option key={c.instanceId} value={c.instanceId}>
                  [{JOINT_TYPE_BADGE[c.jointType] ?? c.jointType}] {c.label}
                </option>
              ))}
            </select>

            {supportedProps.length > 1 ? (
              <div className="flex items-center rounded border border-neutral-300 overflow-hidden bg-neutral-100">
                {supportedProps.map((prop) => (
                  <button
                    key={prop}
                    type="button"
                    onClick={() =>
                      updateMotionTimelineTrack(selectedTrack.id, {
                        property: prop,
                        inputMode: selectedInputMode,
                        speedPerSec: prop === 'slide_mm' ? 8 : 90,
                        fromValue: 0,
                        toValue: prop === 'slide_mm' ? 16 : 180,
                      })
                    }
                    className={`px-1.5 py-0.5 text-[10px] font-medium cursor-pointer ${
                      selectedTrack.property === prop
                        ? 'bg-neutral-900 text-white'
                        : 'text-neutral-600 hover:bg-neutral-200'
                    }`}
                  >
                    {prop === 'rotation_deg' ? '回転' : 'スライダ'}
                  </button>
                ))}
              </div>
            ) : (
              <span className="px-1.5 py-0.5 rounded bg-neutral-100 text-[10px] font-medium text-neutral-700 border border-neutral-200">
                {selectedTrack.property === 'rotation_deg' ? '回転' : 'スライダ'}
              </span>
            )}

            {/* Speed vs Delta Mode */}
            <div className="flex items-center rounded border border-neutral-300 overflow-hidden bg-neutral-100">
              <button
                type="button"
                onClick={() =>
                  updateMotionTimelineTrack(selectedTrack.id, {
                    inputMode: 'speed',
                    speedPerSec: selectedTrackSpeed,
                  })
                }
                className={`px-1.5 py-0.5 text-[10px] font-medium cursor-pointer ${
                  selectedInputMode === 'speed'
                    ? 'bg-red-600 text-white'
                    : 'text-neutral-600 hover:bg-neutral-200'
                }`}
              >
                速度
              </button>
              <button
                type="button"
                onClick={() =>
                  updateMotionTimelineTrack(selectedTrack.id, {
                    inputMode: 'delta',
                    toValue: selectedTrack.toValue,
                  })
                }
                className={`px-1.5 py-0.5 text-[10px] font-medium cursor-pointer ${
                  selectedInputMode === 'delta'
                    ? 'bg-red-600 text-white'
                    : 'text-neutral-600 hover:bg-neutral-200'
                }`}
              >
                移動量
              </button>
            </div>

            {selectedInputMode === 'speed' ? (
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step={selectedTrack.property === 'slide_mm' ? 1 : 15}
                  value={selectedTrackSpeed}
                  onChange={(e) => {
                    const v = Number.parseFloat(e.target.value);
                    if (Number.isFinite(v)) {
                      updateMotionTimelineTrack(selectedTrack.id, {
                        inputMode: 'speed',
                        speedPerSec: v,
                      });
                    }
                  }}
                  className="w-14 px-1 py-0.5 text-right font-mono bg-white border border-neutral-300 rounded text-[11px]"
                />
                <span className="text-[10px] text-neutral-500">{selectedUnit}/s</span>
                <button
                  type="button"
                  title="正逆を反転"
                  onClick={() =>
                    updateMotionTimelineTrack(selectedTrack.id, {
                      inputMode: 'speed',
                      speedPerSec: -selectedTrackSpeed,
                    })
                  }
                  className="px-1 py-0.5 rounded border border-neutral-300 bg-neutral-100 hover:bg-neutral-200 text-[10px] font-mono cursor-pointer"
                >
                  ±
                </button>
                <span className="text-[10px] font-mono text-neutral-500 bg-neutral-100 px-1 py-0.5 rounded">
                  計 {formatSigned(selectedTrackDelta, 1)}
                  {selectedUnit}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step={selectedTrack.property === 'slide_mm' ? 2 : 15}
                  value={selectedTrackDelta}
                  onChange={(e) => {
                    const v = Number.parseFloat(e.target.value);
                    if (Number.isFinite(v)) {
                      updateMotionTimelineTrack(selectedTrack.id, {
                        inputMode: 'delta',
                        toValue: selectedTrack.fromValue + v,
                      });
                    }
                  }}
                  className="w-14 px-1 py-0.5 text-right font-mono bg-white border border-neutral-300 rounded text-[11px]"
                />
                <span className="text-[10px] text-neutral-500">{selectedUnit}</span>
                <span className="text-[10px] font-mono text-neutral-500 bg-neutral-100 px-1 py-0.5 rounded">
                  平均 {formatSigned(selectedTrackSpeed, 1)}
                  {selectedUnit}/s
                </span>
              </div>
            )}

            <label className="flex items-center gap-0.5 text-[10px]">
              <span className="text-neutral-500">開始</span>
              <input
                type="number"
                min={0}
                step={0.1}
                value={Number(selectedTrack.startSec.toFixed(2))}
                onChange={(e) => {
                  const v = Number.parseFloat(e.target.value);
                  if (Number.isFinite(v) && v >= 0) {
                    const len = Math.max(0.1, selectedTrack.endSec - selectedTrack.startSec);
                    updateMotionTimelineTrack(selectedTrack.id, {
                      startSec: v,
                      endSec: Number((v + len).toFixed(2)),
                    });
                  }
                }}
                className="w-11 px-1 py-0.5 text-right font-mono bg-white border border-neutral-300 rounded"
              />
              <span className="text-neutral-400">s</span>
            </label>

            <label className="flex items-center gap-0.5 text-[10px]">
              <span className="text-neutral-500">長さ</span>
              <input
                type="number"
                min={0.1}
                step={0.1}
                value={selectedTrackDuration}
                onChange={(e) => {
                  const len = Number.parseFloat(e.target.value);
                  if (Number.isFinite(len) && len >= 0.1) {
                    updateMotionTimelineTrack(selectedTrack.id, {
                      endSec: Number((selectedTrack.startSec + len).toFixed(2)),
                    });
                  }
                }}
                className="w-11 px-1 py-0.5 text-right font-mono bg-white border border-neutral-300 rounded"
              />
              <span className="text-neutral-400">s</span>
            </label>

            <select
              value={selectedTrack.easing}
              onChange={(e) =>
                updateMotionTimelineTrack(selectedTrack.id, {
                  easing: e.target.value as MotionTrackEasing,
                })
              }
              title="加減速イージング"
              className="px-1 py-0.5 rounded bg-white border border-neutral-300 text-[10px]"
            >
              <option value="linear">リニア</option>
              <option value="ease_in_out">スムーズ</option>
            </select>

            <div className="flex items-center gap-1 ml-auto shrink-0">
              <button
                type="button"
                onClick={() => addSequentialTrackAfter(selectedTrack.id)}
                title="このクリップの終了直後に別の駆動ON軸（または同じ軸）を追加"
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white text-[10px] font-semibold cursor-pointer"
              >
                <ArrowRight className="w-3 h-3" />
                <span>続けて追加</span>
              </button>
              <button
                type="button"
                onClick={() => duplicateMotionTimelineTrack(selectedTrack.id)}
                title="直後に複製"
                className="p-1 rounded border border-neutral-300 hover:bg-neutral-100 text-neutral-600 cursor-pointer"
              >
                <Copy className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() =>
                  updateMotionTimelineTrack(selectedTrack.id, {
                    enabled: selectedTrack.enabled === false,
                  })
                }
                title={selectedTrack.enabled === false ? '有効にする' : 'ミュート'}
                className="p-1 rounded border border-neutral-300 hover:bg-neutral-100 text-neutral-600 cursor-pointer"
              >
                {selectedTrack.enabled === false ? (
                  <EyeOff className="w-3 h-3 text-neutral-400" />
                ) : (
                  <Eye className="w-3 h-3" />
                )}
              </button>
              <button
                type="button"
                onClick={() => removeMotionTimelineTrack(selectedTrack.id)}
                title="クリップを削除"
                className="p-1 rounded border border-neutral-300 hover:bg-red-50 text-neutral-600 hover:text-red-600 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </>
        ) : candidates.length === 0 ? (
          <span className="text-[11px] text-neutral-500">
            右パネルの「駆動」タブで回転軸やスライダの駆動をONにすると、ここで制御できます。
          </span>
        ) : (
          <div className="flex flex-wrap items-center gap-1 w-full">
            <span className="text-[10px] text-neutral-500 mr-1">駆動ONから追加:</span>
            {candidates.map((cand) => (
              <button
                key={cand.instanceId}
                type="button"
                onClick={() =>
                  addMotionTimelineTrack({
                    instanceId: cand.instanceId,
                    property: cand.defaultProperty,
                  })
                }
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-neutral-100 hover:bg-red-50 hover:text-red-700 hover:border-red-300 border border-neutral-300 text-[10px] font-medium cursor-pointer max-w-44"
              >
                <Plus className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">{cand.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Multi-Track Video-Editor Grid */}
      <div className="min-h-36 max-h-60 overflow-auto flex relative select-none bg-neutral-50">
        {/* Sticky Left Track Headers */}
        <div className="w-44 shrink-0 sticky left-0 z-20 bg-white border-r border-neutral-200 flex flex-col">
          <div className="h-6 px-2 border-b border-neutral-200 bg-neutral-100 sticky top-0 z-30 flex items-center justify-between text-[10px] text-neutral-600">
            <span className="font-semibold">トラック ({lanes.length})</span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                title="縮小"
                className="p-0.5 rounded hover:bg-neutral-200 cursor-pointer"
              >
                <Minus className="w-2.5 h-2.5" />
              </button>
              <span className="font-mono w-6 text-center">{zoom.toFixed(1)}x</span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}
                title="拡大"
                className="p-0.5 rounded hover:bg-neutral-200 cursor-pointer"
              >
                <Plus className="w-2.5 h-2.5" />
              </button>
            </div>
          </div>

          {lanes.length === 0 ? (
            <div className="flex-1 min-h-24 px-2 py-3 text-[10px] text-neutral-400 flex items-center">
              {candidates.length === 0 ? '駆動ONなし' : 'クリップ未追加'}
            </div>
          ) : (
            lanes.map((lane) => (
              <div
                key={lane.key}
                className={`h-9 px-1.5 border-b border-neutral-200 flex items-center gap-1 text-[10px] ${
                  selectedInstanceId === lane.instanceId ? 'bg-red-50/70' : 'bg-white'
                }`}
              >
                <span
                  className="w-1 h-5 rounded-full shrink-0"
                  style={{ backgroundColor: lane.enabled ? lane.color : '#a3a3a3' }}
                />
                {lane.property === 'rotation_deg' ? (
                  <RotateCw className="w-3 h-3 text-neutral-500 shrink-0" />
                ) : (
                  <MoveHorizontal className="w-3 h-3 text-neutral-500 shrink-0" />
                )}
                <button
                  type="button"
                  onClick={() => selectPart(lane.instanceId)}
                  className={`flex-1 min-w-0 text-left truncate cursor-pointer hover:text-red-600 ${
                    lane.enabled ? 'text-neutral-800 font-medium' : 'text-neutral-400 line-through'
                  }`}
                  title={`${lane.label} (${lane.property === 'rotation_deg' ? '回転' : 'スライダ'})`}
                >
                  {lane.label}
                </button>
                <button
                  type="button"
                  onClick={() => setMotionLaneEnabled(lane.instanceId, lane.property, !lane.enabled)}
                  title={lane.enabled ? 'トラックをミュート' : 'トラックを有効化'}
                  className="p-0.5 rounded hover:bg-neutral-100 text-neutral-500 cursor-pointer shrink-0"
                >
                  {lane.enabled ? (
                    <Eye className="w-3 h-3" />
                  ) : (
                    <EyeOff className="w-3 h-3 text-neutral-400" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const lastEnd = lane.tracks.reduce((max, t) => Math.max(max, t.endSec), 0);
                    addMotionTimelineTrack({
                      instanceId: lane.instanceId,
                      property: lane.property,
                      startSec: lastEnd,
                      endSec: lastEnd + 2,
                      color: lane.color,
                    });
                  }}
                  title="末尾にクリップ追加"
                  className="p-0.5 rounded hover:bg-neutral-100 text-neutral-500 hover:text-red-600 cursor-pointer shrink-0"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Right Timeline Grid */}
        <div className="flex-1 min-w-0 relative">
          <div
            ref={gridInnerRef}
            className="relative min-h-full flex flex-col"
            style={{ width: `${zoom * 100}%`, minWidth: '100%' }}
          >
            {/* Time Ruler */}
            <div
              onPointerDown={handleRulerPointerDown}
              className="h-6 sticky top-0 z-10 bg-neutral-100 border-b border-neutral-300 relative cursor-ew-resize"
              title="クリックまたはドラッグして再生位置を移動"
            >
              {rulerTicks.map((tick) => {
                const leftPct = (tick.time / safeDuration) * 100;
                return (
                  <div
                    key={tick.time}
                    className="absolute bottom-0 flex flex-col items-start pointer-events-none"
                    style={{ left: `${leftPct}%` }}
                  >
                    {tick.major && (
                      <span className="text-[9px] font-mono text-neutral-500 -translate-x-1/2 pl-0.5 mb-0.5 whitespace-nowrap">
                        {tick.time}s
                      </span>
                    )}
                    <div
                      className={`w-px ${tick.major ? 'h-2 bg-neutral-500' : 'h-1 bg-neutral-300'}`}
                    />
                  </div>
                );
              })}
            </div>

            {/* Lane Rows */}
            {lanes.length === 0 ? (
              <div className="flex-1 min-h-24 px-4 py-3 flex flex-col items-center justify-center gap-2 text-center text-[11px] text-neutral-500">
                {candidates.length === 0 ? (
                  <p>
                    駆動ONのパーツがありません。
                    <br />
                    右パネルの「駆動」タブで対象パーツの駆動をONにしてください。
                  </p>
                ) : (
                  <>
                    <p>駆動ONのパーツをクリップに追加して、速度や順番を制御できます。</p>
                    <button
                      type="button"
                      onClick={() => addMotionTimelineTrack()}
                      className="flex items-center gap-1 px-3 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold cursor-pointer shadow-xs"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>最初のクリップを追加</span>
                    </button>
                  </>
                )}
              </div>
            ) : (
              lanes.map((lane) => (
                <div
                  key={lane.key}
                  onClick={() => selectMotionTrack(null)}
                  className="h-9 border-b border-neutral-200 relative bg-neutral-50/60"
                >
                  {rulerTicks
                    .filter((t) => t.major)
                    .map((tick) => (
                      <div
                        key={tick.time}
                        className="absolute top-0 bottom-0 w-px bg-neutral-200/80 pointer-events-none"
                        style={{ left: `${(tick.time / safeDuration) * 100}%` }}
                      />
                    ))}

                  {lane.tracks.map((track) => {
                    const leftPct = Math.max(0, (track.startSec / safeDuration) * 100);
                    const widthPct = Math.max(
                      2.2,
                      ((track.endSec - track.startSec) / safeDuration) * 100,
                    );
                    const isSelected = track.id === selectedTrackId;
                    const isEnabled = track.enabled !== false;
                    const summary = getClipSummary(track);
                    const barColor = isEnabled ? (track.color ?? lane.color) : '#9ca3af';

                    return (
                      <div
                        key={track.id}
                        onPointerDown={(e) => startClipDrag(e, track, 'move')}
                        onClick={(e) => e.stopPropagation()}
                        title={`${lane.label}\n${track.startSec.toFixed(2)}s 〜 ${track.endSec.toFixed(2)}s\n${summary.main} / ${summary.sub}`}
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          backgroundColor: barColor,
                        }}
                        className={`absolute top-1 bottom-1 rounded-md flex items-center text-white overflow-hidden cursor-grab active:cursor-grabbing transition-shadow ${
                          isSelected
                            ? 'ring-2 ring-neutral-900 ring-offset-1 shadow-md z-10'
                            : 'shadow-xs hover:brightness-110'
                        } ${isEnabled ? 'opacity-95' : 'opacity-45'}`}
                      >
                        <div
                          onPointerDown={(e) => startClipDrag(e, track, 'resize-start')}
                          className="w-2 h-full cursor-ew-resize bg-black/15 hover:bg-black/35 shrink-0"
                        />
                        <div className="flex-1 min-w-0 px-1 flex items-center gap-1 overflow-hidden pointer-events-none">
                          <span className="text-[10px] font-bold font-mono whitespace-nowrap">
                            {summary.main}
                          </span>
                          <span className="text-[9px] font-mono opacity-85 truncate">
                            {summary.sub}
                          </span>
                          {track.easing === 'ease_in_out' && (
                            <span className="text-[8px] px-1 rounded bg-black/20 shrink-0">
                              S
                            </span>
                          )}
                        </div>
                        <div
                          onPointerDown={(e) => startClipDrag(e, track, 'resize-end')}
                          className="w-2 h-full cursor-ew-resize bg-black/15 hover:bg-black/35 shrink-0"
                        />
                      </div>
                    );
                  })}
                </div>
              ))
            )}

            {/* Vertical Red Playhead Line */}
            <div
              ref={playheadRef}
              style={{ left: `${Math.max(0, Math.min(100, (motionTimeSec / safeDuration) * 100))}%` }}
              className="absolute top-0 bottom-0 w-0.5 bg-red-600 pointer-events-none z-20"
            >
              <div className="w-2.5 h-2.5 bg-red-600 -translate-x-1 rotate-45 -mt-1 rounded-[1px]" />
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}
