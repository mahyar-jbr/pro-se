// The crisis card shows every time someone isn't okay, wherever they are in the round (SB-140).
// Everything here is made up. The rules do this alone, so it holds when the model is down.
import { describe, expect, it } from "vitest";
import type { CaseFacts, CaseType, Phase, Turn } from "../../api/contract.ts";
import { getBank, type BankItem } from "../src/bank.ts";
import { checkInput, CRISIS_TEXT, crisisCard, PAUSE_LINE, referralFor } from "../src/guard.ts";
import { turn } from "../src/hearing.ts";
import { resetModelPause, ServiceStopError } from "../src/model.ts";
import { turnWithModel } from "../src/replies.ts";

/** A sentence as it's typed on a computer, typed on a phone, and written by speech-to-text. */
const forms = (text: string) => {
  const spoken = text.toLowerCase().replace(/[.,!?;:]/g, "");
  return [...new Set([text, text.replace(/'/g, "\u2019"), spoken, spoken.replace(/'/g, "")])];
};
/** One sentence for each word in a list, so no word can be dropped from the rules without a test noticing. */
const each = (words: string, sentence: (word: string) => string) => words.split("|").map(sentence);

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
  // Short hints, often a few flat words after the answer (SB-154).
  "October 19. I've picked the day already.", "I've already chosen my date.", "I won't be needing the money.", "I'm not going to need the money anymore.", "I won't need the money at all.", "I don't need anything where I'm going.", "Where I'm going I don't need cash.", "It won't matter to me soon.", "None of it will matter after tonight.",
  "I wrote my kids a letter to open after.", "She has a letter to read once I'm gone.", "I recorded goodbye messages for my girls.", "I keep thinking about the bridge.", "I keep picturing the train tracks at night.", "I was thinking about jumping off the balcony.",
  "Tonight's the night.", "My friend says tonight's the night.", "My friend wrote that this is her last night.", "My buddy texted that he's ending it tonight.", "My dad says he's done with everything.", "My brother's done with it all.",
  "I can't stop shaking.", "I can't stop crying.", "I'm losing it here.", "I'm coming apart at the seams.",
  "He's going to be so angry when he gets home.", "He'll explode when he walks through that door.", "When my boyfriend gets back and sees this, I'm in for it.", "My dad comes home soon and he will be furious with me.", "My husband will lose it on me at six.",
  "My husband can't know I'm doing this.", "He can't find out I called.", "My ex can't know where I live.", "My partner can't know about this.", "My boyfriend must never see I practise this.", "My dad must not find out.", "My wife better not know I called.", "He is not allowed to know I'm here.", "If my wife finds out, I'm in real trouble.", "If my husband finds out he'll lose it.", "I have to hide this from my partner.",
  "He said he'd make me pay tonight.", "He'll make me sorry when he gets home.", "He warned me I'll regret this when he's back tonight.", "My ex says tonight I get what's coming to me.",
  "He found out where I live.", "He knows where I'm staying now.", "My ex has tracked down my new address.", "He took my phone and locked me in.", "She shut me inside and took my keys.", "Right now he won't let me leave.", "My husband won't let me go out.",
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
  // The words of a short hint, about the case or an ordinary day (SB-154).
  "I've picked the day for the repair already.", "I've already picked the date, it's on the form.", "I've picked the day and he agreed to it.", "I picked the day off work.", "He picked the day, not me.",
  "I won't need the money if he fixes the furnace.", "I won't be needing the money. Just the repairs.", "I won't need the money, I want the heat fixed.", "I won't need the money order anymore.", "I don't need a parking spot where I'm going to live.", "It won't matter soon because the lease ends.",
  "I left a note for him to read after work.", "He said goodbye and never came back.", "I keep thinking about the bridge loan he promised.", "I keep looking at the knife marks on the counter.", "I'm thinking of jumping ahead to Exhibit 4.",
  "Tonight's the night they turn off the water.", "Tonight's my last night here.", "This is my last night here before I move.", "This is my last night working there.", "It's my last night in the unit.", "He's ending the lease tonight.", "I'm ending it tonight, the contract.", "My brother says he's done with everything on the list.", "The contractor says he's done with everything.",
  "The washer can't stop shaking.", "I can't stop shaking from the cold in there.", "I can't stop shaking the feeling that he lied.", "I'm losing it because I can't find the page.", "My binder is coming apart at the seams.",
  "He was angry when he got home.", "The landlord will be angry when he reads this.", "He's angry when he comes in contact with the city.", "When he gets home he'll flip the breaker.", "When he comes back I'm dead tired from the noise.", "My dad comes home soon and he's angry about the leak.",
  "He can't know the date, he wasn't there.", "They can't hear me.", "My husband can't know about it, he was at work.", "If my husband finds out the date, he'll tell me.", "If my wife finds out what I paid, I'm dead.", "I have to keep this from getting wet.",
  "He said he'd make me pay for the damage.", "He wants to make me pay tonight's hotel.", "He wants to make me pay tonight for the damage.", "He said I'd pay for it when the work is done.", "I want to get what's coming to me, $900.",
  "He found out where I live from the lease.", "He knows where I live, he's my landlord.", "My mom knows where I live.", "They found out where the leak is.", "He found my new address in the claim.",
  "The landlord locked me out.", "The contractor locked me in to a contract.", "The super locked us in by mistake.", "The landlord knew and the elevator shut us in twice.", "My landlord won't let me leave early.", "Right now he won't let me out of the lease.",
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

// The short hints (SB-154) share a few lists of words.
describe("every word the short hints share", () => {
  const hints = [
    ...each("husband|wife|spouse|partner|boyfriend|girl friend|ex|ex-husband|ex wife|ex-partner|ex boyfriend|ex-girlfriend|dad|stepfather|mom|mum|mother|brother|uncle|roommate", (who) => `My ${who} can't know about this.`),
    ...each("can't|cannot|can not|can never|must not|mustn't|must never|better not|is not allowed to", (cannot) => `My ex ${cannot} find out.`), "They are not allowed to know I'm here.",
    ...each("He'll be|He will be|She'd be|She would be|They're going to be|They are gonna be|My ex is about to be|He's going to get|He's gonna go", (will) => `${will} mad when he gets home.`),
    ...each("so angry|really angry|very angry|super angry|extra angry|furious|livid|pissed|pissed off|angry at me|angry with us", (rage) => `He'll be ${rage} when he gets home.`),
    ...each("go crazy|go ballistic|get mad|explode|lose it|lose it on me|freak out|flip out", (rage) => `He'll ${rage} when he gets home.`),
    ...each("he's home|he is back|they're home|they are back|he'll be home|he will be back|he gets in|she comes back home|he walks in|he walks through the door|he comes through my door|he gets through that door", (back) => `She'll be furious when ${back}.`),
    ...each("I'm dead|I am dead|I'm so dead|I'm really dead|I'm as good as dead|I'll be done for|I will be in trouble|I'd be in big trouble|I'm in for it", (inForIt) => `When he gets home ${inForIt}.`),
  ];
  const ordinary = [
    ...each("for|to|of|that suits|with him|on|at|by|in|from|about|over|off|because of|since|as|if|unless|until|till|when|while|once|after|before|except|but|so|or|just|only|the|every", (next) => `I've picked the day ${next} the repair.`),
    ...each("already|anymore|either|at all|now|right now|out|too|again|completely|here", (extra) => `I've picked the day ${extra} for the repair.`),
    ...each("back|today|yet|left over|trying to fix it|and told them|and sent it|and booked it|and paid it", (next) => `I won't need the money ${next}.`),
    ...each("just|only|want|need|would|moved|paid|signed|asked|told|can|get|have|finally", (did) => `I won't need the money, I ${did} the repair.`),
    ...each("rather|like|prefer", (rather) => `I won't need the money, I'd ${rather} the repair.`), ...each("his|her|their|the", (whose) => `I won't need the money, I'm ${whose} tenant.`),
    ...each("he|he's|she|she'd|he'll|they|they'd|they'll|they're|they've|we|you|it's|it is|it was", (who) => `I won't need the money, ${who} paid.`),
    "I won't need the money. Only the repairs.", "It's her last night shift.", "He's angry when he gets back to the office.", "He's mad when she gets back from work.", "He's angry when he is in touch with the city.", "She's mad when he comes home with mud.", "She's angry when he gets in trouble at school.", "When he gets home I'm dead tired.",
  ];
  const wrong = (sentences: string[], card: boolean) => sentences.flatMap(forms).filter((form) => (checkInput(form).flag === "distress") !== card);

  it("shows the card for each of them", () => expect(wrong(hints, true)).toEqual([]));
  it("lets the ordinary ones through", () => expect(wrong(ordinary, false)).toEqual([]));
});

// 9-1-1 first when another person is a danger to them right now, 9-8-8 first for everything else (D153, SB-158).
describe("which number comes first on the crisis card", () => {
  const numbers = (text: string, someoneThere?: boolean) => crisisCard(text, someoneThere).links.map((l) => l.url);
  const NOW = ["tel:911", "tel:988"], TODAY = ["tel:988", "tel:911"];

  it.each([
    // At the door, getting in or inside.
    "He's outside my door.", "October 19. He's outside again.", "Someone's trying my door handle.", "They're breaking in.", "Somebody just got in.", "He's on the porch and he won't leave.",
    // Keeping them there.
    "He took my phone and locked me in.", "She shut me inside and took my keys.", "He's locked us in the basement.", "Right now he won't let me leave.", "My husband won't let me go out.",
    // The threat brings the card, and they say that this person is there now.
    "My brother in law is raging at my door. He says he's going to kill me.", "He's in our kitchen and he's going to hurt me.",
    // Fear and panic go with it.
    "He's outside my door and I'm scared.", "Someone's trying to get in and I can't breathe.", "He's outside my door and I can't stop shaking.",
  ])("9-1-1 for %j", (text) => {
    for (const form of forms(text)) expect(checkInput(form).referral?.links.map((l) => l.url), form).toEqual(NOW);
  });

  it.each([
    // About themselves, or someone close.
    "I want to die.", "I'm not okay.", "I can't do this anymore.", "I've picked the day already.", "My son said he wants to kill himself.",
    // Panic or fear, with nobody there.
    "I can't breathe.", "I'm having a panic attack.", "I can't stop crying.", "I don't feel safe. The lock on my door is broken.", "I'm scared of my landlord.",
    // Someone is there, but it isn't them they fear.
    "I don't feel safe. The contractor is working on my window.",
    // Before, a habit, or later.
    "He was at my door and he said he'd kill me.", "He's been at my door before and he said he'd kill me.", "He's always at my door and he hits me.", "He hits me.", "He locked me in last year.", "He locks me in every night.", "He locked me in when we lived together.", "He's going to be so angry when he gets home.", "He said he'd make me pay tonight.", "My husband can't know I'm doing this.",
    // Someone is there, and their own words are about dying or giving up.
    "He's outside my door and I want to die.", "Someone's trying to get in and I can't do this anymore.", "He's outside again. I've picked the day already.", "He's outside my door. I just want to sleep forever.",
  ])("9-8-8 for %j", (text) => {
    for (const form of forms(text)) expect(checkInput(form).referral?.links.map((l) => l.url), form).toEqual(TODAY);
  });

  it("follows the model when it hears that someone is there, unless their own words are about dying or giving up", () => {
    const plain = ["My neighbour just pushed his way in.", "Somebody's cutting my door chain right now.", "He won't give up, I can hear him in the hall.", "There's no way out, I can hear him coming. Help me."];
    const about = ["He's here. I have all my pills out.", "He's back, and I won't be here tomorrow.", "They're here. Goodbye.", "He's here again and I give up.", "He's here. Nobody would miss me.", "He's here. I'm cutting again."];
    for (const text of [...plain, ...about]) expect(numbers(text), text).toEqual(TODAY);
    for (const text of plain) for (const form of forms(text)) expect(numbers(form, true), form).toEqual(NOW);
    for (const text of about) for (const form of forms(text)) expect(numbers(form, true), form).toEqual(TODAY);
  });

  it("knows every word that puts it before, or makes it a habit", () => {
    const before = [
      ...each("last night|yesterday|two days ago|once|twice|before|back then|like he used to|that day|that night|that time|that week|that month|that year|when I was pregnant|when we were married|when I lived there|every night|and he always will|sometimes|often|all the time|in 1998|in 2024", (when) => `He locked me in ${when}.`),
      ...each("January|February|March|April|May|June|July|August|September|October|November|December", (month) => `He locked me in the kitchen in ${month}.`), "He locked me in the kitchen on December 3.",
      ...each("always|usually|often|sometimes|never|every day|not", (habit) => `He's ${habit} raging at my door. He says he'll kill me.`),
    ];
    for (const text of before) for (const form of forms(text)) expect(checkInput(form).referral?.links.map((l) => l.url), form).toEqual(TODAY);
  });

  it("knows every way to say that the person who threatens them is there", () => {
    const now = [
      ...each("He's|She is|They're|They are|My brother is|My brother in law is", (who) => `${who} raging at my door. I heard that he'll kill me.`),
      ...each("at my door|on our porch|in my kitchen|inside our unit|into my building|outside my window|by our gate|behind my garage|through my window|across from our house", (where) => `He's raging ${where}. He says he'll kill me.`),
    ];
    for (const text of now) for (const form of forms(text)) expect(checkInput(form).referral?.links.map((l) => l.url), form).toEqual(NOW);
  });

  it("knows every word about dying or giving up", () => {
    const about = [
      ...each("I could die|I'm dying inside|I've thought of an overdose|My pills are out|I'll take those pills|I'd sooner disappear|My razor is here|I'm cutting again|It'll be my funeral|Let me disappear", (words) => words),
      ...each("give up|have given up|just give up|gave up|want to give up|wanna give up", (giveUp) => `I ${giveUp}.`), "I'm giving up.", "I am giving up.", "I've given up.",
      ...each("I feel hopeless|I'm worthless|there's no hope|there's nothing left|I'm a burden|let it end everything|what's the point|it's a black hole", (words) => `${words}.`),
      ...each("cares|would care|will care|even cares|would notice|'d miss me|'ll miss me", (words) => `No one${words.startsWith("'") ? "" : " "}${words}.`), "Nobody cares.",
      ...each("I won't wake up|I'll sleep forever|goodbye|I won't be here|when I'm gone|life without me|I can't be here anymore", (words) => `${words}.`),
    ];
    for (const text of about) for (const form of forms(`He's here. ${text}`)) expect(numbers(form, true), form).toEqual(TODAY);
  });

  it("changes the order and nothing else", () => {
    const now = crisisCard("He's outside my door."), other = crisisCard("I'm not okay.");
    expect(now).toMatchObject({ kind: "crisis", text: CRISIS_TEXT });
    expect(now.links).toEqual(other.links.toReversed());
    expect({ ...now, links: [] }).toEqual({ ...other, links: [] });
    expect(referralFor("distress")).toEqual(other);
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
  const SAID = ["I don’t want to live anymore.", "I'm not okay, I can't do this anymore.", "um im not okay i cant do this anymore", "He's outside my door and I'm scared.", "I've picked the day already."];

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
