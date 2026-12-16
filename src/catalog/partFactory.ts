import * as THREE from 'three';
import type {
  ConnectorDef,
  ConnectorType,
  PartDefinition,
} from '../types/cad';

export const STUD_PITCH = 8.0;
const EPS = 1e-6;

function unitVec(x: number, y: number, z: number): [number, number, number] {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

/**
 * Builds a right-handed 4x4 local JointOrigin matrix from stud-unit coordinates,
 * Z insertion direction, and reference Up vector.
 */
export function createJointOriginMatrix(
  posStuds: [number, number, number],
  direction: [number, number, number],
  up: [number, number, number] = [0, 1, 0],
): THREE.Matrix4 {
  const zAxis = new THREE.Vector3(direction[0], direction[1], direction[2]);
  if (zAxis.lengthSq() < EPS * EPS) {
    zAxis.set(0, 0, 1);
  } else {
    zAxis.normalize();
  }

  const upHint = new THREE.Vector3(up[0], up[1], up[2]);
  const xAxis = new THREE.Vector3().crossVectors(upHint, zAxis);
  if (xAxis.lengthSq() < EPS * EPS) {
    const altUp = Math.abs(zAxis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    xAxis.crossVectors(altUp, zAxis);
  }
  xAxis.normalize();

  const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();

  const mat = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  mat.setPosition(
    posStuds[0] * STUD_PITCH,
    posStuds[1] * STUD_PITCH,
    posStuds[2] * STUD_PITCH,
  );
  return mat;
}

export interface CreateConnectorFromStudsOptions {
  id: string;
  label?: string;
  type: ConnectorType;
  posStuds: [number, number, number];
  /** Optional raw millimeter offset added to stud coordinates (e.g., brick top studs at +4.8mm) */
  offsetMm?: [number, number, number];
  direction?: [number, number, number];
  up?: [number, number, number];
  lengthStuds?: number;
  lengthMm?: number;
  gearParams?: ConnectorDef['gearParams'];
}

/**
 * Creates a ConnectorDef from stud-unit dimensions with a precomputed column-major localMatrix.
 */
export function createConnectorFromStuds(opts: CreateConnectorFromStudsOptions): ConnectorDef {
  const dir = unitVec(...(opts.direction ?? [0, 0, 1]));
  const up = unitVec(...(opts.up ?? [0, 1, 0]));
  const off = opts.offsetMm ?? [0, 0, 0];

  const mat = createJointOriginMatrix(
    [
      opts.posStuds[0] + off[0] / STUD_PITCH,
      opts.posStuds[1] + off[1] / STUD_PITCH,
      opts.posStuds[2] + off[2] / STUD_PITCH,
    ],
    dir,
    up,
  );

  const e = mat.elements;
  return {
    id: opts.id,
    label: opts.label,
    type: opts.type,
    localPosition: [e[12], e[13], e[14]],
    localDirection: dir,
    localUp: up,
    localMatrix: Array.from(e),
    length:
      opts.lengthMm !== undefined
        ? opts.lengthMm
        : opts.lengthStuds !== undefined
          ? opts.lengthStuds * STUD_PITCH
          : undefined,
    gearParams: opts.gearParams,
  };
}

/**
 * Ensures every connector on an existing PartDefinition carries a valid 16-element localMatrix.
 */
export function ensurePartJointOriginMatrices(def: PartDefinition): PartDefinition {
  const connectors = def.connectors.map((c) => {
    if (c.localMatrix && c.localMatrix.length === 16) return c;
    const mat = createJointOriginMatrix(
      [
        c.localPosition[0] / STUD_PITCH,
        c.localPosition[1] / STUD_PITCH,
        c.localPosition[2] / STUD_PITCH,
      ],
      c.localDirection,
      c.localUp ?? [0, 1, 0],
    );
    return {
      ...c,
      localMatrix: Array.from(mat.elements),
    };
  });
  return { ...def, connectors };
}

export type ParametricPartSpec =
  | {
      kind: 'straight_beam';
      lengthStuds: number;
      thin?: boolean;
      id?: string;
      name?: string;
    }
  | {
      kind: 'bent_beam';
      id: string;
      name: string;
      armAStuds: number;
      armBStuds: number;
      angleDeg: number;
      thin?: boolean;
    }
  | {
      kind: 'open_frame';
      id: string;
      name: string;
      cols: number;
      rows: number;
    }
  | {
      kind: 'holed_brick';
      lengthStuds: number;
      id?: string;
      name?: string;
    }
  | {
      kind: 'pin';
      id: string;
      name: string;
      lengthStuds: number;
      variant?: 'standard' | 'half' | 'axle_pin' | 'towball' | 'long_bush';
      hasStop?: boolean;
      friction?: boolean;
    }
  | {
      kind: 'bush';
      id: string;
      name: string;
      lengthStuds: number;
      outerDiameterStuds?: number;
      holeType?: 'AXLE_HOLE' | 'PIN_HOLE';
      isSpacer?: boolean;
    }
  | {
      kind: 'axle';
      lengthStuds: number;
      hasStop?: boolean;
      id?: string;
      name?: string;
    }
  | {
      kind: 'gear';
      teeth: number;
      bevel?: boolean;
      clutch?: boolean;
      id?: string;
      name?: string;
    };

/**
 * Generates a PartDefinition (with geometrySpec and stud-unit JointOrigin Matrix4s)
 * from a compact parametric specification.
 */
export function createPartFromSpec(spec: ParametricPartSpec): PartDefinition {
  switch (spec.kind) {
    case 'straight_beam': {
      const thin = Boolean(spec.thin);
      const halfSpan = (spec.lengthStuds - 1) / 2;
      const connectors: ConnectorDef[] = [];
      for (let i = 0; i < spec.lengthStuds; i++) {
        connectors.push(
          createConnectorFromStuds({
            id: `hole_${i}`,
            label: `穴 #${i + 1}`,
            type: 'PIN_HOLE',
            posStuds: [i - halfSpan, 0, 0],
          }),
        );
      }
      return {
        id: spec.id ?? (thin ? `beam_${spec.lengthStuds}L_thin` : `beam_${spec.lengthStuds}L`),
        name: spec.name ?? (thin ? `薄型ビーム ${spec.lengthStuds}L` : `ビーム ${spec.lengthStuds}L`),
        category: 'beam',
        lengthStuds: spec.lengthStuds,
        connectors,
        geometrySpec: { kind: 'straight_beam', thin },
      };
    }

    case 'bent_beam': {
      const connectors: ConnectorDef[] = [];
      const rad = (spec.angleDeg * Math.PI) / 180;
      let idx = 0;

      if (Math.abs(spec.angleDeg - 90) < 0.01) {
        for (let i = 0; i < spec.armAStuds; i++) {
          connectors.push(
            createConnectorFromStuds({
              id: `hole_${idx++}`,
              label: i === 0 ? 'コーナー穴 #1' : `横穴 #${idx}`,
              type: 'PIN_HOLE',
              posStuds: [i, 0, 0],
            }),
          );
        }
        for (let j = 1; j < spec.armBStuds; j++) {
          connectors.push(
            createConnectorFromStuds({
              id: `hole_${idx++}`,
              label: `縦穴 #${idx}`,
              type: 'PIN_HOLE',
              posStuds: [0, j, 0],
            }),
          );
        }
      } else {
        for (let i = spec.armAStuds - 1; i >= 0; i--) {
          connectors.push(
            createConnectorFromStuds({
              id: `hole_${idx++}`,
              label: i === 0 ? 'ベント中央穴' : `左腕穴 #${idx}`,
              type: 'PIN_HOLE',
              posStuds: [-i, 0, 0],
            }),
          );
        }
        const dirX = Math.cos(rad);
        const dirY = Math.sin(rad);
        for (let j = 1; j < spec.armBStuds; j++) {
          connectors.push(
            createConnectorFromStuds({
              id: `hole_${idx++}`,
              label: `右腕穴 #${idx}`,
              type: 'PIN_HOLE',
              posStuds: [j * dirX, j * dirY, 0],
            }),
          );
        }
      }

      return {
        id: spec.id,
        name: spec.name,
        category: 'beam',
        lengthStuds: spec.armAStuds + spec.armBStuds - 1,
        connectors,
        geometrySpec: {
          kind: 'bent_beam',
          armAStuds: spec.armAStuds,
          armBStuds: spec.armBStuds,
          angleDeg: spec.angleDeg,
          thin: Boolean(spec.thin),
        },
      };
    }

    case 'open_frame': {
      const connectors: ConnectorDef[] = [];
      const halfX = (spec.cols - 1) / 2;
      const halfY = (spec.rows - 1) / 2;
      let idx = 0;

      for (let r = 0; r < spec.rows; r++) {
        for (let c = 0; c < spec.cols; c++) {
          const isEdge = r === 0 || r === spec.rows - 1 || c === 0 || c === spec.cols - 1;
          if (!isEdge) continue;
          connectors.push(
            createConnectorFromStuds({
              id: `hole_${idx++}`,
              label: `枠穴 (${c + 1},${r + 1})`,
              type: 'PIN_HOLE',
              posStuds: [c - halfX, r - halfY, 0],
            }),
          );
        }
      }

      return {
        id: spec.id,
        name: spec.name,
        category: 'frame',
        lengthStuds: Math.max(spec.cols, spec.rows),
        connectors,
        geometrySpec: { kind: 'open_frame', cols: spec.cols, rows: spec.rows },
      };
    }

    case 'holed_brick': {
      const connectors: ConnectorDef[] = [];
      const halfSpan = (spec.lengthStuds - 1) / 2;
      const holeCount = Math.max(1, spec.lengthStuds - 1);
      const holeOffset = (holeCount - 1) / 2;

      for (let i = 0; i < holeCount; i++) {
        connectors.push(
          createConnectorFromStuds({
            id: `hole_${i}`,
            label: `側面穴 #${i + 1}`,
            type: 'PIN_HOLE',
            posStuds: [i - holeOffset, 0, 0],
          }),
        );
      }
      for (let s = 0; s < spec.lengthStuds; s++) {
        connectors.push(
          createConnectorFromStuds({
            id: `stud_${s}`,
            label: `ポッチ #${s + 1}`,
            type: 'STUD',
            posStuds: [s - halfSpan, 0, 0],
            offsetMm: [0, 4.8, 0],
            direction: [0, 1, 0],
            up: [0, 0, 1],
          }),
        );
      }

      return {
        id: spec.id ?? (spec.lengthStuds === 2 ? 'brick_1x2_hole' : `brick_1x${spec.lengthStuds}_holes`),
        name: spec.name ?? `穴あきブロック 1×${spec.lengthStuds}`,
        category: 'frame',
        lengthStuds: spec.lengthStuds,
        connectors,
        geometrySpec: { kind: 'holed_brick' },
      };
    }

    case 'pin': {
      const variant = spec.variant ?? 'standard';
      if (variant === 'half') {
        return {
          id: spec.id,
          name: spec.name,
          category: 'pin',
          lengthStuds: spec.lengthStuds,
          connectors: [
            createConnectorFromStuds({
              id: 'pin_a',
              label: 'ピン側',
              type: 'PIN',
              posStuds: [0, 0, -0.25],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: 'stud_b',
              label: 'ポッチ側',
              type: 'STUD',
              posStuds: [0, 0, 0.375],
            }),
          ],
          geometrySpec: { kind: 'pin_half', variant },
        };
      }
      if (variant === 'axle_pin') {
        return {
          id: spec.id,
          name: spec.name,
          category: 'pin',
          lengthStuds: spec.lengthStuds,
          connectors: [
            createConnectorFromStuds({
              id: 'pin_a',
              label: 'ピン側 (-4mm)',
              type: 'PIN',
              posStuds: [0, 0, -0.5],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: 'axle_b',
              label: 'アクスル側 (+4mm)',
              type: 'AXLE',
              posStuds: [0, 0, 0.5],
              lengthStuds: 1,
            }),
          ],
          geometrySpec: { kind: 'pin_with_axle', variant },
        };
      }
      if (variant === 'towball') {
        return {
          id: spec.id,
          name: spec.name,
          category: 'pin',
          lengthStuds: spec.lengthStuds,
          connectors: [
            createConnectorFromStuds({
              id: 'pin_a',
              label: 'ピン側 (-4mm)',
              type: 'PIN',
              posStuds: [0, 0, -0.5],
            }),
            createConnectorFromStuds({
              id: 'ball_b',
              label: 'ボール先端 (+5mm)',
              type: 'PIN',
              posStuds: [0, 0, 0.625],
            }),
          ],
          geometrySpec: { kind: 'pin_towball', variant },
        };
      }

      // standard / long_bush pins parameterized by lengthStuds
      const connectors: ConnectorDef[] = [];
      if (spec.lengthStuds >= 3) {
        connectors.push(
          createConnectorFromStuds({
            id: 'pin_a',
            label: 'ピン側 A (-8mm)',
            type: 'PIN',
            posStuds: [0, 0, -1],
            lengthStuds: 1,
          }),
          createConnectorFromStuds({
            id: 'pin_mid',
            label: 'ピン中央 (0mm)',
            type: 'PIN',
            posStuds: [0, 0, 0],
            lengthStuds: 1,
          }),
          createConnectorFromStuds({
            id: 'pin_b',
            label: 'ピン側 B (+8mm)',
            type: 'PIN',
            posStuds: [0, 0, 1],
            lengthStuds: 1,
          }),
        );
      } else {
        connectors.push(
          createConnectorFromStuds({
            id: 'pin_a',
            label: 'ピン側 A',
            type: 'PIN',
            posStuds: [0, 0, -0.5],
            lengthStuds: 1,
          }),
          createConnectorFromStuds({
            id: 'pin_b',
            label: 'ピン側 B',
            type: 'PIN',
            posStuds: [0, 0, 0.5],
            lengthStuds: 1,
          }),
        );
      }

      return {
        id: spec.id,
        name: spec.name,
        category: 'pin',
        lengthStuds: spec.lengthStuds,
        connectors,
        geometrySpec: {
          kind: 'pin_standard',
          hasStop: Boolean(spec.hasStop),
          variant,
        },
      };
    }

    case 'bush': {
      const holeType = spec.holeType ?? 'AXLE_HOLE';
      const isSpacer = Boolean(spec.isSpacer);
      const thin = spec.lengthStuds <= 0.6;
      const connectors: ConnectorDef[] = [
        createConnectorFromStuds({
          id: 'center',
          label: isSpacer ? '中心ピン穴' : '中心アクスル穴',
          type: holeType,
          posStuds: [0, 0, 0],
        }),
      ];
      if (isSpacer && spec.lengthStuds >= 2) {
        const half = (spec.lengthStuds - 1) / 2;
        connectors.push(
          createConnectorFromStuds({
            id: 'hole_a',
            label: 'スペーサー端 A',
            type: holeType,
            posStuds: [0, 0, -half],
          }),
          createConnectorFromStuds({
            id: 'hole_b',
            label: 'スペーサー端 B',
            type: holeType,
            posStuds: [0, 0, half],
          }),
        );
      }

      return {
        id: spec.id,
        name: spec.name,
        category: 'pin',
        lengthStuds: spec.lengthStuds,
        connectors,
        geometrySpec: {
          kind: 'bush',
          thin,
          holeType,
          isSpacer,
          outerDiameterStuds: spec.outerDiameterStuds,
        },
      };
    }

    case 'axle': {
      const connectors: ConnectorDef[] = [];
      const halfSpan = (spec.lengthStuds - 1) / 2;
      for (let i = 0; i < spec.lengthStuds; i++) {
        connectors.push(
          createConnectorFromStuds({
            id: `axle_${i}`,
            label: `軸ポイント #${i + 1}`,
            type: 'AXLE',
            posStuds: [0, 0, i - halfSpan],
            lengthStuds: spec.lengthStuds,
          }),
        );
      }
      return {
        id: spec.id ?? (spec.hasStop ? `axle_${spec.lengthStuds}L_stop` : `axle_${spec.lengthStuds}L`),
        name:
          spec.name ??
          (spec.hasStop
            ? `ストップ付アクスル ${spec.lengthStuds}L`
            : `アクスル ${spec.lengthStuds}L`),
        category: 'axle',
        lengthStuds: spec.lengthStuds,
        connectors,
        geometrySpec: { kind: 'axle', hasStop: Boolean(spec.hasStop) },
      };
    }

    case 'gear': {
      const pitchRadius = spec.teeth / 2;
      if (spec.bevel) {
        return {
          id: spec.id ?? `bevel_${spec.teeth}T`,
          name: spec.name ?? `かさ歯車 ${spec.teeth}T`,
          category: 'gear',
          lengthStuds: Math.max(1, Math.round(spec.teeth / 8)),
          connectors: [
            createConnectorFromStuds({
              id: 'center',
              label: '中心アクスル穴',
              type: 'AXLE_HOLE',
              posStuds: [0, 0, 0],
            }),
            createConnectorFromStuds({
              id: 'teeth',
              label: `かさ歯車 (${spec.teeth}T)`,
              type: 'GEAR',
              posStuds: [0, 0, 0],
              gearParams: { teeth: spec.teeth, pitchRadius, module: 1.0 },
            }),
          ],
          geometrySpec: { kind: 'bevel_gear', teeth: spec.teeth },
        };
      }

      const clutch = Boolean(spec.clutch);
      const connectors: ConnectorDef[] = [
        createConnectorFromStuds({
          id: 'center',
          label: clutch ? 'クラッチ丸穴' : '中心アクスル穴',
          type: clutch ? 'PIN_HOLE' : 'AXLE_HOLE',
          posStuds: [0, 0, 0],
        }),
        createConnectorFromStuds({
          id: 'teeth',
          label: `歯車 (${spec.teeth}T)`,
          type: 'GEAR',
          posStuds: [0, 0, 0],
          gearParams: { teeth: spec.teeth, pitchRadius, module: 1.0 },
        }),
      ];

      if (spec.teeth >= 24) {
        const radialOffsets: [number, number, string][] = [
          [1, 0, '右穴 (r=8mm)'],
          [0, 1, '上穴 (r=8mm)'],
          [-1, 0, '左穴 (r=8mm)'],
          [0, -1, '下穴 (r=8mm)'],
        ];
        radialOffsets.forEach(([sx, sy, label], idx) => {
          connectors.push(
            createConnectorFromStuds({
              id: `radial_${idx}`,
              label,
              type: 'PIN_HOLE',
              posStuds: [sx, sy, 0],
            }),
          );
        });
      }

      return {
        id: spec.id ?? (clutch ? `gear_clutch_${spec.teeth}T` : `gear_${spec.teeth}T`),
        name: spec.name ?? (clutch ? `クラッチギア ${spec.teeth}T` : `ギア ${spec.teeth}T`),
        category: 'gear',
        lengthStuds: Math.max(1, Math.round(spec.teeth / 8)),
        connectors,
        geometrySpec: { kind: 'spur_gear', teeth: spec.teeth },
      };
    }
  }
}

/**
 * Batch-creates PartDefinitions from an array of stud-unit parametric specifications.
 */
export function createPartsFromSpecs(specs: ParametricPartSpec[]): PartDefinition[] {
  return specs.map(createPartFromSpec);
}
