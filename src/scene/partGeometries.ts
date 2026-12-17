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
import {
  createCrossAxlePath,
  createHoleBoss,
  createRoundedRectPath,
  createRoundedRectShape,
  createStadiumPath,
  createStadiumShape,
  mergeNormalized,
  punchPinHoles,
  stripDegenerateTriangles,
} from './geometryUtils';

const geometryCache = new Map<string, THREE.BufferGeometry>();
const collisionCache = new Map<string, THREE.BufferGeometry>();

// ---------- Beam Geometries ----------

function createBeamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const thin = Boolean(def.geometrySpec?.thin);
  const thickness = thin ? THIN_BEAM_THICKNESS : BEAM_THICKNESS;
  const lengthStuds = def.lengthStuds;
  const halfSpan = ((lengthStuds - 1) * STUD_PITCH) / 2;
  const r = Math.max(1.2, BEAM_THICKNESS / 2 - insetMm);
  const centerOffset = (lengthStuds - 1) / 2;
  const holeR = HOLE_RADIUS + insetMm * 0.6;
  const isAxleAt = (idx: number) => def.connectors[idx]?.type === 'AXLE_HOLE';

  const punchBeamHole = (targetShape: THREE.Shape, idx: number, hx: number) => {
    if (isAxleAt(idx) && insetMm === 0) {
      const cross = createCrossAxlePath();
      const offsetPath = new THREE.Path(
        cross.getPoints().map((pt) => new THREE.Vector2(pt.x + hx, pt.y)),
      );
      targetShape.holes.push(offsetPath);
    } else {
      const hole = new THREE.Path();
      hole.absarc(hx, 0, holeR, 0, Math.PI * 2, true);
      targetShape.holes.push(hole);
    }
  };

  if (insetMm > 0 || thin) {
    const shape = createStadiumShape(halfSpan, r);
    for (let i = 0; i < lengthStuds; i++) {
      const hx = (i - centerOffset) * STUD_PITCH;
      punchBeamHole(shape, i, hx);
    }
    const bevel = insetMm > 0 ? 0 : 0.16;
    const targetDepth = Math.max(1.5, thickness - insetMm * 2);
    const depth = targetDepth - bevel * 2;
    const body = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: insetMm === 0,
      bevelThickness: bevel,
      bevelSize: 0.14,
      bevelSegments: 1,
      curveSegments: insetMm > 0 ? 6 : 16,
    });
    body.translate(0, 0, -depth / 2);
    return body;
  }

  // Thick beam with molded recessed web + rim + hole bosses
  const webShape = createStadiumShape(halfSpan, r - 0.08);
  for (let i = 0; i < lengthStuds; i++) {
    const hx = (i - centerOffset) * STUD_PITCH;
    punchBeamHole(webShape, i, hx);
  }
  const web = new THREE.ExtrudeGeometry(webShape, {
    depth: 6.1,
    bevelEnabled: false,
    curveSegments: 10,
  });
  web.translate(0, 0, -3.05);

  const rimShape = createStadiumShape(halfSpan, r);
  rimShape.holes.push(createStadiumPath(halfSpan, r - 0.85));
  const rimBevel = 0.22;
  const rimDepth = BEAM_THICKNESS - rimBevel * 2;
  const rim = new THREE.ExtrudeGeometry(rimShape, {
    depth: rimDepth,
    bevelEnabled: true,
    bevelThickness: rimBevel,
    bevelSize: 0.16,
    bevelSegments: 1,
    curveSegments: 12,
  });
  rim.translate(0, 0, -rimDepth / 2);

  const parts: THREE.BufferGeometry[] = [web, rim];
  for (let i = 0; i < lengthStuds; i++) {
    if (isAxleAt(i)) continue;
    const hx = (i - centerOffset) * STUD_PITCH;
    parts.push(createHoleBoss(hx, 0, BEAM_THICKNESS, HOLE_RADIUS, 3.15));
  }
  return mergeNormalized(parts);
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

  const holeCoords = insetMm > 0 ? [] : punchPinHoles(shape, def, insetMm);

  const bevel = insetMm > 0 ? 0 : thin ? 0.15 : 0.22;
  const targetDepth = Math.max(1.5, thickness - insetMm * 2);
  const depth = targetDepth - bevel * 2;
  const body = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: bevel,
    bevelSize: 0.14,
    bevelSegments: 1,
    curveSegments: insetMm > 0 ? 8 : 12,
  });
  body.translate(0, 0, -depth / 2);

  if (insetMm > 0 || thin) return body;

  const parts: THREE.BufferGeometry[] = [body];
  for (const [hx, hy] of holeCoords) {
    parts.push(createHoleBoss(hx, hy, thickness + 0.08, HOLE_RADIUS, 3.1));
  }
  return mergeNormalized(parts);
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

  const holeCoords = insetMm > 0 ? [] : punchPinHoles(shape, def, insetMm);
  const bevel = insetMm > 0 ? 0 : 0.22;
  const targetDepth = Math.max(2.0, BEAM_THICKNESS - insetMm * 2);
  const depth = targetDepth - bevel * 2;
  const body = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: bevel,
    bevelSize: 0.15,
    bevelSegments: 1,
    curveSegments: insetMm > 0 ? 8 : 12,
  });
  body.translate(0, 0, -depth / 2);

  if (insetMm > 0) return body;
  return mergeNormalized([
    body,
    ...holeCoords.map(([hx, hy]) => createHoleBoss(hx, hy, BEAM_THICKNESS + 0.08)),
  ]);
}

function createTriangleBeamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const r = Math.max(1.2, BEAM_THICKNESS / 2 - insetMm);
  const isSmall = def.lengthStuds <= 3;
  const bx = (isSmall ? 1 : 2) * STUD_PITCH;
  const by = (isSmall ? -0.58 : -1) * STUD_PITCH;
  const ty = (isSmall ? 1.15 : 1) * STUD_PITCH;

  const shape = new THREE.Shape();
  shape.moveTo(-bx, by - r);
  shape.lineTo(bx, by - r);
  shape.absarc(bx, by, r, -Math.PI / 2, Math.PI / 4, false);
  shape.lineTo(r * 0.7, ty + r * 0.7);
  shape.absarc(0, ty, r, Math.PI / 4, (3 * Math.PI) / 4, false);
  shape.lineTo(-bx - r * 0.7, by + r * 0.7);
  shape.absarc(-bx, by, r, (3 * Math.PI) / 4, (3 * Math.PI) / 2, false);
  shape.closePath();

  if (insetMm > 0) {
    const body = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(1.5, THIN_BEAM_THICKNESS - insetMm * 2),
      bevelEnabled: false,
      curveSegments: 6,
    });
    body.translate(0, 0, -(THIN_BEAM_THICKNESS - insetMm * 2) / 2);
    return body;
  }

  punchPinHoles(shape, def, insetMm);
  const bevel = 0.15;
  const depth = THIN_BEAM_THICKNESS - bevel * 2;
  const body = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 14,
  });
  body.translate(0, 0, -depth / 2);
  return body;
}

// ---------- Frames & Holed Bricks ----------

function createOpenFrameGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const cols = def.geometrySpec?.cols ?? 7;
  const rows = def.geometrySpec?.rows ?? 5;
  const outerW = cols * STUD_PITCH - 0.4 - insetMm * 2;
  const outerH = rows * STUD_PITCH - 0.4 - insetMm * 2;
  const innerW = Math.max(8, (cols - 2) * STUD_PITCH - 0.4 + insetMm * 2);
  const innerH = Math.max(8, (rows - 2) * STUD_PITCH - 0.4 + insetMm * 2);

  const shape = createRoundedRectShape(outerW, outerH, 3.6);
  shape.holes.push(createRoundedRectPath(innerW, innerH, 2.2));
  const holeCoords = insetMm > 0 ? [] : punchPinHoles(shape, def, insetMm);

  const bevel = insetMm > 0 ? 0 : 0.22;
  const totalZ = Math.max(2.0, BEAM_THICKNESS - insetMm * 2);
  const depth = totalZ - bevel * 2;
  const body = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: bevel,
    bevelSize: 0.15,
    bevelSegments: 1,
    curveSegments: insetMm > 0 ? 8 : 12,
  });
  body.translate(0, 0, -depth / 2);

  if (insetMm > 0) return body;
  return mergeNormalized([
    body,
    ...holeCoords.map(([hx, hy]) => createHoleBoss(hx, hy, BEAM_THICKNESS + 0.06)),
  ]);
}

function createHFrameGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const rows = def.geometrySpec?.rows ?? 5;
  const w = 3 * STUD_PITCH - 0.4 - insetMm * 2;
  const h = rows * STUD_PITCH - 0.4 - insetMm * 2;
  const hw = w / 2;
  const hh = h / 2;
  const nx = STUD_PITCH / 2 - 0.3 + insetMm;
  const ny = STUD_PITCH / 2 + insetMm;
  const hShape = new THREE.Shape();
  hShape.moveTo(-hw, -hh);
  hShape.lineTo(-nx, -hh);
  hShape.lineTo(-nx, -ny);
  hShape.lineTo(nx, -ny);
  hShape.lineTo(nx, -hh);
  hShape.lineTo(hw, -hh);
  hShape.lineTo(hw, hh);
  hShape.lineTo(nx, hh);
  hShape.lineTo(nx, ny);
  hShape.lineTo(-nx, ny);
  hShape.lineTo(-nx, hh);
  hShape.lineTo(-hw, hh);
  hShape.closePath();

  const holeCoords = insetMm > 0 ? [] : punchPinHoles(hShape, def, insetMm);
  const bevel = insetMm > 0 ? 0 : 0.2;
  const totalZ = Math.max(2.0, BEAM_THICKNESS - insetMm * 2);
  const depth = totalZ - bevel * 2;
  const body = new THREE.ExtrudeGeometry(hShape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: bevel,
    bevelSize: 0.14,
    bevelSegments: 1,
    curveSegments: insetMm > 0 ? 6 : 12,
  });
  body.translate(0, 0, -depth / 2);

  if (insetMm > 0) return body;
  return mergeNormalized([
    body,
    ...holeCoords.map(([hx, hy]) => createHoleBoss(hx, hy, BEAM_THICKNESS + 0.06)),
  ]);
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

  const bevel = 0.18;
  const depth = d - bevel * 2;
  const body = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 12,
  });
  body.translate(0, 0, -depth / 2);

  const parts: THREE.BufferGeometry[] = [body];
  const halfX = (n - 1) / 2;
  const halfZ = (widthStuds - 1) / 2;
  for (let r = 0; r < widthStuds; r++) {
    for (let c = 0; c < n; c++) {
      const stud = new THREE.CylinderGeometry(2.4, 2.4, 1.7, 16);
      stud.translate((c - halfX) * STUD_PITCH, h / 2 + 0.85, (r - halfZ) * STUD_PITCH);
      parts.push(stud);
    }
  }
  for (const [hx, hy] of holeCoords) {
    parts.push(createHoleBoss(hx, hy, d + 0.08));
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
      const cross = createCrossAxlePath();
      shape.holes.push(
        new THREE.Path(cross.getPoints().map((pt) => new THREE.Vector2(pt.x + hx, pt.y + hz))),
      );
    } else {
      const hole = new THREE.Path();
      hole.absarc(hx, hz, HOLE_RADIUS, 0, Math.PI * 2, true);
      shape.holes.push(hole);
    }
  }

  const body = new THREE.ExtrudeGeometry(shape, {
    depth: h - 0.2,
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.1,
    bevelSegments: 1,
    curveSegments: 10,
  });
  body.rotateX(-Math.PI / 2);
  body.translate(0, -(h - 0.2) / 2, 0);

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

  if (insetMm > 0) {
    return new THREE.BoxGeometry(w, h, d);
  }

  const shape = createRoundedRectShape(w, d, 0.5);
  shape.holes.push(createRoundedRectPath(w - 2 * STUD_PITCH, d - 2 * STUD_PITCH, 0.3));
  const body = new THREE.ExtrudeGeometry(shape, {
    depth: h - 0.3,
    bevelEnabled: true,
    bevelThickness: 0.15,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 10,
  });
  body.rotateX(-Math.PI / 2);
  body.translate(0, -(h - 0.3) / 2, 0);

  const parts: THREE.BufferGeometry[] = [body];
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
    const pinPart = new THREE.CylinderGeometry(shaftR, shaftR, 7.6 - insetMm, 16);
    pinPart.rotateX(Math.PI / 2);
    pinPart.translate(0, 0, -4);
    const holder = new THREE.CylinderGeometry(3.4 - insetMm, 3.4 - insetMm, 7.2 - insetMm, 16);
    holder.translate(0, 0, 4.2);
    return mergeNormalized([pinPart, holder]);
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
          new THREE.Vector2(0, -4.0 + insetMm),
          new THREE.Vector2(shaftR - 0.3, -4.0 + insetMm),
          new THREE.Vector2(shaftR, -3.2),
          new THREE.Vector2(shaftR, -0.5),
          new THREE.Vector2(3.0 - insetMm, -0.5),
          new THREE.Vector2(3.0 - insetMm, 0.5),
          new THREE.Vector2(Math.max(1.5, 2.4 - insetMm), 0.5),
          new THREE.Vector2(Math.max(1.5, 2.4 - insetMm), Math.max(1.2, 2.6 - insetMm)),
          new THREE.Vector2(0, Math.max(1.2, 2.6 - insetMm)),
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
  if (lengthStuds >= 3) {
    points = [
      new THREE.Vector2(0, -halfLen),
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
      new THREE.Vector2(shaftR, -4.4),
      new THREE.Vector2(collarR, -4.4),
      new THREE.Vector2(collarR, -3.5),
      new THREE.Vector2(shaftR, -3.5),
      new THREE.Vector2(shaftR, 3.5),
      new THREE.Vector2(collarR, 3.5),
      new THREE.Vector2(collarR, 4.4),
      new THREE.Vector2(shaftR, 4.4),
      new THREE.Vector2(shaftR, halfLen - 2.2),
      new THREE.Vector2(grooveR, halfLen - 1.5),
      new THREE.Vector2(lipR, halfLen - 1.3),
      new THREE.Vector2(lipR, halfLen - 0.6),
      new THREE.Vector2(shaftR - 0.45, halfLen),
      new THREE.Vector2(0, halfLen),
    ];
  } else {
    points = [
      new THREE.Vector2(0, -halfLen),
      new THREE.Vector2(shaftR - 0.45, -halfLen),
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
      new THREE.Vector2(shaftR - 0.45, halfLen),
      new THREE.Vector2(0, halfLen),
    ];
  }

  const geometry = new THREE.LatheGeometry(points, insetMm > 0 ? 14 : 26);
  geometry.rotateX(Math.PI / 2);
  geometry.computeVertexNormals();
  return geometry;
}

function createBushGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const isSpacer = Boolean(def.geometrySpec?.isSpacer) || def.geometrySpec?.holeType === 'PIN_HOLE';
  const lengthStuds = def.lengthStuds || 1;
  const thin = Boolean(def.geometrySpec?.thin) || lengthStuds <= 0.6;
  const halfLen = Math.max(1.2, (lengthStuds * STUD_PITCH) / 2 - insetMm);
  const defaultOuterR = ((def.geometrySpec?.outerDiameterStuds ?? 0.9) * STUD_PITCH) / 2;
  const outerR = Math.max(2.6, defaultOuterR - insetMm);
  const waistR = Math.max(2.4, outerR - 0.5);

  const outerShape = new THREE.Shape();
  outerShape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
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
    const ring = new THREE.CylinderGeometry(3.2 - insetMm, 3.2 - insetMm, 1.8, 16);
    ring.rotateX(Math.PI / 2);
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

function createAxleJoinerGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const len = def.lengthStuds * STUD_PITCH - insetMm * 2;
  const outerR = Math.max(2.4, 3.7 - insetMm);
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
  return body;
}

function createAngleConnectorGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const angleDeg = def.geometrySpec?.angleDeg ?? 180;
  const rad = (angleDeg * Math.PI) / 180;
  const rHub = Math.max(2.5, 3.8 - insetMm);

  // Center pin hub along Z
  const hubShape = new THREE.Shape();
  hubShape.absarc(0, 0, rHub, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, HOLE_RADIUS + insetMm * 0.5, 0, Math.PI * 2, true);
  hubShape.holes.push(hole);
  const hub = new THREE.ExtrudeGeometry(hubShape, {
    depth: Math.max(3, 7.6 - insetMm * 2),
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.2,
    bevelSize: 0.14,
    bevelSegments: 1,
    curveSegments: 20,
  });
  hub.translate(0, 0, -(7.6 - insetMm * 2) / 2);

  // Sleeve 1 pointing -X
  const sleeveShape = new THREE.Shape();
  sleeveShape.absarc(0, 0, Math.max(2.3, 3.6 - insetMm), 0, Math.PI * 2, false);
  sleeveShape.holes.push(createCrossAxlePath(insetMm));
  const sleeve1 = new THREE.ExtrudeGeometry(sleeveShape, {
    depth: 7.5,
    bevelEnabled: false,
    curveSegments: 18,
  });
  sleeve1.rotateY(-Math.PI / 2);
  sleeve1.translate(-3.4, 0, 0);

  // Sleeve 2 pointing along angleDeg
  const sleeve2 = new THREE.ExtrudeGeometry(sleeveShape, {
    depth: 7.5,
    bevelEnabled: false,
    curveSegments: 18,
  });
  if (Math.abs(angleDeg) < 0.01) {
    // #1 connector: both collinear on -X / +X? Actually #1 has two parallel holes/sleeves
    sleeve2.rotateY(Math.PI / 2);
    sleeve2.translate(3.4, 0, 0);
  } else {
    sleeve2.rotateY(Math.PI / 2);
    sleeve2.rotateZ(rad);
    sleeve2.translate(3.4 * Math.cos(rad), 3.4 * Math.sin(rad), 0);
  }

  return mergeNormalized([hub, sleeve1, sleeve2]);
}

function createPerpConnectorGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant ?? 'perp_1x1';
  const r = Math.max(1.5, 3.7 - insetMm);

  if (variant === 'perp_1x1' || variant === 'cross_block') {
    const blockA = new THREE.CylinderGeometry(r, r, 7.6 - insetMm * 2, 20);
    blockA.rotateX(Math.PI / 2);
    const blockB = new THREE.CylinderGeometry(r, r, 7.6 - insetMm * 2, 20);
    blockB.translate(STUD_PITCH, 0, 0);
    const bridge = new THREE.BoxGeometry(STUD_PITCH, 6.2 - insetMm * 2, 6.2 - insetMm * 2);
    bridge.translate(STUD_PITCH / 2, 0, 0);
    return mergeNormalized([blockA, blockB, bridge]);
  }

  if (variant === 'perp_3L') {
    const shape = createStadiumShape(STUD_PITCH, r);
    for (const hx of [-STUD_PITCH, STUD_PITCH]) {
      const h = new THREE.Path();
      h.absarc(hx, 0, HOLE_RADIUS + insetMm * 0.4, 0, Math.PI * 2, true);
      shape.holes.push(h);
    }
    const body = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(2, 7.4 - insetMm * 2),
      bevelEnabled: insetMm === 0,
      bevelThickness: 0.2,
      bevelSize: 0.14,
      bevelSegments: 1,
      curveSegments: 18,
    });
    body.translate(0, 0, -(7.4 - insetMm * 2) / 2);
    return body;
  }

  // double_pin_3L
  const shape = createStadiumShape(STUD_PITCH, r);
  shape.holes.push(createCrossAxlePath(insetMm));
  const body = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(2, 7.4 - insetMm * 2),
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.2,
    bevelSize: 0.14,
    bevelSegments: 1,
    curveSegments: 18,
  });
  body.translate(0, 0, -(7.4 - insetMm * 2) / 2);
  const pinA = new THREE.CylinderGeometry(2.3 - insetMm, 2.3 - insetMm, 8, 16);
  pinA.rotateX(Math.PI / 2);
  pinA.translate(-STUD_PITCH, 0, 4);
  const pinB = new THREE.CylinderGeometry(2.3 - insetMm, 2.3 - insetMm, 8, 16);
  pinB.rotateX(Math.PI / 2);
  pinB.translate(STUD_PITCH, 0, 4);
  return mergeNormalized([body, pinA, pinB]);
}

// ---------- Gears & Transmission ----------

function createSpurGearGeometry(
  def: PartDefinition,
  insetMm: number,
  bevelConical = false,
): THREE.BufferGeometry {
  const teeth = def.geometrySpec?.teeth ?? 16;
  const isClutch = def.id.includes('clutch') || Boolean(def.geometrySpec?.roundHole);
  const m = 1.0;
  const alpha = (20 * Math.PI) / 180;
  const pitchR = (m * teeth) / 2;
  const baseR = pitchR * Math.cos(alpha);
  const invAlpha = Math.tan(alpha) - alpha;
  const step = (Math.PI * 2) / teeth;

  const bevelEnabled = insetMm === 0;
  const bevelThickness = bevelEnabled ? (bevelConical ? 0.42 : 0.14) : 0;
  const bevelSize = bevelEnabled ? (bevelConical ? 0.1 : 0.05) : 0;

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

  // Clamp outer tip radius if the involute flanks would cross on very low tooth counts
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

  const totalThickness = Math.max(2.0, (teeth <= 8 ? 6.8 : bevelConical ? 5.2 : 4.2) - insetMm * 2);
  if (insetMm > 0 && teeth >= 28) {
    const disc = new THREE.CylinderGeometry(finalOuterR, finalOuterR, totalThickness, 20);
    disc.rotateX(Math.PI / 2);
    return disc;
  }

  const rimShape = new THREE.Shape();
  for (let i = 0; i < teeth; i++) {
    const base = i * step;

    const pushPt = (r: number, ang: number, isFirst: boolean) => {
      const px = r * Math.cos(ang);
      const py = r * Math.sin(ang);
      if (isFirst) rimShape.moveTo(px, py);
      else rimShape.lineTo(px, py);
    };

    // 1. Left root point (when root circle lies below base circle)
    if (hasUndercut) {
      pushPt(shapeRootR, base - rootHalfAngle, i === 0);
    }

    // 2. Left involute flank (rStart -> rEnd)
    for (let k = 0; k <= flankSteps; k++) {
      const r = rStart + ((rEnd - rStart) * k) / flankSteps;
      const ha = Math.max(0.008, involuteHalfAngle(r));
      pushPt(r, base - ha, !hasUndercut && i === 0 && k === 0);
    }

    // 3. Tooth tip midpoint
    pushPt(rEnd, base, false);

    // 4. Right involute flank (rEnd -> rStart)
    for (let k = flankSteps; k >= 0; k--) {
      const r = rStart + ((rEnd - rStart) * k) / flankSteps;
      const ha = Math.max(0.008, involuteHalfAngle(r));
      pushPt(r, base + ha, false);
    }

    // 5. Right root point (when root circle lies below base circle)
    if (hasUndercut) {
      pushPt(shapeRootR, base + rootHalfAngle, false);
    }

    // 6. Valley midpoint along root circle for clean tooth-to-tooth arc
    pushPt(shapeRootR, base + step * 0.5, false);
  }
  rimShape.closePath();

  const depth = Math.max(1.2, totalThickness - bevelThickness * 2);

  if (insetMm > 0 || teeth < 16) {
    if (isClutch) {
      const h = new THREE.Path();
      h.absarc(0, 0, HOLE_RADIUS + insetMm * 0.5, 0, Math.PI * 2, true);
      rimShape.holes.push(h);
    } else {
      rimShape.holes.push(createCrossAxlePath(insetMm));
    }
    if (teeth >= 24 && !bevelConical) {
      for (const [hx, hy] of [
        [STUD_PITCH, 0],
        [0, STUD_PITCH],
        [-STUD_PITCH, 0],
        [0, -STUD_PITCH],
      ]) {
        const hole = new THREE.Path();
        hole.absarc(hx, hy, HOLE_RADIUS + insetMm * 0.4, 0, Math.PI * 2, true);
        rimShape.holes.push(hole);
      }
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
  const webOuterR = Math.max(4.0, finalRootR - 1.2);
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
  if (isClutch) {
    const h = new THREE.Path();
    h.absarc(0, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
    webShape.holes.push(h);
  } else {
    webShape.holes.push(createCrossAxlePath());
  }

  const parts: THREE.BufferGeometry[] = [toothedRim];
  const radialCoords: [number, number][] =
    teeth >= 24 && !bevelConical
      ? [
          [STUD_PITCH, 0],
          [0, STUD_PITCH],
          [-STUD_PITCH, 0],
          [0, -STUD_PITCH],
        ]
      : [];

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

  const hubShape = new THREE.Shape();
  hubShape.absarc(0, 0, 3.8, 0, Math.PI * 2, false);
  if (isClutch) {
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

  for (const [hx, hy] of radialCoords) {
    parts.push(createHoleBoss(hx, hy, 4.2, HOLE_RADIUS, 3.1));
  }

  return mergeNormalized(parts);
}

function createWormGearGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const lenStuds = def.geometrySpec?.lengthStuds ?? def.lengthStuds ?? 2;
  const halfLen = (lenStuds * STUD_PITCH) / 2 - 0.2 - insetMm;
  const outerR = Math.max(2.6, 5.2 - insetMm);
  const rootR = Math.max(2.4, 3.6 - insetMm);

  const pts: THREE.Vector2[] = [new THREE.Vector2(2.4, -halfLen)];
  const ribs = lenStuds <= 1 ? 3 : 5;
  const stepZ = (halfLen * 2) / ribs;
  for (let i = 0; i < ribs; i++) {
    const z0 = -halfLen + i * stepZ;
    pts.push(new THREE.Vector2(rootR, z0 + stepZ * 0.15));
    pts.push(new THREE.Vector2(outerR, z0 + stepZ * 0.4));
    pts.push(new THREE.Vector2(outerR, z0 + stepZ * 0.6));
    pts.push(new THREE.Vector2(rootR, z0 + stepZ * 0.85));
  }
  pts.push(new THREE.Vector2(2.4, halfLen));

  const g = new THREE.LatheGeometry(pts, insetMm > 0 ? 14 : 24);
  g.rotateX(Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

function createGearRackGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const len = def.lengthStuds * STUD_PITCH - 0.3 - insetMm * 2;
  const halfW = len / 2;
  const baseH = 4.0 - insetMm;

  const shape = new THREE.Shape();
  shape.moveTo(-halfW, -baseH);
  shape.lineTo(halfW, -baseH);
  shape.lineTo(halfW, 0.5);

  const toothCount = def.lengthStuds * 3;
  const pitch = len / toothCount;
  for (let i = toothCount - 1; i >= 0; i--) {
    const x1 = -halfW + (i + 0.75) * pitch;
    const x2 = -halfW + (i + 0.25) * pitch;
    const x0 = -halfW + i * pitch;
    shape.lineTo(x1, 2.8 - insetMm * 0.5);
    shape.lineTo(x2, 2.8 - insetMm * 0.5);
    shape.lineTo(x0, 0.5);
  }
  shape.closePath();

  punchPinHoles(shape, def, insetMm);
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
  const outerR = 8.4 - insetMm;
  const innerR = 4.8 - insetMm * 0.5;
  const shape = new THREE.Shape();
  const lobes = 4;
  for (let i = 0; i < lobes; i++) {
    const base = (i * Math.PI * 2) / lobes;
    const a1 = base - 0.26;
    const a2 = base + 0.26;
    const aMid = base + Math.PI / lobes;
    const p1x = outerR * Math.cos(a1);
    const p1y = outerR * Math.sin(a1);
    if (i === 0) shape.moveTo(p1x, p1y);
    else shape.lineTo(p1x, p1y);
    shape.lineTo(outerR * Math.cos(a2), outerR * Math.sin(a2));
    shape.lineTo(innerR * Math.cos(aMid), innerR * Math.sin(aMid));
  }
  shape.closePath();
  shape.holes.push(createCrossAxlePath(insetMm));

  const depth = Math.max(2, 6.4 - insetMm * 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.2,
    bevelSize: 0.14,
    bevelSegments: 1,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

function createTurntableGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const teeth = def.geometrySpec?.teeth ?? 28;
  const gear = createSpurGearGeometry(def, insetMm, false);
  if (insetMm > 0) return gear;
  const flangeSize = teeth >= 48 ? 39.5 : 23.5;
  const flangeShape = createRoundedRectShape(flangeSize, flangeSize, 3.2);
  punchPinHoles(flangeShape, def, insetMm);
  const flange = new THREE.ExtrudeGeometry(flangeShape, {
    depth: 3.2,
    bevelEnabled: true,
    bevelThickness: 0.15,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 14,
  });
  flange.translate(0, 0, -3.4);
  return mergeNormalized([gear, flange]);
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

function createUniversalJointGeometry(insetMm: number): THREE.BufferGeometry {
  const r = Math.max(2.2, 3.6 - insetMm);
  const yokeA = new THREE.CylinderGeometry(r, r, 7.5, 16);
  yokeA.rotateX(Math.PI / 2);
  yokeA.translate(0, 0, -8.5);
  const yokeB = new THREE.CylinderGeometry(r, r, 7.5, 16);
  yokeB.rotateX(Math.PI / 2);
  yokeB.translate(0, 0, 8.5);
  const centerCube = new THREE.BoxGeometry(5.8 - insetMm, 5.8 - insetMm, 9.5);
  return mergeNormalized([yokeA, centerCube, yokeB]);
}

function createShockAbsorberGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const endR = Math.max(2.2, 3.8 - insetMm);
  for (const c of def.connectors) {
    const end = new THREE.CylinderGeometry(endR, endR, 7.2 - insetMm, 18);
    end.rotateX(Math.PI / 2);
    end.translate(...c.localPosition);
    parts.push(end);
  }
  const barrel = new THREE.CylinderGeometry(Math.max(2.6, 4.4 - insetMm), Math.max(2.6, 4.4 - insetMm), 16, 18);
  barrel.rotateZ(Math.PI / 2);
  barrel.translate(-8, 0, 0);
  parts.push(barrel);

  const shaft = new THREE.CylinderGeometry(1.8 - insetMm * 0.3, 1.8 - insetMm * 0.3, 20, 14);
  shaft.rotateZ(Math.PI / 2);
  shaft.translate(8, 0, 0);
  parts.push(shaft);

  // Spring coils
  for (let i = 0; i < 4; i++) {
    const coil = new THREE.TorusGeometry(Math.max(2.8, 4.5 - insetMm), 0.75, 8, 18);
    coil.rotateY(Math.PI / 2);
    coil.translate(-2 + i * 4.5, 0, 0);
    parts.push(coil);
  }
  return mergeNormalized(parts);
}

function createLinearActuatorGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const scale = Math.max(0.65, (def.lengthStuds || 11) / 11);
  const baseBox = new THREE.BoxGeometry(28 * scale - insetMm, 11 - insetMm, 9 - insetMm);
  baseBox.translate(-12 * scale, 0, 0);
  const barrel = new THREE.CylinderGeometry(3.8 - insetMm, 3.8 - insetMm, 22 * scale, 18);
  barrel.rotateZ(Math.PI / 2);
  barrel.translate(6 * scale, 0, 0);
  const rod = new THREE.CylinderGeometry(2.2 - insetMm * 0.4, 2.2 - insetMm * 0.4, 18 * scale, 16);
  rod.rotateZ(Math.PI / 2);
  rod.translate(18 * scale, 0, 0);
  return mergeNormalized([baseBox, barrel, rod]);
}

function createCrankCamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const shape = createStadiumShape(STUD_PITCH / 2, Math.max(2.2, 4.2 - insetMm));
  punchPinHoles(shape, def, insetMm);
  const depth = Math.max(2, 7.6 - insetMm * 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.2,
    bevelSize: 0.14,
    bevelSegments: 1,
    curveSegments: 20,
  });
  g.translate(0, 0, -depth / 2);
  return g;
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
  const r = Math.max(1.2, BEAM_THICKNESS / 2 - insetMm);
  const shape = createStadiumShape(halfSpan, r);
  const body = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(2, BEAM_THICKNESS - insetMm * 2),
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.16,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: insetMm > 0 ? 6 : 12,
  });
  body.translate(0, 0, -Math.max(2, BEAM_THICKNESS - insetMm * 2) / 2);
  if (insetMm > 0) return body;

  const parts: THREE.BufferGeometry[] = [body];
  for (const c of def.connectors) {
    const boss = createHoleBoss(0, 0, BEAM_THICKNESS + 0.06, HOLE_RADIUS, 3.15);
    if (Math.abs(c.localDirection[1]) > 0.9) boss.rotateX(Math.PI / 2);
    boss.translate(...c.localPosition);
    parts.push(boss);
  }
  return mergeNormalized(parts);
}

function createDoubleBentBeamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  if (insetMm > 0) {
    return new THREE.BoxGeometry(52, 32, 6.8);
  }
  const parts: THREE.BufferGeometry[] = [];
  const seg1 = new THREE.ExtrudeGeometry(createStadiumShape(2 * STUD_PITCH, BEAM_THICKNESS / 2), {
    depth: 7.2,
    bevelEnabled: true,
    bevelThickness: 0.18,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 12,
  });
  seg1.translate(-2 * STUD_PITCH, 0, -3.6);
  parts.push(seg1);

  const seg2 = new THREE.ExtrudeGeometry(createStadiumShape(STUD_PITCH, BEAM_THICKNESS / 2), {
    depth: 7.2,
    bevelEnabled: true,
    bevelThickness: 0.18,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 12,
  });
  seg2.translate(STUD_PITCH, 0, -3.6);
  seg2.rotateZ(0.6435);
  parts.push(seg2);

  const seg3 = new THREE.ExtrudeGeometry(createStadiumShape(STUD_PITCH, BEAM_THICKNESS / 2), {
    depth: 7.2,
    bevelEnabled: true,
    bevelThickness: 0.18,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 12,
  });
  seg3.rotateZ(Math.PI / 2);
  seg3.translate(1.6 * STUD_PITCH, 2.2 * STUD_PITCH, -3.6);
  parts.push(seg3);

  for (const c of def.connectors) {
    if (c.type === 'PIN_HOLE') {
      parts.push(createHoleBoss(c.localPosition[0], c.localPosition[1], 7.7));
    }
  }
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
  const variant = def.geometrySpec?.variant ?? '3way';
  const r = Math.max(2.0, 3.6 - insetMm);
  if (insetMm > 0) {
    return new THREE.BoxGeometry(16, 16, 7.2);
  }
  const hub = new THREE.CylinderGeometry(3.8, 3.8, 7.6, 16);
  hub.rotateX(Math.PI / 2);
  const parts: THREE.BufferGeometry[] = [hub];
  const armAngles =
    variant === '4way'
      ? [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]
      : variant === 't_bar'
        ? [0, Math.PI, -Math.PI / 2]
        : [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3];
  for (const ang of armAngles) {
    const sleeve = new THREE.CylinderGeometry(r, r, 7.6, 14);
    sleeve.rotateZ(-Math.PI / 2 + ang);
    sleeve.translate(Math.cos(ang) * 4.5, Math.sin(ang) * 4.5, 0);
    parts.push(sleeve);
  }
  return mergeNormalized(parts);
}

function createToggleJointGeometry(insetMm: number): THREE.BufferGeometry {
  const body = new THREE.BoxGeometry(15.2 - insetMm * 2, 7.4 - insetMm * 2, 7.4 - insetMm * 2);
  return body;
}

function createBallSocketGeometry(insetMm: number): THREE.BufferGeometry {
  const stem = new THREE.CylinderGeometry(3.4 - insetMm, 3.4 - insetMm, 7.5 - insetMm, 16);
  stem.rotateX(Math.PI / 2);
  stem.translate(0, 0, -3.5);
  const cup = new THREE.SphereGeometry(4.6 - insetMm, 16, 12);
  cup.translate(0, 0, 3.5);
  return mergeNormalized([stem, cup]);
}

function createDifferentialGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const teeth = def.geometrySpec?.teeth ?? 28;
  const ringR = Math.max(10, teeth / 2 + 0.5 - insetMm);
  if (insetMm > 0) {
    const c = new THREE.CylinderGeometry(ringR, ringR, 23, 14);
    c.rotateX(Math.PI / 2);
    return c;
  }
  const ring = createSpurGearGeometry(def, insetMm, true);
  ring.translate(0, 0, teeth === 28 ? -9.5 : 0);
  const cage = new THREE.CylinderGeometry(10.5, 10.5, 22, 18);
  cage.rotateX(Math.PI / 2);
  const endA = new THREE.CylinderGeometry(4.2, 4.2, 6, 16);
  endA.rotateX(Math.PI / 2);
  endA.translate(0, 0, -12);
  const endB = endA.clone();
  endB.translate(0, 0, 24);
  return mergeNormalized([ring, cage, endA, endB]);
}

function createDrivingRingGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const len = Math.max(6, def.lengthStuds * STUD_PITCH - 1.2 - insetMm * 2);
  const outer = new THREE.CylinderGeometry(5.6 - insetMm, 5.6 - insetMm, len, 18);
  outer.rotateX(Math.PI / 2);
  return outer;
}

function createGearShifterGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant;
  if (variant === 'rotary') {
    const cam = new THREE.CylinderGeometry(6.8 - insetMm, 6.8 - insetMm, 7.6 - insetMm, 16);
    cam.rotateX(Math.PI / 2);
    return cam;
  }
  const arm = new THREE.BoxGeometry(7.2 - insetMm, 18 - insetMm, 7.2 - insetMm);
  arm.translate(0, 6, 0);
  return arm;
}

function createBananaGearGeometry(insetMm: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const rInner = 27.5 + insetMm;
  const rOuter = 36.5 - insetMm;
  shape.absarc(0, 0, rOuter, 0, Math.PI / 2, false);
  shape.absarc(0, 0, rInner, Math.PI / 2, 0, true);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(3, 7.4 - insetMm * 2),
    bevelEnabled: false,
    curveSegments: insetMm > 0 ? 8 : 20,
  });
  g.translate(0, 0, -(7.4 - insetMm * 2) / 2);
  return g;
}

function createPulleyGeometry(insetMm: number): THREE.BufferGeometry {
  const disc = new THREE.CylinderGeometry(12 - insetMm, 12 - insetMm, 5.6 - insetMm, 22);
  disc.rotateX(Math.PI / 2);
  return disc;
}

function createSprocketGeometry(insetMm: number): THREE.BufferGeometry {
  const hub = new THREE.CylinderGeometry(9.5 - insetMm, 9.5 - insetMm, 7.4 - insetMm, 12);
  hub.rotateX(Math.PI / 2);
  return hub;
}

function createCvJointGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const isMale = def.geometrySpec?.variant === 'male';
  const shaft = new THREE.CylinderGeometry(3.4 - insetMm, 3.4 - insetMm, 14 - insetMm, 14);
  shaft.rotateX(Math.PI / 2);
  shaft.translate(0, 0, -4);
  const head = isMale
    ? new THREE.SphereGeometry(4.0 - insetMm, 14, 12)
    : new THREE.CylinderGeometry(5.2 - insetMm, 5.2 - insetMm, 10 - insetMm, 16);
  if (!isMale) head.rotateX(Math.PI / 2);
  head.translate(0, 0, 5);
  return mergeNormalized([shaft, head]);
}

function createPneumaticGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant;
  if (variant === 'switch') {
    const body = new THREE.BoxGeometry(20 - insetMm, 10 - insetMm, 7.6 - insetMm);
    const lever = new THREE.BoxGeometry(4 - insetMm, 10 - insetMm, 4 - insetMm);
    lever.translate(0, 8, 0);
    return mergeNormalized([body, lever]);
  }
  const len = Math.max(32, (def.lengthStuds || (variant === 'pump' ? 6 : 11)) * STUD_PITCH - 8);
  const barrelR = variant === 'cylinder_small' ? 5.2 : 6.8;
  const barrel = new THREE.CylinderGeometry(barrelR - insetMm, barrelR - insetMm, len * 0.55, 16);
  barrel.rotateZ(Math.PI / 2);
  barrel.translate(-len * 0.2, 0, 0);
  const rod = new THREE.CylinderGeometry(2.2 - insetMm * 0.4, 2.2 - insetMm * 0.4, len * 0.5, 12);
  rod.rotateZ(Math.PI / 2);
  rod.translate(len * 0.22, 0, 0);
  return mergeNormalized([barrel, rod]);
}

function createEnginePartGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant;
  if (variant === 'piston') {
    const p = new THREE.CylinderGeometry(5.6 - insetMm, 5.6 - insetMm, 7.5 - insetMm, 16);
    return p;
  }
  if (variant === 'conrod') {
    const rod = new THREE.ExtrudeGeometry(createStadiumShape(STUD_PITCH, 3.0 - insetMm), {
      depth: 4.0 - insetMm,
      bevelEnabled: false,
      curveSegments: 10,
    });
    rod.rotateZ(Math.PI / 2);
    rod.translate(0, 0, -(4.0 - insetMm) / 2);
    return rod;
  }
  if (variant === 'crankshaft') {
    const w = new THREE.BoxGeometry(6.8 - insetMm, 11.5 - insetMm, 7.6 - insetMm);
    w.translate(0, 3, 0);
    return w;
  }
  // cylinder block
  const block = new THREE.BoxGeometry(15.6 - insetMm * 2, 14.0 - insetMm * 2, 15.6 - insetMm * 2);
  return block;
}

function createSuspensionArmGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  if (def.geometrySpec?.variant === 'hub') {
    const hub = new THREE.BoxGeometry(14 - insetMm, 22 - insetMm, 12 - insetMm);
    return hub;
  }
  const shape = new THREE.Shape();
  shape.moveTo(-20, -10);
  shape.lineTo(20, -2.5);
  shape.lineTo(20, 2.5);
  shape.lineTo(-20, 10);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(2, 7.2 - insetMm * 2),
    bevelEnabled: false,
    curveSegments: 8,
  });
  g.translate(0, 0, -(7.2 - insetMm * 2) / 2);
  return g;
}

function createPfMotorGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant ?? 'm';
  const w = variant === 'l' ? 54 : 46;
  const h = variant === 'xl' ? 38 : 23;
  const box = new THREE.BoxGeometry(w - insetMm * 2, h - insetMm * 2, h - insetMm * 2);
  if (insetMm > 0) return box;
  const bezel = new THREE.CylinderGeometry(8, 8, 6, 16);
  bezel.rotateZ(Math.PI / 2);
  bezel.translate(w / 2 + 2, 0, 0);
  return mergeNormalized([box, bezel]);
}

function createBatteryBoxGeometry(insetMm: number): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(63.5 - insetMm * 2, 38 - insetMm * 2, 31.5 - insetMm * 2);
  return box;
}

function buildGeometryForPart(partTypeId: string, insetMm: number): THREE.BufferGeometry {
  const def = PARTS_CATALOG[partTypeId];
  if (!def) {
    return new THREE.BoxGeometry(8 - insetMm * 2, 8 - insetMm * 2, 8 - insetMm * 2);
  }

  const kind = def.geometrySpec?.kind ?? '';

  switch (kind) {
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
      return createToggleJointGeometry(insetMm);
    case 'ball_socket':
      return createBallSocketGeometry(insetMm);
    case 'spur_gear':
      return createSpurGearGeometry(def, insetMm, false);
    case 'bevel_gear':
      return createSpurGearGeometry(def, insetMm, true);
    case 'worm_gear':
      return createWormGearGeometry(def, insetMm);
    case 'gear_rack':
      return createGearRackGeometry(def, insetMm);
    case 'rack_housing':
      return createRackHousingGeometry(insetMm);
    case 'knob_wheel':
      return createKnobWheelGeometry(insetMm);
    case 'turntable':
      return createTurntableGeometry(def, insetMm);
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
      return createGearboxHousingGeometry(insetMm);
    case 'chain_link':
      return createChainLinkGeometry(insetMm);
    case 'tread_link':
      return createTreadLinkGeometry(def, insetMm);
    case 'rubber_belt':
      return createRubberBeltGeometry(def, insetMm);
    case 'banana_gear':
      return createBananaGearGeometry(insetMm);
    case 'pulley':
      return createPulleyGeometry(insetMm);
    case 'sprocket':
      return createSprocketGeometry(insetMm);
    case 'slider_rail':
      return createSliderRailGeometry(def, insetMm);
    case 'piston_block':
      return createPistonGeometry(insetMm);
    case 'universal_joint':
      return createUniversalJointGeometry(insetMm);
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
    case 'led_light':
    case 'color_sensor':
    case 'extension_cable':
    case 'ribbed_hose':
      return createElectronicsExtraGeometry(def, kind, insetMm);
    case 'engine_part':
      return createEnginePartGeometry(def, insetMm);
    case 'engine_fan':
    case 'engine_camshaft':
    case 'engine_head':
      return createEngineExtraGeometry(kind, insetMm);
    case 'rotor_blade':
      return createRotorBladeGeometry(insetMm);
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
      return createBatteryBoxGeometry(insetMm);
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
