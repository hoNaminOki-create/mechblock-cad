import { useRef } from 'react';
import {
  Box,
  Copy,
  Crosshair,
  Download,
  FilePlus2,
  GitCommitHorizontal,
  Link2,
  Magnet,
  MousePointer2,
  Move,
  PlusCircle,
  Redo2,
  ShieldAlert,
  ShieldCheck,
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

  const toolMode = useCadStore((s) => s.toolMode);
  const activePresetId = useCadStore((s) => s.activePresetId);
  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const movingInstanceId = useCadStore((s) => s.movingInstanceId);
  const interferenceEnabled = useCadStore((s) => s.interferenceEnabled);
  const showEdges = useCadStore((s) => s.showEdges);
  const showFloor = useCadStore((s) => s.showFloor);
  const showJointOrigins = useCadStore((s) => s.showJointOrigins);
  const autoPinJoinEnabled = useCadStore((s) => s.autoPinJoinEnabled);

  const setToolMode = useCadStore((s) => s.setToolMode);
  const toggleInterference = useCadStore((s) => s.toggleInterference);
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
  const startMovingPart = useCadStore((s) => s.startMovingPart);
  const duplicateSelectedPart = useCadStore((s) => s.duplicateSelectedPart);
  const exportProjectJson = useCadStore((s) => s.exportProjectJson);
  const importProjectJson = useCadStore((s) => s.importProjectJson);

  const modes: { id: ToolMode; label: string; icon: typeof MousePointer2; hint: string }[] = [
    { id: 'select', label: '選択', icon: MousePointer2, hint: '選択・左ドラッグ移動・右クリックJoint' },
    { id: 'place', label: '配置', icon: PlusCircle, hint: 'ゴーストを近づけてスナップ配置' },
    { id: 'joint', label: 'Joint (J)', icon: GitCommitHorizontal, hint: '単一/複数ジョイント接続 (J)' },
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
  };

  return (
    <header className="h-12 border-b border-slate-800 bg-slate-900/95 px-3 flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
      <div className="flex items-center gap-2 shrink-0">
        <div className="w-7 h-7 rounded-md bg-sky-500/20 border border-sky-500/40 flex items-center justify-center text-sky-400">
          <Box className="w-4 h-4" />
        </div>
        <span className="font-semibold text-sm tracking-tight text-slate-100">
          MechBlock CAD
        </span>
      </div>

      {/* Fusion + Studio Mode Ribbon */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div className="flex items-center bg-slate-950/80 p-1 rounded-lg border border-slate-800 gap-1">
          {modes.map((m) => {
            const Icon = m.icon;
            const active = toolMode === m.id && !movingInstanceId;
            return (
              <button
                key={m.id}
                type="button"
                title={m.hint}
                onClick={() => setToolMode(m.id)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? m.id === 'mate'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : m.id === 'joint'
                        ? 'bg-violet-500/20 text-violet-300 border border-violet-500/40'
                        : 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70 border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={!selectedInstanceId}
          onClick={() => selectedInstanceId && startMovingPart(selectedInstanceId)}
          title="選択パーツを移動 (M)"
          className={`flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium border cursor-pointer disabled:opacity-30 disabled:pointer-events-none ${
            movingInstanceId
              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
          }`}
        >
          <Move className="w-3.5 h-3.5" />
          <span>移動</span>
        </button>

        <button
          type="button"
          disabled={!selectedInstanceId}
          onClick={duplicateSelectedPart}
          title="選択パーツを複製配置 (D)"
          className="flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer disabled:opacity-30 disabled:pointer-events-none"
        >
          <Copy className="w-3.5 h-3.5" />
          <span>複製</span>
        </button>

        <button
          type="button"
          onClick={toggleInterference}
          title="BVHメッシュ干渉判定のON/OFF"
          className={`flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
            interferenceEnabled
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/25'
              : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200'
          }`}
        >
          {interferenceEnabled ? (
            <ShieldCheck className="w-3.5 h-3.5" />
          ) : (
            <ShieldAlert className="w-3.5 h-3.5" />
          )}
          <span>干渉: {interferenceEnabled ? 'ON' : 'OFF'}</span>
        </button>

        <button
          type="button"
          onClick={toggleShowEdges}
          title="CADエッジ線の表示切替"
          className={`px-2 py-1.5 rounded-md text-xs font-medium border cursor-pointer ${
            showEdges
              ? 'bg-slate-700/80 text-slate-100 border-slate-600'
              : 'bg-slate-800 text-slate-400 border-slate-700'
          }`}
        >
          輪郭線
        </button>

        <button
          type="button"
          onClick={toggleShowFloor}
          title="Studio風の床・影ステージの表示切替"
          className={`px-2 py-1.5 rounded-md text-xs font-medium border cursor-pointer ${
            showFloor
              ? 'bg-slate-700/80 text-slate-100 border-slate-600'
              : 'bg-slate-800 text-slate-400 border-slate-700'
          }`}
        >
          床
        </button>

        <button
          type="button"
          onClick={toggleShowJointOrigins}
          title="デバッグ用 JointOrigin 位置・Z軸挿入方向矢印の表示切替"
          className={`flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
            showJointOrigins
              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40 hover:bg-cyan-500/30'
              : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200'
          }`}
        >
          <Crosshair className="w-3.5 h-3.5" />
          <span>原点軸</span>
        </button>

        <button
          type="button"
          onClick={toggleAutoPinJoin}
          title="ピン・アクスルを近くのビーム穴へ自動接合する機能のON/OFF"
          className={`flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
            autoPinJoinEnabled
              ? 'bg-amber-500/15 text-amber-300 border-amber-500/40 hover:bg-amber-500/25'
              : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200'
          }`}
        >
          <Magnet className="w-3.5 h-3.5" />
          <span>ピン自動接合</span>
        </button>
      </div>

      {/* Camera Views, Presets, Undo/Redo, Save/Load */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div className="hidden xl:flex items-center bg-slate-950/80 p-0.5 rounded-md border border-slate-800">
          {VIEW_BUTTONS.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => setCameraPreset(v.id)}
              className="px-2 py-1 text-[11px] rounded text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              {v.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={undo}
          disabled={pastLen === 0}
          title="元に戻す (Ctrl/Cmd+Z)"
          className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={redo}
          disabled={futureLen === 0}
          title="やり直し (Ctrl/Cmd+Shift+Z)"
          className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
        >
          <Redo2 className="w-4 h-4" />
        </button>

        <select
          value={activePresetId}
          onChange={(e) => loadPreset(e.target.value as PresetId)}
          title="機構プリセットを読み込み"
          className="px-2 py-1 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 cursor-pointer"
        >
          {PRESET_LABELS.map((p) => (
            <option key={p.id} value={p.id}>
              機構例: {p.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={clearScene}
          className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
        >
          <FilePlus2 className="w-3.5 h-3.5" />
          <span>新規</span>
        </button>

        <button
          type="button"
          onClick={handleSave}
          title=".gbc プロジェクトファイルを保存"
          className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>保存</span>
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          title=".gbc プロジェクトファイルを読込"
          className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>読込</span>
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
