import { useEffect, useState } from 'react';
import {
  Anchor,
  ArrowUpRight,
  Box,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Film,
  FlipHorizontal2,
  FolderOpen,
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
  formatPartCode,
  getAvailableColorsForPart,
  getShapeDesignId,
  isHalfThicknessPart,
  isMotorPart,
  PARTS_CATALOG,
  PARTS_LIST,
  searchMatchesPart,
  STUD_PITCH,
} from '../catalog/partsCatalog';
import {
  findMeshedGearPartners,
  getGearConnectorSpec,
} from '../engine/gearMesh';
import {
  computeDriveTrainSummary,
  getAllowedJointTypesForConnectors,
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
import { JointModeSelector } from './JointModeSelector';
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

const JOINT_SHORT_LABEL: Record<JointType, string> = {
  rigid: '剛性',
  revolute: '回転',
  slider: 'スライダ',
  cylindrical: '回転+スライダ',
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
  const replaceSelectedPartsType = useCadStore((s) => s.replaceSelectedPartsType);
  const partReplaceRequestSeq = useCadStore((s) => s.partReplaceRequestSeq);
  const catalogVersion = useCadStore((s) => s.catalogVersion);
  void catalogVersion;
  const openJointTool = useCadStore((s) => s.openJointTool);
  const openJointToolForPart = useCadStore((s) => s.openJointToolForPart);
  const togglePlay = useCadStore((s) => s.togglePlay);
  const resetMotion = useCadStore((s) => s.resetMotion);
  const multiGizmoMode = useCadStore((s) => s.multiGizmoMode);
  const setMultiGizmoMode = useCadStore((s) => s.setMultiGizmoMode);
  const translateSelectedParts = useCadStore((s) => s.translateSelectedParts);
  const rotateSelectedParts = useCadStore((s) => s.rotateSelectedParts);
  const copySelectedParts = useCadStore((s) => s.copySelectedParts);
  const pasteCopiedParts = useCadStore((s) => s.pasteCopiedParts);
  const clipboard = useCadStore((s) => s.clipboard);
  const submodels = useCadStore((s) => s.submodels);
  const createSubmodel = useCadStore((s) => s.createSubmodel);
  const enterSubmodel = useCadStore((s) => s.enterSubmodel);
  const duplicateSubmodel = useCadStore((s) => s.duplicateSubmodel);
  const ungroupSubmodel = useCadStore((s) => s.ungroupSubmodel);

  const [activeTab, setActiveTab] = useState<InspectorTab>('basic');
  const [expandedJointKey, setExpandedJointKey] = useState<string | null>(null);
  const [swapTargetId, setSwapTargetId] = useState<string>('');
  const [swapSearch, setSwapSearch] = useState<string>('');
  const [swapSameCategoryOnly, setSwapSameCategoryOnly] = useState<boolean>(true);
  const [transformOpen, setTransformOpen] = useState(false);
  const [swapOpen, setSwapOpen] = useState(false);
  const [multiSwapOpen, setMultiSwapOpen] = useState(false);
  const [multiSwapSearch, setMultiSwapSearch] = useState('');
  const [multiSwapTargetId, setMultiSwapTargetId] = useState('');

  const getConnectorLabel = (partId: string, connectorId: string) => {
    const p = parts[partId];
    const pDef = p ? PARTS_CATALOG[p.partTypeId] : undefined;
    return pDef?.connectors.find((c) => c.id === connectorId)?.label ?? connectorId;
  };

  useEffect(() => {
    setExpandedJointKey(null);
    setSwapTargetId('');
    setSwapSearch('');
    setTransformOpen(false);
    setSwapOpen(false);
  }, [selectedInstanceId]);

  useEffect(() => {
    if (partReplaceRequestSeq > 0) {
      setActiveTab('basic');
      setSwapOpen(true);
    }
  }, [partReplaceRequestSeq]);

  if (!rightPanelOpen) {
    return null;
  }

  if (toolMode === 'joint') {
    return (
      <aside className="w-72 border-l border-neutral-200 bg-white text-neutral-900 flex flex-col overflow-hidden shrink-0">
        <JointDialog />
      </aside>
    );
  }

  const allPartsList = Object.values(parts);
  const sceneDrivers = allPartsList.filter((p) => p.driver?.enabled);
  const sceneMotorsAll = allPartsList.filter((p) => isMotorPart(PARTS_CATALOG[p.partTypeId]));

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

    // Pairwise joints & bridges when exactly 2 parts are selected
    const pairJointInfo =
      selectedList.length === 2
        ? (() => {
            const pA = selectedList[0];
            const pB = selectedList[1];
            const idA = pA.instanceId;
            const idB = pB.instanceId;

            const directTree: {
              ownerId: string;
              partnerId: string;
              pc: ParentConnection;
            }[] = [];
            if (pA.parentConnection?.parentInstanceId === idB) {
              directTree.push({ ownerId: idA, partnerId: idB, pc: pA.parentConnection });
            }
            if (pB.parentConnection?.parentInstanceId === idA) {
              directTree.push({ ownerId: idB, partnerId: idA, pc: pB.parentConnection });
            }

            const directLoops: {
              ownerId: string;
              partnerId: string;
              constraintIndex: number;
              sc: SecondaryConstraint;
            }[] = [];
            (pA.secondaryConstraints ?? []).forEach((sc, idx) => {
              if (sc.targetInstanceId === idB) {
                directLoops.push({ ownerId: idA, partnerId: idB, constraintIndex: idx, sc });
              }
            });
            (pB.secondaryConstraints ?? []).forEach((sc, idx) => {
              if (sc.targetInstanceId === idA) {
                directLoops.push({ ownerId: idB, partnerId: idA, constraintIndex: idx, sc });
              }
            });

            const meshedGear = findMeshedGearPartners(
              idA,
              parts,
              PARTS_CATALOG,
              computedAssembly.solvedScene,
            ).find((mp) => mp.partnerId === idB);

            const neighborsOf = (targetId: string) => {
              const adj = new Set<string>();
              const targetPart = parts[targetId];
              if (targetPart?.parentConnection) {
                adj.add(targetPart.parentConnection.parentInstanceId);
              }
              for (const sc of targetPart?.secondaryConstraints ?? []) {
                adj.add(sc.targetInstanceId);
              }
              for (const other of Object.values(parts)) {
                if (other.parentConnection?.parentInstanceId === targetId) {
                  adj.add(other.instanceId);
                }
                for (const sc of other.secondaryConstraints ?? []) {
                  if (sc.targetInstanceId === targetId) adj.add(other.instanceId);
                }
              }
              return adj;
            };
            const adjA = neighborsOf(idA);
            const adjB = neighborsOf(idB);
            const sharedBridges = Array.from(adjA).filter(
              (nid) => nid !== idA && nid !== idB && adjB.has(nid) && Boolean(parts[nid]),
            );

            return { pA, pB, directTree, directLoops, meshedGear, sharedBridges };
          })()
        : null;

    return (
      <aside className="w-72 border-l border-neutral-200 bg-white text-neutral-900 p-2.5 flex flex-col gap-2.5 overflow-y-auto shrink-0">
        <div className="flex items-start justify-between gap-2 pb-2 border-b border-neutral-200">
          <div>
            <h2 className="text-sm font-bold text-neutral-950">
              複数選択 ({selectedList.length} 個)
            </h2>
            <p className="text-[11px] text-neutral-500">
              一括移動・回転・コピー・カラー変更が可能です
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={copySelectedParts}
              title="選択パーツをコピー (Ctrl+C)"
              className="p-1.5 rounded text-neutral-700 hover:bg-neutral-100 cursor-pointer"
            >
              <Copy className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={deleteSelectedParts}
              title="選択パーツをまとめて削除 (Delete)"
              className="p-1.5 rounded text-red-600 hover:bg-red-50 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Studio-style Submodel Group / Edit Controls */}
        {(() => {
          const selSet = new Set(selectedInstanceIds);
          const matchedSm = Object.values(submodels).find(
            (sm) =>
              sm.memberIds.length === selSet.size &&
              sm.memberIds.every((id) => selSet.has(id)),
          );
          if (matchedSm) {
            return (
              <div className="p-2 rounded-lg bg-neutral-50 border border-neutral-200 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-neutral-900">
                  <span className="flex items-center gap-1.5 truncate">
                    <Box className="w-3.5 h-3.5 text-red-600 shrink-0" />
                    <span className="truncate">{matchedSm.name}</span>
                  </span>
                  <span className="text-[10px] font-mono text-neutral-500 shrink-0">
                    {matchedSm.collapsed === false ? '展開中' : '統合軽量'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => openJointTool()}
                    className="flex items-center justify-center gap-1 px-1.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[10px] font-semibold cursor-pointer"
                  >
                    <GitCommitHorizontal className="w-3 h-3" />
                    <span>ジョイント (J)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => enterSubmodel(matchedSm.id)}
                    className="flex items-center justify-center gap-1 px-1.5 py-1 rounded bg-neutral-900 hover:bg-neutral-800 text-white text-[10px] font-semibold cursor-pointer"
                  >
                    <FolderOpen className="w-3 h-3" />
                    <span>編集</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => duplicateSubmodel(matchedSm.id)}
                    className="flex items-center justify-center gap-1 px-1.5 py-1 rounded bg-white hover:bg-neutral-100 border border-neutral-300 text-neutral-800 text-[10px] font-medium cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>複製</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => ungroupSubmodel(matchedSm.id)}
                    className="flex items-center justify-center gap-1 px-1.5 py-1 rounded bg-white hover:bg-red-50 border border-neutral-300 text-neutral-700 hover:text-red-700 text-[10px] font-medium cursor-pointer"
                  >
                    <Unlink className="w-3 h-3" />
                    <span>解除</span>
                  </button>
                </div>
              </div>
            );
          }
          return (
            <button
              type="button"
              onClick={() => createSubmodel(selectedInstanceIds)}
              className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 text-white text-[11px] font-semibold cursor-pointer transition-colors"
            >
              <Box className="w-3.5 h-3.5 text-red-400" />
              <span>サブモデル化（軽量統合）</span>
              <span className="text-[10px] font-mono text-neutral-400 ml-1">Ctrl+G</span>
            </button>
          );
        })()}

        {/* 2パーツ間のジョイント表示 */}
        {pairJointInfo && (
          <div className="p-2.5 rounded-lg bg-red-50/60 border border-red-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-neutral-900 flex items-center gap-1.5">
                <GitCommitHorizontal className="w-3.5 h-3.5 text-red-600" />
                2パーツ間のジョイント
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white border border-red-200 text-red-700 font-semibold">
                {pairJointInfo.directTree.length +
                  pairJointInfo.directLoops.length +
                  (pairJointInfo.meshedGear ? 1 : 0)}{' '}
                件
              </span>
            </div>

            {pairJointInfo.directTree.map((item) => {
              const ownerPart = parts[item.ownerId];
              const ownerDef = ownerPart ? PARTS_CATALOG[ownerPart.partTypeId] : undefined;
              const parentPart = parts[item.pc.parentInstanceId];
              const parentDef = parentPart ? PARTS_CATALOG[parentPart.partTypeId] : undefined;
              const parentConnDef = parentDef?.connectors.find(
                (c) => c.id === item.pc.parentConnectorId,
              );
              const childConnDef = ownerDef?.connectors.find(
                (c) => c.id === item.pc.myConnectorId,
              );
              const allowedTypes = getAllowedJointTypesForConnectors(
                parentConnDef,
                childConnDef,
              );
              const jointType = sanitizeJointTypeForConnectors(
                item.pc.jointType ?? 'revolute',
                parentConnDef?.type,
                childConnDef?.type,
                parentConnDef,
                childConnDef,
              );
              const canRotatePair = jointType === 'revolute' || jointType === 'cylindrical';
              const angleDeg = Math.round(item.pc.angleOffset * RAD_TO_DEG * 10) / 10;

              return (
                <div
                  key={`tree_${item.ownerId}`}
                  className="p-2 rounded bg-white border border-neutral-200 space-y-1.5 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-neutral-900 text-white text-[10px] font-semibold">
                      {JOINT_SHORT_LABEL[jointType]}
                    </span>
                    <button
                      type="button"
                      onClick={() => detachJoint(item.ownerId)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-red-600 hover:bg-red-50 border border-red-200 cursor-pointer"
                      title="このジョイントを解除"
                    >
                      <Unlink className="w-3 h-3" />
                      <span>解除</span>
                    </button>
                  </div>
                  <div className="text-[10px] text-neutral-700 leading-snug">
                    <span className="font-semibold text-neutral-900">
                      {parentDef?.name ?? item.pc.parentInstanceId}
                    </span>{' '}
                    ({getConnectorLabel(item.pc.parentInstanceId, item.pc.parentConnectorId)})
                    <br />
                    ↔{' '}
                    <span className="font-semibold text-neutral-900">
                      {ownerDef?.name ?? item.ownerId}
                    </span>{' '}
                    ({getConnectorLabel(item.ownerId, item.pc.myConnectorId)})
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <div className="flex-1 min-w-0">
                        <JointModeSelector
                          compact
                          value={jointType}
                          allowedJointTypes={allowedTypes}
                          connA={parentConnDef}
                          connB={childConnDef}
                          onChange={(next) =>
                            updateParentConnection(item.ownerId, { jointType: next }, true)
                          }
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updateParentConnection(
                            item.ownerId,
                            { flipped: !item.pc.flipped },
                            true,
                          )
                        }
                        title="反転位置に配置"
                        className="p-1.5 rounded border border-neutral-300 hover:bg-neutral-100 text-neutral-700 cursor-pointer shrink-0 self-start"
                      >
                        <FlipHorizontal2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {canRotatePair && (
                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      <span className="text-[10px] font-mono text-neutral-600">
                        角度: {angleDeg}°
                      </span>
                      <div className="flex items-center gap-0.5">
                        {[-90, -15, 0, 15, 90].map((deg) => (
                          <button
                            key={deg}
                            type="button"
                            onClick={() =>
                              updateParentConnection(
                                item.ownerId,
                                {
                                  angleOffset:
                                    deg === 0 ? 0 : item.pc.angleOffset + deg * DEG_TO_RAD,
                                },
                                true,
                              )
                            }
                            className="px-1.5 py-0.5 rounded bg-neutral-100 hover:bg-red-100 text-[10px] font-mono text-neutral-800 cursor-pointer"
                          >
                            {deg === 0 ? '0°' : deg > 0 ? `+${deg}` : `${deg}`}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {pairJointInfo.directLoops.map((loop) => (
              <div
                key={`loop_${loop.ownerId}_${loop.constraintIndex}`}
                className="p-2 rounded bg-white border border-neutral-200 space-y-1 text-[11px]"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="px-1.5 py-0.5 rounded bg-amber-600 text-white text-[10px] font-semibold">
                    ループ合致
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => flipMateSolution(loop.ownerId, loop.constraintIndex)}
                      className="px-1.5 py-0.5 rounded text-[10px] border border-neutral-300 hover:bg-neutral-100 cursor-pointer"
                    >
                      反転
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        removeSecondaryConstraint(loop.ownerId, loop.constraintIndex)
                      }
                      className="px-1.5 py-0.5 rounded text-[10px] text-red-600 border border-red-200 hover:bg-red-50 cursor-pointer"
                    >
                      解除
                    </button>
                  </div>
                </div>
                <div className="text-[10px] text-neutral-700">
                  {getConnectorLabel(loop.ownerId, loop.sc.myConnectorId)} ↔{' '}
                  {getConnectorLabel(loop.partnerId, loop.sc.targetConnectorId)}
                </div>
              </div>
            ))}

            {pairJointInfo.meshedGear && (
              <div className="p-2 rounded bg-emerald-50 border border-emerald-200 text-[11px] flex items-center justify-between">
                <span className="font-semibold text-emerald-950 flex items-center gap-1">
                  <Zap className="w-3.5 h-3.5 text-emerald-600" />
                  ギア噛み合い
                </span>
                <span className="font-mono text-[10px] text-emerald-800">
                  比 {Math.abs(pairJointInfo.meshedGear.ratio).toFixed(2)}x (距離{' '}
                  {pairJointInfo.meshedGear.actualCenterDist.toFixed(1)}mm)
                </span>
              </div>
            )}

            {pairJointInfo.sharedBridges.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold text-neutral-600">
                  仲介パーツ経由の接続 ({pairJointInfo.sharedBridges.length} 件):
                </div>
                <div className="flex flex-wrap gap-1">
                  {pairJointInfo.sharedBridges.map((bid) => {
                    const bDef = PARTS_CATALOG[parts[bid].partTypeId];
                    return (
                      <button
                        key={bid}
                        type="button"
                        onClick={() => selectPart(bid)}
                        className="px-2 py-0.5 rounded-full bg-white border border-neutral-300 hover:border-red-400 text-[10px] text-neutral-800 cursor-pointer"
                      >
                        {bDef?.name ?? bid}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {pairJointInfo.directTree.length === 0 &&
              pairJointInfo.directLoops.length === 0 &&
              !pairJointInfo.meshedGear && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-600 pt-0.5">
                  <span>直接のジョイントはありません</span>
                  <button
                    type="button"
                    onClick={() => openJointToolForPart(pairJointInfo.pA.instanceId)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-neutral-900 hover:bg-red-600 text-white text-[10px] font-semibold cursor-pointer shrink-0"
                  >
                    <Plus className="w-3 h-3" />
                    <span>接続する</span>
                  </button>
                </div>
              )}
          </div>
        )}

        {/* まとめて移動・回転・コピー */}
        <div className="p-2.5 rounded-lg bg-neutral-50 border border-neutral-200 space-y-2">
          <div className="flex items-center justify-between gap-1">
            <span className="text-xs font-bold text-neutral-900 flex items-center gap-1.5">
              <Move className="w-3.5 h-3.5 text-red-600" />
              一括移動・回転
            </span>
            <div className="inline-flex rounded border border-neutral-300 bg-white overflow-hidden">
              {(
                [
                  { id: 'translate', label: '移動' },
                  { id: 'rotate', label: '回転' },
                  { id: 'off', label: 'OFF' },
                ] as const
              ).map((modeOpt) => (
                <button
                  key={modeOpt.id}
                  type="button"
                  onClick={() => setMultiGizmoMode(modeOpt.id)}
                  className={`px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                    multiGizmoMode === modeOpt.id
                      ? 'bg-red-600 text-white'
                      : 'text-neutral-700 hover:bg-neutral-100'
                  }`}
                >
                  {modeOpt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={copySelectedParts}
              className="flex items-center justify-center gap-1 py-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[11px] font-medium text-neutral-800 cursor-pointer"
            >
              <Copy className="w-3 h-3" />
              <span>コピー (Ctrl+C)</span>
            </button>
            <button
              type="button"
              onClick={pasteCopiedParts}
              disabled={!clipboard || clipboard.parts.length === 0}
              className="flex items-center justify-center gap-1 py-1.5 rounded border border-neutral-300 bg-white hover:bg-red-50 disabled:opacity-40 text-[11px] font-medium text-neutral-800 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>貼付 (Ctrl+V)</span>
            </button>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] text-neutral-600">
              <span className="font-semibold text-neutral-800 flex items-center gap-1">
                <RotateCw className="w-3 h-3 text-red-600" />
                まとめて回転（矢印キー可）
              </span>
              <span className="font-mono">←→:Y / ↑↓:X / Q,E:Z</span>
            </div>
            {(['X', 'Y', 'Z'] as const).map((axis) => (
              <div key={axis} className="flex items-center gap-1">
                <span className="w-5 text-[10px] font-mono font-bold text-neutral-700">
                  {axis}
                </span>
                {[-90, -15, 15, 90].map((deg) => (
                  <button
                    key={deg}
                    type="button"
                    onClick={() => rotateSelectedParts(axis, deg * DEG_TO_RAD, true)}
                    className="flex-1 py-1 rounded bg-white hover:bg-red-50 border border-neutral-200 hover:border-red-300 text-[10px] font-mono text-neutral-800 cursor-pointer"
                  >
                    {deg > 0 ? `+${deg}°` : `${deg}°`}
                  </button>
                ))}
              </div>
            ))}
          </div>

          <div className="space-y-1 pt-1 border-t border-neutral-200">
            <div className="text-[10px] font-semibold text-neutral-800">
              まとめて移動 (mm)
            </div>
            {(
              [
                { axis: 'X', vec: [1, 0, 0] as const },
                { axis: 'Y', vec: [0, 1, 0] as const },
                { axis: 'Z', vec: [0, 0, 1] as const },
              ] as const
            ).map(({ axis, vec }) => (
              <div key={axis} className="flex items-center gap-1">
                <span className="w-5 text-[10px] font-mono font-bold text-neutral-700">
                  {axis}
                </span>
                {[-8, -4, 4, 8].map((mm) => (
                  <button
                    key={mm}
                    type="button"
                    onClick={() =>
                      translateSelectedParts(
                        [vec[0] * mm, vec[1] * mm, vec[2] * mm],
                        true,
                      )
                    }
                    className="flex-1 py-1 rounded bg-white hover:bg-red-50 border border-neutral-200 hover:border-red-300 text-[10px] font-mono text-neutral-800 cursor-pointer"
                  >
                    {mm > 0 ? `+${mm}` : `${mm}`}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold text-neutral-800 mb-1.5">
            一括カラー変更（各パーツの実在色のみ反映）
          </div>
          <div className="grid grid-cols-8 gap-1">
            {batchColors.map((c) => (
              <button
                key={c.code}
                type="button"
                title={`${c.code} - ${c.name}`}
                onClick={() => updateSelectedPartsColor(c.hex)}
                className="h-5 rounded border border-neutral-300 hover:scale-105 transition-transform cursor-pointer"
                style={{ backgroundColor: c.hex }}
              />
            ))}
          </div>
        </div>

        {/* Batch Part Replacement */}
        {(() => {
          const q = multiSwapSearch.trim().toLowerCase();
          const options = PARTS_LIST.filter((p) => {
            if (!q) return true;
            return searchMatchesPart(p, q);
          }).slice(0, 120);
          const effectiveId = options.some((o) => o.id === multiSwapTargetId)
            ? multiSwapTargetId
            : (options[0]?.id ?? '');
          return (
            <div className="rounded-lg bg-neutral-50 border border-neutral-200 overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => setMultiSwapOpen((v) => !v)}
                className="w-full flex items-center justify-between px-2.5 py-2 text-[11px] font-semibold text-neutral-800 hover:bg-neutral-100 cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  {multiSwapOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-neutral-500" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-neutral-500" />
                  )}
                  <span>選択パーツを一括置き換え</span>
                </span>
              </button>
              {multiSwapOpen && (
                <div className="px-2.5 pb-2.5 pt-2 border-t border-neutral-200 space-y-1.5">
                  <input
                    type="text"
                    value={multiSwapSearch}
                    onChange={(e) => setMultiSwapSearch(e.target.value)}
                    placeholder="パーツ名・番号で絞り込み..."
                    className="w-full px-2 py-1 rounded bg-white border border-neutral-300 text-[11px]"
                  />
                  <div className="flex items-center gap-1.5">
                    <select
                      value={effectiveId}
                      onChange={(e) => setMultiSwapTargetId(e.target.value)}
                      className="flex-1 min-w-0 px-2 py-1 rounded bg-white border border-neutral-300 text-[11px]"
                    >
                      {options.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.name} ({getShapeDesignId(opt)})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!effectiveId}
                      onClick={() => replaceSelectedPartsType(effectiveId)}
                      className="px-2.5 py-1 rounded bg-neutral-900 hover:bg-red-600 disabled:opacity-40 text-white text-[11px] font-medium shrink-0 cursor-pointer"
                    >
                      置換
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        <div className="flex-1 min-h-0 flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs text-neutral-600">
            <span>選択中パーツ</span>
            <button
              type="button"
              onClick={() => setSelectedParts([])}
              className="text-[11px] text-red-600 hover:text-red-700 underline cursor-pointer"
            >
              選択解除
            </button>
          </div>
          <div className="space-y-1 overflow-y-auto max-h-48 pr-1">
            {selectedList.map((sp) => {
              const spDef = PARTS_CATALOG[sp.partTypeId];
              return (
                <button
                  key={sp.instanceId}
                  type="button"
                  onClick={() => selectPart(sp.instanceId)}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded bg-neutral-50 hover:bg-red-50 border border-neutral-200 hover:border-red-300 text-left text-xs text-neutral-900 cursor-pointer"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-xs border border-black/30 shrink-0"
                    style={{ backgroundColor: sp.color }}
                  />
                  <span className="line-clamp-2 break-words flex-1 font-medium text-neutral-950" title={spDef?.name ?? sp.partTypeId}>
                    {spDef?.name ?? sp.partTypeId}
                  </span>
                  {spDef && (
                    <span className="text-[10px] font-mono text-neutral-500 shrink-0">
                      {formatPartCode(spDef, sp.color)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={deleteSelectedParts}
          className="w-full flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-semibold bg-red-600 hover:bg-red-700 text-white cursor-pointer"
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
      <aside className="w-72 border-l border-neutral-200 bg-white text-neutral-900 flex flex-col overflow-hidden shrink-0">
        <div className="px-3 py-2.5 bg-neutral-950 text-white border-b border-neutral-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-red-600 shrink-0" />
            <h2 className="text-xs font-bold tracking-wide">詳細・パーツ一覧</h2>
          </div>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-200 shrink-0">
            {allPartsList.length} 個
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {(sceneDrivers.length > 0 || sceneMotorsAll.length > 0) && (
            <div className="p-2.5 rounded-lg bg-neutral-50 border border-neutral-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-neutral-900 flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-red-600" />
                  駆動コントロール
                </span>
                <button
                  type="button"
                  onClick={togglePlay}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                    isPlaying
                      ? 'bg-neutral-900 text-white hover:bg-neutral-800'
                      : 'bg-red-600 text-white hover:bg-red-700'
                  }`}
                >
                  {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  <span>{isPlaying ? '一時停止' : '再生'}</span>
                </button>
              </div>
              {sceneDrivers.length > 0 && (
                <div className="space-y-1">
                  {sceneDrivers.map((dp) => {
                    const dpDef = PARTS_CATALOG[dp.partTypeId];
                    return (
                      <button
                        key={dp.instanceId}
                        type="button"
                        onClick={() => selectPart(dp.instanceId)}
                        className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded bg-white hover:bg-red-50 border border-neutral-200 hover:border-red-300 text-left text-[11px] cursor-pointer"
                      >
                        <span className="font-medium text-neutral-900 line-clamp-2 break-words flex-1">
                          {dpDef?.name ?? dp.instanceId}
                        </span>
                        <span className="font-mono text-[10px] font-semibold text-red-600 shrink-0">
                          {dp.driver?.rpm ?? 30} RPM
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-bold text-neutral-900">
              <span>配置済みパーツ ({allPartsList.length})</span>
              <span className="text-[10px] font-normal text-neutral-500">クリックで選択</span>
            </div>

            {allPartsList.length === 0 ? (
              <div className="border border-dashed border-neutral-300 rounded-lg p-4 text-center text-xs text-neutral-600 leading-relaxed bg-neutral-50">
                パーツがまだ配置されていません。
                <br />
                左の一覧からパーツをドラッグして3Dビューへドロップしてください。
              </div>
            ) : (
              <div className="space-y-1">
                {allPartsList.map((p) => {
                  const pDef = PARTS_CATALOG[p.partTypeId];
                  return (
                    <button
                      key={p.instanceId}
                      type="button"
                      onClick={() => selectPart(p.instanceId)}
                      title={pDef?.name ?? p.partTypeId}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white hover:bg-red-50 border border-neutral-200 hover:border-red-400 text-left transition-colors cursor-pointer"
                    >
                      <span
                        className="w-3 h-3 rounded-xs border border-black/30 shrink-0"
                        style={{ backgroundColor: p.color }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-neutral-950 leading-snug break-words">
                          {pDef?.name ?? p.partTypeId}
                        </div>
                        {pDef && (
                          <div className="text-[10px] font-mono text-neutral-500">
                            {formatPartCode(pDef, p.color)}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {p.grounded && (
                          <span className="px-1.5 py-0.5 rounded bg-neutral-900 text-white text-[9px] font-semibold">
                            固定
                          </span>
                        )}
                        {p.driver?.enabled && (
                          <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[9px] font-semibold">
                            駆動
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </aside>
    );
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
    expandedJointKey && unifiedJoints.some((j) => j.key === expandedJointKey)
      ? expandedJointKey
      : null;

  const resolvedCoaxialDriveTargetId = resolveCoaxialDriveTarget(
    selected.instanceId,
    parts,
    PARTS_CATALOG,
    computedAssembly.solvedScene,
  );
  const driveTargetId =
    resolvedCoaxialDriveTargetId ??
    (!selected.grounded && selected.parentConnection?.jointType === 'slider'
      ? selected.instanceId
      : null);
  const driveTargetPart = driveTargetId ? parts[driveTargetId] : undefined;
  const isSliderDriver = driveTargetPart?.parentConnection?.jointType === 'slider';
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

  return (
    <aside className="w-72 border-l border-neutral-200 bg-white text-neutral-900 flex flex-col overflow-hidden shrink-0">
      {/* Header + Distinct Part Action Toolbar */}
      <div className="px-3 pt-2.5 pb-2 border-b border-neutral-200 space-y-2 shrink-0 bg-neutral-50">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 border-l-4 border-red-600 pl-2">
            <div className="flex items-start gap-1.5">
              <span
                className="w-3 h-3 rounded-xs border border-black/30 shrink-0 mt-1"
                style={{ backgroundColor: selected.color }}
              />
              <h2
                title={def.name}
                className="text-[14px] font-bold text-neutral-950 leading-snug break-words flex-1 min-w-0"
              >
                {def.name}
              </h2>
            </div>
            <p className="text-[10px] font-mono text-neutral-500 mt-0.5">
              {formatPartCode(def, selected.color)}
            </p>
          </div>
          {selected.grounded && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-neutral-900 text-white border border-neutral-900 text-[10px] font-medium shrink-0">
              <Anchor className="w-2.5 h-2.5 text-red-400" />
              固定
            </span>
          )}
        </div>

        {/* One-shot Action Toolbar (visually separated from tabs below) */}
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-semibold text-neutral-500 shrink-0 mr-0.5">操作</span>
          <button
            type="button"
            onClick={() => startMovingPart(selected.instanceId)}
            title="パーツを移動・付け替え (M)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-white hover:bg-neutral-100 text-neutral-900 border border-neutral-300 cursor-pointer"
          >
            <Move className="w-3 h-3 text-red-600" />
            <span>移動</span>
            <kbd className="text-[9px] font-mono px-1 rounded bg-neutral-900 text-white">
              M
            </kbd>
          </button>
          <button
            type="button"
            onClick={duplicateSelectedPart}
            title="選択パーツを複製 (D)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-white hover:bg-neutral-100 text-neutral-900 border border-neutral-300 cursor-pointer"
          >
            <Copy className="w-3 h-3 text-neutral-800" />
            <span>複製</span>
            <kbd className="text-[9px] font-mono px-1 rounded bg-neutral-900 text-white">
              D
            </kbd>
          </button>
          <div className="flex-1" />
          <button
            type="button"
            onClick={() => deletePart(selected.instanceId)}
            title="パーツ（および子パーツ）を削除 (Delete)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-red-50 hover:bg-red-100 text-red-700 border border-red-300 cursor-pointer"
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
        className="grid grid-cols-3 border-b border-neutral-200 bg-white shrink-0"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'basic'}
          onClick={() => setActiveTab('basic')}
          className={`flex items-center justify-center gap-1.5 py-2.5 text-xs border-b-2 transition-colors cursor-pointer ${
            activeTab === 'basic'
              ? 'border-red-600 text-red-600 bg-red-50/40 font-semibold'
              : 'border-transparent text-neutral-500 hover:text-neutral-900 hover:bg-neutral-50'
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
              ? 'border-red-600 text-red-600 bg-red-50/40 font-semibold'
              : 'border-transparent text-neutral-500 hover:text-neutral-900 hover:bg-neutral-50'
          }`}
        >
          <GitCommitHorizontal className="w-3.5 h-3.5 shrink-0" />
          <span>ジョイント</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
              unifiedJoints.length > 0
                ? 'bg-neutral-900 text-white'
                : 'bg-neutral-200 text-neutral-600'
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
              ? 'border-red-600 text-red-600 bg-red-50/40 font-semibold'
              : 'border-transparent text-neutral-500 hover:text-neutral-900 hover:bg-neutral-50'
          }`}
        >
          <RotateCw className="w-3.5 h-3.5 shrink-0" />
          <span>駆動</span>
          {driver.enabled && canDrive && (
            <span
              className="w-1.5 h-1.5 rounded-full bg-red-600 shrink-0"
              title="駆動ON"
            />
          )}
        </button>
      </div>

      {/* Tab Content Area */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
        {activeTab === 'basic' && (
          <>
            {/* Grounded (Spatial Anchor) Toggle */}
            <button
              type="button"
              onClick={() => togglePartGrounded(selected.instanceId)}
              className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                selected.grounded
                  ? 'bg-neutral-900 text-white border-neutral-900 hover:bg-neutral-800'
                  : 'bg-neutral-50 text-neutral-800 border-neutral-200 hover:bg-neutral-100'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <Anchor className={`w-3.5 h-3.5 ${selected.grounded ? 'text-red-400' : 'text-neutral-500'}`} />
                <span>空間固定 (Grounded)</span>
              </span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
                  selected.grounded ? 'bg-red-600 text-white' : 'bg-neutral-200 text-neutral-700'
                }`}
              >
                {selected.grounded ? 'FIXED' : 'FREE'}
              </span>
            </button>

            {/* Authentic Color Swatches */}
            <div>
              <div className="flex items-center justify-between text-xs font-semibold text-neutral-800 mb-1.5">
                <span>パーツカラー ({availableColors.length}色)</span>
                <span className="font-mono text-[11px] text-neutral-500 truncate max-w-[140px]">
                  {colorInfo ? `${colorInfo.legoColorId} ${colorInfo.code} (${colorInfo.name})` : selected.color}
                </span>
              </div>
              <div className="grid grid-cols-8 gap-1">
                {availableColors.map((c) => (
                  <button
                    key={c.code}
                    type="button"
                    title={`${c.legoColorId} - ${c.name} (${c.code})${c.transparent ? ' (半透明)' : ''}`}
                    onClick={() => updatePartColor(selected.instanceId, c.hex)}
                    className={`h-5 rounded border transition-transform cursor-pointer ${
                      selected.color.toUpperCase() === c.hex.toUpperCase()
                        ? 'border-red-600 scale-110 ring-2 ring-red-600/35'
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
            </div>

            {/* Root Part 3D Transform (Collapsible, default closed) */}
            {!pc && (
              <div className="rounded-lg bg-neutral-50 border border-neutral-200 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setTransformOpen((v) => !v)}
                  className="w-full flex items-center justify-between px-2.5 py-2 text-xs font-semibold text-neutral-900 hover:bg-neutral-100 cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    {transformOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-neutral-500" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-neutral-500" />
                    )}
                    <span>3D位置・回転</span>
                  </span>
                  <span className="text-[10px] font-mono text-neutral-500">
                    ギズモ {showTransformGizmo ? 'ON' : 'OFF'}
                  </span>
                </button>
                {transformOpen && (
                <div className="space-y-2.5 px-2.5 pb-2.5 pt-1 border-t border-neutral-200">
                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    onClick={toggleTransformGizmo}
                    className={`px-2 py-0.5 rounded text-[10px] font-medium border cursor-pointer ${
                      showTransformGizmo
                        ? 'bg-red-600 text-white border-red-600'
                        : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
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
                      <span className="w-4 font-mono font-semibold text-neutral-600">{axisLabel}</span>
                      <button
                        type="button"
                        onClick={() => updateAxis(val - STUD_PITCH, true)}
                        className="px-1.5 py-0.5 text-[10px] rounded bg-white hover:bg-neutral-100 text-neutral-800 border border-neutral-300 cursor-pointer"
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
                        className="flex-1 min-w-0 px-1.5 py-0.5 text-right text-xs font-mono bg-white border border-neutral-300 rounded text-neutral-900"
                      />
                      <button
                        type="button"
                        onClick={() => updateAxis(val + STUD_PITCH, true)}
                        className="px-1.5 py-0.5 text-[10px] rounded bg-white hover:bg-neutral-100 text-neutral-800 border border-neutral-300 cursor-pointer"
                      >
                        +8
                      </button>
                    </div>
                  );
                })}

                <div>
                  <div className="flex items-center justify-between text-[11px] text-neutral-600 mb-1">
                    <span>90° 姿勢回転</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateRootTransform(selected.instanceId, { quaternion: [0, 0, 0, 1] }, true)
                      }
                      className="text-[10px] text-red-600 hover:underline cursor-pointer"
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
                        className="py-1 text-[10px] font-mono rounded bg-white hover:bg-neutral-900 hover:text-white text-neutral-800 border border-neutral-300 cursor-pointer transition-colors"
                      >
                        R{ax} +90°
                      </button>
                    ))}
                  </div>
                </div>
                </div>
                )}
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
                  <div className="p-2 rounded-lg bg-neutral-50 border border-neutral-200 space-y-1.5 text-xs">
                    <div className="text-[11px] font-semibold text-red-600">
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
                          className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded bg-white hover:bg-red-50 text-[11px] text-neutral-800 border border-neutral-200 hover:border-red-300 cursor-pointer text-left"
                        >
                          <span className="truncate">{cand.name}</span>
                          <Plus className="w-3 h-3 text-red-600 shrink-0" />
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
                  <div className="p-2.5 rounded-lg bg-neutral-50 border border-neutral-200 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-neutral-900">ギア噛み合い情報</span>
                      {myGearSpec && (
                        <span className="font-mono text-[10px] text-neutral-500">
                          {myGearSpec.teeth}T / r={myGearSpec.pitchRadius.toFixed(1)}mm
                        </span>
                      )}
                    </div>
                    {meshedPartners.length > 0 ? (
                      <div className="space-y-1">
                        {meshedPartners.map((mp) => {
                          const kindLabelMap: Record<string, string> = {
                            parallel: '平行',
                            bevel90: '直交90°',
                            bevel_angled: '角度伝達',
                            worm: 'ウォーム',
                          };
                          return (
                            <div
                              key={mp.partnerId}
                              className="px-2 py-1.5 rounded bg-red-50 border border-red-200 text-[11px] space-y-0.5"
                            >
                              <div className="flex items-start justify-between gap-1.5">
                                <span
                                  className="text-red-950 font-semibold leading-snug break-words flex-1 min-w-0"
                                  title={mp.partnerName}
                                >
                                  {mp.myTeeth}T ↔ {mp.partnerName}
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  <span className="px-1 py-0.5 rounded bg-neutral-900 text-white text-[9px] font-medium">
                                    {kindLabelMap[mp.kind] ?? mp.kind}
                                  </span>
                                  <span className="font-mono text-[10px] text-red-700 font-semibold">
                                    比 {Math.abs(mp.ratio).toFixed(2)}x
                                  </span>
                                </div>
                              </div>
                              <div className="text-[10px] font-mono text-neutral-700">
                                中心距離: {mp.actualCenterDist.toFixed(1)}mm (理想 {mp.idealCenterDist.toFixed(1)}mm)
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[11px] text-neutral-500 leading-relaxed">
                        他ギアと中心距離 r₁ + r₂ で配置・ドラッグすると自動で歯がかみ合います。
                      </p>
                    )}
                  </div>
                );
              })()}

            {/* Universal In-Place Part Replacement (ALL parts) */}
            {(() => {
              const q = swapSearch.trim().toLowerCase();
              const isSearchingSwap = q.length > 0;
              const swapOptions = PARTS_LIST.filter((p) => {
                if (p.id === def.id) return false;
                if (!isSearchingSwap && swapSameCategoryOnly && p.category !== def.category) {
                  return false;
                }
                if (!isSearchingSwap) return true;
                return searchMatchesPart(p, q);
              }).slice(0, 150);

              const effectiveSwapId = swapOptions.some((o) => o.id === swapTargetId)
                ? swapTargetId
                : (swapOptions[0]?.id ?? '');

              return (
                <div className="rounded-lg bg-neutral-50 border border-neutral-200 overflow-hidden text-xs">
                  <button
                    type="button"
                    onClick={() => setSwapOpen((v) => !v)}
                    className="w-full flex items-center justify-between px-2.5 py-2 text-[11px] font-semibold text-neutral-800 hover:bg-neutral-100 cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5">
                      {swapOpen ? (
                        <ChevronDown className="w-3.5 h-3.5 text-neutral-500" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-neutral-500" />
                      )}
                      <span>パーツの置き換え</span>
                    </span>
                    <span className="text-[10px] font-mono text-neutral-500">
                      {swapOptions.length}候補
                    </span>
                  </button>
                  {swapOpen && (
                    <div className="px-2.5 pb-2.5 pt-2 border-t border-neutral-200 space-y-1.5">
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={swapSearch}
                          onChange={(e) => setSwapSearch(e.target.value)}
                          placeholder="名前・番号で検索..."
                          className="flex-1 min-w-0 px-2 py-1 rounded bg-white border border-neutral-300 text-[11px] text-neutral-900"
                        />
                        <div className="inline-flex rounded border border-neutral-300 bg-white overflow-hidden shrink-0">
                          <button
                            type="button"
                            onClick={() => setSwapSameCategoryOnly(true)}
                            className={`px-1.5 py-1 text-[10px] font-medium cursor-pointer ${
                              swapSameCategoryOnly
                                ? 'bg-neutral-900 text-white'
                                : 'text-neutral-600 hover:bg-neutral-100'
                            }`}
                          >
                            同種
                          </button>
                          <button
                            type="button"
                            onClick={() => setSwapSameCategoryOnly(false)}
                            className={`px-1.5 py-1 text-[10px] font-medium cursor-pointer ${
                              !swapSameCategoryOnly
                                ? 'bg-neutral-900 text-white'
                                : 'text-neutral-600 hover:bg-neutral-100'
                            }`}
                          >
                            全て
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <select
                          value={effectiveSwapId}
                          onChange={(e) => setSwapTargetId(e.target.value)}
                          className="flex-1 min-w-0 px-2 py-1 rounded bg-white border border-neutral-300 text-xs text-neutral-900"
                        >
                          {swapOptions.length === 0 ? (
                            <option value="">候補がありません</option>
                          ) : (
                            swapOptions.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.name} ({getShapeDesignId(opt)})
                              </option>
                            ))
                          )}
                        </select>
                        <button
                          type="button"
                          disabled={!effectiveSwapId}
                          onClick={() => replacePartType(selected.instanceId, effectiveSwapId)}
                          className="px-2.5 py-1 rounded bg-neutral-900 hover:bg-red-600 disabled:opacity-40 text-white text-xs font-medium shrink-0 cursor-pointer transition-colors"
                        >
                          置換
                        </button>
                      </div>
                      <p className="text-[10px] text-neutral-500">
                        互換性のある接続は自動維持し、非互換の接続は現在の位置で解除します。
                      </p>
                    </div>
                  )}
                </div>
              );
            })()}
          </>
        )}

        {activeTab === 'joints' && (
          <>
            <button
              type="button"
              onClick={() => openJointToolForPart(selected.instanceId)}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold bg-neutral-900 hover:bg-red-600 text-white cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5" />
                <span>ジョイントを追加</span>
              </span>
              <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/15 text-white">
                J
              </kbd>
            </button>

            {unifiedJoints.length === 0 ? (
              <div className="border border-dashed border-neutral-300 rounded-lg p-4 text-center text-xs text-neutral-500 leading-relaxed">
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
                  const itemAllowedTypes =
                    item.kind === 'tree'
                      ? getAllowedJointTypesForConnectors(treeParentConnDef, treeChildConnDef)
                      : (['rigid'] as JointType[]);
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
                  const itemCanSlide =
                    itemJointType === 'slider' || itemJointType === 'cylindrical';
                  const itemConstraintHint =
                    item.kind === 'tree' && treeParentConnDef && treeChildConnDef
                      ? (() => {
                          const pair = [treeParentConnDef.type, treeChildConnDef.type]
                            .sort()
                            .join('+');
                          if (pair === 'ANTI_STUD+STUD') return 'スタッド結合は剛性のみ（完全固定）';
                          if (pair === 'TIRE_BORE+WHEEL_RIM')
                            return 'ホイール×タイヤは剛性のみ（完全固定）';
                          if (pair === 'SLIDER_CARRIAGE+SLIDER_RAIL')
                            return 'レール×キャリッジはスライダ/剛性のみ';
                          if (itemCrossLocked) return '十字軸×十字穴は回転固定（剛性/スライダ）';
                          return undefined;
                        })()
                      : undefined;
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
                      className="rounded-lg bg-neutral-50 border border-neutral-200 overflow-hidden"
                    >
                      {/* Unified Joint Card Header (no nested <button> inside <button>) */}
                      <div className="flex items-start justify-between gap-1.5 px-2.5 py-2 hover:bg-neutral-100/80 transition-colors">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedJointKey(isExpanded ? null : item.key)
                          }
                          className="flex-1 min-w-0 flex items-start gap-1.5 text-left cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 text-neutral-500 mt-0.5 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-neutral-500 mt-0.5 shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div
                              className="text-xs font-semibold text-neutral-950 leading-snug break-words"
                              title={partnerDef?.name ?? item.partnerId}
                            >
                              {partnerDef?.name ?? item.partnerId}
                            </div>
                            <div className="text-[10px] text-neutral-600 truncate mt-0.5">
                              {myConnLabel} ⇄ {partnerConnLabel}
                            </div>
                          </div>
                        </button>

                        <div className="flex items-center gap-1 shrink-0 pt-0.5">
                          <span className="px-1.5 py-0.5 rounded bg-neutral-900 text-white text-[10px] font-medium">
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
                            className="p-1 rounded text-neutral-500 hover:text-red-600 hover:bg-red-50 cursor-pointer"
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
                            className="p-1 rounded text-neutral-500 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            <Unlink className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Expanded Joint Controls */}
                      {isExpanded && item.kind === 'tree' && (
                        <div className="px-3 pb-3 pt-2.5 border-t border-neutral-200 bg-white space-y-3">
                          <div>
                            <label className="block text-[11px] text-neutral-600 font-medium mb-1">
                              ジョイント種別（両立可）
                            </label>
                            <JointModeSelector
                              compact
                              value={itemJointType}
                              allowedJointTypes={itemAllowedTypes}
                              connA={treeParentConnDef}
                              connB={treeChildConnDef}
                              onChange={(next) =>
                                updateParentConnection(item.ownerId, { jointType: next }, true)
                              }
                            />
                            {itemConstraintHint && (
                              <p className="mt-1 text-[10px] text-neutral-500 font-medium">
                                {itemConstraintHint}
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
                                  accentColor={itemCanRotate ? '#dc2626' : '#a3a3a3'}
                                />
                                <span className="text-neutral-800 font-medium">回転角</span>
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
                                  className="w-16 px-1.5 py-0.5 text-right text-xs font-mono bg-white border border-neutral-300 rounded text-neutral-900"
                                />
                                <span className="text-neutral-500">°</span>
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
                              className="w-full accent-red-600 cursor-pointer"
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
                                  className="py-0.5 text-[10px] font-mono rounded bg-neutral-100 hover:bg-neutral-200 text-neutral-800 border border-neutral-300 cursor-pointer"
                                >
                                  {preset === 0 ? '0°' : `${preset > 0 ? '+' : ''}${preset}`}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Axial Insertion / Slide Offset (always enabled for axles so users can position them freely or snapped) */}
                          {(() => {
                            const ownerPart = parts[item.ownerId];
                            const ownerDef = ownerPart ? PARTS_CATALOG[ownerPart.partTypeId] : undefined;
                            const parentP = parts[item.pc.parentInstanceId];
                            const parentD = parentP ? PARTS_CATALOG[parentP.partTypeId] : undefined;
                            const ownerConnD = ownerDef?.connectors.find((c) => c.id === item.pc.myConnectorId);
                            const parentConnD = parentD?.connectors.find((c) => c.id === item.pc.parentConnectorId);
                            const hasAxle = ownerConnD?.type === 'AXLE' || parentConnD?.type === 'AXLE';
                            const axleD = ownerConnD?.type === 'AXLE' ? ownerDef : parentConnD?.type === 'AXLE' ? parentD : undefined;
                            const slideMax = Math.max(40, Math.round((axleD?.lengthStuds ?? 5) * 8));
                            const halfThick = isHalfThicknessPart(ownerDef) || isHalfThicknessPart(parentD);
                            const axleMode = item.pc.axleSlideMode ?? 'snapped';
                            return (
                              <div className="space-y-1.5">
                                {hasAxle && (
                                  <div className="grid grid-cols-2 gap-1 bg-neutral-100 p-0.5 rounded border border-neutral-200">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateParentConnection(item.ownerId, { axleSlideMode: 'snapped' }, true)
                                      }
                                      className={`py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                                        axleMode === 'snapped'
                                          ? 'bg-neutral-900 text-white'
                                          : 'text-neutral-600 hover:text-neutral-950'
                                      }`}
                                    >
                                      スナップ固定
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateParentConnection(item.ownerId, { axleSlideMode: 'free' }, true)
                                      }
                                      className={`py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                                        axleMode === 'free'
                                          ? 'bg-red-600 text-white'
                                          : 'text-neutral-600 hover:text-neutral-950'
                                      }`}
                                    >
                                      自由位置固定
                                    </button>
                                  </div>
                                )}
                                <SlideOffsetControl
                                  label="軸挿入 / スライド"
                                  valueMm={item.pc.slideOffset}
                                  minMm={-slideMax}
                                  maxMm={slideMax}
                                  defaultStepMm={halfThick ? 2 : 4}
                                  freeMode={hasAxle && axleMode === 'free'}
                                  disabled={!itemCanSlide && !hasAxle}
                                  accentClass="accent-red-600"
                                  onCommitStart={() => pushHistorySnapshot()}
                                  onChange={(mm) =>
                                    updateParentConnection(item.ownerId, { slideOffset: mm })
                                  }
                                  onQuickCommit={(mm) =>
                                    updateParentConnection(item.ownerId, { slideOffset: mm }, true)
                                  }
                                />
                              </div>
                            );
                          })()}

                          {/* Selected Part's Connector ID for this joint */}
                          <div>
                            <label className="block text-xs text-neutral-600 font-medium mb-1">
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
                              className="w-full px-2 py-1 text-xs bg-white border border-neutral-300 rounded text-neutral-900"
                            >
                              {compatibleSelectedConnectors.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.label ?? c.id} ({c.type})
                                </option>
                              ))}
                            </select>
                          </div>

                          {/* Flipped placement action button */}
                          <button
                            type="button"
                            onClick={() =>
                              updateParentConnection(
                                item.ownerId,
                                { flipped: !item.pc.flipped },
                                true,
                              )
                            }
                            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded text-xs font-medium bg-neutral-100 hover:bg-neutral-200 text-neutral-900 border border-neutral-300 cursor-pointer"
                          >
                            <FlipHorizontal2 className="w-3.5 h-3.5 text-neutral-600" />
                            <span>反転位置に配置</span>
                          </button>
                        </div>
                      )}

                      {isExpanded && item.kind === 'loop' && (
                        <div className="px-3 pb-3 pt-2.5 border-t border-neutral-200 bg-white space-y-2.5">
                          <p className="text-[11px] text-neutral-600 leading-relaxed">
                            閉ループを形成する拘束ジョイントです。リンク機構に合わせて自動で追従します。
                          </p>
                          <button
                            type="button"
                            onClick={() => flipMateSolution(item.ownerId, item.constraintIndex)}
                            className="w-full py-1.5 rounded text-xs font-medium bg-neutral-100 hover:bg-neutral-200 text-neutral-900 border border-neutral-300 cursor-pointer"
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
                    ? 'bg-red-50/70 border-red-300'
                    : 'bg-neutral-50 border-neutral-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 min-w-0 text-xs font-bold text-neutral-900">
                    <AngleDial
                      angleDeg={driverAngleDeg}
                      size={22}
                      accentColor={driver.enabled && canDrive ? '#dc2626' : '#737373'}
                    />
                    <span className="truncate">
                      {isSelectedMotor
                        ? 'モーター駆動設定'
                        : isSliderDriver
                          ? 'スライダ駆動ドライバ'
                          : '軸回転ドライバ'}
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
                          ? 'bg-red-600 text-white border-red-600'
                          : 'bg-white text-neutral-600 border-neutral-300 hover:text-neutral-900'
                      }`}
                    >
                      {driver.enabled ? '駆動 ON' : '駆動 OFF'}
                    </button>
                  )}
                </div>

                {isSelectedMotor && def.motorSpec?.label && (
                  <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-neutral-900 text-white text-[10px]">
                    <Cpu className="w-3 h-3 text-red-400" />
                    <span>
                      {def.motorSpec.label} (推奨 {def.motorSpec.defaultRpm} RPM)
                    </span>
                  </div>
                )}

                {(isSelectedMotor || def.mindstormsHub) && (
                  <button
                    type="button"
                    onClick={() => useCadStore.getState().setMotorControlPanelOpen(true)}
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md text-[11px] font-semibold bg-neutral-900 hover:bg-neutral-800 text-white cursor-pointer"
                  >
                    <Cpu className="w-3.5 h-3.5 text-red-400" />
                    <span>モーター操作 / マインドストームプログラムを開く</span>
                  </button>
                )}

                {isSelectedMotor && !canDrive && (
                  <div className="space-y-2 pt-0.5">
                    <p className="text-[11px] text-neutral-600 leading-relaxed">
                      出力軸（十字穴）にアクスルを挿すとモーターから回転駆動できます。
                    </p>
                    <button
                      type="button"
                      onClick={() => attachAxleToMotorOutput(selected.instanceId)}
                      className="w-full flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-semibold bg-red-600 hover:bg-red-700 text-white cursor-pointer"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>出力軸 (4Lアクスル) を自動接続して駆動ON</span>
                    </button>
                  </div>
                )}

                {!isSelectedMotor && !canDrive && (
                  <div className="space-y-2 pt-0.5">
                    <p className="text-[11px] text-neutral-600 leading-relaxed">
                      このパーツ（および同軸の連動パーツ）に回転可能なジョイントがありません。「ジョイント」タブで回転または円柱ジョイントを設定すると駆動できます。
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('joints')}
                      className="w-full py-1.5 rounded text-xs font-medium bg-white hover:bg-neutral-100 text-neutral-900 border border-neutral-300 cursor-pointer"
                    >
                      ジョイントタブを開く
                    </button>
                  </div>
                )}

                {canDrive &&
                  driveTargetPart &&
                  driveTargetPart.instanceId !== selected.instanceId && (
                    <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-white border border-red-200 text-[11px]">
                      <span className="text-neutral-800 truncate">
                        連動軸:{' '}
                        {PARTS_CATALOG[driveTargetPart.partTypeId]?.name ??
                          driveTargetPart.instanceId}
                      </span>
                      <button
                        type="button"
                        onClick={() => selectPart(driveTargetPart.instanceId)}
                        title="連動軸パーツを選択"
                        className="text-red-600 hover:text-red-700 shrink-0 cursor-pointer"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                {canDrive && !driver.enabled && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isSliderDriver) {
                        updatePartDriver(driverTargetInstanceId, {
                          ...driver,
                          enabled: true,
                          rpm: driver.rpm || 30,
                          direction: driver.direction ?? 1,
                        });
                      } else {
                        enableDriverAndPlay(driverTargetInstanceId, def.motorSpec);
                      }
                    }}
                    className="w-full flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-semibold bg-red-600 hover:bg-red-700 text-white cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{isSliderDriver ? 'スライダ駆動をON' : '駆動ONにして回転'}</span>
                  </button>
                )}

                {canDrive && driver.enabled && isSliderDriver && (
                  <div className="space-y-2 pt-0.5">
                    <p className="text-[11px] text-neutral-600 leading-relaxed">
                      スライダの移動速度（mm/s）や動作タイミングは、画面右下の「タイムライン編集」で設定できます。
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        const st = useCadStore.getState();
                        st.setMotionStudyMode('timeline');
                        st.setMotionTimelineExpanded(true);
                      }}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-semibold bg-neutral-900 hover:bg-neutral-800 text-white cursor-pointer"
                    >
                      <Film className="w-3.5 h-3.5 text-red-400" />
                      <span>タイムライン編集を開く</span>
                    </button>
                  </div>
                )}

                {canDrive && driver.enabled && !isSliderDriver && (
                  <>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={togglePlay}
                        className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-semibold border cursor-pointer transition-colors ${
                          isPlaying
                            ? 'bg-neutral-900 hover:bg-neutral-800 text-white border-neutral-900'
                            : 'bg-red-600 hover:bg-red-700 text-white border-red-600'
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
                        className="flex items-center justify-center gap-1 py-1.5 rounded-md text-xs font-medium bg-white hover:bg-neutral-100 text-neutral-800 border border-neutral-300 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>0°リセット</span>
                      </button>
                    </div>

                    <div className="space-y-2 pt-1">
                      <div>
                        <div className="flex items-center justify-between text-[11px] text-neutral-700 mb-1">
                          <span>回転速度 (RPM)</span>
                          <div className="flex items-center gap-1">
                            {[15, 30, 60, 120].map((presetRpm) => (
                              <button
                                key={presetRpm}
                                type="button"
                                onClick={() =>
                                  updatePartDriver(driverTargetInstanceId, { ...driver, rpm: presetRpm })
                                }
                                className={`px-1 py-0.5 rounded text-[10px] font-mono cursor-pointer border ${
                                  Math.round(driver.rpm) === presetRpm
                                    ? 'bg-red-600 text-white border-red-600'
                                    : 'bg-white text-neutral-700 border-neutral-300'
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
                              className="w-11 px-1 py-0.5 text-right text-[11px] font-mono bg-white border border-neutral-300 rounded text-neutral-900"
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
                          className="w-full accent-red-600 cursor-pointer"
                        />
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-neutral-700">
                        <span>回転方向</span>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              updatePartDriver(driverTargetInstanceId, { ...driver, direction: 1 })
                            }
                            className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer border ${
                              driver.direction === 1
                                ? 'bg-neutral-900 text-white border-neutral-900'
                                : 'bg-white text-neutral-600 border-neutral-300'
                            }`}
                          >
                            ↺ 反時計 (+)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updatePartDriver(driverTargetInstanceId, { ...driver, direction: -1 })
                            }
                            className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer border ${
                              driver.direction === -1
                                ? 'bg-neutral-900 text-white border-neutral-900'
                                : 'bg-white text-neutral-600 border-neutral-300'
                            }`}
                          >
                            ↻ 時計 (-)
                          </button>
                        </div>
                      </div>

                      {/* Motion Mode & Angle Limits */}
                      <div className="pt-1.5 border-t border-red-200 space-y-2">
                        <div className="flex items-center justify-between text-[11px] text-neutral-700">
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
                                    ? 'bg-red-600 text-white border-red-600'
                                    : 'bg-white text-neutral-600 border-neutral-300 hover:text-neutral-900'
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
                              <label className="flex items-center justify-between gap-1 text-neutral-700">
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
                                  className="w-14 px-1 py-0.5 text-right text-xs font-mono bg-white border border-neutral-300 rounded text-neutral-900"
                                />
                              </label>
                              <label className="flex items-center justify-between gap-1 text-neutral-700">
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
                                  className="w-14 px-1 py-0.5 text-right text-xs font-mono bg-white border border-neutral-300 rounded text-neutral-900"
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
                                  className="py-0.5 text-[10px] font-mono rounded bg-white hover:bg-neutral-100 text-neutral-800 border border-neutral-300 cursor-pointer"
                                >
                                  {rng.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const st = useCadStore.getState();
                        st.setMotionStudyMode('timeline');
                        st.setMotionTimelineExpanded(true);
                      }}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md text-[11px] font-semibold bg-white hover:bg-red-50 text-neutral-900 border border-neutral-300 hover:border-red-300 cursor-pointer"
                    >
                      <Film className="w-3.5 h-3.5 text-red-600" />
                      <span>タイムライン編集で制御</span>
                    </button>
                  </>
                )}
              </div>

              {/* Drivetrain Speed / Gear Ratio Summary */}
              {driveChain.length > 0 && (
                <div className="p-2.5 rounded-lg bg-neutral-50 border border-neutral-200 space-y-1.5">
                  <div className="text-[11px] font-bold text-neutral-900">
                    動力伝達チェーン ({driveChain.length} パーツ)
                  </div>
                  <div className="space-y-1">
                    {driveChain.map((node) => (
                      <button
                        key={node.instanceId}
                        type="button"
                        onClick={() => selectPart(node.instanceId)}
                        className="w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-white hover:bg-red-50 border border-neutral-200 hover:border-red-300 text-left text-[11px] cursor-pointer"
                      >
                        <span
                          className={`px-1 rounded text-[9px] font-mono font-semibold shrink-0 ${
                            node.kind === 'source'
                              ? 'bg-red-600 text-white'
                              : node.kind === 'coaxial'
                                ? 'bg-neutral-900 text-white'
                                : 'bg-neutral-200 text-neutral-800'
                          }`}
                        >
                          {node.kind === 'source'
                            ? '駆動'
                            : node.kind === 'coaxial'
                              ? '同軸'
                              : `${node.teeth ?? ''}T`}
                        </span>
                        <span
                          className="line-clamp-2 break-words flex-1 font-medium text-neutral-950 leading-snug"
                          title={node.name}
                        >
                          {node.name}
                        </span>
                        <span className="font-mono text-[10px] font-semibold text-neutral-700 shrink-0">
                          {node.ratioFromDriver < 0 ? '逆 ' : ''}
                          {node.rpm} RPM
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Active Drivers & Scene Motors List */}
              <div className="p-2.5 rounded-lg bg-neutral-50 border border-neutral-200 space-y-1.5">
                <div className="text-[11px] font-semibold text-neutral-800">
                  駆動中 ({activeDrivers.length})
                  {sceneMotors.length > 0 ? ` / モーター (${sceneMotors.length})` : ''}
                </div>
                {activeDrivers.length === 0 && sceneMotors.length === 0 ? (
                  <p className="text-[11px] text-neutral-500">現在ONのドライバはありません。</p>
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
                              ? 'bg-red-50 border-red-400 text-red-950'
                              : 'bg-white border-neutral-200 text-neutral-800'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => selectPart(dp.instanceId)}
                            title={dpDef?.name ?? dp.instanceId}
                            className="line-clamp-2 break-words flex-1 text-left cursor-pointer hover:underline font-medium text-neutral-950 leading-snug"
                          >
                            {dpDef?.name ?? dp.instanceId}
                          </button>
                          <span className="font-mono text-[10px] font-semibold text-red-600 shrink-0">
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
                            className="px-1.5 py-0.5 rounded text-[9px] bg-neutral-900 hover:bg-red-600 text-white cursor-pointer"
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
                          className="flex items-center justify-between gap-1.5 px-2 py-1 rounded text-[11px] border bg-white border-neutral-200 text-neutral-800"
                        >
                          <button
                            type="button"
                            onClick={() => selectPart(mp.instanceId)}
                            title={mpDef?.name ?? mp.instanceId}
                            className="line-clamp-2 break-words flex-1 text-left cursor-pointer hover:underline font-medium text-neutral-950 leading-snug"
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
                            className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-red-600 hover:bg-red-700 text-white cursor-pointer shrink-0"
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
