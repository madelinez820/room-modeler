import * as THREE from "three";

/** Procedural equirect sky: usable as scene.environment for raster (three PMREMs it) and for the path tracer. */
export function makeSky(width = 512, height = 256): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  const zenith = new THREE.Color("#5f93c9"), horizon = new THREE.Color("#e8dfd0"), groundNear = new THREE.Color("#8d7d6a"), groundFar = new THREE.Color("#4f463d");
  const c = new THREE.Color();
  for (let y = 0; y < height; y++) {
    const t = y / (height - 1);            // 0 = zenith, 0.5 = horizon, 1 = nadir
    if (t <= 0.5) c.lerpColors(zenith, horizon, Math.pow(t / 0.5, 0.6));
    else c.lerpColors(groundNear, groundFar, (t - 0.5) / 0.5);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = Math.round(c.r * 255); data[i + 1] = Math.round(c.g * 255); data[i + 2] = Math.round(c.b * 255); data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
