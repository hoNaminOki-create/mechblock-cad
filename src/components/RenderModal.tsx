import { useEffect, useRef, useState } from 'react';
import { Camera, Download, Film, Image as ImageIcon, Loader2, X } from 'lucide-react';
import {
  renderStudioImage,
  renderStudioVideo,
  type StudioBackdrop,
  type StudioCameraAngle,
  type StudioVideoAnimation,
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
  const computedAssembly = useCadStore((s) => s.computedAssembly);
  const storeShowEdges = useCadStore((s) => s.showEdges);

  const [tab, setTab] = useState<RenderTab>('image');
  const [resId, setResId] = useState<string>('fhd');
  const [backdrop, setBackdrop] = useState<StudioBackdrop>('studio_white');
  const [cameraAngle, setCameraAngle] = useState<StudioCameraAngle>('current');
  const [showEdges, setShowEdges] = useState<boolean>(storeShowEdges);
  const [shadows, setShadows] = useState<boolean>(true);
  const [animationMode, setAnimationMode] = useState<StudioVideoAnimation>('motion_turntable');
  const [durationSec, setDurationSec] = useState<number>(5);
  const [fps, setFps] = useState<number>(30);

  const [isRendering, setIsRendering] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoExt, setVideoExt] = useState<'mp4' | 'webm'>('webm');

  const abortRef = useRef<AbortController | null>(null);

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

  const handleRenderImage = async () => {
    setErrorMsg(null);
    setIsRendering(true);
    try {
      const result = await renderStudioImage(parts, computedAssembly.solvedScene, {
        width: activeRes.width,
        height: activeRes.height,
        backdrop,
        cameraAngle,
        showEdges,
        shadows,
      });
      setImagePreviewUrl(result.dataUrl);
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

    try {
      const result = await renderStudioVideo(
        parts,
        {
          width: activeRes.width,
          height: activeRes.height,
          backdrop: effectiveBackdrop,
          cameraAngle,
          animationMode,
          durationSec,
          fps,
          showEdges,
          shadows,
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
      a.download = `mechblock_render_${activeRes.width}x${activeRes.height}.png`;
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
                <span>静止画 (PNG)</span>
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
                <span>動画 ({videoExt.toUpperCase()})</span>
              </button>
            </div>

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
                {tab === 'image' && <option value="transparent">背景透過 (PNG)</option>}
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
                    onChange={(e) => setAnimationMode(e.target.value as StudioVideoAnimation)}
                    className="w-full px-2.5 py-1.5 rounded bg-white border border-neutral-300 text-neutral-900"
                  >
                    <option value="motion_turntable">機構モーション + 360°回転</option>
                    <option value="motion">機構モーションのみ</option>
                    <option value="turntable">360°ターンテーブル回転</option>
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="font-semibold text-neutral-800">長さ (秒)</span>
                    <select
                      value={durationSec}
                      disabled={isRendering}
                      onChange={(e) => setDurationSec(Number(e.target.value))}
                      className="w-full px-2 py-1.5 rounded bg-white border border-neutral-300 text-neutral-900"
                    >
                      <option value={3}>3秒</option>
                      <option value={5}>5秒</option>
                      <option value={8}>8秒</option>
                      <option value={12}>12秒</option>
                    </select>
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
              </>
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
                    {tab === 'image' ? 'PNGをダウンロード' : `${videoExt.toUpperCase()}をダウンロード`}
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
              <video
                src={videoPreviewUrl}
                controls
                autoPlay
                loop
                className="max-w-full max-h-[65vh] rounded-lg shadow-lg border border-neutral-300 bg-black"
              />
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
