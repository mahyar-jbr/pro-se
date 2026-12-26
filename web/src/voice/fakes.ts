/** Fake speech engines for tests. jsdom has neither speech recognition nor speech synthesis. */
import type { openMic } from "./pauses";
import type { RecognitionCtor, RecognitionLike, SynthLike } from "./voice";

type Result = ArrayLike<{ transcript: string }> & { isFinal: boolean };

/** A stand-in for SpeechRecognition that tests drive by hand. */
export class FakeRecognition implements RecognitionLike {
  static instances: FakeRecognition[] = [];
  static availability: "available" | "downloadable" | "downloading" | "unavailable" = "downloadable";
  static installs = 0;
  /** Off for a browser that isn't ready at the tap, like Firefox: the test then says when it listens, with `sound("audiostart")`. */
  static ready = true;
  static available = async () => FakeRecognition.availability;
  static install = async () => {
    FakeRecognition.installs++;
    FakeRecognition.availability = "available";
    return true;
  };

  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  processLocally?: boolean;
  onresult: RecognitionLike["onresult"] = null;
  onerror: RecognitionLike["onerror"] = null;
  onend: RecognitionLike["onend"] = null;
  onstart: RecognitionLike["onstart"] = null;
  onaudiostart: RecognitionLike["onaudiostart"] = null;
  onaudioend: RecognitionLike["onaudioend"] = null;
  onsoundstart: RecognitionLike["onsoundstart"] = null;
  onspeechstart: RecognitionLike["onspeechstart"] = null;
  onspeechend: RecognitionLike["onspeechend"] = null;
  onsoundend: RecognitionLike["onsoundend"] = null;
  started = false;
  /** The page's own mic, when it was lent one. */
  track?: MediaStreamTrack;
  private results: Result[] = [];

  constructor() {
    FakeRecognition.instances.push(this);
  }
  start(track?: MediaStreamTrack) {
    this.started = true;
    this.track = track;
    if (FakeRecognition.ready) this.onaudiostart?.();
  }
  stop() {
    queueMicrotask(() => this.onend?.());
  }
  abort() {
    this.onend = null;
  }

  /**
   * The browser heard more: a newly settled piece (it follows the earlier ones, like a real browser's
   * results), then words it's still guessing. `others` are its other guesses for the settled piece.
   */
  hear(settled: string | null, guessing = "", others: string[] = []) {
    if (settled) this.results = [...this.results, Object.assign([settled, ...others].map((transcript) => ({ transcript })), { isFinal: true })];
    const list = [...this.results];
    if (guessing) list.push(Object.assign([{ transcript: guessing }], { isFinal: false }));
    this.onresult?.({ resultIndex: 0, results: list });
  }
  /** The browser ended the session by itself (a pause, or Safari's time limit). */
  endByItself() {
    this.onend?.();
  }
  fail(error: string) {
    this.onerror?.({ error });
  }
  /** The browser's sound events: the mic opened or closed, speech began, or it stopped. */
  sound(event: "audiostart" | "audioend" | "speechstart" | "speechend") {
    if (event === "audiostart") this.onaudiostart?.();
    else if (event === "audioend") this.onaudioend?.();
    else if (event === "speechstart") this.onspeechstart?.();
    else this.onspeechend?.();
  }

  static reset() {
    FakeRecognition.instances = [];
    FakeRecognition.availability = "downloadable";
    FakeRecognition.installs = 0;
    FakeRecognition.ready = true;
  }
  static get latest() {
    return FakeRecognition.instances.at(-1)!;
  }
}

type FakeUtterance = {
  text: string;
  voice: SpeechSynthesisVoice | null;
  pitch: number;
  rate: number;
  volume: number;
  lang: string;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};

/** A speech engine that finishes each line by itself, or holds it until `finish()` when `manual` is on. */
export function fakeSynth(voices: Partial<SpeechSynthesisVoice>[] = [], manual = false) {
  const spoken: FakeUtterance[] = [];
  let current: FakeUtterance | null = null;
  const synth: SynthLike = {
    speak(u) {
      const utterance = u as unknown as FakeUtterance;
      spoken.push(utterance);
      if (!utterance.text) return; // the silent unlock
      current = utterance;
      if (!manual) setTimeout(() => finish(), 0);
    },
    cancel() {
      finish();
    },
    getVoices: () => voices as SpeechSynthesisVoice[],
  };
  function finish() {
    const u = current;
    current = null;
    u?.onend?.();
  }
  const makeUtterance = (text: string) =>
    ({ text, voice: null, pitch: 1, rate: 1, volume: 1, lang: "", onend: null, onerror: null }) as unknown as SpeechSynthesisUtterance;
  return { synth, makeUtterance, spoken, finish, isSpeaking: () => current !== null };
}

export const fakeRecognitionCtor = FakeRecognition as unknown as RecognitionCtor;

/** The page's own mic. The test says how long the speaker has been quiet, or that the mic gives nothing. */
export function fakeMic() {
  const mic = { track: { readyState: "live" } as MediaStreamTrack, opened: 0, closed: 0, quiet: (_ms: number | null): void => {} };
  const open: typeof openMic = async (onQuiet) => {
    mic.opened++;
    mic.quiet = onQuiet;
    return { track: mic.track, close: () => mic.closed++ };
  };
  return Object.assign(mic, { open });
}
