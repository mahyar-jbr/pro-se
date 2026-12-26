// What counts as a date in someone's own words. The score counts these (ai/src/text.ts), and the web app
// can mark the same ones in the record, so the card never counts a date that the record doesn't show.

export const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
// Speech-to-text can write the day as a word: "november third", "the third of november". Firefox writes every number
// that way (SB-185), and spells two of them its own way: "november twelve", "may eightth", "june first twenty twenty six".
const ONES = "(?:one|two|three|four|five|six|seven|eight|nine)";
const TEENS = "(?:ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)";
const DAY_WORD =
  "(?:(?:(?:twenty|thirty)[- ])?(?:first|second|third|fourth|fifth|sixth|seventh|eightt?h|ninth)|tenth|eleventh|twel(?:f|ve)th|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth)";
const DAY_COUNT = `(?:twenty(?:[- ]${ONES})?|thirty(?:[- ]one)?|${TEENS}|${ONES})`;
/** "twenty twenty six", "two thousand and twenty six". */
export const YEAR_WORDS = `(?:(?:twenty|two\\s+thousand(?:\\s+and)?)\\s+(?:(?:twenty|thirty)(?:[- ]${ONES})?|${TEENS}))`;
const A_YEAR = `,?\\s+(?:\\d{4}|${YEAR_WORDS})`;
const YEAR = `(?:${A_YEAR})?`;
// "11/3" and "3/11", since people write both.
const DAY = "(?:0?[1-9]|[12]\\d|3[01])";
const MONTH_NUMBER = "(?:0?[1-9]|1[0-2])";

/** One date, as the source of a pattern to use inside another one. Ignore the case. */
export const DATE = `(?:${[
  // "November 3", and "November the 3rd", as speech-to-text sometimes writes it. Not "in November the 2 heaters broke".
  `\\b${MONTH}\\.?\\s+(?:\\d{1,2}(?:st|nd|rd|th)?|the\\s+\\d{1,2}(?:st|nd|rd|th))${YEAR}\\b`,
  `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}${YEAR}\\b`,
  `\\b${MONTH}\\.?\\s+(?:the\\s+)?${DAY_WORD}${YEAR}\\b`,
  `\\b${DAY_WORD}\\s+of\\s+${MONTH}${YEAR}\\b`,
  // "november twelve twenty twenty six", "november twenty twenty six", "november twelve": the longest first.
  `\\b${MONTH}\\.?\\s+(?:${DAY_COUNT}${A_YEAR}|\\d{4}|${YEAR_WORDS}|${DAY_COUNT})\\b`,
  "\\b\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}\\b",
  // Not "24/7", "50/50", "1/2 of the rent" or "9/10 times".
  `\\b(?!24/7\\b(?!/))(?:${MONTH_NUMBER}/${DAY}|${DAY}/${MONTH_NUMBER})(?:/\\d{2,4})?\\b(?!\\s+(?:of|times|hours?|full)\\b)`,
].join("|")})`;

// A number that belongs to something else: "Exhibit 3 may be hard to read", "In Exhibit 1 December 3 is on the photo".
const NUMBERED = /\b(?:exhibits?|units?|apartments?|apt\.?|suite|room|page|number)\s+(?:number\s+)?\d{1,3}\b/gi;
// May isn't always a month: "you may first tell them", "Exhibits 3 and 4 may show it". In "I reported it may first", it is.
const MAY = /^(?:may\s+first|\d{1,2}\s+may)$/i;
const WHO_MAY = /\b(?:i|we|you|he|she|they)\s+$/i;
const MAY_DO = /^\s+(?:be|have|not|also|still|need|want|look|show|seem|say|tell|ask|help|make|get|see|come|go)\b/i;

// A day counted out, with no year after it: "november twelve". The same words can be a month and then a number of
// something, "in november two heaters broke", or no month at all, "you may one day" and "march two blocks". So it's a
// date after "on" or a weekday, or before a stop or a word that can't be what's counted.
const COUNTED = new RegExp(`^${MONTH}\\.?\\s+${DAY_COUNT}$`, "i");
const ON = /\b(?:on|dated|(?:mon|tues|wednes|thurs|fri|satur|sun)day),?\s+$/i;
const IN = /\bin\s+$/i;
const AFTER_A_DATE =
  /^\s*(?:$|[.,;:!?)"”–-]|(?:a|about|after|again|also|and|around|as|at|because|before|but|by|exhibit|for|from|he|her|his|i|if|in|is|it|just|my|no|nobody|not|on|or|our|she|since|so|still|that|the|their|then|there|they|this|through|till|to|until|was|we|when|where|which|while|who|with|you|your)\b)/i;
const MORE_OF_THEM = new RegExp(`^\\s+(?:and|by|or|to)\\s+(?:a|half|${DAY_COUNT})\\b`, "i");

/** Whether "november twelve" is a date here, going by the words before and after it. */
function isDay(date: string, before: string, after: string): boolean {
  if (/^may/i.test(date) && WHO_MAY.test(before)) return false;
  return ON.test(before) || (!IN.test(before) && AFTER_A_DATE.test(after) && !MORE_OF_THEM.test(after));
}

/** Where a text gives a real date, in order: "November 3", "3 November 2026", "november third", "november twelve", "2026-11-03". */
export function dateSpans(text: string): { start: number; end: number }[] {
  const words = text.replace(NUMBERED, (it) => "#".repeat(it.length));
  return Array.from(words.matchAll(new RegExp(DATE, "gi")), (m) => ({ start: m.index, end: m.index + m[0].length })).filter(({ start, end }) => {
    const [before, date, after] = [words.slice(0, start), words.slice(start, end), words.slice(end)];
    if (COUNTED.test(date)) return isDay(date, before, after);
    return !(MAY.test(date) && (WHO_MAY.test(before) || MAY_DO.test(after)));
  });
}
