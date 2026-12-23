// Tests for dates a file shows without a year (SB-147).
import { describe, expect, it } from "vitest";
import { todayInToronto, withYears, type ShownDate } from "../src/years.ts";

// The day this was written, and the days when judges and most new users upload.
const DEC = "2026-12-23";
const JAN = "2027-01-06";

/** "Mon 09-14", "09-14" or "09-14 2026", as the reader reports it. */
const shown = (text: string): ShownDate => {
  const [, weekday, date, year] = /^(?:([A-Z][a-z]+) )?(\S+)(?: (\S+))?$/.exec(text)!;
  return { date, year: year ?? null, weekday: weekday ?? null };
};
const one = (text: string, today: string) => withYears(null, [shown(text)], today).others[0];
const letter = (own: string, inside: string, today = own) => withYears({ date: own.slice(5), year: own.slice(0, 4) }, [shown(inside)], today).others[0];

describe("dates that show no year", () => {
  it.each([
    ["Mon 09-14", DEC, "2026-09-14"],
    ["Mon 09-14", JAN, "2026-09-14"],
    ["Fri 12-18", DEC, "2026-12-18"],
    ["Fri 12-18", JAN, "2026-12-18"],
    ["Thu 12-18", JAN, "2025-12-18"],
    ["Monday 09-14", DEC, "2026-09-14"],
  ])("%s, read on %s, is %s: the weekday says which year", (text, today, date) => {
    expect(one(text, today)).toBe(date);
  });

  it("can be a hearing that's still to come, when the weekday fits", () => {
    expect(one("Wed 01-20", DEC)).toBe("2027-01-20");
    expect(one("Wed 01-20", JAN)).toBe("2027-01-20");
    expect(one("Tue 11-16", DEC)).toBe("2027-11-16");
  });

  it("is never more than a year ahead: Sunday, March 5 is 2023, not 2028", () => {
    expect(one("Sun 03-05", DEC)).toBe("2023-03-05");
    expect(one("Sun 03-05", "2027-03-04")).toBe("2023-03-05");
    expect(one("Sun 03-05", "2027-03-06")).toBe("2028-03-05");
  });

  it("is the latest one that isn't in the future, with nothing else to go by", () => {
    expect(one("12-18", DEC)).toBe("2026-12-18");
    expect(one("12-18", JAN)).toBe("2026-12-18");
    expect(one("01-03", JAN)).toBe("2027-01-03");
    expect(one("01-06", JAN)).toBe("2027-01-06");
    expect(one("01-07", JAN)).toBe("2026-01-07");
  });

  it("goes with the date on the letter it's in", () => {
    expect(letter("2027-01-05", "12-18")).toBe("2026-12-18");
    expect(letter("2027-01-05", "01-03")).toBe("2027-01-03");
    expect(letter("2026-12-18", "01-20")).toBe("2027-01-20");
    // A September letter about the winter before, not the one after.
    expect(letter("2026-09-09", "02-03")).toBe("2026-02-03");
    expect(letter("2026-09-09", "03-05")).toBe("2026-03-05");
    // An old letter keeps its own time, whatever today is.
    expect(letter("2024-02-10", "11-30", DEC)).toBe("2023-11-30");
    // Up to 120 days after the letter, and no more.
    expect(letter("2026-09-09", "01-07")).toBe("2027-01-07");
    expect(letter("2026-09-09", "01-08")).toBe("2026-01-08");
  });

  it("goes with the latest known date in the file when the file has none of its own", () => {
    const thread = (...texts: string[]) => withYears(null, texts.map(shown), DEC).others;
    expect(thread("Tue 06-09", "06-30", "Thu 07-02")).toEqual(["2026-06-09", "2026-06-30", "2026-07-02"]);
    expect(thread("Mon 12-21", "01-20")).toEqual(["2026-12-21", "2027-01-20"]);
    expect(thread("03-01 2021", "09-24 2026", "09-19")).toEqual(["2021-03-01", "2026-09-24", "2026-09-19"]);
  });

  it("puts a year on the file's own date too", () => {
    expect(withYears(shown("Mon 12-21"), [shown("01-20")], DEC)).toEqual({ own: "2026-12-21", others: ["2027-01-20"] });
    expect(withYears(shown("12-28"), [], JAN)).toEqual({ own: "2026-12-28", others: [] });
    expect(withYears(shown("12-28"), [shown("12-30 2025")], JAN).own).toBe("2025-12-28");
  });

  it("knows February 29 comes only in some years", () => {
    expect(one("Thu 02-29", DEC)).toBe("2024-02-29");
    expect(one("02-29", DEC)).toBe("2024-02-29");
    expect(one("02-29", JAN)).toBe("2024-02-29");
    expect(one("Tue 02-29", "2027-06-01")).toBe("2028-02-29");
    expect(letter("2026-03-10", "02-29")).toBe("2024-02-29");
    expect(one("02-29 2026", DEC)).toBeUndefined();
    expect(one("02-29 2024", DEC)).toBe("2024-02-29");
  });
});

describe("dates that show their year", () => {
  it("keep it, even one in the future or one the weekday doesn't fit", () => {
    for (const today of [DEC, JAN]) {
      expect(one("09-14 2026", today)).toBe("2026-09-14");
      expect(one("08-31 2029", today)).toBe("2029-08-31");
      expect(one("Fri 09-14 2026", today)).toBe("2026-09-14");
      expect(letter("2026-09-09", "03-05 2019", today)).toBe("2019-03-05");
    }
  });

  it("can write it as a number, in two digits, or inside the date", () => {
    const year = (date: string, y?: string | number | null) => withYears(null, [{ date, ...(y === undefined ? {} : { year: y }) }], DEC).others[0];
    expect(year("09-14", 2025)).toBe("2025-09-14");
    expect(year("09-14", "25")).toBe("2025-09-14");
    expect(year("09-14", "'25")).toBe("2025-09-14");
    expect(year("2025-09-14")).toBe("2025-09-14");
    // The model says the file shows no year, so the one it wrote anyway is made up.
    expect(year("2024-09-14", null)).toBe("2026-09-14");
    for (const none of ["0000", 0, "", "null"]) expect(year("09-14", none)).toBe("2026-09-14");
  });
});

describe("what isn't a date", () => {
  it("comes back undefined, in its place", () => {
    const words = ["Yesterday 5:40 PM", "Monday", "", null, undefined, "13-01", "02-30", "00-10", "2026-09"];
    const others = [{ date: "09-14", year: 2026 }, ...words.map((date) => ({ date, year: null, weekday: "Mon" })), { date: "09-15", year: 2026 }];
    expect(withYears(undefined, others, DEC)).toEqual({ others: ["2026-09-14", ...words.map(() => undefined), "2026-09-15"] });
  });
});

describe("today in Toronto", () => {
  it("is still December 31 there when it's already January 1 in London", () => {
    expect(todayInToronto(new Date("2027-01-01T04:59:00Z"))).toBe("2026-12-31");
    expect(todayInToronto(new Date("2027-01-01T05:00:00Z"))).toBe("2027-01-01");
    expect(todayInToronto(new Date("2027-07-01T03:59:00Z"))).toBe("2027-06-30");
  });
});
