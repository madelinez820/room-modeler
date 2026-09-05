/** Downscale an image file to at most `maxEdge` px on its longest side; returns a JPEG data URL. */
export async function downscaleImage(file: Blob, maxEdge = 1600, quality = 0.9): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", quality);
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body] = dataUrl.split(",", 2) as [string, string];
  const mime = /data:([^;]+)/.exec(head)?.[1] ?? "application/octet-stream";
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Crop a normalised bbox {x,y,w,h} (0..1) out of an image data URL, with a little padding. */
export async function cropDataUrl(
  dataUrl: string,
  bbox: { x: number; y: number; w: number; h: number },
  pad = 0.04,
): Promise<string> {
  const img = await loadImage(dataUrl);
  const x0 = Math.max(0, (bbox.x - pad) * img.width);
  const y0 = Math.max(0, (bbox.y - pad) * img.height);
  const x1 = Math.min(img.width, (bbox.x + bbox.w + pad) * img.width);
  const y1 = Math.min(img.height, (bbox.y + bbox.h + pad) * img.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(x1 - x0));
  canvas.height = Math.max(1, Math.round(y1 - y0));
  canvas.getContext("2d")!.drawImage(img, x0, y0, x1 - x0, y1 - y0, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Binary mask (white = erase) from normalised bboxes, dilated by `pad` of the image size. */
export async function bboxMask(photoDataUrl: string, boxes: { x: number; y: number; w: number; h: number }[], pad = 0.02): Promise<string> {
  const img = await loadImage(photoDataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#fff";
  for (const b of boxes) {
    const x0 = Math.max(0, (b.x - pad) * img.width), y0 = Math.max(0, (b.y - pad) * img.height);
    const x1 = Math.min(img.width, (b.x + b.w + pad) * img.width), y1 = Math.min(img.height, (b.y + b.h + pad) * img.height);
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
  return canvas.toDataURL("image/png");
}

/** Fetch a same-origin image URL into a data URL (so it can be persisted). */
export async function urlToDataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result as string);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}
