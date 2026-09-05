import * as THREE from "three";
import type { Scene } from "../../../shared/scene";
import { shellSurfaces, surfacePoint } from "./surfaces";
import type { ShellTextures } from "../scene/build";

/**
 * Projective texturing: for every texel of every shell surface, project its world point
 * through the fitted photo camera and sample the (furniture-erased) photo. Texels the photo
 * does not see keep the surface's base colour; the boundary is feathered over a few texels.
 */
/** Average colour of the photo's top strip — the real ceiling tone, used instead of baking the ceiling. */
export function ceilingColorFrom(photo: HTMLImageElement): string {
  const c = document.createElement("canvas");
  c.width = 32; c.height = 4;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(photo, photo.naturalWidth * 0.2, 0, photo.naturalWidth * 0.6, photo.naturalHeight * 0.06, 0, 0, 32, 4);
  const d = ctx.getImageData(0, 0, 32, 4).data;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]!; g += d[i + 1]!; b += d[i + 2]!; }
  const n = d.length / 4;
  return "#" + [r, g, b].map((v) => Math.round(v / n).toString(16).padStart(2, "0")).join("");
}

export function bakeShell(scene: Scene, photo: HTMLImageElement, opts = { pxPerMetre: 200, maxSize: 1024, feather: 8 }): ShellTextures {
  const pw = photo.naturalWidth, ph = photo.naturalHeight;
  const pc = document.createElement("canvas");
  pc.width = pw; pc.height = ph;
  const pctx = pc.getContext("2d")!;
  pctx.drawImage(photo, 0, 0);
  const px = pctx.getImageData(0, 0, pw, ph).data;

  const c = scene.camera;
  const cam = new THREE.PerspectiveCamera(c.fov, pw / ph, 0.05, 100);
  cam.position.set(c.position.x, c.position.y, c.position.z);
  cam.lookAt(c.target.x, c.target.y, c.target.z);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();

  const out: ShellTextures = {};
  const world = new THREE.Vector3();
  for (const s of shellSurfaces(scene.room)) {
    if (s.id === "ceiling") continue; // camera-height ambiguity paints wall pixels onto it; keep flat
    const ppm = Math.min(opts.pxPerMetre, opts.maxSize / Math.max(s.length, s.height));
    const W = Math.max(8, Math.round(s.length * ppm)), H = Math.max(8, Math.round(s.height * ppm));
    // Texel bytes are sRGB, so parse the hex directly (THREE.Color would convert to linear).
    const hex = s.id === "floor" ? scene.room.floor.color : scene.room.wall.color;
    const baseRGB = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    const img = new ImageData(W, H);
    const d = img.data;
    const covered = new Uint8Array(W * H);
    let any = 0;
    for (let j = 0; j < H; j++) {
      const v = ((H - 1 - j + 0.5) / H) * s.height; // row 0 is the top of the image; v grows upward (flipY)
      for (let i = 0; i < W; i++) {
        const u = ((i + 0.5) / W) * s.length;
        surfacePoint(s, u, v, world).project(cam);
        const k = (j * W + i) * 4;
        if (world.z <= 1 && world.x >= -1 && world.x <= 1 && world.y >= -1 && world.y <= 1) {
          const fx = ((world.x + 1) / 2) * (pw - 1), fy = ((1 - world.y) / 2) * (ph - 1);
          bilinear(px, pw, ph, fx, fy, d, k);
          covered[j * W + i] = 1;
          any++;
        } else {
          d[k] = baseRGB[0]!; d[k + 1] = baseRGB[1]!; d[k + 2] = baseRGB[2]!; d[k + 3] = 255;
        }
      }
    }
    if (any === 0) continue; // fully unseen surface: flat colour material is cheaper
    feather(d, covered, W, H, baseRGB, opts.feather);
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    canvas.getContext("2d")!.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    out[s.id] = tex;
  }
  return out;
}

function bilinear(px: Uint8ClampedArray, w: number, h: number, x: number, y: number, out: Uint8ClampedArray, k: number) {
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4, i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
  for (let c = 0; c < 3; c++) {
    const top = px[i00 + c]! * (1 - fx) + px[i10 + c]! * fx;
    const bot = px[i01 + c]! * (1 - fx) + px[i11 + c]! * fx;
    out[k + c] = top * (1 - fy) + bot * fy;
  }
  out[k + 3] = 255;
}

/** Blend covered texels within `n` texels of the uncovered region towards the base colour. */
function feather(d: Uint8ClampedArray, covered: Uint8Array, W: number, H: number, base: number[], n: number) {
  const dist = new Uint8Array(W * H).fill(255);
  for (let i = 0; i < W * H; i++) if (!covered[i]) dist[i] = 0;
  let frontier = covered.map((c) => (c ? 0 : 1)) as Uint8Array;
  for (let pass = 1; pass <= n; pass++) {
    const next = new Uint8Array(W * H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const idx = j * W + i;
      if (dist[idx] !== 255) continue;
      if ((i > 0 && frontier[idx - 1]) || (i < W - 1 && frontier[idx + 1]) || (j > 0 && frontier[idx - W]) || (j < H - 1 && frontier[idx + W])) {
        dist[idx] = pass; next[idx] = 1;
      }
    }
    frontier = next;
  }
  for (let idx = 0; idx < W * H; idx++) {
    const dd = dist[idx]!;
    if (dd === 0 || dd === 255) continue;
    const t = dd / (n + 1); // 0 at the boundary → base colour, 1 deep inside → photo
    const k = idx * 4;
    for (let c = 0; c < 3; c++) d[k + c] = d[k + c]! * t + base[c]! * (1 - t);
  }
}
