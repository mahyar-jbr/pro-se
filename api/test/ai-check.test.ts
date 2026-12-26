// Tests for POST /ai-check (SB-157, SB-161): only the stack's secret opens it, and it says no more than
// whether the model answered and when the day's cost cap was reached. No model calls.
import { describe, expect, it, vi } from "vitest";
import type { ConverseFn } from "../../ai/src/index.ts";
import { createAiCheck, type AiCheck } from "../src/ai-check.ts";
import { createApp } from "../src/app.ts";

const secret = "fictional-stack-secret";

function setup(answer: AiCheck = { answers: true }, env: { purgeSecret?: string } = { purgeSecret: secret }) {
  const check = vi.fn(async () => answer);
  const app = createApp({ version: "fixture", ...env }, undefined, undefined, undefined, undefined, undefined, undefined, check);
  const ask = (value?: string) => app.request("/ai-check", { method: "POST", headers: value === undefined ? {} : { "X-Purge-Secret": value } });
  return { app, ask, check };
}

describe("POST /ai-check", () => {
  it("refuses anyone without the secret, and never asks the model for them", async () => {
    const { app, ask, check } = setup();
    for (const guess of [undefined, "", "wrong", `${secret}x`, "x".repeat(513)]) expect((await ask(guess)).status).toBe(403);
    expect((await app.request("/ai-check", { headers: { "X-Purge-Secret": secret } })).status).toBe(404);
    expect(check).not.toHaveBeenCalled();
  });

  it("refuses everyone on a stack with no secret", async () => {
    const { ask, check } = setup({ answers: true }, {});
    for (const guess of [undefined, "", "undefined"]) expect((await ask(guess)).status).toBe(403);
    expect(check).not.toHaveBeenCalled();
  });

  it("passes on whether the model answered, and keeps it out of caches", async () => {
    for (const answer of [{ answers: true }, { answers: false, error: "own_spend_limit" }, { answers: true, caps: [{ stoppedAt: "2026-12-28T15:01:00.000Z", full: false }] }] as AiCheck[]) {
      const { ask, check } = setup(answer);
      const res = await ask(secret);
      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(await res.json()).toEqual(answer);
      expect(check).toHaveBeenCalledTimes(1);
    }
  });

  it("doesn't exist where there's no model to ask", async () => {
    const app = createApp({ version: "fixture", purgeSecret: secret });
    expect((await app.request("/ai-check", { method: "POST", headers: { "X-Purge-Secret": secret } })).status).toBe(404);
  });
});

describe("what the check finds", () => {
  const cap = { stoppedAt: "2026-12-28T15:01:00.000Z", full: true };
  /** A model that answers both of the crisis check's questions with "none". */
  const answers: ConverseFn = async () =>
    ({ output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "answer", input: { means: "fixture", heard: "none", who: "none", fear: "none" } } }] } } }) as never;

  it("is whether the model answers, and a cap that was reached", async () => {
    expect(await createAiCheck(answers)()).toEqual({ answers: true });
    expect(await createAiCheck(answers, { reached: async () => [] })()).toEqual({ answers: true });
    expect(await createAiCheck(answers, { reached: async () => [cap] })()).toEqual({ answers: true, caps: [cap] });
    const down: ConverseFn = async () => { throw Object.assign(new Error("fixture"), { name: "overloaded_error" }); };
    expect(await createAiCheck(down, { reached: async () => [cap] })()).toEqual({ answers: false, error: "overloaded_error", caps: [cap] });
  });

  it("says when the count can't be read, and still whether the model answers", async () => {
    expect(await createAiCheck(answers, { reached: async () => { throw new Error("private words"); } })()).toEqual({ answers: true, caps: "unreadable" });
  });
});
