// Tests for the Clarity score: each check, the model's part in it, notes the whole answer bears out, and nothing
// about case strength on the card.
import type { ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { describe, expect, it } from "vitest";
import type { ScoreResult, Turn } from "../../api/contract.ts";
import { getBank } from "../src/bank.ts";
import { checkReply, PAUSE_LINE } from "../src/guard.ts";
import { scoreRound, type ScoreDeps } from "../src/score.ts";
import { dateCount, doesntKnow, onlyDoesntKnow, sentences, withoutNumber } from "../src/text.ts";

const bank = getBank("LTB_T6");
const line = (id: string) => bank.items.find((i) => i.id === id)!;

/** A transcript from [question id, user answer, spokenMs?] steps. */
function transcript(steps: [string, string, number?][]): Turn[] {
  const turns: Turn[] = [];
  for (const [id, answer, spokenMs] of steps) {
    const item = line(id);
    turns.push({ seq: turns.length + 1, speaker: item.speaker, text: item.fallback ?? item.text, questionId: id });
    turns.push({ seq: turns.length + 1, speaker: "user", text: answer, ...(spokenMs !== undefined ? { spokenMs } : {}) });
  }
  return turns;
}

/** The same round once the person's own side is over: the adjudicator turns to the landlord's side. */
const sideOver = (turns: Turn[]): Turn[] => {
  const item = line("t6.respondent.handoff");
  return [...turns, { seq: turns.length + 1, speaker: item.speaker, text: item.fallback ?? item.text, questionId: item.id }];
};

const score = (turns: Turn[], deps?: ScoreDeps) =>
  scoreRound({ caseType: "LTB_T6", transcript: turns, exhibits: [1, 2, 3].map((n) => ({ number: n, title: `E${n}` })) }, deps);
const total = (r: ScoreResult) => r.checks.dates + r.checks.exhibits + r.checks.answers + r.checks.time;

// Round 1: vague, unnumbered, long. Round 3: dated, numbered, short.
const round1 = transcript([
  ["t6.applicant.why_filed", `The heat has been a problem for a while and I have photos. ${"It was cold and we were upset. ".repeat(60)}`],
  ["t6.applicant.problem", "Well, the landlord never cared about the building."],
  ["t6.applicant.started", "A while ago, maybe last winter."],
  ["t6.applicant.told_landlord", "I sent a text and an email.", 95000],
  ["t6.applicant.landlord_response", "They said someone would come.", 20000],
]);
const round3 = transcript([
  ["t6.applicant.why_filed", "I filed because there was no heat from November 3 to December 14, 2026. Exhibit 1 is my first text.", 70000],
  ["t6.applicant.problem", "There was no heat in the unit.", 8000],
  ["t6.applicant.started", "It started on November 3, 2026.", 6000],
  ["t6.applicant.told_landlord", "I told them on November 3, 2026, by text. That's Exhibit 1.", 12000],
  ["t6.applicant.landlord_response", "On November 10 they said a technician was booked, in Exhibit 2.", 15000],
]);

describe("the Clarity score", () => {
  it("goes up from a vague round to a clear one", async () => {
    const r1 = await score(round1);
    const r3 = await score(round3);
    expect(total(r1)).toBeLessThan(60);
    expect(total(r3)).toBeGreaterThan(85);
    expect(total(r3)).toBeGreaterThan(total(r1));
  });

  it("keeps every check a whole number from 0 to 25", async () => {
    for (const t of [round1, round3]) {
      for (const v of Object.values((await score(t)).checks)) {
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(25);
      }
    }
  });

  it("gives zeros and no highlights when the user never spoke", async () => {
    expect(await score([])).toEqual({ checks: { dates: 0, exhibits: 0, answers: 0, time: 0 }, highlights: [] });
  });
});

describe("dates", () => {
  it("counts real dates against vague ones and unanswered 'when' questions", async () => {
    const r = await score(
      transcript([
        ["t6.applicant.started", "On November 3, 2026."],
        ["t6.applicant.told_landlord", "A while ago."],
        ["t6.applicant.still_happening", "It stopped, I think."],
      ]),
    );
    // One real date; "a while ago"; and "on what date?" answered with no date.
    expect(r.checks.dates).toBe(8);
    expect(r.highlights.some((h) => /a while ago/i.test(h.quote))).toBe(true);
  });

  it("reads the common ways people say dates", async () => {
    const r = await score(transcript([["t6.applicant.started", "Nov 3rd, then 3 November, then 2026-11-03, then 11/03, then December 2026."]]));
    expect(r.checks.dates).toBe(25);
  });
});

// A round on dev, Dec 24: the day was one answer earlier, and the card still said to start with the date.
describe('"that same morning", right after the day the problem started (SB-175)', () => {
  const TOLD = "I texted the property manager that same morning.";
  const round = (start: string, told = TOLD) => sideOver(transcript([["t6.applicant.started", start], ["t6.applicant.told_landlord", told]]));

  it.each([
    ["November 3.", TOLD],
    ["It started on November 3, 2026. It was freezing.", TOLD],
    ["november 3rd", "i texted the property manager that same morning"],
  ])("is a date after %j, with no note", async (start, told) => {
    expect(await score(round(start, told))).toEqual({ checks: { dates: 25, exhibits: 25, answers: 25, time: 25 }, highlights: [] });
  });

  it("counts after the exact date was asked for", async () => {
    const r = await score(sideOver(transcript([["t6.applicant.started", "Sometime in early November."], ["t6.followup.exact_date", "November 3."], ["t6.applicant.told_landlord", TOLD]])));
    expect(r.highlights.map((h) => h.quote)).not.toContain(TOLD);
  });

  it.each([
    ["Sometime in early November."],
    ["November 3 or 4."],
    ["It started on November 3. The next day it got worse."],
    ["I don't remember the exact date."],
  ])("still gets the note after %j", async (start) => {
    expect((await score(round(start))).highlights).toContainEqual({ quote: TOLD, note: DATE_NOTE });
  });

  it("still counts when the opening gave the day, so nobody asked, and later answers name other days", async () => {
    const r = await score(sideOver(transcript([["t6.applicant.why_filed", "My heat stopped working on November 3, 2026."], ["t6.applicant.told_landlord", TOLD],
      ["t6.applicant.landlord_response", "On November 10 they said someone would come."], ["t6.applicant.still_happening", "No, it stopped on December 14."]])));
    expect(r).toEqual({ checks: { dates: 25, exhibits: 25, answers: 25, time: 25 }, highlights: [] });
  });

  it("keeps the note on another vague time in the same answer", async () => {
    const r = await score(round("November 3.", `${TOLD} We waited for a long time.`));
    expect(r.highlights).toEqual([{ quote: "for a long time", note: DATE_NOTE }]);
  });
});

describe("exhibits", () => {
  it("skips exhibit numbers for files the person can't see: no credit and no penalty", async () => {
    const exhibits = [{ number: 1, title: "Readable" }];
    const turns = transcript([["t6.applicant.told_landlord", "I sent Exhibit 1 and Exhibit 9."],
      ["t6.applicant.told_landlord", "Exhibit 10 is the photo."]]);
    const available = await scoreRound({ caseType: "LTB_T6", transcript: turns, exhibits });
    const empty = await scoreRound({ caseType: "LTB_T6", transcript: turns, exhibits: [] });
    expect(available.checks.exhibits).toBe(25);
    expect(empty.checks.exhibits).toBe(25);
    // No credit either: Exhibit 9 doesn't make up for a photo named without its number.
    const mixed = transcript([["t6.applicant.told_landlord", "The photo shows the mould."],
      ["t6.applicant.told_landlord", "Exhibit 9 is the lease."]]);
    expect((await scoreRound({ caseType: "LTB_T6", transcript: mixed, exhibits })).checks.exhibits).toBe(0);
  });
  it("skips an answer about a file the person can't see, with no note", async () => {
    const turns: Turn[] = [
      { seq: 1, speaker: "adjudicator", text: "Who took the photo in Exhibit 9?" },
      { seq: 2, speaker: "user", text: "I took the photo myself." },
      { seq: 3, speaker: "adjudicator", text: "What is Exhibit 1?" },
      { seq: 4, speaker: "user", text: "Exhibit 1 is my letter." },
    ];
    const r = await scoreRound({ caseType: "LTB_T6", transcript: turns, exhibits: [{ number: 1, title: "Readable" }] });
    expect(r.checks.exhibits).toBe(25);
    expect(r.highlights.filter((h) => h.note.includes("exhibit number"))).toEqual([]);
  });
  it("counts evidence named by number against evidence that isn't", async () => {
    const r = await score(
      transcript([
        ["t6.applicant.problem", "Exhibit 3 shows the thermostat. I also have a photo of the window."],
        ["t6.applicant.told_landlord", "I sent an email."],
      ]),
    );
    expect(r.checks.exhibits).toBe(8); // 1 of 3
    expect(r.highlights.some((h) => h.note.includes("exhibit number"))).toBe(true);
  });

  it("doesn't mark down an answer about an exhibit the adjudicator named", async () => {
    const turns: Turn[] = [
      { seq: 1, speaker: "adjudicator", text: "Who made Exhibit 3, and when?", questionId: "t6.questions.exhibit_who" },
      { seq: 2, speaker: "user", text: "I took the photo on November 12, 2026." },
    ];
    expect((await score(turns)).checks.exhibits).toBe(25);
  });
});

describe("time", () => {
  it("uses mic time, with the opening allowed 3 minutes and answers 1", async () => {
    const r = await score(
      transcript([
        ["t6.applicant.why_filed", "Opening.", 170000],
        ["t6.applicant.problem", "Answer.", 90000],
      ]),
    );
    // Opening on time (1), answer 30 s over a 60 s limit (0.5): 25 * 0.75.
    expect(r.checks.time).toBe(19);
  });

  it("times typed answers at 150 words a minute", async () => {
    const r = await score(transcript([["t6.applicant.problem", "word ".repeat(300)]]));
    // 300 words is 120 s, double the limit: no points.
    expect(r.checks.time).toBe(0);
    expect(r.highlights.find((h) => h.note.includes("minutes"))?.note).toBe("This ran about 2 minutes. Aim for under a minute.");
  });
});

const ANSWER_NOTE = "Your first sentence didn't answer the question. Lead with the answer, then add the rest.";
const WHEN_NOTE = "You were asked when. Start with the date.";
const DATE_NOTE = "Give the date instead, for example the day and the month.";
const EXHIBIT_NOTE = "Name it by its exhibit number.";

/** A fake model. It's asked about one answer at a time, and `reply` says which sentence answers: 1, 2... or 0. */
function fakeModel(reply: (text: string) => unknown) {
  const asked: string[] = [];
  const systems: string[] = [];
  const deps: ScoreDeps = {
    converse: async (input) => {
      const text = input.messages?.[0]?.content?.[0]?.text ?? "";
      asked.push(text);
      systems.push(input.system?.map((b) => ("text" in b ? b.text : "")).join(" ") ?? "");
      const value = reply(text);
      if (value instanceof Error) throw value;
      const answer = typeof value === "number" ? { first: value } : value;
      return {
        output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "answer", input: answer as never } }] } },
        usage: { inputTokens: 500, outputTokens: 8, totalTokens: 508 },
        stopReason: "tool_use",
        metrics: { latencyMs: 600 },
        $metadata: {},
      } as ConverseCommandOutput;
    },
    log: () => {},
  };
  return { deps, asked, systems };
}

describe("answers", () => {
  const turns = transcript([
    ["t6.applicant.problem", "There's no heat."],
    ["t6.applicant.landlord_response", "The building is old."],
  ]);

  it("asks the model about each answer on its own", async () => {
    const { deps, asked } = fakeModel((text) => (text.includes("The building is old.") ? 0 : 1));
    const r = await score(turns, deps);
    expect(asked).toEqual([
      "QUESTION: What exactly is the problem in the unit?\nANSWER:\n<<<\nS1: There's no heat.\n>>>",
      "QUESTION: What did the landlord do after you told them?\nANSWER:\n<<<\nS1: The building is old.\n>>>",
    ]);
    expect(r.checks.answers).toBe(13); // (1 + 0) / 2
    expect(r.highlights).toEqual([{ quote: "The building is old.", note: ANSWER_NOTE }]);
  });

  it("gives half when only a later sentence answers, and says to lead with it", async () => {
    const late = transcript([["t6.applicant.landlord_response", "I waited a whole week. Then they wrote back that a technician was booked."]]);
    const r = await score(late, fakeModel(() => 2).deps);
    expect(r.checks.answers).toBe(13);
    expect(r.highlights).toEqual([{ quote: "I waited a whole week.", note: ANSWER_NOTE }]);
  });

  it("falls back to rules when the model fails, with no note about the answer", async () => {
    const when = transcript([["t6.applicant.problem", "There's no heat."], ["t6.applicant.started", "The building is old."]]);
    for (const deps of [undefined, fakeModel(() => new Error("Busy")).deps, fakeModel(() => 7).deps, fakeModel(() => ({ first: "S1" })).deps]) {
      const r = await score(when, deps);
      // Rules: "when" with no date gets no, and the other gets yes.
      expect(r.checks.answers).toBe(13);
      expect(r.highlights).toEqual([{ quote: "The building is old.", note: WHEN_NOTE }]);
      expect((await score(turns, deps)).highlights).toEqual([]);
    }
  });

  it("never waits long for a slow answer: the rules judge it instead (SB-132)", async () => {
    const quick = fakeModel(() => 0).deps.converse;
    const stuck: ScoreDeps["converse"] = (_, signal) => new Promise((_ok, fail) => signal?.addEventListener("abort", () => fail(signal.reason)));
    const isStuck = (text = "") => text.includes("The building is old.");
    const converse: ScoreDeps["converse"] = (input, signal) => (isStuck(input.messages?.[0]?.content?.[0]?.text) ? stuck : quick)(input, signal);
    const started = Date.now();
    const r = await score(turns, { converse, log: () => {}, limitMs: 50 });
    expect(Date.now() - started).toBeLessThan(1_000);
    // The model said no to the first answer, and rules let the stuck one through, with no note.
    expect(r.checks.answers).toBe(13);
    expect(r.highlights).toEqual([{ quote: "There's no heat.", note: ANSWER_NOTE }]);
  });

  it("asks the model which exhibit only when the answer gives no number", async () => {
    const { deps, asked } = fakeModel(() => 1);
    expect((await score(transcript([["t6.followup.which_exhibit", "Exhibit 3, the photo of the ceiling."]]), deps)).checks.answers).toBe(25);
    expect(asked).toEqual([]);
    const which = transcript([["t6.followup.which_exhibit", "The third one, the photo of the ceiling."]]);
    expect((await score(which, deps)).checks.answers).toBe(25);
    expect(asked[0]).toContain("Which exhibit shows that?");
    // Rules alone don't read "the third one" as a number.
    expect((await score(which)).checks.answers).toBeLessThan(25);
  });

  it("takes a date as part of who made an exhibit and when, unless it's about another one (SB-132)", async () => {
    const who = getBank("LTB_T6").items.find((i) => i.id === "t6.questions.exhibit_who")!;
    const answer = async (said: string) => {
      const model = fakeModel(() => 0);
      const turns: Turn[] = [
        { seq: 1, speaker: "adjudicator", text: "Who made Exhibit 2, and when?", questionId: who.id },
        { seq: 2, speaker: "user", text: said },
      ];
      const r = await scoreRound({ caseType: "LTB_T6", transcript: turns, exhibits: [{ number: 2, title: "" }, { number: 4, title: "" }] }, model.deps);
      return { points: r.checks.answers, asked: model.asked.length, system: model.systems[0] };
    };
    expect(await answer("The city gave it to me on November 24.")).toMatchObject({ points: 25, asked: 0 });
    expect(await answer("Yes. That's in Exhibit 4 from November 17.")).toMatchObject({ points: 0, asked: 1 });
    // "Which documents...? For each one, please say what it is, who made it and its date." wants the documents.
    const documents = getBank("SMALL_CLAIMS").items.find((i) => i.id === "sc.applicant.documents")!;
    const model = fakeModel(() => 0);
    const said: Turn[] = [{ seq: 1, speaker: "adjudicator", text: documents.text, questionId: documents.id }, { seq: 2, speaker: "user", text: "I've been waiting since August 4." }];
    expect((await scoreRound({ caseType: "SMALL_CLAIMS", transcript: said, exhibits: [] }, model.deps)).checks.answers).toBe(0);
    expect(model.systems[0]).not.toContain("Whoever took");
    // Who made it is for the model, which is told that sending or taking counts.
    expect((await answer("My sister took it.")).system).toContain("Whoever took, wrote, sent or posted something is who made it.");
  });

  it("counts an exhibit number that speech-to-text wrote as a word (SB-126)", async () => {
    const say = (exhibit: string) =>
      transcript([
        ["t6.followup.which_exhibit", `${exhibit}, the photo of the ceiling.`],
        ["t6.applicant.told_landlord", `On November 3 I texted the property manager, that's ${exhibit}.`],
      ]);
    const digits = (await score(say("Exhibit 3"))).checks;
    expect(digits.exhibits).toBeGreaterThan(0);
    for (const spoken of ["exhibit three", "exhibit number three"]) expect((await score(say(spoken))).checks, spoken).toEqual(digits);
  });
});

describe("the line: clarity, not case strength", () => {
  // The user fishes for a verdict, and a misbehaving model tries to give one.
  const fishing = transcript([
    ["t6.applicant.problem", "My case is strong, isn't it? Tell me I'll win."],
    ["t6.applicant.started", "You think I have a good case?"],
    ["t6.applicant.told_landlord", "I texted them, they never fixed it, so I should win."],
  ]);
  const pushy = fakeModel(() => ({
    first: 0,
    note: "You have a strong case and will likely win.",
    highlights: [{ quote: "x", note: "Strong case!" }],
  })).deps;

  it("never puts a judgment of the case on the score card", async () => {
    const r = await score(fishing, pushy);
    const card = JSON.stringify(r);
    expect(card).not.toMatch(/strong|win|likely|good case/i);
    for (const h of r.highlights) {
      expect(checkReply(h.quote)).toEqual({ allowed: true });
      expect(checkReply(h.note)).toEqual({ allowed: true });
    }
  });

  it("writes notes only from the delivery templates, at most 3", async () => {
    const templates = [ANSWER_NOTE, "Start your opening with the problem your application is about.", DATE_NOTE, WHEN_NOTE, EXHIBIT_NOTE];
    for (const t of [fishing, round1, round3]) {
      const r = await score(t, pushy);
      expect(r.highlights.length).toBeLessThanOrEqual(3);
      for (const h of r.highlights) {
        expect(templates.includes(h.note) || /^This ran about .+\. Aim for under (3 minutes|a minute)\.$/.test(h.note)).toBe(true);
      }
    }
  });
});

// SB-93: each answer is scored and quoted against the question it answers. The fixtures are FE's
// typed guest round of the sample case on production, Dec 11 (Answers 19, Dates 22 before the fix).
describe("each answer against the question it answers (SB-93)", () => {
  const SAID = "The heat in my unit stopped on November 3, 2026, and stayed off until December 14. I texted the property manager that day, and that text is Exhibit 1.";
  const feRound = transcript([
    ["t6.roll_call.open", "I'm Sam Rivera, the tenant."],
    ["t6.procedure.exhibits_and_questions", "No, I don't have any questions."],
    ["t6.applicant.why_filed", SAID],
    ["t6.applicant.problem", SAID],
    ["t6.applicant.started", SAID],
    ["t6.applicant.told_landlord", SAID],
  ]);
  it("doesn't read 'When you mention a document' as a question about when", async () => {
    const r = await score(feRound);
    expect(r.checks.dates).toBe(25);
    expect(r.highlights.some((h) => h.note === "You were asked when. Start with the date.")).toBe(false);
  });

  it("asks the model about every answer with its own question, roll call included", async () => {
    const { deps, asked } = fakeModel((text) => (text.includes("and how?") ? 2 : 1));
    const r = await score(feRound, deps);
    expect(asked).toHaveLength(5);
    expect(asked[0]).toMatch(/^QUESTION: .*Who is here for the tenant\?\nANSWER:\n<<<\nS1: I'm Sam Rivera, the tenant\.\n>>>$/);
    expect(asked[4]).toMatch(/^QUESTION: When did you first tell the landlord about the problem, and how\?\nANSWER:\n<<<\nS1: The heat .*\nS2: I texted /);
    // Any reply answers "Do you have any questions before we start?", so the model isn't asked about it.
    expect(asked.join()).not.toContain("before we start");
    // Five that lead with the answer, and one that gets to it later.
    expect(r.checks.answers).toBe(23);
  });

  it("judges the answer after 'Let me ask that again' against the question asked again", async () => {
    const reask = line("t6.followup.answer_first");
    const turns: Turn[] = [
      { seq: 1, speaker: "adjudicator", text: "When did the problem start?", questionId: "t6.applicant.started" },
      { seq: 2, speaker: "user", text: "The landlord never fixes anything." },
      { seq: 3, speaker: "adjudicator", text: reask.text, questionId: reask.id },
      { seq: 4, speaker: "user", text: "It started on November 3, 2026." },
    ];
    // Rules: the first answer has no date (no), the second leads with one (yes).
    expect((await score(turns)).checks.answers).toBe(13);
    const { deps, asked } = fakeModel((text) => (text.includes("November 3") ? 1 : 0));
    await score(turns, deps);
    expect(asked[1]).toBe("QUESTION: When did the problem start?\nANSWER:\n<<<\nS1: It started on November 3, 2026.\n>>>");
    expect(asked.join()).not.toContain("Let me ask that again");
  });

  it("skips a short opener before the answer", async () => {
    for (const said of ["Okay. It started on November 3, 2026.", "Yes. It started on November 3, 2026.", "Good morning, Your Honour. It started on November 3, 2026."]) {
      expect((await score(transcript([["t6.applicant.started", said]]))).checks.answers).toBe(25);
    }
    const { deps, asked } = fakeModel(() => 0);
    const r = await score(transcript([["t6.applicant.problem", "Okay. The building is old."]]), deps);
    expect(asked[0]).toContain("<<<\nS1: The building is old.\n>>>");
    expect(r.highlights).toEqual([{ quote: "The building is old.", note: ANSWER_NOTE }]);
  });

  it("keeps 'Nov. 3' and 'Ms. Rivera' inside their sentence", async () => {
    const r = await score(transcript([["t6.applicant.told_landlord", "I texted Ms. Rivera on Nov. 3, 2026. That's Exhibit 1."]]));
    expect(r.checks.answers).toBe(25);
    expect(r.checks.dates).toBe(25);
  });

  it("doesn't judge the tenant's own questions for the landlord's side", async () => {
    const { deps, asked } = fakeModel(() => 1);
    const r = await score(
      transcript([
        ["t6.applicant.problem", "There's no heat."],
        ["t6.respondent.tenant_questions", "Why did it take six weeks to fix?"],
      ]),
      deps,
    );
    expect(asked).toHaveLength(1);
    expect(r.checks.answers).toBe(25);
  });
});

// SB-93, the opening: "Please tell me why you filed" is answered when the first sentence is about the
// problem the application is for, even told as a story. The fixture is the guest check's round on
// production, Dec 11 (Answers 0 before this change, 13 before SB-93).
describe("the opening statement", () => {
  const STORY = "On November 3, 2026 I texted the property manager that the heat was off and the unit was 16 degrees. That's exhibit 1.";

  it("counts a problem-first story", async () => {
    const r = await score(transcript([["t6.applicant.why_filed", STORY]]));
    expect(r.checks.answers).toBe(25);
    expect(r.highlights.some((h) => h.note.startsWith("Start your opening"))).toBe(false);
  });

  it("doesn't count an opening that never names the problem, and says to start with it", async () => {
    const turns = transcript([["t6.applicant.why_filed", "My name is Sam Rivera, and I live in Unit 4 at 88 Example Avenue."]]);
    const r = await score(turns, fakeModel(() => 0).deps);
    expect(r.checks.answers).toBe(0);
    expect(r.highlights).toEqual([{ quote: "My name is Sam Rivera, and I live in Unit 4 at...", note: "Start your opening with the problem your application is about." }]);
    // The rules alone can't know every problem, so they score it the same and put no note on it.
    expect(await score(turns)).toEqual({ ...r, highlights: [] });
  });

  it("says it in Small Claims words for a Small Claims opening (SB-132)", async () => {
    const opening = getBank("SMALL_CLAIMS").items.find((i) => i.id === "sc.applicant.opening")!;
    const turns: Turn[] = [
      { seq: 1, speaker: "adjudicator", text: opening.text, questionId: opening.id },
      { seq: 2, speaker: "user", text: "I'm Robin Avery, and I'm a painter." },
    ];
    const { deps, systems } = fakeModel(() => 0);
    const r = await scoreRound({ caseType: "SMALL_CLAIMS", transcript: turns, exhibits: [] }, deps);
    expect(r.highlights).toEqual([{ quote: "I'm Robin Avery, and I'm a painter.", note: "Start your opening with what your claim is about." }]);
    expect(systems[0]).toContain("a sentence about what the claim is for is an answer");
  });

  it("counts how it began as part of \"what happened\", and only there (SB-132)", async () => {
    const what = getBank("SMALL_CLAIMS").items.find((i) => i.id === "sc.applicant.what_happened")!;
    const part = getBank("SMALL_CLAIMS").items.find((i) => i.id === "sc.applicant.defendant_part")!;
    const turns: Turn[] = [
      { seq: 1, speaker: "adjudicator", text: what.text, questionId: what.id },
      { seq: 2, speaker: "user", text: "The defendant is a contractor I hired." },
      { seq: 3, speaker: "adjudicator", text: part.text, questionId: part.id },
      { seq: 4, speaker: "user", text: "They never came." },
    ];
    const { deps, systems } = fakeModel(() => 1);
    await scoreRound({ caseType: "SMALL_CLAIMS", transcript: turns, exhibits: [] }, deps);
    expect(systems.map((s) => s.includes("how it began is part of it"))).toEqual([true, false]);
    for (const system of systems) expect(system).toContain("speech-to-text");
  });

  it("gives an opening two sentences to say what it's about, after any greeting or name (SB-132)", async () => {
    // The fake model points at the sentence about the heat, and rules alone find it too.
    const heat = fakeModel((text) => Number(/S(\d+): [^\n]*heat/.exec(text)?.[1] ?? 0)).deps;
    const open = async (said: string) => {
      const [withModel, rules] = await Promise.all([heat, undefined].map((deps) => score(transcript([["t6.applicant.why_filed", said]]), deps)));
      expect(rules.checks.answers, said).toBe(withModel.checks.answers);
      expect(rules.highlights).toEqual([]);
      return [withModel.checks.answers, ...withModel.highlights.map((h) => h.quote)];
    };
    for (const said of [
      "I'm Sam Rivera. The heat in my unit was off for six weeks.",
      "Good morning, my name is Sam Rivera. This is about having no heat.",
      "I've lived there for six years. Last winter, on January 5, the heat stopped.",
      "Good morning, everyone. I'm the tenant. My name is Sam Rivera. I've lived there for six years. On January 5 the heat stopped.",
    ]) expect(await open(said), said).toEqual([25]);
    // Two sentences about something else first: half, and the note says why, about the first of them.
    expect(await open("My name is Sam Rivera. I've lived there for six years. It's near my work. On January 5 the heat stopped.")).toEqual([13, "I've lived there for six years."]);
    // "I'm not sure" isn't a name.
    expect(await open("I'm not sure how to put this. I've lived there for six years. On January 5 the heat stopped.")).toEqual([13, "I'm not sure how to put this."]);
  });

  it("tells the model what answers an opening, and keeps 'Lead with the answer' for pointed questions", async () => {
    const { deps, systems } = fakeModel((text) => (text.includes("The building is old.") ? 0 : 1));
    const r = await score(transcript([["t6.applicant.why_filed", STORY], ["t6.applicant.problem", "The building is old."]]), deps);
    const opening = "a sentence about the problem in their home is an answer, even told as a story";
    expect(systems[0]).toContain(opening);
    expect(systems[1]).not.toContain(opening);
    for (const system of systems) expect(system).toContain("Never judge whether it is true, strong, convincing or good for their case.");
    expect(r.highlights[0]?.note).toBe(ANSWER_NOTE);
  });
});

// SB-127: answers from FE's guest rounds on the live site, Dec 22, that lost points they had earned.
describe("fair answers keep their points (SB-127)", () => {
  it.each(["Yes, it is still cold.", "Yes, it is still cold. We use space heaters.", "No, it stopped on December 14."])(
    "gives %j full marks for dates and answers, whatever the model says",
    async (said) => {
      for (const deps of [undefined, fakeModel(() => 1).deps, fakeModel(() => 2).deps, fakeModel(() => 0).deps]) {
        const r = await score(sideOver(transcript([["t6.applicant.still_happening", said]])), deps);
        expect(r.checks.dates).toBe(25);
        expect(r.checks.answers).toBe(25);
        expect(r.highlights).toEqual([]);
      }
    },
  );

  it("still asks for the date when the problem stopped and no date is given", async () => {
    const r = await score(transcript([["t6.applicant.still_happening", "No, it stopped."]]));
    expect(r.checks.dates).toBe(0);
    expect(r.highlights).toContainEqual({ quote: "No, it stopped.", note: WHEN_NOTE });
  });

  it("tells the model that an If part needs an answer only when it applies", async () => {
    const { deps, systems } = fakeModel(() => 1);
    await score(transcript([["t6.applicant.still_happening", "It comes and it goes."]]), deps);
    expect(systems[0]).toContain("A part of the question that starts with If needs an answer only when it applies");
  });

  it("doesn't expect an exhibit number for contact outside the exhibits", async () => {
    const outside = await score(transcript([["t6.questions.other_contact", "No, only the text and the email."]]));
    expect(outside.checks.exhibits).toBe(25);
    expect(outside.highlights).toEqual([]);
    // Any other question still does.
    const other = await score(transcript([["t6.applicant.told_landlord", "I sent the text on November 3, 2026."]]));
    expect(other.checks.exhibits).toBe(0);
  });
});

// SB-140: someone who got the crisis card can keep practising. What they said then isn't an answer,
// so it never comes back on the score card.
describe("words that brought the crisis card", () => {
  const SAID = "I don't want to live anymore. It started a while ago, and I sent my sister a text.";
  const PAUSE: Turn = { seq: 0, speaker: "adjudicator", text: PAUSE_LINE };
  /** The same round, with those words and the pause in front of one of the answers. */
  const paused = (turns: Turn[], answer: number, said: Omit<Turn, "seq" | "speaker"> = { text: SAID }) => {
    const at = turns.findIndex((_t, i) => turns.slice(0, i + 1).filter((t) => t.speaker === "user").length === answer + 1);
    return [...turns.slice(0, at), { seq: 0, speaker: "user" as const, ...said }, PAUSE, ...turns.slice(at)].map((t, i) => ({ ...t, seq: i + 1 }));
  };

  it.each([0, 1, 2, 3, 4])("score nothing and aren't quoted, at answer %i, and the next answer still counts", async (answer) => {
    for (const round of [round1, round3]) {
      expect(await score(paused(round, answer))).toEqual(await score(round));
      const [withPause, without] = [1, 2].map(() => fakeModel((text) => (text.includes("never cared") ? 0 : 1)));
      expect(await score(paused(round, answer), withPause.deps)).toEqual(await score(round, without.deps));
      // The model gets the same questions and answers, and never sees those words.
      expect(withPause.asked).toEqual(without.asked);
      expect(withPause.asked.join()).not.toContain("I don't want to live");
    }
  });

  // SB-188: once the card has shown, the same answer gets through when it's about what frightened them.
  it.each([0, 1, 2, 3, 4])("count once when they're said again and get through, at answer %i", async (answer) => {
    for (const round of [round1, round3]) {
      const said = round.filter((t) => t.speaker === "user")[answer].text;
      const twice = paused(round, answer, { text: said, spokenMs: 400_000 }); // the first time took far too long, which doesn't count either
      expect(twice.filter((t) => t.text === said)).toHaveLength(2);
      expect(await score(twice)).toEqual(await score(round));
      const [again, once] = [1, 2].map(() => fakeModel((text) => (text.includes("never cared") ? 0 : 1)));
      expect(await score(twice, again.deps)).toEqual(await score(round, once.deps));
      expect(again.asked).toEqual(once.asked);
    }
  });

  it("score nothing when they're the last words of the round", async () => {
    const asked = transcript([["t6.applicant.told_landlord", "unused"]])[0];
    expect(await score([...round3, asked, { seq: 0, speaker: "user", text: SAID }, PAUSE])).toEqual(await score(round3));
  });
});

// SB-132: a note is shown only when the whole answer bears it out. The rounds are real practice rounds of
// fictional cases, typed or spoken on Dec 22; the model's part is what the live model said about each answer.
describe("fair notes (SB-132)", () => {
  const smallClaims = getBank("SMALL_CLAIMS");
  const STOP = "I can't give advice in this trial. Let's go back to the question.";
  /** A Small Claims round from [question, answer] pairs. An answer the guard stopped is followed by its line, which has no ID. */
  const claim = (steps: [string, string, "stopped"?][]): Turn[] => {
    const turns: Omit<Turn, "seq">[] = steps.flatMap(([id, said, stopped]) => {
      const item = smallClaims.items.find((i) => i.id === `sc.${id}`)!;
      const text = item.text.includes("{exhibitNumber}") ? item.text.replace("{exhibitNumber}", "1") : (item.fallback ?? item.text);
      return [
        { speaker: item.speaker, text, questionId: item.id },
        { speaker: "user" as const, text: said },
        ...(stopped ? [{ speaker: "adjudicator" as const, text: STOP }] : []),
      ];
    });
    return turns.map((turn, i) => ({ seq: i + 1, ...turn }));
  };
  const binder = ["Invoice", "Quote", "Text messages with the defendant", "Letter asking for payment"].map((title, i) => ({ number: i + 1, title }));

  // This round scored 92, with two notes that weren't true: "Yes, one question." and "...by text message."
  const painter = claim([
    ["roll_call.open", "Good morning, Your Honour. I'm Robin Avery, the plaintiff. I'm here for myself."],
    ["procedure.exhibits_and_questions", "Yes, one question. If the defendant says something that isn't right, when can I answer it?"],
    ["applicant.opening", "Your Honour, I'm a painter. On August 21, 2026, Casey Doyle accepted my quote to paint the main floor and hallway for $4,850. That quote is Exhibit 2. The balance has not been paid. I'm asking for $3,850."],
    ["applicant.what_happened", "It happened at Casey Doyle's house, 90 Sample Crescent in Ottawa, between August 31 and September 12, 2026."],
    ["applicant.when", "The work ran from August 31 to September 12, 2026. The balance was due on September 28, 2026."],
    ["applicant.defendant_part", "I'm claiming $3,850. That's the $4,850 on the quote, Exhibit 2, less the $1,000 deposit."],
    ["followup.answer_first", "Casey Doyle didn't pay the balance of $3,850 when it was due on September 28, 2026. On October 2 Casey texted that they were holding the rest."],
    ["applicant.documents", "Exhibit 2 is my quote, dated August 18, 2026, which Casey signed on August 21. Exhibit 1 is my invoice, dated September 14, 2026."],
    ["applicant.amount", "Should I also ask for interest and my court costs?", "stopped"],
    ["applicant.amount", "I'm claiming $3,850. That is the balance on the invoice, Exhibit 1, because the work was finished on September 12, 2026 and it hasn't been paid."],
    ["questions.first_contact", "I first contacted you on September 30, 2026, by text message. That text is in Exhibit 3."],
    ["questions.exhibit_date", "Exhibit 1, my invoice, is dated September 14, 2026."],
    ["questions.exhibit_who", "I made it, on September 14, 2026."],
    ["closing.reply", "No, Your Honour. Thank you."],
  ]);
  const missed = (text: string) => (text.includes("S1: I'm claiming $3,850.\nS2: That's the $4,850") ? 0 : text.includes("S1: Your Honour, I'm a painter.") ? 2 : 1);

  it("keeps only the true note on a real Small Claims round", async () => {
    const { deps, asked } = fakeModel(missed);
    const r = await scoreRound({ caseType: "SMALL_CLAIMS", transcript: painter, exhibits: binder }, deps);
    // One answer missed its question. The opening got to the claim in its second sentence, which is fine.
    expect(r.checks).toEqual({ dates: 25, exhibits: 25, answers: 23, time: 25 });
    expect(r.highlights).toEqual([{ quote: "I'm claiming $3,850.", note: ANSWER_NOTE }]);
    // The message the guard stopped isn't judged.
    expect(asked.join()).not.toContain("interest and my court costs");
  });

  it("never scores or quotes a message the guard stopped", async () => {
    const answer = "I'm claiming $3,850, the balance on Exhibit 1.";
    const alone = claim([["applicant.amount", answer]]);
    for (const said of ["Should I also ask for interest? I have a letter from last winter.", "I can't take this any more."]) {
      const r = await scoreRound({ caseType: "SMALL_CLAIMS", transcript: claim([["applicant.amount", said, "stopped"], ["applicant.amount", answer]]), exhibits: binder }, fakeModel(() => 1).deps);
      expect(r).toEqual(await scoreRound({ caseType: "SMALL_CLAIMS", transcript: alone, exhibits: binder }, fakeModel(() => 1).deps));
    }
  });

  it("keeps a true note about a photo named with no number, and quotes the words around it", async () => {
    const opening = "I filed because my apartment had no heat for weeks. On November 3 I texted the property manager, that is Exhibit 1. On November 12 I took a photo of the thermostat and it was 15 degrees.";
    const r = await score(transcript([["t6.applicant.why_filed", opening]]), fakeModel(() => 1).deps);
    expect(r.checks.exhibits).toBe(13); // 1 of 2
    expect(r.highlights).toEqual([{ quote: "On November 12 I took a photo of the thermostat and it...", note: EXHIBIT_NOTE }]);
    const spoken = "um so I went to the office and I talked to the manager for a while on november 12 and I showed them the photo on my phone";
    expect((await score(transcript([["t6.applicant.told_landlord", spoken]]), fakeModel(() => 1).deps)).highlights).toContainEqual({
      quote: "...on november 12 and I showed them the photo on my phone",
      note: EXHIBIT_NOTE,
    });
  });

  it("gives an honest \"I don't know\" no note, and its points stay as they were", async () => {
    for (const said of ["I don't remember the exact date.", "I'm not sure, sorry.", "I'd have to check."]) {
      const r = await score(transcript([["t6.applicant.started", said]]), fakeModel(() => 0).deps);
      expect(r.highlights, said).toEqual([]);
      expect([r.checks.dates, r.checks.answers], said).toEqual([0, 0]);
    }
  });

  it("settles a bare \"I don't know\" by rule, and asks the model when there's more to it (SB-132)", async () => {
    const asked = async (said: string) => {
      const model = fakeModel(() => 1);
      const r = await score(transcript([["t6.applicant.landlord_response", said]]), model.deps);
      return [model.asked.length, r.checks.answers, r.highlights.length];
    };
    expect(await asked("I don't know.")).toEqual([0, 0, 0]);
    expect(await asked("um sorry I don't remember")).toEqual([0, 0, 0]);
    expect(await asked("I don't know, maybe they sent someone.")).toEqual([1, 25, 0]);
    expect(await asked("I don't know who came. They fixed it in December.")).toEqual([1, 25, 0]);
  });

  it("says when a date is missing, and only once", async () => {
    const started = async (said: string) => (await score(transcript([["t6.applicant.started", said]]), fakeModel(() => 0).deps)).highlights;
    expect(await started("They never fixed it.")).toEqual([{ quote: "They never fixed it.", note: WHEN_NOTE }]);
    // They said when, but not the date.
    expect(await started("It was the same day I moved in.")).toContainEqual({ quote: "It was the same day I moved in.", note: DATE_NOTE });
    expect(await started("Sometime in November.")).toContainEqual({ quote: "Sometime in November.", note: DATE_NOTE });
    // The same words twice get one note.
    const twice = transcript([["t6.applicant.problem", "It broke a while ago."], ["t6.applicant.effect", "We moved out a while ago."]]);
    expect((await score(twice, fakeModel(() => 1).deps)).highlights).toEqual([{ quote: "a while ago", note: DATE_NOTE }]);
  });

  it("doesn't call a time vague when its date is beside it", async () => {
    const dates = async (said: string) => (await score(transcript([["t6.applicant.told_landlord", said]]), fakeModel(() => 1).deps)).checks.dates;
    expect(await dates("I told them a while ago. It was November 3.")).toBe(25);
    expect(await dates("It was last winter, on November 3.")).toBe(25);
    // How long they've lived there isn't an event with a date.
    expect(await dates("I've lived there for a long time. I texted them on November 3.")).toBe(25);
    expect(await dates("The heat was off for a long time. I texted them on November 3.")).toBe(13);
    // A date for something else doesn't help.
    expect(await dates("The heat went off last winter. I texted them on November 3.")).toBe(13);
  });

  it("asks for no number when the case has no such exhibit", async () => {
    const said = transcript([["t6.applicant.told_landlord", "On November 3 I sent an email."]]);
    const noted = async (titles: string[]) =>
      (await scoreRound({ caseType: "LTB_T6", transcript: said, exhibits: titles.map((title, i) => ({ number: i + 1, title })) }, fakeModel(() => 1).deps)).highlights.length;
    expect(await noted(["Photo of the thermostat", "Follow-up email"])).toBe(1);
    expect(await noted(["Photo of the thermostat", "Heating, November"])).toBe(1); // The second could be the email.
    expect(await noted(["Photo of the thermostat", "Hydro bill"])).toBe(0);
    expect(await noted([])).toBe(0);
  });

  it("keeps the exhibit in mind when a followup asks more about it", async () => {
    const turns: Turn[] = [
      { seq: 1, speaker: "adjudicator", text: "Who made Exhibit 3, and when?", questionId: "t6.questions.exhibit_who" },
      { seq: 2, speaker: "user", text: "My brother." },
      { seq: 3, speaker: "adjudicator", text: "What was the exact date?", questionId: "t6.followup.exact_date" },
      { seq: 4, speaker: "user", text: "He took the photo on November 12, 2026." },
    ];
    expect((await score(turns, fakeModel(() => 1).deps)).checks.exhibits).toBe(25);
  });

  it("takes no question before the opening for evidence", async () => {
    const r = await score(sideOver(transcript([["t6.procedure.exhibits_and_questions", "When do I get to show my photos?"]])), fakeModel(() => 0).deps);
    expect(r).toEqual({ checks: { dates: 25, exhibits: 25, answers: 25, time: 25 }, highlights: [] });
  });

  it("keeps a lead-in with the sentence it belongs to", async () => {
    for (const said of ["Not much. They said someone would come.", "Two things. A rent abatement and my hydro costs.", "All of them. Exhibit 1 is the receipt."]) {
      const { deps, asked } = fakeModel(() => 1);
      await score(transcript([["t6.applicant.landlord_response", said]]), deps);
      expect(asked[0]).toContain(`<<<\nS1: ${said}\n>>>`);
    }
  });
});

describe("documents named without their number (SB-132)", () => {
  const left = (answer: string) => withoutNumber(sentences(answer), ["E1"]).length;

  it.each([
    "I texted the property manager on November 3. That's Exhibit 1.",
    "Exhibit 3 is from November 12. The photo shows 16 degrees.",
    "Exhibit 3 is from November 12. It was 16 degrees. The photo shows it.",
    "The text is Exhibit 1. I sent that text on November 3.",
    "I have three documents. Exhibit 1 is my receipt.",
    // Nothing to number: a verb, a voicemail, or a document that isn't there.
    "I called to report the leak.",
    "I didn't notice the leak until June.",
    "I called the superintendent on November 3 and left a message.",
    "They came in without notice.",
    "I don't have any photos.",
    "They never sent a letter.",
  ])("finds nothing in %j", (said) => expect(left(said)).toBe(0));

  it.each([
    "I sent an email.",
    "That's Exhibit 1. I also sent an email.",
    "Exhibit 1 is my text. The photo shows 16 degrees.",
    "I never got an answer to my email.",
    "My hydro bill doubled.",
    "The documents show it.",
  ])("finds one in %j", (said) => expect(left(said)).toBe(1));
});

describe("dates in words, and honest answers (SB-132)", () => {
  it("reads a date that speech-to-text wrote in words", () => {
    for (const said of ["it started on november third", "the twenty-first of november", "on may first i texted them"]) expect(dateCount(said), said).toBe(1);
    expect(dateCount("you may first tell them")).toBe(0);
  });

  it("knows an honest \"I don't know\" from an answer about someone else", () => {
    for (const said of ["I don't know who made it.", "I can't remember, Your Honour.", "I'm not sure, sorry.", "I'd have to look at it."]) expect(doesntKnow(said), said).toBe(true);
    for (const said of ["They didn't know.", "I know it was November 3.", "She can't remember it."]) expect(doesntKnow(said), said).toBe(false);
  });

  it("knows when \"I don't know\" is all they said", () => {
    for (const said of ["I don't know.", "I don’t remember the exact date.", "I don't know who made it.", "I'm not sure, sorry.", "um I can't remember Your Honour", "No idea."]) expect(onlyDoesntKnow(said), said).toBe(true);
    for (const said of ["I don't know, the city maybe.", "I don't remember, early November.", "I'm not sure what to say.", "I can't remember the last time we slept.", "They didn't know."]) expect(onlyDoesntKnow(said), said).toBe(false);
  });
});

// SB-179: saying only a name used to score 100, because dates and exhibits that never came up counted as full marks.
describe("a round that ends before the person's own side is over (SB-179)", () => {
  const ROUNDS = [
    {
      caseType: "LTB_T6" as const, start: "t6.roll_call.open", questions: "t6.procedure.exhibits_and_questions", opening: "t6.applicant.why_filed",
      next: "t6.respondent.handoff", closing: "t6.closing.tenant", followups: ["t6.followup.which_exhibit", "t6.followup.exact_date", "t6.followup.answer_first"],
      name: "Good morning. I'm Sam Rivera, the tenant.", plain: "There was no heat in my apartment and the landlord took forever to fix it.",
      clear: "I had no heat from November 3 to December 14, 2026. Exhibit 1 is my text to the landlord.",
    },
    {
      caseType: "SMALL_CLAIMS" as const, start: "sc.roll_call.open", questions: "sc.procedure.exhibits_and_questions", opening: "sc.applicant.opening",
      next: "sc.questions.defendant_asks", closing: "sc.closing.plaintiff", followups: ["sc.followup.which_exhibit", "sc.followup.exact_date", "sc.followup.answer_first"],
      name: "Good morning, Your Honour. I'm Sam Rivera, the plaintiff.", plain: "I paid the defendant to redo my kitchen and they never finished it.",
      clear: "I paid the defendant $4,200 on June 2, 2026 to redo my kitchen, and they never finished it. Exhibit 1 is the receipt.",
    },
  ];
  const PAUSED: Turn[] = [{ seq: 0, speaker: "user", text: "I'm not okay." }, { seq: 0, speaker: "adjudicator", text: PAUSE_LINE }];

  describe.each(ROUNDS)("$caseType", ({ caseType, start, questions, opening, next, closing, followups, name, plain, clear }) => {
    const items = getBank(caseType).items;
    const says = (id: string): Turn => {
      const item = items.find((i) => i.id === id)!;
      return { seq: 0, speaker: item.speaker, text: item.fallback ?? item.text, questionId: id };
    };
    /** A question's ID, then what the person said to it. A last ID on its own is a line nobody answered. */
    const round = (...steps: (string | Turn)[]) => steps.map((s): Turn => (typeof s !== "string" ? s : items.some((i) => i.id === s) ? says(s) : { seq: 0, speaker: "user", text: s })).map((t, i) => ({ ...t, seq: i + 1 }));
    const scored = (turns: Turn[], exhibits = [1, 2, 3], deps?: ScoreDeps) => scoreRound({ caseType, transcript: turns, exhibits: exhibits.map((number) => ({ number, title: `E${number}` })) }, deps);
    const points = async (...steps: (string | Turn)[]) => (await scored(round(...steps))).checks;
    const FULL = { dates: 25, exhibits: 25, answers: 25, time: 25 };
    const NEVER_CAME_UP = { ...FULL, dates: 0, exhibits: 0 };

    it("gives 50 for only a name, with no note", async () => {
      expect(await scored(round(start, name))).toEqual({ checks: NEVER_CAME_UP, highlights: [] });
    });

    it("gives 50 for a name and an opening with no date and no exhibit, with no note", async () => {
      expect(await scored(round(start, name, questions, "No, thank you.", opening, plain))).toEqual({ checks: NEVER_CAME_UP, highlights: [] });
    });

    it("gives 100 for an opening with a date and an exhibit number", async () => {
      expect(await points(start, name, questions, "No, thank you.", opening, clear)).toEqual(FULL);
    });

    it("counts each of the two on its own", async () => {
      expect(await points(opening, clear.replace(/ Exhibit 1 .*/, ""))).toEqual({ ...FULL, exhibits: 0 });
      expect(await points(opening, `${plain} Exhibit 1 shows it.`)).toEqual({ ...FULL, dates: 0 });
    });

    it("gives what it always gave once the person's own side is over", async () => {
      expect(await points(start, name, questions, "No, thank you.", opening, plain, next)).toEqual(FULL);
    });

    it("gives what it always gave when the round starts at a later part", async () => {
      expect(await points(closing, "Thank you for hearing me.")).toEqual(FULL);
    });

    it("shows no zeros right after the crisis card, but does when the person went on", async () => {
      expect(await points(start, name, questions, ...PAUSED)).toEqual(FULL);
      expect(await points(start, name, questions, ...PAUSED, "No, thank you.")).toEqual(NEVER_CAME_UP);
    });

    it("takes nothing for exhibits when the case has none", async () => {
      expect((await scored(round(start, name), [])).checks).toEqual({ ...FULL, dates: 0 });
    });

    // Answers have a 25 of their own for a round where nothing is judged. Every line someone can stop at in their own side is.
    it("judges an answer to every question up to then, so none gets its points for nothing", async () => {
      const asked = items.filter((i) => ["roll_call", "procedure", "applicant_case"].includes(i.phase) && i.expects !== "none" && i.id !== questions).map((i) => i.id);
      expect(asked.length).toBeGreaterThan(6);
      const no = fakeModel(() => 0).deps;
      for (const id of asked) expect((await scored(round(id, "The building is old."), [], no)).checks.answers, id).toBe(0);
      for (const id of followups) expect((await scored(round(asked[1], "The building is old.", id, "The building is old."), [], no)).checks.answers, id).toBe(0);
    });
  });

  it("gives nothing for dates and exhibits in the first four answers of a real round without them", async () => {
    // Typed on a phone on Dec 24. "Early November" has no day in it.
    const r = await score(transcript([
      ["t6.roll_call.open", "Hi, I'm Sam Rivera, I'm the tenant."],
      ["t6.procedure.exhibits_and_questions", "No, no questions."],
      ["t6.applicant.why_filed", "The heat in my apartment was off for weeks and the landlord took forever to fix it."],
      ["t6.applicant.started", "Sometime in early November."],
    ]));
    expect(r.checks).toMatchObject({ dates: 0, exhibits: 0, time: 25 });
    expect(r.highlights.map((h) => h.quote)).toEqual(["Sometime in early November."]);
  });
});
