/**
 * Records the demo video's clips: one guest plays the sample case, out loud, at laptop and phone
 * size. See README.md in this folder.
 *
 *   npm run record                                  both sizes, on the live site
 *   npm run record -- --size phone                  one size
 *   npm run record -- --site http://localhost:5173  another copy of the app
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { SIZES, Take, type Size } from "./take.ts";
import { voicesIn } from "./voice.ts";
import * as walk from "./walk.ts";

const { values: options } = parseArgs({
  options: {
    site: { type: "string", default: "https://pro-se.amplify.app" },
    size: { type: "string" },
    // Beside the repo, not in it: the clips are big, and they're nobody's code
    out: { type: "string", default: resolve(import.meta.dirname, "../../../video") },
  },
});
if (options.size && !(options.size in SIZES)) throw new Error(`--size is ${Object.keys(SIZES).join(" or ")}`);

async function record(size: Size): Promise<boolean> {
  const started = new Date();
  const stamp = started.toLocaleString("sv-SE", { timeZone: "America/Toronto" }).replace(" ", "-").replaceAll(":", "").slice(0, 15);
  const take = new Take(size, join(options.out, "takes", `${stamp}-${size}`));
  const voice = voicesIn(join(options.out, "voice"));
  const exchanges: walk.Exchange[] = [];
  let first = 0;
  let second = 0;
  try {
    // Answering out loud, as on a device that has done the microphone check
    await take.open(options.site, { "shadowbox.answerMode": "voice" });
    await walk.landing(take);
    await walk.evidence(take);
    await walk.beforeRound1(take);
    exchanges.push(...(await walk.round(take, 1, voice)));
    first = await walk.clarity(take, "H-clarity-1");
    exchanges.push(...(await walk.round(take, 2, voice)));
    second = await walk.clarity(take, "I-clarity-2");
    await walk.pack(take);
    const clips = await take.wrap();
    if (second <= first) take.notes.push(`Round 2 didn't score higher (${first}, then ${second}). Record both rounds again; never change a number.`);
    writeFileSync(join(take.folder, "report.md"), report(size, started, take, clips, exchanges, [first, second]));
    console.log(`${size}: ${clips.length} clips in ${take.folder}\nClarity: ${first}, then ${second}${take.notes.length ? `\nLook at these first:\n${take.notes.map((n) => `- ${n}`).join("\n")}` : ""}`);
    return true;
  } catch (e) {
    await take.page?.screenshot({ path: join(take.folder, "stopped.png") }).catch(() => {});
    console.error(`${size}: the take stopped. ${(e as Error).message}\nWhat was on screen: ${join(take.folder, "stopped.png")}`);
    return false;
  } finally {
    await take.close();
  }
}

function report(size: Size, started: Date, take: Take, clips: { name: string; seconds: number }[], exchanges: walk.Exchange[], scores: number[]) {
  const cell = (text: string) => text.replaceAll("|", "\\|");
  const standIns = exchanges.filter((x) => !x.recorded).length;
  return [
    `# ${size}, ${started.toLocaleString("en-CA", { timeZone: "America/Toronto" })}`,
    "",
    `Filmed on ${options.site}. Clarity: ${scores[0]} after round 1, ${scores[1]} after round 2.`,
    ...(standIns ? ["", `**Not for the final video:** the computer's voice read ${standIns} of Sam's ${exchanges.length} lines.`] : []),
    ...(take.notes.length ? ["", "## Look at these first", "", ...take.notes.map((n) => `- ${n}`)] : []),
    "",
    "## Clips",
    "",
    "| Clip | Seconds |",
    "|---|---|",
    ...clips.map((c) => `| ${c.name} | ${c.seconds.toFixed(1)} |`),
    "",
    "## What Sam said, and what the app heard",
    "",
    "| Round | The question | Sam's line | The app heard | Sound |",
    "|---|---|---|---|---|",
    ...exchanges.map((x) => `| ${x.round} | ${cell(x.asked)} | ${cell(x.said)} | ${cell(x.heard)} | ${x.file}${x.recorded ? "" : " (computer)"} |`),
    "",
  ].join("\n");
}

mkdirSync(options.out, { recursive: true });
// One after the other, so neither film drops a frame for the other
let ok = true;
for (const size of options.size ? [options.size as Size] : (Object.keys(SIZES) as Size[])) ok = (await record(size)) && ok;
process.exitCode = ok ? 0 : 1;
