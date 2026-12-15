// Tests for the usage watch: the 50% and 80% lines, once a month each; reading Gen 3; and
// the nightly run that emails and remembers them.
import {
  GetAppCommand,
  GetBranchCommand,
  ListBranchesCommand,
  ListDeploymentsForAppCommand,
  ListEnvironmentsCommand,
} from "@aws-sdk/client-amplifygen3";
import { describe, expect, it } from "vitest";
import { runNightly } from "../src/nightly.ts";
import { decideAlerts, levelOf, PLAN_LIMITS, readUsage, type AlertState, type UsageReading } from "../src/usage.ts";

const GiB = 1024 ** 3;
const dec9 = new Date("2026-12-09T08:00:00Z");
const reading = (backendHours?: number, storageBytes?: number): UsageReading => ({
  app: "shadowbox",
  backendHours,
  branches: [{ environment: "production", branch: "production", storageBytes }],
  deploys: { count: 3, minutes: 1.5 },
});

describe("levelOf", () => {
  it("rounds down to the line passed", () => {
    expect(levelOf(49.9, 100)).toBe(0);
    expect(levelOf(50, 100)).toBe(50);
    expect(levelOf(79.9, 100)).toBe(50);
    expect(levelOf(80, 100)).toBe(80);
    expect(levelOf(140, 100)).toBe(80);
  });
});

describe("decideAlerts", () => {
  it("sends nothing under 50%", () => {
    const { lines, state } = decideAlerts(reading(12.5, 10 * 1024 ** 2), undefined, dec9);
    expect(lines).toEqual([]);
    expect(state).toEqual({ month: "2026-12", levels: { "shadowbox:backend-hours": 0, "shadowbox:storage:production/production": 0 } });
  });

  it("sends each line once a month, then again next month", () => {
    const first = decideAlerts(reading(55), undefined, dec9);
    expect(first.lines).toEqual([
      "shadowbox: backend hours this month are at 55.0 of 100 (55%). When they run out, the backend pauses until the 1st (UTC).",
    ]);
    const again = decideAlerts(reading(60), first.state, new Date("2026-12-10T08:00:00Z"));
    expect(again.lines).toEqual([]);
    const higher = decideAlerts(reading(81), again.state, new Date("2026-12-11T08:00:00Z"));
    expect(higher.lines[0]).toContain("81.0 of 100 (81%)");
    const january = decideAlerts(reading(52), higher.state, new Date("2027-01-20T08:00:00Z"));
    expect(january.lines).toHaveLength(1);
    expect(january.state.month).toBe("2027-01");
  });

  it("jumps straight to 80% without sending 50% first", () => {
    const { lines, state } = decideAlerts(reading(90), undefined, dec9);
    expect(lines).toHaveLength(1);
    expect(state.levels["shadowbox:backend-hours"]).toBe(80);
  });

  it("watches each branch's database size against 1 GiB", () => {
    const { lines } = decideAlerts(reading(1, 0.6 * GiB), undefined, dec9);
    expect(lines).toEqual([
      "shadowbox: the production database (production) holds 614.4 MiB of 1 GiB (60%). At 1 GiB the backend pauses, and the monthly reset doesn't clear it.",
    ]);
    expect(PLAN_LIMITS.branchStorageBytes).toBe(GiB);
  });

  it("skips numbers Gen 3 didn't report", () => {
    expect(decideAlerts(reading(undefined, undefined), undefined, dec9).lines).toEqual([]);
  });
});

describe("readUsage", () => {
  it("reads backend hours, each branch's size and this month's deploys", async () => {
    const sent: string[] = [];
    const client = {
      send: async (cmd: unknown) => {
        sent.push((cmd as object).constructor.name);
        if (cmd instanceof GetAppCommand) return { Backend: { DatabaseUsage: { MonthlyBackendCapacityUnitHours: 3.25 } } };
        if (cmd instanceof ListEnvironmentsCommand) return { Environments: [{ EnvironmentName: "preview" }, { EnvironmentName: "production" }] };
        if (cmd instanceof ListBranchesCommand)
          return { Branches: cmd.input.EnvironmentName === "production" ? [{ BranchName: "production" }] : [] };
        if (cmd instanceof GetBranchCommand) return { Backend: { DatabaseUsage: { StorageBytes: 8_700_000 } } };
        if (cmd instanceof ListDeploymentsForAppCommand) {
          // Gen 3 refuses more than 50 a page (ValidationException).
          if ((cmd.input.MaxResults ?? 0) > 50) throw Object.assign(new Error("maxResults"), { name: "ValidationException" });
          return {
            Deployments: [
              { CreatedAt: new Date("2026-12-08T23:26:00Z"), StartedAt: new Date("2026-12-08T23:26:18Z"), EndedAt: new Date("2026-12-08T23:26:54Z") },
              { CreatedAt: new Date("2026-12-08T23:50:00Z"), StartedAt: new Date("2026-12-08T23:50:18Z"), EndedAt: new Date("2026-12-08T23:51:12Z") },
              { CreatedAt: new Date("2026-11-30T12:00:00Z"), StartedAt: new Date("2026-11-30T12:00:00Z"), EndedAt: new Date("2026-11-30T12:30:00Z") },
            ],
          };
        }
        throw new Error("unexpected command");
      },
    };
    const got = await readUsage(client as never, "shadowbox", dec9);
    expect(got).toEqual({
      app: "shadowbox",
      backendHours: 3.25,
      branches: [{ environment: "production", branch: "production", storageBytes: 8_700_000 }],
      deploys: { count: 2, minutes: 1.5 },
    });
  });
});

describe("runNightly with the usage watch", () => {
  const healthy = (async () => Response.json({ ok: true, version: "v", db: "ok" })) as unknown as typeof fetch;

  function setup(read: () => Promise<UsageReading>, state?: AlertState) {
    const alerts: { subject: string; message: string }[] = [];
    let saved: AlertState | undefined;
    const deps = {
      apiUrl: "https://api.example/",
      fetch: healthy,
      alert: async (subject: string, message: string) => {
        alerts.push({ subject, message });
      },
      now: () => dec9,
      usage: { read, loadState: async () => state, saveState: async (s: AlertState) => void (saved = s) },
    };
    return { deps, alerts, saved: () => saved };
  }

  it("emails a line that passed 50% and remembers it", async () => {
    const { deps, alerts, saved } = setup(async () => reading(51));
    const result = await runNightly(deps);
    expect(result.usage).toEqual({ lines: [expect.stringContaining("51.0 of 100")] });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].subject).toBe("Nolo: shadowbox passed a free-plan line");
    expect(saved()?.levels["shadowbox:backend-hours"]).toBe(50);
  });

  it("stays quiet the next night", async () => {
    const { deps, alerts } = setup(async () => reading(52), { month: "2026-12", levels: { "shadowbox:backend-hours": 50 } });
    expect((await runNightly(deps)).usage).toEqual({ lines: [] });
    expect(alerts).toHaveLength(0);
  });

  it("emails us when Gen 3 can't be read", async () => {
    const denied = Object.assign(new Error("not allowed"), { name: "AccessDeniedException" });
    const { deps, alerts } = setup(async () => {
      throw denied;
    });
    expect((await runNightly(deps)).usage).toEqual({ error: "AccessDeniedException" });
    expect(alerts[0].subject).toBe("Nolo: the usage watch failed");
  });
});
