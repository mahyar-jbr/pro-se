// Tests for Nova's part of a turn: followups, landlord positions and answers, with a fake Bedrock.
import type { ConverseCommandInput, ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { describe, expect, it } from "vitest";
import type { AiStep, CaseFacts, Phase, Turn } from "../../api/contract.ts";
import { CANADIAN_SPELLING } from "../src/config.ts";
import type { AiCallLog } from "../src/log.ts";
import { cutToWords, turnWithModel, type ModelDeps } from "../src/replies.ts";
import { openRound } from "../src/hearing.ts";

const facts: CaseFacts = {
  caseType: "LTB_T6",
  title: "No heat in Unit 4 (sample case)",
  details: { landlordName: "Example Property Management Ltd." },
  events: [
    { date: "2026-11-03", what: "The tenant texts the property manager that the heat isn't working.", exhibitNumber: 1 },
    { date: "2026-12-14", what: "The heat works again." },
  ],
  exhibits: [{ number: 1, title: "Text to the property manager" }],
};

type Kind = "judge" | "already" | "positions" | "answer" | "screen" | "lineCheck" | "crisis" | "atHome";
const kindOf = (input: ConverseCommandInput): Kind => {
  const system = input.system?.[0]?.text ?? "";
  if (system.includes("is someone at their home")) return "atHome"; // the crisis check asks two questions (SB-153)
  if (system.includes("crisis lines")) return "crisis";
  if (system.includes("You check one thing")) return "judge";
  if (system.includes("has already answered, so they don't have to say the same thing twice.")) return "already";
  if (system.includes("Pick the one or two positions")) return "positions";
  if (system.includes("You screen one message")) return "screen";
  if (system.includes("You check one line")) return "lineCheck";
  return "answer";
};
// The Nova guard lets everything through, and nothing is answered ahead of time, unless a test says otherwise.
const guardDefaults: Partial<Record<Kind, (input: ConverseCommandInput) => unknown>> = {
  already: () => ({ questions: [] }),
  screen: () => ({ flag: "none" }),
  lineCheck: () => ({ allow: true }),
  crisis: () => ({ means: "", heard: "none" }),
  atHome: () => ({ means: "", who: "none" }),
};

function tool(input: unknown): ConverseCommandOutput {
  return {
    output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "answer", input: input as never } }] } },
    usage: { inputTokens: 900, outputTokens: 30, totalTokens: 930 },
    stopReason: "tool_use",
    metrics: { latencyMs: 400 },
    $metadata: {},
  } as ConverseCommandOutput;
}

/** A fake Bedrock: each kind of call gets the scripted answer (or error). */
function fakeNova(script: Partial<Record<Kind, (input: ConverseCommandInput) => unknown>>) {
  const calls: Kind[] = [];
  const logs: AiCallLog[] = [];
  const deps: ModelDeps = {
    converse: async (input) => {
      const kind = kindOf(input);
      calls.push(kind);
      const answer = (script[kind] ?? guardDefaults[kind])?.(input);
      if (answer instanceof Error) throw answer;
      return tool(answer ?? {});
    },
    log: (e) => logs.push(e),
  };
  return { deps, calls, logs };
}

const ok = { judge: () => ({ answered: "yes", missing: "none" }) };

/** Plays turns the way the route does, starting from `startPhase`. */
async function play(deps: ModelDeps, answers: string[], startPhase: Phase = "applicant_case") {
  const turns: Turn[] = [];
  const steps: AiStep[] = [];
  const save = (s: AiStep) => {
    steps.push(s);
    s.replies.forEach((r) => turns.push({ seq: turns.length + 1, ...r }));
  };
  save(openRound(facts, { startPhase }));
  for (const text of answers) {
    if (steps.at(-1)!.roundDone) break;
    const step = await turnWithModel(facts, { phase: steps.at(-1)!.phase, turns: [...turns] }, text, deps);
    turns.push({ seq: turns.length + 1, speaker: "user", text });
    save(step);
  }
  return { steps, turns };
}

describe("cutToWords", () => {
  it("leaves short replies alone", () => {
    expect(cutToWords("We sent someone on November 10.")).toBe("We sent someone on November 10.");
  });
  it("cuts at the end of a sentence", () => {
    const long = `First sentence here. ${"word ".repeat(45)}end.`;
    expect(cutToWords(long)).toBe("First sentence here.");
  });
  it("cuts a single long sentence at 40 words and ends it", () => {
    const out = cutToWords("word ".repeat(60));
    expect(out.split(" ")).toHaveLength(40);
    expect(out.endsWith(".")).toBe(true);
    expect(cutToWords(`${"word ".repeat(39)}Nov. 10 came and went`)).toMatch(/word Nov\.$/);
  });
  // An answer with "$2,400.00" came out as "$2,400. 00", on screen and in the text the voice reads.
  it("keeps amounts, decimals, times and addresses whole (SB-143)", () => {
    for (const text of [
      "You paid me $2,400.00 on August 4, 2026.",
      "The invoice was for $1,850.50. You never paid it.",
      "It was 15.5 degrees at 9 a.m. We sent a technician.",
      "We wrote back from office@example.com on November 10.",
      'Your text said "No heat." We booked someone that day.',
    ]) {
      expect(cutToWords(text), text).toBe(text);
    }
  });
  it("cuts between sentences, never inside an amount, a quote, a date or a name (SB-143)", () => {
    const rest = `We ${"really ".repeat(38)}did.`;
    for (const first of ["You paid me $2,400.00.", 'Your text said "No heat."', "We came on Nov. 10 with Ms. Rivera."]) {
      expect(cutToWords(`${first} ${rest}`), first).toBe(first);
    }
  });
});

describe("followups", () => {
  it("asks for the exact date when the answer misses it, then moves on without asking again", async () => {
    const nova = fakeNova({ judge: () => ({ answered: "no", missing: "date" }) });
    const { steps } = await play(nova.deps, ["The heat stopped.", "It was a while ago.", "Around November 3, 2026."]);
    // Opening (why filed) gets judged first, then "what exactly is the problem".
    const followup = steps.find((s) => s.replies[0]?.questionId === "t6.followup.exact_date")!;
    expect(followup.replies).toHaveLength(1);
    expect(followup.next).toEqual({ turn: "answer", timeLimitSec: 60 });
    // The turn after a followup isn't judged again, and the hearing moves to the next question.
    const after = steps[steps.indexOf(followup) + 1];
    expect(after.replies[0].questionId).toMatch(/^t6\.applicant\./);
    expect(nova.calls.filter((c) => c === "judge")).toHaveLength(2);
  });

  it("asks for the exhibit number when evidence is mentioned without one", async () => {
    const nova = fakeNova({ judge: () => ({ answered: "partly", missing: "exhibit" }) });
    const { steps } = await play(nova.deps, ["I have a photo of the thermostat."]);
    expect(steps[1].replies[0].text).toBe("Which exhibit shows that?");
  });

  it("moves on without a followup when Nova fails", async () => {
    const nova = fakeNova({ judge: () => new Error("ThrottlingException") });
    const { steps } = await play(nova.deps, ["The heat stopped on November 3, 2026."]);
    expect(steps[1].replies[0].questionId).toBe("t6.applicant.problem");
    expect(nova.logs.find((l) => l.job === "followup")).toMatchObject({ outcome: "fallback" });
  });

  it("asks Nova only the crisis check at roll call and the procedure", async () => {
    const nova = fakeNova(ok);
    await play(nova.deps, ["I'm the tenant.", "No questions."], "roll_call");
    expect(nova.calls).toEqual(["crisis", "atHome", "crisis", "atHome"]);
  });

  it("lets the rule guard answer first, with only the crisis check from the model", async () => {
    const nova = fakeNova(ok);
    const { steps } = await play(nova.deps, ["Should I ask for a rent abatement?"]);
    expect(steps[1].guard).toBe("advice_request");
    expect(nova.calls).toEqual(["crisis", "atHome"]);
  });
});

describe("the landlord's side", () => {
  const toLandlordSide = Array.from({ length: 8 }, () => "On November 3, 2026, see Exhibit 1.");

  it("uses the positions Nova picks from the bank", async () => {
    const nova = fakeNova({ ...ok, positions: () => ({ ids: ["t6.other.no_access", "t6.other.booked_quickly"] }) });
    const { steps } = await play(nova.deps, toLandlordSide);
    const side = steps.find((s) => s.replies.some((r) => r.questionId === "t6.respondent.handoff"))!;
    expect(side.replies.map((r) => r.questionId)).toEqual([
      "t6.respondent.handoff",
      "t6.other.no_access",
      "t6.other.booked_quickly",
      "t6.respondent.tenant_questions",
    ]);
  });

  it("falls back to the code's picks when Nova names positions that don't exist", async () => {
    const nova = fakeNova({ ...ok, positions: () => ({ ids: ["t6.other.you_will_lose"] }) });
    const { steps } = await play(nova.deps, toLandlordSide);
    const side = steps.find((s) => s.replies.some((r) => r.questionId === "t6.respondent.handoff"))!;
    expect(side.replies.map((r) => r.questionId)).toContain("t6.other.fixed_on");
  });

  it("answers the tenant's question in role, cut to 40 words", async () => {
    const long = `We booked a technician on November 10, 2026. ${"We also checked the boiler and the vents and the pipes. ".repeat(6)}`;
    const nova = fakeNova({ ...ok, answer: () => ({ text: long }) });
    const { steps } = await play(nova.deps, [...toLandlordSide, "Why did it take until December 14 to fix?"]);
    const i = steps.findIndex((s) => s.next?.turn === "question");
    const answer = steps[i + 1].replies[0];
    expect(answer.speaker).toBe("other_side");
    expect(answer.text.startsWith("We booked a technician on November 10, 2026.")).toBe(true);
    expect(answer.text.split(/\s+/).length).toBeLessThanOrEqual(40);
  });

  it("asks for Canadian spelling when Nova writes the landlord's answer", async () => {
    const systems: string[] = [];
    const nova = fakeNova({
      ...ok,
      answer: (input) => {
        systems.push(input.system?.[0]?.text ?? "");
        return { text: "We booked a technician on November 10, 2026." };
      },
    });
    await play(nova.deps, [...toLandlordSide, "Why did it take until December 14 to fix?"]);
    expect(systems.length).toBeGreaterThan(0);
    expect(systems.every((s) => s.includes(CANADIAN_SPELLING))).toBe(true);
  });

  it("replaces an answer that judges the case with a safe one from the bank", async () => {
    const nova = fakeNova({ ...ok, answer: () => ({ text: "Honestly, you will lose this case." }) });
    const { steps } = await play(nova.deps, [...toLandlordSide, "Why did it take so long?"]);
    const i = steps.findIndex((s) => s.next?.turn === "question");
    expect(steps[i + 1].replies[0].text).toBe("I'd have to check our records for that. I don't have the details with me today.");
  });
});

// SB-127: moments from FE's guest rounds on the live site, Dec 22. The fake model gives the verdicts
// the live one gave that day, so each of these fails on the code from before.
describe("fair answers are treated fairly (SB-127)", () => {
  const STILL = "Is the problem still happening today? If it stopped, on what date?";
  type Verdict = { answered: "yes" | "partly" | "no"; missing: "date" | "exhibit" | "detail" | "none" };
  const messageOf = (input: ConverseCommandInput) => input.messages?.[0]?.content?.[0]?.text ?? "";
  /** The verdict for one question, "yes" for the rest. */
  const judging = (question: string, verdict: Verdict) => ({
    judge: (input: ConverseCommandInput) => (messageOf(input).includes(question) ? verdict : { answered: "yes", missing: "none" }),
  });
  /** What came back after `answer` to "Is the problem still happening today?". */
  const afterStillHappening = async (answer: string, verdict: Verdict) => {
    const nova = fakeNova(judging(STILL, verdict));
    const said = "The heat went off on November 3, 2026. That's in Exhibit 1.";
    const { steps } = await play(nova.deps, [said, said, said, said, said, answer]);
    expect(steps[5].replies[0].text).toBe(STILL);
    return steps[6].replies[0].questionId;
  };
  const WRONG: Verdict[] = [
    { answered: "no", missing: "date" },
    { answered: "partly", missing: "date" },
    { answered: "no", missing: "detail" },
    { answered: "partly", missing: "none" },
  ];

  it.each(WRONG)("takes 'Yes, it is still cold.' as a full answer when the model says %j", async (verdict) => {
    expect(await afterStillHappening("Yes, it is still cold.", verdict)).toBe("t6.applicant.effect");
    expect(await afterStillHappening("Yes, it is still cold. We use space heaters.", verdict)).toBe("t6.applicant.effect");
  });

  it.each(WRONG)("doesn't ask for the date again after 'No, it stopped on December 14.' when the model says %j", async (verdict) => {
    expect(await afterStillHappening("No, it stopped on December 14.", verdict)).toBe("t6.applicant.effect");
  });

  it("still asks for the date when the problem stopped and no date is given", async () => {
    expect(await afterStillHappening("No, it stopped.", { answered: "partly", missing: "date" })).toBe("t6.followup.exact_date");
  });

  it("still asks which exhibit when a photo is named without its number", async () => {
    const verdict: Verdict = { answered: "partly", missing: "exhibit" };
    expect(await afterStillHappening("Yes, it is still cold. I have a photo.", verdict)).toBe("t6.followup.which_exhibit");
  });

  it("never asks for a date or an exhibit number the answer already gives", async () => {
    const told = "When did you first tell the landlord about the problem, and how?";
    const said = "I texted the property manager on November 3. That text is Exhibit 1.";
    for (const verdict of [{ answered: "partly", missing: "date" }, { answered: "no", missing: "date" }, { answered: "partly", missing: "exhibit" }] as Verdict[]) {
      const nova = fakeNova(judging(told, verdict));
      const { steps } = await play(nova.deps, [said, said, said, said]);
      expect(steps[3].replies[0].text).toBe(told);
      expect(steps[4].replies[0].questionId).toBe("t6.applicant.landlord_response");
    }
  });

  it("asks again only when an answer misses the question, not when it answers part of it", async () => {
    const told = "When did you first tell the landlord about the problem, and how?";
    const afterTold = async (answer: string, verdict: Verdict) => {
      const said = "The heat went off on November 3, 2026. That's in Exhibit 1.";
      const { steps } = await play(fakeNova(judging(told, verdict)).deps, [said, said, said, answer]);
      expect(steps[3].replies[0].text).toBe(told);
      return steps[4].replies[0].questionId;
    };
    // "Please answer the question first" is unfair to someone who just did.
    expect(await afterTold("On November 3.", { answered: "partly", missing: "detail" })).toBe("t6.applicant.landlord_response");
    expect(await afterTold("On November 3.", { answered: "partly", missing: "none" })).toBe("t6.applicant.landlord_response");
    expect(await afterTold("They never listen to me.", { answered: "no", missing: "detail" })).toBe("t6.followup.answer_first");
    expect(await afterTold("They never listen to me.", { answered: "no", missing: "none" })).toBe("t6.followup.answer_first");
    expect(await afterTold("I sent a text.", { answered: "partly", missing: "date" })).toBe("t6.followup.exact_date");
  });

  // Dev replays, Dec 22: each of these fair answers got "Let me ask that again" or "Which exhibit shows that?".
  it("moves on when the answer gives what was asked, whatever the model says", async () => {
    const claim: CaseFacts = { ...facts, caseType: "SMALL_CLAIMS" };
    const next = async (caseFacts: CaseFacts, phase: Phase, question: string, id: string, answer: string, verdict: Verdict) => {
      const turns: Turn[] = [{ seq: 1, speaker: "adjudicator", text: question, questionId: id }];
      return (await turnWithModel(caseFacts, { phase, turns }, answer, fakeNova(judging("", verdict)).deps)).replies[0].questionId;
    };
    const opening = ["Let's begin with the plaintiff. Please give your opening statement.", "sc.applicant.opening"] as const;
    for (const said of ["This claim is about a deposit I paid for a kitchen renovation.", "I'm claiming $2,400 from the defendant.", "I lent the defendant my bike and they won't give it back."]) {
      expect(await next(claim, "applicant_case", ...opening, said, { answered: "no", missing: "detail" }), said).toBe("sc.applicant.oath");
    }
    expect(await next(claim, "applicant_case", ...opening, "Where do I start.", { answered: "no", missing: "detail" })).toBe("sc.followup.answer_first");
    // Which documents show it is a question of its own in Small Claims, so the opening isn't stopped for a number.
    expect(await next(claim, "applicant_case", ...opening, "I'm claiming $2,400, and I have the receipt.", { answered: "partly", missing: "exhibit" })).toBe("sc.applicant.oath");
    const filed = ["Let's begin with the tenant. Please tell me why you filed this application.", "t6.applicant.why_filed"] as const;
    expect(await next(facts, "applicant_case", ...filed, "The heat was off, and I have a photo.", { answered: "partly", missing: "exhibit" })).toBe("t6.followup.which_exhibit");
    expect(await next(facts, "applicant_case", ...filed, "This is about the mould in my bathroom.", { answered: "no", missing: "none" })).toBe("t6.applicant.problem");

    const when = ["When did it happen?", "sc.applicant.when"] as const;
    const dates = "I paid the deposit on August 4, 2026, and the work was supposed to start on September 8, 2026.";
    for (const missing of ["detail", "date", "none"] as const) expect(await next(claim, "applicant_case", ...when, dates, { answered: "no", missing })).toBe("sc.applicant.defendant_part");
    expect(await next(claim, "applicant_case", ...when, "The defendant never came.", { answered: "no", missing: "date" })).toBe("sc.followup.exact_date");

    // The question names the exhibit, so its number isn't missing.
    const who = ["Who made Exhibit 2, and when?", "t6.questions.exhibit_who"] as const;
    expect(await next(facts, "questions", ...who, "The property manager wrote it on November 10, 2026.", { answered: "partly", missing: "exhibit" })).toBe("t6.closing.tenant");
    expect(await next(facts, "questions", ...who, "It shows there was no heat.", { answered: "no", missing: "exhibit" })).toBe("t6.followup.answer_first");
  });

  it("asks again when the answer is about another exhibit than the one asked about", async () => {
    const stock = "Yes, that is right. It is in Exhibit 4 from November 17.";
    const ask = async (question: string, id: string, verdict: Verdict) => {
      const turns: Turn[] = [{ seq: 1, speaker: "adjudicator", text: question, questionId: id }];
      return (await turnWithModel(facts, { phase: "questions", turns }, stock, fakeNova(judging("Exhibit 1", verdict)).deps)).replies[0].text;
    };
    expect(await ask("I have a question for the tenant. What is the date on Exhibit 1?", "t6.questions.exhibit_date", { answered: "no", missing: "date" })).toBe(
      "What was the exact date?",
    );
    // They did name an exhibit, so "Which exhibit shows that?" would sound like nobody listened.
    for (const verdict of [{ answered: "no", missing: "exhibit" }, { answered: "partly", missing: "detail" }] as Verdict[]) {
      expect(await ask("Who made Exhibit 1, and when?", "t6.questions.exhibit_who", verdict)).toBe(
        "Let me ask that again. Please answer the question first, then add anything else.",
      );
    }
  });

  describe("questions for the landlord's side", () => {
    const FAIR = ["Why did the technician not come?", "Why did it take until December 14 to fix the heat?"];

    it.each(FAIR)("lets the landlord's side answer %j even when the model calls it off topic", async (question) => {
      const nova = fakeNova({ ...ok, screen: () => ({ flag: "off_topic" }), answer: () => ({ text: "I'd have to check our records for that." }) });
      const { steps } = await play(nova.deps, [question], "respondent_case");
      expect(steps[1].guard).toBeNull();
      expect(steps[1].replies[0]).toEqual({ speaker: "other_side", text: "I'd have to check our records for that." });
      expect(steps[1].replies[1].questionId).toBe("t6.questions.landlord_asks");
    });

    it("tells the model the person was just invited to ask, and only then", async () => {
      const systems: string[] = [];
      const nova = fakeNova({ ...ok, screen: (input) => (systems.push(input.system?.[0]?.text ?? ""), { flag: "none" }), answer: () => ({ text: "We booked a technician." }) });
      await play(nova.deps, [FAIR[0]], "respondent_case");
      await play(nova.deps, ["Can you repeat the question?"], "applicant_case");
      expect(systems).toHaveLength(2);
      expect(systems[0]).toContain("The adjudicator just asked if they have any questions for the landlord's representative.");
      expect(systems[1]).not.toContain("just asked if they have any questions");
    });

    it("keeps the advice and crisis rules as they are", async () => {
      const nova = fakeNova({ ...ok, screen: () => ({ flag: "advice_request" }) });
      const advice = (await play(nova.deps, ["Is it worth pushing for more money?"], "respondent_case")).steps[1];
      expect(advice).toMatchObject({ guard: "advice_request", referral: { kind: "legal_help" } });
      const crisis = (await play(nova.deps, ["I'm thinking about hurting myself."], "respondent_case")).steps[1];
      expect(crisis).toMatchObject({ guard: "distress", referral: { kind: "crisis" } });
      expect(nova.calls.filter((c) => c !== "crisis" && c !== "atHome")).toEqual(["screen"]);
    });

    it("moves on after 'No, I don't have any questions.', with no made-up answer", async () => {
      const nova = fakeNova({ ...ok, answer: () => ({ text: "We stand by our records." }) });
      const { steps } = await play(nova.deps, ["No, I don't have any questions."], "respondent_case");
      expect(steps[1].replies.map((r) => r.questionId)).toEqual(["t6.questions.landlord_asks", "t6.questions.other_contact"]);
      expect(nova.calls).not.toContain("answer");
    });
  });
});

describe("50 turns", () => {
  it("stays schema-valid when every first answer from Nova is broken and the retry works", async () => {
    // Counted for each kind of call, because several kinds run side by side.
    const brokenFirst = (good: () => unknown) => {
      let attempt = 0;
      return () => (attempt++ % 2 === 0 ? { nonsense: true } : good());
    };
    const nova = fakeNova({
      judge: brokenFirst(() => ({ answered: "yes", missing: "none" })),
      already: brokenFirst(() => ({ questions: [] })),
      positions: brokenFirst(() => ({ ids: ["t6.other.first_told"] })),
      answer: brokenFirst(() => ({ text: "We responded as soon as we could." })),
      screen: brokenFirst(() => ({ flag: "none" })),
      lineCheck: brokenFirst(() => ({ allow: true })),
      crisis: brokenFirst(() => ({ means: "", heard: "none" })),
      atHome: brokenFirst(() => ({ means: "", who: "none" })),
    });
    let userTurns = 0;
    while (userTurns < 50) {
      const { steps, turns } = await play(nova.deps, Array.from({ length: 20 }, () => "On November 3, 2026, see Exhibit 1."));
      userTurns += turns.filter((t) => t.speaker === "user").length;
      for (const s of steps) {
        expect(s.roundDone || s.replies.length > 0).toBe(true);
        for (const r of s.replies) {
          expect(r.text).not.toMatch(/[{}]/);
          expect(r.text.split(/\s+/).length).toBeLessThanOrEqual(40);
        }
      }
    }
    expect(nova.logs.length).toBeGreaterThan(0);
    expect(nova.logs.every((l) => l.outcome === "ok" && l.attempts === 2)).toBe(true);
  });
});
