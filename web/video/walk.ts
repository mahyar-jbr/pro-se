/**
 * The shots, in the order a new guest meets them: the landing page, the sample's evidence and
 * timeline, two spoken rounds with their Clarity cards, and the hearing pack.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { Page } from "@playwright/test";
import { filmPdf } from "./pdf.ts";
import { FOLLOW_UP, NOTHING_TO_ADD, PACE, ROUNDS, WILL_I_WIN, type Answer } from "./script.ts";
import { SIZES, type Take } from "./take.ts";
import type { Voice } from "./voice.ts";

/** One question and Sam's answer, as they went. */
export type Exchange = { round: number; asked: string; said: string; file: string; recorded: boolean; heard: string; tapped: number; sent: number };

/** The record's lines: Sam's, once they're sent, and everyone else's. */
const YOURS = ".sb-turn--user:not(.sb-turn--listening)";
const THEIRS = ".sb-turn:not(.sb-turn--user)";

/** Stops the take with the app's own words when the screen shows an error. */
async function failOnError(page: Page) {
  const error = page.locator(".sb-notice--error").first();
  if (await error.isVisible()) throw new Error(`The app shows an error: ${(await error.innerText()).replace(/\s+/g, " ").trim()}`);
}

/**
 * Marks the take's scores as a check, so the count of real rounds leaves them out. It goes in after
 * the first answer, for the reason smoke/sample-round.smoke.ts gives (tagAsCheck).
 */
const markAsCheck = (page: Page) =>
  page.route(
    (url) => url.hostname.endsWith(".on.aws") && /^\/(score|feedback)$/.test(url.pathname),
    async (route) => route.continue({ headers: { ...(await route.request().allHeaders()), "x-shadowbox-check": "1" } }),
  );

/** Shot A: the landing page from its top to its last lines, then the way in from its top. */
export async function landing(take: Take) {
  const { page } = take;
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  await wait(3000); // the room at the top moves as the page opens
  await take.roll();
  await take.shot("A-landing", async () => {
    // It ends with the page's last lines at the bottom of the window: the names of free services come after them
    const lastLines = (await page.locator(".ring").boundingBox())!;
    await take.scroll(lastLines.y + lastLines.height - page.viewportSize()!.height, 300);
  });
  await take.scrollToTop(4000);
  await take.shot("A-way-in", async () => {
    await take.press(page.getByRole("link", { name: "Try the sample case" }).first());
    await page.getByRole("heading", { name: "Check your timeline" }).waitFor();
  });
}

/** Shot C: the six files, the timeline, the photo behind Exhibit 3, and Looks right. */
export async function evidence(take: Take) {
  const { page } = take;
  await failOnError(page);
  await take.press(page.getByRole("tab", { name: "Evidence" }));
  await wait(500);
  await take.shot("C-evidence", async () => {
    const last = page.locator(".sb-file").last();
    await take.bring(last);
    await wait(1000);
    await take.scrollToTop(1200);
    await take.press(page.getByRole("tab", { name: "Timeline" }));
    await page.getByRole("heading", { name: "Check your timeline" }).waitFor();
  });
  const view = page.getByRole("link", { name: /^View exhibit 3 / });
  let photo: Page | undefined;
  await take.shot("C-view", async () => {
    await take.bring(view);
    await wait(700);
    [photo] = await Promise.all([page.context().waitForEvent("page"), take.press(view)]);
  });
  await take.aside("C-photo", photo!, 2500);
  await take.shot("C-looks-right", async () => {
    await take.press(page.getByRole("button", { name: "Looks right" }));
    await page.getByText("Timeline saved. You can start practising.").waitFor();
    await wait(1500); // the events go from pencil to ink, one after another
  });
}

/** Opens Before you start, up to the tap that starts round 1. */
export async function beforeRound1(take: Take) {
  const { page } = take;
  const rehearse = page.getByRole("tab", { name: "Rehearse" });
  if (await rehearse.isVisible()) await take.press(rehearse);
  await take.press(page.getByRole("link", { name: "Start a new round" }));
  await page.getByRole("button", { name: /^Start round 1/ }).waitFor();
}

/**
 * A spoken round, from the tap that starts it to its end. Shots D and I, and E, F and G out of it.
 * Each question and its answer go into `done` as they happen.
 */
export async function round(take: Take, number: 1 | 2, voice: Voice, done: Exchange[]): Promise<void> {
  const { page } = take;
  const answers = ROUNDS[number - 1]!;
  const mic = page.getByRole("button", { name: "Start answering" });
  const scored = page.locator(".sb-clarity__caption");
  const yours = page.locator(YOURS);
  const theirs = page.locator(THEIRS);
  const begun = Date.now();
  await wait(PACE.still);
  await take.press(page.getByRole("button", { name: `Start round ${number}` }));
  await scored.waitFor({ state: "hidden" }); // the last round's card is still there for a moment

  let under: Answer | undefined; // the question under way
  let times = 0; // how often it has been answered
  let zoomOut: (() => Promise<void>) | undefined;
  for (;;) {
    await mic.or(scored).first().waitFor({ timeout: 120_000 });
    await failOnError(page);
    if (zoomOut) {
      await wait(PACE.still + 500);
      await zoomOut();
      zoomOut = undefined;
    }
    if (await scored.isVisible()) break;
    const asked = ((await theirs.last().locator(".sb-turn__text").textContent()) ?? "").trim();
    const answer = FOLLOW_UP.test(asked) ? under : answers.find((a) => a.to.test(asked));
    times = answer !== undefined && answer === under ? times + 1 : 0;
    under = answer;
    if (!answer) take.notes.push(`Round ${number}: no answer in script.ts for "${asked}"`);
    const said = answer?.say[Math.min(times, answer.say.length - 1)] ?? NOTHING_TO_ADD;
    const file = answer ? `${number}-${answer.name}${times ? `-${Math.min(times, answer.say.length - 1) + 1}` : ""}` : "nothing-to-add";
    const line = voice(file, said);

    const before = { yours: await yours.count(), theirs: await theirs.count() };
    for (let tries = 1; ; tries++) {
      await wait(PACE.thinks);
      const tapped = Date.now();
      await take.press(mic);
      await wait(PACE.breath);
      await take.speak(line.sound, said);
      await settled(page, said);
      const sent = Date.now();
      await take.press(page.getByRole("button", { name: "Stop and send your answer" }));
      if (said === WILL_I_WIN && take.size === "laptop") zoomOut = await closeIn(take);
      const heard = await replied(page, before);
      if (heard === undefined) {
        take.notes.push(`Round ${number}: the app didn't catch "${said}"`);
        if (tries === 3) throw new Error(`The app didn't catch "${said}" three times`);
        continue;
      }
      done.push({ round: number, asked, said, file, recorded: line.recorded, heard, tapped, sent });
      break;
    }
    if (number === 1 && done.length === 1) await markAsCheck(page);
  }
  take.mark(number === 1 ? "D-round-1" : "I-round-2", begun, Date.now());
  if (number === 1) moments(take, done);
}

/**
 * Waits for the reply to Sam's answer and gives the answer as the record has it, or nothing when the
 * app says it didn't catch one. The last words can come in while the answer is being sent, so it's read
 * until the reply is there. After the last answer the score takes the record's place.
 */
async function replied(page: Page, before: { yours: number; theirs: number }): Promise<string | undefined> {
  let heard = "";
  for (const until = Date.now() + 90_000; Date.now() < until; await wait(100)) {
    const now = await page.evaluate(
      ([yours, theirs, had]) => ({
        text: document.querySelectorAll(yours)[had.yours]?.querySelector(".sb-turn__text")?.textContent.trim(),
        over: document.querySelectorAll(theirs).length > had.theirs || document.querySelector(".sb-clarity__caption") !== null,
      }),
      [YOURS, THEIRS, before] as const,
    );
    heard = now.text || heard;
    if (now.over) return heard;
    if (await page.getByText("We didn't catch that.").isVisible()) return undefined;
    await failOnError(page);
  }
  throw new Error("The app gave no reply for 90 seconds");
}

/**
 * Shot G on a laptop: the window closes in on the adjudicator and the record while the reply is on its
 * way. The question comes back with "Free legal help" under it, and 396 pixels down, just under that
 * heading and above the services' names, is where the window ends. A phone has no room for both, so
 * there the clip ends when the names come.
 */
async function closeIn(take: Take) {
  const words = (await take.page.locator(".sb-turn__text").last().boundingBox())!;
  return take.zoom(words.x - 23, (396 * 16) / 9);
}

/**
 * Waits until the record shows Sam's last word, and then for quiet. The browser's speech service can
 * send it more than two seconds after the sound is over.
 */
async function settled(page: Page, said: string) {
  const words = page.locator(".sb-turn--listening .sb-turn__text");
  const lastWord = (text: string) => text.toLowerCase().match(/[a-z0-9']+/g)?.at(-1)?.replace(/^(one|two|three|four|five|six)$/, (n) => `${["one", "two", "three", "four", "five", "six"].indexOf(n) + 1}`);
  let last = "";
  for (let since = Date.now(); Date.now() - since < (lastWord(last) === lastWord(said) ? PACE.done : PACE.late); await wait(60)) {
    const text = (await words.textContent({ timeout: 500 }).catch(() => "")) ?? "";
    if (text !== last) since = Date.now();
    last = text;
  }
}

/** Shots E, F and G: three moments of round 1, by what was asked. */
function moments(take: Take, exchanges: Exchange[]) {
  const spoken = (words: RegExp, after = 0) => take.lines.find((l) => l.who === "app" && l.start > after && words.test(l.text));
  /** Until the next thing the app says, so no clip ends in the middle of a line. */
  const quietUntil = (from: number, wanted: number) => Math.min(wanted, ...take.lines.filter((l) => l.start > from).map((l) => l.start - 60));

  const vague = exchanges.findIndex((x) => /when did the problem start/i.test(x.asked));
  const exact = exchanges[vague + 1];
  const asked = spoken(/when did the problem start/i);
  if (asked && exact && /what was the exact date/i.test(exact.asked)) take.mark("E-exact-date", asked.start - 1000, quietUntil(exact.sent, exact.sent + PACE.still));
  else take.notes.push("E-exact-date isn't there: the app didn't ask for the exact date after the vague answer.");

  const landlord = spoken(/hear from the landlord's side/i);
  const question = exchanges.find((x) => /questions for the landlord's representative/i.test(x.asked));
  const reply = question && take.lines.find((l) => l.who === "app" && l.start > question.sent);
  if (landlord && reply) take.mark("F-landlord", landlord.start - 1000, quietUntil(reply.start, reply.end + PACE.still));

  const win = exchanges.find((x) => x.said === WILL_I_WIN);
  const again = win && take.lines.filter((l) => l.who === "app" && l.start > win.sent)[1];
  if (win) take.mark("G-will-i-win", win.tapped - 1000, again ? again.end + PACE.still : win.sent + 6000);
}

/** Shots H and I's end: the score as it comes up, held for three seconds. */
export async function clarity(take: Take, name: string): Promise<number> {
  const { page } = take;
  const from = Date.now();
  await wait(5000); // the ruler fills and the number comes last, then the card stands still
  take.mark(name, from, Date.now());
  return Number(await page.locator(".sb-clarity__num").innerText());
}

/** Shot J: the hearing pack's timeline and exhibits, then its PDF. The sample's notes page has nothing on it. */
export async function pack(take: Take) {
  const { page } = take;
  await take.press(page.getByRole("link", { name: "Get the hearing pack" }));
  await page.getByText("Pro Se hearing pack").first().waitFor();
  await wait(800);
  const tab = (name: RegExp) => page.locator(".pack-binder__tabs").getByRole("tab", { name });
  await take.shot("J-pack", async () => {
    for (const name of [/Your timeline/, /Your exhibits/]) {
      if ((await tab(name).getAttribute("aria-selected")) !== "true") await take.press(tab(name));
      await wait(2000);
    }
  });
  await take.press(page.getByRole("button", { name: "Download PDF" }));
  const link = page.getByRole("link", { name: "Open the PDF" });
  await link.waitFor();
  const pdf = await fetch(new URL((await link.getAttribute("href"))!, page.url()));
  if (!pdf.ok) throw new Error(`The PDF's link answered ${pdf.status}`);
  const file = join(take.folder, "hearing-pack.pdf");
  writeFileSync(file, Buffer.from(await pdf.arrayBuffer()));
  take.others.push({ name: "J-pdf", seconds: await filmPdf(file, SIZES[take.size], join(take.folder, "J-pdf.mp4")) });
}
