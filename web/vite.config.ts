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
    name: "nolo-night-flag",
    transformIndexHtml: (html) => (on ? html.replace('<html lang="en">', '<html lang="en" data-night="1">') : html),
  };
}

export default defineConfig(({ mode }) => ({
  // `npm run dev:phone` serves HTTPS on the local network, because phones only allow the mic on secure pages.
  plugins: [...(mode === "phone" ? [react(), basicSsl()] : [react()]), nightFlag(loadEnv(mode, process.cwd(), "VITE_").VITE_NIGHT_THEME === "1")],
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
