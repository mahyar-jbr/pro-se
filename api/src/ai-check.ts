// POST /ai-check: does the model answer (SB-157), and was the AI's daily cost cap reached (SB-161)? Only
// the nightly Lambda asks, once a night, because a round finishes on the app's own lines when the model
// is off. It needs the stack's secret, like /purge, and it takes nothing from the caller. The answer is a
// yes, or a no with the error's name, and when the cap stopped the AI yesterday or today.
import type { Hono } from "hono";
import { checkModel, type ConverseFn, type ModelCheck } from "../../ai/src/index.ts";
import type { ApiError } from "../contract.ts";
import type { AiCap, CapReached } from "./ai-cap.ts";
import type { AppEnv } from "./app.ts";
import { validSecret } from "./retention.ts";

const refused = { error: { code: "forbidden", message: "This action is unavailable." } } satisfies ApiError;

/** What the nightly check hears. "unreadable": the day's count couldn't be read, so the cap may not work. */
export type AiCheck = ModelCheck & { caps?: CapReached[] | "unreadable" };

/** The check. It asks the model itself, past the cap, so a day that's used up doesn't look like an AI that's down. */
export const createAiCheck = (model: ConverseFn, cap?: Pick<AiCap, "reached">) => async (): Promise<AiCheck> => {
  const [answer, caps] = await Promise.all([checkModel({ converse: model }), cap?.reached().catch(() => "unreadable" as const)]);
  return caps?.length ? { ...answer, caps } : answer;
};

export function registerAiCheck(app: Hono, env: AppEnv, check: () => Promise<AiCheck>) {
  app.post("/ai-check", async (c) => {
    c.header("Cache-Control", "no-store");
    if (!validSecret(c.req.header("X-Purge-Secret"), env.purgeSecret)) return c.json(refused, 403);
    return c.json(await check());
  });
}
