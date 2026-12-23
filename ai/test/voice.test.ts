// Spoken replies (SB-88): the voices, the shared key, the short memory and logs without text.
import { readdirSync, readFileSync } from "node:fs";
import type { SynthesizeSpeechCommand } from "@aws-sdk/client-polly";
import { describe, expect, it } from "vitest";
import { sharedLines } from "../scripts/shared-lines.ts";
import { createSpeech, MAX_SPOKEN_CHARS, SPEECH_CACHE_MS, SpeechCapReached, voiceKey, VOICES, type SpeechLog } from "../src/voice.ts";

const LINE = "Our records show we were first told about the problem on November 3, 2026.";

function polly(fail?: Error) {
  const calls: SynthesizeSpeechCommand["input"][] = [];
  return {
    calls,
    client: {
      async send(command: SynthesizeSpeechCommand) {
        calls.push(command.input);
        if (fail) throw fail;
        const bytes = new TextEncoder().encode(`mp3:${command.input.VoiceId}:${calls.length}`);
        return { AudioStream: { transformToByteArray: async () => bytes } as never, RequestCharacters: command.input.Text!.length };
      },
    },
  };
}

function setup(fail?: Error, maxEntries?: number, reserve?: (characters: number) => Promise<boolean>) {
  const fake = polly(fail);
  const logs: SpeechLog[] = [];
  let time = 1_000_000;
  const speak = createSpeech({ client: fake.client, log: (e) => logs.push(e), now: () => time, maxEntries, reserve });
  return { speak, logs, calls: fake.calls, tick: (ms: number) => { time += ms; } };
}

describe("voices", () => {
  it("are Mahyar's picks: generative Matthew for the adjudicator, generative Danielle for the representative", () => {
    expect(VOICES).toEqual({
      adjudicator: { voice: "Matthew", engine: "generative" },
      other_side: { voice: "Danielle", engine: "generative" },
    });
  });

  it("name a line by engine, voice and text, the same way the browser does", () => {
    const key = voiceKey("other_side", LINE);
    expect(key).toMatch(/^[0-9a-f]{24}$/);
    expect(voiceKey("other_side", LINE)).toBe(key);
    expect(voiceKey("adjudicator", LINE)).not.toBe(key);
    expect(voiceKey("other_side", LINE + " ")).not.toBe(key);
  });
});

describe("speech", () => {
  it("asks Polly for MP3 in the speaker's voice, plain text, never SSML", async () => {
    const { speak, calls } = setup();
    const audio = await speak("adjudicator", "What was the exact date?");
    expect(new TextDecoder().decode(audio)).toBe("mp3:Matthew:1");
    expect(calls).toEqual([{ Engine: "generative", VoiceId: "Matthew", OutputFormat: "mp3", SampleRate: "24000", TextType: "text", Text: "What was the exact date?" }]);
  });

  it("logs the voice, characters and time, never the text", async () => {
    const { speak, logs } = setup();
    await speak("other_side", LINE);
    expect(logs).toEqual([{ type: "tts_call", speaker: "other_side", voice: "Danielle", engine: "generative", characters: LINE.length, latencyMs: 0, cached: false, outcome: "ok" }]);
    expect(JSON.stringify(logs)).not.toContain("November");
  });

  it("serves a replay from memory within ten minutes, free, and asks Polly again after", async () => {
    const { speak, logs, calls, tick } = setup();
    const first = await speak("other_side", LINE);
    tick(SPEECH_CACHE_MS - 1);
    expect(await speak("other_side", LINE)).toBe(first);
    expect(calls).toHaveLength(1);
    expect(logs[1]).toMatchObject({ cached: true, characters: 0, outcome: "ok" });
    tick(1);
    await speak("other_side", LINE);
    expect(calls).toHaveLength(2);
    expect(logs[2]).toMatchObject({ cached: false, characters: LINE.length });
  });

  it("keeps at most the newest lines when memory is full", async () => {
    const { speak, calls } = setup(undefined, 2);
    await speak("adjudicator", "One.");
    await speak("adjudicator", "Two.");
    await speak("adjudicator", "Three.");
    await speak("adjudicator", "Three.");
    await speak("adjudicator", "Two.");
    expect(calls).toHaveLength(3);
    await speak("adjudicator", "One.");
    expect(calls).toHaveLength(4);
  });

  it("logs only the error's name and lets the caller fall back", async () => {
    const throttled = Object.assign(new Error("Rate exceeded for this text: secret"), { name: "ThrottlingException" });
    const { speak, logs } = setup(throttled);
    await expect(speak("adjudicator", LINE)).rejects.toThrow(throttled);
    expect(logs).toEqual([expect.objectContaining({ outcome: "error", errorName: "ThrottlingException", characters: 0 })]);
    expect(JSON.stringify(logs)).not.toContain("secret");
  });

  it("counts each new line against the day's cap before Polly, and never a replay from memory", async () => {
    const asked: number[] = [];
    const { speak, calls } = setup(undefined, undefined, async (characters) => { asked.push(characters); return true; });
    await speak("other_side", LINE);
    await speak("other_side", LINE);
    expect(asked).toEqual([LINE.length]);
    expect(calls).toHaveLength(1);
  });

  it("stops at the cap: no call to Polly and no tts_call line, so the browser's own voice reads", async () => {
    const { speak, calls, logs } = setup(undefined, undefined, async () => false);
    await expect(speak("adjudicator", LINE)).rejects.toThrow(SpeechCapReached);
    expect(calls).toHaveLength(0);
    expect(logs).toHaveLength(0);
  });

  it("refuses empty or overlong lines before calling Polly", async () => {
    const { speak, calls } = setup();
    await expect(speak("adjudicator", "  ")).rejects.toThrow(RangeError);
    await expect(speak("adjudicator", "x".repeat(MAX_SPOKEN_CHARS + 1))).rejects.toThrow(RangeError);
    expect(calls).toHaveLength(0);
  });
});

describe("the lines made ahead of time", () => {
  it("include both exhibit questions for Exhibits 1 to 10, in both case types", () => {
    const texts = sharedLines().map((l) => l.text);
    for (let n = 1; n <= 10; n++) {
      for (const who of ["tenant", "plaintiff"]) expect(texts).toContain(`I have a question for the ${who}. What is the date on Exhibit ${n}?`);
      expect(texts).toContain(`Who made Exhibit ${n}, and when?`);
    }
  });

  // A line without its file still speaks, but through POST /speech, so every round would use up the day's cap.
  it("have a sound file each, and there are no others", () => {
    const folder = new URL("../../web/public/voice/", import.meta.url);
    const keys = sharedLines().map(({ speaker, text }) => voiceKey(speaker, text)).sort();
    expect(JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8")).keys).toEqual(keys);
    expect(readdirSync(folder).filter((f) => f.endsWith(".mp3")).sort()).toEqual(keys.map((key) => `${key}.mp3`));
  });
});
