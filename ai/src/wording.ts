// Compares the words of two texts when one is a person's quick note and the other a full sentence (SB-131).
// "didnt fix 2 taps, paid $1500" and "did not fix two taps, paid $1,500.00" have the same words.

// Verbs whose past isn't "-ed", so "you bought it" is the timeline's "The plaintiff buys it", and other words
// for the same thing. The first of each group stands for all of them.
const SAME =
  "pay paid|send sent|tell told|say said|buy bought|write wrote written|come came attend attended attending|go goes went gone|take took taken|give gave given|get got gotten|" +
  "make made|find found|leave left|hold held|keep kept|break broke broken|steal stole stolen|begin began begun|see saw seen|speak spoke spoken|" +
  "meet met|lend lent|sell sold|bring brought|lose lost|build built|fall fell fallen|run ran|drive drove driven|sit sat|feel felt|ring rang rung|" +
  "show shown|forget forgot forgotten|choose chose chosen|tear tore torn|throw threw thrown|freeze froze frozen|hide hid hidden|deal dealt|" +
  "spend spent|sleep slept|burn burnt|hear heard|know knew known|think thought|mean meant|catch caught|stand stood|understand understood|" +
  "hang hung|stick stuck|blow blew blown|grow grew grown|wear wore worn|shake shook shaken|bite bit bitten|light lit|wake woke woken|" +
  "rise rose risen|lead led|become became|bend bent|win won|fight fought|spill spilt|spoil spoilt|dig dug|feed fed|eat ate eaten|" +
  "agree agreed|disagree disagreed|die died dying|lie lied lying|tie tied tying|owe owed owing|sue sued suing|use used using|" +
  "be am is are was were been|do does did done|have has had|will would|can could|not no|he him his|she her hers|" +
  "reply replies replied replying answer answers answered answering respond responds responded responding|" +
  "ad advert advertisement advertise|photo photograph photographed photographing picture pic|super superintendent|fridge refrigerator|tv television|" +
  "man guy|people ppl|apartment apt unit|building bldg|basement bsmt|room rm|bedroom bdrm|bathroom bthrm|appointment appt|manager mgr|management mgmt|" +
  "maintenance maint|technician tech|message msg|because cuz bc|minute min|hour hr|week wk|weekend wknd|month mth|year yr|tomorrow tmrw|" +
  "monday mon|tuesday tue tues|wednesday wed|thursday thu thur thurs|friday fri|sunday sun";
const BASE = new Map(SAME.split("|").flatMap((forms) => forms.split(" ").map((form, _i, [base]) => [form, base] as const)));

/** A word without its ending: "replaces", "replaced" and "replacing" all give "replac". */
export function stem(word: string): string {
  let w = BASE.get(word) ?? BASE.get(word.replace(/s$/, "")) ?? word;
  if (/\d/.test(w)) return w;
  if (/(?:ies|ied)$/.test(w) && w.length > 4) return `${w.slice(0, -3)}y`;
  if (/..(?:ing|ed)$/.test(w) && w.length > 4) w = w.replace(/(?:ing|ed)$/, "");
  else if (/(?:ss|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (/[^s]s$/.test(w) && w.length > 3) w = w.slice(0, -1);
  // "stopped" is "stop", "cancelled" is "cancel", and "call" gives what "called" does
  return w.length > 3 ? w.replace(/([^aeiou])\1$/, "$1").replace(/e$/, "") : w;
}

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const NUMBER = new RegExp(`\\b(?:(${TENS.join("|")})(?:[- ](${ONES.slice(1, 10).join("|")}))?|(${ONES.join("|")}))\\b`, "g");
const inDigits = (_match: string, ten?: string, one?: string, small?: string): string =>
  String(small ? ONES.indexOf(small) : (TENS.indexOf(ten ?? "") + 2) * 10 + (one ? ONES.indexOf(one) : 0));

// The many ways to write one thing, and the one way it's compared in.
const ONE_WAY: [RegExp, string][] = [
  [/[’‘]/g, "'"],
  // "didnt", "cant", "ill call", "hes waiting", "theyd", then "did not", "can not", "I will"
  [/\b((?:did|does|do|is|are|was|were|has|have|had|could|would|should|ca|wo)n)t\b/g, "$1't"],
  [/\b(i|they|you|it|he(?=d))(d|ll)\b/g, "$1'$2"],
  [/\b(he|she)s\b/g, "$1's"],
  [/\bwon't\b/g, "will not"],
  [/\bcan(?:'t|not)\b/g, "can not"],
  [/n't\b/g, " not"],
  [/'ll\b/g, " will"],
  // "he'd order a part" is a plan, like "he would order a part"
  [/'d\b/g, " would"],
  // the "there" in "there was no heat" isn't a place
  [/\bthere(?=(?:'s| (?:is|are|was|were|has|have|had))\b)/g, " "],
  [/'(?:s|m|re|ve)?\b/g, " "],
  [/\be-(?=mail|transfer)/g, "e"],
  // "$1,500.00", "$ 1500" and "1500 dollars", "3 percent", "14 degrees", "7:00 a.m."
  [/(\d),(?=\d{3}\b)/g, "$1"],
  [/(\d)[.:]00\b/g, "$1"],
  [/\$\s+(?=\d)/g, "$"],
  [/(?<![\d.$])(\d+(?:\.\d+)?)\s*(?:dollars?|bucks)\b/g, "$$$1"],
  [/(\d)\s*per\s?cent\b/g, "$1%"],
  [/(\d)\s*(?:°\s*c\b|degrees?\b(?:\s+c(?:elsius)?\b)?|c\b)/g, "$1°"],
  [/(\d)\s*a\.?m\b\.?/g, "$1 morning"],
  [/(\d)\s*p\.?m\b\.?/g, "$1 pm"],
  // "look at it sat", but not "sat on the stairs"
  [/\bsat(?=$|[.,;!?)]| (?:at|morning|afternoon|evening|night)\b)/g, "saturday"],
  [/\bw\/o\b/g, "without"],
  [/\ba\/c\b|\bair[- ]?condition(?:er|ing)s?\b/g, "ac"],
  // the Canadian and the American spelling
  [/(\p{L}{2})our(?=\p{L}|\b)/gu, "$1or"],
  [/\b(cent|met|lit|theat)re/g, "$1er"],
  [/\bmou?ld/g, "mould"],
  [/\bcheque/g, "check"],
  [/\bgr[ae]y/g, "grey"],
];

/** A text's words, numbers and amounts, written one way. Sold "as is" is a claim, so it stays whole. */
export const wordsOf = (text: string): string[] =>
  ONE_WAY.reduce((t, [many, one]) => t.replace(many, one), text.toLowerCase())
    .replace(NUMBER, inDigits)
    .match(/\bas is\b|\$?\d+(?:[.,:]\d+)*[%°]?|\p{L}+/gu) ?? [];
