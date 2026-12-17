import { useMemo } from 'react';
import {
  Check,
  FlipHorizontal2,
  Link2,
  Lock,
  MoveVertical,
  Play,
  RotateCw,
  Square,
  X,
} from 'lucide-react';
import { PARTS_CATALOG } from '../catalog/partsCatalog';
import { isAxleCrossLocked, solveMultiJoint } from '../engine/kinematicsSolver';
import { getRootInstanceId } from '../solver/sceneGraph';
import { hasGroundedInComponent, useCadStore } from '../store/useCadStore';
import type { JointType } from '../types/cad';
import { AngleDial } from './AngleDial';
import { SlideOffsetControl } from './SlideOffsetControl';

const JOINT_TYPES: { id: JointType; label: string; icon: typeof Lock; desc: string }[] = [
  { id: 'rigid', label: '剛性 (Rigid)', icon: Lock, desc: '全自由度を完全固定' },
  { id: 'revolute', label: '回転 (Revolute)', icon: RotateCw, desc: '軸周りのみ回転可能' },
  { id: 'slider', label: 'スライダ (Slider)', icon: MoveVertical, desc: '軸方向のみ直動可能' },
  { id: 'cylindrical', label: '円柱 (Cylindrical)', icon: RotateCw, desc: '回転 + 軸スライド' },
];

export function JointDialog() {
  const toolMode = useCadStore((s) => s.toolMode);
  const parts = useCadStore((s) => s.parts);
  const jointDraft = useCadStore((s) => s.jointDraft);
  const updateJointDraft = useCadStore((s) => s.updateJointDraft);
  const commitJoint = useCadStore((s) => s.commitJoint);
  const cancelJoint = useCadStore((s) => s.cancelJoint);

  if (toolMode !== 'joint') return null;

  const comp1Part = jointDraft.component1
    ? parts[jointDraft.component1.instanceId]
    : undefined;
  const comp1Def = comp1Part ? PARTS_CATALOG[comp1Part.partTypeId] : undefined;
  const comp1Conn = comp1Def?.connectors.find(
    (c) => c.id === jointDraft.component1?.connectorId,
  );

  const comp2Part = jointDraft.component2
    ? parts[jointDraft.component2.instanceId]
    : undefined;
  const comp2Def = comp2Part ? PARTS_CATALOG[comp2Part.partTypeId] : undefined;
  const comp2Conn = comp2Def?.connectors.find(
    (c) => c.id === jointDraft.component2?.connectorId,
  );

  const comp1HasParent = Boolean(comp1Part?.parentConnection);
  const isCrossLocked = isAxleCrossLocked(comp1Conn?.type, comp2Conn?.type, comp1Conn, comp2Conn);
  const ready = Boolean(jointDraft.component1 && jointDraft.component2);
  const sameTree = Boolean(
    jointDraft.component1 &&
      jointDraft.component2 &&
      getRootInstanceId(parts, jointDraft.component1.instanceId) ===
        getRootInstanceId(parts, jointDraft.component2.instanceId),
  );
  const bothTreesGrounded = Boolean(
    jointDraft.component1 &&
      jointDraft.component2 &&
      hasGroundedInComponent(parts, jointDraft.component1.instanceId) &&
      hasGroundedInComponent(parts, jointDraft.component2.instanceId),
  );
  const canUseAddMode = comp1HasParent || sameTree || bothTreesGrounded;
  const canSwitchToReplace = canUseAddMode && !sameTree && !bothTreesGrounded;
  const isAddMode = (jointDraft.mode === 'add' || sameTree || bothTreesGrounded) && canUseAddMode;

  const multiPreview = useMemo(() => {
    if (!isAddMode || !jointDraft.component1 || !jointDraft.component2) return null;
    return solveMultiJoint(parts, PARTS_CATALOG, jointDraft.component1, jointDraft.component2, {
      jointType: jointDraft.jointType,
      solutionIndex: jointDraft.solutionIndex,
    });
  }, [
    isAddMode,
    parts,
    jointDraft.component1,
    jointDraft.component2,
    jointDraft.jointType,
    jointDraft.solutionIndex,
  ]);

  return (
    <div className="p-3 flex flex-col gap-3 text-xs h-full overflow-y-auto">
      <div className="flex items-center justify-between border-b border-slate-800 pb-2">
        <div className="font-semibold text-slate-100 flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-violet-400" />
          ジョイント (Joint)
        </div>
        <button
          type="button"
          onClick={cancelJoint}
          className="text-slate-400 hover:text-slate-200 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Multi-joint mode switcher when component1 already has a parent joint (only allow replace across distinct non-grounded trees) */}
      {canSwitchToReplace && (
        <div className="grid grid-cols-2 gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
          <button
            type="button"
            onClick={() => updateJointDraft({ mode: 'add', isPreviewAnimating: false })}
            className={`py-1 rounded text-[11px] font-medium cursor-pointer ${
              jointDraft.mode === 'add'
                ? 'bg-violet-500/25 text-violet-200 border border-violet-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            追加 (複数ジョイント)
          </button>
          <button
            type="button"
            onClick={() => updateJointDraft({ mode: 'replace' })}
            className={`py-1 rounded text-[11px] font-medium cursor-pointer ${
              jointDraft.mode === 'replace'
                ? 'bg-sky-500/25 text-sky-200 border border-sky-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            グループごと移動して置換
          </button>
        </div>
      )}

      {/* Component 1 & 2 Selection */}
      <div className="space-y-1.5">
        <div
          className={`flex items-center justify-between px-2.5 py-1.5 rounded border ${
            jointDraft.component1
              ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-200'
              : 'bg-sky-500/15 border-sky-500/50 text-sky-200 animate-pulse'
          }`}
        >
          <span className="text-[11px] truncate">
            1. 動かす側:{' '}
            <strong>
              {comp1Def
                ? `${comp1Def.name} (${comp1Conn?.label ?? jointDraft.component1?.connectorId})`
                : '3D上のコネクタを選択'}
            </strong>
          </span>
          {jointDraft.component1 && (
            <button
              type="button"
              onClick={() => updateJointDraft({ component1: null, component2: null })}
              className="text-slate-400 hover:text-white ml-1 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div
          className={`flex items-center justify-between px-2.5 py-1.5 rounded border ${
            jointDraft.component2
              ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-200'
              : jointDraft.component1
                ? 'bg-sky-500/15 border-sky-500/50 text-sky-200 animate-pulse'
                : 'bg-slate-950/60 border-slate-800 text-slate-500'
          }`}
        >
          <span className="text-[11px] truncate">
            2. 接続先:{' '}
            <strong>
              {comp2Def
                ? `${comp2Def.name} (${comp2Conn?.label ?? jointDraft.component2?.connectorId})`
                : jointDraft.component1
                  ? comp1Conn?.type === 'PIN_HOLE'
                    ? 'ピンまたはアクスルを選択'
                    : comp1Conn?.type === 'AXLE_HOLE'
                      ? 'アクスルを選択'
                      : comp1Conn?.type === 'PIN'
                        ? 'ビーム等の穴を選択'
                        : comp1Conn?.type === 'AXLE'
                          ? 'アクスル穴またはピン穴を選択'
                          : '対応するコネクタを選択'
                  : '待機中'}
            </strong>
          </span>
          {jointDraft.component2 && (
            <button
              type="button"
              onClick={() =>
                updateJointDraft({ component2: null, isPreviewAnimating: false })
              }
              className="text-slate-400 hover:text-white ml-1 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Motion Type */}
      <div>
        <div className="text-[11px] text-slate-400 mb-1.5">モーションタイプ</div>
        <div className="grid grid-cols-2 gap-1.5">
          {JOINT_TYPES.map((jt) => {
            const Icon = jt.icon;
            const active = jointDraft.jointType === jt.id;
            const disabledOpt =
              isCrossLocked && (jt.id === 'revolute' || jt.id === 'cylindrical');
            return (
              <button
                key={jt.id}
                type="button"
                disabled={disabledOpt}
                title={disabledOpt ? '十字軸と十字穴は回転固定（剛性/スライダのみ）' : jt.desc}
                onClick={() => updateJointDraft({ jointType: jt.id })}
                className={`flex items-center gap-1.5 px-2 py-1.5 rounded border text-[11px] font-medium cursor-pointer disabled:opacity-35 disabled:pointer-events-none ${
                  active
                    ? 'bg-violet-500/20 text-violet-200 border-violet-500/50'
                    : 'bg-slate-950/60 text-slate-300 border-slate-800 hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{jt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Alignment Controls (only for replace/initial joint; add mode auto-solves closed loop) */}
      {isAddMode ? (
        <div className="space-y-2">
          <div
            className={`p-2.5 rounded border text-[11px] leading-relaxed ${
              multiPreview && !multiPreview.ok
                ? 'bg-rose-500/10 border-rose-500/40 text-rose-200'
                : 'bg-violet-500/10 border-violet-500/30 text-violet-200'
            }`}
          >
            {multiPreview ? (
              multiPreview.ok ? (
                <>
                  既存ジョイントを保ったまま <strong>{multiPreview.movedPartCount} 個</strong>{' '}
                  のパーツ（
                  {multiPreview.moves
                    .map((m) => {
                      const p = parts[m.instanceId];
                      return p ? (PARTS_CATALOG[p.partTypeId]?.name ?? m.instanceId) : m.instanceId;
                    })
                    .join('、')}
                  ）を協調移動して結合できます（残差誤差:{' '}
                  {multiPreview.residualErrorMm.toExponential(2)} mm）。
                </>
              ) : (
                <>
                  {multiPreview.reason}
                  {bothTreesGrounded && !sameTree && (
                    <div className="mt-1 text-amber-200/90">
                      片方の空間固定 (Grounded) を解除すると一体移動して接続できます。
                    </div>
                  )}
                </>
              )
            ) : (
              '既存の親ジョイントを保ったまま、可動パーツを協調移動して閉ループ結合します。'
            )}
          </div>
          {ready && (
            <button
              type="button"
              onClick={() =>
                updateJointDraft({
                  solutionIndex: jointDraft.solutionIndex === 0 ? 1 : 0,
                })
              }
              className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded text-[11px] font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/40 cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>別解へ切替 (現在: 解 #{jointDraft.solutionIndex + 1})</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5 pt-1 border-t border-slate-800">
          <div>
            <div className="flex items-center justify-between text-[11px] text-slate-300 mb-1">
              <div className="flex items-center gap-1.5">
                <AngleDial angleDeg={jointDraft.angleOffsetDeg} size={24} accentColor="#a78bfa" />
                <span>回転角度</span>
              </div>
              <span className="font-mono text-slate-100">
                {jointDraft.angleOffsetDeg.toFixed(1)}°
              </span>
            </div>
            <input
              type="range"
              min={-180}
              max={180}
              step={isCrossLocked ? 90 : 1}
              value={jointDraft.angleOffsetDeg}
              onChange={(e) =>
                updateJointDraft({ angleOffsetDeg: Number.parseFloat(e.target.value) })
              }
              className="w-full accent-violet-500 cursor-pointer"
            />
            <div className={`grid ${isCrossLocked ? 'grid-cols-4' : 'grid-cols-5'} gap-1 mt-1.5`}>
              {(isCrossLocked ? [-90, 0, 90, 180] : [-90, -45, 0, 45, 90]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => updateJointDraft({ angleOffsetDeg: preset })}
                  className="py-0.5 text-[10px] font-mono rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
                >
                  {preset > 0 ? `+${preset}°` : `${preset}°`}
                </button>
              ))}
            </div>
          </div>

          <SlideOffsetControl
            label="オフセット Z"
            valueMm={jointDraft.slideOffsetMm}
            minMm={-32}
            maxMm={32}
            accentClass="accent-violet-500"
            onChange={(mm) => updateJointDraft({ slideOffsetMm: mm })}
          />

          <div className="flex items-center justify-between pt-0.5">
            <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={jointDraft.flipped}
                onChange={(e) => updateJointDraft({ flipped: e.target.checked })}
                className="accent-violet-500"
              />
              <FlipHorizontal2 className="w-3.5 h-3.5 text-slate-400" />
              <span>反転 (Flip)</span>
            </label>

            <button
              type="button"
              disabled={!ready || jointDraft.jointType === 'rigid'}
              onClick={() =>
                updateJointDraft({
                  isPreviewAnimating: !jointDraft.isPreviewAnimating,
                })
              }
              className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border cursor-pointer disabled:opacity-30 ${
                jointDraft.isPreviewAnimating
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
              }`}
            >
              {jointDraft.isPreviewAnimating ? (
                <Square className="w-3 h-3" />
              ) : (
                <Play className="w-3 h-3" />
              )}
              <span>動作プレビュー</span>
            </button>
          </div>
        </div>
      )}

      {/* Footer Actions */}
      <div className="flex gap-2 pt-2 border-t border-slate-800">
        <button
          type="button"
          onClick={cancelJoint}
          className="flex-1 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
        >
          キャンセル
        </button>
        <button
          type="button"
          disabled={!ready}
          onClick={commitJoint}
          className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded bg-violet-600 hover:bg-violet-500 text-white font-semibold disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
        >
          <Check className="w-3.5 h-3.5" />
          <span>OK</span>
        </button>
      </div>
    </div>
  );
}
