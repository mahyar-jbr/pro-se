// Tests for which words name an exhibit (api/exhibits.ts). The score counts these, and the web app can mark
// the same ones, so each number has to come back once, with its own words.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { exhibitSpans } from "../../api/exhibits.ts";
import { exhibitNumbers } from "../src/text.ts";

const named = (text: string) => exhibitSpans(text).map(({ start, end, number }) => [number, text.slice(start, end)]);

describe("an exhibit named by its number", () => {
  it.each([
    ["That's Exhibit 1.", [[1, "Exhibit 1"]]],
    ["that's exhibit two, then exhibit number seventeen", [[2, "exhibit two"], [17, "exhibit number seventeen"]]],
    ["Exhibit No. 4 and exhibit #5", [[4, "Exhibit No. 4"], [5, "exhibit #5"]]],
    // In a list, the first one takes the word with it.
    ["Exhibits 3 and 4 show the reply.", [[3, "Exhibits 3"], [4, "4"]]],
    ["it's in exhibits one, two, and three", [[1, "exhibits one"], [2, "two"], [3, "three"]]],
    // One exhibit, then something else.
    ["Exhibit 1 and 2 weeks later I called", [[1, "Exhibit 1"]]],
    ["In Exhibit 1 December 3 is on the photo.", [[1, "Exhibit 1"]]],
  ])("is found once, with its own words, in %j", (said, found) => {
    expect(named(said)).toEqual(found);
    expect(exhibitNumbers(said)).toEqual(found.map(([number]) => number));
  });

  it.each(["the exhibits show 3 texts", "the exhibit to show", "two exhibits", "I exhibited 3 photos", "Unit 3"])("isn't in %j", (said) =>
    expect(named(said)).toEqual([]));

  // The web app reads this file too, and an older iPhone can't load a page with a lookbehind in a pattern.
  it("needs no lookbehind", () => expect(readFileSync(new URL("../../api/exhibits.ts", import.meta.url), "utf8")).not.toContain("(?<"));
});
