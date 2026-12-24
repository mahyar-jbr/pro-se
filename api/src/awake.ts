// Keeps the live app awake on weekdays during judging (SB-169). The free plan's backend
// sleeps after 5 quiet minutes, and waking it can take up to half a minute. So in the hours
// below the nightly Lambda calls /health every 3 minutes, and nothing else, so it never
// counts as real use.
//
// An awake hour uses about half a backend hour, and the free plan has 100 a month. When they
// run out the backend pauses until the 1st, which is far worse than a slow start. So each run
// reads the month's count first, and makes no call near 75 or when it can't read it.

/** Judging's weekdays, and the hours of the day in Toronto. After the last one nothing runs. */
export const PLAN = [
  { from: "2027-01-18", to: "2027-01-22", hours: [8, 21] }, // the first scoring can run at any hour, so longer days
  { from: "2027-01-25", to: "2027-01-29", hours: [9, 20] },
  { from: "2027-02-01", to: "2027-02-05", hours: [9, 20] },
  { from: "2027-02-08", to: "2027-02-12", hours: [9, 20] },
] as const;

/** The schedule's step in infra/template.yaml. A run can start up to a minute late, so a step of 4 could reach the backend's 5. */
export const EVERY_MINUTES = 3;

/** The calls stop here, of the month's 100 backend hours. */
export const STOP_AT_HOURS = 75;
/** Gen 3's count is about an hour late, and an hour uses 1 at most on the free plan. */
const NOT_COUNTED_YET = 1;

/** Everything a run touches, so tests can fake it. */
export type AwakeDeps = {
  apiUrl: string;
  fetch: typeof fetch;
  now: () => Date;
  /** This month's backend hours, or undefined when Gen 3 doesn't report them. */
  backendHours: () => Promise<number | undefined>;
  alert: (subject: string, message: string) => Promise<void>;
};

export type AwakeResult =
  | { called: true; status: number | "unreachable"; hours: number }
  | { called: false; why: "not_now" | "hours_used" | "hours_unknown"; hours?: number; error?: string };

const clock = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Toronto", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

/** Whether the app should be awake now, and whether this is the day's first run. */
export function planAt(now: Date): { awake: boolean; first: boolean } {
  const part = Object.fromEntries(clock.formatToParts(now).map(({ type, value }) => [type, value]));
  const day = `${part.year}-${part.month}-${part.day}`;
  const hour = Number(part.hour);
  const hours = PLAN.find(({ from, to }) => from <= day && day <= to)?.hours;
  const awake = hours !== undefined && hours[0] <= hour && hour < hours[1];
  return { awake, first: awake && hour === hours[0] && Number(part.minute) < EVERY_MINUTES };
}

/** One run of the schedule. */
export async function keepAwake(deps: AwakeDeps): Promise<AwakeResult> {
  const { awake, first } = planAt(deps.now());
  const result: AwakeResult = awake ? await callIfThereIsRoom(deps) : { called: false, why: "not_now" };
  console.log(JSON.stringify({ type: "awake", ...result }));
  // Once a day at most, so calls that stopped can't go unnoticed.
  if (first && !result.called) {
    await deps.alert("Shadowbox: the live app isn't kept awake today", [
      result.why === "hours_used"
        ? `The backend hours this month are at ${result.hours?.toFixed(1)} of 100, so the calls that keep it awake have stopped until the 1st (UTC).`
        : `The backend hours this month can't be read (${result.error}), and without them the calls that keep it awake don't run.`,
      "The app still works, but the first visit after 5 quiet minutes waits for it to wake, for up to half a minute.",
    ].join("\n"));
  }
  return result;
}

async function callIfThereIsRoom(deps: AwakeDeps): Promise<AwakeResult> {
  let hours: number | undefined;
  try {
    hours = await deps.backendHours();
  } catch (err) {
    return { called: false, why: "hours_unknown", error: err instanceof Error ? err.name : "unknown" };
  }
  if (typeof hours !== "number" || !(hours >= 0)) return { called: false, why: "hours_unknown", error: "not_reported" };
  if (hours + NOT_COUNTED_YET >= STOP_AT_HOURS) return { called: false, why: "hours_used", hours };
  try {
    const res = await deps.fetch(`${deps.apiUrl.replace(/\/$/, "")}/health`, { signal: AbortSignal.timeout(15_000) });
    void res.body?.cancel().catch(() => {});
    return { called: true, status: res.status, hours };
  } catch {
    // Waking can take longer than this. The call still woke it.
    return { called: true, status: "unreachable", hours };
  }
}
