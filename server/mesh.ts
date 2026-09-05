import { decodeDataUrl, downloadToData, existsInData, runFal, sha256, uploadToFal } from "./fal";
import { logCost } from "./cost";

export const MESH_MODEL = process.env.MESH_MODEL ?? "fal-ai/hunyuan3d/v2/mini";
export const TEXT_MESH_MODEL = process.env.TEXT_MESH_MODEL ?? "fal-ai/hunyuan-3d/v3.1/pro/text-to-3d";
const TEXTURED = (process.env.MESH_TEXTURED ?? "true") !== "false";
// Approximate list prices; fal shows the exact figure per endpoint.
const PRICE_IMAGE = MESH_MODEL.includes("/pro/") ? 0.375 : TEXTURED ? 0.3 : 0.1;
const PRICE_TEXT = 0.375;

interface MeshOutput {
  model_mesh?: { url: string };
  model_glb?: { url: string };
  model_urls?: { glb?: { url: string } };
}

function glbUrl(out: MeshOutput): string {
  const url = out.model_glb?.url ?? out.model_mesh?.url ?? out.model_urls?.glb?.url;
  if (!url) throw new Error("mesh endpoint returned no GLB");
  return url;
}

/** Image (data URL) -> GLB under /data/models, cached by image hash. */
export async function meshFromImage(imageDataUrl: string, label: string): Promise<{ url: string; costUsd: number; cached: boolean }> {
  const { buffer, mime } = decodeDataUrl(imageDataUrl);
  const name = `img-${sha256(buffer)}.glb`;
  const hit = existsInData("models", name);
  if (hit) return { url: hit, costUsd: 0, cached: true };
  const inputUrl = await uploadToFal(buffer, mime, "crop");
  const out = await runFal<MeshOutput>(MESH_MODEL, { input_image_url: inputUrl, textured_mesh: TEXTURED });
  const url = await downloadToData(glbUrl(out), "models", name);
  const costUsd = logCost("mesh", `${MESH_MODEL} ${label}`, PRICE_IMAGE);
  return { url, costUsd, cached: false };
}

/** Text prompt -> GLB, cached by prompt hash. */
export async function meshFromText(prompt: string): Promise<{ url: string; costUsd: number; cached: boolean }> {
  const name = `txt-${sha256(prompt.trim().toLowerCase())}.glb`;
  const hit = existsInData("models", name);
  if (hit) return { url: hit, costUsd: 0, cached: true };
  const out = await runFal<MeshOutput>(TEXT_MESH_MODEL, { prompt, enable_pbr: true, face_count: 200000 });
  const url = await downloadToData(glbUrl(out), "models", name);
  const costUsd = logCost("mesh-text", `${TEXT_MESH_MODEL} "${prompt.slice(0, 40)}"`, PRICE_TEXT);
  return { url, costUsd, cached: false };
}
