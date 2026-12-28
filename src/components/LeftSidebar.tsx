import { useState } from 'react';
import {
  Box,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderOpen,
  GitCommitHorizontal,
  Layers,
  Link2,
  Network,
  PackagePlus,
  Search,
  Trash2,
  Unlink,
} from 'lucide-react';
import {
  COLOR_BY_HEX,
  formatPartCode,
  getAvailableColorsForPart,
  getDefaultColorHexForPart,
  PARTS_CATALOG,
  PARTS_LIST,
  searchMatchesPart,
} from '../catalog/partsCatalog';
import { sanitizeJointTypeForConnectors } from '../engine/kinematicsSolver';
import { dragPlacementBridge } from '../scene/dragPlacementBridge';
import { useCadStore } from '../store/useCadStore';
import type { PartCategory } from '../types/cad';
import { AssemblyGraphView } from './AssemblyGraphView';
import { PartThumbnail } from './PartThumbnail';

const CATEGORY_SECTIONS: { id: PartCategory; label: string }[] = [
  { id: 'beam', label: 'ビーム' },
  { id: 'frame', label: 'フレーム' },
  { id: 'brick', label: 'ブロック' },
  { id: 'system', label: '通常パーツ' },
  { id: 'axle', label: 'アクスル' },
  { id: 'pin', label: 'ピン/ブッシュ' },
  { id: 'connector', label: 'コネクタ' },
  { id: 'gear', label: 'ギア/駆動' },
  { id: 'wheel', label: 'タイヤ/ゴム' },
  { id: 'panel', label: 'パネル/外装' },
  { id: 'electronics', label: 'モーター/電装' },
  { id: 'slider', label: 'サス/機構/建機' },
];

export function LeftSidebar() {
  const [browserTab, setBrowserTab] = useState<'components' | 'joints' | 'submodels'>('components');
  const [openCategories, setOpenCategories] = useState<Set<PartCategory>>(
    () => new Set<PartCategory>(['beam']),
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [paletteColorsOpen, setPaletteColorsOpen] = useState(false);
  const [structureOpen, setStructureOpen] = useState(false);
  const [dragBadge, setDragBadge] = useState<{
    name: string;
    x: number;
    y: number;
  } | null>(null);

  const leftPanelOpen = useCadStore((s) => s.leftPanelOpen);
  const parts = useCadStore((s) => s.parts);
  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const activePartTypeId = useCadStore((s) => s.activePartTypeId);
  const toolMode = useCadStore((s) => s.toolMode);
  const activeColor = useCadStore((s) => s.activeColor);
  const catalogVersion = useCadStore((s) => s.catalogVersion);
  void catalogVersion;

  const setActiveColor = useCadStore((s) => s.setActiveColor);
  const startPlacingPart = useCadStore((s) => s.startPlacingPart);
  const selectPart = useCadStore((s) => s.selectPart);
  const selectedInstanceIds = useCadStore((s) => s.selectedInstanceIds);
  const submodels = useCadStore((s) => s.submodels);
  const activeSubmodelId = useCadStore((s) => s.activeSubmodelId);
  const createSubmodel = useCadStore((s) => s.createSubmodel);
  const selectSubmodel = useCadStore((s) => s.selectSubmodel);
  const enterSubmodel = useCadStore((s) => s.enterSubmodel);
  const exitSubmodel = useCadStore((s) => s.exitSubmodel);
  const toggleSubmodelCollapsed = useCadStore((s) => s.toggleSubmodelCollapsed);
  const duplicateSubmodel = useCadStore((s) => s.duplicateSubmodel);
  const ungroupSubmodel = useCadStore((s) => s.ungroupSubmodel);
  const deleteSubmodel = useCadStore((s) => s.deleteSubmodel);
  const editExistingJoint = useCadStore((s) => s.editExistingJoint);
  const detachJoint = useCadStore((s) => s.detachJoint);
  const flipMateSolution = useCadStore((s) => s.flipMateSolution);
  const removeSecondaryConstraint = useCadStore((s) => s.removeSecondaryConstraint);

  const activeColorInfo = COLOR_BY_HEX[activeColor.toUpperCase()];
  const activePartDef = PARTS_CATALOG[activePartTypeId];
  const availableColors = getAvailableColorsForPart(activePartDef);

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const isSearching = trimmedQuery.length > 0;

  const filteredParts = PARTS_LIST.filter((p) => {
    if (!isSearching) return true;
    return searchMatchesPart(p, trimmedQuery);
  });

  const toggleCategory = (cat: PartCategory) => {
    setOpenCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const handleCardPointerDown = (e: React.PointerEvent, partTypeId: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const partDef = PARTS_CATALOG[partTypeId];
    let startedDrag = false;

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      setDragBadge(null);
    };

    const onMove = (ev: PointerEvent) => {
      dragPlacementBridge.clientX = ev.clientX;
      dragPlacementBridge.clientY = ev.clientY;

      if (!startedDrag && Math.hypot(ev.clientX - startX, ev.clientY - startY) >= 4) {
        startedDrag = true;
        dragPlacementBridge.active = true;
        dragPlacementBridge.partTypeId = partTypeId;
        startPlacingPart(partTypeId, 'drag');
      }

      if (startedDrag) {
        setDragBadge({
          name: partDef?.name ?? partTypeId,
          x: ev.clientX,
          y: ev.clientY,
        });
      }
    };

    const onUp = () => {
      cleanup();
      if (!startedDrag) {
        dragPlacementBridge.active = false;
        dragPlacementBridge.partTypeId = null;
        startPlacingPart(partTypeId, 'click');
      }
    };

    const onCancel = () => {
      cleanup();
      dragPlacementBridge.active = false;
      dragPlacementBridge.partTypeId = null;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const allParts = Object.values(parts);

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
      const parentConnDef = parentDef?.connectors.find(
        (c) => c.id === p.parentConnection!.parentConnectorId,
      );
      const childConnDef = def?.connectors.find(
        (c) => c.id === p.parentConnection!.myConnectorId,
      );
      const effectiveType = sanitizeJointTypeForConnectors(
        p.parentConnection.jointType ?? 'revolute',
        parentConnDef?.type,
        childConnDef?.type,
        parentConnDef,
        childConnDef,
      );
      jointItems.push({
        key: `p_${p.instanceId}`,
        kind: 'primary',
        instanceId: p.instanceId,
        label: `${def?.name ?? p.partTypeId} → ${parentDef?.name ?? p.parentConnection.parentInstanceId}`,
        sublabel: `${p.parentConnection.myConnectorId} ⇄ ${p.parentConnection.parentConnectorId}`,
        badge: effectiveType.toUpperCase(),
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

  if (!leftPanelOpen) return null;

  return (
    <aside className="w-64 border-r border-neutral-200 bg-white text-neutral-900 flex flex-col shrink-0 overflow-hidden select-none">
      {/* Studio-style Visual Parts Palette */}
      <div className="p-2.5 border-b border-neutral-200 flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="flex items-center justify-between mb-1.5 shrink-0">
          <h2 className="text-[11px] font-bold uppercase tracking-wider text-neutral-900 flex items-center gap-1.5">
            <PackagePlus className="w-3.5 h-3.5 text-red-600" />
            パーツ ({filteredParts.length})
          </h2>
        </div>

        {/* Search Input */}
        <div className="relative mb-1.5 shrink-0">
          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="検索 (32140-106, 32316, モーター...)"
            className="w-full pl-7 pr-2 py-1 text-[11px] bg-neutral-50 border border-neutral-300 rounded text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:border-red-600 focus:bg-white"
          />
        </div>

        {/* Collapsible Color Swatches Bar */}
        <div className="mb-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setPaletteColorsOpen((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] text-neutral-700 hover:text-neutral-950 px-1.5 py-1 rounded bg-neutral-50 border border-neutral-200 cursor-pointer"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <span
                className="w-3 h-3 rounded-xs border border-black/30 shrink-0"
                style={{ backgroundColor: activeColor }}
              />
              <span className="truncate font-mono text-[10px] font-semibold text-neutral-900">
                {activeColorInfo ? `${activeColorInfo.legoColorId} ${activeColorInfo.code}` : activeColor}
              </span>
              <span className="text-[10px] text-neutral-500">({availableColors.length}色)</span>
            </span>
            {paletteColorsOpen ? (
              <ChevronDown className="w-3 h-3 text-neutral-500 shrink-0" />
            ) : (
              <ChevronRight className="w-3 h-3 text-neutral-500 shrink-0" />
            )}
          </button>
          {paletteColorsOpen && (
            <div className="grid grid-cols-8 gap-1 pt-1.5">
              {availableColors.map((c) => (
                <button
                  key={c.code}
                  type="button"
                  title={`${c.legoColorId} - ${c.name} (${c.code})${c.transparent ? ' (半透明)' : ''}`}
                  onClick={() => setActiveColor(c.hex)}
                  className={`h-4 rounded border transition-transform cursor-pointer ${
                    activeColor.toUpperCase() === c.hex.toUpperCase()
                      ? 'border-red-600 scale-110 ring-2 ring-red-600/30'
                      : 'border-neutral-300 hover:scale-105'
                  }`}
                  style={
                    c.transparent
                      ? {
                          backgroundColor: c.hex,
                          backgroundImage:
                            `linear-gradient(${c.hex}a6, ${c.hex}a6), repeating-conic-gradient(#cbd5e1 0% 25%, #ffffff 0% 50%)`,
                          backgroundSize: 'auto, 6px 6px',
                        }
                      : { backgroundColor: c.hex }
                  }
                />
              ))}
            </div>
          )}
        </div>

        {/* Studio-style Collapsible Category Accordion */}
        <div className="flex-1 overflow-y-auto pr-0.5 space-y-1">
          {filteredParts.length === 0 ? (
            <p className="text-xs text-neutral-500 text-center py-6">
              一致するパーツがありません
            </p>
          ) : (
            CATEGORY_SECTIONS.map((sec) => {
              const items = filteredParts.filter((p) => p.category === sec.id);
              if (isSearching && items.length === 0) return null;
              const isOpen = isSearching || openCategories.has(sec.id);
              return (
                <div key={sec.id} className="border border-neutral-200 rounded-md overflow-hidden bg-white">
                  <button
                    type="button"
                    onClick={() => toggleCategory(sec.id)}
                    className="w-full flex items-center justify-between px-2 py-1.5 text-[11px] font-semibold text-neutral-800 bg-neutral-50 hover:bg-neutral-100 cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      {isOpen ? (
                        <ChevronDown className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                      )}
                      <span className="truncate">{sec.label}</span>
                    </span>
                    <span className="text-[10px] font-mono text-neutral-500 shrink-0">
                      {items.length}
                    </span>
                  </button>
                  {isOpen && items.length > 0 && (
                    <div className="grid grid-cols-2 gap-1.5 p-1.5 border-t border-neutral-200">
                      {items.map((item) => {
                        const active = toolMode === 'place' && activePartTypeId === item.id;
                        const itemColors = getAvailableColorsForPart(item);
                        const thumbColor = itemColors.some(
                          (c) => c.hex.toUpperCase() === activeColor.toUpperCase(),
                        )
                          ? activeColor
                          : getDefaultColorHexForPart(item);
                        const partCode = formatPartCode(item, thumbColor);
                        const tooltip = `${item.name} (${partCode})`;
                        return (
                          <div
                            key={item.id}
                            role="button"
                            tabIndex={0}
                            draggable={false}
                            onDragStart={(e) => e.preventDefault()}
                            onPointerDown={(e) => handleCardPointerDown(e, item.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                startPlacingPart(item.id, 'click');
                              }
                            }}
                            title={tooltip}
                            className={`rounded-md p-1 flex flex-col items-center border transition-colors cursor-grab active:cursor-grabbing ${
                              active
                                ? 'bg-red-50 border-red-600 text-red-950 shadow-xs'
                                : 'bg-white border-neutral-200 hover:border-neutral-900 hover:bg-neutral-50 text-neutral-800'
                            }`}
                          >
                            <PartThumbnail partTypeId={item.id} color={thumbColor} />
                            <span
                              title={tooltip}
                              className="text-[10px] font-medium text-neutral-900 text-center leading-tight mt-0.5 truncate w-full px-0.5"
                            >
                              {item.name}
                            </span>
                            <span className="text-[9px] font-mono text-neutral-500 leading-none mt-0.5">
                              {partCode}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Collapsible Hierarchical Assembly Graph & Joints Browser */}
      <div
        className={`flex flex-col overflow-hidden bg-neutral-50 shrink-0 ${
          structureOpen ? 'h-48 p-2' : 'px-2 py-1.5'
        }`}
      >
        <button
          type="button"
          onClick={() => setStructureOpen((v) => !v)}
          className="w-full flex items-center justify-between px-1.5 py-1 rounded hover:bg-neutral-200/70 text-[11px] font-semibold text-neutral-800 cursor-pointer shrink-0"
          title={structureOpen ? 'アセンブリ構造を折りたたむ' : 'アセンブリ構造を開く'}
        >
          <span className="flex items-center gap-1.5">
            {structureOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-neutral-500" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-neutral-500" />
            )}
            <Network className="w-3 h-3 text-red-500" />
            <span>アセンブリ構造</span>
          </span>
          <span className="text-[10px] font-mono text-neutral-500">
            {allParts.length} / {jointItems.length}
          </span>
        </button>

        {structureOpen && (
          <div className="flex-1 flex flex-col min-h-0 mt-1.5 gap-1.5">
            <div className="grid grid-cols-3 gap-0.5 bg-neutral-200/80 p-0.5 rounded-md border border-neutral-300 shrink-0">
              <button
                type="button"
                onClick={() => setBrowserTab('components')}
                className={`flex items-center justify-center gap-0.5 py-0.5 rounded text-[9px] font-medium cursor-pointer ${
                  browserTab === 'components'
                    ? 'bg-neutral-900 text-white'
                    : 'text-neutral-700 hover:text-neutral-950'
                }`}
              >
                <Network className="w-2.5 h-2.5 text-red-500" />
                <span>構造({allParts.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setBrowserTab('joints')}
                className={`flex items-center justify-center gap-0.5 py-0.5 rounded text-[9px] font-medium cursor-pointer ${
                  browserTab === 'joints'
                    ? 'bg-neutral-900 text-white'
                    : 'text-neutral-700 hover:text-neutral-950'
                }`}
              >
                <GitCommitHorizontal className="w-2.5 h-2.5 text-red-500" />
                <span>軸({jointItems.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setBrowserTab('submodels')}
                className={`flex items-center justify-center gap-0.5 py-0.5 rounded text-[9px] font-medium cursor-pointer ${
                  browserTab === 'submodels'
                    ? 'bg-neutral-900 text-white'
                    : 'text-neutral-700 hover:text-neutral-950'
                }`}
              >
                <Box className="w-2.5 h-2.5 text-red-500" />
                <span>SM({Object.keys(submodels).length})</span>
              </button>
            </div>
            <div className="flex-1 min-h-0">
          {browserTab === 'components' ? (
            <AssemblyGraphView />
          ) : browserTab === 'submodels' ? (
            <div className="h-full overflow-y-auto space-y-1 pr-1">
              {selectedInstanceIds.length >= 2 && (
                <button
                  type="button"
                  onClick={() => createSubmodel(selectedInstanceIds)}
                  className="w-full flex items-center justify-center gap-1 px-2 py-1 rounded bg-neutral-900 hover:bg-neutral-800 text-white text-[10px] font-semibold cursor-pointer"
                >
                  <Box className="w-3 h-3 text-red-400" />
                  <span>選択中 ({selectedInstanceIds.length}) をサブモデル化</span>
                </button>
              )}
              {Object.values(submodels).length === 0 ? (
                <p className="text-[10px] text-neutral-500 py-3 text-center leading-relaxed">
                  サブモデルがありません。複数選択して Ctrl+G で軽量統合グループを作成できます。
                </p>
              ) : (
                Object.values(submodels).map((sm) => {
                  const isEditing = activeSubmodelId === sm.id;
                  return (
                    <div
                      key={sm.id}
                      onClick={() => selectSubmodel(sm.id)}
                      className={`p-1.5 rounded border text-[10px] cursor-pointer space-y-1 ${
                        isEditing
                          ? 'bg-red-50 border-red-500'
                          : 'bg-white border-neutral-200 hover:border-neutral-400'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold text-neutral-900 truncate flex items-center gap-1">
                          <Box className="w-3 h-3 text-red-600 shrink-0" />
                          {sm.name}
                        </span>
                        <span className="text-[9px] font-mono text-neutral-500 shrink-0">
                          {sm.memberIds.length}個
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSubmodelCollapsed(sm.id);
                          }}
                          title="軽量統合表示 / 展開表示を切替"
                          className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded border text-[9px] cursor-pointer ${
                            sm.collapsed === false
                              ? 'bg-neutral-100 border-neutral-300 text-neutral-600'
                              : 'bg-emerald-50 border-emerald-300 text-emerald-700 font-semibold'
                          }`}
                        >
                          <Layers className="w-2.5 h-2.5" />
                          <span>{sm.collapsed === false ? '展開' : '統合'}</span>
                        </button>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            title={isEditing ? '編集を終了' : '中に入って編集'}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isEditing) exitSubmodel();
                              else enterSubmodel(sm.id);
                            }}
                            className="p-0.5 rounded hover:bg-neutral-200 text-neutral-700 cursor-pointer"
                          >
                            <FolderOpen className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            title="サブモデルを複製"
                            onClick={(e) => {
                              e.stopPropagation();
                              duplicateSubmodel(sm.id);
                            }}
                            className="p-0.5 rounded hover:bg-neutral-200 text-neutral-700 cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            title="サブモデルを解除（パーツは残す）"
                            onClick={(e) => {
                              e.stopPropagation();
                              ungroupSubmodel(sm.id);
                            }}
                            className="p-0.5 rounded hover:bg-neutral-200 text-neutral-700 cursor-pointer"
                          >
                            <Unlink className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            title="サブモデルとパーツを削除"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteSubmodel(sm.id);
                            }}
                            className="p-0.5 rounded hover:bg-red-100 text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="h-full overflow-y-auto space-y-0.5 pr-1">
              {jointItems.length === 0 ? (
                <p className="text-xs text-neutral-500 py-4 text-center">
                  ジョイントがありません
                </p>
              ) : (
                jointItems.map((j) => (
              <div
                key={j.key}
                onClick={() => selectPart(j.instanceId)}
                className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded text-[11px] border cursor-pointer ${
                  selectedInstanceId === j.instanceId
                    ? 'bg-red-50 border-red-500 text-neutral-950'
                    : 'bg-white border-neutral-200 text-neutral-800 hover:border-neutral-400'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{j.label}</div>
                  <div className="flex items-center gap-1.5 text-[10px] text-neutral-500">
                    <span className="px-1 rounded bg-neutral-900 text-white font-mono">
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
                        className="p-1 rounded hover:bg-neutral-200 text-neutral-700 cursor-pointer"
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
                        className="p-1 rounded hover:bg-red-100 text-red-600 cursor-pointer"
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
                        className="p-1 rounded hover:bg-neutral-200 text-neutral-800 cursor-pointer"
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
                        className="p-1 rounded hover:bg-red-100 text-red-600 cursor-pointer"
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
          )}
            </div>
          </div>
        )}
      </div>

      {dragBadge && (
        <div
          className="fixed pointer-events-none z-50 px-2.5 py-1 rounded-md bg-neutral-950/90 text-white border border-red-500 shadow-lg text-[11px] font-semibold flex items-center gap-1.5"
          style={{
            left: dragBadge.x + 14,
            top: dragBadge.y + 14,
          }}
        >
          <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
          <span className="max-w-[180px] truncate">{dragBadge.name}</span>
        </div>
      )}
    </aside>
  );
}
