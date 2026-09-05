import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = path.resolve("data");
fs.mkdirSync(DATA_DIR, { recursive: true });
