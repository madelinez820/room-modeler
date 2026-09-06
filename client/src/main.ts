import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { makeSky } from "./scene/sky";
import { PathTraceController } from "./render/pathtrace";
import { DEFAULT_SIZE, SceneSchema, type Category } from "../../shared/scene";
import { store } from "./state";
import { buildRoom, buildLights } from "./scene/build";
import { FurnitureLayer } from "./scene/furniture";
import { setupInteraction } from "./editor/interact";
import { PhotoView } from "./photoOverlay";
import { snapshot } from "./snapshot";
import { mountPanel } from "./ui/panel";
import * as api from "./api";
import { bboxMask, cropDataUrl, downscaleImage, loadImage, urlToDataUrl } from "./util/image";
import { bakeShell, ceilingColorFrom } from "./shell/bake";
import type { ShellTextures } from "./scene/build";
import { fitCamera } from "./poseFit";

const stage = document.getElementById("stage")!;
const canvas = document.getElementById("view") as HTMLCanvasElement;
const overlay = document.getElementById("overlay") as HTMLImageElement;
const panelEl = document.getElementById("panel")!;

// ---- renderer / scene ------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color("#0f1114");
scene.environment = makeSky();
scene.environmentIntensity = 0.45;
scene.add(new THREE.HemisphereLight("#ffffff", "#b9a891", 0.7));
scene.add(new THREE.AmbientLight("#ffffff", 0.45));

const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 100);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI / 2 - 0.02;

const tracer = new PathTraceController(renderer, scene, camera);
controls.addEventListener("change", () => tracer.cameraChanged());

const furniture = new FurnitureLayer();
scene.add(furniture.root);
let roomGroup: THREE.Group = new THREE.Group();
let lightsGroup: THREE.Group = new THREE.Group();

// ---- photo-baked shell textures ---------------------------------------------
let emptyImg: HTMLImageElement | null = null;   // furniture-erased photo, once loaded
let shellTex: ShellTextures = {};
let shellKey = "";
let textured = true;

function shellTextures(): ShellTextures {
  if (!textured || !emptyImg) return {};
  const key = JSON.stringify([store.scene.camera, store.scene.room, emptyImg.src.length]);
  if (key !== shellKey) {
    const t0 = performance.now();
    shellTex = bakeShell(store.scene, emptyImg);
    shellTex.ceilingColor = ceilingColorFrom(emptyImg);
    shellKey = key;
    console.log(`[bake] ${Object.keys(shellTex).join(",")} in ${Math.round(performance.now() - t0)} ms`);
  }
  return shellTex;
}

async function loadEmptyPhoto() {
  const url = store.project.photoEmpty;
  emptyImg = url ? await loadImage(url) : null;
  shellKey = "";
  rebuild();
}

/** Erase the furniture from the photo (once, ~$0.05), bake the shell textures, rebuild. */
async function textureRoom(mode: "mask" | "prompt" = "prompt"): Promise<string> {
  const { photo, detected } = store.project;
  if (!photo || !detected) throw new Error("analyze a photo first");
  let note = "using cached erased photo";
  if (!store.project.photoEmpty) {
    const floorStanding = detected.furniture.filter((f) => f.category !== "shelf");
    const mask = await bboxMask(photo, floorStanding.flatMap((f) => (f.bbox ? [f.bbox] : [])), 0.02);
    const res = await api.eraseFurniture(photo, mask, floorStanding.map((f) => f.label), detected.room.floor.material, mode);
    store.setPhotoEmpty(await urlToDataUrl(res.url));
    note = `furniture erased with ${res.model}${res.cached ? " (cached)" : ` ($${res.costUsd.toFixed(2)})`}`;
  }
  textured = true;
  await loadEmptyPhoto();
  return `${note}; baked ${Object.keys(shellTex).join(", ")}`;
}

function rebuild() {
  scene.remove(roomGroup, lightsGroup);
  const tex = shellTextures();
  tracer.texturedShell = Boolean(tex.floor || tex.north || tex.south || tex.east || tex.west);
  roomGroup = buildRoom(store.scene, tex);
  lightsGroup = buildLights(store.scene, tex);
  scene.add(roomGroup, lightsGroup);
  furniture.sync(store.scene.furniture);
  tracer.sceneChanged(50);
}

function frameCamera() {
  const { width: W, depth: D, height: H } = store.scene.room;
  controls.target.set(W / 2, H * 0.35, D / 2);
  const dist = Math.max(W, D) * 1.35;
  camera.position.set(W / 2 + dist * 0.55, H + dist * 0.55, D / 2 + dist * 0.75);
  camera.fov = 50;
  camera.updateProjectionMatrix();
  controls.update();
  tracer.cameraChanged();
}

// ---- photo view + resize ---------------------------------------------------
const photoView = new PhotoView(camera, controls, overlay, resize);
photoView.onCameraChange = () => tracer.cameraChanged();

function resize() {
  const r = stage.getBoundingClientRect();
  const v = photoView.viewport(r.width, r.height);
  renderer.setSize(v.w, v.h);
  canvas.style.left = `${v.x}px`;
  canvas.style.top = `${v.y}px`;
  overlay.style.left = `${v.x}px`;
  overlay.style.top = `${v.y}px`;
  overlay.style.width = `${v.w}px`;
  overlay.style.height = `${v.h}px`;
  camera.aspect = v.w / v.h;
  camera.updateProjectionMatrix();
  tracer.cameraChanged();
}
window.addEventListener("resize", resize);

// ---- store wiring ----------------------------------------------------------
store.on("scene", rebuild);
store.on("transform", (id) => { const item = store.item(id as string); if (item) furniture.updateTransform(item); tracer.sceneChanged(); });
store.on("selection", (id) => furniture.setSelected(id as string | null));

setupInteraction({ canvas, camera, controls, furniture, lights: () => lightsGroup });

// ---- actions ---------------------------------------------------------------
const panel = mountPanel(panelEl, {
  async analyze() {
    const { photo, hint } = store.project;
    if (!photo) throw new Error("upload a photo first");
    const detected = await api.analyzePhoto(photo, hint ?? "");
    store.setDetected(detected);
    await refitCamera();
    photoView.exit();
    frameCamera();
  },
  refitCamera,
  async makeVideo(sourceUrl, opts, onProgress) {
    const image = await api.urlToDataUrl(sourceUrl);
    const layout = store.project.layouts.at(-1)?.name ?? "current";
    const { jobId, clipCount } = await api.startVideo(image, { ...opts, layout });
    const t0 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 3000));
      const job = await api.videoStatus(jobId);
      const elapsed = Math.round((Date.now() - t0) / 1000);
      onProgress(`Walkthrough: ${job.step} of ${clipCount} clips · ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`);
      if (job.status === "done" && job.url) { store.addVideo({ url: job.url, master: job.master, layout, at: Date.now(), source: sourceUrl, costUsd: job.costUsd }); return; }
      if (job.status === "error") throw new Error(job.error ?? "video job failed");
    }
  },
  async render(style, model, resolution) {
    const { photo } = store.project;
    if (!photo) throw new Error("upload and analyze a photo first");
    const shot = await snapshotForRender();
    const lightsOn = store.scene.lights.filter((l) => l.on).map((l) => `${l.kind} ${l.id}`);
    const lightsOff = store.scene.lights.filter((l) => !l.on).map((l) => `${l.kind} ${l.id}`);
    const layoutName = store.project.layouts.at(-1)?.name ?? "current";
    const crops = await furnitureCrops();
    const framing = await frameCoverage();
    // Only a large piece that is out of the photo's view blocks the render; small out-of-view
    // items (rugs, books, candle holders) are simply left out of the request.
    const area = (id: string) => { const f = store.item(id)!; return f.size.w * f.size.d; };
    const hidden = framing.filter((f) => f.coverage < 0.15);
    const blocking = hidden.filter((f) => area(f.id) > 1.0);
    if (blocking.length) throw new Error(`${blocking.map((f) => f.label).join(", ")}: not visible from the photo's viewpoint (behind or beside the camera). Move it into view — check in Photo view with the overlay at 0 — then render.`);
    const dropped = new Set(hidden.map((f) => f.id));
    const sceneForRender = { ...store.scene, furniture: store.scene.furniture.filter((f) => !dropped.has(f.id)) };
    const cropsForRender = crops.filter((c) => !hidden.some((h) => h.label === c.label));
    const partial = framing.filter((f) => f.coverage >= 0.15 && f.coverage < 0.7).map((f) => `${f.label} (${Math.round(f.coverage * 100)}% in frame)`);
    const img = await loadImage(photo);
    const res = await api.renderLayout({ photo, snapshot: shot, scene: sceneForRender, detected: store.project.detected, photoEmpty: store.project.photoEmpty, crops: cropsForRender, partial, aspect: nearestAspect(img.naturalWidth / img.naturalHeight), resolution, lightsOn, lightsOff, style: style || undefined, layout: layoutName, model });
    store.addRender({ url: res.url, layout: layoutName, at: Date.now(), prompt: res.prompt });
  },
  async meshAll() {
    const { photo } = store.project;
    if (!photo) throw new Error("no photo to crop from");
    const todo = store.scene.furniture.filter((f) => f.bbox && !f.model);
    let n = 0;
    for (const item of todo) {
      panel.setStatus(`Generating 3D ${++n}/${todo.length}: ${item.label}…`);
      const crop = await cropDataUrl(photo, item.bbox!);
      const res = await api.meshFromImage(crop, item.label);
      store.mutate((s) => { const f = s.furniture.find((x) => x.id === item.id); if (f) f.model = { url: res.url, source: "photo" }; });
    }
  },
  async addFromText(prompt, category, label) {
    const res = await api.meshFromText(prompt);
    addItem(category, label, { url: res.url, source: "text" });
  },
  async addFromPhoto(file, category, label) {
    const img = await downscaleImage(file, 1024);
    const res = await api.meshFromImage(img, label);
    addItem(category, label, { url: res.url, source: "photo" });
  },
  setPhotoView(on) { if (on) photoView.enter(); else photoView.exit(); },
  setOverlayOpacity(v) { photoView.setOpacity(v); },
  setLabels(on) { furniture.setLabels(on); tracer.sceneChanged(50); },
  labelsOn() { return furniture.labelsVisible; },
  setPathTracing(on) { tracer.setEnabled(on); },
  pathTracingOn() { return tracer.isEnabled; },
  textureRoom,
  setTextured(on) { textured = on; rebuild(); },
  texturedOn() { return textured && !!emptyImg; },
  frameCamera,
  async loadSample() {
    const res = await fetch("/samples/living-room.scene.json");
    const scene = SceneSchema.parse(await res.json());
    store.setDetected(scene);
    frameCamera();
  },
});

/** Closest aspect-ratio label the image model accepts, so the render keeps the photo's framing. */
function nearestAspect(ratio: number): string {
  const options: [string, number][] = [["21:9", 21 / 9], ["16:9", 16 / 9], ["3:2", 1.5], ["4:3", 4 / 3], ["5:4", 1.25], ["1:1", 1], ["4:5", 0.8], ["3:4", 0.75], ["2:3", 2 / 3], ["9:16", 9 / 16]];
  return options.reduce((best, o) => (Math.abs(Math.log(o[1] / ratio)) < Math.abs(Math.log(best[1] / ratio)) ? o : best))[0];
}

/** How much of each item's 3D box projects inside the photo camera's frame (0..1). */
async function frameCoverage(): Promise<{ id: string; label: string; coverage: number }[]> {
  const cam = await photoCamera();
  const v = new THREE.Vector3();
  return store.scene.furniture.map((f) => {
    const r = THREE.MathUtils.degToRad(f.rotation), cs = Math.cos(r), sn = Math.sin(r);
    let inside = 0, total = 0;
    // sample a 5×5×3 grid of the item's box
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) for (let k = 0; k < 3; k++) {
      const lx = ((i / 4) - 0.5) * f.size.w, lz = ((j / 4) - 0.5) * f.size.d, y = (k / 2) * f.size.h;
      v.set(f.position.x + lx * cs + lz * sn, y, f.position.z - lx * sn + lz * cs).project(cam);
      total++;
      if (v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1) inside++;
    }
    return { id: f.id, label: f.label, coverage: inside / total };
  });
}

/** Crops of the current items that were detected in the photo (largest first, capped), as appearance references. */
async function furnitureCrops(max = 6): Promise<{ label: string; image: string }[]> {
  const { photo } = store.project;
  if (!photo) return [];
  const items = store.scene.furniture
    .filter((f) => f.bbox && f.category !== "rug")
    .sort((a, b) => b.bbox!.w * b.bbox!.h - a.bbox!.w * a.bbox!.h)
    .slice(0, max);
  const out: { label: string; image: string }[] = [];
  for (const f of items) out.push({ label: f.label, image: await cropDataUrl(photo, f.bbox!, 0.03) });
  return out;
}

/** Replace the model's camera guess with one fitted to the detected bboxes (both current and detected scenes). */
async function refitCamera(): Promise<string> {
  const { photo } = store.project;
  if (!photo) throw new Error("no photo");
  const img = await loadImage(photo);
  // Fit against the reconstruction (items where they were photographed), not the edited layout.
  const res = fitCamera(store.project.detected ?? store.scene, img.naturalWidth / img.naturalHeight);
  if (!res) throw new Error("not enough detected items with bboxes to fit a camera");
  const note = `Camera refit from ${res.points} bbox points: reprojection error ${res.errorBefore.toFixed(4)} → ${res.errorAfter.toFixed(4)}`;
  store.mutate((s) => { s.camera = res.camera; if (!s.notes.some((n) => n.startsWith("Camera refit"))) s.notes.push(note); });
  if (store.project.detected) store.project.detected.camera = res.camera;
  if (photoView.active) photoView.applyCamera();
  return note;
}

/** Aspect ratio of the uploaded photo (cached). */
let photoAspectCache: { src: string; aspect: number } | null = null;
async function photoAspect(): Promise<number> {
  const src = store.project.photo;
  if (!src) return camera.aspect;
  if (photoAspectCache?.src !== src) {
    const img = await loadImage(src);
    photoAspectCache = { src, aspect: img.naturalWidth / img.naturalHeight };
  }
  return photoAspectCache.aspect;
}

/** Camera matching scene.camera at the photo's aspect (what the photo — and the render mockup — see). */
async function photoCamera(): Promise<THREE.PerspectiveCamera> {
  const c = store.scene.camera;
  const cam = new THREE.PerspectiveCamera(c.fov, await photoAspect(), 0.05, 100);
  cam.position.set(c.position.x, c.position.y, c.position.z);
  cam.lookAt(c.target.x, c.target.y, c.target.z);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return cam;
}

/**
 * The mockup for the image model: ALWAYS rendered from the photo's viewpoint at the photo's
 * aspect, whatever the on-screen view is; flat shell, labels on, no helpers/overlay.
 */
async function snapshotForRender(): Promise<string> {
  const cam = await photoCamera();
  const wasSelected = store.selectedId;
  const labelsWere = furniture.labelsVisible;
  const texturedWas = textured;
  const size = renderer.getSize(new THREE.Vector2());
  const long = 1200;
  const W = cam.aspect >= 1 ? long : Math.round(long * cam.aspect);
  const H = cam.aspect >= 1 ? Math.round(long / cam.aspect) : long;
  store.select(null);
  textured = false;
  rebuild();
  furniture.setLabels(true);
  updateVisibility(cam, true);
  renderer.setSize(W, H, false);
  renderer.render(scene, cam);
  const shot = renderer.domElement.toDataURL("image/jpeg", 0.92);
  renderer.setSize(size.x, size.y, false);
  textured = texturedWas;
  rebuild();
  furniture.setLabels(labelsWere);
  store.select(wasSelected);
  updateVisibility();
  tracer.sceneChanged(50);
  return shot;
}

function addItem(category: Category, label: string, model: { url: string; source: "photo" | "text" }) {
  const id = `${category}_${Date.now().toString(36)}`;
  const { width, depth } = store.scene.room;
  store.mutate((s) => s.furniture.push({ id, category, label, size: { ...DEFAULT_SIZE[category] }, position: { x: width / 2, z: depth / 2 }, rotation: 0, color: "#8d8d8d", model }));
  store.select(id);
}

// ---- loop ------------------------------------------------------------------
const tmp = new THREE.Vector3();
/** Cut away walls the camera is outside of (photo view too: photographer in a doorway); ceiling only in photo view. */
function updateVisibility(cam: THREE.Camera = camera, inside: boolean = photoView.active) {
  for (const child of roomGroup.children) {
    if (child.name === "ceiling") { child.visible = inside; continue; }
    const n = child.userData.normal as THREE.Vector3 | undefined;
    const c = child.userData.center as THREE.Vector3 | undefined;
    if (n && c) child.visible = tmp.copy(cam.position).sub(c).dot(n) <= 0;
  }
}
tracer.beforeRender = () => updateVisibility();

function animate() {
  controls.update();
  tracer.tick();
  if (tracer.isEnabled) {
    hud.hidden = false;
    hud.textContent = `path tracing · ${tracer.samples} samples`;
  } else if (!hud.hidden) hud.hidden = true;
  requestAnimationFrame(animate);
}
const hud = document.createElement("div");
hud.id = "hud";
hud.hidden = true;
stage.appendChild(hud);

rebuild();
frameCamera();
resize();
tracer.setEnabled(true);
animate();
if (store.project.photoEmpty) void loadEmptyPhoto();
store.on("project", () => { if ((store.project.photoEmpty ?? "") !== (emptyImg?.src ?? "")) void loadEmptyPhoto(); });

// Dev aid: inspect/drive the scene from the browser console.
Object.assign(window, { __rm: { scene, camera, controls, store, resize, api, snapshotForRender, refitCamera, tracer, textureRoom, furnitureCrops } });
