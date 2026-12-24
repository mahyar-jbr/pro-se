// Tests for the calls that keep the live app awake during judging: the exact days and hours,
// the stop before the month's backend hours run out, that a run only ever calls /health, and
// that the schedule in the AWS template covers the plan.
import { readFileSync } from "node:fs";
import { AmplifyGen3Client, GetAppCommand } from "@aws-sdk/client-amplifygen3";
import { S3Client } from "@aws-sdk/client-s3";
import { SNSClient } from "@aws-sdk/client-sns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVERY_MINUTES, keepAwake, PLAN, planAt, STOP_AT_HOURS } from "../src/awake.ts";
import { handler } from "../src/nightly.ts";
import { PLAN_LIMITS } from "../src/usage.ts";

const MINUTE = 60_000;
/** A moment in Toronto, which is 5 hours behind UTC from November to mid-March. */
const toronto = (day: string, time: string) => new Date(`${day}T${time}-05:00`);
const midday = toronto("2027-01-19", "12:00:00");

let logs: string[];
beforeEach(() => {
  logs = [];
  vi.spyOn(console, "log").mockImplementation((line: string) => void logs.push(line));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Runs with the month's count at `hours`. `did` keeps what they did, in order. */
function setup(hours: unknown, health: Response | Error = Response.json({ ok: true })) {
  const did: string[] = [];
  const sent: (RequestInit | undefined)[] = [];
  const alerts: { subject: string; message: string }[] = [];
  const run = (now = midday) => keepAwake({
    apiUrl: "https://api.example/",
    now: () => now,
    backendHours: async () => {
      did.push("read the hours");
      if (hours instanceof Error) throw hours;
      return hours as number;
    },
    fetch: (async (url: string, init?: RequestInit) => {
      did.push(url);
      sent.push(init);
      if (health instanceof Error) throw health;
      return health.clone();
    }) as unknown as typeof fetch,
    alert: async (subject, message) => void alerts.push({ subject, message }),
  });
  return { run, did, sent, alerts };
}

describe("the days and hours", () => {
  it("is awake from the first minute to the last, and not around them", () => {
    for (const [day, start, end] of [
      ["2027-01-18", "08:00:00", "21:00:00"], ["2027-01-22", "08:00:00", "21:00:00"],
      ["2027-01-25", "09:00:00", "20:00:00"], ["2027-01-29", "09:00:00", "20:00:00"],
      ["2027-02-01", "09:00:00", "20:00:00"], ["2027-02-12", "09:00:00", "20:00:00"],
    ]) {
      const [from, to] = [toronto(day, start).getTime(), toronto(day, end).getTime()];
      expect([from - 1, from, to - 1, to].map((at) => planAt(new Date(at)).awake), day).toEqual([false, true, true, false]);
    }
  });

  it("starts on January 18, skips weekends and ends by itself on February 12", () => {
    const halfHours: Date[] = [];
    for (let at = Date.parse("2026-12-24T00:00:00Z"); at < Date.parse("2028-03-01T00:00:00Z"); at += 30 * MINUTE) {
      if (planAt(new Date(at)).awake) halfHours.push(new Date(at));
    }
    // Every day's hours hold noon, 17:00 UTC
    const days = halfHours.filter((at) => at.toISOString().endsWith("T17:00:00.000Z")).map((at) => at.toUTCString().slice(0, 11));
    expect(days).toEqual([
      "Mon, 18 Jan", "Tue, 19 Jan", "Wed, 20 Jan", "Thu, 21 Jan", "Fri, 22 Jan",
      "Mon, 25 Jan", "Tue, 26 Jan", "Wed, 27 Jan", "Thu, 28 Jan", "Fri, 29 Jan",
      "Mon, 01 Feb", "Tue, 02 Feb", "Wed, 03 Feb", "Thu, 04 Feb", "Fri, 05 Feb",
      "Mon, 08 Feb", "Tue, 09 Feb", "Wed, 10 Feb", "Thu, 11 Feb", "Fri, 12 Feb",
    ]);
    expect(halfHours).toHaveLength(2 * (5 * 13 + 15 * 11));
  });

  it("leaves room in both months, even if nothing stopped it", () => {
    const perAwakeHour = 0.5; // measured on December 8
    const backendHours = (month: string) => PLAN.filter(({ from }) => from.startsWith(month))
      .reduce((sum, { hours: [start, end] }) => sum + 5 * (end - start) * perAwakeHour, 0);
    expect([backendHours("2027-01"), backendHours("2027-02")]).toEqual([60, 55]);
    expect([STOP_AT_HOURS, PLAN_LIMITS.backendHours]).toEqual([75, 100]);
  });
});

describe("a run", () => {
  it("reads the hours first, then calls /health and nothing else", async () => {
    const { run, did, sent, alerts } = setup(40.25);
    expect(await run()).toEqual({ called: true, status: 200, hours: 40.25 });
    expect(did).toEqual(["read the hours", "https://api.example/health"]);
    expect(Object.keys(sent[0] ?? {})).toEqual(["signal"]); // a plain GET: no method, body or header
    expect(alerts).toEqual([]);
    expect(logs).toEqual(['{"type":"awake","called":true,"status":200,"hours":40.25}']);
  });

  it("is happy with a slow or failed answer: the call still wakes the app", async () => {
    for (const [health, status] of [[Response.json({ ok: false }, { status: 503 }), 503], [new Error("timeout"), "unreachable"]] as const) {
      const { run, alerts } = setup(40, health);
      expect(await run(toronto("2027-01-19", "08:00:20"))).toEqual({ called: true, status, hours: 40 });
      expect(alerts).toEqual([]);
    }
  });

  it("does nothing at all outside the hours", async () => {
    for (const now of [toronto("2027-01-16", "12:00:00"), toronto("2027-01-19", "21:00:00"), toronto("2027-02-15", "09:00:00")]) {
      const { run, did, alerts } = setup(10);
      expect(await run(now)).toEqual({ called: false, why: "not_now" });
      expect([did, alerts]).toEqual([[], []]);
    }
  });

  it("stops for the month before 75, because the count is an hour late", async () => {
    for (const [hours, called] of [[0, true], [73.9, true], [74, false], [75, false], [99.9, false], [140, false]] as const) {
      const { run, did } = setup(hours);
      expect(await run(), String(hours)).toEqual(called ? { called, status: 200, hours } : { called, why: "hours_used", hours });
      expect(did, String(hours)).toHaveLength(called ? 2 : 1);
    }
  });

  it("makes no call when the hours can't be read, or make no sense", async () => {
    const denied = Object.assign(new Error("not allowed on arn:aws:example"), { name: "AccessDeniedException" });
    for (const [hours, error] of [[denied, "AccessDeniedException"], ["odd", "not_reported"], [undefined, "not_reported"], [null, "not_reported"], [NaN, "not_reported"], [-1, "not_reported"]] as const) {
      const { run, did } = setup(hours);
      expect(await run(), String(hours)).toEqual({ called: false, why: "hours_unknown", error });
      expect(did).toEqual(["read the hours"]);
    }
  });
});

describe("the email", () => {
  /** Every run of one day, as the schedule starts them. */
  async function wholeDay(run: (now: Date) => Promise<unknown>) {
    for (let at = toronto("2027-01-25", "08:00:30").getTime(); at < toronto("2027-01-25", "21:00:00").getTime(); at += EVERY_MINUTES * MINUTE) await run(new Date(at));
  }

  it("comes once a day when the calls have stopped, and says why", async () => {
    const { run, did, alerts } = setup(81.24);
    await wholeDay(run);
    expect(did).toHaveLength(11 * 20);
    expect(alerts).toEqual([{ subject: "Shadowbox: the live app isn't kept awake today", message: [
      "The backend hours this month are at 81.2 of 100, so the calls that keep it awake have stopped until the 1st (UTC).",
      "The app still works, but the first visit after 5 quiet minutes waits for it to wake, for up to half a minute.",
    ].join("\n") }]);
  });

  it("comes once a day when the hours can't be read, with the error's name and nothing else", async () => {
    const { run, alerts } = setup(Object.assign(new Error("not allowed on arn:aws:example"), { name: "AccessDeniedException" }));
    await wholeDay(run);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].message).toContain("can't be read (AccessDeniedException)");
    expect(JSON.stringify([alerts, logs])).not.toContain("arn:aws");
  });

  it("doesn't come while the calls go through", async () => {
    const { run, alerts } = setup(20);
    await wholeDay(run);
    expect(alerts).toEqual([]);
  });
});

describe("the schedule in infra/template.yaml", () => {
  const template = readFileSync(new URL("../../infra/template.yaml", import.meta.url), "utf8");
  const block = template.slice(template.indexOf("\n        Awake:\n"), template.indexOf("\nOutputs:"));
  const setting = (name: string) => new RegExp(`^ +${name}: (.+)$`, "m").exec(block)?.[1] ?? "";
  const input = JSON.parse(setting("Input").replace(/^'|'$/g, "")) as { job: "awake" };

  it("starts a run every few minutes of the plan, before the backend can sleep", () => {
    const cron = /^cron\(0\/(\d+) (\d+)-(\d+) \? (\d+)-(\d+) MON-FRI 2027\)$/.exec(setting("ScheduleExpression"));
    const [step, firstHour, lastHour, firstMonth, lastMonth] = (cron ?? []).slice(1).map(Number);
    expect(step).toBe(EVERY_MINUTES);
    expect(60 % step).toBe(0); // the step starts again at every full hour
    expect(step + 1).toBeLessThan(5); // Scheduler can start a run up to a minute late
    expect(setting("ScheduleExpressionTimezone")).toBe("America/Toronto");
    for (const { from, to, hours: [start, end] } of PLAN) {
      expect([new Date(from).getUTCDay(), new Date(to).getUTCDay(), Date.parse(to) - Date.parse(from)]).toEqual([1, 5, 4 * 24 * 60 * MINUTE]);
      expect(from.slice(0, 4)).toBe("2027");
      expect(Number(from.slice(5, 7))).toBeGreaterThanOrEqual(firstMonth);
      expect(Number(to.slice(5, 7))).toBeLessThanOrEqual(lastMonth);
      expect(start).toBeGreaterThanOrEqual(firstHour);
      expect(end - 1).toBeLessThanOrEqual(lastHour);
    }
  });

  it("runs on the live app only, and doesn't try a missed run again", () => {
    expect(setting("Name")).toBe("!Sub ${AppName}-awake");
    expect(setting("State")).toBe("!If [IsLiveApp, ENABLED, DISABLED]");
    expect(template).toContain("\n  IsLiveApp: !Equals [!Ref AppName, shadowbox]\n");
    expect(setting("MaximumRetryAttempts")).toBe("0");
  });

  describe("the handler", () => {
    /** The nightly Lambda with its settings, and AWS and the network faked. */
    function lambda(app: string) {
      vi.stubEnv("API_URL", "https://api.example/");
      vi.stubEnv("APP_NAME", app);
      const gen3 = vi.spyOn(AmplifyGen3Client.prototype, "send").mockImplementation(async () => ({ Backend: { DatabaseUsage: { MonthlyBackendCapacityUnitHours: 12.5 } } }));
      const others = [vi.spyOn(S3Client.prototype, "send"), vi.spyOn(SNSClient.prototype, "send")].map((spy) => spy.mockImplementation(async () => ({})));
      const urls: string[] = [];
      vi.stubGlobal("fetch", async (url: string) => (urls.push(url), Response.json({ ok: true })));
      return { gen3, others, urls };
    }

    it("only calls /health for the schedule's input, never the nightly check", async () => {
      vi.useFakeTimers({ now: midday, toFake: ["Date"] });
      const { gen3, others, urls } = lambda("shadowbox");
      vi.stubEnv("STATE_BUCKET", "example-bucket");
      vi.stubEnv("PURGE_SECRET", "fictional-secret");
      vi.stubEnv("CASE_DELETION_ENABLED", "true");
      expect(await handler(input)).toEqual({ called: true, status: 200, hours: 12.5 });
      expect(urls).toEqual(["https://api.example/health"]);
      expect(gen3).toHaveBeenCalledTimes(1);
      expect(gen3.mock.calls[0][0]).toBeInstanceOf(GetAppCommand);
      expect(gen3.mock.calls[0][0].input).toEqual({ AppName: "shadowbox" });
      for (const spy of others) expect(spy).not.toHaveBeenCalled();
    });

    it("goes by the clock, or by the moment a hand-run check names", async () => {
      vi.useFakeTimers({ now: toronto("2027-01-16", "12:00:00"), toFake: ["Date"] });
      const { urls } = lambda("shadowbox");
      expect(await handler(input)).toEqual({ called: false, why: "not_now" });
      expect(urls).toEqual([]);
      expect(await handler({ ...input, at: midday.toISOString() })).toMatchObject({ called: true });
    });

    it("still runs the nightly check for every other input", async () => {
      vi.useFakeTimers({ now: midday, toFake: ["Date"] });
      for (const event of [undefined, {}, { at: midday.toISOString() }]) {
        lambda("shadowbox-dev");
        expect(await handler(event)).toEqual({ healthy: true, status: 200, alerted: false });
      }
    });
  });
});
