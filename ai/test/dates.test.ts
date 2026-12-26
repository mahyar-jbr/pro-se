// Tests for what counts as a date in someone's own words (api/dates.ts). The score counts these, and the
// web app can mark the same ones, so each date has to come back once, with all of its words.
import { describe, expect, it } from "vitest";
import { DATE, dateSpans } from "../../api/dates.ts";
import { dateCount, withDayBefore } from "../src/text.ts";

const dates = (text: string) => dateSpans(text).map(({ start, end }) => text.slice(start, end));

describe("a date in someone's own words", () => {
  it.each([
    ["It stopped on November 3, 2026.", ["November 3, 2026"]],
    ["It stopped on Nov. 3rd and came back Dec 14.", ["Nov. 3rd", "Dec 14"]],
    ["From 3 November 2026 to the 14th of December, 2026.", ["3 November 2026", "14th of December, 2026"]],
    ["it started on november third 2026", ["november third 2026"]],
    ["on november the 3rd the heat stopped", ["november the 3rd"]],
    ["It broke on November the 3rd, 2026, and again on Dec. the 14th.", ["November the 3rd, 2026", "Dec. the 14th"]],
    ["the 3rd of November, then the 21st of november 2026", ["3rd of November", "21st of november 2026"]],
    ["on the twenty-first of november i called", ["twenty-first of november"]],
    ["We moved in in May 2024.", ["May 2024"]],
    ["The bill says 2026-11-03, and the photo 11/3.", ["2026-11-03", "11/3"]],
    ["It's 2026/11/03 on one and 24/7/2026 on the other.", ["2026/11/03", "24/7/2026"]],
    ["In Exhibit 1 December 3 is on the photo.", ["December 3"]],
    ["On 3 May we called, and on 5 May 2026 they came.", ["3 May", "5 May 2026"]],
  ])("is found once, whole and in order, in %j", (said, found) => {
    expect(dates(said)).toEqual(found);
    expect(dateCount(said)).toBe(found.length);
  });

  it("knows the month of May from \"you may first\"", () => {
    for (const said of ["You may first tell them.", "they may first open it"]) expect(dates(said), said).toEqual([]);
    expect(dates("i reported it may third and told them may first")).toEqual(["may third", "may first"]);
  });

  it.each([
    "It stopped in November.", "It was the 3rd.", "I paid 1,800 dollars.", "Exhibit 3", "On a Monday in the winter.", "In November the 2 heaters broke.",
    "The heat has to be on 24/7.", "We split the bill 50/50.", "I paid 1/2 of the rent.", "It worked 9/10 times.",
    "Exhibit 3 may be hard to read.", "Exhibits 3 and 4 may show it.", "Unit 5 may have had the same problem.", "The tenant may first want to look.",
  ])("isn't in %j", (said) => expect(dates(said)).toEqual([]));

  // Firefox writes every number as a word, the day too, and these are its own words and spellings (SB-185).
  it.each([
    ["i called them on november twelve", ["november twelve"]],
    ["november twelve", ["november twelve"]],
    ["it was november one and then december thirty one", ["november one", "december thirty one"]],
    ["on january twelve the heat stopped", ["january twelve"]],
    ["on may eight the heat stopped i called them on december eight", ["may eight", "december eight"]],
    ["november twelve i texted her and by december fourteen it was fixed", ["november twelve", "december fourteen"]],
    ["on wednesday november eighteen people came to look", ["november eighteen"]],
    ["from november three to december fourteen", ["november three", "december fourteen"]],
    ["november twelve exhibit two shows it", ["november twelve"]],
    ["May three, I wrote to him. March two is when he answered.", ["May three", "March two"]],
    ["on may eightth and again on april the twelveth", ["may eightth", "april the twelveth"]],
    ["it stopped on november third twenty twenty six", ["november third twenty twenty six"]],
    ["the letter is dated june second two thousand and twenty six", ["june second two thousand and twenty six"]],
    ["june thirteen twenty twenty six", ["june thirteen twenty twenty six"]],
    ["the third of november twenty twenty six", ["third of november twenty twenty six"]],
    ["On November Twelve, Twenty Twenty-Six, I wrote.", ["November Twelve, Twenty Twenty-Six"]],
    ["it started in november twenty twenty six", ["november twenty twenty six"]],
    ["november twenty twenty twenty six then november twenty six", ["november twenty twenty twenty six", "november twenty six"]],
    ["november two two thousand twenty six then november two thousand twenty six", ["november two two thousand twenty six", "november two thousand twenty six"]],
  ])("is found with the day or the year in words, in %j", (heard, found) => {
    expect(dates(heard)).toEqual(found);
    expect(dateCount(heard)).toBe(found.length);
  });

  it.each([
    "you may one day need it", "may i", "march two blocks", "we had to march two and a half blocks", "they may one by one leave", "they may one and all come to look",
    "the landlord may one day fix it", "i may two or three times a week", "it may ten times out of ten",
    "in november two heaters broke", "in november two of the heaters broke", "in november two or three heaters broke", "in november one was fixed",
    "since november two heaters have been broken", "in may two men came", "by march twenty people had left", "in november thirty two people came",
  ])("isn't in %j, where the number counts something else", (heard) => expect(dates(heard)).toEqual([]));

  it("knows a month and its year in words from a day", () => {
    const told = (when: string) => withDayBefore([`the heat stopped ${when}`, "i texted her that morning"], 1, [0]);
    expect(told("in november twenty twenty six")).toBe("i texted her that morning");
    expect(told("on november twelve twenty twenty six")).toBe("i texted her on november twelve twenty twenty six");
  });

  // The web app reads this file too, and an older iPhone can't load a page with a lookbehind in a pattern.
  it("needs no lookbehind", () => expect(DATE).not.toContain("(?<"));
});
