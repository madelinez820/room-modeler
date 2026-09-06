import { SceneSchema, type Scene, type Furniture } from "../shared/scene";
import { decodeDataUrl, downloadToData, existsInData, runFal, uploadToFal, sha256 } from "./fal";
import { logCost } from "./cost";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./paths";

export const RENDER_MODEL = process.env.RENDER_MODEL ?? "fal-ai/nano-banana-2/edit";
/** Placement mode (empty room + crops) needs the reasoning model: NB2 followed the layout but redrew the room. */
export const PLACEMENT_MODEL = process.env.PLACEMENT_MODEL ?? "fal-ai/nano-banana-pro/edit";
/** Models the client may pick per request; price per 1K image. */
export const RENDER_MODELS: Record<string, number> = {
  "fal-ai/nano-banana-2/edit": 0.08,
  "fal-ai/nano-banana-pro/edit": 0.15,
  "fal-ai/nano-banana/edit": 0.039,
  "openai/gpt-image-2/edit": 0.2, // estimate at quality "high"; fal doesn't list it
};

/** Per-family input shapes: Nano Banana and GPT Image take different size/quality fields. */
const ASPECTS = new Set(["21:9", "16:9", "3:2", "4:3", "5:4", "1:1", "4:5", "3:4", "2:3", "9:16"]);
export type Resolution = "0.5K" | "1K" | "2K" | "4K";
const RESOLUTIONS = new Set<Resolution>(["0.5K", "1K", "2K", "4K"]);
const DEFAULT_RESOLUTION = (process.env.RENDER_RESOLUTION ?? "2K") as Resolution;
export function pickResolution(v: unknown): Resolution { return typeof v === "string" && RESOLUTIONS.has(v as Resolution) ? (v as Resolution) : DEFAULT_RESOLUTION; }

function editInput(model: string, prompt: string, imageUrls: string[], aspect: string | undefined, resolution: Resolution): Record<string, unknown> {
  if (model.startsWith("openai/gpt-image")) {
    return { prompt, image_urls: imageUrls, image_size: "auto", quality: "high", num_images: 1, output_format: "jpeg" };
  }
  // "auto" let the model pick a portrait frame for a landscape photo; pin the photo's own ratio when known.
  return { prompt, image_urls: imageUrls, num_images: 1, output_format: "jpeg", aspect_ratio: aspect && ASPECTS.has(aspect) ? aspect : "auto", resolution };
}
const PRICE_1K = 0.08;
const RES_MULT: Record<string, number> = { "0.5K": 0.75, "1K": 1, "2K": 1.5, "4K": 2 };

export interface RenderInput {
  photo: string;      // data URL of the original photo
  snapshot: string;   // data URL of the 3D view from the same viewpoint
  scene: Scene;
  detected?: Scene;   // reconstruction the photo corresponds to, for the change list
  photoEmpty?: string; // furniture-erased photo; when present, items are placed into it instead of editing the original
  crops?: { label: string; image: string }[]; // appearance references cut from the original photo
  partial?: string[];  // items only partly inside the frame — tell the model they are cut off by the edge
  aspect?: string;     // output aspect label ("3:2", "16:9", …); defaults to auto
  resolution?: Resolution; // 1K/2K/4K output; default 2K
  order?: "photo-first" | "mockup-first";
  model?: string;     // must be a key of RENDER_MODELS
  lightsOn: string[];
  lightsOff: string[];
  style?: string;
  layout: string;
}

interface EditOutput { images: { url: string; width?: number; height?: number }[]; description?: string }

export async function renderLayout(req: RenderInput): Promise<{ url: string; prompt: string; costUsd: number }> {
  const scene = SceneSchema.parse(req.scene);
  const photo = decodeDataUrl(req.photo);
  const shot = decodeDataUrl(req.snapshot);
  const [photoUrl, shotUrl] = await Promise.all([
    uploadToFal(photo.buffer, photo.mime, "photo"),
    uploadToFal(shot.buffer, shot.mime, "layout"),
  ]);
  const order = req.order ?? (process.env.RENDER_ORDER as RenderInput["order"]) ?? "photo-first";
  const detected = req.detected ? SceneSchema.parse(req.detected) : undefined;
  const placement = Boolean(req.photoEmpty && req.crops?.length);
  const model = req.model && RENDER_MODELS[req.model] !== undefined ? req.model : placement ? PLACEMENT_MODEL : RENDER_MODEL;
  let prompt: string;
  let imageUrls: string[];
  if (placement && req.photoEmpty && req.crops?.length) {
    // Placement mode: empty room + mockup + per-item appearance crops. No old arrangement to fight.
    const empty = decodeDataUrl(req.photoEmpty);
    const emptyUrl = await uploadToFal(empty.buffer, empty.mime, "empty");
    const cropUrls: string[] = [];
    for (const c of req.crops.slice(0, 6)) cropUrls.push(await isolatedCropUrl(c.image));
    prompt = buildPlacementPrompt(scene, detected, req, req.crops.slice(0, cropUrls.length).map((c) => c.label));
    imageUrls = [emptyUrl, shotUrl, ...cropUrls];
  } else {
    prompt = buildPrompt(scene, detected, req, order);
    imageUrls = order === "photo-first" ? [photoUrl, shotUrl] : [shotUrl, photoUrl];
  }
  const resolution = req.resolution ?? DEFAULT_RESOLUTION;
  const out = await runFal<EditOutput>(model, editInput(model, prompt, imageUrls, req.aspect, resolution));
  const image = out.images?.[0];
  if (!image?.url) throw new Error("render returned no image");
  const stamp = `${Date.now()}-${sha256(prompt).slice(0, 8)}`;
  const url = await downloadToData(image.url, "renders", `render-${stamp}.jpg`);
  // Keep the inputs beside the output so a bad render can be diagnosed.
  fs.writeFileSync(path.join(DATA_DIR, "renders", `render-${stamp}-snapshot.jpg`), shot.buffer);
  fs.writeFileSync(path.join(DATA_DIR, "renders", `render-${stamp}-prompt.txt`), prompt);
  fs.writeFileSync(path.join(DATA_DIR, "renders", `render-${stamp}-request.json`), JSON.stringify({
    model, order, mode: req.photoEmpty && req.crops?.length ? "placement" : "edit", layout: req.layout, style: req.style,
    lightsOn: req.lightsOn, lightsOff: req.lightsOff, scene, detected, crops: req.crops?.map((c) => c.label),
  }, null, 2));
  req.crops?.slice(0, 6).forEach((c, i) => {
    const img = decodeDataUrl(c.image);
    fs.writeFileSync(path.join(DATA_DIR, "renders", `render-${stamp}-crop${i + 3}.${img.mime.split("/")[1] ?? "png"}`), img.buffer);
  });
  const costUsd = logCost("render", `${model} ${resolution}`, (RENDER_MODELS[model] ?? PRICE_1K) * (RES_MULT[resolution] ?? 1));
  return { url, prompt, costUsd };
}

function buildPrompt(scene: Scene, detected: Scene | undefined, req: RenderInput, order: NonNullable<RenderInput["order"]>): string {
  const photoN = order === "photo-first" ? 1 : 2;
  const mockN = order === "photo-first" ? 2 : 1;
  const items = scene.furniture.map((f) => describeItem(f, scene)).join("\n");
  const lights = [
    req.lightsOn.length ? `switched ON: ${req.lightsOn.join(", ")}` : "no artificial lights are on",
    req.lightsOff.length ? `switched OFF: ${req.lightsOff.join(", ")}` : "",
  ].filter(Boolean).join("; ");
  const changes = detected ? changeList(detected, scene) : [];
  return [
    `Image ${photoN} is a real photograph of a room. Image ${mockN} is a rough 3D mockup of the SAME room from the same viewpoint showing a NEW furniture arrangement; each labelled block in it marks exactly where that real item now stands and which way it faces.`,
    `Produce one photorealistic photograph of this room with the furniture arranged exactly as in image ${mockN}. Reuse the real furniture, materials, colours, floor, walls, windows, doors, wall decor, daylight and camera lens from image ${photoN}, so the result looks like a photo taken in the same room with the same camera, not a render. Do not add, remove or restyle furniture beyond the layout below; do not change the architecture. Where an item was removed or moved away, show the empty floor and wall behind it.`,
    changes.length
      ? `The ONLY differences from the photograph are:\n${changes.map((c) => `- ${c}`).join("\n")}\nEverything not listed stays exactly as in the photograph.`
      : "This layout is identical to the photograph; reproduce it faithfully.",
    `Full layout (matches the labels in image ${mockN}):\n${items || "(no furniture)"}`,
    `Lighting: ${lights}.`,
    req.style ? `Style note: ${req.style}.` : "",
  ].filter(Boolean).join("\n\n");
}

const CROP_BG_REMOVE = (process.env.CROP_BG_REMOVE ?? "true") !== "false";
const BG_MODEL = "fal-ai/birefnet/v2";
const PRICE_BG = 0.01;

/**
 * Reference crops carry the item's old surroundings (e.g. the bed under the window), which the
 * image model reads as a location hint. Strip the background (cached by crop hash) so the
 * reference is only the object; falls back to the raw crop if removal fails.
 */
async function isolatedCropUrl(cropDataUrl: string): Promise<string> {
  const img = decodeDataUrl(cropDataUrl);
  if (!CROP_BG_REMOVE) return uploadToFal(img.buffer, img.mime, "item");
  const name = `crop-${sha256(img.buffer)}.png`;
  const cached = existsInData("crops", name);
  const localPath = cached ? path.join(DATA_DIR, "crops", name) : null;
  if (localPath) return uploadToFal(fs.readFileSync(localPath), "image/png", "item");
  try {
    const rawUrl = await uploadToFal(img.buffer, img.mime, "item");
    const out = await runFal<{ image?: { url: string } }>(BG_MODEL, { image_url: rawUrl, output_format: "png", refine_foreground: true });
    if (!out.image?.url) throw new Error("no image");
    await downloadToData(out.image.url, "crops", name);
    logCost("crop-bg", BG_MODEL, PRICE_BG);
    return uploadToFal(fs.readFileSync(path.join(DATA_DIR, "crops", name)), "image/png", "item");
  } catch (err) {
    console.warn(`[render] background removal failed (${(err as Error).message}); using the raw crop`);
    return uploadToFal(img.buffer, img.mime, "item");
  }
}

/** Placement mode prompt: the room is empty; put the referenced pieces where the mockup shows them. */
function buildPlacementPrompt(scene: Scene, detected: Scene | undefined, req: RenderInput, cropLabels: string[]): string {
  const items = scene.furniture.map((f) => describeItem(f, scene)).join("\n");
  const refs = cropLabels.map((l, i) => `image ${i + 3} = the ${l}`).join("; ");
  const changes = detected ? changeList(detected, scene) : [];
  const lights = [
    req.lightsOn.length ? `switched ON: ${req.lightsOn.join(", ")}` : "no artificial lights are on",
    req.lightsOff.length ? `switched OFF: ${req.lightsOff.join(", ")}` : "",
  ].filter(Boolean).join("; ");
  return [
    "Image 1 is a real photograph of an EMPTY room. Image 2 is a rough 3D mockup of the same room from the same viewpoint; its labelled blocks mark exactly where each piece of furniture stands and which way it faces.",
    `The remaining images are photos of the actual pieces to place: ${refs}.`,
    "Produce one photorealistic photograph of the room in image 1 with every piece placed exactly as in image 2 — same positions, orientation and size relative to the walls and window. Use the real appearance of each piece from its reference image, but NOT its surroundings: the reference photos show where the pieces used to stand, and that is irrelevant now. Keep the room, walls, wall decor, window, floor, daylight, shadows and camera lens exactly as in image 1. Do not add anything that is not in the layout below; leave the floor empty where nothing is placed.",
    changes.length
      ? `Pay special attention to these differences from where the pieces stood in their reference photos — image 2 is authoritative:\n${changes.map((c) => `- ${c}`).join("\n")}`
      : "",
    req.partial?.length
      ? `These pieces are only partly inside the frame and must be cut off by the picture edge exactly as in image 2, not moved into view: ${req.partial.join("; ")}.`
      : "",
    `Layout (matches the labels in image 2):\n${items || "(no furniture)"}`,
    `Lighting: ${lights}.`,
    req.style ? `Style note: ${req.style}.` : "",
  ].filter(Boolean).join("\n\n");
}

/** Human-readable diff between the reconstruction and the edited layout. */
function changeList(before: Scene, after: Scene): string[] {
  const out: string[] = [];
  const afterById = new Map(after.furniture.map((f) => [f.id, f]));
  for (const b of before.furniture) {
    const a = afterById.get(b.id);
    if (!a) { out.push(`REMOVED: the ${b.label} is gone`); continue; }
    const moved = Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z) > 0.3;
    const turned = Math.abs((((a.rotation - b.rotation) % 360) + 540) % 360 - 180) > 20;
    if (moved || turned) {
      out.push(`MOVED: the ${a.label} was ${where(b, before)}, facing ${facing(b.rotation)}; it now stands ${where(a, after)}, facing ${facing(a.rotation)} (it must appear exactly once, in the new place, and its old spot must be empty)`);
    }
  }
  const beforeIds = new Set(before.furniture.map((f) => f.id));
  for (const a of after.furniture) {
    if (!beforeIds.has(a.id)) out.push(`ADDED: a ${a.label} (${a.category.replace("_", " ")}) ${where(a, after)}, facing ${facing(a.rotation)}`);
  }
  for (const lb of before.lights) {
    const la = after.lights.find((l) => l.id === lb.id);
    if (la && la.on !== lb.on) out.push(`LIGHT: the ${la.kind} light ${la.id} is now ${la.on ? "ON" : "OFF"}`);
  }
  return out;
}

function describeItem(f: Furniture, scene: Scene): string {
  return `- ${f.label} (${f.category.replace("_", " ")}), ${where(f, scene)}, facing ${facing(f.rotation)}`;
}

/** Wall-relative wording: "against the left (west) wall, toward the back" reads better than coordinates. */
function where(f: Furniture, scene: Scene): string {
  const { width, depth } = scene.room;
  const near = 0.45 + Math.min(f.size.w, f.size.d) / 2;
  const walls: string[] = [];
  if (f.position.z <= near) walls.push("back (north) wall");
  if (f.position.z >= depth - near) walls.push("front (south) wall, nearest the camera");
  if (f.position.x <= near) walls.push("left (west) wall");
  if (f.position.x >= width - near) walls.push("right (east) wall");
  const lr = f.position.x < width / 3 ? "left third" : f.position.x > (2 * width) / 3 ? "right third" : "centre";
  const fb = f.position.z < depth / 3 ? "back" : f.position.z > (2 * depth) / 3 ? "front" : "middle";
  const zone = `${fb} of the room, ${lr}`;
  if (walls.length) return `against the ${walls.join(" and ")} (${zone})`;
  // Free-standing: spell out the clearances, otherwise image models snap furniture to the nearest wall.
  const r = ((f.rotation % 360) + 360) % 360, c = Math.abs(Math.cos((r * Math.PI) / 180)), sn = Math.abs(Math.sin((r * Math.PI) / 180));
  const hx = (f.size.w / 2) * c + (f.size.d / 2) * sn, hz = (f.size.w / 2) * sn + (f.size.d / 2) * c;
  const gapW = f.position.x - hx, gapE = width - f.position.x - hx, gapN = f.position.z - hz, gapS = depth - f.position.z - hz;
  const m = (v: number) => `${Math.max(0, v).toFixed(1)} m`;
  return `free-standing in the ${zone}, with open floor on every side: about ${m(gapW)} to the left (west) wall, ${m(gapE)} to the right (east) wall and ${m(gapN)} to the back wall${gapS > 0.3 ? `, ${m(gapS)} to the front` : ""} — it does not touch any wall`;
}

function facing(rotation: number): string {
  const r = ((rotation % 360) + 360) % 360;
  if (r < 45 || r >= 315) return "the camera (south)";
  if (r < 135) return "east (right)";
  if (r < 225) return "away from the camera (north)";
  return "west (left)";
}
