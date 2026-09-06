import "dotenv/config";
import express from "express";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { analyzePhoto, hasAnthropicKey, ANALYZE_MODEL, type ImageMediaType } from "./analyze";
import { costSummary } from "./cost";
import { DATA_DIR } from "./paths";
import { hasFalKey } from "./fal";
import { renderLayout, RENDER_MODEL, pickResolution } from "./render";
import { meshFromImage, meshFromText, MESH_MODEL, TEXT_MESH_MODEL } from "./mesh";
import { startVideoJob, getVideoJob, listVideos, VIDEO_MODEL } from "./video";
import { eraseFurniture } from "./erase";

const PORT = Number(process.env.PORT ?? 3001);
const NO_FAL = "FAL_KEY is not set. Add it to room-modeler/.env and restart the server.";

const app = express();
app.use(express.json({ limit: "40mb" }));
app.use("/data", express.static(DATA_DIR));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

const IMAGE_TYPES = new Set<ImageMediaType>(["image/jpeg", "image/png", "image/webp", "image/gif"]);

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, anthropic: hasAnthropicKey(), fal: hasFalKey(), models: { analyze: ANALYZE_MODEL, render: RENDER_MODEL, mesh: MESH_MODEL, textMesh: TEXT_MESH_MODEL, video: VIDEO_MODEL }, cost: costSummary() });
});

app.post("/api/analyze", upload.single("photo"), async (req, res) => {
  try {
    if (!hasAnthropicKey()) {
      res.status(503).json({ error: "ANTHROPIC_API_KEY is not set. Add it to room-modeler/.env and restart the server." });
      return;
    }
    const file = req.file;
    if (!file) { res.status(400).json({ error: "missing photo" }); return; }
    if (!IMAGE_TYPES.has(file.mimetype as ImageMediaType)) { res.status(400).json({ error: `unsupported image type ${file.mimetype}` }); return; }
    const scene = await analyzePhoto(file.buffer, file.mimetype as ImageMediaType, String(req.body?.hint ?? ""));
    fs.writeFileSync(path.join(DATA_DIR, `scene-${Date.now()}.json`), JSON.stringify(scene, null, 2));
    res.json(scene);
  } catch (err) {
    console.error(`[api] ${req.path} failed:`, messageFor(err));
    res.status(statusFor(err)).json({ error: messageFor(err) });
  }
});

app.post("/api/render", async (req, res) => {
  try {
    if (!hasFalKey()) { res.status(503).json({ error: NO_FAL }); return; }
    const b = req.body ?? {};
    if (typeof b.photo !== "string" || typeof b.snapshot !== "string" || !b.scene) { res.status(400).json({ error: "photo, snapshot and scene are required" }); return; }
    const out = await renderLayout({
      photo: b.photo, snapshot: b.snapshot, scene: b.scene, detected: b.detected,
      photoEmpty: typeof b.photoEmpty === "string" ? b.photoEmpty : undefined,
      partial: Array.isArray(b.partial) ? b.partial.map(String).slice(0, 10) : undefined,
      aspect: typeof b.aspect === "string" ? b.aspect : undefined,
      resolution: pickResolution(b.resolution),
      crops: Array.isArray(b.crops) ? b.crops.filter((c: { label?: unknown; image?: unknown }) => typeof c?.label === "string" && typeof c?.image === "string") : undefined,
      order: b.order === "mockup-first" ? "mockup-first" : b.order === "photo-first" ? "photo-first" : undefined,
      model: typeof b.model === "string" ? b.model : undefined,
      lightsOn: Array.isArray(b.lightsOn) ? b.lightsOn : [], lightsOff: Array.isArray(b.lightsOff) ? b.lightsOff : [],
      style: typeof b.style === "string" ? b.style : undefined, layout: String(b.layout ?? "current"),
    });
    res.json(out);
  } catch (err) {
    console.error(`[api] ${req.path} failed:`, messageFor(err));
    res.status(statusFor(err)).json({ error: messageFor(err) });
  }
});

// Dev aid: the page posts its canvas here so it can be inspected as a file (data/debug/<name>.jpg).
app.post("/api/debug/snapshot", (req, res) => {
  const { image, name } = req.body ?? {};
  if (typeof image !== "string") { res.status(400).json({ error: "image data URL required" }); return; }
  const m = /^data:image\/(jpeg|png);base64,(.+)$/s.exec(image);
  if (!m) { res.status(400).json({ error: "expected a jpeg/png data URL" }); return; }
  const dir = path.join(DATA_DIR, "debug");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${String(name ?? "snapshot").replace(/[^a-z0-9_-]/gi, "_")}.${m[1]}`);
  fs.writeFileSync(file, Buffer.from(m[2]!, "base64"));
  res.json({ file });
});

app.post("/api/erase", async (req, res) => {
  try {
    if (!hasFalKey()) { res.status(503).json({ error: NO_FAL }); return; }
    const { photo, mask, labels, floor, mode } = req.body ?? {};
    if (typeof photo !== "string" || typeof mask !== "string") { res.status(400).json({ error: "photo and mask data URLs are required" }); return; }
    res.json(await eraseFurniture(photo, mask, Array.isArray(labels) ? labels.map(String) : [], typeof floor === "string" ? floor : "wooden", mode === "mask" ? "mask" : "prompt"));
  } catch (err) {
    console.error(`[api] ${req.path} failed:`, messageFor(err));
    res.status(statusFor(err)).json({ error: messageFor(err) });
  }
});

app.post("/api/video", (req, res) => {
  if (!hasFalKey()) { res.status(503).json({ error: NO_FAL }); return; }
  const { image, clipCount, layout, finish } = req.body ?? {};
  if (typeof image !== "string" || !image.startsWith("data:image/")) { res.status(400).json({ error: "image (data URL of a render) is required" }); return; }
  if (!hasAnthropicKey()) { res.status(503).json({ error: "ANTHROPIC_API_KEY is not set (the director step uses Claude)." }); return; }
  const job = startVideoJob(image, {
    clipCount: Number.isInteger(clipCount) ? Math.max(4, Math.min(6, clipCount)) : undefined,
    layout: typeof layout === "string" ? layout : undefined,
    finish: finish === "topaz" ? "topaz" : "none",
  });
  res.json({ jobId: job.id, clipCount: job.clipCount });
});

app.get("/api/videos", (_req, res) => { res.json(listVideos()); });

app.get("/api/video/:id", (req, res) => {
  const job = getVideoJob(String(req.params.id));
  if (!job) { res.status(404).json({ error: "unknown job" }); return; }
  res.json(job);
});

app.post("/api/mesh", async (req, res) => {
  try {
    if (!hasFalKey()) { res.status(503).json({ error: NO_FAL }); return; }
    const { image, label } = req.body ?? {};
    if (typeof image !== "string") { res.status(400).json({ error: "image (data URL) is required" }); return; }
    res.json(await meshFromImage(image, String(label ?? "")));
  } catch (err) {
    console.error(`[api] ${req.path} failed:`, messageFor(err));
    res.status(statusFor(err)).json({ error: messageFor(err) });
  }
});

app.post("/api/mesh/text", async (req, res) => {
  try {
    if (!hasFalKey()) { res.status(503).json({ error: NO_FAL }); return; }
    const { prompt } = req.body ?? {};
    if (typeof prompt !== "string" || !prompt.trim()) { res.status(400).json({ error: "prompt is required" }); return; }
    res.json(await meshFromText(prompt.trim()));
  } catch (err) {
    console.error(`[api] ${req.path} failed:`, messageFor(err));
    res.status(statusFor(err)).json({ error: messageFor(err) });
  }
});

export function statusFor(err: unknown): number {
  if (err instanceof Anthropic.AuthenticationError) return 401;
  if (err instanceof Anthropic.RateLimitError) return 429;
  if (err instanceof Anthropic.BadRequestError) return 400;
  if (err instanceof Anthropic.APIError) return 502;
  const status = (err as { status?: number }).status;
  if (status === 401 || status === 403 || status === 402) return status; // fal auth / balance
  if (status === 422) return 400;                                          // fal input validation
  return 500;
}
export function messageFor(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "Anthropic rejected the API key.";
  if (err instanceof Anthropic.RateLimitError) return "Anthropic rate limit hit — retry in a moment.";
  if (err instanceof Anthropic.APIError) return `Anthropic API error ${err.status}: ${err.message}`;
  const e = err as { status?: number; body?: { detail?: unknown }; message?: string };
  if (e?.status && e?.body) return `fal error ${e.status}: ${JSON.stringify(e.body.detail ?? e.body).slice(0, 300)}`;
  return err instanceof Error ? err.message : String(err);
}

if (process.env.NODE_ENV === "production") {
  const dist = path.resolve("dist");
  app.use(express.static(dist));
  app.use((_req, res) => res.sendFile(path.join(dist, "index.html")));
}

app.listen(PORT, () => {
  console.log(`[server] http://localhost:${PORT}  anthropic=${hasAnthropicKey() ? "key ok" : "NO KEY"}  fal=${process.env.FAL_KEY ? "key ok" : "NO KEY"}  model=${ANALYZE_MODEL}`);
});
