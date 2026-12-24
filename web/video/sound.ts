/**
 * The film's sound: every line the app and Sam said, put back at the moment it started. The browser
 * plays nothing out loud, so this is the only place the voices are put together.
 */
import { writeFileSync } from "node:fs";

/** One line that was heard, at the clock's time in milliseconds. */
export type Line = {
  who: "app" | "sam";
  text: string;
  start: number;
  end: number;
  rate: number;
  samples: Int16Array;
};

/** The lines heard between two moments, as one sound: 16-bit mono. */
export function mix(lines: Line[], from: number, to: number): { rate: number; samples: Int16Array } {
  const rate = lines[0]?.rate ?? 48_000;
  const samples = new Int16Array(Math.round(((to - from) / 1000) * rate));
  for (const line of lines) {
    if (line.rate !== rate) throw new Error(`Two sounds at different rates: ${line.rate} and ${rate}`);
    const first = Math.round(((line.start - from) / 1000) * rate);
    const length = Math.min(line.samples.length, Math.round(((line.end - line.start) / 1000) * rate));
    for (let i = Math.max(0, -first); i < length && first + i < samples.length; i++) {
      samples[first + i] = Math.max(-32768, Math.min(32767, samples[first + i]! + line.samples[i]!));
    }
  }
  return { rate, samples };
}

export function saveWav(file: string, { rate, samples }: { rate: number; samples: Int16Array }): void {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + samples.byteLength, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); // plain samples
  head.writeUInt16LE(1, 22); // one channel
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(samples.byteLength, 40);
  writeFileSync(file, Buffer.concat([head, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)]));
}

const stamp = (ms: number) => new Date(Math.max(0, ms)).toISOString().slice(11, 23).replace(".", ",");

/** Captions for every line heard between two moments, a sentence at a time, as an .srt file. */
export function captions(lines: Line[], from: number, to: number): string {
  const spoken = lines.filter((line) => line.end > from && line.start < to).sort((a, b) => a.start - b.start);
  const each = spoken.flatMap((line) => {
    const sentences = line.text.trim().split(/(?<=[.?!])\s+/);
    const perLetter = (line.end - line.start) / Math.max(1, sentences.join("").length);
    let at = line.start;
    return sentences.map((text) => ({ text, start: at, end: (at += text.length * perLetter) }));
  });
  return each.map((c, i) => `${i + 1}\n${stamp(c.start - from)} --> ${stamp(Math.min(c.end, to) - from)}\n${c.text}\n`).join("\n");
}
