// Bundles the two Lambda entry points into api/dist, with everything they import
// (the AI module and the contract included), for `sam deploy` and CI's API deploy.
// The commit goes into the bundle, so /health names the code that is running even
// after a code-only deploy (infra/deploy-api-code.sh).
import { cp } from "node:fs/promises";
import { execSync } from "node:child_process";
import { build } from "esbuild";

function buildVersion(): string | undefined {
  if (process.env.BUILD_VERSION) return process.env.BUILD_VERSION.slice(0, 7);
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return undefined;
  }
}
const version = buildVersion();

await build({
  entryPoints: { lambda: "src/lambda.ts", nightly: "src/nightly.ts" },
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  outExtension: { ".js": ".mjs" },
  minify: true,
  sourcemap: true,
  // Some dependencies still call require(); this gives ESM bundles a working one.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  define: { "process.env.BUILD_VERSION": version ? JSON.stringify(version) : "undefined" },
  logLevel: "info",
});

await cp(new URL("../src/pack-fonts/", import.meta.url), new URL("../dist/pack-fonts/", import.meta.url), { recursive: true });
