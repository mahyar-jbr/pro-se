// Tests for Nova's part of a turn: followups, landlord positions and answers, with a fake Bedrock.
import type { ConverseCommandInput, ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { describe, expect, it } from "vitest";
import type { AiStep, CaseFacts, Phase, Turn } from "../../api/contract.ts";
import { CANADIAN_SPELLING } from "../src/config.ts";
import type { AiCallLog } from "../src/log.ts";
import { getBank } from "../src/bank.ts";
import { answerTenantQuestion, cutToWords, turnWithModel, type ModelDeps } from "../src/replies.ts";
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

type Kind = "judge" | "already" | "positions" | "answer" | "screen" | "lineCheck" | "crisis" | "atHome" | "afraid";
const kindOf = (input: ConverseCommandInput): Kind => {
  const system = input.system?.[0]?.text ?? "";
  if (system.includes("is someone at their home")) return "atHome"; // the crisis check asks three questions (SB-153, SB-183)
  if (system.includes("is there a person they need to be afraid of")) return "afraid";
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
  screen: () => ({ flag: "none", said: "it" }),
  lineCheck: () => ({ why: "", allow: true }),
  crisis: () => ({ means: "", heard: "none" }),
  atHome: () => ({ means: "", who: "none" }),
  afraid: () => ({ means: "", fear: "none" }),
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
    expect(nova.calls).toEqual(["crisis", "atHome", "afraid", "crisis", "atHome", "afraid"]);
  });

  it("lets the rule guard answer first, with only the crisis check from the model", async () => {
    const nova = fakeNova(ok);
    const { steps } = await play(nova.deps, ["Should I ask for a rent abatement?"]);
    expect(steps[1].guard).toBe("advice_request");
    expect(nova.calls).toEqual(["crisis", "atHome", "afraid"]);
  });
});

describe("the landlord's side", () => {
  const toLandlordSide = Array.from({ length: 8 }, () => "On November 3, 2026, see Exhibit 1.");

  it("uses the positions Nova picks from the bank", async () => {
    const nova = fakeNova({ ...ok, positions: () => ({ ids: ["t6.other.no_access", "t6.other.booked_quickly"], told: 1, fixed: 2 }) });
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
    const nova = fakeNova({ ...ok, positions: () => ({ ids: ["t6.other.you_will_lose"], told: 1, fixed: 2 }) });
    const { steps } = await play(nova.deps, toLandlordSide);
    const side = steps.find((s) => s.replies.some((r) => r.questionId === "t6.respondent.handoff"))!;
    expect(side.replies.map((r) => r.questionId)).toContain("t6.other.fixed_on");
  });

  it("answers the tenant's question in role, cut to 40 words", async () => {
    const long = `You texted the property manager on November 3, 2026. ${"You texted that the heat wasn't working. ".repeat(8)}`;
    const nova = fakeNova({ ...ok, answer: () => ({ facts: [1], text: long, whole: true }) });
    const { steps } = await play(nova.deps, [...toLandlordSide, "Why did it take until December 14 to fix?"]);
    const i = steps.findIndex((s) => s.next?.turn === "question");
    const answer = steps[i + 1].replies[0];
    expect(answer.speaker).toBe("other_side");
    expect(answer.text.startsWith("You texted the property manager on November 3, 2026.")).toBe(true);
    expect(answer.text.split(/\s+/).length).toBeLessThanOrEqual(40);
  });

  it("asks for Canadian spelling when Nova writes the landlord's answer", async () => {
    const systems: string[] = [];
    const nova = fakeNova({
      ...ok,
      answer: (input) => {
        systems.push(input.system?.[0]?.text ?? "");
        return { facts: [2], text: "The heat worked again on December 14, 2026.", whole: true };
      },
    });
    await play(nova.deps, [...toLandlordSide, "Why did it take until December 14 to fix?"]);
    expect(systems.length).toBeGreaterThan(0);
    expect(systems.every((s) => s.includes(CANADIAN_SPELLING))).toBe(true);
  });

  it("replaces an answer that judges the case with a safe one from the bank", async () => {
    const nova = fakeNova({ ...ok, answer: () => ({ facts: [1], text: "Honestly, you will lose this case.", whole: true }) });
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
      const nova = fakeNova({ ...ok, screen: () => ({ flag: "off_topic" }), answer: () => ({ facts: [2], text: "The heat worked again on December 14, 2026.", whole: true }) });
      const { steps } = await play(nova.deps, [question], "respondent_case");
      expect(steps[1].guard).toBeNull();
      expect(steps[1].replies[0]).toEqual({ speaker: "other_side", text: "The heat worked again on December 14, 2026." });
      expect(steps[1].replies[1].questionId).toBe("t6.questions.landlord_asks");
    });

    it("tells the model the person was just invited to ask, and only then", async () => {
      const systems: string[] = [];
      const nova = fakeNova({ ...ok, screen: (input) => (systems.push(input.system?.[0]?.text ?? ""), { flag: "none" }), answer: () => ({ facts: [], text: "", whole: false }) });
      await play(nova.deps, [FAIR[0]], "respondent_case");
      await play(nova.deps, ["What does rent abatement mean?"], "applicant_case");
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
      // One check, for the first: the rules catch the second. The answer written meanwhile is never said.
      expect(nova.calls.filter((kind) => kind === "screen")).toHaveLength(1);
      expect([...advice.replies, ...crisis.replies].map((r) => r.speaker)).not.toContain("other_side");
    });

    it("moves on after 'No, I don't have any questions.', with no made-up answer", async () => {
      const nova = fakeNova({ ...ok, answer: () => ({ facts: [1], text: "You texted us on November 3, 2026.", whole: true }) });
      const { steps } = await play(nova.deps, ["No, I don't have any questions."], "respondent_case");
      expect(steps[1].replies.map((r) => r.questionId)).toEqual(["t6.questions.landlord_asks", "t6.questions.other_contact"]);
      expect(nova.calls).not.toContain("answer");
    });
  });
});

// SB-131: in five plays on the live site, the defendant made up a fact in one. The other side now retells
// what's on file, in words code can check, or says the bank's line for not knowing.
describe("the other side sticks to the case (SB-131)", () => {
  const claim: CaseFacts = {
    caseType: "SMALL_CLAIMS",
    title: "Used laptop (fictional)",
    details: {},
    events: [
      { date: "2026-10-03", what: "The plaintiff buys a used laptop from the defendant for $650 cash." },
      { date: "2026-10-07", what: "The plaintiff messages the defendant that the laptop shuts down.", exhibitNumber: 1 },
    ],
    exhibits: [{ number: 1, title: "Message to the defendant" }],
  };
  const T6 = { facts, unknown: "I'd have to check our records for that. I don't have the details with me today." };
  const SC = { facts: claim, unknown: "I'd have to check my records for that. I don't have the details with me today." };
  type Said = { facts: number[]; text: string; whole?: boolean };

  /** Asks the other side one question. The model gives `said` in turn, and the check on its line gives `allow`. */
  async function ask(c: CaseFacts, said: (Said | Error)[], allow: (line: string) => boolean = () => true, turns: Turn[] = []) {
    const prompts: { kind: Kind; text: string }[] = [];
    let n = 0;
    const deps: ModelDeps = {
      converse: async (input) => {
        const kind = kindOf(input);
        const text = input.messages?.[0]?.content?.[0]?.text ?? "";
        prompts.push({ kind, text });
        if (kind === "lineCheck") {
          const good = allow(text.split("\nLINE:")[1]);
          return tool({ why: good ? "" : "The plaintiff sent it.", allow: good });
        }
        const next = said[Math.min(n++, said.length - 1)];
        if (next instanceof Error) throw next;
        return tool({ whole: true, ...next });
      },
      log: () => {},
    };
    const answer = await answerTenantQuestion(getBank(c.caseType), c, turns, "What happened?", deps);
    const of = (kind: Kind) => prompts.filter((p) => p.kind === kind).map((p) => p.text);
    return { answer, written: of("answer"), checked: of("lineCheck") };
  }

  it("retells the facts it points at, in both kinds of case", async () => {
    const t6 = await ask(facts, [{ facts: [1], text: "On November 3, 2026, you texted us that the heat wasn't working." }]);
    expect(t6.answer).toBe("On November 3, 2026, you texted us that the heat wasn't working.");
    expect(t6.written[0]).toContain("1. November 3, 2026: The tenant texts the property manager that the heat isn't working. (Exhibit 1: Text to the property manager)\n2. December 14, 2026: The heat works again.");
    const sc = await ask(claim, [{ facts: [2], text: "You messaged me on October 7, 2026 that the laptop shuts down." }]);
    expect(sc.answer).toBe("You messaged me on October 7, 2026 that the laptop shuts down.");
  });

  it.each([["T6", T6], ["Small Claims", SC]] as const)("says it doesn't know when no fact holds the answer: %s", async (_name, c) => {
    for (const said of [{ facts: [], text: "" }, { facts: [], text: "Nobody told me." }, { facts: [1], text: " " }]) {
      const { answer, written, checked } = await ask(c.facts, [said]);
      expect([answer, written.length, checked.length]).toEqual([c.unknown, 1, 0]);
    }
  });

  it("gets one more try when it makes something up, told what wasn't there", async () => {
    const { answer, written, checked } = await ask(claim, [
      { facts: [1], text: "You bought the laptop from me as is on October 3, 2026, for $600." },
      { facts: [1], text: "You bought the laptop from me on October 3, 2026, for $650 cash." },
    ]);
    expect(answer).toBe("You bought the laptop from me on October 3, 2026, for $650 cash.");
    expect(written[1]).toContain('Your last answer was: "You bought the laptop from me as is on October 3, 2026, for $600." Leave out these words: as is, $600. Say the same again');
    expect(checked).toHaveLength(1);
  });

  it.each([
    ["T6", T6, "We booked a plumber the same day."],
    ["T6", T6, "You texted us on November 4, 2026 that the heat wasn't working."],
    ["Small Claims", SC, "I've sold a number of used laptops."],
    ["Small Claims", SC, "I sold it to you on October 3rd, so I only had it for a short time before that."],
  ] as const)("falls back when it makes something up twice: %s, %j", async (_name, c, text) => {
    const { answer, written, checked } = await ask(c.facts, [{ facts: [1, 2], text }]);
    expect([answer, written.length, checked.length]).toEqual([c.unknown, 2, 0]);
  });

  it("has the line checked against the facts behind it, with the people named and the timeline to see who is who", async () => {
    const said: Turn[] = [{ seq: 1, speaker: "other_side", text: "I don't agree with the amount the plaintiff is claiming.", questionId: "sc.other.amount_too_high" }];
    const { answer, written, checked } = await ask(claim, [{ facts: [2], text: "I messaged you on October 7, 2026 that the laptop shuts down." }], (line) => !line.includes("the defendant messaged the plaintiff"), said);
    expect(answer).toBe(SC.unknown);
    expect(checked).toHaveLength(2);
    expect(written[1]).toContain("That's wrong: The plaintiff sent it. Answer again");
    expect(written[0]).toContain("\n3. the defendant don't agree with the amount the plaintiff is claiming.\n");
    expect(checked[0]).toBe(
      "CASE: Used laptop (fictional)\nTIMELINE:\n1. October 3, 2026: The plaintiff buys a used laptop from the defendant for $650 cash.\n" +
        "2. October 7, 2026: The plaintiff messages the defendant that the laptop shuts down. (Exhibit 1: Message to the defendant)\n\n" +
        "FACTS:\n1. October 7, 2026: The plaintiff messages the defendant that the laptop shuts down. (Exhibit 1: Message to the defendant)\n\n" +
        "LINE:\n<<<\nthe defendant messaged the plaintiff on October 7, 2026 that the laptop shuts down.\n>>>",
    );
  });

  it("can say a position it has taken again, and nothing about it that's new", async () => {
    const said: Turn[] = [
      { seq: 1, speaker: "other_side", text: "Good morning. I'm the representative for Example Property Management Ltd.", questionId: "t6.roll_call.landlord_present" },
      { seq: 2, speaker: "other_side", text: "We think what the tenant is asking for is too much for what happened.", questionId: "t6.other.amount_too_high" },
      { seq: 3, speaker: "other_side", text: "I'd have to check our records for that. I don't have the details with me today." },
    ];
    const again = "We think what you are asking for is too much for what happened.";
    expect((await ask(facts, [{ facts: [3], text: again }], undefined, said)).answer).toBe(again);
    expect((await ask(facts, [{ facts: [3], text: `${again} Half would be fair.` }], undefined, said)).answer).toBe(T6.unknown);
    expect((await ask(facts, [{ facts: [3], text: again }])).answer).toBe(T6.unknown);
  });

  it("knows its own side by the name in the case, and the person only as the tenant or the plaintiff", async () => {
    const named: CaseFacts = {
      ...claim,
      details: { plaintiffName: "Aisha Khan", defendantName: "QuickHaul Movers Ltd." },
      events: [{ date: "2026-08-02", what: "Aisha Khan emailed QuickHaul with photos of a cracked mirror." }],
    };
    const { answer, written, checked } = await ask(named, [{ facts: [1], text: "You emailed me on August 2, 2026 with photos of a cracked mirror." }]);
    expect(answer).toBe("You emailed me on August 2, 2026 with photos of a cracked mirror.");
    expect(written[0]).toContain("CASE: Used laptop (fictional)\nYOUR SIDE: QuickHaul Movers Ltd.\n\nWHAT YOU KNOW:\n1. August 2, 2026: the plaintiff emailed QuickHaul with photos of a cracked mirror.");
    expect(written.concat(checked).join()).not.toContain("Aisha");
    expect((await ask(claim, [{ facts: [], text: "" }])).written[0]).not.toContain("YOUR SIDE");
  });

  it("says \"the landlord\" when it calls them by name or \"our landlord\", and a defendant never talks about themselves by name", async () => {
    const events = [{ date: "2026-06-27", what: "tony came, said its the compressor" }];
    const said = [{ facts: [1], text: "Our landlord came on June 27, 2026. Tony said it's the compressor." }];
    const t6 = await ask({ ...facts, details: { landlordName: "Tony" }, events }, said);
    expect(t6.answer).toBe("The landlord came on June 27, 2026. The landlord said it's the compressor.");
    const sc = await ask({ ...claim, details: { defendantName: "Tony" }, events }, [{ facts: [1], text: "Tony came on June 27, 2026." }]);
    expect(sc.written[1]).toContain("Leave out these words: tony.");
  });

  it("talks as itself, to the person, and not the way its notes do", async () => {
    const t6 = await ask(facts, [
      { facts: [1], text: "On November 3, 2026, the tenant texted the landlord's side that the heat wasn't working." },
      { facts: [1], text: "On November 3, 2026, you texted us that the heat wasn't working." },
    ]);
    expect(t6.written[1]).toContain("Leave out these words: the landlord's side, the tenant.");
    expect(t6.answer).toBe("On November 3, 2026, you texted us that the heat wasn't working.");
    const sc = await ask(claim, [{ facts: [1], text: "The plaintiff bought it from the defendant on October 3, 2026." }]);
    expect([sc.answer, sc.checked.length]).toEqual([SC.unknown, 0]);
  });

  it("never says what the guard blocks, even when it's on file", async () => {
    const c = { ...claim, events: [{ date: "2026-10-08", what: 'The defendant texts, "You should settle this."' }] };
    const { answer, written, checked } = await ask(c, [{ facts: [1], text: 'On October 8, 2026, I texted, "You should settle this."' }]);
    expect([answer, checked.length]).toEqual([SC.unknown, 0]);
    expect(written[1]).toContain("That's wrong: It breaks a rule above. Answer again");
  });

  it("says when part of the question is still open, within the word limit", async () => {
    const { answer } = await ask(facts, [{ facts: [2], text: "The heat worked again on December 14, 2026.", whole: false }]);
    expect(answer).toBe("The heat worked again on December 14, 2026. I'd have to check our records for the rest.");
    const long = await ask(claim, [{ facts: [2], text: "You messaged me on October 7, 2026 that the laptop shuts down. ".repeat(4), whole: false }]);
    expect(long.answer.endsWith("I'd have to check my records for the rest.")).toBe(true);
    expect(long.answer.split(" ").length).toBeLessThanOrEqual(40);
  });

  it("falls back when the model fails", async () => {
    expect((await ask(facts, [new Error("Timeout")])).answer).toBe(T6.unknown);
  });

  /** The other side's positions, when the model picks these. `offered` gets the list it picks from. */
  async function positions(c: CaseFacts, pick: { ids: string[]; told: number; fixed: number } | Error, offered: string[] = []) {
    const p = c.caseType === "LTB_T6" ? "t6" : "sc";
    const before = c.caseType === "LTB_T6" ? "applicant_case" : "questions";
    const nova = fakeNova({
      ...ok,
      positions: (input) => {
        offered.push(input.messages?.[0]?.content?.[0]?.text?.split("POSITIONS:")[1] ?? "");
        return pick instanceof Error ? pick : { ...pick, ids: pick.ids.map((id) => `${p}.other.${id}`) };
      },
    });
    let step = openRound(c, { startPhase: before });
    const turns: Turn[] = [];
    while (!step.replies.some((r) => r.questionId === `${p}.respondent.handoff`)) {
      step.replies.forEach((r) => turns.push({ seq: turns.length + 1, ...r }));
      step = await turnWithModel(c, { phase: step.phase, turns: [...turns] }, "It was on October 3, 2026, and I made Exhibit 1 on October 3, 2026.", nova.deps);
      turns.push({ seq: turns.length + 1, speaker: "user", text: "It was on October 3, 2026, and I made Exhibit 1 on October 3, 2026." });
    }
    return step.replies.filter((r) => r.questionId?.includes(".other.")).map((r) => r.text);
  }
  const moved: CaseFacts = {
    ...facts,
    events: [{ date: "2026-02-01", what: "I moved into Unit 12." }, { date: "2026-06-09", what: "I emailed the landlord about the leak." }, { date: "2026-11-15", what: "Pest control treated the unit." }],
    exhibits: [],
  };

  it("dates a position by the event that says so, not the first or the last one", async () => {
    expect(await positions(moved, { ids: ["first_told", "amount_too_high"], told: 2, fixed: 0 })).toEqual([
      "Our records show we were first told about the problem on June 9, 2026.",
      "We think what the tenant is asking for is too much for what happened.",
    ]);
    expect(await positions(claim, { ids: ["first_contact"], told: 2, fixed: 0 })).toEqual(["My records show the plaintiff first raised this with me on October 7, 2026."]);
  });

  it("names no date when the event it picks doesn't say so", async () => {
    expect(await positions(moved, { ids: ["first_told"], told: 1, fixed: 0 })).toEqual(["We acted once we were told about the problem."]);
    expect(await positions(claim, { ids: ["first_contact"], told: 1, fixed: 0 })).toEqual(["I dealt with this once the plaintiff raised it with me."]);
  });

  it("says the problem was fixed only when an event says so, and isn't offered it otherwise", async () => {
    const repaired: CaseFacts = { ...moved, events: [...moved.events, { date: "2026-11-20", what: "The leak is repaired." }] };
    const [without, withIt]: string[][] = [[], []];
    await positions(moved, { ids: ["amount_too_high"], told: 2, fixed: 3 }, without);
    expect(without[0]).toContain("t6.other.amount_too_high");
    expect(without[0]).not.toContain("t6.other.fixed_on");
    expect(await positions(repaired, { ids: ["fixed_on"], told: 2, fixed: 4 }, withIt)).toEqual(["The problem was fixed on November 20, 2026."]);
    expect(withIt[0]).toContain("t6.other.fixed_on");
    expect(await positions(repaired, { ids: ["first_told", "fixed_on"], told: 2, fixed: 3 })).toEqual(["Our records show we were first told about the problem on June 9, 2026."]);
  });

  it("works the dates out by rule when the model fails", async () => {
    expect(await positions(moved, new Error("Timeout"))).toEqual([
      "Our records show we were first told about the problem on June 9, 2026.",
      "We booked a technician soon after we heard about it.",
    ]);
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
      positions: brokenFirst(() => ({ ids: ["t6.other.first_told"], told: 1, fixed: 2 })),
      answer: brokenFirst(() => ({ facts: [2], text: "The heat worked again on December 14, 2026.", whole: false })),
      screen: brokenFirst(() => ({ flag: "none", said: "it" })),
      lineCheck: brokenFirst(() => ({ why: "", allow: true })),
      crisis: brokenFirst(() => ({ means: "", heard: "none" })),
      atHome: brokenFirst(() => ({ means: "", who: "none" })),
      afraid: brokenFirst(() => ({ means: "", fear: "none" })),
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
