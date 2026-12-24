/** Vite and Vitest settings for the web app. */
import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { loadEnv, type Plugin } from "vite";
import { defineConfig } from "vitest/config";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

/** Night (SB-73) only where the build sets VITE_NIGHT_THEME=1: index.html's first-paint script reads this mark. */
function nightFlag(on: boolean): Plugin {
  return {
    name: "shadowbox-night-flag",
    transformIndexHtml: (html) => (on ? html.replace('<html lang="en">', '<html lang="en" data-night="1">') : html),
  };
}

/**
 * Starts connecting to the API while the page's own files are still arriving, so the first call doesn't
 * wait for a connection. Nothing is sent, so the backend stays asleep. Our calls carry no cookies, and
 * Safari only shares the connection with them when "anonymous" is written out.
 */
function apiConnection(address = ""): Plugin {
  const href = URL.canParse(address) ? new URL(address).origin : "";
  return {
    name: "shadowbox-api-connection",
    transformIndexHtml: () => (href ? [{ tag: "link", attrs: { rel: "preconnect", href, crossorigin: "anonymous" }, injectTo: "head-prepend" }] : []),
  };
}

/** This build's public settings, from the environment or an .env file. */
const settings = (mode: string) => loadEnv(mode, process.cwd(), "VITE_");

export default defineConfig(({ mode }) => ({
  plugins: [
    // `npm run dev:phone` serves HTTPS on the local network, because phones only allow the mic on secure pages.
    ...(mode === "phone" ? [react(), basicSsl()] : [react()]),
    nightFlag(settings(mode).VITE_NIGHT_THEME === "1"),
    apiConnection(settings(mode).VITE_API_BASE_URL),
  ],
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
}));
