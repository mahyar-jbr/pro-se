// Tests for POST /ai-check (SB-157): only the stack's secret opens it, and it says no more than whether
// the model answered. No model calls.
import { describe, expect, it, vi } from "vitest";
import type { ModelCheck } from "../../ai/src/index.ts";
import { createApp } from "../src/app.ts";

const secret = "fictional-stack-secret";

function setup(answer: ModelCheck = { answers: true }, env: { purgeSecret?: string } = { purgeSecret: secret }) {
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
    for (const answer of [{ answers: true }, { answers: false, error: "own_spend_limit" }] as const) {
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
