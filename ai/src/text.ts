// What a line asks and what an answer says, read by rules alone: sentences, dates, amounts,
// exhibit numbers, and whether a question still wants a date once it's answered. The hearing and
// the score share these, so what counts on the score card is never asked for again (SB-127), and
// a question is left out only when the person's own words hold its answer (SB-126).
import type { CaseType } from "../../api/contract.ts";
import { DATE, dateSpans, MONTH, YEAR_WORDS } from "../../api/dates.ts";
import { exhibitSpans } from "../../api/exhibits.ts";

const WHEN_QUESTION = /\b(when|what date|which date|exact date|what is the date|how long)\b/i;

// A sentence doesn't end after a common abbreviation, so "Nov. 3" and "Ms. Rivera" stay whole.
const ABBREVIATION = /\b(?:mr|mrs|ms|dr|st|ave|rd|blvd|apt|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.$/i;
export function sentences(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/(?<=[.!?])\s+/)) {
    const s = part.trim();
    if (!s) continue;
    if (out.length && ABBREVIATION.test(out[out.length - 1])) out[out.length - 1] += ` ${s}`;
    else out.push(s);
  }
  return out;
}

// Speech-to-text often leaves out the full stops, so a whole answer can come as one long sentence.
const LONG_SENTENCE = 20;
const NEXT_CLAUSE = /\s+(?=(?:and|but|so|then|because)\s+(?:then\s+)?(?:i|we|he|she|it|they|there|this|that|my|our|the|nobody|no one|nothing)\b)/i;

/** Sentences, with a long one cut where a new clause starts: "...to december 14 | and i texted the manager". */
export function clauses(text: string): string[] {
  return sentences(text).flatMap((s) => (s.split(/\s+/).length > LONG_SENTENCE ? s.split(NEXT_CLAUSE) : [s]));
}

/**
 * What a line asks: its sentences that end in "?", or the whole line when it asks without one
 * ("Please tell me why you filed"). "When you mention a document, give its number." asks nothing.
 */
export function questionPart(text: string): string {
  const asks = sentences(text).filter((s) => s.endsWith("?"));
  return asks.length ? asks.join(" ") : text;
}

/** Whether a line asks nothing itself, as in "Let me ask that again. Please answer the question first, then add anything else." */
export const asksNothing = (line: string): boolean => !sentences(line).some((s) => s.endsWith("?"));

// They didn't hear the question, and the words that go around saying so.
const SAY_AGAIN =
  /\b(?:(?:can|could|would|will) you (?:please )?)?(?:repeat(?: (?:that|it|yourself|what you said|(?:the|your|that) (?:last )?(?:question|part)))?|(?:say|ask|read)(?: me)? (?:that|it|(?:the|your|that) question) (?:again|once more|one more time))\b|\bwhat(?: was| is|[’']?s) (?:the|that|your) (?:last )?question\b|\bwhat did you (?:just )?(?:say|ask)(?: me)?\b|\bi (?:didn[’']?t|did not|couldn[’']?t|could not|can[’']?t) (?:hear (?:you|that|the question|what you said)|catch (?:that|the question|what you said))\b|\bcome again\b|^\W*(?:sorry|pardon(?: me)?|what|huh)\W*$/gi;
const AROUND_IT = /\b(?:sorry|pardon(?: me)?|excuse me|please|again|for me|um+|uh+|oh|ok(?:ay)?|no|yes|yeah|wait|i[’']?m|your honou?r|sir|ma[’']?am|thanks?(?: you)?)\b/gi;

/** Whether a message only asks to hear the question again: "Sorry, can you say that again?" It's no answer to it (SB-133). */
export function asksAgain(text: string): boolean {
  const rest = text.replace(SAY_AGAIN, " ");
  return rest !== text && !/[\p{L}\p{N}]/u.test(rest.replace(AROUND_IT, " "));
}

/** How many real dates a text gives. */
export const dateCount = (text: string): number => dateSpans(text).length;

/** The exhibit numbers a text names, in digits or in words: "Exhibit 1", "exhibit number two", "Exhibits 3 and 4". */
export const exhibitNumbers = (text: string): number[] => exhibitSpans(text).map(({ number }) => number);

/** Asked about one exhibit, answered about another: "What is the date on Exhibit 2?", "It's in Exhibit 4." */
export function namesAnotherExhibit(question: string, answer: string): boolean {
  const asked = exhibitNumbers(question);
  const named = exhibitNumbers(answer);
  return asked.length > 0 && named.length > 0 && !named.some((n) => asked.includes(n));
}

// "Is the problem still happening today?": words that say it goes on, and words that say it ended.
const GOES_ON =
  /\b(?:still|ongoing|on-going|continu(?:es|ing|ed)|never|nobody|no one|nothing(?: has|[’']s)? changed|on and off|off and on|comes and goes|not (?:yet|fixed|repaired|resolved|working|stopped)|(?:has|have|is|was|does|did)(?:n[’']?t| not) (?:(?:yet|been|really|even) )*(?:stop|end|fix|repair|resolv|work|chang)\w*)\b/i;
const ENDED =
  /\b(?:stopped(?! working)|ended|fixed|repaired|resolved|no longer|not any ?more|(?<!\bnot |n[’']t )(?:(?:works?|working|on|back|fine|okay|ok) (?:right )?(?:now|again)|back on))\b/i;
// Weaker signs that it goes on, for when nothing says it ended: "It's off right now", "It's been off since May 2".
const SO_FAR = /\bright now\b|\bto this day\b|(?:[’'](?:s|ve)|\bhas|\bhave) (?:been|had)\b.{0,60}?\bsince\b/i;
// A stretch of time with an end: "from November 3 to December 14", "it lasted until December 14".
const ENDED_ON = new RegExp(
  `(?:\\bfrom\\b.{1,40}?\\b(?:to|through)|\\bbetween\\s+${DATE}\\s+and|${DATE}\\s*(?:to|through|-|\\u2013)|\\b(?:until|till))\\s*(?:about\\s+|around\\s+)?${DATE}`,
  "i",
);
const SAYS_YES = /^(?:yes|yeah|yep|yup)\b/i;
const SAYS_NO = /^(?:no|nope|nah)(?:$|[.,!;]|\s+(?:it|it[’']s|that|the|they|we|not)\b)/i;

/** Whether an answer says the problem goes on (true) or has ended (false). Undefined when the words don't settle it. */
function goesOn(answer: string): boolean | undefined {
  const text = answer.trim();
  if (GOES_ON.test(text)) return true;
  const yes = SAYS_YES.test(text);
  if (ENDED.test(text) || ENDED_ON.test(text)) return yes ? undefined : false;
  if (yes) return true;
  if (SAYS_NO.test(text)) return false;
  return SO_FAR.test(text) ? true : undefined;
}

/** "I don't remember the exact date.": an honest answer, with nothing to fix in how it was said. */
export const doesntKnow = (text: string): boolean =>
  /\b(?:i|we) (?:(?:really|honestly|just) )?(?:don[’']?t|do not|can[’']?t|cannot|couldn[’']?t) (?:(?:really|quite|exactly) )?(?:know|remember|recall)\b|\b(?:i[’']?m|i am) not (?:(?:really|quite) )?(?:sure|certain)\b|\bno idea\b|\bi(?:[’']?d| would) have to (?:check|look)\b|\bi forg[eo]t\b/i.test(text);

// The words an "I don't know" is made of. Any other word may be part of an answer: "I don't know, maybe the city."
const EMPTY_WORDS = new Set(
  "a about all am an and any anymore at can cannot check date dates day do don't dont exact exactly for forget forgot from have head honestly honour i i'd i'm idea is it just know look made make my no not now of off on quite really recall remember right sent so sorry sure take that the them they this time to took top um uh was well when which who with would wrote year your yes can't couldn't certain".split(" "),
);
/** An honest "I don't know" and nothing more, so the question stays unanswered whatever a model would say. */
export const onlyDoesntKnow = (text: string): boolean =>
  doesntKnow(text) && (text.toLowerCase().replace(/’/g, "'").match(/[\p{L}\p{N}']+/gu) ?? []).every((w) => EMPTY_WORDS.has(w));

// Time words that fall short of a date: "the same day", "in November", "two weeks later", "on the 3rd".
const ROUGH_TIME = new RegExp(
  `\\b(?:(?:same|next|following|that) (?:day|night|morning|evening|week|month)|right away|immediately|today|yesterday|(?:days?|weeks?|months?|years?) (?:ago|later|earlier|before|after)|(?:mon|tues|wednes|thurs|fri|satur|sun)day|the \\d{1,2}(?:st|nd|rd|th)(?! floor)|(?:in|since|by|around|early|late|last) (?:${MONTH}|\\d{4}))\\b|^\\W*${MONTH}\\W*$`,
  "i",
);
/** The first sentence that says when without giving a date. */
export const roughTime = (said: string[]): string | undefined => said.find((s) => ROUGH_TIME.test(s) && !dateCount(s));

// "that morning", "the same day", "on that very night", "That's the day I texted her", "the day it happened".
const IT_STARTED = "(?:that\\s+)?it\\s+(?:happened|broke|(?:started|began)(?!\\s+(?:\\w+ing|to)\\b))\\b(?!\\s+(?:\\w+\\s+)?again\\b)";
const THAT_DAY = new RegExp(
  `\\b(?:on\\s+)?(?:(?:the\\s+)?(?:(?:very|same)\\s+){0,2}day\\s+${IT_STARTED}|(?:that(?:\\s+(?:same|very)){0,2}|that(?:['’]?s|\\s+(?:is|was))\\s+the(?:\\s+(?:same|very))?|(?:the\\s+)?(?:very\\s+)?same)\\s+(?:day|morning|afternoon|evening|night)\\b)`,
  "i",
);
// "The same day it went off" names a day of its own, "since that day" and "by that day" aren't on it. "The same day I texted her" is.
const ITS_OWN_DAY = new RegExp(
  "\\b(?:(?:since|from|until|till|before|after)\\s+(?:that|the)\\s+(?:same\\s+|very\\s+)?(?:day|morning|afternoon|evening|night)|by\\s+(?:that|the)\\s+(?:same\\s+|very\\s+)?day)\\b|" +
    `(?<!\\bthat\\s+)\\bsame\\s+(?:day|morning|afternoon|evening|night)\\s+(?!${IT_STARTED})(?:that|as|when|it|the|this|my|our|his|her|their)\\b|` +
    "\\b(?:i|we)\\b.*\\bsame\\s+(?:day|morning|afternoon|evening|night)\\s+(?:i|we)\\b",
  "i",
);
// Dates that aren't one day: "November 2026", "the week of November 3", "around November 3", "November 3 or 4".
const ONLY_A_MONTH = new RegExp(`^${MONTH}\\.?\\s+(?:\\d{4}|${YEAR_WORDS})$`, "i");
const NOT_ON = /\b(?:after|before|between|around|about|maybe|probably|weeks?\s+of|weekend\s+of|\d(?:st|nd|rd|th)?\s+(?:or|to|and))\s+(?:the\s+)?$/i;
const OR_ANOTHER = /^\s*(?:or|to|and|through|[-–])\s*(?:the\s+)?\d/i;
// Words that can stand between the date and "that morning" without changing the day, and words that start another one.
const SAME_DAY = new RegExp(`${THAT_DAY.source}|\\b(?:right away|immediately)\\b|(?<!\\bon\\s)\\ba (?:mon|tues|wednes|thurs|fri|satur|sun)day\\b`, "gi");
const ANOTHER_DAY =
  /\b(?:days?|nights?|weeks?|weekends?|months?|mornings|afternoons|evenings|(?:one|another|every|each|first|last)\s+(?:\S+\s+){0,2}(?:morning|afternoon|evening)|(?:first|second|third|next|last|every|each)\s+time|until|till|(?:(?<!\bthat(?:['’]?s|\s+is|\s+was)\s+)when|once|after|before|as soon as)\s+(?:the|it|this|that|my|our|you|(?:i|we)\s+(?!got\s+(?:home|up|back|in|off|out|there|to)\b|came|woke|walked|went|left|even))|a while|eventually|(?<!\b(?:not|never|\w+n['’]t|(?:did|do|does|wo)nt)\s+(?:\S+\s+){0,2})again|later(?!\s*$))\b/i;
const FULL_STOP = /[.!?]["'”’)]*$/;
// All that a new answer may say before "that morning": who told them, and how. "So I called her", "By phone,", "It was".
const TELLS =
  "(?:tell|told|call|phon|r[ai]ng|text|messag|e-?mail|wr[io]te|sen[dt]|sp[eo]ke?|talk|report|complain|notif|inform|mention|show|ask|contact|reach|went|go(?!t)|ran|walk|drove|knock|put|fill|submit|ma[dk]e|g[ai]ve|hand|dropp?|slid|post|mail|caught|tri(?:ed|es)|try|le(?:ft|t\\b)|got\\s+(?:a\\s*)?(?:hold|through|in\\s+touch))\\w*";
const HOW_TOLD = new RegExp(
  "^\\W*(?:(?:so|well|yes|yeah|yep|oh|ok(?:ay)?|u[hm]+|and|but|like|actually|honestly|first|then|later|also|in|on|an?|right away|immediately|(?:it|that)(?:\\s+was|['’]s))\\b\\W*)*" +
    "(?:(?:by|in|on|over|through|with|from|at|via)\\s+(?:(?!(?:i|we|he|she|they|it)\\b)\\S+\\s+){1,4}?)?" +
    "(?:(?:(?:i|we)\\b\\S*\\s+|(?:my|our)\\s+\\S+\\s+(?:and\\s+i\\s+)?|(?!(?:my|our|he|she|they|it|there|the|his|her|their|some\\w*|one|this|that|no\\w*|when|after|once)\\b)\\S+\\s+)?" +
    `(?:(?:just|also|then|even|had|have|has|did|to|first|finally|actually|already|immediately)\\s+){0,2}${TELLS}(?:(?!\\b(?:i|we|he|she|they|me|us)\\b).)*)?$`,
  "i",
);
const WORDS_BACK = 40;
/**
 * said[i] with the day put in where it only points back to it: "I texted her that morning.", right after "The heat
 * stopped on November 3.", becomes "I texted her on November 3." Only the day the problem started counts, so the date
 * has to be in one of the sentences that say so (startedAt), one real day, the nearest one, in the same sentence as
 * "that morning" or the one before, with nothing in between that starts another day. A sentence may be cut into
 * clauses, and speech often has no full stops, so only so many words back. When in doubt the words stay as they are,
 * and the question is asked (SB-164).
 *
 * The day can also be in the answer before (SB-175): "November 3." "When did you first tell the landlord?" "I texted
 * her that morning." Then "that morning" has to be in the first sentence of the new answer, after nothing but who told
 * them and how: in "I got the lab results and gave her a copy that very day", the day is another one. The date has to be
 * in one of the last two sentences of the answer before. asked[n] is the question that said[n] starts to answer. It's in
 * between too, so "What did the landlord do after you told them?" starts another day.
 */
export function withDayBefore(said: string[], i: number, startedAt: number[], asked: (string | undefined)[] = []): string {
  const sentence = said[i], day = THAT_DAY.exec(sentence);
  if (!day || dateCount(sentence) || ITS_OWN_DAY.test(sentence)) return sentence;
  let between = sentence.slice(0, day.index), stops = 0, question: string | undefined;
  for (let n = i - 1; n >= 0 && between.split(/\s+/).length <= WORDS_BACK; n--) {
    if (asked[n + 1]) {
      // The answer before starts here, and only that one counts.
      if (question || stops || !HOW_TOLD.test(between)) break;
      question = asked[n + 1];
    } else if (FULL_STOP.test(said[n]) && ++stops > 1) break;
    const [date, another] = dateSpans(said[n]);
    // "It was November 3 when the heat stopped": that "when" is the date itself.
    between = `${said[n].slice(date?.end).replace(/^,?\s+(?:(?:was|is)\s+)?when\b/i, "")} ${between}`;
    if (!date) continue;
    const on = said[n].slice(date.start, date.end), rest = `${question ?? ""} ${between}`.replace(SAME_DAY, " ");
    const oneDay = !another && !ONLY_A_MONTH.test(on) && !NOT_ON.test(said[n].slice(0, date.start)) && !OR_ANOTHER.test(said[n].slice(date.end));
    return startedAt.includes(n) && oneDay && !ROUGH_TIME.test(rest) && !ANOTHER_DAY.test(rest) ? sentence.replace(THAT_DAY, `on ${on}`) : sentence;
  }
  return sentence;
}

/** The same rule in words, for the prompts that judge an answer. */
export const IF_PART_RULE =
  "A part of the question that starts with If needs an answer only when it applies: 'Yes, it is still cold' fully answers 'Is the problem still happening today? If it stopped, on what date?', and so does 'No, it stopped on December 14'.";

// Questions that any date answers: "it" is whatever the case is about, and an exhibit has one date.
const ANY_DATE = /^(?:when did it happen|what is the date on exhibit \S+)\?$/i;

/**
 * What a question that asks for a date still wants, going by the answer's own words:
 * - "date": the answer owes one and gives none.
 * - "nothing": the question is fully answered. "Is the problem still happening today? If it
 *   stopped, on what date?" wants a date only when it stopped, so "Yes, it is still cold" is a
 *   full answer, and so is "No, it stopped on December 14". So is any date for "When did it
 *   happen?" or, unless it's about another exhibit, for "What is the date on Exhibit 2?".
 * - "unknown": the rules can't tell, or the question doesn't ask for a date.
 */
export function stillWants(question: string, answer: string): "date" | "nothing" | "unknown" {
  const asksWhen = sentences(questionPart(question)).filter((s) => WHEN_QUESTION.test(s));
  if (!asksWhen.length) return "unknown";
  const dated = dateCount(answer) > 0;
  if (asksWhen.some((s) => !/^if\b/i.test(s))) {
    if (!dated) return "date";
    return asksWhen.every((s) => ANY_DATE.test(s)) && !namesAnotherExhibit(question, answer) ? "nothing" : "unknown";
  }
  const going = goesOn(answer);
  if (going === undefined) return "unknown";
  return going || dated ? "nothing" : "date";
}

/** Whether the words give the date it ended. "It started on March 2 and it's fixed now" has a date, but not that one. */
function saysWhenItEnded(said: string): boolean {
  const parts = sentences(said).flatMap((s) => s.split(NEXT_CLAUSE));
  return ENDED_ON.test(said) || parts.some((part) => ENDED.test(part) && dateCount(part) > 0);
}

/** What a T6 application is about: something wrong in the unit or the building. */
const PROBLEM = new RegExp(
  `\\b(?:${[
    "heat\\w*|cold|freez\\w*|leak\\w*|water|flood\\w*|mou?ld\\w*|damp|humid\\w*|smell\\w*|odou?rs?|noise|noisy|garbage|sewage",
    "pests?|mice|mouse|rats?|(?:cock)?roach\\w*|(?:bed ?)?bugs?|ants?",
    "repairs?|repaired|broken|broke|fix(?:ed)?|maintenance|damage\\w*|crack\\w*|collapsed|fell|blocked|clogged",
    "ceilings?|roof|walls?|floors?|windows?|doors?|locks?|balcony|stairs?|railings?|elevator",
    "toilet|sink|shower|tub|bathtub|taps?|faucets?|drains?|plumbing|pipes?|boiler|furnace|radiators?",
    "stove|oven|fridge|freezer|washer|dryer|appliances?|electric\\w*|wiring|power|lights?|outlets?|smoke (?:alarm|detector)",
    "unsafe|out of order|stopped working|(?:not|isn[’']?t|wasn[’']?t) working|(?:doesn|didn)[’']?t work|does not work",
  ].join("|")})\\b`,
  "i",
);

// What a Small Claims opening is about: the money, the goods or the deal behind the claim (SB-104).
const CLAIM_TOPIC =
  /\b(claim\w*|owe\w*|paid|pay\w*|money|refund\w*|deposit|invoice\w*|bill\w*|loan\w*|lent|contract\w*|agree\w*|quote\w*|work|job|services?|damage\w*|repairs?|goods|property|returned?|cost\w*|dollars?)\b|\$\s?\d/i;

/** What an opening statement must be about, by case type: the problem in the unit, or what the claim is for. */
export const OPENING_TOPIC: Record<CaseType, RegExp> = { LTB_T6: PROBLEM, SMALL_CLAIMS: CLAIM_TOPIC };

const WHAT_PROBLEM = /\bwhat (?:exactly )?is the problem\b/i;
const HOW_MUCH = /\bhow much\b/i;
const AMOUNT = /\$\s?\d|\bdollars?\b/i;
const GOODS_BACK = /\b(?:back|return(?:ed)?)\b/i;
const ASKS_FOR_WHAT = /\bwhat are you asking\b/i;
const A_REQUEST =
  /\b(?:ask(?:ing|ed)?|want|would like|need|request(?:ing|ed)?|seek(?:ing)?|hop(?:e|ing)|claim(?:ing)?|order|abatement|refund|compensat\w+|(?:money|rent) back)\b|[’']d like\b/i;
// Says that a request is coming, and not what it is: "I want to explain what happened and what I'm asking for."
const ANNOUNCES =
  /\bwhat (?:i|we)(?:[’']m| am|[’']re| are|[’']d)? (?:ask(?:ing|ed)?|want(?:ed)?|need|request(?:ing|ed)?|seek(?:ing)?|like)\b(?!(?: for)?,? (?:is|was)\b)(?: for)?|\b(?:want(?:ed)?|like|need(?:ed)?|hop(?:e|ing)) to (?:explain|tell|say|show|talk|start|begin|describe|go|share|mention|add)\b/gi;
const MONEY = /\b(?:money|deposits?|payments?|refunds?|cash|loans?|funds)\b/i;

/**
 * Whether these words can answer the question, going by what it asks for: a date for "when", an
 * amount for "how much", something wrong in the unit for "What exactly is the problem in the unit?",
 * a request for "What are you asking the Board to order?", and for "Is the problem still happening
 * today?", that it goes on or when it stopped. The model says which words answer a question; this
 * has the last say (SB-126).
 */
export function holdsAnswer(question: string, said: string): boolean {
  if (!said.trim()) return false;
  const asks = questionPart(question);
  const asksWhen = sentences(asks).filter((s) => WHEN_QUESTION.test(s));
  const wants = stillWants(question, said);
  if (wants === "date") return false;
  if (asksWhen.length && asksWhen.every((s) => /^if\b/i.test(s))) {
    if (wants !== "nothing" || (goesOn(said) === false && !saysWhenItEnded(said))) return false;
  }
  if (WHAT_PROBLEM.test(asks)) return PROBLEM.test(said);
  if (ASKS_FOR_WHAT.test(asks)) return A_REQUEST.test(said.replace(ANNOUNCES, " "));
  if (!HOW_MUCH.test(asks) || AMOUNT.test(said)) return true;
  // "...or what goods do you want returned?" "I want my bike back." Money wanted back still needs the amount.
  return /\bgoods\b/i.test(asks) && GOODS_BACK.test(said) && !MONEY.test(said);
}

const DOCUMENT = "(?:texts?|messages?|emails?|letters?|notes?|notices?|photos?|pictures?|videos?|receipts?|invoices?|bills?|quotes?|estimates?|contracts?|agreements?|leases?|reports?|records?|logs?|lists?|forms?|requests?|statements?|orders?)";
// "I made it", "Casey sent it": says who made it, and points at the document just named.
const DID_IT = "\\b(?:(?:made|wrote|took|signed|prepared|printed) (?:it|this|that|these|those|them)|(?:sent|texted|emailed|issued) (?:it|this|that|these|those))\\b";
// Words that say who made a document: "my invoice", "the city's report", "I texted", "signed by the landlord".
const MADE_BY = new RegExp(
  `\\b(?:my|our|his|her|their|your|(?!(?:it|that|there|here|he|she|this|what|who)[’'])\\w+[’']s)\\s+(?:\\w+\\s+){0,2}${DOCUMENT}\\b` +
    `|\\b(?:i|we|he|she|they|you|the \\w+)\\s+(?:made|wrote|took|sent|signed|texted|emailed|prepared|printed|issued)\\b` +
    `|\\b(?:made|written|taken|sent|signed|prepared|issued) by\\b|${DID_IT}`,
  "i",
);
const POINTS_BACK = new RegExp(`^(?:and )?(?:(?:that|it|this|these|those)\\b|they(?:[’']re| are| were)\\b)|${DID_IT}`, "i");

/**
 * Whether the sentences of one answer already say when an exhibit is from, or who made it: in the
 * sentence that names it, or in the one beside it when a word points there ("I texted them on
 * November 3. That's Exhibit 1."). One date for two exhibits doesn't settle either, unless they're
 * named together.
 */
export function saysOfExhibit(what: "date" | "maker", exhibit: number, said: string[]): boolean {
  const gives = (s: string, exhibits = 1) => (what === "maker" ? MADE_BY.test(s) : dateCount(s) >= exhibits);
  return said.some((s, i) => {
    const named = exhibitNumbers(s);
    if (!named.includes(exhibit)) return false;
    if (gives(s, /\bexhibits\b/i.test(s) ? 1 : named.length)) return true;
    const [before, after] = [said[i - 1] ?? "", said[i + 1] ?? ""];
    return (POINTS_BACK.test(s) && !exhibitNumbers(before).length && gives(before)) || (POINTS_BACK.test(after) && !exhibitNumbers(after).length && gives(after));
  });
}

const STARTS_WITH_DATE = new RegExp(`^(?:(?:on|in|around|about) )?${DATE}`, "i");
/** Whether the date of what this sentence tells is given: in it, or beside it when a word points there ("It was November 3."). */
export function hasDate(said: string[], i: number): boolean {
  const [before, after] = [said[i - 1] ?? "", said[i + 1] ?? ""];
  const next = POINTS_BACK.test(after) || STARTS_WITH_DATE.test(after);
  return dateCount(said[i]) > 0 || (POINTS_BACK.test(said[i]) && dateCount(before) > 0) || (next && dateCount(after) > 0);
}

// Ways of telling someone that leave something to show, by kind.
const PICTURE = /\b(?:photos?|pictures?|screenshots?)\b/i;
const IN_WORDS = [
  /\b(?:text(?:s|ed|ing)?|messag(?:e|es|ed|ing)|sms|(?:an?|my|the)\s+whats ?app|whats ?app(?:p?ed))\b/i,
  /\be-?mail(?:s|ed|ing)?\b/i,
  /\b(?:letters?|wrote|written|in writing|notes?|notices?|forms?|work orders?|(?:maintenance|repair|online) requests?)\b/i,
];
const IN_WRITING = [...IN_WORDS, PICTURE];
// "I texted them a photo", not "I texted them that morning I took a photo".
const SENT_A_PICTURE = new RegExp(
  `\\b(?:sen[dt]|text(?:ed)?|e-?mail(?:ed)?|messaged|gave|showed)\\s+(?:(?!(?:i|we|he|she|they|it)\\b)\\S+\\s+){0,8}?${PICTURE.source}`,
  "i",
);

const numbered = (sentence = "") => exhibitNumbers(sentence).length > 0;
const kindsIn = (sentence: string, kinds: RegExp[]) => kinds.filter((kind) => kind.test(sentence));

/**
 * Whether an answer gives the exhibit number for this kind of thing. The number counts in the same
 * sentence, in the next one ("I texted them. That's Exhibit 1."), or wherever they name the same kind
 * of thing ("The text is Exhibit 1."), but not when the next sentence is about another kind ("I texted
 * them. The photo is Exhibit 3.").
 */
const givesNumberFor = (said: string[], kind: RegExp, kinds: RegExp[], hasNumber = numbered): boolean =>
  said.some((s, i) => {
    const next = said[i + 1] ?? "";
    return kind.test(s) && (hasNumber(s) || (hasNumber(next) && (kind.test(next) || !kindsIn(next, kinds).length)));
  });

// Said out loud, the next thing often follows an exhibit with no full stop between them: "that's Exhibit 1 | I took a
// photo". Not when the words are still about that exhibit: "Exhibit 3 my photo of the oven", "Exhibit 3 I took it in May".
const STILL_ABOUT_IT =
  `(?:\\S+\\s+){0,7}?(?:(?:it|that|this|these|those|the|my|our|his|her|their)\\s+(?:(?!(?:i|we|he|she|they|it)\\b)\\S+\\s+){0,2}?` +
  `(?:${DOCUMENT}|screenshots?)\\b|${DID_IT})`;
const STARTS_ANEW = new RegExp(
  `^,?\\s+(?:(?:and\\s+)?exhibits?\\b|(?!${STILL_ABOUT_IT})(?:(?:and|but|so|then|because)\\s+)*` +
    `(?:i|we|he|she|they|there|my|our|the|nobody|no one|nothing|then|after|(?:(?:on|in|by|around)\\s+)?${MONTH})\\b(?!['’]re\\b))`,
  "i",
);

/** One sentence, cut after each exhibit it names when something new starts right there. */
function cutAfterExhibits(s: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (const { end } of exhibitSpans(s)) {
    if (!STARTS_ANEW.test(s.slice(end))) continue;
    parts.push(s.slice(from, end));
    from = end;
  }
  return [...parts, s.slice(from)];
}

// Titles of what the person can't have told anyone with, unless the title also names a message: "Photo of the
// thermostat" and "Reply from the property manager", but not "Photo of my letter".
const NOT_A_MESSAGE = /\b(?:photos?|pictures?|videos?|bills?|receipts?|invoices?|repl(?:y|ies)|responses?|inspections?|reports?)\b/i;
const A_MESSAGE = /\b(?:texts?|messages?|sms|e-?mails?|letters?|notes?|forms?|requests?|screenshots?)\b/i;

/** The ways of telling someone in this sentence. Next to a message, a picture is one only when it was sent. */
const waysOfTelling = (s: string) => [...kindsIn(s, IN_WORDS), ...(SENT_A_PICTURE.test(s) ? [PICTURE] : [])];
// What the other side wrote isn't how they were told: "they wrote back", "the manager sent me a text".
const THEY_WROTE = new RegExp(
  `\\b(?:they|he|she|landlord|manager|management|superintendent|super|office|company|owner|city|inspector)\\s+` +
    `(?:(?:then|also|just|only|finally|never|even|later|had|have|has)\\s+)*(?:wrote|texted|e-?mailed|messaged|sent|gave|left)\\b` +
    `(?:\\s+(?:me|us|it|back|a|an|the|his|her|their|another|one|short|texts?|messages?|e-?mails?|letters?|notes?|notices?)\\b)*`,
  "gi",
);

/**
 * Whether the sentences at `at` tell of something in writing whose exhibit number the person never gave. The number of
 * something else isn't it: "I texted them on November 3. It was 15 degrees inside, Exhibit 3.", a photo (SB-164).
 */
export function leavesOutExhibit(said: string[], at: number[], exhibits: { number: number; title: string }[] = []): boolean {
  const apart = said.flatMap(cutAfterExhibits);
  const all = at.flatMap((i) => cutAfterExhibits(said[i] ?? "")), mine = all.map((s) => s.replace(THEY_WROTE, " "));
  const told = mine.some((s) => kindsIn(s, IN_WRITING).length) ? mine : all;
  // The first time is the one asked about. What they say after an exhibit's number is about something later.
  const first = told.findIndex((s) => waysOfTelling(s).length > 0);
  const end = told.findIndex((s, i) => i >= first && numbered(s));
  const kinds = new Set(first < 0 ? told.flatMap((s) => kindsIn(s, IN_WRITING)) : told.slice(0, end < 0 ? undefined : end + 1).flatMap(waysOfTelling));
  return kinds.size > 0 && ![...kinds].some((kind) => {
    const others = exhibits.filter(({ title }) => NOT_A_MESSAGE.test(title) && !A_MESSAGE.test(title) && !(kind === PICTURE && kind.test(title))).map((e) => e.number);
    const hasNumber = (s = "") => exhibitNumbers(s).some((n) => !others.includes(n));
    return givesNumberFor(said, kind, IN_WRITING, hasNumber) || givesNumberFor(apart, kind, IN_WRITING, hasNumber);
  });
}

// The documents a person can name, by kind. A screenshot can be of a text or a photo.
const DOCUMENTS = [
  /\b(?:texts?|messages?|screenshots?)\b/i,
  /\bemails?\b/i,
  /\b(?:letters?|notices?|reports?)\b/i,
  /\b(?:photos?|pictures?|screenshots?|videos?)\b/i,
  /\b(?:bills?|receipts?|invoices?)\b/i,
];
const SOME_DOCUMENT = /\bdocuments?\b/i;
const ANY_DOCUMENT = "(?:texts?|messages?|screenshots?|emails?|letters?|notices?|reports?|photos?|pictures?|videos?|bills?|receipts?|invoices?|documents?)";
// Words that name no document: "I called to report it", "I didn't notice", "I left a message".
const NOT_A_DOCUMENT = new RegExp(
  `\\b(?:to|i|we|you|they|he|she|not|didn[’']?t|don[’']?t|never)\\s+(?:text|message|email|notice|report|picture|bill|document)\\b|\\b(?:left|leave|leaving)\\s+(?:\\w+\\s+){0,2}messages?\\b|\\bvoice ?messages?\\b`,
  "gi",
);
// A document that isn't there has no number: "without notice", "I don't have any photos", "they never sent a letter".
const NO_DOCUMENT = new RegExp(
  `\\b(?:no|without|not|never|\\w+n[’']t|(?:do|did|does|have|has|had|was|were|is|are|could|would|wo|ca)nt)\\s+(?:(?!(?:the|that|this|these|those|my|our|your|his|her|their|but|and|so)\\b)\\w+\\s+){0,4}?${ANY_DOCUMENT}\\b`,
  "gi",
);
/** A word that names a document. */
export const DOCUMENT_WORD = new RegExp(`\\b${ANY_DOCUMENT}\\b`, "i");
const THE_DOCUMENT = new RegExp(`\\b(?:the|that|this|these|those|my|our|both)\\s+(?:\\w+\\s+)?${ANY_DOCUMENT}\\b`, "i");

/**
 * The sentences of one answer that name a document and leave out its exhibit number. The number can
 * be anywhere `givesNumberFor` finds it, or in the last exhibit named, when the words point back to
 * it: "Exhibit 3 is from November 12. The photo shows 16 degrees." A document that can't be one of
 * the exhibits, going by their titles, has no number to leave out.
 */
export function withoutNumber(said: string[], titles: string[]): string[] {
  const theirs = DOCUMENTS.filter((kind) => titles.some((title) => kind.test(title) || !kindsIn(title, DOCUMENTS).length));
  const names = said.map((s) => (numbered(s) ? s : s.replace(NOT_A_DOCUMENT, " ").replace(NO_DOCUMENT, " ")));
  const kinds = names.map((s) => kindsIn(s, DOCUMENTS));
  return said.filter((s, i) => {
    if (numbered(s)) return false;
    // "I have three documents." Any number in the answer says which.
    if (!kinds[i].length) return SOME_DOCUMENT.test(names[i]) && !said.some((x) => numbered(x));
    if (!kinds[i].some((kind) => theirs.includes(kind))) return false;
    if (kinds[i].some((kind) => givesNumberFor(names, kind, DOCUMENTS))) return false;
    const last = names.slice(0, i).findLastIndex((x, j) => numbered(x) || kinds[j].length > 0);
    const pointsBack = THE_DOCUMENT.test(s) && last >= 0 && numbered(names[last]);
    return !(pointsBack && (!kinds[last].length || kinds[last].some((kind) => kinds[i].includes(kind))));
  });
}
