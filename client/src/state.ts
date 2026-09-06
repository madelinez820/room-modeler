import { SceneSchema, type Scene, type Furniture } from "../../shared/scene";

export interface Layout { name: string; scene: Scene; savedAt: number }
export interface RenderEntry { url: string; layout: string; at: number; prompt?: string }
export interface VideoEntry { url: string; master?: string; layout: string; at: number; source: string; costUsd?: number }
export interface Project {
  photo?: string;          // JPEG data URL, downscaled
  photoEmpty?: string;     // the photo with furniture erased (for shell textures)
  hint?: string;           // user-supplied scale hint
  detected?: Scene;        // immutable reconstruction result
  current: Scene;          // what the editor shows
  layouts: Layout[];
  renders: RenderEntry[];
  videos: VideoEntry[];
}

export type StoreEvent = "scene" | "transform" | "selection" | "project";
type Handler = (payload?: unknown) => void;

const KEY = "roomModeler.project.v1";

export const EMPTY_SCENE: Scene = {
  version: 1, units: "m",
  room: { width: 4, depth: 4, height: 2.6, floor: { color: "#b8926a", material: "oak" }, wall: { color: "#efe9df" } },
  openings: [], furniture: [], lights: [],
  camera: { position: { x: 3.5, y: 1.5, z: 3.8 }, target: { x: 2, y: 1, z: 1.5 }, fov: 60 },
  notes: [],
};

export class Store {
  project: Project = { current: structuredClone(EMPTY_SCENE), layouts: [], renders: [], videos: [] };
  selectedId: string | null = null;
  photoView = false;
  private handlers = new Map<StoreEvent, Set<Handler>>();
  private saveTimer: number | undefined;

  constructor() { this.load(); }

  get scene(): Scene { return this.project.current; }

  on(ev: StoreEvent, fn: Handler): () => void {
    if (!this.handlers.has(ev)) this.handlers.set(ev, new Set());
    this.handlers.get(ev)!.add(fn);
    return () => this.handlers.get(ev)!.delete(fn);
  }
  private emit(ev: StoreEvent, payload?: unknown) { this.handlers.get(ev)?.forEach((fn) => fn(payload)); }

  // ---- persistence -------------------------------------------------------
  private load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const p = JSON.parse(raw) as Project;
      const cur = SceneSchema.safeParse(p.current);
      if (!cur.success) return;
      this.project = { ...p, current: cur.data, layouts: p.layouts ?? [], renders: p.renders ?? [], videos: p.videos ?? [] };
    } catch { /* corrupt or unavailable storage: start fresh */ }
  }
  private save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.project)); } catch { /* quota or private mode */ }
  }
  private saveSoon() {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.save(), 250);
  }

  // ---- scene -------------------------------------------------------------
  replaceScene(scene: Scene) {
    this.project.current = scene;
    if (this.selectedId && !scene.furniture.some((f) => f.id === this.selectedId)) this.select(null);
    this.save();
    this.emit("scene");
  }
  /** Structural change (add/remove/resize/room dims): rebuilds the 3D scene. */
  mutate(fn: (s: Scene) => void) {
    fn(this.project.current);
    this.save();
    this.emit("scene");
  }
  /** Position/rotation only: updates the mesh transform without a rebuild. */
  setTransform(id: string, position: { x: number; z: number }, rotation?: number) {
    const item = this.item(id);
    if (!item) return;
    item.position = position;
    if (rotation !== undefined) item.rotation = ((rotation % 360) + 360) % 360;
    this.saveSoon();
    this.emit("transform", id);
  }
  item(id: string | null): Furniture | undefined {
    return id ? this.scene.furniture.find((f) => f.id === id) : undefined;
  }
  select(id: string | null) {
    if (this.selectedId === id) return;
    this.selectedId = id;
    this.emit("selection", id);
  }
  removeItem(id: string) {
    this.mutate((s) => { s.furniture = s.furniture.filter((f) => f.id !== id); });
    if (this.selectedId === id) this.select(null);
  }
  toggleLight(id: string) {
    this.mutate((s) => { const l = s.lights.find((x) => x.id === id); if (l) l.on = !l.on; });
  }
  setPhotoView(on: boolean) {
    this.photoView = on;
    this.emit("project");
  }

  // ---- project -----------------------------------------------------------
  setPhoto(dataUrl: string | undefined, hint?: string) {
    this.project.photo = dataUrl;
    if (hint !== undefined) this.project.hint = hint;
    this.save();
    this.emit("project");
  }
  setPhotoEmpty(dataUrl: string | undefined) {
    this.project.photoEmpty = dataUrl;
    this.save();
    this.emit("project");
  }
  setDetected(scene: Scene) {
    this.project.detected = structuredClone(scene);
    this.project.photoEmpty = undefined;
    this.project.layouts = [];
    this.project.renders = [];
    this.replaceScene(structuredClone(scene));
    this.emit("project");
  }
  resetToDetected() {
    if (this.project.detected) this.replaceScene(structuredClone(this.project.detected));
  }
  saveLayout(name: string) {
    const layout: Layout = { name, scene: structuredClone(this.scene), savedAt: Date.now() };
    const i = this.project.layouts.findIndex((l) => l.name === name);
    if (i >= 0) this.project.layouts[i] = layout; else this.project.layouts.push(layout);
    this.save();
    this.emit("project");
  }
  /** Layouts are arrangements; the camera belongs to the photo, so the current one is kept. */
  loadLayout(name: string) {
    const l = this.project.layouts.find((x) => x.name === name);
    if (l) this.replaceScene({ ...structuredClone(l.scene), camera: structuredClone(this.scene.camera) });
  }
  deleteLayout(name: string) {
    this.project.layouts = this.project.layouts.filter((l) => l.name !== name);
    this.save();
    this.emit("project");
  }
  addRender(entry: RenderEntry) {
    this.project.renders.unshift(entry);
    this.save();
    this.emit("project");
  }
  addVideo(entry: VideoEntry) {
    this.project.videos.unshift(entry);
    this.save();
    this.emit("project");
  }
  clear() {
    this.project = { current: structuredClone(EMPTY_SCENE), layouts: [], renders: [], videos: [] };
    this.select(null);
    this.save();
    this.emit("scene");
    this.emit("project");
  }
}

export const store = new Store();
