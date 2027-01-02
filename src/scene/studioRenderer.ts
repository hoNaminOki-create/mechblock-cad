import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  COLOR_BY_HEX,
  getEdgeColorForPartColor,
  isDarkColorHex,
  isRubberPart,
  PARTS_CATALOG,
} from '../catalog/partsCatalog';
import { computeAssembly, resolveCoaxialDriveTarget } from '../engine/kinematicsSolver';
import { computeTimelineAssembly, type MotionTimelineTrack } from '../engine/motionTimeline';
import { applySimpleGravityPass, STUDIO_FLOOR_Y } from '../engine/simpleGravity';
import type { AssemblyComputeResult, PlacedPart, SolvedScene } from '../types/cad';
import { getPartAccentMeshes, getPartGeometry } from './partGeometries';
import { liveViewportCamera } from './viewportCameraRef';

export type StudioBackdrop = 'studio_white' | 'studio_gray' | 'studio_dark' | 'transparent';
export type StudioCameraAngle = 'current' | 'auto_iso' | 'front' | 'top' | 'side';
export type StudioVideoAnimation =
  | 'motion'
  | 'turntable'
  | 'motion_turntable'
  | 'timeline'
  | 'timeline_turntable';

export interface StudioImageOptions {
  width: number;
  height: number;
  backdrop: StudioBackdrop;
  cameraAngle: StudioCameraAngle;
  showEdges: boolean;
  shadows: boolean;
  exposure?: number;
  physicalTransmission?: boolean;
  gravityEnabled?: boolean;
}

export interface StudioVideoOptions {
  width: number;
  height: number;
  backdrop: Exclude<StudioBackdrop, 'transparent'>;
  cameraAngle: StudioCameraAngle;
  animationMode: StudioVideoAnimation;
  durationSec: number;
  fps: number;
  showEdges: boolean;
  shadows: boolean;
  exposure?: number;
  physicalTransmission?: boolean;
  gravityEnabled?: boolean;
  timelineTracks?: MotionTimelineTrack[];
}

export interface StudioImageResult {
  dataUrl: string;
  blob: Blob;
  width: number;
  height: number;
}

export interface StudioVideoResult {
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
  width: number;
  height: number;
}

const BACKDROP_CONFIG: Record<
  StudioBackdrop,
  { bgHex: string | null; floorHex: string; floorOpacity: number; rimColor: string }
> = {
  studio_white: {
    bgHex: '#eceff3',
    floorHex: '#f2f4f7',
    floorOpacity: 0.96,
    rimColor: '#cbd5e1',
  },
  studio_gray: {
    bgHex: '#d8dde4',
    floorHex: '#e1e5eb',
    floorOpacity: 0.94,
    rimColor: '#e2e8f0',
  },
  studio_dark: {
    bgHex: '#121316',
    floorHex: '#1b1d22',
    floorOpacity: 0.95,
    rimColor: '#fca5a5',
  },
  transparent: {
    bgHex: null,
    floorHex: '#000000',
    floorOpacity: 0.2,
    rimColor: '#ffffff',
  },
};

interface StudioRig {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  partMeshes: Map<string, THREE.Mesh>;
  envTarget: THREE.WebGLRenderTarget;
  pmrem: THREE.PMREMGenerator;
  disposables: { dispose: () => void }[];
  assemblyCenter: THREE.Vector3;
  baseCameraOffset: THREE.Vector3;
  baseTarget: THREE.Vector3;
  dispose: () => void;
}

function buildStudioRig(
  parts: Record<string, PlacedPart>,
  initialSolvedScene: SolvedScene,
  width: number,
  height: number,
  backdrop: StudioBackdrop,
  cameraAngle: StudioCameraAngle,
  showEdges: boolean,
  shadows: boolean,
  exposure?: number,
  physicalTransmission = true,
): StudioRig {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    preserveDrawingBuffer: true,
    alpha: true,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure ?? (backdrop === 'studio_dark' ? 0.88 : 0.82);
  renderer.shadowMap.enabled = shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const cfg = BACKDROP_CONFIG[backdrop];
  if (cfg.bgHex) {
    scene.background = new THREE.Color(cfg.bgHex);
  } else {
    renderer.setClearColor(0x000000, 0);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envTarget = pmrem.fromScene(roomEnv, 0.04);
  roomEnv.dispose();
  scene.environment = envTarget.texture;
  scene.environmentIntensity = backdrop === 'studio_dark' ? 0.35 : 0.42;

  const disposables: { dispose: () => void }[] = [];
  const edgeGeoCache = new Map<string, THREE.EdgesGeometry>();

  const assemblyGroup = new THREE.Group();
  scene.add(assemblyGroup);

  const partMeshes = new Map<string, THREE.Mesh>();
  const assemblyBox = new THREE.Box3();
  let hasMeshes = false;

  for (const part of Object.values(parts)) {
    const def = PARTS_CATALOG[part.partTypeId];
    const solved = initialSolvedScene[part.instanceId];
    if (!def || !solved) continue;

    const geom = getPartGeometry(part.partTypeId);
    const rubber = isRubberPart(def);
    const colorOpt = COLOR_BY_HEX[part.color.toUpperCase()];
    const isTrans = !rubber && Boolean(colorOpt?.transparent);
    const useTransmission = isTrans && physicalTransmission;
    const mat = useTransmission
      ? new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(colorOpt?.code === 'TCL' ? '#ffffff' : part.color).lerp(
            new THREE.Color('#ffffff'),
            0.35,
          ),
          attenuationColor: new THREE.Color(part.color),
          attenuationDistance: 10,
          transmission: colorOpt?.code === 'TCL' ? 0.92 : 0.78,
          thickness: 6.0,
          ior: 1.52,
          roughness: 0.06,
          metalness: 0.0,
          clearcoat: 1.0,
          clearcoatRoughness: 0.05,
          envMapIntensity: 0.85,
          transparent: false,
          depthWrite: true,
        })
      : new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(part.color),
          roughness: rubber ? 0.92 : isTrans ? 0.08 : 0.28,
          metalness: rubber ? 0.0 : 0.02,
          clearcoat: rubber ? 0 : isTrans ? 0.9 : 0.38,
          clearcoatRoughness: rubber ? 0.9 : isTrans ? 0.06 : 0.24,
          envMapIntensity: rubber ? 0.2 : isTrans ? 0.65 : 0.45,
          transparent: isTrans,
          opacity: isTrans ? (colorOpt?.opacity ?? 0.62) : 1,
          depthWrite: true,
        });
    disposables.push(mat);

    const mesh = new THREE.Mesh(geom, mat);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(solved.worldMatrix);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;

    const accents = getPartAccentMeshes(part.partTypeId);
    for (const acc of accents) {
      const accMat = new THREE.MeshStandardMaterial({
        color: acc.color,
        roughness: acc.roughness ?? 0.45,
        metalness: acc.metalness ?? 0.05,
        envMapIntensity: 0.35,
      });
      disposables.push(accMat);
      const accMesh = new THREE.Mesh(acc.geometry, accMat);
      accMesh.castShadow = shadows;
      accMesh.receiveShadow = shadows;
      mesh.add(accMesh);
    }

    if (showEdges) {
      let edgeGeo = edgeGeoCache.get(part.partTypeId);
      if (!edgeGeo) {
        edgeGeo = new THREE.EdgesGeometry(geom, 42);
        edgeGeoCache.set(part.partTypeId, edgeGeo);
        disposables.push(edgeGeo);
      }
      const resolvedColor =
        rubber && part.color.toUpperCase() === '#1B2A34' ? '#20252a' : part.color;
      const edgeMat = new THREE.LineBasicMaterial({
        color: getEdgeColorForPartColor(resolvedColor),
        transparent: true,
        opacity: isDarkColorHex(resolvedColor) ? (rubber ? 0.35 : 0.55) : (rubber ? 0.18 : 0.24),
      });
      disposables.push(edgeMat);
      mesh.add(new THREE.LineSegments(edgeGeo, edgeMat));
    }

    assemblyGroup.add(mesh);
    partMeshes.set(part.instanceId, mesh);

    geom.computeBoundingBox();
    if (geom.boundingBox) {
      const partBox = geom.boundingBox.clone().applyMatrix4(solved.worldMatrix);
      assemblyBox.union(partBox);
      hasMeshes = true;
    }
  }

  const assemblyCenter = new THREE.Vector3(0, 0, 0);
  const sphereRadius = hasMeshes
    ? Math.max(18, assemblyBox.getBoundingSphere(new THREE.Sphere()).radius)
    : 45;
  if (hasMeshes) {
    assemblyBox.getCenter(assemblyCenter);
  }
  const floorY = hasMeshes ? assemblyBox.min.y - 0.15 : -24;

  // Balanced 3-point Studio Lighting (prevents overexposure on white/LBG LEGO bricks)
  const hemi = new THREE.HemisphereLight(
    '#f8fafc',
    '#94a3b8',
    backdrop === 'studio_dark' ? 0.22 : 0.28,
  );
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight('#fffaf2', 1.15);
  const shadowSpan = Math.max(85, sphereRadius * 2.2);
  keyLight.position.set(
    assemblyCenter.x + shadowSpan * 0.85,
    assemblyCenter.y + shadowSpan * 1.45,
    assemblyCenter.z + shadowSpan * 0.95,
  );
  keyLight.target.position.copy(assemblyCenter);
  keyLight.castShadow = shadows;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.bias = -0.0003;
  keyLight.shadow.normalBias = 0.025;
  keyLight.shadow.camera.left = -shadowSpan;
  keyLight.shadow.camera.right = shadowSpan;
  keyLight.shadow.camera.top = shadowSpan;
  keyLight.shadow.camera.bottom = -shadowSpan;
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = shadowSpan * 5;
  scene.add(keyLight);
  scene.add(keyLight.target);

  const fillLight = new THREE.DirectionalLight('#e2e8f0', 0.28);
  fillLight.position.set(
    assemblyCenter.x - shadowSpan * 1.1,
    assemblyCenter.y + shadowSpan * 0.6,
    assemblyCenter.z + shadowSpan * 0.4,
  );
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(cfg.rimColor, 0.35);
  rimLight.position.set(
    assemblyCenter.x - shadowSpan * 0.5,
    assemblyCenter.y + shadowSpan * 0.9,
    assemblyCenter.z - shadowSpan * 1.2,
  );
  scene.add(rimLight);

  // Studio floor catching crisp soft shadow
  const floorGeo = new THREE.PlaneGeometry(shadowSpan * 10, shadowSpan * 10);
  disposables.push(floorGeo);
  const floorMat =
    backdrop === 'transparent'
      ? new THREE.ShadowMaterial({ opacity: 0.22 })
      : new THREE.MeshStandardMaterial({
          color: cfg.floorHex,
          roughness: 0.92,
          metalness: 0.02,
          transparent: true,
          opacity: cfg.floorOpacity,
        });
  disposables.push(floorMat);
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.set(assemblyCenter.x, floorY, assemblyCenter.z);
  floorMesh.receiveShadow = shadows;
  scene.add(floorMesh);

  // Framing camera
  const fov = cameraAngle === 'current' ? liveViewportCamera.fov : 35;
  const camera = new THREE.PerspectiveCamera(fov, width / height, 0.5, 4000);
  const baseTarget = new THREE.Vector3();
  const basePos = new THREE.Vector3();

  if (cameraAngle === 'current') {
    basePos.set(...liveViewportCamera.position);
    baseTarget.set(...liveViewportCamera.target);
  } else {
    baseTarget.copy(assemblyCenter);
    const halfFovRad = (fov * Math.PI) / 360;
    const aspect = width / height;
    const fitSin = Math.sin(halfFovRad) * Math.min(1, aspect);
    const dist = (sphereRadius / Math.max(0.15, fitSin)) * 1.15;

    const dir =
      cameraAngle === 'front'
        ? new THREE.Vector3(0, 0.12, 1)
        : cameraAngle === 'top'
          ? new THREE.Vector3(0, 1, 0.08)
          : cameraAngle === 'side'
            ? new THREE.Vector3(1, 0.15, 0)
            : new THREE.Vector3(0.65, 0.52, 1.0);
    dir.normalize();
    basePos.copy(baseTarget).addScaledVector(dir, dist);
  }

  camera.position.copy(basePos);
  camera.lookAt(baseTarget);
  camera.updateMatrixWorld();

  const baseCameraOffset = basePos.clone().sub(baseTarget);

  const dispose = () => {
    for (const d of disposables) {
      d.dispose();
    }
    envTarget.dispose();
    pmrem.dispose();
    renderer.dispose();
  };

  return {
    renderer,
    scene,
    camera,
    partMeshes,
    envTarget,
    pmrem,
    disposables,
    assemblyCenter,
    baseCameraOffset,
    baseTarget,
    dispose,
  };
}

export async function renderStudioImage(
  parts: Record<string, PlacedPart>,
  solvedScene: SolvedScene,
  options: StudioImageOptions,
): Promise<StudioImageResult> {
  const rig = buildStudioRig(
    parts,
    solvedScene,
    options.width,
    options.height,
    options.backdrop,
    options.cameraAngle,
    options.showEdges,
    options.shadows,
    options.exposure,
    options.physicalTransmission ?? true,
  );
  try {
    rig.renderer.render(rig.scene, rig.camera);
    const canvas = rig.renderer.domElement;
    const dataUrl = canvas.toDataURL('image/png');
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('PNGエンコードに失敗しました'))),
        'image/png',
      );
    });
    return {
      dataUrl,
      blob,
      width: options.width,
      height: options.height,
    };
  } finally {
    rig.dispose();
  }
}

function pickRecorderMimeType(): { mimeType: string; extension: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('お使いのブラウザは動画録画 (MediaRecorder) に対応していません');
  }
  const candidates: { mimeType: string; extension: 'mp4' | 'webm' }[] = [
    { mimeType: 'video/webm;codecs=vp9', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
    { mimeType: 'video/mp4;codecs=avc1', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: '', extension: 'webm' };
}

function computeStudioVideoFrameInternal(
  parts: Record<string, PlacedPart>,
  options: Pick<StudioVideoOptions, 'animationMode' | 'timelineTracks' | 'gravityEnabled'>,
  timeSec: number,
  prevRawResult?: AssemblyComputeResult | null,
): { rawResult: AssemblyComputeResult; finalResult: AssemblyComputeResult } {
  const isTimeline =
    options.animationMode === 'timeline' || options.animationMode === 'timeline_turntable';
  let rawResult: AssemblyComputeResult;
  let lockedInstanceIds: Set<string> | undefined;

  if (isTimeline) {
    const tracks = options.timelineTracks ?? [];
    lockedInstanceIds = new Set(
      tracks.filter((t) => t.enabled !== false).map((t) => t.instanceId),
    );
    rawResult = computeTimelineAssembly(parts, tracks, timeSec, PARTS_CATALOG, {
      prevResult: timeSec > 0 ? (prevRawResult ?? null) : null,
    });
  } else if (
    options.animationMode === 'motion' ||
    options.animationMode === 'motion_turntable'
  ) {
    if (prevRawResult && timeSec > 0) {
      const skipWarmIds = new Set<string>();
      for (const [id, p] of Object.entries(parts)) {
        const def = PARTS_CATALOG[p.partTypeId];
        const hasGear = Boolean(def?.connectors.some((c) => c.type === 'GEAR'));
        if (p.driver?.enabled || hasGear) {
          skipWarmIds.add(id);
          const driveTarget = resolveCoaxialDriveTarget(
            id,
            parts,
            PARTS_CATALOG,
            prevRawResult.solvedScene,
          );
          if (driveTarget) skipWarmIds.add(driveTarget);
        }
      }
      const warmOverrides: Record<string, { angleOffset?: number; slideOffset?: number }> = {};
      for (const [id, p] of Object.entries(parts)) {
        if (!p.parentConnection || skipWarmIds.has(id)) continue;
        warmOverrides[id] = {
          angleOffset: prevRawResult.activeAnglesRad[id] ?? p.parentConnection.angleOffset,
          slideOffset: prevRawResult.activeSlidesMm[id] ?? p.parentConnection.slideOffset,
        };
      }
      const warmRes = computeAssembly(parts, PARTS_CATALOG, {
        timeSec,
        seedBranches: false,
        initialStateOverrides: warmOverrides,
        maxIterations: 15,
      });
      rawResult =
        warmRes.residualErrorMm <= 0.05
          ? warmRes
          : computeAssembly(parts, PARTS_CATALOG, {
              timeSec,
              seedBranches: true,
            });
    } else {
      rawResult = computeAssembly(parts, PARTS_CATALOG, {
        timeSec,
        seedBranches: true,
      });
    }
  } else {
    // turntable only: evaluate static pose at t = 0
    rawResult = computeAssembly(parts, PARTS_CATALOG, {
      timeSec: 0,
      seedBranches: true,
    });
  }

  const finalResult = options.gravityEnabled
    ? applySimpleGravityPass(parts, PARTS_CATALOG, rawResult, {
        floorY: STUDIO_FLOOR_Y,
        lockedInstanceIds,
      })
    : rawResult;

  return { rawResult, finalResult };
}

/**
 * Evaluates a single frame for studio image or video rendering,
 * optionally applying Level-1 Simple Gravity on top of kinematics/timeline.
 */
export function computeStudioVideoFrame(
  parts: Record<string, PlacedPart>,
  options: Pick<StudioVideoOptions, 'animationMode' | 'timelineTracks' | 'gravityEnabled'>,
  timeSec: number,
  prevMotionResult?: AssemblyComputeResult | null,
): AssemblyComputeResult {
  return computeStudioVideoFrameInternal(parts, options, timeSec, prevMotionResult).finalResult;
}

export async function renderStudioVideo(
  parts: Record<string, PlacedPart>,
  options: StudioVideoOptions,
  onProgress?: (progress01: number) => void,
  abortSignal?: AbortSignal,
): Promise<StudioVideoResult> {
  const initialFrame = computeStudioVideoFrameInternal(parts, options, 0, null);
  const rig = buildStudioRig(
    parts,
    initialFrame.finalResult.solvedScene,
    options.width,
    options.height,
    options.backdrop,
    options.cameraAngle,
    options.showEdges,
    options.shadows,
    options.exposure,
    options.physicalTransmission ?? true,
  );

  const canvas = rig.renderer.domElement;
  if (typeof canvas.captureStream !== 'function') {
    rig.dispose();
    throw new Error('お使いのブラウザは canvas.captureStream に対応していません');
  }

  const { mimeType, extension } = pickRecorderMimeType();
  const stream = canvas.captureStream(options.fps);
  const recorder = mimeType
    ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 })
    : new MediaRecorder(stream, { videoBitsPerSecond: 6_000_000 });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const stopPromise = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error('動画エンコード中にエラーが発生しました'));
  });

  const safeDurationSec = Math.max(
    0.5,
    Math.min(120, Number.isFinite(options.durationSec) ? options.durationSec : 5),
  );
  const totalFrames = Math.max(1, Math.round(safeDurationSec * options.fps));
  const frameIntervalMs = 1000 / options.fps;
  const upAxis = new THREE.Vector3(0, 1, 0);
  let prevRawMotionResult: AssemblyComputeResult | null = initialFrame.rawResult;

  try {
    recorder.start(150);

    for (let frame = 0; frame < totalFrames; frame++) {
      if (abortSignal?.aborted) {
        throw new Error('レンダリングをキャンセルしました');
      }

      const progress = frame / totalFrames;
      const timeSec = frame / options.fps;

      const isTimeline =
        options.animationMode === 'timeline' || options.animationMode === 'timeline_turntable';
      const isTurntable =
        options.animationMode === 'turntable' ||
        options.animationMode === 'motion_turntable' ||
        options.animationMode === 'timeline_turntable';

      if (
        isTimeline ||
        options.animationMode === 'motion' ||
        options.animationMode === 'motion_turntable'
      ) {
        const framePair = computeStudioVideoFrameInternal(
          parts,
          options,
          timeSec,
          timeSec > 0 ? prevRawMotionResult : null,
        );
        prevRawMotionResult = framePair.rawResult;
        const solved = framePair.finalResult.solvedScene;
        for (const [id, mesh] of rig.partMeshes) {
          const s = solved[id];
          if (s) {
            mesh.matrix.copy(s.worldMatrix);
          }
        }
      }

      if (isTurntable) {
        const orbitAngle = progress * Math.PI * 2;
        const rotatedOffset = rig.baseCameraOffset.clone().applyAxisAngle(upAxis, orbitAngle);
        rig.camera.position.copy(rig.baseTarget).add(rotatedOffset);
        rig.camera.lookAt(rig.baseTarget);
        rig.camera.updateMatrixWorld();
      }

      rig.renderer.render(rig.scene, rig.camera);
      onProgress?.((frame + 1) / totalFrames);

      await new Promise<void>((r) => setTimeout(r, Math.max(4, Math.round(frameIntervalMs * 0.6))));
    }

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    await stopPromise;

    const finalMime = recorder.mimeType || mimeType || 'video/webm';
    const blob = new Blob(chunks, { type: finalMime });
    return {
      blob,
      mimeType: finalMime,
      extension: finalMime.includes('mp4') ? 'mp4' : extension,
      width: options.width,
      height: options.height,
    };
  } finally {
    if (recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // ignore cleanup stop errors
      }
    }
    for (const track of stream.getTracks()) {
      track.stop();
    }
    rig.dispose();
  }
}
