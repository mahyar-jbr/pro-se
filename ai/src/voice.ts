// Spoken replies (SB-88; D101, D104). The adjudicator and the landlord's representative speak
// with Amazon Polly's generative voices, Matthew and Danielle. Lines that are the same for everyone
// (bank lines without slots, their fallbacks, the exhibit questions, the guard's own lines and every
// line filled with the fictional sample case) are made once as static files under web/public/voice by
// scripts/prerender-voices.ts. The API makes the rest on request, up to a daily cap on characters,
// keeps them in memory for ten minutes at most so a replay costs nothing, and never stores them
// anywhere. One log line per request carries the voice, the characters billed and the time,
// never the line's text.
import { createHash } from "node:crypto";
import { PollyClient, SynthesizeSpeechCommand, type Engine, type SynthesizeSpeechCommandOutput, type VoiceId } from "@aws-sdk/client-polly";

/** The two speakers who talk aloud; the user's own words are never spoken back. */
export type VoicedSpeaker = "adjudicator" | "other_side";

/** Mahyar's picks (D104): Polly's generative Matthew and Danielle, US English. */
export const VOICES: Record<VoicedSpeaker, { voice: VoiceId; engine: Engine }> = {
  adjudicator: { voice: "Matthew", engine: "generative" },
  other_side: { voice: "Danielle", engine: "generative" },
};

/** Polly runs where the rest of the stack does, so spoken lines stay in the United States. */
export const POLLY_REGION = "us-east-1";

/** Polly bills each character. A reply is at most about 40 words; nothing longer is spoken. */
export const MAX_SPOKEN_CHARS = 600;

/** How long a made line stays in memory: long enough for a replay, never longer. */
export const SPEECH_CACHE_MS = 10 * 60_000;

/**
 * A line's name in a voice: the file name of its static copy, and the cache key. The browser
 * works it out the same way (SHA-256 of `engine|voice|text`, the first 24 hex characters).
 */
export function voiceKey(speaker: VoicedSpeaker, text: string): string {
  const { voice, engine } = VOICES[speaker];
  return createHash("sha256").update(`${engine}|${voice}|${text}`, "utf8").digest("hex").slice(0, 24);
}

/** The one log line per spoken line: counts and timings only. */
export type SpeechLog = {
  type: "tts_call";
  speaker: VoicedSpeaker;
  voice: string;
  engine: string;
  /** Characters Polly billed; 0 when the line came from memory. */
  characters: number;
  latencyMs: number;
  cached: boolean;
  outcome: "ok" | "error";
  /** The error's name only, never its message. */
  errorName?: string;
};

/** Makes a line's audio as MP3 bytes. */
export type Speak = (speaker: VoicedSpeaker, text: string) => Promise<Uint8Array>;

type PollyLike = { send(command: SynthesizeSpeechCommand): Promise<Pick<SynthesizeSpeechCommandOutput, "AudioStream" | "RequestCharacters">> };

/** The day's cap on spoken characters is spent: the browser reads the line in the device's own voice. */
export class SpeechCapReached extends Error {
  override name = "SpeechCapReached";
  constructor() {
    super("Today's spoken characters are used up.");
  }
}

export type SpeechDeps = {
  client?: PollyLike;
  log?: (entry: SpeechLog) => void;
  now?: () => number;
  /** Lines kept in memory at once (each is tens of kilobytes). */
  maxEntries?: number;
  /**
   * The daily cap (D105): asked before each call to Polly, never for a line kept in memory.
   * Resolves true when the day has room for this many characters and counts them; false means
   * no, and the line throws SpeechCapReached without reaching Polly.
   */
  reserve?: (characters: number) => Promise<boolean>;
};

/** Speech with Polly, with a short memory so a replay doesn't pay twice. */
export function createSpeech(deps: SpeechDeps = {}): Speak {
  const client: PollyLike = deps.client ?? new PollyClient({ region: POLLY_REGION, maxAttempts: 2 });
  const log = deps.log ?? ((entry: SpeechLog) => console.log(JSON.stringify(entry)));
  const now = deps.now ?? Date.now;
  const maxEntries = deps.maxEntries ?? 200;
  // Insertion order is creation order, so the oldest lines are always first.
  const memory = new Map<string, { audio: Uint8Array; madeAt: number }>();

  const forget = (time: number) => {
    for (const [key, entry] of memory) {
      if (time - entry.madeAt < SPEECH_CACHE_MS && memory.size <= maxEntries) break;
      memory.delete(key);
    }
  };

  return async (speaker, text) => {
    const { voice, engine } = VOICES[speaker];
    if (!text.trim() || text.length > MAX_SPOKEN_CHARS) throw new RangeError("That line can't be spoken.");
    const key = voiceKey(speaker, text);
    const started = now();
    forget(started);
    const kept = memory.get(key);
    if (kept) {
      log({ type: "tts_call", speaker, voice, engine, characters: 0, latencyMs: 0, cached: true, outcome: "ok" });
      return kept.audio;
    }
    // Plain text bills one character per character, so the line's length is what Polly charges.
    if (deps.reserve && !(await deps.reserve(text.length))) throw new SpeechCapReached();
    try {
      const out = await client.send(new SynthesizeSpeechCommand({
        Engine: engine, VoiceId: voice, OutputFormat: "mp3", SampleRate: "24000", TextType: "text", Text: text,
      }));
      if (!out.AudioStream) throw Object.assign(new Error("Polly returned no audio."), { name: "NoAudio" });
      const audio = await out.AudioStream.transformToByteArray();
      const done = now();
      memory.set(key, { audio, madeAt: done });
      forget(done);
      log({ type: "tts_call", speaker, voice, engine, characters: out.RequestCharacters ?? text.length, latencyMs: done - started, cached: false, outcome: "ok" });
      return audio;
    } catch (err) {
      const errorName = err instanceof Error ? err.name : "Error";
      log({ type: "tts_call", speaker, voice, engine, characters: 0, latencyMs: now() - started, cached: false, outcome: "error", errorName });
      throw err;
    }
  };
}
