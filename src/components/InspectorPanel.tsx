import {
  Anchor,
  Copy,
  FlipHorizontal2,
  GitCommitHorizontal,
  Link2,
  Move,
  Sliders,
  Trash2,
} from 'lucide-react';
import * as THREE from 'three';
import {
  COLOR_BY_HEX,
  getAvailableColorsForPart,
  PARTS_CATALOG,
  STUD_PITCH,
} from '../catalog/partsCatalog';
import {
  isAxleCrossLocked,
  resolveCoaxialDriveTarget,
  sanitizeJointTypeForConnectors,
} from '../engine/kinematicsSolver';
import { areConnectorsCompatible } from '../solver/mateSolver';
import { useCadStore } from '../store/useCadStore';
import type { JointType, MotionPlayMode } from '../types/cad';
import { AngleDial } from './AngleDial';
import { JointDialog } from './JointDialog';
import { SlideOffsetControl } from './SlideOffsetControl';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

const JOINT_OPTIONS: { id: JointType; label: string }[] = [
  { id: 'rigid', label: '剛性 (Rigid)' },
  { id: 'revolute', label: '回転 (Revolute)' },
  { id: 'slider', label: 'スライダ (Slider)' },
  { id: 'cylindrical', label: '円柱 (Cylindrical)' },
];

export function InspectorPanel() {
  const parts = useCadStore((s) => s.parts);
  const computedAssembly = useCadStore((s) => s.computedAssembly);
  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const selectedInstanceIds = useCadStore((s) => s.selectedInstanceIds);
  const toolMode = useCadStore((s) => s.toolMode);
  const showTransformGizmo = useCadStore((s) => s.showTransformGizmo);

  const pushHistorySnapshot = useCadStore((s) => s.pushHistorySnapshot);
  const updateParentConnection = useCadStore((s) => s.updateParentConnection);
  const updateRootTransform = useCadStore((s) => s.updateRootTransform);
  const toggleTransformGizmo = useCadStore((s) => s.toggleTransformGizmo);
  const togglePartGrounded = useCadStore((s) => s.togglePartGrounded);
  const updatePartDriver = useCadStore((s) => s.updatePartDriver);
  const updatePartColor = useCadStore((s) => s.updatePartColor);
  const updateSelectedPartsColor = useCadStore((s) => s.updateSelectedPartsColor);
  const setSelectedParts = useCadStore((s) => s.setSelectedParts);
  const selectPart = useCadStore((s) => s.selectPart);
  const deleteSelectedParts = useCadStore((s) => s.deleteSelectedParts);
  const flipMateSolution = useCadStore((s) => s.flipMateSolution);
  const removeSecondaryConstraint = useCadStore((s) => s.removeSecondaryConstraint);
  const deletePart = useCadStore((s) => s.deletePart);
  const startMovingPart = useCadStore((s) => s.startMovingPart);
  const duplicateSelectedPart = useCadStore((s) => s.duplicateSelectedPart);
  const openJointToolForPart = useCadStore((s) => s.openJointToolForPart);

  if (toolMode === 'joint') {
    return (
      <aside className="w-72 border-l border-slate-800 bg-slate-900/90 flex flex-col overflow-hidden shrink-0">
        <JointDialog />
      </aside>
    );
  }

  if (selectedInstanceIds.length > 1) {
    const selectedList = selectedInstanceIds
      .map((id) => parts[id])
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    const unionColorsMap = new Map<string, ReturnType<typeof getAvailableColorsForPart>[number]>();
    for (const sp of selectedList) {
      const spDef = PARTS_CATALOG[sp.partTypeId];
      for (const c of getAvailableColorsForPart(spDef)) {
        unionColorsMap.set(c.hex.toUpperCase(), c);
      }
    }
    const batchColors = Array.from(unionColorsMap.values());

    return (
      <aside className="w-72 border-l border-slate-800 bg-slate-900/90 p-3 flex flex-col gap-3 overflow-y-auto shrink-0">
        <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-sky-300">
              複数選択 ({selectedList.length} 個)
            </h2>
            <p className="text-[11px] text-slate-400">
              一括ドラッグ移動・カラー変更・削除が可能です
            </p>
          </div>
          <button
            type="button"
            onClick={deleteSelectedParts}
            title="選択パーツをまとめて削除 (Delete)"
            className="p-1.5 rounded text-rose-400 hover:bg-rose-500/15 hover:text-rose-300 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>

        <div>
          <div className="text-xs font-medium text-slate-300 mb-1.5">
            一括カラー変更（各パーツの実在色のみ反映）
          </div>
          <div className="grid grid-cols-8 gap-1">
            {batchColors.map((c) => (
              <button
                key={c.code}
                type="button"
                title={`${c.code} - ${c.name}`}
                onClick={() => updateSelectedPartsColor(c.hex)}
                className="h-5 rounded border border-slate-700 hover:scale-105 transition-transform cursor-pointer"
                style={{ backgroundColor: c.hex }}
              />
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>選択中パーツ</span>
            <button
              type="button"
              onClick={() => setSelectedParts([])}
              className="text-[11px] text-slate-400 hover:text-slate-200 underline cursor-pointer"
            >
              選択解除
            </button>
          </div>
          <div className="space-y-1 overflow-y-auto max-h-72 pr-1">
            {selectedList.map((sp) => {
              const spDef = PARTS_CATALOG[sp.partTypeId];
              return (
                <button
                  key={sp.instanceId}
                  type="button"
                  onClick={() => selectPart(sp.instanceId)}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded bg-slate-950/70 hover:bg-slate-800 border border-slate-800 text-left text-xs text-slate-200 cursor-pointer"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-xs border border-black/40 shrink-0"
                    style={{ backgroundColor: sp.color }}
                  />
                  <span className="truncate flex-1">{spDef?.name ?? sp.partTypeId}</span>
                  <span className="text-[10px] font-mono text-slate-500">
                    {sp.instanceId}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={deleteSelectedParts}
          className="w-full flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/40 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>{selectedList.length} 個をまとめて削除</span>
        </button>
      </aside>
    );
  }

  const selected = selectedInstanceId ? parts[selectedInstanceId] : undefined;
  const def = selected ? PARTS_CATALOG[selected.partTypeId] : undefined;

  if (!selected || !def) {
    return (
      <aside className="w-72 border-l border-slate-800 bg-slate-900/90 p-4 flex flex-col justify-center items-center text-center shrink-0">
        <Sliders className="w-8 h-8 text-slate-600 mb-2" />
        <p className="text-xs text-slate-400 leading-relaxed">
          3Dビューまたはグラフからパーツを選択（空白左ドラッグで範囲選択）すると、詳細設定が行えます。
        </p>
      </aside>
    );
  }

  const pc = selected.parentConnection;
  const parentPart = pc ? parts[pc.parentInstanceId] : undefined;
  const parentDef = parentPart ? PARTS_CATALOG[parentPart.partTypeId] : undefined;
  const parentConnDef = parentDef?.connectors.find((c) => c.id === pc?.parentConnectorId);
  const myConnDef = def.connectors.find((c) => c.id === pc?.myConnectorId);

  const compatibleMyConnectors = parentConnDef
    ? def.connectors.filter((c) => areConnectorsCompatible(parentConnDef.type, c.type))
    : def.connectors;

  const angleDeg = pc ? pc.angleOffset * RAD_TO_DEG : 0;
  const colorInfo = COLOR_BY_HEX[selected.color.toUpperCase()];
  const availableColors = getAvailableColorsForPart(def);
  const isCrossLocked = isAxleCrossLocked(parentConnDef?.type, myConnDef?.type);
  const jointType: JointType = sanitizeJointTypeForConnectors(
    pc?.jointType ?? 'revolute',
    parentConnDef?.type,
    myConnDef?.type,
  );
  const canRotate = jointType === 'revolute' || jointType === 'cylindrical';

  const driveTargetId = resolveCoaxialDriveTarget(
    selected.instanceId,
    parts,
    PARTS_CATALOG,
    computedAssembly.solvedScene,
  );
  const driveTargetPart = driveTargetId ? parts[driveTargetId] : undefined;
  const canDrive = Boolean(driveTargetPart);
  const driverTargetInstanceId = driveTargetPart?.instanceId ?? selected.instanceId;
  const driverAngleDeg = driveTargetPart?.parentConnection
    ? driveTargetPart.parentConnection.angleOffset * RAD_TO_DEG
    : angleDeg;

  const driver = driveTargetPart?.driver ??
    selected.driver ?? {
      enabled: false,
      rpm: 30,
      direction: 1 as const,
    };
  const driverMode: MotionPlayMode = driver.mode ?? 'continuous';

  return (
    <aside className="w-72 border-l border-slate-800 bg-slate-900/90 p-3 flex flex-col gap-3 overflow-y-auto shrink-0">
      <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-800">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">{def.name}</h2>
          <p className="text-[11px] font-mono text-slate-500">{selected.instanceId}</p>
        </div>
        <button
          type="button"
          onClick={() => deletePart(selected.instanceId)}
          title="パーツ（および子パーツ）を削除 (Delete)"
          className="p-1.5 rounded text-rose-400 hover:bg-rose-500/15 hover:text-rose-300 cursor-pointer"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Studio + Fusion Quick Actions */}
      <div className="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          onClick={() => startMovingPart(selected.instanceId)}
          className="flex items-center justify-center gap-1 py-1.5 rounded text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
        >
          <Move className="w-3 h-3 text-cyan-400" />
          <span>移動</span>
        </button>
        <button
          type="button"
          onClick={() => openJointToolForPart(selected.instanceId)}
          className="flex items-center justify-center gap-1 py-1.5 rounded text-[11px] font-medium bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border border-violet-500/40 cursor-pointer"
        >
          <GitCommitHorizontal className="w-3 h-3 text-violet-400" />
          <span>Joint</span>
        </button>
        <button
          type="button"
          onClick={duplicateSelectedPart}
          className="flex items-center justify-center gap-1 py-1.5 rounded text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
        >
          <Copy className="w-3 h-3 text-sky-400" />
          <span>複製</span>
        </button>
      </div>

      {/* Grounded (Spatial Anchor) Toggle */}
      <button
        type="button"
        onClick={() => togglePartGrounded(selected.instanceId)}
        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
          selected.grounded
            ? 'bg-amber-500/20 text-amber-200 border-amber-500/50 hover:bg-amber-500/30'
            : 'bg-slate-950/60 text-slate-300 border-slate-800 hover:bg-slate-800'
        }`}
      >
        <span className="flex items-center gap-1.5">
          <Anchor className="w-3.5 h-3.5 text-amber-400" />
          <span>空間固定 (Grounded)</span>
        </span>
        <span
          className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
            selected.grounded ? 'bg-amber-500/30 text-amber-100' : 'bg-slate-800 text-slate-400'
          }`}
        >
          {selected.grounded ? 'FIXED' : 'FREE'}
        </span>
      </button>

      {/* Authentic Color Swatches */}
      <div>
        <div className="flex items-center justify-between text-xs font-medium text-slate-300 mb-1.5">
          <span>パーツカラー (実在色: {availableColors.length}色)</span>
          <span className="font-mono text-[11px] text-slate-400 truncate max-w-[115px]">
            {colorInfo ? `${colorInfo.code} (${colorInfo.name})` : selected.color}
          </span>
        </div>
        <div className="grid grid-cols-8 gap-1">
          {availableColors.map((c) => (
            <button
              key={c.code}
              type="button"
              title={`${c.code} - ${c.name}`}
              onClick={() => updatePartColor(selected.instanceId, c.hex)}
              className={`h-5 rounded border transition-transform cursor-pointer ${
                selected.color.toUpperCase() === c.hex.toUpperCase()
                  ? 'border-sky-400 scale-110 ring-2 ring-sky-400/40'
                  : 'border-slate-700 hover:scale-105'
              }`}
              style={{ backgroundColor: c.hex }}
            />
          ))}
        </div>
      </div>

      {/* Parent Connection & Joint Controls */}
      {!pc ? (
        <div className="space-y-3 p-3 rounded-lg bg-slate-950/60 border border-slate-800">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">3D位置・回転 (ルート)</span>
            <button
              type="button"
              onClick={toggleTransformGizmo}
              className={`px-2 py-0.5 rounded text-[10px] font-medium border cursor-pointer ${
                showTransformGizmo
                  ? 'bg-sky-500/25 text-sky-200 border-sky-500/50'
                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
              }`}
            >
              3Dギズモ: {showTransformGizmo ? 'ON' : 'OFF'}
            </button>
          </div>

          {(['X', 'Y', 'Z'] as const).map((axisLabel, axisIdx) => {
            const pos = selected.rootTransform?.position ?? [0, 0, 0];
            const val = pos[axisIdx];
            const updateAxis = (nextVal: number, record: boolean) => {
              const nextPos: [number, number, number] = [pos[0], pos[1], pos[2]];
              nextPos[axisIdx] = nextVal;
              updateRootTransform(selected.instanceId, { position: nextPos }, record);
            };
            return (
              <div key={axisLabel} className="flex items-center gap-1.5 text-xs">
                <span className="w-4 font-mono text-slate-400">{axisLabel}</span>
                <button
                  type="button"
                  onClick={() => updateAxis(val - STUD_PITCH, true)}
                  className="px-1.5 py-0.5 text-[10px] rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
                >
                  -8
                </button>
                <input
                  type="number"
                  step={4}
                  value={Number(val.toFixed(1))}
                  onFocus={() => pushHistorySnapshot()}
                  onChange={(e) => {
                    const num = Number.parseFloat(e.target.value);
                    if (!Number.isNaN(num)) updateAxis(num, false);
                  }}
                  className="flex-1 min-w-0 px-1.5 py-0.5 text-right text-xs font-mono bg-slate-900 border border-slate-700 rounded text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => updateAxis(val + STUD_PITCH, true)}
                  className="px-1.5 py-0.5 text-[10px] rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
                >
                  +8
                </button>
              </div>
            );
          })}

          <div>
            <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
              <span>90° 姿勢回転</span>
              <button
                type="button"
                onClick={() =>
                  updateRootTransform(selected.instanceId, { quaternion: [0, 0, 0, 1] }, true)
                }
                className="text-[10px] text-sky-400 hover:underline cursor-pointer"
              >
                リセット
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(['X', 'Y', 'Z'] as const).map((ax) => (
                <button
                  key={ax}
                  type="button"
                  onClick={() => {
                    const curQ = selected.rootTransform?.quaternion ?? [0, 0, 0, 1];
                    const q = new THREE.Quaternion(curQ[0], curQ[1], curQ[2], curQ[3]);
                    const delta = new THREE.Quaternion();
                    if (ax === 'X') delta.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
                    else if (ax === 'Y') delta.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
                    else delta.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
                    q.multiply(delta).normalize();
                    updateRootTransform(
                      selected.instanceId,
                      { quaternion: [q.x, q.y, q.z, q.w] },
                      true,
                    );
                  }}
                  className="py-1 text-[10px] font-mono rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
                >
                  R{ax} +90°
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="space-y-3 p-3 rounded-lg bg-slate-950/60 border border-slate-800">
            <div className="text-xs font-semibold text-slate-200 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <GitCommitHorizontal className="w-3.5 h-3.5 text-violet-400" />
                主ジョイント設定
              </span>
              <span className="text-[10px] font-normal text-slate-400">
                親: {parentDef?.name ?? pc.parentInstanceId}
              </span>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                ジョイント種別
              </label>
              <select
                value={jointType}
                onChange={(e) =>
                  updateParentConnection(
                    selected.instanceId,
                    { jointType: e.target.value as JointType },
                    true,
                  )
                }
                className="w-full px-2 py-1 text-xs bg-slate-900 border border-slate-700 rounded text-slate-200"
              >
                {JOINT_OPTIONS.map((opt) => {
                  const disabledOpt =
                    isCrossLocked && (opt.id === 'revolute' || opt.id === 'cylindrical');
                  return (
                    <option key={opt.id} value={opt.id} disabled={disabledOpt}>
                      {opt.label}
                    </option>
                  );
                })}
              </select>
              {isCrossLocked && (
                <p className="mt-1 text-[10px] text-amber-300/90">
                  十字軸×十字穴は回転固定（剛性/スライダ）
                </p>
              )}
            </div>

            {/* Angle Offset */}
            <div className={canRotate ? '' : 'opacity-45 pointer-events-none'}>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <div className="flex items-center gap-1.5">
                  <AngleDial
                    angleDeg={angleDeg}
                    size={26}
                    accentColor={canRotate ? '#38bdf8' : '#475569'}
                  />
                  <span className="text-slate-300 font-medium">回転角</span>
                </div>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    step="0.5"
                    disabled={!canRotate}
                    value={Number(angleDeg.toFixed(2))}
                    onFocus={() => pushHistorySnapshot()}
                    onChange={(e) => {
                      const deg = Number.parseFloat(e.target.value);
                      if (!Number.isNaN(deg)) {
                        updateParentConnection(selected.instanceId, {
                          angleOffset: deg * DEG_TO_RAD,
                        });
                      }
                    }}
                    className="w-16 px-1.5 py-0.5 text-right text-xs font-mono bg-slate-900 border border-slate-700 rounded text-slate-100"
                  />
                  <span className="text-slate-400">°</span>
                </div>
              </div>
              <input
                type="range"
                min={-180}
                max={180}
                step={0.5}
                disabled={!canRotate}
                value={angleDeg}
                onPointerDown={() => pushHistorySnapshot()}
                onChange={(e) =>
                  updateParentConnection(selected.instanceId, {
                    angleOffset: Number.parseFloat(e.target.value) * DEG_TO_RAD,
                  })
                }
                className="w-full accent-sky-500 cursor-pointer"
              />
              <div className="grid grid-cols-7 gap-1 mt-1.5">
                {[-90, -45, -15, 0, 15, 45, 90].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={!canRotate}
                    onClick={() => {
                      const nextDeg = preset === 0 ? 0 : angleDeg + preset;
                      updateParentConnection(
                        selected.instanceId,
                        { angleOffset: nextDeg * DEG_TO_RAD },
                        true,
                      );
                    }}
                    className="py-0.5 text-[10px] font-mono rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
                  >
                    {preset === 0 ? '0°' : `${preset > 0 ? '+' : ''}${preset}`}
                  </button>
                ))}
              </div>
            </div>

            {/* Axial Insertion / Slide Offset (4mm / 8mm notch snap + Alt fine-tune) */}
            <SlideOffsetControl
              label="軸挿入 / スライド"
              valueMm={pc.slideOffset}
              minMm={-40}
              maxMm={40}
              accentClass="accent-sky-500"
              onCommitStart={() => pushHistorySnapshot()}
              onChange={(mm) =>
                updateParentConnection(selected.instanceId, { slideOffset: mm })
              }
              onQuickCommit={(mm) =>
                updateParentConnection(selected.instanceId, { slideOffset: mm }, true)
              }
            />

            {/* My Connector ID */}
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                自身の接続コネクタ
              </label>
              <select
                value={pc.myConnectorId}
                onChange={(e) =>
                  updateParentConnection(
                    selected.instanceId,
                    { myConnectorId: e.target.value },
                    true,
                  )
                }
                className="w-full px-2 py-1 text-xs bg-slate-900 border border-slate-700 rounded text-slate-200"
              >
                {compatibleMyConnectors.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label ?? c.id} ({c.type})
                  </option>
                ))}
              </select>
            </div>

            {/* Flipped Toggle */}
            <label className="flex items-center justify-between text-xs text-slate-300 pt-1 cursor-pointer">
              <span className="flex items-center gap-1.5">
                <FlipHorizontal2 className="w-3.5 h-3.5 text-slate-400" />
                向きを反転 (180°)
              </span>
              <input
                type="checkbox"
                checked={Boolean(pc.flipped)}
                onChange={(e) =>
                  updateParentConnection(
                    selected.instanceId,
                    { flipped: e.target.checked },
                    true,
                  )
                }
                className="accent-sky-500"
              />
            </label>
          </div>

          {/* Pure Axis-Rotation Motion Driver Card */}
          <div className="space-y-2.5 p-3 rounded-lg bg-emerald-500/12 border border-emerald-500/40">
            <label className="flex items-center justify-between text-xs font-semibold text-emerald-300 cursor-pointer">
              <span className="flex items-center gap-1.5 min-w-0">
                <AngleDial
                  angleDeg={driverAngleDeg}
                  size={22}
                  accentColor={driver.enabled ? '#10b981' : '#64748b'}
                />
                <span className="truncate">軸回転ドライバ</span>
              </span>
              <input
                type="checkbox"
                disabled={!canDrive}
                checked={driver.enabled}
                onChange={(e) =>
                  updatePartDriver(driverTargetInstanceId, {
                    ...driver,
                    enabled: e.target.checked,
                  })
                }
                className="accent-emerald-500"
              />
            </label>
            {driveTargetPart && driveTargetPart.instanceId !== selected.instanceId && (
              <div className="text-[10px] text-emerald-200/80 truncate">
                連動軸: {PARTS_CATALOG[driveTargetPart.partTypeId]?.name ?? driveTargetPart.instanceId}
              </div>
            )}

            {driver.enabled && canDrive && (
              <div className="space-y-2 pt-1">
                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-300 mb-1">
                    <span>回転速度 (RPM)</span>
                    <div className="flex items-center gap-1">
                      {[15, 30, 60].map((presetRpm) => (
                        <button
                          key={presetRpm}
                          type="button"
                          onClick={() =>
                            updatePartDriver(driverTargetInstanceId, { ...driver, rpm: presetRpm })
                          }
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer ${
                            Math.round(driver.rpm) === presetRpm
                              ? 'bg-emerald-500/30 text-emerald-200 border border-emerald-500/50'
                              : 'bg-slate-900 text-slate-400 border border-slate-700'
                          }`}
                        >
                          {presetRpm}
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1}
                        max={300}
                        step={5}
                        value={driver.rpm}
                        onChange={(e) => {
                          const val = Number.parseFloat(e.target.value);
                          if (!Number.isNaN(val) && val > 0) {
                            updatePartDriver(driverTargetInstanceId, { ...driver, rpm: val });
                          }
                        }}
                        className="w-12 px-1 py-0.5 text-right text-xs font-mono bg-slate-900 border border-slate-700 rounded text-slate-100"
                      />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={180}
                    step={5}
                    value={driver.rpm}
                    onChange={(e) =>
                      updatePartDriver(driverTargetInstanceId, {
                        ...driver,
                        rpm: Number.parseFloat(e.target.value),
                      })
                    }
                    className="w-full accent-emerald-500 cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-300">
                  <span>回転方向</span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        updatePartDriver(driverTargetInstanceId, { ...driver, direction: 1 })
                      }
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        driver.direction === 1
                          ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-500/50'
                          : 'bg-slate-900 text-slate-400 border border-slate-700'
                      }`}
                    >
                      CCW (+)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updatePartDriver(driverTargetInstanceId, { ...driver, direction: -1 })
                      }
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        driver.direction === -1
                          ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-500/50'
                          : 'bg-slate-900 text-slate-400 border border-slate-700'
                      }`}
                    >
                      CW (-)
                    </button>
                  </div>
                </div>

                {/* Motion Mode & Angle Limits */}
                <div className="pt-1.5 border-t border-emerald-500/20 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-300">
                    <span>動作モード</span>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: 'continuous', label: '連続 360°' },
                          { id: 'pingpong', label: '往復' },
                          { id: 'clamp', label: 'リミット' },
                        ] as { id: MotionPlayMode; label: string }[]
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            updatePartDriver(driverTargetInstanceId, {
                              ...driver,
                              mode: m.id,
                              minDeg:
                                m.id === 'continuous'
                                  ? driver.minDeg
                                  : (driver.minDeg ?? -45),
                              maxDeg:
                                m.id === 'continuous'
                                  ? driver.maxDeg
                                  : (driver.maxDeg ?? 45),
                            })
                          }
                          className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer border ${
                            driverMode === m.id
                              ? 'bg-emerald-500/25 text-emerald-200 border-emerald-500/50'
                              : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-slate-200'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {driverMode !== 'continuous' && (
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <label className="flex items-center justify-between gap-1 text-slate-300">
                          <span>下限 (°)</span>
                          <input
                            type="number"
                            min={-360}
                            max={360}
                            step={5}
                            value={driver.minDeg ?? -45}
                            onChange={(e) => {
                              const val = Number.parseFloat(e.target.value);
                              if (!Number.isNaN(val)) {
                                updatePartDriver(driverTargetInstanceId, {
                                  ...driver,
                                  mode: driverMode,
                                  minDeg: val,
                                  maxDeg: driver.maxDeg ?? 45,
                                });
                              }
                            }}
                            className="w-14 px-1 py-0.5 text-right text-xs font-mono bg-slate-900 border border-slate-700 rounded text-slate-100"
                          />
                        </label>
                        <label className="flex items-center justify-between gap-1 text-slate-300">
                          <span>上限 (°)</span>
                          <input
                            type="number"
                            min={-360}
                            max={360}
                            step={5}
                            value={driver.maxDeg ?? 45}
                            onChange={(e) => {
                              const val = Number.parseFloat(e.target.value);
                              if (!Number.isNaN(val)) {
                                updatePartDriver(driverTargetInstanceId, {
                                  ...driver,
                                  mode: driverMode,
                                  minDeg: driver.minDeg ?? -45,
                                  maxDeg: val,
                                });
                              }
                            }}
                            className="w-14 px-1 py-0.5 text-right text-xs font-mono bg-slate-900 border border-slate-700 rounded text-slate-100"
                          />
                        </label>
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {[
                          { label: '±30°', min: -30, max: 30 },
                          { label: '±45°', min: -45, max: 45 },
                          { label: '±90°', min: -90, max: 90 },
                          { label: '-15〜45°', min: -15, max: 45 },
                        ].map((rng) => (
                          <button
                            key={rng.label}
                            type="button"
                            onClick={() =>
                              updatePartDriver(driverTargetInstanceId, {
                                ...driver,
                                mode: driverMode,
                                minDeg: rng.min,
                                maxDeg: rng.max,
                              })
                            }
                            className="py-0.5 text-[10px] font-mono rounded bg-slate-900 hover:bg-slate-800 text-emerald-200/90 border border-slate-700 cursor-pointer"
                          >
                            {rng.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Multi-Joint Secondary Constraints List */}
      {selected.secondaryConstraints.length > 0 && (
        <div className="space-y-2 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30">
          <div className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5" />
            追加ジョイント ({selected.secondaryConstraints.length})
          </div>
          <div className="space-y-2">
            {selected.secondaryConstraints.map((sc, idx) => {
              const tgt = parts[sc.targetInstanceId];
              const tgtDef = tgt ? PARTS_CATALOG[tgt.partTypeId] : undefined;
              return (
                <div
                  key={idx}
                  className="p-2 rounded bg-slate-950/60 border border-amber-500/20 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-1 text-[11px] text-amber-200">
                    <span className="truncate">
                      {sc.myConnectorId} ⇄ {tgtDef?.name ?? sc.targetInstanceId} ({sc.targetConnectorId})
                    </span>
                    <button
                      type="button"
                      title="この追加ジョイントを削除"
                      onClick={() => removeSecondaryConstraint(selected.instanceId, idx)}
                      className="text-rose-400 hover:text-rose-300 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => flipMateSolution(selected.instanceId, idx)}
                    className="w-full py-1 rounded text-[11px] font-medium bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 cursor-pointer"
                  >
                    合致解を反転 (解 #{(sc.solutionIndex ?? 0) === 0 ? 2 : 1} へ)
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}
