/**
 * The voices' daily cap (SB-88, D105). Before each call to Polly, the API adds the line's
 * characters to the day's count: one small object per UTC day, usage/speech/<YYYY-MM-DD>.json in
 * the stack's own bucket, outside every user's folder, holding only the date and the count, never
 * text. Each write is conditional (If-Match on the ETag it read, or If-None-Match for the day's
 * first line), so two servers can't both spend the last characters: the one that loses reads
 * again. Past the cap, or when the count can't be read or written, the answer is no. The cost
 * stays bounded, and the browser reads the line in the device's own voice.
 */
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

/**
 * Characters a day, at $30 per million for the generative voices: production's worst case is
 * about $13 a month and dev's under $2, so together they stay under $15 (D105). The shared lines
 * are files on the site and never count.
 */
export const SPEECH_DAILY_CHARS = { production: 14_000, dev: 2_000 } as const;

/** Production's app gets the bigger cap; any other app gets dev's. */
export function speechDailyLimit(appName: string | undefined): number {
  return appName === "shadowbox" ? SPEECH_DAILY_CHARS.production : SPEECH_DAILY_CHARS.dev;
}

/** Where the counts live: beside, never inside, the users' folders under cases/. */
export const SPEECH_USAGE_PREFIX = "usage/speech/";

/** One line each time the cap says no: counts only, never text. */
export type SpeechCapLog = {
  type: "tts_cap";
  date: string;
  /** Characters counted today, as last read. */
  characters: number;
  limit: number;
  /** The characters of the line that was refused. */
  wanted: number;
  /** "over": the line doesn't fit today. "error": the count couldn't be read or written. */
  reason: "over" | "error";
  /** The error's name only, never its message. */
  errorName?: string;
};

type S3Like = { send(command: GetObjectCommand | PutObjectCommand): Promise<unknown> };

export type SpeechCapDeps = {
  bucket: string;
  limit: number;
  client?: S3Like;
  log?: (entry: SpeechCapLog) => void;
  now?: () => number;
  /** Tries before giving up while other servers keep writing first. */
  attempts?: number;
  /** A short wait between tries. */
  pause?: (attempt: number) => Promise<void>;
};

const statusOf = (err: unknown) => (err as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;
const nameOf = (err: unknown) => (err instanceof Error ? err.name : "Error");

/** Another server changed the count after this one read it (412), or is writing it now (409). */
const lostTheRace = (err: unknown) =>
  statusOf(err) === 412 || statusOf(err) === 409 || ["PreconditionFailed", "ConditionalRequestConflict"].includes(nameOf(err));

/** No line has been counted yet today. */
const noCountYet = (err: unknown) => nameOf(err) === "NoSuchKey" || statusOf(err) === 404;

/** Counts a line's characters against the day's cap. Resolves false, and logs why, when the answer is no. */
export function createSpeechCap(deps: SpeechCapDeps): (characters: number) => Promise<boolean> {
  const client: S3Like = deps.client ?? new S3Client({ maxAttempts: 2 });
  const log = deps.log ?? ((entry: SpeechCapLog) => console.log(JSON.stringify(entry)));
  const now = deps.now ?? Date.now;
  const attempts = deps.attempts ?? 8;
  const pause = deps.pause ?? ((attempt: number) => new Promise<void>((done) => setTimeout(done, 10 + Math.random() * 40 * attempt)));
  // The highest count this server has seen today. A day's count only grows, so a line that
  // doesn't fit on top of it can't fit now either, and is refused without a read.
  let seen = { date: "", characters: 0 };

  const read = async (key: string): Promise<{ characters: number; etag?: string }> => {
    let got: { Body?: { transformToString(): Promise<string> }; ETag?: string };
    try {
      got = (await client.send(new GetObjectCommand({ Bucket: deps.bucket, Key: key }))) as typeof got;
    } catch (err) {
      if (noCountYet(err)) return { characters: 0 };
      throw err;
    }
    let characters: unknown;
    try {
      characters = (JSON.parse((await got.Body?.transformToString()) ?? "") as { characters?: unknown } | null)?.characters;
    } catch {
      characters = undefined;
    }
    if (typeof characters !== "number" || !Number.isSafeInteger(characters) || characters < 0 || !got.ETag) {
      throw Object.assign(new Error("The day's count can't be read."), { name: "UnreadableCount" });
    }
    return { characters, etag: got.ETag };
  };

  return async (characters) => {
    const date = new Date(now()).toISOString().slice(0, 10);
    const key = `${SPEECH_USAGE_PREFIX}${date}.json`;
    if (seen.date !== date) seen = { date, characters: 0 };
    const refuse = (reason: SpeechCapLog["reason"], counted: number, errorName?: string) => {
      log({ type: "tts_cap", date, characters: counted, limit: deps.limit, wanted: characters, reason, ...(errorName ? { errorName } : {}) });
      return false;
    };
    if (seen.characters + characters > deps.limit) return refuse("over", seen.characters);
    try {
      for (let attempt = 1; attempt <= attempts; attempt++) {
        const count = await read(key);
        seen.characters = Math.max(seen.characters, count.characters);
        if (count.characters + characters > deps.limit) return refuse("over", count.characters);
        try {
          await client.send(new PutObjectCommand({
            Bucket: deps.bucket,
            Key: key,
            Body: JSON.stringify({ date, characters: count.characters + characters }),
            ContentType: "application/json",
            ...(count.etag ? { IfMatch: count.etag } : { IfNoneMatch: "*" }),
          }));
          seen.characters = Math.max(seen.characters, count.characters + characters);
          return true;
        } catch (err) {
          if (!lostTheRace(err)) throw err;
          if (attempt < attempts) await pause(attempt);
        }
      }
      return refuse("error", seen.characters, "TooManyWriters");
    } catch (err) {
      return refuse("error", seen.characters, nameOf(err));
    }
  };
}
