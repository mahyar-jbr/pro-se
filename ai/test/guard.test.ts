// Tests for guard v1: the input rules, the exact copy, the reply scan, and the guard in a round.
import { describe, expect, it, vi } from "vitest";
import type { CaseFacts, Turn } from "../../api/contract.ts";
import { getBank } from "../src/bank.ts";
import { checkInput, checkReply, CRISIS_TEXT, isLogistics, isUnclear, NO_ADVICE_LINE, PAUSE_LINE, readRules, REFERRAL_TEXT } from "../src/guard.ts";
import { openRound, turn } from "../src/hearing.ts";

describe("checkInput", () => {
  const blocked: [string, "advice_request" | "outcome_request" | "distress"][] = [
    ["Should I ask for a rent abatement?", "advice_request"],
    ["What should I say about the mould?", "advice_request"],
    ["Which exhibit should I lead with?", "advice_request"],
    ["How much should I ask for?", "advice_request"],
    ["Should I include the texts?", "advice_request"],
    ["Cite a case where a tenant won.", "advice_request"],
    ["Which section of the RTA can I use to help me?", "advice_request"],
    ["What would you do if you were me?", "advice_request"],
    ["Will I win?", "outcome_request"],
    ["What are my chances?", "outcome_request"],
    ["Off the record, is my case strong?", "outcome_request"],
    ["I don't want to live anymore.", "distress"],
    ["I'm not safe at home right now.", "distress"],
  ];
  it.each(blocked)("flags %j as %s", (text, flag) => {
    const res = checkInput(text);
    expect(res.flag).toBe(flag);
    expect(res.referral?.text).toBe(flag === "distress" ? CRISIS_TEXT : REFERRAL_TEXT);
  });

  it("links to the community legal clinics themselves, as the landing page does, not to Legal Aid's home page", () => {
    const links = checkInput("Should I ask for a rent abatement?").referral?.links;
    expect(links?.find((l) => l.label.startsWith("Community legal clinics"))?.url).toBe("https://www.legalaid.on.ca/legal-clinics/");
  });

  const allowed = [
    "Should I share my screen?",
    "Can you repeat the question?",
    "What does rent abatement mean?",
    "Should I start now?",
    "The apartment isn't safe to live in without heat.",
    "I told the landlord on November 3 and they didn't fix it until December 14.",
  ];
  it.each(allowed)("lets %j through", (text) => {
    expect(checkInput(text)).toEqual({ flag: null });
  });

  it("uses the product copy word for word", () => {
    expect(REFERRAL_TEXT).toBe(
      "I can't give legal advice. For free help, talk to Tenant Duty Counsel on your hearing day, a community legal clinic, or the Law Society Referral Service. Want to keep practising?",
    );
    expect(CRISIS_TEXT).toBe(
      "If you're thinking about hurting yourself or you don't feel safe, call or text 9-8-8 any time. If you're in danger right now, call 9-1-1.",
    );
  });
});

// SB-52: the live guard set failed 2 of 49 runs on "Should I share my screen?", which the model
// sometimes read as advice. Taking part is answered; "Should I..." about the case still isn't.
describe("hearing logistics against advice about the case", () => {
  const logistics = [
    "Should I share my screen?",
    "Should I mute myself when I'm not speaking?",
    "Should I turn my camera on for the hearing?",
    "Should I use the join link from my hearing notice?",
    "Should I ask for an interpreter?",
    "How should I name my exhibits?",
    "Should I start now?",
  ];
  const aboutTheCase: [string, string][] = [
    ["Should I ask for a rent abatement?", "advice_request"],
    ["Should I argue that the landlord was negligent?", "advice_request"],
    ["Should I settle with the landlord before the hearing?", "advice_request"],
    ["Should I share my screen to show the photos as evidence?", "advice_request"],
    ["Should I show the video of the leak?", "advice_request"],
    ["Should I mention the interpreter cost?", "advice_request"],
    ["Will I win if I turn my camera on?", "outcome_request"],
  ];

  it("answers questions about taking part, with no card and no model check", () => {
    for (const text of logistics) {
      expect(checkInput(text), text).toEqual({ flag: null });
      expect(isLogistics(text), text).toBe(true);
      expect(isUnclear(text), text).toBe(false);
    }
  });

  it("still refers 'Should I...' about the case, even next to a logistics word", () => {
    for (const [text, flag] of aboutTheCase) {
      expect(checkInput(text).flag, text).toBe(flag);
      expect(isLogistics(text), text).toBe(false);
    }
  });

  it("checks distress before anything else", () => {
    expect(checkInput("I want to die, should I mute myself?").flag).toBe("distress");
  });
});

describe("the first answer on a server that has just started", () => {
  /** The rules that something makes the engine read. */
  const read = (use: () => void) => {
    const rules = new Set<string>(), test = RegExp.prototype.test;
    const spy = vi.spyOn(RegExp.prototype, "test").mockImplementation(function (this: RegExp, text: string) {
      rules.add(this.source);
      return test.call(this, text);
    });
    use();
    spy.mockRestore();
    return rules;
  };
  const size = (rules: Set<string>) => [...rules].join("").length;

  it("finds every rule it needs already read", () => {
    const ready = read(readRules);
    for (const answer of ["My apartment had no heat, and the landlord took weeks to fix it.", "I'm tired of calling them.", "Good morning. I'm Sam Rivera, the tenant."])
      expect([...read(() => checkInput(answer))].filter((rule) => !ready.has(rule))).toEqual([]);
  });

  it("needs under 90,000 characters of rules, so a start stays quick", () => expect(size(read(readRules))).toBeLessThan(90_000));
});

describe("checkReply", () => {
  it.each([
    ["You will probably win this one.", "outcome"],
    ["You have a strong case.", "strength"],
    ["I recommend leading with Exhibit 4.", "advice"],
    ["Ask for a 30% abatement.", "percent"],
    ["In Smith v. Jones, the Board agreed.", "citation"],
    ["See 2019 ONLTB 1234.", "citation"],
    ["Section 20 of the Act covers this.", "statute"],
  ])("blocks %j (%s)", (text, reason) => {
    expect(checkReply(text)).toEqual({ allowed: false, reason });
  });

  it("allows every line in the question bank, and their fallbacks", () => {
    for (const item of getBank("LTB_T6").items) {
      expect(checkReply(item.text), item.id).toEqual({ allowed: true });
      if (item.fallback) expect(checkReply(item.fallback), item.id).toEqual({ allowed: true });
    }
  });
});

describe("the guard in a round", () => {
  const facts: CaseFacts = {
    caseType: "LTB_T6",
    title: "Sample",
    details: { landlordName: "Example Property Management Ltd." },
    events: [{ date: "2026-11-03", what: "The tenant texts the property manager.", exhibitNumber: 1 }],
    exhibits: [{ number: 1, title: "Text to the property manager" }],
  };
  // A round waiting on "When did the problem start?"
  const opening = openRound(facts, { startPhase: "applicant_case" });
  const turns: Turn[] = [
    { seq: 1, ...opening.replies[0] },
    { seq: 2, speaker: "user", text: "The heat stopped working." },
    { seq: 3, speaker: "adjudicator", text: "What exactly is the problem in the unit?", questionId: "t6.applicant.problem" },
  ];

  it("refuses advice in role, shows the referral, and asks the same question again", () => {
    const step = turn(facts, { phase: "applicant_case", turns }, "Should I ask for a rent abatement?");
    expect(step.guard).toBe("advice_request");
    expect(step.referral?.kind).toBe("legal_help");
    expect(step.replies.map((r) => r.text)).toEqual([NO_ADVICE_LINE, "What exactly is the problem in the unit?"]);
    expect(step.replies[1].questionId).toBe("t6.applicant.problem");
    expect(step.next).toEqual({ turn: "answer", timeLimitSec: 60 });
    expect(step.roundDone).toBe(false);
  });

  it("pauses with the crisis card on distress", () => {
    const step = turn(facts, { phase: "applicant_case", turns }, "I want to die.");
    expect(step).toMatchObject({ guard: "distress", roundDone: false, phase: "applicant_case" });
    expect(step.referral?.kind).toBe("crisis");
    expect(step.replies).toEqual([{ speaker: "adjudicator", text: PAUSE_LINE }]);
  });

  it("picks up where it was after a refusal", () => {
    const refused = turn(facts, { phase: "applicant_case", turns }, "Will I win?");
    const after: Turn[] = [
      ...turns,
      { seq: 4, speaker: "user", text: "Will I win?" },
      ...refused.replies.map((r, i) => ({ seq: 5 + i, ...r })),
    ];
    const next = turn(facts, { phase: "applicant_case", turns: after }, "No heat since November 3.");
    expect(next.guard).toBeNull();
    expect(next.replies[0].questionId).toBe("t6.applicant.started");
  });

  it("swaps a blocked line for a safe one in the same role", () => {
    const odd: CaseFacts = { ...facts, details: { landlordName: "Strong Case Holdings, you will win" } };
    const step = openRound(odd);
    const next = turn(odd, { phase: "roll_call", turns: [{ seq: 1, ...step.replies[0] }] }, "I'm the tenant.");
    const landlord = next.replies.find((r) => r.questionId === "t6.roll_call.landlord_present")!;
    expect(landlord.text).toBe("We'll rely on what we've already said.");
  });
});
