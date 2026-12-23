// Reads the six sample files with the live model and checks them against the hand-checked
// seed: the document dates match, every event date the seed has is found, the hydro
// bill's account number doesn't come out, and each read takes under 10 s.
// The reader's output is only compared with the seed, never written into it.
// Needs AWS credentials and the files in web/public/sample/. From the ai/ folder:
//   node scripts/check-reader.ts
import { readFileSync } from "node:fs";
import type { SampleSeed, UploadType } from "../../api/contract.ts";
import { modelConverse } from "../src/provider.ts";
import { readEvidence } from "../src/reader.ts";

const root = new URL("../../", import.meta.url);
const seed: SampleSeed = JSON.parse(readFileSync(new URL("sample/seed.json", root), "utf8"));
const types: Record<string, UploadType> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", pdf: "application/pdf" };
const converse = modelConverse();
let failed = 0;

for (const ex of seed.exhibits) {
  const path = new URL(`web/public${ex.file}`, root);
  const started = Date.now();
  const out = await readEvidence(
    { caseType: "LTB_T6", exhibitNumber: ex.number, file: { s3Key: ex.file, contentType: types[ex.file.split(".").pop()!], fileName: ex.file } },
    { converse, getFile: async () => new Uint8Array(readFileSync(path)) },
  );
  const seconds = (Date.now() - started) / 1000;
  const problems: string[] = [];
  if (seconds >= 10) problems.push(`took ${seconds.toFixed(1)} s`);
  if (ex.date && out.date !== ex.date) problems.push(`date ${out.date} instead of ${ex.date}`);
  const seedDates = seed.events.filter((e) => e.exhibitNumber === ex.number).map((e) => e.date);
  for (const d of seedDates) if (!out.events.some((e) => e.date === d)) problems.push(`missed the event on ${d}`);
  // The hydro bill shows an account number. Nothing we keep may hold it.
  const kept = [out.title, out.summary, ...out.events.map((e) => e.what)].join("\n").replace(/\d{4}-\d{2}-\d{2}/g, "");
  if (/\d(?:[ -]?\d){7}/.test(kept)) problems.push("showed a long number");
  if (problems.length) failed++;
  console.log(`Exhibit ${ex.number} (${seconds.toFixed(1)} s): ${problems.length ? problems.join("; ") : "OK"}`);
}
process.exit(failed ? 1 : 0);
