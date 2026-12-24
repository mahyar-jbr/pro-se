/** What Chrome's speech service really answered, its likeliest guess first. */
import { withExhibitNumbers } from "./exhibitNumbers";

it.each(["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"].map((word, i) => [word, i + 1]))(
  "writes exhibit %s as a number, also in a browser with only one guess",
  (word, number) => {
    expect(withExhibitNumbers([`that's exhibit ${word}`])).toBe(`that's Exhibit ${number}`);
    expect(withExhibitNumbers([`it's exhibit number ${word}, my email`])).toBe(`it's Exhibit ${number}, my email`);
  },
);

it.each([
  ["that's exhibit too", "that's Exhibit 2"],
  ["exhibit free is dated the 10th of November", "Exhibit 3 is dated the 10th of November"],
  ["that's exhibit tree", "that's Exhibit 3"],
  ["it's in exhibit ate", "it's in Exhibit 8"],
])("takes a word that's never anything but a number there: %s", (heard, written) => expect(withExhibitNumbers([heard])).toBe(written));

it.each([
  ["that's exhibit to they said that Pest Control was booked", "that's Exhibit 2 they said that Pest Control was booked"],
  ["our messages are exhibit to I started the work", "our messages are Exhibit 2 I started the work"],
  ["that's exhibited to nobody came that week", "that's Exhibit 2 nobody came that week"],
  ["Exhibit To they said no", "Exhibit 2 they said no"],
  ["it's exhibit number to it's dated November 10th", "it's Exhibit 2 it's dated November 10th"],
  ["that's exhibit for on November 24th the city sent a notice", "that's Exhibit 4 on November 24th the city sent a notice"],
])("takes to and for as numbers where they can't be words: %s", (heard, written) => expect(withExhibitNumbers([heard])).toBe(written));

it("takes such a word in a long answer too, where the other guesses only have another number", () => {
  expect(withExhibitNumbers(["that's exhibit too so I emailed them that's exhibit for", "that's exhibit too so I emailed them that's exhibit 4"])).toBe("that's Exhibit 2 so I emailed them that's Exhibit 4");
});

it.each([
  ["a small word", ["that's exhibit for", "that's exhibit 4", "that's exhibit four"], "that's Exhibit 4"],
  ["exit for exhibit", ["Exit 3 is dated November 10th", "exhibit 3 is dated November 10th"], "Exhibit 3 is dated November 10th"],
  ["another ending", ["that's exhibited too", "that's exhibited to", "that's Exhibit 2"], "that's Exhibit 2"],
  ["two words in one", ["exhibitors dated the 10th of November", "exhibit 8 is dated the 10th of November"], "Exhibit 8 is dated the 10th of November"],
])("takes the number from another guess: %s", (_, guesses, written) => expect(withExhibitNumbers(guesses)).toBe(written));

it("finds each number of a long answer where it was said, and leaves the other words as they were first heard", () => {
  const guesses = [
    "they replied on November 10th that's exhibit for so I emailed them that's exhibit for",
    "they reply on November 10th that's exhibit 4 so I emailed them that's exhibit for",
    "they replied on November 10th that's exhibit for so I email them that's exhibit 6",
  ];
  expect(withExhibitNumbers(guesses.slice(0, 1))).toBe(guesses[0]);
  expect(withExhibitNumbers([guesses[0]!, guesses[2]!])).toBe("they replied on November 10th that's exhibit for so I email them that's Exhibit 6");
  expect(withExhibitNumbers(guesses)).toBe("they reply on November 10th that's Exhibit 4 so I emailed them that's Exhibit 6");
});

it("goes only by guesses that heard as many exhibits, so no number lands on the wrong one", () => {
  expect(withExhibitNumbers(["the exhibit for my rent is exhibit 1", "exhibit 6"])).toBe("the exhibit for my rent is Exhibit 1");
  expect(withExhibitNumbers(["exhibit too", "the exhibit for my rent is exhibit 4"])).toBe("the exhibit for my rent is Exhibit 4");
});

it.each([
  [["this is the exhibit for my rent", "this is the exhibit for my wrent", "this is an exhibit for my rent"]],
  [["I have an exhibit to show you", "I have an exhibit too show you"]],
  [["I gave the exhibit to the landlord and one exhibit to my neighbour"]],
  [["that's the exhibit for the heat and an exhibit for it"]],
  [["I left through exit three of the building", "I left for exit 3 of the building"]],
  [["all my exhibits for this case are texts"]],
  [["it stopped on November 3rd 2026"]],
  [["exhibit constructor"]],
  [[]],
])("changes nothing where no guess has an exhibit's number: %j", (guesses) => expect(withExhibitNumbers(guesses)).toBe(guesses[0] ?? ""));
