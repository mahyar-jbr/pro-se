/**
 * Films a page in its full pixels, at a steady 60 frames a second, and cuts clips from the film.
 * The pictures are the browser's own frames, so there's no window around them, no cursor and nothing
 * of the Mac's. Needs ffmpeg.
 */
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import type { Page } from "@playwright/test";

const run = promisify(execFile);
const FPS = 60;
/** A frame can reach us this long after it was on screen, so the film is written this far behind. */
const LATE_MS = 500;

/** The browser's frames are JPEGs in full-range colours; films are in BT.709's video range. */
const COLOURS = "scale=in_range=pc:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709,format=yuv420p";
export const TAGS = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"];

/** The window's size in the page's own pixels, and how many times that size it's filmed. */
export type Window = { width: number; height: number; scale: number; phone: boolean };

export type Film = {
  /** The clock's time at the film's first frame, in milliseconds. */
  from: () => number;
  /** Shows the whole page again: once a second tab has been open, the browser shows only the top of the first. */
  fit: () => Promise<void>;
  stop: () => Promise<void>;
};

/** Starts filming a page. The first frame is what's on screen now. */
export async function film(page: Page, { width, height, scale, phone }: Window, file: string): Promise<Film> {
  const cdp = await page.context().newCDPSession(page);
  const ffmpeg = spawn(
    "ffmpeg",
    ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", `${FPS}`, "-i", "-", "-vf", COLOURS, "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", ...TAGS, file],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  const ended = once(ffmpeg, "close");
  let from = 0;
  let written = 0;
  let picture: Buffer | undefined;
  // The browser sends a frame only when the picture changes, so the last one fills the time until the next
  const fillUntil = (time: number) => {
    for (; picture && from + (written * 1000) / FPS < time; written++) ffmpeg.stdin.write(picture);
  };
  const first = new Promise<void>((started) => {
    cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
      // Any other size isn't the whole page, and would come out stretched
      if (metadata.deviceWidth !== width || metadata.deviceHeight !== height) return;
      const at = (metadata.timestamp ?? Date.now() / 1000) * 1000;
      from ||= at;
      fillUntil(at);
      picture = Buffer.from(data, "base64");
      started();
    });
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 95, maxWidth: 4000, maxHeight: 4000, everyNthFrame: 1 });
  await first;
  const still = setInterval(() => fillUntil(Date.now() - LATE_MS), 100);
  return {
    from: () => from,
    fit: async () => {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: phone, screenWidth: width, screenHeight: height });
    },
    stop: async () => {
      const end = Date.now();
      await cdp.send("Page.stopScreencast").catch(() => {});
      clearInterval(still);
      fillUntil(end);
      ffmpeg.stdin.end();
      const [code] = (await ended) as [number | null];
      if (code !== 0) throw new Error(`ffmpeg stopped with ${code} while filming`);
      await cdp.detach().catch(() => {});
    },
  };
}

/** Cuts a clip from a film, by seconds from its start, with the sound that goes with it. */
export async function cut(from: string, start: number, end: number, sound: string | null, to: string): Promise<void> {
  await run("ffmpeg", [
    ...["-y", "-loglevel", "error", "-ss", start.toFixed(3), "-to", end.toFixed(3), "-i", from],
    ...(sound ? ["-i", sound, "-map", "0:v", "-map", "1:a", "-c:a", "aac", "-b:a", "256k"] : []),
    ...["-c:v", "libx264", "-preset", "slow", "-crf", "16", ...TAGS, "-movflags", "+faststart", to],
  ]);
}
