// The spoken lines that are the same for everyone (SB-88), for prerender-voices.ts and its test:
// question-bank lines without slots, the fallbacks used when a slot is empty, the exhibit questions
// for Exhibits 1 to 10, every line filled with the fictional sample case, and the guard's own lines (SB-171).
import { readFileSync } from "node:fs";
import type { CaseFacts } from "../../api/contract.ts";
import { maskNumbers } from "../../db/mask.ts";
import { getBank } from "../src/bank.ts";
import { GUARD_LINES, safeLine } from "../src/guard.ts";
import { fillLine } from "../src/hearing.ts";
import { voiceKey, type VoicedSpeaker } from "../src/voice.ts";

const seed = JSON.parse(readFileSync(new URL("../../sample/seed.json", import.meta.url), "utf8"));

// The sample case as the API builds its facts: masked details, approved events, exhibits.
export const sample: CaseFacts = {
  caseType: "LTB_T6",
  title: maskNumbers(seed.case.title ?? ""),
  details: Object.fromEntries(Object.entries(seed.case.details as Record<string, string>).map(([k, v]) => [k, maskNumbers(v)])),
  events: seed.events.map((e: { date: string; what: string; exhibitNumber?: number }) => ({ date: e.date, what: maskNumbers(e.what), ...(e.exhibitNumber ? { exhibitNumber: e.exhibitNumber } : {}) })),
  exhibits: seed.exhibits.map((x: { number: number; title: string; date?: string }) => ({ number: x.number, title: maskNumbers(x.title), ...(x.date ? { date: x.date } : {}) })),
};
const noFacts: CaseFacts = { caseType: "LTB_T6", title: "", details: {}, events: [], exhibits: [] };

/** Every line text the hearing can speak that doesn't depend on a user's own case. */
export function sharedLines(): { speaker: VoicedSpeaker; text: string }[] {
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
      if (Object.values(item.slots).some((field) => field.startsWith("exhibit."))) {
        for (let n = 1; n <= 10; n++) add(speaker, fillLine(item, { ...none, exhibits: [{ number: n, title: "" }] }, []));
      }
    }
    for (const line of Object.values(GUARD_LINES[caseType])) add("adjudicator", line);
  }
  for (const speaker of ["adjudicator", "other_side"] as const) add(speaker, safeLine(speaker)); // instead of a blocked line
  return [...lines.values()];
}
