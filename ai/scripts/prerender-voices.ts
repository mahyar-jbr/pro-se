// Makes the spoken lines that are the same for everyone, once per voice (SB-88): question-bank
// lines without slots, the fallbacks used when a slot is empty, the exhibit questions for
// Exhibits 1 to 10, and every line filled with the fictional sample case. Each text goes
// through the hearing logic's own fillLine and the API's number masking, so it matches what the
// API returns byte for byte. Writes web/public/voice/<key>.mp3 and manifest.json; skips files
// that exist and removes ones no longer needed. Calls Polly only for new lines.
// Run from ai/: AWS_PROFILE=shadowbox node scripts/prerender-voices.ts (--dry-run lists the lines only)
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CaseFacts } from "../../api/contract.ts";
import { maskNumbers } from "../../db/mask.ts";
import { getBank } from "../src/bank.ts";
import { fillLine } from "../src/hearing.ts";
import { createSpeech, voiceKey, VOICES, type VoicedSpeaker } from "../src/voice.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = join(root, "web", "public", "voice");
const seed = JSON.parse(readFileSync(join(root, "sample", "seed.json"), "utf8"));

// The sample case as the API builds its facts: masked details, approved events, exhibits.
const sample: CaseFacts = {
  caseType: "LTB_T6",
  title: maskNumbers(seed.case.title ?? ""),
  details: Object.fromEntries(Object.entries(seed.case.details as Record<string, string>).map(([k, v]) => [k, maskNumbers(v)])),
  events: seed.events.map((e: { date: string; what: string; exhibitNumber?: number }) => ({ date: e.date, what: maskNumbers(e.what), ...(e.exhibitNumber ? { exhibitNumber: e.exhibitNumber } : {}) })),
  exhibits: seed.exhibits.map((x: { number: number; title: string; date?: string }) => ({ number: x.number, title: maskNumbers(x.title), ...(x.date ? { date: x.date } : {}) })),
};
const noFacts: CaseFacts = { caseType: "LTB_T6", title: "", details: {}, events: [], exhibits: [] };

/** Every line text the hearing can speak that doesn't depend on a user's own case. */
function sharedLines(): { speaker: VoicedSpeaker; text: string }[] {
  const lines = new Map<string, { speaker: VoicedSpeaker; text: string }>();
  const add = (speaker: VoicedSpeaker, text: string) => {
    const spoken = maskNumbers(text);
    if (spoken.trim()) lines.set(voiceKey(speaker, spoken), { speaker, text: spoken });
  };
  // Every case type's bank (SB-104 adds Small Claims). The sample case is T6, so only T6 lines get its values.
  for (const caseType of ["LTB_T6", "SMALL_CLAIMS"] as const) {
    const none: CaseFacts = { ...noFacts, caseType };
    for (const item of getBank(caseType).items) {
      if (item.speaker !== "adjudicator" && item.speaker !== "other_side") continue;
      const speaker = item.speaker;
      add(speaker, fillLine(item, none, []));        // no slots: the line itself; else its fallback
      if (caseType === "LTB_T6") add(speaker, fillLine(item, sample, [])); // the sample case
      if (Object.values(item.slots ?? {}).includes("exhibit.number")) {
        for (let n = 1; n <= 10; n++) add(speaker, fillLine(item, { ...none, exhibits: [{ number: n, title: "" }] }, []));
      }
    }
  }
  return [...lines.values()];
}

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
