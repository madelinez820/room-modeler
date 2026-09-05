import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { store } from "./state";

/**
 * Photo view: put the camera where the photo was taken, letterbox the canvas to the
 * photo's aspect ratio and overlay the photo so the reconstruction can be compared.
 */
export class PhotoView {
  private saved: { pos: THREE.Vector3; target: THREE.Vector3; fov: number } | null = null;
  private aspect = 4 / 3;
  onCameraChange: () => void = () => {};

  constructor(
    private camera: THREE.PerspectiveCamera,
    private controls: OrbitControls,
    private overlay: HTMLImageElement,
    private resize: () => void,
  ) {
    overlay.addEventListener("load", () => { this.aspect = overlay.naturalWidth / overlay.naturalHeight; this.resize(); });
  }

  get active() { return store.photoView; }

  enter() {
    if (this.active) return;
    this.saved = { pos: this.camera.position.clone(), target: this.controls.target.clone(), fov: this.camera.fov };
    this.applyCamera();
    this.controls.enabled = false;
    this.onCameraChange();
    if (store.project.photo) { this.overlay.src = store.project.photo; this.overlay.hidden = false; }
    store.setPhotoView(true);
    this.resize();
  }

  exit() {
    if (!this.active) return;
    this.overlay.hidden = true;
    if (this.saved) {
      this.camera.position.copy(this.saved.pos);
      this.controls.target.copy(this.saved.target);
      this.camera.fov = this.saved.fov;
      this.camera.updateProjectionMatrix();
    }
    this.controls.enabled = true;
    this.onCameraChange();
    store.setPhotoView(false);
    this.resize();
  }

  /** Re-apply scene.camera (e.g. after a new analysis) while staying in photo view. */
  applyCamera() {
    const c = store.scene.camera;
    this.camera.position.set(c.position.x, c.position.y, c.position.z);
    this.controls.target.set(c.target.x, c.target.y, c.target.z);
    this.camera.lookAt(this.controls.target);
    this.camera.fov = c.fov;
    this.camera.updateProjectionMatrix();
    this.onCameraChange();
  }

  setOpacity(v: number) { this.overlay.style.opacity = String(v); }

  /** Viewport rect for the canvas: full area normally, letterboxed to the photo in photo view. */
  viewport(availW: number, availH: number): { x: number; y: number; w: number; h: number } {
    if (!this.active) return { x: 0, y: 0, w: availW, h: availH };
    let w = availW, h = availW / this.aspect;
    if (h > availH) { h = availH; w = availH * this.aspect; }
    return { x: (availW - w) / 2, y: (availH - h) / 2, w, h };
  }
}
