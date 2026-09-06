import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./paths";
import { decodeDataUrl, downloadToData, runFal, uploadToFal, sha256 } from "./fal";
import { logCost } from "./cost";
import { directShots } from "./director";

const exec = promisify(execFile);
const FFMPEG = process.env.FFMPEG ?? "ffmpeg";
const FFPROBE = process.env.FFPROBE ?? "ffprobe";

export const VIDEO_MODEL = process.env.VIDEO_MODEL ?? "fal-ai/kling-video/v2.6/pro/image-to-video";
const PRICE_PER_SEC = 0.07; // Kling 2.6 Pro, audio off (fal list price)

const PREFIX =
  "Polished interior-design commercial, shot inside this exact room on a gimbal: 35mm lens, shallow depth of field with soft bokeh, " +
  "golden-hour light, filmic colour. Everything in the room stays exactly as in the image; no people, no new objects, no text. " +
  "One slow, perfectly smooth camera move: ";
const NEGATIVE = "blur, distort, low quality, people, text, watermark, new furniture, morphing, flicker, jump cut, shaky";

export interface Shot { prompt: string; startImage: Buffer; endImage?: Buffer; label: string }

/** Extend the still to 16:9 with Bria expand so a wide lens has room to travel. Cached by hero hash; always a real JPEG. */
async function expandToWidescreen(hero: Buffer, mime: string, dir: string): Promise<{ buffer: Buffer; mime: string }> {
  const cacheDir = path.join(DATA_DIR, "expanded");
  fs.mkdirSync(cacheDir, { recursive: true });
  const cached = path.join(cacheDir, `${sha256(hero)}.jpg`);
  if (fs.existsSync(cached)) return { buffer: fs.readFileSync(cached), mime: "image/jpeg" };

  const { width, height } = await probeImage(path.join(dir, "hero.jpg"));
  // A 2K/4K render keeps real pixels: expand on a 4K canvas instead of 1080p + synthetic upscale.
  const big = Math.max(width, height) >= 1900;
  const canvasW = big ? 3840 : 1920, canvasH = big ? 2160 : 1080;
  const scale = canvasH / height;
  const w = Math.round(width * scale), h = canvasH;
  if (w >= canvasW - 8) return { buffer: hero, mime }; // already wide enough
  const heroUrl = await uploadToFal(hero, mime, "hero");
  const out = await runFal<{ image: { url: string } }>("fal-ai/bria/expand", {
    image_url: heroUrl,
    canvas_size: [canvasW, canvasH],
    original_image_size: [w, h],
    original_image_location: [Math.round((canvasW - w) / 2), 0],
    prompt: "seamless continuation of the same bedroom to the left and right: same walls, floor, ceiling and warm golden-hour light, no new furniture",
    negative_prompt: "people, text, new furniture, distortion",
  });
  if (!out.image?.url) throw new Error("expand returned no image");
  const raw = path.join(dir, "hero-wide.raw");
  fs.writeFileSync(raw, Buffer.from(await (await fetch(out.image.url)).arrayBuffer()));
  // Bria returns PNG; normalise to JPEG (ffmpeg sniffs the real format).
  await exec(FFMPEG, ["-y", "-v", "error", "-i", raw, "-q:v", "2", cached]);
  fs.unlinkSync(raw);
  logCost("expand", "fal-ai/bria/expand 16:9", 0.04);
  return { buffer: fs.readFileSync(cached), mime: "image/jpeg" };
}

/** AuraSR 4x on a JPEG buffer; returns the upscaled PNG bytes. */
async function auraUpscale(buffer: Buffer, label: string): Promise<Buffer> {
  const url = await uploadToFal(buffer, "image/jpeg", label);
  const res = await runFal<{ image: { url: string } }>("fal-ai/aura-sr", { image_url: url, upscale_factor: 4 });
  if (!res.image?.url) throw new Error("upscale returned no image");
  logCost("upscale", `fal-ai/aura-sr 4x ${label}`, 0.02);
  return Buffer.from(await (await fetch(res.image.url)).arrayBuffer());
}

/** 3840x2160 version of the wide still (AuraSR then downscale), cached beside the 1080p expansion. */
async function widescreen4k(wide1080: Buffer, dir: string): Promise<string> {
  const cacheDir = path.join(DATA_DIR, "expanded");
  const cached = path.join(cacheDir, `${sha256(wide1080)}-4k.jpg`);
  const { width: ww } = await probeImage(path.join(dir, "hero-wide.jpg"));
  if (ww >= 3800 && !fs.existsSync(cached)) fs.copyFileSync(path.join(dir, "hero-wide.jpg"), cached); // expanded at 4K already
  if (!fs.existsSync(cached)) {
    const up = path.join(dir, "hero-wide-up.png");
    fs.writeFileSync(up, await auraUpscale(wide1080, "wide"));
    await exec(FFMPEG, ["-y", "-v", "error", "-i", up, "-vf", "scale=3840:2160:flags=lanczos", "-q:v", "1", cached]);
    fs.unlinkSync(up);
  }
  const out = path.join(dir, "hero-wide-4k.jpg");
  fs.copyFileSync(cached, out);
  return out;
}

async function probeImage(file: string): Promise<{ width: number; height: number }> {
  const { stdout } = await exec(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", file]);
  const s = (JSON.parse(stdout) as { streams: { width: number; height: number }[] }).streams[0]!;
  return { width: s.width, height: s.height };
}

/** List finished walkthroughs on disk (so they survive a cleared browser project). */
export function listVideos(): { url: string; master: string; at: number; layout: string; costUsd?: number }[] {
  const root = path.join(DATA_DIR, "videos");
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root)
    .map((id) => ({ id, file: path.join(root, id, "walkthrough.mp4"), social: path.join(root, id, "walkthrough-social.mp4"), shots: path.join(root, id, "shots.json") }))
    .filter((v) => fs.existsSync(v.file))
    .map((v) => {
      let layout = "unknown", costUsd: number | undefined;
      try { const j = JSON.parse(fs.readFileSync(v.shots, "utf8")); layout = j.layout ?? layout; costUsd = j.costUsd; } catch { /* no shots.json */ }
      const hasSocial = fs.existsSync(v.social);
      return { url: `/data/videos/${v.id}/${hasSocial ? "walkthrough-social.mp4" : "walkthrough.mp4"}`, master: `/data/videos/${v.id}/walkthrough.mp4`, at: fs.statSync(v.file).mtimeMs, layout, costUsd };
    })
    .sort((a, b) => b.at - a.at);
}

export interface VideoJob {
  id: string;
  status: "queued" | "running" | "done" | "error";
  step: string;
  clipIndex: number;
  clipCount: number;
  clips: string[];
  url?: string;      // the deliverable: sharpened 1080p social cut
  master?: string;   // the full-resolution master (4K when Topaz ran)
  error?: string;
  costUsd: number;
  startedAt: number;
  finishedAt?: number;
}

const jobs = new Map<string, VideoJob>();
export function getVideoJob(id: string): VideoJob | undefined { return jobs.get(id); }

export interface VideoOptions { clipCount?: number; layout?: string; finish?: "none" | "topaz" }

export function startVideoJob(imageDataUrl: string, opts: VideoOptions): VideoJob {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const clipCount = Math.max(4, Math.min(6, opts.clipCount ?? 6));
  const job: VideoJob = { id, status: "queued", step: "queued", clipIndex: 0, clipCount, clips: [], costUsd: 0, startedAt: Date.now() };
  jobs.set(id, job);
  runJob(job, imageDataUrl, clipCount, opts.layout ?? "current", opts.finish ?? "none").catch((err) => {
    job.status = "error";
    job.error = err instanceof Error ? err.message : String(err);
    job.finishedAt = Date.now();
    console.error(`[video] job ${id} failed at ${job.step}:`, job.error);
  });
  return job;
}

/** Map to the endpoint's field names (Kling 2.6 vs 2.5-turbo). */
function adaptInput(prompt: string, startUrl: string, endUrl: string | undefined): Record<string, unknown> {
  const base = { prompt, duration: "5", negative_prompt: NEGATIVE };
  if (/v2\.6|v3/.test(VIDEO_MODEL)) {
    return { ...base, start_image_url: startUrl, ...(endUrl ? { end_image_url: endUrl } : {}), generate_audio: false };
  }
  return { ...base, image_url: startUrl, ...(endUrl ? { tail_image_url: endUrl } : {}), cfg_scale: 0.5 };
}

/** Crop a normalised box out of the 4K wide still and deliver a sharp 1920x1080 start frame. */
async function closeupStart(wide4k: string, box: { x: number; y: number; w: number; h: number }, out: string, label: string): Promise<Buffer> {
  const { width, height } = await probeImage(wide4k);
  const cw = Math.round(box.w * width / 2) * 2, ch = Math.round(box.h * height / 2) * 2;
  const cx = Math.round(box.x * width), cy = Math.round(box.y * height);
  await exec(FFMPEG, ["-y", "-v", "error", "-i", wide4k, "-vf", `crop=${cw}:${ch}:${cx}:${cy}`, "-q:v", "1", out]);
  if (cw < 1920) {
    // Crop is still below 1080p: one more AuraSR pass, then fit to the frame.
    const up = path.join(path.dirname(out), path.basename(out, ".jpg") + "-up.png");
    fs.writeFileSync(up, await auraUpscale(fs.readFileSync(out), label));
    await exec(FFMPEG, ["-y", "-v", "error", "-i", up, "-vf", "scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080", "-q:v", "1", out]);
    fs.unlinkSync(up);
  } else {
    await exec(FFMPEG, ["-y", "-v", "error", "-i", out, "-vf", "scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080", "-q:v", "1", out]);
  }
  return fs.readFileSync(out);
}

async function runJob(job: VideoJob, imageDataUrl: string, clipCount: number, layout: string, finish: "none" | "topaz") {
  job.status = "running";
  const sub = `videos/${job.id}`;
  const dir = path.join(DATA_DIR, sub);
  fs.mkdirSync(dir, { recursive: true });
  const src = decodeDataUrl(imageDataUrl);
  fs.writeFileSync(path.join(dir, "hero.jpg"), src.buffer);

  job.step = "expanding to 16:9";
  const wide = await expandToWidescreen(src.buffer, src.mime, dir);
  job.costUsd += 0.04;
  const wideFile = path.join(dir, "hero-wide.jpg");
  fs.writeFileSync(wideFile, wide.buffer);
  const wideBuf = wide.buffer;

  job.step = "upscaling still to 4K";
  const wide4k = await widescreen4k(wideBuf, dir);
  job.costUsd += 0.02;
  // Opener/reveal end frame: the 4K still fitted to 1080p (sharper than the raw expansion).
  const wideStart = path.join(dir, "wide-start.jpg");
  await exec(FFMPEG, ["-y", "-v", "error", "-i", wide4k, "-vf", "scale=1920:1080:flags=lanczos", "-q:v", "1", wideStart]);
  const wideStartBuf = fs.readFileSync(wideStart);

  job.step = "directing";
  const closeupCount = clipCount - 2;
  const plan = await directShots(wideStartBuf, closeupCount);
  fs.writeFileSync(path.join(dir, "plan.json"), JSON.stringify(plan, null, 2));

  // Reveal starts on a tight centre crop and ends on the wide frame: a guaranteed dramatic pull-back.
  const revealStart = await closeupStart(wide4k, { x: 0.22, y: 0.22, w: 0.56, h: 0.56 }, path.join(dir, "reveal-start.jpg"), "reveal");
  const shots: Shot[] = [{ prompt: plan.opener, startImage: wideStartBuf, label: "opener" }];
  for (let i = 0; i < plan.closeups.length; i++) {
    const c = plan.closeups[i]!;
    job.step = `close-up ${i + 1}/${plan.closeups.length}`;
    const startImage = await closeupStart(wide4k, c.box, path.join(dir, `closeup${i + 1}.jpg`), `closeup${i + 1}`);
    job.costUsd += 0.02;
    shots.push({ prompt: c.move, startImage, label: c.subject });
  }
  shots.push({ prompt: plan.reveal, startImage: revealStart, endImage: wideStartBuf, label: "reveal" });
  job.clipCount = shots.length;

  const clipPaths: string[] = [];
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i]!;
    job.clipIndex = i;
    job.step = `clip ${i + 1}/${shots.length} · ${shot.label}`;
    const startUrl = await uploadToFal(shot.startImage, "image/jpeg", `start${i + 1}`);
    const endUrl = shot.endImage ? await uploadToFal(shot.endImage, "image/jpeg", `end${i + 1}`) : undefined;
    const out = await runFal<{ video: { url: string } }>(VIDEO_MODEL, adaptInput(PREFIX + shot.prompt, startUrl, endUrl));
    if (!out.video?.url) throw new Error(`clip ${i + 1}: no video returned`);
    const local = await downloadToData(out.video.url, sub, `clip${i + 1}.mp4`);
    job.clips.push(local);
    clipPaths.push(path.join(dir, `clip${i + 1}.mp4`));
    job.costUsd += logCost("video-clip", `${VIDEO_MODEL} 5s ${shot.label}`, PRICE_PER_SEC * 5);
  }

  job.step = "assembling";
  const master24 = path.join(dir, "walkthrough-1080p24.mp4");
  await assembleClips(clipPaths, master24, { fade: 0.35, cinematic: true });

  // Optional finish: Topaz Proteus 2x upscale + Apollo 48 fps (4K master). Off by default — it sharpens edges
  // but tends to streak soft textures (brick, fabric) in AI footage. Falls back to the 1080p cut on failure.
  const outPath = path.join(dir, "walkthrough.mp4");
  if (finish !== "topaz") {
    fs.copyFileSync(master24, outPath);
  } else try {
    job.step = "Topaz upscale 2× + 48 fps";
    const masterUrl = await uploadToFal(fs.readFileSync(master24), "video/mp4", "master");
    const up = await runFal<{ video: { url: string } }>("fal-ai/topaz/upscale/video", { video_url: masterUrl, upscale_factor: 2, target_fps: 48, H264_output: true });
    if (!up.video?.url) throw new Error("no video returned");
    await downloadToData(up.video.url, sub, "walkthrough.mp4");
    job.costUsd += logCost("topaz", "fal-ai/topaz/upscale/video 2x 48fps (est.)", 1.0);
  } catch (err) {
    console.warn("[video] Topaz pass failed, keeping the 1080p cut:", err instanceof Error ? err.message : err);
    fs.copyFileSync(master24, outPath);
  }
  job.step = "encoding social cut";
  const social = path.join(dir, "walkthrough-social.mp4");
  await socialCut(outPath, social);
  await exec(FFMPEG, ["-y", "-v", "error", "-i", social, "-vf", "scale=1280:-2:flags=lanczos", "-c:v", "libx264", "-crf", "21", "-preset", "medium", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", path.join(dir, "walkthrough-720p.mp4")]);
  fs.writeFileSync(path.join(dir, "shots.json"), JSON.stringify({ model: VIDEO_MODEL, layout, plan, shots: shots.map((s) => ({ label: s.label, prompt: s.prompt })), prefix: PREFIX, negative: NEGATIVE, costUsd: job.costUsd }, null, 2));
  job.url = `/data/${sub}/walkthrough-social.mp4`;
  job.master = `/data/${sub}/walkthrough.mp4`;
  job.status = "done";
  job.step = "done";
  job.finishedAt = Date.now();
  console.log(`[video] job ${job.id} done: ${job.url} ($${job.costUsd.toFixed(2)}, ${Math.round((job.finishedAt - job.startedAt) / 1000)}s)`);
}

async function probe(file: string): Promise<{ width: number; height: number; duration: number }> {
  const { stdout } = await exec(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", file]);
  const j = JSON.parse(stdout) as { streams: { width: number; height: number }[]; format: { duration: string } };
  const s = j.streams[0]!;
  return { width: s.width, height: s.height, duration: parseFloat(j.format.duration) };
}

/**
 * The deliverable: 1080p, high-bitrate, crisp. Supersamples when the source is larger than 1080p,
 * light temporal denoise, contrast-adaptive sharpening plus a fine unsharp pass, a touch of contrast.
 */
export async function socialCut(inPath: string, outPath: string): Promise<void> {
  const { width } = await probe(inPath);
  const vf = `${width > 1920 ? "scale=1920:1080:flags=lanczos+accurate_rnd," : ""}hqdn3d=0.8:0.6:2:2,cas=strength=0.65,unsharp=5:5:0.45:3:3:0,eq=contrast=1.04:saturation=1.03`;
  await exec(FFMPEG, ["-y", "-v", "error", "-i", inPath, "-vf", vf, "-c:v", "libx264", "-crf", "20", "-preset", "slow", "-profile:v", "high", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", outPath]);
}

/** Crossfade the clips into one graded, web-friendly mp4. Cinematic adds the film treatment. */
export async function assembleClips(clips: string[], outPath: string, opts: { fade?: number; cinematic?: boolean } = {}): Promise<void> {
  if (!clips.length) throw new Error("no clips to assemble");
  const fade = opts.fade ?? 0.5;
  const infos = await Promise.all(clips.map(probe));
  const { width, height } = infos[0]!;
  const w = Math.round(width / 2) * 2, h = Math.round(height / 2) * 2;
  const parts = clips.map((_, i) => `[${i}:v]scale=${w}:${h},fps=24,setsar=1,format=yuv420p[v${i}]`);
  let prev = "v0";
  let acc = infos[0]!.duration;
  for (let i = 1; i < clips.length; i++) {
    const offset = Math.max(0, acc - fade);
    parts.push(`[${prev}][v${i}]xfade=transition=fade:duration=${fade}:offset=${offset.toFixed(3)}[x${i}]`);
    prev = `x${i}`;
    acc = acc + infos[i]!.duration - fade;
  }
  if (opts.cinematic) {
    // 5 % push-in with organic handheld drift, motion blur, warm filmic grade, vignette, fine grain.
    const zw = Math.round((w * 1.05) / 2) * 2, zh = Math.round((h * 1.05) / 2) * 2;
    const mx = zw - w, my = zh - h;
    parts.push(
      `[${prev}]scale=${zw}:${zh},` +
      `crop=${w}:${h}:x='${mx / 2}+${(mx / 2) * 0.35}*sin(t*0.5)':y='${my / 2}+${(my / 2) * 0.3}*sin(t*0.7)',` +
      `colortemperature=temperature=5400:mix=0.5,eq=contrast=1.08:saturation=1.08:gamma=0.98,` +
      `vignette=PI/4.5,unsharp=5:5:0.5[out]`,
    );
  } else {
    parts.push(`[${prev}]eq=contrast=1.05:saturation=1.05,vignette=PI/5[out]`);
  }
  const args = ["-y", "-v", "error", ...clips.flatMap((c) => ["-i", c]), "-filter_complex", parts.join(";"), "-map", "[out]", "-an",
    "-c:v", "libx264", "-crf", "17", "-preset", "medium", "-pix_fmt", "yuv420p", "-movflags", "+faststart", outPath];
  await exec(FFMPEG, args);
}
