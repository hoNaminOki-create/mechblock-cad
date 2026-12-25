import * as THREE from 'three';
import {
  COLOR_BY_HEX,
  getEdgeColorForPartColor,
  isDarkColorHex,
  isRubberPart,
  PARTS_CATALOG,
} from '../catalog/partsCatalog';
import { getPartAccentMeshes, getPartGeometry } from './partGeometries';

const THUMB_WIDTH = 160;
const THUMB_HEIGHT = 104;
const THUMB_ASPECT = THUMB_WIDTH / THUMB_HEIGHT;

const thumbnailCache = new Map<string, string>();
const edgesCache = new Map<string, THREE.EdgesGeometry>();
const materialCache = new Map<string, THREE.Material>();

let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.OrthographicCamera | null = null;
let meshObj: THREE.Mesh | null = null;
let edgesObj: THREE.LineSegments | null = null;
let accentGroup: THREE.Group | null = null;
let edgeMat: THREE.LineBasicMaterial | null = null;

interface QueueItem {
  key: string;
  partTypeId: string;
  color: string;
  callbacks: ((url: string) => void)[];
}

const pendingMap = new Map<string, QueueItem>();
const pendingQueue: string[] = [];
let rafScheduled = false;

function ensureRenderer(): boolean {
  if (typeof document === 'undefined') return false;
  if (renderer) return true;

  try {
    renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    renderer.setSize(THUMB_WIDTH, THUMB_HEIGHT, false);
    renderer.setPixelRatio(1);
    renderer.setClearColor(0x000000, 0);

    scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, 1.05));
    scene.add(new THREE.HemisphereLight(0xffffff, 0xd4d4d8, 0.6));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.0);
    keyLight.position.set(60, 90, 80);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xf1f5f9, 0.65);
    fillLight.position.set(-70, 40, -50);
    scene.add(fillLight);

    camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 2000);

    edgeMat = new THREE.LineBasicMaterial({
      color: 0x171717,
      transparent: true,
      opacity: 0.72,
    });

    meshObj = new THREE.Mesh();
    edgesObj = new THREE.LineSegments(undefined, edgeMat);
    accentGroup = new THREE.Group();
    scene.add(meshObj);
    scene.add(accentGroup);
    scene.add(edgesObj);
    return true;
  } catch {
    renderer = null;
    return false;
  }
}

function getEdgesGeometry(partTypeId: string, geom: THREE.BufferGeometry): THREE.EdgesGeometry {
  const cached = edgesCache.get(partTypeId);
  if (cached) return cached;
  const edges = new THREE.EdgesGeometry(geom, 42);
  edgesCache.set(partTypeId, edges);
  return edges;
}

function getMaterial(color: string, isRubber: boolean): THREE.Material {
  const resolvedColor =
    isRubber && color.toUpperCase() === '#1B2A34' ? '#20252a' : color;
  const key = `${resolvedColor.toUpperCase()}_${isRubber ? 'R' : 'P'}`;
  const cached = materialCache.get(key);
  if (cached) return cached;
  const colorOpt = COLOR_BY_HEX[resolvedColor.toUpperCase()];
  const isTrans = !isRubber && Boolean(colorOpt?.transparent);
  const mat = isRubber
    ? new THREE.MeshStandardMaterial({
        color: resolvedColor,
        roughness: 0.94,
        metalness: 0.02,
      })
    : new THREE.MeshStandardMaterial({
        color: resolvedColor,
        roughness: isTrans ? 0.12 : 0.34,
        metalness: isTrans ? 0.02 : 0.04,
        transparent: isTrans,
        opacity: isTrans ? (colorOpt?.opacity ?? 0.62) : 1,
        depthWrite: !isTrans,
      });
  materialCache.set(key, mat);
  return mat;
}

const tmpBox = new THREE.Box3();
const tmpCenter = new THREE.Vector3();
const tmpSize = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpCorner = new THREE.Vector3();

export function renderPartThumbnailSync(partTypeId: string, color: string): string | null {
  const key = `${partTypeId}_${color.toUpperCase()}`;
  const cached = thumbnailCache.get(key);
  if (cached) return cached;

  if (!ensureRenderer() || !renderer || !scene || !camera || !meshObj || !edgesObj) {
    return null;
  }

  const geom = getPartGeometry(partTypeId);
  if (!geom.boundingBox) {
    geom.computeBoundingBox();
  }
  tmpBox.copy(geom.boundingBox!);
  tmpBox.getCenter(tmpCenter);
  tmpBox.getSize(tmpSize);

  const def = PARTS_CATALOG[partTypeId];
  const kind = def?.geometrySpec?.kind;
  // Use a stronger side-angle for Z-elongated parts (pins, axles, worm, u-joint, flex/ribbed hoses)
  // so their length, flanges, and cross-axle ribs read immediately.
  const isZElongated =
    def?.category === 'pin' ||
    def?.category === 'axle' ||
    kind === 'worm_gear' ||
    kind === 'universal_joint' ||
    kind === 'cv_joint' ||
    kind === 'axle_joiner' ||
    kind === 'driving_ring' ||
    kind === 'driving_ring_extender' ||
    kind === 'flex_axle' ||
    kind === 'ribbed_hose';

  if (isZElongated) {
    tmpDir.set(1.65, 0.85, 0.95).normalize();
  } else if (def?.category === 'wheel') {
    tmpDir.set(1.15, 0.65, 1.25).normalize();
  } else {
    tmpDir.set(0.85, 0.72, 1.35).normalize();
  }

  const maxDim = Math.max(8, tmpSize.x, tmpSize.y, tmpSize.z);
  const camDist = maxDim * 3.0;
  camera.position.copy(tmpCenter).addScaledVector(tmpDir, camDist);
  camera.up.set(0, 1, 0);
  camera.lookAt(tmpCenter);
  camera.updateMatrixWorld(true);

  // Fit all 8 bounding-box corners into the orthographic frustum
  const invMat = camera.matrixWorldInverse;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        tmpCorner.set(
          ix ? tmpBox.max.x : tmpBox.min.x,
          iy ? tmpBox.max.y : tmpBox.min.y,
          iz ? tmpBox.max.z : tmpBox.min.z,
        );
        tmpCorner.applyMatrix4(invMat);
        if (tmpCorner.x < minX) minX = tmpCorner.x;
        if (tmpCorner.x > maxX) maxX = tmpCorner.x;
        if (tmpCorner.y < minY) minY = tmpCorner.y;
        if (tmpCorner.y > maxY) maxY = tmpCorner.y;
      }
    }
  }

  const halfW = Math.max(Math.abs(minX), Math.abs(maxX));
  const halfH = Math.max(Math.abs(minY), Math.abs(maxY));
  const halfExtent = Math.max(halfW / THUMB_ASPECT, halfH) * 1.18;

  camera.left = -halfExtent * THUMB_ASPECT;
  camera.right = halfExtent * THUMB_ASPECT;
  camera.top = halfExtent;
  camera.bottom = -halfExtent;
  camera.near = 0.1;
  camera.far = camDist * 4;
  camera.updateProjectionMatrix();

  const isRubber = isRubberPart(def);
  const resolvedColor =
    isRubber && color.toUpperCase() === '#1B2A34' ? '#20252a' : color;
  meshObj.geometry = geom;
  meshObj.material = getMaterial(color, isRubber);
  edgesObj.geometry = getEdgesGeometry(partTypeId, geom);
  if (edgeMat) {
    edgeMat.color.set(getEdgeColorForPartColor(resolvedColor));
    edgeMat.opacity = isDarkColorHex(resolvedColor) ? 0.85 : 0.72;
  }
  edgesObj.visible = !isRubber;

  if (accentGroup) {
    while (accentGroup.children.length > 0) {
      accentGroup.remove(accentGroup.children[0]);
    }
    const accents = getPartAccentMeshes(partTypeId);
    for (const acc of accents) {
      const m = new THREE.Mesh(acc.geometry, getMaterial(acc.color, false));
      accentGroup.add(m);
    }
  }

  renderer.render(scene, camera);
  const dataUrl = renderer.domElement.toDataURL('image/png');
  thumbnailCache.set(key, dataUrl);
  return dataUrl;
}

function flushQueue() {
  rafScheduled = false;
  const BATCH_SIZE = 6;
  let processed = 0;

  while (pendingQueue.length > 0 && processed < BATCH_SIZE) {
    const key = pendingQueue.shift()!;
    const item = pendingMap.get(key);
    if (!item) continue;
    pendingMap.delete(key);

    const url = renderPartThumbnailSync(item.partTypeId, item.color);
    if (url) {
      for (const cb of item.callbacks) cb(url);
    }
    processed += 1;
  }

  if (pendingQueue.length > 0 && typeof requestAnimationFrame !== 'undefined') {
    rafScheduled = true;
    requestAnimationFrame(flushQueue);
  }
}

export function requestPartThumbnail(
  partTypeId: string,
  color: string,
  onReady: (url: string) => void,
): () => void {
  const key = `${partTypeId}_${color.toUpperCase()}`;
  const cached = thumbnailCache.get(key);
  if (cached) {
    onReady(cached);
    return () => {};
  }

  let item = pendingMap.get(key);
  if (!item) {
    item = { key, partTypeId, color, callbacks: [onReady] };
    pendingMap.set(key, item);
    pendingQueue.push(key);
  } else {
    item.callbacks.push(onReady);
  }

  if (!rafScheduled && typeof requestAnimationFrame !== 'undefined') {
    rafScheduled = true;
    requestAnimationFrame(flushQueue);
  }

  return () => {
    const cur = pendingMap.get(key);
    if (!cur) return;
    cur.callbacks = cur.callbacks.filter((cb) => cb !== onReady);
  };
}
