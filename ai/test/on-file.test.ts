// Tests for what the other side knows and may say (SB-131): the facts on file, whether a line says only
// what they say, and which dates their positions can name. The made-up lines are ones the model gave in
// plays of fictional cases on Dec 22, when it wrote its answers freely.
import { describe, expect, it } from "vitest";
import type { CaseFacts } from "../../api/contract.ts";
import { addedTo, answerSentences, datesOnFile, factsBehind, factsOnFile, withNames } from "../src/on-file.ts";

type Row = [date: string, what: string, exhibitNumber?: number];
const facts = (caseType: CaseFacts["caseType"], events: Row[], titles: string[] = []): CaseFacts => ({
  caseType,
  title: "A fictional case",
  details: {},
  events: events.map(([date, what, exhibitNumber]) => ({ date, what, ...(exhibitNumber ? { exhibitNumber } : {}) })),
  exhibits: titles.map((title, i) => ({ number: i + 1, title })),
});

const mice = facts("LTB_T6", [
  ["2026-09-10", "Superintendent put down two traps"],
  ["2026-09-01", "I saw mice in my kitchen", 1],
  ["2026-09-03", "I called the superintendent about the mice"],
  ["2026-11-15", "Pest control company treated the unit", 2],
], ["Photo of mice", "Notice of treatment", "My lease"]);

const laptop = facts("SMALL_CLAIMS", [
  ["2026-10-02", "The defendant's ad says, \"Works perfectly, new battery.\"", 1],
  ["2026-10-03", "The plaintiff buys a used laptop from the defendant for $650 cash."],
  ["2026-10-06", "The laptop shuts down after ten minutes."],
  ["2026-10-07", "The plaintiff messages the defendant that the laptop shuts down.", 2],
], ["Online ad for the laptop", "Message to the defendant"]);

const late = facts("SMALL_CLAIMS", [
  ["2026-07-30", "The defendant emails that the photos will be ready in two weeks."],
  ["2026-08-15", "The plaintiff's email reports no photos, and says they can't open the link."],
  ["2026-08-20", "The plaintiff shows the defendant the broken link."],
]);

const trim = facts("SMALL_CLAIMS", [
  ["2026-08-18", "The plaintiff writes a quote of $4,850 to paint the main floor and hallway."],
  ["2026-08-21", "The defendant signs the quote and pays a $1,000 deposit."],
  ["2026-10-02", "The defendant texts that they are holding the rest because of the hallway trim."],
  ["2026-10-05", "The plaintiff offers to fix the trim for free, and the defendant replies, \"Don't bother coming.\""],
]);

// People's own notes are short: who "he" is and what the part is for are in the case's title and the day before.
const door: CaseFacts = {
  ...facts("LTB_T6", [["2026-02-10", "Told the super about it"], ["2026-02-11", "He said he'd order a part"], ["2026-04-21", "A pipe burst above the lockers", 1]], ["Incident report"]),
  title: "Apartment door doesn't lock",
};

/** What a whole answer adds to everything on file. */
const added = (answer: string, c: CaseFacts) => answerSentences(answer).flatMap((s) => addedTo(s, factsOnFile(c), c.title));

describe("what's on file", () => {
  it("lists the events in order with their exhibits, then the exhibits no event names, with the user's \"I\" named", () => {
    expect(factsOnFile(mice)).toEqual([
      { date: "2026-09-01", text: "the tenant saw mice in the tenant's kitchen (Exhibit 1: Photo of mice)" },
      { date: "2026-09-03", text: "the tenant called the superintendent about the mice" },
      { date: "2026-09-10", text: "Superintendent put down two traps" },
      { date: "2026-11-15", text: "Pest control company treated the unit (Exhibit 2: Notice of treatment)" },
      { text: "Exhibit 3: the tenant's lease" },
    ]);
  });

  it("names people outside quotation marks only, and never touches an abbreviation", () => {
    const self = { name: "the defendant", own: "the defendant's" };
    const you = { name: "the plaintiff", own: "the plaintiff's" };
    expect(withNames("I'm holding my payment, and you texted me, \u201cI'll pay you.\u201d", self, you)).toBe(
      "the defendant am holding the defendant's payment, and the plaintiff texted the defendant, \u201cI'll pay you.\u201d",
    );
    expect(withNames("We paid US$40 for a filter, i.e. a new one", self)).toBe("the defendant paid US$40 for a filter, i.e. a new one");
  });

  it.each([
    ["LTB_T6", { tenantName: "Sam Rivera", landlordName: "Example Property Management Ltd." }, [
      ["Sam texted the property manager at 7:42 AM", "the tenant texted the property manager at 7:42 AM"],
      ["Sam Rivera emailed Example Property Management Ltd. about it", "the tenant emailed the landlord about it"],
      ["Example Property Management replied to Ms. Rivera", "the landlord replied to the tenant"],
      ["Mr. Rivera's unit had no heat", "the tenant's unit had no heat"],
      // the evidence reader's sentences, where "they" can be the tenant
      ["Sam emails the landlord, and they ask for heat", "the tenant emails the landlord, and they ask for heat"],
      // someone else, a longer name, and a day of the month
      ["Sam Lee and Samantha came by", "Sam Lee and Samantha came by"],
    ]],
    ["SMALL_CLAIMS", { plaintiffName: "Maria Lopez and Juan Lopez", defendantName: "Jordan O'Neil" }, [
      ["Maria paid Jordan $400", "the plaintiff paid the defendant $400"],
      ["Juan Lopez texted Mr. O\u2019Neil", "the plaintiff texted the defendant"],
    ]],
    // A name both sides share says nothing, and "May 3" is a date.
    ["SMALL_CLAIMS", { plaintiffName: "May Chen", defendantName: "Leo Chen" }, [
      ["May 3 payment to Leo", "May 3 payment to the defendant"],
      ["Chen wrote back", "Chen wrote back"],
      ["Leo Chen wrote to May Chen", "the defendant wrote to the plaintiff"],
    ]],
    ["LTB_T6", { tenantName: "Sam Rivera", landlordName: "April Stone" }, [["Sam paid the April rent to April Stone", "the tenant paid the April rent to the landlord"]]],
    ["SMALL_CLAIMS", { plaintiffName: "Ann Bell", defendantName: "Bell & Sons Inc." }, [["Ann Bell paid Bell & Sons", "the plaintiff paid the defendant"]]],
    ["LTB_T6", {}, [["Sam texted me", "Sam texted the tenant"]]],
  ] as const)("knows the two sides by their names in the case's details: %s %j", (caseType, details, rows) => {
    for (const [what, text] of rows) {
      expect(factsOnFile({ ...facts(caseType, [["2026-11-03", what, 1]], [`Email: ${what}`]), details })[0].text).toBe(`${text} (Exhibit 1: Email: ${text})`);
    }
  });

  it.each([
    ["No tickets. Messaged 4 times", "No tickets. the plaintiff messaged 4 times"],
    ["Txted them to finish", "the plaintiff txted them to finish"],
    ["Wrote to the owner", "the plaintiff wrote to the owner"],
    ["Paid $300", "the plaintiff paid $300"],
    ["got the tattoo, paid 350 cash", "the plaintiff got the tattoo, paid 350 cash"],
    ["Sent him the bill", "the plaintiff sent him the bill"],
    ["sent a text to finish", "the plaintiff sent a text to finish"],
    // "he" in a note like that is someone else
    ["called sitter. she said Bella jumped the fence", "the plaintiff called sitter. she (not the plaintiff) said Bella jumped the fence"],
    ["txted again, he said part is 900 and hes not paying", "the plaintiff txted again, he (not the plaintiff) said part is 900 and hes not paying"],
    ["I asked and they're away", "the plaintiff asked and they're (not the plaintiff) away"],
    ["They called about it", "They (not the plaintiff) called about it"],
    ["Hes busy till october", "Hes (not the plaintiff) busy till october"],
    // someone else's doing, or it doesn't say whose
    ["Told to wait two weeks", "Told to wait two weeks"],
    ["Called by the office", "Called by the office"],
    ["Emailed me back", "Emailed the plaintiff back"],
    ["Heat off, and they want rent", "Heat off, and they want rent"],
    ["Got worse", "Got worse"],
    ["Sent a plumber", "Sent a plumber"],
    ["Picked up by a tow truck", "Picked up by a tow truck"],
  ])("knows who called, texted or told when the note names nobody: %j", (what, text) => {
    expect(factsOnFile(facts("SMALL_CLAIMS", [["2026-09-08", what]]))).toEqual([{ date: "2026-09-08", text }]);
  });

  it("ends a sentence at a closing quotation mark, so each one is checked on its own", () => {
    expect(answerSentences("On September 3, 2026, you said, \u201cThe mice are back.\u201d Two traps went down on September 10, 2026.")).toEqual([
      "On September 3, 2026, you said, \u201cThe mice are back.\u201d",
      "Two traps went down on September 10, 2026.",
    ]);
  });

  it("rests an answer on the facts it points at and on the dates it names", () => {
    const file = factsOnFile(mice);
    expect(factsBehind("The superintendent put down two traps.", file, [3])).toEqual([file[2]]);
    expect(factsBehind("You called on September 3, 2026, and pest control came on the 15th of November.", file, [])).toEqual([file[1], file[3]]);
    expect(factsBehind("We'd have to check.", file, [0, 99])).toEqual([]);
  });
});

describe("a line that says only what's on file", () => {
  it.each([
    ["You called the superintendent about the mice on September 3, 2026.", mice],
    ["Our records show pest control treated your unit on November 15.", mice],
    ["On September 10, 2026, our superintendent put down two traps, and on November 15, 2026, a pest control company treated the unit.", mice],
    ["The notice of treatment is Exhibit 2, from November 2026.", mice],
    ["On October 7, 2026, you messaged me that the laptop shuts down, as Exhibit 2 shows.", laptop],
    ["You bought it from me on October 3, 2026 for $650 cash.", laptop],
    ["On October 2, 2026, my online ad said, \"Works perfectly, new battery.\"", laptop],
    ["I signed the quote on August 21, 2026, and I paid a $1,000 deposit.", trim],
    ["On October 5, 2026, you offered to fix the trim for free, and I replied, \"Don't bother coming.\"", trim],
    ["I texted you on October 2 that I was holding the rest because of the hallway trim.", trim],
    ["On July 30, 2026, I emailed that the photos would be ready in two weeks.", late],
    ["You emailed on August 15, 2026, that there were no photos, and that you couldn't open the link.", late],
    ["You showed me the broken link on August 20, 2026.", late],
    ["You told us about the mice on September 3, 2026.", mice],
    ["Our side put down two traps on September 10, 2026.", mice],
    ["My records show you bought the laptop from me for $650 cash.", laptop],
    ["On October 5, 2026, I answered, \"Don't bother coming.\"", trim],
    ["On February 11, 2026, he said he would order a part for the lock.", door],
    ["You told our superintendent about the lock on February 10, 2026.", door],
    ["According to the incident report, a pipe burst above the lockers on April 21, 2026.", door],
  ])("adds nothing: %j", (line, c) => expect(added(line, c)).toEqual([]));

  it.each([
    ["We booked a technician soon after we were told, and we are arranging the repair as quickly as the contractor can attend.", mice],
    ["Our records show the first report was on September 1, 2026, and we booked a technician soon after.", mice],
    ["We only put down two traps, because that was enough at the time.", mice],
    ["I believed the ad was accurate at the time.", laptop],
    ["I sold it to you on October 3rd, so I only had it for a short time before that.", laptop],
    ["Yes, I've sold a number of used laptops.", laptop],
    ["The laptop was sold as is.", laptop],
    ["I noticed the trim was streaky and had drips in a few spots.", trim],
    ["I had already decided I didn't want you back at the house.", trim],
    ["No, nobody else was present. It was just the two of us.", trim],
  ])("shows what was made up: %j", (line, c) => expect(added(line, c).length).toBeGreaterThan(0));

  it("names the word, the date, the amount or the exhibit that isn't there", () => {
    expect(added("You called the superintendent about the mice on September 4, 2026.", mice)).toContain("2026-09-04");
    expect(added("You paid me $700 cash for the laptop.", laptop)).toEqual(["$700"]);
    expect(added("My ad is Exhibit 4.", laptop)).toEqual(["Exhibit 4"]);
    expect(added("The superintendent said he put down two traps.", mice)).toEqual(["he"]);
    expect(added("I received your message on October 7, 2026.", laptop)).toEqual(["received"]);
    expect(added("The mice were there on September 1, 2026.", mice)).toEqual(["there"]);
  });

  it("doesn't take a photo, or something they saw, as telling the other side", () => {
    expect(added("On September 1, 2026, you showed us a photo of mice.", mice)).toEqual(["showed us"]);
    expect(added("You told us about the mice on September 1, 2026.", mice)).toEqual(["told us"]);
    expect(added("You told me on October 6, 2026 that the laptop shuts down.", laptop)).toEqual(["told me"]);
    expect(added("You were told that a pipe burst above the lockers on April 21, 2026.", door)).toEqual(["were told"]);
    expect(added("You were first told on February 11, 2026 that he would order a part.", door)).toEqual(["first"]);
  });

  it("doesn't let \"I was told\" turn round who said it", () => {
    const sitter = facts("SMALL_CLAIMS", [["2026-09-08", "called sitter. she said Bella jumped the fence", 1]], ["texts and call log"]);
    expect(added("I was told on September 8, 2026, that Bella jumped the fence.", sitter)).toEqual(["I was told"]);
    expect(added("On September 8, 2026, you called me, and I said Bella jumped the fence.", sitter)).toEqual([]);
    // Their opening line said it first.
    const opening = { text: "The landlord's side's records show the landlord's side were first told about the problem on September 3, 2026." };
    const line = "We were first told about the problem on September 3, 2026.";
    expect(addedTo(line, [...factsOnFile(mice), opening])).toEqual([]);
    expect(addedTo(line, factsOnFile(mice))).toContain("We were first told");
  });

  it("never takes a word from the note that \"he\" is someone else", () => {
    const sitter = facts("SMALL_CLAIMS", [["2026-09-08", "called sitter. she said Bella jumped the fence"]]);
    expect(added("On September 8, 2026, she said Bella did not jump the fence.", sitter)).toEqual(["not"]);
  });

  it("doesn't let one day's event lend its words to another day", () => {
    expect(added("On September 3, 2026, the superintendent put down two traps.", mice)).toEqual(["put", "down", "2", "traps"]);
    expect(added("I signed your quote of $4,850 on August 21, 2026.", trim)).toEqual(["$4850"]);
  });
});

describe("the dates the other side's positions name", () => {
  const t6 = (...events: string[]) => facts("LTB_T6", events.map((what, i) => [`2026-06-0${i + 1}`, what]));
  const sc = (...events: string[]) => facts("SMALL_CLAIMS", events.map((what, i) => [`2026-06-0${i + 1}`, what]));

  it("takes the model's pick when the event says so in its own words", () => {
    const c = t6("The tenant moves in.", "Emailed the landlord re leak", "Leak repaired", "The tenant files a T6.");
    expect(datesOnFile(c, { told: 2, fixed: 3 })).toEqual({ told: "2026-06-02", fixed: "2026-06-03" });
    expect(datesOnFile(sc("The plaintiff pays a deposit.", "The plaintiff asks for the deposit back in writing."), { told: 2, fixed: 0 })).toEqual({ told: "2026-06-02" });
  });

  it("knows who told whom when the timeline uses names", () => {
    const deck: CaseFacts = {
      ...facts("SMALL_CLAIMS", [
        ["2026-04-11", "Jordan texts that the deck will be finished by the end of April."],
        ["2026-05-09", "Marcus texts Jordan that the railing is missing."],
      ]),
      details: { plaintiffName: "Marcus Bell", defendantName: "Jordan Lee" },
    };
    expect(datesOnFile(deck)).toEqual({ told: "2026-05-09" });
    expect(datesOnFile(deck, { told: 2, fixed: 0 })).toEqual({ told: "2026-05-09" });
    expect(datesOnFile(deck, { told: 1, fixed: 0 })).toEqual({});
  });

  it("gives no date for an event that doesn't say so, whatever the model picks", () => {
    const c = t6("The tenant moves in.", "The landlord emails the tenant about the lease.", "Pest control treated the unit.");
    expect(datesOnFile(c, { told: 1, fixed: 3 })).toEqual({});
    expect(datesOnFile(c, { told: 2, fixed: 0 })).toEqual({});
    expect(datesOnFile(c, { told: 0, fixed: 99 })).toEqual({});
  });

  it("gives no date when an earlier event clearly tells them first", () => {
    const c = t6("The tenant texts the landlord that the heat is off.", "The tenant calls the landlord again.");
    expect(datesOnFile(c, { told: 2, fixed: 0 })).toEqual({});
    expect(datesOnFile(c, { told: 1, fixed: 0 })).toEqual({ told: "2026-06-01" });
  });

  it.each(["The heat still hasn't been fixed.", "The landlord says it will be fixed by Friday.", "The tenant asks for the sink to be repaired.", "The heat is not working again.", "Plumber came, wasnt fixed", "They said they'd get it fixed"])(
    "doesn't hear %j as fixed",
    (what) => expect(datesOnFile(t6(what), { told: 0, fixed: 1 })).toEqual({}),
  );

  it("hears a fix in a note about what its writer did", () => {
    expect(datesOnFile(t6("Called him, he fixed the tap"), { told: 0, fixed: 1 })).toEqual({ fixed: "2026-06-01" });
  });

  it("takes the last fix, when a problem came back and was fixed again", () => {
    const c = t6("The elevator stops working.", "The elevator is repaired.", "The elevator stops working a second time.", "The elevator is working again.");
    expect(datesOnFile(c, { told: 0, fixed: 2 })).toEqual({ fixed: "2026-06-04" });
    expect(datesOnFile(c, { told: 0, fixed: 0 })).toEqual({});
  });

  it("without the model, only takes an event that spells it out, and a fix that comes last", () => {
    expect(datesOnFile(t6("The tenant moves in and emails the landlord the signed lease.", "The tenant emails the landlord about the leak.", "The leak is repaired."))).toEqual({
      told: "2026-06-02",
      fixed: "2026-06-03",
    });
    expect(datesOnFile(t6("The tap is repaired.", "The tap leaks."))).toEqual({});
    expect(datesOnFile(sc("The plaintiff pays a deposit.", "The plaintiff emails the defendant that no work has started."))).toEqual({ told: "2026-06-02" });
    expect(datesOnFile(facts("LTB_T6", []))).toEqual({});
  });
});
