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

export function pinHole(
  id: string,
  label: string,
  pos: [number, number, number],
  dir: [number, number, number] = [0, 0, 1],
  up: [number, number, number] = [0, 1, 0],
): ConnectorDef {
  return {
    id,
    label,
    type: 'PIN_HOLE',
    localPosition: pos,
    localDirection: unitVec(...dir),
    localUp: unitVec(...up),
  };
}

export function axleHole(
  id: string,
  label: string,
  pos: [number, number, number],
  dir: [number, number, number] = [0, 0, 1],
  up: [number, number, number] = [0, 1, 0],
): ConnectorDef {
  return {
    id,
    label,
    type: 'AXLE_HOLE',
    localPosition: pos,
    localDirection: unitVec(...dir),
    localUp: unitVec(...up),
  };
}

export function motorOutputAxleHole(
  id: string,
  label: string,
  pos: [number, number, number],
  dir: [number, number, number] = [0, 0, 1],
  up: [number, number, number] = [0, 1, 0],
): ConnectorDef {
  return {
    id,
    label,
    type: 'AXLE_HOLE',
    localPosition: pos,
    localDirection: unitVec(...dir),
    localUp: unitVec(...up),
    motorOutput: true,
  };
}

export function pinMale(
  id: string,
  label: string,
  pos: [number, number, number],
  dir: [number, number, number] = [0, 0, 1],
  up: [number, number, number] = [0, 1, 0],
  length = STUD_PITCH,
): ConnectorDef {
  return {
    id,
    label,
    type: 'PIN',
    localPosition: pos,
    localDirection: unitVec(...dir),
    localUp: unitVec(...up),
    length,
  };
}

export function axleMale(
  id: string,
  label: string,
  pos: [number, number, number],
  dir: [number, number, number] = [0, 0, 1],
  up: [number, number, number] = [0, 1, 0],
  length = STUD_PITCH,
): ConnectorDef {
  return {
    id,
    label,
    type: 'AXLE',
    localPosition: pos,
    localDirection: unitVec(...dir),
    localUp: unitVec(...up),
    length,
  };
}

export function studConn(
  id: string,
  label: string,
  pos: [number, number, number],
  dir: [number, number, number] = [0, 1, 0],
  up: [number, number, number] = [0, 0, 1],
): ConnectorDef {
  return {
    id,
    label,
    type: 'STUD',
    localPosition: pos,
    localDirection: unitVec(...dir),
    localUp: unitVec(...up),
  };
}

export function antiStudConn(
  id: string,
  label: string,
  pos: [number, number, number],
  dir: [number, number, number] = [0, -1, 0],
  up: [number, number, number] = [0, 0, 1],
): ConnectorDef {
  return {
    id,
    label,
    type: 'ANTI_STUD',
    localPosition: pos,
    localDirection: unitVec(...dir),
    localUp: unitVec(...up),
  };
}

export function wheelRimConn(
  id = 'rim',
  label = 'タイヤ装着リム',
  pos: [number, number, number] = [0, 0, 0],
): ConnectorDef {
  return {
    id,
    label,
    type: 'WHEEL_RIM',
    localPosition: pos,
    localDirection: [0, 0, 1],
    localUp: [0, 1, 0],
  };
}

export function tireBoreConn(
  id = 'bore',
  label = 'ホイール装着穴',
  pos: [number, number, number] = [0, 0, 0],
): ConnectorDef {
  return {
    id,
    label,
    type: 'TIRE_BORE',
    localPosition: pos,
    localDirection: [0, 0, 1],
    localUp: [0, 1, 0],
  };
}

export function gearTeethConn(
  teeth: number,
  pitchRadius = teeth / 2,
  label = `歯車 (${teeth}T)`,
): ConnectorDef {
  return {
    id: 'teeth',
    label,
    type: 'GEAR',
    localPosition: [0, 0, 0],
    localDirection: [0, 0, 1],
    localUp: [0, 1, 0],
    gearParams: { teeth, pitchRadius, module: 1.0 },
  };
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

export type ParametricPartSpec = (
  | {
      kind: 'straight_beam';
      lengthStuds: number;
      thin?: boolean;
      axleHoleIndices?: number[];
      flipFlop?: boolean;
      id?: string;
      name?: string;
      catalogNumber?: number;
      subcategory?: string;
    }
  | {
      kind: 'bent_beam';
      id: string;
      name: string;
      armAStuds: number;
      armBStuds: number;
      angleDeg: number;
      thin?: boolean;
      axleHoleIndices?: number[];
      catalogNumber?: number;
      subcategory?: string;
    }
  | {
      kind: 'open_frame';
      id: string;
      name: string;
      cols: number;
      rows: number;
      sideHoles?: boolean;
      frameVariant?: string;
      catalogNumber?: number;
      subcategory?: string;
    }
  | {
      kind: 'holed_brick';
      lengthStuds: number;
      widthStuds?: number;
      holeLayout?:
        | 'between'
        | 'on_studs'
        | 'center_axle'
        | 'side_pin'
        | 'double_side_pin'
        | 'vertical_axle'
        | 'ball'
        | 'socket'
        | 'turntable_base'
        | 'open_frame';
      id?: string;
      name?: string;
      catalogNumber?: number;
      subcategory?: string;
    }
  | {
      kind: 'holed_plate';
      widthStuds: number;
      lengthStuds: number;
      axleEndHoles?: boolean;
      id?: string;
      name?: string;
      catalogNumber?: number;
      subcategory?: string;
    }
  | {
      kind: 'pin';
      id: string;
      name: string;
      lengthStuds: number;
      variant?:
        | 'standard'
        | 'half'
        | 'axle_pin'
        | 'axle_pin_3L_1a'
        | 'axle_pin_3L_2a'
        | 'pin_bar_holder'
        | 'towball'
        | 'towball_axle'
        | 'long_bush'
        | 'three_quarter'
        | 'bar_3L'
        | 'clip'
        | 'double_plate'
        | 'double_3L_hole'
        | 'double_axle_32138'
        | 'double_axle_65098'
        | 'center_pin_hole'
        | 'axle_mid_hole'
        | 'rubber_axle'
        | 'pin_1_5L';
      hasStop?: boolean;
      friction?: boolean;
      catalogNumber?: number;
      subcategory?: string;
    }
  | {
      kind: 'bush';
      id: string;
      name: string;
      lengthStuds: number;
      outerDiameterStuds?: number;
      holeType?: 'AXLE_HOLE' | 'PIN_HOLE';
      isSpacer?: boolean;
      toothed?: boolean;
      rubber?: boolean;
      pinHole?: boolean;
      catalogNumber?: number;
      subcategory?: string;
    }
  | {
      kind: 'axle';
      lengthStuds: number;
      hasStop?: boolean;
      hasStudEnd?: boolean;
      centerStop?: boolean;
      flex?: boolean;
      grooved?: boolean;
      id?: string;
      name?: string;
      catalogNumber?: number;
      subcategory?: string;
    }
  | {
      kind: 'gear';
      teeth: number;
      bevel?: boolean;
      doubleBevel?: boolean;
      crown?: boolean;
      clutch?: boolean;
      roundHole?: boolean;
      whiteClutch?: boolean;
      id?: string;
      name?: string;
      catalogNumber?: number;
      subcategory?: string;
    }
) & { designId?: string; elementId?: string; elementIdsByColor?: Record<string, string> };

/**
 * Generates a PartDefinition (with geometrySpec and stud-unit JointOrigin Matrix4s)
 * from a compact parametric specification.
 */
export function createPartFromSpec(spec: ParametricPartSpec): PartDefinition {
  const meta: Pick<PartDefinition, 'catalogNumber' | 'subcategory' | 'designId' | 'elementId'> = {
    ...(spec.catalogNumber !== undefined ? { catalogNumber: spec.catalogNumber } : {}),
    ...(spec.subcategory !== undefined ? { subcategory: spec.subcategory } : {}),
    ...(spec.designId !== undefined ? { designId: spec.designId } : {}),
    ...(spec.elementId !== undefined ? { elementId: spec.elementId } : {}),
    ...(spec.elementIdsByColor !== undefined ? { elementIdsByColor: spec.elementIdsByColor } : {}),
  };

  switch (spec.kind) {
    case 'straight_beam': {
      const thin = Boolean(spec.thin);
      const flipFlop = Boolean(spec.flipFlop);
      const axleSet = new Set(spec.axleHoleIndices ?? []);
      const halfSpan = (spec.lengthStuds - 1) / 2;
      const connectors: ConnectorDef[] = [];
      for (let i = 0; i < spec.lengthStuds; i++) {
        const isAxle = axleSet.has(i);
        const dir: [number, number, number] =
          flipFlop && i % 2 === 1 ? [0, 1, 0] : [0, 0, 1];
        const up: [number, number, number] =
          flipFlop && i % 2 === 1 ? [0, 0, 1] : [0, 1, 0];
        connectors.push(
          createConnectorFromStuds({
            id: `hole_${i}`,
            label: isAxle ? `アクスル穴 #${i + 1}` : `穴 #${i + 1}`,
            type: isAxle ? 'AXLE_HOLE' : 'PIN_HOLE',
            posStuds: [i - halfSpan, 0, 0],
            direction: dir,
            up,
          }),
        );
      }
      return {
        ...meta,
        id:
          spec.id ??
          (flipFlop
            ? `beam_flipflop_${spec.lengthStuds}L`
            : thin
              ? `beam_${spec.lengthStuds}L_thin`
              : `beam_${spec.lengthStuds}L`),
        name:
          spec.name ??
          (flipFlop
            ? `フリップフロップビーム ${spec.lengthStuds}L`
            : thin
              ? `薄型ビーム ${spec.lengthStuds}L`
              : `ビーム ${spec.lengthStuds}L`),
        category: 'beam',
        lengthStuds: spec.lengthStuds,
        connectors,
        geometrySpec: {
          kind: flipFlop ? 'flipflop_beam' : 'straight_beam',
          thin,
          flipFlop,
          axleHoleIndices: spec.axleHoleIndices,
        },
      };
    }

    case 'bent_beam': {
      const connectors: ConnectorDef[] = [];
      const axleSet = new Set(spec.axleHoleIndices ?? []);
      const rad = (spec.angleDeg * Math.PI) / 180;
      let idx = 0;

      if (Math.abs(spec.angleDeg - 90) < 0.01) {
        for (let i = 0; i < spec.armAStuds; i++) {
          const holeIdx = idx++;
          const isAxle = axleSet.has(holeIdx);
          connectors.push(
            createConnectorFromStuds({
              id: `hole_${holeIdx}`,
              label: isAxle
                ? `アクスル穴 #${holeIdx + 1}`
                : i === 0
                  ? 'コーナー穴 #1'
                  : `横穴 #${holeIdx + 1}`,
              type: isAxle ? 'AXLE_HOLE' : 'PIN_HOLE',
              posStuds: [i, 0, 0],
            }),
          );
        }
        for (let j = 1; j < spec.armBStuds; j++) {
          const holeIdx = idx++;
          const isAxle = axleSet.has(holeIdx);
          connectors.push(
            createConnectorFromStuds({
              id: `hole_${holeIdx}`,
              label: isAxle ? `アクスル穴 #${holeIdx + 1}` : `縦穴 #${holeIdx + 1}`,
              type: isAxle ? 'AXLE_HOLE' : 'PIN_HOLE',
              posStuds: [0, j, 0],
            }),
          );
        }
      } else {
        for (let i = spec.armAStuds - 1; i >= 0; i--) {
          const holeIdx = idx++;
          const isAxle = axleSet.has(holeIdx);
          connectors.push(
            createConnectorFromStuds({
              id: `hole_${holeIdx}`,
              label: isAxle
                ? `アクスル穴 #${holeIdx + 1}`
                : i === 0
                  ? 'ベント中央穴'
                  : `左腕穴 #${holeIdx + 1}`,
              type: isAxle ? 'AXLE_HOLE' : 'PIN_HOLE',
              posStuds: [-i, 0, 0],
            }),
          );
        }
        const dirX = Math.cos(rad);
        const dirY = Math.sin(rad);
        for (let j = 1; j < spec.armBStuds; j++) {
          const holeIdx = idx++;
          const isAxle = axleSet.has(holeIdx);
          connectors.push(
            createConnectorFromStuds({
              id: `hole_${holeIdx}`,
              label: isAxle ? `アクスル穴 #${holeIdx + 1}` : `右腕穴 #${holeIdx + 1}`,
              type: isAxle ? 'AXLE_HOLE' : 'PIN_HOLE',
              posStuds: [j * dirX, j * dirY, 0],
            }),
          );
        }
      }

      return {
        ...meta,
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
          axleHoleIndices: spec.axleHoleIndices,
        },
      };
    }

    case 'open_frame': {
      // Rule: Always verify hole axes and layouts against official LEGO instructions & LDraw .dat files.
      const connectors: ConnectorDef[] = [];
      const halfX = (spec.cols - 1) / 2;
      const halfY = (spec.rows - 1) / 2;
      let idx = 0;

      if (spec.frameVariant === '5x7_64179') {
        // Authentic LEGO 64179 (64179.dat):
        // - Top/bottom 7L rails: even cols (0,2,4,6) -> Z, odd cols (1,3,5) -> Y (sideways)
        // - Left/right 5L short rails (r=1,2,3): all 3 -> X (sideways)
        // Total: 20 pin holes
        for (const r of [0, spec.rows - 1]) {
          for (let c = 0; c < spec.cols; c++) {
            const isY = c % 2 === 1;
            connectors.push(
              createConnectorFromStuds({
                id: `hole_${idx++}`,
                label: isY ? `枠横穴 (${c + 1},${r + 1})` : `枠穴 (${c + 1},${r + 1})`,
                type: 'PIN_HOLE',
                posStuds: [c - halfX, r - halfY, 0],
                ...(isY ? { direction: [0, 1, 0], up: [0, 0, 1] } : {}),
              }),
            );
          }
        }
        for (const c of [0, spec.cols - 1]) {
          for (let r = 1; r < spec.rows - 1; r++) {
            connectors.push(
              createConnectorFromStuds({
                id: `hole_${idx++}`,
                label: `側面直交穴 (${c + 1},${r + 1})`,
                type: 'PIN_HOLE',
                posStuds: [c - halfX, r - halfY, 0],
                direction: [1, 0, 0],
                up: [0, 1, 0],
              }),
            );
          }
        }
      } else if (spec.frameVariant === '5x11_64178') {
        // Authentic LEGO 64178 H-frame (64178.dat):
        // - Top/bottom 11L rails: outer 2L ears (c<=1 || c>=9) -> Y; inner (2..8) alternate Z (2,4,6,8) & Y (3,5,7)
        // - Two internal crossbars at x = +-3 (r=1,2,3): all 3 -> X
        // Total: 28 pin holes
        for (const r of [0, spec.rows - 1]) {
          for (let c = 0; c < spec.cols; c++) {
            const isOuterEar = c <= 1 || c >= spec.cols - 2;
            const isY = isOuterEar || c % 2 === 1;
            connectors.push(
              createConnectorFromStuds({
                id: `hole_${idx++}`,
                label: isY ? `枠横穴 (${c + 1},${r + 1})` : `枠穴 (${c + 1},${r + 1})`,
                type: 'PIN_HOLE',
                posStuds: [c - halfX, r - halfY, 0],
                ...(isY ? { direction: [0, 1, 0], up: [0, 0, 1] } : {}),
              }),
            );
          }
        }
        for (const cx of [-3, 3]) {
          for (let r = 1; r < spec.rows - 1; r++) {
            connectors.push(
              createConnectorFromStuds({
                id: `hole_${idx++}`,
                label: `クロスバー直交穴 (${cx},${r - halfY})`,
                type: 'PIN_HOLE',
                posStuds: [cx, r - halfY, 0],
                direction: [1, 0, 0],
                up: [0, 1, 0],
              }),
            );
          }
        }
      } else if (
        spec.frameVariant === '7x11_39794' ||
        spec.id === 'frame_7x11' ||
        spec.id === 'frame_11x15'
      ) {
        // Authentic LEGO 39794 (7x11) & 39790 (11x15): alternating Z/Y on top/bottom rails & Z/X on left/right rails
        for (const r of [0, spec.rows - 1]) {
          for (let c = 0; c < spec.cols; c++) {
            const isY = c % 2 === 1;
            connectors.push(
              createConnectorFromStuds({
                id: `hole_${idx++}`,
                label: isY ? `枠横穴 (${c + 1},${r + 1})` : `枠穴 (${c + 1},${r + 1})`,
                type: 'PIN_HOLE',
                posStuds: [c - halfX, r - halfY, 0],
                ...(isY ? { direction: [0, 1, 0], up: [0, 0, 1] } : {}),
              }),
            );
          }
        }
        for (const c of [0, spec.cols - 1]) {
          for (let r = 1; r < spec.rows - 1; r++) {
            const isX = r % 2 === 1;
            connectors.push(
              createConnectorFromStuds({
                id: `hole_${idx++}`,
                label: isX ? `側面横穴 (${c + 1},${r + 1})` : `側面穴 (${c + 1},${r + 1})`,
                type: 'PIN_HOLE',
                posStuds: [c - halfX, r - halfY, 0],
                ...(isX ? { direction: [1, 0, 0], up: [0, 1, 0] } : {}),
              }),
            );
          }
        }
      } else if (spec.frameVariant === '7x15_79766') {
        // Authentic LEGO 79766 (79766.dat):
        // - Corners (c=0,14, r=0,6): Z AXLE_HOLE
        // - Top/bottom rails: c=1,6,8,13 -> Z PIN_HOLE; c=2,7,12 -> Y PIN_HOLE; solid girder spans c=3..5, 9..11
        // - Left/right short rails (r=1..5): odd r (1,3,5) -> X PIN_HOLE; even r (2,4) -> Z PIN_HOLE
        const zPinCols = new Set([1, 6, 8, spec.cols - 2]);
        const yPinCols = new Set([2, 7, spec.cols - 3]);
        for (const r of [0, spec.rows - 1]) {
          for (let c = 0; c < spec.cols; c++) {
            if (c === 0 || c === spec.cols - 1) {
              connectors.push(
                createConnectorFromStuds({
                  id: `hole_${idx++}`,
                  label: `コーナー十字穴 (${c + 1},${r + 1})`,
                  type: 'AXLE_HOLE',
                  posStuds: [c - halfX, r - halfY, 0],
                }),
              );
            } else if (zPinCols.has(c)) {
              connectors.push(
                createConnectorFromStuds({
                  id: `hole_${idx++}`,
                  label: `枠穴 (${c + 1},${r + 1})`,
                  type: 'PIN_HOLE',
                  posStuds: [c - halfX, r - halfY, 0],
                }),
              );
            } else if (yPinCols.has(c)) {
              connectors.push(
                createConnectorFromStuds({
                  id: `hole_${idx++}`,
                  label: `枠横穴 (${c + 1},${r + 1})`,
                  type: 'PIN_HOLE',
                  posStuds: [c - halfX, r - halfY, 0],
                  direction: [0, 1, 0],
                  up: [0, 0, 1],
                }),
              );
            }
          }
        }
        for (const c of [0, spec.cols - 1]) {
          for (let r = 1; r < spec.rows - 1; r++) {
            const isX = r % 2 === 1;
            connectors.push(
              createConnectorFromStuds({
                id: `hole_${idx++}`,
                label: isX ? `側面横穴 (${c + 1},${r + 1})` : `側面穴 (${c + 1},${r + 1})`,
                type: 'PIN_HOLE',
                posStuds: [c - halfX, r - halfY, 0],
                ...(isX ? { direction: [1, 0, 0], up: [0, 1, 0] } : {}),
              }),
            );
          }
        }
      } else if (spec.id === 'frame_3x13' || spec.frameVariant === '3x19_67491') {
        // Authentic LEGO 4526 (3x13) & 67491 (3x19, 67491.dat):
        // - Top/bottom rails: alternating Z (even c) & Y (odd c)
        // - Short ends (r=1, c=0,cols-1): X (sideways)
        // - Internal crossbars (x=0 for 3x13, x=+-3 for 3x19, y=0): Z
        for (const r of [0, spec.rows - 1]) {
          for (let c = 0; c < spec.cols; c++) {
            const isY = c % 2 === 1;
            connectors.push(
              createConnectorFromStuds({
                id: `hole_${idx++}`,
                label: isY ? `枠横穴 (${c + 1},${r + 1})` : `枠穴 (${c + 1},${r + 1})`,
                type: 'PIN_HOLE',
                posStuds: [c - halfX, r - halfY, 0],
                ...(isY ? { direction: [0, 1, 0], up: [0, 0, 1] } : {}),
              }),
            );
          }
        }
        for (const c of [0, spec.cols - 1]) {
          for (let r = 1; r < spec.rows - 1; r++) {
            connectors.push(
              createConnectorFromStuds({
                id: `hole_${idx++}`,
                label: `端横穴 (${c + 1},${r + 1})`,
                type: 'PIN_HOLE',
                posStuds: [c - halfX, r - halfY, 0],
                direction: [1, 0, 0],
                up: [0, 1, 0],
              }),
            );
          }
        }
        const crossbarXs = spec.frameVariant === '3x19_67491' ? [-3, 3] : [0];
        for (const cx of crossbarXs) {
          connectors.push(
            createConnectorFromStuds({
              id: `hole_${idx++}`,
              label: `クロスバー穴 (${cx},0)`,
              type: 'PIN_HOLE',
              posStuds: [cx, 0, 0],
            }),
          );
        }
      } else {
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
      }

      return {
        ...meta,
        id: spec.id,
        name: spec.name,
        category: 'frame',
        lengthStuds: Math.max(spec.cols, spec.rows),
        connectors,
        geometrySpec: {
          kind: 'open_frame',
          cols: spec.cols,
          rows: spec.rows,
          ...(spec.frameVariant ? { frameVariant: spec.frameVariant } : {}),
        },
      };
    }

    case 'holed_brick': {
      const widthStuds = spec.widthStuds ?? 1;
      const holeLayout = spec.holeLayout ?? 'between';
      const connectors: ConnectorDef[] = [];
      const halfX = (spec.lengthStuds - 1) / 2;
      const halfZ = (widthStuds - 1) / 2;

      if (holeLayout === 'open_frame') {
        const holeCount = Math.max(1, spec.lengthStuds - 1);
        const holeOffset = (holeCount - 1) / 2;
        let holeIdx = 0;
        for (const zSide of [-widthStuds / 2, widthStuds / 2]) {
          for (let i = 0; i < holeCount; i++) {
            connectors.push(
              createConnectorFromStuds({
                id: `hole_${holeIdx++}`,
                label: `長辺穴 #${holeIdx}`,
                type: 'PIN_HOLE',
                posStuds: [i - holeOffset, 0, zSide],
              }),
            );
          }
        }
        const endHoleCount = Math.max(1, widthStuds - 1);
        const endHoleOffset = (endHoleCount - 1) / 2;
        for (const xSide of [-spec.lengthStuds / 2, spec.lengthStuds / 2]) {
          for (let j = 0; j < endHoleCount; j++) {
            connectors.push(
              createConnectorFromStuds({
                id: `hole_${holeIdx++}`,
                label: `短辺穴 #${holeIdx}`,
                type: 'PIN_HOLE',
                posStuds: [xSide, 0, j - endHoleOffset],
                direction: [1, 0, 0],
                up: [0, 1, 0],
              }),
            );
          }
        }
        let studIdx = 0;
        for (let r = 0; r < widthStuds; r++) {
          for (let c = 0; c < spec.lengthStuds; c++) {
            const isEdge =
              r === 0 || r === widthStuds - 1 || c === 0 || c === spec.lengthStuds - 1;
            if (!isEdge) continue;
            const sx = c - halfX;
            const sz = r - halfZ;
            connectors.push(
              createConnectorFromStuds({
                id: `stud_${studIdx}`,
                label: `ポッチ (${c + 1},${r + 1})`,
                type: 'STUD',
                posStuds: [sx, 0, sz],
                offsetMm: [0, 4.8, 0],
                direction: [0, 1, 0],
                up: [0, 0, 1],
              }),
              createConnectorFromStuds({
                id: `antistud_${studIdx}`,
                label: `裏面 (${c + 1},${r + 1})`,
                type: 'ANTI_STUD',
                posStuds: [sx, 0, sz],
                offsetMm: [0, -4.8, 0],
                direction: [0, -1, 0],
                up: [0, 0, 1],
              }),
            );
            studIdx++;
          }
        }
      } else {
        if (holeLayout === 'center_axle') {
          connectors.push(
            createConnectorFromStuds({
              id: 'hole_0',
              label: '側面アクスル穴',
              type: 'AXLE_HOLE',
              posStuds: [0, 0, 0],
            }),
          );
        } else if (holeLayout === 'vertical_axle') {
          connectors.push(
            createConnectorFromStuds({
              id: 'hole_0',
              label: '垂直アクスル穴',
              type: 'AXLE_HOLE',
              posStuds: [0, 0, 0],
              direction: [0, 1, 0],
              up: [0, 0, 1],
            }),
          );
        } else if (holeLayout === 'side_pin') {
          connectors.push(
            createConnectorFromStuds({
              id: 'pin_0',
              label: '側面固定ピン',
              type: 'PIN',
              posStuds: [0, 0, 0.5],
              lengthStuds: 1,
            }),
          );
        } else if (holeLayout === 'double_side_pin') {
          connectors.push(
            createConnectorFromStuds({
              id: 'pin_0',
              label: '前面固定ピン',
              type: 'PIN',
              posStuds: [0, 0, 0.5],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: 'pin_1',
              label: '背面固定ピン',
              type: 'PIN',
              posStuds: [0, 0, -0.5],
              direction: [0, 0, -1],
              lengthStuds: 1,
            }),
          );
        } else if (holeLayout === 'ball') {
          connectors.push(
            createConnectorFromStuds({
              id: 'ball_0',
              label: 'ボールジョイント',
              type: 'PIN',
              posStuds: [0, 0, 1.1],
              lengthStuds: 1,
            }),
          );
        } else if (holeLayout === 'socket') {
          connectors.push(
            createConnectorFromStuds({
              id: 'socket_0',
              label: 'ボールソケット',
              type: 'PIN_HOLE',
              posStuds: [0, 0, 1.0],
            }),
          );
        } else if (holeLayout === 'turntable_base') {
          connectors.push(
            createConnectorFromStuds({
              id: 'center_hole',
              label: 'ターンテーブル軸穴',
              type: 'PIN_HOLE',
              posStuds: [0, 0, 0],
              direction: [0, 1, 0],
              up: [0, 0, 1],
            }),
          );
        } else if (holeLayout === 'on_studs') {
          for (let i = 0; i < spec.lengthStuds; i++) {
            connectors.push(
              createConnectorFromStuds({
                id: `hole_${i}`,
                label: `側面穴 #${i + 1}`,
                type: 'PIN_HOLE',
                posStuds: [i - halfX, 0, 0],
              }),
            );
          }
        } else {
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
        }

        let studIdx = 0;
        for (let r = 0; r < widthStuds; r++) {
          for (let c = 0; c < spec.lengthStuds; c++) {
            const sx = c - halfX;
            const sz = r - halfZ;
            connectors.push(
              createConnectorFromStuds({
                id: `stud_${studIdx}`,
                label: `ポッチ #${studIdx + 1}`,
                type: 'STUD',
                posStuds: [sx, 0, sz],
                offsetMm: [0, 4.8, 0],
                direction: [0, 1, 0],
                up: [0, 0, 1],
              }),
              createConnectorFromStuds({
                id: `antistud_${studIdx}`,
                label: `裏面 #${studIdx + 1}`,
                type: 'ANTI_STUD',
                posStuds: [sx, 0, sz],
                offsetMm: [0, -4.8, 0],
                direction: [0, -1, 0],
                up: [0, 0, 1],
              }),
            );
            studIdx++;
          }
        }
      }

      return {
        ...meta,
        id:
          spec.id ??
          (spec.lengthStuds <= 2 && widthStuds === 1
            ? `brick_1x${spec.lengthStuds}_hole`
            : `brick_${widthStuds}x${spec.lengthStuds}_holes`),
        name:
          spec.name ??
          `穴あきブロック ${widthStuds}×${spec.lengthStuds}`,
        category: 'brick',
        lengthStuds: spec.lengthStuds,
        connectors,
        geometrySpec: {
          kind: holeLayout === 'open_frame' ? 'open_brick' : 'holed_brick',
          widthStuds,
          holeLayout,
        },
      };
    }

    case 'holed_plate': {
      const connectors: ConnectorDef[] = [];
      const halfX = (spec.lengthStuds - 1) / 2;
      const halfZ = (spec.widthStuds - 1) / 2;

      if (spec.axleEndHoles) {
        for (let i = 0; i < spec.lengthStuds; i++) {
          const isEnd = i === 0 || i === spec.lengthStuds - 1;
          const x = i - halfX;
          if (isEnd) {
            connectors.push(
              createConnectorFromStuds({
                id: `hole_${i}`,
                label: `端アクスル穴 #${i === 0 ? 1 : 2}`,
                type: 'AXLE_HOLE',
                posStuds: [x, 0, 0],
                direction: [0, 1, 0],
                up: [0, 0, 1],
              }),
            );
          } else {
            connectors.push(
              createConnectorFromStuds({
                id: `stud_${i}`,
                label: `ポッチ #${i}`,
                type: 'STUD',
                posStuds: [x, 0, 0],
                offsetMm: [0, 1.6, 0],
                direction: [0, 1, 0],
                up: [0, 0, 1],
              }),
              createConnectorFromStuds({
                id: `antistud_${i}`,
                label: `裏面 #${i}`,
                type: 'ANTI_STUD',
                posStuds: [x, 0, 0],
                offsetMm: [0, -1.6, 0],
                direction: [0, -1, 0],
                up: [0, 0, 1],
              }),
            );
          }
        }
      } else {
        const holeCount = Math.max(1, spec.lengthStuds - 1);
        const holeOffset = (holeCount - 1) / 2;
        for (let i = 0; i < holeCount; i++) {
          connectors.push(
            createConnectorFromStuds({
              id: `hole_${i}`,
              label: `上面穴 #${i + 1}`,
              type: 'PIN_HOLE',
              posStuds: [i - holeOffset, 0, 0],
              direction: [0, 1, 0],
              up: [0, 0, 1],
            }),
          );
        }
        let studIdx = 0;
        for (let r = 0; r < spec.widthStuds; r++) {
          for (let c = 0; c < spec.lengthStuds; c++) {
            const sx = c - halfX;
            const sz = r - halfZ;
            connectors.push(
              createConnectorFromStuds({
                id: `stud_${studIdx}`,
                label: `ポッチ #${studIdx + 1}`,
                type: 'STUD',
                posStuds: [sx, 0, sz],
                offsetMm: [0, 1.6, 0],
                direction: [0, 1, 0],
                up: [0, 0, 1],
              }),
              createConnectorFromStuds({
                id: `antistud_${studIdx}`,
                label: `裏面 #${studIdx + 1}`,
                type: 'ANTI_STUD',
                posStuds: [sx, 0, sz],
                offsetMm: [0, -1.6, 0],
                direction: [0, -1, 0],
                up: [0, 0, 1],
              }),
            );
            studIdx++;
          }
        }
      }

      return {
        ...meta,
        id: spec.id ?? `plate_${spec.widthStuds}x${spec.lengthStuds}_holes`,
        name: spec.name ?? `穴あきプレート ${spec.widthStuds}×${spec.lengthStuds}`,
        category: 'brick',
        lengthStuds: spec.lengthStuds,
        connectors,
        geometrySpec: {
          kind: 'holed_plate',
          widthStuds: spec.widthStuds,
          holeLayout: spec.axleEndHoles ? 'axle_ends' : 'center_holes',
        },
      };
    }

    case 'pin': {
      const variant = spec.variant ?? 'standard';
      const pinMeta = {
        ...meta,
        ...(spec.friction !== undefined ? { friction: spec.friction } : {}),
      };
      if (variant === 'half' || variant === 'three_quarter' || variant === 'pin_1_5L') {
        const isThreeQuarter = variant === 'three_quarter';
        const isPin15 = variant === 'pin_1_5L';
        const isExtendedPin = isThreeQuarter || isPin15;
        return {
          ...pinMeta,
          id: spec.id,
          name: spec.name,
          category: 'pin',
          lengthStuds: spec.lengthStuds,
          connectors: [
            createConnectorFromStuds({
              id: 'pin_a',
              label: isExtendedPin ? 'ピン側 (1L)' : 'ピン側 (1L・ビーム用)',
              type: 'PIN',
              posStuds: [0, 0, -0.5],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: isExtendedPin ? 'pin_b' : 'stud_b',
              label: isThreeQuarter ? '3/4先端 (0.5L)' : isPin15 ? 'ハーフピン側 (0.5L)' : 'ポッチ側 (プレート用)',
              type: isExtendedPin ? 'PIN' : 'STUD',
              posStuds: [0, 0, isExtendedPin ? 0.25 : 0.5 / 8],
              direction: [0, 0, 1],
              up: [0, 1, 0],
              lengthStuds: isExtendedPin ? 0.5 : undefined,
            }),
          ],
          geometrySpec: { kind: 'pin_half', variant },
        };
      }
      if (variant === 'axle_pin' || variant === 'rubber_axle') {
        return {
          ...pinMeta,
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
      if (variant === 'axle_mid_hole') {
        return {
          ...pinMeta,
          id: spec.id,
          name: spec.name,
          category: 'pin',
          lengthStuds: spec.lengthStuds,
          connectors: [
            createConnectorFromStuds({
              id: 'axle_a',
              label: 'アクスル側 (-4mm)',
              type: 'AXLE',
              posStuds: [0, 0, -0.5],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: 'pin_b',
              label: 'ピン側 (+4mm)',
              type: 'PIN',
              posStuds: [0, 0, 0.5],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: 'hole_mid',
              label: '中央ピン穴',
              type: 'PIN_HOLE',
              posStuds: [0, 0, 0],
              direction: [0, 1, 0],
              up: [0, 0, 1],
            }),
          ],
          geometrySpec: { kind: 'pin_with_axle', variant },
        };
      }
      if (variant === 'axle_pin_3L_1a') {
        return {
          ...pinMeta,
          id: spec.id,
          name: spec.name,
          category: 'pin',
          lengthStuds: spec.lengthStuds,
          connectors: [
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
              id: 'axle_b',
              label: 'アクスル側 (+8mm)',
              type: 'AXLE',
              posStuds: [0, 0, 1],
              lengthStuds: 1,
            }),
          ],
          geometrySpec: { kind: 'pin_with_axle', variant, lengthStuds: 3 },
        };
      }
      if (variant === 'axle_pin_3L_2a') {
        return {
          ...pinMeta,
          id: spec.id,
          name: spec.name,
          category: 'pin',
          lengthStuds: spec.lengthStuds,
          connectors: [
            createConnectorFromStuds({
              id: 'pin_a',
              label: 'ピン側 (-8mm)',
              type: 'PIN',
              posStuds: [0, 0, -1],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: 'axle_mid',
              label: 'アクスル中央 (0mm)',
              type: 'AXLE',
              posStuds: [0, 0, 0],
              lengthStuds: 2,
            }),
            createConnectorFromStuds({
              id: 'axle_b',
              label: 'アクスル側 (+8mm)',
              type: 'AXLE',
              posStuds: [0, 0, 1],
              lengthStuds: 2,
            }),
          ],
          geometrySpec: { kind: 'pin_with_axle', variant, lengthStuds: 3 },
        };
      }
      if (variant === 'pin_bar_holder' || variant === 'bar_3L' || variant === 'clip') {
        return {
          ...pinMeta,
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
              id: 'hole_b',
              label: variant === 'bar_3L' ? '3Lバー側' : variant === 'clip' ? 'クリップ保持口' : 'バー/ピン垂直穴',
              type: 'PIN_HOLE',
              posStuds: [0, 0, 0.65],
              direction: [0, 1, 0],
              up: [0, 0, 1],
            }),
          ],
          geometrySpec: { kind: 'pin_bar_holder', variant },
        };
      }
      if (variant === 'double_axle_65098' || variant === 'double_axle_32138') {
        return {
          ...pinMeta,
          id: spec.id,
          name: spec.name,
          category: 'pin',
          lengthStuds: spec.lengthStuds,
          connectors: [
            createConnectorFromStuds({
              id: 'pin_a1',
              label: 'ピン A (-X/-Z)',
              type: 'PIN',
              posStuds: [-0.5, 0, -1],
              direction: [0, 0, -1],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: 'pin_a2',
              label: 'ピン B (+X/-Z)',
              type: 'PIN',
              posStuds: [0.5, 0, -1],
              direction: [0, 0, -1],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: 'pin_b1',
              label: 'ピン C (-X/+Z)',
              type: 'PIN',
              posStuds: [-0.5, 0, 1],
              direction: [0, 0, 1],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: 'pin_b2',
              label: 'ピン D (+X/+Z)',
              type: 'PIN',
              posStuds: [0.5, 0, 1],
              direction: [0, 0, 1],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: 'axle_center',
              label: '中央アクスル穴',
              type: 'AXLE_HOLE',
              posStuds: [0, 0, 0],
              direction: [0, 1, 0],
              up: [0, 0, 1],
            }),
          ],
          geometrySpec: { kind: 'pin_double_block', variant },
        };
      }
      if (variant === 'center_pin_hole') {
        return {
          ...pinMeta,
          id: spec.id,
          name: spec.name,
          category: 'pin',
          lengthStuds: spec.lengthStuds,
          connectors: [
            createConnectorFromStuds({
              id: 'pin_a',
              label: 'ピン側 A (-8mm)',
              type: 'PIN',
              posStuds: [0, 0, -1],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: 'pin_b',
              label: 'ピン側 B (+8mm)',
              type: 'PIN',
              posStuds: [0, 0, 1],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: 'hole_center',
              label: '中央ピン穴',
              type: 'PIN_HOLE',
              posStuds: [0, 0, 0],
              direction: [0, 1, 0],
              up: [0, 0, 1],
            }),
          ],
          geometrySpec: { kind: 'pin_standard', variant },
        };
      }
      if (variant === 'double_plate' || variant === 'double_3L_hole') {
        return {
          ...pinMeta,
          id: spec.id,
          name: spec.name,
          category: 'pin',
          lengthStuds: spec.lengthStuds,
          connectors: [
            createConnectorFromStuds({
              id: 'pin_a',
              label: 'ピン A',
              type: 'PIN',
              posStuds: [-0.5, 0, 0.5],
              lengthStuds: 1,
            }),
            createConnectorFromStuds({
              id: 'pin_b',
              label: 'ピン B',
              type: 'PIN',
              posStuds: [0.5, 0, 0.5],
              lengthStuds: 1,
            }),
            ...(variant === 'double_3L_hole'
              ? [
                  createConnectorFromStuds({
                    id: 'hole_mid',
                    label: '中央ピン穴',
                    type: 'PIN_HOLE',
                    posStuds: [0, 0, 0],
                  }),
                ]
              : []),
          ],
          geometrySpec: { kind: 'pin_double_block', variant },
        };
      }
      if (variant === 'towball_axle') {
        return {
          ...pinMeta,
          id: spec.id,
          name: spec.name,
          category: 'pin',
          lengthStuds: spec.lengthStuds,
          connectors: [
            createConnectorFromStuds({
              id: 'axle_a',
              label: 'アクスル側 (-4mm)',
              type: 'AXLE',
              posStuds: [0, 0, -0.5],
              lengthStuds: 1,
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
      if (variant === 'towball') {
        return {
          ...pinMeta,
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
        if (variant !== 'long_bush') {
          connectors.push(
            createConnectorFromStuds({
              id: 'pin_a',
              label: 'ピン側 A (-8mm)',
              type: 'PIN',
              posStuds: [0, 0, -1],
              lengthStuds: 1,
            }),
          );
        } else {
          // Bush head accepts AXLE only (LEGO 32054 / 6143033)
          connectors.push(
            createConnectorFromStuds({
              id: 'bush_axle_hole',
              label: 'ブッシュ軸穴 (-8mm・アクスル専用)',
              type: 'AXLE_HOLE',
              posStuds: [0, 0, -1],
              direction: [0, 0, -1],
              up: [0, 1, 0],
            }),
          );
        }
        connectors.push(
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
        ...pinMeta,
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
      if (spec.pinHole) {
        connectors.push(
          createConnectorFromStuds({
            id: 'pin_hole_side',
            label: '側面ピン穴',
            type: 'PIN_HOLE',
            posStuds: [0, 0, 0.5],
            direction: [0, 1, 0],
            up: [0, 0, 1],
          }),
        );
      }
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
        ...meta,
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
          variant: spec.toothed ? 'toothed' : spec.rubber ? 'rubber' : undefined,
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
      if (spec.hasStudEnd) {
        connectors.push(
          createConnectorFromStuds({
            id: 'stud_end',
            label: 'ポッチ端',
            type: 'STUD',
            posStuds: [0, 0, -halfSpan - 0.5],
            direction: [0, 0, -1],
            up: [0, 1, 0],
          }),
        );
      }
      return {
        ...meta,
        id:
          spec.id ??
          (spec.hasStudEnd
            ? `axle_${spec.lengthStuds}L_stud`
            : spec.centerStop
              ? `axle_${spec.lengthStuds}L_center_stop`
              : spec.hasStop
                ? `axle_${spec.lengthStuds}L_stop`
                : spec.flex
                  ? `flex_axle_${spec.lengthStuds}L`
                  : `axle_${spec.lengthStuds}L`),
        name:
          spec.name ??
          (spec.hasStudEnd
            ? `ポッチ付アクスル ${spec.lengthStuds}L`
            : spec.centerStop
              ? `センターストップ付アクスル ${spec.lengthStuds}L`
              : spec.hasStop
                ? `ストップ付アクスル ${spec.lengthStuds}L`
                : spec.flex
                  ? `フレックスアクスル ${spec.lengthStuds}L`
                  : `アクスル ${spec.lengthStuds}L`),
        category: 'axle',
        lengthStuds: spec.lengthStuds,
        connectors,
        geometrySpec: {
          kind: spec.flex ? 'flex_axle' : 'axle',
          hasStop: Boolean(spec.hasStop),
          flex: Boolean(spec.flex),
          grooved: Boolean(spec.grooved),
          variant: spec.hasStudEnd
            ? 'stud_end'
            : spec.centerStop
              ? 'center_stop'
              : undefined,
        },
      };
    }

    case 'gear': {
      const pitchRadius = spec.teeth / 2;
      const radialInnerOffsets: [number, number, string][] = [
        [1, 0, '右穴 (r=8mm)'],
        [0, 1, '上穴 (r=8mm)'],
        [-1, 0, '左穴 (r=8mm)'],
        [0, -1, '下穴 (r=8mm)'],
      ];
      if (spec.bevel || spec.doubleBevel || spec.crown) {
        const prefix = spec.doubleBevel ? 'double_bevel' : spec.crown ? 'crown' : 'bevel';
        const isRound = Boolean(spec.roundHole);
        const defaultName = spec.doubleBevel
          ? `両面かさ歯車 ${spec.teeth}T`
          : spec.crown
            ? `クラウンギア ${spec.teeth}T`
            : `かさ歯車 ${spec.teeth}T`;
        const bevelConnectors: ConnectorDef[] = [
          createConnectorFromStuds({
            id: 'center',
            label: isRound ? '中心丸穴（フリーホイール）' : '中心アクスル穴',
            type: isRound ? 'PIN_HOLE' : 'AXLE_HOLE',
            posStuds: [0, 0, 0],
          }),
          createConnectorFromStuds({
            id: 'teeth',
            label: `${defaultName}`,
            type: 'GEAR',
            posStuds: [0, 0, 0],
            gearParams: { teeth: spec.teeth, pitchRadius, module: 1.0 },
          }),
        ];
        if (spec.doubleBevel && spec.teeth >= 28) {
          radialInnerOffsets.forEach(([sx, sy, label], idx) => {
            bevelConnectors.push(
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
          ...meta,
          id: spec.id ?? `${prefix}_${spec.teeth}T`,
          name: spec.name ?? defaultName,
          category: 'gear',
          lengthStuds: Math.max(1, Math.round(spec.teeth / 8)),
          connectors: bevelConnectors,
          geometrySpec: {
            kind: spec.crown ? 'crown_gear' : 'bevel_gear',
            teeth: spec.teeth,
            ...(isRound ? { roundHole: true } : {}),
            variant: prefix,
          },
        };
      }

      const whiteClutch = Boolean(spec.whiteClutch);
      const clutch = Boolean(spec.clutch) && !whiteClutch;
      const roundHole = Boolean(spec.roundHole) || clutch;
      const connectors: ConnectorDef[] = [
        createConnectorFromStuds({
          id: 'center',
          label: whiteClutch
            ? '中心アクスル穴（スリップクラッチ）'
            : clutch
              ? 'クラッチ丸穴'
              : roundHole
                ? '中心丸穴'
                : '中心アクスル穴',
          type: roundHole ? 'PIN_HOLE' : 'AXLE_HOLE',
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

      if (spec.teeth >= 24 && !whiteClutch) {
        radialInnerOffsets.forEach(([sx, sy, label], idx) => {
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
      if (spec.teeth >= 40) {
        const radialOuterOffsets: [number, number, string][] = [
          [2, 0, '外周右穴 (r=16mm)'],
          [0, 2, '外周上穴 (r=16mm)'],
          [-2, 0, '外周左穴 (r=16mm)'],
          [0, -2, '外周下穴 (r=16mm)'],
        ];
        radialOuterOffsets.forEach(([sx, sy, label], idx) => {
          connectors.push(
            createConnectorFromStuds({
              id: `radial_${idx + 4}`,
              label,
              type: 'PIN_HOLE',
              posStuds: [sx, sy, 0],
            }),
          );
        });
      }

      return {
        ...meta,
        id: spec.id ?? (clutch || whiteClutch ? `gear_clutch_${spec.teeth}T` : `gear_${spec.teeth}T`),
        name: spec.name ?? (clutch || whiteClutch ? `クラッチギア ${spec.teeth}T` : `ギア ${spec.teeth}T`),
        category: 'gear',
        lengthStuds: Math.max(1, Math.round(spec.teeth / 8)),
        connectors,
        geometrySpec: {
          kind: 'spur_gear',
          teeth: spec.teeth,
          roundHole,
          variant: whiteClutch ? 'white_clutch' : clutch ? 'clutch_ring' : undefined,
        },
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
