// What counts as a date in someone's own words. The score counts these (ai/src/text.ts), and the web app
// can mark the same ones in the record, so the card never counts a date that the record doesn't show.

export const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
// Speech-to-text can write the day as a word: "november third", "the third of november".
const DAY_WORD =
  "(?:(?:(?:twenty|thirty)[- ])?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth)";
const YEAR = "(?:,?\\s+\\d{4})?";

/** One date, as the source of a pattern to use inside another one. Ignore the case. */
export const DATE = `(?:${[
  `\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?${YEAR}\\b`,
  `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}${YEAR}\\b`,
  `\\b${MONTH}\\.?\\s+(?:the\\s+)?${DAY_WORD}${YEAR}\\b`,
  `\\b${DAY_WORD}\\s+of\\s+${MONTH}${YEAR}\\b`,
  `\\b${MONTH}\\.?\\s+\\d{4}\\b`,
  "\\b\\d{4}-\\d{2}-\\d{2}\\b",
  "\\b\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?\\b",
].join("|")})`;

// "You may first tell them": may isn't a month there. In "I reported it may first", it is.
const MAY_FIRST = /^may\s+first$/i;
const WHO_MAY = /\b(?:i|we|you|he|she|they)\s+$/i;

/** Where a text gives a real date, in order: "November 3", "3 November 2026", "november third", "2026-11-03". */
export function dateSpans(text: string): { start: number; end: number }[] {
  return Array.from(text.matchAll(new RegExp(DATE, "gi")))
    .filter((m) => !(MAY_FIRST.test(m[0]) && WHO_MAY.test(text.slice(0, m.index))))
    .map((m) => ({ start: m.index, end: m.index + m[0].length }));
}
