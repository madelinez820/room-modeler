import * as THREE from "three";
import type { Scene, Wall } from "../../../shared/scene";

/**
 * The six planar surfaces of the room shell, in a shared (u, v) parametrisation used by
 * both the geometry builder and the photo baker: world = origin + u·uAxis + v·vAxis,
 * u ∈ [0, length], v ∈ [0, height]. `normal` points into the room.
 */
export type SurfaceId = "floor" | "ceiling" | Wall;

export interface Surface {
  id: SurfaceId;
  origin: THREE.Vector3;
  uAxis: THREE.Vector3;
  vAxis: THREE.Vector3;
  normal: THREE.Vector3;
  length: number;
  height: number;
}

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);

export function shellSurfaces(room: Scene["room"]): Surface[] {
  const { width: W, depth: D, height: H } = room;
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  return [
    { id: "floor", origin: v(0, 0, 0), uAxis: X, vAxis: Z, normal: Y, length: W, height: D },
    { id: "ceiling", origin: v(0, H, 0), uAxis: X, vAxis: Z, normal: Y.clone().negate(), length: W, height: D },
    { id: "north", origin: v(0, 0, 0), uAxis: X, vAxis: Y, normal: Z, length: W, height: H },
    { id: "south", origin: v(0, 0, D), uAxis: X, vAxis: Y, normal: Z.clone().negate(), length: W, height: H },
    { id: "west", origin: v(0, 0, 0), uAxis: Z, vAxis: Y, normal: X, length: D, height: H },
    { id: "east", origin: v(W, 0, 0), uAxis: Z, vAxis: Y, normal: X.clone().negate(), length: D, height: H },
  ];
}

export function surfaceMatrix(s: Surface): THREE.Matrix4 {
  return new THREE.Matrix4().makeBasis(s.uAxis, s.vAxis, s.normal).setPosition(s.origin);
}

export function surfacePoint(s: Surface, u: number, v: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out.copy(s.origin).addScaledVector(s.uAxis, u).addScaledVector(s.vAxis, v);
}

/** Rectangle (0,0)-(length,height) with rectangular holes, in world space. UVs are (u, v) in metres. */
export function surfaceGeometry(s: Surface, holes: { u0: number; u1: number; v0: number; v1: number }[] = []): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0); shape.lineTo(s.length, 0); shape.lineTo(s.length, s.height); shape.lineTo(0, s.height); shape.closePath();
  for (const h of holes) {
    const p = new THREE.Path();
    p.moveTo(h.u0, h.v0); p.lineTo(h.u1, h.v0); p.lineTo(h.u1, h.v1); p.lineTo(h.u0, h.v1); p.closePath();
    shape.holes.push(p);
  }
  const geo = new THREE.ShapeGeometry(shape);
  geo.applyMatrix4(surfaceMatrix(s));
  geo.computeVertexNormals();
  return geo;
}
