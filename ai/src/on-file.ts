// What the other side knows, and whether a line says only that (SB-131). The model may write the
// other side's answer to a question, but every word in it that says something about the case has to
// come from the facts it points at: an event, an exhibit, or what the other side has already said.
// The dates in their positions come from an event that says so, or the line names no date.
import type { CaseFacts, CaseType } from "../../api/contract.ts";
import { rolesFor, type Named } from "./roles.ts";
import { exhibitNumbers, sentences } from "./text.ts";
import { stem, wordsOf } from "./wording.ts";

/** One thing the other side knows. `date` is the event's own, as YYYY-MM-DD. */
export type Fact = { text: string; date?: string };

const SHORT: Record<string, string> = { m: "am", re: "are", ve: "have", ll: "will", d: "would" };

/** A text with "I", "we" and "you" as the people they mean, except inside quotation marks. */
export function withNames(text: string, self: Named, you?: Named): string {
  return text
    .split(/(["“][^"”]*["”])/)
    .map((part, i) => {
      if (i % 2) return part;
      const mine = part
        .replace(/\b(I|we|you)['’](m|re|ve|ll|d)\b/gi, (_match, who: string, short: string) => `${who} ${SHORT[short.toLowerCase()]}`)
        .replace(/\b(?:[Ii]|[Mm]e|[Ww]e|[Uu]s)\b(?!\.\w)/g, self.name)
        .replace(/\b(?:[Mm]y|[Oo]ur)\b/g, self.own);
      return you ? mine.replace(/\b[Yy]ou\b/g, you.name).replace(/\b[Yy]our\b/g, you.own) : mine;
    })
    .join("");
}

const MONTHS = "january february march april may june july august september october november december".split(" ");

const COMPANY = "(?:,?\\s+(?:ltd|inc|corp|co|llc|llp|limited|incorporated|corporation)\\b\\.?)";
const PERSON = /^\p{Lu}[\p{L}'’-]+(?: \p{Lu}\.?)?(?: \p{Lu}[\p{L}'’-]+){1,2}$/u;
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/['’]/g, "['’]");

/**
 * The ways a timeline may write a side's name from the case's details: in full, without "Inc.", and for a
 * person also "Sam", "Rivera" or "Ms. Rivera", but not "Sam Lee". A name both sides share says nothing.
 */
function waysToWrite(name = "", others = ""): RegExp[] {
  const bare = name.trim().replace(new RegExp(`${COMPANY}$`, "i"), "");
  if (!bare) return [];
  const people = bare.split(/\s*(?:,|&|\band\b)\s*/);
  const all = bare === name.trim() && people.every((p) => PERSON.test(p)) ? people : [];
  const parts = all.flatMap((p) => p.split(" ")).filter((p) => p.length > 2 && !others.split(/\P{L}+/u).includes(p) && !MONTHS.includes(p.toLowerCase()));
  return [
    ...[bare, ...all].map((n) => new RegExp(`(?<![\\p{L}\\d])${literal(n)}${COMPANY}?(?![\\p{L}\\d])`, "giu")),
    ...parts.map((n) => new RegExp(`(?<![\\p{L}\\d])(?:(?:Mr|Mrs|Ms|Mx|Miss|Dr)\\.? )?${literal(n)}(?![\\p{L}\\d]| [\\p{Lu}\\d])`, "gu")),
  ];
}

/** The other side's name in the case's details. */
export const otherSideName = ({ caseType, details }: CaseFacts): string => (caseType === "SMALL_CLAIMS" ? details.defendantName : details.landlordName)?.trim() ?? "";

/** The landlord's representative may say "our landlord" or their name. It's one person, so the answer says "the landlord". */
export function landlordNamed(text: string, facts: CaseFacts): string {
  if (facts.caseType === "SMALL_CLAIMS") return text;
  const names = [/\bour landlord\b/gi, ...waysToWrite(otherSideName(facts), facts.details.tenantName)];
  return names.reduce((t, name) => t.replace(name, "the landlord"), text).replace(/(?<=^|[.!?]["”]?\s)the landlord/g, "The landlord");
}

// A note that names nobody is the doing of whoever wrote the timeline: "called the office", "paid $300", "got
// the letter". Some are left open, since they may be someone else's: "told to wait", "called by the office",
// "emailed me back", "got worse", "sent a plumber", "sprayed my room".
const OWN_DOING = new RegExp(
  `(^|[.!?]\\s+)((?:${[
    "(?:wrote|spoke|talked|complained|reported) (?:to|with)",
    "(?:called|phoned|rang|te?xte?d|messaged|msge?d|e-?mailed|wrote|told|asked|contacted|notified)(?! (?:by|to|that|of|me|us|back)\\b)",
    "(?:paid|bought|saw|noticed|woke|picked|dropped off)(?! (?:up |off )?(?:by (?:an?|the)|me|us)\\b)",
    "got(?= (?:an?|the|my|no|half|\\$?\\d+)\\b)",
    "(?:gave|sent)(?= (?:him|her|them|the (?:landlord|defendant))\\b)",
    "sent(?= (?:an?|the|my|another) (?:e-?mail|text|letter|message|msg|bill|invoice|photo|pic|video))",
  ].join("|")})\\b)`,
  "gi",
);

// In a note about what its writer did, and in one that starts with "they", that's someone else, and the model has
// to be told: "texted again, he said the part is $900". It isn't so in the evidence reader's own sentences: "Sam
// emails the landlord, and they ask for heat". The rules below read the text without the mark.
const SOMEONE_ELSE = /(?<=^|[,.;!?]\s+|\b(?:and|but|then|so)\s+)(?:he|she|they)(?:['’](?:s|d|ll|re|ve)|s)?\b/i;
const unmarked = (text: string) => text.replace(/ \(not the (?:tenant|plaintiff)\)/g, "");

/**
 * Puts a timeline's words in the third person. People write their own timeline, so its "I" is the person
 * practising, and so is a note that names nobody. A name from the case's details is the side it belongs to.
 */
function inOneVoice(facts: CaseFacts): (text: string) => string {
  const { user } = rolesFor(facts.caseType);
  const smallClaims = facts.caseType === "SMALL_CLAIMS";
  const mine = smallClaims ? facts.details.plaintiffName : facts.details.tenantName;
  const theirs = otherSideName(facts);
  const names = [
    ...waysToWrite(mine, theirs).map((name) => ({ name, is: `the ${user}` })),
    ...waysToWrite(theirs, mine).map((name) => ({ name, is: smallClaims ? "the defendant" : "the landlord" })),
  ];
  const self = { name: `the ${user}`, own: `the ${user}'s` };
  return (text) => {
    const named = names.reduce((t, { name, is }) => t.replace(name, is), text);
    const told = withNames(named.replace(OWN_DOING, (_match, before: string, did: string) => `${before}${self.name} ${did.toLowerCase()}`), self);
    return told === named && !/^(?:he|she|they)(?:['’]|s?\b)/i.test(told) ? told : told.replace(SOMEONE_ELSE, `$& (not ${self.name})`);
  };
}

/**
 * The case's events in order, each with its exhibit, then the exhibits no event names: titles only, never
 * what's in a file.
 */
export function factsOnFile(facts: CaseFacts): Fact[] {
  const { events, exhibits } = facts;
  const theirs = inOneVoice(facts);
  const exhibit = (n: number) => `Exhibit ${n}: ${theirs(exhibits.find((e) => e.number === n)?.title ?? "")}`.replace(/: $/, "");
  return [
    ...[...events]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((e) => ({ date: e.date, text: `${theirs(e.what)}${e.exhibitNumber ? ` (${exhibit(e.exhibitNumber)})` : ""}` })),
    ...exhibits
      .filter((x) => !events.some((e) => e.exhibitNumber === x.number))
      .map((x) => ({ text: exhibit(x.number), ...(x.date ? { date: x.date } : {}) })),
  ];
}

const MONTH = `(${MONTHS.map((m) => `${m.slice(0, 3)}(?:${m.slice(3)}|t)?`).join("|")})`;
const MONTH_FIRST = new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?`, "gi");
const DAY_FIRST = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b(?:,?\\s+(\\d{4})\\b)?`, "gi");

/** The dates a text names, as "2026-11-03" or, without a year, "11-03", and the text without them. */
function takeDates(text: string): { dates: string[]; rest: string } {
  const dates: string[] = [];
  const take = (month: string, day: string, year?: string) => {
    const number = MONTHS.findIndex((m) => m.startsWith(month.slice(0, 3).toLowerCase())) + 1;
    dates.push([...(year ? [year] : []), String(number).padStart(2, "0"), day.padStart(2, "0")].join("-"));
    return " ";
  };
  const rest = text
    .replace(MONTH_FIRST, (_match, month, day, year) => take(month, day, year))
    .replace(DAY_FIRST, (_match, day, month, year) => take(month, day, year));
  return { dates, rest };
}
const sameDate = (a: string, b: string) => a.endsWith(b) || b.endsWith(a);

// Words that say nothing about the case: grammar, who's in the room, "our records show", "the problem", and "a
// price of" before an amount, which has to be on file itself. Words for time, order, reasons, plans, doubt and denial
// aren't here, because those do say something, and neither are "sent" and "received": a letter written on a
// day isn't one received that day.
const NEUTRAL = new Set(
  (
    "a an the this that these those it its i me my mine we us our ours you your yours they them their who which what when where " +
    "and or but as of in on at by for from to with about into onto be do have " +
    "tenant landlord plaintiff defendant representative side board court honour judge adjudicator " +
    "exhibit record show say state list date case tell write according cost price amount problem"
  )
    .split(" ")
    .map(stem),
);

const TELLS = new Set("tell text email call phone write letter message voicemail report notify inform complain complaint contact speak ask request".split(" ").map(stem));
const OTHER_SIDE: Record<CaseType, RegExp> = {
  LTB_T6: /\b(?:landlord|property manage\w+|superintendent|super|manager|owner|management)\b/i,
  SMALL_CLAIMS: /\bdefendant\b/i,
};

// "You told us", "you showed me the burn", "you were told": that someone was told is a fact of its own, and
// the day of a photo isn't the day anyone saw it. So it takes an event that tells or shows something, or a
// message as its exhibit. An incident report isn't one.
const TOLD = /(?<!\brecords )\b(?:tell|told|say|said|show(?:ed|n)?|write|wrote|written)\b[^,;.]*?\b(?:us|me)\b|\b(?:was|were) (?:\w+ )?told\b/i;
// "I was told that the cat got out" can turn round who said it, and the model check doesn't hear that either.
// "You told me" and "I told you" say it plainly. "We were first told" is fine once they've said it before.
const WE_WERE_TOLD = /\b(?:I|we) (?:was|were) (?:\w+ )?told\b/i;
const WERE_TOLD = /\b(?:was|were) (?:\w+ )?told\b/i;
const eventAndExhibit = ({ text }: Fact): string[] => text.split(" (Exhibit ");
const tellsSomeone = (fact: Fact): boolean => {
  const [event, exhibit = ""] = eventAndExhibit(fact);
  return (
    wordsOf(event).some((w) => TELLS.has(stem(w)) || ["say", "reply"].includes(stem(w))) ||
    /\b(?:text|email|letter|message|voicemail)/i.test(exhibit) ||
    Object.values(OTHER_SIDE).some((other) => other.test(/\bshow(?:s|ed|n)?\b[^,;.]*/i.exec(event)?.[0] ?? ""))
  );
};

/** Words that say someone was told, when these facts don't. */
function toldAdded(sentence: string, about: Fact[]): string | undefined {
  const weWere = WE_WERE_TOLD.exec(sentence)?.[0];
  if (weWere && !about.some((f) => WERE_TOLD.test(f.text))) return weWere;
  return about.some(tellsSomeone) ? undefined : TOLD.exec(sentence)?.[0];
}

// Phrases that say no more than another word of the sentence does. "The same day" is the date. "Sent us an
// email" is "emailed us", but "sent the tickets" says something, and so does "sent a letter", which may only
// have been written. "Came back on" is "back on", and "said it would take two weeks" is "said two weeks".
// "Posted a notice" isn't here: a notice seen on a day may have been up for a while.
const SAYS_NO_MORE = new RegExp(
  [
    /\bexhibits?\s+(?:\d+|\p{L}+)/u,
    /\b(?:the same|same|that) day\b/,
    /\bsen[dt]\b(?= (?:(?:us|me|you) )?(?:(?:an?|the|another|that|your|my|our) )?(?:e-?mail|text|message|e-?transfer|fax)\b)/,
    /\bcame\b(?= back\b)/,
    /(?:\bwould|['’]d) (?:be|take)\b/,
  ]
    .map((phrase) => phrase.source)
    .join("|"),
  "giu",
);

// "He's not paying" and "he's going to look at it" are what he would do.
const PLANS = /\b(?:he|she|they|tenant|landlord|plaintiff|defendant) (?:is |are )?(?:not \w+ing|going to)\b/;

// Money handed over was paid: "gave him 4000 deposit", "e-transferred the plaintiff $300".
const PAID = /\b(?:gave|given|e-?transf\w*(?: of)?)(?: (?:him|her|them|the \w+))?(?: (?:an?|the))?(?: (?:cash|deposit|down payment)(?: of)?)? \$?\d/i;

// "The heat works again", "power back on" and "hot water was restored" are the same news.
const WORKS_AGAIN = /\b(?:works?|worked|working|on) again\b|\bback on\b|\brestored\b/i;

/** What an answer rests on: the facts it points at, by number, and what's on file for the dates it names. */
export function factsBehind(answer: string, file: Fact[], pointedAt: number[]): Fact[] {
  const { dates } = takeDates(answer);
  return file.filter((f, i) => pointedAt.includes(i + 1) || dates.some((d) => f.date && sameDate(f.date, d)));
}

/** An answer's sentences. One that ends inside quotation marks ends there: '"Don't bother coming." I'd have to check.' */
export const answerSentences = (text: string): string[] => sentences(text).flatMap((s) => s.split(/(?<=[.!?]["”])\s+(?=\p{Lu})/u));

/**
 * What a sentence says that these facts don't: its words, dates, amounts and exhibit numbers that aren't
 * theirs. Nothing, when it says only what they say. When it names a date, its words have to come from
 * what's on file for that date. The case's title can name what a short note leaves out: "said he'd order a
 * part" is about the lock.
 */
export function addedTo(sentence: string, known: Fact[], title = ""): string[] {
  const { dates, rest } = takeDates(sentence);
  const facts = known.map((f) => ({ ...f, text: unmarked(f.text), dates: [...(f.date ? [f.date] : []), ...takeDates(f.text).dates] }));
  const on = (date: string) => facts.filter((f) => f.dates.some((d) => sameDate(d, date)));
  const about = dates.length ? facts.filter((f) => !f.date || dates.some((d) => on(d).includes(f))) : facts;
  const exhibits = new Set(about.flatMap((f) => exhibitNumbers(f.text)));
  const theirs = [title, ...about.map((f) => f.text)].flatMap(wordsOf);
  const words = new Set(
    [
      ...theirs,
      // "paid 1500" leaves out the dollar sign
      ...theirs.filter((w) => /^\d{3,}(?:\.\d+)?$/.test(w)).map((w) => `$${w}`),
      // what one side bought, the other sold
      ...(theirs.some((w) => stem(w) === "buy") ? ["sell", "pay"] : []),
      ...(about.some((f) => PAID.test(f.text)) ? ["pay"] : []),
      ...(about.some((f) => PLANS.test(wordsOf(f.text).join(" "))) ? ["will"] : []),
      ...(about.some((f) => WORKS_AGAIN.test(f.text)) ? ["work", "again", "come", "back", "restore"] : []),
      // "in October 2026"
      ...about.flatMap((f) => f.dates.flatMap((d) => [d.slice(0, 4), MONTHS[Number(d.split("-").at(-2)) - 1]])),
    ].map(stem),
  );
  const told = toldAdded(sentence, about);
  return [
    ...dates.filter((d) => !on(d).length),
    ...(told ? [told] : []),
    ...exhibitNumbers(sentence).filter((n) => !exhibits.has(n)).map((n) => `Exhibit ${n}`),
    ...wordsOf(rest.replace(SAYS_NO_MORE, " ")).filter((w) => !NEUTRAL.has(stem(w)) && !words.has(stem(w))),
  ];
}

/** The day the other side was first told, and the day the problem was fixed, when an event says so. */
export type DatesOnFile = { told?: string; fixed?: string };

const FIXED = /\b(?:fixed|repaired|restored|work(?:s|ing)? again)\b/;
const NOT_FIXED = /\b(?:not|never|no|still|until|if|will|would|should|be|asks?|offers?|promises?)\b/;

/** Whether an event is about telling, by someone other than the other side: "The landlord emails the tenant" isn't. */
function tellsOtherSide(what: string, other: RegExp): boolean {
  const text = what.replace(/\be-mail/gi, "email");
  const at = [...text.matchAll(/\p{L}+/gu)].find(([word]) => TELLS.has(stem(word.toLowerCase())))?.index;
  return at !== undefined && !other.test(text.slice(0, at));
}
const saysFixed = (what: string): boolean => {
  const said = wordsOf(what).join(" ");
  return FIXED.test(said) && !NOT_FIXED.test(said);
};
/** Whether any event says the problem was fixed. */
export const canSayFixed = ({ events }: CaseFacts): boolean => events.some((e) => saysFixed(e.what));

/**
 * The two dates. When the model has picked the events, code has to agree: each event says so in its own
 * words, no earlier one clearly tells the other side, and the last fix is the one that counts. Without the
 * model, only an event that spells it out counts, and a fix has to be the last thing that happened. No date
 * means the bank's line without one.
 */
export function datesOnFile(facts: CaseFacts, picked?: { told: number; fixed: number }): DatesOnFile {
  const other = OTHER_SIDE[facts.caseType] ?? OTHER_SIDE.LTB_T6;
  const theirs = inOneVoice(facts);
  const inOrder = [...facts.events].sort((a, b) => a.date.localeCompare(b.date)).map((e) => ({ date: e.date, what: unmarked(theirs(e.what)) }));
  const clearly = inOrder.find(
    ({ what }) => /^the (?:tenant|plaintiff)\b/i.test(what) && tellsOtherSide(what, other) && other.test(what) && /\b(?:that|about)\b/i.test(what),
  );
  const last = inOrder.at(-1);
  const told = picked ? inOrder[picked.told - 1] : clearly;
  const fixed = picked ? inOrder[picked.fixed - 1] : last;
  const lastFix = inOrder.findLast((e) => saysFixed(e.what));
  return {
    ...(told && tellsOtherSide(told.what, other) && (!clearly || told.date <= clearly.date) ? { told: told.date } : {}),
    ...(fixed && saysFixed(fixed.what) ? { fixed: lastFix!.date } : {}),
  };
}
