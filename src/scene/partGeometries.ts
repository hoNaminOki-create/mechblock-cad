import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import {
  BEAM_THICKNESS,
  HOLE_RADIUS,
  PARTS_CATALOG,
  STUD_PITCH,
  THIN_BEAM_THICKNESS,
} from '../catalog/partsCatalog';
import type { PartDefinition } from '../types/cad';
import {
  createBallTurntableGeometry,
  createChainLinkGeometry,
  createCowlPanelGeometry,
  createCrankArmGeometry,
  createCurvedPanelGeometry as createEnhancedCurvedPanelGeometry,
  createDrivingRingExtenderGeometry,
  createElectronicsExtraGeometry,
  createEngineExtraGeometry,
  createEnhancedWheelHubGeometry,
  createFairingGeometry,
  createFlexAxleGeometry,
  createGearboxHousingGeometry,
  createPanelPlateGeometry,
  createPinDoubleBlockGeometry,
  createPortalHousingGeometry,
  createRackHousingGeometry,
  createRotorBladeGeometry,
  createRubberBeltGeometry,
  createRubberDamperGeometry,
  createRubberTrackBeltGeometry,
  createSeatPanelGeometry,
  createSpecialPartGeometry,
  createSteeringArmGeometry,
  createSteeringWheelGeometry,
  createTaperedPanelGeometry,
  createTireGeometry,
  createTreadLinkGeometry,
  createWaveSelectorGeometry,
  createWheelArchGeometry,
} from './extraPartGeometries';
export { getPartAccentMeshes, type PartAccentMesh } from './extraPartGeometries';
// Rule: Always reference official LEGO building instructions & LDraw .dat definitions
// when modeling or updating parts (single crisp outlines, counterbored pin holes, zero seams).
import {
  createCrossAxlePath,
  createExtrudedWithCounterbores,
  createHoleBoss,
  createRoundedRectPath,
  createRoundedRectShape,
  createStadiumPath,
  createStadiumShape,
  mergeNormalized,
  punchPinHoles,
  stripDegenerateTriangles,
  stripOpenFaces,
  type OpenFaceDirs,
} from './geometryUtils';

const geometryCache = new Map<string, THREE.BufferGeometry>();
const collisionCache = new Map<string, THREE.BufferGeometry>();
const edgesCache = new Map<string, THREE.EdgesGeometry>();

// ---------- Beam Geometries ----------

function createBeamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const thin = Boolean(def.geometrySpec?.thin);
  const thickness = thin ? THIN_BEAM_THICKNESS : BEAM_THICKNESS;
  const lengthStuds = def.lengthStuds;
  const halfSpan = ((lengthStuds - 1) * STUD_PITCH) / 2;
  const r = Math.max(1.2, BEAM_THICKNESS / 2 - insetMm);
  const centerOffset = (lengthStuds - 1) / 2;
  const isAxleAt = (idx: number) => def.connectors[idx]?.type === 'AXLE_HOLE';

  const shape = createStadiumShape(halfSpan, r);
  const pinCenters: [number, number][] = [];
  const axleCenters: [number, number][] = [];
  for (let i = 0; i < lengthStuds; i++) {
    const hx = (i - centerOffset) * STUD_PITCH;
    if (isAxleAt(i)) axleCenters.push([hx, 0]);
    else pinCenters.push([hx, 0]);
  }
  const targetDepth = Math.max(1.5, thickness - insetMm * 2);
  return createExtrudedWithCounterbores(shape, pinCenters, axleCenters, targetDepth, {
    insetMm,
    curveSegments: insetMm > 0 ? 6 : 24,
  });
}

function splitConnectorHoleCenters(def: PartDefinition): {
  pinCenters: [number, number][];
  axleCenters: [number, number][];
} {
  const pinCenters: [number, number][] = [];
  const axleCenters: [number, number][] = [];
  for (const c of def.connectors) {
    if (c.type !== 'PIN_HOLE' && c.type !== 'AXLE_HOLE') continue;
    if (Math.abs(c.localDirection[2]) <= 0.7) continue;
    if (c.type === 'AXLE_HOLE') axleCenters.push([c.localPosition[0], c.localPosition[1]]);
    else pinCenters.push([c.localPosition[0], c.localPosition[1]]);
  }
  return { pinCenters, axleCenters };
}

function createBentBeamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const spec = def.geometrySpec!;
  const armAStuds = spec.armAStuds ?? 5;
  const armBStuds = spec.armBStuds ?? 3;
  const angleDeg = spec.angleDeg ?? 90;
  const thin = Boolean(spec.thin);
  const thickness = thin ? THIN_BEAM_THICKNESS : BEAM_THICKNESS;
  const r = Math.max(1.2, BEAM_THICKNESS / 2 - insetMm);

  const shape = new THREE.Shape();

  if (Math.abs(angleDeg - 90) < 0.01) {
    const armX = (armAStuds - 1) * STUD_PITCH;
    const armY = (armBStuds - 1) * STUD_PITCH;
    const innerCornerR = 2.0;

    shape.moveTo(0, -r);
    shape.lineTo(armX, -r);
    shape.absarc(armX, 0, r, -Math.PI / 2, Math.PI / 2, false);
    shape.lineTo(r + innerCornerR, r);
    shape.absarc(r + innerCornerR, r + innerCornerR, innerCornerR, -Math.PI / 2, Math.PI, true);
    shape.lineTo(r, armY);
    shape.absarc(0, armY, r, 0, Math.PI, false);
    shape.lineTo(-r, 0);
    shape.absarc(0, 0, r, Math.PI, (3 * Math.PI) / 2, false);
    shape.closePath();
  } else {
    const armALen = (armAStuds - 1) * STUD_PITCH;
    const armBLen = (armBStuds - 1) * STUD_PITCH;
    const rad = (angleDeg * Math.PI) / 180;
    const dx = Math.cos(rad);
    const dy = Math.sin(rad);

    const xInner = (r * (dx - 1)) / dy;
    const xOuter = (r * (1 - dx)) / dy;

    shape.moveTo(xOuter, -r);
    shape.lineTo(-armALen, -r);
    shape.absarc(-armALen, 0, r, -Math.PI / 2, Math.PI / 2, true);
    shape.lineTo(xInner, r);
    shape.lineTo(armBLen * dx - r * dy, armBLen * dy + r * dx);
    shape.absarc(armBLen * dx, armBLen * dy, r, rad + Math.PI / 2, rad - Math.PI / 2, true);
    shape.closePath();
  }

  const targetDepth = Math.max(1.5, thickness - insetMm * 2);
  const { pinCenters, axleCenters } =
    insetMm === 0 ? splitConnectorHoleCenters(def) : { pinCenters: [], axleCenters: [] };
  return createExtrudedWithCounterbores(shape, pinCenters, axleCenters, targetDepth, {
    insetMm,
    curveSegments: insetMm > 0 ? 8 : 24,
  });
}

function createTBeamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const r = Math.max(1.2, BEAM_THICKNESS / 2 - insetMm);
  const span = STUD_PITCH;
  const down = 2 * STUD_PITCH;

  const shape = new THREE.Shape();
  shape.moveTo(-span, r);
  shape.lineTo(span, r);
  shape.absarc(span, 0, r, Math.PI / 2, -Math.PI / 2, true);
  shape.lineTo(r, -r);
  shape.lineTo(r, -down);
  shape.absarc(0, -down, r, 0, -Math.PI, true);
  shape.lineTo(-r, -r);
  shape.lineTo(-span, -r);
  shape.absarc(-span, 0, r, -Math.PI / 2, Math.PI / 2, true);
  shape.closePath();

  const targetDepth = Math.max(2.0, BEAM_THICKNESS - insetMm * 2);
  const { pinCenters, axleCenters } =
    insetMm === 0 ? splitConnectorHoleCenters(def) : { pinCenters: [], axleCenters: [] };
  return createExtrudedWithCounterbores(shape, pinCenters, axleCenters, targetDepth, {
    insetMm,
    curveSegments: insetMm > 0 ? 8 : 24,
  });
}

function createTriangleBeamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const isSmall = def.lengthStuds <= 3;
  const r = Math.max(1.2, (isSmall ? BEAM_THICKNESS / 2 : 3.85) - insetMm);
  const bx = (isSmall ? 1 : 2) * STUD_PITCH;
  const by = (isSmall ? -0.58 : -1) * STUD_PITCH;
  const ty = (isSmall ? 1.15 : 1) * STUD_PITCH;

  const shape = new THREE.Shape();
  if (isSmall) {
    shape.moveTo(-bx, by - r);
    shape.lineTo(bx, by - r);
    shape.absarc(bx, by, r, -Math.PI / 2, Math.PI / 4, false);
    shape.lineTo(r * 0.7, ty + r * 0.7);
    shape.absarc(0, ty, r, Math.PI / 4, (3 * Math.PI) / 4, false);
    shape.lineTo(-bx - r * 0.7, by + r * 0.7);
    shape.absarc(-bx, by, r, (3 * Math.PI) / 4, (3 * Math.PI) / 2, false);
    shape.closePath();
  } else {
    // Authentic clothes-hanger silhouette for 3x5 thin liftarms (2905 & 99773)
    const cos45 = Math.SQRT1_2;
    shape.moveTo(-bx, by - r);
    shape.lineTo(bx, by - r);
    shape.absarc(bx, by, r, -Math.PI / 2, Math.PI / 4, false);
    shape.quadraticCurveTo(bx * 0.5 + r * 0.3, (by + ty) * 0.5 + r * 0.35, r * cos45, ty + r * cos45);
    shape.absarc(0, ty, r, Math.PI / 4, (3 * Math.PI) / 4, false);
    shape.quadraticCurveTo(-bx * 0.5 - r * 0.3, (by + ty) * 0.5 + r * 0.35, -bx - r * cos45, by + r * cos45);
    shape.absarc(-bx, by, r, (3 * Math.PI) / 4, (3 * Math.PI) / 2, false);
    shape.closePath();

    // Dual open triangular cutout windows flanking the central rib
    if (insetMm === 0) {
      const isV2 = def.geometrySpec?.variant === 'cutout_v2';
      const ribHalf = isV2 ? 2.4 : 2.9;
      const winOuterX = isV2 ? 11.2 : 10.6;
      const winBottom = -4.2;
      const winTop = isV2 ? 3.2 : 2.6;

      const holeL = new THREE.Path();
      holeL.moveTo(-winOuterX, winBottom);
      holeL.lineTo(-ribHalf, winBottom);
      holeL.lineTo(-ribHalf, winTop);
      holeL.closePath();

      const holeR = new THREE.Path();
      holeR.moveTo(ribHalf, winBottom);
      holeR.lineTo(winOuterX, winBottom);
      holeR.lineTo(ribHalf, winTop);
      holeR.closePath();

      shape.holes.push(holeL, holeR);
    }
  }

  const targetDepth = Math.max(1.5, THIN_BEAM_THICKNESS - insetMm * 2);
  const { pinCenters, axleCenters } =
    insetMm === 0 ? splitConnectorHoleCenters(def) : { pinCenters: [], axleCenters: [] };
  return createExtrudedWithCounterbores(shape, pinCenters, axleCenters, targetDepth, {
    insetMm,
    curveSegments: insetMm > 0 ? 6 : 20,
  });
}

// ---------- Frames & Holed Bricks ----------

function buildHoleSegmentCell(
  axis: 'X' | 'Y' | 'Z',
  insetMm: number,
  roundedLeft = false,
  roundedRight = false,
  roundRadius = BEAM_THICKNESS / 2,
  isAxleHole = false,
  thicknessMm = BEAM_THICKNESS,
  openDirs?: OpenFaceDirs,
  isSolid = false,
): THREE.BufferGeometry {
  const half = STUD_PITCH / 2;
  const r = Math.max(1.2, roundRadius - insetMm);
  const depth = Math.max(2.0, thicknessMm - insetMm * 2);

  const shape = new THREE.Shape();
  if (roundedLeft && roundedRight) {
    shape.absarc(0, 0, r, 0, Math.PI * 2, false);
  } else if (roundedLeft) {
    shape.absarc(0, 0, r, Math.PI / 2, (Math.PI * 3) / 2, false);
    shape.lineTo(half, -r);
    shape.lineTo(half, r);
    shape.closePath();
  } else if (roundedRight) {
    shape.moveTo(-half, -r);
    shape.lineTo(0, -r);
    shape.absarc(0, 0, r, -Math.PI / 2, Math.PI / 2, false);
    shape.lineTo(-half, r);
    shape.closePath();
  } else {
    shape.moveTo(-half, -r);
    shape.lineTo(half, -r);
    shape.lineTo(half, r);
    shape.lineTo(-half, r);
    shape.closePath();
  }

  let g = createExtrudedWithCounterbores(
    shape,
    isSolid || isAxleHole || insetMm > 0 ? [] : [[0, 0]],
    !isSolid && isAxleHole ? [[0, 0]] : [],
    depth,
    { insetMm, curveSegments: insetMm > 0 ? 6 : 24 },
  );

  // Strip interior cap faces BEFORE rotating when expressed in local cell coordinates, or AFTER in world cell frame
  if (axis === 'Y') {
    g.rotateX(Math.PI / 2);
  } else if (axis === 'X') {
    g.rotateY(Math.PI / 2);
  }

  if (openDirs) {
    const xBound = axis === 'X' ? depth / 2 : half;
    const yBound = axis === 'Y' ? depth / 2 : r;
    const zBound = axis === 'Z' ? depth / 2 : r;
    const stripped = stripOpenFaces(g, openDirs, {
      xMin: -xBound,
      xMax: xBound,
      yMin: -yBound,
      yMax: yBound,
      zMin: -zBound,
      zMax: zBound,
    });
    if (stripped !== g) g.dispose();
    g = stripped;
  }
  return g;
}

function buildSeamlessFrameCell(
  axis: 'X' | 'Y' | 'Z',
  insetMm: number,
  openDirs: OpenFaceDirs,
  options?: {
    isAxleHole?: boolean;
    isSolid?: boolean;
    cornerRound?: 'tl' | 'tr' | 'bl' | 'br';
    earRound?: 'left' | 'right';
  },
): THREE.BufferGeometry {
  const half = STUD_PITCH / 2;
  const fullHalf = Math.max(1.2, BEAM_THICKNESS / 2 - insetMm);
  const cellHalf = Math.max(1.2, half - insetMm);
  const depth = Math.max(2.0, BEAM_THICKNESS - insetMm * 2);

  if (options?.cornerRound && axis === 'Z' && insetMm === 0) {
    // Smooth 1-stud outer corner block with counterbored Z hole
    const c = options.cornerRound;
    const r = fullHalf;
    const s = new THREE.Shape();
    if (c === 'tl') {
      s.moveTo(-half, -half);
      s.lineTo(half, -half);
      s.lineTo(half, r);
      s.lineTo(0, r);
      s.absarc(0, 0, r, Math.PI / 2, Math.PI, false);
      s.closePath();
    } else if (c === 'tr') {
      s.moveTo(-half, -half);
      s.lineTo(half, -half);
      s.lineTo(half, 0);
      s.absarc(0, 0, r, 0, Math.PI / 2, false);
      s.lineTo(-half, r);
      s.closePath();
    } else if (c === 'bl') {
      s.moveTo(-half, 0);
      s.lineTo(-half, half);
      s.lineTo(half, half);
      s.lineTo(half, -r);
      s.lineTo(0, -r);
      s.absarc(0, 0, r, -Math.PI / 2, -Math.PI, true);
      s.closePath();
    } else {
      s.moveTo(-half, -r);
      s.lineTo(0, -r);
      s.absarc(0, 0, r, -Math.PI / 2, 0, false);
      s.lineTo(half, half);
      s.lineTo(-half, half);
      s.closePath();
    }
    let g = createExtrudedWithCounterbores(
      s,
      options.isSolid || options.isAxleHole ? [] : [[0, 0]],
      !options.isSolid && options.isAxleHole ? [[0, 0]] : [],
      depth,
      { insetMm, curveSegments: 24 },
    );
    const stripped = stripOpenFaces(g, openDirs, {
      xMin: -half,
      xMax: half,
      yMin: -half,
      yMax: half,
      zMin: -depth / 2,
      zMax: depth / 2,
    });
    if (stripped !== g) g.dispose();
    return stripped;
  }

  // Standard square-profile 1x1x1 stud cell spanning [-half, half] along its rail so adjacent X/Y/Z cells match flush!
  const shape = new THREE.Shape();
  if (options?.earRound === 'left' && axis === 'Y') {
    const r = Math.min(fullHalf, cellHalf);
    shape.absarc(0, 0, r, Math.PI / 2, (3 * Math.PI) / 2, false);
    shape.lineTo(half, -r);
    shape.lineTo(half, r);
    shape.closePath();
  } else if (options?.earRound === 'right' && axis === 'Y') {
    const r = Math.min(fullHalf, cellHalf);
    shape.moveTo(-half, -r);
    shape.lineTo(0, -r);
    shape.absarc(0, 0, r, -Math.PI / 2, Math.PI / 2, false);
    shape.lineTo(-half, r);
    shape.closePath();
  } else {
    const hx = axis === 'X' ? fullHalf : cellHalf;
    const hy = axis === 'Y' ? fullHalf : cellHalf;
    shape.moveTo(-hx, -hy);
    shape.lineTo(hx, -hy);
    shape.lineTo(hx, hy);
    shape.lineTo(-hx, hy);
    shape.closePath();
  }

  const extrudeDepth = axis === 'X' ? cellHalf * 2 : axis === 'Y' ? cellHalf * 2 : depth;
  let g = createExtrudedWithCounterbores(
    shape,
    options?.isSolid || options?.isAxleHole || insetMm > 0 ? [] : [[0, 0]],
    !options?.isSolid && options?.isAxleHole ? [[0, 0]] : [],
    extrudeDepth,
    { insetMm, curveSegments: insetMm > 0 ? 6 : 24 },
  );
  if (axis === 'Y') {
    g.rotateX(Math.PI / 2);
  } else if (axis === 'X') {
    g.rotateY(Math.PI / 2);
  }
  const stripped = stripOpenFaces(g, openDirs, {
    xMin: -cellHalf,
    xMax: cellHalf,
    yMin: -cellHalf,
    yMax: cellHalf,
    zMin: -fullHalf,
    zMax: fullHalf,
  });
  if (stripped !== g) g.dispose();
  return stripped;
}

function createOpenFrameGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const cols = def.geometrySpec?.cols ?? 7;
  const rows = def.geometrySpec?.rows ?? 5;
  const variant = def.geometrySpec?.frameVariant;
  const halfX = (cols - 1) / 2;
  const halfY = (rows - 1) / 2;

  // Map every connector hole by integer grid cell (c, r)
  type CellSpec = { c: number; r: number; axis: 'X' | 'Y' | 'Z'; isAxle?: boolean; isSolid?: boolean };
  const cellMap = new Map<string, CellSpec>();
  const keyOf = (c: number, r: number) => `${c},${r}`;

  for (const conn of def.connectors) {
    if (conn.type !== 'PIN_HOLE' && conn.type !== 'AXLE_HOLE') continue;
    const c = Math.round(conn.localPosition[0] / STUD_PITCH + halfX);
    const r = Math.round(conn.localPosition[1] / STUD_PITCH + halfY);
    const axis: 'X' | 'Y' | 'Z' =
      Math.abs(conn.localDirection[0]) > 0.7 ? 'X' : Math.abs(conn.localDirection[1]) > 0.7 ? 'Y' : 'Z';
    cellMap.set(keyOf(c, r), { c, r, axis, isAxle: conn.type === 'AXLE_HOLE' });
  }

  // Add solid structural girder cells on 7x15 (79766) top/bottom rails where diagonal truss bars join
  if (variant === '7x15_79766') {
    for (const r of [0, rows - 1]) {
      for (const c of [3, 4, 5, 9, 10, 11]) {
        if (!cellMap.has(keyOf(c, r))) {
          cellMap.set(keyOf(c, r), { c, r, axis: 'Z', isSolid: true });
        }
      }
    }
  }

  const parts: THREE.BufferGeometry[] = [];
  for (const cell of cellMap.values()) {
    const hasL = cellMap.has(keyOf(cell.c - 1, cell.r));
    const hasR = cellMap.has(keyOf(cell.c + 1, cell.r));
    const hasD = cellMap.has(keyOf(cell.c, cell.r - 1));
    const hasU = cellMap.has(keyOf(cell.c, cell.r + 1));

    let cornerRound: 'tl' | 'tr' | 'bl' | 'br' | undefined;
    let earRound: 'left' | 'right' | undefined;
    if (variant === '5x11_64178') {
      if (cell.c === 0) earRound = 'left';
      else if (cell.c === cols - 1) earRound = 'right';
    } else if (cell.axis === 'Z') {
      if (cell.c === 0 && cell.r === rows - 1) cornerRound = 'tl';
      else if (cell.c === cols - 1 && cell.r === rows - 1) cornerRound = 'tr';
      else if (cell.c === 0 && cell.r === 0) cornerRound = 'bl';
      else if (cell.c === cols - 1 && cell.r === 0) cornerRound = 'br';
    }

    const g = buildSeamlessFrameCell(
      cell.axis,
      insetMm,
      { negX: hasL, posX: hasR, negY: hasD, posY: hasU },
      {
        isAxleHole: cell.isAxle,
        isSolid: cell.isSolid,
        cornerRound,
        earRound,
      },
    );
    g.translate((cell.c - halfX) * STUD_PITCH, (cell.r - halfY) * STUD_PITCH, 0);
    parts.push(g);
  }

  // Add authentic 3 truss struts inside 7x15 girder frame (79766)
  if (variant === '7x15_79766' && insetMm === 0) {
    const innerH = (rows - 2) * STUD_PITCH + 0.8;
    for (const cx of [-3 * STUD_PITCH, 0, 3 * STUD_PITCH]) {
      const truss = new THREE.BoxGeometry(3.2, innerH, 3.6);
      truss.translate(cx, 0, 0);
      parts.push(truss);
    }
    for (const [dx, rot] of [
      [-1.5 * STUD_PITCH, 0.56],
      [1.5 * STUD_PITCH, -0.56],
      [-4.5 * STUD_PITCH, -0.56],
      [4.5 * STUD_PITCH, 0.56],
    ]) {
      const diag = new THREE.BoxGeometry(2.6, innerH * 1.16, 3.2);
      diag.rotateZ(rot);
      diag.translate(dx, 0, 0);
      parts.push(diag);
    }
  }

  return mergeNormalized(parts);
}

function createHFrameGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 14720 (Dog Bone H-shaped 3x5):
  // Two 3L Z-holed end beams at y = +-2 studs + 3L X-holed central spine at x = 0, y = -1..1
  void def;
  const parts: THREE.BufferGeometry[] = [];
  for (const ry of [-2, 2]) {
    for (const cx of [-1, 0, 1]) {
      const hasSpine = cx === 0;
      const g = buildSeamlessFrameCell(
        'Z',
        insetMm,
        {
          negX: cx > -1,
          posX: cx < 1,
          negY: ry === 2 && hasSpine,
          posY: ry === -2 && hasSpine,
        },
        {
          cornerRound:
            cx === -1 && ry === 2
              ? undefined
              : undefined,
        },
      );
      g.translate(cx * STUD_PITCH, ry * STUD_PITCH, 0);
      parts.push(g);
    }
  }
  for (const ry of [-1, 0, 1]) {
    const g = buildSeamlessFrameCell(
      'X',
      insetMm,
      { negY: true, posY: true },
    );
    g.translate(0, ry * STUD_PITCH, 0);
    parts.push(g);
  }
  // Smooth end caps on the outer tips of the top & bottom 3L beams (x = +-1.5 studs)
  if (insetMm === 0) {
    for (const ry of [-2, 2]) {
      for (const side of [-1, 1]) {
        const capShape = new THREE.Shape();
        const r = BEAM_THICKNESS / 2;
        if (side > 0) {
          capShape.absarc(0, 0, r, -Math.PI / 2, Math.PI / 2, false);
        } else {
          capShape.absarc(0, 0, r, Math.PI / 2, (3 * Math.PI) / 2, false);
        }
        capShape.closePath();
        const cap = new THREE.ExtrudeGeometry(capShape, { depth: BEAM_THICKNESS, bevelEnabled: false, curveSegments: 20 });
        cap.translate(side * 1.49 * STUD_PITCH, ry * STUD_PITCH, -BEAM_THICKNESS / 2);
        parts.push(cap);
      }
    }
  }
  return mergeNormalized(parts);
}

function createHoledBrickGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const n = def.lengthStuds;
  const widthStuds = def.geometrySpec?.widthStuds ?? 1;
  const holeLayout = def.geometrySpec?.holeLayout ?? 'between';
  const w = n * STUD_PITCH - 0.2 - insetMm * 2;
  const h = 9.6 - insetMm * 2;
  const d = widthStuds * STUD_PITCH - 0.2 - insetMm * 2;

  if (insetMm > 0) {
    return new THREE.BoxGeometry(w, h, d);
  }

  const shape = createRoundedRectShape(w, h, 0.45);
  const punchZ =
    holeLayout !== 'side_pin' &&
    holeLayout !== 'double_side_pin' &&
    holeLayout !== 'vertical_axle' &&
    holeLayout !== 'ball' &&
    holeLayout !== 'turntable_base';
  const holeCoords = punchZ ? punchPinHoles(shape, def, insetMm) : [];

  const body = new THREE.ExtrudeGeometry(shape, {
    depth: d,
    bevelEnabled: false,
    curveSegments: 16,
  });
  body.translate(0, 0, -d / 2);

  const parts: THREE.BufferGeometry[] = [body];
  const halfX = (n - 1) / 2;
  const halfZ = (widthStuds - 1) / 2;
  for (let r = 0; r < widthStuds; r++) {
    for (let c = 0; c < n; c++) {
      const stud = new THREE.CylinderGeometry(2.4, 2.4, 1.7, 20);
      stud.translate((c - halfX) * STUD_PITCH, h / 2 + 0.85, (r - halfZ) * STUD_PITCH);
      parts.push(stud);
    }
  }
  for (const [hx, hy] of holeCoords) {
    parts.push(createHoleBoss(hx, hy, d + 0.04));
  }
  if (holeLayout === 'side_pin' || holeLayout === 'double_side_pin') {
    const pin = new THREE.CylinderGeometry(2.35, 2.35, STUD_PITCH, 16);
    pin.rotateX(Math.PI / 2);
    pin.translate(0, 0, d / 2 + STUD_PITCH / 2 - 0.2);
    parts.push(pin);
    if (holeLayout === 'double_side_pin') {
      const pinBack = new THREE.CylinderGeometry(2.35, 2.35, STUD_PITCH, 16);
      pinBack.rotateX(Math.PI / 2);
      pinBack.translate(0, 0, -(d / 2 + STUD_PITCH / 2 - 0.2));
      parts.push(pinBack);
    }
  }
  if (holeLayout === 'ball') {
    const ball = new THREE.SphereGeometry(3.15, 16, 12);
    ball.translate(0, 0, d / 2 + 3.2);
    parts.push(ball);
  }
  if (holeLayout === 'socket') {
    const cup = new THREE.SphereGeometry(4.2, 16, 12);
    cup.translate(0, 0, d / 2 + 2.5);
    parts.push(cup);
  }
  return mergeNormalized(parts);
}

function createHoledPlateGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const n = def.lengthStuds;
  const widthStuds = def.geometrySpec?.widthStuds ?? 2;
  const axleEnds = def.geometrySpec?.holeLayout === 'axle_ends';
  const w = n * STUD_PITCH - 0.2 - insetMm * 2;
  const h = 3.2 - insetMm * 1.2;
  const d = widthStuds * STUD_PITCH - 0.2 - insetMm * 2;

  if (insetMm > 0) {
    return new THREE.BoxGeometry(w, h, d);
  }

  const shape = createRoundedRectShape(w, d, 0.45);
  for (const c of def.connectors) {
    if (c.type !== 'PIN_HOLE' && c.type !== 'AXLE_HOLE') continue;
    const [hx, , hz] = c.localPosition;
    if (c.type === 'AXLE_HOLE') {
      shape.holes.push(createCrossAxlePath(0, hx, hz));
    } else {
      const hole = new THREE.Path();
      hole.absarc(hx, hz, HOLE_RADIUS, 0, Math.PI * 2, true);
      shape.holes.push(hole);
    }
  }

  const body = new THREE.ExtrudeGeometry(shape, {
    depth: h,
    bevelEnabled: false,
    curveSegments: 16,
  });
  body.rotateX(-Math.PI / 2);
  body.translate(0, -h / 2, 0);

  const parts: THREE.BufferGeometry[] = [body];
  const halfX = (n - 1) / 2;
  const halfZ = (widthStuds - 1) / 2;
  for (let r = 0; r < widthStuds; r++) {
    for (let c = 0; c < n; c++) {
      if (axleEnds && (c === 0 || c === n - 1)) continue;
      const sx = (c - halfX) * STUD_PITCH;
      const sz = (r - halfZ) * STUD_PITCH;
      if (!axleEnds && widthStuds === 2 && Math.abs(sx) <= 0.1) {
        // leave space cleanly around center line studs
      }
      const stud = new THREE.CylinderGeometry(2.4, 2.4, 1.6, 14);
      stud.translate(sx, h / 2 + 0.75, sz);
      parts.push(stud);
    }
  }
  return mergeNormalized(parts);
}

function createOpenBrickGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const n = def.lengthStuds;
  const widthStuds = def.geometrySpec?.widthStuds ?? 4;
  const w = n * STUD_PITCH - 0.2 - insetMm * 2;
  const h = 9.6 - insetMm * 2;
  const d = widthStuds * STUD_PITCH - 0.2 - insetMm * 2;
  const wallT = Math.max(2.0, STUD_PITCH - 0.2 - insetMm * 2);

  if (insetMm > 0) {
    const shape = createRoundedRectShape(w, d, 0.45);
    shape.holes.push(createRoundedRectPath(Math.max(4, w - 2 * wallT), Math.max(4, d - 2 * wallT), 0.3));
    const body = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 8 });
    body.rotateX(-Math.PI / 2);
    body.translate(0, -h / 2, 0);
    return body;
  }

  const parts: THREE.BufferGeometry[] = [];
  const longHoleCount = Math.max(1, n - 1);
  const longOffset = (longHoleCount - 1) / 2;

  // Front & back long walls (along X, thickness along Z = wallT) with punched Z-axis pin holes
  const longWallShape = createRoundedRectShape(w, h, 0.4);
  for (let i = 0; i < longHoleCount; i++) {
    const hole = new THREE.Path();
    hole.absarc((i - longOffset) * STUD_PITCH, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
    longWallShape.holes.push(hole);
  }
  const longWallTemplate = new THREE.ExtrudeGeometry(longWallShape, {
    depth: wallT,
    bevelEnabled: false,
    curveSegments: 16,
  });
  longWallTemplate.translate(0, 0, -wallT / 2);
  const wallZOffset = d / 2 - wallT / 2;
  const frontWall = longWallTemplate.clone();
  frontWall.translate(0, 0, wallZOffset);
  const backWall = longWallTemplate.clone();
  backWall.translate(0, 0, -wallZOffset);
  longWallTemplate.dispose();
  parts.push(frontWall, backWall);

  // Left & right short inner walls (along Z between front & back walls) with punched X-axis pin holes
  const shortSpan = Math.max(4, d - 2 * wallT + 0.2);
  const shortHoleCount = Math.max(1, widthStuds - 1);
  const shortOffset = (shortHoleCount - 1) / 2;
  const shortWallShape = createRoundedRectShape(shortSpan, h, 0.25);
  for (let j = 0; j < shortHoleCount; j++) {
    const hz = (j - shortOffset) * STUD_PITCH;
    if (Math.abs(hz) < shortSpan / 2 - 2.0) {
      const hole = new THREE.Path();
      hole.absarc(hz, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
      shortWallShape.holes.push(hole);
    }
  }
  const shortWallDepth = wallT;
  const shortWallTemplate = new THREE.ExtrudeGeometry(shortWallShape, {
    depth: shortWallDepth,
    bevelEnabled: false,
    curveSegments: 14,
  });
  shortWallTemplate.translate(0, 0, -shortWallDepth / 2);
  shortWallTemplate.rotateY(Math.PI / 2);
  const wallXOffset = w / 2 - wallT / 2;
  const leftWall = shortWallTemplate.clone();
  leftWall.translate(-wallXOffset, 0, 0);
  const rightWall = shortWallTemplate.clone();
  rightWall.translate(wallXOffset, 0, 0);
  shortWallTemplate.dispose();
  parts.push(leftWall, rightWall);

  for (const c of def.connectors) {
    if (c.type !== 'STUD') continue;
    const stud = new THREE.CylinderGeometry(2.4, 2.4, 1.7, 14);
    stud.translate(c.localPosition[0], h / 2 + 0.85, c.localPosition[2]);
    parts.push(stud);
  }
  return mergeNormalized(parts);
}

// ---------- Pins, Bushes & Axles ----------

function createPinGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const kind = def.geometrySpec?.kind ?? 'pin_standard';
  const hasStop = Boolean(def.geometrySpec?.hasStop);

  if (kind === 'pin_with_axle') {
    const variant = def.geometrySpec?.variant;
    const shaftR = Math.max(1.2, 2.34 - insetMm);
    if (variant === 'axle_pin_3L_1a') {
      const pinPart = new THREE.CylinderGeometry(shaftR, shaftR, 15.6 - insetMm, insetMm > 0 ? 10 : 20);
      pinPart.rotateX(Math.PI / 2);
      pinPart.translate(0, 0, -4);
      const collar = new THREE.CylinderGeometry(3.0 - insetMm, 3.0 - insetMm, 1.4, 16);
      collar.rotateX(Math.PI / 2);
      collar.translate(0, 0, 3.8);
      const axlePart = createAxleMeshRaw(1, insetMm);
      axlePart.translate(0, 0, 8);
      return mergeNormalized([pinPart, collar, axlePart]);
    }
    if (variant === 'axle_pin_3L_2a') {
      const pinPart = new THREE.CylinderGeometry(shaftR, shaftR, 7.6 - insetMm, insetMm > 0 ? 10 : 20);
      pinPart.rotateX(Math.PI / 2);
      pinPart.translate(0, 0, -8);
      const collar = new THREE.CylinderGeometry(3.0 - insetMm, 3.0 - insetMm, 1.4, 16);
      collar.rotateX(Math.PI / 2);
      collar.translate(0, 0, -4);
      const axlePart = createAxleMeshRaw(2, insetMm);
      axlePart.translate(0, 0, 4);
      return mergeNormalized([pinPart, collar, axlePart]);
    }

    const halfLen = 4.0 - insetMm;
    const pinPts = [
      new THREE.Vector2(0, -8 + insetMm),
      new THREE.Vector2(shaftR, -8 + insetMm),
      new THREE.Vector2(shaftR, -0.45),
      new THREE.Vector2(3.0 - insetMm, -0.45),
      new THREE.Vector2(3.0 - insetMm, 0.45),
      new THREE.Vector2(0, 0.45),
    ];
    const pinHalf = new THREE.LatheGeometry(pinPts, insetMm > 0 ? 12 : 24);
    pinHalf.rotateX(Math.PI / 2);

    const axleHalf = createAxleMeshRaw(1, insetMm);
    axleHalf.translate(0, 0, halfLen);
    return mergeNormalized([pinHalf, axleHalf]);
  }

  if (kind === 'pin_bar_holder') {
    const shaftR = Math.max(1.2, 2.34 - insetMm);
    const lipR = Math.max(1.3, 2.48 - insetMm);
    const grooveR = Math.max(1.1, 2.12 - insetMm);
    const collarR = Math.max(1.5, 3.0 - insetMm);
    const pinPts = [
      new THREE.Vector2(0, -8 + insetMm),
      new THREE.Vector2(shaftR - 0.4, -8 + insetMm),
      new THREE.Vector2(lipR, -7.4),
      new THREE.Vector2(lipR, -6.7),
      new THREE.Vector2(grooveR, -6.5),
      new THREE.Vector2(shaftR, -5.8),
      new THREE.Vector2(shaftR, -0.5),
      new THREE.Vector2(collarR, -0.5),
      new THREE.Vector2(collarR, 0.5),
      new THREE.Vector2(0, 0.5),
    ];
    const pinPart = new THREE.LatheGeometry(pinPts, insetMm > 0 ? 12 : 22);
    pinPart.rotateX(Math.PI / 2);

    const holeConn = def.connectors.find((c) => c.type === 'PIN_HOLE');
    const holderPos = holeConn?.localPosition ?? [0, 0, 0.5 * STUD_PITCH];
    const holderBarrel = buildHollowBarrelGeometry(
      Math.max(2.4, 3.7 - insetMm),
      HOLE_RADIUS + insetMm * 0.4,
      Math.max(2.0, 7.2 - insetMm * 2),
      insetMm,
      false,
    );
    const q = holeConn
      ? buildConnectorBasisQuaternion(holeConn.localDirection, holeConn.localUp)
      : new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    holderBarrel.applyQuaternion(q);
    holderBarrel.translate(holderPos[0], holderPos[1], holderPos[2]);

    const neckLen = Math.max(1.0, Math.abs(holderPos[2]) - 2.6);
    const neck = new THREE.CylinderGeometry(2.6 - insetMm * 0.5, 2.6 - insetMm * 0.5, neckLen, 14);
    neck.rotateX(Math.PI / 2);
    neck.translate(0, 0, Math.sign(holderPos[2] || 1) * (neckLen / 2 + 0.3));
    return mergeNormalized([pinPart, neck, holderBarrel]);
  }

  if (def.geometrySpec?.variant === 'center_pin_hole') {
    const shaftR = Math.max(1.2, 2.34 - insetMm);
    const lipR = Math.max(1.3, 2.48 - insetMm);
    const grooveR = Math.max(1.1, 2.12 - insetMm);
    const collarR = Math.max(1.5, 3.05 - insetMm);
    const halfLen = 12 - insetMm;

    const buildPinEnd = (sign: 1 | -1) => {
      const pts = [
        new THREE.Vector2(0, 3.2),
        new THREE.Vector2(collarR, 3.2),
        new THREE.Vector2(collarR, 4.1),
        new THREE.Vector2(shaftR, 4.1),
        new THREE.Vector2(shaftR, halfLen - 2.1),
        new THREE.Vector2(grooveR, halfLen - 1.45),
        new THREE.Vector2(lipR, halfLen - 1.25),
        new THREE.Vector2(lipR, halfLen - 0.55),
        new THREE.Vector2(shaftR - 0.45, halfLen),
        new THREE.Vector2(0, halfLen),
      ];
      const g = new THREE.LatheGeometry(pts, insetMm > 0 ? 12 : 24);
      g.rotateX(sign > 0 ? Math.PI / 2 : -Math.PI / 2);
      return g;
    };

    const centerBarrel = buildHollowBarrelGeometry(
      Math.max(2.5, 3.75 - insetMm),
      HOLE_RADIUS + insetMm * 0.4,
      Math.max(2.0, 7.6 - insetMm * 2),
      insetMm,
      false,
    );
    centerBarrel.rotateX(-Math.PI / 2);
    return mergeNormalized([centerBarrel, buildPinEnd(1), buildPinEnd(-1)]);
  }

  if (kind === 'pin_half') {
    const variant = def.geometrySpec?.variant;
    const shaftR = Math.max(1.2, 2.34 - insetMm);
    const isExtendedPin = variant === 'three_quarter' || variant === 'pin_1_5L';
    const pts = isExtendedPin
      ? [
          new THREE.Vector2(0, -8.0 + insetMm),
          new THREE.Vector2(shaftR - 0.3, -8.0 + insetMm),
          new THREE.Vector2(shaftR, -7.2),
          new THREE.Vector2(shaftR, -0.5),
          new THREE.Vector2(3.0 - insetMm, -0.5),
          new THREE.Vector2(3.0 - insetMm, 0.5),
          new THREE.Vector2(shaftR, 0.5),
          new THREE.Vector2(shaftR, 3.3),
          new THREE.Vector2(shaftR - 0.3, 4.0 - insetMm),
          new THREE.Vector2(0, 4.0 - insetMm),
        ]
      : [
          // 1L beam pin side (-8.0 to -0.5) + stop collar (-0.5 to +0.5) + plate stud (+0.5 to +2.3)
          new THREE.Vector2(0, -8.0 + insetMm),
          new THREE.Vector2(shaftR - 0.3, -8.0 + insetMm),
          new THREE.Vector2(shaftR, -7.2),
          new THREE.Vector2(shaftR, -0.5),
          new THREE.Vector2(3.0 - insetMm, -0.5),
          new THREE.Vector2(3.0 - insetMm, 0.5),
          new THREE.Vector2(Math.max(1.5, 2.4 - insetMm), 0.5),
          new THREE.Vector2(Math.max(1.5, 2.4 - insetMm), Math.max(1.2, 2.3 - insetMm)),
          new THREE.Vector2(0, Math.max(1.2, 2.3 - insetMm)),
        ];
    const g = new THREE.LatheGeometry(pts, insetMm > 0 ? 12 : 24);
    g.rotateX(Math.PI / 2);
    g.computeVertexNormals();
    return g;
  }

  if (kind === 'pin_towball') {
    const shaftR = Math.max(1.2, 2.34 - insetMm);
    const pts = [
      new THREE.Vector2(0, -8.0 + insetMm),
      new THREE.Vector2(shaftR, -8.0 + insetMm),
      new THREE.Vector2(shaftR, -0.6),
      new THREE.Vector2(3.0 - insetMm, -0.6),
      new THREE.Vector2(3.0 - insetMm, 0.6),
      new THREE.Vector2(1.7 - insetMm * 0.4, 0.6),
      new THREE.Vector2(1.7 - insetMm * 0.4, 2.6),
      new THREE.Vector2(0, 2.6),
    ];
    const stem = new THREE.LatheGeometry(pts, insetMm > 0 ? 12 : 24);
    stem.rotateX(Math.PI / 2);
    const ball = new THREE.SphereGeometry(Math.max(1.8, 3.15 - insetMm), 20, 16);
    ball.translate(0, 0, 5.2);
    return mergeNormalized([stem, ball]);
  }

  // Standard 2L / 3L / 3L-stop / 3L-bush pins
  const lengthStuds = def.lengthStuds;
  const variant = def.geometrySpec?.variant;
  const halfLen = Math.max(2, (lengthStuds * STUD_PITCH) / 2 - insetMm);
  const shaftR = Math.max(1.2, 2.34 - insetMm);
  const lipR = Math.max(1.3, 2.48 - insetMm);
  const grooveR = Math.max(1.1, 2.12 - insetMm);
  const collarR = Math.max(1.5, 3.0 - insetMm);
  const endStopR =
    variant === 'long_bush'
      ? Math.max(2.0, 3.6 - insetMm)
      : hasStop
        ? Math.max(1.8, 3.6 - insetMm)
        : shaftR - 0.45;

  let points: THREE.Vector2[];
  const boreR = insetMm === 0 ? 1.55 : 0;
  const boreDepth = 2.8;
  if (lengthStuds >= 3) {
    points = [
      ...(boreR > 0 && !hasStop && variant !== 'long_bush'
        ? [
            new THREE.Vector2(0, -halfLen + boreDepth),
            new THREE.Vector2(boreR, -halfLen + boreDepth),
            new THREE.Vector2(boreR, -halfLen),
          ]
        : [new THREE.Vector2(0, -halfLen)]),
      new THREE.Vector2(endStopR, -halfLen),
      ...(variant === 'long_bush'
        ? [
            new THREE.Vector2(endStopR, -halfLen + 7.2),
            new THREE.Vector2(shaftR, -halfLen + 7.2),
          ]
        : hasStop
          ? [
              new THREE.Vector2(endStopR, -halfLen + 1.2),
              new THREE.Vector2(shaftR, -halfLen + 1.2),
            ]
          : [
              new THREE.Vector2(lipR, -halfLen + 0.6),
              new THREE.Vector2(lipR, -halfLen + 1.3),
              new THREE.Vector2(grooveR, -halfLen + 1.5),
              new THREE.Vector2(shaftR, -halfLen + 2.2),
            ]),
      new THREE.Vector2(shaftR, -4.45),
      new THREE.Vector2(collarR, -4.45),
      new THREE.Vector2(collarR, -3.55),
      new THREE.Vector2(shaftR, -3.55),
      new THREE.Vector2(shaftR, halfLen - 2.2),
      new THREE.Vector2(grooveR, halfLen - 1.5),
      new THREE.Vector2(lipR, halfLen - 1.3),
      new THREE.Vector2(lipR, halfLen - 0.6),
      new THREE.Vector2(shaftR - 0.35, halfLen),
      ...(boreR > 0
        ? [
            new THREE.Vector2(boreR, halfLen),
            new THREE.Vector2(boreR, halfLen - boreDepth),
            new THREE.Vector2(0, halfLen - boreDepth),
          ]
        : [new THREE.Vector2(0, halfLen)]),
    ];
  } else {
    points = [
      ...(boreR > 0
        ? [
            new THREE.Vector2(0, -halfLen + boreDepth),
            new THREE.Vector2(boreR, -halfLen + boreDepth),
            new THREE.Vector2(boreR, -halfLen),
          ]
        : [new THREE.Vector2(0, -halfLen)]),
      new THREE.Vector2(shaftR - 0.35, -halfLen),
      new THREE.Vector2(lipR, -halfLen + 0.55),
      new THREE.Vector2(lipR, -halfLen + 1.25),
      new THREE.Vector2(grooveR, -halfLen + 1.45),
      new THREE.Vector2(shaftR, -halfLen + 2.1),
      new THREE.Vector2(shaftR, -0.65),
      new THREE.Vector2(collarR, -0.65),
      new THREE.Vector2(collarR, 0.65),
      new THREE.Vector2(shaftR, 0.65),
      new THREE.Vector2(shaftR, halfLen - 2.1),
      new THREE.Vector2(grooveR, halfLen - 1.45),
      new THREE.Vector2(lipR, halfLen - 1.25),
      new THREE.Vector2(lipR, halfLen - 0.55),
      new THREE.Vector2(shaftR - 0.35, halfLen),
      ...(boreR > 0
        ? [
            new THREE.Vector2(boreR, halfLen),
            new THREE.Vector2(boreR, halfLen - boreDepth),
            new THREE.Vector2(0, halfLen - boreDepth),
          ]
        : [new THREE.Vector2(0, halfLen)]),
    ];
  }

  const geometry = new THREE.LatheGeometry(points, insetMm > 0 ? 14 : 32);
  geometry.rotateX(Math.PI / 2);
  geometry.computeVertexNormals();
  return geometry;
}

function createBushGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const isSpacer = Boolean(def.geometrySpec?.isSpacer) || def.geometrySpec?.holeType === 'PIN_HOLE';
  const isToothed = def.geometrySpec?.variant === 'toothed';
  const lengthStuds = def.lengthStuds || 1;
  const thin = Boolean(def.geometrySpec?.thin) || lengthStuds <= 0.6;
  const halfLen = Math.max(1.2, (lengthStuds * STUD_PITCH) / 2 - insetMm);
  const defaultOuterR = ((def.geometrySpec?.outerDiameterStuds ?? 0.9) * STUD_PITCH) / 2;
  const outerR = Math.max(2.6, defaultOuterR - insetMm);
  const waistR = Math.max(2.4, outerR - 0.5);

  const outerShape = new THREE.Shape();
  if (isToothed && insetMm === 0) {
    const toothCount = 8;
    const valleyR = Math.max(2.6, outerR - 0.65);
    const tipR = outerR + 0.25;
    const step = (Math.PI * 2) / toothCount;
    for (let i = 0; i < toothCount; i++) {
      const a0 = i * step;
      const a1 = a0 + step * 0.22;
      const a2 = a0 + step * 0.5;
      const a3 = a0 + step * 0.78;
      if (i === 0) outerShape.moveTo(valleyR * Math.cos(a0), valleyR * Math.sin(a0));
      else outerShape.lineTo(valleyR * Math.cos(a0), valleyR * Math.sin(a0));
      outerShape.lineTo(tipR * Math.cos(a1), tipR * Math.sin(a1));
      outerShape.lineTo(tipR * Math.cos(a2), tipR * Math.sin(a2));
      outerShape.lineTo(valleyR * Math.cos(a3), valleyR * Math.sin(a3));
    }
    outerShape.closePath();
  } else {
    outerShape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
  }
  if (isSpacer) {
    const hole = new THREE.Path();
    hole.absarc(0, 0, HOLE_RADIUS + insetMm * 0.55, 0, Math.PI * 2, true);
    outerShape.holes.push(hole);
  } else {
    outerShape.holes.push(createCrossAxlePath(insetMm));
  }

  const bevel = insetMm > 0 ? 0.05 : 0.22;
  const depth = Math.max(0.8, halfLen * 2 - bevel * 2);
  const endFlange = new THREE.ExtrudeGeometry(outerShape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: insetMm > 0 ? 0.05 : 0.16,
    bevelSegments: 2,
    curveSegments: 22,
  });
  endFlange.translate(0, 0, -depth / 2);

  if (insetMm > 0 || thin || isSpacer) return endFlange;

  const waistShape = new THREE.Shape();
  waistShape.absarc(0, 0, waistR, 0, Math.PI * 2, false);
  waistShape.holes.push(createCrossAxlePath());
  const waist = new THREE.ExtrudeGeometry(waistShape, {
    depth: 3.2,
    bevelEnabled: false,
    curveSegments: 22,
  });
  waist.translate(0, 0, -1.6);
  return mergeNormalized([endFlange, waist]);
}

function createAxleMeshRaw(lengthStuds: number, insetMm: number): THREE.BufferGeometry {
  const arm = Math.max(0.45, 0.88 - insetMm * 0.35);
  const outer = Math.max(1.3, 2.35 - insetMm);
  const tipArcR = arm;
  const straightOuter = Math.max(arm + 0.1, outer - tipArcR);

  const shape = new THREE.Shape();
  shape.moveTo(-arm, straightOuter);
  shape.absarc(0, straightOuter, tipArcR, Math.PI, 0, true);
  shape.lineTo(arm, arm);
  shape.lineTo(straightOuter, arm);
  shape.absarc(straightOuter, 0, tipArcR, Math.PI / 2, -Math.PI / 2, true);
  shape.lineTo(arm, -arm);
  shape.lineTo(arm, -straightOuter);
  shape.absarc(0, -straightOuter, tipArcR, 0, Math.PI, true);
  shape.lineTo(-arm, -arm);
  shape.lineTo(-straightOuter, -arm);
  shape.absarc(-straightOuter, 0, tipArcR, -Math.PI / 2, Math.PI / 2, true);
  shape.lineTo(-arm, arm);
  shape.closePath();

  const totalLen = Math.max(3, lengthStuds * STUD_PITCH - insetMm * 2);
  const bevel = insetMm > 0 ? 0.05 : 0.25;
  const depth = totalLen - bevel * 2;
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: insetMm > 0 ? 0.04 : 0.12,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geometry.translate(0, 0, -depth / 2);
  geometry.computeVertexNormals();
  return geometry;
}

function createAxleGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const body = createAxleMeshRaw(def.lengthStuds, insetMm);
  const variant = def.geometrySpec?.variant;
  const halfLen = (def.lengthStuds * STUD_PITCH) / 2;

  if (variant === 'stud_end') {
    const stud = new THREE.CylinderGeometry(2.4, 2.4, 2.0, 16);
    stud.rotateX(Math.PI / 2);
    stud.translate(0, 0, -halfLen - 1.0);
    return mergeNormalized([body, stud]);
  }
  if (variant === 'center_stop') {
    // Authentic LEGO 32209 (5.5L): stop collar located 1.0L (8.0mm) from the short end
    const collarThickness = 1.6;
    const stopZ = -halfLen + STUD_PITCH + collarThickness / 2;
    const ring = new THREE.CylinderGeometry(
      Math.max(1.8, 3.15 - insetMm),
      Math.max(1.8, 3.15 - insetMm),
      collarThickness,
      20,
    );
    ring.rotateX(Math.PI / 2);
    ring.translate(0, 0, stopZ);
    return mergeNormalized([body, ring]);
  }
  if (!def.geometrySpec?.hasStop) return body;

  const stopCap = new THREE.CylinderGeometry(
    Math.max(1.8, 3.1 - insetMm),
    Math.max(1.8, 3.1 - insetMm),
    1.4,
    20,
  );
  stopCap.rotateX(Math.PI / 2);
  stopCap.translate(0, 0, -halfLen + 0.7);
  return mergeNormalized([body, stopCap]);
}

// ---------- Connectors ----------

function buildConnectorBasisQuaternion(
  dir: [number, number, number],
  up?: [number, number, number],
): THREE.Quaternion {
  const zAxis = new THREE.Vector3(dir[0], dir[1], dir[2]);
  if (zAxis.lengthSq() < 1e-8) zAxis.set(0, 0, 1);
  else zAxis.normalize();

  const upHint = new THREE.Vector3(...(up ?? [0, 1, 0]));
  const xAxis = new THREE.Vector3().crossVectors(upHint, zAxis);
  if (xAxis.lengthSq() < 1e-8) {
    const alt = Math.abs(zAxis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    xAxis.crossVectors(alt, zAxis);
  }
  xAxis.normalize();
  const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis),
  );
}

function buildHollowBarrelGeometry(
  outerR: number,
  innerR: number,
  depth: number,
  insetMm: number,
  isAxleHole: boolean,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, Math.max(1.8, outerR), 0, Math.PI * 2, false);
  if (isAxleHole) {
    shape.holes.push(createCrossAxlePath(insetMm));
  } else {
    const hole = new THREE.Path();
    hole.absarc(0, 0, Math.min(outerR - 0.5, innerR), 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  const bevel = insetMm > 0 ? 0.04 : 0.16;
  const extrudeDepth = Math.max(1.2, depth - bevel * 2);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: insetMm === 0,
    bevelThickness: bevel,
    bevelSize: insetMm > 0 ? 0 : 0.12,
    bevelSegments: 1,
    curveSegments: insetMm > 0 ? 12 : 20,
  });
  geom.translate(0, 0, -extrudeDepth / 2);
  return geom;
}

function buildFrictionPinShaft(lengthMm: number, insetMm: number): THREE.BufferGeometry {
  const len = Math.max(4.0, lengthMm - insetMm * 2);
  const half = len / 2;
  const shaftR = Math.max(1.2, 2.34 - insetMm);
  const lipR = Math.max(1.3, 2.48 - insetMm);
  const grooveR = Math.max(1.1, 2.12 - insetMm);
  const collarR = Math.max(1.5, 2.95 - insetMm);

  const pts = [
    new THREE.Vector2(0, -half),
    new THREE.Vector2(collarR, -half),
    new THREE.Vector2(collarR, -half + 1.0),
    new THREE.Vector2(shaftR, -half + 1.0),
    new THREE.Vector2(shaftR, half - 2.0),
    new THREE.Vector2(grooveR, half - 1.45),
    new THREE.Vector2(lipR, half - 1.25),
    new THREE.Vector2(lipR, half - 0.55),
    new THREE.Vector2(shaftR - 0.45, half),
    new THREE.Vector2(0, half),
  ];
  const g = new THREE.LatheGeometry(pts, insetMm > 0 ? 10 : 18);
  g.rotateX(Math.PI / 2);
  return g;
}

function createAxleJoinerGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const len = def.lengthStuds * STUD_PITCH - insetMm * 2;
  const outerR = Math.max(2.4, 3.7 - insetMm);
  const hasMidPinHole = def.connectors.some((c) => c.type === 'PIN_HOLE');

  if (hasMidPinHole) {
    // Open center perpendicular PIN_HOLE barrel + coaxial AXLE_HOLE sleeves on -Z / +Z
    const midBarrel = buildHollowBarrelGeometry(
      outerR,
      HOLE_RADIUS + insetMm * 0.4,
      Math.max(2.2, 7.6 - insetMm * 2),
      insetMm,
      false,
    );
    midBarrel.rotateX(-Math.PI / 2);

    const endDepth = Math.max(2.5, (len - 7.6) / 2);
    const offsetZ = 3.8 + endDepth / 2;
    const sleevePos = buildHollowBarrelGeometry(outerR, HOLE_RADIUS, endDepth, insetMm, true);
    sleevePos.translate(0, 0, offsetZ);
    const sleeveNeg = buildHollowBarrelGeometry(outerR, HOLE_RADIUS, endDepth, insetMm, true);
    sleeveNeg.translate(0, 0, -offsetZ);
    return mergeNormalized([midBarrel, sleeveNeg, sleevePos]);
  }

  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
  shape.holes.push(createCrossAxlePath(insetMm));

  const bevel = insetMm > 0 ? 0.05 : 0.2;
  const depth = len - bevel * 2;
  const body = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: insetMm > 0 ? 0.04 : 0.14,
    bevelSegments: 1,
    curveSegments: 22,
  });
  body.translate(0, 0, -depth / 2);

  if (def.geometrySpec?.grooved && insetMm === 0) {
    const collar = new THREE.TorusGeometry(outerR - 0.12, 0.28, 8, 24);
    return mergeNormalized([body, collar]);
  }
  return body;
}

function createAngleConnectorGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const angleDeg = def.geometrySpec?.angleDeg ?? 180;
  const rad = (angleDeg * Math.PI) / 180;
  const rHub = Math.max(2.5, 3.8 - insetMm);

  const isAxleCenter = def.geometrySpec?.variant === 'axle_center';
  const hub = buildHollowBarrelGeometry(
    rHub,
    HOLE_RADIUS + insetMm * 0.45,
    Math.max(3, 7.6 - insetMm * 2),
    insetMm,
    isAxleCenter,
  );

  // Sleeve 1 points along -X centered on STUD_PITCH (-8mm)
  const sleeveLen = 8.4 - insetMm;
  const sleeve1 = buildHollowBarrelGeometry(
    Math.max(2.3, 3.65 - insetMm),
    HOLE_RADIUS,
    sleeveLen,
    insetMm,
    true,
  );
  sleeve1.rotateY(-Math.PI / 2);
  sleeve1.translate(-STUD_PITCH + 0.4, 0, 0);

  // Angle Connector #1 (32013) is single-ended (-X sleeve only)
  if (angleDeg <= 0.01) {
    return mergeNormalized([hub, sleeve1]);
  }

  // Sleeve 2 forms interior angle `angleDeg` with sleeve 1 (-X)
  const dir2Angle = Math.PI - rad;
  const sleeve2 = buildHollowBarrelGeometry(
    Math.max(2.3, 3.65 - insetMm),
    HOLE_RADIUS,
    sleeveLen,
    insetMm,
    true,
  );
  sleeve2.rotateY(Math.PI / 2);
  sleeve2.rotateZ(dir2Angle);
  sleeve2.translate((STUD_PITCH - 0.4) * Math.cos(dir2Angle), (STUD_PITCH - 0.4) * Math.sin(dir2Angle), 0);

  return mergeNormalized([hub, sleeve1, sleeve2]);
}

function createConnectorDrivenGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const rOuter = Math.max(2.2, 3.75 - insetMm);
  const holeDepth = Math.max(2.0, 7.6 - insetMm * 2);
  const parts: THREE.BufferGeometry[] = [];
  const anchors: { pos: THREE.Vector3; radius: number; isHole: boolean }[] = [];

  for (const conn of def.connectors) {
    const pos = new THREE.Vector3(...conn.localPosition);
    const q = buildConnectorBasisQuaternion(conn.localDirection, conn.localUp);

    if (conn.type === 'PIN_HOLE' || conn.type === 'AXLE_HOLE') {
      const barrel = buildHollowBarrelGeometry(
        rOuter,
        HOLE_RADIUS + insetMm * 0.4,
        holeDepth,
        insetMm,
        conn.type === 'AXLE_HOLE',
      );
      barrel.applyQuaternion(q);
      barrel.translate(pos.x, pos.y, pos.z);
      parts.push(barrel);
      anchors.push({ pos, radius: rOuter, isHole: true });
    } else if (conn.type === 'PIN') {
      if (conn.id.includes('ball')) {
        const stem = new THREE.CylinderGeometry(1.7 - insetMm * 0.4, 1.7 - insetMm * 0.4, 4.2, 12);
        stem.rotateX(Math.PI / 2);
        stem.translate(0, 0, -2.0);
        stem.applyQuaternion(q);
        stem.translate(pos.x, pos.y, pos.z);
        const ball = new THREE.SphereGeometry(Math.max(1.8, 3.0 - insetMm), 16, 12);
        ball.translate(pos.x, pos.y, pos.z);
        parts.push(stem, ball);
        anchors.push({ pos: pos.clone().addScaledVector(new THREE.Vector3(...conn.localDirection).normalize(), -4.0), radius: 2.6, isHole: false });
      } else {
        const pinLen = conn.length ?? STUD_PITCH;
        const shaft = buildFrictionPinShaft(pinLen, insetMm);
        shaft.applyQuaternion(q);
        shaft.translate(pos.x, pos.y, pos.z);
        parts.push(shaft);
        const baseAnchor = pos
          .clone()
          .addScaledVector(new THREE.Vector3(...conn.localDirection).normalize(), -pinLen * 0.45);
        anchors.push({ pos: baseAnchor, radius: 2.4, isHole: false });
      }
    } else if (conn.type === 'AXLE') {
      const axLenStuds = (conn.length ?? STUD_PITCH) / STUD_PITCH;
      const shaft = createAxleMeshRaw(axLenStuds, insetMm);
      shaft.applyQuaternion(q);
      shaft.translate(pos.x, pos.y, pos.z);
      parts.push(shaft);
      const baseAnchor = pos
        .clone()
        .addScaledVector(new THREE.Vector3(...conn.localDirection).normalize(), -(axLenStuds * STUD_PITCH) * 0.45);
      anchors.push({ pos: baseAnchor, radius: 2.4, isHole: false });
    }
  }

  // Add central hub if all anchors are radial arms away from origin (e.g. 3-way 120° hub)
  if (
    anchors.length >= 2 &&
    anchors.every((a) => a.pos.length() > 4.5) &&
    def.geometrySpec?.kind === 'multi_hub'
  ) {
    const centerHub = new THREE.CylinderGeometry(rOuter, rOuter, holeDepth, 18);
    centerHub.rotateX(Math.PI / 2);
    parts.push(centerHub);
    anchors.push({ pos: new THREE.Vector3(0, 0, 0), radius: rOuter, isHole: false });
  }

  // Build trimmed structural ribs via Minimum Spanning Tree so holes stay 100% open
  if (anchors.length >= 2) {
    const n = anchors.length;
    const inTree = new Array<boolean>(n).fill(false);
    inTree[0] = true;
    const connectedPairs: [number, number][] = [];

    for (let step = 1; step < n; step++) {
      let bestU = -1;
      let bestV = -1;
      let bestD = Infinity;
      for (let i = 0; i < n; i++) {
        if (!inTree[i]) continue;
        for (let j = 0; j < n; j++) {
          if (inTree[j]) continue;
          const d = anchors[i].pos.distanceTo(anchors[j].pos);
          if (d < bestD) {
            bestD = d;
            bestU = i;
            bestV = j;
          }
        }
      }
      if (bestU >= 0 && bestV >= 0) {
        inTree[bestV] = true;
        connectedPairs.push([bestU, bestV]);
      }
    }

    const zDir = new THREE.Vector3(0, 0, 1);
    for (const [i, j] of connectedPairs) {
      const a = anchors[i];
      const b = anchors[j];
      const delta = b.pos.clone().sub(a.pos);
      const dist = delta.length();
      if (dist < 0.5) continue;
      const trimA = a.isHole ? Math.min(a.radius * 0.9, dist * 0.4) : 0.4;
      const trimB = b.isHole ? Math.min(b.radius * 0.9, dist * 0.4) : 0.4;
      const segLen = dist - trimA - trimB;
      if (segLen <= 0.35) continue;

      const ribW = Math.max(1.8, 5.2 - insetMm * 2);
      const rib = new THREE.BoxGeometry(ribW, ribW, segLen + 0.6);
      const dir = delta.clone().normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(zDir, dir);
      rib.applyQuaternion(q);
      const mid = a.pos
        .clone()
        .addScaledVector(dir, trimA + segLen / 2);
      rib.translate(mid.x, mid.y, mid.z);
      parts.push(rib);
    }
  }

  if (parts.length === 0) {
    return new THREE.BoxGeometry(7.2, 7.2, 7.2);
  }
  return mergeNormalized(parts);
}

function createFlangedAxleBarrel(
  insetMm: number,
  axis: 'X' | 'Y' | 'Z',
  lengthMm = 7.8,
): THREE.BufferGeometry {
  // Authentic flanged perpendicular axle barrel matching official LEGO 42003 / 32291 / 6536 / 32184 photos:
  // End flange rings (r=3.85mm) + waisted center sleeve (r=3.25mm) + punched cross-axle bore
  const rFlange = Math.max(2.2, 3.85 - insetMm);
  const rWaist = Math.max(1.9, 3.25 - insetMm);
  const len = Math.max(2.4, lengthMm - insetMm * 2);
  const flangeT = Math.min(1.5, len * 0.22);

  const buildRing = (r: number, depth: number, zCenter: number) => {
    const s = new THREE.Shape();
    s.absarc(0, 0, r, 0, Math.PI * 2, false);
    if (insetMm === 0) s.holes.push(createCrossAxlePath(0));
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: insetMm > 0 ? 10 : 28 });
    g.translate(0, 0, zCenter - depth / 2);
    return g;
  };

  const fA = buildRing(rFlange, flangeT, -(len - flangeT) / 2);
  const mid = buildRing(rWaist, Math.max(0.8, len - flangeT * 2), 0);
  const fB = buildRing(rFlange, flangeT, (len - flangeT) / 2);
  const barrel = mergeNormalized([fA, mid, fB]);
  if (axis === 'Y') barrel.rotateX(-Math.PI / 2);
  else if (axis === 'X') barrel.rotateY(Math.PI / 2);
  return barrel;
}

function createCrossBlock6536Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 6536 (6261372): counterbored Z pin barrel at (0,0,0) + flanged Y axle barrel at (8,0,0)
  const rOuter = Math.max(2.3, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const pinShape = new THREE.Shape();
  pinShape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const pinBarrel = createExtrudedWithCounterbores(pinShape, insetMm === 0 ? [[0, 0]] : [], [], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 28,
  });
  const axleBarrel = createFlangedAxleBarrel(insetMm, 'Y', depth);
  axleBarrel.translate(STUD_PITCH, 0, 0);

  const cheekTop = new THREE.BoxGeometry(6.8, 1.4, depth - 0.1);
  cheekTop.translate(STUD_PITCH / 2, rOuter - 0.7, 0);
  const cheekBot = cheekTop.clone();
  cheekBot.translate(0, -(rOuter - 0.7) * 2, 0);
  return mergeNormalized([pinBarrel, axleBarrel, cheekTop, cheekBot]);
}

function createCrossBlock42003Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 42003 (6259824): 2 fused counterbored Z pin barrels at (-8,0,0) & (0,0,0) + flanged Y axle barrel at (+8,0,0)
  const rOuter = Math.max(2.3, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const pinShape = createStadiumShape(STUD_PITCH / 2, rOuter);
  const pinBeam = createExtrudedWithCounterbores(
    pinShape,
    insetMm === 0
      ? [
          [-STUD_PITCH / 2, 0],
          [STUD_PITCH / 2, 0],
        ]
      : [],
    [],
    depth,
    { insetMm, curveSegments: insetMm > 0 ? 10 : 28 },
  );
  pinBeam.translate(-STUD_PITCH / 2, 0, 0);

  const axleBarrel = createFlangedAxleBarrel(insetMm, 'Y', depth);
  axleBarrel.translate(STUD_PITCH, 0, 0);

  const cheekTop = new THREE.BoxGeometry(8.2, 1.5, depth - 0.1);
  cheekTop.translate(STUD_PITCH / 2, rOuter - 0.75, 0);
  const cheekBot = cheekTop.clone();
  cheekBot.translate(0, -(rOuter - 0.75) * 2, 0);
  return mergeNormalized([pinBeam, axleBarrel, cheekTop, cheekBot]);
}

function createCrossBlock32184Geometry(
  insetMm: number,
  mode: 'apa' | 'pap',
  extraTopPin = false,
): THREE.BufferGeometry {
  // Authentic LEGO 32184 (Axle/Pin/Axle or Pin/Axle/Pin variant) with flanged perpendicular axle barrels
  const rOuter = Math.max(2.3, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const parts: THREE.BufferGeometry[] = [];
  const xs = [-STUD_PITCH, 0, STUD_PITCH];
  for (let i = 0; i < 3; i++) {
    const isAxle = mode === 'apa' ? i !== 1 : i === 1;
    if (isAxle) {
      const ab = createFlangedAxleBarrel(insetMm, 'Y', depth);
      ab.translate(xs[i], 0, 0);
      parts.push(ab);
    } else if (extraTopPin && i === 1) {
      const ps = createStadiumShape(STUD_PITCH / 2, rOuter);
      const pb = createExtrudedWithCounterbores(
        ps,
        insetMm === 0
          ? [
              [-STUD_PITCH / 2, 0],
              [STUD_PITCH / 2, 0],
            ]
          : [],
        [],
        depth,
        { insetMm, curveSegments: insetMm > 0 ? 10 : 28 },
      );
      pb.rotateZ(Math.PI / 2);
      pb.translate(0, STUD_PITCH / 2, 0);
      parts.push(pb);
    } else {
      const ps = new THREE.Shape();
      ps.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
      const pb = createExtrudedWithCounterbores(ps, insetMm === 0 ? [[0, 0]] : [], [], depth, {
        insetMm,
        curveSegments: insetMm > 0 ? 10 : 28,
      });
      pb.translate(xs[i], 0, 0);
      parts.push(pb);
    }
  }
  const cheekTop = new THREE.BoxGeometry(2 * STUD_PITCH + 2.0, 1.5, depth - 0.1);
  cheekTop.translate(0, rOuter - 0.75, 0);
  const cheekBot = cheekTop.clone();
  cheekBot.translate(0, -(rOuter - 0.75) * 2, 0);
  parts.push(cheekTop, cheekBot);
  return mergeNormalized(parts);
}

function createCrossBlock32291Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 32291 (4140430 Black): twin fused counterbored Z pin barrels at (+-4, 0, 0) + flanged X axle barrel at (0, -8, 0)
  const rOuter = Math.max(2.3, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const pinShape = createStadiumShape(STUD_PITCH / 2, rOuter);
  const twinPins = createExtrudedWithCounterbores(
    pinShape,
    insetMm === 0
      ? [
          [-STUD_PITCH / 2, 0],
          [STUD_PITCH / 2, 0],
        ]
      : [],
    [],
    depth,
    { insetMm, curveSegments: insetMm > 0 ? 10 : 28 },
  );
  const axleBarrel = createFlangedAxleBarrel(insetMm, 'X', depth);
  axleBarrel.translate(0, -STUD_PITCH, 0);

  const webL = new THREE.BoxGeometry(1.5, 6.4, depth - 0.1);
  webL.translate(-depth / 2 + 0.75, -STUD_PITCH / 2, 0);
  const webR = webL.clone();
  webR.translate(depth - 1.5, 0, 0);
  return mergeNormalized([twinPins, axleBarrel, webL, webR]);
}

function createPerp3L4PinGeometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 48989: 3L counterbored Z pin beam + 4 protruding friction pins at (+-8, +-8, 0) along +-Y
  const rOuter = Math.max(2.3, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const bodyShape = createStadiumShape(STUD_PITCH, rOuter);
  const body = createExtrudedWithCounterbores(
    bodyShape,
    insetMm === 0
      ? [
          [-STUD_PITCH, 0],
          [0, 0],
          [STUD_PITCH, 0],
        ]
      : [],
    [],
    depth,
    { insetMm, curveSegments: insetMm > 0 ? 10 : 24 },
  );
  const parts: THREE.BufferGeometry[] = [body];
  for (const sx of [-STUD_PITCH, STUD_PITCH]) {
    for (const sy of [-1, 1]) {
      const pin = buildFrictionPinShaft(STUD_PITCH, insetMm);
      if (sy > 0) pin.rotateX(-Math.PI / 2);
      else pin.rotateX(Math.PI / 2);
      pin.translate(sx, sy * 7.6, 0);
      parts.push(pin);
    }
  }
  return mergeNormalized(parts);
}

function createBlock39793Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 39793 (39793.dat): 3x3 connector block with 5 Z-axis holes (+) and 4 X-axis corner holes
  const parts: THREE.BufferGeometry[] = [];
  for (let gx = -1; gx <= 1; gx++) {
    for (let gy = -1; gy <= 1; gy++) {
      const isCorner = gx !== 0 && gy !== 0;
      const cell = buildSeamlessFrameCell(
        isCorner ? 'X' : 'Z',
        insetMm,
        {
          negX: gx > -1,
          posX: gx < 1,
          negY: gy > -1,
          posY: gy < 1,
        },
      );
      cell.translate(gx * STUD_PITCH, gy * STUD_PITCH, 0);
      parts.push(cell);
    }
  }
  return mergeNormalized(parts);
}

function createConnL55615Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 55615 (55615.dat): 3x3 L-beam with 5 Z-axis pin holes + 4 protruding friction pins
  const r = Math.max(1.2, BEAM_THICKNESS / 2 - insetMm);
  const depth = Math.max(2.0, BEAM_THICKNESS - insetMm * 2);
  const armX = 2 * STUD_PITCH;
  const armY = 2 * STUD_PITCH;
  const innerCornerR = 2.0;

  const shape = new THREE.Shape();
  shape.moveTo(0, -r);
  shape.lineTo(armX, -r);
  shape.absarc(armX, 0, r, -Math.PI / 2, Math.PI / 2, false);
  shape.lineTo(r + innerCornerR, r);
  shape.absarc(r + innerCornerR, r + innerCornerR, innerCornerR, -Math.PI / 2, Math.PI, true);
  shape.lineTo(r, armY);
  shape.absarc(0, armY, r, 0, Math.PI, false);
  shape.lineTo(-r, 0);
  shape.absarc(0, 0, r, Math.PI, (3 * Math.PI) / 2, false);
  shape.closePath();

  const pinCenters: [number, number][] =
    insetMm === 0
      ? [
          [0, 0],
          [STUD_PITCH, 0],
          [2 * STUD_PITCH, 0],
          [0, STUD_PITCH],
          [0, 2 * STUD_PITCH],
        ]
      : [];
  const body = createExtrudedWithCounterbores(shape, pinCenters, [], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 8 : 24,
  });
  const parts: THREE.BufferGeometry[] = [body];

  for (const px of [STUD_PITCH, 2 * STUD_PITCH]) {
    const pin = buildFrictionPinShaft(STUD_PITCH, insetMm);
    pin.rotateX(Math.PI / 2);
    pin.translate(px, -7.6, 0);
    parts.push(pin);
  }
  for (const py of [STUD_PITCH, 2 * STUD_PITCH]) {
    const pin = buildFrictionPinShaft(STUD_PITCH, insetMm);
    pin.rotateY(-Math.PI / 2);
    pin.translate(-7.6, py, 0);
    parts.push(pin);
  }
  return mergeNormalized(parts);
}

function createToggleDouble87408Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 87408 (87408.dat): twin counterbored Z-axis pin barrels at (±4,0,0) + flanged Y-axis axle barrel at (0,8,0)
  const rOuter = Math.max(2.3, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const pinShape = createStadiumShape(STUD_PITCH / 2, rOuter);
  const twinPins = createExtrudedWithCounterbores(
    pinShape,
    insetMm === 0
      ? [
          [-STUD_PITCH / 2, 0],
          [STUD_PITCH / 2, 0],
        ]
      : [],
    [],
    depth,
    { insetMm, curveSegments: insetMm > 0 ? 10 : 24 },
  );
  const axleBarrel = createFlangedAxleBarrel(insetMm, 'Y', depth);
  axleBarrel.translate(0, STUD_PITCH, 0);

  const cheekF = new THREE.BoxGeometry(Math.max(2.0, depth * 0.92), 6.2, 1.5);
  cheekF.translate(0, STUD_PITCH / 2, depth / 2 - 0.75);
  const cheekB = cheekF.clone();
  cheekB.translate(0, 0, -(depth - 1.5));
  return mergeNormalized([twinPins, axleBarrel, cheekF, cheekB]);
}

function createHub22961Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 22961 (22961.dat): counterbored Z-axis pin barrel at (0,0,0) + 1L cross axle extending along +X
  const rOuter = Math.max(2.2, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const collarShape = new THREE.Shape();
  collarShape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const collar = createExtrudedWithCounterbores(collarShape, insetMm === 0 ? [[0, 0]] : [], [], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 24,
  });
  const axleX = createAxleMeshRaw(1.1, insetMm);
  axleX.rotateY(Math.PI / 2);
  axleX.translate(STUD_PITCH * 0.95, 0, 0);
  const shoulder = new THREE.CylinderGeometry(
    Math.max(1.8, 2.75 - insetMm),
    Math.max(1.8, 3.1 - insetMm),
    1.8,
    18,
  );
  shoulder.rotateZ(-Math.PI / 2);
  shoulder.translate(3.8, 0, 0);
  return mergeNormalized([collar, shoulder, axleX]);
}

function createPin3L2Pin15461Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 15461 (15461.dat): 3L stadium bar with center counterbored Z pin hole + 2 friction pins protruding +Z
  const rOuter = Math.max(2.2, 3.8 - insetMm);
  const depth = Math.max(2.2, 7.6 - insetMm * 2);
  const barShape = createStadiumShape(STUD_PITCH, rOuter);
  const bar = createExtrudedWithCounterbores(barShape, insetMm === 0 ? [[0, 0]] : [], [], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 24,
  });
  const pinL = buildFrictionPinShaft(STUD_PITCH, insetMm);
  pinL.translate(-STUD_PITCH, 0, depth / 2 + 3.6);
  const pinR = buildFrictionPinShaft(STUD_PITCH, insetMm);
  pinR.translate(STUD_PITCH, 0, depth / 2 + 3.6);
  return mergeNormalized([bar, pinL, pinR]);
}

function createAngleConnector3Way10288Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 10288 (10288.dat): central counterbored Z-axis pin barrel + 3 radial cross-axle sleeves at 0°, 120°, 240°
  const rOuter = Math.max(2.3, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.6 - insetMm * 2);
  const hubShape = new THREE.Shape();
  hubShape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const hub = createExtrudedWithCounterbores(hubShape, insetMm === 0 ? [[0, 0]] : [], [], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 24,
  });
  const parts: THREE.BufferGeometry[] = [hub];
  for (let i = 0; i < 3; i++) {
    const ang = (i * Math.PI * 2) / 3;
    const sleeve = buildHollowBarrelGeometry(
      Math.max(2.2, 3.65 - insetMm),
      HOLE_RADIUS,
      Math.max(3.0, 8.2 - insetMm),
      insetMm,
      true,
    );
    sleeve.rotateY(Math.PI / 2);
    sleeve.rotateZ(ang);
    sleeve.translate(Math.cos(ang) * (STUD_PITCH - 0.5), Math.sin(ang) * (STUD_PITCH - 0.5), 0);
    parts.push(sleeve);
  }
  return mergeNormalized(parts);
}

function createCrossBlock63869Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 63869 (63869.dat): 3L Z-axis pin beam at (-8,0),(0,0),(8,0) + flanged X-axis axle barrel at (0,-8,0)
  const rOuter = Math.max(2.3, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const topShape = createStadiumShape(STUD_PITCH, rOuter);
  const topBeam = createExtrudedWithCounterbores(
    topShape,
    insetMm === 0
      ? [
          [-STUD_PITCH, 0],
          [0, 0],
          [STUD_PITCH, 0],
        ]
      : [],
    [],
    depth,
    { insetMm, curveSegments: insetMm > 0 ? 10 : 24 },
  );
  const axleBarrel = createFlangedAxleBarrel(insetMm, 'X', depth);
  axleBarrel.translate(0, -STUD_PITCH, 0);
  const webL = new THREE.BoxGeometry(1.5, 6.2, depth - 0.1);
  webL.translate(-depth / 2 + 0.75, -STUD_PITCH / 2, 0);
  const webR = webL.clone();
  webR.translate(depth - 1.5, 0, 0);
  return mergeNormalized([topBeam, axleBarrel, webL, webR]);
}

function createBent44809Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 44809 (44809.dat): Z pin hole at (0,0) + X pin hole at (0,-8) + Y pin hole at (8,0)
  const rOuter = Math.max(2.3, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const centerShape = new THREE.Shape();
  centerShape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const corner = createExtrudedWithCounterbores(centerShape, insetMm === 0 ? [[0, 0]] : [], [], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 24,
  });
  const xBarrel = buildHollowBarrelGeometry(rOuter, HOLE_RADIUS + insetMm * 0.4, depth, insetMm, false);
  xBarrel.rotateY(Math.PI / 2);
  xBarrel.translate(0, -STUD_PITCH, 0);
  const yBarrel = buildHollowBarrelGeometry(rOuter, HOLE_RADIUS + insetMm * 0.4, depth, insetMm, false);
  yBarrel.rotateX(-Math.PI / 2);
  yBarrel.translate(STUD_PITCH, 0, 0);
  const cheekBot = new THREE.BoxGeometry(depth - 0.1, 4.8, 1.5);
  cheekBot.translate(0, -STUD_PITCH / 2, depth / 2 - 0.75);
  const cheekBotB = cheekBot.clone();
  cheekBotB.translate(0, 0, -(depth - 1.5));
  const cheekR = new THREE.BoxGeometry(4.8, depth - 0.1, 1.5);
  cheekR.translate(STUD_PITCH / 2, 0, depth / 2 - 0.75);
  const cheekRB = cheekR.clone();
  cheekRB.translate(0, 0, -(depth - 1.5));
  return mergeNormalized([corner, xBarrel, yBarrel, cheekBot, cheekBotB, cheekR, cheekRB]);
}

function createHub2Axle180_27940Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 27940 (27940.dat): central Z-axis pin barrel + 2 opposing 1L cross axles along -X and +X
  const rOuter = Math.max(2.2, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const collarShape = new THREE.Shape();
  collarShape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const collar = createExtrudedWithCounterbores(collarShape, insetMm === 0 ? [[0, 0]] : [], [], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 24,
  });
  const axleL = createAxleMeshRaw(1, insetMm);
  axleL.rotateY(-Math.PI / 2);
  axleL.translate(-STUD_PITCH, 0, 0);
  const axleR = createAxleMeshRaw(1, insetMm);
  axleR.rotateY(Math.PI / 2);
  axleR.translate(STUD_PITCH, 0, 0);
  return mergeNormalized([collar, axleL, axleR]);
}

function createHub3Axle57585Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 57585 (57585.dat): central Z-axis axle hole + 3 radial 1L cross axles at 0°, 120°, 240°
  const rOuter = Math.max(2.2, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const hubShape = new THREE.Shape();
  hubShape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const hub = createExtrudedWithCounterbores(hubShape, [], [[0, 0]], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 24,
  });
  const parts: THREE.BufferGeometry[] = [hub];
  for (let i = 0; i < 3; i++) {
    const ang = (i * Math.PI * 2) / 3;
    const ax = createAxleMeshRaw(1.05, insetMm);
    ax.rotateY(Math.PI / 2);
    ax.rotateZ(ang);
    ax.translate(Math.cos(ang) * STUD_PITCH * 0.95, Math.sin(ang) * STUD_PITCH * 0.95, 0);
    parts.push(ax);
  }
  return mergeNormalized(parts);
}

function createQuadAxle11272Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 11272 (11272.dat): 2 parallel Z-axis axle barrels at (±8,0) + 2 opposing Y-axis axle barrels at (0,±8)
  const rOuter = Math.max(2.3, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const barrelShape = new THREE.Shape();
  barrelShape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const zL = createExtrudedWithCounterbores(barrelShape, [], [[-STUD_PITCH, 0]], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 20,
  });
  const sL = createExtrudedWithCounterbores(barrelShape, [], [[0, 0]], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 20,
  });
  sL.translate(-STUD_PITCH, 0, 0);
  const sR = sL.clone();
  sR.translate(2 * STUD_PITCH, 0, 0);
  const yTop = createFlangedAxleBarrel(insetMm, 'Y', depth);
  yTop.translate(0, STUD_PITCH, 0);
  const yBot = yTop.clone();
  yBot.translate(0, -2 * STUD_PITCH, 0);
  const bridge = new THREE.BoxGeometry(10.0, 10.0, Math.max(2.0, depth * 0.85));
  void zL;
  return mergeNormalized([sL, sR, yTop, yBot, bridge]);
}

function createAxleBush32039Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 32039 (32039.dat): Z-axis axle barrel at (0,0) + flanged Y-axis axle barrel at (0,8)
  const rOuter = Math.max(2.3, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const shape = new THREE.Shape();
  shape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const bottom = createExtrudedWithCounterbores(shape, [], [[0, 0]], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 24,
  });
  const top = createFlangedAxleBarrel(insetMm, 'Y', depth);
  top.translate(0, STUD_PITCH, 0);
  const cheekF = new THREE.BoxGeometry(depth - 0.1, 5.2, 1.5);
  cheekF.translate(0, STUD_PITCH / 2, depth / 2 - 0.75);
  const cheekB = cheekF.clone();
  cheekB.translate(0, 0, -(depth - 1.5));
  return mergeNormalized([bottom, top, cheekF, cheekB]);
}

function createCross32068Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 32068 (32068.dat): Z-axis axle barrel at (-8,0) + central web + perpendicular Y-axis pin barrel at (+8,0)
  const rOuter = Math.max(2.3, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const axShape = new THREE.Shape();
  axShape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const leftBarrel = createExtrudedWithCounterbores(axShape, [], [[0, 0]], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 24,
  });
  leftBarrel.translate(-STUD_PITCH, 0, 0);
  const rightBarrel = buildHollowBarrelGeometry(rOuter, HOLE_RADIUS + insetMm * 0.4, depth, insetMm, false);
  rightBarrel.rotateX(-Math.PI / 2);
  rightBarrel.translate(STUD_PITCH, 0, 0);
  const bridge = new THREE.BoxGeometry(11.0, Math.max(2.0, depth * 0.9), Math.max(2.0, depth * 0.9));
  return mergeNormalized([leftBarrel, bridge, rightBarrel]);
}

function createToggleSmooth32126Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 32126 (32126.dat): Z-axis axle sleeve at (0,0,-4) + perpendicular X-axis pin barrel at (0,0,+4)
  const rOuter = Math.max(2.3, 3.8 - insetMm);
  const depth = Math.max(2.2, 7.6 - insetMm * 2);
  const axleBarrel = buildHollowBarrelGeometry(rOuter, HOLE_RADIUS, depth, insetMm, true);
  axleBarrel.translate(0, 0, -0.5 * STUD_PITCH);
  const pinBarrel = buildHollowBarrelGeometry(rOuter, HOLE_RADIUS + insetMm * 0.4, depth, insetMm, false);
  pinBarrel.rotateY(Math.PI / 2);
  pinBarrel.translate(0, 0, 0.5 * STUD_PITCH);
  const neck = new THREE.BoxGeometry(Math.max(2.0, depth * 0.85), Math.max(2.0, depth * 0.85), 3.6);
  return mergeNormalized([axleBarrel, neck, pinBarrel]);
}

function createBentSplit92907Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 92907 (92907.dat): Z-axis pin barrel at (0,0) + split X-axis axle ears at (±5.8, -8, 0)
  const rOuter = Math.max(2.3, 3.75 - insetMm);
  const depthZ = Math.max(2.2, 7.6 - insetMm * 2);
  const earT = Math.max(1.8, 4.0 - insetMm * 2);
  const topShape = new THREE.Shape();
  topShape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const topBarrel = createExtrudedWithCounterbores(topShape, insetMm === 0 ? [[0, 0]] : [], [], depthZ, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 24,
  });
  const earShape = new THREE.Shape();
  earShape.absarc(0, 0, rOuter, Math.PI, Math.PI * 2, false);
  earShape.lineTo(rOuter - 0.15, 5.2);
  earShape.lineTo(-(rOuter - 0.15), 5.2);
  earShape.closePath();
  earShape.holes.push(createCrossAxlePath(insetMm));
  const earL = new THREE.ExtrudeGeometry(earShape, {
    depth: earT,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.12,
    bevelSize: 0.08,
    bevelSegments: 1,
    curveSegments: insetMm > 0 ? 10 : 24,
  });
  earL.translate(0, 0, -earT / 2);
  earL.rotateY(Math.PI / 2);
  earL.translate(-5.8, -STUD_PITCH, 0);
  const earR = earL.clone();
  earR.translate(11.6, 0, 0);
  return mergeNormalized([topBarrel, earL, earR]);
}

function createBar2Tube24122Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 24122 (24122.dat): center Z-axis axle barrel + 2 perpendicular cylindrical bar tubes along ±X
  const rOuter = Math.max(2.2, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.6 - insetMm * 2);
  const hubShape = new THREE.Shape();
  hubShape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const hub = createExtrudedWithCounterbores(hubShape, [], [[0, 0]], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 24,
  });
  const tubeL = buildHollowBarrelGeometry(Math.max(2.0, 2.9 - insetMm), 1.65, 8.2, insetMm, false);
  tubeL.rotateY(Math.PI / 2);
  tubeL.translate(-STUD_PITCH, 0, 0);
  const tubeR = tubeL.clone();
  tubeR.translate(2 * STUD_PITCH, 0, 0);
  return mergeNormalized([hub, tubeL, tubeR]);
}

function createHub2Axle90Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 10197 (6259825): central Z-axis pin barrel + 2 perpendicular 1L cross-axle shafts (+X & +Y)
  const rOuter = Math.max(2.2, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);
  const collarShape = new THREE.Shape();
  collarShape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const collar = createExtrudedWithCounterbores(collarShape, insetMm === 0 ? [[0, 0]] : [], [], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 28,
  });
  const axleX = createAxleMeshRaw(1, insetMm);
  axleX.rotateY(Math.PI / 2);
  axleX.translate(STUD_PITCH, 0, 0);
  const axleY = createAxleMeshRaw(1, insetMm);
  axleY.rotateX(-Math.PI / 2);
  axleY.translate(0, STUD_PITCH, 0);
  return mergeNormalized([collar, axleX, axleY]);
}

function createCrossBlock41678Geometry(insetMm: number): THREE.BufferGeometry {
  const rOuter = Math.max(2.3, 3.75 - insetMm);
  const depthZ = Math.max(2.2, 7.6 - insetMm * 2);
  const earThickness = Math.max(1.8, 4.0 - insetMm * 2);

  // Smooth top twin parallel Z-axis pin-hole beam at y = STUD_PITCH (x in [-7.75, +7.75])
  const topShape = createStadiumShape(0.5 * STUD_PITCH, rOuter);
  if (insetMm === 0) {
    const holeL = new THREE.Path();
    holeL.absarc(-0.5 * STUD_PITCH, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
    const holeR = new THREE.Path();
    holeR.absarc(0.5 * STUD_PITCH, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
    topShape.holes.push(holeL, holeR);
  }
  const topBevel = insetMm > 0 ? 0 : 0.18;
  const topDepth = Math.max(1.4, depthZ - topBevel * 2);
  const topBeam = new THREE.ExtrudeGeometry(topShape, {
    depth: topDepth,
    bevelEnabled: insetMm === 0,
    bevelThickness: topBevel,
    bevelSize: 0.12,
    bevelSegments: 3,
    curveSegments: insetMm > 0 ? 12 : 32,
  });
  topBeam.translate(0, STUD_PITCH, -topDepth / 2);

  // Unified smooth contoured split axle ear profile (at x = ±5.8, thickness = 4.0mm along X)
  // Wraps circularly around (0, 0) and rises seamlessly into the underside of topBeam (y <= 5.05)
  // so (±4, 8) pin holes (yMin = 5.6) and the central gap (|x| < 2.5, |y| < 2.5) stay 100% open.
  const earCenterX = 5.8;
  const earProfile = new THREE.Shape();
  earProfile.absarc(0, 0, rOuter, Math.PI, Math.PI * 2, false);
  earProfile.quadraticCurveTo(rOuter, 3.6, rOuter - 0.15, 5.0);
  earProfile.lineTo(-(rOuter - 0.15), 5.0);
  earProfile.quadraticCurveTo(-rOuter, 3.6, -rOuter, 0);
  earProfile.closePath();
  earProfile.holes.push(createCrossAxlePath(insetMm));

  const earBevel = insetMm > 0 ? 0 : 0.14;
  const earDepth = Math.max(1.2, earThickness - earBevel * 2);
  const earL = new THREE.ExtrudeGeometry(earProfile, {
    depth: earDepth,
    bevelEnabled: insetMm === 0,
    bevelThickness: earBevel,
    bevelSize: 0.1,
    bevelSegments: 2,
    curveSegments: insetMm > 0 ? 12 : 32,
  });
  earL.translate(0, 0, -earDepth / 2);
  earL.rotateY(Math.PI / 2);
  earL.translate(-earCenterX, 0, 0);

  const earR = earL.clone();
  earR.translate(earCenterX * 2, 0, 0);

  return mergeNormalized([topBeam, earL, earR]);
}

function createCrossBlock32557Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 32557 (32557.dat / Technic Cross Block 2 x 3: Pin/Pin/Twin Pin):
  // - Upper vertical 2L stadium beam spanning y = 0 .. 8mm with counterbored Z-axis pin holes at (0,0,0) & (0,8,0)
  // - Lower twin side-by-side barrels at y = -8mm, z = -4mm & +4mm with counterbored X-axis pin holes
  // - Recessed central bridge web joining upper beam cleanly to lower twin barrels with authentic side cutouts
  const rOuter = Math.max(2.3, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.8 - insetMm * 2);

  // Upper vertical 2L stadium beam with counterbored Z-axis holes
  const centerShape = createStadiumShape(STUD_PITCH / 2, rOuter);
  const centerBeam = createExtrudedWithCounterbores(
    centerShape,
    insetMm === 0
      ? [
          [-STUD_PITCH / 2, 0],
          [STUD_PITCH / 2, 0],
        ]
      : [],
    [],
    depth,
    { insetMm, curveSegments: insetMm > 0 ? 10 : 24 },
  );
  centerBeam.rotateZ(Math.PI / 2);
  centerBeam.translate(0, STUD_PITCH / 2, 0);

  // Lower twin side-by-side barrels along X at y = -8, z = +-4
  const barrelShape = new THREE.Shape();
  barrelShape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const barrelA = createExtrudedWithCounterbores(
    barrelShape,
    insetMm === 0 ? [[0, 0]] : [],
    [],
    depth,
    { insetMm, curveSegments: insetMm > 0 ? 10 : 24 },
  );
  barrelA.rotateY(Math.PI / 2);
  barrelA.translate(0, -STUD_PITCH, -STUD_PITCH / 2);

  const barrelB = barrelA.clone();
  barrelB.translate(0, 0, STUD_PITCH);

  // Recessed central bridge web joining upper beam bottom (y=-3.8) to lower barrels (y=-4.2) with side cutouts
  const bridge = new THREE.BoxGeometry(Math.max(2.0, depth * 0.72), 4.6, Math.max(2.0, depth * 0.85));
  bridge.translate(0, -STUD_PITCH / 2 - 0.1, 0);

  return mergeNormalized([centerBeam, barrelA, barrelB, bridge]);
}

function createPoleReverser6553Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 6553 / 4107765 (Technic Connector Axle with Axle 1.5 / Pole Reverser Handle):
  // Total length = 3.0L (24.0mm): y in [-3.85, +20.15]
  // - Round hub collar (r=3.85mm, depth=7.6mm along Z) with punched Z-axis AXLE_HOLE at (0,0,0)
  // - Middle rectangular ribbed neck block spanning y in [3.0, 9.6]
  // - Cross axle shaft extending along +Y from y=9.35 to y=20.15
  const rOuter = Math.max(2.2, 3.85 - insetMm);
  const depth = Math.max(2.2, 7.6 - insetMm * 2);

  const parts: THREE.BufferGeometry[] = [];
  const collarShape = new THREE.Shape();
  collarShape.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const collar = createExtrudedWithCounterbores(
    collarShape,
    [],
    [[0, 0]],
    depth,
    { insetMm, curveSegments: insetMm > 0 ? 10 : 28 },
  );
  parts.push(collar);

  if (insetMm > 0) {
    const neck = new THREE.BoxGeometry(
      Math.max(2.0, 7.6 - insetMm * 2),
      6.6,
      depth,
    );
    neck.translate(0, 6.3, 0);
    parts.push(neck);
  } else {
    // Subtle outer rim flanges on front/back faces of the round axle hub
    const rimRing = new THREE.RingGeometry(2.6, 3.9, 28);
    for (const side of [-1, 1]) {
      const f = rimRing.clone();
      if (side < 0) f.rotateY(Math.PI);
      f.translate(0, 0, side * 3.82);
      parts.push(f);
    }
    // Recessed ribbed neck block (width 7.6mm along X, depth 7.6mm along Z, y in [3.0, 9.6])
    const wallT = 1.25;
    // Front & back Z-walls
    for (const side of [-1, 1]) {
      const zWall = new THREE.BoxGeometry(7.6, 6.6, wallT);
      zWall.translate(0, 6.3, side * (3.8 - wallT / 2));
      parts.push(zWall);
    }
    // Bottom & top Y-walls
    const botWall = new THREE.BoxGeometry(7.6, 1.2, 7.6);
    botWall.translate(0, 3.6, 0);
    parts.push(botWall);
    const topWall = new THREE.BoxGeometry(7.6, 1.2, 7.6);
    topWall.translate(0, 9.0, 0);
    parts.push(topWall);
    // Center X-spine + cross rib inside recessed side pockets
    const spine = new THREE.BoxGeometry(1.4, 6.6, 7.6);
    spine.translate(0, 6.3, 0);
    parts.push(spine);
    const crossRib = new THREE.BoxGeometry(7.6, 1.1, 1.5);
    crossRib.translate(0, 6.3, 0);
    parts.push(crossRib);
  }

  // Cross axle stem pointing along +Y: length 1.35L = 10.8mm centered at y=14.75 -> [9.35, 20.15]
  const stem = createAxleMeshRaw(1.35, insetMm);
  stem.rotateX(-Math.PI / 2);
  stem.translate(0, 14.75, 0);
  parts.push(stem);

  return mergeNormalized(parts);
}

function createPerpConnectorGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant;
  if (variant === 'perp_1x1') {
    return createCrossBlock6536Geometry(insetMm);
  }
  if (variant === 'perp_42003') {
    return createCrossBlock42003Geometry(insetMm);
  }
  if (variant === 'perp_32184_apa') {
    return createCrossBlock32184Geometry(insetMm, 'apa');
  }
  if (variant === 'perp_32184_apa_2pin') {
    return createCrossBlock32184Geometry(insetMm, 'apa', true);
  }
  if (variant === 'perp_32184_pap') {
    return createCrossBlock32184Geometry(insetMm, 'pap');
  }
  if (variant === 'cross_block_32291') {
    return createCrossBlock32291Geometry(insetMm);
  }
  if (variant === 'perp_3L_4pin') {
    return createPerp3L4PinGeometry(insetMm);
  }
  if (variant === 'hub_2axle_90_10197') {
    return createHub2Axle90Geometry(insetMm);
  }
  if (variant === 'double_split_41678') {
    return createCrossBlock41678Geometry(insetMm);
  }
  if (variant === 'pin_3L_32557') {
    return createCrossBlock32557Geometry(insetMm);
  }
  if (variant === 'pole_reverser_6553') {
    return createPoleReverser6553Geometry(insetMm);
  }
  if (variant === 'block_3x3') {
    return createBlock39793Geometry(insetMm);
  }
  if (variant === 'L_3x3_4pin') {
    return createConnL55615Geometry(insetMm);
  }
  if (variant === 'hub_22961') {
    return createHub22961Geometry(insetMm);
  }
  if (variant === 'pin_3L_2pin') {
    return createPin3L2Pin15461Geometry(insetMm);
  }
  if (variant === 'perp_63869') {
    return createCrossBlock63869Geometry(insetMm);
  }
  if (variant === 'bent_44809') {
    return createBent44809Geometry(insetMm);
  }
  if (variant === 'hub_2axle_180_27940') {
    return createHub2Axle180_27940Geometry(insetMm);
  }
  if (variant === 'hub_3axle_57585') {
    return createHub3Axle57585Geometry(insetMm);
  }
  if (variant === 'quad_axle_11272') {
    return createQuadAxle11272Geometry(insetMm);
  }
  if (variant === 'axle_bush_32039') {
    return createAxleBush32039Geometry(insetMm);
  }
  if (variant === 'cross_32068') {
    return createCross32068Geometry(insetMm);
  }
  if (variant === 'toggle_smooth_32126') {
    return createToggleSmooth32126Geometry(insetMm);
  }
  if (variant === 'bent_split_92907') {
    return createBentSplit92907Geometry(insetMm);
  }
  if (variant === 'bar_2tube_24122') {
    return createBar2Tube24122Geometry(insetMm);
  }
  return createConnectorDrivenGeometry(def, insetMm);
}

// ---------- Gears & Transmission ----------

function buildInvoluteGearRimShape(
  teeth: number,
  insetMm: number,
  bevelSize: number,
): { shape: THREE.Shape; finalOuterR: number; finalRootR: number } {
  const m = 1.0;
  const alpha = (20 * Math.PI) / 180;
  const pitchR = (m * teeth) / 2;
  const baseR = pitchR * Math.cos(alpha);
  const invAlpha = Math.tan(alpha) - alpha;
  const step = (Math.PI * 2) / teeth;

  const finalOuterR = pitchR + 0.85 - insetMm;
  const finalRootR = Math.max(2.72, pitchR - 1.15 - insetMm * 0.5);
  const shapeOuterR = Math.max(baseR + 0.25, finalOuterR - bevelSize * 1.15);
  const shapeRootR = Math.max(2.64, finalRootR - bevelSize);

  const sFinal = Math.PI / 2 - 0.14;
  const sShape = Math.max(0.55, sFinal - 2.2 * bevelSize);
  const halfToothPitch = sShape / (2 * pitchR);
  const halfToothBase = halfToothPitch + invAlpha;

  const involuteHalfAngle = (r: number): number => {
    if (r <= baseR) return halfToothBase;
    const phi = Math.acos(Math.min(1, baseR / r));
    const invPhi = Math.tan(phi) - phi;
    return halfToothBase - invPhi;
  };

  let rEnd = shapeOuterR;
  if (involuteHalfAngle(rEnd) < 0.008) {
    let lo = baseR;
    let hi = shapeOuterR;
    for (let k = 0; k < 16; k++) {
      const mid = (lo + hi) * 0.5;
      if (involuteHalfAngle(mid) >= 0.008) lo = mid;
      else hi = mid;
    }
    rEnd = lo;
  }

  const rStart = Math.max(baseR, shapeRootR);
  const flankSteps = insetMm > 0 ? 2 : 5;
  const hasUndercut = shapeRootR < baseR - 1e-4;
  const rootHalfAngle = Math.max(0.01, halfToothBase - (teeth <= 12 ? 0.025 : 0.008));

  const rimShape = new THREE.Shape();
  for (let i = 0; i < teeth; i++) {
    const base = i * step;

    const pushPt = (r: number, ang: number, isFirst: boolean) => {
      const px = r * Math.cos(ang);
      const py = r * Math.sin(ang);
      if (isFirst) rimShape.moveTo(px, py);
      else rimShape.lineTo(px, py);
    };

    if (hasUndercut) {
      pushPt(shapeRootR, base - rootHalfAngle, i === 0);
    }

    for (let k = 0; k <= flankSteps; k++) {
      const r = rStart + ((rEnd - rStart) * k) / flankSteps;
      const ha = Math.max(0.008, involuteHalfAngle(r));
      pushPt(r, base - ha, !hasUndercut && i === 0 && k === 0);
    }

    pushPt(rEnd, base, false);

    for (let k = flankSteps; k >= 0; k--) {
      const r = rStart + ((rEnd - rStart) * k) / flankSteps;
      const ha = Math.max(0.008, involuteHalfAngle(r));
      pushPt(r, base + ha, false);
    }

    if (hasUndercut) {
      pushPt(shapeRootR, base + rootHalfAngle, false);
    }

    pushPt(shapeRootR, base + step * 0.5, false);
  }
  rimShape.closePath();

  return { shape: rimShape, finalOuterR, finalRootR };
}

function taperBevelTeeth(
  geom: THREE.BufferGeometry,
  rootR: number,
  mode: 'single' | 'double',
  teeth = 12,
): THREE.BufferGeometry {
  const pos = geom.attributes.position;
  if (!pos) return geom;
  geom.computeBoundingBox();
  const zMin = geom.boundingBox?.min.z ?? -2.2;
  const zMax = geom.boundingBox?.max.z ?? 2.2;
  const zSpan = Math.max(0.1, zMax - zMin);

  if (mode === 'single') {
    const bevelDrop = teeth <= 12 ? 2.2 : 3.0;
    const minPreserveR = HOLE_RADIUS + 0.85;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const r = Math.hypot(x, y);
      if (r <= minPreserveR) continue;
      const t = Math.max(0, Math.min(1, (z - zMin) / zSpan));
      const drop = t * bevelDrop;
      if (drop > 0) {
        const newR = Math.max(minPreserveR, r - drop);
        const scale = newR / r;
        pos.setXY(i, x * scale, y * scale);
      }
    }
  } else {
    const centerBandHalf = 0.85;
    const minPreserveR = Math.max(HOLE_RADIUS + 0.9, rootR - 1.35);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const r = Math.hypot(x, y);
      if (r <= rootR - 0.35) continue;
      const drop = Math.max(0, Math.abs(z) - centerBandHalf) * 0.82;
      if (drop > 0) {
        const newR = Math.max(minPreserveR, r - drop);
        const scale = newR / r;
        pos.setXY(i, x * scale, y * scale);
      }
    }
  }

  pos.needsUpdate = true;
  geom.computeVertexNormals();
  return geom;
}

function createGearRadialCoords(def: PartDefinition): [number, number][] {
  return def.connectors
    .filter((c) => c.type === 'PIN_HOLE' && c.id !== 'center')
    .map((c) => [c.localPosition[0], c.localPosition[1]] as [number, number]);
}

function createSpurGearGeometry(
  def: PartDefinition,
  insetMm: number,
  bevelConical = false,
): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant;
  if (bevelConical) {
    if (variant === 'double_bevel') {
      return createDoubleBevelGearGeometry(def, insetMm);
    }
    return createSingleBevelGearGeometry(def, insetMm);
  }

  const teeth = def.geometrySpec?.teeth ?? 16;
  const isWhiteClutch = variant === 'white_clutch';
  const isClutchRing = variant === 'clutch_ring' || (def.id.includes('clutch') && !isWhiteClutch);
  const isRoundCenter = !isWhiteClutch && (isClutchRing || Boolean(def.geometrySpec?.roundHole));

  const bevelEnabled = insetMm === 0;
  const bevelThickness = bevelEnabled ? 0.14 : 0;
  const bevelSize = bevelEnabled ? 0.05 : 0;

  const { shape: rimShape, finalOuterR, finalRootR } = buildInvoluteGearRimShape(
    teeth,
    insetMm,
    bevelSize,
  );
  const totalThickness = Math.max(2.0, (teeth <= 8 ? 6.8 : 4.2) - insetMm * 2);

  if (insetMm > 0 && teeth >= 28) {
    const disc = new THREE.CylinderGeometry(finalOuterR, finalOuterR, totalThickness, 20);
    disc.rotateX(Math.PI / 2);
    return disc;
  }

  const depth = Math.max(1.2, totalThickness - bevelThickness * 2);
  const radialCoords = createGearRadialCoords(def);

  if (insetMm > 0 || teeth < 16) {
    if (isRoundCenter) {
      const h = new THREE.Path();
      h.absarc(0, 0, HOLE_RADIUS + insetMm * 0.5, 0, Math.PI * 2, true);
      rimShape.holes.push(h);
    } else {
      rimShape.holes.push(createCrossAxlePath(insetMm));
    }
    for (const [hx, hy] of radialCoords) {
      const hole = new THREE.Path();
      hole.absarc(hx, hy, HOLE_RADIUS + insetMm * 0.4, 0, Math.PI * 2, true);
      rimShape.holes.push(hole);
    }
    const g = new THREE.ExtrudeGeometry(rimShape, {
      depth,
      bevelEnabled,
      bevelThickness,
      bevelSize,
      bevelSegments: 1,
      curveSegments: insetMm > 0 ? 10 : 18,
    });
    g.translate(0, 0, -depth / 2);
    return g;
  }

  // Stepped rim + recessed inner web + hub boss
  const webOuterR = isWhiteClutch
    ? Math.max(7.6, finalRootR - 0.6)
    : Math.max(4.0, finalRootR - 1.2);
  const rimInnerHole = new THREE.Path();
  rimInnerHole.absarc(0, 0, webOuterR, 0, Math.PI * 2, true);
  rimShape.holes.push(rimInnerHole);

  const toothedRim = new THREE.ExtrudeGeometry(rimShape, {
    depth,
    bevelEnabled,
    bevelThickness,
    bevelSize,
    bevelSegments: 1,
    curveSegments: 18,
  });
  toothedRim.translate(0, 0, -depth / 2);

  const webShape = new THREE.Shape();
  webShape.absarc(0, 0, webOuterR + 0.15, 0, Math.PI * 2, false);
  if (isRoundCenter) {
    const h = new THREE.Path();
    h.absarc(0, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
    webShape.holes.push(h);
  } else {
    webShape.holes.push(createCrossAxlePath());
  }

  const parts: THREE.BufferGeometry[] = [toothedRim];

  for (const [hx, hy] of radialCoords) {
    const hole = new THREE.Path();
    hole.absarc(hx, hy, HOLE_RADIUS, 0, Math.PI * 2, true);
    webShape.holes.push(hole);
  }

  const web = new THREE.ExtrudeGeometry(webShape, {
    depth: 2.6,
    bevelEnabled: false,
    curveSegments: 24,
  });
  web.translate(0, 0, -1.3);
  parts.push(web);

  if (isWhiteClutch) {
    // Authentic LEGO 60c01 24T white slip-clutch center drum (~7.6mm thick with AXLE_HOLE)
    const drumShape = new THREE.Shape();
    drumShape.absarc(0, 0, 8.2, 0, Math.PI * 2, false);
    drumShape.holes.push(createCrossAxlePath());
    const drum = new THREE.ExtrudeGeometry(drumShape, {
      depth: 7.2,
      bevelEnabled: true,
      bevelThickness: 0.2,
      bevelSize: 0.18,
      bevelSegments: 1,
      curveSegments: 24,
    });
    drum.translate(0, 0, -3.6);
    parts.push(drum);
  } else {
    const hubShape = new THREE.Shape();
    hubShape.absarc(0, 0, isClutchRing ? 4.4 : 3.8, 0, Math.PI * 2, false);
    if (isRoundCenter) {
      const h = new THREE.Path();
      h.absarc(0, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
      hubShape.holes.push(h);
    } else {
      hubShape.holes.push(createCrossAxlePath());
    }
    const hub = new THREE.ExtrudeGeometry(hubShape, {
      depth: 4.9,
      bevelEnabled: true,
      bevelThickness: 0.16,
      bevelSize: 0.15,
      bevelSegments: 1,
      curveSegments: 22,
    });
    hub.translate(0, 0, -2.45);
    parts.push(hub);

    if (isClutchRing) {
      // Splined driving-ring dog-clutch collar on +Z face (LEGO 18946 / 35185)
      const dogCount = 4;
      const collarOuterR = 5.4;
      const collarInnerR = 4.2;
      const dogShape = new THREE.Shape();
      const step = (Math.PI * 2) / dogCount;
      for (let i = 0; i < dogCount; i++) {
        const a0 = i * step;
        const a1 = a0 + step * 0.25;
        const a2 = a0 + step * 0.5;
        const a3 = a0 + step * 0.75;
        if (i === 0) dogShape.moveTo(collarInnerR * Math.cos(a0), collarInnerR * Math.sin(a0));
        else dogShape.lineTo(collarInnerR * Math.cos(a0), collarInnerR * Math.sin(a0));
        dogShape.lineTo(collarOuterR * Math.cos(a1), collarOuterR * Math.sin(a1));
        dogShape.lineTo(collarOuterR * Math.cos(a2), collarOuterR * Math.sin(a2));
        dogShape.lineTo(collarInnerR * Math.cos(a3), collarInnerR * Math.sin(a3));
      }
      dogShape.closePath();
      const bore = new THREE.Path();
      bore.absarc(0, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
      dogShape.holes.push(bore);
      const dogCollar = new THREE.ExtrudeGeometry(dogShape, {
        depth: 2.1,
        bevelEnabled: true,
        bevelThickness: 0.12,
        bevelSize: 0.1,
        bevelSegments: 1,
        curveSegments: 16,
      });
      dogCollar.translate(0, 0, 1.7);
      parts.push(dogCollar);
    }
  }

  for (const [hx, hy] of radialCoords) {
    parts.push(createHoleBoss(hx, hy, 4.2, HOLE_RADIUS, 3.1));
  }

  return mergeNormalized(parts);
}

function createDoubleBevelGearGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const teeth = def.geometrySpec?.teeth ?? 20;
  const bevelEnabled = insetMm === 0;
  const bevelThickness = bevelEnabled ? 0.12 : 0;
  const bevelSize = bevelEnabled ? 0.04 : 0;
  const { shape: rimShape, finalOuterR, finalRootR } = buildInvoluteGearRimShape(
    teeth,
    insetMm,
    bevelSize,
  );
  const totalThickness = Math.max(2.2, (teeth <= 12 ? 6.2 : 6.4) - insetMm * 2);
  const depth = Math.max(1.4, totalThickness - bevelThickness * 2);

  if (insetMm > 0) {
    const disc = new THREE.CylinderGeometry(finalOuterR, finalOuterR, totalThickness, 20);
    disc.rotateX(Math.PI / 2);
    return disc;
  }

  const radialCoords = createGearRadialCoords(def);
  const webOuterR = teeth <= 12 ? 3.65 : Math.max(4.4, finalRootR - 1.1);

  const isRoundCenter = Boolean(def.geometrySpec?.roundHole);
  const punchCenter = (s: THREE.Shape) => {
    if (isRoundCenter) {
      const h = new THREE.Path();
      h.absarc(0, 0, HOLE_RADIUS + insetMm * 0.4, 0, Math.PI * 2, true);
      s.holes.push(h);
    } else {
      s.holes.push(createCrossAxlePath(insetMm));
    }
  };

  if (teeth <= 12) {
    punchCenter(rimShape);
    const full = new THREE.ExtrudeGeometry(rimShape, {
      depth,
      steps: 6,
      bevelEnabled: false,
      curveSegments: 18,
    });
    full.translate(0, 0, -depth / 2);
    taperBevelTeeth(full, finalRootR, 'double', teeth);

    // Symmetric dual-sided cross-axle collar boss on 12T double bevel (LEGO 32270)
    const hubShape = new THREE.Shape();
    hubShape.absarc(0, 0, 3.65, 0, Math.PI * 2, false);
    punchCenter(hubShape);
    const hub = new THREE.ExtrudeGeometry(hubShape, {
      depth: 6.8,
      bevelEnabled: true,
      bevelThickness: 0.15,
      bevelSize: 0.12,
      bevelSegments: 1,
      curveSegments: 20,
    });
    hub.translate(0, 0, -3.4);
    return mergeNormalized([full, hub]);
  }

  const rimInnerHole = new THREE.Path();
  rimInnerHole.absarc(0, 0, webOuterR, 0, Math.PI * 2, true);
  rimShape.holes.push(rimInnerHole);
  const toothedRim = new THREE.ExtrudeGeometry(rimShape, {
    depth,
    steps: 6,
    bevelEnabled: false,
    curveSegments: 18,
  });
  toothedRim.translate(0, 0, -depth / 2);
  taperBevelTeeth(toothedRim, finalRootR, 'double', teeth);

  const webShape = new THREE.Shape();
  webShape.absarc(0, 0, webOuterR + 0.15, 0, Math.PI * 2, false);
  punchCenter(webShape);
  for (const [hx, hy] of radialCoords) {
    const hole = new THREE.Path();
    hole.absarc(hx, hy, HOLE_RADIUS, 0, Math.PI * 2, true);
    webShape.holes.push(hole);
  }
  const web = new THREE.ExtrudeGeometry(webShape, {
    depth: 3.4,
    bevelEnabled: false,
    curveSegments: 24,
  });
  web.translate(0, 0, -1.7);

  const hubShape = new THREE.Shape();
  hubShape.absarc(0, 0, 3.85, 0, Math.PI * 2, false);
  punchCenter(hubShape);
  const hub = new THREE.ExtrudeGeometry(hubShape, {
    depth: 7.4,
    bevelEnabled: true,
    bevelThickness: 0.18,
    bevelSize: 0.14,
    bevelSegments: 1,
    curveSegments: 20,
  });
  hub.translate(0, 0, -3.7);

  const parts: THREE.BufferGeometry[] = [toothedRim, web, hub];
  for (const [hx, hy] of radialCoords) {
    parts.push(createHoleBoss(hx, hy, 4.6, HOLE_RADIUS, 3.1));
  }
  return mergeNormalized(parts);
}

function createSingleBevelGearGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const teeth = def.geometrySpec?.teeth ?? 12;
  const { shape: rimShape, finalOuterR, finalRootR } = buildInvoluteGearRimShape(
    teeth,
    insetMm,
    0,
  );
  const depth = Math.max(2.0, (teeth <= 12 ? 4.4 : 5.2) - insetMm * 2);

  if (insetMm > 0) {
    const topR = Math.max(HOLE_RADIUS + 0.9, finalOuterR - (teeth <= 12 ? 1.8 : 2.5));
    const cone = new THREE.CylinderGeometry(topR, finalOuterR, depth, 18);
    cone.rotateX(Math.PI / 2);
    return cone;
  }

  rimShape.holes.push(createCrossAxlePath(insetMm));
  const body = new THREE.ExtrudeGeometry(rimShape, {
    depth,
    steps: 6,
    bevelEnabled: false,
    curveSegments: 18,
  });
  body.translate(0, 0, -depth / 2);
  taperBevelTeeth(body, finalRootR, 'single', teeth);

  // Rear conical backing collar (-Z) + front chamfer nose (+Z) for unmistakable 45° bevel silhouette
  const rearCollarShape = new THREE.Shape();
  rearCollarShape.absarc(0, 0, teeth <= 12 ? 4.0 : 4.5, 0, Math.PI * 2, false);
  rearCollarShape.holes.push(createCrossAxlePath());
  const rearDepth = teeth <= 12 ? 2.2 : 2.6;
  const rearCollar = new THREE.ExtrudeGeometry(rearCollarShape, {
    depth: rearDepth,
    bevelEnabled: true,
    bevelThickness: 0.16,
    bevelSize: 0.14,
    bevelSegments: 1,
    curveSegments: 20,
  });
  rearCollar.translate(0, 0, -depth / 2 - rearDepth + 0.7);

  const noseShape = new THREE.Shape();
  noseShape.absarc(0, 0, HOLE_RADIUS + 1.05, 0, Math.PI * 2, false);
  noseShape.holes.push(createCrossAxlePath());
  const nose = new THREE.ExtrudeGeometry(noseShape, {
    depth: 1.4,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.1,
    bevelSegments: 1,
    curveSegments: 18,
  });
  nose.translate(0, 0, depth / 2 - 0.8);

  return mergeNormalized([body, rearCollar, nose]);
}

function createCrownGearGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const teeth = def.geometrySpec?.teeth ?? 24;
  const pitchR = teeth / 2;
  const outerR = pitchR + 0.65 - insetMm;

  if (insetMm > 0) {
    const disc = new THREE.CylinderGeometry(outerR, outerR, 4.4, 20);
    disc.rotateX(Math.PI / 2);
    return disc;
  }

  const radialCoords = createGearRadialCoords(def);
  const plateShape = new THREE.Shape();
  plateShape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
  plateShape.holes.push(createCrossAxlePath());
  for (const [hx, hy] of radialCoords) {
    const h = new THREE.Path();
    h.absarc(hx, hy, HOLE_RADIUS, 0, Math.PI * 2, true);
    plateShape.holes.push(h);
  }
  const plate = new THREE.ExtrudeGeometry(plateShape, {
    depth: 2.2,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 26,
  });
  plate.translate(0, 0, -2.2);

  const hubShape = new THREE.Shape();
  hubShape.absarc(0, 0, 4.0, 0, Math.PI * 2, false);
  hubShape.holes.push(createCrossAxlePath());
  const hub = new THREE.ExtrudeGeometry(hubShape, {
    depth: 4.8,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 20,
  });
  hub.translate(0, 0, -2.4);

  const parts: THREE.BufferGeometry[] = [plate, hub];
  for (const [hx, hy] of radialCoords) {
    parts.push(createHoleBoss(hx, hy, 4.2, HOLE_RADIUS, 3.1));
  }

  // 24 axially protruding crown teeth along +Z around outer rim
  const crownInnerR = outerR - 2.3;
  const toothRadialSpan = outerR - crownInnerR;
  const toothMidR = (outerR + crownInnerR) * 0.5;
  const toothCircW = ((Math.PI * 2 * toothMidR) / teeth) * 0.42;
  const toothProfile = new THREE.Shape();
  toothProfile.moveTo(-toothRadialSpan / 2, 0);
  toothProfile.lineTo(toothRadialSpan / 2, 0);
  toothProfile.lineTo(toothRadialSpan * 0.25, 2.8);
  toothProfile.lineTo(-toothRadialSpan * 0.35, 2.6);
  toothProfile.closePath();

  const crownToothTemplate = new THREE.ExtrudeGeometry(toothProfile, {
    depth: toothCircW,
    bevelEnabled: false,
  });
  crownToothTemplate.translate(0, 0, -toothCircW / 2);
  crownToothTemplate.rotateX(Math.PI / 2);

  for (let i = 0; i < teeth; i++) {
    const ang = (i * Math.PI * 2) / teeth;
    const t = crownToothTemplate.clone();
    t.rotateZ(ang);
    t.translate(Math.cos(ang) * toothMidR, Math.sin(ang) * toothMidR, -0.1);
    parts.push(t);
  }
  crownToothTemplate.dispose();

  return mergeNormalized(parts);
}

function createWormGearGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const lenStuds = def.geometrySpec?.lengthStuds ?? def.lengthStuds ?? 2;
  const totalLen = Math.max(4.0, lenStuds * STUD_PITCH - 0.4 - insetMm * 2);
  const halfLen = totalLen / 2;
  const coreOuterR = Math.max(2.6, 3.55 - insetMm);
  const threadOuterR = Math.max(2.8, 5.25 - insetMm);

  // Hollow cylindrical core punched with cross-axle hole
  const coreShape = new THREE.Shape();
  coreShape.absarc(0, 0, coreOuterR, 0, Math.PI * 2, false);
  coreShape.holes.push(createCrossAxlePath(insetMm));
  const core = new THREE.ExtrudeGeometry(coreShape, {
    depth: totalLen,
    bevelEnabled: false,
    curveSegments: 18,
  });
  core.translate(0, 0, -halfLen);

  // True continuous helical trapezoidal screw thread
  const turns = lenStuds <= 1 ? 2.2 : 4.6;
  const stepsPerTurn = insetMm > 0 ? 10 : 20;
  const totalSteps = Math.max(12, Math.round(turns * stepsPerTurn));
  const pitchZ = totalLen / (turns + 0.65);
  const zStart = -halfLen + pitchZ * 0.35;
  const spanZ = Math.max(1.0, totalLen - pitchZ * 0.7);
  const rIn = Math.max(2.4, coreOuterR - 0.25);
  const halfBase = pitchZ * 0.42;
  const halfTip = pitchZ * 0.17;

  const pos: number[] = [];
  const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  const pushQuad = (
    p00: [number, number, number],
    p10: [number, number, number],
    p11: [number, number, number],
    p01: [number, number, number],
  ) => {
    pushTri(p00, p10, p11);
    pushTri(p00, p11, p01);
  };

  const makeRing = (k: number): [number, number, number][] => {
    const u = k / totalSteps;
    const theta = u * turns * Math.PI * 2;
    const zc = zStart + u * spanZ;
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    return [
      [rIn * ct, rIn * st, zc - halfBase],
      [threadOuterR * ct, threadOuterR * st, zc - halfTip],
      [threadOuterR * ct, threadOuterR * st, zc + halfTip],
      [rIn * ct, rIn * st, zc + halfBase],
    ];
  };

  let prev = makeRing(0);
  pushQuad(prev[0], prev[3], prev[2], prev[1]); // start cap
  for (let k = 1; k <= totalSteps; k++) {
    const cur = makeRing(k);
    pushQuad(prev[0], cur[0], cur[1], prev[1]);
    pushQuad(prev[1], cur[1], cur[2], prev[2]);
    pushQuad(prev[2], cur[2], cur[3], prev[3]);
    pushQuad(prev[3], cur[3], cur[0], prev[0]);
    prev = cur;
  }
  pushQuad(prev[0], prev[1], prev[2], prev[3]); // end cap

  const helix = new THREE.BufferGeometry();
  helix.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  helix.computeVertexNormals();

  return mergeNormalized([core, helix]);
}

function createGearRackGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const len = def.lengthStuds * STUD_PITCH - 0.3 - insetMm * 2;
  const halfW = len / 2;
  const baseH = 4.0 - insetMm;

  const shape = new THREE.Shape();
  shape.moveTo(-halfW, -baseH);
  shape.lineTo(halfW, -baseH);
  shape.lineTo(halfW, 0.35);

  // Module m=1.0 pitch = PI mm (~3.14mm) matching spur gears
  const toothCount = Math.max(4, Math.round(len / Math.PI));
  const pitch = len / toothCount;
  for (let i = toothCount - 1; i >= 0; i--) {
    const xEnd = -halfW + (i + 0.92) * pitch;
    const xTipR = -halfW + (i + 0.65) * pitch;
    const xTipL = -halfW + (i + 0.35) * pitch;
    const xStart = -halfW + (i + 0.08) * pitch;
    shape.lineTo(xEnd, 0.35);
    shape.lineTo(xTipR, 2.35 - insetMm * 0.5);
    shape.lineTo(xTipL, 2.35 - insetMm * 0.5);
    shape.lineTo(xStart, 0.35);
  }
  shape.lineTo(-halfW, 0.35);
  shape.closePath();

  const depth = Math.max(2.0, 7.6 - insetMm * 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.15,
    bevelSize: 0.1,
    bevelSegments: 1,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

function createKnobWheelGeometry(insetMm: number): THREE.BufferGeometry {
  const depth = Math.max(2, 6.4 - insetMm * 2);
  const hubShape = new THREE.Shape();
  hubShape.absarc(0, 0, 5.2 - insetMm * 0.5, 0, Math.PI * 2, false);
  hubShape.holes.push(createCrossAxlePath(insetMm));
  const hub = new THREE.ExtrudeGeometry(hubShape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.18,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 20,
  });
  hub.translate(0, 0, -depth / 2);

  // 4 rounded radial lobes (90 deg apart, radius 2.25mm centered at r=6.1mm -> outer 8.35mm)
  const parts: THREE.BufferGeometry[] = [hub];
  const lobeR = Math.max(1.2, 2.25 - insetMm * 0.5);
  const armShape = createStadiumShape(1.4, lobeR);
  const armGeom = new THREE.ExtrudeGeometry(armShape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.18,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 14,
  });
  armGeom.translate(4.8, 0, -depth / 2);

  for (let i = 0; i < 4; i++) {
    const lobe = armGeom.clone();
    lobe.rotateZ((i * Math.PI) / 2);
    parts.push(lobe);
  }
  armGeom.dispose();

  return mergeNormalized(parts);
}

function createTurntableGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const teeth = def.geometrySpec?.teeth ?? 28;
  const openInnerR = (teeth >= 48 ? 16.0 : 6.5) + insetMm * 0.5;
  const bevelEnabled = insetMm === 0;
  const bevelThickness = bevelEnabled ? 0.14 : 0;
  const bevelSize = bevelEnabled ? 0.05 : 0;
  const { shape: rimShape, finalOuterR } = buildInvoluteGearRimShape(teeth, insetMm, bevelSize);

  const bore = new THREE.Path();
  bore.absarc(0, 0, openInnerR, 0, Math.PI * 2, true);
  rimShape.holes.push(bore);

  if (insetMm > 0) {
    const ring = new THREE.ExtrudeGeometry(rimShape, {
      depth: 4.0,
      bevelEnabled: false,
      curveSegments: 14,
    });
    ring.translate(0, 0, -2.0);
    return ring;
  }
  void finalOuterR;

  const gearRing = new THREE.ExtrudeGeometry(rimShape, {
    depth: 3.8,
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments: 1,
    curveSegments: 18,
  });
  gearRing.translate(0, 0, -1.9);

  const flangeSize = teeth >= 48 ? 39.5 : 23.5;
  const flangeShape = createRoundedRectShape(flangeSize, flangeSize, 3.2);
  const flangeBore = new THREE.Path();
  flangeBore.absarc(0, 0, openInnerR, 0, Math.PI * 2, true);
  flangeShape.holes.push(flangeBore);

  for (const c of def.connectors) {
    if (c.type === 'PIN_HOLE' && c.id !== 'center') {
      const h = new THREE.Path();
      h.absarc(c.localPosition[0], c.localPosition[1], HOLE_RADIUS, 0, Math.PI * 2, true);
      flangeShape.holes.push(h);
    }
  }
  const flange = new THREE.ExtrudeGeometry(flangeShape, {
    depth: 3.2,
    bevelEnabled: true,
    bevelThickness: 0.15,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 16,
  });
  flange.translate(0, 0, -3.5);
  return mergeNormalized([gearRing, flange]);
}

// ---------- Mechanisms, Sliders & Panels ----------

function createSliderRailGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const lengthStuds = def.lengthStuds;
  const halfSpan = ((lengthStuds - 1) * STUD_PITCH) / 2;
  const r = Math.max(1.2, BEAM_THICKNESS / 2 - insetMm);

  const shape = createStadiumShape(halfSpan, r);
  for (const hx of [-halfSpan, halfSpan]) {
    const hole = new THREE.Path();
    hole.absarc(hx, 0, HOLE_RADIUS + insetMm * 0.5, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }

  const slotSpan = Math.max(8, halfSpan - STUD_PITCH);
  const slotR = 2.45 + insetMm * 0.2;
  shape.holes.push(createStadiumPath(slotSpan, slotR));

  const bevel = insetMm > 0 ? 0.05 : 0.22;
  const totalZ = Math.max(2.0, BEAM_THICKNESS - insetMm * 2);
  const depth = totalZ - bevel * 2;
  const body = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: insetMm > 0 ? 0.05 : 0.18,
    bevelSegments: 2,
    curveSegments: 20,
  });
  body.translate(0, 0, -depth / 2);

  if (insetMm > 0) return body;

  return mergeNormalized([
    body,
    createHoleBoss(-halfSpan, 0, BEAM_THICKNESS, HOLE_RADIUS, 3.15),
    createHoleBoss(halfSpan, 0, BEAM_THICKNESS, HOLE_RADIUS, 3.15),
  ]);
}

function createPistonGeometry(insetMm: number): THREE.BufferGeometry {
  const w = 11.6 - insetMm * 2;
  const h = 10.6 - insetMm * 2;
  const shape = createRoundedRectShape(w, h, 2.0);
  const hole = new THREE.Path();
  hole.absarc(0, 0, HOLE_RADIUS + insetMm * 0.5, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  const totalZ = Math.max(3.0, 9.4 - insetMm * 2);
  const bevel = insetMm > 0 ? 0.05 : 0.25;
  const depth = totalZ - bevel * 2;
  const body = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: insetMm > 0 ? 0.05 : 0.2,
    bevelSegments: 2,
    curveSegments: 20,
  });
  body.translate(0, 0, -depth / 2);

  if (insetMm > 0) return body;
  return mergeNormalized([body, createHoleBoss(0, 0, totalZ + 0.1, HOLE_RADIUS, 3.3)]);
}

function createUniversalJointGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const span = Math.max(20, (def.lengthStuds || 3) * STUD_PITCH - insetMm * 2);
  const half = span / 2;
  const r = Math.max(2.2, 3.6 - insetMm);

  // Two end axle sockets with cross-axle holes
  const socketShape = new THREE.Shape();
  socketShape.absarc(0, 0, r, 0, Math.PI * 2, false);
  socketShape.holes.push(createCrossAxlePath(insetMm));
  const socketA = new THREE.ExtrudeGeometry(socketShape, {
    depth: 6.4,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.14,
    bevelSize: 0.1,
    bevelSegments: 1,
    curveSegments: 16,
  });
  socketA.translate(0, 0, -half);
  const socketB = socketA.clone();
  socketB.translate(0, 0, span - 6.4);

  if (insetMm > 0) {
    const core = new THREE.CylinderGeometry(3.2 - insetMm, 3.2 - insetMm, span - 8, 12);
    core.rotateX(Math.PI / 2);
    return mergeNormalized([socketA, core, socketB]);
  }

  // Forked yokes rotated 90 deg from each other around Z + central cross spider
  const parts: THREE.BufferGeometry[] = [socketA, socketB];
  const prongLen = Math.max(4.5, half - 5.2);
  for (const xSign of [-1, 1]) {
    const prongA = new THREE.BoxGeometry(1.4, 3.4, prongLen);
    prongA.translate(xSign * 2.4, 0, -(half - 6.2 - prongLen / 2));
    parts.push(prongA);
  }
  for (const ySign of [-1, 1]) {
    const prongB = new THREE.BoxGeometry(3.4, 1.4, prongLen);
    prongB.translate(0, ySign * 2.4, half - 6.2 - prongLen / 2);
    parts.push(prongB);
  }
  const spider = new THREE.BoxGeometry(4.2, 4.2, 4.2);
  parts.push(spider);
  return mergeNormalized(parts);
}

function createShockAbsorberGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const conns = def.connectors;
  const xA = conns[0]?.localPosition[0] ?? -20;
  const xB = conns[1]?.localPosition[0] ?? 20;
  const span = Math.max(20, Math.abs(xB - xA));
  const variant = def.geometrySpec?.variant ?? 'soft';
  const wireR = variant === 'hard' || variant === 'hd' ? 0.95 : 0.68;

  const parts: THREE.BufferGeometry[] = [];
  const endOuterR = Math.max(2.2, 3.8 - insetMm);
  const eyeletShape = new THREE.Shape();
  eyeletShape.absarc(0, 0, endOuterR, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, HOLE_RADIUS + insetMm * 0.4, 0, Math.PI * 2, true);
  eyeletShape.holes.push(hole);
  const eyeletTemplate = new THREE.ExtrudeGeometry(eyeletShape, {
    depth: Math.max(2, 7.2 - insetMm * 2),
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.16,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 16,
  });
  eyeletTemplate.translate(0, 0, -Math.max(2, 7.2 - insetMm * 2) / 2);

  for (const c of conns) {
    const end = eyeletTemplate.clone();
    end.translate(...c.localPosition);
    parts.push(end);
  }
  eyeletTemplate.dispose();

  const barrelLen = span * 0.48;
  const barrel = new THREE.CylinderGeometry(Math.max(2.4, 4.1 - insetMm), Math.max(2.4, 4.1 - insetMm), barrelLen, 18);
  barrel.rotateZ(Math.PI / 2);
  barrel.translate(xA + barrelLen * 0.52, 0, 0);
  parts.push(barrel);

  const shaftLen = span * 0.62;
  const shaft = new THREE.CylinderGeometry(1.75 - insetMm * 0.3, 1.75 - insetMm * 0.3, shaftLen, 14);
  shaft.rotateZ(Math.PI / 2);
  shaft.translate(xB - shaftLen * 0.52, 0, 0);
  parts.push(shaft);

  // Evenly spaced spring coils across center span
  const coilCount = Math.max(5, Math.round(span / 4.5));
  const coilSpan = span - 14;
  const coilStart = (xA + xB) / 2 - coilSpan / 2;
  for (let i = 0; i < coilCount; i++) {
    const x = coilStart + (coilSpan * i) / Math.max(1, coilCount - 1);
    const coil = new THREE.TorusGeometry(Math.max(2.8, 4.5 - insetMm), Math.max(0.35, wireR - insetMm * 0.2), 8, 18);
    coil.rotateY(Math.PI / 2);
    coil.translate(x, 0, 0);
    parts.push(coil);
  }
  return mergeNormalized(parts);
}

function createLinearActuatorGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const lenStuds = def.lengthStuds || 11;
  const totalLen = lenStuds * STUD_PITCH;
  const baseX = -((lenStuds - 1) / 2) * STUD_PITCH;
  const trunnionX = lenStuds <= 7 ? -2 * STUD_PITCH : baseX + 1.5 * STUD_PITCH;
  const barrelEndX = baseX + totalLen * 0.62;

  if (insetMm > 0) {
    const housing = new THREE.BoxGeometry(Math.max(10, barrelEndX - baseX - 2), 11 - insetMm, 9 - insetMm);
    housing.translate((baseX + barrelEndX) * 0.5, 0, 0);
    return housing;
  }

  const parts: THREE.BufferGeometry[] = [];

  // Rear gearbox housing spanning from baseX (rear axle input) to trunnionX+4
  const housingLen = Math.max(12, trunnionX - baseX + 8.0);
  const hShape = createRoundedRectShape(housingLen, 11.2, 2.0);
  const hBody = new THREE.ExtrudeGeometry(hShape, {
    depth: 9.6,
    bevelEnabled: false,
    curveSegments: 20,
  });
  hBody.translate(baseX + housingLen * 0.5 + 1.2, 0, -4.8);
  parts.push(hBody);

  // Rear input cross-axle socket RIGHT AT baseX facing -X (unobstructed!)
  const driveSocketShape = new THREE.Shape();
  driveSocketShape.absarc(0, 0, 4.35, 0, Math.PI * 2, false);
  driveSocketShape.holes.push(createCrossAxlePath(0));
  const driveSocket = new THREE.ExtrudeGeometry(driveSocketShape, {
    depth: 4.8,
    bevelEnabled: false,
    curveSegments: 24,
  });
  driveSocket.translate(0, 0, -2.4);
  driveSocket.rotateY(Math.PI / 2);
  driveSocket.translate(baseX + 0.6, 0, 0);
  parts.push(driveSocket);

  // Trunnion mounting ear with pierced Z-axis pin hole at mount_base (trunnionX)
  const earShape = createStadiumShape(1.8, 3.7);
  const ear = createExtrudedWithCounterbores(earShape, [[0, 0]], [], 7.8, {
    insetMm: 0,
    curveSegments: 24,
  });
  ear.translate(trunnionX, 0, 0);
  parts.push(ear);

  // Main stepped outer cylinder jacket (LBG shell)
  const barrelStartX = trunnionX + 6.0;
  const barrelLen = Math.max(10.0, barrelEndX - barrelStartX);
  const barrel = new THREE.CylinderGeometry(4.75, 4.75, barrelLen, 28);
  barrel.rotateZ(Math.PI / 2);
  barrel.translate(barrelStartX + barrelLen * 0.5, 0, 0);
  parts.push(barrel);

  // Subtle reinforcing rings along barrel
  const ringCount = lenStuds <= 7 ? 1 : 2;
  for (let i = 1; i <= ringCount; i++) {
    const rx = barrelStartX + (barrelLen * i) / (ringCount + 1);
    const ring = new THREE.CylinderGeometry(5.15, 5.15, 1.6, 28);
    ring.rotateZ(Math.PI / 2);
    ring.translate(rx, 0, 0);
    parts.push(ring);
  }

  return mergeNormalized(parts);
}

function createTurntable60TGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant ?? 'top_18938';
  const openInnerR = 12.0 + insetMm * 0.5;
  const flangeOuterR = 25.5 - insetMm * 0.5;
  const pinCenters: [number, number][] =
    insetMm === 0
      ? def.connectors
          .filter((c) => c.type === 'PIN_HOLE' && c.id !== 'center')
          .map((c) => [c.localPosition[0], c.localPosition[1]])
      : [];

  if (variant === 'base_18939') {
    const flangeShape = new THREE.Shape();
    flangeShape.absarc(0, 0, flangeOuterR, 0, Math.PI * 2, false);
    const bore = new THREE.Path();
    bore.absarc(0, 0, openInnerR, 0, Math.PI * 2, true);
    flangeShape.holes.push(bore);
    const baseDepth = Math.max(2.0, 4.0 - insetMm * 2);
    const basePlate = createExtrudedWithCounterbores(flangeShape, pinCenters, [], baseDepth, {
      insetMm,
      curveSegments: insetMm > 0 ? 14 : 28,
    });
    basePlate.translate(0, 0, -2.0);
    if (insetMm > 0) return basePlate;

    // Raised circular raceway collar on +Z face mating into 18938
    const raceOuterR = 24.2;
    const raceInnerR = 22.0;
    const raceShape = new THREE.Shape();
    raceShape.absarc(0, 0, raceOuterR, 0, Math.PI * 2, false);
    const raceHole = new THREE.Path();
    raceHole.absarc(0, 0, raceInnerR, 0, Math.PI * 2, true);
    raceShape.holes.push(raceHole);
    const raceway = new THREE.ExtrudeGeometry(raceShape, {
      depth: 2.2,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.1,
      bevelSegments: 1,
      curveSegments: 32,
    });
    raceway.translate(0, 0, 0.0);
    return mergeNormalized([basePlate, raceway]);
  }

  // top_18938: 60T bevel-style gear ring + inner 8-hole structural flange
  const bevelEnabled = insetMm === 0;
  const bevelThickness = bevelEnabled ? 0.16 : 0;
  const bevelSize = bevelEnabled ? 0.05 : 0;
  const { shape: rimShape } = buildInvoluteGearRimShape(60, insetMm, bevelSize);
  const rimBore = new THREE.Path();
  rimBore.absarc(0, 0, 23.0 + insetMm * 0.4, 0, Math.PI * 2, true);
  rimShape.holes.push(rimBore);

  const gearRing = new THREE.ExtrudeGeometry(rimShape, {
    depth: Math.max(2.0, 3.8 - insetMm),
    bevelEnabled,
    bevelThickness,
    bevelSize,
    bevelSegments: 1,
    curveSegments: insetMm > 0 ? 12 : 18,
  });
  gearRing.translate(0, 0, -1.9);

  const flangeShape = new THREE.Shape();
  flangeShape.absarc(0, 0, flangeOuterR, 0, Math.PI * 2, false);
  const bore = new THREE.Path();
  bore.absarc(0, 0, openInnerR, 0, Math.PI * 2, true);
  flangeShape.holes.push(bore);
  const innerFlange = createExtrudedWithCounterbores(
    flangeShape,
    pinCenters,
    [],
    Math.max(2.0, 3.8 - insetMm),
    {
      insetMm,
      curveSegments: insetMm > 0 ? 12 : 28,
    },
  );
  innerFlange.translate(0, 0, -1.9);

  return mergeNormalized([gearRing, innerFlange]);
}

function createGearRack18942Geometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const len = def.lengthStuds * STUD_PITCH - 0.4 - insetMm * 2; // 111.6mm
  const halfW = len / 2;
  const bodyBottom = -7.8 + insetMm;
  const bodyTop = 5.4 - insetMm;

  const shape = new THREE.Shape();
  shape.moveTo(-halfW, bodyBottom);
  shape.lineTo(halfW, bodyBottom);
  shape.lineTo(halfW, bodyTop);

  // 32 teeth along top face (+Y)
  const toothCount = 32;
  const toothSpan = len - 2.0;
  const startX = -toothSpan / 2;
  const pitch = toothSpan / toothCount;
  for (let i = toothCount - 1; i >= 0; i--) {
    const xEnd = startX + (i + 0.9) * pitch;
    const xTipR = startX + (i + 0.65) * pitch;
    const xTipL = startX + (i + 0.35) * pitch;
    const xStart = startX + (i + 0.1) * pitch;
    shape.lineTo(xEnd, bodyTop);
    shape.lineTo(xTipR, bodyTop + 2.4 - insetMm * 0.4);
    shape.lineTo(xTipL, bodyTop + 2.4 - insetMm * 0.4);
    shape.lineTo(xStart, bodyTop);
  }
  shape.lineTo(-halfW, bodyTop);
  shape.closePath();

  const depth = Math.max(2.0, BEAM_THICKNESS - insetMm * 2);
  const { pinCenters, axleCenters } =
    insetMm === 0 ? splitConnectorHoleCenters(def) : { pinCenters: [], axleCenters: [] };
  return createExtrudedWithCounterbores(shape, pinCenters, axleCenters, depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 8 : 18,
  });
}

function createCrankCamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 6575 Technic Cam: thin 4mm eccentric cam lobe (axle hole at -4mm, pin hole at +4mm)
  const c1x = -STUD_PITCH / 2;
  const c2x = STUD_PITCH / 2;
  const r1 = Math.max(2.4, 5.8 - insetMm);
  const r2 = Math.max(1.8, 3.85 - insetMm);
  const dist = c2x - c1x;
  const cosAlpha = Math.max(-0.99, Math.min(0.99, (r1 - r2) / dist));
  const alpha = Math.acos(cosAlpha);

  const shape = new THREE.Shape();
  shape.absarc(c1x, 0, r1, alpha, Math.PI * 2 - alpha, false);
  shape.lineTo(c2x + r2 * Math.cos(-alpha), r2 * Math.sin(-alpha));
  shape.absarc(c2x, 0, r2, -alpha, alpha, false);
  shape.closePath();

  const depth = Math.max(1.5, THIN_BEAM_THICKNESS - insetMm * 2);
  const { pinCenters, axleCenters } =
    insetMm === 0 ? splitConnectorHoleCenters(def) : { pinCenters: [], axleCenters: [] };
  return createExtrudedWithCounterbores(shape, pinCenters, axleCenters, depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 24,
  });
}

function createSteeringLinkGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const halfSpan = ((def.lengthStuds - 1) * STUD_PITCH) / 2;
  const shape = createStadiumShape(halfSpan, Math.max(1.2, 2.8 - insetMm));
  punchPinHoles(shape, def, insetMm);
  const depth = Math.max(1.5, 4.0 - insetMm * 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.16,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 18,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

function createPanelGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const wStuds = def.geometrySpec?.widthStuds ?? 5;
  const hStuds = def.geometrySpec?.heightStuds ?? 3;
  const w = wStuds * STUD_PITCH - 0.4 - insetMm * 2;
  const h = hStuds * STUD_PITCH - 0.4 - insetMm * 2;

  const shape = createRoundedRectShape(w, h, 3.2);
  const holeCoords = punchPinHoles(shape, def, insetMm);
  const depth = Math.max(1.5, 3.2 - insetMm);
  const body = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.18,
    bevelSize: 0.14,
    bevelSegments: 1,
    curveSegments: 16,
  });
  body.translate(0, 0, -depth / 2);
  if (insetMm > 0) return body;

  return mergeNormalized([
    body,
    ...holeCoords.map(([hx, hy]) => createHoleBoss(hx, hy, 4.2, HOLE_RADIUS, 3.1)),
  ]);
}

// ---------- Specialized Technic Part Builders ----------

function createFlipFlopBeamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const halfSpan = ((def.lengthStuds - 1) * STUD_PITCH) / 2;
  const parts: THREE.BufferGeometry[] = [];
  for (const c of def.connectors) {
    if (c.type !== 'PIN_HOLE' && c.type !== 'AXLE_HOLE') continue;
    const [px, py, pz] = c.localPosition;
    const isPerpY = Math.abs(c.localDirection[1]) > 0.7;
    const isLeft = px <= -halfSpan + 0.5;
    const isRight = px >= halfSpan - 0.5;
    const cell = buildHoleSegmentCell(
      isPerpY ? 'Y' : 'Z',
      insetMm,
      isLeft,
      isRight,
      BEAM_THICKNESS / 2,
      c.type === 'AXLE_HOLE',
      BEAM_THICKNESS,
      { negX: !isLeft, posX: !isRight },
    );
    cell.translate(px, py, pz);
    parts.push(cell);
  }
  if (parts.length === 0) {
    return createBeamGeometry(def, insetMm);
  }
  return mergeNormalized(parts);
}

function createDoubleBentBeamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 32009 (32009.dat): continuous double-45° bent beam with 8 counterbored pin holes & 2 end cross-axle holes
  const r = Math.max(1.2, BEAM_THICKNESS / 2 - insetMm);
  const depth = Math.max(1.5, BEAM_THICKNESS - insetMm * 2);
  const d = 16.0; // (0,0) -> (16,16) 45° bend offset
  const k = r * (Math.SQRT2 - 1); // exact miter offset along X for 45° corner

  const shape = new THREE.Shape();
  // Bottom edge left-to-right starting at (-48, -r)
  shape.moveTo(-6 * STUD_PITCH, -r);
  shape.lineTo(k, -r);
  // Outer diagonal corner rising at 45° to (16+k, 16-r)
  shape.lineTo(d + k, d - r);
  // Short upper arm bottom edge to right end (32, 16-r)
  shape.lineTo(4 * STUD_PITCH, d - r);
  // Right semicircular end cap centered at (32, 16)
  shape.absarc(4 * STUD_PITCH, d, r, -Math.PI / 2, Math.PI / 2, false);
  // Short upper arm top edge back to inner diagonal corner (16-k, 16+r)
  shape.lineTo(d - k, d + r);
  // Inner diagonal edge descending at 45° to (-k, +r)
  shape.lineTo(-k, r);
  // Long lower arm top edge back to left end (-48, +r)
  shape.lineTo(-6 * STUD_PITCH, r);
  // Left semicircular end cap centered at (-48, 0)
  shape.absarc(-6 * STUD_PITCH, 0, r, Math.PI / 2, (3 * Math.PI) / 2, false);
  shape.closePath();

  const { pinCenters, axleCenters } =
    insetMm === 0 ? splitConnectorHoleCenters(def) : { pinCenters: [], axleCenters: [] };
  return createExtrudedWithCounterbores(shape, pinCenters, axleCenters, depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 8 : 24,
  });
}

function createRotor3Blade32125Geometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 32125 (32125.dat): center cross-axle hub + 3 radial 2-hole rotor arms at 120°
  const rOuter = Math.max(2.2, 4.2 - insetMm);
  const depth = Math.max(2.0, BEAM_THICKNESS - insetMm * 2);
  const hubShape = new THREE.Shape();
  hubShape.absarc(0, 0, 5.2 - insetMm, 0, Math.PI * 2, false);
  const hub = createExtrudedWithCounterbores(hubShape, [], [[0, 0]], depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 10 : 24,
  });
  const parts: THREE.BufferGeometry[] = [hub];
  for (let i = 0; i < 3; i++) {
    const ang = (i * Math.PI * 2) / 3;
    const armShape = createStadiumShape(1.0 * STUD_PITCH, rOuter);
    const arm = createExtrudedWithCounterbores(
      armShape,
      insetMm === 0
        ? [
            [0.25 * STUD_PITCH, 0],
            [1.25 * STUD_PITCH, 0],
          ]
        : [],
      [],
      Math.max(1.6, THIN_BEAM_THICKNESS - insetMm * 1.5),
      { insetMm, curveSegments: insetMm > 0 ? 8 : 20 },
    );
    arm.translate(1.25 * STUD_PITCH, 0, 0);
    arm.rotateZ(ang);
    parts.push(arm);
  }
  void def;
  return mergeNormalized(parts);
}

function createQuarterEllipseGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const R = 2 * STUD_PITCH + 3.6 - insetMm;
  const shape = new THREE.Shape();
  shape.moveTo(-3.6 + insetMm, -3.6 + insetMm);
  shape.lineTo(R, -3.6 + insetMm);
  shape.absarc(0, 0, R, -0.18, Math.PI / 2 + 0.18, false);
  shape.lineTo(-3.6 + insetMm, -3.6 + insetMm);
  shape.closePath();
  if (insetMm === 0) punchPinHoles(shape, def, insetMm);
  const depth = Math.max(1.5, THIN_BEAM_THICKNESS - insetMm * 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.14,
    bevelSize: 0.1,
    bevelSegments: 1,
    curveSegments: insetMm > 0 ? 8 : 16,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

function createBiscuitBeamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const outer = createRoundedRectShape(23.6 - insetMm * 2, 23.6 - insetMm * 2, 3.8);
  if (insetMm === 0) punchPinHoles(outer, def, insetMm);
  const depth = Math.max(2, BEAM_THICKNESS - insetMm * 2);
  const g = new THREE.ExtrudeGeometry(outer, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.18,
    bevelSize: 0.14,
    bevelSegments: 1,
    curveSegments: insetMm > 0 ? 6 : 12,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

function createMultiHubGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  if (def.geometrySpec?.variant === '3way_10288') {
    return createAngleConnector3Way10288Geometry(insetMm);
  }
  return createConnectorDrivenGeometry(def, insetMm);
}

function createToggleJointGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  if (def.geometrySpec?.variant === 'double_toggle') {
    return createToggleDouble87408Geometry(insetMm);
  }
  return createConnectorDrivenGeometry(def, insetMm);
}

function createBallSocketGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const firstConn = def.connectors[0];
  const isPinStem = firstConn?.type === 'PIN';
  const stemZ = def.geometrySpec?.variant === 'forked_32174' ? -STUD_PITCH : -0.5 * STUD_PITCH;
  const cupZ = def.geometrySpec?.variant === 'forked_32174' ? STUD_PITCH : 0.5 * STUD_PITCH;
  const stem = isPinStem
    ? (() => {
        const s = buildFrictionPinShaft(STUD_PITCH, insetMm);
        s.rotateY(Math.PI);
        s.translate(0, 0, stemZ);
        return s;
      })()
    : (() => {
        const s = buildHollowBarrelGeometry(
          Math.max(2.3, 3.6 - insetMm),
          HOLE_RADIUS,
          Math.max(3.0, 7.4 - insetMm * 2),
          insetMm,
          true,
        );
        s.translate(0, 0, stemZ);
        return s;
      })();

  if (insetMm > 0) {
    const cup = new THREE.SphereGeometry(4.4 - insetMm, 12, 10);
    cup.translate(0, 0, cupZ);
    return mergeNormalized([stem, cup]);
  }

  // Open C-socket cup with inner ball cavity
  const cup = new THREE.SphereGeometry(4.6, 18, 12, 0, Math.PI * 2, 0.55, Math.PI - 0.55);
  cup.rotateX(Math.PI / 2);
  cup.translate(0, 0, cupZ);
  const rim = new THREE.TorusGeometry(3.3, 0.85, 10, 20);
  rim.translate(0, 0, cupZ + 2.6);
  const parts: THREE.BufferGeometry[] = [stem, cup, rim];
  if (def.geometrySpec?.variant === 'forked_32174') {
    const neck = new THREE.BoxGeometry(6.8, 6.2, 8.6);
    neck.translate(0, 0, -0.2);
    parts.push(neck);
  }
  return mergeNormalized(parts);
}

function createDifferentialGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const teeth = def.geometrySpec?.teeth ?? 28;
  const ringR = Math.max(10, teeth / 2 + 0.5 - insetMm);
  if (insetMm > 0) {
    const c = new THREE.CylinderGeometry(ringR, ringR, 23, 14);
    c.rotateX(Math.PI / 2);
    return c;
  }

  // Open windowed cage + end rings + end cross-axle hubs
  const parts: THREE.BufferGeometry[] = [];
  const buildGearRing = (ringTeeth: number, zPos: number, taper: 'double' | 'none') => {
    const { shape, finalRootR } = buildInvoluteGearRimShape(ringTeeth, 0, 0.05);
    const bore = new THREE.Path();
    bore.absarc(0, 0, Math.min(6.4, finalRootR - 1.2), 0, Math.PI * 2, true);
    shape.holes.push(bore);
    const ring = new THREE.ExtrudeGeometry(shape, {
      depth: 3.6,
      bevelEnabled: true,
      bevelThickness: 0.16,
      bevelSize: 0.05,
      bevelSegments: 1,
      curveSegments: 16,
    });
    ring.translate(0, 0, -1.8);
    if (taper === 'double') taperBevelTeeth(ring, finalRootR, 'double');
    ring.translate(0, 0, zPos);
    return ring;
  };

  if (teeth === 24) {
    // 24T/16T classic 3L differential: 24T bevel ring on -Z, 16T spur ring on +Z
    parts.push(buildGearRing(24, -9.5, 'double'));
    parts.push(buildGearRing(16, 9.5, 'none'));
  } else {
    // 28T modern differential: 28T bevel ring on -Z, flanged collar on +Z
    parts.push(buildGearRing(28, -9.5, 'double'));
    const flangeShape = new THREE.Shape();
    flangeShape.absarc(0, 0, 11.2, 0, Math.PI * 2, false);
    const fBore = new THREE.Path();
    fBore.absarc(0, 0, 6.4, 0, Math.PI * 2, true);
    flangeShape.holes.push(fBore);
    const collar = new THREE.ExtrudeGeometry(flangeShape, {
      depth: 3.2,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.1,
      bevelSegments: 1,
      curveSegments: 20,
    });
    collar.translate(0, 0, 8.0);
    parts.push(collar);
  }

  // 3 longitudinal cage bars leaving wide open center windows for spider gears
  for (let i = 0; i < 3; i++) {
    const ang = (i * Math.PI * 2) / 3;
    const bar = new THREE.BoxGeometry(2.6, 2.4, 18.5);
    bar.rotateZ(ang);
    bar.translate(Math.cos(ang) * 7.8, Math.sin(ang) * 7.8, 0);
    parts.push(bar);
  }

  // End axle hubs with cross-axle holes
  const endHubShape = new THREE.Shape();
  endHubShape.absarc(0, 0, 4.4, 0, Math.PI * 2, false);
  endHubShape.holes.push(createCrossAxlePath());
  const endHubA = new THREE.ExtrudeGeometry(endHubShape, {
    depth: 4.2,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.1,
    bevelSegments: 1,
    curveSegments: 16,
  });
  endHubA.translate(0, 0, -13.6);
  const endHubB = endHubA.clone();
  endHubB.translate(0, 0, 23.0);
  parts.push(endHubA, endHubB);

  return mergeNormalized(parts);
}

function createDrivingRingGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const len = Math.max(6, def.lengthStuds * STUD_PITCH - 1.2 - insetMm * 2);
  const half = len / 2;
  const outerR = Math.max(2.6, 5.6 - insetMm);
  const grooveR = Math.max(2.4, 4.2 - insetMm);

  const pts = [
    new THREE.Vector2(3.1, -half),
    new THREE.Vector2(outerR, -half),
    new THREE.Vector2(outerR, -1.6),
    new THREE.Vector2(grooveR, -1.3),
    new THREE.Vector2(grooveR, 1.3),
    new THREE.Vector2(outerR, 1.6),
    new THREE.Vector2(outerR, half),
    new THREE.Vector2(3.1, half),
    new THREE.Vector2(3.1, -half),
  ];
  const ring = new THREE.LatheGeometry(pts, insetMm > 0 ? 14 : 24);
  ring.rotateX(Math.PI / 2);

  if (insetMm > 0) return ring;

  // 4 longitudinal engagement splines on each end
  const parts: THREE.BufferGeometry[] = [ring];
  for (let i = 0; i < 4; i++) {
    const ang = (i * Math.PI) / 2;
    for (const zSign of [-1, 1]) {
      const spline = new THREE.BoxGeometry(1.5, 1.4, len * 0.3);
      spline.rotateZ(ang);
      spline.translate(
        Math.cos(ang) * (outerR + 0.3),
        Math.sin(ang) * (outerR + 0.3),
        zSign * (half - len * 0.16),
      );
      parts.push(spline);
    }
  }
  return mergeNormalized(parts);
}

function createGearShifterGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant;
  if (variant === 'rotary') {
    // Authentic LEGO 35188 rotary catch: eccentric cam lobe with punched cross-axle hole + offset follower pin
    const shape = new THREE.Shape();
    shape.absarc(0, 0, Math.max(2.6, 6.2 - insetMm), 0, Math.PI * 2, false);
    shape.holes.push(createCrossAxlePath(insetMm));
    const depth = Math.max(2.0, 7.6 - insetMm * 2);
    const body = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: insetMm === 0,
      bevelThickness: 0.16,
      bevelSize: 0.12,
      bevelSegments: 1,
      curveSegments: insetMm > 0 ? 10 : 22,
    });
    body.translate(0, 0, -depth / 2);
    if (insetMm > 0) return body;
    const lobe = new THREE.CylinderGeometry(2.8, 2.8, depth + 2.4, 16);
    lobe.rotateX(Math.PI / 2);
    lobe.translate(0, 4.4, 0);
    return mergeNormalized([body, lobe]);
  }
  // Authentic LEGO 6641 changeover catch: forked shift lever with bottom cross-axle hub & top pin eye
  const depth = Math.max(2.0, 7.2 - insetMm * 2);
  const leverShape = new THREE.Shape();
  leverShape.absarc(0, 0, Math.max(2.4, 4.0 - insetMm), Math.PI, Math.PI * 2, false);
  leverShape.lineTo(3.2 - insetMm * 0.4, 16);
  leverShape.absarc(0, 16, Math.max(2.2, 3.6 - insetMm), 0, Math.PI, false);
  leverShape.lineTo(-(3.2 - insetMm * 0.4), 0);
  leverShape.closePath();
  const body = createExtrudedWithCounterbores(
    leverShape,
    insetMm === 0 ? [[0, 16]] : [],
    [[0, 0]],
    depth,
    { insetMm, curveSegments: insetMm > 0 ? 8 : 20 },
  );
  if (insetMm > 0) return body;
  const forkL = new THREE.BoxGeometry(1.8, 9.5, 5.2);
  forkL.translate(-4.6, 4.2, 0);
  const forkR = forkL.clone();
  forkR.translate(9.2, 0, 0);
  const cross = new THREE.BoxGeometry(11.0, 2.6, 4.4);
  cross.translate(0, 7.8, 0);
  return mergeNormalized([body, forkL, forkR, cross]);
}

function createBananaGearGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const rInner = 27.5 + insetMm;
  const rOuter = 35.5 - insetMm;
  const rTip = 37.3 - insetMm;
  const toothCount = 35;

  shape.absarc(0, 0, rInner, Math.PI / 2, 0, true);
  for (let i = 0; i < toothCount; i++) {
    const a0 = ((i + 0.1) / toothCount) * (Math.PI / 2);
    const a1 = ((i + 0.35) / toothCount) * (Math.PI / 2);
    const a2 = ((i + 0.65) / toothCount) * (Math.PI / 2);
    const a3 = ((i + 0.9) / toothCount) * (Math.PI / 2);
    shape.lineTo(rOuter * Math.cos(a0), rOuter * Math.sin(a0));
    shape.lineTo(rTip * Math.cos(a1), rTip * Math.sin(a1));
    shape.lineTo(rTip * Math.cos(a2), rTip * Math.sin(a2));
    shape.lineTo(rOuter * Math.cos(a3), rOuter * Math.sin(a3));
  }
  shape.lineTo(0, rOuter);
  shape.closePath();

  if (insetMm === 0) {
    punchPinHoles(shape, def, insetMm);
  }
  const depth = Math.max(3, 7.4 - insetMm * 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.14,
    bevelSize: 0.1,
    bevelSegments: 1,
    curveSegments: insetMm > 0 ? 8 : 20,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

function createPulleyGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const outerR = Math.max(4, (def.geometrySpec?.outerRadiusMm ?? 12) - insetMm);
  if (insetMm > 0) {
    const disc = new THREE.CylinderGeometry(outerR, outerR, 5.6 - insetMm, 16);
    disc.rotateX(Math.PI / 2);
    return disc;
  }

  const isSmall = outerR < 8;
  const grooveR = outerR - (isSmall ? 1.5 : 2.6);
  const rimInnerR = isSmall ? 3.4 : outerR - 3.6;

  // V-grooved pulley rim
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(rimInnerR, -2.8),
    new THREE.Vector2(outerR, -2.8),
    new THREE.Vector2(outerR, -2.0),
    new THREE.Vector2(grooveR, -0.4),
    new THREE.Vector2(grooveR, 0.4),
    new THREE.Vector2(outerR, 2.0),
    new THREE.Vector2(outerR, 2.8),
    new THREE.Vector2(rimInnerR, 2.8),
    new THREE.Vector2(rimInnerR, -2.8),
  ];
  const rim = new THREE.LatheGeometry(pts, 28);
  rim.rotateX(Math.PI / 2);

  // Inner web with center cross-axle hole and 6 circular cutouts/pin holes on 24mm pulley
  const webShape = new THREE.Shape();
  webShape.absarc(0, 0, rimInnerR + 0.3, 0, Math.PI * 2, false);
  webShape.holes.push(createCrossAxlePath());
  if (!isSmall) {
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI) / 3;
      const hole = new THREE.Path();
      hole.absarc(Math.cos(ang) * STUD_PITCH, Math.sin(ang) * STUD_PITCH, 2.15, 0, Math.PI * 2, true);
      webShape.holes.push(hole);
    }
  }
  const web = new THREE.ExtrudeGeometry(webShape, {
    depth: 2.8,
    bevelEnabled: false,
    curveSegments: 22,
  });
  web.translate(0, 0, -1.4);

  const hubShape = new THREE.Shape();
  hubShape.absarc(0, 0, 3.7, 0, Math.PI * 2, false);
  hubShape.holes.push(createCrossAxlePath());
  const hub = new THREE.ExtrudeGeometry(hubShape, {
    depth: 5.6,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.1,
    bevelSegments: 1,
    curveSegments: 18,
  });
  hub.translate(0, 0, -2.8);

  return mergeNormalized([rim, web, hub]);
}

function createSprocketGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const teeth = def.geometrySpec?.teeth ?? 6;
  const pitchR = teeth <= 6 ? 8.2 : 12.6;
  const tipR = pitchR + 2.1 - insetMm;
  const rootR = pitchR - 1.5 - insetMm * 0.5;
  const step = (Math.PI * 2) / teeth;

  const shape = new THREE.Shape();
  for (let i = 0; i < teeth; i++) {
    const base = i * step;
    const aLRoot = base - step * 0.28;
    const aLTip = base - step * 0.08;
    const aRTip = base + step * 0.08;
    const aRRoot = base + step * 0.28;
    if (i === 0) shape.moveTo(rootR * Math.cos(aLRoot), rootR * Math.sin(aLRoot));
    else shape.lineTo(rootR * Math.cos(aLRoot), rootR * Math.sin(aLRoot));
    shape.lineTo(tipR * Math.cos(aLTip), tipR * Math.sin(aLTip));
    shape.lineTo(tipR * Math.cos(aRTip), tipR * Math.sin(aRTip));
    shape.lineTo(rootR * Math.cos(aRRoot), rootR * Math.sin(aRRoot));
  }
  shape.closePath();
  shape.holes.push(createCrossAxlePath(insetMm));

  if (insetMm === 0 && teeth >= 10) {
    for (let i = 0; i < 5; i++) {
      const ang = (i * Math.PI * 2) / 5;
      const hole = new THREE.Path();
      hole.absarc(Math.cos(ang) * 7.2, Math.sin(ang) * 7.2, 2.0, 0, Math.PI * 2, true);
      shape.holes.push(hole);
    }
  }

  const depth = Math.max(2, 3.6 - insetMm * 1.2);
  const disc = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.16,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 14,
  });
  disc.translate(0, 0, -depth / 2);
  if (insetMm > 0) return disc;

  const hubShape = new THREE.Shape();
  hubShape.absarc(0, 0, 4.2, 0, Math.PI * 2, false);
  hubShape.holes.push(createCrossAxlePath());
  const hub = new THREE.ExtrudeGeometry(hubShape, {
    depth: 7.4,
    bevelEnabled: true,
    bevelThickness: 0.18,
    bevelSize: 0.14,
    bevelSegments: 1,
    curveSegments: 18,
  });
  hub.translate(0, 0, -3.7);
  return mergeNormalized([disc, hub]);
}

function createCvJointGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const isMale = def.geometrySpec?.variant === 'male';
  const shaft = buildHollowBarrelGeometry(
    Math.max(2.2, 3.6 - insetMm),
    HOLE_RADIUS,
    Math.max(4.0, 12.0 - insetMm * 2),
    insetMm,
    true,
  );
  shaft.translate(0, 0, -4.5);
  if (isMale) {
    const head = new THREE.SphereGeometry(Math.max(2.4, 4.1 - insetMm), 16, 14);
    head.translate(0, 0, 5.0);
    if (insetMm > 0) return mergeNormalized([shaft, head]);
    const nub = new THREE.CylinderGeometry(1.2, 1.2, 9.8, 12);
    nub.rotateZ(Math.PI / 2);
    nub.translate(0, 0, 5.0);
    return mergeNormalized([shaft, head, nub]);
  }
  // Female CV cup with hollow socket cavity & side slot walls
  const cup = buildHollowBarrelGeometry(
    Math.max(3.0, 5.2 - insetMm),
    3.6,
    Math.max(4.0, 9.6 - insetMm * 2),
    insetMm,
    false,
  );
  cup.translate(0, 0, 5.0);
  return mergeNormalized([shaft, cup]);
}

function createPneumaticGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant;
  if (variant === 'switch') {
    // Authentic LEGO 4694 pneumatic valve switch: punched mounting ears (±8,0), valve body, 3 bottom hose barbs & toggle lever
    const shape = createStadiumShape(STUD_PITCH, Math.max(2.4, 4.8 - insetMm));
    const body = createExtrudedWithCounterbores(
      shape,
      insetMm === 0
        ? [
            [-STUD_PITCH, 0],
            [STUD_PITCH, 0],
          ]
        : [],
      [],
      Math.max(2.2, 7.6 - insetMm * 2),
      { insetMm, curveSegments: insetMm > 0 ? 8 : 20 },
    );
    const lever = new THREE.BoxGeometry(3.2 - insetMm * 0.4, 9.5 - insetMm, 3.6 - insetMm * 0.4);
    lever.translate(0, 8.2, 0);
    const parts: THREE.BufferGeometry[] = [body, lever];
    if (insetMm === 0) {
      for (const bx of [-5.2, 0, 5.2]) {
        const barb = new THREE.CylinderGeometry(1.5, 1.7, 4.5, 12);
        barb.translate(bx, -6.2, 0);
        parts.push(barb);
      }
    }
    return mergeNormalized(parts);
  }
  const isWide = def.id === 'pneumatic_cylinder_2x11';
  const len = Math.max(32, (def.lengthStuds || (variant === 'pump' ? 6 : 11)) * STUD_PITCH - 8);
  const barrelR = isWide
    ? 7.8
    : variant === 'cylinder_small'
      ? 4.6
      : variant === 'pump_large'
        ? 7.4
        : 5.5;
  const barrel = new THREE.CylinderGeometry(barrelR - insetMm, barrelR - insetMm, len * 0.54, 18);
  barrel.rotateZ(Math.PI / 2);
  barrel.translate(-len * 0.2, 0, 0);
  const rod = new THREE.CylinderGeometry(2.1 - insetMm * 0.4, 2.1 - insetMm * 0.4, len * 0.52, 14);
  rod.rotateZ(Math.PI / 2);
  rod.translate(len * 0.22, 0, 0);

  const parts: THREE.BufferGeometry[] = [barrel, rod];
  if (insetMm === 0) {
    const eyeShape = new THREE.Shape();
    eyeShape.absarc(0, 0, 3.8, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
    eyeShape.holes.push(hole);
    const eyeTemplate = new THREE.ExtrudeGeometry(eyeShape, {
      depth: 7.0,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.1,
      bevelSegments: 1,
      curveSegments: 14,
    });
    eyeTemplate.translate(0, 0, -3.5);
    for (const c of def.connectors) {
      if (c.type !== 'PIN_HOLE') continue;
      const e = eyeTemplate.clone();
      e.translate(...c.localPosition);
      parts.push(e);
    }
    eyeTemplate.dispose();
  }
  return mergeNormalized(parts);
}

function createEnginePartGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant;
  if (variant === 'piston') {
    // Authentic LEGO 2851 round engine piston: hollow lower skirt + punched Z-axis wrist-pin hole at (0,-3.2,0)
    const r = Math.max(2.6, 5.6 - insetMm);
    const h = Math.max(4.0, 9.2 - insetMm * 2);
    if (insetMm > 0) return new THREE.CylinderGeometry(r, r, h, 14);
    const crown = new THREE.CylinderGeometry(r, r, 3.6, 20);
    crown.translate(0, 2.8, 0);
    const skirtShape = createRoundedRectShape(7.2, 6.4, 1.4);
    const skirt = createExtrudedWithCounterbores(skirtShape, [[0, -0.4]], [], 6.4, {
      insetMm: 0,
      curveSegments: 16,
    });
    skirt.translate(0, -1.6, 0);
    return mergeNormalized([crown, skirt]);
  }
  if (variant === 'conrod') {
    // Authentic LEGO 2852 connecting rod: slim tapered rod with counterbored small & big end pin holes
    const r = Math.max(1.8, 3.4 - insetMm);
    const shape = createStadiumShape(STUD_PITCH, r);
    const rod = createExtrudedWithCounterbores(
      shape,
      insetMm === 0
        ? [
            [-STUD_PITCH, 0],
            [STUD_PITCH, 0],
          ]
        : [],
      [],
      Math.max(1.8, 4.2 - insetMm * 1.4),
      { insetMm, curveSegments: insetMm > 0 ? 8 : 20 },
    );
    rod.rotateZ(Math.PI / 2);
    return rod;
  }
  if (variant === 'crankshaft') {
    // Authentic LEGO 2853a/2854 crankshaft web: teardrop web with punched main cross-axle hole + offset crank pin
    const shape = new THREE.Shape();
    shape.absarc(0, 0, Math.max(2.4, 4.4 - insetMm), Math.PI, Math.PI * 2, false);
    shape.lineTo(3.2 - insetMm * 0.4, 5.6);
    shape.absarc(0, 5.6, Math.max(2.0, 3.2 - insetMm), 0, Math.PI, false);
    shape.closePath();
    const web = createExtrudedWithCounterbores(shape, [], [[0, 0]], Math.max(2.0, 7.6 - insetMm * 2), {
      insetMm,
      curveSegments: insetMm > 0 ? 8 : 20,
    });
    const pin = new THREE.CylinderGeometry(
      Math.max(1.4, 2.35 - insetMm * 0.4),
      Math.max(1.4, 2.35 - insetMm * 0.4),
      Math.max(4.0, 12.0 - insetMm * 2),
      16,
    );
    pin.rotateX(Math.PI / 2);
    pin.translate(0, 5.6, 0);
    return mergeNormalized([web, pin]);
  }
  // Authentic LEGO 2850b hollow cylinder block with punched central bore & side pin-hole mounting ears
  if (insetMm > 0) {
    return new THREE.BoxGeometry(15.6 - insetMm * 2, 14.0 - insetMm * 2, 15.6 - insetMm * 2);
  }
  const blockShape = createRoundedRectShape(15.6, 15.6, 1.4);
  const bore = new THREE.Path();
  bore.absarc(0, 0, 5.4, 0, Math.PI * 2, true);
  blockShape.holes.push(bore);
  const body = new THREE.ExtrudeGeometry(blockShape, {
    depth: 13.6,
    bevelEnabled: false,
    curveSegments: 24,
  });
  body.translate(0, 0, -6.8);
  body.rotateX(-Math.PI / 2);
  const earL = buildHollowBarrelGeometry(3.6, HOLE_RADIUS, 7.6, 0, false);
  earL.translate(-STUD_PITCH, 0, 0);
  const earR = earL.clone();
  earR.translate(2 * STUD_PITCH, 0, 0);
  return mergeNormalized([body, earL, earR]);
}

function createSuspensionArmGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  if (def.geometrySpec?.variant === 'hub') {
    // Authentic steering wheel bearing / knuckle frame (11949 / 11950): central axle hub + top/bottom kingpin barrels + tie-rod ear
    const scale = def.lengthStuds >= 4 ? 1.5 : 1.0;
    const hub = buildHollowBarrelGeometry(Math.max(3.0, 6.0 - insetMm), HOLE_RADIUS, Math.max(4.0, 11.2 - insetMm * 2), insetMm, true);
    const kpTop = buildHollowBarrelGeometry(Math.max(2.2, 3.8 - insetMm), HOLE_RADIUS + insetMm * 0.4, Math.max(3.0, 7.6 - insetMm * 2), insetMm, false);
    kpTop.rotateX(-Math.PI / 2);
    kpTop.translate(0, scale * STUD_PITCH, 0);
    const kpBot = kpTop.clone();
    kpBot.translate(0, -2 * scale * STUD_PITCH, 0);
    const tie = kpTop.clone();
    tie.translate(scale * STUD_PITCH, -scale * STUD_PITCH, 0);
    const bridge = new THREE.BoxGeometry(scale * STUD_PITCH + 2, scale * 2 * STUD_PITCH - 2, Math.max(2.0, 6.2 - insetMm * 2));
    bridge.translate(scale * 0.35 * STUD_PITCH, 0, 0);
    return mergeNormalized([hub, kpTop, kpBot, tie, bridge]);
  }
  // Authentic open A-frame wishbone suspension arm (32294 / 57515) with triangular center cutout & punched pin holes
  const innerA = def.connectors.find((c) => c.id === 'inner_a')?.localPosition ?? [-16, -4, 0];
  const innerB = def.connectors.find((c) => c.id === 'inner_b')?.localPosition ?? [-16, 4, 0];
  const outer = def.connectors.find((c) => c.id === 'outer')?.localPosition ?? [16, 0, 0];
  const r = Math.max(2.0, 3.6 - insetMm);
  const shape = new THREE.Shape();
  shape.moveTo(innerA[0], innerA[1] - r);
  shape.lineTo(outer[0], outer[1] - r);
  shape.absarc(outer[0], outer[1], r, -Math.PI / 2, Math.PI / 2, false);
  shape.lineTo(innerB[0], innerB[1] + r);
  shape.absarc(innerB[0], innerB[1], r, Math.PI / 2, Math.PI, false);
  shape.lineTo(innerA[0] - r, innerA[1]);
  shape.absarc(innerA[0], innerA[1], r, Math.PI, (3 * Math.PI) / 2, false);
  shape.closePath();

  const spanY = Math.abs(innerB[1] - innerA[1]);
  if (insetMm === 0 && spanY >= 12) {
    const cutout = new THREE.Path();
    cutout.moveTo(innerA[0] + 5.5, innerA[1] + 2.8);
    cutout.lineTo(outer[0] - 8.5, outer[1]);
    cutout.lineTo(innerB[0] + 5.5, innerB[1] - 2.8);
    cutout.closePath();
    shape.holes.push(cutout);
  }
  return createExtrudedWithCounterbores(
    shape,
    insetMm === 0
      ? [
          [innerA[0], innerA[1]],
          [innerB[0], innerB[1]],
          [outer[0], outer[1]],
        ]
      : [],
    [],
    Math.max(2.0, 7.2 - insetMm * 2),
    { insetMm, curveSegments: insetMm > 0 ? 8 : 20 },
  );
}

function createPfMotorGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant ?? 'm';
  const isServo = variant === 'servo';
  const w = variant === 'l' || isServo ? 54 : 46;
  const h = variant === 'xl' ? 38 : 23.2;
  const d = variant === 'xl' ? 38 : 23.2;

  if (insetMm > 0) {
    return new THREE.BoxGeometry(w - insetMm * 2 - 4, h - insetMm * 2, d - insetMm * 2);
  }

  const parts: THREE.BufferGeometry[] = [];
  const makeRoundedBody = (bw: number, bh: number, bd: number, corner: number, cx: number) => {
    const s = createRoundedRectShape(bh, bd, corner);
    const g = new THREE.ExtrudeGeometry(s, {
      depth: bw - 0.4,
      bevelEnabled: true,
      bevelThickness: 0.2,
      bevelSize: 0.16,
      bevelSegments: 1,
      curveSegments: 10,
    });
    g.translate(0, 0, -(bw - 0.4) / 2);
    g.rotateY(Math.PI / 2);
    g.translate(cx, 0, 0);
    return g;
  };

  if (variant === 'm') {
    // Authentic PF M-Motor: cylindrical motor barrel + 3x3 chamfered front gearbox face + punched axle collar
    const rearBarrel = new THREE.CylinderGeometry(11.4, 11.4, 30, 22);
    rearBarrel.rotateZ(Math.PI / 2);
    rearBarrel.translate(-8, 0, 0);
    const frontFace = makeRoundedBody(16, 23.2, 23.2, 2.2, 15);
    const cableStub = new THREE.BoxGeometry(6, 7.5, 9);
    cableStub.translate(-22, 8.5, 0);
    parts.push(rearBarrel, frontFace, cableStub);

    const outCollar = buildHollowBarrelGeometry(6.8, HOLE_RADIUS, 4.6, 0, true);
    outCollar.rotateY(Math.PI / 2);
    outCollar.translate(w / 2 + 1.1, 0, 0);
    parts.push(outCollar);
  } else if (variant === 'xl') {
    // Authentic PF XL-Motor: large 5x5 drum + octagonal front gearbox face + mounting corner flanges
    const drum = new THREE.CylinderGeometry(18.6, 18.6, 36, 24);
    drum.rotateZ(Math.PI / 2);
    drum.translate(-6, 0, 0);
    const frontPlate = makeRoundedBody(12, 37.6, 37.6, 6.0, 17);
    const cableStub = new THREE.BoxGeometry(7, 8, 10);
    cableStub.translate(-22, 14, 0);
    parts.push(drum, frontPlate, cableStub);

    const outCollar = buildHollowBarrelGeometry(8.2, HOLE_RADIUS, 5.2, 0, true);
    outCollar.rotateY(Math.PI / 2);
    outCollar.translate(w / 2 + 1.4, 0, 0);
    parts.push(outCollar);
  } else if (variant === 'servo') {
    // Authentic PF Servo: stepped 3x5x7 body + center mounting ears + dual punched front/rear outputs
    const centerBlock = makeRoundedBody(32, 31.6, 23.2, 2.2, 0);
    const frontNose = makeRoundedBody(11, 22.8, 22.8, 2.6, 21);
    const rearNose = makeRoundedBody(11, 22.8, 22.8, 2.6, -21);
    const cableStub = new THREE.BoxGeometry(7, 7, 10);
    cableStub.translate(-12, 16.5, 0);
    parts.push(centerBlock, frontNose, rearNose, cableStub);

    const outFront = buildHollowBarrelGeometry(7.2, HOLE_RADIUS, 5.0, 0, true);
    outFront.rotateY(Math.PI / 2);
    outFront.translate(w / 2 + 1.2, 0, 0);
    const outRear = outFront.clone();
    outRear.translate(-(w + 2.4), 0, 0);
    parts.push(outFront, outRear);
  } else {
    // Authentic PF L-Motor: compact 3x3x7L shell with stepped cooling ribs + front/side mounting flanges
    const mainBody = makeRoundedBody(42, 23.2, 23.2, 2.6, -4);
    const frontHead = makeRoundedBody(12, 23.4, 23.4, 1.6, 21);
    const ribA = new THREE.BoxGeometry(26, 24.4, 18.0);
    ribA.translate(-6, 0, 0);
    const cableStub = new THREE.BoxGeometry(6, 7, 9.5);
    cableStub.translate(-24, 8, 0);
    parts.push(mainBody, frontHead, ribA, cableStub);

    const outCollar = buildHollowBarrelGeometry(7.4, HOLE_RADIUS, 4.8, 0, true);
    outCollar.rotateY(Math.PI / 2);
    outCollar.translate(w / 2 + 1.2, 0, 0);
    parts.push(outCollar);
  }

  for (const c of def.connectors) {
    if (c.type === 'PIN_HOLE') {
      parts.push(createHoleBoss(c.localPosition[0], c.localPosition[1], d + 0.3, HOLE_RADIUS, 3.35));
    }
  }
  return mergeNormalized(parts);
}

function createBatteryBoxGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const slim = def.geometrySpec?.variant === 'slim';
  const w = (slim ? 55.5 : 63.5) - insetMm * 2;
  const h = (slim ? 31.5 : 38) - insetMm * 2;
  const d = (slim ? 23.5 : 31.5) - insetMm * 2;
  if (insetMm > 0) return new THREE.BoxGeometry(w, h, d);
  const body = new THREE.ExtrudeGeometry(createRoundedRectShape(w, h, 3.0), {
    depth: d - 0.8,
    bevelEnabled: true,
    bevelThickness: 0.4,
    bevelSize: 0.3,
    bevelSegments: 2,
    curveSegments: 12,
  });
  body.translate(0, 0, -(d - 0.8) / 2);
  const switchSlide = new THREE.BoxGeometry(10, 4.5, 2.2);
  switchSlide.translate(0, h * 0.28, d / 2 + 0.5);
  const parts: THREE.BufferGeometry[] = [body, switchSlide];
  for (const c of def.connectors) {
    if (c.type === 'PIN_HOLE') {
      parts.push(createHoleBoss(c.localPosition[0], c.localPosition[1], d + 0.4, HOLE_RADIUS, 3.35));
    }
  }
  return mergeNormalized(parts);
}

function createCustomGridGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const cells = def.geometrySpec?.gridCells ?? [];
  if (cells.length === 0) {
    return new THREE.BoxGeometry(7.6 - insetMm * 2, 7.6 - insetMm * 2, 7.6 - insetMm * 2);
  }
  const thin = Boolean(def.geometrySpec?.thin);
  const thickness = thin ? THIN_BEAM_THICKNESS : BEAM_THICKNESS;
  const occupied = new Set(cells.map((c) => `${Math.round(c.x * 2)},${Math.round(c.y * 2)}`));
  const hasNeighbor = (x: number, y: number, dx: number, dy: number) =>
    occupied.has(`${Math.round((x + dx) * 2)},${Math.round((y + dy) * 2)}`);

  const parts: THREE.BufferGeometry[] = [];
  for (const cell of cells) {
    const px = cell.x * STUD_PITCH;
    const py = cell.y * STUD_PITCH;
    const hasL = hasNeighbor(cell.x, cell.y, -1, 0);
    const hasR = hasNeighbor(cell.x, cell.y, 1, 0);
    const hasU = hasNeighbor(cell.x, cell.y, 0, 1);
    const hasD = hasNeighbor(cell.x, cell.y, 0, -1);

    if (cell.kind === 'SOLID') {
      const s = Math.max(2.0, STUD_PITCH - insetMm * 2);
      const d = Math.max(1.5, thickness - insetMm * 2);
      const box = new THREE.BoxGeometry(s, s, d);
      box.translate(px, py, 0);
      parts.push(box);
      continue;
    }

    const axis = cell.axis ?? 'Z';
    if (axis === 'X' || axis === 'Y') {
      const barrel = buildHoleSegmentCell(
        axis,
        insetMm,
        !hasL,
        !hasR,
        BEAM_THICKNESS / 2,
        cell.kind === 'AXLE_HOLE',
        thickness,
        { negX: hasL, posX: hasR, negY: hasD, posY: hasU },
      );
      barrel.translate(px, py, 0);
      parts.push(barrel);
      continue;
    }

    // Z-axis hole cell: round exposed ends cleanly when no horizontal/vertical neighbor
    const roundBoth = !hasL && !hasR && !hasU && !hasD;
    const g = buildHoleSegmentCell(
      'Z',
      insetMm,
      roundBoth || (!hasL && !hasU && !hasD),
      roundBoth || (!hasR && !hasU && !hasD),
      BEAM_THICKNESS / 2,
      cell.kind === 'AXLE_HOLE',
      thickness,
      { negX: hasL, posX: hasR, negY: hasD, posY: hasU },
    );
    g.translate(px, py, 0);
    parts.push(g);
  }
  return mergeNormalized(parts);
}

function createQuarterEllipseBeamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 32249 (3x3 thin), 32250 (3x5 thin), 71708 (2x3 thick), 80286 (2x5 thick) quarter-ellipse liftarms
  const armA = def.geometrySpec?.armAStuds ?? 3;
  const armB = def.geometrySpec?.armBStuds ?? 3;
  const thin = Boolean(def.geometrySpec?.thin);
  const maxX = (armA - 1) * STUD_PITCH;
  const maxY = (armB - 1) * STUD_PITCH;
  const r = Math.max(1.2, BEAM_THICKNESS / 2 - insetMm);
  const depth = Math.max(1.5, (thin ? THIN_BEAM_THICKNESS : BEAM_THICKNESS) - insetMm * 2);

  const shape = new THREE.Shape();
  shape.moveTo(0, -r);
  shape.lineTo(maxX, -r);
  shape.absarc(maxX, 0, r, -Math.PI / 2, 0, false);
  // Smooth elliptical outer curve from (maxX+r, 0) to (0, maxY+r)
  const rx = maxX + r;
  const ry = maxY + r;
  const steps = insetMm > 0 ? 10 : 28;
  for (let i = 1; i <= steps; i++) {
    const t = (i / steps) * (Math.PI / 2);
    shape.lineTo(Math.cos(t) * rx, Math.sin(t) * ry);
  }
  shape.absarc(0, maxY, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-r, 0);
  shape.absarc(0, 0, r, Math.PI, (3 * Math.PI) / 2, false);
  shape.closePath();

  // Inner curved weight-saving cutout window matching real thin 32249 / 32250 molds (~4mm outer curved rib)
  if (insetMm === 0 && thin && armA >= 3 && armB >= 3) {
    const armInner = r + 0.4;
    const ribWidth = 4.0;
    const rawPts: [number, number][] = [];
    const curveSteps = 32;
    for (let i = 0; i <= curveSteps; i++) {
      const t = (i / curveSteps) * (Math.PI / 2);
      const px = Math.cos(t) * rx;
      const py = Math.sin(t) * ry;
      const nxRaw = ry * Math.cos(t);
      const nyRaw = rx * Math.sin(t);
      const nLen = Math.hypot(nxRaw, nyRaw) || 1;
      const ix = px - (nxRaw / nLen) * ribWidth;
      const iy = py - (nyRaw / nLen) * ribWidth;
      rawPts.push([ix, iy]);
    }

    // Clip inward-offset curve against x >= armInner and y >= armInner
    const clipped: [number, number][] = [];
    let xStart: [number, number] | null = null;
    let yEnd: [number, number] | null = null;
    for (let i = 1; i < rawPts.length; i++) {
      const [x0, y0] = rawPts[i - 1];
      const [x1, y1] = rawPts[i];
      if (y0 < armInner && y1 >= armInner) {
        const u = (armInner - y0) / (y1 - y0 || 1);
        const xi = x0 + (x1 - x0) * u;
        if (xi > armInner + 0.2) {
          xStart = [xi, armInner];
        }
      }
      if (x1 >= armInner && y1 >= armInner) {
        clipped.push([x1, y1]);
      }
      if (x0 >= armInner && x1 < armInner) {
        const u = (armInner - x0) / (x1 - x0 || 1);
        const yi = y0 + (y1 - y0) * u;
        if (yi > armInner + 0.2) {
          yEnd = [armInner, yi];
        }
      }
    }

    if (xStart && yEnd && clipped.length >= 2) {
      // Check against every hole boss so the cutout never breaks into a hole wall
      const { pinCenters, axleCenters } = splitConnectorHoleCenters(def);
      const allHoles = [...pinCenters, ...axleCenters];
      const clearsHoles = (pt: [number, number]) =>
        allHoles.every(([hx, hy]) => Math.hypot(pt[0] - hx, pt[1] - hy) >= 3.6);

      const safePts: [number, number][] = [xStart, ...clipped, yEnd];
      // Build CW hole path: (armInner, armInner) -> (armInner, yEnd.y) -> curve down-right -> (xStart.x, armInner) -> close
      const win = new THREE.Path();
      const firstCorner: [number, number] = [armInner, armInner];
      if (clearsHoles(firstCorner)) {
        win.moveTo(firstCorner[0], firstCorner[1]);
        win.lineTo(yEnd[0], yEnd[1]);
        for (let i = safePts.length - 2; i >= 0; i--) {
          win.lineTo(safePts[i][0], safePts[i][1]);
        }
        win.closePath();
        shape.holes.push(win);
      }
    }
  }

  const { pinCenters, axleCenters } =
    insetMm === 0 ? splitConnectorHoleCenters(def) : { pinCenters: [], axleCenters: [] };
  return createExtrudedWithCounterbores(shape, pinCenters, axleCenters, depth, {
    insetMm,
    curveSegments: insetMm > 0 ? 8 : 24,
  });
}

function createSystemPlateGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const n = def.lengthStuds;
  const wStuds = def.geometrySpec?.widthStuds ?? 1;
  const w = n * STUD_PITCH - 0.2 - insetMm * 2;
  const d = wStuds * STUD_PITCH - 0.2 - insetMm * 2;
  const h = Math.max(1.6, 3.2 - insetMm * 1.2);
  const parts: THREE.BufferGeometry[] = [new THREE.BoxGeometry(w, h, d)];
  if (insetMm === 0) {
    const halfX = (n - 1) / 2;
    const halfZ = (wStuds - 1) / 2;
    for (let r = 0; r < wStuds; r++) {
      for (let c = 0; c < n; c++) {
        const stud = new THREE.CylinderGeometry(2.4, 2.4, 1.7, 20);
        stud.translate((c - halfX) * STUD_PITCH, h / 2 + 0.85, (r - halfZ) * STUD_PITCH);
        parts.push(stud);
      }
    }
  }
  return mergeNormalized(parts);
}

function createRoundPlate1x1Geometry(insetMm: number): THREE.BufferGeometry {
  const r = Math.max(1.6, 3.9 - insetMm);
  const h = Math.max(1.6, 3.2 - insetMm * 1.2);
  const base = new THREE.CylinderGeometry(r, r, h, insetMm > 0 ? 12 : 28);
  if (insetMm > 0) return base;
  const stud = new THREE.CylinderGeometry(2.4, 2.4, 1.7, 24);
  stud.translate(0, h / 2 + 0.85, 0);
  return mergeNormalized([base, stud]);
}

function createCheeseSlopeGeometry(insetMm: number): THREE.BufferGeometry {
  const hw = Math.max(1.2, 3.9 - insetMm);
  const hd = Math.max(1.2, 3.9 - insetMm);
  const s = new THREE.Shape();
  s.moveTo(-hw, -3.2 + insetMm);
  s.lineTo(hw, -3.2 + insetMm);
  s.lineTo(hw, -1.6);
  s.lineTo(-hw, 3.2 - insetMm);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: hd * 2, bevelEnabled: false, curveSegments: 8 });
  g.translate(0, 0, -hd);
  return g;
}

function createCurvedSlope1x2Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 11477 (2x1 curved slope with stepped underside on rear half)
  const hw = Math.max(2.0, STUD_PITCH - 0.1 - insetMm);
  const hd = Math.max(1.2, 3.9 - insetMm);
  const yBottom = -3.2 + insetMm;
  const yStep = 0 + insetMm * 0.5;
  const yFrontTop = -1.6;
  const yRearTop = 3.2 - insetMm;

  const s = new THREE.Shape();
  // Front low half bottom -> front vertical lip
  s.moveTo(0, yBottom);
  s.lineTo(hw, yBottom);
  s.lineTo(hw, yFrontTop);
  // Smooth convex upper slope from front (+hw, -1.6) to rear (-hw, +3.2)
  const steps = insetMm > 0 ? 8 : 20;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = hw - t * (hw * 2);
    const y = yFrontTop + Math.sin(t * Math.PI * 0.5) * (yRearTop - yFrontTop);
    s.lineTo(x, y);
  }
  // Stepped rear underside: rear vertical wall down to y=0, step horizontally to x=0, then down to y=-3.2
  s.lineTo(-hw, yStep);
  s.lineTo(0, yStep);
  s.closePath();

  const g = new THREE.ExtrudeGeometry(s, { depth: hd * 2, bevelEnabled: false, curveSegments: 12 });
  g.translate(0, 0, -hd);
  return g;
}

function createPlate1x2PinHoleGeometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 18677 (6168633): 1x2 plate + underside offset Z-axis pin-hole lug
  // Total height excluding studs = 7.6mm (y in [-6.0, +1.6]), matching BEAM_THICKNESS exactly!
  if (insetMm > 0) {
    const plateCol = new THREE.BoxGeometry(
      STUD_PITCH - insetMm * 2,
      Math.max(1.2, 3.2 - insetMm),
      Math.max(2.0, 7.6 - insetMm * 2),
    );
    plateCol.translate(-0.5 * STUD_PITCH, 0, 0);
    const lugCol = new THREE.BoxGeometry(
      Math.max(2.0, 7.8 - insetMm * 2),
      Math.max(2.0, 7.6 - insetMm * 2),
      Math.max(2.0, 7.6 - insetMm * 2),
    );
    lugCol.translate(0.5 * STUD_PITCH, -2.2, 0);
    return mergeNormalized([plateCol, lugCol]);
  }
  const parts: THREE.BufferGeometry[] = [];
  // Left half plate: x in [-7.9, +0.1], y in [-1.6, +1.6], z in [-3.8, +3.8]
  const leftPlate = new THREE.BoxGeometry(STUD_PITCH, 3.2, 7.6);
  leftPlate.translate(-0.5 * STUD_PITCH + 0.1, 0, 0);
  parts.push(leftPlate);
  // Two top studs on the plate at y = 1.6..3.3
  for (const sx of [-0.5 * STUD_PITCH, 0.5 * STUD_PITCH]) {
    const stud = new THREE.CylinderGeometry(2.4, 2.4, 1.7, 20);
    stud.translate(sx, 2.45, 0);
    parts.push(stud);
  }
  // Right half pin-hole lug centered at (+4.0, -2.2, 0):
  // Top flush at y = -2.2 + 3.8 = +1.6; bottom semicircle at y = -2.2 - 3.8 = -6.0 (total height = 7.6mm)
  const lugShape = new THREE.Shape();
  lugShape.moveTo(-3.9, 3.8);
  lugShape.lineTo(3.9, 3.8);
  lugShape.lineTo(3.9, 0);
  lugShape.absarc(0, 0, 3.8, 0, Math.PI, true);
  lugShape.closePath();
  const lug = createExtrudedWithCounterbores(lugShape, [[0, 0]], [], 7.6, { insetMm: 0, curveSegments: 24 });
  lug.translate(0.5 * STUD_PITCH, -2.2, 0);
  parts.push(lug);
  return mergeNormalized(parts);
}

function createBeaconLightGeometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 58176 (6171764): 8mm-diameter dome + 3.1mm bar stem (fits Technic pin inner bore)
  const barR = Math.max(0.9, 1.55 - insetMm);
  const domeR = Math.max(2.0, 4.0 - insetMm);
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0, -6.4 + insetMm),
    new THREE.Vector2(barR, -6.4 + insetMm),
    new THREE.Vector2(barR, 0),
    new THREE.Vector2(domeR, 0),
    new THREE.Vector2(domeR, 2.4),
  ];
  const segs = insetMm > 0 ? 5 : 10;
  for (let i = 1; i <= segs; i++) {
    const a = (i / segs) * (Math.PI / 2);
    pts.push(new THREE.Vector2(domeR * Math.cos(a), 2.4 + (4.0 - insetMm) * Math.sin(a)));
  }
  return new THREE.LatheGeometry(pts, insetMm > 0 ? 12 : 28);
}

function createAxleTowballGeometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 2736: 1L cross axle (-Z) + collar + towball (+Z)
  const axle = createAxleMeshRaw(1.0, insetMm);
  axle.translate(0, 0, -0.5 * STUD_PITCH);
  const collar = new THREE.CylinderGeometry(Math.max(1.5, 2.9 - insetMm), Math.max(1.5, 2.9 - insetMm), 1.2, 16);
  collar.rotateX(Math.PI / 2);
  collar.translate(0, 0, 0.1);
  const neck = new THREE.CylinderGeometry(Math.max(1.0, 1.75 - insetMm * 0.4), Math.max(1.0, 1.75 - insetMm * 0.4), 2.8, 14);
  neck.rotateX(Math.PI / 2);
  neck.translate(0, 0, 1.6);
  const ball = new THREE.SphereGeometry(Math.max(1.8, 3.15 - insetMm), 18, 14);
  ball.translate(0, 0, 4.4);
  return mergeNormalized([axle, collar, neck, ball]);
}

function createPinTowballBarGeometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 80477: friction pin (-Z) + 1L bar + towball (+Z)
  const pin = buildFrictionPinShaft(STUD_PITCH, insetMm);
  pin.rotateY(Math.PI);
  pin.translate(0, 0, -0.5 * STUD_PITCH);
  const bar = new THREE.CylinderGeometry(Math.max(1.0, 1.65 - insetMm * 0.4), Math.max(1.0, 1.65 - insetMm * 0.4), 6.2, 14);
  bar.rotateX(Math.PI / 2);
  bar.translate(0, 0, 3.1);
  const ball = new THREE.SphereGeometry(Math.max(1.8, 3.15 - insetMm), 18, 14);
  ball.translate(0, 0, 8.0);
  return mergeNormalized([pin, bar, ball]);
}

function createBrickPlate73109Geometry(insetMm: number): THREE.BufferGeometry {
  // Authentic LEGO 73109: 1x2 Technic brick with 2 pin holes + integrated lower side plate
  const w = 15.8 - insetMm * 2;
  const h = 9.6 - insetMm * 2;
  const d = 7.8 - insetMm * 2;
  if (insetMm > 0) {
    const brick = new THREE.BoxGeometry(w, h, d);
    const flange = new THREE.BoxGeometry(w, 3.2 - insetMm, d);
    flange.translate(0, -3.2, STUD_PITCH);
    return mergeNormalized([brick, flange]);
  }
  const brickShape = createRoundedRectShape(w, h, 0.4);
  const brick = createExtrudedWithCounterbores(
    brickShape,
    [
      [-0.5 * STUD_PITCH, 0],
      [0.5 * STUD_PITCH, 0],
    ],
    [],
    d,
    { insetMm: 0, curveSegments: 16 },
  );
  const flange = new THREE.BoxGeometry(w, 3.2, 7.8);
  flange.translate(0, -3.2, STUD_PITCH);
  const parts: THREE.BufferGeometry[] = [brick, flange];
  for (const sx of [-0.5 * STUD_PITCH, 0.5 * STUD_PITCH]) {
    const stud = new THREE.CylinderGeometry(2.4, 2.4, 1.7, 16);
    stud.translate(sx, 5.65, 0);
    parts.push(stud);
  }
  return mergeNormalized(parts);
}

function buildGeometryForPart(partTypeId: string, insetMm: number): THREE.BufferGeometry {
  const def = PARTS_CATALOG[partTypeId];
  if (!def) {
    return new THREE.BoxGeometry(8 - insetMm * 2, 8 - insetMm * 2, 8 - insetMm * 2);
  }

  const kind = def.geometrySpec?.kind ?? '';

  switch (kind) {
    case 'custom_grid':
      return createCustomGridGeometry(def, insetMm);
    case 'quarter_ellipse_beam':
      return createQuarterEllipseBeamGeometry(def, insetMm);
    case 'rotor_3blade_32125':
      return createRotor3Blade32125Geometry(def, insetMm);
    case 'axle_towball':
      return createAxleTowballGeometry(insetMm);
    case 'pin_towball_bar':
      return createPinTowballBarGeometry(insetMm);
    case 'brick_plate_73109':
      return createBrickPlate73109Geometry(insetMm);
    case 'system_plate':
      return createSystemPlateGeometry(def, insetMm);
    case 'plate_round_1x1':
      return createRoundPlate1x1Geometry(insetMm);
    case 'slope_cheese':
      return createCheeseSlopeGeometry(insetMm);
    case 'slope_curved_1x2':
      return createCurvedSlope1x2Geometry(insetMm);
    case 'plate_1x2_pin_hole':
      return createPlate1x2PinHoleGeometry(insetMm);
    case 'beacon_light':
      return createBeaconLightGeometry(insetMm);
    case 'straight_beam':
      return createBeamGeometry(def, insetMm);
    case 'flipflop_beam':
      return createFlipFlopBeamGeometry(def, insetMm);
    case 'bent_beam':
      return createBentBeamGeometry(def, insetMm);
    case 'double_bent_beam':
      return createDoubleBentBeamGeometry(def, insetMm);
    case 'quarter_ellipse':
      return createQuarterEllipseGeometry(def, insetMm);
    case 'biscuit_beam':
      return createBiscuitBeamGeometry(def, insetMm);
    case 't_beam':
      return createTBeamGeometry(def, insetMm);
    case 'triangle_beam':
      return createTriangleBeamGeometry(def, insetMm);
    case 'open_frame':
      return createOpenFrameGeometry(def, insetMm);
    case 'h_frame':
      return createHFrameGeometry(def, insetMm);
    case 'holed_brick':
      return createHoledBrickGeometry(def, insetMm);
    case 'holed_plate':
      return createHoledPlateGeometry(def, insetMm);
    case 'open_brick':
      return createOpenBrickGeometry(def, insetMm);
    case 'pin_standard':
    case 'pin_half':
    case 'pin_with_axle':
    case 'pin_bar_holder':
    case 'pin_towball':
      return createPinGeometry(def, insetMm);
    case 'pin_double_block':
      return createPinDoubleBlockGeometry(def, insetMm);
    case 'bush':
      return createBushGeometry(def, insetMm);
    case 'axle':
      return createAxleGeometry(def, insetMm);
    case 'flex_axle':
      return createFlexAxleGeometry(def, insetMm);
    case 'axle_joiner':
      return createAxleJoinerGeometry(def, insetMm);
    case 'angle_connector':
      return createAngleConnectorGeometry(def, insetMm);
    case 'perp_connector':
      return createPerpConnectorGeometry(def, insetMm);
    case 'multi_hub':
      return createMultiHubGeometry(def, insetMm);
    case 'toggle_joint':
      return createToggleJointGeometry(def, insetMm);
    case 'ball_socket':
      return createBallSocketGeometry(def, insetMm);
    case 'spur_gear':
      return createSpurGearGeometry(def, insetMm, false);
    case 'bevel_gear':
      return createSpurGearGeometry(def, insetMm, true);
    case 'crown_gear':
      return createCrownGearGeometry(def, insetMm);
    case 'worm_gear':
      return createWormGearGeometry(def, insetMm);
    case 'gear_rack':
      return createGearRackGeometry(def, insetMm);
    case 'gear_rack_18942':
      return createGearRack18942Geometry(def, insetMm);
    case 'rack_housing':
      return createRackHousingGeometry(def, insetMm);
    case 'knob_wheel':
      return createKnobWheelGeometry(insetMm);
    case 'turntable':
      return createTurntableGeometry(def, insetMm);
    case 'turntable_60t':
      return createTurntable60TGeometry(def, insetMm);
    case 'differential':
      return createDifferentialGeometry(def, insetMm);
    case 'driving_ring':
      return createDrivingRingGeometry(def, insetMm);
    case 'driving_ring_extender':
      return createDrivingRingExtenderGeometry(def, insetMm);
    case 'gear_shifter':
      return createGearShifterGeometry(def, insetMm);
    case 'wave_selector':
      return createWaveSelectorGeometry(insetMm);
    case 'gearbox_housing':
      return createGearboxHousingGeometry(def, insetMm);
    case 'chain_link':
      return createChainLinkGeometry(insetMm);
    case 'tread_link':
      return createTreadLinkGeometry(def, insetMm);
    case 'rubber_belt':
      return createRubberBeltGeometry(def, insetMm);
    case 'rubber_damper':
      return createRubberDamperGeometry(insetMm);
    case 'rubber_track_belt':
      return createRubberTrackBeltGeometry(def, insetMm);
    case 'banana_gear':
      return createBananaGearGeometry(def, insetMm);
    case 'pulley':
      return createPulleyGeometry(def, insetMm);
    case 'sprocket':
      return createSprocketGeometry(def, insetMm);
    case 'slider_rail':
      return createSliderRailGeometry(def, insetMm);
    case 'piston_block':
      return createPistonGeometry(insetMm);
    case 'universal_joint':
      return createUniversalJointGeometry(def, insetMm);
    case 'cv_joint':
      return createCvJointGeometry(def, insetMm);
    case 'shock_absorber':
      return createShockAbsorberGeometry(def, insetMm);
    case 'linear_actuator':
      return createLinearActuatorGeometry(def, insetMm);
    case 'pneumatic':
      return createPneumaticGeometry(def, insetMm);
    case 'actuator_bracket':
    case 'pneumatic_tee':
    case 'pneumatic_tank':
    case 'pneumatic_hose':
    case 'technic_hub':
    case 'pu_motor':
    case 'ev3_motor':
    case 'rc_buggy_motor':
    case 'ir_receiver':
    case 'led_light':
    case 'color_sensor':
    case 'extension_cable':
    case 'ribbed_hose':
    case 'mindstorms_ev3_brick':
    case 'mindstorms_nxt_brick':
    case 'motor_nxt_servo':
    case 'mindstorms_51515_hub':
    case 'ev3_color_sensor':
    case 'ev3_ultrasonic_sensor':
    case 'ev3_touch_sensor':
    case 'ev3_gyro_sensor':
      return createElectronicsExtraGeometry(def, kind, insetMm);
    case 'engine_part':
      return createEnginePartGeometry(def, insetMm);
    case 'engine_fan':
    case 'engine_camshaft':
    case 'engine_head':
      return createEngineExtraGeometry(kind, insetMm);
    case 'rotor_blade':
      return createRotorBladeGeometry(def, insetMm);
    case 'crank_arm':
      return createCrankArmGeometry(insetMm);
    case 'crank_cam':
      return createCrankCamGeometry(def, insetMm);
    case 'steering_link':
      return createSteeringLinkGeometry(def, insetMm);
    case 'steering_arm':
      return createSteeringArmGeometry(def, insetMm);
    case 'steering_wheel':
      return createSteeringWheelGeometry(def, insetMm);
    case 'portal_housing':
      return createPortalHousingGeometry(def, insetMm);
    case 'ball_turntable':
      return createBallTurntableGeometry(insetMm);
    case 'suspension_arm':
      return createSuspensionArmGeometry(def, insetMm);
    case 'panel':
      return createPanelGeometry(def, insetMm);
    case 'curved_panel':
      return createEnhancedCurvedPanelGeometry(def, insetMm);
    case 'tapered_panel':
      return createTaperedPanelGeometry(def, insetMm);
    case 'fairing':
      return createFairingGeometry(def, insetMm);
    case 'wheel_arch':
      return createWheelArchGeometry(def, insetMm);
    case 'seat_panel':
      return createSeatPanelGeometry(insetMm);
    case 'cowl_panel':
      return createCowlPanelGeometry(insetMm);
    case 'panel_plate':
      return createPanelPlateGeometry(def, insetMm);
    case 'pf_motor':
      return createPfMotorGeometry(def, insetMm);
    case 'battery_box':
      return createBatteryBoxGeometry(def, insetMm);
    case 'wheel_hub':
      return createEnhancedWheelHubGeometry(def, insetMm);
    case 'tire':
      return createTireGeometry(def, insetMm);
    case 'bucket':
    case 'crane_hook':
    case 'winch_drum':
    case 'string_reel':
    case 'forklift_fork':
    case 'dozer_blade':
    case 'outrigger_foot':
    case 'rubber_pad':
    case 'shooter':
    case 'weight_block':
    case 'pullback_motor':
    case 'bumper_bar':
    case 'side_mirror':
    case 'exhaust_pipe':
      return createSpecialPartGeometry(def, kind, insetMm);
    default:
      return createBeamGeometry(def, insetMm);
  }
}

export function getPartGeometry(partTypeId: string): THREE.BufferGeometry {
  const cached = geometryCache.get(partTypeId);
  if (cached) return cached;

  const raw = buildGeometryForPart(partTypeId, 0);
  const geometry = stripDegenerateTriangles(raw);
  if (geometry !== raw) raw.dispose();
  geometryCache.set(partTypeId, geometry);
  return geometry;
}

export function getPartEdgesGeometry(
  partTypeId: string,
  thresholdAngle = 42,
): THREE.EdgesGeometry {
  const key = `${partTypeId}_${thresholdAngle}`;
  const cached = edgesCache.get(key);
  if (cached) return cached;

  const edges = new THREE.EdgesGeometry(getPartGeometry(partTypeId), thresholdAngle);
  edgesCache.set(key, edges);
  return edges;
}

export function getPartCollisionGeometry(partTypeId: string): THREE.BufferGeometry {
  const cached = collisionCache.get(partTypeId);
  if (cached) return cached;

  const raw = buildGeometryForPart(partTypeId, 0.35);
  const geometry = stripDegenerateTriangles(raw);
  if (geometry !== raw) raw.dispose();
  geometry.computeBoundingBox();
  geometry.boundsTree = new MeshBVH(geometry);
  collisionCache.set(partTypeId, geometry);
  return geometry;
}
