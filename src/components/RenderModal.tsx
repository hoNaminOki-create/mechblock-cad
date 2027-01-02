import { useEffect, useRef, useState } from 'react';
import { Camera, Download, Film, Image as ImageIcon, Loader2, Plus, Trash2, X } from 'lucide-react';
import { formatPartCode, PARTS_CATALOG } from '../catalog/partsCatalog';
import {
  getDrivenJointCandidates,
  type MotionTimelineTrack,
  type MotionTrackEasing,
  type MotionTrackProperty,
} from '../engine/motionTimeline';
import {
  computeStudioVideoFrame,
  renderStudioImage,
  renderStudioVideo,
  type StudioBackdrop,
  type StudioCameraAngle,
  type StudioImageFormat,
  type StudioVideoAnimation,
  type StudioVideoFormat,
} from '../scene/studioRenderer';
import { useCadStore } from '../store/useCadStore';

type RenderTab = 'image' | 'video';

interface ResolutionPreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

const IMAGE_RESOLUTIONS: ResolutionPreset[] = [
  { id: 'hd', label: 'HD (1280×720)', width: 1280, height: 720 },
  { id: 'fhd', label: 'Full HD (1920×1080)', width: 1920, height: 1080 },
  { id: 'square', label: '正方形 (1080×1080)', width: 1080, height: 1080 },
  { id: 'uhd', label: '4K (3840×2160)', width: 3840, height: 2160 },
];

const VIDEO_RESOLUTIONS: ResolutionPreset[] = [
  { id: 'hd', label: 'HD (1280×720)', width: 1280, height: 720 },
  { id: 'fhd', label: 'Full HD (1920×1080)', width: 1920, height: 1080 },
  { id: 'square', label: '正方形 (1080×1080)', width: 1080, height: 1080 },
];

export function RenderModal() {
  const renderModalOpen = useCadStore((s) => s.renderModalOpen);
  const setRenderModalOpen = useCadStore((s) => s.setRenderModalOpen);
  const parts = useCadStore((s) => s.parts);
  const solvedScene = useCadStore((s) => s.computedAssembly.solvedScene);
  const storeShowEdges = useCadStore((s) => s.showEdges);
  const storeGravityEnabled = useCadStore((s) => s.gravityEnabled);
  const rawTimelineTracks = useCadStore((s) => s.motionTimelineTracks);
  const storeTimelineDurationSec = useCadStore((s) => s.motionTimelineDurationSec);
  const addMotionTimelineTrack = useCadStore((s) => s.addMotionTimelineTrack);
  const updateMotionTimelineTrack = useCadStore((s) => s.updateMotionTimelineTrack);
  const removeMotionTimelineTrack = useCadStore((s) => s.removeMotionTimelineTrack);

  const [tab, setTab] = useState<RenderTab>('image');
  const [resId, setResId] = useState<string>('fhd');
  const [backdrop, setBackdrop] = useState<StudioBackdrop>('studio_white');
  const [cameraAngle, setCameraAngle] = useState<StudioCameraAngle>('current');
  const [showEdges, setShowEdges] = useState<boolean>(storeShowEdges);
  const [gravityEnabled, setGravityEnabled] = useState<boolean>(storeGravityEnabled);
  const [shadows, setShadows] = useState<boolean>(true);
  const [physicalTransmission, setPhysicalTransmission] = useState<boolean>(true);
  const [animationMode, setAnimationMode] = useState<StudioVideoAnimation>('motion_turntable');
  const [durationSec, setDurationSec] = useState<number>(5);
  const [durationInput, setDurationInput] = useState<string>('5');
  const [fps, setFps] = useState<number>(30);
  const [exposure, setExposure] = useState<number>(0.82);

  const [isRendering, setIsRendering] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageFormat, setImageFormat] = useState<StudioImageFormat>('png');
  const [imageExt, setImageExt] = useState<StudioImageFormat>('png');
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoFormat, setVideoFormat] = useState<StudioVideoFormat>('mp4');
  const [videoExt, setVideoExt] = useState<StudioVideoFormat>('mp4');

  const abortRef = useRef<AbortController | null>(null);
  const prevOpenRef = useRef(false);

  const drivenCandidates = getDrivenJointCandidates(parts, PARTS_CATALOG, solvedScene);
  const drivenIdSet = new Set(drivenCandidates.map((c) => c.instanceId));
  const timelineTracks = rawTimelineTracks.filter((t) => drivenIdSet.has(t.instanceId));
  const maxTrackEndSec = timelineTracks.reduce((max, t) => Math.max(max, t.endSec), 0);
  const roundedMaxTrackEndSec = Number(maxTrackEndSec.toFixed(1));
  const safeStoreTimelineDur = Number(
    Math.max(0.5, Math.min(120, storeTimelineDurationSec)).toFixed(1),
  );

  const applyDurationValue = (val: number) => {
    const clamped = Math.max(0.5, Math.min(120, Number(val.toFixed(2))));
    setDurationSec(clamped);
    setDurationInput(String(clamped));
  };

  useEffect(() => {
    if (renderModalOpen && !prevOpenRef.current) {
      setShowEdges(storeShowEdges);
      setGravityEnabled(storeGravityEnabled);
      if (timelineTracks.length > 0) {
        setAnimationMode((cur) => (cur === 'motion_turntable' ? 'timeline' : cur));
        applyDurationValue(storeTimelineDurationSec);
      }
    }
    prevOpenRef.current = renderModalOpen;
  }, [renderModalOpen, timelineTracks.length, storeTimelineDurationSec, storeShowEdges, storeGravityEnabled]);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [videoPreviewUrl]);

  useEffect(() => {
    if (!renderModalOpen && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, [renderModalOpen]);

  if (!renderModalOpen) return null;

  const resOptions = tab === 'image' ? IMAGE_RESOLUTIONS : VIDEO_RESOLUTIONS;
  const activeRes = resOptions.find((r) => r.id === resId) ?? resOptions[0];
  const effectiveBackdrop: Exclude<StudioBackdrop, 'transparent'> =
    backdrop === 'transparent' ? 'studio_white' : backdrop;

  const showTimelineEditor =
    tab === 'video' &&
    (animationMode === 'timeline' || animationMode === 'timeline_turntable');

  const handleAddTrack = () => {
    const first = drivenCandidates[0];
    if (!first) return;
    addMotionTimelineTrack({
      instanceId: first.instanceId,
      property: first.defaultProperty,
      startSec: 0,
      endSec: durationSec,
      fromValue: 0,
      toValue: first.defaultProperty === 'slide_mm' ? 16 : 360,
      inputMode: 'delta',
      easing: 'ease_in_out',
    });
  };

  const handleUpdateTrack = (id: string, patch: Partial<MotionTimelineTrack>) => {
    updateMotionTimelineTrack(id, patch);
  };

  const handleRemoveTrack = (id: string) => {
    removeMotionTimelineTrack(id);
  };

  const handleRenderImage = async () => {
    setErrorMsg(null);
    setIsRendering(true);
    try {
      useCadStore.getState().flushLiveMotionToStore();
      const latestState = useCadStore.getState();
      const imageSolvedScene =
        gravityEnabled === latestState.gravityEnabled
          ? latestState.computedAssembly.solvedScene
          : computeStudioVideoFrame(
              latestState.parts,
              {
                animationMode: latestState.motionStudyMode === 'timeline' ? 'timeline' : 'motion',
                timelineTracks:
                  latestState.motionStudyMode === 'timeline' ? timelineTracks : undefined,
                gravityEnabled,
              },
              latestState.motionTimeSec,
            ).solvedScene;
      const result = await renderStudioImage(latestState.parts, imageSolvedScene, {
        width: activeRes.width,
        height: activeRes.height,
        backdrop:
          imageFormat === 'jpeg' && backdrop === 'transparent' ? 'studio_white' : backdrop,
        cameraAngle,
        showEdges,
        shadows,
        exposure,
        physicalTransmission,
        gravityEnabled,
        format: imageFormat,
      });
      setImagePreviewUrl(result.dataUrl);
      setImageExt(result.extension);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '画像レンダリングに失敗しました');
    } finally {
      setIsRendering(false);
    }
  };

  const handleRenderVideo = async () => {
    setErrorMsg(null);
    setIsRendering(true);
    setProgress(0);
    const ac = new AbortController();
    abortRef.current = ac;
    const clampedDuration = Math.max(0.5, Math.min(120, Number.isFinite(durationSec) ? durationSec : 5));

    try {
      const result = await renderStudioVideo(
        parts,
        {
          width: activeRes.width,
          height: activeRes.height,
          backdrop: effectiveBackdrop,
          cameraAngle,
          animationMode,
          durationSec: clampedDuration,
          fps,
          showEdges,
          shadows,
          exposure,
          physicalTransmission,
          gravityEnabled,
          timelineTracks,
          format: videoFormat,
        },
        (p) => setProgress(p),
        ac.signal,
      );
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
      const url = URL.createObjectURL(result.blob);
      setVideoPreviewUrl(url);
      setVideoExt(result.extension);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '動画レンダリングに失敗しました');
    } finally {
      abortRef.current = null;
      setIsRendering(false);
    }
  };

  const handleDownload = () => {
    const a = document.createElement('a');
    if (tab === 'image' && imagePreviewUrl) {
      a.href = imagePreviewUrl;
      a.download = `mechblock_render_${activeRes.width}x${activeRes.height}.${imageExt}`;
      a.click();
    } else if (tab === 'video' && videoPreviewUrl) {
      a.href = videoPreviewUrl;
      a.download = `mechblock_render_${activeRes.width}x${activeRes.height}.${videoExt}`;
      a.click();
    }
  };

  const hasParts = Object.keys(parts).length > 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-4xl bg-white text-neutral-900 rounded-xl border border-neutral-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="px-4 py-3 bg-neutral-950 text-white border-b border-neutral-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Camera className="w-4 h-4 text-red-500" />
            <h2 className="text-sm font-bold tracking-wide">スタジオレンダリング (画像・動画生成)</h2>
          </div>
          <button
            type="button"
            onClick={() => setRenderModalOpen(false)}
            className="p-1 rounded hover:bg-neutral-800 text-neutral-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[290px_1fr]">
          {/* Controls Column */}
          <div className="p-3.5 border-b md:border-b-0 md:border-r border-neutral-200 bg-neutral-50 space-y-3 overflow-y-auto text-xs">
            {/* Image / Video Switch */}
            <div className="grid grid-cols-2 gap-1 bg-neutral-200 p-0.5 rounded-lg">
              <button
                type="button"
                disabled={isRendering}
                onClick={() => setTab('image')}
                className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md font-semibold cursor-pointer transition-colors ${
                  tab === 'image'
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'text-neutral-700 hover:text-neutral-950'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>静止画 ({imageFormat.toUpperCase()})</span>
              </button>
              <button
                type="button"
                disabled={isRendering}
                onClick={() => setTab('video')}
                className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md font-semibold cursor-pointer transition-colors ${
                  tab === 'video'
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'text-neutral-700 hover:text-neutral-950'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                <span>動画 ({videoFormat.toUpperCase()})</span>
              </button>
            </div>

            {/* Output Format */}
            {tab === 'image' ? (
              <label className="block space-y-1">
                <span className="font-semibold text-neutral-800">出力形式</span>
                <select
                  value={imageFormat}
                  disabled={isRendering}
                  onChange={(e) => {
                    const nextFmt = e.target.value as StudioImageFormat;
                    setImageFormat(nextFmt);
                    if (nextFmt === 'jpeg' && backdrop === 'transparent') {
                      setBackdrop('studio_white');
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded bg-white border border-neutral-300 text-neutral-900"
                >
                  <option value="png">PNG (高画質・透過対応)</option>
                  <option value="jpeg">JPEG (軽量)</option>
                  <option value="webp">WebP (高圧縮)</option>
                </select>
              </label>
            ) : (
              <div className="space-y-1">
                <label className="block space-y-1">
                  <span className="font-semibold text-neutral-800">出力形式</span>
                  <select
                    value={videoFormat}
                    disabled={isRendering}
                    onChange={(e) => setVideoFormat(e.target.value as StudioVideoFormat)}
                    className="w-full px-2.5 py-1.5 rounded bg-white border border-neutral-300 text-neutral-900"
                  >
                    <option value="mp4">MP4 (H.264・汎用)</option>
                    <option value="webm">WebM (VP9・高圧縮)</option>
                    <option value="gif">GIF (アニメーション)</option>
                  </select>
                </label>
                {videoFormat === 'gif' && (
                  <p className="text-[10px] text-neutral-500 leading-snug">
                    GIFは再生互換とファイルサイズのため最大幅720px・最大20FPSで最適化出力されます。
                  </p>
                )}
              </div>
            )}

            {/* Resolution */}
            <label className="block space-y-1">
              <span className="font-semibold text-neutral-800">解像度</span>
              <select
                value={activeRes.id}
                disabled={isRendering}
                onChange={(e) => setResId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-white border border-neutral-300 text-neutral-900"
              >
                {resOptions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Camera Angle */}
            <label className="block space-y-1">
              <span className="font-semibold text-neutral-800">カメラアングル</span>
              <select
                value={cameraAngle}
                disabled={isRendering}
                onChange={(e) => setCameraAngle(e.target.value as StudioCameraAngle)}
                className="w-full px-2.5 py-1.5 rounded bg-white border border-neutral-300 text-neutral-900"
              >
                <option value="current">現在の3Dビュー視点</option>
                <option value="auto_iso">自動フィット (アイソメ)</option>
                <option value="front">正面 (Front)</option>
                <option value="top">上面 (Top)</option>
                <option value="side">側面 (Side)</option>
              </select>
            </label>

            {/* Backdrop */}
            <label className="block space-y-1">
              <span className="font-semibold text-neutral-800">背景スタジオ</span>
              <select
                value={tab === 'video' ? effectiveBackdrop : backdrop}
                disabled={isRendering}
                onChange={(e) => setBackdrop(e.target.value as StudioBackdrop)}
                className="w-full px-2.5 py-1.5 rounded bg-white border border-neutral-300 text-neutral-900"
              >
                <option value="studio_white">白スタジオ (クリーン)</option>
                <option value="studio_gray">ライトグレー</option>
                <option value="studio_dark">ダークスタジオ</option>
                {tab === 'image' && imageFormat !== 'jpeg' && (
                  <option value="transparent">背景透過 ({imageFormat.toUpperCase()})</option>
                )}
              </select>
            </label>

            {/* Video-specific Options */}
            {tab === 'video' && (
              <>
                <label className="block space-y-1">
                  <span className="font-semibold text-neutral-800">アニメーション</span>
                  <select
                    value={animationMode}
                    disabled={isRendering}
                    onChange={(e) => {
                      const nextMode = e.target.value as StudioVideoAnimation;
                      setAnimationMode(nextMode);
                      if (nextMode === 'timeline' || nextMode === 'timeline_turntable') {
                        applyDurationValue(storeTimelineDurationSec);
                      }
                    }}
                    className="w-full px-2.5 py-1.5 rounded bg-white border border-neutral-300 text-neutral-900"
                  >
                    <option value="motion_turntable">機構モーション + 360°回転</option>
                    <option value="motion">機構モーションのみ</option>
                    <option value="turntable">360°ターンテーブル回転</option>
                    <option value="timeline">タイムライン指定 (回転・スライダ)</option>
                    <option value="timeline_turntable">タイムライン + 360°回転</option>
                  </select>
                </label>

                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1">
                      <span className="font-semibold text-neutral-800">長さ (秒)</span>
                      <div className="relative">
                        <input
                          type="number"
                          min={0.5}
                          max={120}
                          step={0.5}
                          value={durationInput}
                          disabled={isRendering}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setDurationInput(raw);
                            const parsed = Number.parseFloat(raw);
                            if (Number.isFinite(parsed) && parsed > 0) {
                              setDurationSec(Math.max(0.5, Math.min(120, parsed)));
                            }
                          }}
                          onBlur={() => {
                            const parsed = Number.parseFloat(durationInput);
                            const next = Number.isFinite(parsed) && parsed > 0 ? parsed : durationSec;
                            applyDurationValue(next);
                          }}
                          className="w-full pl-2 pr-6 py-1.5 rounded bg-white border border-neutral-300 text-neutral-900 font-mono"
                        />
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-500 text-[11px] pointer-events-none">
                          s
                        </span>
                      </div>
                    </label>
                    <label className="block space-y-1">
                      <span className="font-semibold text-neutral-800">フレームレート</span>
                      <select
                        value={fps}
                        disabled={isRendering}
                        onChange={(e) => setFps(Number(e.target.value))}
                        className="w-full px-2 py-1.5 rounded bg-white border border-neutral-300 text-neutral-900"
                      >
                        <option value={30}>30 FPS</option>
                        <option value={60}>60 FPS</option>
                      </select>
                    </label>
                  </div>

                  {showTimelineEditor ? (
                    <div className="flex flex-wrap items-center gap-1 text-[10px]">
                      <span className="text-neutral-500">サジェスト:</span>
                      <button
                        type="button"
                        disabled={isRendering}
                        onClick={() => applyDurationValue(safeStoreTimelineDur)}
                        className={`px-1.5 py-0.5 rounded border font-mono cursor-pointer transition-colors ${
                          Math.abs(durationSec - safeStoreTimelineDur) < 0.05
                            ? 'bg-red-50 text-red-700 border-red-300 font-semibold'
                            : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                        }`}
                      >
                        タイムライン長: {safeStoreTimelineDur}s
                      </button>
                      {roundedMaxTrackEndSec > 0 &&
                        Math.abs(roundedMaxTrackEndSec - safeStoreTimelineDur) > 0.05 && (
                          <button
                            type="button"
                            disabled={isRendering}
                            onClick={() => applyDurationValue(roundedMaxTrackEndSec)}
                            className={`px-1.5 py-0.5 rounded border font-mono cursor-pointer transition-colors ${
                              Math.abs(durationSec - roundedMaxTrackEndSec) < 0.05
                                ? 'bg-red-50 text-red-700 border-red-300 font-semibold'
                                : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                            }`}
                          >
                            最終クリップ終了: {roundedMaxTrackEndSec}s
                          </button>
                        )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 text-[10px]">
                      <span className="text-neutral-500">プリセット:</span>
                      {[3, 5, 10, 15].map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          disabled={isRendering}
                          onClick={() => applyDurationValue(sec)}
                          className={`px-1.5 py-0.5 rounded border font-mono cursor-pointer transition-colors ${
                            Math.abs(durationSec - sec) < 0.05
                              ? 'bg-neutral-900 text-white border-neutral-900'
                              : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                          }`}
                        >
                          {sec}s
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Exposure / Brightness Control */}
            <label className="block space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-neutral-800">明るさ (露出)</span>
                <span className="font-mono text-[11px] text-neutral-600">{exposure.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={1.3}
                step={0.05}
                value={exposure}
                disabled={isRendering}
                onChange={(e) => setExposure(Number(e.target.value))}
                className="w-full accent-red-600 cursor-pointer"
              />
            </label>

            {/* Motion Timeline Editor */}
            {showTimelineEditor && (
              <div className="rounded-lg border border-neutral-300 bg-white p-2 space-y-2">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold text-neutral-900">
                    モーション・タイムライン
                  </span>
                  <button
                    type="button"
                    disabled={isRendering || drivenCandidates.length === 0}
                    onClick={handleAddTrack}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-neutral-900 hover:bg-red-600 disabled:bg-neutral-300 text-white text-[10px] font-semibold cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>トラック追加</span>
                  </button>
                </div>

                {drivenCandidates.length === 0 ? (
                  <p className="text-[10px] text-neutral-500 leading-snug">
                    駆動ONのパーツがありません。右パネルの「駆動」タブで対象パーツの駆動をONにしてください。
                  </p>
                ) : timelineTracks.length === 0 ? (
                  <p className="text-[10px] text-neutral-500 leading-snug">
                    「トラック追加」で、どの秒数でどのパーツをどれだけ回転・スライドさせるか設定できます。
                  </p>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                    {timelineTracks.map((track) => {
                      const leftPct = Math.max(0, Math.min(100, (track.startSec / durationSec) * 100));
                      const rightPct = Math.max(leftPct, Math.min(100, (track.endSec / durationSec) * 100));
                      const unit = track.property === 'rotation_deg' ? '°' : 'mm';
                      return (
                        <div
                          key={track.id}
                          className="rounded border border-neutral-200 bg-neutral-50 p-1.5 space-y-1.5 text-[10px]"
                        >
                          <div className="flex items-center gap-1">
                            <select
                              value={track.instanceId}
                              disabled={isRendering}
                              onChange={(e) => handleUpdateTrack(track.id, { instanceId: e.target.value })}
                              className="flex-1 min-w-0 px-1 py-0.5 rounded bg-white border border-neutral-300 text-[10px]"
                            >
                              {drivenCandidates.map((cand) => {
                                const mp = parts[cand.instanceId];
                                const mpDef = mp ? PARTS_CATALOG[mp.partTypeId] : undefined;
                                return (
                                  <option key={cand.instanceId} value={cand.instanceId}>
                                    {mp && mpDef
                                      ? `${cand.label} (${formatPartCode(mpDef, mp.color)})`
                                      : cand.label}
                                  </option>
                                );
                              })}
                            </select>
                            <button
                              type="button"
                              disabled={isRendering}
                              onClick={() => handleRemoveTrack(track.id)}
                              title="トラック削除"
                              className="p-0.5 rounded hover:bg-red-100 text-neutral-500 hover:text-red-600 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>

                          <div className="grid grid-cols-2 gap-1">
                            <select
                              value={track.property}
                              disabled={isRendering}
                              onChange={(e) => {
                                const prop = e.target.value as MotionTrackProperty;
                                handleUpdateTrack(track.id, {
                                  property: prop,
                                  fromValue: 0,
                                  toValue: prop === 'rotation_deg' ? 360 : 16,
                                });
                              }}
                              className="px-1 py-0.5 rounded bg-white border border-neutral-300"
                            >
                              <option value="rotation_deg">回転 (°)</option>
                              <option value="slide_mm">スライダ (mm)</option>
                            </select>
                            <select
                              value={track.easing}
                              disabled={isRendering}
                              onChange={(e) =>
                                handleUpdateTrack(track.id, { easing: e.target.value as MotionTrackEasing })
                              }
                              className="px-1 py-0.5 rounded bg-white border border-neutral-300"
                            >
                              <option value="ease_in_out">スムーズ</option>
                              <option value="linear">リニア</option>
                            </select>
                          </div>

                          <div className="grid grid-cols-2 gap-1">
                            <label className="flex items-center gap-1">
                              <span className="text-neutral-600 shrink-0">開始</span>
                              <input
                                type="number"
                                step={0.1}
                                min={0}
                                max={durationSec}
                                value={track.startSec}
                                disabled={isRendering}
                                onChange={(e) =>
                                  handleUpdateTrack(track.id, {
                                    startSec: Math.max(0, Math.min(durationSec, Number(e.target.value) || 0)),
                                  })
                                }
                                className="w-full px-1 py-0.5 rounded bg-white border border-neutral-300 font-mono"
                              />
                              <span className="text-neutral-500">s</span>
                            </label>
                            <label className="flex items-center gap-1">
                              <span className="text-neutral-600 shrink-0">終了</span>
                              <input
                                type="number"
                                step={0.1}
                                min={0}
                                max={durationSec}
                                value={track.endSec}
                                disabled={isRendering}
                                onChange={(e) =>
                                  handleUpdateTrack(track.id, {
                                    endSec: Math.max(0, Math.min(durationSec, Number(e.target.value) || 0)),
                                  })
                                }
                                className="w-full px-1 py-0.5 rounded bg-white border border-neutral-300 font-mono"
                              />
                              <span className="text-neutral-500">s</span>
                            </label>
                          </div>

                          <div className="grid grid-cols-2 gap-1">
                            <label className="flex items-center gap-1">
                              <span className="text-neutral-600 shrink-0">前</span>
                              <input
                                type="number"
                                step={track.property === 'rotation_deg' ? 15 : 4}
                                value={track.fromValue}
                                disabled={isRendering}
                                onChange={(e) =>
                                  handleUpdateTrack(track.id, { fromValue: Number(e.target.value) || 0 })
                                }
                                className="w-full px-1 py-0.5 rounded bg-white border border-neutral-300 font-mono"
                              />
                              <span className="text-neutral-500">{unit}</span>
                            </label>
                            <label className="flex items-center gap-1">
                              <span className="text-neutral-600 shrink-0">後</span>
                              <input
                                type="number"
                                step={track.property === 'rotation_deg' ? 15 : 4}
                                value={track.toValue}
                                disabled={isRendering}
                                onChange={(e) =>
                                  handleUpdateTrack(track.id, {
                                    inputMode: 'delta',
                                    toValue: Number(e.target.value) || 0,
                                  })
                                }
                                className="w-full px-1 py-0.5 rounded bg-white border border-neutral-300 font-mono"
                              />
                              <span className="text-neutral-500">{unit}</span>
                            </label>
                          </div>

                          <div className="relative h-2 rounded-full bg-neutral-200 overflow-hidden">
                            <div
                              className="absolute top-0 bottom-0 rounded-full"
                              style={{
                                left: `${leftPct}%`,
                                width: `${Math.max(2, rightPct - leftPct)}%`,
                                backgroundColor:
                                  track.enabled === false ? '#9ca3af' : (track.color ?? '#ef4444'),
                              }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[9px] font-mono text-neutral-500">
                            <span>
                              {track.enabled === false ? 'ミュート' : track.easing === 'ease_in_out' ? 'スムーズ' : 'リニア'}
                            </span>
                            <span>
                              {(() => {
                                const dur = Math.max(0.05, track.endSec - track.startSec);
                                const delta = track.toValue - track.fromValue;
                                const spd = track.speedPerSec ?? delta / dur;
                                return `${spd >= 0 ? '+' : ''}${spd.toFixed(1)}${unit}/s (${delta >= 0 ? '+' : ''}${delta.toFixed(0)}${unit})`;
                              })()}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Shading Toggles */}
            <div className="space-y-1.5 pt-1">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-neutral-800 font-medium">ソフトシャドウ</span>
                <input
                  type="checkbox"
                  checked={shadows}
                  disabled={isRendering}
                  onChange={(e) => setShadows(e.target.checked)}
                  className="accent-red-600 w-3.5 h-3.5 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-neutral-800 font-medium">パーツ輪郭線</span>
                <input
                  type="checkbox"
                  checked={showEdges}
                  disabled={isRendering}
                  onChange={(e) => setShowEdges(e.target.checked)}
                  className="accent-red-600 w-3.5 h-3.5 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-neutral-800 font-medium">物理透過・屈折 (半透明高品質)</span>
                <input
                  type="checkbox"
                  checked={physicalTransmission}
                  disabled={isRendering}
                  onChange={(e) => setPhysicalTransmission(e.target.checked)}
                  className="accent-red-600 w-3.5 h-3.5 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-neutral-800 font-medium">簡易重力 (Lv.1)</span>
                <input
                  type="checkbox"
                  checked={gravityEnabled}
                  disabled={isRendering}
                  onChange={(e) => setGravityEnabled(e.target.checked)}
                  className="accent-blue-600 w-3.5 h-3.5 cursor-pointer"
                />
              </label>
            </div>

            {errorMsg && (
              <div className="p-2 rounded bg-red-50 border border-red-300 text-red-700 text-[11px]">
                {errorMsg}
              </div>
            )}

            {/* Render Trigger */}
            <div className="pt-1 space-y-2">
              {!isRendering ? (
                <button
                  type="button"
                  disabled={!hasParts}
                  onClick={tab === 'image' ? handleRenderImage : handleRenderVideo}
                  className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-xs font-bold bg-red-600 hover:bg-red-700 disabled:bg-neutral-300 text-white cursor-pointer transition-colors"
                >
                  <Camera className="w-4 h-4" />
                  <span>{tab === 'image' ? '高画質画像を生成' : '高画質動画を生成'}</span>
                </button>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-medium text-neutral-800">
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-red-600" />
                      レンダリング中...
                    </span>
                    <span className="font-mono">{Math.round(progress * 100)}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-neutral-200 overflow-hidden">
                    <div
                      className="h-full bg-red-600 transition-all"
                      style={{ width: `${Math.round(progress * 100)}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="w-full py-1.5 rounded text-xs font-medium bg-neutral-900 text-white hover:bg-neutral-800 cursor-pointer"
                  >
                    キャンセル
                  </button>
                </div>
              )}

              {((tab === 'image' && imagePreviewUrl) || (tab === 'video' && videoPreviewUrl)) && (
                <button
                  type="button"
                  onClick={handleDownload}
                  className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold bg-neutral-900 hover:bg-neutral-800 text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {tab === 'image'
                      ? `${imageExt.toUpperCase()}をダウンロード`
                      : `${videoExt.toUpperCase()}をダウンロード`}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Preview Column */}
          <div className="p-4 bg-neutral-100 flex items-center justify-center min-h-[320px] overflow-hidden">
            {tab === 'image' ? (
              imagePreviewUrl ? (
                <img
                  src={imagePreviewUrl}
                  alt="スタジオレンダリング結果"
                  className="max-w-full max-h-[65vh] rounded-lg shadow-lg border border-neutral-300 object-contain bg-[repeating-conic-gradient(#e5e7eb_0%_25%,#ffffff_0%_50%)_50%/16px_16px]"
                />
              ) : (
                <div className="text-center text-xs text-neutral-500 space-y-2 max-w-xs">
                  <ImageIcon className="w-10 h-10 mx-auto text-neutral-400" />
                  <p className="font-medium text-neutral-700">
                    クリアコート光沢・ソフトシャドウ付きのスタジオ画像を生成します
                  </p>
                  <p>左側の設定を選んで「高画質画像を生成」を押してください。</p>
                </div>
              )
            ) : videoPreviewUrl ? (
              videoExt === 'gif' ? (
                <img
                  src={videoPreviewUrl}
                  alt="GIFレンダリング結果"
                  className="max-w-full max-h-[65vh] rounded-lg shadow-lg border border-neutral-300 bg-white"
                />
              ) : (
                <video
                  src={videoPreviewUrl}
                  controls
                  autoPlay
                  loop
                  className="max-w-full max-h-[65vh] rounded-lg shadow-lg border border-neutral-300 bg-black"
                />
              )
            ) : (
              <div className="text-center text-xs text-neutral-500 space-y-2 max-w-xs">
                <Film className="w-10 h-10 mx-auto text-neutral-400" />
                <p className="font-medium text-neutral-700">
                  機構の動作や360°ターンテーブル回転の動画を生成します
                </p>
                <p>左側の設定を選んで「高画質動画を生成」を押してください。</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
