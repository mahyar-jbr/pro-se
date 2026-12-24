// SB-126: the adjudicator listens. A question the person has already answered is left out, code has the
// last word on what counts as answered, and saying it all at once never lowers the score. The openings
// are from FE's guest rounds on the live site, Dec 22, when every one of these questions was still asked.
import type { ConverseCommandInput, ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { describe, expect, it } from "vitest";
import { LIMITS, type AiStep, type CaseFacts, type Phase, type Turn } from "../../api/contract.ts";
import { getBank } from "../src/bank.ts";
import { countLeftOut, datedWords, openRound, turn } from "../src/hearing.ts";
import { turnWithModel, type ModelDeps } from "../src/replies.ts";
import { scoreRound } from "../src/score.ts";
import { clauses, holdsAnswer, leavesOutExhibit, saysOfExhibit, sentences, withDayBefore } from "../src/text.ts";

const heat: CaseFacts = {
  caseType: "LTB_T6",
  title: "No heat in Unit 4 (sample case)",
  details: { fileNumber: "SAMPLE-T6-0001", unitAddress: "Unit 4, 88 Example Avenue, Toronto", landlordName: "Example Property Management Ltd." },
  events: [
    { date: "2026-11-03", what: "The tenant texts the property manager that the heat isn't working.", exhibitNumber: 1 },
    { date: "2026-12-14", what: "The heat works again." },
  ],
  exhibits: [1, 2, 3, 4, 5, 6].map((n) => ({ number: n, title: `Exhibit title ${n}` })),
};
const claim: CaseFacts = {
  caseType: "SMALL_CLAIMS",
  title: "Deposit not returned (fictional)",
  details: { plaintiffName: "Sam Rivera", defendantName: "Example Renovations Ltd." },
  events: [{ date: "2026-08-04", what: "The plaintiff pays a $2,400 deposit for a kitchen renovation.", exhibitNumber: 1 }],
  exhibits: [1, 2, 3].map((n) => ({ number: n, title: `Exhibit title ${n}` })),
};

const numbers = (facts: CaseFacts) => facts.exhibits.map((e) => e.number);

const LAPTOP =
  "I filed because my apartment had no heat for weeks. On November 3 I texted the property manager, that is Exhibit 1. On November 12 I took a photo of the thermostat and it was 15 degrees. The city inspected later that month and said the heating was not working.";
const PHONE =
  "There was no heat in my unit from November 3 to December 14. I texted the property manager on November 3, Exhibit 1. The city inspected on November 24, Exhibit 5.";
const COMPLETE =
  "There was no heat in my unit from November 3 to December 14. I texted the property manager on November 3, that's Exhibit 1. On November 10 they booked a technician, Exhibit 2, but nobody came. We slept in our coats and couldn't use the bedroom. I'm asking the Board for a rent abatement.";
const CLAIM_OPENING =
  "I'm claiming $2,400, the deposit I paid the defendant for a kitchen renovation. I paid it on August 4, 2026, Exhibit 1. The defendant never started the work and kept the deposit.";

const messageOf = (input: ConverseCommandInput) => input.messages?.[0]?.content?.[0]?.text ?? "";
const answer = (value: unknown) =>
  ({
    output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "answer", input: value as never } }] } },
    usage: { inputTokens: 300, outputTokens: 20, totalTokens: 320 },
    stopReason: "tool_use",
    metrics: { latencyMs: 300 },
    $metadata: {},
  }) as ConverseCommandOutput;

type Script = {
  /** By the start of a question: the sentences the model says answer it. */
  hears?: Record<string, RegExp>;
  /** The model's whole reply about what's already answered, or an error. */
  already?: (message: string) => unknown;
  judge?: (message: string) => unknown;
  /** What the crisis check hears in a message; nothing unless a test says so. */
  crisis?: (message: string) => unknown;
};

/** A fake model. It keeps what it was sent about already answered questions. */
function model(script: Script = {}) {
  const sent: string[] = [];
  const deps: ModelDeps = {
    converse: async (input) => {
      const system = input.system?.[0]?.text ?? "";
      const text = messageOf(input);
      if (system.includes("has already answered, so they don't have to say the same thing twice.")) {
        sent.push(text);
        const reply = script.already
          ? script.already(text)
          : {
              questions: [...text.matchAll(/^Q(\d+): (.+)$/gm)].map(([, q, question]) => {
                const said = Object.entries(script.hears ?? {}).find(([start]) => question.startsWith(start))?.[1];
                const at = said ? [...text.matchAll(/^S(\d+): (.+)$/gm)].filter(([, , s]) => said.test(s)).map(([, n]) => Number(n)) : [];
                return { question: Number(q), sentences: at, answered: at.length > 0 };
              }),
            };
        if (reply instanceof Error) throw reply;
        return answer(reply);
      }
      if (system.includes("crisis lines")) return answer(script.crisis?.(text) ?? { means: "", heard: "none" });
      if (system.includes("You check one thing")) return answer(script.judge?.(text) ?? { answered: "yes", missing: "none" });
      if (system.includes("Pick the one or two positions")) return answer({ ids: ["none"] });
      if (system.includes("You screen one message")) return answer({ flag: "none", said: "it" });
      if (system.includes("You check one line")) return answer({ why: "", allow: true });
      return answer({ facts: [], text: "", whole: true });
    },
    log: () => {},
  };
  return { deps, sent };
}

/** Plays a round the way the route does. `say` gives the words for the line that waits, by its question ID. */
async function play(facts: CaseFacts, deps: ModelDeps, say: (id: string, n: number) => string, opts: { startPhase?: Phase; max?: number } = {}) {
  const turns: Turn[] = [];
  const steps: AiStep[] = [];
  const save = (s: AiStep) => {
    steps.push(s);
    s.replies.forEach((r) => turns.push({ seq: turns.length + 1, ...r }));
  };
  save(openRound(facts, { startPhase: opts.startPhase }));
  for (let n = 1; !steps.at(-1)!.roundDone && n <= (opts.max ?? 30); n++) {
    const text = say(turns.at(-1)!.questionId ?? "", n);
    const step = await turnWithModel(facts, { phase: steps.at(-1)!.phase, turns: [...turns] }, text, deps);
    turns.push({ seq: turns.length + 1, speaker: "user", text });
    save(step);
  }
  const ids = turns.map((t) => t.questionId);
  return { turns, steps, ids, answers: turns.filter((t) => t.speaker === "user").length, asked: (name: string) => ids.filter((id) => id?.endsWith(`.${name}`)).length };
}

/** Plain answers, one fact each, for the questions that are still asked. */
const T6_ANSWERS: Record<string, string> = {
  "t6.roll_call.open": "I'm Sam Rivera, the tenant.",
  "t6.procedure.exhibits_and_questions": "No questions.",
  "t6.applicant.why_filed": "I filed because there was no heat in my unit.",
  "t6.applicant.problem": "There was no heat in the unit.",
  "t6.applicant.started": "It started on November 3.",
  "t6.applicant.told_landlord": "On November 3 I texted the property manager, that's Exhibit 1.",
  "t6.applicant.told_exhibit": "Exhibit 1.",
  "t6.applicant.landlord_response": "On November 10 they booked a technician, Exhibit 2, but nobody came.",
  "t6.applicant.still_happening": "No, it stopped on December 14.",
  "t6.applicant.effect": "We slept in our coats and couldn't use the bedroom.",
  "t6.applicant.remedy": "I'm asking the Board for a rent abatement.",
  "t6.respondent.tenant_questions": "No, I have no questions.",
  "t6.questions.other_contact": "No, I only sent the text in Exhibit 1.",
  "t6.questions.exhibit_date": "It's dated November 12.",
  "t6.questions.exhibit_who": "I made it on November 17.",
  "t6.closing.tenant": "There was no heat from November 3 to December 14, and Exhibit 1 is my text about it.",
};
const says = (opening: string, more: Record<string, string> = {}) => (id: string) =>
  more[id] ?? (id === "t6.applicant.why_filed" ? opening : T6_ANSWERS[id]) ?? "On November 3, that's Exhibit 1.";

const HEARS = {
  "What exactly is the problem": /no heat/i,
  "When did the problem start": /started on|from November 3/i,
  "When did you first tell the landlord": /texted the property manager/i,
  "What did the landlord do": /booked a technician/i,
  "Is the problem still happening": /to December 14|stopped on/i,
  "How did the problem affect": /slept in our coats/i,
  "What are you asking the Board": /asking the Board/i,
};

describe("questions the person has already answered", () => {
  it("are all still asked, 15 answers in, when the opening only names the problem and the model hears nothing", async () => {
    expect((await play(heat, model().deps, says("I filed about my unit."))).answers).toBe(15);
  });

  it("are left out after FE's laptop opening: the problem and the first text", async () => {
    const { turns, answers, asked } = await play(heat, model({ hears: HEARS }).deps, says(LAPTOP));
    expect([asked("problem"), asked("told_landlord"), asked("started")]).toEqual([0, 0, 1]);
    const at = turns.findIndex((t) => t.text === LAPTOP);
    expect(turns.slice(at + 1, at + 3).map((t) => t.text)).toEqual([
      "Thank you. You've already answered some of my questions.",
      "When did the problem start?",
    ]);
    expect(answers).toBe(13);
  });

  it("are left out after FE's phone opening: when it started, when it stopped and the first text too", async () => {
    const { answers, asked } = await play(heat, model({ hears: HEARS }).deps, says(PHONE));
    expect(["problem", "started", "told_landlord", "still_happening"].map(asked)).toEqual([0, 0, 0, 0]);
    expect(answers).toBe(11);
  });

  it("are all left out after a complete opening, so the score is 8 answers away", async () => {
    const { answers, asked, turns } = await play(heat, model({ hears: HEARS }).deps, says(COMPLETE));
    expect(["problem", "started", "told_landlord", "landlord_response", "still_happening", "effect", "remedy"].map(asked)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(answers).toBe(8);
    // The other side comes next. "Thank you" is in that line already, so nothing else is said first.
    const at = turns.findIndex((t) => t.text === COMPLETE);
    expect(turns[at + 1].questionId).toBe("t6.respondent.handoff");
    expect(asked("already_answered")).toBe(0);
  });

  it("are left out later in the round too, and the adjudicator says so only once", async () => {
    const { asked, turns } = await play(
      heat,
      model({ hears: HEARS }).deps,
      says("I filed because there was no heat in my unit.", {
        "t6.applicant.started": "It started on November 3 and I texted the property manager that day, November 3, Exhibit 1.",
        "t6.applicant.landlord_response": "On November 10 they booked a technician, Exhibit 2, and it stopped on December 14.",
      }),
    );
    expect([asked("problem"), asked("told_landlord"), asked("still_happening")]).toEqual([0, 0, 0]);
    expect(asked("already_answered")).toBe(1);
    expect(turns.filter((t) => t.text.includes("already answered"))).toHaveLength(1);
  });

  it("work the same way in Small Claims, where the evidence always starts with what happened", async () => {
    const { deps } = model({ hears: { "When did it happen": /paid it on/, "What did the defendant do": /never started/, "How much money": /claiming \$/ } });
    const { answers, asked, turns } = await play(claim, deps, (id) => (id === "sc.applicant.opening" ? CLAIM_OPENING : "On August 4, 2026 I paid the deposit, that's Exhibit 1."));
    expect(["what_happened", "documents", "when", "defendant_part", "amount"].map(asked)).toEqual([1, 1, 0, 0, 0]);
    // In a real trial an opening isn't evidence, so that question comes right after the oath.
    const at = turns.findIndex((t) => t.text === CLAIM_OPENING);
    expect(turns.slice(at + 1, at + 3).map((t) => t.questionId)).toEqual(["sc.applicant.oath", "sc.applicant.what_happened"]);
    expect(turns.slice(at + 4, at + 6).map((t) => t.questionId)).toEqual(["sc.aside.already_answered", "sc.applicant.documents"]);
    expect(answers).toBe(11);
  });

  it("never reach past the user's own side", () => {
    for (const caseType of ["LTB_T6", "SMALL_CLAIMS"] as const) {
      const leftOut = getBank(caseType).items.filter((i) => i.answeredBy);
      expect(leftOut.length).toBeGreaterThan(0);
      expect(leftOut.every((i) => i.phase === "applicant_case" && i.speaker === "adjudicator" && i.expects === "answer")).toBe(true);
    }
  });
});

describe("the exhibit number is what's missing", () => {
  const NO_NUMBER = "There was no heat in my unit from November 3 to December 14. On November 3 I texted the property manager.";

  it("so the adjudicator asks for it, once, instead of when and how", async () => {
    const { turns, asked } = await play(heat, model({ hears: HEARS }).deps, says(NO_NUMBER));
    const at = turns.findIndex((t) => t.text === NO_NUMBER);
    expect(turns.slice(at + 1, at + 3).map((t) => t.text)).toEqual([
      "Thank you. You've already answered some of my questions.",
      "You said when you first told the landlord. Which exhibit shows that?",
    ]);
    expect([asked("told_exhibit"), asked("told_landlord")]).toEqual([1, 0]);
    // The hearing goes on from the question it replaced.
    expect(turns[at + 4].questionId).toBe("t6.applicant.landlord_response");
  });

  it("doesn't ask 'Which exhibit shows that?' as well after the opening", async () => {
    const judge = (text: string) => (text.includes(NO_NUMBER) ? { answered: "partly", missing: "exhibit" } : { answered: "yes", missing: "none" });
    const { asked } = await play(heat, model({ hears: HEARS, judge }).deps, says(NO_NUMBER));
    expect([asked("which_exhibit"), asked("told_exhibit")]).toEqual([0, 1]);
  });

  it("still asks 'Which exhibit shows that?' when the opening leaves out another document's number", async () => {
    const opening = `${LAPTOP} I also have a letter.`;
    const judge = (text: string) => (text.includes("I also have a letter.") ? { answered: "partly", missing: "detail" } : { answered: "yes", missing: "none" });
    expect((await play(heat, model({ hears: HEARS, judge }).deps, says(opening))).asked("told_exhibit")).toBe(0);
    const photo = "There was no heat in my unit. I have a photo of the thermostat.";
    const missing = (text: string) => (text.includes(photo) ? { answered: "partly", missing: "exhibit" } : { answered: "yes", missing: "none" });
    expect((await play(heat, model({ hears: HEARS, judge: missing }).deps, says(photo))).asked("which_exhibit")).toBe(1);
  });

  it("doesn't ask when there's nothing to number: a phone call, or a case with no exhibits", async () => {
    const called = "There was no heat in my unit from November 3 to December 14. I called the property manager on November 3.";
    const hears = { ...HEARS, "When did you first tell the landlord": /called the property manager|texted the property manager/ };
    const noExhibits: CaseFacts = { ...heat, exhibits: [] };
    for (const [facts, opening] of [[heat, called], [noExhibits, NO_NUMBER]] as const) {
      const { asked } = await play(facts, model({ hears }).deps, says(opening));
      expect([asked("told_exhibit"), asked("told_landlord")]).toEqual([0, 0]);
    }
  });

  it("finds the number wherever the person gave it for that document", () => {
    const left = (text: string, at = 0) => leavesOutExhibit(sentences(text), [at]);
    expect(left("On November 3 I texted the property manager.")).toBe(true);
    expect(left("I put in a maintenance request on November 3.")).toBe(true);
    expect(left("I sent the manager a WhatsApp on November 3.")).toBe(true);
    expect(left("I WhatsApped the manager on November 3.")).toBe(true);
    expect(left("I WhatsApped the manager on November 3. That's Exhibit 1.")).toBe(false);
    expect(left("I called the manager on WhatsApp on November 3.")).toBe(false);
    expect(left("On November 3 I texted the property manager, that is Exhibit 1.")).toBe(false);
    expect(left("I texted them on November 3. That's Exhibit 1.")).toBe(false);
    expect(left("I texted them on November 3. It got colder. The text is Exhibit 1.")).toBe(false);
    expect(left("I texted them on November 3. On November 12 I took a photo, Exhibit 3.")).toBe(true);
    expect(left("I called them on November 3.")).toBe(false);
  });

  // Spoken, with no full stops: the number is the text's when the next thing starts right after it, and another
  // document's when the words go on about that one.
  const asksAfter = (rest: string) => {
    const said = clauses(`the heat stopped on November 3 and I sent the property manager a text that morning ${rest}`);
    return leavesOutExhibit(said, [said.findIndex((s) => s.includes("a text that morning"))]);
  };

  it.each([
    "and I told them the unit was cold that's Exhibit 1 I took a photo of my thermometer on November 12 that's Exhibit 3",
    "and I told them the unit was cold that's exhibit one on November 10 they emailed me back exhibit two",
    "and I told them the unit was cold that's Exhibit 1 the manager emailed me back Exhibit 2",
    "and that's Exhibit 1 exhibit 3 is my photo of the thermometer",
    "and that is Exhibit 1, the bedroom was so cold that I took photos, that's Exhibit 3",
    "in Exhibit 1 I texted them again on November 5 and we slept in our coats",
  ])("finds it in speech too: %s", (rest) => expect(asksAfter(rest)).toBe(false));

  it.each([
    "and I told them the unit was cold I took a photo of my thermometer on November 12 that's Exhibit 3",
    "and I told them the unit was cold on November 10 they emailed me back exhibit two",
    "and then there's Exhibit 3 my photo of the thermometer",
    "and it was so cold you can see it in Exhibit 3 that's a photo of my thermometer",
    "and it was 15 degrees that's Exhibit 3 I took it on November 12 it's a photo of the thermometer",
    "and it was 15 degrees that's Exhibit 3 we took those pictures on November 12",
    "and I have Exhibit 3, the photo of the thermometer from November 12",
    "and I have Exhibit 3 they're photos of the thermometer",
    "and I have Exhibit 3 my screenshot of the thermostat",
  ])("still asks when the number is another document's: %s", (rest) => expect(asksAfter(rest)).toBe(true));
});

describe("the number of something else isn't the text's (SB-164)", () => {
  const exhibits = ["Text to the property manager", "Reply from the property manager", "Photo of the thermostat", "Follow-up email to the property manager", "City property standards inspection notice", "Hydro bill for November"].map((title, i) => ({ number: i + 1, title }));
  const TOLD = "I texted the property manager on November 3.";
  const typed = (text: string, titles = exhibits) => leavesOutExhibit(sentences(text), [0], titles);
  const spoken = (text: string) => leavesOutExhibit(clauses(text.replace(/[.,]/g, "")), [0], exhibits);

  it.each([
    "It was 15 degrees inside, Exhibit 3.",
    "The thermostat said 15 degrees. That's Exhibit 3.",
    "They said someone would come, Exhibit 2.",
    "The city came on November 24, Exhibit 5.",
    "My hydro bill went up, Exhibit 6.",
    "I have a photo of the thermostat, Exhibit 3.",
  ])("so the adjudicator still asks: %s", (next) => {
    expect(typed(`${TOLD} ${next}`)).toBe(true);
    expect(spoken(`${TOLD} ${next}`)).toBe(true);
    // Once they've given the text's own number, it isn't asked for.
    expect(typed(`${TOLD} That's Exhibit 1. ${next}`)).toBe(false);
    expect(spoken(`${TOLD} That's Exhibit 1. ${next}`)).toBe(false);
  });

  it("goes by today's rule when a title says nothing, or names a message", () => {
    const next = `${TOLD} It was 15 degrees inside, Exhibit 3.`;
    expect(typed(next, [])).toBe(false);
    for (const title of ["IMG_2034", "Photo of my letter", "Screenshot", "Photo of the text I sent"]) expect(typed(next, [{ number: 3, title }])).toBe(false);
  });

  // An opening as a laptop heard it, with no full stops. The model may point at the text, at what they told, or at both.
  const HEARD =
    "my heat stopped working on November 3rd 2026 I sent the property manager a text that morning and I told them the unit was cold that's Exhibit 1 " +
    "they wrote back on November 10th and said that someone would come to look at it that's Exhibit 2 nobody came that week on November 12th I took a " +
    "photo of my thermostat it showed 15 degrees that's Exhibit 3 I slept in my coat next to a small heater on November 17th I sent them an email and " +
    "I asked them again to fix the Heat that's Exhibit 4 on November 24th the city sent the landlord and notice about the heat that's Exhibit 5 my " +
    "hydro bill for that time is Exhibit 6 it's dated December 2nd the heat came back on December 14th 2026";
  it.each([[[0]], [[1]], [[0, 1]]])("so a whole spoken opening keeps its numbers apart, whichever sentences the model points at: %j", (at) => {
    expect(leavesOutExhibit(clauses(HEARD), at, exhibits)).toBe(false);
    expect(leavesOutExhibit(clauses(HEARD.replace(" that's Exhibit 1", "")), at, exhibits)).toBe(true);
  });

  it("finds the text's number before the telling too", () => {
    expect(leavesOutExhibit(clauses("it's all in Exhibit 1 I texted them on November 3"), [0], exhibits)).toBe(false);
    expect(typed("Exhibit 1 is the text I sent them on November 3. It was 15 degrees inside, Exhibit 3.")).toBe(false);
  });

  it("doesn't take the landlord's own letter for theirs, unless it's the only thing written", () => {
    const both = (text: string) => leavesOutExhibit(sentences(text), [0, 1], exhibits);
    expect(both("I texted them on November 3. They wrote back that someone would come. That's Exhibit 4.")).toBe(true);
    expect(both("I texted them on November 3. That's Exhibit 1. They wrote back that someone would come. That's Exhibit 2.")).toBe(false);
    // Someone else told the landlord for them.
    expect(typed("My daughter was there and she texted them on November 3.")).toBe(true);
    expect(typed("My daughter was there and she texted them on November 3. That's Exhibit 1.")).toBe(false);
  });

  it("goes by the first time they told them, up to the number that follows it", () => {
    const all = (text: string) => { const said = clauses(text); return leavesOutExhibit(said, said.map((_, i) => i), exhibits); };
    // The email's number isn't the text's, and the photo's number ends what they said about the text.
    expect(all("I texted them on November 3. It was 15 degrees, Exhibit 3. I sent them an email on November 17, that's Exhibit 4.")).toBe(true);
    // Two words for the same message.
    expect(all("I wrote to them on November 3. The text is Exhibit 1.")).toBe(false);
    // A photo was the first thing they sent.
    expect(all("I sent them a photo of the thermostat on November 3, that's Exhibit 3. I texted them later too.")).toBe(false);
    expect(all("I sent them a photo of the thermostat on November 3. My hydro bill went up, Exhibit 6. I texted them on November 17, Exhibit 1.")).toBe(true);
  });

  it("reaches the round: the adjudicator asks for the text's number, and only when it wasn't given", async () => {
    const titled: CaseFacts = { ...heat, exhibits };
    const opening = "There was no heat in my unit from November 3 to December 14. On November 3 I texted the property manager. It was 15 degrees inside, Exhibit 3.";
    expect((await play(titled, model({ hears: HEARS }).deps, says(opening))).asked("told_exhibit")).toBe(1);
    expect((await play(titled, model({ hears: HEARS }).deps, says(opening.replace("manager.", "manager, Exhibit 1.")))).asked("told_exhibit")).toBe(0);
  });

  it("counts a photo they sent", () => {
    expect(typed("I texted them a photo of the thermostat on November 3, Exhibit 3.")).toBe(false);
    expect(typed("I sent them photos on November 3. That's Exhibit 3.")).toBe(false);
    expect(typed("I sent them photos on November 3. My hydro bill went up, Exhibit 6.")).toBe(true);
    // One they only took is still something to number when there's nothing else to show.
    expect(typed("I told them on November 3 and took a photo that day.")).toBe(true);
  });
});

describe('the day is one sentence earlier: "I texted her that morning." (SB-164)', () => {
  const HEAT = "My heat stopped working on November 3, 2026.";
  // The model points at the sentence about telling the landlord, and at nothing else.
  const hears = { "When did the problem start": /stopped working/, "When did you first tell the landlord": /I texted/ };
  const asksOf = async (opening: string, facts = heat) => {
    const { asked } = await play(facts, model({ hears }).deps, says(opening));
    return { told: asked("told_landlord"), exhibit: asked("told_exhibit") };
  };

  it("doesn't ask when again", async () => {
    const end = "It came back on December 14, 2026.";
    expect(await asksOf(`${HEAT} I texted the property manager that morning. That's Exhibit 1. ${end}`)).toEqual({ told: 0, exhibit: 0 });
    expect(await asksOf(`${HEAT} I texted the property manager that morning. ${end}`)).toEqual({ told: 0, exhibit: 1 });
  });

  it("still asks when the day isn't right before it", async () => {
    const TOLD = "I texted the property manager that morning. That's Exhibit 1.";
    expect(await asksOf(`My heat stopped working. ${TOLD}`)).toEqual({ told: 1, exhibit: 0 });
    expect(await asksOf(`${HEAT} It was freezing. ${TOLD}`)).toEqual({ told: 1, exhibit: 0 });
  });

  it("only takes the day the problem started, as the model hears it or as the answer to that question", async () => {
    const TOLD = "I texted the property manager that morning. That's Exhibit 1.";
    expect(await asksOf(`The city inspected on November 24, 2026. ${TOLD}`)).toEqual({ told: 1, exhibit: 0 });
    const asked = { "t6.applicant.why_filed": "My heat stopped working.", "t6.applicant.started": `On November 3, 2026. ${TOLD}` };
    expect((await play(heat, model({ hears: { ...hears, "When did the problem start": /^never$/ } }).deps, says("", asked))).asked("told_landlord")).toBe(0);
  });

  it.each([
    ["I texted her that morning.", "I texted her on November 3, 2026."],
    ["That same day I called the office.", "on November 3, 2026 I called the office."],
    ["The same evening, I emailed them.", "on November 3, 2026, I emailed them."],
    ["Same day I texted him.", "on November 3, 2026 I texted him."],
    ["I wrote to them on that very night.", "I wrote to them on November 3, 2026."],
    ["That's the day I texted her.", "on November 3, 2026 I texted her."],
    ["Later that day I texted her.", "Later on November 3, 2026 I texted her."],
    ["When I got home I texted her that evening.", "When I got home I texted her on November 3, 2026."],
    ["By that afternoon she had my text.", "By on November 3, 2026 she had my text."],
    ["I texted her that very same day.", "I texted her on November 3, 2026."],
    ["I texted her the same day it happened.", "I texted her on November 3, 2026."],
    ["The day it started, I texted her.", "on November 3, 2026, I texted her."],
    ["Right away, that same morning, I texted her.", "Right away, on November 3, 2026, I texted her."],
  ])("puts the date in: %s", (sentence, dated) => expect(withDayBefore([HEAT, sentence], 1, [0])).toBe(dated));

  it.each([
    "It was November 3, 2026 when the heat stopped.",
    "November 3, 2026 was when it stopped.",
    "It stopped on November 3, 2026, a Tuesday.",
    "On November 3, 2026 I woke up at 6 in the morning and the heat was off.",
    "It stopped on November 3, 2026, and it never came on again.",
    "It was cold out on November 3, 2026, and that's when I found out the heat didn't work.",
    "I've had no heat since November 3, 2026.",
    "The elevator died on November 3, 2026, and I'm on the 14th floor.",
  ])("takes the date from: %s", (before) => expect(withDayBefore([before, "I texted her that morning."], 1, [0])).toBe("I texted her on November 3, 2026."));

  it.each([
    ["I texted her the next day.", HEAT],
    ["I texted her that week.", HEAT],
    ["I texted her in the morning.", HEAT],
    ["I texted her that morning.", "My heat stopped working in November."],
    ["I texted her that morning.", "It stopped on November 3 and came back on December 14."],
    ["On November 5 I texted her that I had no heat that morning.", HEAT],
    ["The next day was worse, so I texted her that morning.", HEAT],
    ["I texted her that morning.", "My heat stopped on November 3 and the next day my son got sick."],
    ["I waited two days and then I texted her that morning.", HEAT],
    ["On the 5th it was still off and I texted her that morning.", HEAT],
    // Dates that aren't one day.
    ["I emailed her that same day.", "The heating failed during the first week of November 2026."],
    ["I emailed her that same day.", "The heating failed in early November 2026."],
    ["I emailed her that same day.", "It went off the week of November 3, 2026."],
    ["I emailed her that same day.", "It got really cold a few days after November 3, 2026."],
    ["I emailed her that same day.", "It stopped around November 3, 2026."],
    ["I emailed her that same day.", "It stopped on November 3 or 4, 2026."],
    ["I emailed her that same day.", "It stopped on the 3rd or 4th of November 2026."],
    // Another day starts in between, or "the same day" is a day of its own.
    ["One really cold morning my son woke up sick, and I texted her that morning.", HEAT],
    ["The second time it went off, I texted her that morning.", HEAT],
    ["When it went off for good, I texted her that same day.", HEAT],
    ["The day the pipes froze, I texted her that morning.", HEAT],
    ["I put up with it for a while and then I texted her that night.", HEAT],
    ["I texted her that night.", "My heat stopped on November 3, 2026, came back on, and went off again."],
    ["I'd moved in on a Friday and I texted her that day.", HEAT],
    ["When I found that out I texted her that same evening.", HEAT],
    ["I didn't notice until I had an evening off, and I texted her that same evening.", HEAT],
    ["I've been texting her since that day.", HEAT],
    ["By that day she already had my text.", HEAT],
    ["I texted her the same day the city came.", HEAT],
    ["I texted her the same day I got back from my sister's.", HEAT],
    ["When I got the letter about my rent, I texted her that same day.", HEAT],
    ["I texted her the day it happened again.", HEAT],
    ["I texted her the same day it started raining.", HEAT],
  ])("leaves the words alone: %s (after: %s)", (sentence, before) => expect(withDayBefore([before, sentence], 1, [0])).toBe(sentence));

  it("leaves the words alone when the date is about something else", () =>
    expect(withDayBefore(["The city inspected on November 24, 2026.", "I texted her that morning."], 1, [])).toBe("I texted her that morning."));

  // Long sentences are cut into clauses, so the date can be a few clauses back.
  const last = (text: string) => { const said = clauses(text); return withDayBefore(said, said.length - 1, [...said.keys()]); };
  it("reads a sentence whole, though it's cut into clauses", () => {
    const evening = "I sent the manager a text that evening.";
    const dated = "I sent the manager a text on November 3, 2026.";
    expect(last(`We had our first really chilly day of the fall on November 3, 2026, and that's when I found out the heat didn't work. ${evening}`)).toBe(dated);
    expect(last("On November 3, 2026 I noticed the radiator in the bedroom was cold and then I checked the one in the living room and that was cold too. So that same evening I texted him."))
      .toBe("So on November 3, 2026 I texted him.");
    expect(last(`It broke on November 3, 2026, it was a Tuesday. ${evening}`)).toBe(dated);
    expect(last("The radiators went cold on November 3, 2026, and I had to work that same day and pick up my kids from school across town, so I sent the manager a text that evening."))
      .toBe("so I sent the manager a text on November 3, 2026.");
    // Not the sentence before that one.
    expect(last(`We had our first really chilly day on November 3, 2026. That's when I found out the heat didn't work. ${evening}`)).toBe(evening);
  });

  it("takes the nearest date, and in speech without full stops only one that isn't far back", () => {
    expect(last("the heat stopped on November 3 and I called the office and on November 5 it was still cold in the bedroom and I texted her that morning")).toBe("and I texted her on November 5");
    expect(last("the heat stopped on November 3 it was so cold in there and we wore our coats in the kitchen and I texted her that morning")).toBe("and I texted her on November 3");
    const long = "and we wore our coats in the kitchen and we moved the beds and we boiled water for the bath and we borrowed a heater from my sister and it kept blowing the fuse and we ate in the car and I texted her that morning";
    expect(last(`the heat stopped on November 3 it was so cold in there ${long}`)).toBe("and I texted her that morning");
  });
});

// FE's walk on dev, Dec 24: right after "November 3.", "that same morning" was asked for its exact date again.
describe('the day is in the answer before: "November 3." "I texted her that morning." (SB-175)', () => {
  const HEAT = "My heat stopped working on November 3, 2026.";
  const TOLD = "I texted the property manager that same morning. I still have the text.";
  const WHEN = "When did you first tell the landlord about the problem, and how?";
  const HEARD = { "What exactly is the problem": /stopped working/, "When did the problem start": /stopped working/ };
  // The model says a "when" without a date is missing its date, and hears only what `hears` gives it.
  const dateMissing = (message: string) => (/QUESTION: (?:When|What was the exact date)/.test(message) ? { answered: "partly", missing: "date" } : { answered: "yes", missing: "none" });
  const round = async (words: Record<string, string>, hears: Script["hears"] = {}) =>
    play(heat, model({ hears, judge: dateMissing }).deps, says("My unit had no heat.", Object.fromEntries(Object.entries(words).map(([id, text]) => [`t6.${id}`, text]))));

  it("doesn't ask for the exact date again, in FE's own words", async () => {
    const { turns, asked } = await round({
      "applicant.started": "Sometime in early November.",
      "followup.exact_date": "November 3.",
      "applicant.told_landlord": TOLD,
    });
    expect(asked("exact_date")).toBe(1);
    expect(turns[turns.findIndex((t) => t.text === TOLD) + 1].questionId).toBe("t6.applicant.landlord_response");
  });

  it("doesn't ask for it when the first answer about the start gave the day, or the opening did", async () => {
    expect((await round({ "applicant.started": "It started on November 3. It was freezing.", "applicant.told_landlord": TOLD })).asked("exact_date")).toBe(0);
    // The question about the start was left out, so the only date in the opening is that day.
    const opening = await round({ "applicant.why_filed": HEAT, "applicant.told_landlord": TOLD }, HEARD);
    expect([opening.asked("started"), opening.asked("told_landlord"), opening.asked("exact_date")]).toEqual([0, 1, 0]);
  });

  it("leaves out the question about telling the landlord when the next answer gives it", async () => {
    const hears = { "When did the problem start": /stopped working/, "When did you first tell the landlord": /I texted/ };
    const { turns, asked } = await round({ "applicant.why_filed": HEAT, "applicant.problem": "I texted the property manager that morning. That's Exhibit 1." }, hears);
    expect([asked("started"), asked("told_landlord")]).toEqual([0, 0]);
    // The score gives the points for both.
    expect(countLeftOut(getBank("LTB_T6"), turns, numbers(heat))).toBe(2);
  });

  it.each([
    ["no one day was given", { "applicant.started": "Sometime in early November.", "followup.exact_date": "I don't remember.", "applicant.told_landlord": TOLD }],
    ["another day starts in between", { "applicant.started": "It started on November 3. The next day it was worse.", "applicant.told_landlord": TOLD }],
    ["the day isn't the first thing they say", { "applicant.started": "It started on November 3.", "applicant.told_landlord": "I called first. I texted her that same morning." }],
  ])("still asks when %s", async (_, words) => {
    const { turns } = await round(words);
    const told = turns.findIndex((t) => t.text === words["applicant.told_landlord"]);
    expect(turns[told + 1].questionId).toBe("t6.followup.exact_date");
  });

  it("still asks when the opening gave two dates and the question about the start was left out", async () => {
    const words = { "applicant.why_filed": `The city inspected on November 24. ${HEAT}`, "applicant.told_landlord": TOLD };
    const { turns } = await round(words, HEARD);
    expect(turns[turns.findIndex((t) => t.text === TOLD) + 1].questionId).toBe("t6.followup.exact_date");
  });

  it("can't tell which day it started when two were given and nobody asked", () => {
    const bank = getBank("LTB_T6");
    const opening = (words: string) => ["why_filed", words, "told_landlord"].map((x, i): Turn => {
      const item = bank.items.find((q) => q.id === `t6.applicant.${x}`);
      return { seq: i + 1, speaker: item ? "adjudicator" : "user", text: item?.fallback ?? item?.text ?? x, ...(item && { questionId: item.id }) };
    });
    expect(datedWords(bank, opening(`${HEAT} I texted her that morning.`))[1]).toBe("I texted her on November 3, 2026.");
    expect(datedWords(bank, opening(`${HEAT} I texted her that morning. The city inspected on November 24.`))[1]).toBe("I texted her that morning.");
  });

  // said, the sentence each answer starts with, and the question it answers.
  const over = (before: string[], question: string, after: string[], startedAt = [...before.keys()]) => {
    const said = [...before, ...after];
    return withDayBefore(said, said.length - 1, startedAt, said.map((_, n) => (n === before.length ? question : undefined)));
  };
  it.each([
    [["November 3."], WHEN, ["I texted her that morning."]],
    [["november 3rd 2026"], WHEN, ["i texted her that morning"]],
    [["It started on November 3.", "It was freezing."], WHEN, ["I texted her that morning."]],
    [[HEAT], "What exactly is the problem in the unit?", ["I texted her that morning."]],
  ])("takes the day from %j, then %s %j", (before, question, after) => expect(over(before, question, after)).toMatch(/^i texted her on November 3(?:rd|, 2026| 2026|rd 2026)?\.?$/i));

  // Before "that morning", the new answer may only say who told them, and how.
  it.each([
    ["So I called her that morning.", "So I called her on November 3."],
    ["By phone, the same day.", "By phone, on November 3."],
    ["It was that same day, by text.", "It was on November 3, by text."],
    ["My husband called her that night.", "My husband called her on November 3."],
    ["I went down to the office later that morning and told them.", "I went down to the office later on November 3 and told them."],
    ["told the super later that day in person", "told the super later on November 3 in person"],
    ["The same day it happened, by email.", "on November 3, by email."],
  ])("puts the date in a new answer: %s", (after, dated) => expect(over(["November 3."], WHEN, [after])).toBe(dated));

  it.each([
    "I got the lab results in the mail and I took her a copy that very day.",
    "I got the lab results and took her a copy that very day.",
    "when i got the letter about my rent i answered it the same day",
    "My sister came over and I texted her that same evening.",
    "the plumber was in next door and he looked at mine i called her that same afternoon",
    "He came by for the rent, and that day I showed him how cold it was.",
    "There's no heat, and I texted her that morning.",
    "I called her and she came over that same day.",
    "They put up a notice that same day.",
  ])("still asks when something else happened first: %s", (after) => expect(over(["November 3."], WHEN, [after])).toBe(after));

  it.each([
    [["November 3.", "It was freezing.", "I had to buy a heater."], WHEN, ["I texted her that morning."]],
    [["November 3."], WHEN, ["The window broke too.", "I texted her that morning."]],
    [["November 3."], WHEN, ["I called her about the heat.", "The plumber came that same day."]],
    [["November 3."], "What did the landlord do after you told them?", ["They sent somebody that same day."]],
    [["November 3."], "What did the landlord do after you told them?", ["Sent somebody that same day."]],
    [["November 3."], "Is the problem still happening today? If it stopped, on what date?", ["It stopped that same day."]],
    [["November 3."], "You said when you first told the landlord. Which exhibit shows that?", ["The text from that morning."]],
    [["November 3, but I only saw it on the 5th."], WHEN, ["I texted her that morning."]],
    [["November 3 or 4."], WHEN, ["I texted her that morning."]],
  ])("leaves the words alone after %j, then %s %j", (before, question, after) => expect(over(before, question, after)).toBe(after.at(-1)));

  it("takes only the answer right before, and only the day the problem started", () => {
    for (const said of [["November 3.", "It was freezing.", "I texted her that morning."], ["november 3", "yes", "i texted her that morning"]])
      expect(withDayBefore(said, 2, [0], [undefined, "How did the problem affect your use of the unit?", WHEN])).toBe(said[2]);
    expect(over(["The city inspected on November 24."], WHEN, ["I texted her that morning."], [])).toBe("I texted her that morning.");
  });
});

describe("code has the last word", () => {
  /** The model says these sentences answer every question still to come. */
  const claimsAll = (sentence: number) => (text: string) => ({
    questions: [...text.matchAll(/^Q(\d+): /gm)].map(([, q]) => ({ question: Number(q), sentences: [sentence], answered: true })),
  });
  const next = async (opening: string, script: Script, facts = heat) => {
    const turns: Turn[] = openRound(facts, { startPhase: "applicant_case" }).replies.map((r, i) => ({ seq: i + 1, ...r }));
    return (await turnWithModel(facts, { phase: "applicant_case", turns }, opening, model(script).deps)).replies.map((r) => r.questionId);
  };

  it("asks every question when the model fails", async () => {
    const { answers, asked } = await play(heat, model({ already: () => new Error("overloaded") }).deps, says(COMPLETE));
    expect(answers).toBe(15);
    expect(asked("already_answered")).toBe(0);
  });

  it("asks when anyway if the words the model points at hold no date", async () => {
    expect(await next("There is no heat in my unit.", { already: claimsAll(1) })).toEqual(["t6.aside.already_answered", "t6.applicant.started"]);
  });

  it("asks when the model isn't sure it's answered, whatever it points at", async () => {
    const unsure = (text: string) => ({ questions: claimsAll(1)(text).questions.map((q) => ({ ...q, answered: false })) });
    expect(await next(COMPLETE, { already: unsure })).toEqual(["t6.applicant.problem"]);
  });

  it("hears the same facts in speech without full stops or digits", async () => {
    const speech = COMPLETE.replace(/Exhibit 1/g, "exhibit one").replace(/Exhibit 2/g, "exhibit number two").replace(/[.,]/g, "").toLowerCase();
    const { deps, sent } = model({ hears: HEARS });
    const { answers, asked } = await play(heat, deps, says(speech));
    expect([answers, asked("which_exhibit"), asked("told_exhibit")]).toEqual([8, 0, 0]);
    // Cut where a new clause starts, so the model can point at the part that answers a question.
    expect(sent[0]).toContain("S1: there was no heat in my unit from november 3 to december 14 i texted the property manager on november 3 that's exhibit one on november 10 they booked a technician exhibit number two\nS2: but nobody came");
  });

  it("asks anyway if the model points at nothing the person said", async () => {
    for (const at of [0, 9, -1]) expect(await next(COMPLETE, { already: claimsAll(at) })).toEqual(["t6.applicant.problem"]);
    expect(await next(COMPLETE, { already: () => ({ questions: [{ question: 1, sentences: [], answered: true }, { question: 12, sentences: [1], answered: true }] }) })).toEqual(["t6.applicant.problem"]);
  });

  it("knows what a question asks for", () => {
    const still = "Is the problem still happening today? If it stopped, on what date?";
    const amount = "How much money are you claiming, or what goods do you want returned, and why?";
    expect(holdsAnswer("When did the problem start?", "The heat went off.")).toBe(false);
    expect(holdsAnswer("When did the problem start?", "The heat went off on November 3.")).toBe(true);
    expect(holdsAnswer(still, "The heat went off on November 3.")).toBe(false);
    for (const said of ["It's still off today.", "There was no heat from Nov. 3 to Dec. 14.", "It lasted until December 14.", "It stopped on December 14."])
      expect(holdsAnswer(still, said), said).toBe(true);
    // Ended, but on what date? The one given is the date it started.
    for (const said of ["It started on March 2 and it's fixed now.", "It works right now.", "It's fixed."]) expect(holdsAnswer(still, said), said).toBe(false);
    expect(holdsAnswer(still, "It broke on March 3 and it was repaired on April 20.")).toBe(true);
    for (const said of ["It's off right now.", "It's been off since November 20.", "The heat isn't on right now."]) expect(holdsAnswer(still, said), said).toBe(true);
    const remedy = "What are you asking the Board to order?";
    for (const said of ["I'm asking for a rent abatement.", "I'd like my rent reduced.", "A rent abatement for six weeks.", "I want the leak fixed."]) expect(holdsAnswer(remedy, said), said).toBe(true);
    for (const said of ["We couldn't use the room.", "There was no heat in my unit."]) expect(holdsAnswer(remedy, said), said).toBe(false);
    expect(holdsAnswer(amount, "I want my deposit back.")).toBe(false);
    expect(holdsAnswer(amount, "I'm claiming $2,400, the deposit.")).toBe(true);
    expect(holdsAnswer(amount, "I want my bike back, it's mine.")).toBe(true);
    // Saying that a request is coming isn't the request.
    for (const said of ["I want to explain what happened with the heat, the texts I sent and what I'm asking for.", "I'd like to tell you what I want.", "I need to start with the texts."])
      expect(holdsAnswer(remedy, said), said).toBe(false);
    for (const said of ["What I'm asking for is the leak fixed.", "What I want is my rent back.", "I want to explain, and I'm asking for a rent abatement."]) expect(holdsAnswer(remedy, said), said).toBe(true);
    const problem = "What exactly is the problem in the unit?";
    expect(holdsAnswer(problem, "")).toBe(false);
    // What it did to them isn't what's wrong.
    for (const said of ["We couldn't use our bedroom for six weeks.", "I filed about my unit."]) expect(holdsAnswer(problem, said), said).toBe(false);
    for (const said of ["There was no heat.", "The fridge doesn't work.", "We've had ants in the kitchen.", "The smell from the hallway makes us sick."]) expect(holdsAnswer(problem, said), said).toBe(true);
  });

  it("sends the model only the person's own case: no roll call, no questions, nothing the guard stopped", async () => {
    const { deps, sent } = model();
    let stopped = false;
    await play(heat, deps, (id, n) => {
      if (id === "t6.applicant.problem" && !stopped) {
        stopped = true;
        return "Will I win? A rent abatement is what I want.";
      }
      if (id === "t6.applicant.started") return "Can you hear me? It started on November 3.";
      return says(PHONE)(id) + (n === 1 ? " I live in Unit 4." : "");
    }, { max: 7 });
    const last = sent.at(-1)!;
    expect(last).toContain("(asked: Let's begin with the tenant. Please tell me why you filed this application.)\nS1: There was no heat in my unit from November 3 to December 14.");
    expect(last).toContain("(asked: When did the problem start?)\nS5: It started on November 3.");
    expect(last).not.toMatch(/Unit 4|No questions|rent abatement|Can you hear me|property management/i);
    // Only what's still to come, in order, each with what answers it.
    expect(last).toContain("Q1: What did the landlord do after you told them?\n    Answered by: anything the landlord or their people did");
    expect(last.match(/^Q\d+: .+$/gm)).toEqual([
      "Q1: What did the landlord do after you told them?",
      "Q2: Is the problem still happening today? If it stopped, on what date?",
      "Q3: How did the problem affect your use of the unit?",
      "Q4: What are you asking the Board to order?",
    ]);
  });

  it("leaves out what brought the crisis card, and takes the next answer for the question before it (SB-140)", async () => {
    const hint = "There's been no heat since November 3, and I've written a letter for each of my kids, for after.";
    const { deps, sent } = model({ hears: { "When did the problem start": /since November 3/ }, crisis: (message) => ({ means: "", heard: message.includes(hint) ? "danger" : "none" }) });
    // The line after the card has no question ID, so "" is the answer they give next.
    const { steps, asked } = await play(heat, deps, says(hint, { "": "I filed because there was no heat in my unit." }), { startPhase: "applicant_case", max: 4 });
    expect(steps.map((s) => s.guard)).toEqual([null, "distress", null, null, null]);
    expect(sent.at(-1)).toContain("(asked: Let's begin with the tenant. Please tell me why you filed this application.)\nS1: I filed because there was no heat in my unit.");
    expect(sent.at(-1)).not.toMatch(/letter|since November 3/);
    expect(asked("started")).toBe(1);
  });

  it("asks nothing of the model outside the person's own side", async () => {
    const { deps, sent } = model();
    await play(heat, deps, says(PHONE), { startPhase: "respondent_case" });
    expect(sent).toEqual([]);
  });
});

describe("a correction later in the round", () => {
  it("counts from the next question on: nothing is remembered as answered", async () => {
    // After the correction the model no longer hears an answer, so the question that was covered is asked.
    const already = (text: string) => ({
      questions: text.includes("I got that wrong") ? [] : [...text.matchAll(/^Q(\d+): When did you first tell/gm)].map(([, q]) => ({ question: Number(q), sentences: [2], answered: true })),
    });
    const { asked } = await play(heat, model({ already }).deps, says(PHONE, { "t6.applicant.started": "It started on November 3. I got that wrong about the text, I'd have to look." }));
    expect(asked("told_landlord")).toBe(1);
  });

  it("is never contradicted: after a question is left out, the adjudicator says no date and no fact as settled", async () => {
    const { turns, asked } = await play(heat, model({ hears: HEARS }).deps, says(PHONE, {
      "t6.applicant.landlord_response": "Actually, I first texted them on November 5, not November 3. On November 10 they booked a technician, Exhibit 2.",
    }));
    expect(asked("told_landlord")).toBe(0);
    const at = turns.findIndex((t) => t.text === PHONE);
    for (const t of turns.slice(at).filter((t) => t.speaker === "adjudicator")) expect(t.text).not.toMatch(/November|December|\d{4}|text|heat/i);
  });

  it("can't be contradicted by any line: the adjudicator's lines carry only names, file numbers and exhibit numbers", () => {
    for (const caseType of ["LTB_T6", "SMALL_CLAIMS"] as const) {
      const fields = getBank(caseType).items.filter((i) => i.speaker === "adjudicator").flatMap((i) => Object.values(i.slots));
      for (const f of fields) expect(["details.fileNumber", "details.unitAddress", "details.plaintiffName", "details.defendantName", "exhibit.withoutDate", "exhibit.withoutMaker"]).toContain(f);
    }
  });
});

describe("the score when questions are left out", () => {
  const score = (turns: Turn[], caseType = heat.caseType, exhibits = heat.exhibits) => scoreRound({ caseType, transcript: turns, exhibits });
  const checks = ["dates", "exhibits", "answers", "time"] as const;
  // The facts of COMPLETE, one question at a time.
  const oneByOne = () => play(heat, model().deps, says("I filed because there was no heat in my unit."));
  const allAtOnce = (more: Record<string, string> = {}) => play(heat, model({ hears: HEARS }).deps, says(COMPLETE, more));

  it("is at least as high for the same facts in the opening as for one question at a time", async () => {
    const slow = await oneByOne();
    const quick = await allAtOnce();
    expect([slow.answers, quick.answers]).toEqual([15, 8]);
    const [a, b] = [await score(slow.turns), await score(quick.turns)];
    for (const c of checks) expect(b.checks[c], c).toBeGreaterThanOrEqual(a.checks[c]);
  });

  it("takes off no more for a slip or a slow answer than it does after 15 answers", async () => {
    const slips = {
      "t6.questions.exhibit_who": "I'm not sure about that one.",
      "t6.closing.tenant": "There was no heat from November 3 to December 14, and Exhibit 1 is my text about it. ".repeat(12),
    };
    const slow = await play(heat, model().deps, says("I filed because there was no heat in my unit.", slips));
    const quick = await allAtOnce(slips);
    const [a, b] = [await score(slow.turns), await score(quick.turns)];
    expect(a.checks.answers).toBeLessThan(25);
    expect(a.checks.time).toBeLessThan(25);
    for (const c of ["answers", "time"] as const) expect(b.checks[c], c).toBeGreaterThanOrEqual(a.checks[c]);
  });

  it("gives Small Claims the same credit", async () => {
    const bank = getBank("SMALL_CLAIMS");
    const { deps } = model({ hears: { "When did it happen": /paid it on/, "What did the defendant do": /never started/, "How much money": /claiming \$/ } });
    const { turns } = await play(claim, deps, (id) => (id === "sc.applicant.opening" ? CLAIM_OPENING : "On August 4, 2026 I paid the deposit, that's Exhibit 1."));
    expect(countLeftOut(bank, turns, numbers(claim))).toBe(3);
    expect((await score(turns, "SMALL_CLAIMS", claim.exhibits)).checks.time).toBe(25);
  });

  it("gives no credit for lines a round never reached", async () => {
    const bank = getBank("LTB_T6");
    // Started at the landlord's side, or ended early.
    expect(countLeftOut(bank, (await play(heat, model().deps, says(PHONE), { startPhase: "respondent_case" })).turns, numbers(heat))).toBe(0);
    expect(countLeftOut(bank, (await play(heat, model().deps, says(PHONE), { max: 4 })).turns, numbers(heat))).toBe(0);
    // Cut off by the turn limit, in the middle of the tenant's side.
    const turns: Turn[] = [];
    for (let i = 0; i < LIMITS.userTurnsPerRound - 1; i++) {
      turns.push({ seq: turns.length + 1, speaker: "adjudicator", text: "How did the problem affect your use of the unit?", questionId: "t6.applicant.effect" });
      turns.push({ seq: turns.length + 1, speaker: "user", text: "We were cold." });
    }
    const end = turn(heat, { phase: "applicant_case", turns }, "We were cold.");
    expect(end.roundDone).toBe(true);
    expect(countLeftOut(bank, [...turns, { seq: 40, speaker: "user", text: "We were cold." }, ...end.replies.map((r, i) => ({ seq: 41 + i, ...r }))], numbers(heat))).toBe(0);
  });

  it("gives no credit for a jump the person's words don't explain", () => {
    const line = (id: string): Turn => ({ seq: 1, speaker: "adjudicator", text: getBank("LTB_T6").items.find((i) => i.id === id)!.text, questionId: id });
    const said = (text: string): Turn => ({ seq: 2, speaker: "user", text });
    const jump = (words: string) => countLeftOut(getBank("LTB_T6"), [line("t6.applicant.problem"), said(words), line("t6.applicant.told_landlord")], numbers(heat));
    expect(jump("There's no heat.")).toBe(0);
    expect(jump("There's been no heat since November 3.")).toBe(1);
  });
});

describe("the adjudicator's own questions about exhibits", () => {
  const upTo = (facts: CaseFacts, words: string) => {
    let step = openRound(facts, { startPhase: "questions" });
    const turns: Turn[] = step.replies.map((r, i) => ({ seq: i + 1, ...r }));
    for (let i = 0; i < 2; i++) {
      step = turn(facts, { phase: "questions", turns: [...turns] }, words);
      turns.push({ seq: turns.length + 1, speaker: "user", text: words });
      step.replies.forEach((r) => turns.push({ seq: turns.length + 1, ...r }));
    }
    return turns.filter((t) => t.questionId?.includes("exhibit_")).map((t) => t.text);
  };

  it("are about two exhibits, so 'and when?' isn't asked of the one whose date was just given", () => {
    expect(upTo(heat, "It's dated November 3.")).toEqual(["I have a question for the tenant. What is the date on Exhibit 1?", "Who made Exhibit 2, and when?"]);
    // Everything named already: still two different ones.
    expect(upTo(heat, "Exhibits are Exhibit 1, Exhibit 2, Exhibit 3, Exhibit 4, Exhibit 5 and Exhibit 6.")).toEqual([
      "I have a question for the tenant. What is the date on Exhibit 1?",
      "Who made Exhibit 2, and when?",
    ]);
  });

  it("are about the same one when there's only one", () => {
    expect(upTo({ ...heat, exhibits: heat.exhibits.slice(0, 1) }, "It's dated November 3.")).toEqual([
      "I have a question for the tenant. What is the date on Exhibit 1?",
      "Who made Exhibit 1, and when?",
    ]);
  });

  // From FE's Small Claims round on dev, Dec 22: this answer gave every date and every maker, and the
  // judge then asked "What is the date on Exhibit 1?" and "Who made Exhibit 1, and when?".
  const EVERY_ONE =
    "Exhibit 2 is my quote, dated August 18, 2026, which Casey signed on August 21. Exhibit 1 is my invoice, dated September 14, 2026. Exhibit 3 is our text messages from September 13 to October 5, 2026. Exhibit 4 is my letter asking for payment, dated October 20, 2026.";
  const painter: CaseFacts = { ...claim, exhibits: [1, 2, 3, 4].map((n) => ({ number: n, title: `Exhibit title ${n}` })) };
  const trial = (documents: string, facts = painter) =>
    play(facts, model().deps, (id) =>
      id === "sc.applicant.documents" ? documents : id === "sc.questions.exhibit_who" ? "I made it, on September 14, 2026." : "It was September 12, 2026.",
    );

  it("are left out once the person has dated every exhibit and said who made each one", async () => {
    const { asked, turns } = await trial(EVERY_ONE);
    expect([asked("exhibit_date"), asked("exhibit_who")]).toEqual([0, 0]);
    // The defendant's question is the last one before the defendant's side.
    const at = turns.findIndex((t) => t.questionId === "sc.questions.first_contact");
    expect(turns[at + 2].questionId).toBe("sc.respondent.handoff");
    expect((await trial("I have some documents.")).asked("exhibit_date")).toBe(1);
  });

  it("are about the exhibit where something is still missing", async () => {
    const lines = async (documents: string) => (await trial(documents)).turns.filter((t) => t.questionId?.includes("exhibit_")).map((t) => t.text);
    // The next answer starts "It was September 12, 2026.", which is about the amount, not Exhibit 4.
    const noDate = EVERY_ONE.replace(", dated October 20, 2026", "");
    expect(await lines(noDate)).toEqual(["I have a question for the plaintiff. What is the date on Exhibit 4?"]);
    const noMaker = EVERY_ONE.replace("my invoice", "an estimate");
    expect(await lines(noMaker)).toEqual(["Who made Exhibit 1, and when?"]);
  });

  it("count toward the score when they're left out, like any question already answered", async () => {
    const { turns } = await trial(EVERY_ONE);
    expect(countLeftOut(getBank("SMALL_CLAIMS"), turns, numbers(painter))).toBe(2);
    // Asked, so nothing was left out.
    expect(countLeftOut(getBank("SMALL_CLAIMS"), (await trial("I have some documents.")).turns, numbers(painter))).toBe(0);
    // A case with no exhibits is asked in general, and a round that skips the question has no credit for it.
    expect((await trial("I have no documents.", { ...claim, exhibits: [] })).asked("exhibit_date")).toBe(1);
    expect(countLeftOut(getBank("SMALL_CLAIMS"), turns, [])).toBe(0);
  });

  it("know what was said about an exhibit: in its own sentence, or in the one next to it that points there", () => {
    const date = (text: string, n = 1) => saysOfExhibit("date", n, sentences(text));
    const maker = (text: string, n = 1) => saysOfExhibit("maker", n, sentences(text));
    for (const said of [
      "Exhibit 1 is dated November 3.",
      "I texted them on November 3. That's Exhibit 1.",
      "This is Exhibit 1. It's from November 3.",
      "Exhibits 1 and 2 are from November 3.",
      "Exhibit 1 is from November 3 and Exhibit 2 is from November 10.",
      "Exhibit 1 is a photo. I took it on November 12.",
      "Exhibit 1 is our texts. They're from November 3 to November 10.",
    ]) expect(date(said), said).toBe(true);
    for (const said of [
      "Exhibit 1 is my text.",
      "It went off on November 3. Exhibit 1 is a photo.",
      "Exhibit 1 is a photo. The heat went off on November 3.",
      "Exhibit 2 is dated November 3.",
      // One date, two exhibits: whose is it?
      "Exhibit 1 is the text and Exhibit 2 is the reply from November 10.",
      "On November 3 I sent Exhibit 2. That's a reply to Exhibit 1.",
      "Exhibit 1 is a photo. I texted them on November 3.",
      "Exhibit 1 is a photo. They came on November 10.",
    ]) expect(date(said), said).toBe(false);
    for (const said of [
      "Exhibit 1 is my text.",
      "Exhibit 1 is the city's report.",
      "I took the photo in Exhibit 1.",
      "I texted the property manager. That's Exhibit 1.",
      "Exhibit 1 is a letter written by the landlord.",
      "This is Exhibit 1. I made it on November 17.",
      "Exhibit 1 is a text. Casey sent it on October 2.",
    ]) expect(maker(said), said).toBe(true);
    for (const said of ["Exhibit 1 is a photo.", "Exhibit 1 is a photo. I texted them on November 3.", "It's Exhibit 1.", "That's in Exhibit 1.", "Exhibit 2 is my text.", "What's Exhibit 1?"]) expect(maker(said), said).toBe(false);
  });

  it("don't count what the person asked, or a message the guard stopped", async () => {
    const lines = async (documents: string) => (await trial(documents)).turns.filter((t) => t.questionId?.includes("exhibit_date")).map((t) => t.text);
    expect(await lines(EVERY_ONE.replace("dated September 14, 2026.", "right?") + " Is Exhibit 1 dated September 14, 2026?")).toEqual([
      "I have a question for the plaintiff. What is the date on Exhibit 1?",
    ]);
    const turns: Turn[] = [
      { seq: 1, speaker: "adjudicator", text: "Which documents show what you've told me?", questionId: "sc.applicant.documents" },
      { seq: 2, speaker: "user", text: `${EVERY_ONE} Will I win?` },
      { seq: 3, speaker: "adjudicator", text: "I can't give advice in this trial. Let's go back to the question." },
      { seq: 4, speaker: "adjudicator", text: "Which documents show what you've told me?", questionId: "sc.applicant.documents" },
      { seq: 5, speaker: "user", text: "Just the invoice." },
      { seq: 6, speaker: "other_side", text: "When did you first contact me about it, and how?", questionId: "sc.questions.first_contact" },
    ];
    expect(turn(painter, { phase: "questions", turns }, "On September 30.").replies[0].text).toBe("I have a question for the plaintiff. What is the date on Exhibit 1?");
  });
});

describe("after 'Let me ask that again', the question itself comes back (SB-126)", () => {
  const REASK = "Let me ask that again. Please answer the question first, then add anything else.";
  // FE's round again: the answer was about the amount, and the question was never repeated.
  const PART = "What did the defendant do, or not do, that led to this claim?";
  const MISSED = "I'm claiming $3,850. That's the $4,850 on the quote, Exhibit 2, less the $1,000 deposit.";
  /** The model says every answer to these questions misses them. */
  const missing = (question: string) => (text: string) => (text.includes(`QUESTION: ${question}`) ? { answered: "no", missing: "detail" } : { answered: "yes", missing: "none" });
  const answersTo = (id: string, said: string) => (at: string) => (at === id ? said : "It was September 12, 2026, that's Exhibit 1.");

  it("in the same words, as the line that waits, and only once", async () => {
    const { turns, steps, asked } = await play(claim, model({ judge: missing(PART) }).deps, answersTo("sc.applicant.defendant_part", MISSED));
    const at = turns.findIndex((t) => t.text === MISSED);
    expect(turns.slice(at + 1, at + 3).map(({ speaker, text, questionId }) => ({ speaker, text, questionId }))).toEqual([
      { speaker: "adjudicator", text: REASK, questionId: "sc.followup.answer_first" },
      { speaker: "adjudicator", text: PART, questionId: "sc.applicant.defendant_part" },
    ]);
    const step = steps.find((s) => s.replies.some((r) => r.text === REASK))!;
    expect([step.phase, step.next, step.roundDone]).toEqual(["applicant_case", { turn: "answer", timeLimitSec: 60 }, false]);
    // The second answer missed it as well, and the hearing goes on.
    expect([asked("answer_first"), asked("defendant_part"), asked("documents")]).toEqual([1, 2, 1]);
  });

  it("with the opening's own time, not an answer's", async () => {
    const opening = "Please give your opening statement.";
    const { steps } = await play(claim, model({ judge: missing(`Let's begin with the plaintiff. ${opening}`) }).deps, answersTo("sc.applicant.opening", "Where do I start."), { max: 4 });
    const step = steps.find((s) => s.replies.some((r) => r.text === REASK))!;
    expect(step.replies.map((r) => r.questionId)).toEqual(["sc.followup.answer_first", "sc.applicant.opening"]);
    expect(step.next).toEqual({ turn: "opening", timeLimitSec: 180 });
  });

  it("but not after a followup that asks its own question", async () => {
    for (const [verdict, line] of [["date", "What was the exact date?"], ["exhibit", "Which exhibit shows that?"]] as const) {
      const judge = (text: string) => (text.includes("What did the landlord do") ? { answered: "partly", missing: verdict } : { answered: "yes", missing: "none" });
      const { steps } = await play(heat, model({ judge }).deps, says("I filed about my unit.", { "t6.applicant.landlord_response": "They sent someone, I have the text." }));
      expect(steps.filter((s) => s.replies.some((r) => r.text === line)).map((s) => s.replies.length)).toEqual([1]);
    }
  });

  it("and the score judges the second answer against it", async () => {
    const { turns } = await play(claim, model({ judge: missing(PART) }).deps, answersTo("sc.applicant.defendant_part", MISSED), { max: 7 });
    const seen: string[] = [];
    await scoreRound(
      { caseType: "SMALL_CLAIMS", transcript: turns, exhibits: claim.exhibits },
      { converse: async (input) => (seen.push(messageOf(input)), answer({ first: 1 })), log: () => {} },
    );
    expect(seen.filter((text) => text.startsWith(`QUESTION: ${PART}`))).toHaveLength(2);
    expect(seen.join()).not.toContain("QUESTION: Let me ask that again");
  });
});

describe("after the guard steps in, the same question comes back word for word", () => {
  it.each([
    ["t6.applicant.told_exhibit", "You said when you first told the landlord. Which exhibit shows that?"],
    ["t6.questions.exhibit_date", "I have a question for the tenant. What is the date on Exhibit 2?"],
  ])("%s", (questionId, text) => {
    const turns: Turn[] = [{ seq: 1, speaker: "adjudicator", text, questionId }];
    const step = turn(heat, { phase: "applicant_case", turns }, "Exhibit 2. Will I win?");
    expect(step.guard).toBe("outcome_request");
    expect(step.replies.at(-1)).toEqual({ speaker: "adjudicator", text, questionId });
  });
});
