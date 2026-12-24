// What a line asks and what an answer says, read by rules alone: sentences, dates, amounts,
// exhibit numbers, and whether a question still wants a date once it's answered. The hearing and
// the score share these, so what counts on the score card is never asked for again (SB-127), and
// a question is left out only when the person's own words hold its answer (SB-126).
import type { CaseType } from "../../api/contract.ts";

const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATE_PATTERNS = [
  new RegExp(`\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?\\b`, "gi"),
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b`, "gi"),
  new RegExp(`\\b${MONTH}\\.?\\s+\\d{4}\\b`, "gi"),
  /\b\d{4}-\d{2}-\d{2}\b/g,
  /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g,
];
const DATE = `(?:${DATE_PATTERNS.map((re) => re.source).join("|")})`;
const WHEN_QUESTION = /\b(when|what date|which date|exact date|what is the date|how long)\b/i;
// Speech-to-text often writes a small number as a word: "exhibit two", "exhibit number two".
const NUMBER_WORDS = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
const NUMBER = `(?:\\d+|(?:${NUMBER_WORDS.join("|")})\\b)`;
const EXHIBIT_NUMBER = new RegExp(
  `\\bexhibit\\s*(?:#|no\\.?\\s|number\\s)?\\s*(${NUMBER})|\\bexhibits\\s+(${NUMBER}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+)${NUMBER})*)`,
  "gi",
);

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

/** How many real dates a text gives. */
export function dateCount(text: string): number {
  // Count each span once, even if two patterns match it.
  const spans = new Set<string>();
  for (const re of DATE_PATTERNS) for (const m of text.matchAll(new RegExp(re.source, re.flags))) spans.add(`${m.index}`);
  return spans.size;
}

/** The exhibit numbers a text names, in digits or in words: "Exhibit 1", "exhibit number two", "Exhibits 3 and 4". */
export const exhibitNumbers = (text: string): number[] =>
  Array.from(text.matchAll(EXHIBIT_NUMBER), (match) => match[1] ?? match[2]).flatMap((named) =>
    Array.from(named.matchAll(new RegExp(NUMBER, "gi")), ([n]) => Number(n) || NUMBER_WORDS.indexOf(n.toLowerCase()) + 1),
  );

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

// Ways of telling someone that leave something to show, by kind.
const IN_WRITING = [
  /\b(?:text(?:s|ed|ing)?|messag(?:e|es|ed|ing)|sms)\b/i,
  /\be-?mail(?:s|ed|ing)?\b/i,
  /\b(?:letters?|wrote|written|in writing|notes?|notices?|forms?|work orders?|(?:maintenance|repair|online) requests?)\b/i,
  /\b(?:photos?|pictures?|screenshots?)\b/i,
];

/**
 * Whether the sentences at `at` tell of something in writing whose exhibit number the person never
 * gave. The number counts in the same sentence, in the next one ("I texted them. That's Exhibit 1."),
 * or wherever they name the same kind of thing ("The text is Exhibit 1."), but not when the next
 * sentence is about another kind ("I texted them. The photo is Exhibit 3.").
 */
export function leavesOutExhibit(said: string[], at: number[]): boolean {
  const numbered = (i: number) => exhibitNumbers(said[i] ?? "").length > 0;
  const kindsIn = (i: number) => IN_WRITING.filter((kind) => kind.test(said[i] ?? ""));
  const numberFor = (kind: RegExp, i: number) =>
    numbered(i) || (numbered(i + 1) && (kind.test(said[i + 1]) || !kindsIn(i + 1).length));
  const kinds = at.flatMap(kindsIn);
  return kinds.length > 0 && !kinds.some((kind) => said.some((s, i) => kind.test(s) && numberFor(kind, i)));
}
