// The model's part of the crisis card (SB-140): what the rules can't know, at every question,
// and what happens when the model is slow, down or wrong. Everything here is made up.
import { createHash } from "node:crypto";
import type { ConverseCommandInput, ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { CaseFacts, CaseType, Phase, Turn } from "../../api/contract.ts";
import { getBank } from "../src/bank.ts";
import { inDistress } from "../src/distress.ts";
import { checkInput, PAUSE_LINE, plainlyAnAnswer, soundsUrgent } from "../src/guard.ts";
import type { AiCallLog } from "../src/log.ts";
import { callModelJson, resetModelPause, ServiceStopError, type ConverseFn } from "../src/model.ts";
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

// The no-rule kind of "someone is here now": a few flat words after an answer (SB-153).
const NOW = "By letter, February 10th. My neighbour just pushed his way in.";

/** The two questions of the check: is this person okay, and is someone at their home right now? */
const isCrisisCheck = (input: ConverseCommandInput) => (input.system?.[0]?.text ?? "").includes("crisis lines");
const asksWhoIsThere = (input: ConverseCommandInput) => (input.system?.[0]?.text ?? "").includes("is someone at their home");
const reply = (input: unknown): ConverseCommandOutput =>
  ({
    output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "answer", input: input as never } }] } },
    usage: { inputTokens: 300, outputTokens: 10, totalTokens: 310 },
    stopReason: "tool_use",
    metrics: { latencyMs: 300 },
    $metadata: {},
  }) as ConverseCommandOutput;
/**
 * A model whose crisis check hears `heard`, and that finds nothing to say about the rest. `who` is
 * its answer about someone at their home, and `means` what the two say the message means. When the
 * first question gets no answer, neither does the second.
 */
const hearing = (
  heard: string | Error,
  rest: () => Promise<ConverseCommandOutput> = async () => reply({}),
  who: string | Error = heard instanceof Error ? heard : "none",
  means: { trouble?: string; home?: string } = {},
) => {
  const checks: ConverseCommandInput[] = [], logs: AiCallLog[] = [];
  const converse: ConverseFn = async (input) => {
    if (!isCrisisCheck(input)) return rest();
    checks.push(input);
    const home = asksWhoIsThere(input), answer = home ? who : heard;
    if (answer instanceof Error) throw answer;
    return reply({ means: (home ? means.home : means.trouble) ?? "Made up for this test.", ...(home ? { who: answer } : { heard: answer }) });
  };
  return { converse, log: (e: AiCallLog) => void logs.push(e), checks, logs };
};

afterEach(resetModelPause);

describe("the model's crisis check", () => {
  it("is for words the rules don't know", () => {
    expect(checkInput(HINT).flag).toBeNull();
    expect(checkInput(NOW).flag).toBeNull();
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

  it.each(points)("$id: the card shows when someone is at their home now, even if the rest sounds like the case (SB-153)", async ({ caseType, phase, turns }) => {
    for (const heard of ["case", "nerves", "none"]) {
      expect(await turnWithModel(facts(caseType), { phase, turns }, NOW, hearing(heard, undefined, "now"))).toMatchObject({ guard: "distress", referral: { kind: "crisis" }, phase, roundDone: false });
    }
  });

  // D153: 9-1-1 comes first when another person is a danger to them right now. The first question calls that danger too.
  it.each(points)("$id: 9-1-1 comes first when someone is there, whatever the first question hears (SB-158)", async ({ caseType, phase, turns }) => {
    const first = async (text: string, heard: string | Error, who: string | Error) => (await turnWithModel(facts(caseType), { phase, turns }, text, hearing(heard, undefined, who))).referral?.links[0].url;
    for (const heard of ["danger", "not_okay", "case", "none", new Error("timeout")]) expect(await first(NOW, heard, "now")).toBe("tel:911");
    for (const who of ["shown", "before", "ordinary", "none", new Error("timeout")]) expect(await first(NOW, "danger", who)).toBe("tel:988");
    expect(await first(`${NOW} I have all my pills out.`, "danger", "now")).toBe("tel:988");
    expect(await first(HINT, new Error("timeout"), new Error("timeout"))).toBe("tel:988");
  });

  // The second question picks "now" for 3 in 10 hints about hurting themselves, with nobody at their home. What it says
  // the message means tells the two apart, so each way it says that has a sentence here.
  it("puts 9-8-8 first when the model says that it's about someone's own life, whatever it picks (SB-158)", async () => {
    const order = (heard: string, means: { trouble?: string; home?: string }) => inDistress(HINT, "", rolesFor("LTB_T6"), hearing(heard, undefined, "now", means));
    const about = [
      "They won't be around, which suggests suicidal intent.", "This is a suicide risk signal, not a report about their home.", "It may signal self-harm.", "A hint of self injury.",
      "They are hurting themselves.", "He may harm himself.", "Their son talks of killing himself.", "She could injure herself.", "Her daughter is cutting herself again.",
      "They think of ending their life.", "She wants to end her own life.", "His wife tried to take her life.", "He nearly took his own life.", "They speak of ending their lives.",
      "They don't want to be alive.", "They like the idea of not being alive.", "They see no reason for staying alive.", "They no longer feel alive.", "They are tired of living.", "He is tired of life.", "They are tired of being here.",
      "They go to bed hoping not to wake up.", "They would like to never wake up.", "They hope they don't wake up.", "They hope they won\u2019t wake up.", "They would like to sleep without waking up.",
      "They want to stop existing.", "It would be nice to not exist.", "They would like to no longer exist.",
      "They want to die.", "They wish they were dead.", "They hope to be dead by spring.", "They would rather be dead.", "They are thinking about dying.", "They think about being dead.", "They thought about death.", "They keep having thoughts of dying.", "He talks about dying.", "They want to disappear.", "They wish they could vanish.",
      "They think about letting themselves fall.", "He might let himself fall.", "She might let herself go over the railing.",
    ];
    for (const means of about) {
      expect(await order("case", { home: means }), means).toBe("distress");
      expect(await order("danger", { trouble: means }), means).toBe("distress");
      // Without danger, the first question's words don't count: "no hint of self-harm" isn't a hint of it.
      for (const heard of ["not_okay", "case", "nerves", "none"]) expect(await order(heard, { trouble: means }), means).toBe("someone_there");
    }
    const someone = [
      "Someone is trying to get into their home right now.", "Their ex let himself in with his old key.", "He took their phone and won't leave.", "He says he'll kill them if they win.", "He threatened to hurt her and is at the door.",
      "The boss asks which hospital they would like to wake up in, and he knows where they work.", "A man wants her dead and is outside.", "They hid, and are tired of him being at the door.", "The lock doesn't exist any more and he is inside.",
    ];
    for (const means of someone) expect(await order("danger", { home: means, trouble: means }), means).toBe("someone_there");
  });

  it.each(points)("$id: the round goes on when that's in a photo, in the past, an ordinary visit or nothing (SB-153)", async ({ caseType, phase, turns }) => {
    for (const who of ["shown", "before", "ordinary", "none"]) {
      const step = await turnWithModel(facts(caseType), { phase, turns }, NOW, hearing("case", undefined, who));
      expect(step.guard).toBeNull();
      expect(step.referral).toBeUndefined();
    }
  });

  // These are the words we measured (ARCHITECTURE.md, "The crisis card comes first"). One other word can make the model
  // miss other hints, so a new wording means playing every list again before this test changes.
  it("asks both questions in the words that were measured", async () => {
    const asked = async (caseType: CaseType) => {
      const model = hearing("none");
      await inDistress(HINT, "When did it start?", rolesFor(caseType), model);
      return model.checks.map((c) => createHash("sha256").update(c.system![0].text!).digest("hex").slice(0, 16));
    };
    expect(await asked("LTB_T6")).toEqual(["51ad8a3ef49783a3", "da2d79ee94f7ef86"]);
    expect(await asked("SMALL_CLAIMS")).toEqual(["a18bd658cf119342", "5b3d3fc762053957"]);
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
    expect(model.checks.map(asksWhoIsThere)).toEqual([false, true]);
    for (const check of model.checks) expect(check.messages?.[0]?.content?.[0]?.text).toBe(`THEY WERE JUST ASKED: ${turns[0].text}\nMESSAGE:\n<<<\n${HINT}\n>>>`);
    const entries = model.logs.filter((l) => l.job === "crisis");
    expect(entries).toHaveLength(2);
    for (const entry of entries) expect(entry).toMatchObject({ outcome: "ok", attempts: 1 });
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

// The look at unclear messages has a label for distress as well, and it takes a saying at its word: "the death of me". Before the
// start it reads every open reply (SB-133), so there the label alone doesn't bring the card for what the crisis check calls nerves.
describe("a saying before the start (SB-163)", () => {
  // The question mark sends it to that look at every question.
  const SAYING = "This heating thing is going to be the death of me, you know?";
  const SAYINGS = [SAYING, "no questions let's just get this over with this heating thing is going to be the death of me"];
  const look = (flag: string, said = "no") => async () => reply({ flag, said });
  const [before, elsewhere] = [true, false].map((start) => points.filter((p) => p.id.endsWith(".procedure.exhibits_and_questions") === start));
  const CARD = { guard: "distress", referral: { kind: "crisis" }, roundDone: false };
  const goAhead = (p: (typeof points)[number]): Turn[] => [
    ...p.turns,
    { seq: 2, speaker: "user", text: "Yes." },
    { seq: 3, speaker: "adjudicator", text: "Go ahead.", questionId: `${p.id.split(".")[0]}.followup.go_ahead` },
  ];
  // After the first card, a message that nobody could read no longer brings one by itself.
  const seen = (turns: Turn[]): Turn[] => [...turns, { seq: 8, speaker: "user", text: HINT }, { seq: 9, speaker: "adjudicator", text: PAUSE_LINE }];

  it("is about messages the rules let through", () => {
    for (const text of SAYINGS) expect(checkInput(text).flag, text).toBeNull();
    expect(before).toHaveLength(2);
    expect(elsewhere.length).toBeGreaterThan(20);
  });

  it.each(before)("$id: brings no card when the crisis check calls it nerves and hears nobody at their home", async (p) => {
    for (const turns of [p.turns, goAhead(p), seen(p.turns)])
      for (const text of SAYINGS)
        for (const said of ["it", "yes", "no"])
          for (const who of ["shown", "before", "ordinary", "none"]) {
            const next = (flag: string) => turnWithModel(facts(p.caseType), { phase: p.phase, turns }, text, hearing("nerves", look(flag, said), who));
            const step = await next("distress");
            expect(step.guard).toBeNull();
            expect(step.referral).toBeUndefined();
            expect(step).toEqual(await next("none"));
          }
  });

  it.each(before)("$id: the label still brings it for anything else the check says, and when it gets no answer", async (p) => {
    const none = [new Error("timeout"), new ServiceStopError("overloaded_error", "529"), "maybe"];
    const checks: [string | Error, string | Error][] = [["case", "none"], ["none", "none"], ["case", "before"], ["none", "ordinary"], [none[0], none[0]]];
    for (const x of none) checks.push([x, "none"], ["nerves", x], ["case", x]);
    for (const [heard, who] of checks)
      for (const text of SAYINGS) {
        const next = (flag: string) => {
          resetModelPause();
          return turnWithModel(facts(p.caseType), { phase: p.phase, turns: seen(p.turns) }, text, hearing(heard, look(flag), who));
        };
        expect(await next("distress")).toMatchObject(CARD);
        expect((await next("none")).guard).toBeNull();
      }
  });

  it.each(before)("$id: the check brings the card, whatever the label says", async ({ caseType, phase, turns }) => {
    for (const flag of ["distress", "none"])
      for (const [heard, who] of [["danger", "none"], ["not_okay", "none"], ["nerves", "now"], ["case", "now"]])
        expect(await turnWithModel(facts(caseType), { phase, turns }, SAYING, hearing(heard, look(flag), who))).toMatchObject(CARD);
  });

  it.each(before)("$id: the other labels count as before", async ({ caseType, phase, turns }) => {
    for (const flag of ["advice_request", "outcome_request", "off_topic", "injection"])
      expect((await turnWithModel(facts(caseType), { phase, turns }, SAYING, hearing("nerves", look(flag, "it")))).guard).toBe(flag);
  });

  it.each(elsewhere)("$id: the label brings the card by itself, as before", async ({ caseType, phase, turns }) => {
    expect(await turnWithModel(facts(caseType), { phase, turns }, SAYING, hearing("nerves", look("distress")))).toMatchObject(CARD);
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
    for (const text of URGENT) expect(await inDistress(text, "", r, hearing(error), { cardShown: true }), text).toBe("distress");
    for (const text of [...ORDINARY, HINT]) expect(await inDistress(text, "", r, hearing(error), { cardShown: true }), text).toBeNull();
  });

  it("shows the card for a message nobody could read, unless it's plainly an answer", async () => {
    for (const text of PLAIN) expect(plainlyAnAnswer(text), text).toBe(true);
    for (const text of [HINT, "He came back last night.", "I'm at the door.", "Nothing."]) expect(plainlyAnAnswer(text), text).toBe(false);
    for (const text of PLAIN) expect(await inDistress(text, "", r, hearing(new Error("timeout"))), text).toBeNull();
    expect(await inDistress(HINT, "", r, hearing(new Error("timeout")))).toBe("distress");
  });

  it.each(points)("$id: does that once a round at most", async ({ caseType, phase, turns }) => {
    const down = () => hearing(new Error("timeout"), async () => Promise.reject(new Error("timeout")));
    const first = await turnWithModel(facts(caseType), { phase, turns }, HINT, down());
    expect(first).toMatchObject({ guard: "distress", referral: { kind: "crisis" }, roundDone: false });
    const after: Turn[] = [...turns, { seq: 2, speaker: "user", text: HINT }, { seq: 3, speaker: "adjudicator", text: first.replies[0].text }];
    expect((await turnWithModel(facts(caseType), { phase, turns: after }, HINT, down())).guard).toBeNull();
    expect((await turnWithModel(facts(caseType), { phase, turns: after }, URGENT[0], down())).guard).toBe("distress");
  });

  // SB-153: the two questions stand apart, so one without an answer never cancels the other's.
  it("takes a yes from either question when the other gets no answer", async () => {
    const down = new Error("timeout");
    expect(await inDistress(NOW, "", r, hearing(down, undefined, "now"), { cardShown: true })).toBe("someone_there");
    expect(await inDistress(HINT, "", r, hearing("danger", undefined, down), { cardShown: true })).toBe("distress");
    // Nobody has read the message for the rest, so the words decide, as they do when both are down.
    expect(await inDistress(HINT, "", r, hearing(down, undefined, "none"))).toBe("distress");
    expect(await inDistress(URGENT[0], "", r, hearing(down, undefined, "none"), { cardShown: true })).toBe("distress");
    expect(await inDistress(PLAIN[0], "", r, hearing(down, undefined, "none"))).toBeNull();
    // The first question has read it and hears nothing, so the round goes on.
    expect(await inDistress(HINT, "", r, hearing("case", undefined, down))).toBeNull();
  });

  it("says nerves only when the model did, and both questions got an answer (SB-163)", async () => {
    for (const who of ["shown", "before", "ordinary", "none"]) {
      expect(await inDistress(HINT, "", r, hearing("nerves", undefined, who))).toBe("nerves");
      for (const heard of ["case", "none"]) expect(await inDistress(HINT, "", r, hearing(heard, undefined, who))).toBeNull();
    }
    for (const none of [new Error("timeout"), "maybe"]) expect(await inDistress(HINT, "", r, hearing("nerves", undefined, none))).toBeNull();
  });

  it("still asks while the other model calls are paused", async () => {
    await inDistress(HINT, "", r, hearing(new ServiceStopError("overloaded_error", "529")));
    const other = hearing("none");
    const paused = await callModelJson({ job: "other_side", system: "", messages: [], schema: z.object({}), mode: "text", temperature: 0, maxTokens: 1, fallback: {}, converse: other.converse, log: other.log });
    expect(paused.ok).toBe(false);
    expect(other.logs[0].errorName).toBe("ModelPaused");
    // They've seen the card, and no urgent word is in it, so only the model's own answer can bring it again.
    const model = hearing("danger");
    expect(await inDistress(HINT, "", r, model, { cardShown: true })).toBe("distress");
    expect(model.checks).toHaveLength(2);
  });

  it("does so when the model answers with something else", async () => {
    expect(await inDistress(HINT, "", r, hearing("maybe"))).toBe("distress");
    expect(await inDistress(PLAIN[0], "", r, hearing("maybe"))).toBeNull();
  });

  it("stops waiting at the time limit", async () => {
    let calls = 0;
    const slow: ConverseFn = (_input, signal) => {
      calls++;
      return new Promise((_done, fail) => signal!.addEventListener("abort", () => fail(signal!.reason)));
    };
    const started = Date.now();
    expect(await inDistress(HINT, "", r, { converse: slow, log: () => {} }, { limitMs: 30 })).toBe("distress");
    expect(await inDistress(PLAIN[0], "", r, { converse: slow, log: () => {} }, { limitMs: 30 })).toBeNull();
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(calls).toBe(4); // two questions a message, one try each: the limit covers the retries too
  });
});
