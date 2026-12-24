/**
 * Shot J's end: a slow look down the hearing pack's PDF. It shows the pages' left column, from the
 * timeline on: the right one names other services. Needs poppler (pdftotext, pdftoppm) and ffmpeg.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { TAGS, type Window } from "./camera.ts";
import { NAMES, PACE } from "./script.ts";

const run = promisify(execFile);

/** The left column on the page, from inside its margin to the middle of the gutter, in points. */
const COLUMN = { x: 24, width: 299 };
/** The gap between two pages. */
const GAP = 12;
const POINTS_PER_SECOND = 110;

/** The left column's words, in reading order, with the top and bottom of each. */
async function words(pdf: string, page: number) {
  const { stdout } = await run("pdftotext", ["-bbox", "-f", `${page}`, "-l", `${page}`, pdf, "-"]);
  const found = [...stdout.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">(.*?)<\/word>/g)];
  return found.map(([, x, top, bottom, text]) => ({ x: Number(x), top: Number(top), bottom: Number(bottom), text: text! })).filter((w) => w.x < COLUMN.x + COLUMN.width);
}

/** The top of the first place these words stand, or undefined. */
function topOf(list: Awaited<ReturnType<typeof words>>, pattern: RegExp): number | undefined {
  const at = list.map((w) => w.text).join(" ").search(pattern);
  if (at < 0) return undefined;
  let letters = 0;
  return list.find((w) => (letters += w.text.length + 1) > at)?.top;
}

/** Films the PDF into `file`, and gives back the clip's length in seconds. */
export async function filmPdf(pdf: string, { width, height, scale }: Window, file: string): Promise<number> {
  const [film, tall] = [width * scale, height * scale];
  const perPoint = film / COLUMN.width;
  const px = (points: number) => 2 * Math.round((points * perPoint) / 2);
  const first = await words(pdf, 1);
  const second = await words(pdf, 2);
  const name = topOf(second, NAMES);
  if (topOf(first, NAMES) !== undefined) throw new Error("A name is in the left column of the PDF's first page");
  const footer = topOf(second, /Pro\sSe is a practice tool/) ?? Infinity;
  const last = Math.max(...second.filter((w) => w.top < Math.min(name ?? Infinity, footer)).map((w) => w.bottom));
  // The first page from its timeline to its end, then the second to its last line before a name
  const parts = [
    { page: 1, from: topOf(first, /Your timeline/)! - 18, to: 792 },
    { page: 2, from: 0, to: name === undefined ? last + 40 : Math.min(last + 40, name - 30) },
  ];
  const strips = await Promise.all(
    parts.map(async ({ page, from, to }) => {
      const strip = file.replace(/\.mp4$/, `-${page}`);
      const place = ["-x", px(COLUMN.x), "-y", px(from), "-W", film, "-H", px(to - from)].map(String);
      await run("pdftoppm", ["-png", "-singlefile", "-f", `${page}`, "-l", `${page}`, "-r", `${72 * perPoint}`, ...place, pdf, strip]);
      return { file: `${strip}.png`, height: px(to - from) };
    }),
  );
  const length = strips.reduce((sum, s) => sum + s.height, px(GAP));
  const way = Math.max(0, length - tall);
  const moving = Math.max(1, way / perPoint / POINTS_PER_SECOND);
  const seconds = moving + (2 * PACE.still) / 1000;
  const k = `clip((t-${PACE.still / 1000})/${moving.toFixed(3)},0,1)`;
  const y = `${way}*if(lt(${k},0.5),2*pow(${k},2),1-pow(2-2*${k},2)/2)`;
  await run("ffmpeg", [
    ...["-y", "-loglevel", "error"],
    ...strips.flatMap((s) => ["-loop", "1", "-framerate", "60", "-t", seconds.toFixed(3), "-i", s.file]),
    ...["-filter_complex", `[0]pad=iw:ih+${px(GAP)}:0:0:color=0x9a9a96[a];[a][1]vstack,pad=iw:max(ih\\,${tall}):0:0:color=0x9a9a96,crop=${film}:${tall}:0:'${y}',scale=out_color_matrix=bt709:out_range=tv,format=yuv420p`],
    ...["-c:v", "libx264", "-preset", "slow", "-crf", "16", ...TAGS, "-movflags", "+faststart", file],
  ]);
  return seconds;
}
