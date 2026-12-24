/**
 * Exhibit numbers, said out loud. Speech to text often writes one as a word, or as a word that sounds
 * like it: "exhibit one", "exhibit too", "exhibit for". The score and the adjudicator go by the number,
 * so it's written as a number when any of the recognizer's guesses has one there. Where "for" is only a
 * word ("the exhibit for my rent"), none of them does, and nothing changes.
 */
const NUMBERS = new Map(Object.entries({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }));
/** These only sound like one, but are hardly ever anything else after "exhibit". They count in the likeliest guess alone. */
const SOUNDS = new Map(Object.entries({ too: 2, free: 3, tree: 3, ate: 8 }));

/** "to" and "for" are numbers before a word that can't come after them: "exhibit to they said", "exhibit for on November 24". */
const TO_OR_FOR = /\bexhibit\w*(?: number)? (to|for)(?= (?:(?:I|we|he|she|they|it|that|there)'\w+|I|we|he|she|they|nobody|on|in|at)\b)/gi;
const asNumbers = (guess: string) => guess.replace(TO_OR_FOR, (_, word: string) => `exhibit ${word.toLowerCase() === "to" ? 2 : 4}`);

/** Each place where "exhibit" was heard, with the word after it. */
const PLACES = /\bexhibit\w*(?:\s+number)?(?:\s+[\w']+)?/gi;
const placesIn = (guess = ""): string[] => guess.match(PLACES) ?? [];

/** The number that a place gives: "exhibit 2", "exhibit number two". */
function numberIn(place = "", words = NUMBERS): number | undefined {
  const word = /^exhibit\s+(?:number\s+)?(\w+)$/i.exec(place)?.[1]?.toLowerCase() ?? "";
  return /^\d{1,2}$/.test(word) ? Number(word) : words.get(word);
}
const numbered = (guess: string) => placesIn(guess).filter((place) => numberIn(place)).length;

/**
 * What was said, from the recognizer's guesses, the likeliest first: the first of those that name the most
 * exhibits by number, with the numbers that the others have in the same places.
 */
export function withExhibitNumbers(heard: string[]): string {
  const guesses = heard.map(asNumbers);
  const said = guesses.reduce((best, guess) => (numbered(guess) > numbered(best) ? guess : best), guesses[0] ?? "");
  const count = placesIn(said).length;
  const inLine = guesses.map(placesIn).filter((places) => places.length === count);
  const likeliest = placesIn(guesses[0]);
  let at = 0;
  return said.replace(PLACES, (place) => {
    const here = [place, ...inLine.map((places) => places[at])];
    const number = here.map((p) => numberIn(p)).find(Boolean) ?? (likeliest.length === count ? numberIn(likeliest[at], SOUNDS) : undefined);
    at++;
    return number ? `Exhibit ${number}` : place;
  });
}
