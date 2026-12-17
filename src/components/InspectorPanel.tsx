import { useEffect, useState } from 'react';
import {
  Anchor,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  FlipHorizontal2,
  GitCommitHorizontal,
  Move,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Sliders,
  Trash2,
  Unlink,
  Zap,
} from 'lucide-react';
import * as THREE from 'three';
import {
  COLOR_BY_HEX,
  getAvailableColorsForPart,
  isMotorPart,
  PARTS_CATALOG,
  PARTS_LIST,
  STUD_PITCH,
} from '../catalog/partsCatalog';
import {
  findMeshedGearPartners,
  getGearConnectorSpec,
} from '../engine/gearMesh';
import {
  computeDriveTrainSummary,
  isAxleCrossLocked,
  resolveCoaxialDriveTarget,
  sanitizeJointTypeForConnectors,
} from '../engine/kinematicsSolver';
import { areConnectorsCompatible } from '../solver/mateSolver';
import { useCadStore } from '../store/useCadStore';
import type {
  JointType,
  MotionPlayMode,
  ParentConnection,
  SecondaryConstraint,
} from '../types/cad';
import { AngleDial } from './AngleDial';
import { JointDialog } from './JointDialog';
import { SlideOffsetControl } from './SlideOffsetControl';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

type InspectorTab = 'basic' | 'joints' | 'drive';

type UnifiedJointItem =
  | {
      kind: 'tree';
      key: string;
      ownerId: string;
      partnerId: string;
      myConnectorId: string;
      partnerConnectorId: string;
      isSelectedOwner: boolean;
      pc: ParentConnection;
    }
  | {
      kind: 'loop';
      key: string;
      ownerId: string;
      constraintIndex: number;
      partnerId: string;
      myConnectorId: string;
      partnerConnectorId: string;
      sc: SecondaryConstraint;
    };

const JOINT_OPTIONS: { id: JointType; label: string }[] = [
  { id: 'rigid', label: '剛性 (Rigid)' },
  { id: 'revolute', label: '回転 (Revolute)' },
  { id: 'slider', label: 'スライダ (Slider)' },
  { id: 'cylindrical', label: '円柱 (Cylindrical)' },
];

const JOINT_SHORT_LABEL: Record<JointType, string> = {
  rigid: '剛性',
  revolute: '回転',
  slider: 'スライダ',
  cylindrical: '円柱',
};

export function InspectorPanel() {
  const parts = useCadStore((s) => s.parts);
  const computedAssembly = useCadStore((s) => s.computedAssembly);
  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const selectedInstanceIds = useCadStore((s) => s.selectedInstanceIds);
  const toolMode = useCadStore((s) => s.toolMode);
  const showTransformGizmo = useCadStore((s) => s.showTransformGizmo);
  const isPlaying = useCadStore((s) => s.isPlaying);

  const pushHistorySnapshot = useCadStore((s) => s.pushHistorySnapshot);
  const updateParentConnection = useCadStore((s) => s.updateParentConnection);
  const updateRootTransform = useCadStore((s) => s.updateRootTransform);
  const toggleTransformGizmo = useCadStore((s) => s.toggleTransformGizmo);
  const togglePartGrounded = useCadStore((s) => s.togglePartGrounded);
  const updatePartDriver = useCadStore((s) => s.updatePartDriver);
  const rightPanelOpen = useCadStore((s) => s.rightPanelOpen);
  const attachAxleToMotorOutput = useCadStore((s) => s.attachAxleToMotorOutput);
  const attachMatchingPartToWheelOrTire = useCadStore((s) => s.attachMatchingPartToWheelOrTire);
  const enableDriverAndPlay = useCadStore((s) => s.enableDriverAndPlay);
  const updatePartColor = useCadStore((s) => s.updatePartColor);
  const updateSelectedPartsColor = useCadStore((s) => s.updateSelectedPartsColor);
  const setSelectedParts = useCadStore((s) => s.setSelectedParts);
  const selectPart = useCadStore((s) => s.selectPart);
  const deleteSelectedParts = useCadStore((s) => s.deleteSelectedParts);
  const flipMateSolution = useCadStore((s) => s.flipMateSolution);
  const removeSecondaryConstraint = useCadStore((s) => s.removeSecondaryConstraint);
  const detachJoint = useCadStore((s) => s.detachJoint);
  const deletePart = useCadStore((s) => s.deletePart);
  const startMovingPart = useCadStore((s) => s.startMovingPart);
  const duplicateSelectedPart = useCadStore((s) => s.duplicateSelectedPart);
  const replacePartType = useCadStore((s) => s.replacePartType);
  const openJointToolForPart = useCadStore((s) => s.openJointToolForPart);
  const togglePlay = useCadStore((s) => s.togglePlay);
  const resetMotion = useCadStore((s) => s.resetMotion);

  const [activeTab, setActiveTab] = useState<InspectorTab>('basic');
  const [expandedJointKey, setExpandedJointKey] = useState<string | null>(null);
  const [swapTargetId, setSwapTargetId] = useState<string>('');

  useEffect(() => {
    setExpandedJointKey(null);
    setSwapTargetId('');
  }, [selectedInstanceId]);

  if (!rightPanelOpen) {
    return null;
  }

  if (toolMode === 'joint') {
    return (
      <aside className="w-72 border-l border-slate-800/90 bg-slate-900/90 flex flex-col overflow-hidden shrink-0">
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
      <aside className="w-72 border-l border-slate-800/90 bg-slate-900/90 p-2.5 flex flex-col gap-2.5 overflow-y-auto shrink-0">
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
    return null;
  }

  const pc = selected.parentConnection;
  const colorInfo = COLOR_BY_HEX[selected.color.toUpperCase()];
  const availableColors = getAvailableColorsForPart(def);

  // Build unified flat list of all joints touching `selected` (no parent vs. other hierarchy)
  const unifiedJoints: UnifiedJointItem[] = [];
  if (pc) {
    unifiedJoints.push({
      kind: 'tree',
      key: `tree:${selected.instanceId}`,
      ownerId: selected.instanceId,
      partnerId: pc.parentInstanceId,
      myConnectorId: pc.myConnectorId,
      partnerConnectorId: pc.parentConnectorId,
      isSelectedOwner: true,
      pc,
    });
  }
  for (const other of Object.values(parts)) {
    const otherPc = other.parentConnection;
    if (otherPc && otherPc.parentInstanceId === selected.instanceId) {
      unifiedJoints.push({
        kind: 'tree',
        key: `tree:${other.instanceId}`,
        ownerId: other.instanceId,
        partnerId: other.instanceId,
        myConnectorId: otherPc.parentConnectorId,
        partnerConnectorId: otherPc.myConnectorId,
        isSelectedOwner: false,
        pc: otherPc,
      });
    }
  }
  selected.secondaryConstraints.forEach((sc, idx) => {
    unifiedJoints.push({
      kind: 'loop',
      key: `loop:${selected.instanceId}:${idx}`,
      ownerId: selected.instanceId,
      constraintIndex: idx,
      partnerId: sc.targetInstanceId,
      myConnectorId: sc.myConnectorId,
      partnerConnectorId: sc.targetConnectorId,
      sc,
    });
  });
  for (const other of Object.values(parts)) {
    if (other.instanceId === selected.instanceId) continue;
    other.secondaryConstraints.forEach((sc, idx) => {
      if (sc.targetInstanceId === selected.instanceId) {
        unifiedJoints.push({
          kind: 'loop',
          key: `loop:${other.instanceId}:${idx}`,
          ownerId: other.instanceId,
          constraintIndex: idx,
          partnerId: other.instanceId,
          myConnectorId: sc.targetConnectorId,
          partnerConnectorId: sc.myConnectorId,
          sc,
        });
      }
    });
  }

  const effectiveExpandedKey =
    expandedJointKey === '__none__'
      ? null
      : expandedJointKey && unifiedJoints.some((j) => j.key === expandedJointKey)
        ? expandedJointKey
        : (unifiedJoints[0]?.key ?? null);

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
    : pc
      ? pc.angleOffset * RAD_TO_DEG
      : 0;

  const driver = driveTargetPart?.driver ??
    selected.driver ?? {
      enabled: false,
      rpm: 30,
      direction: 1 as const,
    };
  const driverMode: MotionPlayMode = driver.mode ?? 'continuous';
  const activeDrivers = Object.values(parts).filter((p) => p.driver?.enabled);

  const getConnectorLabel = (partId: string, connectorId: string) => {
    const p = parts[partId];
    const pDef = p ? PARTS_CATALOG[p.partTypeId] : undefined;
    return pDef?.connectors.find((c) => c.id === connectorId)?.label ?? connectorId;
  };

  return (
    <aside className="w-72 border-l border-slate-800/90 bg-slate-900/90 flex flex-col overflow-hidden shrink-0">
      {/* Header + Distinct Part Action Toolbar */}
      <div className="px-2.5 pt-2.5 pb-2 border-b border-slate-800/90 space-y-2 shrink-0 bg-slate-950/50">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-100 leading-snug break-words">
              {def.name}
            </h2>
            <p className="text-[11px] font-mono text-slate-500">{selected.instanceId}</p>
          </div>
          {selected.grounded && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-medium shrink-0">
              <Anchor className="w-2.5 h-2.5" />
              固定
            </span>
          )}
        </div>

        {/* One-shot Action Toolbar (visually separated from tabs below) */}
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-medium text-slate-500 shrink-0 mr-0.5">操作</span>
          <button
            type="button"
            onClick={() => startMovingPart(selected.instanceId)}
            title="パーツを移動・付け替え (M)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-slate-800/90 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
          >
            <Move className="w-3 h-3 text-cyan-400" />
            <span>移動</span>
            <kbd className="text-[9px] font-mono px-1 rounded bg-slate-900/80 text-slate-400">
              M
            </kbd>
          </button>
          <button
            type="button"
            onClick={duplicateSelectedPart}
            title="選択パーツを複製 (D)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-slate-800/90 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
          >
            <Copy className="w-3 h-3 text-sky-400" />
            <span>複製</span>
            <kbd className="text-[9px] font-mono px-1 rounded bg-slate-900/80 text-slate-400">
              D
            </kbd>
          </button>
          <div className="flex-1" />
          <button
            type="button"
            onClick={() => deletePart(selected.instanceId)}
            title="パーツ（および子パーツ）を削除 (Delete)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            <span>削除</span>
          </button>
        </div>
      </div>

      {/* Underline Tab Bar */}
      <div
        role="tablist"
        aria-label="インスペクタ表示切替"
        className="grid grid-cols-3 border-b border-slate-800 bg-slate-950/60 shrink-0"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'basic'}
          onClick={() => setActiveTab('basic')}
          className={`flex items-center justify-center gap-1.5 py-2.5 text-xs border-b-2 transition-colors cursor-pointer ${
            activeTab === 'basic'
              ? 'border-sky-400 text-sky-300 bg-slate-900/90 font-semibold'
              : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900/40'
          }`}
        >
          <Sliders className="w-3.5 h-3.5 shrink-0" />
          <span>基本</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'joints'}
          onClick={() => setActiveTab('joints')}
          className={`flex items-center justify-center gap-1 py-2.5 text-xs border-b-2 transition-colors cursor-pointer ${
            activeTab === 'joints'
              ? 'border-sky-400 text-sky-300 bg-slate-900/90 font-semibold'
              : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900/40'
          }`}
        >
          <GitCommitHorizontal className="w-3.5 h-3.5 shrink-0" />
          <span>ジョイント</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
              unifiedJoints.length > 0
                ? 'bg-sky-500/20 text-sky-200'
                : 'bg-slate-800 text-slate-500'
            }`}
          >
            {unifiedJoints.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'drive'}
          onClick={() => setActiveTab('drive')}
          className={`flex items-center justify-center gap-1.5 py-2.5 text-xs border-b-2 transition-colors cursor-pointer ${
            activeTab === 'drive'
              ? 'border-sky-400 text-sky-300 bg-slate-900/90 font-semibold'
              : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900/40'
          }`}
        >
          <RotateCw className="w-3.5 h-3.5 shrink-0" />
          <span>駆動</span>
          {driver.enabled && canDrive && (
            <span
              className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
              title="駆動ON"
            />
          )}
        </button>
      </div>

      {/* Tab Content Area */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {activeTab === 'basic' && (
          <>
            {/* Grounded (Spatial Anchor) Toggle */}
            <button
              type="button"
              onClick={() => togglePartGrounded(selected.instanceId)}
              className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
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
                <span className="font-mono text-[11px] text-slate-400 truncate max-w-[140px]">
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

            {/* Root Part 3D Transform */}
            {!pc && (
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
            )}

            {/* Quick Matching Rubber Tire / Wheel Rim Pairings */}
            {(def.geometrySpec?.kind === 'wheel_hub' || def.geometrySpec?.kind === 'tire') &&
              (() => {
                const isWheel = def.geometrySpec?.kind === 'wheel_hub';
                const targetDiameter = isWheel
                  ? (def.geometrySpec?.outerDiameterMm ?? 30.4)
                  : (def.geometrySpec?.innerDiameterMm ?? 30.4);
                const candidates = PARTS_LIST.filter((cand) => {
                  if (isWheel) {
                    return (
                      cand.geometrySpec?.kind === 'tire' &&
                      Math.abs((cand.geometrySpec.innerDiameterMm ?? 0) - targetDiameter) <= 2.5
                    );
                  }
                  return (
                    cand.geometrySpec?.kind === 'wheel_hub' &&
                    Math.abs((cand.geometrySpec.outerDiameterMm ?? 0) - targetDiameter) <= 2.5
                  );
                }).slice(0, 6);
                if (candidates.length === 0) return null;
                return (
                  <div className="p-2 rounded-lg bg-slate-950/60 border border-slate-800 space-y-1.5 text-xs">
                    <div className="text-[11px] font-semibold text-sky-300">
                      {isWheel ? '対応ゴムタイヤを装着' : '対応ホイールを装着'}
                    </div>
                    <div className="space-y-1">
                      {candidates.map((cand) => (
                        <button
                          key={cand.id}
                          type="button"
                          onClick={() =>
                            attachMatchingPartToWheelOrTire(selected.instanceId, cand.id)
                          }
                          className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 text-[11px] text-slate-200 border border-slate-800 cursor-pointer text-left"
                        >
                          <span className="truncate">{cand.name}</span>
                          <Plus className="w-3 h-3 text-sky-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}

            {/* Gear Center-to-Center Meshing Readout */}
            {def.category === 'gear' &&
              (() => {
                const myGearSpec = getGearConnectorSpec(def);
                const meshedPartners = findMeshedGearPartners(
                  selected.instanceId,
                  parts,
                  PARTS_CATALOG,
                  computedAssembly.solvedScene,
                );
                return (
                  <div className="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-emerald-300">ギア噛み合い情報</span>
                      {myGearSpec && (
                        <span className="font-mono text-[10px] text-slate-400">
                          {myGearSpec.teeth}T / r={myGearSpec.pitchRadius.toFixed(1)}mm
                        </span>
                      )}
                    </div>
                    {meshedPartners.length > 0 ? (
                      <div className="space-y-1">
                        {meshedPartners.map((mp) => (
                          <div
                            key={mp.partnerId}
                            className="px-2 py-1.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[11px] space-y-0.5"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-emerald-200 truncate font-medium">
                                {mp.myTeeth}T ↔ {mp.partnerName}
                              </span>
                              <span className="font-mono text-[10px] text-emerald-300 shrink-0">
                                比 {Math.abs(mp.ratio).toFixed(2)}x
                              </span>
                            </div>
                            <div className="text-[10px] font-mono text-slate-300">
                              中心距離: {mp.actualCenterDist.toFixed(1)}mm (理想 {mp.idealCenterDist.toFixed(1)}mm)
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        他ギアと中心距離 r₁ + r₂ で配置・ドラッグすると自動で歯がかみ合います。
                      </p>
                    )}
                  </div>
                );
              })()}

            {/* In-Place Part Swap (Fasteners & Gears) */}
            {(() => {
              const isFastener = def.category === 'pin' || def.category === 'axle';
              const isSwappableGear =
                def.category === 'gear' &&
                (def.geometrySpec?.kind === 'spur_gear' ||
                  def.geometrySpec?.kind === 'bevel_gear');
              if (!isFastener && !isSwappableGear) return null;

              const swapOptions = isFastener
                ? PARTS_LIST.filter(
                    (p) =>
                      p.id !== def.id &&
                      (p.category === 'pin' || p.category === 'axle') &&
                      p.geometrySpec?.kind !== 'pin_double_block' &&
                      p.geometrySpec?.kind !== 'flex_axle',
                  )
                : PARTS_LIST.filter(
                    (p) =>
                      p.id !== def.id &&
                      p.category === 'gear' &&
                      (p.geometrySpec?.kind === 'spur_gear' ||
                        p.geometrySpec?.kind === 'bevel_gear'),
                  );
              if (swapOptions.length === 0) return null;

              const preferredDefault =
                isFastener && def.id !== 'pin_2L_axle_smooth'
                  ? swapOptions.find((o) => o.id === 'pin_2L_axle_smooth')?.id ?? swapOptions[0].id
                  : swapOptions[0].id;
              const effectiveSwapId = swapOptions.some((o) => o.id === swapTargetId)
                ? swapTargetId
                : preferredDefault;

              return (
                <div className="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800 space-y-1.5 text-xs">
                  <div className="text-[11px] font-semibold text-slate-300">パーツ入替</div>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={effectiveSwapId}
                      onChange={(e) => setSwapTargetId(e.target.value)}
                      className="flex-1 min-w-0 px-2 py-1 rounded bg-slate-900 border border-slate-700 text-xs text-slate-100"
                    >
                      {swapOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => replacePartType(selected.instanceId, effectiveSwapId)}
                      className="px-2.5 py-1 rounded bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-500/40 text-xs font-medium shrink-0 cursor-pointer"
                    >
                      入替
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Quick Summary Links to Joints & Drive Tabs */}
            <div className="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">ジョイント</span>
                <div className="flex items-center gap-2">
                  <span className="text-slate-200 font-medium">
                    {unifiedJoints.length} 件接続中
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('joints')}
                    className="text-[11px] text-sky-400 hover:text-sky-300 underline cursor-pointer"
                  >
                    編集 →
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-800/80">
                <span className="text-slate-400">回転駆動</span>
                <div className="flex items-center gap-2">
                  <span
                    className={`font-medium ${
                      driver.enabled && canDrive ? 'text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    {driver.enabled && canDrive
                      ? `ON (${driver.rpm} RPM)`
                      : canDrive
                        ? 'OFF'
                        : '回転軸なし'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('drive')}
                    className="text-[11px] text-sky-400 hover:text-sky-300 underline cursor-pointer"
                  >
                    設定 →
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        {activeTab === 'joints' && (
          <>
            <button
              type="button"
              onClick={() => openJointToolForPart(selected.instanceId)}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border border-violet-500/40 cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5 text-violet-300" />
                <span>ジョイントを追加</span>
              </span>
              <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-violet-950/70 text-violet-300 border border-violet-500/30">
                J
              </kbd>
            </button>

            {unifiedJoints.length === 0 ? (
              <div className="border border-dashed border-slate-800 rounded-lg p-4 text-center text-xs text-slate-400 leading-relaxed">
                接続されているジョイントはありません。
                <br />
                上の「+ ジョイントを追加」から他のパーツと接続できます。
              </div>
            ) : (
              <div className="space-y-2">
                {unifiedJoints.map((item) => {
                  const isExpanded = effectiveExpandedKey === item.key;
                  const partnerPart = parts[item.partnerId];
                  const partnerDef = partnerPart
                    ? PARTS_CATALOG[partnerPart.partTypeId]
                    : undefined;
                  const myConnLabel = getConnectorLabel(selected.instanceId, item.myConnectorId);
                  const partnerConnLabel = getConnectorLabel(
                    item.partnerId,
                    item.partnerConnectorId,
                  );

                  // Tree-specific derived info
                  const ownerPart = parts[item.ownerId];
                  const ownerDef = ownerPart ? PARTS_CATALOG[ownerPart.partTypeId] : undefined;
                  const treeParentPart =
                    item.kind === 'tree' ? parts[item.pc.parentInstanceId] : undefined;
                  const treeParentDef = treeParentPart
                    ? PARTS_CATALOG[treeParentPart.partTypeId]
                    : undefined;
                  const treeParentConnDef =
                    item.kind === 'tree'
                      ? treeParentDef?.connectors.find((c) => c.id === item.pc.parentConnectorId)
                      : undefined;
                  const treeChildConnDef =
                    item.kind === 'tree'
                      ? ownerDef?.connectors.find((c) => c.id === item.pc.myConnectorId)
                      : undefined;
                  const itemCrossLocked =
                    item.kind === 'tree'
                      ? isAxleCrossLocked(
                          treeParentConnDef?.type,
                          treeChildConnDef?.type,
                          treeParentConnDef,
                          treeChildConnDef,
                        )
                      : false;
                  const itemJointType: JointType =
                    item.kind === 'tree'
                      ? sanitizeJointTypeForConnectors(
                          item.pc.jointType ?? 'revolute',
                          treeParentConnDef?.type,
                          treeChildConnDef?.type,
                          treeParentConnDef,
                          treeChildConnDef,
                        )
                      : 'rigid';
                  const itemCanRotate =
                    itemJointType === 'revolute' || itemJointType === 'cylindrical';
                  const itemAngleDeg =
                    item.kind === 'tree' ? item.pc.angleOffset * RAD_TO_DEG : 0;

                  const otherConnDef =
                    item.kind === 'tree'
                      ? item.isSelectedOwner
                        ? treeParentConnDef
                        : treeChildConnDef
                      : undefined;
                  const compatibleSelectedConnectors = otherConnDef
                    ? def.connectors.filter((c) => areConnectorsCompatible(otherConnDef.type, c.type))
                    : def.connectors;

                  return (
                    <div
                      key={item.key}
                      className="rounded-lg bg-slate-950/65 border border-slate-800 overflow-hidden"
                    >
                      {/* Unified Joint Card Header (no nested <button> inside <button>) */}
                      <div className="flex items-start justify-between gap-1.5 px-2.5 py-2 hover:bg-slate-900/60 transition-colors">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedJointKey(isExpanded ? '__none__' : item.key)
                          }
                          className="flex-1 min-w-0 flex items-start gap-1.5 text-left cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-slate-100 truncate">
                              {partnerDef?.name ?? item.partnerId}
                            </div>
                            <div className="text-[10px] text-slate-400 truncate mt-0.5">
                              {myConnLabel} ⇄ {partnerConnLabel}
                            </div>
                          </div>
                        </button>

                        <div className="flex items-center gap-1 shrink-0 pt-0.5">
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[10px] font-medium">
                            {item.kind === 'tree'
                              ? JOINT_SHORT_LABEL[itemJointType]
                              : '閉ループ'}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              selectPart(item.partnerId);
                            }}
                            title="相手パーツを選択"
                            className="p-1 rounded text-slate-400 hover:text-sky-300 hover:bg-slate-800 cursor-pointer"
                          >
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (item.kind === 'tree') {
                                detachJoint(item.ownerId);
                              } else {
                                removeSecondaryConstraint(item.ownerId, item.constraintIndex);
                              }
                            }}
                            title="このジョイントを解除"
                            className="p-1 rounded text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                          >
                            <Unlink className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Expanded Joint Controls */}
                      {isExpanded && item.kind === 'tree' && (
                        <div className="px-3 pb-3 pt-2.5 border-t border-slate-800/80 space-y-3">
                          <div>
                            <label className="block text-[11px] text-slate-400 mb-1">
                              ジョイント種別
                            </label>
                            <select
                              value={itemJointType}
                              onChange={(e) =>
                                updateParentConnection(
                                  item.ownerId,
                                  { jointType: e.target.value as JointType },
                                  true,
                                )
                              }
                              className="w-full px-2 py-1 text-xs bg-slate-900 border border-slate-700 rounded text-slate-200"
                            >
                              {JOINT_OPTIONS.map((opt) => {
                                const disabledOpt =
                                  itemCrossLocked &&
                                  (opt.id === 'revolute' || opt.id === 'cylindrical');
                                return (
                                  <option key={opt.id} value={opt.id} disabled={disabledOpt}>
                                    {opt.label}
                                  </option>
                                );
                              })}
                            </select>
                            {itemCrossLocked && (
                              <p className="mt-1 text-[10px] text-amber-300/90">
                                十字軸×十字穴は回転固定（剛性/スライダ）
                              </p>
                            )}
                          </div>

                          {/* Angle Offset */}
                          <div className={itemCanRotate ? '' : 'opacity-45 pointer-events-none'}>
                            <div className="flex items-center justify-between text-xs mb-1.5">
                              <div className="flex items-center gap-1.5">
                                <AngleDial
                                  angleDeg={itemAngleDeg}
                                  size={26}
                                  accentColor={itemCanRotate ? '#38bdf8' : '#475569'}
                                />
                                <span className="text-slate-300 font-medium">回転角</span>
                              </div>
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  step="0.5"
                                  disabled={!itemCanRotate}
                                  value={Number(itemAngleDeg.toFixed(2))}
                                  onFocus={() => pushHistorySnapshot()}
                                  onChange={(e) => {
                                    const deg = Number.parseFloat(e.target.value);
                                    if (!Number.isNaN(deg)) {
                                      updateParentConnection(item.ownerId, {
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
                              disabled={!itemCanRotate}
                              value={itemAngleDeg}
                              onPointerDown={() => pushHistorySnapshot()}
                              onChange={(e) =>
                                updateParentConnection(item.ownerId, {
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
                                  disabled={!itemCanRotate}
                                  onClick={() => {
                                    const nextDeg = preset === 0 ? 0 : itemAngleDeg + preset;
                                    updateParentConnection(
                                      item.ownerId,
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

                          {/* Axial Insertion / Slide Offset */}
                          <SlideOffsetControl
                            label="軸挿入 / スライド"
                            valueMm={item.pc.slideOffset}
                            minMm={-40}
                            maxMm={40}
                            accentClass="accent-sky-500"
                            onCommitStart={() => pushHistorySnapshot()}
                            onChange={(mm) =>
                              updateParentConnection(item.ownerId, { slideOffset: mm })
                            }
                            onQuickCommit={(mm) =>
                              updateParentConnection(item.ownerId, { slideOffset: mm }, true)
                            }
                          />

                          {/* Selected Part's Connector ID for this joint */}
                          <div>
                            <label className="block text-xs text-slate-400 mb-1">
                              このパーツの接続コネクタ
                            </label>
                            <select
                              value={item.myConnectorId}
                              onChange={(e) =>
                                updateParentConnection(
                                  item.ownerId,
                                  item.isSelectedOwner
                                    ? { myConnectorId: e.target.value }
                                    : { parentConnectorId: e.target.value },
                                  true,
                                )
                              }
                              className="w-full px-2 py-1 text-xs bg-slate-900 border border-slate-700 rounded text-slate-200"
                            >
                              {compatibleSelectedConnectors.map((c) => (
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
                              checked={Boolean(item.pc.flipped)}
                              onChange={(e) =>
                                updateParentConnection(
                                  item.ownerId,
                                  { flipped: e.target.checked },
                                  true,
                                )
                              }
                              className="accent-sky-500"
                            />
                          </label>
                        </div>
                      )}

                      {isExpanded && item.kind === 'loop' && (
                        <div className="px-3 pb-3 pt-2.5 border-t border-slate-800/80 space-y-2.5">
                          <p className="text-[11px] text-slate-400 leading-relaxed">
                            閉ループを形成する拘束ジョイントです。リンク機構に合わせて自動で追従します。
                          </p>
                          <button
                            type="button"
                            onClick={() => flipMateSolution(item.ownerId, item.constraintIndex)}
                            className="w-full py-1.5 rounded text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
                          >
                            合致解を反転 (解 #{(item.sc.solutionIndex ?? 0) === 0 ? 2 : 1} へ)
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {activeTab === 'drive' && (() => {
          const isSelectedMotor = isMotorPart(def);
          const driveChain =
            driver.enabled && canDrive
              ? computeDriveTrainSummary(
                  driverTargetInstanceId,
                  parts,
                  PARTS_CATALOG,
                  computedAssembly.solvedScene,
                )
              : [];
          const sceneMotors = Object.values(parts).filter((p) =>
            isMotorPart(PARTS_CATALOG[p.partTypeId]),
          );

          return (
            <>
              {/* Quick Motor / Axis Primary Action Card */}
              <div
                className={`space-y-2.5 p-2.5 rounded-lg border ${
                  driver.enabled && canDrive
                    ? 'bg-emerald-500/12 border-emerald-500/40'
                    : 'bg-slate-950/60 border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 min-w-0 text-xs font-semibold text-slate-200">
                    <AngleDial
                      angleDeg={driverAngleDeg}
                      size={22}
                      accentColor={driver.enabled && canDrive ? '#10b981' : '#64748b'}
                    />
                    <span className="truncate">
                      {isSelectedMotor ? 'モーター駆動設定' : '軸回転ドライバ'}
                    </span>
                  </span>

                  {canDrive && (
                    <button
                      type="button"
                      onClick={() =>
                        updatePartDriver(driverTargetInstanceId, {
                          ...driver,
                          enabled: !driver.enabled,
                          rpm: driver.rpm || def.motorSpec?.defaultRpm || 45,
                          mode: driver.mode ?? def.motorSpec?.defaultMode ?? 'continuous',
                          minDeg: driver.minDeg ?? def.motorSpec?.defaultMinDeg,
                          maxDeg: driver.maxDeg ?? def.motorSpec?.defaultMaxDeg,
                        })
                      }
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer ${
                        driver.enabled
                          ? 'bg-emerald-500/25 text-emerald-200 border-emerald-500/50'
                          : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200'
                      }`}
                    >
                      {driver.enabled ? '駆動 ON' : '駆動 OFF'}
                    </button>
                  )}
                </div>

                {isSelectedMotor && def.motorSpec?.label && (
                  <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[10px]">
                    <Cpu className="w-3 h-3" />
                    <span>
                      {def.motorSpec.label} (推奨 {def.motorSpec.defaultRpm} RPM)
                    </span>
                  </div>
                )}

                {isSelectedMotor && !canDrive && (
                  <div className="space-y-2 pt-0.5">
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      出力軸（十字穴）にアクスルを挿すとモーターから回転駆動できます。
                    </p>
                    <button
                      type="button"
                      onClick={() => attachAxleToMotorOutput(selected.instanceId)}
                      className="w-full flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>出力軸 (4Lアクスル) を自動接続して駆動ON</span>
                    </button>
                  </div>
                )}

                {!isSelectedMotor && !canDrive && (
                  <div className="space-y-2 pt-0.5">
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      このパーツ（および同軸の連動パーツ）に回転可能なジョイントがありません。「ジョイント」タブで回転または円柱ジョイントを設定すると駆動できます。
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('joints')}
                      className="w-full py-1.5 rounded text-xs font-medium bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 cursor-pointer"
                    >
                      ジョイントタブを開く
                    </button>
                  </div>
                )}

                {canDrive &&
                  driveTargetPart &&
                  driveTargetPart.instanceId !== selected.instanceId && (
                    <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-emerald-500/10 border border-emerald-500/25 text-[11px]">
                      <span className="text-emerald-200/90 truncate">
                        連動軸:{' '}
                        {PARTS_CATALOG[driveTargetPart.partTypeId]?.name ??
                          driveTargetPart.instanceId}
                      </span>
                      <button
                        type="button"
                        onClick={() => selectPart(driveTargetPart.instanceId)}
                        title="連動軸パーツを選択"
                        className="text-emerald-300 hover:text-emerald-200 shrink-0 cursor-pointer"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                {canDrive && !driver.enabled && (
                  <button
                    type="button"
                    onClick={() => enableDriverAndPlay(driverTargetInstanceId, def.motorSpec)}
                    className="w-full flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>駆動ONにして回転</span>
                  </button>
                )}

                {canDrive && driver.enabled && (
                  <>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={togglePlay}
                        className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-semibold border cursor-pointer transition-colors ${
                          isPlaying
                            ? 'bg-amber-500/25 hover:bg-amber-500/35 text-amber-200 border-amber-500/50'
                            : 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-500'
                        }`}
                      >
                        {isPlaying ? (
                          <>
                            <Pause className="w-3.5 h-3.5" />
                            <span>一時停止</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5" />
                            <span>回転再生</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={resetMotion}
                        className="flex items-center justify-center gap-1 py-1.5 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>0°リセット</span>
                      </button>
                    </div>

                    <div className="space-y-2 pt-1">
                      <div>
                        <div className="flex items-center justify-between text-[11px] text-slate-300 mb-1">
                          <span>回転速度 (RPM)</span>
                          <div className="flex items-center gap-1">
                            {[15, 30, 60, 120].map((presetRpm) => (
                              <button
                                key={presetRpm}
                                type="button"
                                onClick={() =>
                                  updatePartDriver(driverTargetInstanceId, { ...driver, rpm: presetRpm })
                                }
                                className={`px-1 py-0.5 rounded text-[10px] font-mono cursor-pointer ${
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
                              className="w-11 px-1 py-0.5 text-right text-[11px] font-mono bg-slate-900 border border-slate-700 rounded text-slate-100"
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
                            className={`px-2 py-0.5 rounded text-[10px] cursor-pointer ${
                              driver.direction === 1
                                ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-500/50'
                                : 'bg-slate-900 text-slate-400 border border-slate-700'
                            }`}
                          >
                            ↺ 反時計 (+)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updatePartDriver(driverTargetInstanceId, { ...driver, direction: -1 })
                            }
                            className={`px-2 py-0.5 rounded text-[10px] cursor-pointer ${
                              driver.direction === -1
                                ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-500/50'
                                : 'bg-slate-900 text-slate-400 border border-slate-700'
                            }`}
                          >
                            ↻ 時計 (-)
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
                                { id: 'continuous', label: '連続' },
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
                  </>
                )}
              </div>

              {/* Drivetrain Speed / Gear Ratio Summary */}
              {driveChain.length > 0 && (
                <div className="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800 space-y-1.5">
                  <div className="text-[11px] font-semibold text-sky-300">
                    動力伝達チェーン ({driveChain.length} パーツ)
                  </div>
                  <div className="space-y-1">
                    {driveChain.map((node) => (
                      <button
                        key={node.instanceId}
                        type="button"
                        onClick={() => selectPart(node.instanceId)}
                        className="w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-slate-900/80 hover:bg-slate-800 border border-slate-800 text-left text-[11px] cursor-pointer"
                      >
                        <span
                          className={`px-1 rounded text-[9px] font-mono shrink-0 ${
                            node.kind === 'source'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : node.kind === 'coaxial'
                                ? 'bg-sky-500/20 text-sky-300'
                                : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {node.kind === 'source'
                            ? '駆動'
                            : node.kind === 'coaxial'
                              ? '同軸'
                              : `${node.teeth ?? ''}T`}
                        </span>
                        <span className="truncate flex-1 text-slate-200">{node.name}</span>
                        <span className="font-mono text-[10px] text-slate-400 shrink-0">
                          {node.ratioFromDriver < 0 ? '逆 ' : ''}
                          {node.rpm} RPM
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Active Drivers & Scene Motors List */}
              <div className="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-300">
                  駆動中 ({activeDrivers.length})
                  {sceneMotors.length > 0 ? ` / モーター (${sceneMotors.length})` : ''}
                </div>
                {activeDrivers.length === 0 && sceneMotors.length === 0 ? (
                  <p className="text-[11px] text-slate-500">現在ONのドライバはありません。</p>
                ) : (
                  <div className="space-y-1">
                    {activeDrivers.map((dp) => {
                      const dpDef = PARTS_CATALOG[dp.partTypeId];
                      const isCurrentTarget = dp.instanceId === driverTargetInstanceId;
                      return (
                        <div
                          key={dp.instanceId}
                          className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded text-[11px] border ${
                            isCurrentTarget
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                              : 'bg-slate-900/70 border-slate-800 text-slate-300'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => selectPart(dp.instanceId)}
                            className="truncate flex-1 text-left cursor-pointer hover:underline"
                          >
                            {dpDef?.name ?? dp.instanceId}
                          </button>
                          <span className="font-mono text-[10px] text-emerald-300 shrink-0">
                            {dp.driver?.rpm ?? 30} RPM
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updatePartDriver(dp.instanceId, {
                                ...(dp.driver ?? { rpm: 30, direction: 1 }),
                                enabled: false,
                              })
                            }
                            className="px-1 py-0.5 rounded text-[9px] bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer"
                          >
                            OFF
                          </button>
                        </div>
                      );
                    })}
                    {sceneMotors.map((mp) => {
                      const mpDef = PARTS_CATALOG[mp.partTypeId];
                      const mAxisId = resolveCoaxialDriveTarget(
                        mp.instanceId,
                        parts,
                        PARTS_CATALOG,
                        computedAssembly.solvedScene,
                      );
                      const isAlreadyActive =
                        Boolean(mp.driver?.enabled) ||
                        Boolean(mAxisId && parts[mAxisId]?.driver?.enabled);
                      if (isAlreadyActive) return null;
                      return (
                        <div
                          key={mp.instanceId}
                          className="flex items-center justify-between gap-1.5 px-2 py-1 rounded text-[11px] border bg-slate-900/70 border-slate-800 text-slate-300"
                        >
                          <button
                            type="button"
                            onClick={() => selectPart(mp.instanceId)}
                            className="truncate flex-1 text-left cursor-pointer hover:underline"
                          >
                            {mpDef?.name ?? mp.instanceId}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (mAxisId) {
                                enableDriverAndPlay(mAxisId, mpDef?.motorSpec);
                              } else {
                                attachAxleToMotorOutput(mp.instanceId);
                              }
                            }}
                            className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 cursor-pointer shrink-0"
                          >
                            {mAxisId ? '駆動ON' : '軸接続'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          );
        })()}
      </div>
    </aside>
  );
}
