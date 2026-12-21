/** The brand in the page's head: icons, the web manifest and the link preview all point at real files. */
import { existsSync, readFileSync } from "node:fs";
import { URL as NodeURL, fileURLToPath } from "node:url";

// Node's URL, not the page's: jsdom's resolves the test file's address differently
const web = (path: string) => fileURLToPath(new NodeURL(`../${path}`, import.meta.url));
const head = readFileSync(web("index.html"), "utf8");
const publicFile = (src: string) => web(`public${src}`);
/** The public address. The old one, shadowbox.amplify.app, serves the same site for old links. */
const SITE = "https://pro-se.amplify.app";

/** A meta tag's content, by its name or property. */
const meta = (key: string) => new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)"`).exec(head)?.[1];

/** A PNG's width and height, from its header. */
function pngSize(src: string) {
  const bytes = readFileSync(publicFile(src));
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

it("links the favicon, its PNG fallback, the home screen icon and the manifest, all of them real files", () => {
  const links = [...head.matchAll(/<link rel="(icon|apple-touch-icon|manifest)" href="([^"]+)"/g)].map((m) => m[2]!);
  expect(links).toEqual(["/favicon.svg", "/favicon-32.png", "/apple-touch-icon.png", "/manifest.webmanifest"]);
  for (const href of links) expect(existsSync(publicFile(href)), href).toBe(true);
  expect(pngSize("/favicon-32.png")).toEqual({ width: 32, height: 32 });
  expect(pngSize("/apple-touch-icon.png")).toEqual({ width: 180, height: 180 });
  for (const icon of ["/favicon.svg", "/art/brand/app-icon.svg"]) {
    expect(readFileSync(publicFile(icon), "utf8")).toContain('aria-label="Pro Se"');
  }
});

it("gives link previews the share image at its real size, with the page's own description", () => {
  const image = `${SITE}/art/brand/social-prose.png`;
  const alt = "Pro Se: Rehearse your hearing out loud. A practice tool, not legal advice.";
  expect(meta("og:image")).toBe(image); // crawlers need the full address
  expect(meta("twitter:image")).toBe(image);
  expect(meta("twitter:card")).toBe("summary_large_image");
  const size = pngSize(new URL(image).pathname);
  expect(size).toEqual({ width: 1200, height: 630 });
  expect([meta("og:image:width"), meta("og:image:height")]).toEqual([String(size.width), String(size.height)]);
  expect(meta("og:image:alt")).toBe(alt);
  expect(meta("twitter:image:alt")).toBe(alt);
  // One description everywhere, and one title
  expect(meta("og:description")).toBe(meta("description"));
  expect(meta("twitter:description")).toBe(meta("description"));
  const title = /<title>([^<]+)<\/title>/.exec(head)?.[1];
  expect(title).toBe("Pro Se: rehearse your hearing out loud");
  expect(meta("og:site_name")).toBe("Pro Se");
  expect(meta("og:url")).toBe(`${SITE}/`);
  expect([meta("og:title"), meta("twitter:title")]).toEqual([title, title]);
});

it("lists home screen icons that exist at the sizes it gives, with a maskable one", () => {
  const manifest = JSON.parse(readFileSync(publicFile("/manifest.webmanifest"), "utf8")) as {
    name: string;
    short_name: string;
    icons: { src: string; sizes: string; type: string; purpose: string }[];
  };
  expect(manifest.name).toBe("Pro Se");
  expect(manifest.short_name).toBe("Pro Se");
  for (const icon of manifest.icons) {
    expect(existsSync(publicFile(icon.src)), icon.src).toBe(true);
    if (icon.type === "image/png") {
      const { width, height } = pngSize(icon.src);
      expect(icon.sizes).toBe(`${width}x${height}`);
    }
  }
  expect(manifest.icons.filter((i) => i.purpose === "maskable")).toHaveLength(1);
});

it("uses Pro Se as the managed auth email name while retaining the Amplify app name", () => {
  const config = readFileSync(web("../amplify.jsonc"), "utf8");
  expect([...config.matchAll(/"appName"\s*:\s*"([^"]+)"/g)].map((match) => match[1])).toEqual(["Pro Se", "Pro Se"]);
  expect(config).toMatch(/"name"\s*:\s*"shadowbox"/);
});

it("serves the public address from an app with no backend, whose pages production's sign-in trusts", () => {
  const [main, copy] = ["../amplify.jsonc", "../amplify.site.jsonc"].map((path) => readFileSync(web(path), "utf8")) as [string, string];
  expect(copy).toMatch(/"name"\s*:\s*"pro-se"/);
  expect(copy).not.toMatch(/"backend"\s*:/); // a third backend is more than the Basic plan allows
  const deepLinks = (config: string) => /"spa_fallback"\s*:\s*"([^"]+)"/.exec(config)?.[1];
  expect(deepLinks(copy)).toBe("/index.html");
  expect(deepLinks(copy)).toBe(deepLinks(main));
  expect(main).toContain(`"trustedOrigins": ["${SITE}"]`);
});
