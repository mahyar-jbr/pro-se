// What counts as a date in someone's own words. The score counts these (ai/src/text.ts), and the web app
// can mark the same ones in the record, so the card never counts a date that the record doesn't show.

export const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
// Speech-to-text can write the day as a word: "november third", "the third of november".
const DAY_WORD =
  "(?:(?:(?:twenty|thirty)[- ])?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth)";
const YEAR = "(?:,?\\s+\\d{4})?";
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
  `\\b${MONTH}\\.?\\s+\\d{4}\\b`,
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

/** Where a text gives a real date, in order: "November 3", "3 November 2026", "november third", "2026-11-03". */
export function dateSpans(text: string): { start: number; end: number }[] {
  const words = text.replace(NUMBERED, (it) => "#".repeat(it.length));
  return Array.from(words.matchAll(new RegExp(DATE, "gi")), (m) => ({ start: m.index, end: m.index + m[0].length })).filter(
    ({ start, end }) => !(MAY.test(words.slice(start, end)) && (WHO_MAY.test(words.slice(0, start)) || MAY_DO.test(words.slice(end)))),
  );
}
