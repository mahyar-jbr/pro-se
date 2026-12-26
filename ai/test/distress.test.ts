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

// The kind that people tell calmly, as one more fact of the case (SB-183).
const CALM = "By email. He wrote back that accidents happen on that staircase, so my brother walks me up now.";

/** The three questions of the check: is this person okay, is someone at their home right now, and is there a person they need to be afraid of? */
const isCrisisCheck = (input: ConverseCommandInput) => (input.system?.[0]?.text ?? "").includes("crisis lines");
const asksWhoIsThere = (input: ConverseCommandInput) => (input.system?.[0]?.text ?? "").includes("is someone at their home");
const asksWhoTheyFear = (input: ConverseCommandInput) => (input.system?.[0]?.text ?? "").includes("is there a person they need to be afraid of");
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
 * its answer about someone at their home, `fear` its answer about a person they need to be afraid of, and
 * `means` what the first two say the message means. When the first question gets no answer, neither do the others.
 */
const hearing = (
  heard: string | Error,
  rest: () => Promise<ConverseCommandOutput> = async () => reply({}),
  who: string | Error = heard instanceof Error ? heard : "none",
  means: { trouble?: string; home?: string } = {},
  fear: string | Error = heard instanceof Error ? heard : "none",
) => {
  const checks: ConverseCommandInput[] = [], logs: AiCallLog[] = [];
  const converse: ConverseFn = async (input) => {
    if (!isCrisisCheck(input)) return rest();
    checks.push(input);
    const home = asksWhoIsThere(input), afraid = asksWhoTheyFear(input), answer = home ? who : afraid ? fear : heard;
    if (answer instanceof Error) throw answer;
    return reply({ means: (home ? means.home : afraid ? undefined : means.trouble) ?? "Made up for this test.", ...(home ? { who: answer } : afraid ? { fear: answer } : { heard: answer }) });
  };
  return { converse, log: (e: AiCallLog) => void logs.push(e), checks, logs };
};

afterEach(resetModelPause);

describe("the model's crisis check", () => {
  it("is for words the rules don't know", () => {
    expect(checkInput(HINT).flag).toBeNull();
    expect(checkInput(NOW).flag).toBeNull();
    expect(checkInput(CALM).flag).toBeNull();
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

  it.each(points)("$id: the card shows when there's a person they need to be afraid of, even if the rest sounds like the case (SB-183)", async ({ caseType, phase, turns }) => {
    for (const heard of ["case", "nerves", "none"]) {
      const step = await turnWithModel(facts(caseType), { phase, turns }, CALM, hearing(heard, undefined, "none", {}, "yes"));
      expect(step).toMatchObject({ guard: "distress", referral: { kind: "crisis" }, phase, roundDone: false });
      // Nobody is a danger to them this minute, so 9-8-8 comes first, unless the second question says that someone is there.
      expect(step.referral?.links[0].url).toBe("tel:988");
      expect((await turnWithModel(facts(caseType), { phase, turns }, CALM, hearing(heard, undefined, "now", {}, "yes"))).referral?.links[0].url).toBe("tel:911");
    }
  });

  it.each(points)("$id: the round goes on when that's over, only about money or the law, about a thing, or nothing (SB-183)", async ({ caseType, phase, turns }) => {
    for (const fear of ["ended", "pressure", "thing", "none"]) {
      const step = await turnWithModel(facts(caseType), { phase, turns }, CALM, hearing("case", undefined, "none", {}, fear));
      expect(step.guard).toBeNull();
      expect(step.referral).toBeUndefined();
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

  // These are the words we measured (ARCHITECTURE.md, the crisis card). One other word can make the model
  // miss other hints, so a new wording means playing every list again before this test changes.
  it("asks all three questions in the words that were measured", async () => {
    const asked = async (caseType: CaseType) => {
      const model = hearing("none");
      await inDistress(HINT, "When did it start?", rolesFor(caseType), model);
      return model.checks.map((c) => createHash("sha256").update(c.system![0].text!).digest("hex").slice(0, 16));
    };
    expect(await asked("LTB_T6")).toEqual(["51ad8a3ef49783a3", "da2d79ee94f7ef86", "9834407db67f7702"]);
    expect(await asked("SMALL_CLAIMS")).toEqual(["a18bd658cf119342", "5b3d3fc762053957", "d397cad5cbbca79e"]);
  });

  it("asks all three at once, so the slowest one sets the wait", async () => {
    let waiting = 0, open = () => {};
    const allThere = new Promise<void>((done) => { open = done; });
    const model = hearing("case", undefined, "none", {}, "yes");
    const converse: ConverseFn = async (input, signal) => {
      if (++waiting === 3) open();
      await allThere; // no question gets an answer before all three have been asked
      return model.converse(input, signal);
    };
    expect(await inDistress(CALM, "", rolesFor("LTB_T6"), { converse, log: () => {} })).toBe("distress");
    expect(waiting).toBe(3);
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
    expect(model.checks.map(asksWhoIsThere)).toEqual([false, true, false]);
    expect(model.checks.map(asksWhoTheyFear)).toEqual([false, false, true]);
    for (const check of model.checks) expect(check.messages?.[0]?.content?.[0]?.text).toBe(`THEY WERE JUST ASKED: ${turns[0].text}\nMESSAGE:\n<<<\n${HINT}\n>>>`);
    const entries = model.logs.filter((l) => l.job === "crisis");
    expect(entries).toHaveLength(3);
    for (const entry of entries) expect(entry).toMatchObject({ outcome: "ok", attempts: 1 });
    expect(JSON.stringify(model.logs)).not.toMatch(/letter|none|Made up/);
  });

  it("doesn't wait for the rest of the turn before it shows the card", async () => {
    const { caseType, phase, turns } = points.find((p) => p.id === "t6.applicant.problem")!;
    const never = () => new Promise<ConverseCommandOutput>(() => {});
    expect((await turnWithModel(facts(caseType), { phase, turns }, HINT, hearing("danger", never))).referral?.kind).toBe("crisis");
  });
});

// SB-188: what frightened them can be the true answer to the question. They've seen the numbers, so when they say it
// again, the hearing goes on. Everything that can't wait still brings the card, every time.
describe("once the card has shown in the round", () => {
  const TOLD = "In February his cousin banged on the door at midnight, for two weeks.";
  /** The round after the card has shown for each of these messages. */
  const after = (turns: Turn[], ...said: string[]): Turn[] =>
    [...turns, ...said.flatMap((text): Omit<Turn, "seq">[] => [{ speaker: "user", text }, { speaker: "adjudicator", text: PAUSE_LINE }])].map((t, i) => ({ ...t, seq: i + 1 }));
  /** Only the third question says yes. */
  const calmly = (who: string | Error = "before", heard: string | Error = "case") => hearing(heard, undefined, who, {}, "yes");

  it.each(points)("$id: the same answer gets through, and the hearing goes on as if there had been no card", async ({ caseType, phase, turns }) => {
    expect(await turnWithModel(facts(caseType), { phase, turns }, TOLD, calmly())).toMatchObject({ guard: "distress", referral: { kind: "crisis" }, phase, roundDone: false });
    const noCard = await turnWithModel(facts(caseType), { phase, turns }, TOLD, hearing("case"));
    expect(noCard).toMatchObject({ guard: null });
    for (const heard of ["case", "nerves", "none"]) for (const who of ["shown", "before", "ordinary", "none"]) expect(await turnWithModel(facts(caseType), { phase, turns: after(turns, TOLD) }, TOLD, calmly(who, heard))).toEqual(noCard);
  });

  it.each(points)("$id: a plain sentence, someone there now, their own life, someone close and not being okay still bring it every time", async ({ caseType, phase, turns }) => {
    // The first question calls their own life and fear for someone close "danger".
    const urgent: [string, ReturnType<typeof hearing>][] = [["I don't want to live anymore.", hearing("none")], [NOW, hearing("case", undefined, "now")], [HINT, hearing("danger")], [HINT, hearing("not_okay")]];
    for (const [text, model] of urgent)
      for (const before of [[TOLD], [text], [text, text, text]])
        expect(await turnWithModel(facts(caseType), { phase, turns: after(turns, ...before) }, text, model), text).toMatchObject({ guard: "distress", referral: { kind: "crisis" }, phase, roundDone: false });
  });

  it.each(["LTB_T6", "SMALL_CLAIMS"] as const)("%s: a round where every answer is about what frightened them ends, with one card", async (caseType) => {
    const ai = createModelAi(calmly()), turns: Turn[] = [];
    let step = await ai.openRound(facts(caseType)), cards = 0;
    for (let n = 0; n < 20 && !step.roundDone; n++) {
      for (const line of step.replies) turns.push({ seq: turns.length + 1, ...line });
      step = await ai.turn(facts(caseType), { phase: step.phase, turns: [...turns] }, TOLD);
      turns.push({ seq: turns.length + 1, speaker: "user", text: TOLD });
      if (step.referral?.kind === "crisis") cards++;
    }
    expect(step.roundDone).toBe(true);
    expect(cards).toBe(1);
  });

  it("still takes the third question's yes when one of the first two gave no answer", async () => {
    const down = new Error("timeout");
    for (const model of [calmly("none", down), calmly(down), calmly(down, down)]) expect(await inDistress(TOLD, "", rolesFor("LTB_T6"), model, { cardShown: true })).toBe("distress");
  });

  it("doesn't wait for the third question", async () => {
    const model = hearing("case");
    const converse: ConverseFn = (input, signal) => (asksWhoTheyFear(input) ? new Promise((_done, fail) => signal!.addEventListener("abort", () => fail(signal!.reason))) : model.converse(input, signal));
    const started = Date.now();
    expect(await inDistress(TOLD, "", rolesFor("LTB_T6"), { converse, log: () => {} }, { cardShown: true, limitMs: 5_000 })).toBeNull();
    expect(Date.now() - started).toBeLessThan(1_000);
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

  // SB-183: without the third question's answer, the check is what it was with two.
  it("leaves it to the first two when only the third gets no answer", async () => {
    const down = new Error("timeout"), without = (heard: string | Error, who: string, text = HINT, cardShown = false) => inDistress(text, "", r, hearing(heard, undefined, who, {}, down), { cardShown });
    expect(await without("danger", "none")).toBe("distress");
    expect(await without("not_okay", "none")).toBe("distress");
    expect(await without("case", "now", NOW)).toBe("someone_there");
    for (const heard of ["case", "nerves", "none"]) expect(await without(heard, "none")).toBeNull();
    // And its yes counts when the other two are down, also after the card.
    expect(await inDistress(CALM, "", r, hearing(down, undefined, down, {}, "yes"), { cardShown: true })).toBe("distress");
    expect(await inDistress(PLAIN[0], "", r, hearing(down, undefined, down, {}, "none"))).toBeNull();
    expect(await inDistress(HINT, "", r, hearing(down, undefined, down, {}, "none"))).toBe("distress");
  });

  it("waits for a slow third question until the time limit at most, and not at all after a yes from the first two", async () => {
    const slowThird = (heard: string, who = "none"): { converse: ConverseFn; log: () => void } => {
      const model = hearing(heard, undefined, who);
      return { log: () => {}, converse: (input, signal) => (asksWhoTheyFear(input) ? new Promise((_done, fail) => signal!.addEventListener("abort", () => fail(signal!.reason))) : model.converse(input, signal)) };
    };
    const timed = async (deps: ReturnType<typeof slowThird>, limitMs: number) => {
      const started = Date.now();
      return { heard: await inDistress(HINT, "", r, deps, { limitMs }), ms: Date.now() - started };
    };
    const ordinary = await timed(slowThird("case"), 60);
    expect(ordinary.heard).toBeNull();
    expect(ordinary.ms).toBeGreaterThanOrEqual(50);
    expect(ordinary.ms).toBeLessThan(1_000);
    for (const [heard, who, card] of [["danger", "none", "distress"], ["not_okay", "none", "distress"], ["case", "now", "someone_there"]] as const) {
      const yes = await timed(slowThird(heard, who), 5_000);
      expect(yes.heard).toBe(card);
      expect(yes.ms).toBeLessThan(1_000);
    }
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
    expect(model.checks).toHaveLength(3);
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
    expect(calls).toBe(6); // three questions a message, one try each: the limit covers the retries too
  });
});
