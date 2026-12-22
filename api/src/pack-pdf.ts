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
    const existing = doc.getPages()[index];
    if (existing) return existing;
    const page = doc.addPage([width, height]);
    page.drawRectangle({ x: 0, y: height - 49, width, height: 49, color: colours.cover });
    font.draw(page, heading, margin, 17, 11.25, colours.onCover, "brand");
    return page;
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

  function column(x: number, w: number) {
    let pageIndex = startPage;
    let page = pageAt(pageIndex);
    let y = start;
    function advance() {
      page = pageAt(++pageIndex);
      y = 70;
    }
    function reserve(h: number) {
      if (y + h > footerTop - 13) advance();
    }
    function section(name: string) {
      reserve(40);
      font.draw(page, name, x, y, 13.5, colours.ink, "serif");
      y += 23;
    }
    function paragraph(text: string, face: Face = "body", inset = 0) {
      for (const line of font.lines(text, w - inset, bodySize, face)) {
        reserve(lineHeight);
        font.draw(page, line, x + inset, y, bodySize, colours.ink, face);
        y += lineHeight;
      }
    }
    function table(name: string, columns: { label: string; width: number }[], rows: Cell[][], empty: string,
      caption?: string) {
      function header() {
        section(name);
        if (caption) {
          paragraph(caption);
          y += 5;
        }
        let offset = x;
        for (const col of columns) {
          font.draw(page, col.label, offset, y, bodySize, colours.soft, "strong");
          offset += col.width;
        }
        y += 17;
        rule(page, x, y, w, colours.ruleStrong);
      }
      reserve(66 + (caption ? lineHeight * font.lines(caption, w, bodySize).length + 5 : 0));
      header();
      if (!rows.length) {
        y += 6;
        paragraph(empty);
      }
      for (const row of rows) {
        const lines = row.map((cell, i) => cell.sticker ? [cell.text] :
          font.lines(cell.text, columns[i].width - 6, bodySize, cell.face));
        const count = Math.max(...lines.map((cell) => cell.length));
        let at = 0;
        while (at < count) {
          if (y + lineHeight + 12 > footerTop - 13) {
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
                box(page, offset + 0.6, y + 3, labelW, 17, 2.25, 1.125, colours.ink, colours.white);
                box(page, offset + 2.8, y + 5.2, labelW - 4.4, 12.6, 1.4, 0.5625, colours.ink);
                font.draw(page, cell.text, offset + 5.1, y + 6, stickerSize, colours.ink, "strong");
              }
            } else lines[i].slice(at, at + take).forEach((line, j) =>
              font.draw(page, line, offset, y + 5 + j * lineHeight, bodySize, colours.ink, cell.face));
            offset += columns[i].width;
          });
          y += 12 + take * lineHeight;
          rule(page, x, y, w);
          at += take;
        }
      }
      y += 15;
    }

    function checklist() {
      section(HEARING_DAY_TITLE);
      for (const item of HEARING_DAY_CHECKLIST) {
        reserve(16);
        page.drawRectangle({ x: x + 0.6, y: height - y - 11, width: 9, height: 9, borderColor: colours.ink, borderWidth: 1.125 });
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
        box(page, x, y, w, h, 4.5, 0.75, colours.ruleStrong);
        lines.slice(at, at + count).forEach((line, j) => font.draw(page, line, x + 9, y + 8 + j * lineHeight, bodySize, colours.ink));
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
      reserve(58);
      section(label);
      for (const item of legalHelpFor(type)) {
        const name = `${item.name} (${item.by})`;
        const linkHeight = lineHeight * (font.lines(name, w, bodySize, "strong").length + font.lines(item.url, w, bodySize).length);
        if (y + linkHeight > footerTop - 13) {
          advance();
          section(label);
        }
        paragraph(name, "strong");
        paragraph(item.url);
        y += 5;
      }
    }

    // Between rounds' list in its own words: each round's date as the timeline writes it, and its
    // Clarity score with the caption word for word under the heading. No rounds, no section.
    function practice() {
      if (!history.length) return;
      const scored = history.some((round) => round.clarity !== undefined);
      table("Your rounds", [{ label: "Date", width: 95 }, { label: "Round", width: w - 95 }],
        history.map((round, i) => [
          { text: dateLabel(torontoDay.format(new Date(round.startedAt))), face: "strong" },
          { text: round.clarity === undefined ? `Round ${i + 1}` : `Round ${i + 1}: Clarity ${round.clarity} out of 100` },
        ]), "", scored ? SCORE_CAPTION : undefined);
    }
    return { table, checklist, notesBox, help, practice };
  }

  const left = column(margin, leftWidth);
  const right = column(margin + leftWidth + columnGap, rightWidth);
  // The on-screen pack's columns, empty lines and exhibit tabs ("Exhibit 2"), with room for the tab at full size
  left.table("Your timeline", [{ label: "Date", width: 73 }, { label: "What happened", width: leftWidth - 131 },
    { label: "Exhibit", width: 58 }], events.map((event) => [
    { text: dateLabel(event.date), face: "strong" }, { text: event.what },
    event.exhibitNumber === undefined ? { text: "–" } : { text: `Exhibit ${event.exhibitNumber}`, sticker: true },
  ]), "No checked events yet.");
  left.table("Your exhibits", [{ label: "Exhibit", width: 58 }, { label: "What it is", width: leftWidth - 131 },
    { label: "Dated", width: 73 }], exhibits.map((exhibit) => [
    { text: `Exhibit ${exhibit.number}`, sticker: true }, { text: exhibit.title },
    { text: exhibit.date ? dateLabel(exhibit.date) : "", face: "strong" },
  ]), "No exhibits yet.");
  left.practice();
  if (type === "LTB_T6") right.checklist();
  right.notesBox();
  right.help();

  doc.getPages().forEach((page, i) => {
    rule(page, margin, footerTop, contentWidth);
    font.draw(page, FOOTER_NOTE, margin, footerTop + 9, 9, colours.soft);
    const label = `Page ${i + 1} of ${doc.getPageCount()}`;
    font.draw(page, label, width - margin - font.width(label, 9), footerTop + 9, 9, colours.soft);
  });
  return doc.save();
}
