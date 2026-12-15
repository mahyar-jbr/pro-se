/** Vite and Vitest settings for the web app. */
import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { loadEnv, type Plugin } from "vite";
import { defineConfig } from "vitest/config";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

/** Public metadata and Night's first-paint mark are set at build time. */
function pageMetadata(night: boolean, publicOrigin: string | undefined): Plugin {
  const existingOrigin = "https://shadowbox.amplify.app";
  let origin = existingOrigin;
  if (publicOrigin) {
    const allowedOrigin = URL.canParse(publicOrigin) ? new URL(publicOrigin) : undefined;
    if (allowedOrigin?.protocol !== "https:" ||
      (publicOrigin !== allowedOrigin.origin && publicOrigin !== `${allowedOrigin.origin}/`)) {
      throw new Error("VITE_SITE_ORIGIN must be an HTTPS origin without credentials, a path, a query or a fragment.");
    }
    origin = allowedOrigin.origin;
  }
  return {
    name: "nolo-page-metadata",
    transformIndexHtml(html) {
      const metadata = html.replaceAll(`content="${existingOrigin}/`, `content="${origin}/`);
      return night ? metadata.replace('<html lang="en">', '<html lang="en" data-night="1">') : metadata;
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  return {
    // `npm run dev:phone` serves HTTPS on the local network, because phones only allow the mic on secure pages.
    plugins: [...(mode === "phone" ? [react(), basicSsl()] : [react()]), pageMetadata(env.VITE_NIGHT_THEME === "1", env.VITE_SITE_ORIGIN)],
    // The app imports the shared API contract from ../api.
    server: { fs: { allow: [repoRoot] } },
    // Gen 3 sets these for every build and for `aws amplifygen3 local run`, without a public
    // prefix, so they reach the browser only through here (D79). Both are public by design:
    // the backend's address and its publishable key. Never put anything secret here.
    define: {
      "import.meta.env.AMPLIFY_BACKEND_URL": JSON.stringify(process.env.AMPLIFY_BACKEND_URL ?? ""),
      "import.meta.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY": JSON.stringify(process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? ""),
    },
    test: {
      environment: "jsdom",
      globals: true,
      restoreMocks: true,
    },
  };
});
