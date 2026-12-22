// Tests for what the rules read in a question and its answer: dates, exhibit numbers, and whether
// a question still wants a date (SB-127).
import { describe, expect, it } from "vitest";
import { getBank } from "../src/bank.ts";
import { namesAnotherExhibit, sentences, stillWants } from "../src/text.ts";

const STILL = "Is the problem still happening today? If it stopped, on what date?";

describe("a question whose date part starts with If", () => {
  it.each([
    "Yes.", "yes it is", "Yes, it is still cold.", "Yes, it is still cold. We use space heaters.", "Yes, every night.", "It's still happening.",
    "No, it's not fixed.", "No, it hasn\u2019t been fixed.", "No, they never fixed it.", "It hasn't stopped.", "The heat doesn't work.",
    "Yes, they said they fixed it but it's still cold.",
  ])("is fully answered by %j: the problem goes on", (said) => expect(stillWants(STILL, said)).toBe("nothing"));

  it.each(["No, it stopped on December 14.", "It stopped on December 14, 2026.", "No. It was fixed December 14.", "no it stopped on december 14"])(
    "is fully answered by %j: it stopped, with the date",
    (said) => expect(stillWants(STILL, said)).toBe("nothing"),
  );

  it.each(["No.", "No, it stopped.", "It stopped, I think.", "They fixed it.", "It works again.", "Not anymore.", "No, it stopped in December."])(
    "still wants a date after %j",
    (said) => expect(stillWants(STILL, said)).toBe("date"),
  );

  it.each(["The landlord sent someone.", "Yes, I stopped using the bedroom.", "No heat today either.", "It was too cold to sleep in the bedroom."])(
    "leaves %j to the model",
    (said) => expect(stillWants(STILL, said)).toBe("unknown"),
  );

  it("is one line in the banks, so the words above fit it", () => {
    const conditional = [...getBank("LTB_T6").items, ...getBank("SMALL_CLAIMS").items].filter((i) =>
      sentences(i.text).some((s) => /^if\b/i.test(s) && s.endsWith("?")),
    );
    expect(conditional.map((i) => i.text)).toEqual([STILL]);
  });
});

describe("any other question", () => {
  it("wants a date when it asks when and the answer gives none", () => {
    expect(stillWants("When did the problem start?", "A while ago.")).toBe("date");
    expect(stillWants("When did the problem start?", "On November 3, 2026.")).toBe("unknown");
    expect(stillWants("What did the landlord do after you told them?", "Nothing.")).toBe("unknown");
    // "When you mention a document" isn't a question about when.
    expect(stillWants("When you mention a document or a photo, please give its exhibit number. Do you have any questions before we start?", "No.")).toBe("unknown");
  });

  it("knows an answer about another exhibit", () => {
    expect(namesAnotherExhibit("What is the date on Exhibit 2?", "It is in Exhibit 4 from November 17.")).toBe(true);
    expect(namesAnotherExhibit("What is the date on Exhibit 2?", "Exhibit 2 is from November 10, after Exhibit 1.")).toBe(false);
    expect(namesAnotherExhibit("What is the date on Exhibit 2?", "November 10, 2026.")).toBe(false);
    expect(namesAnotherExhibit("When did the problem start?", "On November 3. That's Exhibit 1.")).toBe(false);
  });
});
