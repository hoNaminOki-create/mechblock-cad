import { useState } from 'react';
import {
  GitCommitHorizontal,
  Layers,
  Link2,
  PackagePlus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  COLOR_BY_HEX,
  PART_COLORS,
  PARTS_CATALOG,
  PARTS_LIST,
} from '../catalog/partsCatalog';
import { useCadStore } from '../store/useCadStore';
import type { PartCategory, PlacedPart } from '../types/cad';
import { PartThumbnail } from './PartThumbnail';

const CATEGORY_TABS: { id: 'all' | PartCategory; label: string }[] = [
  { id: 'all', label: 'すべて' },
  { id: 'beam', label: 'ビーム' },
  { id: 'brick', label: 'ブリック' },
  { id: 'frame', label: 'フレーム' },
  { id: 'pin', label: 'ピン' },
  { id: 'axle', label: 'アクスル' },
  { id: 'connector', label: 'コネクタ' },
  { id: 'gear', label: 'ギア' },
  { id: 'slider', label: '機構/パネル' },
];

export function LeftSidebar() {
  const [browserTab, setBrowserTab] = useState<'components' | 'joints'>('components');
  const [categoryFilter, setCategoryFilter] = useState<'all' | PartCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const parts = useCadStore((s) => s.parts);
  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const activePartTypeId = useCadStore((s) => s.activePartTypeId);
  const toolMode = useCadStore((s) => s.toolMode);
  const activeColor = useCadStore((s) => s.activeColor);

  const setActiveColor = useCadStore((s) => s.setActiveColor);
  const startPlacingPart = useCadStore((s) => s.startPlacingPart);
  const selectPart = useCadStore((s) => s.selectPart);
  const editExistingJoint = useCadStore((s) => s.editExistingJoint);
  const detachJoint = useCadStore((s) => s.detachJoint);
  const flipMateSolution = useCadStore((s) => s.flipMateSolution);
  const removeSecondaryConstraint = useCadStore((s) => s.removeSecondaryConstraint);

  const activeColorInfo = COLOR_BY_HEX[activeColor.toUpperCase()];

  const filteredParts = PARTS_LIST.filter((p) => {
    if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q);
    }
    return true;
  });

  const handleCardPointerDown = (e: React.PointerEvent, partTypeId: string) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let startedDrag = false;

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    const onMove = (ev: PointerEvent) => {
      if (!startedDrag && Math.hypot(ev.clientX - startX, ev.clientY - startY) >= 5) {
        startedDrag = true;
        cleanup();
        startPlacingPart(partTypeId, 'drag');
      }
    };

    const onUp = () => {
      cleanup();
      if (!startedDrag) {
        startPlacingPart(partTypeId, 'click');
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const allParts = Object.values(parts);
  const childrenMap = new Map<string | null, PlacedPart[]>();
  for (const part of allParts) {
    const parentId =
      part.parentConnection && parts[part.parentConnection.parentInstanceId]
        ? part.parentConnection.parentInstanceId
        : null;
    const list = childrenMap.get(parentId) ?? [];
    list.push(part);
    childrenMap.set(parentId, list);
  }

  const jointItems: {
    key: string;
    kind: 'primary' | 'secondary';
    instanceId: string;
    secondaryIndex?: number;
    label: string;
    sublabel: string;
    badge: string;
  }[] = [];

  for (const p of allParts) {
    const def = PARTS_CATALOG[p.partTypeId];
    if (p.parentConnection) {
      const parentDef = PARTS_CATALOG[parts[p.parentConnection.parentInstanceId]?.partTypeId ?? ''];
      jointItems.push({
        key: `p_${p.instanceId}`,
        kind: 'primary',
        instanceId: p.instanceId,
        label: `${def?.name ?? p.partTypeId} → ${parentDef?.name ?? p.parentConnection.parentInstanceId}`,
        sublabel: `${p.parentConnection.myConnectorId} ⇄ ${p.parentConnection.parentConnectorId}`,
        badge: (p.parentConnection.jointType ?? 'revolute').toUpperCase(),
      });
    }
    p.secondaryConstraints.forEach((sc, idx) => {
      const tgtDef = PARTS_CATALOG[parts[sc.targetInstanceId]?.partTypeId ?? ''];
      jointItems.push({
        key: `s_${p.instanceId}_${idx}`,
        kind: 'secondary',
        instanceId: p.instanceId,
        secondaryIndex: idx,
        label: `${def?.name ?? p.partTypeId} ⇄ ${tgtDef?.name ?? sc.targetInstanceId}`,
        sublabel: `${sc.myConnectorId} ⇄ ${sc.targetConnectorId}`,
        badge: sc.kind === 'slider_mate' ? 'SLIDER LOOP' : 'CLOSED LOOP',
      });
    });
  }

  function renderTreeNode(part: PlacedPart, depth: number): React.ReactNode {
    const def = PARTS_CATALOG[part.partTypeId];
    const isSelected = selectedInstanceId === part.instanceId;
    const children = childrenMap.get(part.instanceId) ?? [];

    return (
      <div key={part.instanceId}>
        <button
          type="button"
          onClick={() => selectPart(part.instanceId)}
          style={{ paddingLeft: `${8 + depth * 12}px` }}
          className={`w-full flex items-center gap-1.5 py-1 pr-2 text-left text-xs rounded transition-colors cursor-pointer ${
            isSelected
              ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40'
              : 'text-slate-300 hover:bg-slate-800/70 border border-transparent'
          }`}
        >
          <span
            className="w-2.5 h-2.5 rounded-sm shrink-0 border border-white/20"
            style={{ backgroundColor: part.color }}
          />
          <span className="truncate font-medium">{def?.name ?? part.partTypeId}</span>
          {part.grounded && (
            <span className="ml-auto text-[10px] px-1 rounded bg-amber-500/20 text-amber-300 shrink-0">
              固定
            </span>
          )}
          {part.driver?.enabled && (
            <span className="ml-auto text-[10px] px-1 rounded bg-emerald-500/20 text-emerald-300 shrink-0">
              回転軸
            </span>
          )}
          {part.secondaryConstraints.length > 0 && (
            <span className="ml-auto text-[10px] px-1 rounded bg-violet-500/20 text-violet-300 shrink-0">
              +{part.secondaryConstraints.length}
            </span>
          )}
        </button>
        {children.map((child) => renderTreeNode(child, depth + 1))}
      </div>
    );
  }

  const rootParts = childrenMap.get(null) ?? [];

  return (
    <aside className="w-72 border-r border-slate-800 bg-slate-900/90 flex flex-col shrink-0 overflow-hidden select-none">
      {/* Studio-style Visual Parts Palette */}
      <div className="p-3 border-b border-slate-800 flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="flex items-center justify-between mb-2 shrink-0">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <PackagePlus className="w-3.5 h-3.5 text-sky-400" />
            パーツ ({filteredParts.length})
          </h2>
          <span className="text-[10px] text-slate-500">ドラッグ/クリック配置</span>
        </div>

        {/* Search Input */}
        <div className="relative mb-2 shrink-0">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="パーツ検索 (例: 7L, 24T, ギア)..."
            className="w-full pl-7 pr-2 py-1 text-xs bg-slate-950 border border-slate-800 rounded text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-sky-500/60"
          />
        </div>

        {/* Authentic Color Code Swatches */}
        <div className="mb-2 shrink-0">
          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
            <span>カラー</span>
            <span className="font-mono text-slate-200">
              {activeColorInfo ? `${activeColorInfo.code} (${activeColorInfo.name})` : activeColor}
            </span>
          </div>
          <div className="grid grid-cols-8 gap-1">
            {PART_COLORS.map((c) => (
              <button
                key={c.code}
                type="button"
                title={`${c.code} - ${c.name}`}
                onClick={() => setActiveColor(c.hex)}
                className={`h-4.5 rounded border transition-transform cursor-pointer ${
                  activeColor.toUpperCase() === c.hex.toUpperCase()
                    ? 'border-sky-400 scale-110 ring-2 ring-sky-400/40'
                    : 'border-slate-700 hover:scale-105'
                }`}
                style={{ backgroundColor: c.hex }}
              />
            ))}
          </div>
        </div>

        {/* Category Filter Chips */}
        <div className="flex flex-wrap gap-1 mb-2 shrink-0">
          {CATEGORY_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryFilter(tab.id)}
              className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer transition-colors ${
                categoryFilter === tab.id
                  ? 'bg-sky-500/25 text-sky-200 border border-sky-500/40'
                  : 'bg-slate-800/70 text-slate-400 hover:text-slate-200 border border-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* 2-Column Visual Part Cards Grid */}
        <div className="flex-1 overflow-y-auto pr-1">
          {filteredParts.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-6">
              一致するパーツがありません
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              {filteredParts.map((item) => {
                const active = toolMode === 'place' && activePartTypeId === item.id;
                return (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    onPointerDown={(e) => handleCardPointerDown(e, item.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        startPlacingPart(item.id, 'click');
                      }
                    }}
                    title="ドラッグして3Dへドロップ、またはクリックで連続配置"
                    className={`rounded-lg p-1.5 flex flex-col items-center border transition-colors cursor-grab active:cursor-grabbing ${
                      active
                        ? 'bg-sky-500/20 border-sky-500/60 text-sky-100'
                        : 'bg-slate-950/70 border-slate-800 hover:border-slate-600 hover:bg-slate-800/70 text-slate-300'
                    }`}
                  >
                    <PartThumbnail partTypeId={item.id} color={activeColor} />
                    <span className="text-[11px] font-medium text-center leading-tight mt-0.5 truncate w-full">
                      {item.name}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Fusion-style Browser (Components & Joints) */}
      <div className="p-2.5 h-56 flex flex-col overflow-hidden bg-slate-950/50 shrink-0">
        <div className="grid grid-cols-2 gap-1 mb-2 bg-slate-900 p-0.5 rounded-md border border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => setBrowserTab('components')}
            className={`flex items-center justify-center gap-1 py-1 rounded text-[11px] font-medium cursor-pointer ${
              browserTab === 'components'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Layers className="w-3 h-3 text-emerald-400" />
            <span>パーツ ({allParts.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setBrowserTab('joints')}
            className={`flex items-center justify-center gap-1 py-1 rounded text-[11px] font-medium cursor-pointer ${
              browserTab === 'joints'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <GitCommitHorizontal className="w-3 h-3 text-violet-400" />
            <span>ジョイント ({jointItems.length})</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-0.5 pr-1">
          {browserTab === 'components' ? (
            rootParts.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">パーツがありません</p>
            ) : (
              rootParts.map((root) => renderTreeNode(root, 0))
            )
          ) : jointItems.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              ジョイントがありません
            </p>
          ) : (
            jointItems.map((j) => (
              <div
                key={j.key}
                onClick={() => selectPart(j.instanceId)}
                className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded text-[11px] border cursor-pointer ${
                  selectedInstanceId === j.instanceId
                    ? 'bg-violet-500/15 border-violet-500/40 text-slate-100'
                    : 'bg-slate-900/70 border-slate-800/80 text-slate-300 hover:bg-slate-800/70'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{j.label}</div>
                  <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                    <span className="px-1 rounded bg-slate-800 text-violet-300 font-mono">
                      {j.badge}
                    </span>
                    <span className="truncate">{j.sublabel}</span>
                  </div>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  {j.kind === 'primary' ? (
                    <>
                      <button
                        type="button"
                        title="ジョイントを編集"
                        onClick={(e) => {
                          e.stopPropagation();
                          editExistingJoint(j.instanceId);
                        }}
                        className="p-1 rounded hover:bg-slate-700 text-violet-300 cursor-pointer"
                      >
                        <GitCommitHorizontal className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="ジョイントを解除"
                        onClick={(e) => {
                          e.stopPropagation();
                          detachJoint(j.instanceId);
                        }}
                        className="p-1 rounded hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        title="別解へ反転"
                        onClick={(e) => {
                          e.stopPropagation();
                          flipMateSolution(j.instanceId, j.secondaryIndex);
                        }}
                        className="p-1 rounded hover:bg-slate-700 text-amber-300 cursor-pointer"
                      >
                        <Link2 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="追加ジョイントを削除"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeSecondaryConstraint(j.instanceId, j.secondaryIndex!);
                        }}
                        className="p-1 rounded hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </aside>
  );
}
