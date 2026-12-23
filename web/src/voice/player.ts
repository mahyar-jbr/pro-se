/**
 * Natural voices (SB-88) for the adjudicator and the landlord's representative: Amazon Polly's
 * generative voices, played through one AudioContext so the cast's mouths can follow the sound
 * (SB-89). Lines that are the same for everyone are static files listed in /voice/manifest.json,
 * which also names the two voices. The API speaks the rest of a round's lines by their number
 * (POST /speech), never from text the browser sends.
 *
 * Off unless the build sets VITE_NATURAL_VOICES=1, per environment: on in dev and production, where
 * the privacy copy says so.
 * Every failure gives null, and the device's own voice reads the line instead. A line whose sound
 * never comes or never ends is given up, so the round goes on by itself. The words are always in the
 * record, whatever happens here.
 */
import type { AiSpeaker } from "../../../api/contract";
import { speechAudio } from "../api/client";

type Voice = { engine: string; voice: string };
type Manifest = { voices: Record<AiSpeaker, Voice>; keys: ReadonlySet<string> };

type PlayerEnv = {
  enabled: boolean;
  /** Makes the round's one AudioContext. Null where there's no Web Audio. */
  makeContext: () => AudioContext | null;
  /** Fetches the site's own static files: the manifest and its lines. */
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
};

function detect(): PlayerEnv {
  const w = globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Context = w.AudioContext ?? w.webkitAudioContext;
  return {
    enabled: import.meta.env.VITE_NATURAL_VOICES === "1",
    makeContext: () => (Context ? new Context() : null),
    fetch: (input, init) => globalThis.fetch(input, init),
  };
}

let env: PlayerEnv | null = null;
const getEnv = () => (env ??= detect());
let context: AudioContext | null = null;
let manifest: Promise<Manifest | null> | null = null;

/** A line's sound that hasn't come in this time isn't waited for. */
const READY_MS = 10_000;
/** A line's sound that stands still this long is stuck. A headset changing over from the mic takes a second or two. */
const STUCK_MS = 4000;
const LOOK_MS = 500; // how often a playing line is looked at
/** Where the sound stood when a line got stuck. Until it moves again, nothing can play. */
let stuckAt: number | null = null;

const wait = (ms: number) => new Promise<null>((done) => setTimeout(() => done(null), ms));

/** Tests swap in fakes; it also forgets the context and the manifest. */
export function configurePlayer(options: Partial<PlayerEnv>): void {
  env = { ...getEnv(), ...options };
  context = null;
  manifest = null;
  stuckAt = null;
}

/** True when replies come in the natural voices in this environment. */
export const naturalVoicesOn = () => getEnv().enabled;

function audio(): AudioContext | null {
  return (context ??= getEnv().makeContext());
}

/** iPhone plays sound only after a tap: call this from the tap that starts a round. */
export function unlockAudio(): void {
  if (!naturalVoicesOn()) return;
  const ctx = audio();
  if (!ctx) return;
  void ctx.resume().catch(() => {});
  try {
    // A moment of silence started in the tap opens the sound for the rest of the round
    const silence = ctx.createBufferSource();
    silence.buffer = ctx.createBuffer(1, 1, 22050);
    silence.connect(ctx.destination);
    silence.start();
  } catch {
    // nothing to open
  }
}

/** Lets the sound hardware rest when the round's screen closes. The next round's tap wakes it. */
export function restAudio(): void {
  void context?.suspend().catch(() => {});
}

type AudioSessionLike = { type: string };

/**
 * An iPhone set to silent mutes a page's sound unless the page asks to play like a media app
 * (navigator.audioSession, Safari only). Asks for that, and gives back the undo, which returns the
 * browser's own choice ("auto"). Not while the mic listens: recording needs the browser's choice.
 * Does nothing where there's no such setting.
 */
export function playThroughSilentSwitch(): () => void {
  const session = (navigator as Navigator & { audioSession?: AudioSessionLike }).audioSession;
  if (!session || typeof session.type !== "string") return () => {};
  try {
    session.type = "playback";
  } catch {
    return () => {};
  }
  return () => {
    try {
      session.type = "auto";
    } catch {
      // the browser keeps what it has
    }
  };
}

function parseManifest(data: unknown): Manifest | null {
  const d = data as { voices?: Partial<Record<AiSpeaker, Partial<Voice>>>; keys?: unknown } | null;
  const voiceOf = (speaker: AiSpeaker): Voice | null => {
    const v = d?.voices?.[speaker];
    return typeof v?.engine === "string" && typeof v.voice === "string" ? { engine: v.engine, voice: v.voice } : null;
  };
  const adjudicator = voiceOf("adjudicator");
  const otherSide = voiceOf("other_side");
  if (!adjudicator || !otherSide || !Array.isArray(d?.keys)) return null;
  return { voices: { adjudicator, other_side: otherSide }, keys: new Set(d.keys.filter((k): k is string => typeof k === "string")) };
}

/** The static lines' list, asked for once. Null when there isn't one yet: then every line comes from the API. */
function loadManifest(): Promise<Manifest | null> {
  manifest ??= getEnv()
    .fetch("/voice/manifest.json")
    .then(async (r) => (r.ok ? parseManifest(await r.json()) : null))
    .catch(() => null);
  return manifest;
}

/** A line's name in a voice, made the way the API makes it: SHA-256 of `engine|voice|text`, its first 24 hex characters. */
export async function voiceKey(voice: Voice, text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${voice.engine}|${voice.voice}|${text}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

/** One AI line of a round, as the round has it. */
export type Line = { roundId: string; seq: number; clientTurnId?: string; speaker: AiSpeaker; text: string };

async function lineBytes(line: Line, signal: AbortSignal): Promise<ArrayBuffer | null> {
  const known = await loadManifest();
  if (known) {
    const key = await voiceKey(known.voices[line.speaker], line.text);
    if (known.keys.has(key)) {
      const r = await getEnv().fetch(`/voice/${key}.mp3`, { signal });
      if (r.ok) return r.arrayBuffer();
    }
  }
  return speechAudio({ roundId: line.roundId, seq: line.seq, ...(line.clientTurnId ? { clientTurnId: line.clientTurnId } : {}) }, signal);
}

/** A line's sound, fetched and decoded, ready to play; null when it can't be had, or not in time. */
export async function prepareLine(line: Line, signal: AbortSignal): Promise<AudioBuffer | null> {
  if (!naturalVoicesOn()) return null;
  const ctx = audio();
  if (!ctx) return null;
  const sound = async () => {
    const bytes = await lineBytes(line, signal);
    return bytes && !signal.aborted ? ctx.decodeAudioData(bytes) : null;
  };
  return Promise.race([sound().catch(() => null), wait(READY_MS)]);
}

export type Playing = {
  /** What the cast's mouths follow. */
  analyser: AnalyserNode;
  /** Settles when the line ends, is stopped or gets stuck: false when it got stuck before it was heard. */
  ended: Promise<boolean>;
  stop: () => void;
};

/** Plays a prepared line through an analyser. Null when the sound is still locked (no tap yet) or stuck. */
export async function playLine(buffer: AudioBuffer): Promise<Playing | null> {
  const ctx = context;
  if (!ctx) return null;
  if (ctx.state !== "running") {
    // Outside a tap this works only once a tap has opened the sound; don't wait on a browser that says no
    await Promise.race([ctx.resume().catch(() => {}), wait(300)]);
  }
  if (ctx.state !== "running" || ctx.currentTime === stuckAt) return null;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  analyser.connect(ctx.destination);
  let settle!: (heard: boolean) => void;
  const ended = new Promise<boolean>((done) => (settle = done));
  const finish = (heard: boolean) => {
    clearInterval(watch);
    analyser.disconnect(); // quiet at once, and a stuck line isn't heard later, over an answer, if the sound comes back
    settle(heard);
    source.stop();
  };
  // A phone call, or a speaker that's gone, can stop the sound part-way, and the browser never says the line ended
  const from = ctx.currentTime;
  let at = from;
  let still = 0;
  const watch = setInterval(() => {
    still = ctx.currentTime > at ? 0 : still + LOOK_MS;
    at = ctx.currentTime;
    if (at > from + buffer.duration + STUCK_MS / 1000) finish(true);
    else if (still >= STUCK_MS) {
      stuckAt = at;
      finish(at > from + 0.5); // less isn't heard as words
    }
  }, LOOK_MS);
  source.onended = () => finish(true);
  source.start();
  return { analyser, ended, stop: () => finish(true) };
}
