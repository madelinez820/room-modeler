import * as THREE from "three";
import type { Scene } from "../../shared/scene";

/**
 * Refine scene.camera so that the detected items' 3D boxes reproject onto their photo bboxes.
 * Params: camera position (3), target (3), vertical fov (1). Nelder–Mead with restarts.
 */
export interface PoseFitResult { camera: Scene["camera"]; errorBefore: number; errorAfter: number; points: number }

export function fitCamera(scene: Scene, photoAspect: number): PoseFitResult | null {
  // Each observation: the 8 corners of the item's rotated 3D box and its photo bbox.
  const obs: { corners: THREE.Vector3[]; box: [number, number, number, number] }[] = [];
  for (const f of scene.furniture) {
    if (!f.bbox) continue;
    const r = THREE.MathUtils.degToRad(f.rotation);
    const c = Math.cos(r), sn = Math.sin(r);
    const corners: THREE.Vector3[] = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [0, Math.max(f.size.h, 0.02)]) {
      const lx = (sx * f.size.w) / 2, lz = (sz * f.size.d) / 2;
      corners.push(new THREE.Vector3(f.position.x + lx * c + lz * sn, y, f.position.z - lx * sn + lz * c));
    }
    obs.push({ corners, box: [f.bbox.x, f.bbox.y, f.bbox.x + f.bbox.w, f.bbox.y + f.bbox.h] });
  }
  if (obs.length < 3) return null;

  const { width: W, depth: D, height: H } = scene.room;
  const cam = new THREE.PerspectiveCamera(60, photoAspect, 0.05, 100);
  const v = new THREE.Vector3();
  const EDGE = 0.01; // bbox edges this close to the frame are clipped, not real object edges

  const cost = (p: number[]): number => {
    const [px, py, pz, tx, ty, tz, fov] = p as [number, number, number, number, number, number, number];
    // Phone ultrawides reach ~100° vertical fov in portrait; photographers stand in doorways.
    let pen = out(px, -0.5, W + 0.5) + out(pz, 0, D + 1.2) + out(py, 0.9, 2.2) + out(fov, 45, 110) + out(ty, 0.3, H) + out(tx, 0, W) + out(tz, 0, D);
    cam.position.set(px, py, pz);
    cam.lookAt(tx, ty, tz);
    cam.fov = fov;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    let err = 0;
    for (const o of obs) {
      let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity, behind = false;
      for (const cnr of o.corners) {
        v.copy(cnr).project(cam);
        if (v.z > 1) { behind = true; break; }
        const u = (v.x + 1) / 2, w = (1 - v.y) / 2;
        u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, w); v1 = Math.max(v1, w);
      }
      if (behind) { err += 4; continue; }
      const [bx0, by0, bx1, by1] = o.box;
      // Clipped edges only require the projection to extend past the frame edge.
      err += bx0 <= EDGE ? Math.max(0, u0 - bx0) ** 2 : (u0 - bx0) ** 2;
      err += by0 <= EDGE ? Math.max(0, v0 - by0) ** 2 : (v0 - by0) ** 2;
      err += bx1 >= 1 - EDGE ? Math.max(0, bx1 - u1) ** 2 : (u1 - bx1) ** 2;
      err += by1 >= 1 - EDGE ? Math.max(0, by1 - v1) ** 2 : (v1 - by1) ** 2;
    }
    return err / obs.length + pen;
  };

  const c = scene.camera;
  const guesses = [
    [c.position.x, Math.min(2.2, Math.max(0.9, c.position.y)), c.position.z, c.target.x, c.target.y, c.target.z, Math.min(110, Math.max(45, c.fov))],
    [W / 2, 1.5, D + 0.5, W / 2, 1.0, 0.5, 90],
    [W / 2, 1.4, D - 0.2, W / 2, 1.0, 0, 65],
    [W * 0.3, 1.4, D - 0.2, W * 0.6, 1.0, 0.3, 65],
    [W * 0.7, 1.4, D - 0.2, W * 0.4, 1.0, 0.3, 65],
  ];
  const errorBefore = cost(guesses[0]!);
  let best = { x: guesses[0]!, f: errorBefore };
  const scales = [W * 0.25, 0.3, D * 0.25, W * 0.25, 0.3, D * 0.25, 12];
  for (const g of guesses) {
    for (let r = 0; r < 6; r++) {
      const start = r === 0 ? g : g.map((xi, i) => xi + (Math.random() - 0.5) * 2 * scales[i]!);
      const res = nelderMead(cost, start, scales.map((s) => s * 0.5), 2000);
      if (res.f < best.f) best = res;
    }
  }
  const [px, py, pz, tx, ty, tz, fov] = best.x as [number, number, number, number, number, number, number];
  return {
    camera: { position: { x: r3(px), y: r3(py), z: r3(pz) }, target: { x: r3(tx), y: r3(ty), z: r3(tz) }, fov: Math.round(fov) },
    errorBefore, errorAfter: best.f, points: obs.length,
  };
}

function out(x: number, lo: number, hi: number): number {
  return x < lo ? (lo - x) ** 2 * 10 : x > hi ? (x - hi) ** 2 * 10 : 0;
}
function r3(x: number) { return Math.round(x * 1000) / 1000; }

function nelderMead(f: (x: number[]) => number, x0: number[], step: number[], maxIter: number): { x: number[]; f: number } {
  const n = x0.length;
  let simplex = [x0, ...x0.map((_, i) => x0.map((v, j) => (i === j ? v + step[j]! : v)))].map((x) => ({ x, f: f(x) }));
  for (let it = 0; it < maxIter; it++) {
    simplex.sort((a, b) => a.f - b.f);
    const best = simplex[0]!, worst = simplex[n]!, second = simplex[n - 1]!;
    if (Math.abs(worst.f - best.f) < 1e-9) break;
    const centroid = x0.map((_, j) => simplex.slice(0, n).reduce((s, p) => s + p.x[j]!, 0) / n);
    const lerp = (t: number) => centroid.map((cj, j) => cj + t * (worst.x[j]! - cj));
    const refl = { x: lerp(-1), f: 0 }; refl.f = f(refl.x);
    if (refl.f < best.f) {
      const exp = { x: lerp(-2), f: 0 }; exp.f = f(exp.x);
      simplex[n] = exp.f < refl.f ? exp : refl;
    } else if (refl.f < second.f) {
      simplex[n] = refl;
    } else {
      const con = { x: lerp(refl.f < worst.f ? -0.5 : 0.5), f: 0 }; con.f = f(con.x);
      if (con.f < Math.min(refl.f, worst.f)) simplex[n] = con;
      else simplex = simplex.map((p, i) => (i === 0 ? p : { x: p.x.map((v, j) => best.x[j]! + 0.5 * (v - best.x[j]!)), f: 0 })).map((p, i) => (i === 0 ? p : { x: p.x, f: f(p.x) }));
    }
  }
  simplex.sort((a, b) => a.f - b.f);
  return simplex[0]!;
}
