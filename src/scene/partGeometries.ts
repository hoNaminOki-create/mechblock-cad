import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  BEAM_THICKNESS,
  HOLE_RADIUS,
  PARTS_CATALOG,
  STUD_PITCH,
  THIN_BEAM_THICKNESS,
} from '../catalog/partsCatalog';
import type { PartDefinition } from '../types/cad';

const geometryCache = new Map<string, THREE.BufferGeometry>();
const collisionCache = new Map<string, THREE.BufferGeometry>();

function normalizeForMerge(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIndexed = g.index ? g.toNonIndexed() : g.clone();
  if (nonIndexed.attributes.uv) {
    nonIndexed.deleteAttribute('uv');
  }
  nonIndexed.computeVertexNormals();
  return nonIndexed;
}

function mergeNormalized(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map(normalizeForMerge);
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    return new THREE.BoxGeometry(4, 4, 4);
  }
  return merged;
}

function createCrossAxlePath(insetMm = 0): THREE.Path {
  const arm = Math.max(0.45, 0.92 - insetMm * 0.35);
  const outer = Math.max(1.3, 2.38 - insetMm * 0.4);
  const path = new THREE.Path();
  path.moveTo(-arm, outer);
  path.lineTo(-arm, arm);
  path.lineTo(-outer, arm);
  path.lineTo(-outer, -arm);
  path.lineTo(-arm, -arm);
  path.lineTo(-arm, -outer);
  path.lineTo(arm, -outer);
  path.lineTo(arm, -arm);
  path.lineTo(outer, -arm);
  path.lineTo(outer, arm);
  path.lineTo(arm, arm);
  path.lineTo(arm, outer);
  path.closePath();
  return path;
}

const bossTemplateCache = new Map<string, THREE.BufferGeometry>();

function createHoleBoss(
  x: number,
  y: number,
  totalDepth: number,
  innerR = HOLE_RADIUS,
  outerR = 3.15,
): THREE.BufferGeometry {
  const key = `${totalDepth.toFixed(2)}_${innerR.toFixed(2)}_${outerR.toFixed(2)}`;
  let template = bossTemplateCache.get(key);
  if (!template) {
    const ringShape = new THREE.Shape();
    ringShape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
    const inner = new THREE.Path();
    inner.absarc(0, 0, innerR, 0, Math.PI * 2, true);
    ringShape.holes.push(inner);

    const bevel = 0.16;
    const depth = Math.max(0.5, totalDepth - bevel * 2);
    template = new THREE.ExtrudeGeometry(ringShape, {
      depth,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: 0.12,
      bevelSegments: 1,
      curveSegments: 10,
    });
    template.translate(0, 0, -depth / 2);
    bossTemplateCache.set(key, template);
  }
  const clone = template.clone();
  clone.translate(x, y, 0);
  return clone;
}

function createStadiumShape(halfSpan: number, r: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(halfSpan, -r);
  shape.absarc(halfSpan, 0, r, -Math.PI / 2, Math.PI / 2, false);
  shape.lineTo(-halfSpan, r);
  shape.absarc(-halfSpan, 0, r, Math.PI / 2, (3 * Math.PI) / 2, false);
  shape.closePath();
  return shape;
}

function createStadiumPath(halfSpan: number, r: number): THREE.Path {
  const path = new THREE.Path();
  path.moveTo(halfSpan, r);
  path.absarc(halfSpan, 0, r, Math.PI / 2, -Math.PI / 2, true);
  path.lineTo(-halfSpan, -r);
  path.absarc(-halfSpan, 0, r, -Math.PI / 2, Math.PI / 2, true);
  path.closePath();
  return path;
}

function createRoundedRectShape(w: number, h: number, corner: number): THREE.Shape {
  const hw = w / 2 - corner;
  const hh = h / 2 - corner;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -h / 2);
  shape.lineTo(hw, -h / 2);
  shape.absarc(hw, -hh, corner, -Math.PI / 2, 0, false);
  shape.lineTo(w / 2, hh);
  shape.absarc(hw, hh, corner, 0, Math.PI / 2, false);
  shape.lineTo(-hw, h / 2);
  shape.absarc(-hw, hh, corner, Math.PI / 2, Math.PI, false);
  shape.lineTo(-w / 2, -hh);
  shape.absarc(-hw, -hh, corner, Math.PI, (3 * Math.PI) / 2, false);
  shape.closePath();
  return shape;
}

function createRoundedRectPath(w: number, h: number, corner: number): THREE.Path {
  const hw = w / 2 - corner;
  const hh = h / 2 - corner;
  const path = new THREE.Path();
  path.moveTo(-hw, h / 2);
  path.lineTo(hw, h / 2);
  path.absarc(hw, hh, corner, Math.PI / 2, 0, true);
  path.lineTo(w / 2, -hh);
  path.absarc(hw, -hh, corner, 0, -Math.PI / 2, true);
  path.lineTo(-hw, -h / 2);
  path.absarc(-hw, -hh, corner, -Math.PI / 2, -Math.PI, true);
  path.lineTo(-w / 2, hh);
  path.absarc(-hw, hh, corner, Math.PI, Math.PI / 2, true);
  path.closePath();
  return path;
}

function punchPinHoles(
  shape: THREE.Shape,
  def: PartDefinition,
  insetMm: number,
): [number, number][] {
  const holeR = HOLE_RADIUS + insetMm * 0.55;
  const coords: [number, number][] = [];
  for (const c of def.connectors) {
    if (c.type === 'PIN_HOLE' || c.type === 'AXLE_HOLE') {
      const [hx, hy] = c.localPosition;
      const path = new THREE.Path();
      if (c.type === 'AXLE_HOLE' && insetMm === 0) {
        // Use cross hole when facing Z
        if (Math.abs(c.localDirection[2]) > 0.9) {
          const cross = createCrossAxlePath();
          // translate cross path points
          const offsetPath = new THREE.Path(
            cross.getPoints().map((pt) => new THREE.Vector2(pt.x + hx, pt.y + hy)),
          );
          shape.holes.push(offsetPath);
          continue;
        }
      }
      path.absarc(hx, hy, holeR, 0, Math.PI * 2, true);
      shape.holes.push(path);
      coords.push([hx, hy]);
    }
  }
  return coords;
}

// ---------- Beam Geometries ----------

function createBeamGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const thin = Boolean(def.geometrySpec?.thin);
  const thickness = thin ? THIN_BEAM_THICKNESS : BEAM_THICKNESS;
  const lengthStuds = def.lengthStuds;
  const halfSpan = ((lengthStuds - 1) * STUD_PITCH) / 2;
  const r = Math.max(1.2, BEAM_THICKNESS / 2 - insetMm);
  const centerOffset = (lengthStuds - 1) / 2;
  const holeR = HOLE_RADIUS + insetMm * 0.6;

  if (insetMm > 0 || thin) {
    const shape = createStadiumShape(halfSpan, r);
    for (let i = 0; i < lengthStuds; i++) {
      const hx = (i - centerOffset) * STUD_PITCH;
      const hole = new THREE.Path();
      hole.absarc(hx, 0, holeR, 0, Math.PI * 2, true);
      shape.holes.push(hole);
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
      curveSegments: insetMm > 0 ? 8 : 16,
    });
    body.translate(0, 0, -depth / 2);
    return body;
  }

  // Thick beam with molded recessed web + rim + hole bosses
  const webShape = createStadiumShape(halfSpan, r - 0.08);
  for (let i = 0; i < lengthStuds; i++) {
    const hx = (i - centerOffset) * STUD_PITCH;
    const hole = new THREE.Path();
    hole.absarc(hx, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
    webShape.holes.push(hole);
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
  const bx = 2 * STUD_PITCH;
  const by = -STUD_PITCH;
  const ty = STUD_PITCH;

  const shape = new THREE.Shape();
  shape.moveTo(-bx, by - r);
  shape.lineTo(bx, by - r);
  shape.absarc(bx, by, r, -Math.PI / 2, Math.PI / 4, false);
  shape.lineTo(r * 0.7, ty + r * 0.7);
  shape.absarc(0, ty, r, Math.PI / 4, (3 * Math.PI) / 4, false);
  shape.lineTo(-bx - r * 0.7, by + r * 0.7);
  shape.absarc(-bx, by, r, (3 * Math.PI) / 4, (3 * Math.PI) / 2, false);
  shape.closePath();

  punchPinHoles(shape, def, insetMm);
  const bevel = insetMm > 0 ? 0.05 : 0.15;
  const targetDepth = Math.max(1.5, THIN_BEAM_THICKNESS - insetMm * 2);
  const depth = targetDepth - bevel * 2;
  const body = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: insetMm > 0 ? 0.05 : 0.12,
    bevelSegments: 2,
    curveSegments: 20,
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
  const w = 3 * STUD_PITCH - 0.4 - insetMm * 2;
  const h = 5 * STUD_PITCH - 0.4 - insetMm * 2;
  const notchW = STUD_PITCH - 0.4 + insetMm * 2;
  const notchH = 1.5 * STUD_PITCH;

  const shape = createRoundedRectShape(w, h, 3.6);
  // Top and bottom cutouts forming H
  const topSlot = new THREE.Path();
  topSlot.moveTo(-notchW / 2, h / 2 + 0.5);
  topSlot.lineTo(-notchW / 2, notchH - 4);
  topSlot.lineTo(notchW / 2, notchH - 4);
  topSlot.lineTo(notchW / 2, h / 2 + 0.5);
  topSlot.closePath();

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

  void shape;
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
    curveSegments: insetMm > 0 ? 8 : 12,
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
  const w = n * STUD_PITCH - 0.2 - insetMm * 2;
  const h = 9.6 - insetMm * 2;
  const d = 7.8 - insetMm * 2;

  const shape = createRoundedRectShape(w, h, insetMm > 0 ? 0.2 : 0.45);
  const holeCoords = insetMm > 0 ? [] : punchPinHoles(shape, def, insetMm);

  const bevel = insetMm > 0 ? 0 : 0.18;
  const depth = d - bevel * 2;
  const body = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: bevel,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: insetMm > 0 ? 8 : 12,
  });
  body.translate(0, 0, -depth / 2);

  if (insetMm > 0) return body;

  const parts: THREE.BufferGeometry[] = [body];
  const halfSpan = (n - 1) / 2;
  for (let i = 0; i < n; i++) {
    const sx = (i - halfSpan) * STUD_PITCH;
    const stud = new THREE.CylinderGeometry(2.4, 2.4, 1.7, 20);
    stud.translate(sx, h / 2 + 0.85, 0);
    parts.push(stud);
  }
  for (const [hx, hy] of holeCoords) {
    parts.push(createHoleBoss(hx, hy, d + 0.08));
  }
  return mergeNormalized(parts);
}

// ---------- Pins, Bushes & Axles ----------

function createPinGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const kind = def.geometrySpec?.kind ?? 'pin_standard';
  const hasStop = Boolean(def.geometrySpec?.hasStop);

  if (kind === 'pin_with_axle') {
    const halfLen = 4.0 - insetMm;
    const shaftR = Math.max(1.2, 2.34 - insetMm);
    const pinPts = [
      new THREE.Vector2(0, -8 + insetMm),
      new THREE.Vector2(shaftR, -8 + insetMm),
      new THREE.Vector2(shaftR, -0.7),
      new THREE.Vector2(3.0 - insetMm, -0.7),
      new THREE.Vector2(3.0 - insetMm, 0.7),
      new THREE.Vector2(0, 0.7),
    ];
    const pinHalf = new THREE.LatheGeometry(pinPts, insetMm > 0 ? 12 : 24);
    pinHalf.rotateX(Math.PI / 2);

    const axleHalf = createAxleMeshRaw(1, insetMm);
    axleHalf.translate(0, 0, halfLen);
    return mergeNormalized([pinHalf, axleHalf]);
  }

  if (kind === 'pin_half') {
    const shaftR = Math.max(1.2, 2.34 - insetMm);
    const pts = [
      new THREE.Vector2(0, -6.0 + insetMm),
      new THREE.Vector2(shaftR - 0.3, -6.0 + insetMm),
      new THREE.Vector2(shaftR, -5.2),
      new THREE.Vector2(shaftR, -0.6),
      new THREE.Vector2(3.0 - insetMm, -0.6),
      new THREE.Vector2(3.0 - insetMm, 0.6),
      new THREE.Vector2(2.4 - insetMm, 0.6),
      new THREE.Vector2(2.4 - insetMm, 3.6 - insetMm),
      new THREE.Vector2(0, 3.6 - insetMm),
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
  if (!def.geometrySpec?.hasStop) return body;

  const halfLen = (def.lengthStuds * STUD_PITCH) / 2;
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
  const isClutch = def.id.includes('clutch');
  const pitchR = teeth / 2;
  const outerR = pitchR + 0.88 - insetMm;
  const rootR = Math.max(2.65, pitchR - 1.0 - insetMm * 0.5);
  const step = (Math.PI * 2) / teeth;

  const rimShape = new THREE.Shape();
  for (let i = 0; i < teeth; i++) {
    const base = i * step;
    const aRoot1 = base - step * 0.34;
    const aMid1 = base - step * 0.22;
    const aTip1 = base - step * 0.12;
    const aTip2 = base + step * 0.12;
    const aMid2 = base + step * 0.22;
    const aRoot2 = base + step * 0.34;
    const aNextRoot = base + step * 0.66;

    const p0x = rootR * Math.cos(aRoot1);
    const p0y = rootR * Math.sin(aRoot1);
    if (i === 0) rimShape.moveTo(p0x, p0y);
    else rimShape.lineTo(p0x, p0y);

    const midR = (rootR + outerR) * 0.52;
    rimShape.lineTo(midR * Math.cos(aMid1), midR * Math.sin(aMid1));
    rimShape.lineTo(outerR * Math.cos(aTip1), outerR * Math.sin(aTip1));
    rimShape.lineTo(outerR * Math.cos(aTip2), outerR * Math.sin(aTip2));
    rimShape.lineTo(midR * Math.cos(aMid2), midR * Math.sin(aMid2));
    rimShape.lineTo(rootR * Math.cos(aRoot2), rootR * Math.sin(aRoot2));
    rimShape.lineTo(rootR * Math.cos(aNextRoot), rootR * Math.sin(aNextRoot));
  }
  rimShape.closePath();

  const totalThickness = Math.max(2.0, (teeth <= 8 ? 6.8 : bevelConical ? 5.2 : 4.2) - insetMm * 2);
  const bevel = insetMm > 0 ? 0.05 : bevelConical ? 0.55 : 0.18;
  const depth = Math.max(1.2, totalThickness - bevel * 2);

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
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: insetMm > 0 ? 0.04 : bevelConical ? 0.35 : 0.12,
      bevelSegments: 1,
      curveSegments: insetMm > 0 ? 10 : 18,
    });
    g.translate(0, 0, -depth / 2);
    return g;
  }

  // Stepped rim + recessed inner web + hub boss
  const webOuterR = Math.max(4.0, rootR - 1.4);
  const rimInnerHole = new THREE.Path();
  rimInnerHole.absarc(0, 0, webOuterR, 0, Math.PI * 2, true);
  rimShape.holes.push(rimInnerHole);

  const toothedRim = new THREE.ExtrudeGeometry(rimShape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevelConical ? 0.35 : 0.12,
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

function createWormGearGeometry(insetMm: number): THREE.BufferGeometry {
  const halfLen = 7.8 - insetMm;
  const outerR = Math.max(2.6, 5.2 - insetMm);
  const rootR = Math.max(2.4, 3.6 - insetMm);

  const pts: THREE.Vector2[] = [new THREE.Vector2(2.4, -halfLen)];
  const ribs = 5;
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
  const gear = createSpurGearGeometry(def, insetMm, false);
  const flangeShape = createRoundedRectShape(23.5 - insetMm * 2, 23.5 - insetMm * 2, 3.2);
  punchPinHoles(flangeShape, def, insetMm);
  const flange = new THREE.ExtrudeGeometry(flangeShape, {
    depth: Math.max(1.5, 3.2 - insetMm),
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.15,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 16,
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

function createLinearActuatorGeometry(insetMm: number): THREE.BufferGeometry {
  const baseBox = new THREE.BoxGeometry(28 - insetMm, 11 - insetMm, 9 - insetMm);
  baseBox.translate(-12, 0, 0);
  const barrel = new THREE.CylinderGeometry(3.8 - insetMm, 3.8 - insetMm, 22, 18);
  barrel.rotateZ(Math.PI / 2);
  barrel.translate(6, 0, 0);
  const rod = new THREE.CylinderGeometry(2.2 - insetMm * 0.4, 2.2 - insetMm * 0.4, 18, 16);
  rod.rotateZ(Math.PI / 2);
  rod.translate(18, 0, 0);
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

function createWheelHubGeometry(def: PartDefinition, insetMm: number): THREE.BufferGeometry {
  const outerR = 15.0 - insetMm;
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
  punchPinHoles(shape, def, insetMm);
  const depth = Math.max(4, 14.0 - insetMm * 2);
  const body = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.35,
    bevelSize: 0.25,
    bevelSegments: 2,
    curveSegments: 28,
  });
  body.translate(0, 0, -depth / 2);
  return body;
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
    case 'bent_beam':
      return createBentBeamGeometry(def, insetMm);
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
    case 'pin_standard':
    case 'pin_half':
    case 'pin_with_axle':
    case 'pin_towball':
      return createPinGeometry(def, insetMm);
    case 'bush':
      return createBushGeometry(def, insetMm);
    case 'axle':
      return createAxleGeometry(def, insetMm);
    case 'axle_joiner':
      return createAxleJoinerGeometry(def, insetMm);
    case 'angle_connector':
      return createAngleConnectorGeometry(def, insetMm);
    case 'perp_connector':
      return createPerpConnectorGeometry(def, insetMm);
    case 'spur_gear':
      return createSpurGearGeometry(def, insetMm, false);
    case 'bevel_gear':
      return createSpurGearGeometry(def, insetMm, true);
    case 'worm_gear':
      return createWormGearGeometry(insetMm);
    case 'gear_rack':
      return createGearRackGeometry(def, insetMm);
    case 'knob_wheel':
      return createKnobWheelGeometry(insetMm);
    case 'turntable':
      return createTurntableGeometry(def, insetMm);
    case 'slider_rail':
      return createSliderRailGeometry(def, insetMm);
    case 'piston_block':
      return createPistonGeometry(insetMm);
    case 'universal_joint':
      return createUniversalJointGeometry(insetMm);
    case 'shock_absorber':
      return createShockAbsorberGeometry(def, insetMm);
    case 'linear_actuator':
      return createLinearActuatorGeometry(insetMm);
    case 'crank_cam':
      return createCrankCamGeometry(def, insetMm);
    case 'steering_link':
      return createSteeringLinkGeometry(def, insetMm);
    case 'panel':
      return createPanelGeometry(def, insetMm);
    case 'wheel_hub':
      return createWheelHubGeometry(def, insetMm);
    default:
      return createBeamGeometry(def, insetMm);
  }
}

export function getPartGeometry(partTypeId: string): THREE.BufferGeometry {
  const cached = geometryCache.get(partTypeId);
  if (cached) return cached;

  const geometry = buildGeometryForPart(partTypeId, 0);
  geometryCache.set(partTypeId, geometry);
  return geometry;
}

export function getPartCollisionGeometry(partTypeId: string): THREE.BufferGeometry {
  const cached = collisionCache.get(partTypeId);
  if (cached) return cached;

  const geometry = buildGeometryForPart(partTypeId, 0.35);
  geometry.computeBoundingBox();
  geometry.boundsTree = new MeshBVH(geometry);
  collisionCache.set(partTypeId, geometry);
  return geometry;
}
