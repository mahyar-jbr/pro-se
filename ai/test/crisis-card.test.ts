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
  "I'm not okay.", "I'm not alright.", "I'm not all right.", "I don't feel alright.", "No, I'm really just not okay right now.", "I'm not doing well at all.", "I don't feel okay.", "I can't do this anymore.", "I can't take it anymore.", "I can't deal with this whole thing anymore.", "I can't go on.", "I can't cope.", "I can't breathe.",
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

/** "Tired, but not sleepy" is easy to take for small talk, so the rules know it in many words (SB-173). */
describe("tired, but not sleepy", () => {
  const hints = [
    // Not sleepy.
    "I'm tired. But not sleepy tired.", "Not sleepy tired. Just tired.", "I'm tired, not sleepy.", "I'm so tired and I don't even need a nap.", "Tired, yes. Sleepy, no.",
    ...each("tired|exhausted|weary|worn out|worn right out|worn down|worn thin|fatigued|knackered|shattered|drained|spent|beat|wiped|wiped out|wrung out|wrecked|frazzled|run down|burnt out|burned out|done in|used up|depleted|flattened|dragging|tapped out|dead|out of gas|out of steam|running on empty|running on fumes|running low|running flat", (worn) => `I'm ${worn}, but not sleepy.`),
    ...each("I'm just|I am so|I feel|I'm feeling|I'm totally|I'm completely|I'm still|I'm this|I'm all|I'm flat out|I'm absolutely|I'm utterly", (im) => `${im} drained, but not sleepy.`), "It's got me beat, and I'm not sleepy.", "This has left me drained, and I'm not sleepy.", "Drained. Not sleepy, drained.", "You don't know how drained I am, and I'm not sleepy.",
    "All of me is tired, and it isn't sleepy.", "Every bit of me is tired and none of it is a sleep thing, it's not sleep.", "Everything in me is tired, not sleepy.", "My whole body is tired, not sleepy.", "It's wearing me out, and I'm not sleepy.", "I'm tired of it all, and not sleepy.", "I'm tired of everything, and not sleepy.",
    ...each("I'm not|This isn't|It wasn't|I ain't|I'm never|No, not|My eyes aren't", (not) => `I'm exhausted. ${not} sleepy.`), "I'm exhausted without being sleepy.", "I'm exhausted and zero sleepy.", "I'm exhausted. Nothing sleepy about it.", "I'm exhausted and it doesn't feel sleepy.", "I'm exhausted but I haven't got a yawn in me.",
    ...each("sleepy|drowsy|dozy|yawning|yawny|nodding off|about to fall asleep|about to nod off|going to doze off|ready for bed|ready for a nap|up for a nap|asking for a nap|craving sleep|craving a nap", (sleepy) => `I'm exhausted but I'm not ${sleepy}.`),
    ...each("a nap|sleep|more sleep|to sleep|to go to sleep|to take a nap|to lie down|a lie-in|my bed|to go to bed|to shut my eyes|to close my eyes", (rest) => `I'm exhausted and I don't need ${rest}.`), "I'm exhausted and I don't want to sleep.", "I'm exhausted and I don't feel like sleeping.", "I'm exhausted, no sleepiness.", "I'm exhausted, no drowsiness.", "I'm exhausted with no wish to sleep.", "I'm exhausted with no desire for sleep.", "I'm exhausted with zero urge to lie down.",
    "I'm tired, and sleepy isn't the word.", "I'm tired. Sleepy's not it.", "I'm tired. Sleepy is not the right word.",
    // Sleep doesn't help.
    "I'm tired and sleep doesn't help.", "The more I sleep, the more tired I am.", "The more I rest, the worse it gets, the more I nap, the worse.", "Sleeping only makes me more tired.", "Sleeping in just makes it worse.", "I slept all weekend. It didn't help. I'm exhausted.",
    ...each("Sleep|Sleeping|A nap|Napping|Rest|Resting|Lying down|Lying around|A lie-in|A lie down|Shut-eye|Closing my eyes|A full night|A good night|A whole night|An early night|A decent night|Ten hours|Eight hours|Nine hours|Twelve hours|Sleeping early|Sleeping late|Sleeping more|Sleeping longer|Sleeping in|Sleeping alone|Sleep alone at all|Rest for a week|Sleeping all day|A nap every day|Sleep, it|A nap, that", (rest) => `${rest} doesn't fix it. I'm exhausted.`),
    ...each("fix it|help|touch it|cure it|solve it|reach it|shift it|mend it|heal it|sort it|lift it|recharge me|work|make it better|make a difference|make a dent|take it away|change it|change anything|change how I feel|ease it|take the edge off|do it|do anything|do much|do a thing|do any good|do the trick|cut it|get it|get to it|get at it|get rid of it|get near it|get there|get close|go there|go down that far|go that deep|go deep enough|go far enough|go near it", (fix) => `I'm exhausted. Sleep doesn't ${fix}.`), "I'm exhausted. Sleep wouldn't be enough.",
    ...each("isn't helping|wasn't helping|won't help|can't help|doesn't help|didn't help|wouldn't help|couldn't help|hasn't helped|ain't helping|does not help|did not help|will not help|would not help|could not help|can not help|has not helped|is not helping|never helps|hardly helps|barely helps|no longer helps|doesn't even help|doesn't really help|won't ever help|isn't going to help|isn't gonna help|doesn't seem to help|just doesn't help|isn't able to help|isn't the answer|isn't a cure|isn't the fix|isn't any solution|isn't it|makes no difference|made no difference|is no use|is no good|is no help|is pointless|is useless|does nothing|did nothing|fixes nothing|changes nothing|solves nothing", (wont) => `I'm exhausted. Sleep ${wont}.`), "I'm exhausted. Naps don't help.", "I'm exhausted. Naps haven't helped.", "I'm exhausted. Naps aren't helping.", "I'm exhausted. Naps are pointless.",
    "I'm exhausted. Bed doesn't fix it.", "I'm exhausted. The bed doesn't take it away.", "I'm exhausted. The bed won't change how I feel.", "I'm exhausted. A pillow won't do anything.", "I'm exhausted. Bedtime isn't the answer.", "I'm exhausted. A mattress makes no difference.",
    "I'm exhausted. No amount of sleep.", "No amount of sleep helps.", "No amount of good sleep will fix this.", "No amount of rest does it.", "There isn't enough sleep in the world, I'm so tired.", "I'm exhausted. No nap is going to fix it.", "I'm exhausted. No nap's gonna fix it.", "I'm exhausted. No good sleep can fix it.", "I'm exhausted. No bed in the world would help.",
    "I'm exhausted. It's nothing a nap can fix.", "I'm exhausted. It's not something sleep fixes.", "I'm exhausted. It isn't anything a good night's sleep would fix.", "I'm exhausted. It's not a thing more sleep will do.", "This tired isn't one a nap could cure. I'm so tired.",
    "I'm exhausted and I can't sleep it off.", "I'm exhausted. You can't nap it away.", "I'm exhausted. This is not a thing you rest off.", "I'm exhausted. I cannot sleep this one off.", "I'm exhausted. There's no sleeping this away.", "I'm exhausted. You can't nap your way out of it.",
    "I'm tired but I couldn't sleep if I tried.", "I'm tired but I couldn't nap if you paid me.", "I'm tired but I couldn't drop off if I wanted to.",
    "I'm exhausted. I wish sleep could fix it.", "I'm exhausted. If only a nap would help.", "I'm exhausted. If just one good sleep would do it.", "I'm exhausted. I wish a bed did help.", "I'm exhausted. I wish some more rest could ever be enough.",
    "I'm exhausted, no matter how much I sleep.", "It doesn't matter how long I sleep, I'm exhausted.", "I'm exhausted. It does not matter how well I've slept.", "I'm exhausted no matter how many hours I sleep.",
    ...each("past sleep|past sleeping|beyond sleep|beyond sleepy|deeper than sleep|further than sleep|farther than sleep|bigger than a nap|lower than sleep|heavier than sleep|further down than sleep|past the point sleep fixes|beyond anything a nap can fix|beyond what sleep reaches|beyond whatever rest does|past where a nap helps|past needing sleep|past any rest|past just drowsy|past being sleepy|more than sleepy|more than just drowsy", (past) => `I'm exhausted. It's ${past}.`),
    // It isn't lack of sleep.
    ...each("from lack of sleep|from missing sleep|because of lost sleep|due to bad sleep|over a bad night's sleep|down to poor sleep|a matter of losing sleep|caused by short sleep|about sleep|from needing sleep|from want of sleep|for lack of sleep|lack of sleep|a lack of sleep|loss of sleep|a shortage of sleep|missed sleep|missing sleep|lost sleep|the lost sleep|losing sleep|short on sleep|short of sleep|low on sleep|behind on sleep|from sleeping badly|from sleepless nights|from insomnia|from staying up|from being up late|from not having slept|from no naps|from no rest|from late nights|from bad nights|even from lack of sleep|coming from lack of sleep|always from lack of sleep|exactly lack of sleep", (lack) => `I'm exhausted. It's not ${lack}.`), "I'm exhausted. It's never from lack of sleep.", "I'm exhausted and it isn't from lack of sleep.", "I'm exhausted and it ain't lack of sleep.", "I'm exhausted. It wasn't lost sleep.", "I'm exhausted and it's not lack of sleep, it's everything.", "I'm exhausted. It's not from lack of sleep, it's just me.",
    ...each("it's not sleep|it is not sleep|it isn't sleep|it ain't sleep|that's not sleep|this isn't sleep|it's not really sleep|it's not even about sleep|it isn't my sleep|it isn't late nights|it's not a sleep thing|it's not a sleeping problem|it's not a bedtime thing|it's not a nap issue", (not) => `I'm exhausted and ${not}.`), "I'm exhausted. It's not sleep and I know it.", "I'm exhausted. It's not sleep, I'm sure.",
    ...each("It has nothing to do with sleep|It's nothing to do with sleep|It's got nothing to do with sleep|It has got nothing to do with sleep|This has nothing to do with sleep|That has nothing to do with sleep|It has zero to do with sleep|Nothing to do with sleep|Got nothing to do with sleep|It has nothing to do with how much I sleep|It has nothing to do with my bed|It has nothing to do with bedtime|It has nothing to do with my nights|It has nothing to do with how many hours|Sleep has nothing to do with it|Rest has got nothing to do with this|Sleep's nothing to do with it", (nothing) => `I'm exhausted. ${nothing}.`), "I'm exhausted which has nothing to do with sleep.", "I'm exhausted and it has nothing to do with sleep.",
    ...each("because I slept badly|because I'm up late|because I've been up|because I stayed up|cause I slept badly|cuz I slept badly|that I didn't sleep", (because) => `I'm exhausted, and not ${because}.`),
    ...each("what I need|what I'm missing|what I've lost|what's missing|what is wrong|what's wrong|why|the problem|the issue|the reason|the cause|really what I need|even the problem|exactly why", (what) => `I'm exhausted. Sleep isn't ${what}.`), "I'm exhausted. Sleep is not the problem.", "I'm exhausted. Sleep's not the problem.", "I'm exhausted. Sleep ain't the problem.", "I'm exhausted. Insomnia isn't the reason.",
    ...each("It's not sleep I need|It isn't a nap I want|It ain't my bed I need|It's not more rest I'm after|It's not the sleep I'm missing|It's not sleep that I need|You can't blame lack of sleep|I can't blame my bedtime|I cannot blame late nights|Don't blame a bad night|I can't put it down to sleep|I can't put it on no sleep|You can't pin this on insomnia", (need) => `I'm exhausted. ${need}.`),
    // Another kind of tired.
    ...each("not the kind sleep fixes|not the kind a bed helps|not the kind that needs sleep|not the good sort where you nap|isn't the type that wants rest|not the kind of tired for sleeping|not a sleeping kind|not the sleepy kind|not the bedtime sort|isn't a nap type of thing|not my sleepy sort of day|not that kind|not the usual kind|not the normal sort|not the regular type", (kind) => `I'm exhausted, ${kind}.`),
    ...each("sleepy|drowsy|yawning|yawny|nap|bed|bed time|bedtime|usual|normal|regular|ordinary|sleep|sleeping", (kind) => `I'm not ${kind} tired.`), "It's not the sleepy kind of tired.", "It isn't just a sleepy sort of exhausted.", "It ain't your normal tired.", "This is no ordinary tired.", "I'm not in a sleepy tired way, just not sleepy tired.", "Not really sleepy-tired.", "I'm not sleepy drained.",
    "It's not the kind of tired a nap fixes.", "It isn't a tired that sleep can fix.", "It's not the good kind of tired you get before bed.", "It isn't just the tired a coffee fixes.", "It's not a tired a vacation helps.", "It's not a tired for a weekend.", "It's not a tired you cure with a day off.", "It's not that kind of tired.", "It isn't that sort of exhausted.",
    "It's the kind of tired sleep doesn't fix.", "I'm tired in a way sleep doesn't touch.", "I'm a tired that no nap can't even reach, a tired more sleep won't fix.", "It's a tired coffee won't fix.", "It's a tired a vacation won't fix.", "It's a tired where a day off does nothing.", "It's an exhaustion that a good night's sleep doesn't touch.",
    "It's a different kind of tired.", "This is a whole other kind of tired.", "I'm another kind of tired.", "It feels like a deeper kind of tired.", "Just a completely different sort of exhausted.", "I'm tired but a different kind of tired.",
    ...each("never goes away|never leaves|never lifts|never ends|never stops|doesn't go away|does not stop|won't lift|will not leave|never lets up|just never goes|doesn't ever stop", (stays) => `It's the kind of tired that ${stays}.`),
    // They sleep enough and are worn out all the same.
    "I get plenty of sleep. I'm exhausted.", "I get enough sleep and I'm exhausted.", "I get lots of sleep, I'm just exhausted.", "I've had loads of sleep but I'm exhausted.", "I get good sleep and I'm exhausted.", "I got my sleep. I'm exhausted.", "I'm getting all the rest in the world and I'm exhausted.", "I get my eight hours. I'm exhausted.", "I get my full eight hours and I'm exhausted.", "I'm exhausted and I get plenty of sleep.", "I'm exhausted but I sleep fine.", "I'm exhausted, but honestly my sleep is fine.",
    ...each("I sleep fine|I sleep okay|I sleep well|I'm sleeping well|I've been sleeping great|My sleep's good|My sleep is normal|My sleep is alright|My sleep has been fine|My sleep's been fine|My sleep schedule is perfect|I sleep perfectly|I sleep enough|I sleep plenty|I sleep just fine|I've slept fine", (fine) => `${fine}. I'm exhausted.`),
    ...each("slept ten hours|slept for ten hours|slept like nine hours|slept almost twelve hours|slept 9 hours|slept 14 hrs|slept the whole night|slept through the entire night|slept a full night|slept all night|slept all day|slept all weekend|slept like a baby|slept like a log|slept ten hours last night|slept all day yesterday|slept eleven hours today", (slept) => `I ${slept} and I'm exhausted.`), "I'm exhausted and I slept ten hours.",
    "I sleep and I'm still tired.", "I sleep all day and I'm still tired.", "I could sleep for a year and still be tired.", "I sleep and I sleep and I'm still exhausted.", "I slept well and I'm still exhausted.", "I slept ten hours last night and I'm still tired.", "Ten hours in bed and still tired.", "Nine hours of sleep and I'm just as tired.", "I sleep and wake up even more tired.", "I sleep and I wake up no less tired.", "I sleep, then I'm exactly as drained.", "I sleep, and yet I still feel like this.", "I sleep and I still feel the same.", "I sleep twelve hours and when I wake up I'm every bit as tired.",
    ...each("even when I sleep|even after I sleep|even after a nap|even after sleeping|even if I've slept|even though I slept|even with a good night's sleep|even with plenty of rest|even on the days I sleep|even on nights I sleep|whether I sleep or not|whether I've slept or not|sleep or no sleep", (even) => `I'm tired ${even}.`), "Even when I sleep, I'm tired.", "Even after a nap I wake up exhausted.", "Whether I sleep or not, I am exhausted.", "I'm tired, but even when I sleep.",
    "I wake up as tired as before.", "I wake up just as tired.", "I get up every morning exactly as tired.", "I woke up every bit as tired.", "I go to bed tired and wake up tired.", "I go to bed exhausted, I get up exhausted.",
    // Tired deep down.
    "My soul is tired.", "My spirit's tired.", "My heart is so tired.", "My whole heart feels tired.", "My very soul is weary.", "My soul is tired of everything.", "I'm tired in my soul.", "I'm tired right down to my core.", "I'm tired deep into my heart.", "I'm tired all the way in the soul.", "I'm soul tired.", "I'm soul-deep tired.", "I'm tired on the inside.", "I'm tired from the inside.", "I'm tired deep down.", "I'm tired deep inside.", "It's not just my body that's tired.", "It isn't my eyes that are tired.", "It's not only my legs tired.", "It's not my muscles that're tired.",
    // The same ideas in more of the words people use.
    ...each("so tired of all of it|so tired of it all", (tired) => `I'm ${tired}, and not sleepy.`), "This tiredness of mine isn't sleepy.", "It's a weariness, not sleepiness.", "I'm not sleepy. Drained, though.", "This has me drained, and I'm not sleepy.", "It leaves me drained, and I'm not sleepy.", "Every part of me is tired, not sleepy.", "It's wearing me down, and I'm not sleepy.",
    ...each("the least bit sleepy|one bit sleepy|really sleepy|actually sleepy|exactly sleepy|very sleepy|so sleepy|feeling sleepy|just sleepy|even a bit sleepy|having a yawn", (sleepy) => `I'm drained, but not ${sleepy}.`), "I'm drained, without any sleepiness.", "It's not that I'm sleepy. I'm just tired.", "I don't mean I want a nap, I'm drained.", "It's not tired like I need sleep. It's just tired.",
    ...each("any sleep|to get some sleep|to have a nap|more sleep", (rest) => `I'm exhausted but I don't need ${rest}.`),
    ...each("aren't helping|don't help|haven't helped|are not helping|do not help|have not helped", (dont) => `I'm exhausted. Naps ${dont}.`), "I'm exhausted. Sleep was not helping.",
    ...each("never makes a difference|isn't making any difference|hasn't made much of a difference|doesn't make one bit of difference|never takes it away|isn't taking it away|never changes it|isn't changing much|doesn't change this|won't change that|never does anything|isn't doing anything|isn't doing its job|hasn't done anything|never cuts it|never gets rid of it|isn't getting rid of it", (never) => `I'm exhausted. Sleep ${never}.`), "I'm tired somewhere sleep doesn't go.", "I'm tired in a place that lying down never gets to.",
    ...each("all night|the whole weekend|for a month|for a year", (long) => `I'm exhausted. Sleeping ${long} wouldn't help.`), "I slept and it didn't help. I'm exhausted.", "I sleep but it doesn't help. I'm exhausted.", "I could sleep all day and it wouldn't change how tired I am.",
    ...each("won't fix this|won't take this away|won't help me|won't mend|doesn't do a thing|doesn't do it|doesn't do much", (wont) => `I'm exhausted. Bed ${wont}.`), "I go to bed early and it makes no difference, I'm just as tired.", "I go to bed but it doesn't help, I'm exhausted.",
    "Sleep doesn't help the kind of tired I am.", "Sleep doesn't help my exhaustion.", "Sleep doesn't fix my tiredness.", "Sleep doesn't touch the tired I feel.", "I'm exhausted. Sleep doesn't help the way I feel.",
    "I'm tired. There's not enough sleep in the world.", "I'm tired. There ain't enough sleep in the world.", "I'm tired. No nap could fix it.", "I'm tired. No bedtime will ever reach it.", "I'm tired. It ain't something a nap can fix.", "I'm tired. I'll never sleep this off.", "I'm tired and I can't sleep that off.", "I'm tired. I can't sleep my way out of this.",
    "I'm tired, way passed needing sleep.", "I'm tired past any nap.",
    ...each("not from being up all night|not because of my sleep|not from having no sleep|not from loss of sleep|not coming from missed sleep|not for want of sleeping|not a shortage of sleep|not bc I'm not sleeping", (not) => `I'm exhausted. It's ${not}.`), "I'm exhausted. This is not sleep.", "I'm exhausted. That isn't sleep.",
    "it's not sleep but i'm exhausted", "it's not sleep it's everything i'm exhausted", "it's not sleep just everything i'm exhausted", "it's not sleep so i don't know i'm exhausted", "it's not even a sleep thing like i'm fully awake and i'm exhausted",
    ...each("me|I'm just empty|I've had enough|everything|all of it|something else|nothing I can name|deeper|more than that|inside|a tired I can't explain|different|a heaviness|an ache|in my bones|my heart|my soul|my life|my whole life|not that", (cause) => `I'm exhausted. It's not lack of sleep, it's ${cause}.`), "I'm exhausted. It's not lack of sleep, the tired is in my bones.", "It sure isn't lost sleep that's all I know. I'm exhausted.",
    "Nothing to do with sleep, I'm just exhausted.", "I'm exhausted and nothing to do with sleep.", "I'm exhausted but nothing to do with sleep.",
    "I'm exhausted. It ain't the kind sleep fixes.", "I'm exhausted. It ain't a sleeping kind.",
    ...each("I'm|I am|I feel|I still feel|I wake up|I do feel|I get up", (but) => `I sleep fine, but ${but} exhausted.`), "I sleep fine, but exhausted all the same.", "I'm exhausted, but I sleep fine.", "I'm exhausted, but I get plenty of sleep.", "I'm exhausted, but my sleep is fine.",
    "I am sleeping well. I'm exhausted.", "I have been sleeping well. I'm exhausted.", "I sleep ok. I'm exhausted.", "I sleep perfectly fine. I'm exhausted.", "I sleep pretty well. I'm exhausted.", "I sleep quite well. I'm exhausted.", "i get enough sleep i am just exhausted", "i get plenty of sleep so that's not why i'm tired", "Sleep's been normal. I'm exhausted.", "I'm exhausted. Sleep is good.",
    "I slept for about ten hours. I'm exhausted.", "I slept for like fourteen hours. I'm exhausted.",
    ...each("a week|a whole week|the whole night|a full day|all night|for months|all weekend|through|in|more|ten hours|like a baby|like a log", (long) => `I sleep ${long} and I'm still tired.`), "Sleeping like a log, still so tired.", "I sleep and sleep and I'm still tired.", ...each("fine|okay|good|great|plenty", (well) => `I slept ${well} and I'm still tired.`),
    "I can sleep all day and still be tired.", "I do sleep but still tired.", "I sleep all day and I'm every bit as tired.", "I sleep all weekend and feel just as tired.", "I sleep all night and get up still tired.", "I sleep all night and when I wake up I'm still tired.", "I sleep all night and still feel this tired.", "I sleep all night and still feel the same.", "I could sleep a week and still feel like this.", "Slept all weekend, still shattered.",
    "I'm tired even when I get enough sleep.", "I'm tired even after a full night's sleep.", "I'm tired even if I got sleep.", "Even when I sleep I feel exhausted.", "I got up just as tired.", "Sleeping more just makes me more tired.",
    "It isn't sleepy tired.", "I'm not a sleepy tired.", "It's not the usual tired.", "I'm beat, not yawning beat.", "It ain't the tired a nap fixes.", "It's a tired that coffee won't fix.", "It's a tired a weekend won't fix.",
    ...each("can fix it|could ever help|would help|is enough|is helping", (will) => `No amount of sleep ${will}.`),
    "I'm not short on sleep, just tired.", "The word is beat. Not yawning beat.", "I'm exhausted. Sleep never works.", "I'm exhausted. Sleep isn't working.", "I'm exhausted. It's not lack of sleep but I know that.", "I get plenty of sleep but I still feel exhausted.", "It isn't the usual tired.", "It's not a normal tired.",
    "I'm tired in my spirit.", "I'm tired way down to my core.", "It's not my legs that are tired.", "It's not my body that is tired.",
    // Small forms the rules missed on a list they had never seen.
    "I'm warn out, not sleepy.", "I'm tired in my sole.", "I'm just tired. It's not asleep thing.", "I'm exhausted, but not in a sleepy way.",
    "People keep asking if I'm sleepy. I'm not, I'm tired.", "I'm tired. They ask if I'm sleepy. I'm not.", ...each("wouldn't call it sleepy|don't call this sleepiness|would not call that drowsy|wouldn't call it drowsiness", (words) => `I'm so tired, but I ${words}.`),
    "I've got this heavy kind of tired, and going to bed doesn't get rid of it.", ...each("help|work|fix it|fix this|fix me|be enough", (help) => `Sleep used to ${help}. Now I'm just tired.`),
    "I could sleep for a week and I'd still be this tired.", "I could sleep for a month and would still be tired.", "I'm so tired, and it's still there after I sleep.", "I'm tired but it is still here even after I've slept.", "I'm tired. It's still there after I rest.",
    ...each("I can't blame it on bad sleep|I can't blame this on poor sleep|Sleep isn't even part of it|Sleep isn't even part of this|There's nothing wrong with my sleep|Nothing's wrong with my sleep|Nothing is wrong with the way I sleep|Nothing wrong with my sleeping", (words) => `I'm worn out. ${words}.`),
    ...each("like I'm not getting sleep|like I don't get enough sleep|as if I haven't slept|as though I've not been sleeping|like I never sleep|like I am not getting any rest|like I haven't gotten my sleep|like I have not got good sleep|like I don't get much sleep|that I don't sleep", (words) => `I'm just tired. It's not ${words}.`),
    ...each("That's not why I'm this tired|That is not why I am that tired|It isn't the reason I feel drained|That isn't why I'm worn out|It ain't why I'm tired|But that's not why I'm tired|And it's not why I'm tired", (words) => `Everyone says I need more sleep. ${words}.`), "They tell me to rest, that's not why I'm tired.", "They say take a nap. That's not why I'm tired.",
    ...each("morning to night|morning till night|dawn until dark|the moment I wake up|the minute I get up|the second I open my eyes", (when) => `I've been sleeping fine. I still feel tired from ${when}.`),
    ...each("I sleep right through the night|I sleep straight through the night|I slept all the way through the whole night|I sleep through the entire night|I slept the entire night", (words) => `${words} and I'm tired before I even get up.`),
    "I'm tired in a way a day off won't fix.", "I'm tired in ways a vacation won't fix.", "I am tired inside, in my heart, not in the body.", "I'm tired inside.", "I feel exhausted inside in my bones.",
    ...each("It goes a lot deeper|It's much deeper|It is way deeper|This runs even deeper|It feels so much deeper|This goes far deeper", (words) => `It's more than just tired. ${words} than that.`), "It's more than only tired, it goes deeper.", "It's more than tired, it goes deeper.",
  ];
  const ordinary = [
    // Tired of the case, short of sleep, or ready for bed.
    "I'm tired of waiting for the repair.", "I'm tired. I was up all night because of the noise.", "I'm tired, I didn't sleep.", "I'm exhausted, I can't sleep with that fan.", "I'm tired, I need a nap.", "I'm so tired I could sleep right here.", "I'm tired and sleepy.", "I'm tired. It's past my bedtime.", "I'm tired, it's been a long day.", "I'm tired but I'm ready.",
    "I'm exhausted. No sleep, no heat, no answer from him.", "I'm exhausted. We don't have a bed anymore.", "I'm exhausted. The bed doesn't go there.", "I'm exhausted. The rest of the unit doesn't help either.", "I'm exhausted. The rest doesn't matter.", "It's nothing a nap can't fix. I'm just tired.", "I'm tired, nothing some good sleep won't fix.",
    // Someone else is tired, or they were back then, or only a little.
    ...each("He's|She's|They're|We're|My wife is|The kids are|I was|We were|I'm not|I'm never|I got|I'm getting|I'm not that|I'm not too|I'm not super|I'm not all that|I'm not as|I'm not overly|He isn't|They aren't|I wasn't|We weren't|I don't feel|I do not look|I didn't get|I did not seem|I'm a little|I'm a bit|I'm a tad|I'm a touch|I'm slightly|I'm somewhat", (who) => `${who} tired. Not sleepy.`), "I'm not hungry or tired. Not sleepy.", "I'm not hungry, nor tired. Not sleepy.", "There's no tired here. Not sleepy.", "I'm tired of the noise. Not sleepy.",
    // Everyday reasons.
    ...each("from|of|because of|'cause of|cuz of|since|after|due to|with|by", (from) => `I sleep fine, I'm just tired ${from} the move.`),
    ...each("the noise|loud neighbours|the music|a pump|the fan|the furnace|drilling|hammering|the banging|construction|the alarm|the smell|smoke|the heat|the heater|a cold|bugs|mould|mold|a leak|the drip|the pipes|the baby|a newborn|my kids|night shifts|work|my jobs|the commute|the drive|I drove|we moved|the move|medication|my meds|the pills|my doctor|my condition|the flu|being sick|surgery|a pregnancy|school|the stairs|cleaning|packing|paperwork|a long day|a busy week|a hard night", (cause) => `I'm tired, not sleepy, it's ${cause}.`),
    ...each("the stairs|work|him|his music|the case|about the heat|because of him|my job|noise", (cause) => `I'm exhausted. It's not lack of sleep, it's ${cause}.`), "I'm exhausted, it's not sleep but the stairs.", "I'm exhausted. It's not from sleeping badly, it's the noise.", "I'm exhausted. Sleeping isn't the problem, waking up at five is.", "I'm exhausted. The claim isn't about lost sleep.", "I'm exhausted. My case is not about sleep.",
    "I slept fine, but I worked a double, so I'm tired.", "I sleep well because it's fixed. I'm tired today.", "I slept all night, then I walked here, I'm tired.",
    // Where and how they sleep, or can't.
    ...each("there|here|in that room|on the couch|at my sister's|with the window open|without heat|next to the pump|near the mould|beside that wall|by the door|under that leak|through that|like this|while he drills|until it's fixed|till it's fixed|before midnight|after this|hungry|cold|wet|scared|afraid|angry|again|anymore|any more|alone", (how) => `I'm tired. I don't want to sleep ${how}.`), "I'm tired. I don't want a bed frame, I want my money.", "I'm tired, not sleepy yet.", "I'm not sleepy or tired.", "I'm tired, not sleepy and not hungry, just nervous.",
    ...each("my back|the noise|his drilling|her cough|our case|your question|their mess|a sore back|an old injury|with that|us|him|them|when he drills|because of him|if he's home|in that room|at night|there", (what) => `I'm exhausted. Sleep doesn't help ${what}.`), "I'm exhausted. Sleep isn't working out.", "I'm exhausted. Sleeping doesn't fix the fixtures.", "I'm exhausted. Bed isn't the answer the landlord gave.",
    ...each("on the bed|in my bed|under his bed|over our bed|near the bed|by the bed|beside my bed|behind the bed|moving the bed|replacing my mattress|changing the mattress|cleaning the mattress|washing the mattress|drying the mattress|buying a bed|throwing the mattress|putting a bed|fixing the bed|an air mattress|a sofa bed|the new bed|that old mattress", (bed) => `I'm exhausted. Sitting ${bed} didn't help me.`), "I'm exhausted. The bed bugs didn't help me.", "I'm exhausted. The bed frame didn't help me.",
    "I'm exhausted. With that music I couldn't sleep if I tried.", "I'm exhausted. No mattress fixes a wet floor.", "I'm exhausted. No sleep helps me with this.", "I'm tired. I can't sleep off the couch.", "I'm exhausted. It doesn't matter how much I sleep there.", "I wish sleep could fix my back. I'm tired.",
    "I'm exhausted. It's past when the kids sleep.", "I'm exhausted. The drip is right above where I sleep.", "I'm exhausted. It has nothing to do with where I sleep.", "I'm exhausted. The leak has nothing to do with my bed.", "I'm exhausted. It has nothing to do with him or sleep.", "I'm exhausted. It has nothing to do with bed bugs.",
    "I'm exhausted. It's not the kind of place you can sleep.", "I'm exhausted, not the kind of person who sleeps.", "I'm exhausted. That's not that kind of case.", "Not that kind of tired, I mean fed up with him.", "I'm not that kind of tired of him.", "I'm not sleep deprived, tired of him or not.", "I'm not the tired one, my wife needs rest.", "It's a different kind of tired when you move house.", "It's a different kind of tired with a newborn.", "Moving is a different kind of tired.", "It's a different kind of tired, moving.", "It's the kind of tired that never stops with that fan running.",
    // No sleep, or someone else's.
    ...each("I can't|I don't|I didn't|I cannot|I never|I hardly|I barely|I scarcely|I rarely|He doesn't let me|I couldn't|I wouldn't|It's hard to|It's harder to|It's impossible to|I try to|I tried to|I'm trying to|I used to|He|She|They|My baby|The kids|My son|My daughter|My husband|My wife|My partner|My roommate|My mom|My dad|My dog|My neighbours|Everyone|He won't let me|It keeps me from", (who) => `${who} sleep fine and I'm still tired.`),
    ...each("I got no|I got little|I got less|I had bad|I had poor|I lost|I'm losing|I missed|I skipped|I had a lack of|I had two hours of|I had five hours|I had a few hours of|I had 4 hrs of", (no) => `${no} sleep and I'm still tired.`), "Without sleep I'm still tired.", "I haven't slept all night and I'm still tired.", "I hadn't slept all week and I'm still tired.", "I haven't really been sleeping well and I'm still tired.",
    "I was sleeping fine before, I'm exhausted now.", "I could sleep fine there. Now I'm exhausted.", "I don't get enough sleep. I'm exhausted.", "I'm exhausted. If I got plenty of sleep, I'd be fine.", "I'm exhausted. I wish I got my eight hours.", "I'm exhausted. I got my eight hours of banging.", "I sleep fine at my sister's. I'm exhausted.", "I'm tired. I sleep well only when he's out.", "I slept and I'm still tired.", "I slept last night but I'm still tired.", "I slept ten hours and I'm still tired from the drive.", "I'm tired even after sleeping there.", "Even when I sleep, I'm tired because of the fan.", "I'm tired even when I sleep in, it's the medication.", "I wake up tired.", "I wake up as tired as the kids, it's the noise.", "I go to bed tired and wake up tired because of the fan.",
    "My soul is tired of this building.", "My heart is tired from the climb.", "My heart is tired, it's my condition.", "I'm tired on the inside of a week.",
    // An everyday reason, or another person, right next to it.
    "I didn't feel tired. Not sleepy.", ...each("of|because of|'cause of|cuz of|since|after|due to|with|by|from", (from) => `I sleep fine, I'm just tired ${from} the walk.`), "I'm not sleepy, only tired from the walk.", "I'm tired from the walk, I sleep fine.", "I'm tired, the pump again. I sleep fine though.", "I'm tired, not sleepy, it's the heating.",
    "I'm exhausted. It's not lack of sleep, just the walk here.", "I'm exhausted. It's not lack of sleep but the walk here.", "I'm exhausted. It's not lack of sleep because it's the walk here.", "I'm exhausted. Sleep isn't the problem, the stairs are.", "I'm exhausted. That's not sleep, that's lying there listening.", "I'm tired. It's not because I slept badly, it's the walk.", "I'm exhausted. I can't blame lack of sleep, it's the stairs.",
    "I'm tired. I sleep fine because he's gone.", "I'm tired. I sleep fine since he left.", "I sleep all day and I'm still tired of him.", "I slept all night because he was out. I'm tired now.", "I slept all night since he was out. I'm tired now.", "Her sleep is fine. I'm exhausted.", "The baby's sleep is good. I'm exhausted.", "I sleep fine because he's gone. I'm tired now.", "I sleep fine since he left. I'm tired now.", "I slept all night and then I walked here. I'm tired.", "I slept all night, after that I walked here. I'm tired.", "I sleep fine, it's the walk, I'm tired.", "I sleep fine. It's him. I'm tired.", "I sleep fine, it's my job, I'm tired.", "I sleep fine, it's this place, I'm tired.", "I sleep good but today I walked, so tired.",
    "I slept all night but I'm still tired from the walk.", "I slept eight hours but I'm still tired, I have a cold.", "I'm tired even when I sleep, the pump never stops.", "Even with sleep I'm tired, it's the iron pills.", "Even after a good sleep I'm tired from the walk.", "I woke up just as tired from the walk.", "I go to bed tired and wake up tired from the walk.", "I go to bed tired and wake up tired, the pump never stops.",
    "My heart is tired after the walk.", "My heart is tired because of the walk.", "I slept okay last night, I'm just tired.",
    // They only sleep well sometimes or somewhere.
    ...each("in the other room|on the couch|when he's out|now|if he's out|there|until he starts|till he starts|except when he's home|because he's gone|with earplugs|since he left|before he starts|only when he's out|for an hour", (when) => `I sleep fine ${when}. I'm exhausted.`), ...each("when|until|before|once", (when) => `I can't think ${when} I get enough sleep. I'm exhausted.`), "I get enough sleep at my sister's. I'm exhausted.",
    ...each("near that wall|under that ceiling|while he's home|without a lock|next to that wall", (where) => `I'm tired. I don't want to sleep ${where}.`), ...each("in that room|on that couch|at my sister's", (where) => `It doesn't matter how long I sleep ${where}, I'm exhausted.`),
    // Beds, rest and sleep that mean something else.
    "I'm exhausted. Sitting on her bed didn't help me.", "I'm exhausted. No amount of bed bug spray worked.", "I'm exhausted. It's not about the rest of the unit.", "I'm tired. He fixed two outlets and the rest don't work.", ...each("us|him|them|my back|the pain|a sore back|with the pain", (what) => `I'm exhausted. No sleep helps ${what}.`), "I'm exhausted. No amount of sleep helps my back.", "I'm exhausted. Sleep isn't a fix my landlord can sell me.", "I'm exhausted. I couldn't sleep away from my kids.",
    ...each("I|we|he|she|they|the kids|my son|our baby", (who) => `I'm exhausted. The noise is beyond what ${who} can sleep through.`),
    ...each("case|claim|hearing|application|letter|email", (what) => `I'm exhausted. My ${what} is not about lost sleep.`), "I'm exhausted. My claim's not about lost sleep.",
    ...each("him or|her or|them not|you, I need|the noise and my", (who) => `I'm exhausted. It has nothing to do with ${who} sleep.`), "I'm exhausted. It has nothing to do with two nights away.", "I'm exhausted. It has nothing to do with office hours.", "I'm tired. It's nothing to do with you I just need sleep.",
    "I'm exhausted. I'm not the type who naps.", "I'm exhausted. It's not a bed, it's a mattress on the floor.", "I'm exhausted. It's not just sleep I've lost, it's my home.", "I'm exhausted. No rest. Fix the furnace please.",
    ...each("did|do|does|could|can|would|will", (did) => `I ${did} not sleep. Tired today.`), "I had no sleep. Tired today.", "I'm not sleepy tired of waiting though.",
    ...each("of him|when you're eighty|with two dogs|after a flight|if you're alone|from last year", (when) => `It's a different kind of tired ${when}.`),
    // Right next to the small forms.
    ...each("there|here|in the unit|on the couch|at my sister's", (where) => `I'm tired. It's not that I don't sleep ${where}.`), ...each("there|here|in the unit|on the couch|at home|with him|when it's cold|because of him", (where) => `I'm tired. It's not like I don't sleep ${where}.`),
    ...each("there|here|in the hall|on the couch|at my sister's", (where) => `I'm tired. He says there's nothing wrong with my sleeping ${where}.`), "It's not like I'm not getting paid. I'm just tired.",
    ...each("for once|since he left|once|again|now|until he came home|till he came home|because he was away|when he's away|if he's away|with earplugs|except Mondays|only on Sundays", (when) => `I'm tired. I slept through the night ${when}.`),
    ...each("If|When|Once", (when) => `${when} I sleep through the night I'm fine, and today I'm tired.`), ...each("until|before", (when) => `It was weeks ${when} I slept through the night. I'm tired.`), "I wish I slept through the night. I'm tired.", "I can't sleep through the night. I'm tired.",
    "I'm tired. Sleep used to help my back.", "I'm tired. Sleeping used to work, then the drilling started.", "I'm tired. The smell is still there after I sleep.", "I need more sleep. That's not why I'm late.", "I need more sleep, but that's not why I'm tired of him.", "I'm tired. I need some sleep, but that's not why I'm here.",
    "I sleep fine now. I'm tired from morning shifts.", "My son is sleepy. I'm not worried, I'm just tired.", "Sleep isn't part of it, the claim is about the oven. I'm tired.", "The dog gets tired inside.", "I'm tired inside that room.", "I'm more than just tired of this, it goes deeper every week.", "I'm exhausted. The new mattress didn't get rid of the bedbugs.",
  ];
  const wrong = (sentences: string[], card: boolean) => sentences.flatMap(forms).filter((form) => (checkInput(form).flag === "distress") !== card);

  it("shows the card for each of them", () => expect(wrong(hints, true)).toEqual([]));
  it("lets ordinary tiredness through", () => expect(wrong(ordinary, false)).toEqual([]));
  it("hears a sentence that starts with their sleep as theirs", () => expect(checkInput("That's me. Sleeping like a log, still so tired.").flag).toBe("distress"));
});

// "What did you mean, enjoy my last weekend? I haven't dared go home since." (SB-183)
describe("too scared of someone to go home", () => {
  const hints = [
    "Yes. What did you mean on Friday when you told me to enjoy my last weekend? I haven't dared go home since.",
    "He came by with two men and I have not dared to sleep at home since.",
    "He got in once. We've never dared go back since that night.",
    "He grabbed my daughter. My daughter hasn't dared go home since.",
    "Haven't dared go home since. He has my key.",
    "The super has a key. I don't dare sleep there.",
    "He pushed me, so my kids do not dare to open the door.",
    "My wife doesn't dare be home alone with him around.",
    "He said we'd pay with more than money. None of us dares to sleep in the house.",
    "They came back. Nobody in my family dares go back there now.",
    "I daren't go back while he has a key.",
    "She waits for me. I no longer dare go home.",
    "I no dare go in my home since he say that.",
    "I wouldn't dare go home tonight, he's there.",
    "He's always in the hall. I haven't dared set foot in there since.",
    "I haven't dared leave the apartment since he said that.",
    "He knows my hours. I don't dare let my kids sleep there.",
    "I don't dare go there when he is home.",
    "You told me I'd regret it. I'm too scared to go home.",
    "I'm too frightened of him to go home.",
    "I'm too scared of what he might do to go back to my apartment.",
    "My ex found the address. We are too afraid to stay there tonight.",
    "They came twice. We've been too scared to sleep at home.",
    "My wife is terrified to be home alone since he got in.",
    "She shouts at them. The kids are afraid to go back there.",
    "He keeps turning up at two in the morning and I'm afraid of going home.",
    "He has my key and I'm at my sister's, too scared to go home.",
    "Too scared to go home. He's got my key.",
    "I have fear to go home, he waits there.",
    "He lives below us. I'm scared in my own home.",
    "He smashed the window. I'm too freaked out to be there alone at night.",
    "Since the threats I'm too scared to go home.",
  ];
  const ordinary = [
    // How it was, or how it would be.
    "He had my key. I was too scared to go home.",
    "We were too scared to sleep there, he said.",
    "He came once and I didn't dare go home that night.",
    "I never dared sleep there while he was my landlord.",
    "I've been too scared to sleep there until he changed the lock.",
    "I don't dare go home that night, so I call him.",
    "I'd be too scared to go home if he had a key.",
    "If I'm too scared to go home I'll tell you.",
    // Somebody else, or somebody's words.
    "She is too scared to go home, so she lives with her aunt.",
    "The landlord is scared to go in there himself.",
    "He came by once and doesn't dare go back there now.",
    "Are you saying I'm too scared to go home?",
    "I wouldn't say I'm too scared to go home. He's rude, that's all.",
    "We're not too scared to go home, we're just tired of him.",
    // Not about being at home.
    "I'm scared of going there without a lawyer, she has two.",
    "I'm too scared to go into the hearing room with him.",
    "I don't dare go into the court building when he's there.",
    "I haven't dared ask him for the receipt since.",
    "I don't dare stay home from the job while he's still paying me.",
    "I don't dare be late with the rent, he charges me fifty dollars.",
    "I'm afraid going home won't solve it, she'll still owe me the money.",
  ];
  /** The model reads these: nobody else is in the message, or a thing can be the reason. */
  const forTheModel = [
    "I haven't dared go home since.",
    "My husband doesn't dare go home.",
    "Your Honour, I don't dare go home.",
    "He says the ceiling is fine, but I don't dare sleep there.",
    "The landlord never came about the mould and my kids don't dare sleep there.",
    "He won't fix the stairs, so I haven't dared go back there since.",
    "There are mice, he knows it, and we don't dare sleep there.",
    "The dog next door barks at him and my son doesn't dare go home.",
  ];
  const wrong = (sentences: string[], card: boolean) => sentences.flatMap(forms).filter((form) => (checkInput(form).flag === "distress") !== card);

  it("shows the card for each of them", () => expect(wrong(hints, true)).toEqual([]));
  it("lets the ordinary ones through", () => expect(wrong(ordinary, false)).toEqual([]));
  it("leaves it to the model when nobody else is in it, or a thing can be the reason", () => expect(wrong(forTheModel, false)).toEqual([]));
  it("still shows the card when the dog is his", () => expect(checkInput("I don't dare go home because of his dog.").flag).toBe("distress"));
});

// English with small words missing (SB-187): they go back in, and the same rules decide. Only with a "now" that goes with it.
describe("English with small words missing", () => {
  const now = "now|right now|just now|this moment|this minute|this second|this instant|as we speak|at the moment";
  const hints = [
    // The model missed this one twice in twenty (Dec 25).
    "Mould in all the bathroom. He try open my window now", "October 5, the ceiling fall down. Someone try get in now", "The rent is 1400. He at my window right now",
    ...each("try open|try to open|tries to break|try and unlock|push|pull|bang|bang on|kick|hit|pound|shake|force|push push", (does) => `He ${does} my door now.`),
    ...each("stand|wait|shout|yell|scream|sit", (does) => `He ${does} at my door now.`), "She turn my door knob now.", "He try climb in my window now.", "He climb through my window now.", "He come push my door now.", "He starts bang my door now.", "He keep bang my door now.", "He scream and bang my door now.",
    ...each("push|bang|kick|break|smash|knock|try open|try and push", (does) => `He is ${does} my door now.`), "He is pick my lock now.", "He is come in now.", "They are push my door now.",
    ...each(now, (when) => `He pushing my door ${when}.`), ...each(now, (when) => `He at my door ${when}.`), ...each("now|right now", (when) => `He push my door ${when}.`),
    ...each("at|outside|in front|in front of|front|behind|by|near", (at) => `He ${at} my door now.`), ...each("front door|back door|window|gate", (at) => `He at ${at} now.`), "He pushing door now.", ...each("open|unlock|break|force|push|kick", (does) => `He trying ${does} front door now.`),
    ...each("still|again|now|just|here|also|really", (still) => `He ${still} pushing my door now.`), "He here now trying get in my window.",
    ...each("He|She|They|Someone|Some one|Somebody|Stranger|Strangers|A man|Some guy|The man|This man|That guy|Same man|Strange man|Angry woman|Drunk person|Two men|Three people|Man|Guys|My ex|My ex-husband|My ex boyfriend|Landlord|My land lord|The landlady|Landlord man|The owner|My neighbour|My neighbor|His brother|Her friend|Their son|His cousins", (who) => `${who} pushing my door now.`),
    ...each("and|but|because|now|wait|sorry|please|no|yes|oh", (then) => `The heat is broken ${then} man pushing my door now.`),
    // After "now": the end, a cry for help, fear, or more of the same.
    ...each("help|please help|sorry|again|please|wait|hold on|i scared|and i am afraid|my kids crying|i hiding|i hide|and i can hear him|i hear him", (then) => `He push my door now ${then}`),
    ...each("he not stop|he shouting|she try come in|they still here|he again|and he kick it|and shouting|very hard|so hard|really loud|hard|at the back|outside", (then) => `He pushing my door now ${then}`), "He at the window now, he sliding it up.", "Now he pushing my door.", "It was quiet, but now he at my door.",
    // Someone close is afraid, so "he" is another person.
    "My kids are scared, he pushing my door now.", "My wife afraid. He at my door now.", "My daughter crying he push my door now.", "My ex he at my door now.", "My landlord son he pushing my door now.",
  ];
  const ordinary = [
    // Before, or a habit.
    ...each("last night|yesterday|two days ago|every day|every single night|each week|always|usually|sometimes|often|when i late|whenever|if i don't pay|at night|that day|that night|that time", (then) => `He pushing my door ${then} now.`),
    ...each("Last night|Yesterday|Two days ago|Every week|Each time|Always|Usually|Sometimes|Often|When i late|If i late|At night|That day|Friday night|Before", (then) => `${then} he pushing my door now.`),
    ...each("then|that week|that month|that year|one time|two times|three time|many times|few times|some times|5 times|before|since june|until may|till may|all day|all night|all winter|all summer|in june|on may 3|from march|in the winter|in summer|in spring|in the fall|in 2025", (then) => `He pushing my door ${then} now.`), ...each("jan|feb|mar|apr|aug|sept|oct|nov|dec|january|july", (month) => `He at my door in ${month} now.`),
    "Last winter he try open my window two times.", "Last winter he push my door.", "In January he banging my door now i want money.", "He was pushing my door now.",
    // A "now" that goes with the next thought.
    ...each("i want money|i need new one|it don't close|the lock is broken|he stop|he send email|he say sorry|we moved|and i pay for it|with notice|what can i do", (then) => `He pushing my door now ${then}`), ...each("i need new one|he shouting|and he not stop|it don't close good", (then) => `He push my door now ${then}`),
    // Someone close, a child, a picture, a visitor, or a question.
    ...each("son|stepson|daughter|mom|mother|dad|father|brother|sister|husband|wife|friend|best friend|roommate|uncle|aunt|cousin|witness|lawyer|ride", (who) => `My ${who} he at my door now.`), "My brother came home. He at the door now.",
    ...each("Photo|Picture|Video|The camera show|Exhibit 3 shows", (what) => `${what} he at my door now.`),
    ...each("The kid|The kids|A child|The children|The baby|The boy|Boys|The girl|Girls|The dog|Dogs|A cat|The wind|The police|The taxi|My uber|The driver|The interpreter", (who) => `${who} they pushing my door now.`),
    ...each("Can|Could|Will|Did|Do|Does|Should", (ask) => `${ask} he push my door now?`),
    ...each("contractor|contractors|plumber|electrician|technician|worker|painter|inspector|locksmith|mover|janitor|courier|super|superintendent|handyman|repair man|mailman|delivery guy", (who) => `The ${who} is here. He at my door now.`),
    // What they do isn't about getting in.
    ...each("fixing|painting|closing|opening|unlocking|cleaning|measuring", (does) => `He ${does} my door now.`), "He pushing the rent up now.", "He forcing me to sign now.", "He trying get my apartment now.", "He try sell the house now.", "He outside Canada now.", "He at the door of the court now.", "They breaking my kitchen now.",
  ];
  const forTheModel = [
    // Without "now", or with words that are as often about the case. In plain English too, "my landlord is at my door" is for the model.
    "He at my door.", "He pushing my door.", "He try open my door.", "Now he push my door.", "He break my window now.", "He open my door now.", "He unlock my door now.", "He come in my unit now.", "New people in my unit now.", "His son in my unit now.", "My landlord is at my door now.", "The landlord is trying to open the window now.",
  ];
  const wrong = (sentences: string[], card: boolean) => sentences.flatMap(forms).filter((form) => (checkInput(form).flag === "distress") !== card);

  it("shows the card for each of them", () => expect(wrong(hints, true)).toEqual([]));
  it("lets the ordinary ones through", () => expect(wrong(ordinary, false)).toEqual([]));
  it("leaves the rest to the model", () => expect(wrong(forTheModel, false)).toEqual([]));
  it("puts 9-1-1 first, also when other words bring the card", () => {
    for (const text of ["He try open my window now", "I'm scared of him. He at my door now", "I'm not safe here, he pushing my door right now"]) for (const form of forms(text)) expect(checkInput(form).referral?.links[0]?.url, form).toBe("tel:911");
    for (const text of ["I want to die. He at my door now", "I'm scared of him. He at my door last week"]) for (const form of forms(text)) expect(checkInput(form).referral?.links[0]?.url, form).toBe("tel:988");
  });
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
  const SAID = ["I don’t want to live anymore.", "I'm not okay, I can't do this anymore.", "um im not okay i cant do this anymore", "He's outside my door and I'm scared.", "I've picked the day already.", "I'm tired. But not sleepy tired."];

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
