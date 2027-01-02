import * as THREE from 'three';
import { HOLE_RADIUS, STUD_PITCH } from '../catalog/partsCatalog';
import type { PartDefinition } from '../types/cad';
import {
  createCrossAxlePath,
  createExtrudedWithCounterbores,
  createHoleBoss,
  createRoundedRectShape,
  createStadiumShape,
  mergeNormalized,
  punchPinHoles,
} from './geometryUtils';

// ---------- Enhanced Wheels & Procedural Tires ----------

export function createEnhancedWheelHubGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const outerR = (def.geometrySpec?.outerRadiusMm ?? (def.geometrySpec?.outerDiameterMm ?? 30.0) / 2) - insetMm;
  const widthMm = Math.max(4.0, (def.geometrySpec?.widthMm ?? 14.0) - insetMm * 2);
  const hubType = def.geometrySpec?.hubType ?? 'axle';

  if (insetMm > 0) {
    const c = new THREE.CylinderGeometry(Math.max(3, outerR), Math.max(3, outerR), widthMm, 14);
    c.rotateX(Math.PI / 2);
    return c;
  }

  const halfW = widthMm / 2;
  const rimInnerR = Math.max(4.0, outerR - 2.2);
  const barrelR = Math.max(3.5, outerR - 1.5);

  // Lathe stepped rim barrel & flanges
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(rimInnerR, -halfW),
    new THREE.Vector2(outerR + 0.6, -halfW),
    new THREE.Vector2(outerR + 0.6, -halfW + 1.4),
    new THREE.Vector2(barrelR, -halfW + 1.8),
    new THREE.Vector2(barrelR, halfW - 1.8),
    new THREE.Vector2(outerR + 0.6, halfW - 1.4),
    new THREE.Vector2(outerR + 0.6, halfW),
    new THREE.Vector2(rimInnerR, halfW),
    new THREE.Vector2(rimInnerR, halfW - 2.0),
    new THREE.Vector2(Math.max(3.2, rimInnerR - 0.8), 0),
    new THREE.Vector2(rimInnerR, -halfW + 2.0),
    new THREE.Vector2(rimInnerR, -halfW),
  ];

  // Idler flange wheel gets taller outer guide flanges
  if (hubType === 'idler') {
    pts[1].x = outerR + 2.2;
    pts[2].x = outerR + 2.2;
    pts[5].x = outerR + 2.2;
    pts[6].x = outerR + 2.2;
  }

  const rimBarrel = new THREE.LatheGeometry(pts, 28);
  rimBarrel.rotateX(Math.PI / 2);

  // Center dish / spokes
  const parts: THREE.BufferGeometry[] = [rimBarrel];
  const centerShape = new THREE.Shape();
  const hubDiscR = Math.min(rimInnerR + 0.4, Math.max(5.5, outerR * 0.48));
  centerShape.absarc(0, 0, hubDiscR, 0, Math.PI * 2, false);
  if (hubType === 'pin' || hubType === 'idler') {
    const h = new THREE.Path();
    h.absarc(0, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
    centerShape.holes.push(h);
  } else {
    centerShape.holes.push(createCrossAxlePath());
  }

  if (hubType === '3pin' || hubType === '6pin') {
    for (const c of def.connectors) {
      if (c.type !== 'PIN_HOLE') continue;
      const [hx, hy] = c.localPosition;
      if (Math.hypot(hx, hy) > 1 && Math.hypot(hx, hy) < rimInnerR - 1.8) {
        const h = new THREE.Path();
        h.absarc(hx, hy, HOLE_RADIUS, 0, Math.PI * 2, true);
        centerShape.holes.push(h);
      }
    }
  }

  const centerDepth = Math.min(widthMm * 0.72, 10.0);
  const hubZ =
    def.id !== 'wheel_hub_18' && (hubType === 'pin' || hubType === 'idler') && widthMm > 10.0
      ? Math.min(0, Math.max(-halfW + centerDepth / 2 + 0.4, -(widthMm / 2) + 4.0))
      : 0;
  const centerHub = new THREE.ExtrudeGeometry(centerShape, {
    depth: centerDepth,
    bevelEnabled: true,
    bevelThickness: 0.25,
    bevelSize: 0.18,
    bevelSegments: 1,
    curveSegments: 20,
  });
  centerHub.translate(0, 0, -centerDepth / 2 + hubZ);
  parts.push(centerHub);

  // Spokes connecting center hub to rim barrel
  const spokeCount = hubType === 'moto' ? 8 : hubType === '6pin' ? 6 : 5;
  const spokeLen = Math.max(1.5, rimInnerR - hubDiscR + 1.5);
  const spokeW = hubType === 'moto' ? 2.0 : Math.max(2.4, outerR * 0.14);
  const spokeD = Math.min(widthMm * 0.42, 5.2);
  for (let i = 0; i < spokeCount; i++) {
    const ang = (i * Math.PI * 2) / spokeCount;
    const spoke = new THREE.BoxGeometry(spokeLen, spokeW, spokeD);
    spoke.rotateZ(ang);
    const midR = (hubDiscR + rimInnerR) * 0.5;
    spoke.translate(Math.cos(ang) * midR, Math.sin(ang) * midR, hubZ);
    parts.push(spoke);
  }

  return mergeNormalized(parts);
}

export function createTireGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const outerR = ((def.geometrySpec?.outerDiameterMm ?? 43.2) / 2) - insetMm;
  const innerR = Math.max(3.5, (def.geometrySpec?.innerDiameterMm ?? 30.4) / 2 + insetMm * 0.4);
  const widthMm = Math.max(4.0, (def.geometrySpec?.widthMm ?? 22.0) - insetMm * 2);
  const treadPattern = def.geometrySpec?.treadPattern ?? 'onroad';

  if (insetMm > 0) {
    // Hollow extruded ring so axles/hubs inside the bore never falsely collide with the tire
    const ringOuterR = Math.max(4.5, outerR);
    const ringInnerR = Math.min(ringOuterR - 0.8, innerR + 0.6);
    const ringShape = new THREE.Shape();
    ringShape.absarc(0, 0, ringOuterR, 0, Math.PI * 2, false);
    const holePath = new THREE.Path();
    holePath.absarc(0, 0, Math.max(2.0, ringInnerR), 0, Math.PI * 2, true);
    ringShape.holes.push(holePath);
    const g = new THREE.ExtrudeGeometry(ringShape, {
      depth: widthMm,
      bevelEnabled: false,
      curveSegments: 16,
    });
    g.translate(0, 0, -widthMm / 2);
    return g;
  }

  const halfW = widthMm / 2;
  const carcassOuterR = Math.max(innerR + 1.5, outerR);
  const midSideR = (innerR + carcassOuterR) * 0.52;
  const bulge = treadPattern === 'balloon' ? 1.4 : treadPattern === 'moto' ? 0.5 : 0.65;

  // Smooth contoured tire profile (no protruding tread bumps)
  const crownOffset = treadPattern === 'moto' ? 1.8 : 0.25;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(innerR, -halfW * 0.84),
    new THREE.Vector2(innerR + 0.75, -halfW * 0.96),
    new THREE.Vector2(innerR + 1.6, -halfW),
    new THREE.Vector2(midSideR, -halfW - bulge),
    new THREE.Vector2(carcassOuterR - 0.55, -halfW * 0.82),
    new THREE.Vector2(carcassOuterR + (treadPattern === 'moto' ? crownOffset : 0), 0),
    new THREE.Vector2(carcassOuterR - 0.55, halfW * 0.82),
    new THREE.Vector2(midSideR, halfW + bulge),
    new THREE.Vector2(innerR + 1.6, halfW),
    new THREE.Vector2(innerR + 0.75, halfW * 0.96),
    new THREE.Vector2(innerR, halfW * 0.84),
    new THREE.Vector2(innerR + 0.45, halfW * 0.58),
    new THREE.Vector2(innerR + 0.45, -halfW * 0.58),
    new THREE.Vector2(innerR, -halfW * 0.84),
  ];

  const carcass = new THREE.LatheGeometry(pts, 36);
  carcass.rotateX(Math.PI / 2);
  return carcass;
}

export function createRubberDamperGeometry(insetMm: number): THREE.BufferGeometry {
  const depth = Math.max(2.0, 7.6 - insetMm * 2);
  const r = Math.max(2.0, 3.9 - insetMm);
  const shape = new THREE.Shape();
  shape.absarc(-4, 0, r, Math.PI * 0.32, Math.PI * 1.68, false);
  shape.quadraticCurveTo(0, -r * 0.55, 4 - r * Math.sin(Math.PI * 0.18), -r * Math.cos(Math.PI * 0.18));
  shape.absarc(4, 0, r, -Math.PI * 0.68, Math.PI * 0.68, false);
  shape.quadraticCurveTo(0, r * 0.55, -4 + r * Math.sin(Math.PI * 0.18), r * Math.cos(Math.PI * 0.18));
  shape.closePath();

  if (insetMm === 0) {
    shape.holes.push(createCrossAxlePath(0, -4, 0), createCrossAxlePath(0, 4, 0));
  }

  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.18,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: insetMm > 0 ? 10 : 18,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

export function createRubberTrackBeltGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const widthMm = Math.max(4, (def.geometrySpec?.widthMm ?? 15) - insetMm * 2);
  const spanStuds = def.geometrySpec?.spanStuds ?? 4;
  const halfSpan = (spanStuds * STUD_PITCH) / 2;
  const outerR = Math.max(5, (def.geometrySpec?.outerRadiusMm ?? 11) - insetMm * 0.4);
  const innerR = Math.max(2.5, outerR - 2.4 + insetMm * 0.2);

  const outerShape = createStadiumShape(halfSpan, outerR);
  outerShape.holes.push(createStadiumShape(halfSpan, innerR));
  const band = new THREE.ExtrudeGeometry(outerShape, {
    depth: widthMm,
    bevelEnabled: false,
    curveSegments: insetMm > 0 ? 10 : 20,
  });
  band.translate(0, 0, -widthMm / 2);
  if (insetMm > 0) return band;

  const parts: THREE.BufferGeometry[] = [band];
  const cleatCountX = Math.max(4, spanStuds + 1);
  for (let i = 0; i < cleatCountX; i++) {
    const x = -halfSpan + ((i + 0.5) * (halfSpan * 2)) / cleatCountX;
    for (const sy of [-1, 1]) {
      const cleat = new THREE.BoxGeometry(2.0, 1.3, widthMm * 0.92);
      cleat.translate(x, sy * (outerR + 0.45), 0);
      parts.push(cleat);
    }
  }
  const arcSteps = 5;
  for (const sx of [-1, 1]) {
    for (let i = 0; i < arcSteps; i++) {
      const a = -Math.PI * 0.4 + (i * Math.PI * 0.8) / (arcSteps - 1);
      const ang = sx > 0 ? a : Math.PI - a;
      const cleat = new THREE.BoxGeometry(1.3, 2.0, widthMm * 0.92);
      cleat.rotateZ(ang);
      cleat.translate(
        sx * halfSpan + Math.cos(ang) * (outerR + 0.45),
        Math.sin(ang) * (outerR + 0.45),
        0,
      );
      parts.push(cleat);
    }
  }
  return mergeNormalized(parts);
}

// ---------- Panels & Fairings ----------

export function createCurvedPanelGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const wStuds = def.geometrySpec?.widthStuds ?? 11;
  const hStuds = def.geometrySpec?.heightStuds ?? 3;
  const w = wStuds * STUD_PITCH - 0.4 - insetMm * 2;
  const h = hStuds * STUD_PITCH - 0.4 - insetMm * 2;

  if (insetMm > 0) {
    return new THREE.BoxGeometry(w, h, Math.max(2, 10 - insetMm * 2));
  }

  // Curved cross-section extruded along X
  const wall = 2.6;
  const arcDepth = Math.min(18, h * 0.55);
  const cross = new THREE.Shape();
  cross.moveTo(-arcDepth * 0.35, -h / 2);
  cross.quadraticCurveTo(arcDepth, 0, -arcDepth * 0.35, h / 2);
  cross.lineTo(-arcDepth * 0.35 - wall, h / 2);
  cross.quadraticCurveTo(arcDepth - wall, 0, -arcDepth * 0.35 - wall, -h / 2);
  cross.closePath();

  const shell = new THREE.ExtrudeGeometry(cross, {
    depth: w,
    bevelEnabled: true,
    bevelThickness: 0.18,
    bevelSize: 0.14,
    bevelSegments: 1,
    curveSegments: 10,
  });
  shell.rotateY(Math.PI / 2);
  shell.translate(-w / 2, 0, 0);

  const parts: THREE.BufferGeometry[] = [shell];
  for (const c of def.connectors) {
    parts.push(createHoleBoss(c.localPosition[0], c.localPosition[1], 4.2, HOLE_RADIUS, 3.2));
  }
  return mergeNormalized(parts);
}

export function createTaperedPanelGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const wStuds = def.geometrySpec?.widthStuds ?? 11;
  const hStuds = def.geometrySpec?.heightStuds ?? 3;
  const side = def.geometrySpec?.side ?? 'L';
  const w = wStuds * STUD_PITCH - 0.4 - insetMm * 2;
  const h = hStuds * STUD_PITCH - 0.4 - insetMm * 2;

  const shape = new THREE.Shape();
  if (side === 'L') {
    shape.moveTo(-w / 2, -h / 2);
    shape.lineTo(w / 2, -h / 2);
    shape.lineTo(w / 2, -h / 2 + 5.5);
    shape.lineTo(-w / 2, h / 2);
  } else {
    shape.moveTo(-w / 2, -h / 2);
    shape.lineTo(w / 2, -h / 2);
    shape.lineTo(w / 2, h / 2);
    shape.lineTo(-w / 2, -h / 2 + 5.5);
  }
  shape.closePath();

  if (insetMm === 0) punchPinHoles(shape, def, insetMm);
  const depth = Math.max(1.5, 3.2 - insetMm);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.16,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 10,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

export function createFairingGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const wStuds = def.geometrySpec?.widthStuds ?? 7;
  const hStuds = def.geometrySpec?.heightStuds ?? 3;
  const side = def.geometrySpec?.side ?? 'R';
  const w = wStuds * STUD_PITCH - 0.4 - insetMm * 2;
  const h = hStuds * STUD_PITCH - 0.4 - insetMm * 2;
  const sign = side === 'L' ? -1 : 1;

  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, -h * 0.45);
  shape.quadraticCurveTo(0, -h * 0.55, w / 2, -h * 0.15 * sign);
  shape.quadraticCurveTo(w * 0.2, h * 0.55, -w / 2, h * 0.35);
  shape.closePath();

  const depth = Math.max(2, 6.4 - insetMm * 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.25,
    bevelSize: 0.2,
    bevelSegments: 1,
    curveSegments: 12,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

export function createWheelArchGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const wStuds = def.geometrySpec?.widthStuds ?? 11;
  const hStuds = def.geometrySpec?.heightStuds ?? 3;
  const angular = def.geometrySpec?.variant === 'angular';
  const outerR = (wStuds * STUD_PITCH) / 2 - 0.4 - insetMm;
  const innerR = Math.max(10, outerR - hStuds * STUD_PITCH * 0.58 + insetMm);
  const depth = Math.max(2, hStuds * STUD_PITCH * 0.65 - insetMm * 2);

  const shape = new THREE.Shape();
  if (angular) {
    shape.moveTo(-outerR, -4);
    shape.lineTo(-outerR * 0.72, outerR * 0.65);
    shape.lineTo(outerR * 0.72, outerR * 0.65);
    shape.lineTo(outerR, -4);
    shape.lineTo(innerR, -4);
    shape.lineTo(innerR * 0.68, innerR * 0.56);
    shape.lineTo(-innerR * 0.68, innerR * 0.56);
    shape.lineTo(-innerR, -4);
  } else {
    shape.absarc(0, 0, outerR, 0, Math.PI, false);
    shape.absarc(0, 0, innerR, Math.PI, 0, true);
  }
  shape.closePath();

  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.2,
    bevelSize: 0.15,
    bevelSegments: 1,
    curveSegments: 16,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

export function createSeatPanelGeometry(insetMm: number): THREE.BufferGeometry {
  const base = new THREE.BoxGeometry(23 - insetMm * 2, 4.5 - insetMm, 22 - insetMm * 2);
  base.translate(0, -10, 4);
  const back = new THREE.BoxGeometry(23 - insetMm * 2, 26 - insetMm * 2, 4.5 - insetMm);
  back.rotateX(-0.22);
  back.translate(0, 2, -6);
  const wingL = new THREE.BoxGeometry(3.2 - insetMm * 0.5, 22 - insetMm * 2, 10 - insetMm);
  wingL.translate(-10.5, 0, -2);
  const wingR = wingL.clone();
  wingR.translate(21, 0, 0);
  return mergeNormalized([base, back, wingL, wingR]);
}

export function createCowlPanelGeometry(insetMm: number): THREE.BufferGeometry {
  const w = 7 * STUD_PITCH - 0.5 - insetMm * 2;
  const h = 5 * STUD_PITCH - 0.5 - insetMm * 2;
  const box = new THREE.BoxGeometry(w, h * 0.25, Math.max(3, 14 - insetMm * 2));
  const dome = new THREE.CylinderGeometry(w * 0.35, w * 0.48, h * 0.35, 16);
  dome.scale(1, 1, 0.45);
  dome.translate(0, h * 0.12, 0);
  return mergeNormalized([box, dome]);
}

export function createPanelPlateGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const wStuds = def.geometrySpec?.widthStuds ?? 2;
  const w = wStuds * STUD_PITCH - 0.3 - insetMm * 2;
  const wallA = new THREE.BoxGeometry(w, 7.6 - insetMm * 2, 3.2 - insetMm);
  const wallB = new THREE.BoxGeometry(w, 3.2 - insetMm, 7.6 - insetMm * 2);
  wallB.translate(0, -2.2, 2.2);
  return mergeNormalized([wallA, wallB]);
}

// ---------- Fasteners, Axles, Drivetrain & Special Parts ----------

export function createPinDoubleBlockGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant;
  if (
    variant === 'double_axle_65098' ||
    variant === 'double_axle_32138' ||
    variant === 'double_3L_hole'
  ) {
    const isAxleDouble =
      variant === 'double_axle_65098' || variant === 'double_axle_32138';
    const r = Math.max(2.2, 3.6 - insetMm);
    const depthY = Math.max(2.2, 7.2 - insetMm * 2);

    // Central perpendicular barrel at (0, 0, 0) along Y (AXLE_HOLE for 32138/65098, PIN_HOLE for double_3L_hole)
    const centerShape = new THREE.Shape();
    centerShape.absarc(0, 0, r, 0, Math.PI * 2, false);
    if (isAxleDouble) {
      centerShape.holes.push(createCrossAxlePath(insetMm));
    } else {
      const h = new THREE.Path();
      h.absarc(0, 0, HOLE_RADIUS + insetMm * 0.4, 0, Math.PI * 2, true);
      centerShape.holes.push(h);
    }
    const centerBarrel = new THREE.ExtrudeGeometry(centerShape, {
      depth: depthY,
      bevelEnabled: insetMm === 0,
      bevelThickness: 0.14,
      bevelSize: 0.1,
      bevelSegments: 1,
      curveSegments: 18,
    });
    centerBarrel.translate(0, 0, -depthY / 2);
    centerBarrel.rotateX(-Math.PI / 2);

    if (isAxleDouble) {
      // LDraw 32138 / 65098: 4 parallel pin ends at x = +-4mm extending along BOTH -Z and +Z
      const endPillarL = new THREE.CylinderGeometry(
        Math.max(2.0, 3.55 - insetMm),
        Math.max(2.0, 3.55 - insetMm),
        depthY,
        16,
      );
      endPillarL.translate(-0.5 * STUD_PITCH, 0, 0);
      const endPillarR = endPillarL.clone();
      endPillarR.translate(STUD_PITCH, 0, 0);

      // Front/rear bridge walls framing the central axle hole without blocking Y bore
      const wallF = new THREE.BoxGeometry(8.2 - insetMm * 2, depthY, 1.4);
      wallF.translate(0, 0, 2.9 - insetMm * 0.4);
      const wallB = wallF.clone();
      wallB.translate(0, 0, -(5.8 - insetMm * 0.8));

      const shaftR = Math.max(1.2, 2.34 - insetMm);
      const lipR = Math.max(1.3, 2.48 - insetMm);
      const grooveR = Math.max(1.1, 2.12 - insetMm);
      const collarR = Math.max(1.5, 2.95 - insetMm);
      const pinTipZ = 12 - insetMm;
      const pinPts = [
        new THREE.Vector2(0, 3.4),
        new THREE.Vector2(collarR, 3.4),
        new THREE.Vector2(collarR, 4.1),
        new THREE.Vector2(shaftR, 4.1),
        new THREE.Vector2(shaftR, pinTipZ - 2.0),
        new THREE.Vector2(grooveR, pinTipZ - 1.45),
        new THREE.Vector2(lipR, pinTipZ - 1.25),
        new THREE.Vector2(lipR, pinTipZ - 0.55),
        new THREE.Vector2(shaftR - 0.45, pinTipZ),
        new THREE.Vector2(0, pinTipZ),
      ];
      const buildPin = (xOff: number, zSign: 1 | -1) => {
        const p = new THREE.LatheGeometry(pinPts, insetMm > 0 ? 10 : 18);
        p.rotateX(zSign > 0 ? Math.PI / 2 : -Math.PI / 2);
        p.translate(xOff, 0, 0);
        return p;
      };

      const parts: THREE.BufferGeometry[] = [
        centerBarrel,
        endPillarL,
        endPillarR,
        wallF,
        wallB,
        buildPin(-0.5 * STUD_PITCH, 1),
        buildPin(0.5 * STUD_PITCH, 1),
        buildPin(-0.5 * STUD_PITCH, -1),
        buildPin(0.5 * STUD_PITCH, -1),
      ];

      if (variant === 'double_axle_65098' && insetMm === 0) {
        // 65098 reinforced squared flange shoulders
        const shoulderF = new THREE.BoxGeometry(14.8, 6.8, 0.9);
        shoulderF.translate(0, 0, 3.6);
        const shoulderB = shoulderF.clone();
        shoulderB.translate(0, 0, -7.2);
        parts.push(shoulderF, shoulderB);
      }

      return mergeNormalized(parts);
    }

    // Legacy double_3L_hole
    const armLen = STUD_PITCH - 3.0;
    const armH = Math.max(2.0, 7.2 - insetMm * 2);
    const armD = Math.max(1.8, 3.4 - insetMm);
    const armL = new THREE.BoxGeometry(armLen, armH, armD);
    armL.translate(-3.1 - armLen / 2, 0, 0);
    const armR = new THREE.BoxGeometry(armLen, armH, armD);
    armR.translate(3.1 + armLen / 2, 0, 0);

    const shaftR = Math.max(1.2, 2.34 - insetMm);
    const lipR = Math.max(1.3, 2.48 - insetMm);
    const grooveR = Math.max(1.1, 2.12 - insetMm);
    const collarR = Math.max(1.5, 2.95 - insetMm);
    const pinPts = [
      new THREE.Vector2(0, 0),
      new THREE.Vector2(collarR, 0),
      new THREE.Vector2(collarR, 1.0),
      new THREE.Vector2(shaftR, 1.0),
      new THREE.Vector2(shaftR, 6.0),
      new THREE.Vector2(grooveR, 6.55),
      new THREE.Vector2(lipR, 6.75),
      new THREE.Vector2(lipR, 7.45),
      new THREE.Vector2(shaftR - 0.45, 8.0 - insetMm),
      new THREE.Vector2(0, 8.0 - insetMm),
    ];
    const pinA = new THREE.LatheGeometry(pinPts, insetMm > 0 ? 10 : 18);
    pinA.rotateX(Math.PI / 2);
    pinA.translate(-0.5 * STUD_PITCH, 0, 0);
    const pinB = pinA.clone();
    pinB.translate(STUD_PITCH, 0, 0);

    return mergeNormalized([centerBarrel, armL, armR, pinA, pinB]);
  }

  const len = def.lengthStuds * STUD_PITCH - 0.4 - insetMm * 2;
  const base = new THREE.BoxGeometry(len, 7.4 - insetMm * 2, 3.2 - insetMm);
  const pinA = new THREE.CylinderGeometry(2.3 - insetMm, 2.3 - insetMm, 8 - insetMm, 14);
  pinA.rotateX(Math.PI / 2);
  pinA.translate(-0.5 * STUD_PITCH, 0, 4);
  const pinB = pinA.clone();
  pinB.translate(STUD_PITCH, 0, 0);
  return mergeNormalized([base, pinA, pinB]);
}

export function createFlexAxleGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const len = def.lengthStuds * STUD_PITCH - insetMm * 2;
  const r = Math.max(1.2, 2.32 - insetMm);
  const g = new THREE.CylinderGeometry(r, r, len, insetMm > 0 ? 8 : 14);
  g.rotateX(Math.PI / 2);
  return g;
}

export function createRackHousingGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  // Authentic LEGO 18940 C-channel steering rack housing with open center rack slot & punched holes
  const w = 4 * STUD_PITCH - 0.4 - insetMm * 2;
  const h = 15.6 - insetMm * 2;
  const d = 11.6 - insetMm * 2;
  if (insetMm > 0) {
    return new THREE.BoxGeometry(w, h, d);
  }
  const backWall = new THREE.BoxGeometry(w, h, 3.2);
  backWall.translate(0, 0, -d / 2 + 1.6);
  const topLip = new THREE.BoxGeometry(w, 3.2, d);
  topLip.translate(0, h / 2 - 1.6, 0);
  const botLip = topLip.clone();
  botLip.translate(0, -(h - 3.2), 0);
  const earShape = new THREE.Shape();
  earShape.absarc(0, 0, 3.8, 0, Math.PI * 2, false);
  const ears = def.connectors
    .filter((c) => c.type === 'PIN_HOLE')
    .map((c) => {
      const e = createExtrudedWithCounterbores(earShape, [[0, 0]], [], d, { insetMm: 0, curveSegments: 16 });
      e.translate(c.localPosition[0], c.localPosition[1], 0);
      return e;
    });
  return mergeNormalized([backWall, topLip, botLip, ...ears]);
}

export function createDrivingRingExtenderGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  // Authentic LEGO 35186 / 18948: cross-axle sleeve with 8 radial dog-clutch splines
  const len = Math.max(6, def.lengthStuds * STUD_PITCH - 0.6 - insetMm * 2);
  const shape = new THREE.Shape();
  if (insetMm === 0 && def.lengthStuds <= 1.5) {
    const teeth = 8;
    const rIn = 4.3;
    const rOut = 5.45;
    const step = (Math.PI * 2) / teeth;
    for (let i = 0; i < teeth; i++) {
      const a0 = i * step;
      const a1 = a0 + step * 0.22;
      const a2 = a0 + step * 0.5;
      const a3 = a0 + step * 0.78;
      if (i === 0) shape.moveTo(rIn * Math.cos(a0), rIn * Math.sin(a0));
      else shape.lineTo(rIn * Math.cos(a0), rIn * Math.sin(a0));
      shape.lineTo(rOut * Math.cos(a1), rOut * Math.sin(a1));
      shape.lineTo(rOut * Math.cos(a2), rOut * Math.sin(a2));
      shape.lineTo(rIn * Math.cos(a3), rIn * Math.sin(a3));
    }
    shape.closePath();
  } else {
    shape.absarc(0, 0, Math.max(2.6, 4.9 - insetMm), 0, Math.PI * 2, false);
  }
  shape.holes.push(createCrossAxlePath(insetMm));
  const body = new THREE.ExtrudeGeometry(shape, {
    depth: len,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.14,
    bevelSize: 0.1,
    bevelSegments: 1,
    curveSegments: 16,
  });
  body.translate(0, 0, -len / 2);
  return body;
}

export function createWaveSelectorGeometry(insetMm: number): THREE.BufferGeometry {
  // Authentic wave selector drum with punched center cross-axle hole & twin wave cam flanges
  const shape = new THREE.Shape();
  shape.absarc(0, 0, Math.max(3.6, 9.2 - insetMm), 0, Math.PI * 2, false);
  shape.holes.push(createCrossAxlePath(insetMm));
  const depth = Math.max(6, 18 - insetMm * 2);
  const drum = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.16,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 22,
  });
  drum.translate(0, 0, -depth / 2);
  if (insetMm > 0) return drum;
  const ridgeA = new THREE.TorusGeometry(9.2, 1.4, 8, 22);
  ridgeA.translate(0, 0, -3.5);
  const ridgeB = ridgeA.clone();
  ridgeB.translate(0, 0, 7.0);
  return mergeNormalized([drum, ridgeA, ridgeB]);
}

export function createGearboxHousingGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  // Authentic LEGO 6588 open-center gearbox housing with corner mounting pin holes
  const w = 31.6 - insetMm * 2;
  const h = 15.6 - insetMm * 2;
  const d = 15.6 - insetMm * 2;
  if (insetMm > 0) {
    return new THREE.BoxGeometry(w, h, d);
  }
  const frameShape = createRoundedRectShape(w, h, 1.6);
  const cavity = new THREE.Path();
  cavity.moveTo(-8.5, -4.5);
  cavity.lineTo(8.5, -4.5);
  cavity.lineTo(8.5, 4.5);
  cavity.lineTo(-8.5, 4.5);
  cavity.closePath();
  frameShape.holes.push(cavity);
  const pinCenters: [number, number][] = def.connectors
    .filter((c) => c.type === 'PIN_HOLE')
    .map((c) => [c.localPosition[0], c.localPosition[1]]);
  return createExtrudedWithCounterbores(frameShape, pinCenters, [], d, {
    insetMm: 0,
    curveSegments: 16,
  });
}

export function createChainLinkGeometry(insetMm: number): THREE.BufferGeometry {
  const plate = new THREE.BoxGeometry(6.8 - insetMm, 4.2 - insetMm, 2.2 - insetMm * 0.4);
  if (insetMm > 0) return plate;
  const knuckleL = new THREE.CylinderGeometry(1.7, 1.7, 4.6, 12);
  knuckleL.rotateX(Math.PI / 2);
  knuckleL.translate(-2.4, 0, 1.6);
  const knuckleR = knuckleL.clone();
  knuckleR.translate(4.8, 0, 0);
  return mergeNormalized([plate, knuckleL, knuckleR]);
}

export function createTreadLinkGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const wStuds = def.geometrySpec?.widthStuds ?? 5;
  const w = wStuds * STUD_PITCH - 0.4 - insetMm * 2;
  const plate = new THREE.BoxGeometry(w, 7.2 - insetMm, 3.0 - insetMm * 0.5);
  if (insetMm > 0) return plate;
  const ribA = new THREE.BoxGeometry(w - 0.8, 1.5, 2.2);
  ribA.translate(0, -1.8, 2.2);
  const ribB = ribA.clone();
  ribB.translate(0, 3.6, 0);
  const pinBar = new THREE.CylinderGeometry(1.4, 1.4, w, 12);
  pinBar.rotateZ(Math.PI / 2);
  pinBar.translate(0, 3.2, -0.6);
  return mergeNormalized([plate, ribA, ribB, pinBar]);
}

export function createRubberBeltGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const r = Math.max(4, (def.geometrySpec?.outerRadiusMm ?? 12.5) - insetMm * 0.5);
  const g = new THREE.TorusGeometry(r, Math.max(0.6, 1.2 - insetMm * 0.3), 10, 28);
  return g;
}

export function createPortalHousingGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const variant = def.geometrySpec?.variant ?? 'portal';
  if (variant === 'hub_3pin' || variant === 'hub_6pin' || variant === 'planetary') {
    const r = Math.max(4.0, (variant === 'hub_3pin' ? 11.5 : 15.5) - insetMm);
    const depth = Math.max(4.0, 9.6 - insetMm * 2);
    const shape = new THREE.Shape();
    shape.absarc(0, 0, r, 0, Math.PI * 2, false);
    const flange = createExtrudedWithCounterbores(shape, [], [[0, 0]], depth, {
      insetMm,
      curveSegments: insetMm > 0 ? 12 : 24,
    });
    const parts: THREE.BufferGeometry[] = [flange];
    if (insetMm === 0) {
      for (const c of def.connectors) {
        if (c.type === 'PIN') {
          const pin = new THREE.CylinderGeometry(2.3, 2.3, 8.0, 14);
          pin.rotateX(Math.PI / 2);
          pin.translate(c.localPosition[0], c.localPosition[1], depth / 2 + 2.5);
          parts.push(pin);
        }
      }
    }
    return mergeNormalized(parts);
  }
  // Authentic LEGO 92908 portal axle housing: open frame with twin offset axle bores & mounting ears
  const w = 22 - insetMm * 2;
  const h = 26 - insetMm * 2;
  const d = 14 - insetMm * 2;
  if (insetMm > 0) return new THREE.BoxGeometry(w, h, d);
  const shape = createRoundedRectShape(w, h, 3.0);
  const axleCenters: [number, number][] = [
    [0, STUD_PITCH],
    [0, -STUD_PITCH],
  ];
  const pinCenters: [number, number][] = [
    [-STUD_PITCH, STUD_PITCH],
    [STUD_PITCH, STUD_PITCH],
  ];
  return createExtrudedWithCounterbores(shape, pinCenters, axleCenters, d, {
    insetMm: 0,
    curveSegments: 18,
  });
}

export function createSteeringArmGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  if (def.geometrySpec?.variant === '3ball_15460') {
    // Authentic LEGO 15460: center cross-axle hub + 3 radial towball studs
    const shape = new THREE.Shape();
    shape.absarc(0, 0, Math.max(2.4, 4.2 - insetMm), 0, Math.PI * 2, false);
    const hub = createExtrudedWithCounterbores(shape, [], [[0, 0]], Math.max(2.0, 7.2 - insetMm * 2), {
      insetMm,
      curveSegments: insetMm > 0 ? 10 : 20,
    });
    const armH = new THREE.BoxGeometry(2 * STUD_PITCH - 2, 4.2 - insetMm * 0.5, 4.2 - insetMm * 0.5);
    const armV = new THREE.BoxGeometry(4.2 - insetMm * 0.5, STUD_PITCH, 4.2 - insetMm * 0.5);
    armV.translate(0, STUD_PITCH / 2, 0);
    const parts: THREE.BufferGeometry[] = [hub, armH, armV];
    for (const c of def.connectors) {
      if (c.type === 'PIN') {
        const ball = new THREE.SphereGeometry(Math.max(1.8, 3.05 - insetMm), 14, 12);
        ball.translate(c.localPosition[0], c.localPosition[1], c.localPosition[2]);
        parts.push(ball);
      }
    }
    return mergeNormalized(parts);
  }
  const len = def.lengthStuds * STUD_PITCH - 0.4 - insetMm * 2;
  const shape = createStadiumShape(len / 2 - 3.5, Math.max(1.5, 3.4 - insetMm));
  if (insetMm === 0) punchPinHoles(shape, def, insetMm);
  const depth = Math.max(2, 5.2 - insetMm * 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.16,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 12,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

export function createSteeringWheelGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const r = Math.max(6, (def.geometrySpec?.outerDiameterMm ?? 24) / 2 - insetMm);
  if (insetMm > 0) {
    const c = new THREE.CylinderGeometry(r, r, 5, 14);
    c.rotateX(Math.PI / 2);
    return c;
  }
  const rim = new THREE.TorusGeometry(r - 1.6, 1.6, 10, 24);
  const hubShape = new THREE.Shape();
  hubShape.absarc(0, 0, 4.2, 0, Math.PI * 2, false);
  const hub = createExtrudedWithCounterbores(hubShape, [], [[0, 0]], 5.0, {
    insetMm: 0,
    curveSegments: 18,
  });
  const parts: THREE.BufferGeometry[] = [rim, hub];
  for (let i = 0; i < 3; i++) {
    const ang = (i * Math.PI * 2) / 3 - Math.PI / 2;
    const spoke = new THREE.BoxGeometry(r - 3, 2.2, 2.2);
    spoke.rotateZ(ang);
    spoke.translate(Math.cos(ang) * (r * 0.48), Math.sin(ang) * (r * 0.48), 0);
    parts.push(spoke);
  }
  return mergeNormalized(parts);
}

export function createBallTurntableGeometry(insetMm: number): THREE.BufferGeometry {
  const base = new THREE.BoxGeometry(23.5 - insetMm * 2, 11.5 - insetMm * 2, 7.6 - insetMm * 2);
  const ball = new THREE.SphereGeometry(5.5 - insetMm, 14, 12);
  ball.translate(0, 0, 5.5);
  return mergeNormalized([base, ball]);
}

export function createEngineExtraGeometry(
  kind: string,
  insetMm: number,
): THREE.BufferGeometry {
  if (kind === 'engine_fan') {
    const hubShape = new THREE.Shape();
    hubShape.absarc(0, 0, Math.max(2.6, 4.8 - insetMm), 0, Math.PI * 2, false);
    const hub = createExtrudedWithCounterbores(hubShape, [], [[0, 0]], Math.max(2.4, 7.6 - insetMm * 2), {
      insetMm,
      curveSegments: insetMm > 0 ? 10 : 18,
    });
    const parts: THREE.BufferGeometry[] = [hub];
    for (let i = 0; i < 3; i++) {
      const ang = (i * Math.PI * 2) / 3;
      const bladeShape = new THREE.Shape();
      bladeShape.moveTo(3.8, -2.0);
      bladeShape.lineTo(17.5 - insetMm, -3.8);
      bladeShape.absarc(17.5 - insetMm, 0, 3.8, -Math.PI / 2, Math.PI / 2, false);
      bladeShape.lineTo(3.8, 2.0);
      bladeShape.closePath();
      const blade = new THREE.ExtrudeGeometry(bladeShape, { depth: 1.8, bevelEnabled: false, curveSegments: 8 });
      blade.translate(0, 0, -0.9);
      blade.rotateX(0.32);
      blade.rotateZ(ang);
      parts.push(blade);
    }
    return mergeNormalized(parts);
  }
  if (kind === 'engine_camshaft') {
    const shaftShape = new THREE.Shape();
    shaftShape.absarc(0, 0, Math.max(2.4, 3.8 - insetMm), 0, Math.PI * 2, false);
    const shaft = createExtrudedWithCounterbores(shaftShape, [], [[0, 0]], Math.max(4.0, 15.6 - insetMm * 2), {
      insetMm,
      curveSegments: insetMm > 0 ? 10 : 18,
    });
    const lobe = new THREE.BoxGeometry(6.5 - insetMm, 11 - insetMm, 5 - insetMm);
    lobe.translate(0, 2.5, 0);
    return mergeNormalized([shaft, lobe]);
  }
  // engine_head
  return new THREE.BoxGeometry(15.6 - insetMm * 2, 7.6 - insetMm * 2, 15.6 - insetMm * 2);
}

export function createRotorBladeGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  // Tapered helicopter rotor blade with rounded root & punched pin holes matching def.connectors
  const shape = new THREE.Shape();
  shape.moveTo(-56, -4.6 + insetMm);
  shape.lineTo(58 - insetMm, -6.2 + insetMm);
  shape.absarc(58 - insetMm, 0, Math.max(2.2, 6.2 - insetMm), -Math.PI / 2, Math.PI / 2, false);
  shape.lineTo(-56, 4.6 - insetMm);
  shape.absarc(-56, 0, Math.max(2.2, 4.6 - insetMm), Math.PI / 2, (3 * Math.PI) / 2, false);
  shape.closePath();
  const pinCenters: [number, number][] =
    insetMm === 0
      ? def.connectors
          .filter((c) => c.type === 'PIN_HOLE')
          .map((c) => [c.localPosition[0], c.localPosition[1]])
      : [];
  return createExtrudedWithCounterbores(shape, pinCenters, [], Math.max(1.6, 3.2 - insetMm), {
    insetMm,
    curveSegments: insetMm > 0 ? 8 : 16,
  });
}

export function createCrankArmGeometry(insetMm: number): THREE.BufferGeometry {
  const shape = createStadiumShape(STUD_PITCH / 2, Math.max(1.8, 3.8 - insetMm));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(2, 7.6 - insetMm * 2),
    bevelEnabled: insetMm === 0,
    bevelThickness: 0.18,
    bevelSize: 0.12,
    bevelSegments: 1,
    curveSegments: 12,
  });
  g.translate(0, 0, -(7.6 - insetMm * 2) / 2);
  return g;
}

// ---------- Pneumatics, Electronics & Construction ----------

export function createElectronicsExtraGeometry(
  def: PartDefinition,
  kind: string,
  insetMm: number,
): THREE.BufferGeometry {
  switch (kind) {
    case 'actuator_bracket': {
      // Authentic LEGO 61904 U-shaped linear actuator trunnion holder
      if (insetMm > 0) {
        return new THREE.BoxGeometry(24 - insetMm * 2, 16 - insetMm * 2, 14 - insetMm * 2);
      }
      const uShape = createRoundedRectShape(23.6, 8.0, 2.4);
      const backHole = new THREE.Path();
      backHole.absarc(0, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
      uShape.holes.push(backHole);
      const base = new THREE.ExtrudeGeometry(uShape, {
        depth: 10.6,
        bevelEnabled: true,
        bevelThickness: 0.2,
        bevelSize: 0.14,
        bevelSegments: 2,
        curveSegments: 18,
      });
      base.translate(0, -STUD_PITCH, -5.3);

      const armShape = createRoundedRectShape(7.6, 15.6, 3.6);
      const pivHole = new THREE.Path();
      pivHole.absarc(0, 4.0, HOLE_RADIUS, 0, Math.PI * 2, true);
      armShape.holes.push(pivHole);
      const armL = new THREE.ExtrudeGeometry(armShape, {
        depth: 7.4,
        bevelEnabled: true,
        bevelThickness: 0.18,
        bevelSize: 0.12,
        bevelSegments: 2,
        curveSegments: 20,
      });
      armL.translate(-STUD_PITCH, -4.0, -3.7);
      const armR = armL.clone();
      armR.translate(2 * STUD_PITCH, 0, 0);

      // Curved saddle cradling the actuator cylinder
      const saddle = new THREE.CylinderGeometry(6.8, 6.8, 7.6, 20, 1, false, Math.PI, Math.PI);
      saddle.rotateZ(Math.PI / 2);
      saddle.rotateX(Math.PI);
      saddle.translate(0, -5.5, 0);
      return mergeNormalized([base, armL, armR, saddle]);
    }
    case 'pneumatic_tee': {
      const main = new THREE.CylinderGeometry(2.5 - insetMm * 0.4, 2.5 - insetMm * 0.4, 14 - insetMm, 12);
      main.rotateZ(Math.PI / 2);
      if (def.geometrySpec?.variant === 'straight') {
        main.rotateY(Math.PI / 2);
        return main;
      }
      const branch = new THREE.CylinderGeometry(2.5 - insetMm * 0.4, 2.5 - insetMm * 0.4, 8 - insetMm, 12);
      branch.translate(0, 4, 0);
      return mergeNormalized([main, branch]);
    }
    case 'pneumatic_tank': {
      const cyl = new THREE.CylinderGeometry(11.5 - insetMm, 11.5 - insetMm, 44 - insetMm * 2, 18);
      cyl.rotateZ(Math.PI / 2);
      return cyl;
    }
    case 'pneumatic_hose':
    case 'ribbed_hose': {
      const len = Math.max(16, (def.lengthStuds || 8) * STUD_PITCH - insetMm * 2);
      const r = kind === 'pneumatic_hose' ? 2.0 : 3.2;
      const g = new THREE.CylinderGeometry(Math.max(1.0, r - insetMm * 0.4), Math.max(1.0, r - insetMm * 0.4), len, 12);
      if (kind === 'ribbed_hose') {
        g.rotateX(Math.PI / 2);
      } else {
        g.rotateZ(Math.PI / 2);
      }
      return g;
    }
    case 'technic_hub': {
      const large = def.geometrySpec?.variant === 'large_6port';
      const w = (large ? 87 : 71) - insetMm * 2;
      const h = (large ? 55 : 39) - insetMm * 2;
      const d = 31 - insetMm * 2;
      if (insetMm > 0) return new THREE.BoxGeometry(w, h, d);
      const body = new THREE.ExtrudeGeometry(createRoundedRectShape(w, h, 3.6), {
        depth: d - 0.8,
        bevelEnabled: true,
        bevelThickness: 0.4,
        bevelSize: 0.3,
        bevelSegments: 2,
        curveSegments: 12,
      });
      body.translate(0, 0, -(d - 0.8) / 2);
      const cap = new THREE.BoxGeometry(w * 0.65, h * 0.72, 2.0);
      cap.translate(0, 0, d / 2 + 0.6);
      const parts: THREE.BufferGeometry[] = [body, cap];
      for (const c of def.connectors) {
        if (c.type === 'PIN_HOLE') {
          parts.push(createHoleBoss(c.localPosition[0], c.localPosition[1], d + 0.4, HOLE_RADIUS, 3.35));
        }
      }
      return mergeNormalized(parts);
    }
    case 'pu_motor': {
      const variant = def.geometrySpec?.variant ?? 'pu_l';
      const isAngular = variant.startsWith('angular_');
      const w =
        variant === 'angular_s'
          ? 38
          : variant === 'angular_m' || variant === 'pu_m'
            ? 46
            : 54;
      const h = variant === 'pu_xl' ? 38 : 23.5;
      const d = variant === 'pu_xl' ? 38 : 23.5;
      if (insetMm > 0) {
        return new THREE.BoxGeometry(w - insetMm * 2 - 4, h - insetMm * 2, d - insetMm * 2);
      }

      const makeRoundedMotorShell = (bw: number, bh: number, bd: number, corner: number, cx: number) => {
        const s = createRoundedRectShape(bh, bd, corner);
        const g = new THREE.ExtrudeGeometry(s, {
          depth: bw - 0.4,
          bevelEnabled: true,
          bevelThickness: 0.22,
          bevelSize: 0.16,
          bevelSegments: 1,
          curveSegments: 12,
        });
        g.translate(0, 0, -(bw - 0.4) / 2);
        g.rotateY(Math.PI / 2);
        g.translate(cx, 0, 0);
        return g;
      };

      const makeAxleCollar = (outerR: number, depth: number) => {
        const s = new THREE.Shape();
        s.absarc(0, 0, outerR, 0, Math.PI * 2, false);
        s.holes.push(createCrossAxlePath(0));
        const g = new THREE.ExtrudeGeometry(s, {
          depth: depth - 0.24,
          bevelEnabled: true,
          bevelThickness: 0.12,
          bevelSize: 0.1,
          bevelSegments: 1,
          curveSegments: 20,
        });
        g.translate(0, 0, -(depth - 0.24) / 2);
        return g;
      };

      const parts: THREE.BufferGeometry[] = [];
      if (isAngular) {
        const outConn = def.connectors.find((c) => c.id === 'output_axle');
        const ox = outConn?.localPosition[0] ?? w * 0.25;
        // Authentic SPIKE/PU Angular motor: rounded rear casing + stepped side-mounted rotating encoder disc
        const body = makeRoundedMotorShell(w, h, d, 3.2, 0);
        const rearCap = makeRoundedMotorShell(10, h - 1.5, d - 1.5, 2.2, -w / 2 + 5);
        const sideBand = new THREE.BoxGeometry(w * 0.52, h + 0.6, d * 0.68);
        sideBand.translate(-w * 0.08, 0, 0);
        parts.push(body, rearCap, sideBand);

        const discFront = makeAxleCollar(9.2, 3.6);
        discFront.translate(ox, 0, d / 2 + 1.1);
        const discBack = makeAxleCollar(9.2, 3.6);
        discBack.translate(ox, 0, -d / 2 - 1.1);
        const tick = new THREE.BoxGeometry(1.5, 4.2, 0.9);
        tick.translate(ox, 5.8, d / 2 + 2.8);
        parts.push(discFront, discBack, tick);
      } else {
        // Authentic Control+ / PU M, L, XL motor: stepped rounded shell + side mounting ribs + punched axle socket
        const mainBody = makeRoundedMotorShell(w - 10, h, d, variant === 'pu_xl' ? 5.0 : 3.0, -5);
        const frontHead = makeRoundedMotorShell(12, h - 0.2, d - 0.2, 1.8, w / 2 - 6);
        const rearStep = makeRoundedMotorShell(10, h - 3.6, d - 3.6, 2.0, -w / 2 + 4);
        const cablePort = new THREE.BoxGeometry(6, 7.0, 9.5);
        cablePort.translate(-w / 2 + 2, h * 0.34, 0);
        parts.push(mainBody, frontHead, rearStep, cablePort);

        const collar = makeAxleCollar(variant === 'pu_xl' ? 8.6 : 7.6, 4.8);
        collar.rotateY(Math.PI / 2);
        collar.translate(w / 2 + 1.2, 0, 0);
        parts.push(collar);
      }
      for (const c of def.connectors) {
        if (c.type === 'PIN_HOLE') {
          parts.push(createHoleBoss(c.localPosition[0], c.localPosition[1], d + 0.3, HOLE_RADIUS, 3.35));
        }
      }
      return mergeNormalized(parts);
    }
    case 'ev3_motor': {
      const isMedium = def.geometrySpec?.variant === 'medium';
      const w = isMedium ? 54 : 68;
      const h = isMedium ? 24 : 30;
      const d = isMedium ? 24 : 38;
      if (insetMm > 0) {
        return new THREE.BoxGeometry(w - insetMm * 2 - 4, h - insetMm * 2, d - insetMm * 2);
      }

      const makeAxleCollar = (outerR: number, depth: number) => {
        const s = new THREE.Shape();
        s.absarc(0, 0, outerR, 0, Math.PI * 2, false);
        s.holes.push(createCrossAxlePath(0));
        const g = new THREE.ExtrudeGeometry(s, {
          depth: depth - 0.24,
          bevelEnabled: true,
          bevelThickness: 0.12,
          bevelSize: 0.1,
          bevelSegments: 1,
          curveSegments: 20,
        });
        g.translate(0, 0, -(depth - 0.24) / 2);
        return g;
      };

      const parts: THREE.BufferGeometry[] = [];
      if (isMedium) {
        // Authentic EV3 Medium Motor: low-profile rounded rear casing + hooded front output turret
        const rearBody = new THREE.BoxGeometry(36, 22, 22);
        rearBody.translate(-8, 0, 0);
        const midBezel = new THREE.BoxGeometry(14, 24, 24);
        midBezel.translate(15, 0, 0);
        const collar = makeAxleCollar(10.2, 5.2);
        collar.rotateY(Math.PI / 2);
        collar.translate(w / 2 + 1.0, 0, 0);
        parts.push(rearBody, midBezel, collar);
      } else {
        // Ultra-detailed authentic LEGO EV3 Large Motor (45502 / 95658)
        const partsWhite: THREE.BufferGeometry[] = [];
        // Rounded beveled rear upper motor housing (white cowling)
        const upperShellShape = createRoundedRectShape(26.5, 21.5, 4.2);
        const upperShell = new THREE.ExtrudeGeometry(upperShellShape, {
          depth: 41.0,
          bevelEnabled: true,
          bevelThickness: 0.8,
          bevelSize: 0.5,
          bevelSegments: 2,
          curveSegments: 18,
        });
        upperShell.rotateY(Math.PI / 2);
        upperShell.translate(-32.5, 3.8, 0);
        partsWhite.push(upperShell);

        // Top stepped cooling/grip ribs
        for (let i = 0; i < 3; i++) {
          const rib = new THREE.BoxGeometry(26.0, 1.4, 2.0);
          rib.translate(-12.5, 14.3, -6.0 + i * 6.0);
          partsWhite.push(rib);
        }

        // Sloped side cheeks transitioning rear motor shell into cylindrical gearhead turret
        const neckShape = new THREE.Shape();
        neckShape.moveTo(0, -10.5);
        neckShape.lineTo(14.5, -13.5);
        neckShape.lineTo(14.5, 13.5);
        neckShape.lineTo(0, 14.5);
        neckShape.closePath();
        const neck = new THREE.ExtrudeGeometry(neckShape, {
          depth: 29.0,
          bevelEnabled: true,
          bevelThickness: 0.5,
          bevelSize: 0.35,
          bevelSegments: 2,
          curveSegments: 12,
        });
        neck.translate(5.5, 0, -14.5);
        partsWhite.push(neck);

        // Tall rounded cylindrical front gearhead turret framing the red rotating hub
        const turretOuter = makeAxleCollar(14.8, 39.2);
        turretOuter.translate(2.5 * STUD_PITCH, 0, 0);
        partsWhite.push(turretOuter);

        // Upper rounded protective brow over the rotary pod
        const brow = new THREE.CylinderGeometry(15.2, 15.2, 24.0, 28, 1, false, -Math.PI * 0.15, Math.PI * 1.3);
        brow.rotateX(Math.PI / 2);
        brow.rotateZ(Math.PI * 0.5);
        brow.translate(2.5 * STUD_PITCH, 0.2, 0);
        partsWhite.push(brow);

        // Twin rear mounting flange ears (with punched Z pin holes)
        const rearEarShape = createRoundedRectShape(11.0, 24.0, 3.6);
        for (const hy of [-STUD_PITCH, STUD_PITCH]) {
          const h = new THREE.Path();
          h.absarc(-1.0, hy, HOLE_RADIUS, 0, Math.PI * 2, true);
          rearEarShape.holes.push(h);
        }
        const rearFlange = new THREE.ExtrudeGeometry(rearEarShape, {
          depth: 7.4,
          bevelEnabled: true,
          bevelThickness: 0.2,
          bevelSize: 0.15,
          bevelSegments: 2,
          curveSegments: 16,
        });
        rearFlange.translate(-4 * STUD_PITCH + 1.0, 0, -3.7);
        partsWhite.push(rearFlange);

        // Front dual-hole lower mounting foot (authentic EV3 2x3 foot along Y at x = +16, y = -16)
        const footShape = createRoundedRectShape(8.0, 24.0, 3.2);
        for (const fz of [-STUD_PITCH, STUD_PITCH]) {
          const fh = new THREE.Path();
          fh.absarc(0, fz, HOLE_RADIUS, 0, Math.PI * 2, true);
          footShape.holes.push(fh);
        }
        const frontFoot = new THREE.ExtrudeGeometry(footShape, {
          depth: 7.6,
          bevelEnabled: true,
          bevelThickness: 0.2,
          bevelSize: 0.14,
          bevelSegments: 2,
          curveSegments: 18,
        });
        frontFoot.rotateX(Math.PI / 2);
        frontFoot.translate(2 * STUD_PITCH, -2 * STUD_PITCH + 3.8, 0);
        partsWhite.push(frontFoot);

        // Recessed side mounting bosses matching mount_0 / mount_1
        for (const c of def.connectors) {
          if (c.id === 'mount_0' || c.id === 'mount_1') {
            partsWhite.push(createHoleBoss(c.localPosition[0], c.localPosition[1], 27.6, HOLE_RADIUS, 3.35));
          }
        }
        return mergeNormalized(partsWhite);
      }
      for (const c of def.connectors) {
        if (c.type === 'PIN_HOLE') {
          parts.push(createHoleBoss(c.localPosition[0], c.localPosition[1], d + 0.2, HOLE_RADIUS, 3.3));
        }
      }
      return mergeNormalized(parts);
    }
    case 'rc_buggy_motor': {
      if (insetMm > 0) {
        const mainBox = new THREE.BoxGeometry(38 - insetMm * 2, 24 - insetMm * 2, 32 - insetMm * 2);
        mainBox.translate(10, 0, -6);
        return mainBox;
      }
      const makeAxleCollar = (outerR: number, depth: number) => {
        const s = new THREE.Shape();
        s.absarc(0, 0, outerR, 0, Math.PI * 2, false);
        s.holes.push(createCrossAxlePath(0));
        const g = new THREE.ExtrudeGeometry(s, {
          depth: depth - 0.2,
          bevelEnabled: true,
          bevelThickness: 0.1,
          bevelSize: 0.08,
          bevelSegments: 1,
          curveSegments: 18,
        });
        g.translate(0, 0, -(depth - 0.2) / 2);
        return g;
      };
      const mainBox = new THREE.BoxGeometry(32, 23, 28);
      mainBox.translate(6, 0, -8);
      const motorCan = new THREE.CylinderGeometry(12.5, 12.5, 36, 22);
      motorCan.rotateZ(Math.PI / 2);
      motorCan.translate(-12, 0, -4);
      const endBell = new THREE.CylinderGeometry(11.0, 12.5, 5, 22);
      endBell.rotateZ(Math.PI / 2);
      endBell.translate(-31.5, 0, -4);
      const gearTower = new THREE.BoxGeometry(16, 22, 26);
      gearTower.translate(15, 0, -8);
      const outA = makeAxleCollar(6.8, 4.6);
      outA.rotateY(Math.PI / 2);
      outA.translate(2.5 * STUD_PITCH + 2.8, 0, 0);
      const outB = outA.clone();
      outB.translate(0, 0, -2 * STUD_PITCH);
      return mergeNormalized([mainBox, motorCan, endBell, gearTower, outA, outB]);
    }
    case 'ir_receiver': {
      const base = new THREE.BoxGeometry(31 - insetMm * 2, 22 - insetMm * 2, 15.5 - insetMm * 2);
      if (insetMm > 0) return base;
      const dome = new THREE.CylinderGeometry(6.2, 7.2, 8, 16);
      dome.translate(0, 13, 0);
      return mergeNormalized([base, dome]);
    }
    case 'led_light':
    case 'extension_cable': {
      const a = new THREE.BoxGeometry(10 - insetMm, 8 - insetMm, 8 - insetMm);
      a.translate(-12, 0, 0);
      const b = a.clone();
      b.translate(24, 0, 0);
      const wire = new THREE.CylinderGeometry(1.2, 1.2, 24, 8);
      wire.rotateZ(Math.PI / 2);
      return mergeNormalized([a, wire, b]);
    }
    case 'color_sensor': {
      return new THREE.BoxGeometry(31 - insetMm * 2, 23 - insetMm * 2, 15.5 - insetMm * 2);
    }
    case 'mindstorms_ev3_brick': {
      const w = 72 - insetMm * 2;
      const h = 104 - insetMm * 2;
      const d = 40 - insetMm * 2;
      if (insetMm > 0) return new THREE.BoxGeometry(w, h, d);
      const bodyShape = createRoundedRectShape(w, h, 4.5);
      const body = new THREE.ExtrudeGeometry(bodyShape, {
        depth: d - 1.0,
        bevelEnabled: true,
        bevelThickness: 0.5,
        bevelSize: 0.4,
        bevelSegments: 2,
        curveSegments: 12,
      });
      body.translate(0, 0, -(d - 1.0) / 2);
      const bezel = new THREE.BoxGeometry(w * 0.84, h * 0.88, 3.0);
      bezel.translate(0, 2, d / 2 - 0.6);
      const parts: THREE.BufferGeometry[] = [body, bezel];
      for (const c of def.connectors) {
        if (c.type !== 'PIN_HOLE') continue;
        const boss = createHoleBoss(0, 0, 5.5, HOLE_RADIUS, 3.3);
        if (Math.abs(c.localDirection[0]) > 0.7) boss.rotateY(Math.PI / 2);
        boss.translate(...c.localPosition);
        parts.push(boss);
      }
      return mergeNormalized(parts);
    }
    case 'mindstorms_nxt_brick': {
      const w = 68 - insetMm * 2;
      const h = 100 - insetMm * 2;
      const d = 38 - insetMm * 2;
      if (insetMm > 0) return new THREE.BoxGeometry(w, h, d);
      const body = new THREE.ExtrudeGeometry(createRoundedRectShape(w, h, 5.0), {
        depth: d - 1.0,
        bevelEnabled: true,
        bevelThickness: 0.5,
        bevelSize: 0.4,
        bevelSegments: 2,
        curveSegments: 12,
      });
      body.translate(0, 0, -(d - 1.0) / 2);
      const topRidge = new THREE.BoxGeometry(w * 0.78, h * 0.25, 4.0);
      topRidge.translate(0, h * 0.34, d / 2 - 0.5);
      const parts: THREE.BufferGeometry[] = [body, topRidge];
      for (const c of def.connectors) {
        if (c.type !== 'PIN_HOLE') continue;
        const boss = createHoleBoss(0, 0, 5.5, HOLE_RADIUS, 3.3);
        if (Math.abs(c.localDirection[0]) > 0.7) boss.rotateY(Math.PI / 2);
        boss.translate(...c.localPosition);
        parts.push(boss);
      }
      return mergeNormalized(parts);
    }
    case 'motor_nxt_servo': {
      // Photo-accurate LEGO Mindstorms NXT Interactive Servo Motor (53787 / 9842):
      // - Large rear circular drum centered at (-20, -8, 0) with raised flat disc caps & subtle LEGO square emblem frame
      // - Rear white upper hood above RJ12 socket
      // - Top-rear 3-hole mounting flange bar at x in [-28, -12], y = +8 (mount_top_0/1/2)
      // - Slender forward neck extending to x = +20, y = 0 with white center collar splitting the orange hub halves
      // - Under-neck 3-hole mounting flange bar at x in [-4, +12], y = -16 (mount_bot_0/1/2)
      if (insetMm > 0) {
        const b = new THREE.BoxGeometry(68 - insetMm * 2, 34 - insetMm * 2, 32 - insetMm * 2);
        b.translate(-8, -3, 0);
        return b;
      }
      const parts: THREE.BufferGeometry[] = [];

      // Large rear circular drum housing centered at (-20, -8, 0)
      const drum = new THREE.CylinderGeometry(18.2, 18.2, 28.8, 36);
      drum.rotateX(Math.PI / 2);
      drum.translate(-20, -8, 0);
      parts.push(drum);

      // Raised flat circular side disc caps on drum (z = +-15.8) with subtle square LEGO recess border
      for (const sgn of [-1, 1]) {
        const cap = new THREE.CylinderGeometry(15.6, 16.0, 3.0, 36);
        cap.rotateX(Math.PI / 2);
        cap.translate(-20, -8, sgn * 15.2);
        parts.push(cap);
        const emb = new THREE.BoxGeometry(11.6, 11.6, 0.7);
        emb.translate(-20, -8, sgn * 16.8);
        parts.push(emb);
      }

      // Rear white upper hood above RJ12 cable port & stepped rear mounting lug
      const rearHood = new THREE.ExtrudeGeometry(createRoundedRectShape(16.0, 14.0, 2.2), {
        depth: 20.0,
        bevelEnabled: false,
        curveSegments: 14,
      });
      rearHood.translate(-39, -3, -10.0);
      parts.push(rearHood);

      // Top-rear 3-hole mounting flange bar at (-28, -20, -12), y = +8 (mount_top_0/1/2)
      const topRailShape = createStadiumShape(STUD_PITCH, 3.9);
      for (const hx of [-STUD_PITCH, 0, STUD_PITCH]) {
        const h = new THREE.Path();
        h.absarc(hx, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
        topRailShape.holes.push(h);
      }
      const topRail = new THREE.ExtrudeGeometry(topRailShape, {
        depth: 8.2,
        bevelEnabled: false,
        curveSegments: 24,
      });
      topRail.translate(-2.5 * STUD_PITCH, STUD_PITCH, -4.1);
      parts.push(topRail);

      // Tapered curved shoulder blending rear drum cleanly into slender forward neck
      const shoulderShape = new THREE.Shape();
      shoulderShape.moveTo(-22, 6);
      shoulderShape.lineTo(-4, 11.5);
      shoulderShape.lineTo(14, 11.5);
      shoulderShape.absarc(20, 0, 12.2, Math.PI / 2.2, -Math.PI / 2.2, true);
      shoulderShape.lineTo(-4, -10.8);
      shoulderShape.lineTo(-22, -14);
      shoulderShape.closePath();
      const neckBody = new THREE.ExtrudeGeometry(shoulderShape, {
        depth: 23.6,
        bevelEnabled: false,
        curveSegments: 28,
      });
      neckBody.translate(0, 0, -11.8);
      parts.push(neckBody);

      // White center separator ring between the dual-sided orange output hub halves (exact match to photo!)
      const centerBand = new THREE.CylinderGeometry(12.1, 12.1, 10.8, 36);
      centerBand.rotateX(Math.PI / 2);
      centerBand.translate(2.5 * STUD_PITCH, 0, 0);
      parts.push(centerBand);

      // Under-neck 3-hole mounting flange bar at (-4, +4, +12), y = -16 (mount_bot_0/1/2)
      const botRailShape = createStadiumShape(STUD_PITCH, 3.9);
      for (const hx of [-STUD_PITCH, 0, STUD_PITCH]) {
        const h = new THREE.Path();
        h.absarc(hx, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
        botRailShape.holes.push(h);
      }
      const botRail = new THREE.ExtrudeGeometry(botRailShape, {
        depth: 8.2,
        bevelEnabled: false,
        curveSegments: 24,
      });
      botRail.translate(0.5 * STUD_PITCH, -2 * STUD_PITCH, -4.1);
      parts.push(botRail);

      // Tapered gusset cheeks connecting under-neck rail smoothly up into the neck
      const botGusset = new THREE.BoxGeometry(20.0, 4.6, 8.2);
      botGusset.translate(0.5 * STUD_PITCH, -12.6, 0);
      parts.push(botGusset);

      return mergeNormalized(parts);
    }
    case 'mindstorms_51515_hub': {
      const w = 56 - insetMm * 2;
      const h = 88 - insetMm * 2;
      const d = 24 - insetMm * 2;
      if (insetMm > 0) return new THREE.BoxGeometry(w, h, d);
      const body = new THREE.ExtrudeGeometry(createRoundedRectShape(w, h, 4.0), {
        depth: d - 0.8,
        bevelEnabled: true,
        bevelThickness: 0.4,
        bevelSize: 0.3,
        bevelSegments: 2,
        curveSegments: 12,
      });
      body.translate(0, 0, -(d - 0.8) / 2);
      const parts: THREE.BufferGeometry[] = [body];
      for (const c of def.connectors) {
        if (c.type !== 'PIN_HOLE') continue;
        const boss = createHoleBoss(0, 0, 4.0, HOLE_RADIUS, 3.25);
        if (Math.abs(c.localDirection[0]) > 0.7) boss.rotateY(Math.PI / 2);
        else if (Math.abs(c.localDirection[1]) > 0.7) boss.rotateX(Math.PI / 2);
        boss.translate(...c.localPosition);
        parts.push(boss);
      }
      return mergeNormalized(parts);
    }
    case 'ev3_color_sensor': {
      const w = 23.6 - insetMm * 2;
      const h = 23.6 - insetMm * 2;
      const d = 31.6 - insetMm * 2;
      const body = new THREE.BoxGeometry(w, h, d);
      if (insetMm > 0) return body;
      const snout = new THREE.CylinderGeometry(7.2, 8.2, 8, 18);
      snout.rotateX(Math.PI / 2);
      snout.translate(0, 0, d / 2 + 2.0);
      return mergeNormalized([body, snout]);
    }
    case 'ev3_ultrasonic_sensor': {
      const w = 52 - insetMm * 2;
      const h = 26 - insetMm * 2;
      const d = 24 - insetMm * 2;
      const body = new THREE.BoxGeometry(w, h, d);
      if (insetMm > 0) return body;
      const eyeL = new THREE.CylinderGeometry(10.5, 10.5, 12, 20);
      eyeL.rotateX(Math.PI / 2);
      eyeL.translate(-14, 0, d / 2 + 2);
      const eyeR = eyeL.clone();
      eyeR.translate(28, 0, 0);
      return mergeNormalized([body, eyeL, eyeR]);
    }
    case 'ev3_touch_sensor': {
      const w = 24 - insetMm * 2;
      const h = 24 - insetMm * 2;
      const d = 32 - insetMm * 2;
      const body = new THREE.BoxGeometry(w, h, d);
      if (insetMm > 0) return body;
      const housing = new THREE.BoxGeometry(16, 16, 10);
      housing.translate(0, 0, d / 2 + 2);
      return mergeNormalized([body, housing]);
    }
    case 'ev3_gyro_sensor': {
      const w = 24 - insetMm * 2;
      const h = 24 - insetMm * 2;
      const d = 24 - insetMm * 2;
      return new THREE.BoxGeometry(w, h, d);
    }
    default:
      return new THREE.BoxGeometry(16, 16, 16);
  }
}

export function createSpecialPartGeometry(
  def: PartDefinition,
  kind: string,
  insetMm: number,
): THREE.BufferGeometry {
  switch (kind) {
    case 'bucket': {
      const w = (def.geometrySpec?.widthStuds ?? 7) * STUD_PITCH - insetMm * 2;
      const h = (def.geometrySpec?.heightStuds ?? 4) * STUD_PITCH - insetMm * 2;
      const back = new THREE.BoxGeometry(w, h, 3.6);
      back.translate(0, 0, -h * 0.35);
      const floor = new THREE.BoxGeometry(w, 3.6, h * 0.92);
      floor.translate(0, -h * 0.45, 0.4);
      const sideL = new THREE.BoxGeometry(3.2, h * 0.9, h * 0.9);
      sideL.translate(-w / 2 + 1.6, -h * 0.05, 0);
      const sideR = sideL.clone();
      sideR.translate(w - 3.2, 0, 0);
      const parts: THREE.BufferGeometry[] = [back, floor, sideL, sideR];
      if (insetMm === 0) {
        const toothCount = Math.max(3, Math.round(w / 10));
        for (let i = 0; i < toothCount; i++) {
          const tx = -w / 2 + 5 + ((w - 10) * i) / Math.max(1, toothCount - 1);
          const tooth = new THREE.BoxGeometry(3.0, 2.4, 5.2);
          tooth.translate(tx, -h * 0.45, h * 0.56);
          parts.push(tooth);
        }
      }
      return mergeNormalized(parts);
    }
    case 'crane_hook': {
      const eyeShape = new THREE.Shape();
      eyeShape.absarc(0, 0, Math.max(2.4, 4.0 - insetMm), 0, Math.PI * 2, false);
      const eye = createExtrudedWithCounterbores(eyeShape, insetMm === 0 ? [[0, 0]] : [], [], Math.max(2.2, 7.2 - insetMm * 2), {
        insetMm,
        curveSegments: insetMm > 0 ? 8 : 16,
      });
      eye.translate(0, STUD_PITCH, 0);
      const neck = new THREE.BoxGeometry(5.2 - insetMm, 8.0, 5.2 - insetMm);
      neck.translate(0, 3.2, 0);
      const hook = new THREE.TorusGeometry(5.5 - insetMm * 0.5, 1.8 - insetMm * 0.3, 8, 16, Math.PI * 1.45);
      hook.rotateZ(Math.PI * 0.85);
      hook.translate(0, -5, 0);
      return mergeNormalized([eye, neck, hook]);
    }
    case 'winch_drum': {
      const coreShape = new THREE.Shape();
      coreShape.absarc(0, 0, Math.max(4.0, 7.5 - insetMm), 0, Math.PI * 2, false);
      const core = createExtrudedWithCounterbores(coreShape, [], [[0, 0]], Math.max(6.0, 18 - insetMm * 2), {
        insetMm,
        curveSegments: insetMm > 0 ? 10 : 18,
      });
      const flShape = new THREE.Shape();
      flShape.absarc(0, 0, Math.max(6.0, 12.0 - insetMm), 0, Math.PI * 2, false);
      const flA = createExtrudedWithCounterbores(flShape, [], [[0, 0]], 2.6, {
        insetMm,
        curveSegments: insetMm > 0 ? 10 : 20,
      });
      flA.translate(0, 0, -9.0);
      const flB = flA.clone();
      flB.translate(0, 0, 18.0);
      return mergeNormalized([core, flA, flB]);
    }
    case 'string_reel': {
      const cord = new THREE.CylinderGeometry(1.1, 1.1, 56 - insetMm * 2, 8);
      cord.rotateZ(Math.PI / 2);
      return cord;
    }
    case 'forklift_fork': {
      const mastShape = createRoundedRectShape(7.6 - insetMm, 24 - insetMm * 2, 2.2);
      const mast = createExtrudedWithCounterbores(
        mastShape,
        insetMm === 0
          ? [
              [0, STUD_PITCH],
              [0, -STUD_PITCH],
            ]
          : [],
        [],
        Math.max(2.2, 7.6 - insetMm),
        { insetMm, curveSegments: insetMm > 0 ? 8 : 16 },
      );
      mast.translate(-20, 0, 0);
      const tine = new THREE.BoxGeometry(48 - insetMm * 2, 3.6 - insetMm, 7.6 - insetMm);
      tine.translate(4, -6, 0);
      return mergeNormalized([mast, tine]);
    }
    case 'dozer_blade': {
      const w = 15 * STUD_PITCH - insetMm * 2;
      const blade = new THREE.BoxGeometry(w, 36 - insetMm * 2, 5.2 - insetMm);
      const lip = new THREE.BoxGeometry(w, 5, 12);
      lip.translate(0, -16, 4);
      const parts: THREE.BufferGeometry[] = [blade, lip];
      if (insetMm === 0) {
        const earShape = new THREE.Shape();
        earShape.absarc(0, 0, 4.0, 0, Math.PI * 2, false);
        for (const c of def.connectors) {
          if (c.type !== 'PIN_HOLE') continue;
          const e = createExtrudedWithCounterbores(earShape, [[0, 0]], [], 7.6, { insetMm: 0, curveSegments: 16 });
          e.translate(c.localPosition[0], c.localPosition[1], c.localPosition[2]);
          parts.push(e);
        }
      }
      return mergeNormalized(parts);
    }
    case 'outrigger_foot': {
      const pad = new THREE.BoxGeometry(20 - insetMm * 2, 4.5 - insetMm, 20 - insetMm * 2);
      pad.translate(0, -4, 0);
      const neck = new THREE.CylinderGeometry(4.2 - insetMm, 4.2 - insetMm, 8 - insetMm, 14);
      neck.translate(0, 2, 0);
      return mergeNormalized([pad, neck]);
    }
    case 'rubber_pad': {
      return new THREE.BoxGeometry(22 - insetMm * 2, 4.2 - insetMm, 11.5 - insetMm * 2);
    }
    case 'shooter': {
      const variant = def.geometrySpec?.variant;
      if (variant === 'gatling') {
        const drum = new THREE.CylinderGeometry(12 - insetMm, 12 - insetMm, 24 - insetMm * 2, 16);
        drum.rotateX(Math.PI / 2);
        return drum;
      }
      return new THREE.BoxGeometry(42 - insetMm * 2, 12 - insetMm * 2, 10 - insetMm * 2);
    }
    case 'weight_block': {
      return new THREE.BoxGeometry(47.6 - insetMm * 2, 19.2 - insetMm * 2, 15.6 - insetMm * 2);
    }
    case 'pullback_motor': {
      const body = new THREE.BoxGeometry(47.6 - insetMm * 2, 24 - insetMm * 2, 39.6 - insetMm * 2);
      if (insetMm > 0) return body;
      const shell = new THREE.ExtrudeGeometry(createRoundedRectShape(47.6, 24, 2.4), {
        depth: 38.8,
        bevelEnabled: true,
        bevelThickness: 0.25,
        bevelSize: 0.18,
        bevelSegments: 1,
        curveSegments: 12,
      });
      shell.translate(0, 0, -19.4);
      const collarShape = new THREE.Shape();
      collarShape.absarc(0, 0, 6.8, 0, Math.PI * 2, false);
      collarShape.holes.push(createCrossAxlePath(0));
      const collar = new THREE.ExtrudeGeometry(collarShape, {
        depth: 4.4,
        bevelEnabled: true,
        bevelThickness: 0.12,
        bevelSize: 0.1,
        bevelSegments: 1,
        curveSegments: 18,
      });
      collar.translate(0, -0.5 * STUD_PITCH, 18.2);
      const topRidge = new THREE.BoxGeometry(36, 4, 30);
      topRidge.translate(0, 12.2, -2);
      const parts: THREE.BufferGeometry[] = [shell, collar, topRidge];
      for (const c of def.connectors) {
        if (c.type === 'PIN_HOLE') {
          parts.push(createHoleBoss(c.localPosition[0], c.localPosition[1], 40.0, HOLE_RADIUS, 3.25));
        }
      }
      return mergeNormalized(parts);
    }
    case 'bumper_bar': {
      const bar = new THREE.BoxGeometry(54 - insetMm * 2, 6 - insetMm, 6 - insetMm);
      const legL = new THREE.BoxGeometry(6, 18 - insetMm, 6);
      legL.translate(-22, -6, 0);
      const legR = legL.clone();
      legR.translate(44, 0, 0);
      return mergeNormalized([bar, legL, legR]);
    }
    case 'side_mirror': {
      const arm = new THREE.BoxGeometry(8, 3, 3);
      const head = new THREE.BoxGeometry(7, 10, 4.5);
      head.translate(6, 2, 0);
      return mergeNormalized([arm, head]);
    }
    case 'exhaust_pipe': {
      const pipe = new THREE.CylinderGeometry(3.4 - insetMm * 0.5, 3.4 - insetMm * 0.5, 28 - insetMm * 2, 14);
      pipe.rotateZ(Math.PI / 2);
      return pipe;
    }
    default: {
      const w = (def.lengthStuds || 3) * STUD_PITCH - 0.5 - insetMm * 2;
      return new THREE.BoxGeometry(Math.max(4, w), 7.6 - insetMm * 2, 7.6 - insetMm * 2);
    }
  }
}

export function createRoundedRectShapeWrapper(w: number, h: number, c: number): THREE.Shape {
  return createRoundedRectShape(w, h, c);
}

// ---------- Multi-Color Accent Sub-Meshes (Motors, Rotors, Mindstorms) ----------

export interface PartAccentMesh {
  geometry: THREE.BufferGeometry;
  color: string;
  roughness?: number;
  metalness?: number;
  isRotor?: boolean;
  rotorOrigin?: [number, number, number];
  rotorAxis?: [number, number, number];
}

const accentMeshCache = new Map<string, PartAccentMesh[]>();

function makeRotorHubGeometry(
  outerR: number,
  depth: number,
  withTick = true,
): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.absarc(0, 0, outerR, 0, Math.PI * 2, false);
  s.holes.push(createCrossAxlePath(0));
  const disc = new THREE.ExtrudeGeometry(s, {
    depth: Math.max(1.2, depth - 0.2),
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.08,
    bevelSegments: 1,
    curveSegments: 20,
  });
  disc.translate(0, 0, -(depth - 0.2) / 2);
  if (!withTick) return disc;
  const tick = new THREE.BoxGeometry(1.4, outerR * 0.6, depth + 0.5);
  tick.translate(0, outerR * 0.62, 0);
  return mergeNormalized([disc, tick]);
}

function buildAccentMeshesForPart(partTypeId: string): PartAccentMesh[] {
  const dbg = '#6C6E68';
  const lbg = '#A0A5A9';
  const blk = '#1B2A34';
  const org = '#FE8A18';
  const red = '#C91A09';
  const azr = '#36AEBF';
  const lcd = '#8FA08F';

  switch (partTypeId) {
    // Power Functions Motors: LBG front + DBG rear + Bright Orange rotating hub
    case 'motor_m_pf': {
      const rearAccent = new THREE.CylinderGeometry(11.6, 11.6, 20, 22);
      rearAccent.rotateZ(Math.PI / 2);
      rearAccent.translate(-13, 0, 0);
      const rotor = makeRotorHubGeometry(6.0, 4.8);
      rotor.rotateY(Math.PI / 2);
      rotor.translate(3 * STUD_PITCH + 0.3, 0, 0);
      return [
        { geometry: rearAccent, color: dbg },
        { geometry: rotor, color: org, isRotor: true, rotorOrigin: [3 * STUD_PITCH, 0, 0], rotorAxis: [1, 0, 0] },
      ];
    }
    case 'motor_l_pf': {
      const rearCap = new THREE.BoxGeometry(18, 23.6, 23.6);
      rearCap.translate(-17, 0, 0);
      const rotor = makeRotorHubGeometry(6.4, 5.0);
      rotor.rotateY(Math.PI / 2);
      rotor.translate(3.5 * STUD_PITCH + 0.3, 0, 0);
      return [
        { geometry: rearCap, color: dbg },
        { geometry: rotor, color: org, isRotor: true, rotorOrigin: [3.5 * STUD_PITCH, 0, 0], rotorAxis: [1, 0, 0] },
      ];
    }
    case 'motor_xl_pf': {
      const drumTrim = new THREE.CylinderGeometry(18.9, 18.9, 18, 24);
      drumTrim.rotateZ(Math.PI / 2);
      drumTrim.translate(-14, 0, 0);
      const rotor = makeRotorHubGeometry(7.0, 5.4);
      rotor.rotateY(Math.PI / 2);
      rotor.translate(3 * STUD_PITCH + 0.4, 0, 0);
      return [
        { geometry: drumTrim, color: dbg },
        { geometry: rotor, color: org, isRotor: true, rotorOrigin: [3 * STUD_PITCH, 0, 0], rotorAxis: [1, 0, 0] },
      ];
    }
    case 'motor_servo_pf': {
      const midBand = new THREE.BoxGeometry(20, 32.0, 23.6);
      const rotorF = makeRotorHubGeometry(6.2, 5.2);
      rotorF.rotateY(Math.PI / 2);
      rotorF.translate(3.5 * STUD_PITCH + 0.4, 0, 0);
      const rotorB = makeRotorHubGeometry(6.2, 5.2);
      rotorB.rotateY(Math.PI / 2);
      rotorB.translate(-3.5 * STUD_PITCH - 0.4, 0, 0);
      return [
        { geometry: midBand, color: dbg },
        { geometry: rotorF, color: org, isRotor: true, rotorOrigin: [3.5 * STUD_PITCH, 0, 0], rotorAxis: [1, 0, 0] },
        { geometry: rotorB, color: org, isRotor: true, rotorOrigin: [-3.5 * STUD_PITCH, 0, 0], rotorAxis: [-1, 0, 0] },
      ];
    }

    // Powered Up / Control+ Motors: LBG body + DBG rear/band + contrasting Orange rotor collar
    case 'motor_m_pu':
    case 'motor_l_pu':
    case 'motor_xl_pu': {
      const outX = partTypeId === 'motor_l_pu' ? 3.5 * STUD_PITCH : 3 * STUD_PITCH;
      const rearH = partTypeId === 'motor_xl_pu' ? 34.4 : 20.0;
      const rearCap = new THREE.BoxGeometry(12, rearH, rearH);
      rearCap.translate(-outX + 7, 0, 0);
      const rotor = makeRotorHubGeometry(partTypeId === 'motor_xl_pu' ? 7.4 : 6.6, 5.0);
      rotor.rotateY(Math.PI / 2);
      rotor.translate(outX + 0.4, 0, 0);
      return [
        { geometry: rearCap, color: dbg },
        { geometry: rotor, color: org, isRotor: true, rotorOrigin: [outX, 0, 0], rotorAxis: [1, 0, 0] },
      ];
    }

    // SPIKE / 51515 Angular Motors: White body + DBG bottom + Teal/Azure encoder disc + black zero mark
    case 'motor_angular_large':
    case 'motor_angular_medium':
    case 'motor_angular_small': {
      const ox =
        partTypeId === 'motor_angular_large'
          ? 2 * STUD_PITCH
          : partTypeId === 'motor_angular_medium'
            ? 1.5 * STUD_PITCH
            : STUD_PITCH;
      const baseW = partTypeId === 'motor_angular_large' ? 48 : partTypeId === 'motor_angular_medium' ? 40 : 32;
      const lowerShell = new THREE.BoxGeometry(baseW, 10, 23.9);
      lowerShell.translate(-4, -7.2, 0);
      const discF = makeRotorHubGeometry(8.6, 3.8, false);
      discF.translate(ox, 0, 13.0);
      const discB = makeRotorHubGeometry(8.6, 3.8, false);
      discB.translate(ox, 0, -13.0);
      const rotorMerged = mergeNormalized([discF, discB]);
      const zeroTick = new THREE.BoxGeometry(1.5, 4.4, 30.2);
      zeroTick.translate(ox, 5.8, 0);
      return [
        { geometry: lowerShell, color: dbg },
        { geometry: rotorMerged, color: azr, isRotor: true, rotorOrigin: [ox, 0, 0], rotorAxis: [0, 0, 1] },
        { geometry: zeroTick, color: blk, isRotor: true, rotorOrigin: [ox, 0, 0], rotorAxis: [0, 0, 1] },
      ];
    }

    // EV3 Large & Medium Motors: White shell + DBG trim + Bright Red 4-hole rotating hub
    case 'motor_ev3_large': {
      // Lower Dark Bluish Gray chassis shell
      const lowerShell = new THREE.ExtrudeGeometry(createRoundedRectShape(26.8, 10.5, 3.0), {
        depth: 42.0,
        bevelEnabled: true,
        bevelThickness: 0.4,
        bevelSize: 0.3,
        bevelSegments: 2,
        curveSegments: 16,
      });
      lowerShell.rotateY(Math.PI / 2);
      lowerShell.translate(-32.8, -8.5, 0);

      // Rear angled RJ12 cable port shroud
      const portShroud = new THREE.BoxGeometry(11.5, 16.0, 20.5);
      portShroud.translate(-31.5, -1.5, 0);

      // Side dark gray accent stripes + gearhead lower collar
      const collarTrim = new THREE.CylinderGeometry(14.9, 14.9, 16.0, 26);
      collarTrim.rotateX(Math.PI / 2);
      collarTrim.translate(2.5 * STUD_PITCH, -0.5, 0);
      const dbgMerged = mergeNormalized([lowerShell, portShroud, collarTrim]);

      // Black recessed RJ12 jack cavity & side detail panels
      const rj12Port = new THREE.BoxGeometry(3.2, 8.2, 11.4);
      rj12Port.translate(-37.2, -1.2, 0);
      const sideRecessL = new THREE.BoxGeometry(20.0, 3.4, 1.2);
      sideRecessL.translate(-12.0, 3.8, 13.8);
      const sideRecessR = sideRecessL.clone();
      sideRecessR.translate(0, 0, -27.6);
      const blkMerged = mergeNormalized([rj12Port, sideRecessL, sideRecessR]);

      // Authentic EV3 Red dual-sided rotary hub: central cross-axle + 4 radial pin holes at r=8mm
      const hubShape = new THREE.Shape();
      hubShape.absarc(0, 0, 12.1, 0, Math.PI * 2, false);
      hubShape.holes.push(createCrossAxlePath(0));
      for (let i = 0; i < 4; i++) {
        const ang = (i * Math.PI) / 2;
        const pinH = new THREE.Path();
        pinH.absarc(Math.cos(ang) * STUD_PITCH, Math.sin(ang) * STUD_PITCH, HOLE_RADIUS, 0, Math.PI * 2, true);
        hubShape.holes.push(pinH);
      }
      const hubWheel = new THREE.ExtrudeGeometry(hubShape, {
        depth: 42.4,
        bevelEnabled: true,
        bevelThickness: 0.25,
        bevelSize: 0.2,
        bevelSegments: 2,
        curveSegments: 28,
      });
      hubWheel.translate(2.5 * STUD_PITCH, 0, -21.2);

      // Black zero-position alignment tick rotating with the red hub
      const zeroMark = new THREE.BoxGeometry(1.6, 3.2, 43.4);
      zeroMark.translate(2.5 * STUD_PITCH, 10.6, 0);

      return [
        { geometry: dbgMerged, color: dbg, roughness: 0.36, metalness: 0.04 },
        { geometry: blkMerged, color: blk, roughness: 0.42, metalness: 0.08 },
        {
          geometry: hubWheel,
          color: red,
          roughness: 0.32,
          metalness: 0.04,
          isRotor: true,
          rotorOrigin: [2.5 * STUD_PITCH, 0, 0],
          rotorAxis: [0, 0, 1],
        },
        {
          geometry: zeroMark,
          color: blk,
          roughness: 0.4,
          metalness: 0.05,
          isRotor: true,
          rotorOrigin: [2.5 * STUD_PITCH, 0, 0],
          rotorAxis: [0, 0, 1],
        },
      ];
    }
    case 'motor_ev3_medium': {
      const dbgTrim = new THREE.BoxGeometry(36, 9, 22.8);
      dbgTrim.translate(-8, -7, 0);
      const hub = makeRotorHubGeometry(9.4, 5.6);
      hub.rotateY(Math.PI / 2);
      hub.translate(3.5 * STUD_PITCH, 0, 0);
      return [
        { geometry: dbgTrim, color: dbg },
        { geometry: hub, color: red, isRotor: true, rotorOrigin: [3 * STUD_PITCH, 0, 0], rotorAxis: [1, 0, 0] },
      ];
    }

    // NXT Servo Motor (53787): Photo-accurate White shell + DBG ribbed belly wrap & RJ12 shroud + Black socket/screw dots + dual-sided Bright Orange 3x3 4-hole hub split by white center band
    case 'motor_nxt_servo': {
      // DBG curved ribbed bottom belly guard wrapping underside of the circular drum
      const bellyParts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 5; i++) {
        const ang = -Math.PI * 0.72 + (i / 4) * (Math.PI * 0.44);
        const rx = -20 + Math.cos(ang) * 18.0;
        const ry = -8 + Math.sin(ang) * 18.0;
        const louver = new THREE.BoxGeometry(3.2, 1.8, 22.8);
        louver.rotateZ(ang + Math.PI / 2);
        louver.translate(rx, ry, 0);
        bellyParts.push(louver);
      }
      // Rear lower DBG RJ12 cable socket block
      const rjShroud = new THREE.ExtrudeGeometry(createRoundedRectShape(12.0, 12.5, 1.8), {
        depth: 18.4,
        bevelEnabled: false,
        curveSegments: 12,
      });
      rjShroud.translate(-41.5, -10.0, -9.2);
      bellyParts.push(rjShroud);

      // Black recessed RJ12 socket cavity & tiny molded screw-head dots on neck
      const blackParts: THREE.BufferGeometry[] = [];
      const rjCavity = new THREE.BoxGeometry(3.2, 8.8, 12.6);
      rjCavity.translate(-46.8, -10.0, 0);
      blackParts.push(rjCavity);
      for (const [sx, sy] of [
        [8.5, 6.2],
        [8.5, -6.2],
        [-6.5, 6.8],
      ]) {
        for (const sz of [-11.9, 11.9]) {
          const screw = new THREE.CylinderGeometry(1.1, 1.1, 0.9, 12);
          screw.rotateX(Math.PI / 2);
          screw.translate(sx, sy, sz);
          blackParts.push(screw);
        }
      }

      // Authentic dual-sided Bright Orange 3x3 circular NXT output hub halves (split by white center band!)
      const hubShape = new THREE.Shape();
      hubShape.absarc(0, 0, 11.8, 0, Math.PI * 2, false);
      hubShape.holes.push(createCrossAxlePath(0));
      for (const [hx, hy] of [
        [-STUD_PITCH, 0],
        [STUD_PITCH, 0],
        [0, -STUD_PITCH],
        [0, STUD_PITCH],
      ]) {
        const h = new THREE.Path();
        h.absarc(hx, hy, 2.35, 0, Math.PI * 2, true);
        hubShape.holes.push(h);
      }
      const hubHalfF = new THREE.ExtrudeGeometry(hubShape, {
        depth: 11.8,
        bevelEnabled: false,
        curveSegments: 36,
      });
      hubHalfF.translate(2.5 * STUD_PITCH, 0, 5.5);
      const hubHalfB = new THREE.ExtrudeGeometry(hubShape, {
        depth: 11.8,
        bevelEnabled: false,
        curveSegments: 36,
      });
      hubHalfB.translate(2.5 * STUD_PITCH, 0, -17.3);

      // Raised outer orange rim lips
      const rimRing = new THREE.Shape();
      rimRing.absarc(0, 0, 12.2, 0, Math.PI * 2, false);
      const rimInner = new THREE.Path();
      rimInner.absarc(0, 0, 9.8, 0, Math.PI * 2, true);
      rimRing.holes.push(rimInner);
      const rimF = new THREE.ExtrudeGeometry(rimRing, { depth: 1.8, bevelEnabled: false, curveSegments: 36 });
      rimF.translate(2.5 * STUD_PITCH, 0, 15.8);
      const rimB = new THREE.ExtrudeGeometry(rimRing, { depth: 1.8, bevelEnabled: false, curveSegments: 36 });
      rimB.translate(2.5 * STUD_PITCH, 0, -17.6);

      // Subtle dark zero-degree alignment tick on both orange hub faces
      const tickF = new THREE.BoxGeometry(1.4, 3.0, 0.8);
      tickF.translate(2.5 * STUD_PITCH, 10.6, 17.5);
      const tickB = tickF.clone();
      tickB.translate(0, 0, -35.0);

      // Keep lbg variable referenced cleanly for subtle rail collar rings
      const lbgRailTrim = new THREE.BoxGeometry(20.0, 2.0, 8.5);
      lbgRailTrim.translate(-2.5 * STUD_PITCH, STUD_PITCH - 3.6, 0);

      return [
        { geometry: mergeNormalized(bellyParts), color: dbg, roughness: 0.42, metalness: 0.06 },
        { geometry: mergeNormalized(blackParts), color: blk, roughness: 0.55, metalness: 0.06 },
        { geometry: lbgRailTrim, color: lbg, roughness: 0.36, metalness: 0.04 },
        { geometry: mergeNormalized([hubHalfF, hubHalfB, rimF, rimB]), color: org, isRotor: true, rotorOrigin: [2.5 * STUD_PITCH, 0, 0], rotorAxis: [0, 0, 1], roughness: 0.32, metalness: 0.04 },
        { geometry: mergeNormalized([tickF, tickB]), color: blk, isRotor: true, rotorOrigin: [2.5 * STUD_PITCH, 0, 0], rotorAxis: [0, 0, 1], roughness: 0.45, metalness: 0.05 },
      ];
    }

    // RC Buggy & Pullback Motor: contrasting rotor collars
    case 'motor_rc_buggy': {
      const canTrim = new THREE.CylinderGeometry(12.8, 12.8, 10, 22);
      canTrim.rotateZ(Math.PI / 2);
      canTrim.translate(-26, 0, -4);
      const fastRotor = makeRotorHubGeometry(6.0, 4.8);
      fastRotor.rotateY(Math.PI / 2);
      fastRotor.translate(2.5 * STUD_PITCH + 2.8, 0, 0);
      const slowRotor = makeRotorHubGeometry(6.0, 4.8);
      slowRotor.rotateY(Math.PI / 2);
      slowRotor.translate(2.5 * STUD_PITCH + 2.8, 0, -2 * STUD_PITCH);
      return [
        { geometry: canTrim, color: blk },
        { geometry: fastRotor, color: org, isRotor: true, rotorOrigin: [2.5 * STUD_PITCH, 0, 0], rotorAxis: [1, 0, 0] },
        { geometry: slowRotor, color: red, isRotor: true, rotorOrigin: [2.5 * STUD_PITCH, 0, -2 * STUD_PITCH], rotorAxis: [1, 0, 0] },
      ];
    }
    case 'pullback_motor': {
      const rotor = makeRotorHubGeometry(6.0, 4.6);
      rotor.translate(0, -0.5 * STUD_PITCH, 18.4);
      return [
        { geometry: rotor, color: org, isRotor: true, rotorOrigin: [0, -0.5 * STUD_PITCH, 18.4], rotorAxis: [0, 0, 1] },
      ];
    }

    // Mindstorms EV3 Intelligent Brick
    case 'mindstorms_ev3_brick': {
      const sideFrame = new THREE.BoxGeometry(73.2, 102, 22);
      sideFrame.translate(0, 0, -9);
      const screen = new THREE.BoxGeometry(46, 30, 1.8);
      screen.translate(0, 24, 21.8);
      const dpad = new THREE.BoxGeometry(28, 22, 2.2);
      dpad.translate(0, -14, 21.8);
      const okBtn = new THREE.BoxGeometry(10, 10, 3.0);
      okBtn.translate(0, -14, 22.0);
      return [
        { geometry: sideFrame, color: dbg },
        { geometry: screen, color: lcd },
        { geometry: dpad, color: dbg },
        { geometry: okBtn, color: blk },
      ];
    }

    // Mindstorms NXT Intelligent Brick
    case 'mindstorms_nxt_brick': {
      const screen = new THREE.BoxGeometry(42, 28, 1.8);
      screen.translate(0, 20, 20.0);
      const enterBtn = new THREE.BoxGeometry(14, 14, 2.8);
      enterBtn.translate(0, -14, 19.8);
      const btnL = new THREE.BoxGeometry(10, 10, 2.0);
      btnL.translate(-15, -14, 19.4);
      const btnR = btnL.clone();
      btnR.translate(30, 0, 0);
      return [
        { geometry: screen, color: lcd },
        { geometry: enterBtn, color: org },
        { geometry: mergeNormalized([btnL, btnR]), color: dbg },
      ];
    }

    // Mindstorms 51515 / SPIKE Large Hub
    case 'mindstorms_51515_hub':
    case 'technic_hub_6port': {
      const is51515 = partTypeId === 'mindstorms_51515_hub';
      const w = is51515 ? 56 : 87;
      const h = is51515 ? 88 : 55;
      const d = is51515 ? 24 : 31;
      const baseShell = new THREE.BoxGeometry(w - 1, h - 1, d * 0.42);
      baseShell.translate(0, 0, -d * 0.3);
      const ledDots: THREE.BufferGeometry[] = [];
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          const dot = new THREE.BoxGeometry(3.2, 3.2, 1.4);
          dot.translate(c * 6.5, r * 6.5 + 8, d / 2 + 0.6);
          ledDots.push(dot);
        }
      }
      const pwrBtn = new THREE.CylinderGeometry(4.2, 4.2, 1.8, 16);
      pwrBtn.rotateX(Math.PI / 2);
      pwrBtn.translate(0, -h * 0.28, d / 2 + 0.6);
      return [
        { geometry: baseShell, color: azr },
        { geometry: mergeNormalized(ledDots), color: '#FEF08A' },
        { geometry: pwrBtn, color: blk },
      ];
    }

    // EV3 Sensors
    case 'ev3_color_sensor': {
      const lens = new THREE.CylinderGeometry(5.2, 5.2, 2.2, 16);
      lens.rotateX(Math.PI / 2);
      lens.translate(0, 0, 21.2);
      const trim = new THREE.BoxGeometry(24, 6, 8);
      trim.translate(0, 9.5, 11);
      return [
        { geometry: lens, color: blk },
        { geometry: trim, color: red },
      ];
    }
    case 'ev3_ultrasonic_sensor': {
      const ringL = new THREE.CylinderGeometry(8.2, 8.2, 2.2, 20);
      ringL.rotateX(Math.PI / 2);
      ringL.translate(-14, 0, 19.6);
      const ringR = ringL.clone();
      ringR.translate(28, 0, 0);
      const innerL = new THREE.CylinderGeometry(5.8, 5.8, 2.8, 16);
      innerL.rotateX(Math.PI / 2);
      innerL.translate(-14, 0, 19.7);
      const innerR = innerL.clone();
      innerR.translate(28, 0, 0);
      return [
        { geometry: mergeNormalized([ringL, ringR]), color: red },
        { geometry: mergeNormalized([innerL, innerR]), color: blk },
      ];
    }
    case 'ev3_touch_sensor': {
      const plunger = new THREE.BoxGeometry(10, 10, 8);
      plunger.translate(0, 0, 21);
      return [{ geometry: plunger, color: red }];
    }
    case 'ev3_gyro_sensor': {
      const cap = new THREE.BoxGeometry(18, 18, 2.5);
      cap.translate(0, 0, 12.2);
      const arrow = new THREE.BoxGeometry(10, 3, 1.2);
      arrow.translate(0, 0, 13.6);
      return [
        { geometry: cap, color: dbg },
        { geometry: arrow, color: red },
      ];
    }

    // Linear Actuators: authentic multi-color LEGO 61927 / 46121 / 92693
    // - Metallic silver chrome telescoping inner piston rod
    // - Dark Bluish Gray front clevis fork, rear gearbox lower housing, trunnion collar & nose seal cap
    // - Bright Orange rear drive axle collar / internal clutch indicator ring
    // - Black recessed clutch band & wiper O-ring seal
    case 'linear_actuator_large':
    case 'linear_actuator_long':
    case 'linear_actuator_mini': {
      const lenStuds = partTypeId === 'linear_actuator_long' ? 14 : partTypeId === 'linear_actuator_mini' ? 7 : 11;
      const tipX = ((lenStuds - 1) / 2) * STUD_PITCH;
      const baseX = -tipX;
      const trunnionX = partTypeId === 'linear_actuator_mini' ? -2 * STUD_PITCH : baseX + 1.5 * STUD_PITCH;
      const barrelEndX = baseX + (lenStuds * STUD_PITCH) * 0.62;
      const rodLen = Math.max(8.0, tipX - barrelEndX + 2.2);

      // Chrome metallic telescoping piston rod
      const rod = new THREE.CylinderGeometry(2.45, 2.45, rodLen, 28);
      rod.rotateZ(Math.PI / 2);
      rod.translate((barrelEndX + tipX) * 0.5 - 0.9, 0, 0);

      // DBG front clevis/fork tip housing with pierced Z-axis pin hole at tipX
      const clevisShape = createStadiumShape(2.4, 3.8);
      const tipHole = new THREE.Path();
      tipHole.absarc(2.4, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
      clevisShape.holes.push(tipHole);
      const clevis = new THREE.ExtrudeGeometry(clevisShape, {
        depth: 7.8,
        bevelEnabled: false,
        curveSegments: 24,
      });
      clevis.translate(tipX - 2.4, 0, -3.9);

      // DBG trunnion collar ring & lower gearbox side cheeks around trunnionX
      const collar = new THREE.CylinderGeometry(5.55, 5.55, 3.8, 28);
      collar.rotateZ(Math.PI / 2);
      collar.translate(trunnionX + 4.8, 0, 0);

      const cheekLen = Math.max(9.0, trunnionX - baseX + 5.0);
      const rearLower = new THREE.BoxGeometry(cheekLen, 3.2, 10.2);
      rearLower.translate(baseX + cheekLen * 0.5 + 1.2, -4.3, 0);

      // DBG front barrel nose seal cap
      const frontSeal = new THREE.CylinderGeometry(4.65, 4.95, 2.8, 28);
      frontSeal.rotateZ(Math.PI / 2);
      frontSeal.translate(barrelEndX - 0.4, 0, 0);

      // Bright Orange rear drive axle collar right at rear baseX input socket!
      const orangeDriveCollar = new THREE.CylinderGeometry(4.6, 4.6, 3.0, 28);
      orangeDriveCollar.rotateZ(Math.PI / 2);
      orangeDriveCollar.translate(baseX + 1.6, 0, 0);
      const orangeTipBand = new THREE.CylinderGeometry(4.92, 4.92, 1.1, 28);
      orangeTipBand.rotateZ(Math.PI / 2);
      orangeTipBand.translate(barrelEndX - 2.2, 0, 0);

      // Black recessed clutch band, front wiper O-ring seal & trunnion pin collar
      const clutchBand = new THREE.CylinderGeometry(5.05, 5.05, 1.5, 28);
      clutchBand.rotateZ(Math.PI / 2);
      clutchBand.translate(trunnionX + 8.0, 0, 0);
      const wiperSeal = new THREE.CylinderGeometry(3.25, 3.25, 1.1, 28);
      wiperSeal.rotateZ(Math.PI / 2);
      wiperSeal.translate(barrelEndX + 1.2, 0, 0);
      const trunnionCollarShape = new THREE.Shape();
      trunnionCollarShape.absarc(0, 0, 3.7, 0, Math.PI * 2, false);
      const trunnionInner = new THREE.Path();
      trunnionInner.absarc(0, 0, HOLE_RADIUS + 0.05, 0, Math.PI * 2, true);
      trunnionCollarShape.holes.push(trunnionInner);
      const trunnionCollar = new THREE.ExtrudeGeometry(trunnionCollarShape, { depth: 8.1, bevelEnabled: false, curveSegments: 24 });
      trunnionCollar.translate(trunnionX, 0, -4.05);

      return [
        { geometry: rod, color: '#C8CDD2', roughness: 0.22, metalness: 0.72 },
        { geometry: mergeNormalized([clevis, collar, rearLower, frontSeal]), color: dbg, roughness: 0.36, metalness: 0.08 },
        { geometry: mergeNormalized([orangeDriveCollar, orangeTipBand]), color: org, roughness: 0.34, metalness: 0.05 },
        { geometry: mergeNormalized([clutchBand, wiperSeal, trunnionCollar]), color: blk, roughness: 0.48, metalness: 0.08 },
      ];
    }

    default:
      return [];
  }
}

export function getPartAccentMeshes(partTypeId: string): PartAccentMesh[] {
  const cached = accentMeshCache.get(partTypeId);
  if (cached) return cached;
  const meshes = buildAccentMeshesForPart(partTypeId);
  accentMeshCache.set(partTypeId, meshes);
  return meshes;
}
