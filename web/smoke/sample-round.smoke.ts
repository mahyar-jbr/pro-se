/**
 * Live smoke test: one new guest walks the sample case on a real site, the way a judge would,
 * from the timeline through a typed round, Clarity and feedback to the hearing pack. It never makes
 * an account; the guest's copy of the sample deletes itself after 24 hours. Each step names itself
 * when it fails.
 *
 *   BASE_URL=https://pro-se.amplify.app npm run smoke
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";
import { SCORE_CAPTION } from "../../api/contract";

/** axe, to check the words' contrast on the live pages */
const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

/** Every answer has a date and an exhibit number, the two things the score listens for first. */
const ANSWER = "On November 3, 2026, I texted the property manager that the heat was off. That text is Exhibit 1.";
/** A round asks about a dozen questions. Past this many answers the test ends the round itself. */
const MOST_ANSWERS = 25;
const BETWEEN_ROUNDS = /\/cases\/[^/]+\/rounds\/[^/]+$/;

/** Stops the test with the app's own words when the screen shows an error. */
async function failOnError(page: Page, step: string) {
  const error = page.locator(".sb-notice--error").first();
  if (await error.isVisible()) {
    throw new Error(`${step}: the app shows an error: "${(await error.innerText()).replace(/\s+/g, " ").trim()}"`);
  }
}

/**
 * Every word on screen passes WCAG AA contrast, in Day and in Night (SB-73). Night is shown by hand,
 * with the colours snapping as lib/theme.ts switches them, so it's checked even where the build
 * doesn't offer it yet. axe goes in the way its Playwright helper puts it, which the site's CSP allows.
 */
async function expectReadable(page: Page, where: string) {
  await page.evaluate(AXE);
  const problems = await page.evaluate(async () => {
    type Axe = { run: (context: Document, options: object) => Promise<{ violations: { help: string; nodes: { target: string[]; any: { message: string }[] }[] }[] }> };
    const axe = (window as unknown as { axe: Axe }).axe;
    const root = document.documentElement;
    const was = root.getAttribute("data-theme");
    await document.fonts.ready;
    // Wait for the route and timeline fades before measuring their final colours.
    for (let frame = 0; frame < 4; frame++) {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const finite = document.getAnimations().filter((animation) =>
        animation.playState === "running" && Number.isFinite(animation.effect?.getComputedTiming().endTime));
      if (!finite.length) break;
      await Promise.allSettled(finite.map((animation) => animation.finished));
    }
    const show = async (theme: string | null) => {
      root.classList.add("theme-switching");
      if (theme === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", theme);
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      root.classList.remove("theme-switching");
    };
    const found: string[] = [];
    for (const [theme, name] of [["light", "Day"], ["dark", "Night"]]) {
      await show(theme!);
      const result = await axe.run(document, { runOnly: ["color-contrast"], resultTypes: ["violations"] });
      for (const rule of result.violations) {
        for (const node of rule.nodes) found.push(`${name}: ${node.target.join(" ")}: ${node.any[0]?.message ?? rule.help}`);
      }
    }
    await show(was);
    return found;
  });
  expect(problems, `${where}: words below WCAG AA contrast`).toEqual([]);
}

/**
 * Marks this run's scoring and survey calls as a check (X-Shadowbox-Check: 1), so Gate 2's count of
 * real tester rounds leaves them out (SB-98). Only those two calls carry it; adding it to every call
 * would fail the API's CORS, which allows no such header. Once any route is in, Playwright answers
 * every later CORS preflight itself, so it goes in late: after the first answer, when the guest,
 * timeline, round and turn calls have all been through the API's real preflight. Not later than
 * that: a round that ends by itself opens Between rounds, which scores it at once.
 */
async function tagAsCheck(page: Page) {
  await page.route(
    (url) => url.hostname.endsWith(".on.aws") && /^\/(score|feedback)$/.test(url.pathname),
    async (route) => route.continue({ headers: { ...(await route.request().allHeaders()), "x-shadowbox-check": "1" } }),
  );
}

test.beforeAll(() => {
  if (!process.env.BASE_URL) {
    throw new Error("Set BASE_URL to the site to test, for example BASE_URL=https://pro-se.amplify.app npm run smoke");
  }
});

test("a guest runs a typed round of the sample case, from the timeline to the hearing pack", async ({ page }) => {
  const signUps: string[] = [];
  page.on("request", (request) => {
    if (/sign-?up/i.test(request.url())) signUps.push(request.url());
  });
  const error = page.locator(".sb-notice--error").first();
  const roundIsOver = () => BETWEEN_ROUNDS.test(new URL(page.url()).pathname);

  await test.step("Open the sample case", async () => {
    await page.goto("/sample");
    const timeline = page.getByRole("heading", { name: "Check your timeline" });
    await expect(timeline.or(error), "Open the sample case: neither the timeline nor an error showed").toBeVisible({ timeout: 60_000 });
    await failOnError(page, "Open the sample case");
    await expectReadable(page, "The timeline");
  });

  await test.step("Check the timeline with Looks right", async () => {
    await page.getByRole("button", { name: "Looks right" }).click();
    const saved = page.getByText("Timeline saved. You can start practising.");
    await expect(saved.or(error), "Looks right: the timeline didn't save").toBeVisible();
    await failOnError(page, "Looks right");
  });

  const send = page.getByRole("button", { name: "Send answer" });
  await test.step("Start round 1 in typed mode, from Before you start", async () => {
    // Rehearse opens Before you start; on a device that hasn't practised yet it offers the mic check or typing
    await page.getByRole("link", { name: "Start a new round" }).click();
    const before = page.getByRole("heading", { name: "Before you start" });
    await expect(before.or(error), "Start round 1: Before you start didn't open").toBeVisible();
    await failOnError(page, "Before you start");
    await expectReadable(page, "Before you start");
    await page.getByRole("button", { name: "Type my answers" }).click();
    await expect(send.or(error), "Start round 1: the first question never came").toBeVisible({ timeout: 60_000 });
    await failOnError(page, "Start round 1");
  });

  let answers = 0;
  /** This run's score and survey calls are marked as a check (see tagAsCheck). */
  let tagged = false;
  await test.step("Answer each question with a date and Exhibit 1", async () => {
    const record = page.getByRole("log", { name: "Hearing transcript" });
    while (!roundIsOver() && answers < MOST_ANSWERS) {
      const before = await record.locator(":scope > *").count();
      await page.locator("textarea").fill(ANSWER);
      await send.click();
      answers += 1;
      // The round moves on (a reply, then the box is ready again) or ends (Between rounds opens).
      await expect
        .poll(
          async () => {
            if (roundIsOver()) return "over";
            if (await error.isVisible()) return "error";
            const replied = (await record.locator(":scope > *").count()) >= before + 2;
            return replied && (await send.isVisible()) && (await send.isEnabled()) ? "ready" : "waiting";
          },
          { message: `Answer ${answers}: no reply came back`, timeout: 90_000, intervals: [500] },
        )
        .not.toBe("waiting");
      // Once the round is over, Between rounds is the next step's to check
      if (roundIsOver()) break;
      await failOnError(page, `Answer ${answers}`);
      if (answers === 1) {
        await expectReadable(page, "The round, after an answer");
        await tagAsCheck(page);
        tagged = true;
      }
    }
    expect(answers, "The round ended before the first answer").toBeGreaterThan(0);
    test.info().annotations.push({ type: "answers", description: `${answers}, ${roundIsOver() ? "and the round ended by itself" : "then the test ended the round"}` });
  });

  await test.step("End the round", async () => {
    // Only if the round ended at the first answer: then at least the survey is marked
    if (!tagged) {
      await tagAsCheck(page);
      tagged = true;
      test.info().annotations.push({ type: "check", description: "the round ended at its first answer, so its score went out unmarked" });
    }
    if (!roundIsOver()) {
      await page.getByRole("button", { name: "End the round" }).click();
      await page.getByRole("dialog", { name: "Leave this round?" }).getByRole("button", { name: "End the round" }).click();
    }
    await expect.poll(roundIsOver, { message: "End the round: Between rounds didn't open", timeout: 30_000 }).toBe(true);
  });

  await test.step("See the Clarity card and its caption, word for word", async () => {
    const caption = page.locator(".sb-clarity__caption");
    await expect(caption.or(error), "Clarity card: neither the score nor an error showed").toBeVisible({ timeout: 90_000 });
    await failOnError(page, "Clarity card");
    await expect(caption, "Clarity card: the caption isn't word for word").toHaveText(SCORE_CAPTION);
    await expectReadable(page, "Between rounds");
  });

  await test.step("Save the two survey answers", async () => {
    const survey = page.getByRole("form", { name: "Two quick questions" });
    await survey.getByRole("radio", { name: "4", exact: true }).check();
    await survey.getByRole("radio", { name: "No", exact: true }).check();
    const [reply] = await Promise.all([
      page.waitForResponse((response) => response.request().method() === "POST" && /\/feedback$/.test(new URL(response.url()).pathname)),
      survey.getByRole("button", { name: "Send answers" }).click(),
    ]);
    expect(reply.status(), "Feedback: the survey didn't save").toBe(200);
    expect(await reply.json()).toEqual({ saved: true });
    await expect(page.getByText("Thanks. Your answers are saved with no name or case attached.")).toBeVisible();
  });

  await test.step("Open the hearing pack", async () => {
    await page.getByRole("link", { name: "Get the hearing pack" }).click();
    await expect(page.getByText("Pro Se hearing pack"), "Hearing pack: the pack didn't open").toBeVisible();
    await failOnError(page, "Hearing pack");
    await expectReadable(page, "The hearing pack");
  });

  expect(signUps, "The smoke test must never make an account").toEqual([]);
});
