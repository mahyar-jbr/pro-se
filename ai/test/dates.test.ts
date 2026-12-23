// Tests for what counts as a date in someone's own words (api/dates.ts). The score counts these, and the
// web app can mark the same ones, so each date has to come back once, with all of its words.
import { describe, expect, it } from "vitest";
import { DATE, dateSpans } from "../../api/dates.ts";
import { dateCount } from "../src/text.ts";

const dates = (text: string) => dateSpans(text).map(({ start, end }) => text.slice(start, end));

describe("a date in someone's own words", () => {
  it.each([
    ["It stopped on November 3, 2026.", ["November 3, 2026"]],
    ["It stopped on Nov. 3rd and came back Dec 14.", ["Nov. 3rd", "Dec 14"]],
    ["From 3 November 2026 to the 14th of December, 2026.", ["3 November 2026", "14th of December, 2026"]],
    ["it started on november third 2026", ["november third 2026"]],
    ["on the twenty-first of november i called", ["twenty-first of november"]],
    ["We moved in in May 2024.", ["May 2024"]],
    ["The bill says 2026-11-03, and the photo 11/3.", ["2026-11-03", "11/3"]],
  ])("is found once, whole and in order, in %j", (said, found) => {
    expect(dates(said)).toEqual(found);
    expect(dateCount(said)).toBe(found.length);
  });

  it("knows the month of May from \"you may first\"", () => {
    for (const said of ["You may first tell them.", "they may first want to look"]) expect(dates(said), said).toEqual([]);
    expect(dates("i reported it may third and told them may first")).toEqual(["may third", "may first"]);
  });

  it.each(["It stopped in November.", "It was the 3rd.", "I paid 1,800 dollars.", "Exhibit 3", "On a Monday in the winter."])("isn't in %j", (said) => expect(dates(said)).toEqual([]));

  // The web app reads this file too, and an older iPhone can't load a page with a lookbehind in a pattern.
  it("needs no lookbehind", () => expect(DATE).not.toContain("(?<"));
});
