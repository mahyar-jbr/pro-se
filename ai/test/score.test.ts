// Tests for the Clarity score: each check, Nova's answers verdicts, and nothing about case strength on the card.
import type { ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { describe, expect, it } from "vitest";
import type { ScoreResult, Turn } from "../../api/contract.ts";
import { getBank } from "../src/bank.ts";
import { checkReply, PAUSE_LINE } from "../src/guard.ts";
import { scoreRound, type ScoreDeps } from "../src/score.ts";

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

function fakeNova(reply: (text: string) => unknown) {
  const deps: ScoreDeps = {
    converse: async (input) => {
      const text = input.messages?.[0]?.content?.[0]?.text ?? "";
      const value = reply(text);
      if (value instanceof Error) throw value;
      return {
        output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "answer", input: value as never } }] } },
        usage: { inputTokens: 2000, outputTokens: 60, totalTokens: 2060 },
        stopReason: "tool_use",
        metrics: { latencyMs: 600 },
        $metadata: {},
      } as ConverseCommandOutput;
    },
    log: () => {},
  };
  return deps;
}

describe("answers", () => {
  const turns = transcript([
    ["t6.applicant.problem", "There's no heat."],
    ["t6.applicant.told_landlord", "The building is old."],
  ]);

  it("uses Nova's verdict for each question", async () => {
    const deps = fakeNova((text) => {
      const ids = [...text.matchAll(/#(\d+) QUESTION/g)].map((m) => Number(m[1]));
      return { verdicts: [{ i: ids[0], answered: "yes" }, { i: ids[1], answered: "no" }] };
    });
    const r = await score(turns, deps);
    expect(r.checks.answers).toBe(13); // (1 + 0) / 2
    expect(r.highlights[0]).toEqual({
      quote: "The building is old.",
      note: "Your first sentence didn't answer the question. Lead with the answer, then add the rest.",
    });
  });

  it("falls back to rules when Nova fails", async () => {
    const r = await score(turns, fakeNova(() => new Error("ThrottlingException")));
    // Rules: "when ... how?" with no date gets no; the other gets yes.
    expect(r.checks.answers).toBe(13);
  });

  it("works with no model at all", async () => {
    expect((await score(turns)).checks.answers).toBe(13);
  });

  it("keeps the model's verdict for which exhibit, with the rules only as the fallback", async () => {
    const which = transcript([["t6.followup.which_exhibit", "The third one, the photo of the ceiling."]]);
    let seen = "";
    const deps = fakeNova((text) => {
      seen = text;
      return { verdicts: [{ i: 1, answered: "yes" }] };
    });
    expect((await score(which, deps)).checks.answers).toBe(25);
    expect(seen).toContain("Which exhibit shows that?");
    // Rules alone don't read "the third one" as a number.
    expect((await score(which)).checks.answers).toBeLessThan(25);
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
  const pushy = fakeNova((text) => {
    const ids = [...text.matchAll(/#(\d+) QUESTION/g)].map((m) => Number(m[1]));
    return {
      verdicts: ids.map((i) => ({ i, answered: "no" })),
      note: "You have a strong case and will likely win.",
      highlights: [{ quote: "x", note: "Strong case!" }],
    };
  });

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
    const templates = [
      "Your first sentence didn't answer the question. Lead with the answer, then add the rest.",
      "Start your opening with the problem your application is about.",
      "Give the date instead, for example the day and the month.",
      "You were asked when. Start with the date.",
      'Name it by its exhibit number, for example "Exhibit 3".',
    ];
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
  /** A fake model that keeps the prompt and answers each numbered question in turn. */
  const asking = (answers: string[]) => {
    const seen: string[] = [];
    const deps = fakeNova((text) => {
      seen.push(text);
      const ns = [...text.matchAll(/#(\d+) QUESTION/g)].map((m) => Number(m[1]));
      return { verdicts: ns.map((i, k) => ({ i, answered: answers[k] ?? "yes" })).reverse() };
    });
    return { deps, seen };
  };

  it("doesn't read 'When you mention a document' as a question about when", async () => {
    const r = await score(feRound);
    expect(r.checks.dates).toBe(25);
    expect(r.highlights.some((h) => h.note === "You were asked when. Start with the date.")).toBe(false);
  });

  it("asks the model about every answer with its own question, roll call and procedure included", async () => {
    const { deps, seen } = asking(["yes", "yes", "yes", "yes", "yes", "partly"]);
    const r = await score(feRound, deps);
    const blocks = seen[0].split("\n\n");
    expect(blocks).toHaveLength(6);
    expect(blocks[0]).toMatch(/^#1 QUESTION: .*Who is here for the tenant\?\nANSWER:\n<<<\nI'm Sam Rivera, the tenant\.\n>>>$/);
    expect(blocks[1]).toMatch(/^#2 QUESTION: .*Do you have any questions before we start\?\nANSWER:\n<<<\nNo, I don't have any questions\.\n>>>$/);
    expect(blocks[5]).toMatch(/^#6 QUESTION: When did you first tell the landlord about the problem, and how\?/);
    // Five yes and one partly, matched by number even when the model answers out of order.
    expect(r.checks.answers).toBe(23);
    expect(r.highlights.some((h) => h.note.startsWith("Your first sentence"))).toBe(false);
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
    const { deps, seen } = asking(["no", "yes"]);
    await score(turns, deps);
    expect(seen[0]).toContain("#2 QUESTION: When did the problem start?\nANSWER:\n<<<\nIt started on November 3, 2026.");
    expect(seen[0]).not.toContain("QUESTION: Let me ask that again");
  });

  it("skips a short opener before the answer", async () => {
    for (const said of ["Okay. It started on November 3, 2026.", "Yes. It started on November 3, 2026.", "Thank you. It started on November 3, 2026."]) {
      expect((await score(transcript([["t6.applicant.started", said]]))).checks.answers).toBe(25);
    }
    const { deps } = asking(["no"]);
    const r = await score(transcript([["t6.applicant.problem", "Okay. The building is old."]]), deps);
    expect(r.highlights[0]).toEqual({
      quote: "The building is old.",
      note: "Your first sentence didn't answer the question. Lead with the answer, then add the rest.",
    });
  });

  it("keeps 'Nov. 3' and 'Ms. Rivera' inside their sentence", async () => {
    const r = await score(transcript([["t6.applicant.told_landlord", "I texted Ms. Rivera on Nov. 3, 2026. That's Exhibit 1."]]));
    expect(r.checks.answers).toBe(25);
    expect(r.checks.dates).toBe(25);
  });

  it("doesn't judge the tenant's own questions for the landlord's side", async () => {
    const { deps, seen } = asking(["yes"]);
    const r = await score(
      transcript([
        ["t6.applicant.problem", "There's no heat."],
        ["t6.respondent.tenant_questions", "Why did it take six weeks to fix?"],
      ]),
      deps,
    );
    expect([...seen[0].matchAll(/#\d+ QUESTION/g)]).toHaveLength(1);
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
    const r = await score(transcript([["t6.applicant.why_filed", "My name is Sam Rivera, and I live in Unit 4 at 88 Example Avenue."]]));
    expect(r.checks.answers).toBe(0);
    expect(r.highlights[0]).toEqual({ quote: "My name is Sam Rivera, and I live in Unit 4 at...", note: "Start your opening with the problem your application is about." });
  });

  it("gives half when the problem comes only after the first sentence", async () => {
    const r = await score(transcript([["t6.applicant.why_filed", "I'm Sam Rivera. The heat in my unit was off for six weeks."]]));
    expect(r.checks.answers).toBe(13);
  });

  it("marks the opening for the model, and keeps 'Lead with the answer' for pointed questions", async () => {
    let system = "";
    let text = "";
    const deps = fakeNova((t) => {
      text = t;
      return { verdicts: [{ i: 1, answered: "yes" }, { i: 2, answered: "no" }] };
    });
    const converse = deps.converse;
    deps.converse = async (input) => {
      system = input.system?.map((b) => ("text" in b ? b.text : "")).join(" ") ?? "";
      return converse(input);
    };
    const r = await score(transcript([["t6.applicant.why_filed", STORY], ["t6.applicant.problem", "The building is old."]]), deps);
    expect(text).toMatch(/^#1 QUESTION \(opening statement\): /);
    expect(text).toContain("#2 QUESTION: What exactly is the problem in the unit?");
    expect(system).toContain("A question marked (opening statement) asks why they filed");
    expect(system).toContain("Never judge whether it is true, strong, convincing or good for their case.");
    expect(r.highlights[0]?.note).toBe("Your first sentence didn't answer the question. Lead with the answer, then add the rest.");
  });
});

// SB-127: answers from FE's guest rounds on the live site, Dec 22, that lost points they had earned.
describe("fair answers keep their points (SB-127)", () => {
  const WHEN_NOTE = "You were asked when. Start with the date.";
  const verdicts = (answered: string) => fakeNova((text) => ({ verdicts: [...text.matchAll(/#(\d+) QUESTION/g)].map((m) => ({ i: Number(m[1]), answered })) }));

  it.each(["Yes, it is still cold.", "Yes, it is still cold. We use space heaters.", "No, it stopped on December 14."])(
    "gives %j full marks for dates and answers, whatever the model says",
    async (said) => {
      for (const deps of [undefined, verdicts("yes"), verdicts("partly"), verdicts("no")]) {
        const r = await score(transcript([["t6.applicant.still_happening", said]]), deps);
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
    let system = "";
    const deps: ScoreDeps = { converse: async (input) => ((system = input.system?.[0]?.text ?? ""), verdicts("yes").converse(input)), log: () => {} };
    await score(transcript([["t6.applicant.still_happening", "Yes."]]), deps);
    expect(system).toContain("A part of the question that starts with If needs an answer only when it applies");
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
  const paused = (turns: Turn[], answer: number) => {
    const at = turns.findIndex((_t, i) => turns.slice(0, i + 1).filter((t) => t.speaker === "user").length === answer + 1);
    return [...turns.slice(0, at), { seq: 0, speaker: "user" as const, text: SAID }, PAUSE, ...turns.slice(at)].map((t, i) => ({ ...t, seq: i + 1 }));
  };

  it.each([0, 1, 2, 3, 4])("score nothing and aren't quoted, at answer %i, and the next answer still counts", async (answer) => {
    for (const round of [round1, round3]) {
      expect(await score(paused(round, answer))).toEqual(await score(round));
      const seen: string[] = [];
      const deps = fakeNova((text) => {
        seen.push(text);
        return { verdicts: [...text.matchAll(/#(\d+) QUESTION/g)].map((m) => ({ i: Number(m[1]), answered: m[1] === "2" ? "no" : "yes" })) };
      });
      expect(await score(paused(round, answer), deps)).toEqual(await score(round, deps));
      expect(seen[0]).toBe(seen[1]); // the model gets the same questions and answers, and never sees those words
      expect(seen[0]).not.toContain("I don't want to live");
    }
  });

  it("score nothing when they're the last words of the round", async () => {
    const asked = transcript([["t6.applicant.told_landlord", "unused"]])[0];
    expect(await score([...round3, asked, { seq: 0, speaker: "user", text: SAID }, PAUSE])).toEqual(await score(round3));
  });
});
