import { useMemo, useState } from 'react';
import { CheckCircle2, Code2, Grid3X3, Save, Trash2, X } from 'lucide-react';
import { registerRuntimeCustomPart } from '../catalog/partsCatalog';
import { buildPartDefinitionFromGrid } from '../parts/loadCustomParts';
import { useCadStore } from '../store/useCadStore';
import type { CustomGridCell, PartCategory } from '../types/cad';

type BrushKind = 'EMPTY' | 'PIN_Z' | 'AXLE_Z' | 'PIN_Y' | 'PIN_X' | 'SOLID';

const BRUSHES: { id: BrushKind; label: string; short: string; colorClass: string }[] = [
  { id: 'PIN_Z', label: 'ピン穴 (Z)', short: '○', colorClass: 'bg-sky-500 text-white border-sky-600' },
  { id: 'AXLE_Z', label: 'アクスル穴 (Z)', short: '✚', colorClass: 'bg-amber-500 text-white border-amber-600' },
  { id: 'PIN_Y', label: '直交ピン穴 (Y)', short: '↕', colorClass: 'bg-emerald-500 text-white border-emerald-600' },
  { id: 'PIN_X', label: '直交ピン穴 (X)', short: '↔', colorClass: 'bg-violet-500 text-white border-violet-600' },
  { id: 'SOLID', label: 'ソリッド', short: '■', colorClass: 'bg-neutral-700 text-white border-neutral-800' },
  { id: 'EMPTY', label: '消しゴム', short: '×', colorClass: 'bg-white text-neutral-700 border-neutral-300' },
];

const CATEGORY_OPTIONS: { id: PartCategory; label: string }[] = [
  { id: 'beam', label: 'ビーム' },
  { id: 'frame', label: 'フレーム' },
  { id: 'connector', label: 'コネクタ' },
  { id: 'brick', label: 'ブロック' },
  { id: 'system', label: '通常パーツ' },
  { id: 'panel', label: 'パネル' },
  { id: 'slider', label: '機構・特殊' },
];

function brushToCell(x: number, y: number, brush: BrushKind): CustomGridCell | null {
  switch (brush) {
    case 'PIN_Z':
      return { x, y, kind: 'PIN_HOLE', axis: 'Z' };
    case 'AXLE_Z':
      return { x, y, kind: 'AXLE_HOLE', axis: 'Z' };
    case 'PIN_Y':
      return { x, y, kind: 'PIN_HOLE', axis: 'Y' };
    case 'PIN_X':
      return { x, y, kind: 'PIN_HOLE', axis: 'X' };
    case 'SOLID':
      return { x, y, kind: 'SOLID' };
    case 'EMPTY':
    default:
      return null;
  }
}

function cellVisual(cell: CustomGridCell | undefined): { symbol: string; cls: string } {
  if (!cell) return { symbol: '', cls: 'bg-neutral-50 border-neutral-200 hover:bg-neutral-100' };
  if (cell.kind === 'SOLID') return { symbol: '■', cls: 'bg-neutral-700 text-white border-neutral-800' };
  if (cell.kind === 'AXLE_HOLE') return { symbol: '✚', cls: 'bg-amber-500 text-white border-amber-600' };
  if (cell.axis === 'Y') return { symbol: '↕', cls: 'bg-emerald-500 text-white border-emerald-600' };
  if (cell.axis === 'X') return { symbol: '↔', cls: 'bg-violet-500 text-white border-violet-600' };
  return { symbol: '○', cls: 'bg-sky-500 text-white border-sky-600' };
}

function makeKey(x: number, y: number): string {
  return `${x},${y}`;
}

export function PartBuilderModal() {
  const open = useCadStore((s) => s.partBuilderModalOpen);
  const setOpen = useCadStore((s) => s.setPartBuilderModalOpen);
  const bumpCatalogVersion = useCadStore((s) => s.bumpCatalogVersion);
  const setStatus = useCadStore((s) => s.setStatus);

  const [partId, setPartId] = useState('custom_beam_5L');
  const [partName, setPartName] = useState('カスタムビーム 5L');
  const [category, setCategory] = useState<PartCategory>('beam');
  const [designId, setDesignId] = useState('');
  const [elementId, setElementId] = useState('');
  const [thin, setThin] = useState(false);
  const [cols, setCols] = useState(7);
  const [rows, setRows] = useState(5);
  const [brush, setBrush] = useState<BrushKind>('PIN_Z');
  const [isPainting, setIsPainting] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [cellMap, setCellMap] = useState<Record<string, CustomGridCell>>(() => {
    const initial: Record<string, CustomGridCell> = {};
    for (let x = 1; x <= 5; x++) {
      initial[makeKey(x, 2)] = {
        x,
        y: 2,
        kind: x === 1 || x === 5 ? 'AXLE_HOLE' : 'PIN_HOLE',
        axis: 'Z',
      };
    }
    return initial;
  });

  const cells = useMemo(() => Object.values(cellMap), [cellMap]);

  const partDef = useMemo(
    () =>
      buildPartDefinitionFromGrid({
        id: partId.trim() || 'custom_part',
        name: partName.trim() || 'カスタムパーツ',
        category,
        designId,
        elementId,
        thin,
        cells,
      }),
    [partId, partName, category, designId, elementId, thin, cells],
  );

  if (!import.meta.env.DEV || !open) return null;

  const paintCell = (x: number, gridY: number) => {
    const key = makeKey(x, gridY);
    const next = brushToCell(x, gridY, brush);
    setCellMap((prev) => {
      const copy = { ...prev };
      if (!next) delete copy[key];
      else copy[key] = next;
      return copy;
    });
    setSaveFeedback(null);
  };

  const handleSaveLocal = async () => {
    const trimmedId = partId.trim();
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(trimmedId)) {
      setSaveFeedback({
        ok: false,
        text: 'partId は半角英数字・_・- のみ (1〜80文字) で入力してください。',
      });
      return;
    }
    if (cells.length === 0) {
      setSaveFeedback({
        ok: false,
        text: 'グリッドに少なくとも1セル配置してください。',
      });
      return;
    }

    setSaving(true);
    setSaveFeedback(null);
    try {
      const payload = { ...partDef, partId: trimmedId };
      const res = await fetch('/__dev/save-part', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { ok?: boolean; filePath?: string; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error ?? `HTTP ${res.status}`);
      }

      registerRuntimeCustomPart(partDef);
      bumpCatalogVersion();
      const msg = `${json.filePath ?? `src/parts/custom/${trimmedId}.json`} に保存しました（カタログに反映済み）。`;
      setSaveFeedback({ ok: true, text: msg });
      setStatus('success', msg);
    } catch (err) {
      const msg = `保存に失敗しました: ${err instanceof Error ? err.message : String(err)}`;
      setSaveFeedback({ ok: false, text: msg });
      setStatus('error', msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
      onPointerUp={() => setIsPainting(false)}
    >
      <div className="w-full max-w-4xl max-h-[90vh] bg-white rounded-xl border border-neutral-300 shadow-2xl flex flex-col overflow-hidden text-neutral-900">
        {/* Header */}
        <div className="px-4 py-3 bg-neutral-950 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Grid3X3 className="w-4 h-4 text-red-400" />
            <h2 className="text-sm font-bold">2Dグリッド・パーツビルダー（開発用）</h2>
            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-mono">
              DEV ONLY
            </span>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1 rounded hover:bg-neutral-800 text-neutral-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Metadata Form */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="font-semibold text-neutral-700">パーツID (ファイル名)</span>
              <input
                type="text"
                value={partId}
                onChange={(e) => setPartId(e.target.value)}
                placeholder="custom_beam_5L"
                className="w-full px-2 py-1.5 rounded border border-neutral-300 font-mono text-[11px]"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="font-semibold text-neutral-700">表示名</span>
              <input
                type="text"
                value={partName}
                onChange={(e) => setPartName(e.target.value)}
                placeholder="カスタムビーム 5L"
                className="w-full px-2 py-1.5 rounded border border-neutral-300 text-[11px]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-neutral-700">カテゴリ</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as PartCategory)}
                className="w-full px-2 py-1.5 rounded border border-neutral-300 text-[11px] bg-white"
              >
                {CATEGORY_OPTIONS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-neutral-700">Design ID (任意・形状コード)</span>
              <input
                type="text"
                value={designId}
                onChange={(e) => setDesignId(e.target.value)}
                placeholder="例: 32316 (表示: 32316-194)"
                className="w-full px-2 py-1.5 rounded border border-neutral-300 font-mono text-[11px]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-neutral-700">Element ID (任意)</span>
              <input
                type="text"
                value={elementId}
                onChange={(e) => setElementId(e.target.value)}
                placeholder="例: 4211610"
                className="w-full px-2 py-1.5 rounded border border-neutral-300 font-mono text-[11px]"
              />
            </label>
            <div className="flex items-end gap-2">
              <label className="space-y-1 flex-1">
                <span className="font-semibold text-neutral-700">列 (1-19)</span>
                <input
                  type="number"
                  min={1}
                  max={19}
                  value={cols}
                  onChange={(e) => setCols(Math.max(1, Math.min(19, Number(e.target.value) || 1)))}
                  className="w-full px-2 py-1.5 rounded border border-neutral-300 font-mono text-[11px]"
                />
              </label>
              <label className="space-y-1 flex-1">
                <span className="font-semibold text-neutral-700">行 (1-15)</span>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={rows}
                  onChange={(e) => setRows(Math.max(1, Math.min(15, Number(e.target.value) || 1)))}
                  className="w-full px-2 py-1.5 rounded border border-neutral-300 font-mono text-[11px]"
                />
              </label>
            </div>
            <label className="flex items-end pb-1.5 gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={thin}
                onChange={(e) => setThin(e.target.checked)}
                className="accent-red-600"
              />
              <span className="font-semibold text-neutral-700">薄型 (0.5L)</span>
            </label>
          </div>

          {/* Brush Palette */}
          <div className="flex flex-wrap items-center gap-1.5">
            {BRUSHES.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setBrush(b.id)}
                className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-all ${
                  brush === b.id
                    ? `${b.colorClass} ring-2 ring-red-600/40 scale-[1.02]`
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                <span className="font-mono">{b.short}</span>
                <span>{b.label}</span>
              </button>
            ))}
            <div className="flex-1" />
            <button
              type="button"
              onClick={() => {
                setCellMap({});
                setSaveFeedback(null);
              }}
              className="px-2 py-1 rounded-md border border-neutral-300 bg-white hover:bg-red-50 text-red-600 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>全クリア</span>
            </button>
          </div>

          {/* 2D Grid Editor */}
          <div className="p-3 rounded-lg bg-neutral-100 border border-neutral-200 overflow-x-auto select-none">
            <div
              className="inline-grid gap-1"
              style={{ gridTemplateColumns: `24px repeat(${cols}, 34px)` }}
              onPointerLeave={() => setIsPainting(false)}
            >
              {Array.from({ length: rows }, (_, rowVisualIdx) => {
                const gy = rows - 1 - rowVisualIdx;
                return (
                  <div key={`row_${gy}`} className="contents">
                    <div className="flex items-center justify-center text-[10px] font-mono text-neutral-500">
                      {gy}
                    </div>
                    {Array.from({ length: cols }, (_, gx) => {
                      const cell = cellMap[makeKey(gx, gy)];
                      const vis = cellVisual(cell);
                      return (
                        <button
                          key={makeKey(gx, gy)}
                          type="button"
                          onPointerDown={(e) => {
                            e.preventDefault();
                            setIsPainting(true);
                            paintCell(gx, gy);
                          }}
                          onPointerEnter={() => {
                            if (isPainting) paintCell(gx, gy);
                          }}
                          className={`w-[34px] h-[34px] rounded border text-sm font-bold flex items-center justify-center cursor-pointer transition-colors ${vis.cls}`}
                          title={`(${gx}, ${gy}) ${cell ? `${cell.kind}${cell.axis ? ` (${cell.axis})` : ''}` : '空'}`}
                        >
                          {vis.symbol}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
              <div />
              {Array.from({ length: cols }, (_, gx) => (
                <div
                  key={`col_${gx}`}
                  className="text-center text-[10px] font-mono text-neutral-500 pt-0.5"
                >
                  {gx}
                </div>
              ))}
            </div>
          </div>

          {/* Summary & JSON Preview */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-neutral-600">
              <div className="font-mono text-[11px]">
                セル数: <strong>{cells.length}</strong> | コネクタ数:{' '}
                <strong>{partDef.connectors.length}</strong> | 長さ:{' '}
                <strong>{partDef.lengthStuds}L</strong>
              </div>
              <button
                type="button"
                onClick={() => setShowJson((v) => !v)}
                className="flex items-center gap-1 px-2 py-1 rounded border border-neutral-300 bg-white hover:bg-neutral-50 text-[11px] font-medium cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>{showJson ? 'JSONを隠す' : 'JSONプレビュー'}</span>
              </button>
            </div>
            {showJson && (
              <pre className="p-2.5 rounded-lg bg-neutral-950 text-emerald-300 text-[10px] font-mono overflow-auto max-h-48 border border-neutral-800">
                {JSON.stringify(partDef, null, 2)}
              </pre>
            )}
          </div>

          {saveFeedback && (
            <div
              className={`px-3 py-2 rounded-lg border text-xs flex items-center gap-2 ${
                saveFeedback.ok
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-red-50 border-red-300 text-red-900'
              }`}
            >
              {saveFeedback.ok && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
              <span>{saveFeedback.text}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-neutral-200 bg-neutral-50 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="px-3 py-1.5 rounded-md border border-neutral-300 bg-white hover:bg-neutral-100 text-xs font-medium cursor-pointer"
          >
            閉じる
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveLocal}
            className="px-4 py-1.5 rounded-md bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? '保存中...' : 'ローカルに保存（開発用）'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
