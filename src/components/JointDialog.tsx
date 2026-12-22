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
import { isHalfThicknessPart, PARTS_CATALOG } from '../catalog/partsCatalog';
import { computeFlushPinSlideOffset } from '../solver/interferenceSolver';
import {
  getAllowedJointTypesForConnectors,
  isAxleCrossLocked,
  sanitizeJointTypeForConnectors,
  solveMultiJoint,
} from '../engine/kinematicsSolver';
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
  const allowedJointTypes = getAllowedJointTypesForConnectors(comp1Conn, comp2Conn);
  const effectiveJointType = sanitizeJointTypeForConnectors(
    jointDraft.jointType,
    comp1Conn?.type,
    comp2Conn?.type,
    comp1Conn,
    comp2Conn,
  );
  const isCrossLocked = isAxleCrossLocked(comp1Conn?.type, comp2Conn?.type, comp1Conn, comp2Conn);
  const canRotate = effectiveJointType === 'revolute' || effectiveJointType === 'cylindrical';
  const canSlide = effectiveJointType === 'slider' || effectiveJointType === 'cylindrical';
  const allowedAllowsSlide =
    allowedJointTypes.includes('slider') || allowedJointTypes.includes('cylindrical');
  const involvesAxle = comp1Conn?.type === 'AXLE' || comp2Conn?.type === 'AXLE';
  const axleDef = comp1Conn?.type === 'AXLE' ? comp1Def : comp2Conn?.type === 'AXLE' ? comp2Def : undefined;
  const maxSlideRangeMm = Math.max(32, Math.round((axleDef?.lengthStuds ?? 4) * 8));
  const eitherHalfThick = isHalfThicknessPart(comp1Def) || isHalfThicknessPart(comp2Def);
  const axleSlideMode = jointDraft.axleSlideMode ?? 'snapped';
  const isFreeAxleMode = involvesAxle && axleSlideMode === 'free';
  const constraintReason =
    comp1Conn && comp2Conn
      ? (() => {
          const pair = [comp1Conn.type, comp2Conn.type].sort().join('+');
          if (pair === 'ANTI_STUD+STUD') return 'スタッド結合は剛性のみ（完全固定）';
          if (pair === 'TIRE_BORE+WHEEL_RIM') return 'ホイール×タイヤは剛性のみ（完全固定）';
          if (pair === 'SLIDER_CARRIAGE+SLIDER_RAIL') return 'レール×キャリッジはスライダ/剛性のみ';
          if (isCrossLocked) return '十字軸と十字穴は回転固定（剛性/スライダのみ）';
          return undefined;
        })()
      : undefined;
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
      jointType: effectiveJointType,
      solutionIndex: jointDraft.solutionIndex,
    });
  }, [
    isAddMode,
    parts,
    jointDraft.component1,
    jointDraft.component2,
    effectiveJointType,
    jointDraft.solutionIndex,
  ]);

  return (
    <div className="p-3 flex flex-col gap-3 text-xs h-full overflow-y-auto bg-white text-neutral-900">
      <div className="flex items-center justify-between border-b border-neutral-200 pb-2">
        <div className="font-bold text-neutral-950 flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-red-600" />
          ジョイント (Joint)
        </div>
        <button
          type="button"
          onClick={cancelJoint}
          className="text-neutral-400 hover:text-neutral-900 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Multi-joint mode switcher when component1 already has a parent joint (only allow replace across distinct non-grounded trees) */}
      {canSwitchToReplace && (
        <div className="grid grid-cols-2 gap-1 bg-neutral-100 p-1 rounded-lg border border-neutral-200">
          <button
            type="button"
            onClick={() => updateJointDraft({ mode: 'add', isPreviewAnimating: false })}
            className={`py-1 rounded text-[11px] font-medium cursor-pointer ${
              jointDraft.mode === 'add'
                ? 'bg-neutral-900 text-white'
                : 'text-neutral-600 hover:text-neutral-950'
            }`}
          >
            追加 (複数ジョイント)
          </button>
          <button
            type="button"
            onClick={() => updateJointDraft({ mode: 'replace' })}
            className={`py-1 rounded text-[11px] font-medium cursor-pointer ${
              jointDraft.mode === 'replace'
                ? 'bg-red-600 text-white'
                : 'text-neutral-600 hover:text-neutral-950'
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
              ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
              : 'bg-red-50 border-red-400 text-red-900 animate-pulse'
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
              className="text-neutral-500 hover:text-neutral-950 ml-1 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div
          className={`flex items-center justify-between px-2.5 py-1.5 rounded border ${
            jointDraft.component2
              ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
              : jointDraft.component1
                ? 'bg-red-50 border-red-400 text-red-900 animate-pulse'
                : 'bg-neutral-50 border-neutral-200 text-neutral-500'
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
              className="text-neutral-500 hover:text-neutral-950 ml-1 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Motion Type */}
      <div>
        <div className="text-[11px] font-medium text-neutral-600 mb-1.5">モーションタイプ</div>
        <div className="grid grid-cols-2 gap-1.5">
          {JOINT_TYPES.map((jt) => {
            const Icon = jt.icon;
            const active = effectiveJointType === jt.id;
            const disabledOpt = !allowedJointTypes.includes(jt.id);
            return (
              <button
                key={jt.id}
                type="button"
                disabled={disabledOpt}
                title={disabledOpt ? (constraintReason ?? 'このコネクタ種別では選択できません') : jt.desc}
                onClick={() => updateJointDraft({ jointType: jt.id })}
                className={`flex items-center gap-1.5 px-2 py-1.5 rounded border text-[11px] font-medium cursor-pointer disabled:opacity-35 disabled:pointer-events-none ${
                  active
                    ? 'bg-red-600 text-white border-red-600'
                    : 'bg-neutral-50 text-neutral-800 border-neutral-200 hover:bg-neutral-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{jt.label}</span>
              </button>
            );
          })}
        </div>
        {constraintReason && (
          <p className="mt-1 text-[10px] text-neutral-500">{constraintReason}</p>
        )}
      </div>

      {/* Alignment Controls (only for replace/initial joint; add mode auto-solves closed loop) */}
      {isAddMode ? (
        <div className="space-y-2">
          <div
            className={`p-2.5 rounded border text-[11px] leading-relaxed ${
              multiPreview && !multiPreview.ok
                ? 'bg-red-50 border-red-300 text-red-900'
                : 'bg-neutral-50 border-neutral-200 text-neutral-800'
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
                    <div className="mt-1 text-red-700 font-medium">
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
              className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded text-[11px] font-medium bg-neutral-900 hover:bg-neutral-800 text-white cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>別解へ切替 (現在: 解 #{jointDraft.solutionIndex + 1})</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5 pt-1 border-t border-neutral-200">
          <div className={canRotate ? '' : 'opacity-45 pointer-events-none'}>
            <div className="flex items-center justify-between text-[11px] text-neutral-700 mb-1">
              <div className="flex items-center gap-1.5">
                <AngleDial
                  angleDeg={jointDraft.angleOffsetDeg}
                  size={24}
                  accentColor={canRotate ? '#dc2626' : '#a3a3a3'}
                />
                <span className="font-medium">回転角度</span>
              </div>
              <span className="font-mono font-semibold text-neutral-950">
                {jointDraft.angleOffsetDeg.toFixed(1)}°
              </span>
            </div>
            <input
              type="range"
              min={-180}
              max={180}
              step={isCrossLocked ? 90 : 1}
              disabled={!canRotate}
              value={jointDraft.angleOffsetDeg}
              onChange={(e) =>
                updateJointDraft({ angleOffsetDeg: Number.parseFloat(e.target.value) })
              }
              className="w-full accent-red-600 cursor-pointer"
            />
            <div className={`grid ${isCrossLocked ? 'grid-cols-4' : 'grid-cols-5'} gap-1 mt-1.5`}>
              {(isCrossLocked ? [-90, 0, 90, 180] : [-90, -45, 0, 45, 90]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={!canRotate}
                  onClick={() => updateJointDraft({ angleOffsetDeg: preset })}
                  className="py-0.5 text-[10px] font-mono rounded bg-neutral-100 hover:bg-neutral-200 text-neutral-800 border border-neutral-300 cursor-pointer"
                >
                  {preset > 0 ? `+${preset}°` : `${preset}°`}
                </button>
              ))}
            </div>
          </div>

          {involvesAxle && (
            <div className="space-y-1">
              <div className="text-[10px] font-medium text-neutral-600">アクスル軸方向の位置決め</div>
              <div className="grid grid-cols-2 gap-1 bg-neutral-100 p-0.5 rounded border border-neutral-200">
                <button
                  type="button"
                  onClick={() => updateJointDraft({ axleSlideMode: 'snapped' })}
                  className={`py-1 rounded text-[10px] font-medium cursor-pointer ${
                    !isFreeAxleMode
                      ? 'bg-neutral-900 text-white'
                      : 'text-neutral-600 hover:text-neutral-950'
                  }`}
                >
                  通常固定（スナップ）
                </button>
                <button
                  type="button"
                  onClick={() => updateJointDraft({ axleSlideMode: 'free' })}
                  className={`py-1 rounded text-[10px] font-medium cursor-pointer ${
                    isFreeAxleMode
                      ? 'bg-red-600 text-white'
                      : 'text-neutral-600 hover:text-neutral-950'
                  }`}
                >
                  自由位置固定
                </button>
              </div>
            </div>
          )}

          <SlideOffsetControl
            label="オフセット Z"
            valueMm={jointDraft.slideOffsetMm}
            minMm={-maxSlideRangeMm}
            maxMm={maxSlideRangeMm}
            defaultStepMm={eitherHalfThick ? 2 : 4}
            freeMode={isFreeAxleMode}
            disabled={!canSlide && !allowedAllowsSlide && !isFreeAxleMode}
            accentClass="accent-red-600"
            onChange={(mm) => updateJointDraft({ slideOffsetMm: mm })}
          />

          <div className="flex items-center justify-between pt-0.5 gap-2">
            <button
              type="button"
              onClick={() => {
                const nextFlipped = !jointDraft.flipped;
                const isPinMate =
                  (comp1Conn?.type === 'PIN' && comp2Conn?.type === 'PIN_HOLE') ||
                  (comp1Conn?.type === 'PIN_HOLE' && comp2Conn?.type === 'PIN');
                let nextSlide = jointDraft.slideOffsetMm;
                if (isPinMate && comp1Conn && comp2Conn && comp1Def && comp2Def) {
                  const pinIsParent = comp2Conn.type === 'PIN';
                  const flush = computeFlushPinSlideOffset(
                    pinIsParent ? comp2Conn : comp1Conn,
                    pinIsParent ? comp1Def : comp2Def,
                    pinIsParent,
                  );
                  nextSlide = pinIsParent || !nextFlipped ? flush : -flush;
                }
                updateJointDraft({ flipped: nextFlipped, slideOffsetMm: nextSlide });
              }}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium bg-neutral-100 hover:bg-neutral-200 text-neutral-900 border border-neutral-300 cursor-pointer"
            >
              <FlipHorizontal2 className="w-3.5 h-3.5 text-neutral-600" />
              <span>反転位置に配置</span>
            </button>

            <button
              type="button"
              disabled={!ready || effectiveJointType === 'rigid'}
              onClick={() =>
                updateJointDraft({
                  isPreviewAnimating: !jointDraft.isPreviewAnimating,
                })
              }
              className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border cursor-pointer disabled:opacity-30 ${
                jointDraft.isPreviewAnimating
                  ? 'bg-neutral-900 text-white border-neutral-900'
                  : 'bg-white hover:bg-neutral-100 text-neutral-800 border-neutral-300'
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
      <div className="flex gap-2 pt-2 border-t border-neutral-200">
        <button
          type="button"
          onClick={cancelJoint}
          className="flex-1 py-1.5 rounded bg-white hover:bg-neutral-100 text-neutral-800 border border-neutral-300 cursor-pointer"
        >
          キャンセル
        </button>
        <button
          type="button"
          disabled={!ready}
          onClick={commitJoint}
          className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
        >
          <Check className="w-3.5 h-3.5" />
          <span>OK</span>
        </button>
      </div>
    </div>
  );
}
