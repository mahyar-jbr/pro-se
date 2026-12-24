// The nightly Lambda: checks /health on the API once a night and emails us through
// SNS if it fails twice in a row (a sleeping backend can miss the first check while it
// wakes). It asks the live app's model one made-up question the same way, because the app
// finishes a round without it (SB-157), and hears whether the AI's daily cost cap was reached
// (SB-161). Then it reads the app's free-plan usage and emails us the first time each limit
// passes 50% and 80% in a month (usage.ts). After health succeeds it purges expired cases. It
// never sends or logs anything a user wrote.
import { AmplifyGen3Client } from "@aws-sdk/client-amplifygen3";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { keepAwake, type AwakeResult } from "./awake.ts";
import { decideAlerts, readBackendHours, readUsage, type AlertState, type UsageReading } from "./usage.ts";

/** Everything the check touches, so tests can fake it. */
export type NightlyDeps = {
  apiUrl: string;
  purgeSecret?: string;
  /** The stack's secret for POST /ai-check; left out, the night doesn't ask the model. */
  aiSecret?: string;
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
const maxPurgeBatches = 20;
const purgeWindowMs = 100_000;
const purgeRequestMs = 20_000;
/** /ai-check answers in a second or two, and gives up on the model after 6. */
const aiCheckMs = 20_000;

/** What one night's check found. */
export type NightlyResult = {
  healthy: boolean;
  status: number | "unreachable";
  alerted: boolean;
  purge?: { deletedCases: number } | { error: true };
  /** Whether the model answered, or why not. */
  ai?: AiAnswer;
  /** When the AI's daily cost cap was reached, yesterday or today. */
  caps?: Caps;
  /** Lines that newly passed 50% or 80% tonight, or why the usage watch failed. */
  usage?: { lines: string[] } | { error: string };
};

type Check = { status: number | "unreachable"; body: { ok?: boolean; db?: string; version?: string } };
type AiAnswer = { answers: true } | { answers: false; error: string };
/** Days whose cap was reached. `full`: the crisis check stopped too. */
type Caps = { stoppedAt: string; full: boolean }[] | "unreadable";

async function checkHealth(url: string, deps: NightlyDeps): Promise<Check> {
  try {
    const res = await deps.fetch(url, { signal: AbortSignal.timeout(15000) });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Check["body"] };
  } catch {
    return { status: "unreachable", body: {} };
  }
}

const isHealthy = (c: Check) => c.status === 200 && c.body.ok === true;
const at = (deps: NightlyDeps, path: string) => `${deps.apiUrl.replace(/\/$/, "")}${path}`;
const waitToRetry = (deps: NightlyDeps) => (deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))))(RETRY_AFTER_MS);

/** Calls /health, and once more after a pause if that fails; emails an alert if both fail. */
export async function runNightly(deps: NightlyDeps): Promise<NightlyResult> {
  const url = at(deps, "/health");
  let check = await checkHealth(url, deps);
  if (!isHealthy(check)) {
    await waitToRetry(deps);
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
  // Side by side, so a slow night still fits in the Lambda's three minutes. The model doesn't need
  // the database, so it's asked whenever the API itself is up.
  const [purge, asked] = await Promise.all([
    healthy && deps.purgeSecret ? purgeCases(deps, deps.purgeSecret) : undefined,
    status !== "unreachable" && deps.aiSecret ? checkAi(deps, deps.aiSecret) : undefined,
  ]);
  if (purge) result.purge = purge;
  if (asked) result.ai = asked.ai;
  if (asked?.caps) result.caps = asked.caps;
  const capAlert = asked?.caps ? await tellCaps(asked.caps, deps) : false;
  if ((purge && "error" in purge) || asked?.ai.answers === false || capAlert) result.alerted = true;
  if (deps.usage) result.usage = await watchUsage(deps.usage, deps);
  return result;
}

/** What to do first about each reason the model gives for not answering. The names come from the API's logs. */
const AI_STEPS: [RegExp, string][] = [
  [/^own_spend_limit$/, "Our own monthly limit is used up. Raise it in the provider's console, in the Shadowbox workspace, or wait for the 1st of the month."],
  [/^credits_used_up$|^billing_error$/, "The credits have run out, or there's a problem with billing. Look at Billing in the provider's console."],
  [/spend_limit_reached$/, "The provider's own monthly limit for our account is used up. It comes back on the 1st of the month."],
  [/^key_|^authentication_error$|^permission_error$/, "The key was refused or couldn't be read. infra/README.md, \"The model and its key\", says how to store a new one."],
  [/^not_found_error$/, "The provider doesn't know the model any more. Its name is in ai/src/config.ts."],
  [/^api_\d+$/, "Our API didn't run the check. If it was rolled back to a version without /ai-check, that's why."],
];
const AI_FIRST_STEP = "Look at the provider's status page first, then at the API's logs: its ai_call lines say what each job got.";

/** Asks the model through the API, and once more after a pause if there's no answer; emails an alert if both fail. */
async function checkAi(deps: NightlyDeps, secret: string): Promise<{ ai: AiAnswer; caps?: Caps }> {
  let asked = await askAi(deps, secret);
  if (!asked.ai.answers) {
    await waitToRetry(deps);
    asked = await askAi(deps, secret);
  }
  const { ai } = asked;
  console.log(JSON.stringify({ type: "ai_check", ...ai }));
  if (!ai.answers) {
    const { error } = ai;
    await deps.alert(
      "Shadowbox: the AI isn't answering",
      [
        `The nightly check at ${deps.now().toISOString()} asked the live app's AI twice and got no answer: ${error}.`,
        AI_STEPS.find(([reason]) => reason.test(error))?.[1] ?? AI_FIRST_STEP,
        "Until it answers, rounds still finish on the app's own lines. But hints that only the AI can hear may not bring the crisis card, and files people upload can't be read.",
        "This email comes every night until the AI answers again.",
      ].join("\n"),
    );
  }
  return asked;
}

async function askAi(deps: NightlyDeps, secret: string): Promise<{ ai: AiAnswer; caps?: Caps }> {
  const none = (error: string) => ({ ai: { answers: false as const, error } });
  try {
    const res = await deps.fetch(at(deps, "/ai-check"), {
      method: "POST", headers: { "X-Purge-Secret": secret }, redirect: "error", signal: AbortSignal.timeout(aiCheckMs),
    });
    if (!res.ok) return none(`api_${res.status}`);
    const body = (await res.json()) as { answers?: unknown; error?: unknown; caps?: unknown };
    const { ai } = body.answers === true ? { ai: { answers: true as const } }
      : none(typeof body.error === "string" && /^\w{1,60}$/.test(body.error) ? body.error : "unknown");
    const caps = capsIn(body.caps);
    return { ai, ...(caps ? { caps } : {}) };
  } catch {
    return none("unreachable");
  }
}

/** The caps the API names, if they are what it should send. */
function capsIn(caps: unknown): Caps | undefined {
  if (caps === "unreadable") return caps;
  if (!Array.isArray(caps)) return undefined;
  const days = (caps as ({ stoppedAt?: unknown; full?: unknown } | null)[]).flatMap((day) =>
    typeof day?.stoppedAt === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:[\d.]+Z$/.test(day.stoppedAt) ? [{ stoppedAt: day.stoppedAt, full: day.full === true }] : []);
  return days.length ? days : undefined;
}

/** A day and an hour, so a night when the clocks change can't hide a cap. */
const SINCE_LAST_NIGHT_MS = 25 * 60 * 60_000;

/** Emails us when the AI's daily cost cap was reached since the last check, or when the count can't be read. */
async function tellCaps(caps: Caps, deps: NightlyDeps): Promise<boolean> {
  if (caps === "unreadable") {
    await deps.alert("Shadowbox: the AI's daily cost can't be read",
      "The API couldn't read what the AI has cost, so its daily cap may not be working. The API's logs say why, in their ai_cap lines.");
    return true;
  }
  const since = deps.now().getTime() - SINCE_LAST_NIGHT_MS;
  const reached = caps.filter(({ stoppedAt }) => Date.parse(stoppedAt) > since);
  if (!reached.length) return false;
  await deps.alert(
    "Shadowbox: the AI reached its daily cost cap",
    [
      ...reached.map(({ stoppedAt, full }) =>
        `The live app's AI reached its cost cap for the day on ${stoppedAt.slice(0, 10)} at ${stoppedAt.slice(11, 16)} UTC. ${full ? "Later that day the crisis check stopped too." : "The crisis check went on."}`),
      "From then until midnight UTC, rounds went on from the app's own lines, the crisis rules kept working, and files people uploaded couldn't be read.",
      "If many people were practising, the cap can be raised for a day: infra/README.md, \"The AI's daily cost cap\".",
    ].join("\n"),
  );
  return true;
}

async function purgeCases(deps: NightlyDeps, secret: string): Promise<NonNullable<NightlyResult["purge"]>> {
  const url = at(deps, "/purge");
  const deadline = deps.now().getTime() + purgeWindowMs;
  let deletedCases = 0;
  let failedBatch = false;
  let more = true;
  for (let batch = 0; more && batch < maxPurgeBatches; batch++) {
    const remaining = deadline - deps.now().getTime();
    if (remaining <= 0) break;
    try {
      const response = await deps.fetch(url, {
        method: "POST", headers: { "X-Purge-Secret": secret }, redirect: "error",
        signal: AbortSignal.timeout(Math.min(remaining, purgeRequestMs)),
      });
      const continuation = response.headers.get("X-Purge-More");
      if (response.status === 503 && continuation === "true") {
        // Some files failed this sweep. SQL rotates those cases out briefly so the
        // next batch can still process other cases. Report the failure after draining.
        failedBatch = true;
        void response.body?.cancel().catch(() => {});
        continue;
      }
      if (!response.ok || (continuation !== "true" && continuation !== "false")) {
        void response.body?.cancel().catch(() => {});
        failedBatch = true;
        break;
      }
      const { deletedCases: count } = await response.json() as { deletedCases?: unknown };
      if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > 25) {
        failedBatch = true;
        break;
      }
      deletedCases += count;
      more = continuation === "true";
    } catch {
      failedBatch = true;
      break;
    }
  }
  if (failedBatch || more) {
    await deps.alert("Shadowbox: /purge failed", failedBatch
      ? "One or more nightly case cleanup batches failed. Check the API and retry the purge."
      : "Nightly case cleanup reached its work limit with more cases possible. Run another cleanup and check the backlog.");
    return { error: true };
  }
  console.log(JSON.stringify({ type: "purge", deletedCases }));
  return { deletedCases };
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

/** Only the app people use: dev shares its AI key and limit, so asking there too would only send a second email. A dry run asks anywhere. */
export const asksTheModel = (app: string, dryRun: boolean): boolean => dryRun || app === "shadowbox";

/**
 * Lambda's handler, started by EventBridge Scheduler: the nightly check, or with
 * `{"job":"awake"}` the calls that keep the live app awake during judging (awake.ts). A hand-run
 * check passes `{"dryRun":true}`, so it logs what it would email instead of emailing us. With
 * `"job":"awake"`, `"at":"2027-01-19T15:00:00Z"` tries another moment of the plan.
 */
export const handler = async (event?: { job?: "awake"; at?: string; dryRun?: boolean }): Promise<NightlyResult | AwakeResult> => {
  const dryRun = event?.dryRun === true;
  const sns = new SNSClient({});
  const s3 = new S3Client({});
  const gen3 = new AmplifyGen3Client({});
  const apiUrl = process.env.API_URL ?? "";
  const app = process.env.APP_NAME ?? "";
  const bucket = process.env.STATE_BUCKET ?? "";
  const alert = async (subject: string, message: string) => {
    if (dryRun) {
      console.log(JSON.stringify({ type: "alert", dryRun, subject }));
      return;
    }
    await sns.send(new PublishCommand({ TopicArn: process.env.ALERT_TOPIC_ARN, Subject: subject, Message: message }));
  };
  if (event?.job === "awake") {
    const now = event.at ? new Date(event.at) : new Date();
    return keepAwake({ apiUrl, fetch, alert, now: () => now, backendHours: () => readBackendHours(gen3, app) });
  }
  return runNightly({
    apiUrl,
    purgeSecret: !dryRun && process.env.CASE_DELETION_ENABLED === "true" ? process.env.PURGE_SECRET : undefined,
    aiSecret: asksTheModel(app, dryRun) ? process.env.PURGE_SECRET : undefined,
    fetch,
    alert,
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
