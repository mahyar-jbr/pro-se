// The nightly Lambda: checks /health on the API once a night and emails us through
// SNS if it fails twice in a row (a sleeping backend can miss the first check while it
// wakes). Then it reads the app's free-plan usage and emails us the first time each
// limit passes 50% and 80% in a month (usage.ts). After health succeeds it purges
// expired cases. It never sends or logs anything a user wrote.
import { AmplifyGen3Client } from "@aws-sdk/client-amplifygen3";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { decideAlerts, readUsage, type AlertState, type UsageReading } from "./usage.ts";

/** Everything the check touches, so tests can fake it. */
export type NightlyDeps = {
  apiUrl: string;
  purgeSecret?: string;
  fetch: typeof fetch;
  alert: (subject: string, message: string) => Promise<void>;
  now: () => Date;
  /** Waits before the second try; tests pass one that doesn't wait. */
  sleep?: (ms: number) => Promise<void>;
  /** The usage watch; left out, the night checks /health only. */
  usage?: {
    read: () => Promise<UsageReading>;
    loadState: () => Promise<AlertState | undefined>;
    saveState: (state: AlertState) => Promise<void>;
  };
};

/** How long to wait before checking again. The backend wakes in seconds. */
export const RETRY_AFTER_MS = 20_000;

/** What one night's check found. */
export type NightlyResult = {
  healthy: boolean;
  status: number | "unreachable";
  alerted: boolean;
  purge?: { deletedCases: number } | { error: true };
  /** Lines that newly passed 50% or 80% tonight, or why the usage watch failed. */
  usage?: { lines: string[] } | { error: string };
};

type Check = { status: number | "unreachable"; body: { ok?: boolean; db?: string; version?: string } };

async function checkHealth(url: string, deps: NightlyDeps): Promise<Check> {
  try {
    const res = await deps.fetch(url, { signal: AbortSignal.timeout(15000) });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Check["body"] };
  } catch {
    return { status: "unreachable", body: {} };
  }
}

const isHealthy = (c: Check) => c.status === 200 && c.body.ok === true;

/** Calls /health, and once more after a pause if that fails; emails an alert if both fail. */
export async function runNightly(deps: NightlyDeps): Promise<NightlyResult> {
  const url = `${deps.apiUrl.replace(/\/$/, "")}/health`;
  let check = await checkHealth(url, deps);
  if (!isHealthy(check)) {
    await (deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))))(RETRY_AFTER_MS);
    check = await checkHealth(url, deps);
  }
  const { status, body } = check;
  const healthy = isHealthy(check);
  if (!healthy) {
    await deps.alert(
      "Shadowbox: /health failed",
      [
        `The nightly check at ${deps.now().toISOString()} got, twice: ${status}, database ${body.db ?? "unknown"}.`,
        `URL: ${url}`,
        "If the backend is paused, resume it with: aws amplifygen3 backend resume --app <app>",
      ].join("\n"),
    );
  }
  console.log(JSON.stringify({ type: "nightly", healthy, status, version: body.version }));
  const result: NightlyResult = { healthy, status, alerted: !healthy };
  if (healthy && deps.purgeSecret) result.purge = await purgeCases(deps, deps.purgeSecret);
  if (deps.usage) result.usage = await watchUsage(deps.usage, deps);
  return result;
}

async function purgeCases(deps: NightlyDeps, secret: string): Promise<NonNullable<NightlyResult["purge"]>> {
  try {
    const response = await deps.fetch(`${deps.apiUrl.replace(/\/$/, "")}/purge`, {
      method: "POST", headers: { "X-Purge-Secret": secret }, redirect: "error", signal: AbortSignal.timeout(25_000),
    });
    const result: { deletedCases?: unknown } = await response.json();
    if (response.ok && typeof result.deletedCases === "number" &&
      Number.isInteger(result.deletedCases) && result.deletedCases >= 0) {
      console.log(JSON.stringify({ type: "purge", deletedCases: result.deletedCases }));
      return { deletedCases: result.deletedCases };
    }
  } catch {
    // The request may have partly succeeded. The next purge can safely resume.
  }
  await deps.alert("Shadowbox: /purge failed", "The nightly case cleanup did not finish. Check the API and retry the purge.");
  return { error: true };
}

/** Emails the lines that newly passed 50% or 80%, then remembers them, so each goes out once a month. */
async function watchUsage(usage: NonNullable<NightlyDeps["usage"]>, deps: NightlyDeps): Promise<NightlyResult["usage"]> {
  try {
    const reading = await usage.read();
    console.log(JSON.stringify({ type: "usage", ...reading }));
    const { lines, state } = decideAlerts(reading, await usage.loadState(), deps.now());
    if (lines.length) {
      await deps.alert(
        `Shadowbox: ${reading.app} passed a free-plan line`,
        [...lines, "", "Each line is sent once a month. The limits: ARCHITECTURE.md, section 2."].join("\n"),
      );
    }
    await usage.saveState(state);
    return { lines };
  } catch (err) {
    const error = err instanceof Error ? err.name : "unknown";
    console.log(JSON.stringify({ type: "usage", error }));
    await deps.alert("Shadowbox: the usage watch failed", `The nightly usage watch couldn't read the free-plan usage (${error}).`);
    return { error };
  }
}

const STATE_KEY = "ops/usage-alerts.json";

/**
 * Lambda's handler, started by EventBridge Scheduler. A hand-run check passes
 * `{"dryRun":true}`, so it logs what it would email instead of emailing us.
 */
export const handler = async (event?: { dryRun?: boolean }): Promise<NightlyResult> => {
  const dryRun = event?.dryRun === true;
  const sns = new SNSClient({});
  const s3 = new S3Client({});
  const gen3 = new AmplifyGen3Client({});
  const app = process.env.APP_NAME ?? "";
  const bucket = process.env.STATE_BUCKET ?? "";
  return runNightly({
    apiUrl: process.env.API_URL ?? "",
    purgeSecret: dryRun ? undefined : process.env.PURGE_SECRET,
    fetch,
    alert: async (subject, message) => {
      if (dryRun) {
        console.log(JSON.stringify({ type: "alert", dryRun, subject }));
        return;
      }
      await sns.send(new PublishCommand({ TopicArn: process.env.ALERT_TOPIC_ARN, Subject: subject, Message: message }));
    },
    now: () => new Date(),
    usage: app && bucket
      ? {
          read: () => readUsage(gen3, app, new Date()),
          loadState: async () => {
            try {
              const got = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: STATE_KEY }));
              return JSON.parse(await got.Body!.transformToString()) as AlertState;
            } catch (err) {
              // No state yet this month (or ever): every line counts as not yet sent.
              if (err instanceof Error && ["NoSuchKey", "AccessDenied"].includes(err.name)) return undefined;
              throw err;
            }
          },
          saveState: async (state) => {
            if (dryRun) return;
            await s3.send(new PutObjectCommand({ Bucket: bucket, Key: STATE_KEY, Body: JSON.stringify(state), ContentType: "application/json" }));
          },
        }
      : undefined,
  });
};
