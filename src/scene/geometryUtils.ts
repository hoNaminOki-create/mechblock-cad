import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HOLE_RADIUS } from '../catalog/partsCatalog';
import type { PartDefinition } from '../types/cad';

export function normalizeForMerge(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIndexed = g.index ? g.toNonIndexed() : g.clone();
  if (nonIndexed.attributes.uv) {
    nonIndexed.deleteAttribute('uv');
  }
  nonIndexed.computeVertexNormals();
  return nonIndexed;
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

export function createCrossAxlePath(insetMm = 0): THREE.Path {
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
          const cross = createCrossAxlePath();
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
