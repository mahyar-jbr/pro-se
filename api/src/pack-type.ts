import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
// Fontkit uses the generator runtime when shaping Indic text.
import "regenerator-runtime/runtime.js";
import fontkit, { type Font } from "@pdf-lib/fontkit";
import bidiFactory from "bidi-js";
import {
  PDFHexString, beginText, endText,
  popGraphicsState, pushGraphicsState, setCharacterSpacing,
  setFillingColor, setFontAndSize, setTextMatrix, showText,
  type PDFDocument, type PDFFont, type PDFPage, type RGB,
} from "pdf-lib";

type Face = "body" | "strong" | "brand" | "serif";
type Run = { text: string; font: PDFFont };
const bidi = bidiFactory();
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const faceBytes = new Map<string, Buffer>();
const complexFaces = new Set(["notosansarabic", "notosanshebrew", "notosansdevanagari"]);
const features = { tnum: true };
const fallback = [
  ["notosansarabic", /\p{Script=Arabic}/u],
  ["notosanshebrew", /\p{Script=Hebrew}/u], ["notosansdevanagari", /\p{Script=Devanagari}/u],
  ["notosanskr", /\p{Script=Hangul}/u], ["notosanssc", /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ["notosans", /[^\x00-\x7f]/u],
] as const;

async function embed(doc: PDFDocument, name: string) {
  let bytes = faceBytes.get(name);
  if (!bytes) {
    bytes = gunzipSync(readFileSync(new URL(`./pack-fonts/${name}.ttf.gz`, import.meta.url)));
    faceBytes.set(name, bytes);
  }
  // Full embedding avoids incomplete glyph outlines in Fontkit's subsets for
  // these fonts. Only load their faces when the document needs their scripts.
  const complex = complexFaces.has(name);
  const full = complex || name === "notosanssc" || name === "notosanskr";
  const font = await doc.embedFont(bytes, { subset: !full, features });
  const codePoints = new Set(font.getCharacterSet());
  return { font, shaper: complex ? fontkit.create(bytes) : undefined, supports: (text: string) => [...text].every((char) =>
    codePoints.has(char.codePointAt(0)!) || /[\u200c\u200d\ufe0e\ufe0f]/u.test(char)) };
}

export async function packType(doc: PDFDocument, content: string) {
  doc.registerFontkit(fontkit);
  const [body, strong, brand, serif] = await Promise.all(["body", "strong", "brand", "serif"].map((name) => embed(doc, name)));
  const faces = { body, strong, brand, serif };
  const fallbacks = await Promise.all(fallback.filter(([, script]) => script.test(content)).map(([name]) => embed(doc, name)));

  const shapers = new Map(fallbacks.flatMap(({ font, shaper }) => shaper ? [[font, shaper] as const] : []));
  // Wrapping shapes the same short prefixes repeatedly, especially in text
  // without spaces. Keep a bounded cache within this document only.
  const measured = new Map<string, number>();

  function runs(text: string, face: Face): Run[] {
    if (/^[\x20-\x7e]*$/.test(text)) return text ? [{ text, font: faces[face].font }] : [];
    const result: Run[] = [];
    for (const { segment } of graphemes.segment(text)) {
      const base = faces[face];
      const choice = base.supports(segment) ? base : fallbacks.find((font) => font.supports(segment));
      // Keep an unambiguous representation of a character outside the bundled coverage.
      // In particular, never substitute an empty box for a case fact.
      const value = choice ? segment : [...segment].map((char) =>
        base.supports(char) ? char : `[U+${char.codePointAt(0)!.toString(16).toUpperCase()}]`).join("");
      const font = (choice ?? base).font;
      const last = result.at(-1);
      if (last?.font === font) last.text += value;
      else result.push({ text: value, font });
    }
    return result;
  }

  function runWidth(run: Run, size: number) {
    const shaper = shapers.get(run.font);
    return shaper ? shaper.layout(run.text, features).advanceWidth * size / shaper.unitsPerEm
      : run.font.widthOfTextAtSize(run.text, size);
  }

  function width(text: string, size: number, face: Face = "body"): number {
    const key = text.length <= 96 ? `${face}/${size}/${text}` : undefined;
    const previous = key === undefined ? undefined : measured.get(key);
    if (previous !== undefined) return previous;
    const result = runs(text, face).reduce((total, run) => total + runWidth(run, size), 0);
    if (key !== undefined && measured.size < 4096) measured.set(key, result);
    return result;
  }

  function lines(text: string, max: number, size: number, face: Face = "body"): string[] {
    return text.normalize("NFC").replace(/\r\n?/g, "\n").replace(/[\t\f\v]/g, " ").split("\n").flatMap((paragraph) => {
      const words = paragraph.trim().split(/ +/u);
      const result: string[] = [];
      let line = "";
      for (const word of words) {
        const combined = line ? `${line} ${word}` : word;
        if (width(combined, size, face) <= max) {
          line = combined;
          continue;
        }
        if (line) {
          result.push(line);
          if (width(word, size, face) <= max) {
            line = word;
            continue;
          }
        }
        // A web address breaks after a slash or a hyphen, so people can type it from paper.
        const address = /^https?:\/\//i.test(word);
        line = "";
        for (const { segment } of graphemes.segment(word)) {
          while (line && width(line + segment, size, face) > max) {
            const cut = (address && Math.max(line.lastIndexOf("/"), line.lastIndexOf("-")) + 1) || line.length;
            result.push(line.slice(0, cut));
            line = line.slice(cut);
          }
          line += segment;
        }
      }
      return [...result, line];
    });
  }

  function draw(page: PDFPage, text: string, x: number, top: number, size: number, color: RGB, face: Face = "body") {
    const logical = runs(text, face);
    const levels = bidi.getEmbeddingLevels(text);
    const groups = levels.levels.some((level) => level & 1)
      ? visualRuns(text, levels, face)
      : logical;
    if (face === "brand") page.pushOperators(pushGraphicsState(), setCharacterSpacing(-0.02 * size));
    for (const run of groups) {
      const y = page.getHeight() - top - size;
      const shaper = shapers.get(run.font);
      if (shaper) x += drawShaped(page, run, shaper, x, y, size, color);
      else {
        page.drawText(run.text, { x, y, size, color, font: run.font });
        x += runWidth(run, size);
      }
    }
    if (face === "brand") page.pushOperators(popGraphicsState());
  }

  function visualRuns(text: string, levels: ReturnType<typeof bidi.getEmbeddingLevels>, face: Face) {
    const visual = bidi.getReorderedIndices(text, levels);
    const result: Run[] = [];
    for (let start = 0; start < visual.length;) {
      const first = visual[start];
      const step = (levels.levels[first] & 1) ? -1 : 1;
      let end = start + 1;
      while (end < visual.length && visual[end] - visual[end - 1] === step &&
        levels.levels[visual[end]] === levels.levels[first]) end++;
      const last = visual[end - 1];
      // Pass RTL runs to the font shaper in logical order. It emits their shaped
      // glyphs right-to-left, while each run itself is placed in visual order.
      const grouped = runs(text.slice(Math.min(first, last), Math.max(first, last) + 1), face);
      result.push(...(step < 0 ? grouped.reverse() : grouped));
      start = end;
    }
    return result;
  }

  return { draw, lines, width };
}

/** Apply the shaper's mark offsets and advances. PDFPage.drawText only uses glyph widths. */
function drawShaped(page: PDFPage, run: Run, shaper: Font, x: number, y: number, size: number, color: RGB): number {
  const { positions, advanceWidth } = shaper.layout(run.text, features);
  const hex = run.font.encodeText(run.text).asString();
  const scale = size / shaper.unitsPerEm;
  const name = page.node.newFontDictionary(run.font.name, run.font.ref);
  let pen = x;
  page.pushOperators(pushGraphicsState(), beginText(), setFontAndSize(name, size), setFillingColor(color));
  positions.forEach(({ xAdvance, xOffset, yOffset }, i) => {
    page.pushOperators(setTextMatrix(1, 0, 0, 1, pen + xOffset * scale, y + yOffset * scale),
      showText(PDFHexString.of(hex.slice(i * 4, i * 4 + 4))));
    pen += xAdvance * scale;
  });
  page.pushOperators(endText(), popGraphicsState());
  return advanceWidth * scale;
}
