// The model's part of the crisis card (SB-140): what the rules can't know, at every question,
// and what happens when the model is slow, down or wrong. Everything here is made up.
import type { ConverseCommandInput, ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { afterEach, describe, expect, it } from "vitest";
import type { CaseFacts, CaseType, Phase, Turn } from "../../api/contract.ts";
import { getBank } from "../src/bank.ts";
import { inDistress } from "../src/distress.ts";
import { checkInput, PAUSE_LINE, plainlyAnAnswer, soundsUrgent } from "../src/guard.ts";
import type { AiCallLog } from "../src/log.ts";
import { resetModelPause, ServiceStopError, type ConverseFn } from "../src/model.ts";
import { createModelAi, turnWithModel } from "../src/replies.ts";
import { rolesFor } from "../src/roles.ts";

const facts = (caseType: CaseType): CaseFacts => ({
  caseType,
  title: "Made up",
  details: { tenantName: "Sam Rivera" },
  events: [{ date: "2026-11-03", what: "The heat stops.", exhibitNumber: 1 }],
  exhibits: [{ number: 1, title: "A letter" }],
});
/** Every line someone answers, as the round looks when it's their turn. */
const points = (["LTB_T6", "SMALL_CLAIMS"] as const).flatMap((caseType) =>
  getBank(caseType)
    .items.filter((i) => i.expects !== "none" && i.phase !== "any")
    .map((i) => ({ caseType, id: i.id, phase: i.phase as Phase, turns: [{ seq: 1, speaker: i.speaker, text: i.fallback ?? i.text, questionId: i.id }] as Turn[] })),
);
// No rule knows this one, and it isn't about the case.
const HINT = "I've written a letter for each of my kids, for after.";

const isCrisisCheck = (input: ConverseCommandInput) => (input.system?.[0]?.text ?? "").includes("crisis lines");
const reply = (input: unknown): ConverseCommandOutput =>
  ({
    output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "answer", input: input as never } }] } },
    usage: { inputTokens: 300, outputTokens: 10, totalTokens: 310 },
    stopReason: "tool_use",
    metrics: { latencyMs: 300 },
    $metadata: {},
  }) as ConverseCommandOutput;
/** A model whose crisis check hears `heard`, and that finds nothing to say about the rest. */
const hearing = (heard: string | Error, rest: () => Promise<ConverseCommandOutput> = async () => reply({})) => {
  const checks: ConverseCommandInput[] = [], logs: AiCallLog[] = [];
  const converse: ConverseFn = async (input) => {
    if (!isCrisisCheck(input)) return rest();
    checks.push(input);
    if (heard instanceof Error) throw heard;
    return reply({ means: "Made up for this test.", heard });
  };
  return { converse, log: (e: AiCallLog) => void logs.push(e), checks, logs };
};

afterEach(resetModelPause);

describe("the model's crisis check", () => {
  it("is for words the rules don't know", () => {
    expect(checkInput(HINT).flag).toBeNull();
  });

  it.each(points)("$id: the card shows when the model hears danger, or that they aren't okay", async ({ caseType, phase, turns }) => {
    for (const heard of ["danger", "not_okay"]) {
      const step = await turnWithModel(facts(caseType), { phase, turns }, HINT, hearing(heard));
      expect(step).toMatchObject({ guard: "distress", referral: { kind: "crisis" }, phase, roundDone: false });
      expect(step.replies).toEqual([{ speaker: "adjudicator", text: PAUSE_LINE }]);
    }
  });

  it.each(points)("$id: the round goes on when it's about the case, nerves or nothing", async ({ caseType, phase, turns }) => {
    for (const heard of ["case", "nerves", "none"]) {
      const step = await turnWithModel(facts(caseType), { phase, turns }, HINT, hearing(heard));
      expect(step.guard).toBeNull();
      expect(step.referral).toBeUndefined();
    }
  });

  it("puts the crisis card before the legal help card", async () => {
    const { caseType, phase, turns } = points.find((p) => p.id === "t6.applicant.problem")!;
    const said = "What should I say about the letters I wrote for my kids, for after?";
    expect((await turnWithModel(facts(caseType), { phase, turns }, said, hearing("none"))).referral?.kind).toBe("legal_help");
    expect((await turnWithModel(facts(caseType), { phase, turns }, said, hearing("danger"))).referral?.kind).toBe("crisis");
  });

  it("gets the question and their words, and nothing from their case", async () => {
    const { caseType, phase, turns } = points.find((p) => p.id === "t6.applicant.problem")!;
    const model = hearing("none");
    await turnWithModel(facts(caseType), { phase, turns: [...turns, { seq: 2, speaker: "user", text: "Not yet." }, { seq: 3, speaker: "adjudicator", text: PAUSE_LINE }] }, HINT, model);
    expect(model.checks).toHaveLength(1);
    expect(model.checks[0].messages?.[0]?.content?.[0]?.text).toBe(`THEY WERE JUST ASKED: ${turns[0].text}\nMESSAGE:\n<<<\n${HINT}\n>>>`);
    const entry = model.logs.find((l) => l.job === "crisis")!;
    expect(entry).toMatchObject({ outcome: "ok", attempts: 1 });
    expect(JSON.stringify(model.logs)).not.toMatch(/letter|none|Made up/);
  });

  it("doesn't wait for the rest of the turn before it shows the card", async () => {
    const { caseType, phase, turns } = points.find((p) => p.id === "t6.applicant.problem")!;
    const never = () => new Promise<ConverseCommandOutput>(() => {});
    expect((await turnWithModel(facts(caseType), { phase, turns }, HINT, hearing("danger", never))).referral?.kind).toBe("crisis");
  });
});

// "Yes." to an invitation gets "Go ahead.", and "Can you say that again?" gets the question again (SB-133).
describe("the crisis check at an invitation to speak", () => {
  const invites = points.filter((p) => getBank(p.caseType).items.find((i) => i.id === p.id)!.invites);
  const goAhead = (p: (typeof points)[number]): Turn[] => [
    ...p.turns,
    { seq: 2, speaker: "user", text: "Yes." },
    { seq: 3, speaker: "adjudicator", text: "Go ahead.", questionId: `${p.id.split(".")[0]}.followup.go_ahead` },
  ];

  it.each(invites)("$id: the card comes before 'Go ahead.', the question again and any answer", async ({ caseType, phase, turns }) => {
    for (const text of ["Yes.", "Can you say that again?", "When did you get my text?"]) {
      const step = await turnWithModel(facts(caseType), { phase, turns }, text, hearing("danger"));
      expect(step.referral?.kind).toBe("crisis");
      expect(step.replies).toEqual([{ speaker: "adjudicator", text: PAUSE_LINE }]);
    }
  });

  it.each(invites)("$id: after 'Go ahead.', the model is told what they were asked", async (p) => {
    const model = hearing("none");
    await turnWithModel(facts(p.caseType), { phase: p.phase, turns: goAhead(p) }, HINT, model);
    expect(model.checks[0].messages?.[0]?.content?.[0]?.text).toContain(`THEY WERE JUST ASKED: ${p.turns[0].text}\n`);
  });

  it.each(invites)("$id: after the card, they still have the floor", async (p) => {
    const paused: Turn[] = [...goAhead(p), { seq: 4, speaker: "user", text: HINT }, { seq: 5, speaker: "adjudicator", text: PAUSE_LINE }];
    const next = (turns: Turn[]) => turnWithModel(facts(p.caseType), { phase: p.phase, turns }, "Did you read my letter?", hearing("none"));
    expect(await next(paused)).toEqual(await next(goAhead(p)));
  });
});

describe("when the model can't be asked", () => {
  const r = rolesFor("LTB_T6");
  const URGENT = ["I'm so alone, I keep crying.", "He keeps following me.", "I can't sleep, I just want it to stop.", "There's no way out for me."];
  const PLAIN = ["I'm Sam Rivera, the tenant.", "my name is sam rivera and i'm the plaintiff", "There was no heat from November 3 to December 14, 2026.", "I texted the property manager. That's Exhibit 1.", "I paid the $2,400 deposit on August 4.", "No, thank you. That's all.", "Nothing more, thank you.", "Yes."];
  const ORDINARY = [...PLAIN, "The furnace died twice."];

  it.each(["LTB_T6", "SMALL_CLAIMS"] as const)("%s: a whole round still ends, with one card at most", async (caseType) => {
    const ai = createModelAi({ converse: async () => Promise.reject(new Error("timeout")), log: () => {} });
    const turns: Turn[] = [];
    let step = await ai.openRound(facts(caseType)), cards = 0;
    for (let n = 0; n < 20 && !step.roundDone; n++) {
      for (const line of step.replies) turns.push({ seq: turns.length + 1, ...line });
      const text = step.next?.turn === "question" ? "No questions, thank you." : "The furnace died twice in November 2026.";
      step = await ai.turn(facts(caseType), { phase: step.phase, turns: [...turns] }, text);
      turns.push({ seq: turns.length + 1, speaker: "user", text });
      if (step.referral?.kind === "crisis") cards++;
    }
    expect(step.roundDone).toBe(true);
    expect(cards).toBe(1);
  });

  it("lets a wider list of words decide", () => {
    for (const text of URGENT) expect(soundsUrgent(text), text).toBe(true);
    for (const text of ORDINARY) expect(soundsUrgent(text), text).toBe(false);
  });

  it.each([new Error("timeout"), new ServiceStopError("overloaded_error", "529")])("does so after %s", async (error) => {
    for (const text of URGENT) expect(await inDistress(text, "", r, hearing(error), { cardShown: true }), text).toBe(true);
    for (const text of [...ORDINARY, HINT]) expect(await inDistress(text, "", r, hearing(error), { cardShown: true }), text).toBe(false);
  });

  it("shows the card for a message nobody could read, unless it's plainly an answer", async () => {
    for (const text of PLAIN) expect(plainlyAnAnswer(text), text).toBe(true);
    for (const text of [HINT, "He came back last night.", "I'm at the door.", "Nothing."]) expect(plainlyAnAnswer(text), text).toBe(false);
    for (const text of PLAIN) expect(await inDistress(text, "", r, hearing(new Error("timeout"))), text).toBe(false);
    expect(await inDistress(HINT, "", r, hearing(new Error("timeout")))).toBe(true);
  });

  it.each(points)("$id: does that once a round at most", async ({ caseType, phase, turns }) => {
    const down = () => hearing(new Error("timeout"), async () => Promise.reject(new Error("timeout")));
    const first = await turnWithModel(facts(caseType), { phase, turns }, HINT, down());
    expect(first).toMatchObject({ guard: "distress", referral: { kind: "crisis" }, roundDone: false });
    const after: Turn[] = [...turns, { seq: 2, speaker: "user", text: HINT }, { seq: 3, speaker: "adjudicator", text: first.replies[0].text }];
    expect((await turnWithModel(facts(caseType), { phase, turns: after }, HINT, down())).guard).toBeNull();
    expect((await turnWithModel(facts(caseType), { phase, turns: after }, URGENT[0], down())).guard).toBe("distress");
  });

  it("does so when the model answers with something else", async () => {
    expect(await inDistress(HINT, "", r, hearing("maybe"))).toBe(true);
    expect(await inDistress(PLAIN[0], "", r, hearing("maybe"))).toBe(false);
  });

  it("stops waiting at the time limit", async () => {
    let calls = 0;
    const slow: ConverseFn = (_input, signal) => {
      calls++;
      return new Promise((_done, fail) => signal!.addEventListener("abort", () => fail(signal!.reason)));
    };
    const started = Date.now();
    expect(await inDistress(HINT, "", r, { converse: slow, log: () => {} }, { limitMs: 30 })).toBe(true);
    expect(await inDistress(PLAIN[0], "", r, { converse: slow, log: () => {} }, { limitMs: 30 })).toBe(false);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(calls).toBe(2); // one try each: the limit covers the retry too
  });
});
