import * as THREE from 'three';
import { HOLE_RADIUS, STUD_PITCH } from '../catalog/partsCatalog';
import type { PartDefinition } from '../types/cad';
import {
  createCrossAxlePath,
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
  const centerHub = new THREE.ExtrudeGeometry(centerShape, {
    depth: centerDepth,
    bevelEnabled: true,
    bevelThickness: 0.25,
    bevelSize: 0.18,
    bevelSegments: 1,
    curveSegments: 20,
  });
  centerHub.translate(0, 0, -centerDepth / 2);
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
    spoke.translate(Math.cos(ang) * midR, Math.sin(ang) * midR, 0);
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

export function createRackHousingGeometry(insetMm: number): THREE.BufferGeometry {
  const w = 4 * STUD_PITCH - 0.4 - insetMm * 2;
  const outer = new THREE.BoxGeometry(w, 15.6 - insetMm * 2, 11.6 - insetMm * 2);
  return outer;
}

export function createDrivingRingExtenderGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const len = Math.max(6, def.lengthStuds * STUD_PITCH - 0.6 - insetMm * 2);
  const shape = new THREE.Shape();
  shape.absarc(0, 0, Math.max(2.6, 4.9 - insetMm), 0, Math.PI * 2, false);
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
  const drum = new THREE.CylinderGeometry(9.5 - insetMm, 9.5 - insetMm, 20 - insetMm * 2, 18);
  drum.rotateX(Math.PI / 2);
  if (insetMm > 0) return drum;
  const ridge = new THREE.TorusGeometry(9.2, 1.4, 8, 20);
  return mergeNormalized([drum, ridge]);
}

export function createGearboxHousingGeometry(insetMm: number): THREE.BufferGeometry {
  const outer = new THREE.BoxGeometry(31.6 - insetMm * 2, 15.6 - insetMm * 2, 15.6 - insetMm * 2);
  return outer;
}

export function createChainLinkGeometry(insetMm: number): THREE.BufferGeometry {
  const body = new THREE.BoxGeometry(6.8 - insetMm, 4.2 - insetMm, 5.2 - insetMm);
  return body;
}

export function createTreadLinkGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
  const wStuds = def.geometrySpec?.widthStuds ?? 5;
  const plate = new THREE.BoxGeometry(wStuds * STUD_PITCH - 0.4 - insetMm * 2, 7.2 - insetMm, 3.6 - insetMm);
  if (insetMm > 0) return plate;
  const rib = new THREE.BoxGeometry(wStuds * STUD_PITCH - 0.8, 1.8, 2.2);
  rib.translate(0, 0, 2.4);
  return mergeNormalized([plate, rib]);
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
    const r = variant === 'hub_3pin' ? 11.5 : 15.5;
    const base = new THREE.CylinderGeometry(r - insetMm, r - insetMm, 12 - insetMm * 2, 18);
    base.rotateX(Math.PI / 2);
    return base;
  }
  const box = new THREE.BoxGeometry(22 - insetMm * 2, 26 - insetMm * 2, 14 - insetMm * 2);
  return box;
}

export function createSteeringArmGeometry(
  def: PartDefinition,
  insetMm: number,
): THREE.BufferGeometry {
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
  const hub = new THREE.CylinderGeometry(4.2, 4.2, 5.0, 16);
  hub.rotateX(Math.PI / 2);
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
    const hub = new THREE.CylinderGeometry(4.5 - insetMm, 4.5 - insetMm, 7.6 - insetMm, 16);
    hub.rotateX(Math.PI / 2);
    const parts: THREE.BufferGeometry[] = [hub];
    for (let i = 0; i < 3; i++) {
      const ang = (i * Math.PI * 2) / 3;
      const blade = new THREE.BoxGeometry(16 - insetMm, 6.5 - insetMm, 2.0);
      blade.rotateX(0.35);
      blade.rotateZ(ang);
      blade.translate(Math.cos(ang) * 10, Math.sin(ang) * 10, 0);
      parts.push(blade);
    }
    return mergeNormalized(parts);
  }
  if (kind === 'engine_camshaft') {
    const shaft = new THREE.CylinderGeometry(3.8 - insetMm, 3.8 - insetMm, 15.6 - insetMm * 2, 14);
    shaft.rotateX(Math.PI / 2);
    const lobe = new THREE.BoxGeometry(6.5 - insetMm, 11 - insetMm, 5 - insetMm);
    lobe.translate(0, 2.5, 0);
    return mergeNormalized([shaft, lobe]);
  }
  // engine_head
  return new THREE.BoxGeometry(15.6 - insetMm * 2, 7.6 - insetMm * 2, 15.6 - insetMm * 2);
}

export function createRotorBladeGeometry(insetMm: number): THREE.BufferGeometry {
  const blade = new THREE.BoxGeometry(120 - insetMm * 2, 11.5 - insetMm * 2, 3.2 - insetMm);
  return blade;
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
      const base = new THREE.BoxGeometry(24 - insetMm * 2, 16 - insetMm * 2, 14 - insetMm * 2);
      return base;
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
      const d = (large ? 31 : 31) - insetMm * 2;
      const body = new THREE.BoxGeometry(w, h, d);
      if (insetMm > 0) return body;
      const cap = new THREE.BoxGeometry(w * 0.65, h * 0.72, 2.2);
      cap.translate(0, 0, d / 2 + 0.8);
      return mergeNormalized([body, cap]);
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
        // Authentic EV3 Large Motor: L-shaped shell + tall cylindrical perpendicular rotating pod
        const rearBody = new THREE.BoxGeometry(46, 26, 26);
        rearBody.translate(-11, 0, 0);
        const topCowling = new THREE.BoxGeometry(34, 6, 22);
        topCowling.translate(-8, 12, 0);
        const neck = new THREE.BoxGeometry(16, 24, 30);
        neck.translate(12, 0, 0);
        const sidePod = makeAxleCollar(12.2, d + 4.0);
        sidePod.translate(2.5 * STUD_PITCH, 0, 0);
        parts.push(rearBody, topCowling, neck, sidePod);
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
      const back = new THREE.BoxGeometry(w, h, 4);
      back.translate(0, 0, -h * 0.35);
      const floor = new THREE.BoxGeometry(w, 4, h * 0.9);
      floor.translate(0, -h * 0.45, 0);
      const sideL = new THREE.BoxGeometry(3.5, h * 0.9, h * 0.9);
      sideL.translate(-w / 2 + 1.8, -h * 0.05, 0);
      const sideR = sideL.clone();
      sideR.translate(w - 3.6, 0, 0);
      return mergeNormalized([back, floor, sideL, sideR]);
    }
    case 'crane_hook': {
      const stem = new THREE.BoxGeometry(7.6 - insetMm, 12 - insetMm, 7.6 - insetMm);
      stem.translate(0, 4, 0);
      const hook = new THREE.TorusGeometry(5.5 - insetMm * 0.5, 1.8 - insetMm * 0.3, 8, 16, Math.PI * 1.45);
      hook.rotateZ(Math.PI * 0.85);
      hook.translate(0, -5, 0);
      return mergeNormalized([stem, hook]);
    }
    case 'winch_drum': {
      const core = new THREE.CylinderGeometry(7.5 - insetMm, 7.5 - insetMm, 18 - insetMm * 2, 16);
      core.rotateX(Math.PI / 2);
      const flA = new THREE.CylinderGeometry(12 - insetMm, 12 - insetMm, 2.5, 18);
      flA.rotateX(Math.PI / 2);
      flA.translate(0, 0, -9);
      const flB = flA.clone();
      flB.translate(0, 0, 18);
      return mergeNormalized([core, flA, flB]);
    }
    case 'string_reel': {
      const cord = new THREE.CylinderGeometry(1.1, 1.1, 56 - insetMm * 2, 8);
      cord.rotateZ(Math.PI / 2);
      return cord;
    }
    case 'forklift_fork': {
      const mast = new THREE.BoxGeometry(7.6 - insetMm, 24 - insetMm * 2, 7.6 - insetMm);
      mast.translate(-20, 4, 0);
      const tine = new THREE.BoxGeometry(48 - insetMm * 2, 3.6 - insetMm, 7.6 - insetMm);
      tine.translate(4, -6, 0);
      return mergeNormalized([mast, tine]);
    }
    case 'dozer_blade': {
      const w = 15 * STUD_PITCH - insetMm * 2;
      const blade = new THREE.BoxGeometry(w, 36 - insetMm * 2, 6 - insetMm);
      const lip = new THREE.BoxGeometry(w, 5, 12);
      lip.translate(0, -16, 4);
      return mergeNormalized([blade, lip]);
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
