// Tests for the nightly check: quiet when healthy or when a sleeping backend wakes for the
// second try, an alert when the database or the API is down twice.
import { describe, expect, it } from "vitest";
import { RETRY_AFTER_MS, runNightly } from "../src/nightly.ts";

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
