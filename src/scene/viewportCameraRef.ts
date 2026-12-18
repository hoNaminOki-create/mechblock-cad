import type * as THREE from 'three';

export interface LiveViewportCameraState {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export const liveViewportCamera: LiveViewportCameraState = {
  position: [55, 45, 125],
  target: [0, 0, 8],
  fov: 38,
};

export function updateLiveViewportCamera(
  camera: THREE.Camera,
  target?: THREE.Vector3 | null,
): void {
  liveViewportCamera.position = [
    camera.position.x,
    camera.position.y,
    camera.position.z,
  ];
  if (target) {
    liveViewportCamera.target = [target.x, target.y, target.z];
  }
  if ('fov' in camera && typeof (camera as THREE.PerspectiveCamera).fov === 'number') {
    liveViewportCamera.fov = (camera as THREE.PerspectiveCamera).fov;
  }
}
