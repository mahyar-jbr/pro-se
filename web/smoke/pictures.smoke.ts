/**
 * Live check (SB-73): a phone in dark mode gets the pictures the site's build allows. With Night off
 * (VITE_NIGHT_THEME unset, as on production until the theme ships) it gets the Day pictures only, in
 * the landing's HTML and once the app runs. With Night on (<html data-night="1">) it gets the night
 * copies. It never makes an account.
 *
 *   BASE_URL=https://shadowbox.amplify.app npm run smoke
 */
import { expect, test, type Page } from "@playwright/test";

/** A painted scene's night copy (lib/theme.ts nightPlate). */
const NIGHT_FILE = /\/art\/scenes\/[a-z-]+-night-/;
/** A <source> that lets a dark device pick the night copy. */
const NIGHT_SOURCE = /<source[^>]*media="\(prefers-color-scheme: dark\)/;

test.use({ colorScheme: "dark", viewport: { width: 390, height: 844 } });

/** Every picture the page shows or could pick: images as loaded, and the sources of pictures and loops. */
async function pictures(page: Page): Promise<string[]> {
  return page.evaluate(() => [
    ...[...document.images].map((img) => img.currentSrc || img.src),
    ...[...document.querySelectorAll("source")].map((s) => s.getAttribute("srcset") ?? s.getAttribute("src") ?? ""),
  ]);
}

test("a phone in dark mode gets the pictures the build allows", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.ok(), "The landing didn't load").toBe(true);
  const html = (await response?.text()) ?? "";
  const nightOn = /<html[^>]*data-night="1"/.test(html);
  test.info().annotations.push({ type: "night", description: nightOn ? "on: night copies expected" : "off: Day pictures only" });

  await test.step("The landing's HTML, before the app runs", async () => {
    // A built site has the landing in its HTML; a dev server's page is empty until the app runs
    if (!/<h1[^>]*>Rehearse your hearing out loud\./.test(html)) {
      test.info().annotations.push({ type: "html", description: "not prerendered here (a dev server): nothing to check before the app runs" });
      return;
    }
    if (nightOn) {
      expect(html, "Night is on, but the landing's HTML has no night sources").toMatch(NIGHT_SOURCE);
    } else {
      expect(html, "Night is off, but the landing's HTML lets a dark phone pick a night picture").not.toMatch(NIGHT_SOURCE);
      expect(html, "Night is off, but the landing's HTML names a night picture").not.toMatch(NIGHT_FILE);
    }
  });

  for (const [path, heading] of [
    ["/", "Rehearse your hearing out loud."],
    ["/how-it-works", "How Pro Se works"],
    ["/sign-in", "Sign in"],
  ] as const) {
    await test.step(`${heading}, once the app runs`, async () => {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      await page.waitForLoadState("load");
      const theme = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
      const night = (await pictures(page)).filter((src) => NIGHT_FILE.test(src));
      if (nightOn) {
        expect(theme, `${path}: a dark phone should open in Night`).toBe("dark");
        expect(night.length, `${path}: Night is on, but no night picture is shown`).toBeGreaterThan(0);
      } else {
        expect(theme, `${path}: Night is off, but the page has a theme set`).toBeNull();
        expect(night, `${path}: Night is off, but a night picture is shown`).toEqual([]);
      }
    });
  }
});
