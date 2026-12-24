import {
  createConnectorFromStuds,
  ensurePartJointOriginMatrices,
} from '../catalog/partFactory';
import type {
  ConnectorDef,
  CustomGridCell,
  PartCategory,
  PartDefinition,
} from '../types/cad';

export interface GridPartInput {
  id: string;
  name: string;
  category: PartCategory;
  designId?: string;
  elementId?: string;
  subcategory?: string;
  thin?: boolean;
  cells: CustomGridCell[];
}

function axisToDirAndUp(axis: 'Z' | 'Y' | 'X' = 'Z'): {
  direction: [number, number, number];
  up: [number, number, number];
} {
  if (axis === 'X') return { direction: [1, 0, 0], up: [0, 1, 0] };
  if (axis === 'Y') return { direction: [0, 1, 0], up: [0, 0, 1] };
  return { direction: [0, 0, 1], up: [0, 1, 0] };
}

export function buildPartDefinitionFromGrid(input: GridPartInput): PartDefinition {
  const validCells = input.cells.filter(
    (c) => Number.isFinite(c.x) && Number.isFinite(c.y),
  );
  if (validCells.length === 0) {
    return ensurePartJointOriginMatrices({
      id: input.id.trim(),
      name: input.name.trim() || input.id.trim(),
      category: input.category,
      lengthStuds: 1,
      ...(input.designId?.trim() ? { designId: input.designId.trim() } : {}),
      ...(input.elementId?.trim() ? { elementId: input.elementId.trim() } : {}),
      subcategory: input.subcategory ?? 'カスタムパーツ',
      connectors: [],
      geometrySpec: {
        kind: 'custom_grid',
        thin: Boolean(input.thin),
        gridCells: [],
      },
    });
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of validCells) {
    minX = Math.min(minX, c.x);
    maxX = Math.max(maxX, c.x);
    minY = Math.min(minY, c.y);
    maxY = Math.max(maxY, c.y);
  }
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const centeredCells: CustomGridCell[] = validCells.map((c) => ({
    x: c.x - midX,
    y: c.y - midY,
    kind: c.kind,
    axis: c.kind === 'SOLID' ? undefined : (c.axis ?? 'Z'),
  }));

  const connectors: ConnectorDef[] = [];
  let holeIdx = 0;
  for (const cell of centeredCells) {
    if (cell.kind === 'SOLID') continue;
    const axis = cell.axis ?? 'Z';
    const { direction, up } = axisToDirAndUp(axis);
    connectors.push(
      createConnectorFromStuds({
        id: `hole_${holeIdx++}`,
        label:
          cell.kind === 'AXLE_HOLE'
            ? `アクスル穴 ${holeIdx} (${axis})`
            : `ピン穴 ${holeIdx} (${axis})`,
        type: cell.kind,
        posStuds: [cell.x, cell.y, 0],
        direction,
        up,
      }),
    );
  }

  const spanX = maxX - minX + 1;
  const spanY = maxY - minY + 1;

  return ensurePartJointOriginMatrices({
    id: input.id.trim(),
    name: input.name.trim() || input.id.trim(),
    category: input.category,
    lengthStuds: Math.max(1, Math.round(Math.max(spanX, spanY))),
    ...(input.designId?.trim() ? { designId: input.designId.trim() } : {}),
    ...(input.elementId?.trim() ? { elementId: input.elementId.trim() } : {}),
    subcategory: input.subcategory ?? 'カスタムパーツ',
    connectors,
    geometrySpec: {
      kind: 'custom_grid',
      thin: Boolean(input.thin),
      gridCells: centeredCells,
    },
  });
}

function normalizeCustomEntry(raw: unknown): PartDefinition | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  if (!id) return null;

  // Support grid-based JSON directly
  if (Array.isArray(obj.cells)) {
    return buildPartDefinitionFromGrid({
      id,
      name: typeof obj.name === 'string' ? obj.name : id,
      category: (typeof obj.category === 'string' ? obj.category : 'beam') as PartCategory,
      designId: typeof obj.designId === 'string' ? obj.designId : undefined,
      elementId: typeof obj.elementId === 'string' ? obj.elementId : undefined,
      subcategory: typeof obj.subcategory === 'string' ? obj.subcategory : 'カスタムパーツ',
      thin: Boolean(obj.thin),
      cells: obj.cells as CustomGridCell[],
    });
  }

  // Standard PartDefinition JSON
  if (Array.isArray(obj.connectors)) {
    return ensurePartJointOriginMatrices({
      ...(obj as unknown as PartDefinition),
      id,
      name: typeof obj.name === 'string' ? obj.name : id,
      category: (typeof obj.category === 'string' ? obj.category : 'beam') as PartCategory,
      lengthStuds: typeof obj.lengthStuds === 'number' ? obj.lengthStuds : 1,
      connectors: obj.connectors as ConnectorDef[],
    });
  }

  return null;
}

const customJsonModules = import.meta.glob('./custom/*.json', { eager: true });

export function loadCustomParts(): PartDefinition[] {
  const result: PartDefinition[] = [];
  for (const mod of Object.values(customJsonModules)) {
    const raw =
      mod && typeof mod === 'object' && 'default' in mod
        ? (mod as { default: unknown }).default
        : mod;
    const normalized = normalizeCustomEntry(raw);
    if (normalized) result.push(normalized);
  }
  return result;
}
