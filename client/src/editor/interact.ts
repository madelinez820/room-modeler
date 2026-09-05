import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { store } from "../state";
import type { FurnitureLayer } from "../scene/furniture";

const FLOOR = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

/** Half extents of a rotated footprint, for clamping inside the room. */
export function footprintHalf(size: { w: number; d: number }, rotationDeg: number) {
  const r = THREE.MathUtils.degToRad(rotationDeg);
  const c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
  return { hx: (size.w / 2) * c + (size.d / 2) * s, hz: (size.w / 2) * s + (size.d / 2) * c };
}

export function clampToRoom(id: string, pos: { x: number; z: number }) {
  const item = store.item(id);
  if (!item) return pos;
  const { width, depth } = store.scene.room;
  const { hx, hz } = footprintHalf(item.size, item.rotation);
  return {
    x: hx * 2 > width ? width / 2 : Math.min(width - hx, Math.max(hx, pos.x)),
    z: hz * 2 > depth ? depth / 2 : Math.min(depth - hz, Math.max(hz, pos.z)),
  };
}

export function setupInteraction(opts: {
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  furniture: FurnitureLayer;
  lights: () => THREE.Group;
}) {
  const { canvas, camera, controls, furniture } = opts;
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let drag: { id: string; offset: THREE.Vector3; moved: boolean; start: { x: number; y: number } } | null = null;
  let pendingLight: string | null = null;
  let downAt = { x: 0, y: 0 };

  function castAt(ev: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
  }
  function floorPoint(): THREE.Vector3 | null {
    const p = new THREE.Vector3();
    return ray.ray.intersectPlane(FLOOR, p) ? p : null;
  }
  function nearestLight(pos: { x: number; z: number }, maxDist = 0.5): string | null {
    let best: { id: string; d: number } | null = null;
    for (const l of store.scene.lights) {
      const d = Math.hypot(l.position.x - pos.x, l.position.z - pos.z);
      if (d <= maxDist && (!best || d < best.d)) best = { id: l.id, d };
    }
    return best?.id ?? null;
  }
  function pick(objects: THREE.Object3D[], key: "itemId" | "lightId"): string | null {
    const hits = ray.intersectObjects(objects, true);
    for (const hit of hits) {
      let o: THREE.Object3D | null = hit.object;
      while (o) { if (o.userData[key]) return o.userData[key] as string; o = o.parent; }
    }
    return null;
  }

  canvas.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    castAt(ev);
    downAt = { x: ev.clientX, y: ev.clientY };
    const itemId = pick(furniture.pickables, "itemId");
    if (itemId) {
      store.select(itemId);
      const item = store.item(itemId)!;
      // Clicking a lamp item toggles the light that sits on it.
      pendingLight = item.category.startsWith("lamp") ? nearestLight(item.position) : null;
      const p = floorPoint();
      if (p) {
        drag = { id: itemId, offset: new THREE.Vector3(item.position.x - p.x, 0, item.position.z - p.z), moved: false, start: downAt };
        controls.enabled = false;
        canvas.setPointerCapture(ev.pointerId);
      }
      return;
    }
    pendingLight = pick([opts.lights()], "lightId");
  });

  canvas.addEventListener("pointermove", (ev) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(ev.clientX - drag.start.x, ev.clientY - drag.start.y) < 3) return;
    drag.moved = true;
    castAt(ev);
    const p = floorPoint();
    if (!p) return;
    const pos = clampToRoom(drag.id, { x: p.x + drag.offset.x, z: p.z + drag.offset.z });
    store.setTransform(drag.id, pos);
  });

  const end = (ev: PointerEvent) => {
    const clicked = Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y) < 4;
    if (drag) {
      controls.enabled = !store.photoView;
      if (canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
      drag = null;
      if (clicked && pendingLight) store.toggleLight(pendingLight);
      pendingLight = null;
      return;
    }
    if (clicked && pendingLight) store.toggleLight(pendingLight);
    else if (clicked) store.select(null);
    pendingLight = null;
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);

  window.addEventListener("keydown", (ev) => {
    const t = ev.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
    const id = store.selectedId;
    if (ev.key === "Escape") { store.select(null); return; }
    if (!id) return;
    const item = store.item(id)!;
    const step = ev.shiftKey ? 0.25 : 0.05;
    switch (ev.key) {
      case "r": case "R": {
        const rot = item.rotation + (ev.shiftKey ? -15 : 15);
        store.setTransform(id, clampToRoom(id, item.position), rot);
        break;
      }
      case "Delete": case "Backspace": store.removeItem(id); break;
      case "ArrowLeft": store.setTransform(id, clampToRoom(id, { x: item.position.x - step, z: item.position.z })); break;
      case "ArrowRight": store.setTransform(id, clampToRoom(id, { x: item.position.x + step, z: item.position.z })); break;
      case "ArrowUp": store.setTransform(id, clampToRoom(id, { x: item.position.x, z: item.position.z - step })); break;
      case "ArrowDown": store.setTransform(id, clampToRoom(id, { x: item.position.x, z: item.position.z + step })); break;
      default: return;
    }
    ev.preventDefault();
  });
}
