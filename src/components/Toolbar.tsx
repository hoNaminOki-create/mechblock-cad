import { useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Box,
  Camera,
  ChevronDown,
  Cpu,
  Crosshair,
  Download,
  FilePlus2,
  FolderOpen,
  GitCommitHorizontal,
  Grid3X3,
  Layers,
  Link2,
  Magnet,
  MousePointer2,
  PanelLeft,
  PanelRight,
  PlusCircle,
  Redo2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Undo2,
  Upload,
} from 'lucide-react';
import { PRESET_LABELS, useCadStore } from '../store/useCadStore';
import type { CameraPreset, PresetId, ToolMode } from '../types/cad';

const VIEW_BUTTONS: { id: CameraPreset; label: string }[] = [
  { id: 'iso', label: 'Iso' },
  { id: 'front', label: '正面' },
  { id: 'top', label: '上面' },
  { id: 'right', label: '右' },
];

export function Toolbar() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);

  const toolMode = useCadStore((s) => s.toolMode);
  const activePresetId = useCadStore((s) => s.activePresetId);
  const movingInstanceId = useCadStore((s) => s.movingInstanceId);
  const interferenceEnabled = useCadStore((s) => s.interferenceEnabled);
  const gravityEnabled = useCadStore((s) => s.gravityEnabled);
  const partCount = useCadStore((s) => Object.keys(s.parts).length);
  const showEdges = useCadStore((s) => s.showEdges);
  const showFloor = useCadStore((s) => s.showFloor);
  const showJointOrigins = useCadStore((s) => s.showJointOrigins);
  const autoPinJoinEnabled = useCadStore((s) => s.autoPinJoinEnabled);
  const leftPanelOpen = useCadStore((s) => s.leftPanelOpen);
  const rightPanelOpen = useCadStore((s) => s.rightPanelOpen);
  const motorControlPanelOpen = useCadStore((s) => s.motorControlPanelOpen);
  const partBuilderModalOpen = useCadStore((s) => s.partBuilderModalOpen);

  const setToolMode = useCadStore((s) => s.setToolMode);
  const setRenderModalOpen = useCadStore((s) => s.setRenderModalOpen);
  const setMotorControlPanelOpen = useCadStore((s) => s.setMotorControlPanelOpen);
  const setPartBuilderModalOpen = useCadStore((s) => s.setPartBuilderModalOpen);
  const toggleLeftPanel = useCadStore((s) => s.toggleLeftPanel);
  const toggleRightPanel = useCadStore((s) => s.toggleRightPanel);
  const toggleInterference = useCadStore((s) => s.toggleInterference);
  const toggleGravity = useCadStore((s) => s.toggleGravity);
  const snapAssemblyToFloor = useCadStore((s) => s.snapAssemblyToFloor);
  const toggleShowEdges = useCadStore((s) => s.toggleShowEdges);
  const toggleShowFloor = useCadStore((s) => s.toggleShowFloor);
  const toggleShowJointOrigins = useCadStore((s) => s.toggleShowJointOrigins);
  const toggleAutoPinJoin = useCadStore((s) => s.toggleAutoPinJoin);
  const setCameraPreset = useCadStore((s) => s.setCameraPreset);
  const undo = useCadStore((s) => s.undo);
  const redo = useCadStore((s) => s.redo);
  const pastLen = useCadStore((s) => s.past.length);
  const futureLen = useCadStore((s) => s.future.length);
  const loadPreset = useCadStore((s) => s.loadPreset);
  const clearScene = useCadStore((s) => s.clearScene);
  const exportProjectJson = useCadStore((s) => s.exportProjectJson);
  const importProjectJson = useCadStore((s) => s.importProjectJson);

  const modes: { id: ToolMode; label: string; icon: typeof MousePointer2; hint: string }[] = [
    { id: 'select', label: '選択', icon: MousePointer2, hint: '選択 / Option+左ドラッグ: 画面移動 / Ctrl(⌘)+クリック: 複数選択' },
    { id: 'place', label: '配置', icon: PlusCircle, hint: 'ゴーストを近づけてスナップ配置' },
    { id: 'joint', label: 'Joint', icon: GitCommitHorizontal, hint: '単一/複数ジョイント接続 (J)' },
    { id: 'mate', label: '合致', icon: Link2, hint: '2つの穴を選択して角度自動解決' },
  ];

  const handleSave = () => {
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
    setFileMenuOpen(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        importProjectJson(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
    setFileMenuOpen(false);
  };

  return (
    <header className="h-10 border-b border-neutral-800 bg-neutral-950 px-2.5 flex items-center justify-between gap-2 shrink-0 relative z-30 text-white">
      {(viewMenuOpen || fileMenuOpen) && (
        <div
          className="fixed inset-0 z-30"
          onClick={() => {
            setViewMenuOpen(false);
            setFileMenuOpen(false);
          }}
        />
      )}

      {/* Left: Panel Toggle + Brand + Core Modes */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={toggleLeftPanel}
          title={leftPanelOpen ? 'パーツ一覧を隠す' : 'パーツ一覧を表示'}
          className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
            leftPanelOpen
              ? 'bg-red-600 text-white border-red-500'
              : 'bg-neutral-900 text-neutral-400 border-neutral-800 hover:text-white'
          }`}
        >
          <PanelLeft className="w-3.5 h-3.5" />
        </button>

        <div className="flex items-center gap-1.5 pr-1">
          <div className="w-6 h-6 rounded bg-red-600 flex items-center justify-center text-white shadow-xs">
            <Box className="w-3.5 h-3.5" />
          </div>
          <span className="hidden md:inline font-semibold text-xs tracking-tight text-white">
            MechBlock CAD
          </span>
        </div>

        <div className="flex items-center bg-neutral-900 p-0.5 rounded-md border border-neutral-800 gap-0.5">
          {modes.map((m) => {
            const Icon = m.icon;
            const active = toolMode === m.id && !movingInstanceId;
            return (
              <button
                key={m.id}
                type="button"
                title={m.hint}
                onClick={() => setToolMode(m.id)}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-red-600 text-white border border-red-500'
                    : 'text-neutral-300 hover:text-white hover:bg-neutral-800 border border-transparent'
                }`}
              >
                <Icon className="w-3 h-3" />
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Undo/Redo, View Settings Popover, Presets, File Popover, Right Panel Toggle */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={undo}
            disabled={pastLen === 0}
            title="元に戻す (Ctrl/Cmd+Z)"
            className="p-1.5 rounded-md text-neutral-300 hover:bg-neutral-800 hover:text-white disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={redo}
            disabled={futureLen === 0}
            title="やり直し (Ctrl/Cmd+Shift+Z)"
            className="p-1.5 rounded-md text-neutral-300 hover:bg-neutral-800 hover:text-white disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Compact Display & Simulation Settings Popover */}
        <div className="relative z-40">
          <button
            type="button"
            onClick={() => {
              setViewMenuOpen((v) => !v);
              setFileMenuOpen(false);
            }}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-neutral-900 hover:bg-neutral-800 text-neutral-200 border border-neutral-800 cursor-pointer"
          >
            <SlidersHorizontal className="w-3 h-3 text-neutral-400" />
            <span>表示・設定</span>
            {!interferenceEnabled && (
              <span className="w-1.5 h-1.5 rounded-full bg-red-500" title="干渉判定OFF" />
            )}
            <ChevronDown className="w-3 h-3 text-neutral-400" />
          </button>

          {viewMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-60 rounded-lg bg-white text-neutral-900 border border-neutral-200 shadow-xl p-2 space-y-2 text-xs z-50">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 px-1">
                物理・スナップ
              </div>
              <button
                type="button"
                onClick={toggleInterference}
                className={`w-full flex items-center justify-between px-2 py-1.5 rounded border cursor-pointer ${
                  interferenceEnabled
                    ? 'bg-red-50 text-red-700 border-red-300'
                    : 'bg-neutral-50 text-neutral-600 border-neutral-200'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  {interferenceEnabled ? (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  ) : (
                    <ShieldAlert className="w-3.5 h-3.5" />
                  )}
                  <span>BVH 干渉判定</span>
                </span>
                <span className="font-mono text-[10px] font-semibold">
                  {interferenceEnabled ? 'ON' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={toggleAutoPinJoin}
                className={`w-full flex items-center justify-between px-2 py-1.5 rounded border cursor-pointer ${
                  autoPinJoinEnabled
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-neutral-50 text-neutral-600 border-neutral-200'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Magnet className="w-3.5 h-3.5" />
                  <span>ピン自動接合</span>
                </span>
                <span className="font-mono text-[10px] font-semibold">
                  {autoPinJoinEnabled ? 'ON' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={toggleGravity}
                title="物理エンジンなし: 非駆動フリーヒンジの垂れ下がり・非固定パーツの床接地"
                className={`w-full flex items-center justify-between px-2 py-1.5 rounded border cursor-pointer ${
                  gravityEnabled
                    ? 'bg-blue-50 text-blue-700 border-blue-300'
                    : 'bg-neutral-50 text-neutral-600 border-neutral-200'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <ArrowDownToLine className="w-3.5 h-3.5" />
                  <span>簡易重力 (Lv.1)</span>
                </span>
                <span className="font-mono text-[10px] font-semibold">
                  {gravityEnabled ? 'ON' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                disabled={partCount === 0}
                onClick={() => {
                  snapAssemblyToFloor();
                  setViewMenuOpen(false);
                }}
                title="モデル全体の最下点を床面 (Y=-24.06mm) に合わせて接地"
                className="w-full flex items-center justify-between px-2 py-1.5 rounded border bg-neutral-50 hover:bg-neutral-100 text-neutral-700 border-neutral-200 disabled:opacity-40 cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" />
                  <span>床に接地スナップ</span>
                </span>
                <span className="font-mono text-[10px] text-neutral-500">Y=-24</span>
              </button>

              <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 px-1 pt-1">
                3D 表示
              </div>
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  onClick={toggleShowEdges}
                  className={`py-1 rounded border text-[11px] font-medium cursor-pointer ${
                    showEdges
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-neutral-50 text-neutral-600 border-neutral-200 hover:bg-neutral-100'
                  }`}
                >
                  輪郭線
                </button>
                <button
                  type="button"
                  onClick={toggleShowFloor}
                  className={`py-1 rounded border text-[11px] font-medium cursor-pointer ${
                    showFloor
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-neutral-50 text-neutral-600 border-neutral-200 hover:bg-neutral-100'
                  }`}
                >
                  床ステージ
                </button>
                <button
                  type="button"
                  onClick={toggleShowJointOrigins}
                  className={`flex items-center justify-center gap-1 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                    showJointOrigins
                      ? 'bg-red-600 text-white border-red-600'
                      : 'bg-neutral-50 text-neutral-600 border-neutral-200 hover:bg-neutral-100'
                  }`}
                >
                  <Crosshair className="w-3 h-3" />
                  <span>原点軸</span>
                </button>
              </div>

              <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 px-1 pt-1">
                カメラ視点
              </div>
              <div className="grid grid-cols-4 gap-1">
                {VIEW_BUTTONS.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setCameraPreset(v.id);
                      setViewMenuOpen(false);
                    }}
                    className="py-1 rounded bg-neutral-100 hover:bg-red-600 hover:text-white text-neutral-800 border border-neutral-200 text-[11px] font-medium cursor-pointer transition-colors"
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <select
          value={activePresetId}
          onChange={(e) => loadPreset(e.target.value as PresetId)}
          title="機構プリセットを読み込み"
          className="px-2 py-1 rounded-md text-[11px] font-medium bg-neutral-900 hover:bg-neutral-800 text-white border border-neutral-700 cursor-pointer max-w-[175px]"
        >
          {PRESET_LABELS.map((p) => (
            <option key={p.id} value={p.id}>
              例: {p.label}
            </option>
          ))}
        </select>

        {/* Studio Render Button */}
        <div className="h-5 w-px bg-neutral-800" />
        <button
          type="button"
          onClick={() => setRenderModalOpen(true)}
          title="スタジオレンダリング（高画質画像・動画を生成）"
          className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-red-600 hover:bg-red-700 text-white border border-red-500 cursor-pointer transition-colors"
        >
          <Camera className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">レンダリング</span>
        </button>

        {/* Compact File Popover */}
        <div className="relative z-40">
          <button
            type="button"
            onClick={() => {
              setFileMenuOpen((v) => !v);
              setViewMenuOpen(false);
            }}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-neutral-900 hover:bg-neutral-800 text-neutral-200 border border-neutral-800 cursor-pointer"
          >
            <FolderOpen className="w-3 h-3 text-neutral-400" />
            <span className="hidden sm:inline">ファイル</span>
            <ChevronDown className="w-3 h-3 text-neutral-400" />
          </button>

          {fileMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-44 rounded-lg bg-white text-neutral-900 border border-neutral-200 shadow-xl p-1.5 space-y-1 text-xs z-50">
              <button
                type="button"
                onClick={() => {
                  clearScene();
                  setFileMenuOpen(false);
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-neutral-100 text-neutral-800 cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5 text-neutral-500" />
                <span>新規シーン</span>
              </button>
              <button
                type="button"
                onClick={handleSave}
                title="パーツ・サブモデル・タイムライン込みで保存 (.gbc)"
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-red-50 hover:text-red-700 text-neutral-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-red-600" />
                <span>保存 (.gbc)</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-neutral-100 text-neutral-800 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-neutral-700" />
                <span>読込 (.gbc / .json)</span>
              </button>
            </div>
          )}
        </div>

        {import.meta.env.DEV && (
          <button
            type="button"
            onClick={() => setPartBuilderModalOpen(!partBuilderModalOpen)}
            title="2Dグリッド・パーツビルダー（開発用）"
            className={`flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
              partBuilderModalOpen
                ? 'bg-amber-600 text-white border-amber-500'
                : 'bg-neutral-900 text-amber-300 border-neutral-800 hover:text-white hover:bg-neutral-800'
            }`}
          >
            <Grid3X3 className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">パーツ作成</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setMotorControlPanelOpen(!motorControlPanelOpen)}
          title="モーター操作 / マインドストームプログラム"
          className={`flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
            motorControlPanelOpen
              ? 'bg-red-600 text-white border-red-500'
              : 'bg-neutral-900 text-neutral-300 border-neutral-800 hover:text-white hover:bg-neutral-800'
          }`}
        >
          <Cpu className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">モーター/EV3</span>
        </button>

        <button
          type="button"
          onClick={toggleRightPanel}
          title={rightPanelOpen ? '詳細パネルを隠す' : '詳細パネルを表示'}
          className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
            rightPanelOpen
              ? 'bg-red-600 text-white border-red-500'
              : 'bg-neutral-900 text-neutral-400 border-neutral-800 hover:text-white'
          }`}
        >
          <PanelRight className="w-3.5 h-3.5" />
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".gbc,.json"
          onChange={handleFileChange}
          className="hidden"
        />
      </div>
    </header>
  );
}
