/**
 * The AI's daily cost cap (SB-161), made like the voices' (speech-cap.ts). One small object per UTC
 * day, usage/ai/<YYYY-MM-DD>.json in the stack's own bucket, outside every user's folder, holds what
 * the AI has cost so far, and each network's part of it under a name that's scrambled anew every day.
 * Never text, and never an address. S3 deletes it after a day.
 *
 * Past the cap the app answers from code, as it does when the AI is down: the round goes on, and the
 * rules still show the crisis card. The crisis check stops last: every other job stops at three
 * quarters of the cap. On production one network gets a quarter of the day at most, so nobody uses up
 * everyone's.
 *
 * A turn never waits for the count. Each call is checked against the count this server saw last, and
 * each request adds what the one before it on this server cost, while it waits for its own answer. A new
 * server starts with its second request, because its first still has connections to open. So a day can go
 * over by a few turns. If the count can't be read or written, the server goes on with what it knows and
 * tries again with the next request.
 *
 * infra/ai-cap.sh shows a day's count, and can raise the cap for that day only.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac } from "node:crypto";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { priceOf, type ConverseFn } from "../../ai/src/index.ts";
import { networkOf } from "./rate-limits.ts";

/** A day's cap in dollars, and the part of it that one network may use. */
export type AiDailyCap = { dollars: number; networkPart: number };

/**
 * Production's day holds its 200 guest rounds, which usually cost about half a cent each, and a month of
 * such days with a month of our own tests stays under the provider's limit. Dev is for our tests, so there
 * one network may use it all.
 */
export const AI_DAILY_CAP = {
  production: { dollars: 1.6, networkPart: 0.25 },
  dev: { dollars: 0.4, networkPart: 1 },
} as const satisfies Record<string, AiDailyCap>;

/** Production's app gets the bigger cap; any other app gets dev's. */
export const aiDailyCap = (appName: string | undefined): AiDailyCap => (appName === "shadowbox" ? AI_DAILY_CAP.production : AI_DAILY_CAP.dev);

/** The part of a cap that every job but the crisis check may use. The rest is kept for the crisis check. */
export const OTHER_JOBS_PART = 0.75;
/** Where the counts live: beside, never inside, the users' folders under cases/. */
export const AI_USAGE_PREFIX = "usage/ai/";
/** The most networks a day's file names. Past that, the ones that cost least are left out, so the file stays small. */
export const MAX_NETWORKS = 500;

/** A day's file. Costs are whole millionths of a dollar. */
type Day = {
  date: string;
  cost: number;
  networks: Record<string, number>;
  /** The cap for this day only, when we raised it by hand. */
  dollars?: number;
  /** When every job but the crisis check stopped for the day. */
  stoppedAt?: string;
};

/** A day whose cap was reached. `full`: the crisis check stopped too. */
export type CapReached = { stoppedAt: string; full: boolean };

/** One line when this server first says no, and when the count can't be read or written. Never an address or its name. */
export type AiCapLog = {
  type: "ai_cap";
  date: string;
  /** "day" or "network": whose cap was reached. "error": the count couldn't be read or written. */
  reason: "day" | "network" | "error";
  /** The day's cost so far, in dollars, as this server knows it. */
  dollars: number;
  /** The crisis check stopped too. */
  full?: boolean;
  /** The error's name only, never its message. */
  errorName?: string;
};

type S3Like = { send(command: GetObjectCommand | PutObjectCommand, options?: { abortSignal?: AbortSignal }): Promise<unknown> };

export type AiCapDeps = {
  bucket: string;
  cap: AiDailyCap;
  /** Scrambles the networks' names, with the day. Without it, only the day's own cap counts. */
  secret?: string;
  client?: S3Like;
  log?: (entry: AiCapLog) => void;
  now?: () => number;
  /** Tries before leaving the count to the next request, while other servers keep writing first. */
  attempts?: number;
  /** A short wait between tries. */
  pause?: (attempt: number) => Promise<void>;
  /** The moment a request's call gets to leave before the count starts. */
  headStart?: () => Promise<void>;
};

export type AiCap = {
  /** The model, counted and capped. */
  meter(converse: ConverseFn): ConverseFn;
  /** Runs one request, so its calls count for the network it came from. */
  during<T>(sourceIp: unknown, request: () => T): T;
  /** Yesterday and today (UTC), if their cap was reached. */
  reached(): Promise<CapReached[]>;
};

const DAY_MS = 24 * 60 * 60_000;
/** The longest one read or write of the count may take. */
const S3_MS = 2_000;
/** The count's work would slow a call that is still being sent, so it starts this much later. */
const HEAD_START_MS = 100;
const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const statusOf = (err: unknown) => (err as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;
const nameOf = (err: unknown) => (err instanceof Error ? err.name : "Error");
/** Another server changed the count after this one read it (412), or is writing it now (409). */
const lostTheRace = (err: unknown) =>
  statusOf(err) === 412 || statusOf(err) === 409 || ["PreconditionFailed", "ConditionalRequestConflict"].includes(nameOf(err));
/** Nothing has been counted yet that day. */
const noCountYet = (err: unknown) => nameOf(err) === "NoSuchKey" || statusOf(err) === 404;
const isCost = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isDollars = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

/** What a call cost, in whole millionths of a dollar. A dollar per million tokens is a millionth per token. */
function costOf(model: string | undefined, inputTokens: number, outputTokens: number): number {
  const price = priceOf(model);
  return Math.ceil(inputTokens * price.input + outputTokens * price.output);
}

/** Errors with no answer from the provider, or with one the SDK couldn't read. It may bill those calls all the same. */
const MAYBE_BILLED = new Set(["timeout", "connection_error", "Error"]);

/** The tokens of such a call, as if it had answered in full: about 3 characters each, and a file at the most one has ever used. */
function guessed(input: Parameters<ConverseFn>[0]): [number, number] {
  const blocks = (input.messages ?? []).flatMap((m) => m.content ?? []);
  const text = [...(input.system ?? []), ...blocks].reduce((n, b) => n + (b.text?.length ?? 0), 0);
  const files = blocks.filter((b) => b.image || b.document).length;
  return [Math.ceil(text / 3) + files * 7_500, input.inferenceConfig?.maxTokens ?? 0];
}

export function createAiCap(deps: AiCapDeps): AiCap {
  const client: S3Like = deps.client ?? new S3Client({ maxAttempts: 2 });
  const log = deps.log ?? ((entry: AiCapLog) => console.log(JSON.stringify(entry)));
  const now = deps.now ?? Date.now;
  const attempts = deps.attempts ?? 6;
  const pause = deps.pause ?? ((attempt: number) => new Promise<void>((done) => setTimeout(done, 10 + Math.random() * 40 * attempt)));
  const headStart = deps.headStart ?? (() => new Promise<void>((done) => setTimeout(done, HEAD_START_MS)));
  const requests = new AsyncLocalStorage<{ network: string; counted: boolean }>();

  /** The count this server saw last. */
  let seen: Day = { date: "", cost: 0, networks: {} };
  /** What this server's calls cost and isn't in the count yet, by network. */
  const unsent = new Map<string, number>();
  let counting: Promise<void> | undefined;
  /** This server has asked the model before. */
  let started = false;
  const said = new Set<string>();

  /** The day's cap, in millionths of a dollar. */
  const capOf = (day: Day) => (day.dollars ?? deps.cap.dollars) * 1e6;

  /** Today as far as this server knows: the count it saw last, and its own calls since. */
  function known(network: string): { cap: number; day: number; network: number } {
    const today = dateOf(now());
    if (seen.date !== today) seen = { date: today, cost: 0, networks: {} };
    const own = [...unsent.values()].reduce((sum, cost) => sum + cost, 0);
    return { cap: capOf(seen), day: seen.cost + own, network: (seen.networks[network] ?? 0) + (unsent.get(network) ?? 0) };
  }

  const say = (reason: AiCapLog["reason"], more: Partial<AiCapLog> = {}) =>
    log({ type: "ai_cap", date: dateOf(now()), reason, dollars: Math.round(known("").day / 100) / 1e4, ...more });

  /** A network's name for today. It says nothing without the stack's secret, or on another day. */
  function nameFor(sourceIp: unknown): string {
    const network = networkOf(sourceIp);
    if (!network || !deps.secret) return "";
    return createHmac("sha256", deps.secret).update(`shadowbox/ai-day/v1\0${dateOf(now())}\0${network}`).digest("base64url").slice(0, 16);
  }

  async function read(date: string): Promise<{ day: Day; etag?: string }> {
    let got: { Body?: { transformToString(): Promise<string> }; ETag?: string };
    try {
      got = (await client.send(new GetObjectCommand({ Bucket: deps.bucket, Key: `${AI_USAGE_PREFIX}${date}.json` }), {
        abortSignal: AbortSignal.timeout(S3_MS),
      })) as typeof got;
    } catch (err) {
      if (noCountYet(err)) return { day: { date, cost: 0, networks: {} } };
      throw err;
    }
    let day: Partial<Day> | null;
    try {
      day = JSON.parse((await got.Body?.transformToString()) ?? "") as Partial<Day> | null;
    } catch {
      day = null;
    }
    if (!day || !isCost(day.cost) || !day.networks || !Object.values(day.networks).every(isCost) || !got.ETag) {
      throw Object.assign(new Error("The day's count can't be read."), { name: "UnreadableCount" });
    }
    const { cost, networks, dollars, stoppedAt } = day;
    return {
      day: { date, cost, networks, ...(isDollars(dollars) ? { dollars } : {}), ...(typeof stoppedAt === "string" ? { stoppedAt } : {}) },
      etag: got.ETag,
    };
  }

  /** The day with these costs added. */
  function plus(day: Day, costs: Map<string, number>): Day {
    const networks = { ...day.networks };
    let cost = day.cost;
    for (const [network, more] of costs) {
      cost += more;
      if (network) networks[network] = (networks[network] ?? 0) + more;
    }
    const most = Object.entries(networks).sort((a, b) => b[1] - a[1]).slice(0, MAX_NETWORKS);
    const stoppedAt = day.stoppedAt ?? (cost >= capOf(day) * OTHER_JOBS_PART ? new Date(now()).toISOString() : undefined);
    return { ...day, cost, networks: Object.fromEntries(most), ...(stoppedAt ? { stoppedAt } : {}) };
  }

  /** Learns what the other servers counted, and adds what this one's calls have cost since. */
  async function count(): Promise<void> {
    try {
      for (let attempt = 1; attempt <= attempts; attempt++) {
        const { day, etag } = await read(dateOf(now()));
        seen = day;
        if (unsent.size === 0) return;
        const sending = new Map(unsent);
        const next = plus(day, sending);
        try {
          await client.send(new PutObjectCommand({
            Bucket: deps.bucket,
            Key: `${AI_USAGE_PREFIX}${day.date}.json`,
            Body: JSON.stringify(next),
            ContentType: "application/json",
            ...(etag ? { IfMatch: etag } : { IfNoneMatch: "*" }),
          }), { abortSignal: AbortSignal.timeout(S3_MS) });
        } catch (err) {
          if (!lostTheRace(err)) throw err;
          await pause(attempt);
          continue;
        }
        seen = next;
        for (const [network, sent] of sending) {
          const left = (unsent.get(network) ?? 0) - sent;
          if (left > 0) unsent.set(network, left);
          else unsent.delete(network);
        }
        return;
      }
      throw Object.assign(new Error("Other servers kept writing first."), { name: "TooManyWriters" });
    } catch (err) {
      say("error", { errorName: nameOf(err) });
    }
  }

  return {
    meter: (converse) => async (input, signal, about) => {
      const request = requests.getStore() ?? { network: "", counted: false };
      const part = about?.job === "crisis" ? 1 : OTHER_JOBS_PART;
      const spent = known(request.network);
      const over = spent.day >= spent.cap * part ? "day" : spent.network >= spent.cap * deps.cap.networkPart * part ? "network" : undefined;
      if (!request.counted) {
        // Once a request, while it waits for its answer: nobody waits for the count. Not on a new server's
        // first request, which it would slow by a third of a second.
        request.counted = true;
        if (started) {
          counting ??= (over ? count() : headStart().then(count)).finally(() => {
            counting = undefined;
          });
        }
        started = true;
      }
      if (over) {
        const once = `${seen.date} ${over} ${over === "network" ? request.network : ""} ${part}`;
        if (!said.has(once)) say(over, part === 1 ? { full: true } : {});
        said.add(once);
        throw Object.assign(new Error("The AI's daily cost cap is reached."), { name: "daily_cap" });
      }
      let cost = 0;
      try {
        const res = await converse(input, signal, about);
        cost = costOf(input.modelId, res.usage?.inputTokens ?? 0, res.usage?.outputTokens ?? 0);
        return res;
      } catch (err) {
        if (signal?.aborted || MAYBE_BILLED.has(nameOf(err))) cost = costOf(input.modelId, ...guessed(input));
        throw err;
      } finally {
        if (cost > 0) unsent.set(request.network, (unsent.get(request.network) ?? 0) + cost);
      }
    },

    during: (sourceIp, request) => requests.run({ network: nameFor(sourceIp), counted: false }, request),

    reached: async () => {
      const days = await Promise.all([now() - DAY_MS, now()].map((ms) => read(dateOf(ms))));
      return days.flatMap(({ day }) => (day.stoppedAt ? [{ stoppedAt: day.stoppedAt, full: day.cost >= capOf(day) }] : []));
    },
  };
}
