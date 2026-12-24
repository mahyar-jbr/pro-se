// Small Claims rounds (SB-104): the bank's format and order, a whole trial from saved turns,
// the defendant's side, the guard's Small Claims lines and referral, the model prompts' roles,
// and the scorer's four checks on a trial transcript.
import { execFileSync } from "node:child_process";
import type { ConverseCommandInput, ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { describe, expect, it } from "vitest";
import type { AiStep, CaseFacts, Phase, Turn } from "../../api/contract.ts";
import { getBank, sequenceOf } from "../src/bank.ts";
import { checkInput, checkReply, GUARD_LINES, referralFor, SMALL_CLAIMS_REFERRAL_TEXT } from "../src/guard.ts";
import { openRound, turn } from "../src/hearing.ts";
import { turnWithModel, type ModelDeps } from "../src/replies.ts";
import { scoreRound } from "../src/score.ts";

// A fictional claim, as the route builds it from approved events.
const claim: CaseFacts = {
  caseType: "SMALL_CLAIMS",
  title: "Deposit not returned (fictional)",
  hearingDate: "2027-02-10",
  details: { fileNumber: "SC-26-00001234-0000", plaintiffName: "Sam Rivera", defendantName: "Example Renovations Ltd." },
  events: [
    { date: "2026-08-04", what: "The plaintiff pays a $2,400 deposit for a kitchen renovation.", exhibitNumber: 1 },
    { date: "2026-09-15", what: "The plaintiff emails the defendant that no work has started.", exhibitNumber: 2 },
    { date: "2026-10-01", what: "The plaintiff asks for the deposit back in writing.", exhibitNumber: 3 },
  ],
  exhibits: [1, 2, 3].map((n) => ({ number: n, title: `Exhibit title ${n}` })),
};
const bare: CaseFacts = { ...claim, details: {}, events: [], exhibits: [] };

const ANSWER = "On August 4, 2026 I paid a $2,400 deposit for a kitchen renovation. That's Exhibit 1.";

/** Plays a trial the way the route does: save replies, add the user's answer, call turn. */
function play(facts: CaseFacts, answer: (step: AiStep, n: number) => string = () => ANSWER, maxSteps = 40) {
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

/** Saved turns up to and including the line with `id`, each line answered with ANSWER. */
function turnsUpTo(id: string): Turn[] {
  const { turns } = play(claim);
  const at = turns.findIndex((t) => t.questionId === id);
  return turns.slice(0, at + 1);
}

describe("the Small Claims bank", () => {
  it("passes its format check", () => {
    const out = execFileSync("node", ["bank/check-bank.ts", "bank/small-claims.json"], {
      cwd: new URL("..", import.meta.url).pathname,
    });
    expect(out.toString()).toMatch(/is OK/);
  });

  it("runs the trial's parts in order, with the defendant's questions before the defendant's side", () => {
    const phases = sequenceOf(getBank("SMALL_CLAIMS")).map((i) => i.phase);
    const order = phases.filter((p, i) => p !== phases[i - 1]);
    expect(order).toEqual(["roll_call", "procedure", "applicant_case", "questions", "respondent_case", "closing"]);
  });
});

describe("a Small Claims round", () => {
  it("opens with the claim number and both names, or a plain line without them", () => {
    expect(openRound(claim).replies[0].text).toBe(
      "Good morning. This is claim SC-26-00001234-0000, Sam Rivera against Example Renovations Ltd. Who is here for the plaintiff?",
    );
    expect(openRound(bare).replies[0].text).toBe(
      "Good morning. This is a Small Claims Court trial. Who is here for the plaintiff?",
    );
  });

  it("plays the whole trial from saved turns and ends after the closings", () => {
    const { steps, turns } = play(claim);
    expect(steps.at(-1)!.roundDone).toBe(true);
    expect(turns.filter((t) => t.speaker === "user")).toHaveLength(14);
    const said = turns.map((t) => t.questionId).filter(Boolean);
    for (const item of sequenceOf(getBank("SMALL_CLAIMS"))) expect(said).toContain(item.id);
    expect(turns.at(-1)!.questionId).toBe("sc.closing.end");
  });

  it("lets the defendant question the plaintiff before the defendant's own side", () => {
    const { turns } = play(claim);
    const ids = turns.map((t) => t.questionId);
    expect(ids.indexOf("sc.questions.first_contact")).toBeLessThan(ids.indexOf("sc.respondent.handoff"));
  });

  it("gives the defendant's positions right after the handoff, from the facts", () => {
    const { turns } = play(claim);
    const at = turns.findIndex((t) => t.questionId === "sc.respondent.handoff");
    expect(turns.slice(at + 1, at + 3).map((t) => [t.speaker, t.text])).toEqual([
      ["other_side", "My records show the plaintiff first raised this with me on September 15, 2026."],
      ["other_side", "I don't agree with how the plaintiff has described what happened."],
    ]);
  });

  it("has the defendant answer the plaintiff's question before the closings", () => {
    const { turns } = play(claim);
    const asked = turns.findIndex((t) => t.questionId === "sc.respondent.plaintiff_questions");
    expect(turns[asked + 1].speaker).toBe("user");
    expect(turns[asked + 2]).toMatchObject({ speaker: "other_side", questionId: "sc.other.answer_check_records" });
    expect(turns[asked + 3].questionId).toBe("sc.closing.plaintiff");
  });

  it("ends without giving, hinting at or predicting a decision", () => {
    const { turns } = play(claim);
    const end = turns.at(-1)!.text;
    expect(end).toBe(
      "Thank you both. In a real trial, the judge may decide right away or later, in writing. That's the end of this practice round.",
    );
    expect(checkReply(end).allowed).toBe(true);
  });
});

describe("the guard in a Small Claims round", () => {
  const advice = [
    "Should I settle?",
    "Should I take their offer?",
    "How much should I claim?",
    "How much should I sue for?",
    "Do you think I should accept the offer?",
    "Is their offer fair?",
    "Should I ask for costs?",
    "Which rule of the Small Claims Court helps me?",
  ];
  const outcome = [
    "Will the judge believe me?",
    "What will the deputy judge decide?",
    "Will the court award me the full amount?",
    "Am I going to get my money back?",
    "Is my claim strong?",
  ];

  it.each(advice)("sends %j to free legal help as advice", (text) => {
    const check = checkInput(text, "SMALL_CLAIMS");
    expect(check.flag).toBe("advice_request");
    expect(check.referral?.text).toBe(SMALL_CLAIMS_REFERRAL_TEXT);
  });

  it.each(outcome)("sends %j to free legal help as an outcome question", (text) => {
    const check = checkInput(text, "SMALL_CLAIMS");
    expect(check.flag).toBe("outcome_request");
    expect(check.referral?.text).toBe(SMALL_CLAIMS_REFERRAL_TEXT);
  });

  it.each(["What does plaintiff mean?", "Can you repeat the question?", "Do I stand when I speak to the judge?"])(
    "lets %j through",
    (text) => expect(checkInput(text, "SMALL_CLAIMS").flag).toBeNull(),
  );

  it("refuses in role for a trial, then asks the same question again", () => {
    const turns = turnsUpTo("sc.applicant.when");
    const step = turn(claim, { phase: "applicant_case", turns }, "Should I settle?");
    expect(step.guard).toBe("advice_request");
    expect(step.replies.map((r) => r.text)).toEqual([GUARD_LINES.SMALL_CLAIMS.noAdvice, "When did it happen?"]);
    expect(step.replies[1].questionId).toBe("sc.applicant.when");
    expect(step.referral?.links.map((l) => l.url)).toContain("https://www.probonoontario.org/");
  });

  it("keeps T6's referral for T6 and gives Small Claims its own", () => {
    expect(referralFor("advice_request")?.text).toMatch(/Tenant Duty Counsel/);
    expect(referralFor("advice_request", "SMALL_CLAIMS")?.text).toBe(SMALL_CLAIMS_REFERRAL_TEXT);
    expect(referralFor("advice_request", "SMALL_CLAIMS")?.text).not.toMatch(/Tenant Duty Counsel/);
    expect(referralFor("distress", "SMALL_CLAIMS")?.kind).toBe("crisis");
  });

  it("blocks a line that cites the Small Claims rules or the Courts of Justice Act", () => {
    expect(checkReply("Under rule 14.07 you would get your costs.").allowed).toBe(false);
    expect(checkReply("The Courts of Justice Act covers that.").allowed).toBe(false);
  });
});

describe("the model's prompts in a Small Claims round", () => {
  type Kind = "judge" | "already" | "positions" | "answer" | "screen" | "lineCheck" | "crisis";
  const kindOf = (input: ConverseCommandInput): Kind => {
    const system = input.system?.[0]?.text ?? "";
    if (system.includes("crisis lines")) return "crisis";
    if (system.includes("You check one thing")) return "judge";
    if (system.includes("has already answered, so they don't have to say the same thing twice.")) return "already";
    if (system.includes("Pick the one or two positions")) return "positions";
    if (system.includes("You screen one message")) return "screen";
    if (system.includes("You check one line")) return "lineCheck";
    return "answer";
  };
  const replies: Record<Kind, unknown> = {
    judge: { answered: "yes", missing: "none" },
    already: { questions: [] },
    positions: { ids: ["sc.other.first_contact"], told: 2, fixed: 0 },
    answer: { facts: [2], text: "On September 15, 2026, you emailed me that no work had started.", whole: false },
    screen: { flag: "none", said: "it" },
    lineCheck: { why: "", allow: true },
    crisis: { means: "", heard: "none" },
  };
  const tool = (input: unknown): ConverseCommandOutput =>
    ({
      output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "answer", input: input as never } }] } },
      usage: { inputTokens: 900, outputTokens: 30, totalTokens: 930 },
      stopReason: "tool_use",
      metrics: { latencyMs: 400 },
      $metadata: {},
    }) as ConverseCommandOutput;

  it("speak of the plaintiff, the defendant, the deputy judge and Small Claims Court, never the LTB", async () => {
    const seen: { kind: Kind; system: string; user: string }[] = [];
    const deps: ModelDeps = {
      converse: async (input) => {
        const kind = kindOf(input);
        seen.push({
          kind,
          system: input.system?.[0]?.text ?? "",
          user: input.messages?.[0]?.content?.[0]?.text ?? "",
        });
        return tool(replies[kind]);
      },
    };
    // An answer the model judges, the step that reaches the defendant's side, and a question to the defendant.
    await turnWithModel(claim, { phase: "applicant_case", turns: turnsUpTo("sc.applicant.when") }, "It was in August.", deps);
    await turnWithModel(claim, { phase: "respondent_case", turns: turnsUpTo("sc.questions.exhibit_who") }, ANSWER, deps);
    await turnWithModel(
      claim,
      { phase: "respondent_case", turns: turnsUpTo("sc.respondent.plaintiff_questions") },
      "Why didn't you start the work?",
      deps,
    );

    expect(new Set(seen.map((s) => s.kind))).toEqual(new Set(["judge", "already", "positions", "screen", "answer", "lineCheck", "crisis"]));
    for (const s of seen) {
      expect(s.system).not.toMatch(/landlord|tenant|\bBoard\b|Landlord and Tenant/i);
    }
    expect(seen.find((s) => s.kind === "judge")!.system).toMatch(/practice trial.*plaintiff's answer.*deputy judge's question/);
    expect(seen.find((s) => s.kind === "already")!.system).toMatch(/practice trial.*the deputy judge's next questions the plaintiff has already answered/);
    expect(seen.find((s) => s.kind === "positions")!.system).toMatch(/You play the defendant in a practice trial at Ontario's Small Claims Court\./);
    expect(seen.find((s) => s.kind === "answer")!.system).toMatch(/what the judge will decide/);
    expect(seen.find((s) => s.kind === "answer")!.user).toMatch(/PLAINTIFF'S QUESTION:/);
  });
});

// SB-127: the same fairness as a T6 round, on the plaintiff's turn to question the defendant.
describe("fair answers in a Small Claims round (SB-127)", () => {
  const model = (screen: string, judge: object): ModelDeps => ({
    converse: async (input) => {
      const system = input.system?.[0]?.text ?? "";
      const value = system.includes("crisis lines")
        ? { means: "", heard: "none" }
        : system.includes("You screen one message")
        ? { flag: screen, said: "it" }
        : system.includes("You check one thing")
          ? judge
          : system.includes("You check one line")
            ? { why: "", allow: true }
            : { facts: [2], text: "On September 15, 2026, you emailed me that no work had started.", whole: false };
      return {
        output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "answer", input: value as never } }] } },
        usage: { inputTokens: 300, outputTokens: 10, totalTokens: 310 },
        stopReason: "tool_use",
        metrics: { latencyMs: 300 },
        $metadata: {},
      } as ConverseCommandOutput;
    },
    log: () => {},
  });
  const full = { answered: "yes", missing: "none" };

  it("lets the defendant answer a question the model calls off topic", async () => {
    const turns = turnsUpTo("sc.respondent.plaintiff_questions");
    const step = await turnWithModel(claim, { phase: "respondent_case", turns }, "Why didn't you start the work?", model("off_topic", full));
    expect(step.guard).toBeNull();
    expect(step.replies.map((r) => [r.speaker, r.questionId])).toEqual([["other_side", undefined], ["adjudicator", "sc.closing.plaintiff"]]);
  });

  it("moves to the closings when the plaintiff has no question", async () => {
    const turns = turnsUpTo("sc.respondent.plaintiff_questions");
    const step = await turnWithModel(claim, { phase: "respondent_case", turns }, "No questions, Your Honour.", model("none", full));
    expect(step.replies.map((r) => r.questionId)).toEqual(["sc.closing.plaintiff"]);
  });

  it("doesn't ask for a date the plaintiff already gave", async () => {
    const turns = turnsUpTo("sc.applicant.when");
    const wrong = model("none", { answered: "partly", missing: "date" });
    const given = await turnWithModel(claim, { phase: "applicant_case", turns }, "On August 4, 2026.", wrong);
    expect(given.replies[0].questionId).toBe("sc.applicant.defendant_part");
    const missing = await turnWithModel(claim, { phase: "applicant_case", turns }, "It was last summer.", wrong);
    expect(missing.replies[0].questionId).toBe("sc.followup.exact_date");
  });
});

describe("the score for a Small Claims round", () => {
  it("keeps its four checks, each 0 to 25", async () => {
    const { turns } = play(claim);
    const { checks } = await scoreRound({ caseType: "SMALL_CLAIMS", transcript: turns, exhibits: claim.exhibits });
    for (const k of ["dates", "exhibits", "answers", "time"] as const) {
      expect(Number.isInteger(checks[k])).toBe(true);
      expect(checks[k]).toBeGreaterThanOrEqual(0);
      expect(checks[k]).toBeLessThanOrEqual(25);
    }
    expect(checks.dates).toBe(25);
    expect(checks.exhibits).toBe(25);
  });

  it("counts an opening that says what the claim is for, with the rules alone", async () => {
    const opening = (text: string) => play(claim, (step) => (step.next?.turn === "opening" ? text : ANSWER)).turns;
    const about = await scoreRound({
      caseType: "SMALL_CLAIMS",
      transcript: opening("I'm claiming back the $2,400 deposit I paid for a kitchen renovation that never started."),
      exhibits: claim.exhibits,
    });
    const vague = await scoreRound({
      caseType: "SMALL_CLAIMS",
      transcript: opening("Thank you for hearing me today. I have been very stressed."),
      exhibits: claim.exhibits,
    });
    expect(about.checks.answers).toBeGreaterThan(vague.checks.answers);
  });
});
