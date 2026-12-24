// The nightly usage watch: reads one Gen 3 app's free-plan usage (backend hours this
// month, and each backend branch's database size) and decides which limits passed 50%
// or 80% since the last alert this month. Build compute is shared by the whole account
// and Gen 3 doesn't report it, so the watch logs build time for us to read, without an
// alert. It reads only usage numbers, never anything a user wrote.
import {
  GetAppCommand,
  GetBranchCommand,
  ListBranchesCommand,
  ListDeploymentsForAppCommand,
  ListEnvironmentsCommand,
  type AmplifyGen3Client,
} from "@aws-sdk/client-amplifygen3";

/** The free (Basic) plan's limits that pause the app when they run out. */
export const PLAN_LIMITS = {
  /** Backend capacity unit hours per backend per calendar month (UTC). */
  backendHours: 100,
  /** A branch database this size pauses its backend, and the monthly reset doesn't clear it. */
  branchStorageBytes: 1024 ** 3,
} as const;

/** The alert lines, as percentages of a limit. */
export const LEVELS = [50, 80] as const;
export type Level = 0 | (typeof LEVELS)[number];

/** One app's usage, as Gen 3 reports it. A missing number means Gen 3 didn't report it. */
export type UsageReading = {
  app: string;
  backendHours?: number;
  branches: { environment: string; branch: string; storageBytes?: number }[];
  /** This month's deploys and their total minutes, start to end: a sign of build use, which Gen 3 doesn't report. */
  deploys: { count: number; minutes: number };
};

/** What was already sent this month, so each line is crossed once. Kept in S3 between nights. */
export type AlertState = { month: string; levels: Record<string, Level> };

/** One limit's use as a share of the limit, rounded down to the alert line it has passed. */
export function levelOf(used: number, limit: number): Level {
  const pct = (used / limit) * 100;
  return LEVELS.filter((l) => pct >= l).at(-1) ?? 0;
}

/** The UTC month, as Gen 3 counts it: usage resets at 00:00 UTC on the 1st. */
export const monthOf = (now: Date) => now.toISOString().slice(0, 7);

const percent = (used: number, limit: number) => Math.round((used / limit) * 100);
const mib = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(1)} MiB`;

/** The lines of a reading that newly passed 50% or 80% this month, and the state to save. */
export function decideAlerts(
  reading: UsageReading,
  state: AlertState | undefined,
  now: Date,
): { lines: string[]; state: AlertState } {
  const month = monthOf(now);
  const levels: Record<string, Level> = state?.month === month ? { ...state.levels } : {};
  const lines: string[] = [];

  const check = (key: string, used: number | undefined, limit: number, describe: (pct: number) => string) => {
    if (used === undefined) return;
    const level = levelOf(used, limit);
    if (level > (levels[key] ?? 0)) lines.push(describe(percent(used, limit)));
    levels[key] = Math.max(level, levels[key] ?? 0) as Level;
  };

  check(`${reading.app}:backend-hours`, reading.backendHours, PLAN_LIMITS.backendHours, (pct) =>
    `${reading.app}: backend hours this month are at ${reading.backendHours!.toFixed(1)} of ${PLAN_LIMITS.backendHours} (${pct}%). When they run out, the backend pauses until the 1st (UTC).`,
  );
  for (const b of reading.branches) {
    check(`${reading.app}:storage:${b.environment}/${b.branch}`, b.storageBytes, PLAN_LIMITS.branchStorageBytes, (pct) =>
      `${reading.app}: the ${b.environment} database (${b.branch}) holds ${mib(b.storageBytes!)} of 1 GiB (${pct}%). At 1 GiB the backend pauses, and the monthly reset doesn't clear it.`,
    );
  }
  return { lines, state: { month, levels } };
}

/** Reads an app's backend hours, every backend branch's database size and this month's deploys from Gen 3. */
export async function readUsage(client: Pick<AmplifyGen3Client, "send">, app: string, now: Date): Promise<UsageReading> {
  const got = await client.send(new GetAppCommand({ AppName: app }));
  const reading: UsageReading = {
    app,
    backendHours: got.Backend?.DatabaseUsage?.MonthlyBackendCapacityUnitHours,
    branches: [],
    deploys: await monthsDeploys(client, app, now),
  };
  if (!got.Backend) return reading;

  const environments = (await client.send(new ListEnvironmentsCommand({ AppName: app }))).Environments ?? [];
  for (const env of environments) {
    const environment = env.EnvironmentName;
    if (!environment) continue;
    const branches = (await client.send(new ListBranchesCommand({ AppName: app, EnvironmentName: environment }))).Branches ?? [];
    for (const { BranchName } of branches) {
      if (!BranchName) continue;
      const branch = await client.send(new GetBranchCommand({ AppName: app, EnvironmentName: environment, BranchName }));
      reading.branches.push({ environment, branch: BranchName, storageBytes: branch.Backend?.DatabaseUsage?.StorageBytes });
    }
  }
  return reading;
}

/** This month's backend hours alone, or undefined when Gen 3 doesn't report them. The count is about an hour late. */
export async function readBackendHours(client: Pick<AmplifyGen3Client, "send">, app: string): Promise<number | undefined> {
  const got = await client.send(new GetAppCommand({ AppName: app }));
  return got.Backend?.DatabaseUsage?.MonthlyBackendCapacityUnitHours;
}

async function monthsDeploys(client: Pick<AmplifyGen3Client, "send">, app: string, now: Date) {
  const start = Date.parse(`${monthOf(now)}-01T00:00:00Z`);
  let count = 0;
  let ms = 0;
  let token: string | undefined;
  let pages = 0;
  do {
    // Gen 3 returns at most 50 deployments a page.
    const page = await client.send(new ListDeploymentsForAppCommand({ AppName: app, MaxResults: 50, NextToken: token }));
    for (const d of page.Deployments ?? []) {
      if (!d.CreatedAt || d.CreatedAt.getTime() < start) continue;
      count++;
      if (d.StartedAt && d.EndedAt) ms += d.EndedAt.getTime() - d.StartedAt.getTime();
    }
    token = page.NextToken;
  } while (token && ++pages < 20);
  return { count, minutes: Math.round(ms / 6000) / 10 };
}
