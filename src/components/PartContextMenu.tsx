import { useEffect, useRef } from 'react';
import {
  Anchor,
  Copy,
  GitCommitHorizontal,
  Move,
  PlayCircle,
  Sliders,
  Trash2,
  Unlink,
} from 'lucide-react';
import { PARTS_CATALOG } from '../catalog/partsCatalog';
import { resolveCoaxialDriveTarget } from '../engine/kinematicsSolver';
import { useCadStore } from '../store/useCadStore';

export function PartContextMenu() {
  const menuRef = useRef<HTMLDivElement>(null);

  const contextMenu = useCadStore((s) => s.contextMenu);
  const parts = useCadStore((s) => s.parts);
  const computedAssembly = useCadStore((s) => s.computedAssembly);
  const closeContextMenu = useCadStore((s) => s.closeContextMenu);
  const openJointToolForPart = useCadStore((s) => s.openJointToolForPart);
  const editExistingJoint = useCadStore((s) => s.editExistingJoint);
  const detachJoint = useCadStore((s) => s.detachJoint);
  const updatePartDriver = useCadStore((s) => s.updatePartDriver);
  const togglePartGrounded = useCadStore((s) => s.togglePartGrounded);
  const startMovingPart = useCadStore((s) => s.startMovingPart);
  const duplicateSelectedPart = useCadStore((s) => s.duplicateSelectedPart);
  const deletePart = useCadStore((s) => s.deletePart);

  useEffect(() => {
    if (!contextMenu) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        closeContextMenu();
      }
    };

    window.addEventListener('pointerdown', handlePointerDown);
    return () => window.removeEventListener('pointerdown', handlePointerDown);
  }, [contextMenu, closeContextMenu]);

  if (!contextMenu) return null;

  const part = parts[contextMenu.instanceId];
  if (!part) return null;
  const def = PARTS_CATALOG[part.partTypeId];
  const hasParent = Boolean(part.parentConnection);
  const driveTargetId = resolveCoaxialDriveTarget(
    part.instanceId,
    parts,
    PARTS_CATALOG,
    computedAssembly.solvedScene,
  );
  const driveTargetPart = driveTargetId ? parts[driveTargetId] : undefined;
  const canDrive = Boolean(driveTargetPart);
  const isDriving = Boolean(driveTargetPart?.driver?.enabled);

  // Clamp menu within viewport
  const menuWidth = 224;
  const menuHeight = 290;
  const left = Math.min(contextMenu.x, Math.max(8, window.innerWidth - menuWidth - 8));
  const top = Math.min(contextMenu.y, Math.max(8, window.innerHeight - menuHeight - 8));

  return (
    <div
      ref={menuRef}
      style={{ left, top }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 w-56 rounded-lg bg-slate-900/95 backdrop-blur-md border border-slate-700 shadow-2xl py-1.5 text-xs text-slate-200 select-none"
    >
      <div className="px-3 py-1.5 border-b border-slate-800 flex items-center gap-2">
        <span
          className="w-2.5 h-2.5 rounded-sm shrink-0 border border-white/20"
          style={{ backgroundColor: part.color }}
        />
        <span className="font-semibold text-slate-100 truncate">
          {def?.name ?? part.partTypeId}
        </span>
      </div>

      {/* Fusion-style Joint section */}
      <div className="py-1">
        <button
          type="button"
          onClick={() => openJointToolForPart(part.instanceId)}
          className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-violet-500/20 hover:text-violet-200 text-left cursor-pointer"
        >
          <GitCommitHorizontal className="w-3.5 h-3.5 text-violet-400" />
          <span>ジョイントを作成 (Joint)</span>
        </button>

        {hasParent && (
          <button
            type="button"
            onClick={() => editExistingJoint(part.instanceId)}
            className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-violet-500/20 hover:text-violet-200 text-left cursor-pointer"
          >
            <Sliders className="w-3.5 h-3.5 text-violet-400" />
            <span>ジョイントを編集</span>
          </button>
        )}

        {hasParent && (
          <button
            type="button"
            onClick={() => detachJoint(part.instanceId)}
            className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-slate-800 text-left cursor-pointer"
          >
            <Unlink className="w-3.5 h-3.5 text-amber-400" />
            <span>ジョイントを解除 (ルート化)</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => togglePartGrounded(part.instanceId)}
          className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-amber-500/15 hover:text-amber-200 text-left cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Anchor className="w-3.5 h-3.5 text-amber-400" />
            <span>{part.grounded ? '空間固定を解除' : '空間固定 (Ground)'}</span>
          </span>
          <span
            className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
              part.grounded ? 'bg-amber-500/25 text-amber-300' : 'bg-slate-800 text-slate-400'
            }`}
          >
            {part.grounded ? 'FIXED' : 'FREE'}
          </span>
        </button>

        {canDrive && (
          <button
            type="button"
            onClick={() => {
              const targetId = driveTargetPart?.instanceId ?? part.instanceId;
              const cur = driveTargetPart?.driver ?? {
                enabled: false,
                rpm: 30,
                direction: 1 as const,
              };
              updatePartDriver(targetId, {
                ...cur,
                enabled: !cur.enabled,
              });
              closeContextMenu();
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-emerald-500/15 hover:text-emerald-200 text-left cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <PlayCircle className="w-3.5 h-3.5 text-emerald-400" />
              <span>軸回転ドライバ</span>
            </span>
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
                isDriving
                  ? 'bg-emerald-500/25 text-emerald-300'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {isDriving ? 'ON' : 'OFF'}
            </span>
          </button>
        )}
      </div>

      <div className="my-1 border-t border-slate-800" />

      {/* Studio Manipulation section */}
      <div className="py-1">
        <button
          type="button"
          onClick={() => startMovingPart(part.instanceId, 'click')}
          className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-slate-800 text-left cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Move className="w-3.5 h-3.5 text-cyan-400" />
            <span>移動してスナップ</span>
          </span>
          <span className="text-[10px] text-slate-500 font-mono">M</span>
        </button>

        <button
          type="button"
          onClick={() => {
            closeContextMenu();
            duplicateSelectedPart();
          }}
          className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-slate-800 text-left cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Copy className="w-3.5 h-3.5 text-sky-400" />
            <span>複製</span>
          </span>
          <span className="text-[10px] text-slate-500 font-mono">D</span>
        </button>

        <button
          type="button"
          onClick={() => deletePart(part.instanceId)}
          className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-rose-500/20 text-rose-300 text-left cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Trash2 className="w-3.5 h-3.5 text-rose-400" />
            <span>削除</span>
          </span>
          <span className="text-[10px] text-rose-400/70 font-mono">Del</span>
        </button>
      </div>
    </div>
  );
}
