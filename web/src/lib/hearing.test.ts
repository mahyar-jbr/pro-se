/** Tests for the hearing helpers: the answer box's label, marks on the person's own words, and timecodes. */
import { answerLabel, markParts, timecode } from "./hearing";

describe("answerLabel", () => {
  it("names who the answer goes to: whoever asked last", () => {
    expect(answerLabel("opening")).toBe("Your opening, to the adjudicator");
    expect(answerLabel("answer")).toBe("Your answer to the adjudicator");
    expect(answerLabel("answer", "LTB_T6", "adjudicator")).toBe("Your answer to the adjudicator");
    expect(answerLabel("answer", "LTB_T6", "other_side")).toBe("Your answer to the landlord's representative");
    expect(answerLabel("question", "LTB_T6", "other_side")).toBe("Your question for the landlord's representative");
    expect(answerLabel("opening", "LTB_T6", "other_side")).toBe("Your opening, to the adjudicator");
  });
});

describe("markParts", () => {
  it("marks dates and exhibit numbers, and leaves the rest as said", () => {
    expect(markParts("The heat stopped on November 3, 2026. That's Exhibit 1, and on Dec 14 exhibit number two.")).toEqual([
      "The heat stopped on ",
      { date: "November 3, 2026" },
      ". That's ",
      { exhibit: "Exhibit 1" },
      ", and on ",
      { date: "Dec 14" },
      " ",
      { exhibit: "exhibit number two" },
      ".",
    ]);
  });

  it("leaves plain words alone", () => {
    expect(markParts("I'm Sam Rivera, the tenant.")).toEqual(["I'm Sam Rivera, the tenant."]);
    expect(markParts("May I ask a question?")).toEqual(["May I ask a question?"]);
  });
});

describe("timecode", () => {
  it("writes minutes and seconds like the record's margin", () => {
    expect(timecode(0)).toBe("0:00");
    expect(timecode(68.9)).toBe("1:08");
  });
});
