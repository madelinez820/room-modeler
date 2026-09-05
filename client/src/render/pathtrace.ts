import * as THREE from "three";
import { WebGLPathTracer } from "three-gpu-pathtracer";

/**
 * Progressive path tracing when the view is idle. The tracer rasterises while it waits
 * (renderDelay) and while paused, so interaction stays responsive; scene edits rebuild
 * the BVH after a short debounce.
 */
export class PathTraceController {
  readonly pt: WebGLPathTracer;
  private enabled = false;
  private rebuildTimer: number | undefined;
  private needsScene = true;
  private lastError: string | null = null;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.Camera) {
    const pt = new WebGLPathTracer(renderer);
    pt.bounces = 5;
    pt.filterGlossyFactor = 0.5;
    pt.minSamples = 2;
    pt.renderDelay = 300;
    pt.fadeDuration = 250;
    pt.dynamicLowRes = true;
    pt.lowResScale = 0.25;
    pt.renderScale = 0.7;
    pt.tiles.set(2, 2);
    pt.rasterizeScene = true;
    pt.renderToCanvas = true;
    pt.synchronizeRenderSize = true;
    this.pt = pt;
  }

  get isEnabled() { return this.enabled; }
  get samples() { return this.enabled ? this.pt.samples : 0; }
  get error() { return this.lastError; }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (on) this.needsScene = true;
  }

  /** Geometry/material/light change: rebuild after the edit settles. */
  sceneChanged(debounceMs = 250) {
    if (!this.enabled) return;
    this.pt.pausePathTracing = true;
    window.clearTimeout(this.rebuildTimer);
    this.rebuildTimer = window.setTimeout(() => { this.needsScene = true; this.pt.pausePathTracing = false; }, debounceMs);
  }

  /** Camera moved (orbit, photo view, resize). Wall cutaway depends on the camera, so rebuild too. */
  cameraChanged() {
    if (!this.enabled) return;
    this.sceneChanged(200);
  }

  maxSamples = 600;
  /** Hook run before every raster render and before (re)building the traced scene. */
  beforeRender: () => void = () => {};
  /** The tracer needs stronger analytic lights than the rasteriser for a similar exposure. */
  lightBoost = 2.2;
  /** Set by the app when the shell carries photo textures (which already contain the light). */
  texturedShell = false;

  /** setScene with lights/emissives temporarily boosted; the tracer copies their values, raster keeps the originals. */
  private buildScene() {
    const touched: { obj: THREE.Light | THREE.MeshStandardMaterial; prop: "intensity" | "emissiveIntensity"; value: number }[] = [];
    const boost = this.texturedShell ? 1.1 : this.lightBoost;
    const paneBoost = this.texturedShell ? 1.0 : 1.5;
    this.scene.traverse((o) => {
      if ((o as THREE.Light).isLight && "intensity" in o) {
        const l = o as THREE.Light;
        touched.push({ obj: l, prop: "intensity", value: l.intensity });
        l.intensity *= boost;
      }
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && (o as THREE.Mesh).isMesh && m.emissiveIntensity > 0 && o.userData.windowPane) {
        touched.push({ obj: m, prop: "emissiveIntensity", value: m.emissiveIntensity });
        m.emissiveIntensity *= paneBoost;
      }
    });
    try { this.pt.setScene(this.scene, this.camera); }
    finally { for (const t of touched) (t.obj as unknown as Record<string, number>)[t.prop] = t.value; }
    this.needsScene = false;
  }

  /** One frame: raster when disabled, otherwise let the tracer decide. */
  tick() {
    this.beforeRender();
    if (!this.enabled) { this.renderer.render(this.scene, this.camera); return; }
    try {
      if (this.needsScene) this.buildScene();
      if (this.pt.samples >= this.maxSamples && !this.pt.pausePathTracing) return; // converged; keep the frame
      this.pt.renderSample();
    } catch (err) {
      this.lastError = (err as Error).message;
      console.warn("path tracer disabled:", err);
      this.enabled = false;
      this.renderer.render(this.scene, this.camera);
    }
  }

  /** Render `n` samples right now (for snapshots); falls back to raster if disabled. */
  renderNow(n = 32) {
    this.beforeRender();
    if (!this.enabled) { this.renderer.render(this.scene, this.camera); return; }
    if (this.needsScene) this.buildScene();
    // No delay and no fade: the synchronous loop has ~0 wall-clock delta, which would keep
    // the traced quad at opacity 0 and leave the raster fallback on the canvas.
    const delay = this.pt.renderDelay, paused = this.pt.pausePathTracing, fade = this.pt.fadeDuration;
    this.pt.renderDelay = 0;
    this.pt.fadeDuration = 0;
    this.pt.pausePathTracing = false;
    this.pt.updateCamera();
    for (let i = 0; i < n; i++) this.pt.renderSample();
    this.pt.renderDelay = delay;
    this.pt.fadeDuration = fade;
    this.pt.pausePathTracing = paused;
  }
}
