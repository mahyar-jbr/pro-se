// Tests for the nightly check: quiet when healthy or when a sleeping backend wakes for the
// second try, an alert when the database or the API is down twice.
import { describe, expect, it } from "vitest";
import { asksTheModel, RETRY_AFTER_MS, runNightly } from "../src/nightly.ts";

/** Each /health call gets the next answer; the last one repeats. */
function setup(...answers: (Response | Error)[]) {
  const alerts: { subject: string; message: string }[] = [];
  const urls: string[] = [];
  const waits: number[] = [];
  const deps = {
    apiUrl: "https://api.example.lambda-url.us-east-1.on.aws/",
    fetch: (async (url: string) => {
      urls.push(url);
      const answer = answers[Math.min(urls.length - 1, answers.length - 1)];
      if (answer instanceof Error) throw answer;
      return answer.clone();
    }) as unknown as typeof fetch,
    alert: async (subject: string, message: string) => {
      alerts.push({ subject, message });
    },
    now: () => new Date("2026-12-08T08:00:00Z"),
    sleep: async (ms: number) => {
      waits.push(ms);
    },
  };
  return { deps, alerts, urls, waits };
}

const down = () => Response.json({ ok: false, version: "v", db: "down" }, { status: 503 });
const ok = () => Response.json({ ok: true, version: "v", db: "ok" });
const batch = (deletedCases: number, more: boolean) => Response.json({ deletedCases }, {
  headers: { "X-Purge-More": String(more) },
});

describe("runNightly", () => {
  it("stays quiet when /health is ok", async () => {
    const { deps, alerts, urls, waits } = setup(ok());
    expect(await runNightly(deps)).toEqual({ healthy: true, status: 200, alerted: false });
    expect(urls).toEqual(["https://api.example.lambda-url.us-east-1.on.aws/health"]);
    expect(alerts).toHaveLength(0);
    expect(waits).toHaveLength(0);
  });

  it("stays quiet when the backend was asleep and answers the second time", async () => {
    const { deps, alerts, urls, waits } = setup(down(), ok());
    expect(await runNightly(deps)).toEqual({ healthy: true, status: 200, alerted: false });
    expect(urls).toHaveLength(2);
    expect(waits).toEqual([RETRY_AFTER_MS]);
    expect(alerts).toHaveLength(0);
  });

  it("emails us when the database is down twice in a row", async () => {
    const { deps, alerts, urls } = setup(down());
    expect(await runNightly(deps)).toMatchObject({ healthy: false, status: 503, alerted: true });
    expect(urls).toHaveLength(2);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].subject).toBe("Shadowbox: /health failed");
    expect(alerts[0].message).toContain("database down");
    expect(alerts[0].message).toContain("backend resume");
  });

  it("emails us when the API can't be reached", async () => {
    const { deps, alerts } = setup(new Error("timeout"));
    expect(await runNightly(deps)).toMatchObject({ healthy: false, status: "unreachable", alerted: true });
    expect(alerts).toHaveLength(1);
  });
});

it("calls the protected purge after health using a secret header", async () => {
  const { deps, alerts } = setup(ok());
  const calls: RequestInit[] = [];
  const send: typeof fetch = async (input, init) => {
    if (String(input).endsWith("/health")) return ok();
    calls.push(init ?? {});
    return batch(4, false);
  };
  expect(await runNightly({ ...deps, fetch: send, purgeSecret: "fictional-secret" }))
    .toMatchObject({ healthy: true, purge: { deletedCases: 4 } });
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ method: "POST", redirect: "error", headers: { "X-Purge-Secret": "fictional-secret" } });
  expect(alerts).toEqual([]);
});

it("alerts on failed purge without exposing the response body or secret", async () => {
  const { deps, alerts } = setup(ok(), Response.json({ diagnostic: "fictional-private-message" }, { status: 503 }));
  expect(await runNightly({ ...deps, purgeSecret: "fictional-secret" })).toMatchObject({ purge: { error: true } });
  expect(alerts[0].subject).toBe("Shadowbox: /purge failed");
  expect(JSON.stringify(alerts)).not.toMatch(/fictional-private-message|fictional-secret/);
});


it("drains full guest and personal batches, including exact boundaries", async () => {
  const { deps, alerts, urls } = setup(ok(), batch(20, true), batch(5, true), batch(2, false));
  expect(await runNightly({ ...deps, purgeSecret: "fixture" }))
    .toMatchObject({ alerted: false, purge: { deletedCases: 27 } });
  expect(urls.filter((url) => url.endsWith("/purge"))).toHaveLength(3);
  expect(alerts).toEqual([]);
});

it("keeps draining after a partial failure and alerts rather than reporting completion", async () => {
  const partial = Response.json({ private: "never report this" }, { status: 503, headers: { "X-Purge-More": "true" } });
  const { deps, alerts, urls } = setup(ok(), partial, batch(25, true), batch(0, false));
  expect(await runNightly({ ...deps, purgeSecret: "fixture" }))
    .toMatchObject({ alerted: true, purge: { error: true } });
  expect(urls).toHaveLength(4);
  expect(alerts).toHaveLength(1);
  expect(JSON.stringify(alerts)).not.toContain("never report this");
});

it("alerts when a full backlog hits the batch ceiling", async () => {
  const { deps, alerts, urls } = setup(ok(), batch(25, true));
  expect(await runNightly({ ...deps, purgeSecret: "fixture" }))
    .toMatchObject({ alerted: true, purge: { error: true } });
  expect(urls.filter((url) => url.endsWith("/purge"))).toHaveLength(20);
  expect(alerts[0].message).toContain("work limit");
});

it("halts at the wall clock limit and alerts about remaining work", async () => {
  const { deps, alerts, urls } = setup(ok(), batch(25, true));
  let ticks = 0;
  const now = () => new Date([0, 0, 70_000, 100_000][Math.min(ticks++, 3)]);
  expect(await runNightly({ ...deps, now, purgeSecret: "fixture" }))
    .toMatchObject({ alerted: true, purge: { error: true } });
  expect(urls.filter((url) => url.endsWith("/purge"))).toHaveLength(2);
  expect(alerts[0].message).toContain("work limit");
});

it("alerts instead of treating an old or incomplete purge response as drained", async () => {
  const { deps, alerts } = setup(ok(), Response.json({ deletedCases: 2 }));
  expect(await runNightly({ ...deps, purgeSecret: "fixture" }))
    .toMatchObject({ alerted: true, purge: { error: true } });
  expect(alerts).toHaveLength(1);
});

describe("asking the model (SB-157)", () => {
  const no = (error: string) => Response.json({ answers: false, error });
  const yes = () => Response.json({ answers: true });

  /** /health answers `health`; each /ai-check call gets the next answer, and the last one repeats. */
  function night(health: Response | Error, ...answers: (Response | Error)[]) {
    const { deps, alerts, waits } = setup(health);
    const asked: RequestInit[] = [];
    const send: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/purge")) return batch(1, false);
      const answer = url.endsWith("/ai-check") ? answers[Math.min(asked.push(init ?? {}) - 1, answers.length - 1)] : health;
      if (answer instanceof Error) throw answer;
      return answer.clone();
    };
    return { run: (over = {}) => runNightly({ ...deps, fetch: send, aiSecret: "fictional-secret", ...over }), alerts, waits, asked };
  }

  it("stays quiet when the model answers, and asks with the stack's secret", async () => {
    const { run, alerts, waits, asked } = night(ok(), yes());
    expect(await run()).toEqual({ healthy: true, status: 200, alerted: false, ai: { answers: true } });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ method: "POST", redirect: "error", headers: { "X-Purge-Secret": "fictional-secret" } });
    expect([alerts, waits]).toEqual([[], []]);
  });

  it("stays quiet when the model only missed the first try", async () => {
    for (const first of [no("overloaded_error"), new Error("socket hang up"), Response.json({}, { status: 502 })]) {
      const { run, alerts, waits, asked } = night(ok(), first, yes());
      expect(await run()).toMatchObject({ alerted: false, ai: { answers: true } });
      expect([asked.length, waits, alerts]).toEqual([2, [RETRY_AFTER_MS], []]);
    }
  });

  it("emails us when the model gives no answer twice, with the reason and what to do first", async () => {
    const steps: [Response | Error, string, string][] = [
      [no("own_spend_limit"), "own_spend_limit", "Our own monthly limit is used up. Raise it"],
      [no("credits_used_up"), "credits_used_up", "The credits have run out"],
      [no("billing_error"), "billing_error", "problem with billing"],
      [no("enforced_spend_limit_reached"), "enforced_spend_limit_reached", "comes back on the 1st"],
      [no("authentication_error"), "authentication_error", "infra/README.md"],
      [no("key_AccessDeniedException"), "key_AccessDeniedException", "infra/README.md"],
      [no("not_found_error"), "not_found_error", "ai/src/config.ts"],
      [no("overloaded_error"), "overloaded_error", "status page"],
      [no("http_502"), "http_502", "status page"],
      [no("api_error"), "api_error", "status page"],
      [no("TimeoutError"), "TimeoutError", "status page"],
      [Response.json({ error: { code: "not_found" } }, { status: 404 }), "api_404", "rolled back"],
      [new Error("socket hang up"), "unreachable", "status page"],
    ];
    for (const [answer, reason, step] of steps) {
      const { run, alerts, asked } = night(ok(), answer);
      expect(await run()).toMatchObject({ healthy: true, alerted: true, ai: { answers: false, error: reason } });
      expect(asked).toHaveLength(2);
      expect(alerts).toHaveLength(1);
      expect(alerts[0].subject).toBe("Shadowbox: the AI isn't answering");
      expect(alerts[0].message).toContain(`asked the live app's AI twice and got no answer: ${reason}.`);
      expect(alerts[0].message, reason).toContain(step);
      expect(alerts[0].message).toContain("crisis card");
    }
  });

  it("puts nothing but a plain name in the email", async () => {
    for (const odd of [{ answers: false, error: "see https://example.com" }, { answers: false, error: { message: "private words" } }, { answers: "yes" }, {}]) {
      const { run, alerts } = night(ok(), Response.json(odd));
      expect(await run()).toMatchObject({ ai: { answers: false, error: "unknown" } });
      expect(JSON.stringify(alerts)).not.toMatch(/example\.com|private words|fictional-secret/);
    }
  });

  it("still asks when only the database is down, and doesn't when the API is", async () => {
    const database = night(down(), no("own_spend_limit"));
    expect(await database.run()).toMatchObject({ healthy: false, alerted: true, ai: { answers: false } });
    expect(database.alerts.map((a) => a.subject)).toEqual(["Shadowbox: /health failed", "Shadowbox: the AI isn't answering"]);
    const api = night(new Error("timeout"), no("own_spend_limit"));
    expect(await api.run()).toEqual({ healthy: false, status: "unreachable", alerted: true });
    expect([api.asked.length, api.alerts.length]).toEqual([0, 1]);
  });

  it("isn't hidden by a purge that went well, and doesn't stop one", async () => {
    const { run, alerts } = night(ok(), no("own_spend_limit"));
    expect(await run({ purgeSecret: "fictional-secret" })).toMatchObject({ alerted: true, purge: { deletedCases: 1 }, ai: { answers: false } });
    expect(alerts).toHaveLength(1);
  });

  // The night in these tests is December 8 at 08:00 UTC
  const capped = (caps: unknown, answer: object = { answers: true }) => Response.json({ ...answer, caps });

  it("emails us when the AI's daily cost cap was reached since the last night", async () => {
    const { run, alerts, waits } = night(ok(), capped([{ stoppedAt: "2026-12-07T21:14:09.120Z", full: false }]));
    expect(await run()).toEqual({ healthy: true, status: 200, alerted: true, ai: { answers: true }, caps: [{ stoppedAt: "2026-12-07T21:14:09.120Z", full: false }] });
    expect(waits).toEqual([]);
    expect(alerts).toEqual([{ subject: "Shadowbox: the AI reached its daily cost cap", message: [
      "The live app's AI reached its cost cap for the day on 2026-12-07 at 21:14 UTC. The crisis check went on.",
      "From then until midnight UTC, rounds went on from the app's own lines, the crisis rules kept working, and files people uploaded couldn't be read.",
      "If many people were practising, the cap can be raised for a day: infra/README.md, \"The AI's daily cost cap\".",
    ].join("\n") }]);
  });

  it("says when the crisis check stopped too, and names both days in one email", async () => {
    const { run, alerts } = night(ok(), capped([{ stoppedAt: "2026-12-07T21:14:09Z", full: true }, { stoppedAt: "2026-12-08T03:20:00Z", full: false }]));
    await run();
    expect(alerts).toHaveLength(1);
    expect(alerts[0].message).toContain("2026-12-07 at 21:14 UTC. Later that day the crisis check stopped too.");
    expect(alerts[0].message).toContain("2026-12-08 at 03:20 UTC. The crisis check went on.");
  });

  it("doesn't email about a cap the night before already told us about", async () => {
    for (const [stoppedAt, told] of [["2026-12-07T06:59:00Z", 0], ["2026-12-07T07:01:00Z", 1]] as const) {
      const { run, alerts } = night(ok(), capped([{ stoppedAt, full: false }]));
      expect(await run()).toMatchObject({ alerted: told === 1 });
      expect(alerts, stoppedAt).toHaveLength(told);
    }
  });

  it("emails us when the AI's cost can't be read, because the cap may not work", async () => {
    const { run, alerts } = night(ok(), capped("unreadable"));
    expect(await run()).toMatchObject({ alerted: true, caps: "unreadable" });
    expect(alerts.map((a) => a.subject)).toEqual(["Shadowbox: the AI's daily cost can't be read"]);
  });

  it("emails about both when the AI doesn't answer and its cap was reached", async () => {
    const { run, alerts } = night(ok(), capped([{ stoppedAt: "2026-12-07T21:14:09Z", full: false }], { answers: false, error: "own_spend_limit" }));
    expect(await run()).toMatchObject({ alerted: true, ai: { answers: false } });
    expect(alerts.map((a) => a.subject)).toEqual(["Shadowbox: the AI isn't answering", "Shadowbox: the AI reached its daily cost cap"]);
  });

  it("puts nothing in that email but a time", async () => {
    for (const odd of ["see https://example.com", {}, [], [{ stoppedAt: "private words", full: true }], [{ stoppedAt: 5 }], [null], "", 7]) {
      const { run, alerts } = night(ok(), capped(odd));
      expect(await run(), JSON.stringify(odd)).toEqual({ healthy: true, status: 200, alerted: false, ai: { answers: true } });
      expect(alerts).toEqual([]);
    }
    const { run, alerts } = night(ok(), capped([{ stoppedAt: "2026-12-07T21:14:09Z and https://example.com", full: "private words" }]));
    await run();
    expect(JSON.stringify(alerts)).not.toMatch(/example\.com|private words/);
  });

  it("asks on the live app, and elsewhere only in a dry run", () => {
    expect([asksTheModel("shadowbox", false), asksTheModel("shadowbox-dev", false), asksTheModel("", false)]).toEqual([true, false, false]);
    expect([asksTheModel("shadowbox", true), asksTheModel("shadowbox-dev", true)]).toEqual([true, true]);
  });
});
