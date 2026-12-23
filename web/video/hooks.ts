/**
 * What goes into the page before the app starts. Nothing on screen changes, and nothing is made up:
 *
 * - The browser's own speech recognition listens to Sam's sound files instead of a microphone, and so
 *   does the app itself, which opens the microphone in a long answer.
 * - Every line the app or Sam says is kept, with the moment it started, because the browser is muted.
 * - The device's own voice stays silent and is reported: it would play past the mute, and a take
 *   that falls back to it can't be used.
 * - Names that can't be in the video are watched for, so a clip can end before one shows.
 *
 * Times are the clock's, in milliseconds, the same clock as the camera's.
 */
import type { BrowserContext, Page } from "@playwright/test";

export type PageEvent =
  /** A line that started playing: its sound is 16-bit mono, in base64. */
  | { kind: "line"; id: number; who: "app" | "sam"; at: number; text: string; rate: number; sound: string }
  /** A line that was stopped before its end. */
  | { kind: "stopped"; id: number; at: number }
  /** The names in the picture from now on. */
  | { kind: "names"; at: number; names: string[] }
  | { kind: "problem"; at: number; what: string };

type PageTools = {
  __tell: (event: PageEvent) => Promise<void>;
  /** Plays one of Sam's lines into the open microphone. Settles when the line is over. */
  __say: (sound: string, text: string) => Promise<void>;
};

/** Runs in the page, so it can use nothing from outside itself. */
function hooks(names: string) {
  const w = window as unknown as PageTools & Record<string, unknown>;
  const tell = (event: PageEvent) => void w.__tell(event);

  // The microphone: a sound source of our own, for the recognizer the app starts, and for the app
  type Recognizer = EventTarget & { start: (track?: MediaStreamTrack) => void };
  const Recognition = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as { prototype: Recognizer };
  let room: AudioContext | undefined;
  let mic: MediaStreamAudioDestinationNode | undefined;
  const openMic = () => (mic ??= (room ??= new AudioContext()).createMediaStreamDestination());
  navigator.mediaDevices.getUserMedia = async () => new MediaStream([openMic().stream.getAudioTracks()[0]!.clone()]);
  const listen = Recognition.prototype.start;
  Recognition.prototype.start = function (this: Recognizer, track) {
    this.addEventListener("error", (e) => {
      const { error } = e as Event & { error: string };
      if (error !== "no-speech" && error !== "aborted") tell({ kind: "problem", at: Date.now(), what: `The speech recognition stopped: ${error}` });
    });
    listen.call(this, track ?? openMic().stream.getAudioTracks()[0]);
  };

  let saying = "";
  w.__say = async (sound, text) => {
    const out = openMic();
    await room!.resume();
    const source = room!.createBufferSource();
    source.buffer = await room!.decodeAudioData(Uint8Array.from(atob(sound), (c) => c.charCodeAt(0)).buffer);
    source.connect(out);
    saying = text;
    source.start();
    await new Promise((over) => (source.onended = over));
  };

  // Every line that plays. The app also plays a moment of silence to open the sound: that's no line
  let lines = 0;
  const playing = new WeakMap<AudioScheduledSourceNode, { id: number; until: number }>();
  const play = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...when) {
    const { buffer } = this;
    if (buffer && buffer.duration > 0.05) {
      const id = ++lines;
      const at = Date.now();
      const who = this.context === room ? "sam" : "app";
      playing.set(this, { id, until: at + buffer.duration * 1000 });
      const sound = Int16Array.from(buffer.getChannelData(0), (s) => Math.max(-1, Math.min(1, s)) * 32767);
      const file = new FileReader();
      const read = new Promise<string>((done) => (file.onload = () => done(String(file.result).split(",")[1]!)));
      file.readAsDataURL(new Blob([sound]));
      // The record marks the line that's being read a moment after it starts
      const text = who === "sam" ? Promise.resolve(saying) : new Promise<string>((done) => setTimeout(() => done(document.querySelector(".sb-turn--speaking .sb-turn__text")?.textContent ?? ""), 200));
      void Promise.all([read, text]).then(([s, t]) => tell({ kind: "line", id, who, at, text: t, rate: buffer.sampleRate, sound: s }));
    }
    return play.apply(this, when);
  };
  const stop = AudioScheduledSourceNode.prototype.stop;
  AudioScheduledSourceNode.prototype.stop = function (this: AudioScheduledSourceNode, ...when) {
    const line = playing.get(this);
    if (line && Date.now() < line.until - 20) tell({ kind: "stopped", id: line.id, at: Date.now() });
    return stop.apply(this, when);
  };

  // The device's own voice: every call answers as if it had spoken, in silence
  const silent = {
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => [],
    speak: (line: SpeechSynthesisUtterance) => {
      if (line.text.trim()) tell({ kind: "problem", at: Date.now(), what: `The device's own voice read a line: ${line.text}` });
      setTimeout(() => line.onend?.({} as SpeechSynthesisEvent), 30);
    },
    cancel: () => {},
    pause: () => {},
    resume: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  Object.defineProperty(window, "speechSynthesis", { value: silent, configurable: true });

  // The names, looked for at every frame: where each one stands, and whether any of it can be seen
  const pattern = new RegExp(names, "g");
  let places: { name: string; range: Range }[] = [];
  let changed = true;
  let shown = "";
  const find = () => {
    places = [];
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      for (const match of (node.nodeValue ?? "").matchAll(pattern)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        places.push({ name: match[0], range });
      }
    }
  };
  const inPicture = (range: Range) => {
    const view = window.visualViewport!;
    const [left, top] = [view.offsetLeft, view.offsetTop];
    return [...range.getClientRects()].some((box) => {
      const seen = { left: Math.max(box.left, left), right: Math.min(box.right, left + view.width), top: Math.max(box.top, top), bottom: Math.min(box.bottom, top + view.height) };
      if (seen.right - seen.left < 1 || seen.bottom - seen.top < 1) return false;
      const over = document.elementFromPoint((seen.left + seen.right) / 2, (seen.top + seen.bottom) / 2);
      const own = range.startContainer.parentElement!;
      return over !== null && (own.contains(over) || over.contains(own)) && own.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    });
  };
  const look = () => {
    if (changed && document.body) {
      changed = false;
      find();
    }
    const seen = [...new Set(places.filter((p) => inPicture(p.range)).map((p) => p.name))];
    if (seen.join() !== shown) {
      shown = seen.join();
      tell({ kind: "names", at: Date.now(), names: seen });
    }
    requestAnimationFrame(look);
  };
  new MutationObserver(() => (changed = true)).observe(document, { childList: true, characterData: true, subtree: true });
  requestAnimationFrame(look);
}

/** Puts the hooks into every page of a browser context, and passes on what they report. */
export async function addHooks(context: BrowserContext, names: RegExp, onEvent: (event: PageEvent) => void): Promise<void> {
  await context.exposeFunction("__tell", onEvent);
  await context.addInitScript(hooks, names.source);
}

/** Says a line into the app's open microphone, and waits until it's over. */
export const say = (page: Page, sound: Buffer, text: string): Promise<void> =>
  page.evaluate(([s, t]) => (window as unknown as PageTools).__say(s!, t!), [sound.toString("base64"), text]);
