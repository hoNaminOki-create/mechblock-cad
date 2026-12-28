import { useEffect, useRef } from 'react';
import {
  Anchor,
  Box,
  Copy,
  FolderOpen,
  GitCommitHorizontal,
  Move,
  PlayCircle,
  RefreshCw,
  Sliders,
  Trash2,
  Unlink,
} from 'lucide-react';
import { PARTS_CATALOG } from '../catalog/partsCatalog';
import { resolveCoaxialDriveTarget } from '../engine/kinematicsSolver';
import { liveMotionBridge } from '../scene/liveMotionBridge';
import { useCadStore } from '../store/useCadStore';

export function PartContextMenu() {
  const menuRef = useRef<HTMLDivElement>(null);

  const contextMenu = useCadStore((s) => s.contextMenu);
  const parts = useCadStore((s) => s.parts);
  const submodels = useCadStore((s) => s.submodels);
  const activeSubmodelId = useCadStore((s) => s.activeSubmodelId);
  const selectedInstanceIds = useCadStore((s) => s.selectedInstanceIds);
  const closeContextMenu = useCadStore((s) => s.closeContextMenu);
  const openJointToolForPart = useCadStore((s) => s.openJointToolForPart);
  const editExistingJoint = useCadStore((s) => s.editExistingJoint);
  const detachJoint = useCadStore((s) => s.detachJoint);
  const updatePartDriver = useCadStore((s) => s.updatePartDriver);
  const togglePartGrounded = useCadStore((s) => s.togglePartGrounded);
  const startMovingPart = useCadStore((s) => s.startMovingPart);
  const requestOpenPartReplace = useCadStore((s) => s.requestOpenPartReplace);
  const duplicateSelectedPart = useCadStore((s) => s.duplicateSelectedPart);
  const deletePart = useCadStore((s) => s.deletePart);
  const createSubmodel = useCadStore((s) => s.createSubmodel);
  const enterSubmodel = useCadStore((s) => s.enterSubmodel);
  const duplicateSubmodel = useCadStore((s) => s.duplicateSubmodel);
  const ungroupSubmodel = useCadStore((s) => s.ungroupSubmodel);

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
  const solvedScene =
    (liveMotionBridge.active &&
      liveMotionBridge.sourcePartsRef === parts &&
      liveMotionBridge.computedAssembly?.solvedScene) ||
    useCadStore.getState().computedAssembly.solvedScene;
  const driveTargetId = resolveCoaxialDriveTarget(
    part.instanceId,
    parts,
    PARTS_CATALOG,
    solvedScene,
  );
  const driveTargetPart = driveTargetId ? parts[driveTargetId] : undefined;
  const canDrive = Boolean(driveTargetPart);
  const isDriving = Boolean(driveTargetPart?.driver?.enabled);
  const owningSubmodel =
    Object.values(submodels).find((sm) => sm.memberIds.includes(part.instanceId)) ?? null;
  const showSubmodelMemberActions =
    Boolean(owningSubmodel) && activeSubmodelId !== owningSubmodel?.id;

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
      className="fixed z-50 w-56 rounded-lg bg-white/95 backdrop-blur-md border border-neutral-300 shadow-2xl overflow-hidden text-xs text-neutral-800 select-none"
    >
      <div className="px-3 py-1.5 bg-neutral-950 text-white flex items-center gap-2">
        <span
          className="w-2.5 h-2.5 rounded-sm shrink-0 border border-white/30"
          style={{ backgroundColor: part.color }}
        />
        <span className="font-semibold text-white truncate">
          {def?.name ?? part.partTypeId}
        </span>
      </div>

      {/* Fusion-style Joint section */}
      <div className="py-1">
        <button
          type="button"
          onClick={() => openJointToolForPart(part.instanceId)}
          className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-red-50 hover:text-red-700 text-left cursor-pointer"
        >
          <GitCommitHorizontal className="w-3.5 h-3.5 text-red-600" />
          <span>ジョイントを作成 (Joint)</span>
        </button>

        {hasParent && (
          <button
            type="button"
            onClick={() => editExistingJoint(part.instanceId)}
            className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-red-50 hover:text-red-700 text-left cursor-pointer"
          >
            <Sliders className="w-3.5 h-3.5 text-red-600" />
            <span>ジョイントを編集</span>
          </button>
        )}

        {hasParent && (
          <button
            type="button"
            onClick={() => detachJoint(part.instanceId)}
            className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-neutral-100 text-left cursor-pointer"
          >
            <Unlink className="w-3.5 h-3.5 text-neutral-700" />
            <span>ジョイントを解除 (ルート化)</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => togglePartGrounded(part.instanceId)}
          className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-neutral-100 text-left cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Anchor className="w-3.5 h-3.5 text-neutral-800" />
            <span>{part.grounded ? '空間固定を解除' : '空間固定 (Ground)'}</span>
          </span>
          <span
            className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
              part.grounded ? 'bg-neutral-900 text-white' : 'bg-neutral-200 text-neutral-700'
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
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-red-50 hover:text-red-700 text-left cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <PlayCircle className="w-3.5 h-3.5 text-red-600" />
              <span>軸回転ドライバ</span>
            </span>
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
                isDriving
                  ? 'bg-red-600 text-white'
                  : 'bg-neutral-200 text-neutral-700'
              }`}
            >
              {isDriving ? 'ON' : 'OFF'}
            </span>
          </button>
        )}
      </div>

      <div className="my-1 border-t border-neutral-200" />

      {/* Submodel section */}
      {(showSubmodelMemberActions || selectedInstanceIds.length >= 2) && (
        <>
          <div className="py-1">
            {showSubmodelMemberActions && owningSubmodel ? (
              <>
                <button
                  type="button"
                  onClick={() => openJointToolForPart(part.instanceId)}
                  className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-red-50 hover:text-red-700 text-left cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <GitCommitHorizontal className="w-3.5 h-3.5 text-red-600" />
                    <span>サブモデルをジョイント接続</span>
                  </span>
                  <span className="text-[10px] text-neutral-500 font-mono">J</span>
                </button>
                <button
                  type="button"
                  onClick={() => enterSubmodel(owningSubmodel.id)}
                  className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-red-50 hover:text-red-700 text-left cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-red-600" />
                  <span>サブモデルを編集 (中に入る)</span>
                </button>
                <button
                  type="button"
                  onClick={() => duplicateSubmodel(owningSubmodel.id)}
                  className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-neutral-100 text-left cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-neutral-800" />
                  <span>サブモデルを複製</span>
                </button>
                <button
                  type="button"
                  onClick={() => ungroupSubmodel(owningSubmodel.id)}
                  className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-neutral-100 text-left cursor-pointer"
                >
                  <Unlink className="w-3.5 h-3.5 text-neutral-700" />
                  <span>サブモデルを解除</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => createSubmodel(selectedInstanceIds)}
                className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-red-50 hover:text-red-700 text-left cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Box className="w-3.5 h-3.5 text-red-600" />
                  <span>選択パーツをサブモデル化</span>
                </span>
                <span className="text-[10px] text-neutral-500 font-mono">Ctrl+G</span>
              </button>
            )}
          </div>
          <div className="my-1 border-t border-neutral-200" />
        </>
      )}

      {/* Studio Manipulation section */}
      <div className="py-1">
        <button
          type="button"
          onClick={() => startMovingPart(part.instanceId, 'click')}
          className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-neutral-100 text-left cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Move className="w-3.5 h-3.5 text-neutral-800" />
            <span>移動してスナップ</span>
          </span>
          <span className="text-[10px] text-neutral-500 font-mono">M</span>
        </button>

        <button
          type="button"
          onClick={() => requestOpenPartReplace(part.instanceId)}
          className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-neutral-100 text-left cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5 text-neutral-800" />
          <span>パーツを置き換え...</span>
        </button>

        <button
          type="button"
          onClick={() => {
            closeContextMenu();
            duplicateSelectedPart();
          }}
          className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-neutral-100 text-left cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Copy className="w-3.5 h-3.5 text-neutral-800" />
            <span>複製</span>
          </span>
          <span className="text-[10px] text-neutral-500 font-mono">D</span>
        </button>

        <button
          type="button"
          onClick={() => deletePart(part.instanceId)}
          className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-red-50 text-red-600 text-left cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Trash2 className="w-3.5 h-3.5 text-red-600" />
            <span>削除</span>
          </span>
          <span className="text-[10px] text-red-500 font-mono">Del</span>
        </button>
      </div>
    </div>
  );
}
