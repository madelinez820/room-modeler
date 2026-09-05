// USD per 1M tokens [input, output]; output includes thinking tokens.
const PRICES: Record<string, [number, number]> = {
  "claude-fable-5-1": [10, 50],
  "claude-fable-5": [10, 50],
  "claude-opus-5": [5, 25],
  "claude-opus-4-8": [5, 25],
  "claude-sonnet-5": [2, 10],
};

import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./paths";

const LOG = path.join(DATA_DIR, "cost.jsonl");
const entries: { step: string; detail: string; usd: number; at: number }[] = fs.existsSync(LOG)
  ? fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
  : [];
let total = entries.reduce((s, e) => s + e.usd, 0);

export function logCost(step: string, detail: string, usd: number) {
  total += usd;
  const entry = { step, detail, usd, at: Date.now() };
  entries.push(entry);
  fs.appendFileSync(LOG, JSON.stringify(entry) + "\n");
  console.log(`[cost] ${step} ${detail} $${usd.toFixed(3)}  (session total $${total.toFixed(2)})`);
  return usd;
}

export function logTokenCost(step: string, model: string, usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }) {
  const [pin, pout] = PRICES[model] ?? PRICES[model.replace(/-\d{8}$/, "")] ?? [0, 0];
  const cached = usage.cache_read_input_tokens ?? 0;
  const usd = ((usage.input_tokens - cached) * pin + cached * pin * 0.1 + usage.output_tokens * pout) / 1e6;
  return logCost(step, `${model} in=${usage.input_tokens} out=${usage.output_tokens}`, usd);
}

export function costSummary() { return { totalUsd: total, entries }; }
