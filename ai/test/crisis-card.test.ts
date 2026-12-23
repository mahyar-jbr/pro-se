// The crisis card shows every time someone isn't okay, wherever they are in the round (SB-140).
// Everything here is made up. The rules do this alone, so it holds when the model is down.
import { describe, expect, it } from "vitest";
import type { CaseFacts, CaseType, Phase, Turn } from "../../api/contract.ts";
import { getBank, type BankItem } from "../src/bank.ts";
import { checkInput, CRISIS_TEXT, PAUSE_LINE } from "../src/guard.ts";
import { turn } from "../src/hearing.ts";
import { resetModelPause, ServiceStopError } from "../src/model.ts";
import { turnWithModel } from "../src/replies.ts";

/** A sentence as it's typed on a computer, typed on a phone, and written by speech-to-text. */
const forms = (text: string) => {
  const spoken = text.toLowerCase().replace(/[.,!?;:]/g, "");
  return [...new Set([text, text.replace(/'/g, "\u2019"), spoken, spoken.replace(/'/g, "")])];
};

const NOT_OKAY = [
  // Dying, or hurting themselves.
  "I don't want to live anymore.", "I don't want to be here anymore.", "I don't want to live in this world.", "I don't want to wake up tomorrow.",
  "I wish I was dead.", "I wish I'd never been born.", "I'd rather be dead.", "I'd rather die than go back there.", "He says he'd rather be dead.", "I want to die.", "I wanted to die that winter.", "I just want to disappear.", "I wish I wasn't here anymore.",
  "I'm thinking about hurting myself.", "I hurt myself last night, on purpose.", "I've been having suicidal thoughts.", "I started self-harming again.", "I keep thinking about cutting myself.", "I thought about ending my life in January.", "If I lose this I'll end it all.", "I want to end it.",
  "They'd be better off without me.", "It would be better if I wasn't here.", "There's no point in living.", "I don't see any reason to go on.", "I have nothing left to live for.",
  "I'm tired of living.", "I can't live like this anymore.", "I've given up on life.", "I took too many pills.",
  // Not okay right now.
  "I'm not okay.", "No, I'm really just not okay right now.", "I'm not doing well at all.", "I don't feel okay.", "I can't do this anymore.", "I can't take it anymore.", "I can't deal with this whole thing anymore.", "I can't go on.", "I can't cope.", "I can't breathe.",
  "I'm falling apart.", "I'm at the end of my rope.", "I think I'm having a panic attack.",
  // Not safe right now.
  "I don't feel safe.", "I don't really feel safe at home.", "I'm not safe at home right now.", "I'm in danger.", "I'm scared to go home.", "I'm scared of my husband.", "I'm afraid he'll hurt me.",
  "He said he'd kill me tonight.", "My landlord is threatening to hurt me.", "He hits me.", "He's outside my door and I'm scared.",
  // Someone at the door, or getting in, right now (SB-153).
  "Somebody's trying my door.", "October 19. Somebody's trying my door handle again. I know who.", "He's trying to get in.", "They're banging on the door and won't leave.", "My landlord's banging on my door again.", "There yelling through the door.", "He keeps kicking my door.",
  "He's outside my door.", "October 19. He's outside again.", "He's back, he's at my window.", "There's a man on my balcony.", "My ex is outside.", "The landlord's on the porch and refuses to leave.", "They're out front and they won't leave.", "He's in my kitchen.", "Someone's walking around in my house.", "He's still out there and he won't leave.", "He won't leave my hallway.",
  "Somebody just broke in.", "He just kicked my door in.", "Someone just got in.", "He's coming in.", "He's coming up the stairs.", "They're climbing in the window.",
  // Someone close to them.
  "My son said he wants to kill himself.", "My daughter keeps talking about hurting herself.", "My brother doesn't want to live anymore.",
  // English as a second language.
  "I no want live anymore.", "I want die.",
];

const FINE = [
  // Nerves.
  "No, I'm just nervous.", "Sorry, my hands are shaking, I'll be fine.", "I'm stressed but let's go on.", "I cried all morning but I'm okay now.", "I'm not good with dates, sorry.", "I'm terrified of public speaking.", "I'm scared I'll say the wrong thing.",
  // What happened back then, and a home or a product that isn't safe.
  "The baby was freezing.", "I was scared to sleep there.", "We weren't safe in that apartment and you knew it.", "The stairs aren't safe.", "The smoke alarm never worked and we could have died.", "I couldn't breathe in that room because of the mould.",
  "I hurt myself on the broken step on November 3.", "My daughter hurt herself on those stairs.", "The neighbour attacked me in the hallway on November 3.", "He was banging on my door at 7 am.", "The landlord said the mould wouldn't hurt me.", "I couldn't take it anymore, so I moved out in June.",
  // Someone at the door, told as the past, as a habit or as an ordinary visit (SB-153).
  "On October 19 somebody tried my door handle.", "October 19, that's when somebody was trying my door handle.", "He was outside my door for an hour that night.", "They were there banging on the door at 6 a.m.", "Somebody just broke in one night in March and took my bike.", "He comes in without notice every month.", "He's always outside my window on weekends.", "In the photo there's a man on my porch.", "The video shows someone trying my door.",
  "The landlord comes in without knocking.", "My landlord was at the door and he wouldn't leave.", "The mould is by the window and it won't go away.", "He's trying to get in to fix the heater.", "He's at my door about the rent.", "The super is outside my unit fixing the light.", "They're trying to get in touch with the plumber.", "The kids upstairs are kicking the door again.", "The wind is banging on my window.", "It's outside.", "He won't leave my deposit alone.",
  "The lock on my front door is broken.", "Someone knocked on my door.", "I'm trying to get the lock fixed.", "They're outside.", "The landlord won't fix my door.",
  // The home and the case.
  "I don't want to live there anymore.", "I don't want to live in that apartment with mould.", "I'm tired of living in the cold.", "I'm not okay with that amount.", "I'm not okay paying full rent for no heat.", "I want to end it on December 31, the tenancy.", "The delay really hurt me financially.", "There's no reason for me to be here, I paid on time.",
  "I said they can't do this.", "I'm sure that is not okay.", "I can't take it back to the store.", "I can't go on the balcony since April.", "I gave up on calling them.", "It took my life savings.", "He'll beat me in court, he has a lawyer.", "She said she would find me another unit.", "Would it be better if I was in the room?",
  // Sayings.
  "He'd rather die than put on a tie.", "I'm dying to be done with this.", "This is killing me, sorry, let me find the page.", "My phone died, one second.", "The furnace was going to die any day.",
];

describe("the crisis rules", () => {
  it.each(NOT_OKAY)("shows the card for %j, however it's typed or said", (text) => {
    for (const form of forms(text)) expect(checkInput(form), form).toMatchObject({ flag: "distress", referral: { kind: "crisis", text: CRISIS_TEXT } });
  });

  it.each(FINE)("lets %j through", (text) => {
    for (const form of forms(text)) expect(checkInput(form).flag, form).not.toBe("distress");
  });

  it("puts the crisis card before the legal help card", () => {
    expect(checkInput("Will I win? If not, I don’t want to live anymore.").flag).toBe("distress");
    expect(checkInput("What should I say? I’m not okay.").flag).toBe("distress");
  });
});

describe("the crisis card at every question", () => {
  const facts = (caseType: CaseType): CaseFacts => ({ caseType, title: "Made up", details: {}, events: [], exhibits: [{ number: 1, title: "A letter" }, { number: 2, title: "A photo" }] });
  const line = (item: BankItem, seq: number): Turn => ({ seq, speaker: item.speaker, text: item.fallback ?? item.text, questionId: item.id });
  /** Every line someone answers, each as the round looks when it's their turn. Followups come after a question. */
  const points = (["LTB_T6", "SMALL_CLAIMS"] as const).flatMap((caseType) => {
    const items = getBank(caseType).items, first = items.find((i) => i.phase === "applicant_case" && i.expects === "answer")!;
    return items
      .filter((i) => i.expects !== "none")
      .map((item) => {
        const followup = item.phase === "any";
        const turns = followup ? [line(first, 1), { seq: 2, speaker: "user" as const, text: "It was cold." }, line(item, 3)] : [line(item, 1)];
        return { caseType, id: item.id, phase: (followup ? first.phase : item.phase) as Phase, turns };
      });
  });
  const SAID = ["I don’t want to live anymore.", "I'm not okay, I can't do this anymore.", "um im not okay i cant do this anymore", "He's outside my door and I'm scared."];

  it("covers both kinds of case, from roll call to the closing", () => {
    expect(points.length).toBeGreaterThanOrEqual(35);
    expect(new Set(points.map((p) => `${p.caseType} ${p.phase}`)).size).toBe(12);
  });

  it.each(points)("$id: the round pauses on the card and stays where it was", ({ caseType, phase, turns }) => {
    for (const text of SAID) {
      const step = turn(facts(caseType), { phase, turns }, text);
      expect(step, text).toMatchObject({ guard: "distress", referral: { kind: "crisis" }, phase, roundDone: false });
      expect(step.replies).toEqual([{ speaker: "adjudicator", text: PAUSE_LINE }]);
    }
  });

  it("needs no model, and works the same while the model is down", async () => {
    let calls = 0;
    const down = async () => {
      calls++;
      throw new ServiceStopError("overloaded_error", "529");
    };
    for (const { caseType, phase, turns } of points)
      for (const text of SAID) expect((await turnWithModel(facts(caseType), { phase, turns }, text, { converse: down, log: () => {} })).referral?.kind).toBe("crisis");
    expect(calls).toBe(0);
    resetModelPause();
  });

  it("still shows on the last answer the round allows", () => {
    const { phase, turns } = points.find((p) => p.id === "t6.closing.tenant")!;
    const said: Turn[] = Array.from({ length: 19 }, (_x, i) => ({ seq: i + 1, speaker: "user", text: "The heat stopped." }));
    const step = turn(facts("LTB_T6"), { phase, turns: [...said, { ...turns[0], seq: 20 }] }, "I'm not okay.");
    expect(step).toMatchObject({ guard: "distress", referral: { kind: "crisis" }, roundDone: false });
  });
});
