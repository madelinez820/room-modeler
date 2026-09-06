import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { DetectedSceneSchema, type DetectedScene } from "../shared/scene";
import { RECONSTRUCTION_SYSTEM, userMessage } from "./prompt";
import { logTokenCost } from "./cost";

export const ANALYZE_MODEL = process.env.ANALYZE_MODEL ?? "claude-fable-5-1";
export type ImageMediaType = "image/jpeg" | "image/png" | "image/webp" | "image/gif";

/** Anthropic client that adds the workspace header when the key is not workspace-scoped. */
export function anthropicClient(): Anthropic {
  const workspace = process.env.ANTHROPIC_WORKSPACE_ID?.trim();
  return new Anthropic(workspace ? { defaultHeaders: { "anthropic-workspace-id": workspace } } : {});
}

export function hasAnthropicKey(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

export async function analyzePhoto(image: Buffer, mediaType: ImageMediaType, hint: string): Promise<DetectedScene> {
  // Keys that aren't scoped to a workspace must name one per request.
  const workspace = process.env.ANTHROPIC_WORKSPACE_ID;
  const client = anthropicClient();
  const format = zodOutputFormat(DetectedSceneSchema);
  // Fable / Opus 5 accept server-side refusal fallbacks; thinking is omitted (always on for Fable, adaptive by default on Opus 5).
  const withFallbacks = /^claude-(fable|mythos|opus-5)/.test(ANALYZE_MODEL);

  const res = await client.beta.messages.create({
    model: ANALYZE_MODEL,
    max_tokens: 16000,
    system: RECONSTRUCTION_SYSTEM,
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: mediaType, data: image.toString("base64") } },
        { type: "text", text: userMessage(hint) },
      ],
    }],
    output_config: { format: { type: "json_schema", schema: format.schema }, effort: "high" },
    ...(withFallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  });

  logTokenCost("analyze", res.model, res.usage);
  if (res.stop_reason === "refusal") {
    throw new Error(`model declined the request (${res.stop_details?.category ?? "unknown"}): ${res.stop_details?.explanation ?? ""}`.trim());
  }
  if (res.stop_reason === "max_tokens") throw new Error("model output was truncated; try again");

  const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return normalize(DetectedSceneSchema.parse(JSON.parse(text)));
}

/** Keep everything inside the room box and ids unique, whatever the model said. */
function normalize(scene: DetectedScene): DetectedScene {
  const { width, depth, height } = scene.room;
  const seen = new Set<string>();
  for (const f of scene.furniture) {
    let id = f.id || f.category;
    while (seen.has(id)) id = `${id}_`;
    seen.add(id);
    f.id = id;
    f.rotation = ((f.rotation % 360) + 360) % 360;
    const r = (f.rotation * Math.PI) / 180;
    const hx = Math.abs((f.size.w / 2) * Math.cos(r)) + Math.abs((f.size.d / 2) * Math.sin(r));
    const hz = Math.abs((f.size.w / 2) * Math.sin(r)) + Math.abs((f.size.d / 2) * Math.cos(r));
    f.position.x = hx * 2 > width ? width / 2 : Math.min(width - hx, Math.max(hx, f.position.x));
    f.position.z = hz * 2 > depth ? depth / 2 : Math.min(depth - hz, Math.max(hz, f.position.z));
  }
  for (const o of scene.openings) {
    const len = o.wall === "north" || o.wall === "south" ? width : depth;
    o.width = Math.min(o.width, len);
    o.offset = Math.min(Math.max(0, o.offset), len - o.width);
    o.sill = Math.min(o.sill, Math.max(0, height - o.height));
  }
  for (const l of scene.lights) {
    l.position.x = Math.min(width, Math.max(0, l.position.x));
    l.position.z = Math.min(depth, Math.max(0, l.position.z));
    l.position.y = Math.min(height, Math.max(0.1, l.position.y));
  }
  const c = scene.camera;
  c.position.x = Math.min(width, Math.max(0, c.position.x));
  c.position.z = Math.min(depth, Math.max(0, c.position.z));
  c.position.y = Math.min(height - 0.1, Math.max(0.3, c.position.y));
  return scene;
}
