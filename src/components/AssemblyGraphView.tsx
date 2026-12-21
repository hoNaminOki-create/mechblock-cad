import { useMemo } from 'react';
import { Anchor, Play } from 'lucide-react';
import { PARTS_CATALOG } from '../catalog/partsCatalog';
import { findMeshedGearPartners } from '../engine/gearMesh';
import { sanitizeJointTypeForConnectors } from '../engine/kinematicsSolver';
import { useCadStore } from '../store/useCadStore';
import type { JointType, PlacedPart } from '../types/cad';

interface GraphNodeLayout {
  part: PlacedPart;
  level: number;
  lane: number;
  x: number;
  y: number;
}

const NODE_W = 104;
const NODE_H = 34;
const COL_GAP = 32;
const ROW_GAP = 14;
const PAD_X = 12;
const PAD_Y = 12;

const EDGE_COLOR: Record<JointType, string> = {
  rigid: '#52525b',
  revolute: '#dc2626',
  slider: '#d97706',
  cylindrical: '#059669',
};

export function AssemblyGraphView() {
  const parts = useCadStore((s) => s.parts);
  const computedAssembly = useCadStore((s) => s.computedAssembly);
  const selectedInstanceId = useCadStore((s) => s.selectedInstanceId);
  const selectedInstanceIds = useCadStore((s) => s.selectedInstanceIds);
  const selectPart = useCadStore((s) => s.selectPart);
  const togglePartSelection = useCadStore((s) => s.togglePartSelection);
  const editExistingJoint = useCadStore((s) => s.editExistingJoint);
  const startMovingPart = useCadStore((s) => s.startMovingPart);

  const { nodes, nodeMap, primaryEdges, secondaryEdges, gearEdges, svgWidth, svgHeight } =
    useMemo(() => {
      const partList = Object.values(parts);
      if (partList.length === 0) {
        return {
          nodes: [] as GraphNodeLayout[],
          nodeMap: new Map<string, GraphNodeLayout>(),
          primaryEdges: [] as {
            key: string;
            from: string;
            to: string;
            jointType: JointType;
          }[],
          secondaryEdges: [] as {
            key: string;
            from: string;
            to: string;
          }[],
          gearEdges: [] as {
            key: string;
            from: string;
            to: string;
          }[],
          svgWidth: 260,
          svgHeight: 160,
        };
      }

      const childrenMap = new Map<string, PlacedPart[]>();
      const roots: PlacedPart[] = [];
      for (const p of partList) {
        const pid = p.parentConnection?.parentInstanceId;
        if (pid && parts[pid]) {
          const list = childrenMap.get(pid) ?? [];
          list.push(p);
          childrenMap.set(pid, list);
        } else {
          roots.push(p);
        }
      }

      roots.sort((a, b) => Number(Boolean(b.grounded)) - Number(Boolean(a.grounded)));

      const levels = new Map<string, number>();
      const queue: { id: string; level: number }[] = roots.map((r) => ({
        id: r.instanceId,
        level: 0,
      }));
      const orderedIds: string[] = [];

      while (queue.length > 0) {
        const cur = queue.shift()!;
        if (levels.has(cur.id)) continue;
        levels.set(cur.id, cur.level);
        orderedIds.push(cur.id);
        const kids = childrenMap.get(cur.id) ?? [];
        for (const kid of kids) {
          if (!levels.has(kid.instanceId)) {
            queue.push({ id: kid.instanceId, level: cur.level + 1 });
          }
        }
      }

      // Fallback for disconnected cycles
      for (const p of partList) {
        if (!levels.has(p.instanceId)) {
          levels.set(p.instanceId, 0);
          orderedIds.push(p.instanceId);
        }
      }

      const lanesByLevel = new Map<number, string[]>();
      for (const id of orderedIds) {
        const lvl = levels.get(id) ?? 0;
        const arr = lanesByLevel.get(lvl) ?? [];
        arr.push(id);
        lanesByLevel.set(lvl, arr);
      }

      let maxLevel = 0;
      let maxLaneCount = 1;
      const layouts: GraphNodeLayout[] = [];
      const map = new Map<string, GraphNodeLayout>();

      for (const [lvl, ids] of lanesByLevel.entries()) {
        maxLevel = Math.max(maxLevel, lvl);
        maxLaneCount = Math.max(maxLaneCount, ids.length);
        ids.forEach((id, lane) => {
          const part = parts[id];
          const x = PAD_X + lvl * (NODE_W + COL_GAP);
          const y = PAD_Y + lane * (NODE_H + ROW_GAP);
          const item: GraphNodeLayout = { part, level: lvl, lane, x, y };
          layouts.push(item);
          map.set(id, item);
        });
      }

      const pEdges: {
        key: string;
        from: string;
        to: string;
        jointType: JointType;
      }[] = [];
      const sEdges: { key: string; from: string; to: string }[] = [];
      const gEdges: { key: string; from: string; to: string }[] = [];
      const seenGearPairs = new Set<string>();

      for (const p of partList) {
        const myDef = PARTS_CATALOG[p.partTypeId];
        if (p.parentConnection && map.has(p.parentConnection.parentInstanceId)) {
          const parentPart = parts[p.parentConnection.parentInstanceId];
          const parentDef = parentPart ? PARTS_CATALOG[parentPart.partTypeId] : undefined;
          const parentConnDef = parentDef?.connectors.find(
            (c) => c.id === p.parentConnection!.parentConnectorId,
          );
          const childConnDef = myDef?.connectors.find(
            (c) => c.id === p.parentConnection!.myConnectorId,
          );
          pEdges.push({
            key: `p_${p.parentConnection.parentInstanceId}_${p.instanceId}`,
            from: p.parentConnection.parentInstanceId,
            to: p.instanceId,
            jointType: sanitizeJointTypeForConnectors(
              p.parentConnection.jointType ?? 'revolute',
              parentConnDef?.type,
              childConnDef?.type,
              parentConnDef,
              childConnDef,
            ),
          });
        }
        p.secondaryConstraints.forEach((sc, idx) => {
          if (map.has(sc.targetInstanceId)) {
            sEdges.push({
              key: `s_${p.instanceId}_${sc.targetInstanceId}_${idx}`,
              from: p.instanceId,
              to: sc.targetInstanceId,
            });
          }
        });
        if (myDef?.category === 'gear') {
          const partners = findMeshedGearPartners(
            p.instanceId,
            parts,
            PARTS_CATALOG,
            computedAssembly.solvedScene,
          );
          for (const mp of partners) {
            if (!map.has(mp.partnerId)) continue;
            const pairKey = [p.instanceId, mp.partnerId].sort().join('|');
            if (seenGearPairs.has(pairKey)) continue;
            seenGearPairs.add(pairKey);
            gEdges.push({
              key: `g_${pairKey}`,
              from: p.instanceId,
              to: mp.partnerId,
            });
          }
        }
      }

      return {
        nodes: layouts,
        nodeMap: map,
        primaryEdges: pEdges,
        secondaryEdges: sEdges,
        gearEdges: gEdges,
        svgWidth: Math.max(260, PAD_X * 2 + (maxLevel + 1) * NODE_W + maxLevel * COL_GAP),
        svgHeight: Math.max(150, PAD_Y * 2 + maxLaneCount * NODE_H + (maxLaneCount - 1) * ROW_GAP),
      };
    }, [parts, computedAssembly.solvedScene]);

  if (nodes.length === 0) {
    return (
      <div className="h-full flex items-center justify-center text-[11px] text-neutral-500 p-3 text-center">
        パーツがありません。左上のカタログから配置してください。
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-2 py-1 border-b border-neutral-200 bg-white text-[9px] text-neutral-600 shrink-0">
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-0.5 bg-red-600 inline-block" /> 回転
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-0.5 bg-neutral-600 inline-block" /> 固定
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-0.5 border-t border-dashed border-neutral-900 inline-block" /> 閉ループ
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-0.5 border-t border-dashed border-blue-600 inline-block" /> ギア噛合
        </span>
      </div>

      <div className="flex-1 overflow-auto relative bg-neutral-50">
        <svg
          width={svgWidth}
          height={svgHeight}
          className="block"
        >
          {/* Primary edges */}
          {primaryEdges.map((edge) => {
            const src = nodeMap.get(edge.from);
            const dst = nodeMap.get(edge.to);
            if (!src || !dst) return null;
            const x1 = src.x + NODE_W;
            const y1 = src.y + NODE_H / 2;
            const x2 = dst.x;
            const y2 = dst.y + NODE_H / 2;
            const dx = Math.max(14, (x2 - x1) * 0.5);
            const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
            return (
              <path
                key={edge.key}
                d={d}
                fill="none"
                stroke={EDGE_COLOR[edge.jointType]}
                strokeWidth={1.6}
                strokeOpacity={0.8}
              />
            );
          })}

          {/* Secondary closed-loop edges */}
          {secondaryEdges.map((edge) => {
            const src = nodeMap.get(edge.from);
            const dst = nodeMap.get(edge.to);
            if (!src || !dst) return null;
            const x1 = src.x + NODE_W / 2;
            const y1 = src.y + NODE_H / 2;
            const x2 = dst.x + NODE_W / 2;
            const y2 = dst.y + NODE_H / 2;
            const midX = (x1 + x2) * 0.5;
            const arcOffset = Math.max(18, Math.abs(x1 - x2) * 0.25 + 14);
            const midY = Math.min(y1, y2) - arcOffset;
            const d = `M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`;
            return (
              <path
                key={edge.key}
                d={d}
                fill="none"
                stroke="#171717"
                strokeWidth={1.6}
                strokeDasharray="4 3"
                strokeOpacity={0.85}
              />
            );
          })}

          {/* Gear meshing edges */}
          {gearEdges.map((edge) => {
            const src = nodeMap.get(edge.from);
            const dst = nodeMap.get(edge.to);
            if (!src || !dst) return null;
            const x1 = src.x + NODE_W / 2;
            const y1 = src.y + NODE_H / 2;
            const x2 = dst.x + NODE_W / 2;
            const y2 = dst.y + NODE_H / 2;
            const midX = (x1 + x2) * 0.5;
            const arcOffset = Math.max(16, Math.abs(x1 - x2) * 0.2 + 12);
            const midY = Math.max(y1, y2) + arcOffset;
            const d = `M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`;
            return (
              <path
                key={edge.key}
                d={d}
                fill="none"
                stroke="#2563eb"
                strokeWidth={1.6}
                strokeDasharray="3 2"
                strokeOpacity={0.9}
              />
            );
          })}
        </svg>

        {/* Nodes layered over SVG */}
        {nodes.map(({ part, x, y }) => {
          const def = PARTS_CATALOG[part.partTypeId];
          const isSelected =
            selectedInstanceId === part.instanceId ||
            selectedInstanceIds.includes(part.instanceId);
          return (
            <button
              key={part.instanceId}
              type="button"
              onClick={(e) => {
                if (e.shiftKey) {
                  togglePartSelection(part.instanceId);
                } else {
                  selectPart(part.instanceId);
                }
              }}
              onDoubleClick={() =>
                part.parentConnection
                  ? editExistingJoint(part.instanceId)
                  : startMovingPart(part.instanceId, 'click')
              }
              title={`${def?.name ?? part.partTypeId}${def?.elementId ? ` #${def.elementId}` : def?.designId ? ` #${def.designId}` : ''} — クリック選択 / Shift複数選択 / ダブルクリック編集`}
              style={{
                left: x,
                top: y,
                width: NODE_W,
                height: NODE_H,
              }}
              className={`absolute flex items-center gap-1.5 px-1.5 rounded-md border text-left transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-red-50 border-red-600 text-neutral-950 shadow-xs'
                  : 'bg-white border-neutral-300 text-neutral-900 hover:border-neutral-900'
              }`}
            >
              <span
                className="w-2.5 h-2.5 rounded-xs border border-black/30 shrink-0"
                style={{ backgroundColor: part.color }}
              />
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-medium truncate leading-tight">
                  {def?.name ?? part.partTypeId}
                </div>
                {(def?.elementId || def?.designId) && (
                  <div className="text-[8px] text-neutral-500 truncate leading-tight font-mono">
                    #{def.elementId ?? def.designId}
                  </div>
                )}
              </div>
              {part.grounded && (
                <Anchor className="w-2.5 h-2.5 text-neutral-900 shrink-0" />
              )}
              {part.driver?.enabled && (
                <Play className="w-2.5 h-2.5 text-red-600 shrink-0" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
