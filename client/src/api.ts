import { SceneSchema, type Scene } from "../../shared/scene";
import { dataUrlToBlob } from "./util/image";

async function check(res: Response) {
  if (res.ok) return res;
  let msg = `${res.status} ${res.statusText}`;
  try { const j = await res.json(); if (j?.error) msg = j.error; } catch { /* not json */ }
  throw new Error(msg);
}

export async function analyzePhoto(photoDataUrl: string, hint: string): Promise<Scene> {
  const form = new FormData();
  form.append("photo", dataUrlToBlob(photoDataUrl), "photo.jpg");
  form.append("hint", hint);
  const res = await check(await fetch("/api/analyze", { method: "POST", body: form }));
  return SceneSchema.parse(await res.json());
}

export interface RenderRequest {
  photo: string; snapshot: string; scene: Scene; detected?: Scene;
  photoEmpty?: string;                              // furniture-erased photo: render by placing items into it
  crops?: { label: string; image: string }[];       // appearance references cut from the original photo
  partial?: string[];                               // items only partly inside the photo frame
  aspect?: string;                                  // "3:2", "16:9", … matching the photo
  resolution?: "1K" | "2K" | "4K";                  // render output size
  lightsOn: string[]; lightsOff: string[]; style?: string; layout: string;
  order?: "photo-first" | "mockup-first";
  model?: string;
}
export interface RenderResponse { url: string; prompt: string; costUsd?: number }

export async function renderLayout(req: RenderRequest): Promise<RenderResponse> {
  const res = await check(await fetch("/api/render", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req) }));
  return res.json();
}

export interface MeshResponse { url: string; costUsd?: number }

export async function meshFromImage(cropDataUrl: string, label: string): Promise<MeshResponse> {
  const res = await check(await fetch("/api/mesh", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image: cropDataUrl, label }) }));
  return res.json();
}

export async function meshFromText(prompt: string): Promise<MeshResponse> {
  const res = await check(await fetch("/api/mesh/text", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt }) }));
  return res.json();
}

export interface EraseResponse { url: string; costUsd: number; cached: boolean; model: string }

/** Remove detected furniture from the photo (mask = union of bboxes). */
export async function eraseFurniture(photoDataUrl: string, maskDataUrl: string, labels: string[], floor: string, mode: "mask" | "prompt" = "prompt"): Promise<EraseResponse> {
  const res = await check(await fetch("/api/erase", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ photo: photoDataUrl, mask: maskDataUrl, labels, floor, mode }) }));
  return res.json();
}

export interface VideoJob {
  id: string; status: "queued" | "running" | "done" | "error"; step: string;
  clipIndex: number; clipCount: number; clips: string[]; url?: string; master?: string; error?: string; costUsd: number; startedAt: number; finishedAt?: number;
}

/** Start a chained image-to-video walkthrough from a render (data URL). */
export interface VideoOptions { clipCount?: number; layout?: string; finish?: "none" | "topaz" }
export async function startVideo(image: string, opts: VideoOptions): Promise<{ jobId: string; clipCount: number }> {
  const res = await check(await fetch("/api/video", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image, ...opts }) }));
  return res.json();
}

export async function videoStatus(jobId: string): Promise<VideoJob> {
  const res = await check(await fetch(`/api/video/${encodeURIComponent(jobId)}`));
  return res.json();
}

/** Fetch an image URL (e.g. a /data render) as a data URL. */
export async function urlToDataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result as string);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}

export async function listVideos(): Promise<{ url: string; master?: string; at: number; layout: string; costUsd?: number }[]> {
  const res = await check(await fetch("/api/videos"));
  return res.json();
}
