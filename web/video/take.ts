/**
 * One take: a browser of its own, the film of its page, and a note of everything that was heard,
 * tapped and named on the way. When the take is over, its clips are cut from the film.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { cut, film, type Film, type Window } from "./camera.ts";
import { addHooks, say, type PageEvent } from "./hooks.ts";
import { NAMES, PACE } from "./script.ts";
import { captions, mix, saveWav, type Line } from "./sound.ts";

export const SIZES = {
  laptop: { width: 1280, height: 720, scale: 1.5, phone: false }, // films at 1920x1080
  phone: { width: 390, height: 844, scale: 3, phone: true }, // films at 1170x2532
} satisfies Record<string, Window>;
export type Size = keyof typeof SIZES;

type Clip = { name: string; from: number; to: number };
/** The clips a take gave. */
export type Clips = { name: string; seconds: number }[];

export class Take {
  readonly size: Size;
  readonly folder: string;
  page!: Page;
  context!: BrowserContext;
  /** What a person has to look at before using the clips. */
  readonly notes: string[] = [];
  readonly lines: Line[] = [];
  private readonly heard = new Map<number, Line>();
  private readonly names: { at: number; names: string[] }[] = [];
  private readonly taps: { at: number; x: number; y: number }[] = [];
  private readonly clips: Clip[] = [];
  /** Clips that aren't cut from the film: a file in its own tab, and the pack's PDF. */
  readonly others: Clips = [];
  private browser!: Browser;
  private camera?: Film;
  /** The clock's time at the film's first frame. */
  private zero = 0;

  constructor(size: Size, folder: string) {
    this.size = size;
    this.folder = folder;
  }

  /** Opens a browser with nothing in it: no profile, no extensions, no cookies. */
  async open(site: string, saved: Record<string, string>) {
    const { width, height, scale, phone } = SIZES[this.size];
    mkdirSync(this.folder, { recursive: true });
    // No sound device at all: it's silent, and a computer whose speakers are asleep can't stop the take.
    // The microphone is made up too: the app may open it, and hooks.ts puts Sam's sound there.
    const sound = ["--mute-audio", "--disable-audio-output", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];
    this.browser = await chromium.launch({ channel: "chromium", args: [...sound, `--force-device-scale-factor=${scale}`] });
    this.context = await this.browser.newContext({
      baseURL: site,
      viewport: { width, height },
      deviceScaleFactor: scale,
      isMobile: phone,
      hasTouch: phone,
      locale: "en-CA",
      timezoneId: "America/Toronto",
      permissions: ["microphone"],
    });
    await addHooks(this.context, NAMES, (event) => this.note(event));
    await this.context.addInitScript((items) => Object.entries(items).forEach(([key, value]) => localStorage.setItem(key, value)), saved);
    this.page = await this.context.newPage();
    this.page.setDefaultTimeout(60_000);
    this.page.on("pageerror", (e) => this.notes.push(`The page had an error: ${e.message}`));
  }

  private note(event: PageEvent) {
    if (event.kind === "names") this.names.push(event);
    else if (event.kind === "problem") this.notes.push(event.what);
    else if (event.kind === "stopped") {
      const line = this.heard.get(event.id);
      if (line) line.end = event.at;
    } else {
      const bytes = Buffer.from(event.sound, "base64");
      const samples = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      const line = { who: event.who, text: event.text, start: event.at, end: event.at + (samples.length / event.rate) * 1000, rate: event.rate, samples };
      this.heard.set(event.id, line);
      this.lines.push(line);
    }
  }

  // ---- What a person does ---------------------------------------------------

  /** A click on a laptop, a tap on a phone. What's out of sight is scrolled to first. */
  async press(target: Locator) {
    await target.waitFor();
    await this.bring(target);
    const box = (await target.boundingBox())!;
    this.taps.push({ at: Date.now(), x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await (SIZES[this.size].phone ? target.tap() : target.click());
  }

  /** Scrolls the page, slowly, until something is in the middle of the window, unless all of it is in sight already. */
  async bring(target: Locator) {
    const { height } = SIZES[this.size];
    const box = await target.boundingBox();
    if (!box || (box.y >= 0 && box.y + box.height <= height)) return;
    await this.scroll(box.y + box.height / 2 - height / 2);
  }

  /** Scrolls the page down by some pixels (up when it's less than 0), at one steady pace with a soft start and end. */
  async scroll(by: number, pixelsPerSecond = 420) {
    await this.page.evaluate(
      ([wanted, speed]) =>
        new Promise<void>((done) => {
          const from = window.scrollY;
          const end = document.documentElement.scrollHeight - window.innerHeight;
          const distance = Math.max(-from, Math.min(end - from, wanted!));
          const ms = Math.max(500, (Math.abs(distance) / speed!) * 1000);
          const begun = performance.now();
          const step = (now: number) => {
            const k = Math.max(0, Math.min(1, (now - begun) / ms));
            window.scrollTo({ top: from + distance * (k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2), behavior: "instant" });
            if (k < 1) requestAnimationFrame(step);
            else done();
          };
          requestAnimationFrame(step);
        }),
      [by, pixelsPerSecond],
    );
  }

  async scrollToTop(pixelsPerSecond?: number) {
    await this.scroll(-Infinity, pixelsPerSecond);
  }

  /**
   * Zooms the browser in, as a pinch does, until the window holds only `width` of the page, from `left`
   * along its top edge. Gives back what zooms it out again.
   */
  async zoom(left: number, width: number): Promise<() => Promise<void>> {
    const cdp = await this.context.newCDPSession(this.page);
    const times = SIZES[this.size].width / width;
    // The one point that stays where it is, in the pixels the page has at that moment
    const pinch = (x: number, scaleFactor: number) => cdp.send("Input.synthesizePinchGesture", { x, y: 0, scaleFactor, relativeSpeed: 1600, gestureSourceType: "mouse" });
    await pinch((left * times) / (times - 1), times);
    return async () => {
      await pinch(left / (times - 1), 1 / times);
      await cdp.detach();
    };
  }

  /** Sam says a line into the app's microphone. */
  async speak(sound: Buffer, text: string) {
    await say(this.page, sound, text);
  }

  // ---- The film -------------------------------------------------------------

  async roll() {
    this.camera = await film(this.page, SIZES[this.size], join(this.folder, "take.mp4"));
    this.zero = this.camera.from();
  }

  /** Stops the film. Its clips are cut by wrap(). */
  async stop() {
    const camera = this.camera;
    this.camera = undefined;
    await camera?.stop();
  }

  /** Films one shot, with stillness at both ends. */
  async shot(name: string, action: () => Promise<void>) {
    const from = Date.now();
    await wait(PACE.still);
    await action();
    await wait(PACE.still);
    this.mark(name, from, Date.now());
  }

  /** A clip from one moment of the take to another. */
  mark(name: string, from: number, to: number) {
    this.clips.push({ name, from, to });
  }

  /** A short film of a file that opened in a new tab. Then the tab closes, and the app is in front again. */
  async aside(name: string, tab: Page, ms: number) {
    const own = join(this.folder, `${name}.film.mp4`);
    await tab.waitForLoadState();
    const camera = await film(tab, SIZES[this.size], own);
    await wait(ms);
    await camera.stop();
    await tab.close();
    await this.page.bringToFront();
    await this.camera?.fit();
    await cut(own, 0, ms / 1000, null, join(this.folder, `${name}.mp4`));
    this.others.push({ name, seconds: ms / 1000 });
  }

  /** Stops the film and cuts the clips. Gives back each clip's name and length. */
  async wrap(): Promise<Clips> {
    await this.stop();
    const { zero } = this;
    if (!zero) return this.others;
    const done: Clips = [...this.others];
    for (const clip of this.clips) {
      const to = this.beforeNames(clip);
      if (to - clip.from < 1000) continue;
      const file = join(this.folder, clip.name);
      const lines = this.lines.filter((line) => line.end > clip.from && line.start < to);
      if (lines.length) {
        for (const who of ["app", "sam"] as const) saveWav(`${file}.${who}.wav`, mix(lines.filter((line) => line.who === who), clip.from, to));
        saveWav(`${file}.wav`, mix(lines, clip.from, to));
        writeFileSync(`${file}.srt`, captions(lines, clip.from, to));
      }
      await cut(join(this.folder, "take.mp4"), (clip.from - zero) / 1000, (to - zero) / 1000, lines.length ? `${file}.wav` : null, `${file}.mp4`);
      done.push({ name: clip.name, seconds: (to - clip.from) / 1000 });
    }
    // For the edit: where each tap landed, and when everything was said, in seconds from the start of take.mp4
    const at = (time: number) => Number(((time - zero) / 1000).toFixed(3));
    writeFileSync(
      join(this.folder, "take.json"),
      JSON.stringify(
        {
          clips: this.clips.map((c) => ({ name: c.name, from: at(c.from), to: at(c.to) })),
          taps: this.taps.map((t) => ({ ...t, at: at(t.at) })),
          lines: this.lines.map((l) => ({ who: l.who, from: at(l.start), to: at(l.end), text: l.text })),
          names: this.names.map((n) => ({ ...n, at: at(n.at) })),
        },
        null,
        2,
      ),
    );
    return done.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Where a clip has to end so that no name in NAMES is in it. */
  private beforeNames({ name, from, to }: Clip): number {
    const atStart = this.names.filter((n) => n.at <= from).at(-1);
    const first = atStart?.names.length ? atStart : this.names.find((n) => n.at > from && n.at < to && n.names.length);
    if (!first) return to;
    const end = Math.max(from, first.at - 100);
    this.notes.push(
      end - from < 1000
        ? `${name} isn't there: ${first.names.join(", ")} is in the picture from its start.`
        : `${name} stops at ${((end - from) / 1000).toFixed(1)} of ${((to - from) / 1000).toFixed(1)} seconds, because ${first.names.join(", ")} comes into the picture.`,
    );
    return end;
  }

  async close() {
    await this.stop().catch(() => {});
    await this.browser?.close();
  }
}
