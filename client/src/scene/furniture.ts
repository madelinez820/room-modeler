import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { Furniture } from "../../../shared/scene";
import { buildProxy } from "./proxies";
import { makeLabel } from "./labels";

const loader = new GLTFLoader();
const glbCache = new Map<string, Promise<THREE.Group>>();

function loadGlb(url: string): Promise<THREE.Group> {
  if (!glbCache.has(url)) {
    glbCache.set(url, loader.loadAsync(url).then((gltf) => {
      gltf.scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; }
      });
      return gltf.scene;
    }));
  }
  return glbCache.get(url)!;
}

/** Wrap a loaded GLB so it fits the item's size, sits on the floor and is centred. */
function fitModel(src: THREE.Group, item: Furniture): THREE.Group {
  const model = src.clone(true);
  const bb = new THREE.Box3().setFromObject(model);
  const size = bb.getSize(new THREE.Vector3());
  const target = item.size;
  // Uniform scale chosen on the item's dominant axis so proportions survive.
  const ratios = [target.w / (size.x || 1), target.h / (size.y || 1), target.d / (size.z || 1)];
  const dominant = [target.w, target.h, target.d].indexOf(Math.max(target.w, target.h, target.d));
  const s = ratios[dominant] ?? 1;
  model.scale.setScalar(s);
  const bb2 = new THREE.Box3().setFromObject(model);
  const c = bb2.getCenter(new THREE.Vector3());
  model.position.set(-c.x, -bb2.min.y, -c.z);
  const g = new THREE.Group();
  g.add(model);
  return g;
}

/** Owns one Group per furniture item; swaps proxy -> GLB when a model URL exists. */
export class FurnitureLayer {
  readonly root = new THREE.Group();
  private groups = new Map<string, THREE.Group>();
  private helper = new THREE.BoxHelper(new THREE.Object3D(), 0xffc94d);
  private labels = new Map<string, THREE.Sprite>();
  private labelsOn = false;

  constructor() {
    this.root.name = "furniture";
    this.helper.visible = false;
    this.root.add(this.helper);
  }

  /** Rebuild everything from the scene (structural changes are rare enough). */
  sync(items: Furniture[]) {
    for (const g of this.groups.values()) this.root.remove(g);
    this.groups.clear();
    this.labels.clear();
    for (const item of items) {
      const g = new THREE.Group();
      g.name = item.id;
      g.userData.itemId = item.id;
      g.add(buildProxy(item));
      const label = makeLabel(item.label);
      label.position.set(0, item.size.h + 0.2, 0);
      label.visible = this.labelsOn;
      g.add(label);
      this.labels.set(item.id, label);
      this.applyTransform(g, item);
      this.root.add(g);
      this.groups.set(item.id, g);
      if (item.model) {
        loadGlb(item.model.url).then((src) => {
          if (this.groups.get(item.id) !== g) return; // stale
          g.clear();
          const fitted = fitModel(src, item);
          fitted.traverse((o) => { o.userData.itemId = item.id; });
          g.add(fitted);
          const label = this.labels.get(item.id);
          if (label) g.add(label);
          this.refreshHelper();
        }).catch((err) => console.warn(`GLB failed for ${item.id}, keeping proxy`, err));
      }
    }
    this.refreshHelper();
  }

  updateTransform(item: Furniture) {
    const g = this.groups.get(item.id);
    if (g) { this.applyTransform(g, item); this.refreshHelper(); }
  }

  private applyTransform(g: THREE.Group, item: Furniture) {
    g.position.set(item.position.x, 0, item.position.z);
    g.rotation.y = THREE.MathUtils.degToRad(item.rotation);
  }

  private selectedId: string | null = null;
  setSelected(id: string | null) {
    this.selectedId = id;
    this.refreshHelper();
  }
  private refreshHelper() {
    const g = this.selectedId ? this.groups.get(this.selectedId) : undefined;
    if (!g) { this.helper.visible = false; return; }
    this.helper.setFromObject(g);
    this.helper.visible = true;
  }

  /** Show/hide the floating name labels (always shown in render snapshots). */
  setLabels(on: boolean) {
    this.labelsOn = on;
    for (const l of this.labels.values()) l.visible = on;
  }
  get labelsVisible() { return this.labelsOn; }

  /** Objects to raycast against (excludes the selection helper). */
  get pickables(): THREE.Object3D[] { return [...this.groups.values()]; }
}
