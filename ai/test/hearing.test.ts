// Tests for the hearing logic: phase order, speakers, slots, the landlord's side, limits and state.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { LIMITS, type AiStep, type CaseFacts, type Phase, type Turn } from "../../api/contract.ts";
import { getBank, sequenceOf } from "../src/bank.ts";
import { fillLine, hasNoQuestion, mentionedExhibits, openRound, spokenDate, turn } from "../src/hearing.ts";

// The sample case, as the route builds it from approved events.
const sample: CaseFacts = {
  caseType: "LTB_T6",
  title: "No heat in Unit 4 (sample case)",
  hearingDate: "2027-01-20",
  details: {
    fileNumber: "SAMPLE-T6-0001",
    unitAddress: "Unit 4, 88 Example Avenue, Toronto",
    tenantName: "Sam Rivera",
    landlordName: "Example Property Management Ltd.",
  },
  events: [
    { date: "2026-11-03", what: "The tenant texts the property manager that the heat isn't working.", exhibitNumber: 1 },
    { date: "2026-11-10", what: "The property manager replies that a technician is booked.", exhibitNumber: 2 },
    { date: "2026-11-24", what: "A city inspection records that the heating is not working.", exhibitNumber: 5 },
    { date: "2026-12-14", what: "The heat works again." },
  ],
  exhibits: [1, 2, 3, 4, 5, 6].map((n) => ({ number: n, title: `Exhibit title ${n}` })),
};
const bare: CaseFacts = { ...sample, details: {}, events: [], exhibits: [] };

/** Plays a round the way the route does: save replies, add the user's answer, call turn. */
async function play(facts: CaseFacts, answer: (step: AiStep, n: number) => string, maxSteps = 40) {
  const turns: Turn[] = [];
  const steps: AiStep[] = [];
  const save = (step: AiStep) => {
    steps.push(step);
    for (const r of step.replies) turns.push({ seq: turns.length + 1, ...r });
  };
  save(openRound(facts));
  let phase: Phase = steps[0].phase;
  for (let n = 1; !steps.at(-1)!.roundDone && n <= maxSteps; n++) {
    const text = answer(steps.at(-1)!, n);
    const step = turn(facts, { phase, turns: [...turns] }, text);
    turns.push({ seq: turns.length + 1, speaker: "user", text });
    save(step);
    phase = step.phase;
  }
  return { steps, turns };
}

describe("the question bank", () => {
  it("passes its format check", () => {
    const out = execFileSync("node", ["bank/check-bank.ts"], { cwd: new URL("..", import.meta.url).pathname });
    expect(out.toString()).toMatch(/is OK/);
  });
});

describe("openRound", () => {
  it("opens at roll call with the file number and address filled in", () => {
    const step = openRound(sample);
    expect(step.phase).toBe("roll_call");
    expect(step.replies).toHaveLength(1);
    expect(step.replies[0]).toEqual({
      speaker: "adjudicator",
      questionId: "t6.roll_call.open",
      text: expect.stringContaining("file SAMPLE-T6-0001, a tenant application about maintenance for Unit 4, 88 Example Avenue, Toronto"),
    });
    expect(step.next).toEqual({ turn: "answer", timeLimitSec: 60 });
    expect(step.roundDone).toBe(false);
  });

  it("uses the fallback line when the user gave no file number or address", () => {
    const text = openRound(bare).replies[0].text;
    expect(text).toBe("Good morning. This is a tenant application about maintenance. Who is here for the tenant?");
    expect(text).not.toMatch(/[{}]/);
  });

  it("can start at the tenant's side, with the 3-minute opening", () => {
    const step = openRound(sample, { startPhase: "applicant_case" });
    expect(step.replies.map((r) => r.questionId)).toEqual(["t6.applicant.why_filed"]);
    expect(step.next).toEqual({ turn: "opening", timeLimitSec: 180 });
  });
});

describe("a whole round", () => {
  it("runs the phases in the LTB's order and ends at closing", async () => {
    const { steps } = await play(sample, () => "On November 3, 2026 I sent Exhibit 1.");
    const phases = steps.map((s) => s.phase);
    const order: Phase[] = ["roll_call", "procedure", "applicant_case", "respondent_case", "questions", "closing"];
    const firstSeen = order.map((p) => phases.indexOf(p));
    expect(firstSeen.every((i) => i >= 0)).toBe(true);
    expect([...firstSeen].sort((a, b) => a - b)).toEqual(firstSeen);
    const last = steps.at(-1)!;
    expect(last).toMatchObject({ roundDone: true, next: null, phase: "closing" });
    expect(last.replies.at(-1)!.questionId).toBe("t6.closing.end");
  });

  it("asks every user-facing line once and stays under the turn limit", async () => {
    const { turns } = await play(sample, () => "An answer.");
    const expected = sequenceOf(getBank("LTB_T6")).filter((i) => i.expects !== "none").length;
    expect(turns.filter((t) => t.speaker === "user")).toHaveLength(expected);
    expect(expected).toBeLessThan(LIMITS.userTurnsPerRound);
  });

  it("chains lines that wait for nothing into one step", async () => {
    const { steps } = await play(sample, () => "Yes.");
    // After roll call: the adjudicator asks for the landlord, the landlord answers,
    // then the adjudicator explains the order and asks if there are questions.
    expect(steps[1].replies.map((r) => [r.speaker, r.questionId])).toEqual([
      ["adjudicator", "t6.roll_call.ask_landlord"],
      ["other_side", "t6.roll_call.landlord_present"],
      ["adjudicator", "t6.procedure.order"],
      ["adjudicator", "t6.procedure.exhibits_and_questions"],
    ]);
    expect(steps[1].phase).toBe("procedure");
  });

  it("gives the landlord's side its positions, with dates from the timeline", async () => {
    const { steps } = await play(sample, () => "An answer.");
    const landlordSide = steps.find((s) => s.replies.some((r) => r.questionId === "t6.respondent.handoff"))!;
    expect(landlordSide.replies.map((r) => r.questionId)).toEqual([
      "t6.respondent.handoff",
      "t6.other.first_told",
      "t6.other.fixed_on",
      "t6.respondent.tenant_questions",
    ]);
    expect(landlordSide.replies[1].text).toContain("November 3, 2026");
    expect(landlordSide.replies[2].text).toContain("December 14, 2026");
    expect(landlordSide.next).toEqual({ turn: "question", timeLimitSec: 60 });
  });

  it("doesn't claim a fix date when the timeline doesn't show one", async () => {
    const facts = { ...sample, events: sample.events.slice(0, 3) };
    const { steps } = await play(facts, () => "An answer.");
    const ids = steps.flatMap((s) => s.replies.map((r) => r.questionId));
    expect(ids).toContain("t6.other.booked_quickly");
    expect(ids).not.toContain("t6.other.fixed_on");
  });

  it("has the landlord answer the tenant's question before the hearing moves on", async () => {
    const { steps } = await play(sample, () => "Why did it take so long?");
    const i = steps.findIndex((s) => s.next?.turn === "question");
    expect(steps[i + 1].replies[0]).toMatchObject({ speaker: "other_side", questionId: "t6.other.answer_check_records" });
    expect(steps[i + 1].replies[1].questionId).toBe("t6.questions.landlord_asks");
  });

  it("makes up no answer when the tenant has no question (SB-127)", async () => {
    const { steps } = await play(sample, () => "No questions, thank you.");
    const i = steps.findIndex((s) => s.next?.turn === "question");
    expect(steps[i + 1].replies.map((r) => r.questionId)).toEqual(["t6.questions.landlord_asks", "t6.questions.other_contact"]);
  });

  it("asks about an exhibit the user hasn't mentioned yet", async () => {
    const { steps } = await play(sample, () => "It's in Exhibit 1 and Exhibit 2.");
    const asked = steps.flatMap((s) => s.replies).find((r) => r.questionId === "t6.questions.exhibit_date")!;
    expect(asked.text).toContain("Exhibit 3");
  });

  it("keeps every line under 40 words, with no unfilled slots", async () => {
    for (const facts of [sample, bare]) {
      const { steps } = await play(facts, () => "An answer.");
      for (const r of steps.flatMap((s) => s.replies)) {
        expect(r.text.split(/\s+/).length).toBeLessThanOrEqual(40);
        expect(r.text).not.toMatch(/[{}]/);
      }
    }
  });
});

describe("turn", () => {
  it("rebuilds its state from the saved turns, so a retry gives the same answer", async () => {
    const { turns } = await play(sample, (_s, n) => (n < 5 ? "An answer." : "x"), 4);
    const a = turn(sample, { phase: "applicant_case", turns }, "Same text");
    const b = turn(sample, { phase: "applicant_case", turns }, "Same text");
    expect(a).toEqual(b);
  });

  it("ends the round at the user-turn limit", () => {
    const turns: Turn[] = [];
    for (let i = 0; i < LIMITS.userTurnsPerRound - 1; i++) {
      turns.push({ seq: turns.length + 1, speaker: "adjudicator", text: "Q", questionId: "t6.applicant.problem" });
      turns.push({ seq: turns.length + 1, speaker: "user", text: "A" });
    }
    const step = turn(sample, { phase: "applicant_case", turns }, "Last answer");
    expect(step).toMatchObject({ roundDone: true, next: null, phase: "closing" });
    expect(step.replies[0].questionId).toBe("t6.closing.end");
  });

  it("returns nothing new once the round is over", async () => {
    const { turns } = await play(sample, () => "An answer.");
    expect(turn(sample, { phase: "closing", turns }, "Hello?")).toEqual({
      replies: [],
      phase: "closing",
      next: null,
      roundDone: true,
      guard: null,
    });
  });
});

describe("helpers", () => {
  it("says dates the way people do", () => {
    expect(spokenDate("2026-11-03")).toBe("November 3, 2026");
    expect(spokenDate("2027-01-20")).toBe("January 20, 2027");
  });

  it("finds exhibit numbers the user said", () => {
    const said = mentionedExhibits([
      { seq: 1, speaker: "user", text: "See exhibit 3 and Exhibit #5." },
      { seq: 2, speaker: "adjudicator", text: "What about Exhibit 6?" },
    ]);
    expect([...said].sort()).toEqual([3, 5]);
  });

  it.each([
    "No.", "no", "Nope.", "None.", "No questions.", "No, thank you.", "No, I don't have any questions.", "I don\u2019t have any further questions.",
    "No, I do not have any questions for the landlord's representative.", "Not at this time.", "That's all, thank you.", "um no",
  ])("hears %j as having no question", (text) => expect(hasNoQuestion(text)).toBe(true));

  it.each([
    "Why did the technician not come?", "No, but why did the technician not come", "No, that's not true, you never came.",
    "No, I'm not okay.", "You never fixed it.", "I do have a question.", "Do you have any more", "Thank you.",
  ])("doesn't hear %j as having no question", (text) => expect(hasNoQuestion(text)).toBe(false));

  it("falls back when a slot has no value", () => {
    const item = getBank("LTB_T6").items.find((i) => i.id === "t6.other.first_told")!;
    expect(fillLine(item, bare, [])).toBe("We acted once we were told about the problem.");
  });
});

describe("filled lines keep their punctuation", () => {
  const bank = getBank("LTB_T6");
  const item = (id: string) => bank.items.find((i) => i.id === id)!;
  const withDetails = (details: CaseFacts["details"]): CaseFacts => ({ ...sample, details: { ...sample.details, ...details } });

  it("doesn't add a second period after a name that ends in one", () => {
    expect(fillLine(item("t6.roll_call.landlord_present"), sample, []))
      .toBe("Good morning. I'm the representative for Example Property Management Ltd.");
  });

  it("doesn't add a second period after an address that ends in one", () => {
    const facts = withDetails({ unitAddress: "Unit 2, 14 Example St." });
    expect(fillLine(item("t6.roll_call.open"), facts, []))
      .toBe("Good morning. This is file SAMPLE-T6-0001, a tenant application about maintenance for Unit 2, 14 Example St. Who is here for the tenant?");
  });

  it("keeps the period after a value that doesn't end a sentence", () => {
    expect(fillLine(item("t6.roll_call.landlord_present"), withDetails({ landlordName: "Example Rentals Inc" }), []))
      .toBe("Good morning. I'm the representative for Example Rentals Inc.");
    expect(fillLine(item("t6.other.fixed_on"), sample, [])).toBe("The problem was fixed on December 14, 2026.");
  });

  it("lets a value's own ! or ? end the sentence", () => {
    expect(fillLine(item("t6.roll_call.landlord_present"), withDetails({ landlordName: "Yahoo!" }), []))
      .toBe("Good morning. I'm the representative for Yahoo!");
  });

  it("keeps a comma or question mark that follows the value", () => {
    const line = fillLine({ ...item("t6.roll_call.landlord_present"), text: "For {landlordName}, is that right? Or {landlordName}?" }, sample, []);
    expect(line).toBe("For Example Property Management Ltd., is that right? Or Example Property Management Ltd.?");
  });

  it("inserts a value with $ in it as written", () => {
    expect(fillLine(item("t6.roll_call.landlord_present"), withDetails({ landlordName: "$& $1 Rentals" }), []))
      .toBe("Good morning. I'm the representative for $& $1 Rentals.");
  });

  it("leaves no doubled or stray punctuation in any line of the bank", () => {
    const turns: Turn[] = [{ seq: 1, speaker: "user", text: "Exhibit 1 is my text to the property manager." }];
    const facts = [
      sample,
      withDetails({ unitAddress: "Unit 2, 14 Example St.", tenantName: "Sam Rivera Jr.", landlordName: "Example Co." }),
    ];
    for (const f of facts) {
      for (const i of bank.items) {
        const line = fillLine(i, f, turns);
        expect(line, i.id).not.toMatch(/\.\.|[.!?][.!?]|\s[.,!?]|\{[A-Za-z]+\}/);
      }
    }
  });
});
