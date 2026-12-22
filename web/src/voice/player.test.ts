/** Tests for the natural voices' player, with a fake AudioContext and fake files. */
import { createHash } from "node:crypto";
import type { Mock } from "vitest";
import { configureApi } from "../api/client";
import { configurePlayer, naturalVoicesOn, playLine, playThroughSilentSwitch, prepareLine, unlockAudio, voiceKey, type Line } from "./player";

const VOICES = { adjudicator: { voice: "Matthew", engine: "generative" }, other_side: { voice: "Danielle", engine: "generative" } };
const line: Line = { roundId: "r-1", seq: 3, clientTurnId: "t-1", speaker: "adjudicator", text: "When did the problem start?" };
/** The key exactly as the API makes it (ai/src/voice.ts). */
const serverKey = (voice: string, text: string) => createHash("sha256").update(`generative|${voice}|${text}`, "utf8").digest("hex").slice(0, 24);

class FakeContext {
  state: AudioContextState = "suspended";
  currentTime = 0;
  sampleRate = 48000;
  destination = {};
  started = 0;
  decoded: ArrayBuffer[] = [];
  resume = vi.fn(async () => {
    this.state = "running";
  });
  suspend = vi.fn(async () => {
    this.state = "suspended";
  });
  createBuffer = () => ({});
  sources: { onended: null | (() => void); stop: Mock }[] = [];
  analysers: { disconnect: Mock }[] = [];
  createBufferSource = () => {
    const source = {
      buffer: null as unknown,
      onended: null as null | (() => void),
      connect: vi.fn(),
      start: () => {
        this.started++;
      },
      stop: vi.fn(),
    };
    this.sources.push(source);
    return source;
  };
  createAnalyser = () => {
    const analyser = { fftSize: 0, connect: vi.fn(), disconnect: vi.fn() };
    this.analysers.push(analyser);
    return analyser;
  };
  decodeAudioData = async (bytes: ArrayBuffer) => {
    this.decoded.push(bytes);
    return { duration: 1 } as unknown as AudioBuffer;
  };
}

let ctx: FakeContext;
let files: string[];
let speech: unknown[];

function setup(opts: { enabled?: boolean; manifest?: object | null; speechStatus?: number; hangs?: boolean } = {}) {
  ctx = new FakeContext();
  files = [];
  speech = [];
  configurePlayer({
    enabled: opts.enabled ?? true,
    makeContext: () => ctx as unknown as AudioContext,
    fetch: async (input) => {
      files.push(input);
      if (input === "/voice/manifest.json") return opts.manifest ? Response.json(opts.manifest) : new Response("", { status: 404 });
      if (opts.hangs) return new Promise(() => {});
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    },
  });
  configureApi({
    baseUrl: "/api",
    getAuthToken: async () => null,
    fetch: async (input, init) => {
      speech.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      const status = opts.speechStatus ?? 200;
      return status === 200 ? new Response(new Uint8Array([9, 9]), { status }) : Response.json({ error: { code: "server_error", message: "x" } }, { status });
    },
  });
}

it("names a line exactly as the API does", async () => {
  expect(await voiceKey(VOICES.adjudicator, line.text)).toBe(serverKey("Matthew", line.text));
  expect(await voiceKey(VOICES.other_side, "We sent someone as soon as we heard.")).toBe(serverKey("Danielle", "We sent someone as soon as we heard."));
});

it("plays a line that's the same for everyone from its static file", async () => {
  setup({ manifest: { voices: VOICES, keys: [serverKey("Matthew", line.text)] } });
  expect(await prepareLine(line, new AbortController().signal)).not.toBeNull();
  expect(files).toEqual(["/voice/manifest.json", `/voice/${serverKey("Matthew", line.text)}.mp3`]);
  expect(speech).toEqual([]);
});

it("asks the API for any other line, by its number and never its text", async () => {
  setup({ manifest: { voices: VOICES, keys: [] } });
  expect(await prepareLine(line, new AbortController().signal)).not.toBeNull();
  expect(speech).toEqual([{ url: "/api/speech", body: { roundId: "r-1", seq: 3, clientTurnId: "t-1" } }]);
  expect(JSON.stringify(speech)).not.toContain("problem");
});

it("asks the API when there's no list of static lines yet", async () => {
  setup({ manifest: null });
  expect(await prepareLine(line, new AbortController().signal)).not.toBeNull();
  expect(speech).toHaveLength(1);
});

it("gives nothing when the voice isn't available, so the device's voice reads the line", async () => {
  setup({ manifest: null, speechStatus: 503 });
  expect(await prepareLine(line, new AbortController().signal)).toBeNull();
});

it("does nothing at all where it's switched off", async () => {
  setup({ enabled: false, manifest: { voices: VOICES, keys: [] } });
  expect(naturalVoicesOn()).toBe(false);
  unlockAudio();
  expect(await prepareLine(line, new AbortController().signal)).toBeNull();
  expect(files).toEqual([]);
  expect(speech).toEqual([]);
  expect(ctx.resume).not.toHaveBeenCalled();
});

it("opens the sound in the tap, then plays through an analyser and can be stopped", async () => {
  setup({ manifest: null });
  unlockAudio();
  await Promise.resolve();
  expect(ctx.state).toBe("running");
  const buffer = await prepareLine(line, new AbortController().signal);
  const playing = await playLine(buffer!);
  expect(playing).not.toBeNull();
  expect(ctx.started).toBe(2); // the tap's moment of silence, then the line
  let ended = false;
  void playing!.ended.then(() => (ended = true));
  playing!.stop();
  await Promise.resolve();
  expect(ended).toBe(true);
});

it("doesn't play while the sound is still locked", async () => {
  setup({ manifest: null });
  const buffer = await prepareLine(line, new AbortController().signal);
  ctx.resume = vi.fn(() => new Promise<void>(() => {})); // a browser that never says yes outside a tap
  vi.useFakeTimers();
  const playing = playLine(buffer!);
  await vi.advanceTimersByTimeAsync(400);
  expect(await playing).toBeNull();
  vi.useRealTimers();
});

it("doesn't wait for a line's file that never comes", async () => {
  setup({ manifest: { voices: VOICES, keys: [serverKey("Matthew", line.text)] }, hangs: true });
  vi.useFakeTimers();
  const prepared = prepareLine(line, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(11_000);
  expect(await prepared).toBeNull();
  vi.useRealTimers();
});

describe("a line whose sound gets stuck", () => {
  beforeEach(async () => {
    setup();
    ctx.state = "running";
    unlockAudio();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  /** The sound is heard for this long, and its clock goes with it. */
  async function plays(seconds: number) {
    for (let i = 0; i < seconds * 10; i++) {
      ctx.currentTime += 0.1;
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  /** The clock stands still for this long: a call, or a speaker that's gone. */
  const stands = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);
  const play = (duration: number) => playLine({ duration } as AudioBuffer);
  /** Starts a line, and keeps what its end says. */
  async function start(duration: number) {
    const playing = (await play(duration))!;
    const line = { source: ctx.sources.at(-1)!, analyser: ctx.analysers.at(-1)!, end: "none yet" as boolean | "none yet" };
    void playing.ended.then((heard) => (line.end = heard));
    return line;
  }

  it("gives up one that never starts, as not heard, and doesn't try the next until the sound moves again", async () => {
    const line = await start(10);
    await stands(3.5);
    expect(line.end).toBe("none yet");
    await stands(1);
    expect(line.end).toBe(false);
    expect(await play(10)).toBeNull();
    await plays(1);
    expect(await play(10)).not.toBeNull();
  });

  it("gives up one that stops part-way, and nothing of it is heard if the sound comes back", async () => {
    const line = await start(10);
    await plays(2);
    await stands(3.5);
    expect(line.end).toBe("none yet");
    expect(line.analyser.disconnect).not.toHaveBeenCalled();
    await stands(1);
    expect(line.end).toBe(true);
    expect(line.analyser.disconnect).toHaveBeenCalled();
    expect(line.source.stop).toHaveBeenCalled();
  });

  it("takes one that stops as it starts for one that wasn't heard", async () => {
    const line = await start(10);
    await plays(0.2);
    await stands(4.5);
    expect(line.end).toBe(false);
  });

  it("never cuts a long line, or one that only stops for a moment", async () => {
    const line = await start(40);
    await plays(10);
    await stands(3); // a headset changing over from the mic
    await plays(10);
    await stands(3);
    await plays(20);
    expect(line.end).toBe("none yet");
    line.source.onended!();
    await stands(0);
    expect(line.end).toBe(true);
    expect(vi.getTimerCount()).toBe(0); // nothing goes on watching it
  });

  it("is done with one that's past its end, though the browser never said so", async () => {
    const line = await start(3);
    await plays(6);
    expect(line.end).toBe("none yet");
    await plays(2);
    expect(line.end).toBe(true);
  });

  it("asks for the sound back after a call", async () => {
    ctx.state = "interrupted";
    expect(await play(3)).not.toBeNull();
    expect(ctx.state).toBe("running");
  });
});

describe("playing through an iPhone's silent switch", () => {
  afterEach(() => {
    delete (navigator as { audioSession?: unknown }).audioSession;
  });

  it("asks to play like a media app, and the undo gives the browser its own choice back", () => {
    const session = { type: "auto" };
    Object.defineProperty(navigator, "audioSession", { value: session, configurable: true });
    const undo = playThroughSilentSwitch();
    expect(session.type).toBe("playback");
    undo();
    expect(session.type).toBe("auto");
  });

  it("does nothing where the browser has no such setting", () => {
    expect("audioSession" in navigator).toBe(false);
    const undo = playThroughSilentSwitch();
    expect(() => undo()).not.toThrow();
  });
});
