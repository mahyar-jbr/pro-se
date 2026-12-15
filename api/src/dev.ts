// Runs the API with plain Node on loopback. Scripted routes are opt-in.
// Point it at the local Gen 3 backend with AMPLIFY_BACKEND_URL=http://localhost:3001.
import { serve } from "@hono/node-server";
import { cors } from "hono/cors";
import { createScriptedApi } from "../stubs/index.ts";
import { createApp, envFromProcess } from "./app.ts";

// Old local scripts still work. An explicitly supplied Nolo setting wins.
const mode = process.env.NOLO_API_MODE ?? process.env.SHADOWBOX_API_MODE;
const fixtureToken = process.env.NOLO_FIXTURE_USER_TOKEN ?? process.env.SHADOWBOX_FIXTURE_USER_TOKEN;
const scripted = mode === "local-scripted" ? createScriptedApi({
  mode,
  fixtureUser: (headers) => fixtureToken && headers.get("Authorization") === `Bearer ${fixtureToken}`
    ? "local-fixture-user" : undefined,
  purgeSecret: process.env.NOLO_FIXTURE_PURGE_SECRET ?? process.env.SHADOWBOX_FIXTURE_PURGE_SECRET,
}) : undefined;

const app = createApp(envFromProcess(), scripted && ((local) => {
  local.use("*", cors({
    origin: ["http://localhost:5173", "http://127.0.0.1:5173"],
    allowHeaders: ["Authorization", "Content-Type", "X-Guest-Token"],
    allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  }));
  local.all("*", (c) => scripted(c.req.raw));
}));

const port = Number(process.env.PORT ?? 8787);
// Requests to this listener are always local, so they share one guest IP bucket.
serve({ fetch: (request) => app.fetch(request, { requestContext: { http: { sourceIp: "127.0.0.1" } } }),
  hostname: "127.0.0.1", port }, (address) => {
  console.log(`Nolo API on http://${address.address}:${address.port}`);
});
