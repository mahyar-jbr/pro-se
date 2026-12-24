/**
 * Shot B: the sample's six files go into a case of a test account's own, and the real reader builds
 * the timeline from them. It can't run on the live site, which has no test accounts. Signing in, the
 * new case and its consent aren't filmed, and the case is deleted after the take.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { Page } from "@playwright/test";
import type { Take } from "./take.ts";

const SAMPLE = join(import.meta.dirname, "../public/sample");

/** The sample's files, under the names someone would give them. */
const FILES = [
  { from: "exhibit-1.png", name: "Text to the manager.png", mimeType: "image/png" },
  { from: "exhibit-2.png", name: "Reply from the manager.png", mimeType: "image/png" },
  { from: "exhibit-3.jpg", name: "Thermostat.jpg", mimeType: "image/jpeg" },
  { from: "exhibit-4.pdf", name: "Follow-up email.pdf", mimeType: "application/pdf" },
  { from: "exhibit-5.pdf", name: "Inspection notice.pdf", mimeType: "application/pdf" },
  { from: "exhibit-6.pdf", name: "Hydro bill.pdf", mimeType: "application/pdf" },
];

/** Every card but the empty one, which adds a file. */
const CARDS = ".sb-file:not(.sb-file--add)";

export function hasTestAccounts(site: string): boolean {
  const { hostname } = new URL(site);
  return hostname === "localhost" || hostname.endsWith("--shadowbox-dev.amplify.app");
}

/**
 * Signs in with the site's one test account, which is made on the first take. The address is made
 * up, and the password stays in a private file beside the clips. Neither is ever in the repo.
 */
export async function signIn(page: Page, site: string, folder: string): Promise<string> {
  const accounts = join(folder, "accounts");
  const file = join(accounts, `${new URL(site).hostname}.json`);
  const isNew = !existsSync(file);
  if (isNew) {
    mkdirSync(accounts, { recursive: true });
    const made = { email: `video-${randomBytes(4).toString("hex")}@example.com`, password: randomBytes(18).toString("base64url") };
    writeFileSync(file, JSON.stringify(made), { mode: 0o600 });
  }
  const { email, password } = JSON.parse(readFileSync(file, "utf8")) as { email: string; password: string };
  try {
    await page.goto("/cases");
    if (isNew) await page.getByRole("button", { name: "Create an account" }).click();
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: isNew ? "Create account" : "Sign in", exact: true }).last().click();
    await page.getByRole("link", { name: "Start a new case" }).first().waitFor();
  } catch (e) {
    throw new Error(`${email} can't sign in to ${site}. ${(e as Error).message.replaceAll(password, "(password)")}`);
  }
  return email;
}

/** A case with nothing in it yet, called what the sample is called. */
export async function newCase(page: Page) {
  await page.getByRole("link", { name: "Start a new case" }).first().click();
  await page.getByLabel("Short title").fill("No heat, Nov 3 to Dec 14");
  await page.getByLabel(/^Hearing date/).fill("2027-01-20");
  await page.getByRole("checkbox", { name: "I understand" }).check({ force: true });
  await page.getByRole("button", { name: "Create my case" }).click();
  await page.getByText("No files yet").waitFor();
}

/** The six files go in and are read, two at a time. Then the timeline they made, from its first event to its last. */
export async function upload(take: Take) {
  const { page } = take;
  const cards = page.locator(CARDS);
  const status = (words: string) => cards.filter({ hasText: words });
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  await wait(1500);
  await take.roll();
  await take.shot("B-files", async () => {
    await take.press(page.getByRole("button", { name: "Add a file" }));
    await wait(1200);
    const picker = page.waitForEvent("filechooser");
    await take.press(page.getByRole("button", { name: /^Choose a file/ }));
    await (await picker).setFiles(FILES.map(({ from, name, mimeType }) => ({ name, mimeType, buffer: readFileSync(join(SAMPLE, from)) })));
    // Down until the last card is in the window too, so you see each file being read
    const last = cards.nth(FILES.length - 1);
    await last.waitFor();
    await wait(1200);
    const { y, height } = (await last.boundingBox())!;
    await take.scroll(Math.max(0, y + height + 40 - page.viewportSize()!.height));
    const next = page.getByRole("link", { name: "Check your timeline" });
    await next.or(status("Couldn't read")).or(status("Didn't upload")).first().waitFor({ timeout: 180_000 });
    if (!(await next.isVisible())) throw new Error("A file wasn't read. Record this shot again.");
    await wait(1500);
    await take.bring(next);
  });
  await take.shot("B-timeline", async () => {
    await take.press(page.getByRole("link", { name: "Check your timeline" }));
    await page.getByRole("heading", { name: "Check your timeline" }).waitFor();
    if ((await page.locator(".sb-event").count()) === 0) throw new Error("The reader found no events in the files. Record this shot again.");
    await wait(1200);
    await take.bring(page.locator(".sb-event").last());
  });
}

/** Delete my case. The app waits for the last upload's link to run out first, up to six minutes. */
export async function deleteCase(page: Page) {
  await page.getByRole("button", { name: "Case settings" }).click();
  await page.getByRole("button", { name: "Delete my case" }).click();
  await page.getByRole("button", { name: "Delete my case now" }).click();
  await page.waitForURL(/\/cases$/, { timeout: 480_000 });
}
