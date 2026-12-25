import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HOLE_RADIUS } from '../catalog/partsCatalog';
import type { PartDefinition } from '../types/cad';

/**
 * Removes zero-area seam triangles (commonly emitted by ExtrudeGeometry on full circles)
 * so MeshBVH never reports spurious intersections on degenerate triangles.
 */
export function stripDegenerateTriangles(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.attributes.position;
  if (!pos) return g;
  const norm = g.attributes.normal;
  const idx = g.index;
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
  if (triCount === 0) return g;

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();

  let hasDegenerate = false;
  for (let i = 0; i < triCount; i++) {
    const i0 = idx ? idx.getX(i * 3) : i * 3;
    const i1 = idx ? idx.getX(i * 3 + 1) : i * 3 + 1;
    const i2 = idx ? idx.getX(i * 3 + 2) : i * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    cross.crossVectors(ab, ac);
    if (cross.lengthSq() <= 1e-12) {
      hasDegenerate = true;
      break;
    }
  }
  if (!hasDegenerate) return g;

  const kept: number[] = [];
  const keptNormals: number[] | null = norm ? [] : null;
  for (let i = 0; i < triCount; i++) {
    const i0 = idx ? idx.getX(i * 3) : i * 3;
    const i1 = idx ? idx.getX(i * 3 + 1) : i * 3 + 1;
    const i2 = idx ? idx.getX(i * 3 + 2) : i * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    cross.crossVectors(ab, ac);
    if (cross.lengthSq() > 1e-12) {
      kept.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      if (norm && keptNormals) {
        keptNormals.push(
          norm.getX(i0), norm.getY(i0), norm.getZ(i0),
          norm.getX(i1), norm.getY(i1), norm.getZ(i1),
          norm.getX(i2), norm.getY(i2), norm.getZ(i2),
        );
      }
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(kept, 3));
  if (keptNormals) {
    out.setAttribute('normal', new THREE.Float32BufferAttribute(keptNormals, 3));
  } else {
    out.computeVertexNormals();
  }
  return out;
}

export function normalizeForMerge(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const src = g.clone();
  if (!src.attributes.normal) {
    src.computeVertexNormals();
  }
  const nonIndexed = src.index ? src.toNonIndexed() : src;
  if (nonIndexed !== src) {
    src.dispose();
  }
  if (nonIndexed.attributes.uv) {
    nonIndexed.deleteAttribute('uv');
  }
  const cleaned = stripDegenerateTriangles(nonIndexed);
  if (cleaned !== nonIndexed) {
    nonIndexed.dispose();
  }
  if (!cleaned.attributes.normal) {
    cleaned.computeVertexNormals();
  }
  return cleaned;
}

export function mergeNormalized(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map(normalizeForMerge);
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    return new THREE.BoxGeometry(4, 4, 4);
  }
  return merged;
}

export function createCrossAxlePath(insetMm = 0, offsetX = 0, offsetY = 0): THREE.Path {
  const arm = Math.max(0.45, 0.92 - insetMm * 0.35);
  const outer = Math.max(1.3, 2.38 - insetMm * 0.4);
  const tip = Math.max(0.35, arm * 0.72);
  const apex = outer + 0.04;
  // Wind clockwise with unique extreme apex vertices so Three.js Earcut never bridges holes across open concavities (e.g. LEGO 32140 L-beam)
  const pts: [number, number][] = [
    [-tip, outer],
    [0, apex],
    [tip, outer],
    [arm, arm],
    [outer, tip],
    [apex, 0],
    [outer, -tip],
    [arm, -arm],
    [tip, -outer],
    [0, -apex],
    [-tip, -outer],
    [-arm, -arm],
    [-outer, -tip],
    [-apex, 0],
    [-outer, tip],
    [-arm, arm],
  ];
  const path = new THREE.Path();
  path.moveTo(pts[0][0] + offsetX, pts[0][1] + offsetY);
  for (let i = 1; i < pts.length; i++) {
    path.lineTo(pts[i][0] + offsetX, pts[i][1] + offsetY);
  }
  path.closePath();
  return path;
}

const bossTemplateCache = new Map<string, THREE.BufferGeometry>();

export function createHoleBoss(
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

export function createStadiumShape(halfSpan: number, r: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(halfSpan, -r);
  shape.absarc(halfSpan, 0, r, -Math.PI / 2, Math.PI / 2, false);
  shape.lineTo(-halfSpan, r);
  shape.absarc(-halfSpan, 0, r, Math.PI / 2, (3 * Math.PI) / 2, false);
  shape.closePath();
  return shape;
}

export function createStadiumPath(halfSpan: number, r: number): THREE.Path {
  const path = new THREE.Path();
  path.moveTo(halfSpan, r);
  path.absarc(halfSpan, 0, r, Math.PI / 2, -Math.PI / 2, true);
  path.lineTo(-halfSpan, -r);
  path.absarc(-halfSpan, 0, r, -Math.PI / 2, Math.PI / 2, true);
  path.closePath();
  return path;
}

export function createRoundedRectShape(w: number, h: number, corner: number): THREE.Shape {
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

export function createRoundedRectPath(w: number, h: number, corner: number): THREE.Path {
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

export function punchPinHoles(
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
        if (Math.abs(c.localDirection[2]) > 0.9) {
          shape.holes.push(createCrossAxlePath(0, hx, hy));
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

export interface OpenFaceDirs {
  negX?: boolean;
  posX?: boolean;
  negY?: boolean;
  posY?: boolean;
  negZ?: boolean;
  posZ?: boolean;
}

export interface FaceBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  zMin: number;
  zMax: number;
}

/**
 * Removes flat interior cap triangles lying on specified open boundary planes
 * so abutting cells merge seamlessly with zero internal seam lines in EdgesGeometry.
 */
export function stripOpenFaces(
  g: THREE.BufferGeometry,
  openDirs: OpenFaceDirs,
  bounds: FaceBounds,
  eps = 0.025,
  normalDotMin = 0.92,
): THREE.BufferGeometry {
  if (
    !openDirs.negX &&
    !openDirs.posX &&
    !openDirs.negY &&
    !openDirs.posY &&
    !openDirs.negZ &&
    !openDirs.posZ
  ) {
    return g;
  }
  const src = g.index ? g.toNonIndexed() : g;
  const pos = src.attributes.position;
  if (!pos) return src;
  const norm = src.attributes.normal;
  const triCount = Math.floor(pos.count / 3);
  if (triCount === 0) return src;

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const fn = new THREE.Vector3();

  const kept: number[] = [];
  const keptNormals: number[] | null = norm ? [] : null;
  let removedAny = false;

  for (let i = 0; i < triCount; i++) {
    const i0 = i * 3;
    const i1 = i0 + 1;
    const i2 = i0 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    fn.crossVectors(ab, ac);
    if (fn.lengthSq() <= 1e-12) {
      removedAny = true;
      continue;
    }
    fn.normalize();

    const drop =
      (openDirs.negX &&
        Math.abs(a.x - bounds.xMin) < eps &&
        Math.abs(b.x - bounds.xMin) < eps &&
        Math.abs(c.x - bounds.xMin) < eps &&
        fn.x < -normalDotMin) ||
      (openDirs.posX &&
        Math.abs(a.x - bounds.xMax) < eps &&
        Math.abs(b.x - bounds.xMax) < eps &&
        Math.abs(c.x - bounds.xMax) < eps &&
        fn.x > normalDotMin) ||
      (openDirs.negY &&
        Math.abs(a.y - bounds.yMin) < eps &&
        Math.abs(b.y - bounds.yMin) < eps &&
        Math.abs(c.y - bounds.yMin) < eps &&
        fn.y < -normalDotMin) ||
      (openDirs.posY &&
        Math.abs(a.y - bounds.yMax) < eps &&
        Math.abs(b.y - bounds.yMax) < eps &&
        Math.abs(c.y - bounds.yMax) < eps &&
        fn.y > normalDotMin) ||
      (openDirs.negZ &&
        Math.abs(a.z - bounds.zMin) < eps &&
        Math.abs(b.z - bounds.zMin) < eps &&
        Math.abs(c.z - bounds.zMin) < eps &&
        fn.z < -normalDotMin) ||
      (openDirs.posZ &&
        Math.abs(a.z - bounds.zMax) < eps &&
        Math.abs(b.z - bounds.zMax) < eps &&
        Math.abs(c.z - bounds.zMax) < eps &&
        fn.z > normalDotMin);

    if (drop) {
      removedAny = true;
      continue;
    }

    kept.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    if (norm && keptNormals) {
      keptNormals.push(
        norm.getX(i0), norm.getY(i0), norm.getZ(i0),
        norm.getX(i1), norm.getY(i1), norm.getZ(i1),
        norm.getX(i2), norm.getY(i2), norm.getZ(i2),
      );
    }
  }

  if (!removedAny) {
    return src;
  }
  if (src !== g) src.dispose();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(kept, 3));
  if (keptNormals) {
    out.setAttribute('normal', new THREE.Float32BufferAttribute(keptNormals, 3));
  } else {
    out.computeVertexNormals();
  }
  return out;
}

const counterboreInsertCache = new Map<string, THREE.BufferGeometry>();

/**
 * Inner stepped annular sleeve creating the authentic recessed double-ring counterbore
 * visible on official LEGO Technic beams, frames, and building instructions.
 */
export function createCounterboreInsert(
  x: number,
  y: number,
  thickness: number,
  holeR = HOLE_RADIUS,
  counterboreR = 3.04,
  counterboreDepth = 0.85,
  curveSegments = 24,
): THREE.BufferGeometry {
  const innerDepth = Math.max(0.8, thickness - 2 * counterboreDepth);
  const key = `${innerDepth.toFixed(2)}_${holeR.toFixed(2)}_${counterboreR.toFixed(2)}_${curveSegments}`;
  let template = counterboreInsertCache.get(key);
  if (!template) {
    const ring = new THREE.Shape();
    ring.absarc(0, 0, counterboreR, 0, Math.PI * 2, false);
    const inner = new THREE.Path();
    inner.absarc(0, 0, holeR, 0, Math.PI * 2, true);
    ring.holes.push(inner);
    template = new THREE.ExtrudeGeometry(ring, {
      depth: innerDepth,
      bevelEnabled: false,
      curveSegments,
    });
    template.translate(0, 0, -innerDepth / 2);
    counterboreInsertCache.set(key, template);
  }
  const clone = template.clone();
  clone.translate(x, y, 0);
  return clone;
}

/**
 * Extrudes a 2D shape with crisp non-beveled outer silhouette (instruction-style edges)
 * and recessed double-ring counterbores on thick pin holes.
 */
export function createExtrudedWithCounterbores(
  outerShape: THREE.Shape,
  pinHoleCenters: [number, number][],
  axleHoleCenters: [number, number][],
  thickness: number,
  options?: {
    insetMm?: number;
    counterboreR?: number;
    counterboreDepth?: number;
    curveSegments?: number;
  },
): THREE.BufferGeometry {
  const insetMm = options?.insetMm ?? 0;
  const useCounterbore = insetMm === 0 && thickness >= 6.0;
  const curveSegments = options?.curveSegments ?? (insetMm > 0 ? 8 : 24);
  const counterboreR = options?.counterboreR ?? 3.05;
  const counterboreDepth = options?.counterboreDepth ?? 0.85;
  const holeR = HOLE_RADIUS + insetMm * 0.55;

  for (const [hx, hy] of pinHoleCenters) {
    const hole = new THREE.Path();
    hole.absarc(hx, hy, useCounterbore ? counterboreR : holeR, 0, Math.PI * 2, true);
    outerShape.holes.push(hole);
  }
  for (const [hx, hy] of axleHoleCenters) {
    if (insetMm === 0) {
      outerShape.holes.push(createCrossAxlePath(0, hx, hy));
    } else {
      const hole = new THREE.Path();
      hole.absarc(hx, hy, holeR, 0, Math.PI * 2, true);
      outerShape.holes.push(hole);
    }
  }

  const body = new THREE.ExtrudeGeometry(outerShape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments,
  });
  body.translate(0, 0, -thickness / 2);

  if (!useCounterbore || pinHoleCenters.length === 0) {
    return body;
  }

  const parts: THREE.BufferGeometry[] = [body];
  for (const [hx, hy] of pinHoleCenters) {
    parts.push(
      createCounterboreInsert(
        hx,
        hy,
        thickness,
        HOLE_RADIUS,
        counterboreR,
        counterboreDepth,
        curveSegments,
      ),
    );
  }
  return mergeNormalized(parts);
}
