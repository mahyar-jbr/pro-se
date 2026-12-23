// The exhibits someone names by number, as said or typed: "Exhibit 1", "exhibit number two", "Exhibits 3 and 4".
// The score counts these (ai/src/text.ts), and the web app can mark the same ones in the record, so the card
// never counts one that the record doesn't show.

// Speech-to-text often writes a small number as a word: "exhibit two", "exhibit number two".
const NUMBER_WORDS = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
const NUMBER = `(?:\\d+|(?:${NUMBER_WORDS.join("|")})\\b)`;
const EXHIBIT_NUMBER = `\\bexhibit\\s*(?:#|no\\.?\\s|number\\s)?\\s*(${NUMBER})|\\bexhibits\\s+(${NUMBER}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+)${NUMBER})*)`;

/**
 * Each exhibit a text names, in order: its number, and where its own words start and end. "Exhibits 3 and 4"
 * gives two, "Exhibits 3" and "4".
 */
export function exhibitSpans(text: string): { start: number; end: number; number: number }[] {
  return Array.from(text.matchAll(new RegExp(EXHIBIT_NUMBER, "gi"))).flatMap((match) => {
    const numbers = match[1] ?? match[2] ?? "";
    const from = match.index + match[0].length - numbers.length;
    return Array.from(numbers.matchAll(new RegExp(NUMBER, "gi")), (it, i) => ({
      start: i ? from + it.index : match.index,
      end: from + it.index + it[0].length,
      number: Number(it[0]) || NUMBER_WORDS.indexOf(it[0].toLowerCase()) + 1,
    }));
  });
}
