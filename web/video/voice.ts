/**
 * Sam's voice. A line someone recorded is used as it is. Until there is one, the Mac's own computer
 * voice stands in, for tests only.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Finds one of Sam's lines by its file's name. */
export type Voice = (file: string, words: string) => { sound: Buffer; recorded: boolean };

const ENDINGS = ["wav", "m4a", "mp3"];

export function voicesIn(folder: string): Voice {
  const standIns = join(folder, "stand-in");
  mkdirSync(standIns, { recursive: true });
  return (file, words) => {
    const recording = ENDINGS.map((ending) => join(folder, `${file}.${ending}`)).find(existsSync);
    if (recording) return { sound: readFileSync(recording), recorded: true };
    const wav = join(standIns, `${file}.wav`);
    execFileSync("say", ["-v", "Samantha", "--file-format=WAVE", "--data-format=LEI16@48000", "-o", wav, words]);
    return { sound: readFileSync(wav), recorded: false };
  };
}
