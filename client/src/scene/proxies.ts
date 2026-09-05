import * as THREE from "three";
import type { Furniture } from "../../../shared/scene";

// Parametric stand-ins sized from the item's footprint. Group origin is the footprint
// centre on the floor; local +z is the item's front (rotation 0 faces south).

function mat(color: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.02, ...extra });
}
function box(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
function cyl(r: number, h: number, m: THREE.Material, x = 0, y = 0, z = 0, rTop = r) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, r, h, 24), m);
  mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

export function buildProxy(item: Furniture): THREE.Group {
  const g = new THREE.Group();
  const { w, d, h } = item.size;
  const m = mat(item.color);
  const dark = mat(darken(item.color, 0.7));
  const leg = mat("#3a3a3a");

  switch (item.category) {
    case "sofa":
    case "armchair": {
      const seatH = Math.min(0.45, h * 0.55);
      const arm = Math.min(0.2, w * 0.12);
      g.add(box(w, seatH, d, m));
      g.add(box(w, h, Math.min(0.22, d * 0.3), dark, 0, 0, -d / 2 + Math.min(0.11, d * 0.15)));
      g.add(box(arm, seatH + 0.2, d, dark, -w / 2 + arm / 2));
      g.add(box(arm, seatH + 0.2, d, dark, w / 2 - arm / 2));
      break;
    }
    case "chair": {
      const seatH = Math.min(0.45, h * 0.5);
      g.add(box(w, 0.05, d, m, 0, seatH - 0.05));
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const)
        g.add(cyl(0.02, seatH - 0.05, leg, (sx * (w / 2 - 0.03)), 0, sz * (d / 2 - 0.03)));
      g.add(box(w, h - seatH, 0.04, dark, 0, seatH, -d / 2 + 0.02));
      break;
    }
    case "table":
    case "desk":
    case "coffee_table": {
      g.add(box(w, 0.04, d, m, 0, h - 0.04));
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const)
        g.add(cyl(0.025, h - 0.04, leg, sx * (w / 2 - 0.06), 0, sz * (d / 2 - 0.06)));
      break;
    }
    case "bed": {
      g.add(box(w, 0.2, d, dark));
      g.add(box(w - 0.04, Math.max(0.15, h - 0.2), d - 0.04, m, 0, 0.2));
      g.add(box(w, h + 0.5, 0.06, dark, 0, 0, -d / 2 + 0.03));
      break;
    }
    case "bookshelf": {
      g.add(box(w, h, d, m));
      const shelves = Math.max(2, Math.round(h / 0.4));
      for (let i = 1; i < shelves; i++) g.add(box(w - 0.04, 0.02, d, dark, 0, (h / shelves) * i - 0.01, 0.005));
      break;
    }
    case "tv": {
      const standH = 0.5;
      g.add(cyl(0.12, 0.02, leg));
      g.add(box(0.05, standH, 0.05, leg, 0, 0.02));
      g.add(box(w, h, Math.max(0.03, d), mat("#0c0c0e", { roughness: 0.3, metalness: 0.4 }), 0, standH));
      break;
    }
    case "rug": {
      const r = box(w, Math.max(0.01, h), d, mat(item.color, { roughness: 1 }));
      r.castShadow = false;
      g.add(r);
      break;
    }
    case "plant": {
      const potH = Math.min(0.35, h * 0.3);
      g.add(cyl(Math.min(w, d) / 2 * 0.8, potH, mat("#8a5a3c"), 0, 0, 0, Math.min(w, d) / 2 * 0.9));
      const foliage = new THREE.Mesh(new THREE.SphereGeometry(Math.max(w, d) / 2, 16, 12), mat(item.color, { roughness: 0.9 }));
      foliage.position.y = potH + (h - potH) / 2;
      foliage.scale.y = (h - potH) / Math.max(w, d);
      foliage.castShadow = true;
      g.add(foliage);
      break;
    }
    case "lamp_floor":
    case "lamp_table": {
      const shadeH = Math.min(0.3, h * 0.25);
      g.add(cyl(Math.min(w, d) / 2 * 0.7, 0.02, leg));
      g.add(cyl(0.015, h - shadeH, mat("#b9974a", { metalness: 0.6, roughness: 0.4 })));
      g.add(cyl(Math.min(w, d) / 2, shadeH, mat(item.color, { roughness: 0.9, side: THREE.DoubleSide }), 0, h - shadeH, 0, Math.min(w, d) / 2 * 0.7));
      break;
    }
    default:
      g.add(box(w, h, d, m));
  }
  g.traverse((o) => { o.userData.itemId = item.id; });
  return g;
}

function darken(hex: string, k: number): string {
  const c = new THREE.Color(hex);
  return "#" + c.multiplyScalar(k).getHexString();
}
