// POST /ai-check (SB-157): does the model answer? Only the nightly Lambda asks, once a night, because a
// round finishes on the app's own lines when the model is off. It needs the stack's secret, like
// /purge, and it takes nothing from the caller. The answer is a yes, or a no with the error's name.
import type { Hono } from "hono";
import type { ModelCheck } from "../../ai/src/index.ts";
import type { ApiError } from "../contract.ts";
import type { AppEnv } from "./app.ts";
import { validSecret } from "./retention.ts";

const refused = { error: { code: "forbidden", message: "This action is unavailable." } } satisfies ApiError;

export function registerAiCheck(app: Hono, env: AppEnv, check: () => Promise<ModelCheck>) {
  app.post("/ai-check", async (c) => {
    c.header("Cache-Control", "no-store");
    if (!validSecret(c.req.header("X-Purge-Secret"), env.purgeSecret)) return c.json(refused, 403);
    return c.json(await check());
  });
}
