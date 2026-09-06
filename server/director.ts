import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { ANALYZE_MODEL, anthropicClient } from "./analyze";
import { logTokenCost } from "./cost";

/** Claude as the ad's director: picks the close-ups and camera moves from the wide still. */
const Box = z.object({
  x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  w: z.number().min(0.2).max(1), h: z.number().min(0.2).max(1),
});
const CloseUp = z.object({
  subject: z.string().describe("what the shot is about, e.g. 'pleated lamp on the ribbed stool'"),
  box: Box.describe("crop of the wide still, normalised [0,1]; w and h must be equal so the crop keeps the 16:9 frame"),
  move: z.string().describe("one sentence of gimbal-smooth camera motion for a 5 s shot"),
});
export const ShotPlanSchema = z.object({
  mood: z.string().describe("3-6 words, e.g. 'warm golden-hour calm'"),
  opener: z.string().describe("camera move for the 5 s wide opening shot"),
  // The structured-output schema does not enforce array bounds reliably; extra close-ups are trimmed in code.
  closeups: z.array(CloseUp).min(1),
  reveal: z.string().describe("camera move for the final 5 s pull-back reveal that ends on the wide frame"),
});
export type ShotPlan = z.infer<typeof ShotPlanSchema>;

const SYSTEM = `You are directing a 30-second interior-design commercial shot inside one real room, working from a single wide photograph of it.
Plan: a wide opener, several close-ups on the most photogenic objects or zones, and a final pull-back reveal. Rules:
- Close-ups must be distinct subjects spread around the frame (textiles, a lamp, plants, books, wall art, the window light), each framed as a crop of the photo that keeps the same 16:9 aspect (w equals h in normalised units), between 0.28 and 0.6 of the frame, fully inside the image, with the subject centred and some breathing room.
- Camera moves are gimbal-smooth and slow: dolly, glide, orbit, tilt, rack focus. No cuts inside a shot, no people, nothing added to the room. Describe each in one sentence for a video model.
- Order the close-ups so the camera travels naturally across the room.`;

export async function directShots(wideJpeg: Buffer, count: number): Promise<ShotPlan> {
  const client = anthropicClient();
  const format = zodOutputFormat(ShotPlanSchema);
  const withFallbacks = /^claude-(fable|mythos|opus-5)/.test(ANALYZE_MODEL);
  const res = await client.beta.messages.create({
    model: ANALYZE_MODEL,
    max_tokens: 4000,
    system: SYSTEM,
    messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: wideJpeg.toString("base64") } },
      { type: "text", text: `Plan the commercial with exactly ${count} close-ups.` },
    ] }],
    output_config: { format: { type: "json_schema", schema: format.schema }, effort: "medium" },
    ...(withFallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  });
  logTokenCost("director", res.model, res.usage);
  if (res.stop_reason === "refusal") throw new Error("director declined");
  const text = res.content.filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text").map((b) => b.text).join("");
  const plan = ShotPlanSchema.parse(JSON.parse(text));
  // Normalise the crops: square in normalised units (= 16:9 in pixels), clamped inside the frame.
  for (const c of plan.closeups) {
    const s = Math.min(Math.max(c.box.w, c.box.h, 0.28), 0.6);
    c.box.w = c.box.h = s;
    c.box.x = Math.min(Math.max(0, c.box.x), 1 - s);
    c.box.y = Math.min(Math.max(0, c.box.y), 1 - s);
  }
  plan.closeups = plan.closeups.slice(0, count);
  return plan;
}
