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
import { SIZES, Take, type Size } from "./take.ts";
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

type Plan = {
  play: (take: Take) => Promise<void>;
  /** What's left to do once the film is over. */
  after?: (take: Take) => Promise<void>;
  /** What the report says of it, however far the take came. */
  report: () => string[];
};

/** One take, from an empty browser to its clips and report. A take that stops halfway still gives the clips it has by then. */
async function record(size: Size, name: string, { play, after, report }: Plan): Promise<boolean> {
  const started = new Date();
  const stamp = toronto(started, "sv-SE").replace(" ", "-").replaceAll(":", "").slice(0, 15);
  const take = new Take(size, join(options.out, "takes", `${stamp}-${name}`));
  let whole = true;
  try {
    // Answering out loud, as on a device that has done the microphone check
    await take.open(options.site, { "shadowbox.answerMode": "voice" });
    await play(take);
  } catch (e) {
    whole = false;
    await take.page?.screenshot({ path: join(take.folder, "stopped.png") }).catch(() => {});
    take.notes.unshift(`The take stopped, and stopped.png shows where. ${(e as Error).message}`);
  }
  try {
    await take.stop();
    await after?.(take);
    const clips = await take.wrap();
    const notes = take.notes.length ? ["", "## Look at these first", "", ...take.notes.map((n) => `- ${n}`)] : [];
    const lengths = ["", "## Clips", "", "| Clip | Seconds |", "|---|---|", ...clips.map((c) => `| ${c.name} | ${c.seconds.toFixed(1)} |`)];
    writeFileSync(join(take.folder, "report.md"), [`# ${name}, ${toronto(started)}`, "", `Filmed on ${options.site}.`, ...notes, ...lengths, ...report(), ""].join("\n"));
    console.log(`${name}: ${clips.length} clips in ${take.folder}${take.notes.map((n) => `\n- ${n}`).join("")}`);
    return whole;
  } finally {
    await take.close();
  }
}

/** Shots A and C to J: a guest plays the sample case, with spoken answers. */
function sample(size: Size) {
  const exchanges: walk.Exchange[] = [];
  const scores: number[] = [];
  return record(size, size, {
    play: async (take) => {
      const voice = voicesIn(join(options.out, "voice"));
      await walk.landing(take);
      await walk.evidence(take);
      await walk.beforeRound1(take);
      await walk.round(take, 1, voice, exchanges);
      scores.push(await walk.clarity(take, "H-clarity-1"));
      await walk.round(take, 2, voice, exchanges);
      scores.push(await walk.clarity(take, "I-clarity-2"));
      if (scores[1]! <= scores[0]!) take.notes.push(`Round 2 didn't score higher (${scores.join(", then ")}). Record both rounds again; never change a number.`);
      await walk.pack(take);
    },
    after: async (take) => {
      const standIns = exchanges.filter((x) => !x.recorded).length;
      if (standIns) take.notes.push(`Not for the final video: the computer's voice read ${standIns} of Sam's ${exchanges.length} lines.`);
    },
    report: () => {
      const cell = (text: string) => text.replaceAll("|", "\\|");
      return [
        "",
        "## What Sam said, and what the app heard",
        "",
        ...scores.map((score, i) => `- Clarity after round ${i + 1}: ${score}`),
        "",
        "| Round | The question | Sam's line | The app heard | Sound |",
        "|---|---|---|---|---|",
        ...exchanges.map((x) => `| ${x.round} | ${cell(x.asked)} | ${cell(x.said)} | ${cell(x.heard)} | ${x.file}${x.recorded ? "" : " (computer)"} |`),
      ];
    },
  });
}

/** Shot B: a test account's six files are read into a timeline. Its case is deleted afterwards, whatever happened. */
function files(size: Size) {
  let owner = ""; // the account, once it can have a case
  return record(size, `${size}-upload`, {
    play: async (take) => {
      owner = await signIn(take.page, options.site, options.out);
      await newCase(take.page);
      await upload(take);
    },
    after: async (take) => {
      if (!owner) return;
      console.log("Deleting the case. The app can take up to six minutes over it.");
      await deleteCase(take.page).catch((e: Error) => take.notes.push(`${owner} may still have its case. Look, and delete it by hand. ${e.message}`));
    },
    report: () => (owner ? ["", `The account is ${owner}. Ask for it to be removed when the last take is done.`] : []),
  });
}

mkdirSync(options.out, { recursive: true });
// One after the other, so neither film drops a frame for the other
let ok = true;
for (const size of options.size ? [options.size as Size] : (Object.keys(SIZES) as Size[])) ok = (await (options.upload ? files : sample)(size)) && ok;
process.exitCode = ok ? 0 : 1;
