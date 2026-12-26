/** Tests for the hearing helpers: each kind of hearing's parts and names, the answer box's label, marks on the person's own words, and timecodes. */
import { answerLabel, briefLead, deciderRole, markParts, partsFor, partsTitle, speakerName, timecode } from "./hearing";

describe("each kind of hearing", () => {
  it("keeps the LTB's order for T6, and the default", () => {
    expect(partsFor().map((p) => p.id)).toEqual(["roll_call", "procedure", "applicant_case", "respondent_case", "questions", "closing"]);
    expect(partsFor("LTB_T6")).toBe(partsFor());
  });

  it("puts the defendant's questions before their side in Small Claims (docs/small-claims.md)", () => {
    const parts = partsFor("SMALL_CLAIMS");
    expect(parts.map((p) => p.id)).toEqual(["roll_call", "procedure", "applicant_case", "questions", "respondent_case", "closing"]);
    expect(parts.map((p) => p.label)).toEqual([
      "Calling the case",
      "How the trial will run",
      "Your side",
      "The defendant's questions",
      "The defendant's side",
      "Closing",
    ]);
    // The defendant has the floor while asking; the room and its moments are T6's own
    expect(parts.find((p) => p.id === "questions")?.speaking).toBe("other_side");
    expect(new Set(parts.map((p) => p.moment))).toEqual(new Set(partsFor().map((p) => p.moment)));
  });

  it("names the speakers for each kind, in full and on the nameplates", () => {
    expect(speakerName("adjudicator")).toBe("Adjudicator");
    expect(speakerName("other_side")).toBe("Landlord's representative");
    expect(speakerName("other_side", "LTB_T6", true)).toBe("Landlord's rep");
    expect(speakerName("adjudicator", "SMALL_CLAIMS")).toBe("Deputy judge");
    expect(speakerName("other_side", "SMALL_CLAIMS")).toBe("The defendant");
    expect(speakerName("other_side", "SMALL_CLAIMS", true)).toBe("Defendant");
    expect(speakerName("user", "SMALL_CLAIMS")).toBe("You");
  });

  it("labels the answer box with who is listening", () => {
    expect(answerLabel("opening")).toBe("Your opening, to the adjudicator");
    expect(answerLabel("question")).toBe("Your question for the landlord's representative");
    expect(answerLabel("opening", "SMALL_CLAIMS")).toBe("Your opening, to the deputy judge");
    expect(answerLabel("answer", "SMALL_CLAIMS")).toBe("Your answer to the deputy judge");
    expect(answerLabel("question", "SMALL_CLAIMS")).toBe("Your question for the defendant");
    // An answer goes to whoever asked last
    expect(answerLabel("answer", "SMALL_CLAIMS", "other_side")).toBe("Your answer to the defendant");
    expect(answerLabel("answer", "SMALL_CLAIMS", "adjudicator")).toBe("Your answer to the deputy judge");
    expect(answerLabel("answer", "LTB_T6", "other_side")).toBe("Your answer to the landlord's representative");
    expect(answerLabel("opening", "SMALL_CLAIMS", "other_side")).toBe("Your opening, to the deputy judge");
  });

  it("calls the parts a trial's or a hearing's, by the court", () => {
    expect(partsTitle()).toBe("Parts of the hearing");
    expect(partsTitle("SMALL_CLAIMS")).toBe("Parts of the trial");
  });

  it("says who runs the practice, and who decides", () => {
    expect(briefLead()).toBe("The adjudicator runs your practice in the same order as a real LTB hearing. You can pause at any time.");
    expect(briefLead("SMALL_CLAIMS")).toBe(
      "The deputy judge runs your practice in the same order as a real Small Claims trial. You can pause at any time.",
    );
    expect(deciderRole()).toBe("the Board member who decides");
    expect(deciderRole("SMALL_CLAIMS")).toBe("the judge who decides");
  });
});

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

  // The score counts the same ones: both read api/dates.ts and api/exhibits.ts, which have tests of their own (ai/test)
  it.each(["november third", "twenty-first of november", "November the 3rd, 2026", "3 November 2026", "May 2024", "2026-11-03", "11/3", "november twelve", "november twelve twenty twenty six"])("marks a date as it's heard or typed: %s", (date) => {
    expect(markParts(`The heat went off on ${date} and I sent exhibit two.`)).toEqual(["The heat went off on ", { date }, " and I sent ", { exhibit: "exhibit two" }, "."]);
  });

  it.each(["exhibit seventeen", "exhibit number three", "Exhibit No. 4", "exhibit #5"])("marks an exhibit as it's heard or typed: %s", (exhibit) => {
    expect(markParts(`My photo is ${exhibit}, from May 2.`)).toEqual(["My photo is ", { exhibit }, ", from ", { date: "May 2" }, "."]);
  });

  it("gives each number in a list its own sticker", () => {
    expect(markParts("They're exhibits one, two and three.")).toEqual(["They're ", { exhibit: "exhibits one" }, ", ", { exhibit: "two" }, " and ", { exhibit: "three" }, "."]);
  });

  it("leaves a number plain when it isn't one of the case's exhibits", () => {
    expect(markParts("Exhibits 9 and 2 show it, not Exhibit 7.", [1, 2, 3])).toEqual(["Exhibits 9 and ", { exhibit: "2" }, " show it, not Exhibit 7."]);
    expect(markParts("That's Exhibit 1.", [])).toEqual(["That's Exhibit 1."]);
  });

  it("keeps an exhibit's number out of the date after it", () => {
    expect(markParts("In Exhibit 1 December 3 is on the photo.")).toEqual(["In ", { exhibit: "Exhibit 1" }, " ", { date: "December 3" }, " is on the photo."]);
    expect(markParts("Exhibit 3 may be hard to read.")).toEqual([{ exhibit: "Exhibit 3" }, " may be hard to read."]);
  });

  it("leaves plain words alone", () => {
    expect(markParts("I'm Sam Rivera, the tenant.")).toEqual(["I'm Sam Rivera, the tenant."]);
    expect(markParts("May I ask a question?")).toEqual(["May I ask a question?"]);
    expect(markParts("You may first tell them. The heat has to be on 24/7.")).toEqual(["You may first tell them. The heat has to be on 24/7."]);
  });
});

describe("timecode", () => {
  it("writes minutes and seconds like the record's margin", () => {
    expect(timecode(0)).toBe("0:00");
    expect(timecode(68.9)).toBe("1:08");
  });
});
