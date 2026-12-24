// Makes the spoken lines that are the same for everyone (shared-lines.ts), once per voice (SB-88).
// Each text goes through the hearing logic's own fillLine and the API's number masking, so it
// matches what the API returns byte for byte. Writes web/public/voice/<key>.mp3 and manifest.json; skips files
// that exist and removes ones no longer needed. Calls Polly only for new lines.
// Run from ai/: AWS_PROFILE=shadowbox node scripts/prerender-voices.ts (--dry-run lists the lines only)
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSpeech, voiceKey, VOICES } from "../src/voice.ts";
import { sharedLines } from "./shared-lines.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = join(root, "web", "public", "voice");

if (process.argv.includes("--dry-run")) {
  for (const { speaker, text } of sharedLines()) console.log(`${voiceKey(speaker, text)}  ${speaker.padEnd(11)} ${text}`);
  process.exit(0);
}

let billed = 0;
const speak = createSpeech({ log: (e) => { billed += e.characters; if (e.outcome === "error") console.error(`Polly error: ${e.errorName}`); } });
mkdirSync(out, { recursive: true });
const lines = sharedLines();
const keys = new Set<string>();
let made = 0;
for (const { speaker, text } of lines) {
  const key = voiceKey(speaker, text);
  keys.add(key);
  const file = join(out, `${key}.mp3`);
  if (existsSync(file)) continue;
  writeFileSync(file, await speak(speaker, text));
  made++;
}
for (const name of readdirSync(out)) {
  if (name.endsWith(".mp3") && !keys.has(name.slice(0, -4))) rmSync(join(out, name));
}
writeFileSync(join(out, "manifest.json"), JSON.stringify({
  about: "Spoken lines that are the same for everyone (SB-88). A line's key is the first 24 hex characters of SHA-256 of `engine|voice|text`; play /voice/<key>.mp3 when its key is listed, else ask POST /speech. Made by ai/scripts/prerender-voices.ts.",
  voices: VOICES,
  keys: [...keys].sort(),
}, null, 2) + "\n");
console.log(`${lines.length} lines, ${made} made now (${billed} characters billed), ${lines.length - made} already there.`);
