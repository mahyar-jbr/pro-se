/**
 * Runs after `vite build`. Puts the landing page's HTML into dist/index.html,
 * so a reader that doesn't run JavaScript (a search bot, an AI judge, a slow
 * phone) still gets the headline, what Pro Se does, the three rules and the
 * link to the sample case. React replaces it when the app starts.
 *
 * Not server rendering: it runs once, here, at build time. Fails the build if
 * the page comes out without the parts that matter.
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const webDir = fileURLToPath(new URL("..", import.meta.url));
const pageFile = new URL("../dist/index.html", import.meta.url);
const EMPTY_ROOT = '<div id="root"></div>';
const MUST_HAVE = ["Rehearse your hearing out loud.", 'href="/sample"', "The lines we hold", "Practice, never advice"];

const vite = await createServer({
  root: webDir,
  mode: "production",
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true, hmr: false, ws: false },
});
try {
  const { renderLanding } = await vite.ssrLoadModule("/src/prerender.tsx");
  const body = renderLanding();
  const missing = MUST_HAVE.filter((part) => !body.includes(part));
  if (missing.length > 0) throw new Error(`The landing page came out without: ${missing.join(", ")}`);

  const page = await readFile(pageFile, "utf8");
  if (!page.includes(EMPTY_ROOT)) throw new Error(`dist/index.html has no empty ${EMPTY_ROOT} to fill`);
  await writeFile(pageFile, page.replace(EMPTY_ROOT, `<div id="root"><div class="prerender">${body}</div></div>`));
  console.log(`Landing page written into dist/index.html (${(body.length / 1024).toFixed(1)} kB).`);
} finally {
  await vite.close();
}
