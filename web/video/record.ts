/**
 * Records the demo video's clips, at laptop and phone size. See README.md in this folder.
 *
 *   npm run record                                  one guest plays the sample case on the live site
 *   npm run record -- --size phone                  one size
 *   npm run record -- --site http://localhost:5173  another copy of the app
 *   npm run record -- --upload --site <dev>         six files go in and are read, with a test account
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { SIZES, Take, type Clips, type Size } from "./take.ts";
import { deleteCase, hasTestAccounts, newCase, signIn, upload } from "./upload.ts";
import { voicesIn } from "./voice.ts";
import * as walk from "./walk.ts";

const { values: options } = parseArgs({
  options: {
    site: { type: "string", default: "https://pro-se.amplify.app" },
    size: { type: "string" },
    upload: { type: "boolean", default: false },
    // Beside the repo, not in it: the clips are big, and they're nobody's code
    out: { type: "string", default: resolve(import.meta.dirname, "../../../video") },
  },
});
if (options.size && !(options.size in SIZES)) throw new Error(`--size is ${Object.keys(SIZES).join(" or ")}`);
if (options.upload && !hasTestAccounts(options.site)) throw new Error("--upload needs a test account, so it runs on dev or on this computer: add --site");

const toronto = (time: Date, locale = "en-CA") => time.toLocaleString(locale, { timeZone: "America/Toronto" });

/** One take, from an empty browser to its clips. What went on in it goes into report.md. */
async function record(size: Size, name: string, play: (take: Take) => Promise<{ clips: Clips; report: string[] }>): Promise<boolean> {
  const started = new Date();
  const stamp = toronto(started, "sv-SE").replace(" ", "-").replaceAll(":", "").slice(0, 15);
  const take = new Take(size, join(options.out, "takes", `${stamp}-${name}`));
  try {
    // Answering out loud, as on a device that has done the microphone check
    await take.open(options.site, { "shadowbox.answerMode": "voice" });
    const { clips, report } = await play(take);
    const notes = take.notes.length ? ["", "## Look at these first", "", ...take.notes.map((n) => `- ${n}`)] : [];
    const lengths = ["", "## Clips", "", "| Clip | Seconds |", "|---|---|", ...clips.map((c) => `| ${c.name} | ${c.seconds.toFixed(1)} |`)];
    writeFileSync(join(take.folder, "report.md"), [`# ${name}, ${toronto(started)}`, "", `Filmed on ${options.site}.`, ...notes, ...lengths, ...report, ""].join("\n"));
    console.log(`${name}: ${clips.length} clips in ${take.folder}${take.notes.map((n) => `\n- ${n}`).join("")}`);
    return true;
  } catch (e) {
    await take.page?.screenshot({ path: join(take.folder, "stopped.png") }).catch(() => {});
    console.error(`${name}: the take stopped. ${(e as Error).message}\nWhat was on screen: ${join(take.folder, "stopped.png")}`);
    return false;
  } finally {
    await take.close();
  }
}

/** Shots A and C to J: a guest plays the sample case, out loud. */
const sample = (size: Size) =>
  record(size, size, async (take) => {
    const voice = voicesIn(join(options.out, "voice"));
    await walk.landing(take);
    await walk.evidence(take);
    await walk.beforeRound1(take);
    const exchanges = await walk.round(take, 1, voice);
    const first = await walk.clarity(take, "H-clarity-1");
    exchanges.push(...(await walk.round(take, 2, voice)));
    const second = await walk.clarity(take, "I-clarity-2");
    await walk.pack(take);
    const clips = await take.wrap();
    if (second <= first) take.notes.push(`Round 2 didn't score higher (${first}, then ${second}). Record both rounds again; never change a number.`);
    const standIns = exchanges.filter((x) => !x.recorded).length;
    if (standIns) take.notes.push(`Not for the final video: the computer's voice read ${standIns} of Sam's ${exchanges.length} lines.`);
    const cell = (text: string) => text.replaceAll("|", "\\|");
    return {
      clips,
      report: [
        "",
        "## What Sam said, and what the app heard",
        "",
        `Clarity: ${first} after round 1, ${second} after round 2.`,
        "",
        "| Round | The question | Sam's line | The app heard | Sound |",
        "|---|---|---|---|---|",
        ...exchanges.map((x) => `| ${x.round} | ${cell(x.asked)} | ${cell(x.said)} | ${cell(x.heard)} | ${x.file}${x.recorded ? "" : " (computer)"} |`),
      ],
    };
  });

/** Shot B: a test account's six files are read into a timeline. Its case is deleted afterwards, whatever happened. */
const files = (size: Size) =>
  record(size, `${size}-upload`, async (take) => {
    const email = await signIn(take.page, options.site, options.out);
    await newCase(take.page);
    try {
      await upload(take);
      return { clips: await take.wrap(), report: ["", `The account is ${email}. Ask for it to be removed when the last take is done.`] };
    } finally {
      console.log("Deleting the case. The app can take up to six minutes over it.");
      await deleteCase(take.page).catch((e: Error) => take.notes.push(`${email} still has its case: delete it by hand. ${e.message}`));
    }
  });

mkdirSync(options.out, { recursive: true });
// One after the other, so neither film drops a frame for the other
let ok = true;
for (const size of options.size ? [options.size as Size] : (Object.keys(SIZES) as Size[])) ok = (await (options.upload ? files : sample)(size)) && ok;
process.exitCode = ok ? 0 : 1;
