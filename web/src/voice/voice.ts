/**
 * Voice in and out, in the browser only (one HTTP call per turn, no audio leaves
 * through us). Speech to text uses the Web Speech API, on the device when the
 * browser offers it. Text to speech uses speechSynthesis with two voices.
 * Everything here is optional: typing works in every state.
 */
import type { AiSpeaker } from "../../../api/contract";
import { withExhibitNumbers } from "./exhibitNumbers";

const LANG = "en-CA";

// ---------------------------------------------------------------------------
// The small slice of the Web Speech API we use (not all of it is in TypeScript's DOM types)
// ---------------------------------------------------------------------------

type ResultList = ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
type RecognitionEventLike = { resultIndex: number; results: ResultList };
type RecognitionErrorLike = { error: string };

export interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  onresult: ((e: RecognitionEventLike) => void) | null;
  onerror: ((e: RecognitionErrorLike) => void) | null;
  onend: (() => void) | null;
  /** The mic opened; sound or speech began; it stopped. Not every browser sends all of them. */
  onaudiostart?: (() => void) | null;
  onsoundstart?: (() => void) | null;
  onspeechstart?: (() => void) | null;
  onspeechend?: (() => void) | null;
  onsoundend?: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type Availability = "available" | "downloading" | "downloadable" | "unavailable";

export type RecognitionCtor = (new () => RecognitionLike) & {
  available?: (o: { langs: string[]; processLocally?: boolean }) => Promise<Availability>;
  install?: (o: { langs: string[]; processLocally?: boolean }) => Promise<boolean>;
};

export type SynthLike = Pick<SpeechSynthesis, "speak" | "cancel" | "getVoices"> & {
  addEventListener?: SpeechSynthesis["addEventListener"];
  removeEventListener?: SpeechSynthesis["removeEventListener"];
};

type VoiceEnv = {
  Recognition: RecognitionCtor | null;
  synth: SynthLike | null;
  makeUtterance: (text: string) => SpeechSynthesisUtterance;
  now: () => number;
};

function detect(): VoiceEnv {
  const w = globalThis as unknown as Record<string, unknown>;
  return {
    Recognition: ((w.SpeechRecognition ?? w.webkitSpeechRecognition) as RecognitionCtor | undefined) ?? null,
    synth: (w.speechSynthesis as SynthLike | undefined) ?? null,
    makeUtterance: (text) => new SpeechSynthesisUtterance(text),
    now: () => Date.now(),
  };
}

let env: VoiceEnv | null = null;
const getEnv = () => (env ??= detect());

/** Tests swap in fakes. */
export function configureVoice(options: Partial<VoiceEnv>): void {
  env = { ...getEnv(), ...options };
  lastWordsWait = PATIENT;
}

/** True when this browser can turn speech into text. */
export const canListen = () => getEnv().Recognition !== null;
/** True when this browser can read text aloud. */
export const canSpeak = () => getEnv().synth !== null;

// ---------------------------------------------------------------------------
// On-device recognition
// ---------------------------------------------------------------------------

export type OnDevice = Availability | "unsupported";

/** Whether this browser can turn speech into text on the device. */
export async function onDeviceStatus(): Promise<OnDevice> {
  const R = getEnv().Recognition;
  if (!R?.available) return "unsupported";
  try {
    return await R.available({ langs: [LANG], processLocally: true });
  } catch {
    return "unsupported";
  }
}

/** Asks the browser for its on-device language pack. Call it from a tap. */
export async function installOnDevice(): Promise<boolean> {
  const R = getEnv().Recognition;
  if (!R?.install) return false;
  try {
    return await R.install({ langs: [LANG], processLocally: true });
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Listening: tap to talk, tap to stop
// ---------------------------------------------------------------------------

/** A recognition problem, in words the user can act on. Null means: ignore it. */
export function listenProblem(code: string): { message: string; blocksMic: boolean } | null {
  switch (code) {
    case "not-allowed":
      return { message: "Your browser didn't allow the microphone. You can type your answer instead.", blocksMic: true };
    case "service-not-allowed":
      return { message: "Speech isn't available in this browser right now. You can type your answer instead.", blocksMic: true };
    case "audio-capture":
      return { message: "No microphone was found. You can type your answer instead.", blocksMic: true };
    case "network":
      return { message: "Speech needs a connection here. Check it, or type your answer.", blocksMic: false };
    case "no-speech":
    case "aborted":
      return null;
    default:
      return { message: "Speech stopped working. Try again, or type your answer.", blocksMic: false };
  }
}

/** An answer that hasn't been sent: its words, how long the mic was open for it, and whether any of it was typed. */
export type Answer = { text: string; openMs: number; typed?: boolean };

type ListenOptions = {
  onDevice: boolean;
  /** What the answer already has, from before it was interrupted: the new words go after these. */
  before?: Answer;
  /** Everything heard so far: what's settled, then what's still being guessed. */
  onText: (settled: string, guessing: string) => void;
  onProblem: (code: string) => void;
  /**
   * What the recognizer says about the sound itself, for the mic check's bars: the mic is open,
   * sound or speech started, or it stopped. Words, not loudness: there's no second mic stream.
   */
  onSound?: (event: "open" | "start" | "end") => void;
};

/**
 * How long the last words may take after Stop, in milliseconds. The browser says when it's done, mostly
 * within a tenth of a second, but a slow speech service can take two seconds over them. Some browsers
 * never say it, so after an answer where this one didn't, the wait is shorter until it does.
 */
const PATIENT = 4000;
const SHORT = 1500;
let lastWordsWait = PATIENT;

/**
 * One answer, or the rest of one that was interrupted (`before`). Browsers end a session after a
 * pause, or after about a minute on Safari, so while the user hasn't tapped stop we quietly start a
 * new one. `openMs` is how long the mic was open, from the tap to talk to the tap to stop.
 */
export class Listener {
  private rec: RecognitionLike | null = null;
  private settled = "";
  private sessionSettled = "";
  private guessing = "";
  private listening = false;
  private startedAt = 0;
  private stoppedAt: number | null = null;
  private ended: (() => void) | null = null;

  constructor(private readonly opts: ListenOptions) {}

  /** How long the mic has been open for this answer, up to the tap to stop. */
  get openMs(): number {
    const now = this.stoppedAt ?? getEnv().now();
    return (this.opts.before?.openMs ?? 0) + Math.max(0, Math.round(now - this.startedAt));
  }

  /** The whole answer so far, as the record shows it, or null while nothing new has been heard. */
  get heard(): Answer | null {
    const text = join(join(this.settled, this.sessionSettled), this.guessing);
    if (text === tidy(this.opts.before?.text ?? "")) return null;
    return { ...this.opts.before, text, openMs: this.openMs };
  }

  start(): void {
    const { Recognition, now } = getEnv();
    if (!Recognition) throw new Error("No speech recognition");
    this.listening = true;
    this.startedAt = now();
    this.settled = tidy(this.opts.before?.text ?? "");
    this.openSession(Recognition);
  }

  private openSession(Recognition: RecognitionCtor) {
    const rec = new Recognition();
    rec.lang = LANG;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 10; // its other guesses often have an exhibit's number
    if (this.opts.onDevice) rec.processLocally = true;
    this.sessionSettled = "";
    rec.onresult = (e) => {
      // Pieces come one after another; some browsers start each with a space, some don't.
      const settled: string[] = [];
      const guessing: string[] = [];
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i]!;
        const words = withExhibitNumbers(Array.from(r, (guess) => guess.transcript));
        if (r.isFinal) settled.push(words);
        else if (i >= e.resultIndex) guessing.push(words);
      }
      this.sessionSettled = tidy(settled.join(" "));
      this.guessing = tidy(guessing.join(" "));
      this.opts.onText(join(this.settled, this.sessionSettled), this.guessing);
    };
    const sound = this.opts.onSound;
    if (sound) {
      rec.onaudiostart = () => sound("open");
      rec.onsoundstart = rec.onspeechstart = () => sound("start");
      rec.onspeechend = rec.onsoundend = () => sound("end");
    }
    rec.onerror = (e) => {
      if (this.listening && listenProblem(e.error)) {
        this.listening = false;
        this.opts.onProblem(e.error);
      }
    };
    rec.onend = () => {
      // Words the browser was still guessing count too: a new session won't hear them again
      this.settled = join(join(this.settled, this.sessionSettled), this.guessing);
      this.sessionSettled = this.guessing = "";
      if (this.listening) this.openSession(Recognition);
      else this.ended?.();
    };
    this.rec = rec;
    rec.start();
  }

  /**
   * Stops and gives back the whole answer, or null when nothing new was heard. The browser gets a
   * moment to settle the last words. Then the mic is let go for good, so nothing it hears later can
   * turn up in the next answer.
   */
  stop(): Promise<Answer | null> {
    this.stoppedAt = getEnv().now();
    this.listening = false;
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(limit);
        this.abort();
        resolve(this.heard);
      };
      const limit = setTimeout(() => {
        lastWordsWait = SHORT;
        finish();
      }, lastWordsWait);
      this.ended = () => {
        lastWordsWait = PATIENT;
        finish();
      };
      if (!this.rec) return finish();
      this.rec.stop();
    });
  }

  /** Lets the mic go at once. Whatever the browser still sends goes nowhere. */
  abort(): void {
    this.listening = false;
    this.ended = null;
    if (!this.rec) return;
    this.rec.onresult = this.rec.onerror = this.rec.onend = null;
    this.rec.abort();
  }
}

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
const join = (a: string, b: string) => tidy(`${a} ${b}`);

// ---------------------------------------------------------------------------
// Speaking: two distinct voices, Skip, and nothing heard twice
// ---------------------------------------------------------------------------

export type Voicing = { voice: SpeechSynthesisVoice; pitch: number; rate: number };

/**
 * Two voices that sound different, from the voices on this device only. A network voice (Chrome's
 * "Google US English", for one) would send the AI's lines, which can hold case details, to the
 * browser's maker. Prefers Canadian, then US and British English. With one voice, pitch and rate
 * carry the difference. With none, null: the browser reads nothing, as if it couldn't speak.
 */
export function pickVoices(all: readonly SpeechSynthesisVoice[]): Record<AiSpeaker, Voicing> | null {
  const rank = (v: SpeechSynthesisVoice) => (v.lang === "en-CA" ? 0 : v.lang === "en-US" ? 1 : v.lang === "en-GB" ? 2 : 3);
  const english = all.filter((v) => v.localService && v.lang.toLowerCase().startsWith("en")).sort((a, b) => rank(a) - rank(b));
  const first = english[0];
  if (!first) return null;
  const second = english.find((v) => v.name !== first.name);
  return {
    adjudicator: { voice: first, pitch: 0.95, rate: 1 },
    other_side: second ? { voice: second, pitch: 1.05, rate: 1.03 } : { voice: first, pitch: 1.3, rate: 1.08 },
  };
}

/** Voices load late in some browsers. */
export function loadVoices(timeoutMs = 1000): Promise<SpeechSynthesisVoice[]> {
  const synth = getEnv().synth;
  if (!synth) return Promise.resolve([]);
  const now = synth.getVoices();
  if (now.length > 0 || !synth.addEventListener) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => {
      synth.removeEventListener?.("voiceschanged", done);
      resolve(synth.getVoices());
    };
    synth.addEventListener!("voiceschanged", done);
    setTimeout(done, timeoutMs);
  });
}

/** iOS only lets a page speak after a tap. Call this from the tap that starts the round. */
export function unlockSpeech(): void {
  const { synth, makeUtterance } = getEnv();
  if (!synth) return;
  const u = makeUtterance("");
  u.volume = 0;
  synth.speak(u);
}

/** The longest a line may take to read: a third of a calm reader's pace, and a few seconds to start. */
const longestMs = (text: string) => 5000 + text.length * 200;
/** Ends the line being read, for a browser that says nothing back when it's stopped. */
let endLine: (() => void) | null = null;

/**
 * Speaks one line. Resolves when it ends, is skipped or fails. Some browsers drop a line and never say
 * so: past the longest it could take, it's given up, and the answer is false.
 */
export function speak(text: string, voicing: Voicing): Promise<boolean> {
  const { synth, makeUtterance } = getEnv();
  if (!synth) return Promise.resolve(true);
  return new Promise((resolve) => {
    const u = makeUtterance(text);
    // Always a voice on the device: left unset, some browsers would pick a network voice
    try {
      u.voice = voicing.voice;
    } catch {
      resolve(true); // a voice the browser won't take: read nothing rather than risk another
      return;
    }
    u.lang = voicing.voice.lang;
    u.pitch = voicing.pitch;
    u.rate = voicing.rate;
    const limit = setTimeout(() => {
      resolve(false);
      stopSpeaking();
    }, longestMs(text));
    u.onend = u.onerror = endLine = () => {
      clearTimeout(limit);
      resolve(true);
    };
    synth.speak(u);
  });
}

/** Stops any line being read aloud, which also ends its speak() promise, whether or not the browser says so. */
export function stopSpeaking(): void {
  getEnv().synth?.cancel();
  endLine?.();
}
