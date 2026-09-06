import { fal } from "@fal-ai/client";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./paths";

export function hasFalKey(): boolean { return Boolean(process.env.FAL_KEY); }

let configured = false;
function client() {
  if (!configured) { fal.config({ credentials: process.env.FAL_KEY }); configured = true; }
  return fal;
}

/** Run a fal endpoint and return its output object. Endpoint ids are strings from env, so inputs/outputs are untyped here. */
export async function runFal<T = Record<string, unknown>>(endpoint: string, input: Record<string, unknown>): Promise<T> {
  const started = Date.now();
  let result: unknown;
  try {
    result = await client().subscribe(endpoint as never, {
      input: input as never,
      logs: false,
    } as never);
  } catch (err) {
    // fal's ApiError carries the useful text in body.detail (e.g. "User is locked. Reason: TOP_UP.").
    const e = err as { status?: number; body?: { detail?: unknown }; message?: string };
    const detail = e?.body?.detail ? (typeof e.body.detail === "string" ? e.body.detail : JSON.stringify(e.body.detail)) : e?.message ?? String(err);
    const hint = /locked|top.?up|balance/i.test(detail) ? " — fal balance exhausted, top up at fal.ai/dashboard/billing" : "";
    throw Object.assign(new Error(`fal ${endpoint}: ${detail}${hint}`), { status: e?.status, body: e?.body });
  }
  console.log(`[fal] ${endpoint} ${((Date.now() - started) / 1000).toFixed(1)}s`);
  return (result as { data: T }).data;
}

/** Decode a data URL into bytes + mime. */
export function decodeDataUrl(dataUrl: string): { buffer: Buffer; mime: string } {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) throw new Error("expected a data URL");
  const [, mime, b64, body] = m;
  return { buffer: b64 ? Buffer.from(body!, "base64") : Buffer.from(decodeURIComponent(body!)), mime: mime! };
}

/** Upload bytes to fal storage; returns a URL usable as an endpoint input. */
export async function uploadToFal(buffer: Buffer, mime: string, name = "input"): Promise<string> {
  const ext = mime.split("/")[1] ?? "bin";
  const file = new File([new Uint8Array(buffer)], `${name}.${ext}`, { type: mime });
  return client().storage.upload(file);
}

/** Download a fal output file into data/<sub>/<name> and return its public path. */
export async function downloadToData(url: string, sub: string, name: string): Promise<string> {
  const dir = path.join(DATA_DIR, sub);
  fs.mkdirSync(dir, { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed ${res.status} for ${url}`);
  fs.writeFileSync(path.join(dir, name), Buffer.from(await res.arrayBuffer()));
  return `/data/${sub}/${name}`;
}

export function sha256(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex").slice(0, 24);
}

export function existsInData(sub: string, name: string): string | null {
  return fs.existsSync(path.join(DATA_DIR, sub, name)) ? `/data/${sub}/${name}` : null;
}
