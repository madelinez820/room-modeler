import { decodeDataUrl, downloadToData, existsInData, runFal, sha256, uploadToFal } from "./fal";
import { logCost } from "./cost";

export const ERASE_MODEL = process.env.ERASE_MODEL ?? "fal-ai/bria/eraser";
const FALLBACK_MODEL = "fal-ai/nano-banana-2/edit";
const PRICE_ERASER = 0.05, PRICE_FALLBACK = 0.08;

interface EraserOutput { image?: { url: string } }
interface EditOutput { images?: { url: string }[] }

/**
 * Remove the furniture from the photo so the room shell can be textured from it.
 * Primary: masked eraser (mask = union of detected bboxes). Fallback: prompt-based edit.
 */
export type EraseMode = "mask" | "prompt";

export async function eraseFurniture(photoDataUrl: string, maskDataUrl: string, labels: string[], floor: string, mode: EraseMode = "prompt"): Promise<{ url: string; costUsd: number; cached: boolean; model: string }> {
  const photo = decodeDataUrl(photoDataUrl);
  const mask = decodeDataUrl(maskDataUrl);
  const name = `erased-${mode}${mode === "prompt" ? "2" : ""}-${sha256(Buffer.concat([photo.buffer, mask.buffer]))}.jpg`;
  const hit = existsInData("erased", name);
  if (hit) return { url: hit, costUsd: 0, cached: true, model: "cache" };

  const photoUrl = await uploadToFal(photo.buffer, photo.mime, "photo");
  // Two passes: the first removes most items, the second catches leftovers (plants, stools, lamps).
  const promptErase = async (passes = 2) => {
    let inputUrl = photoUrl;
    let cost = 0;
    for (let pass = 1; pass <= passes; pass++) {
      const prompt = pass === 1
        ? `Remove every piece of furniture and every loose object standing on the floor from this room photo (${labels.join(", ")}) and show the completely empty room. Keep the walls, framed pictures, wall shelves, hanging plants and garlands, window, curtains, ceiling, lighting, shadows and the camera angle exactly as they are. Where furniture stood, show the continuous ${floor} floor with its natural pattern and the plain wall behind, matching the visible floor and walls. Photorealistic, same photo, nothing else changed.`
        : `This room must be completely empty. Remove anything still standing on the floor or leaning against the walls — including any plant in a pot, stool, side table, lamp, basket or box (${labels.join(", ")}) — and fill in the ${floor} floor and the wall behind them realistically. Keep framed pictures, wall shelves, hanging garlands, window, curtains, ceiling and lighting exactly as they are. Same photo, nothing else changed.`;
      const out = await runFal<EditOutput>(FALLBACK_MODEL, { prompt, image_urls: [inputUrl], num_images: 1, output_format: "jpeg", aspect_ratio: "auto", resolution: "1K" });
      const img = out.images?.[0];
      if (!img?.url) throw new Error("prompt erase returned no image");
      inputUrl = img.url;
      cost += logCost("erase", `${FALLBACK_MODEL} pass ${pass}`, PRICE_FALLBACK);
    }
    const url = await downloadToData(inputUrl, "erased", name);
    return { url, costUsd: cost, cached: false, model: `${FALLBACK_MODEL} x${passes}` };
  };
  if (mode === "prompt") return promptErase();
  try {
    const maskUrl = await uploadToFal(mask.buffer, mask.mime, "mask");
    const out = await runFal<EraserOutput>(ERASE_MODEL, { image_url: photoUrl, mask_url: maskUrl, mask_type: "manual" });
    if (!out.image?.url) throw new Error("eraser returned no image");
    const url = await downloadToData(out.image.url, "erased", name);
    return { url, costUsd: logCost("erase", ERASE_MODEL, PRICE_ERASER), cached: false, model: ERASE_MODEL };
  } catch (err) {
    console.warn(`[erase] ${ERASE_MODEL} failed (${(err as Error).message}); falling back to ${FALLBACK_MODEL}`);
    return promptErase();
  }
}
