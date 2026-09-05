import type * as THREE from "three";

/** Render the current view and return it as a JPEG data URL (read back synchronously). */
export function snapshot(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, quality = 0.92): string {
  renderer.render(scene, camera);
  return renderer.domElement.toDataURL("image/jpeg", quality);
}
