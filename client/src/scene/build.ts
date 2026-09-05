import * as THREE from "three";
import type { Scene, Opening, Light, Wall } from "../../../shared/scene";
import { shellSurfaces, surfaceGeometry, surfacePoint, type Surface, type SurfaceId } from "../shell/surfaces";

export const WALL_T = 0.12;

/** Baked photo textures per shell surface (set by the baker; undefined = flat colour). */
export type ShellTextures = Partial<Record<SurfaceId, THREE.Texture>> & { ceilingColor?: string };

/** Static room shell: floor, ceiling, walls with openings cut out, frames/glass/doors. */
export function buildRoom(scene: Scene, textures: ShellTextures = {}): THREE.Group {
  const g = new THREE.Group();
  g.name = "room";
  const { width: W, depth: D, height: H } = scene.room;

  for (const s of shellSurfaces(scene.room)) {
    const wallId = s.id === "floor" || s.id === "ceiling" ? null : s.id;
    const isWall = wallId !== null;
    const holes = isWall
      ? scene.openings.filter((o) => o.wall === s.id).map((o) => ({
          u0: clamp(o.offset, 0, s.length), u1: clamp(o.offset + o.width, 0, s.length),
          v0: clamp(o.sill, 0, s.height), v1: clamp(o.sill + o.height, 0, s.height),
        })).filter((h) => h.u1 > h.u0 && h.v1 > h.v0)
      : [];
    const base = s.id === "floor" ? scene.room.floor.color : s.id === "ceiling" ? (textures.ceilingColor ?? "#f5f3ee") : scene.room.wall.color;
    const map = wallId || s.id === "floor" ? textures[s.id] : undefined;
    if (map) { map.repeat.set(1 / s.length, 1 / s.height); map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping; map.needsUpdate = true; }
    const mat = new THREE.MeshStandardMaterial({
      color: map ? "#ffffff" : base, map: map ?? null,
      roughness: s.id === "floor" ? 0.6 : 0.92, side: THREE.DoubleSide,
      // The ceiling is lit only from below; a little self-emission keeps it the photo's tone.
      ...(s.id === "ceiling" && textures.ceilingColor ? { emissive: textures.ceilingColor, emissiveIntensity: 0.55 } : {}),
    });
    const mesh = new THREE.Mesh(surfaceGeometry(s, holes), mat);
    mesh.receiveShadow = true;
    mesh.castShadow = isWall;
    if (wallId) {
      const wallGroup = new THREE.Group();
      wallGroup.name = `wall-${s.id}`;
      wallGroup.userData.normal = s.normal.clone().negate(); // outward, for the cutaway test
      wallGroup.userData.center = surfacePoint(s, s.length / 2, s.height / 2);
      wallGroup.add(mesh);
      const f = frame(wallId, W, D, H);
      for (const o of scene.openings.filter((x) => x.wall === s.id)) {
        const u0 = clamp(o.offset, 0, f.len), u1 = clamp(o.offset + o.width, 0, f.len);
        if (u1 > u0) wallGroup.add(buildOpening(f, { ...o, u0, u1 }, Math.min(H, o.sill + o.height), textures[s.id], s));
      }
      g.add(wallGroup);
    } else {
      mesh.name = s.id;
      g.add(mesh);
    }
  }
  return g;
}

interface WallFrame { len: number; normal: THREE.Vector3; center: THREE.Vector3; toWorld: (u: number, y: number, t: number) => THREE.Vector3; rotY: number }

function frame(wall: Wall, W: number, D: number, H: number): WallFrame {
  // u runs along the wall, t is outward thickness offset (0 = inner face).
  switch (wall) {
    case "north": return { len: W, normal: new THREE.Vector3(0, 0, -1), center: new THREE.Vector3(W / 2, H / 2, 0), toWorld: (u, y, t) => new THREE.Vector3(u, y, -t), rotY: 0 };
    case "south": return { len: W, normal: new THREE.Vector3(0, 0, 1), center: new THREE.Vector3(W / 2, H / 2, D), toWorld: (u, y, t) => new THREE.Vector3(u, y, D + t), rotY: 0 };
    case "west": return { len: D, normal: new THREE.Vector3(-1, 0, 0), center: new THREE.Vector3(0, H / 2, D / 2), toWorld: (u, y, t) => new THREE.Vector3(-t, y, u), rotY: Math.PI / 2 };
    case "east": return { len: D, normal: new THREE.Vector3(1, 0, 0), center: new THREE.Vector3(W, H / 2, D / 2), toWorld: (u, y, t) => new THREE.Vector3(W + t, y, u), rotY: Math.PI / 2 };
  }
}

function slab(f: WallFrame, u0: number, u1: number, y0: number, y1: number, m: THREE.Material, thickness = WALL_T, tOffset = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(u1 - u0, y1 - y0, thickness), m);
  mesh.position.copy(f.toWorld((u0 + u1) / 2, (y0 + y1) / 2, tOffset + thickness / 2));
  mesh.rotation.y = f.rotY;
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

function buildOpening(f: WallFrame, o: Opening & { u0: number; u1: number }, top: number, wallTex?: THREE.Texture, surface?: Surface): THREE.Group {
  const g = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: o.kind === "door" ? "#8b6a4a" : "#ffffff", roughness: 0.35 });
  const fw = 0.05;
  // jambs + head (+ sill for windows)
  g.add(slab(f, o.u0, o.u0 + fw, o.sill, top, frameMat, WALL_T + 0.02, -0.01));
  g.add(slab(f, o.u1 - fw, o.u1, o.sill, top, frameMat, WALL_T + 0.02, -0.01));
  g.add(slab(f, o.u0, o.u1, top - fw, top, frameMat, WALL_T + 0.02, -0.01));
  if (o.kind === "window") {
    g.add(slab(f, o.u0, o.u1, o.sill, o.sill + fw, frameMat, WALL_T + 0.04, -0.02));
    // Daylight pane. With a baked wall texture the pane shows the photo's actual view and
    // glows with it (an area light for the path tracer); otherwise a sky tint.
    let glass: THREE.MeshStandardMaterial;
    if (wallTex && surface) {
      const view = wallTex.clone();
      view.repeat.set((o.u1 - o.u0 - 2 * fw) / surface.length, (top - o.sill - 2 * fw) / surface.height);
      view.offset.set((o.u0 + fw) / surface.length, (o.sill + fw) / surface.height);
      view.needsUpdate = true;
      // Semi-transparent so sun and sky still enter for the path tracer; the emissive view makes it glow.
      glass = new THREE.MeshStandardMaterial({ map: view, emissiveMap: view, emissive: "#ffffff", emissiveIntensity: 2.0, roughness: 0.15, metalness: 0.05, transparent: true, opacity: 0.55 });
    } else {
      glass = new THREE.MeshStandardMaterial({ color: "#bcd6ec", emissive: "#cfe4f7", emissiveIntensity: 0.9, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.85 });
    }
    const pane = slab(f, o.u0 + fw, o.u1 - fw, o.sill + fw, top - fw, glass, 0.01, WALL_T / 2);
    pane.castShadow = false;
    pane.userData.windowPane = true;
    g.add(pane);
  } else {
    const leaf = new THREE.MeshStandardMaterial({ color: "#a37b58", roughness: 0.55 });
    g.add(slab(f, o.u0 + fw, o.u1 - fw, 0, top - fw, leaf, 0.04, WALL_T / 2));
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 8), new THREE.MeshStandardMaterial({ color: "#d4b46a", metalness: 0.8, roughness: 0.3 }));
    knob.position.copy(f.toWorld(o.u1 - fw - 0.08, 1.0, WALL_T / 2 - 0.03));
    g.add(knob);
  }
  return g;
}

/** Light fixtures + the point lights they drive, plus daylight through the windows. */
export function buildLights(scene: Scene, textures: ShellTextures = {}): THREE.Group {
  const g = new THREE.Group();
  g.name = "lights";
  for (const l of scene.lights) g.add(buildLight(l, scene.room.height));
  const { width: W, depth: D, height: H } = scene.room;
  const windows = scene.openings.filter((o) => o.kind === "window");
  for (const o of windows.slice(0, 2)) {
    // Sun low outside the window, shining diagonally into the room.
    const f = frame(o.wall, W, D, H);
    const u = o.offset + o.width / 2;
    // Photo-baked walls already contain the real sunlight, so the synthetic sun is dimmed when textured.
    const textured = Boolean(textures.floor || textures.north || textures.east || textures.west || textures.south);
    const sun = new THREE.DirectionalLight("#fff1dc", (windows.length > 1 ? 2.4 : 3.5) * (textured ? 0.45 : 1));
    sun.position.copy(f.toWorld(u, o.sill + o.height * 0.9, 3));
    sun.position.add(new THREE.Vector3(f.rotY === 0 ? 1.2 : 0, 1.2, f.rotY === 0 ? 0 : 1.2));
    sun.target.position.set(W / 2, 0, D / 2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    const cam = sun.shadow.camera;
    const r = Math.max(W, D) * 0.8;
    cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r; cam.near = 0.1; cam.far = 20;
    g.add(sun, sun.target);
  }
  return g;
}

function buildLight(l: Light, roomH: number): THREE.Group {
  const g = new THREE.Group();
  g.position.set(l.position.x, l.position.y, l.position.z);
  const emissive = new THREE.MeshStandardMaterial({ color: "#fff2d6", emissive: "#ffd9a0", emissiveIntensity: l.on ? 2.5 : 0, roughness: 0.6 });
  const shade = new THREE.MeshStandardMaterial({ color: "#2b2b2b", roughness: 0.5, side: THREE.DoubleSide });
  switch (l.kind) {
    case "pendant": {
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, roomH - l.position.y, 6), shade);
      cord.position.y = (roomH - l.position.y) / 2;
      g.add(cord);
      const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.18, 0.16, 24, 1, true), shade);
      g.add(dome);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 8), emissive);
      bulb.position.y = -0.05;
      g.add(bulb);
      break;
    }
    case "ceiling": {
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.04, 24), emissive);
      g.add(disc);
      break;
    }
    case "wall": {
      g.add(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.08), emissive));
      break;
    }
    default: {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), emissive);
      g.add(bulb);
    }
  }
  const pl = new THREE.PointLight("#ffe4bd", l.on ? 40 : 0, 12, 2);
  pl.castShadow = true;
  pl.shadow.mapSize.set(1024, 1024);
  pl.shadow.bias = -0.0005;
  pl.shadow.normalBias = 0.03;
  pl.position.y = l.kind === "pendant" ? -0.08 : 0;
  g.add(pl);
  g.traverse((o) => { o.userData.lightId = l.id; });
  return g;
}

function clamp(v: number, lo: number, hi: number) { return Math.min(hi, Math.max(lo, v)); }
