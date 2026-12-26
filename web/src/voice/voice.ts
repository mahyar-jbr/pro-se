/**
 * Voice in and out, in the browser only (one HTTP call per turn, no audio leaves
 * through us). Speech to text uses the Web Speech API, on the device when the
 * browser offers it. Text to speech uses speechSynthesis with two voices.
 * Everything here is optional: typing works in every state.
 */
import type { AiSpeaker } from "../../../api/contract";
import { withExhibitNumbers } from "./exhibitNumbers";
import { openMic, type Mic } from "./pauses";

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
  /** It began to listen; the mic opened, or closed; sound or speech began; it stopped. Not every browser sends all of them. */
  onstart?: (() => void) | null;
  onaudiostart?: (() => void) | null;
  onaudioend?: (() => void) | null;
  onsoundstart?: (() => void) | null;
  onspeechstart?: (() => void) | null;
  onspeechend?: (() => void) | null;
  onsoundend?: (() => void) | null;
  /** With a track, Chrome listens to that instead of opening the mic itself. */
  start(track?: MediaStreamTrack): void;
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
  /** Opens the page's own line to the mic. Only where long answers need it. */
  openMic: typeof openMic | null;
};

/**
 * Chrome on a computer, or a browser made from it. Not Edge, which has a speech service of its own, and
 * not a phone or a tablet, where the page and the recognizer may not get the mic together.
 */
function isDesktopChrome(): boolean {
  const about = (navigator as Navigator & { userAgentData?: { platform: string; brands: { brand: string }[] } }).userAgentData;
  return !!about && ["macOS", "Windows", "Chrome OS"].includes(about.platform) && !about.brands.some((b) => b.brand === "Microsoft Edge");
}

function detect(): VoiceEnv {
  const w = globalThis as unknown as Record<string, unknown>;
  const Recognition = ((w.SpeechRecognition ?? w.webkitSpeechRecognition) as RecognitionCtor | undefined) ?? null;
  return {
    Recognition,
    synth: (w.speechSynthesis as SynthLike | undefined) ?? null,
    makeUtterance: (text) => new SpeechSynthesisUtterance(text),
    now: () => Date.now(),
    // `available` came just after the recognizer learned to listen to a track, which can't be asked for
    openMic: Recognition?.available && isDesktopChrome() ? openMic : null,
  };
}

let env: VoiceEnv | null = null;
const getEnv = () => (env ??= detect());

/** Tests swap in fakes. */
export function configureVoice(options: Partial<VoiceEnv>): void {
  env = { ...getEnv(), ...options };
  saysWhenDone = null;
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
   * The browser really listens now. That can be long after the tap: Firefox first asks, and fetches speech, the first
   * time, and then takes a second or two to start it up. Anything said before this is lost (SB-185).
   */
  onOpen?: () => void;
  /**
   * What the recognizer says about the sound itself, for the mic check's bars: sound or speech
   * started, or it stopped. Words, not loudness: there's no second mic stream.
   */
  onSound?: (event: "start" | "end") => void;
};

/**
 * How long the last words may take after Stop, in milliseconds. The browser says when it's done, mostly
 * within a tenth of a second, but a slow speech service can take seconds over them: it gets this long for
 * the next words, starting over with each piece, up to a limit. Some browsers never say they're done, so
 * after an answer where this one didn't, and sent nothing either, the wait is shorter until it does.
 */
const PATIENT = 4000;
const SHORT = 1500;
const AT_MOST = 10_000;
let saysWhenDone: boolean | null = null;

/**
 * Chrome's online speech service works more slowly than people talk. In a long session it falls behind,
 * and what it hasn't got to when the session stops is lost: the end of the last sentence, for all 36
 * people we tried, reading for 50 seconds (SB-159). So every few seconds a new session takes over, at a
 * pause, while the one before it settles its words. After five seconds it takes a pause of 0.3 seconds,
 * later a shorter one, and after ten none.
 */
const HAND_OVER_FROM = 5000;
const HAND_OVER_BY = 10_000;
const pauseNeeded = (age: number) => Math.max(0, (HAND_OVER_BY - age) * 0.06);
/** A browser that says it started, but not that the mic is open, listens by then. */
const OPEN_BY = 1000;
/** When the page opens its own mic, to know the room and the voice by the first hand-over. */
const OPEN_MIC_AFTER = 2000;

/** Words that came together, with all the browser's guesses at them, the likeliest first. */
type Piece = { guesses: string[]; settled: boolean };
/** One of the browser's sessions, and what it has heard. `lent`: it listens to the page's mic, not to its own. */
type Session = { rec: RecognitionLike; lent: boolean; since: number; pieces: Piece[]; leaving: boolean; ended: boolean };

/**
 * One answer, or the rest of one that was interrupted (`before`). Browsers end a session after a
 * pause, or after about a minute on Safari, so while the user hasn't tapped stop we quietly start a
 * new one. `openMs` is how long the mic was open, from when the browser listens to the tap to stop.
 */
export class Listener {
  private sessions: Session[] = [];
  private listening = false;
  private startedAt = 0;
  private open = false;
  private stoppedAt: number | null = null;
  private mic: Mic | null = null;
  private opening: ReturnType<typeof setTimeout> | undefined;
  /** After Stop: what to do when more words come, and when the browser says it's done. */
  private settling: { more: () => void; done: () => void } | null = null;

  constructor(private readonly opts: ListenOptions) {}

  /** How long the mic has been open for this answer, up to the tap to stop. */
  get openMs(): number {
    const now = this.stoppedAt ?? getEnv().now();
    return (this.opts.before?.openMs ?? 0) + (this.open ? Math.max(0, Math.round(now - this.startedAt)) : 0);
  }

  /** The whole answer so far, as the record shows it, or null while nothing new has been heard. */
  get heard(): Answer | null {
    const before = this.opts.before?.text ?? "";
    const text = join(before, inOrder(this.pieces));
    if (text === tidy(before)) return null;
    return { ...this.opts.before, text, openMs: this.openMs };
  }

  start(): void {
    const { Recognition, now, openMic } = getEnv();
    if (!Recognition) throw new Error("No speech recognition");
    this.listening = true;
    this.startedAt = now();
    this.openSession(Recognition);
    // The mic check sends no answer, so it does without
    if (openMic && !this.opts.onDevice && !this.opts.onSound) this.opening = setTimeout(() => void this.followPauses(openMic), OPEN_MIC_AFTER);
  }

  /** Ends the session at a pause once it has gone on a while. The next one opens as soon as it has let the mic go. */
  private async followPauses(open: typeof openMic) {
    const mic = await open((quiet) => {
      const session = this.sessions.at(-1)!;
      const age = getEnv().now() - session.since;
      if (!this.listening || session.leaving || age < HAND_OVER_FROM || quiet === null || quiet < pauseNeeded(age)) return;
      session.leaving = true;
      session.rec.stop();
    });
    if (this.listening) this.mic = mic;
    else mic?.close();
  }

  /** The browser says that it listens, or gives words without having said so: then it has listened since the tap. */
  private opened(since = getEnv().now()) {
    if (this.open) return;
    this.open = true;
    this.startedAt = since;
    this.opts.onOpen?.();
  }

  private get pieces(): Piece[] {
    return this.sessions.flatMap((s) => s.pieces);
  }

  /** Everything heard so far, in order. From the first words still being guessed, it can all change. */
  private tell() {
    const { pieces } = this;
    const guess = pieces.findIndex((p) => !p.settled);
    const settled = guess < 0 ? pieces.length : guess;
    this.opts.onText(join(this.opts.before?.text ?? "", inOrder(pieces.slice(0, settled))), inOrder(pieces.slice(settled)));
  }

  private openSession(Recognition: RecognitionCtor) {
    const rec = new Recognition();
    const track = this.mic?.track.readyState === "live" ? this.mic.track : null;
    const session: Session = { rec, lent: track !== null, since: getEnv().now(), pieces: [], leaving: false, ended: false };
    this.sessions.push(session);
    rec.lang = LANG;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 10; // its other guesses often have an exhibit's number
    if (this.opts.onDevice) rec.processLocally = true;
    rec.onaudiostart = () => this.opened();
    rec.onstart = () => void setTimeout(() => this.listening && this.opened(), OPEN_BY);
    rec.onresult = (e) => {
      this.opened(this.startedAt);
      const pieces = Array.from(e.results, (r) => ({ guesses: Array.from(r, (guess) => guess.transcript), settled: r.isFinal }));
      session.pieces = pieces.filter((piece, i) => piece.settled || i >= e.resultIndex);
      this.tell();
      this.settling?.more();
    };
    const sound = this.opts.onSound;
    if (sound) {
      rec.onsoundstart = rec.onspeechstart = () => sound("start");
      rec.onspeechend = rec.onsoundend = () => sound("end");
    }
    const newest = () => session === this.sessions.at(-1);
    rec.onerror = (e) => {
      // Once another session listens, this one can only lose its last words: no reason to stop the person
      if (!this.listening || !newest() || !listenProblem(e.error)) return;
      if (session.lent) return this.closeMic(); // it may not take the page's mic: the next one gets its own
      this.listening = false;
      this.opts.onProblem(e.error);
    };
    rec.onaudioend = () => {
      if (!this.listening) this.closeMic();
      else if (session.leaving && newest()) this.openSession(Recognition);
    };
    rec.onend = () => {
      // Words the browser was still guessing count too: a new session won't hear them again
      for (const piece of session.pieces) piece.settled = true;
      session.ended = true;
      if (this.listening && newest()) this.openSession(Recognition);
      else if (this.sessions.every((s) => s.ended)) this.settling?.done();
    };
    if (track) rec.start(track);
    else rec.start();
  }

  /**
   * Stops and gives back the whole answer, or null when nothing new was heard. The browser gets a
   * moment to settle the last words. Then the mic is let go for good, so nothing it hears later can
   * turn up in the next answer.
   */
  stop(): Promise<Answer | null> {
    this.stoppedAt = getEnv().now();
    this.listening = false;
    clearTimeout(this.opening);
    return new Promise((resolve) => {
      let quiet: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        clearTimeout(quiet);
        clearTimeout(limit);
        this.abort();
        resolve(this.heard);
      };
      const limit = setTimeout(finish, AT_MOST);
      const wait = (sent: boolean) => {
        clearTimeout(quiet);
        quiet = setTimeout(
          () => {
            if (!sent) saysWhenDone ??= false;
            finish();
          },
          saysWhenDone === false ? SHORT : PATIENT,
        );
      };
      wait(false);
      this.settling = {
        more: () => wait(true),
        done: () => {
          saysWhenDone = true;
          finish();
        },
      };
      const newest = this.sessions.at(-1);
      if (!newest) return finish();
      newest.rec.stop();
    });
  }

  /** Lets the mic go at once. Whatever the browser still sends goes nowhere. */
  abort(): void {
    this.listening = false;
    this.settling = null;
    clearTimeout(this.opening);
    this.closeMic();
    for (const { rec } of this.sessions) {
      rec.onstart = rec.onaudiostart = rec.onresult = rec.onerror = rec.onaudioend = rec.onend = null;
      rec.abort();
    }
  }

  private closeMic() {
    this.mic?.close();
    this.mic = null;
  }
}

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
/** Some browsers start each piece with a space, some don't. */
const join = (...parts: string[]) => tidy(parts.join(" "));

/**
 * The pieces as one text. Someone who pauses before a number, "Exhibit ... two", has it in the next piece,
 * where the browser hears "to". So the word before it goes in front of each of its guesses.
 */
function inOrder(pieces: Piece[]): string {
  let text = "";
  for (const { guesses } of pieces) {
    const from = /\bexhibit(?: number)?$/i.exec(text)?.index ?? text.length;
    text = join(text.slice(0, from), withExhibitNumbers(guesses.map((guess) => join(text.slice(from), guess))));
  }
  return text;
}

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
