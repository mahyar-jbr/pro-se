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
    expect(alerts[0].subject).toBe("Nolo: /health failed");
    expect(alerts[0].message).toContain("database down");
    expect(alerts[0].message).toContain("backend resume");
  });

  it("emails us when the API can't be reached", async () => {
    const { deps, alerts } = setup(new Error("timeout"));
    expect(await runNightly(deps)).toMatchObject({ healthy: false, status: "unreachable", alerted: true });
    expect(alerts).toHaveLength(1);
  });
});
