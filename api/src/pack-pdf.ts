import { PDFDocument, rgb, type PDFPage, type RGB } from "pdf-lib";
import { FOOTER_NOTE, PRODUCT_NAME, legalHelpFor } from "../../web/src/copy.ts";
import { HEARING_DAY_CHECKLIST, HEARING_DAY_TITLE } from "../checklist.ts";
import { SCORE_CAPTION, type CaseRes, type CaseType } from "../contract.ts";
import { packType } from "./pack-type.ts";

const width = 612;
const height = 792;
const margin = 48;
const columnGap = 24;
const contentWidth = width - margin * 2;
const leftWidth = (contentWidth - columnGap) * 1.15 / 2.15;
const rightWidth = contentWidth - columnGap - leftWidth;
const bodySize = 9.75;
const lineHeight = 13.5;
const footerTop = 748;
const sides = { left: { x: margin, w: leftWidth }, right: { x: margin + leftWidth + columnGap, w: rightWidth } };
/** A last page that stops above this is nearly empty: less than a quarter of it is used. */
const nearlyEmpty = 255;
const colours = {
  ink: hex("16171b"), soft: hex("4f5158"), cover: hex("16171b"), onCover: hex("f4f3ef"),
  coverSoft: hex("a3a5ac"), ruleStrong: hex("85877f"), rule: hex("e5e5e1"), white: rgb(1, 1, 1),
};
// The on-screen pack's own date formats (web/src/lib/dates.ts): "January 20, 2027" on the cover, "Nov 3, 2026" in lists
const longDate = new Intl.DateTimeFormat("en-CA", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const listDate = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
const torontoDay = new Intl.DateTimeFormat("en-CA", {
  year: "numeric", month: "2-digit", day: "2-digit", timeZone: "America/Toronto",
});
const dateValue = (date: string) => new Date(`${date}T12:00:00Z`);
const dateLabel = (date: string) => listDate.format(dateValue(date)).replace(".", "");
const preparedDay = (now: Date) => new Date(`${torontoDay.format(now)}T12:00:00Z`);

function hex(value: string) {
  const n = Number.parseInt(value, 16);
  return rgb((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function rule(page: PDFPage, x: number, y: number, w: number, color = colours.rule) {
  page.drawLine({ start: { x, y: height - y }, end: { x: x + w, y: height - y }, thickness: 0.75, color });
}

function box(page: PDFPage, x: number, top: number, w: number, h: number, r: number,
  borderWidth: number, borderColor: RGB, color?: RGB) {
  page.drawSvgPath(`M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h}
    H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`, { x, y: height - top, borderColor, borderWidth, color });
}

type Face = "body" | "strong" | "brand" | "serif";
type Cell = { text: string; face?: Face; sticker?: boolean };
/** Where a column has got to: its page, from 0, and how far down it. */
type Spot = { page: number; y: number };

type Side = keyof typeof sides;
/** Every way to share Your exhibits, Your rounds and Free legal help between the columns, the design's own first. */
const places: [exhibits: Side, rounds: Side, help: Side][] = [
  ["left", "left", "right"], ["left", "right", "right"], ["right", "left", "right"], ["right", "right", "right"],
  ["left", "left", "left"], ["left", "right", "left"], ["right", "left", "left"], ["right", "right", "left"],
];

/** Draw the same approved pack for paper in every theme. No evidence content or URLs enter the file. */
export async function renderHearingPack(snapshot: CaseRes, now = new Date()): Promise<Uint8Array> {
  const { title, type, hearingDate, details, notes, rounds } = snapshot;
  const events = snapshot.timeline.filter((event) => event.approved).sort((a, b) => a.date.localeCompare(b.date));
  const exhibits = snapshot.exhibits.filter((exhibit) => exhibit.status !== "failed").sort((a, b) => a.number - b.number);
  const history = [...rounds].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const doc = await PDFDocument.create();
  doc.setTitle("Pro Se hearing pack");
  doc.setAuthor("Pro Se");
  doc.setCreationDate(preparedDay(now));
  doc.setModificationDate(preparedDay(now));
  const font = await packType(doc, [title, notes, ...Object.values(details),
    ...events.map((event) => event.what), ...exhibits.map((exhibit) => exhibit.title)].join("\n").normalize("NFC"));

  const first = doc.addPage([width, height]);
  const heading = `${PRODUCT_NAME} hearing pack`;
  const coverTitle = font.lines(title.replace(/\s+/gu, " "), 330, 25.5, "serif");
  const coverLines = coverTitle.slice(0, 5);
  const bandHeight = Math.max(114, 30 + 17 + coverLines.length * 30 + 19.5);
  first.drawRectangle({ x: 0, y: height - bandHeight, width, height: bandHeight, color: colours.cover });
  font.draw(first, heading, margin, 30, 11.25, colours.onCover, "brand");
  coverLines.forEach((line, i) => font.draw(first, line, margin, 48 + i * 30, 25.5, colours.onCover, "serif"));
  const coverRight = 392;
  font.draw(first, `Prepared ${longDate.format(preparedDay(now))}.`, coverRight, 30, bodySize, colours.coverSoft);
  font.draw(first, `${PRODUCT_NAME} is a practice tool.`, coverRight, 43.5, bodySize, colours.coverSoft);
  if (hearingDate) {
    box(first, coverRight, 64, 105, 30, 3, 0.75, colours.coverSoft);
    font.draw(first, shortDate.format(dateValue(hearingDate)), coverRight + 10, 71, 14, colours.onCover, "strong");
  }

  // The cover's facts as the on-screen pack gives them: only what's saved, in the order and words of
  // this kind of case, then the print design's practice count
  const day = hearingDate ? longDate.format(dateValue(hearingDate)) : undefined;
  const saved: Record<CaseType, [string, string | undefined][]> = {
    LTB_T6: [
      ["Hearing", day],
      ["Application", "LTB Form T6, repairs"],
      ["Tenant", details.tenantName],
      ["Landlord", details.landlordName],
      ["Address", details.unitAddress],
      ["File number", details.fileNumber],
    ],
    SMALL_CLAIMS: [
      ["Trial", day],
      ["Court", "Small Claims Court"],
      ["Plaintiff", details.plaintiffName],
      ["Defendant", details.defendantName],
      ["Claim number", details.fileNumber],
    ],
  };
  const facts = [...saved[type], ["Practice so far", `${rounds.length} ${rounds.length === 1 ? "round" : "rounds"}`]]
    .filter((fact): fact is [string, string] => Boolean(fact[1]));

  function pageAt(index: number) {
    while (doc.getPageCount() <= index) {
      const page = doc.addPage([width, height]);
      page.drawRectangle({ x: 0, y: height - 49, width, height: 49, color: colours.cover });
      font.draw(page, heading, margin, 17, 11.25, colours.onCover, "brand");
    }
    return doc.getPage(index);
  }

  let start = bandHeight + 18;
  let startPage = 0;
  function reserveIntro(h: number) {
    if (start + h <= footerTop - 13) return;
    startPage++;
    start = 70;
  }
  for (const line of coverTitle.slice(coverLines.length)) {
    reserveIntro(30);
    font.draw(pageAt(startPage), line, margin, start, 25.5, colours.ink, "serif");
    start += 30;
  }

  const factsW = (contentWidth - 36) / 3;
  for (let i = 0; i < facts.length; i += 3) {
    const row = facts.slice(i, i + 3).map(([label, value]) => ({
      label, lines: font.lines(value.replace(/\s+/gu, " "), factsW, 10.5, "strong"),
    }));
    const h = 15 * (Math.max(...row.map((fact) => fact.lines.length)) + 1) + 8;
    reserveIntro(h);
    row.forEach(({ label, lines }, col) => {
      const x = margin + col * (factsW + 18);
      const page = pageAt(startPage);
      font.draw(page, label, x, start, 10.5, colours.soft);
      lines.forEach((line, j) => font.draw(page, line, x, start + 15 * (j + 1), 10.5, colours.ink, "strong"));
    });
    start += h;
  }
  start += 11;

  /**
   * A column from a place on, laid out first and drawn after: each of its `drawings` puts one piece on
   * its page. With `whole`, a list that a page can hold moves to the next one instead of being cut.
   */
  function column(side: Side, from: Spot = { page: startPage, y: start }, whole = false) {
    const { x, w } = sides[side];
    let { page, y } = from;
    const drawings: (() => void)[] = [];
    /** Draws `what` later, on the page the column is on now. */
    const later = <A extends unknown[]>(what: (on: PDFPage, ...args: A) => void) => (...args: A) => {
      const on = page;
      drawings.push(() => what(pageAt(on), ...args));
    };
    const text = later(font.draw);
    const line = later(rule);
    const frame = later(box);
    const tick = later((on, left: number, top: number) => on.drawRectangle({
      x: left, y: height - top - 9, width: 9, height: 9, borderColor: colours.ink, borderWidth: 1.125,
    }));
    function advance() {
      page++;
      y = 70;
    }
    function reserve(h: number) {
      if (y + h > footerTop - 13) advance();
    }
    function reserveList(all: number, firstPart: number) {
      reserve(whole && 70 + all <= footerTop - 13 ? all : firstPart);
    }
    function section(name: string) {
      reserve(40);
      text(name, x, y, 13.5, colours.ink, "serif");
      y += 23;
    }
    function paragraph(words: string, face: Face = "body", inset = 0) {
      for (const part of font.lines(words, w - inset, bodySize, face)) {
        reserve(lineHeight);
        text(part, x + inset, y, bodySize, colours.ink, face);
        y += lineHeight;
      }
    }
    /** A list under its heading. Returns where the heading is. */
    function table(name: string, columns: { label: string; width: number }[], rows: Cell[][], empty: string,
      caption?: string): Spot {
      function header() {
        section(name);
        if (caption) {
          paragraph(caption);
          y += 5;
        }
        let offset = x;
        for (const col of columns) {
          text(col.label, offset, y, bodySize, colours.soft, "strong");
          offset += col.width;
        }
        y += 17;
        line(x, y, w, colours.ruleStrong);
      }
      const headerHeight = 40 + (caption ? lineHeight * font.lines(caption, w, bodySize).length + 5 : 0);
      const laid = rows.map((row) => {
        const lines = row.map((cell, i) => cell.sticker ? [cell.text] :
          font.lines(cell.text, columns[i].width - 6, bodySize, cell.face));
        return { row, lines, count: Math.max(...lines.map((cell) => cell.length)) };
      });
      /** The room a row asks for: all its lines, so a page end never cuts it, unless no page could hold them. */
      function room(count: number) {
        const h = 12 + count * lineHeight;
        return 70 + headerHeight + h <= footerTop - 13 ? h : 12 + lineHeight;
      }
      const firstPart = headerHeight + room(laid[0]?.count ?? 1);
      reserveList(laid.reduce((sum, { count }, i) => i ? sum + 12 + count * lineHeight : sum, firstPart), firstPart);
      const top = { page, y };
      header();
      if (!rows.length) {
        y += 6;
        paragraph(empty);
      }
      for (const { row, lines, count } of laid) {
        let at = 0;
        while (at < count) {
          if (y + room(count - at) > footerTop - 13) {
            advance();
            header();
          }
          const take = Math.min(count - at, Math.floor((footerTop - 13 - y - 12) / lineHeight));
          let offset = x;
          row.forEach((cell, i) => {
            if (cell.sticker) {
              if (at === 0) {
                const stickerSize = Math.min(8.25, 8.25 * (columns[i].width - 10) / font.width(cell.text, 8.25, "strong"));
                const labelW = font.width(cell.text, stickerSize, "strong") + 9;
                frame(offset + 0.6, y + 3, labelW, 17, 2.25, 1.125, colours.ink, colours.white);
                frame(offset + 2.8, y + 5.2, labelW - 4.4, 12.6, 1.4, 0.5625, colours.ink);
                text(cell.text, offset + 5.1, y + 6, stickerSize, colours.ink, "strong");
              }
            } else lines[i].slice(at, at + take).forEach((part, j) =>
              text(part, offset, y + 5 + j * lineHeight, bodySize, colours.ink, cell.face));
            offset += columns[i].width;
          });
          y += 12 + take * lineHeight;
          line(x, y, w);
          at += take;
        }
      }
      y += 15;
      return top;
    }

    function checklist() {
      section(HEARING_DAY_TITLE);
      for (const item of HEARING_DAY_CHECKLIST) {
        reserve(16);
        tick(x + 0.6, y + 2);
        paragraph(item, "body", 16);
        y += 4;
      }
      y += 11;
    }

    function notesBox() {
      section("Your notes");
      const lines = font.lines(notes || "No notes yet.", w - 18, bodySize);
      let at = 0;
      while (at < lines.length) {
        reserve(18 + lineHeight);
        const count = Math.min(lines.length - at, Math.floor((footerTop - 13 - y - 18) / lineHeight));
        const h = count * lineHeight + 18;
        frame(x, y, w, h, 4.5, 0.75, colours.ruleStrong);
        lines.slice(at, at + count).forEach((part, j) =>
          text(part, x + 9, y + 8 + j * lineHeight, bodySize, colours.ink));
        y += h;
        at += count;
        if (at < lines.length) {
          advance();
          section("Your notes");
        }
      }
      y += 15;
    }

    function help() {
      const label = "Free legal help";
      const links = legalHelpFor(type).map(({ name, by, url }) => {
        const service = `${name} (${by})`;
        const count = font.lines(service, w, bodySize, "strong").length + font.lines(url, w, bodySize).length;
        return { service, url, h: lineHeight * count };
      });
      reserveList(links.reduce((sum, { h }) => sum + h + 5, 23), 58);
      section(label);
      for (const { service, url, h } of links) {
        if (y + h > footerTop - 13) {
          advance();
          section(label);
        }
        paragraph(service, "strong");
        paragraph(url);
        y += 5;
      }
      y += 10;
    }

    // The on-screen pack's columns, empty lines and exhibit tabs ("Exhibit 2"), with room for the tab at full size
    function timeline() {
      table("Your timeline", [{ label: "Date", width: 73 }, { label: "What happened", width: w - 131 },
        { label: "Exhibit", width: 58 }], events.map((event) => [
        { text: dateLabel(event.date), face: "strong" }, { text: event.what },
        event.exhibitNumber === undefined ? { text: "–" } : { text: `Exhibit ${event.exhibitNumber}`, sticker: true },
      ]), "No checked events yet.");
    }

    function exhibitList() {
      return table("Your exhibits", [{ label: "Exhibit", width: 58 }, { label: "What it is", width: w - 131 },
        { label: "Dated", width: 73 }], exhibits.map((exhibit) => [
        { text: `Exhibit ${exhibit.number}`, sticker: true }, { text: exhibit.title },
        { text: exhibit.date ? dateLabel(exhibit.date) : "", face: "strong" },
      ]), "No exhibits yet.");
    }

    // Between rounds' list in its own words: each round's date as the timeline writes it, and its
    // Clarity score with the caption word for word under the heading. No rounds, no section.
    function practice() {
      if (!history.length) return undefined;
      const scored = history.some((round) => round.clarity !== undefined);
      return table("Your rounds", [{ label: "Date", width: 73 }, { label: "Round", width: w - 73 }],
        history.map((round, i) => [
          { text: dateLabel(torontoDay.format(new Date(round.startedAt))), face: "strong" },
          { text: round.clarity === undefined ? `Round ${i + 1}` : `Round ${i + 1}: Clarity ${round.clarity} out of 100` },
        ]), "", scored ? SCORE_CAPTION : undefined);
    }
    return { timeline, exhibitList, practice, checklist, notesBox, help, drawings, end: (): Spot => ({ page, y }) };
  }

  const left = column("left");
  left.timeline();
  const right = column("right");
  if (type === "LTB_T6") right.checklist();
  right.notesBox();

  // Your exhibits, Your rounds and Free legal help go where there's room. The shortest pack wins, then one
  // whose last page isn't nearly empty or blank on its left, then Your exhibits ahead of Your rounds, because
  // that's what people look for on the day, then lists in one piece, then the design's places.
  let best: { score: number; columns: { drawings: (() => void)[] }[] } | undefined;
  for (const whole of [true, false]) {
    for (const [exhibitsOn, roundsOn, helpOn] of places) {
      const under = { left: column("left", left.end(), whole), right: column("right", right.end(), whole) };
      if (helpOn === "right") under.right.help();
      const listed = under[exhibitsOn].exhibitList();
      const practised = under[roundsOn].practice() ?? listed;
      if (helpOn === "left") under.left.help();
      const [l, r] = [under.left.end(), under.right.end()];
      const last = Math.max(l.page, r.page);
      const foot = Math.max(l.page === last ? l.y : 0, r.page === last ? r.y : 0);
      const sparse = last > 0 && (l.page < last || foot < nearlyEmpty);
      const ahead = listed.page < practised.page ||
        (listed.page === practised.page && (exhibitsOn === "left" || listed.y <= practised.y));
      const score = last * 4 + (sparse ? 2 : 0) + (ahead ? 0 : 1);
      if (best && best.score <= score) continue;
      best = { score, columns: [left, under.left, right, under.right] };
    }
  }
  for (const { drawings } of best!.columns) for (const draw of drawings) draw();

  doc.getPages().forEach((page, i) => {
    rule(page, margin, footerTop, contentWidth);
    font.draw(page, FOOTER_NOTE, margin, footerTop + 9, 9, colours.soft);
    const label = `Page ${i + 1} of ${doc.getPageCount()}`;
    font.draw(page, label, width - margin - font.width(label, 9), footerTop + 9, 9, colours.soft);
  });
  return doc.save();
}
