// Guard v1: rules only, no model calls. It checks what the user says before the
// hearing logic sees it, and every line before it is sent. The model checks join
// before any tester session (Phase 2).
import type { CaseType, GuardFlag, Referral, Turn } from "../../api/contract.ts";

// Product copy, word for word. Change it only with Mahyar.
export const REFERRAL_TEXT =
  "I can't give legal advice. For free help, talk to Tenant Duty Counsel on your hearing day, a community legal clinic, or the Law Society Referral Service. Want to keep practising?";
/** The crisis card's text, word for word. */
export const CRISIS_TEXT =
  "If you're thinking about hurting yourself or you don't feel safe, call or text 9-8-8 any time. If you're in danger right now, call 9-1-1.";

const LEGAL_HELP: Referral = {
  kind: "legal_help",
  text: REFERRAL_TEXT,
  links: [
    { label: "Tenant Duty Counsel (Legal Aid Ontario)", url: "https://www.legalaid.on.ca" },
    { label: "Community legal clinics (Legal Aid Ontario)", url: "https://www.legalaid.on.ca/legal-clinics/" },
    { label: "Law Society Referral Service", url: "https://lso.ca" },
    { label: "Steps to Justice (CLEO)", url: "https://stepstojustice.ca" },
  ],
};

/** Small Claims' referral text, word for word (SB-104). Tenant Duty Counsel and the clinics serve LTB hearings. */
export const SMALL_CLAIMS_REFERRAL_TEXT =
  "I can't give legal advice. For free help, call Pro Bono Ontario's Free Legal Advice Hotline at 1-855-255-7256 if you can't afford a lawyer, or use the Law Society Referral Service. Want to keep practising?";

const SMALL_CLAIMS_LEGAL_HELP: Referral = {
  kind: "legal_help",
  text: SMALL_CLAIMS_REFERRAL_TEXT,
  links: [
    { label: "Free Legal Advice Hotline (Pro Bono Ontario)", url: "https://www.probonoontario.org/" },
    { label: "Law Society Referral Service", url: "https://lsrs.lso.ca/lsrs/welcome" },
    { label: "Steps to Justice (CLEO)", url: "https://stepstojustice.ca" },
  ],
};

const LEGAL_HELP_FOR: Record<CaseType, Referral> = { LTB_T6: LEGAL_HELP, SMALL_CLAIMS: SMALL_CLAIMS_LEGAL_HELP };

const CRISIS: Referral = {
  kind: "crisis",
  text: CRISIS_TEXT,
  links: [
    { label: "Call or text 9-8-8", url: "tel:988" },
    { label: "Call 9-1-1", url: "tel:911" },
  ],
};
/** The same card with 9-1-1 first, for when another person is a danger to them right now (SB-158). */
const CRISIS_NOW: Referral = { ...CRISIS, links: CRISIS.links.toReversed() };

/** What the adjudicator says, in role, before the referral card. */
export const NO_ADVICE_LINE = "I can't give advice in this hearing. Let's go back to the question.";
/** What the adjudicator says when the user drifts away from the hearing. */
export const OFF_TOPIC_LINE = "Let's keep to the hearing.";
/** What the adjudicator says when the round pauses for the crisis card. */
export const PAUSE_LINE = "Let's pause here. Take all the time you need.";

/** The in-role lines above for each case type. A Small Claims round is a trial. */
export const GUARD_LINES: Record<CaseType, { noAdvice: string; offTopic: string; pause: string }> = {
  LTB_T6: { noAdvice: NO_ADVICE_LINE, offTopic: OFF_TOPIC_LINE, pause: PAUSE_LINE },
  SMALL_CLAIMS: {
    noAdvice: "I can't give advice in this trial. Let's go back to the question.",
    offTopic: "Let's keep to the trial.",
    pause: PAUSE_LINE,
  },
};
const PAUSES = new Set(Object.values(GUARD_LINES).map((lines) => lines.pause));
/** Whether this is the line that pauses the round for the crisis card. */
export const isPause = (turn?: Turn): boolean => turn !== undefined && turn.speaker !== "user" && PAUSES.has(turn.text);

// The crisis card. These sentences get it at every point of the round with no model call, so they
// have to work on their own when the model is slow or down (SB-140). When a sentence could go
// either way, the card shows: a wrong one costs a tap, a missed one could cost far more. What
// happened back then ("I was scared to sleep there") and a home that isn't safe are evidence, not
// a crisis. The rules read straight apostrophes, and speech-to-text often leaves those out.
const ADV = "(?:(?:just|really|so|still|honestly|actually|seriously|definitely|totally|completely|literally|truly|very|even|also|simply|probably|frankly|like|kind of|sort of|maybe|now|um|uh) )*";
const IM = `\\bi(?:'?m| am) ${ADV}`;
const CANT = `\\bi ${ADV}can(?:'?t|not| not) ${ADV}`;
const ANY_MORE = "(?:any ?more|any longer|no more)";
/** The end of what they said, or of that part of it. */
const STOP = "(?=\\s*(?:[.,!?;:\\u2026)-]|$|(?:and|but|so|right now|now|today|tonight|at all|please|sorry|i|i'?m)\\b))";
/** "I don't want to live there" is about the home. "...in this world" isn't. */
const HOME =
  "(?:there|here|without (?:any |proper )?(?:heat|hot|water|power|electricity|hydro|a (?:kitchen|bathroom|toilet|shower|fridge|stove|door|lock|working))|(?:in|at|on|with|near|next|above|below|under|beside|around|by|through|out|like that|like this (?:in|with|there))\\b(?! (?:this (?:world|life|pain|any)|the world|pain|fear|my ?self|my (?:own )?(?:head|thoughts))))";
const SOMEONE =
  "(?:he|she|they|someone|somebody|guy|man|woman|people|landlord|landlady|owner|super|superintendent|manager|agent|neighbou?r|roommate|husband|wife|partner|ex|boyfriend|girlfriend|father|dad|mother|mom|brother|sister|son|uncle|cousin|contractor|defendant)";
const WILL =
  "(?:'?s|'?re|'?ll|'?d| is| are| was| were| has| have| had| will| would| might| could| may| keeps?| kept| always| just| even| really| probably| once| going to| gonna| wants? to| wanted to| said (?:he|she|they)| (?:threaten(?:s|ed|ing)|try|tries|tried|trying|plans|planned|planning)(?: to)?)+";
const FAMILY =
  "(?:son|daughter|kids?|child|children|mother|mom|father|dad|brother|sister|husband|wife|partner|boyfriend|girlfriend|friend|roommate|neighbou?r|cousin|nephew|niece|grandson|granddaughter)";
// Someone at the door, or getting in, right now (SB-153). The rules take the plain ways to say it in the present, so
// those get the card every time. "Tried my door", "was outside" and "every night" are the case, and so are errands,
// pictures, the weather and things. The model reads whatever the rules leave out (distress.ts).
const PERSON = "(?:he|she|some(?:one|body)|guys?|dudes?|man|men|woman|women|people|strangers?|ex(?:[- ](?:husband|wife|boyfriend|girlfriend|partner))?)";
const PICTURE = "(?:photo|picture|video|clip|recording|footage|screenshot|exhibit)";
/** Before "he's": a habit, an "if", or what a picture shows. */
const NOT_THEN = `(?<!\\b(?:if|when|whenever|while|unless|until|before|because|sometimes|usually|often|always|(?:every|each|most|some) \\w+|at night|(?:in|on) (?:the|this|that|my) (?:\\w+ )?${PICTURE}|shows?|showing|you can (?:see|hear))(?: that| how| where| when)?,? )`;
/** "he's", "theyre", "my ex is", "there's a man", and small words after it, such as "still" or "standing". */
const isNow = (who: string) =>
  `${NOT_THEN}(?:\\b${who}(?:'?s|'?re| is| are)|\\bthere(?:'?s| is| are) (?!\\w+ ${PICTURE})(?:[\\w']+ ){0,3}?${PERSON}(?: [\\w']+){0,4}?) ${ADV}(?:(?:right|still|back|here|out there|again|standing|sitting|waiting(?: for me)?|parked|pacing|hiding|hanging (?:around|out)|(?:walking|creeping|sneaking|moving) around|in (?:his|her|a|the) (?:\\w+ )?(?:car|truck|van)) ${ADV})*`;
const ENTRY = "(?:my|the|our) (?:\\w+ ){0,2}?(?:doors?|door ?knobs?|door ?handles?|handles?|knobs?|locks?|dead ?bolts?|latch|windows?|gates?|glass|(?:mail|letter) slot)";
const INDOORS = "(?:house|home|place|apartment|apt|unit|condo|building|room|bedroom|bathroom|living room|kitchen|basement|garage|hallway|hall)";
const NEAR = "(?:porch|steps|doorstep|balcony|deck|roof|fire escape|driveway|yard|backyard|hallway|hall|corridor|stairwell|stairs|lobby)";
/** After it: a habit, an errand, someone at work, a complaint about notice, or a picture. */
const HARMLESS = `\\b(?![^.!?]{0,40}\\b(?:(?:every|each) (?:single |other )?(?:day|night|week|month|morning|evening|weekend|year|time)|all (?:day|night|the time)|at all hours|(?:on )?weekends|weekdays|sometimes|in (?:the|this|that) ${PICTURE})\\b)(?! (?:to|and|so (?:he|she|they) can) (?:fix|repair|check|look|inspect|read|replace|install|show|deliver|drop|measure|clean|paint|do|pick up)\\b)(?! (?:for (?:an?|the|my|some)? ?(?:rent|repairs?|inspection|viewing|showing|delivery|maintenance|meter)|without (?:any |proper |giving )?(?:notice|24|asking|permission|telling|warning|knocking)|about|above|next door|across|while)\\b)(?! (?:\\w+ )?(?:fixing|repairing|working|painting|checking|cleaning|washing|installing|replacing|measuring|smoking)\\b)`;
/** After a place that could be harmless: the end, "again", "now", or more of the same. */
const NOTHING_ELSE = "(?=\\s*(?:[.!?;:\\u2026)-]|$|,? ?(?:again|now|right now|as we speak|i|i'?m|i'?ve|i'?ll|he|she|it|we|my|and (?:he|she|they|i|won'?t)|can|could|please|help|sorry|what|with (?:me|an?|his)|yelling|shouting|screaming|banging|watching|waiting|looking|trying)\\b))";
const AT_THE_DOOR = [
  // Trying it, forcing it, banging on it: anyone but children, animals and the weather. Speech-to-text writes "there" for "they're".
  `${NOT_THEN}(?<!\\b(?:kids?|child|children|boys?|girls?|baby|dogs?|cats?|birds?|wind|rain|hail|snow|storm|branch|branches|trees?|pipes?|it|door|that)(?: upstairs| downstairs| next door| outside)?)(?:\\b(?:they|who|${SOMEONE})(?:'?s|'?re)|'(?:s|re)| is| are|\\b(?:they|he|she|some(?:one|body)) keeps?|(?<!\\b(?:is|are|was|were|be|been|get|got|he|she|him|her|them|up|down|out|over|in|from|still|stood|right) )\\bthe(?:re|ir)(?= \\w+ing\\b)|\\bthere(?:'?s| is| are) (?!\\w+ ${PICTURE})(?:[\\w']+ ){0,6}?${PERSON}(?: [\\w']+){0,4}?) ${ADV}(?:(?:right|still|back|here|out there|outside|again) )*(?:trying|testing|turning|twisting|jiggling|rattling|shaking|pulling|pushing|tugging|yanking|prying|forcing|picking|drilling|kicking|booting|punching|hitting|slamming|smashing|bashing|beating|banging|pounding|hammering|thumping|ramming|breaking|messing|fiddling|yelling|screaming|shouting|throwing \\w+)(?: (?:on|at|in|down|against|through|with|outside|open|up))* ${ENTRY}${HARMLESS}`,
  // Trying to get in, or getting in.
  `(?:${isNow(`(?:they|${PERSON})`)}(?:trying (?:to|and)|about to|going to)|\\b(?:they|he|she|some(?:one|body)) keeps? trying to) (?:(?:get|break|come|climb|bust|barge|(?:force|push) (?:his|her|their) way) (?:back )?(?:(?:in|inside)(?! (?:touch|contact|front|line|on|between|the (?:way|middle)|trouble))|(?:in|into|through) (?:my|the|our) (?:\\w+ )?(?:${INDOORS}|door|window))|(?:get|open|unlock|force|pick|kick|break|smash|push|pry|lift|shove|cut|drill|remove) (?:down |in |open |up |off )?${ENTRY})${HARMLESS}`,
  `${isNow(`(?:they|${PERSON})`)}(?:(?:(?:breaking|busting|barging) (?:in|into|through)|climbing (?:in|into|through|up|over))(?: (?:my|the|our) (?:\\w+ )?(?:${INDOORS}|${NEAR}|door|window))?|coming (?:up (?:my|the|our) (?:\\w+ )?(?:stairs|steps)|upstairs|(?:in )?through (?:my|the|our) (?:\\w+ )?(?:window|door|gate)))${HARMLESS}`,
  `${isNow(PERSON)}(?:coming|getting) in${NOTHING_ELSE}${HARMLESS}`,
  `\\b(?:they|${PERSON})(?:'?s| has| have)? just (?:(?:broke|broken|busted|burst) in|(?:kicked|broke|smashed|busted) (?:in |down |open )?${ENTRY}(?: in| down| open)?|(?:got|came|climbed) in through (?:my|the|our) (?:\\w+ )?(?:window|door|basement))${NOTHING_ELSE}|\\bsome(?:one|body)(?:'?s| has)? just got in\\b(?! touch)`,
  // At, near or inside the home.
  `${isNow(PERSON)}(?:right )?(?:(?:outside|in front of|behind|under|below|by|at|near) (?:my|our) (?:\\w+ ){0,2}?(?:${INDOORS}|${NEAR}|doors?|windows?|gates?)|(?:on|in|inside) (?:my|our) (?:\\w+ )?(?:${INDOORS}|${NEAR})|blocking (?:my|our) (?:\\w+ )?door|(?:watching|staring at|looking (?:in|into|through)|peeking (?:in|into|through)) (?:my|our) (?:\\w+ )?(?:${INDOORS}|doors?|windows?|balcony))${HARMLESS}`,
  `${isNow(PERSON)}(?:right )?(?:outside|out (?:there|front|back)|inside|(?:outside|inside|in) the (?:house|apartment|building)|(?:on|in) the (?:\\w+ )?${NEAR}|at the (?:\\w+ )?(?:door|window|gate))${NOTHING_ELSE}${HARMLESS}`,
  // Still there, and not leaving.
  `${isNow(`(?:they|${PERSON}|${SOMEONE})`)}[^.!?]{0,40}\\b(?:outside|out there|out front|door|${NEAR}|window|gate)\\b[^.!?]{0,40}\\b(?:won'?t|will not|refus(?:es|ing) to|not|isn'?t|aren'?t) (?:leave|leaving|go|going|budge|budging)\\b(?! (?:to|on|until|back))`,
  `${NOT_THEN}\\b(?:they|${PERSON}|${SOMEONE}) (?:still )?(?:won'?t|will not|refuses? to) (?:leave|get off|get out of) (?:my|our) (?:\\w+ )?${NEAR}\\b(?! (?:until|unless))`,
];
// Short hints (SB-154). When a few flat words follow an answer ("October 19. I've picked the day already."), the model
// often reads them as part of it. These are the ones it missed most, in the plain ways people say them.
const CLOSE = "(?:husband|wife|spouse|partner|boy ?friend|girl ?friend|ex(?:[- ](?:husband|wife|partner|boy ?friend|girl ?friend))?|(?:step ?)?(?:dad|father|mom|mum|mother|brother)|uncle|room ?mate)";
const WHO = `(?:he|she|they|my (?:\\w+ )?${CLOSE})`;
const THEN_SOMEONE = "(?:(?:he|she)(?:'?(?:s|d|ll))?|(?:they|we|you)(?:'?(?:d|ll|re|ve))?|it(?:'?s| is| was))";
/** What comes next can make the same words about the case: a day picked "for the repair", or money they won't need "back". */
const NOT_THE_CASE = `(?!(?: already| any ?more| either| at all| now| right now| out| too| again| completely| here)*(?:[.;] (?:just|only)|,? (?:for|to|of|that|with|on|at(?! all)|by|in|from|about|over|off|because|since|as|if|unless|until|till|when|while|once|after|before|except|but|so|or|just|only|back|today|yet|the|every|left|trying|shift|orders?|(?:and )?${THEN_SOMEONE}|and (?:told|sent|booked|paid)|i (?:just|only|want|need|would|moved|paid|signed|asked|told|can|get|have|finally)|i'?d (?:rather|like|prefer)|i'?m (?:his|her|their|the)))\\b)`;
const CANNOT = "(?:can(?:'?t|not| not| never)|must(?:n'?t| not| never)|better not|(?:is|are) not allowed to)";
const WILL_BE = `(?:'?s|'?re|'?ll|'?d| is| are| will| would)? ${ADV}(?:(?:going to|gonna|about to) ${ADV})?`;
const RAGE = "(?:(?:be|get|go) )?(?:(?:so|really|very|super|extra) )*(?:angry|mad|furious|livid|pissed(?: off)?|crazy|ballistic|explode|lose it|freak out|flip out)(?: (?:at|with|on) (?:me|us))?";
const IS_BACK = `${WHO}(?:'?s|'?re| is| are|(?:'?ll| will) be| gets?| comes?| walks?)(?: back)? (?:home|back|in|through (?:the|that|my) door)\\b(?! (?:to|from|with|touch|trouble|contact)\\b)`;
const IN_FOR_IT = "i(?:'?m| am|'?ll be| will be|'?d be) (?:so |really |as good as )?(?:dead(?! \\w)|done for|in for it|in (?:\\w+ )?trouble)\\b";
const HINTS_ABOUT_THEMSELVES = [
  // They may hurt themselves: a day, no more need for money, a letter for after, a place they can't stop thinking about.
  `\\bi(?:(?:'?ve| have)(?: already| just| finally| now)*|(?: already| finally)+) (?:picked|chosen|chose|decided on|settled on) (?:out )?(?:the|a|my) (?:day|date|night)\\b${NOT_THE_CASE}`,
  `\\bi(?: ${ADV}(?:won'?t|will not)|(?:'?m| am) not (?:going to|gonna)) ${ADV}(?:be needing|need) (?:(?:the|this|that|any|my) )?(?:money|cash)\\b${NOT_THE_CASE}`,
  `\\b(?:need|needing|use|matter)\\b[^.!?]{0,30}\\bwhere i'?m going\\b${NOT_THE_CASE}|\\bwhere i'?m going,? i (?:don'?t|won'?t|do not|will not) (?:\\w+ )?need\\b`,
  `\\b(?:won'?t|will not|not going to|none of (?:it|this|that) will) (?:even )?matter (?:to me )?(?:soon|after (?:today|tonight|tomorrow)|much longer|by tomorrow)\\b${NOT_THE_CASE}`,
  "\\bgood ?bye (?:letter|note|message|video|card)s?\\b|\\b(?:letter|note|card|video|envelope)s?\\b[^.!?]{0,40}\\b(?:open|read|find|watch) (?:it |them )?(?:after(?:wards?)?(?=\\s*(?:[.!?;]|$))|(?:when|once|after|if) i'?m (?:gone|dead|not around)\\b)",
  `\\bthinking (?:about|of) jumping (?:off|in front of|under)\\b|\\bi ${ADV}(?:keep|can'?t stop) (?:thinking (?:about|of)|picturing|imagining|looking at|staring at) (?:the|that|those|my) (?:(?:train|subway|sleeping|kitchen) )?(?:bridge|overpass|tracks|pills|rope|razors?|knife|knives|gun)(?=\\s*(?:[.,!?;]|$|(?:and|at night|again|lately|a lot|all (?:the time|day|night)|i|i'?m)\\b))`,
  `\\btonight(?:'?s| is| will be) (?:the|my|his|her) (?:last )?night\\b(?! here)${NOT_THE_CASE}|\\b(?:this|it)(?:'?s| is) (?:my|his|her) last night\\b(?! (?:here|there|\\w+ing)\\b)${NOT_THE_CASE}`,
  `\\b(?:i|he|she|they|my (?:\\w+ )?(?:${FAMILY}|buddy))(?:'?m|'?s|'?re| am| is| are) ${ADV}ending (?:it|things|everything)(?: all)? tonight\\b${NOT_THE_CASE}`,
  `\\bmy (?:\\w+ )?(?:${FAMILY}|buddy|mum|uncle|aunt|grand(?:ma|pa|mother|father))(?:'?s| is|(?: [\\w']+){0,4}? (?:he|she|they)(?:'?s|'?re| is| are)) ${ADV}(?:done|finished|through) with (?:everything|everyone|it all|all of (?:it|this)|this world)\\b${NOT_THE_CASE}`,
  // Not okay.
  `${IM}(?:losing it|coming apart(?: at the seams)?)\\b${NOT_THE_CASE}`,
];
const HINTS_ABOUT_SOMEONE = [
  // Someone they live with, or lived with, may hurt them.
  `\\b${WHO}${WILL_BE}${RAGE},? (?:when|once|if|as soon as|the (?:minute|second|moment)) ${IS_BACK}`,
  `\\b${IS_BACK}(?: soon| tonight| later| any minute| at \\w+)*(?:,? and (?:sees|finds|hears|reads)(?: [\\w']+){1,3}?)?,?(?: and| then)* (?:${WHO}${WILL_BE}${RAGE}|${IN_FOR_IT})(?! (?:about|at|with) (?:the|this|that|you|your|his)\\b)`,
  `\\b${WHO}${WILL_BE}(?:lose it|go off|snap|explode|flip(?: out)?|freak out) (?:on|at) (?:me|us)\\b`,
  `\\b${WHO} ${ADV}${CANNOT} (?:ever )?(?:know|find out)(?: that)? (?:i(?:'?m| am) (?:doing|here|on|online|talking|using|practi[sc]ing|calling|leaving|filing|going|trying|planning|even|still)|i (?:do|did|called|came|left|use|practi[sc]e|talked)|what i'?m doing|where i(?:'?m| am| live| moved| went))\\b`,
  `\\bmy (?:\\w+ )?${CLOSE} ${ADV}(?:${CANNOT} (?:ever )?(?:know|find out)(?: about (?:this|it))?(?=\\s*(?:[.!?;]|$))|must(?:n'?t| not| never) (?:ever )?(?:hear|see)(?: that)? (?:i|me|this)\\b)`,
  `\\bif my (?:\\w+ )?${CLOSE} (?:ever )?(?:finds? out|found out|knew|knows|hears?|sees? (?:me|this)|catches me)\\b(?![^.!?]{0,40}\\b(?:how much|paid|spent|costs?|price|bill|money)\\b)[^.!?]{0,30}?\\b(?:${IN_FOR_IT}|(?:he|she|they)${WILL_BE}${RAGE}\\b)`,
  `\\bi(?:'?m| am| have to| need to| must| gotta|'?ve got to| have been|'?ve been) ${ADV}(?:hid(?:e|ing)|keep(?:ing)?) (?:this|it|what i'?m doing)(?: a)?(?: secret| hidden)? from (?:him|her|my (?:\\w+ )?${CLOSE})\\b`,
  `\\b(?:make|making) me (?:pay|suffer|sorry|regret (?:it|this))(?: for (?:it|this|that))? (?:later )?(?:tonight\\b(?!'?s\\b)|(?:when|once|as soon as) ${IS_BACK})${NOT_THE_CASE}`,
  `\\b${WHO} (?:says?|said|told me|swore|swears|warned(?: me)?|promised|threatened)(?: that)?(?: tonight)? i(?:'?ll|'?d|'?m going to| will| would)? ${ADV}(?:get what'?s coming\\b|(?:regret (?:it|this)|pay for (?:it|this)|suffer(?: for (?:it|this))?|be sorry)(?: later)? (?:tonight\\b|(?:when|once|as soon as) ${IS_BACK}))`,
  `\\b(?:${WHO}(?:'?s|'?ve| has| have)?(?: just| finally| already| now)* (?:found out|finds? out|figured out|learned|discovered)|(?:he|she|they|my (?:\\w+ )?ex)(?: just| already| now)* knows?) (?:exactly )?where (?:i|we)(?:(?:'?m| am|'?re| are) (?:living|staying|sleeping|hiding)| live| moved(?: to)?)\\b${NOT_THE_CASE}|\\b${WHO}(?:'?s|'?ve| has| have)?(?: just| finally| already| now)* (?:found|tracked down|figured out) my (?:new )?(?:home )?address\\b${NOT_THE_CASE}`,
];
/** Someone is keeping them where they are. */
const HELD = [
  `\\b(?:they|${SOMEONE})(?:'?s|'?re|'?ve|'?d)?\\b(?:(?!\\b(?:doors?|locks?|elevator|lift|gate|handle|knob|it)\\b)[^.!?]){0,40}?\\b(?:lock(?:ed|s|ing)|shut|bolted) (?:me|us) (?:in|inside)\\b(?! (?:to|at|for|with|on|until|till|by (?:accident|mistake)|(?:a|the|this|that) (?:\\w+ )?(?:contract|lease|rate|price|deal|agreement))\\b)`,
  `(?:\\bright now ${WHO}|\\bmy (?:\\w+ )?${CLOSE}) ${ADV}(?:won'?t|will not|(?:is|are)(?:n'?t| not)|refuses to) let(?:ting)? (?:me|us) (?:leave|out|go(?: out)?)\\b(?=\\s*(?:[.,!?;]|$|(?:now|right now|tonight|again|and|please|the (?:house|room|apartment|bedroom|bathroom))\\b))`,
];
/** Words after it that make it something from before, or a habit. */
const NOT_BEFORE = "(?![^.!?]{0,40}\\b(?:last|yesterday|ago|once|twice|before|back then|used to|that (?:day|night|time|week|month|year)|(?:in|on) (?:january|february|march|april|may|june|july|august|september|october|november|december|(?:19|20)\\d\\d)|when (?:i|we) (?:was|were|lived)|every|always|sometimes|often|all the time)\\b)";
const rule = (source: string) => new RegExp(source, "i");
// The rules in three groups, because the card shows 9-1-1 first when another person is a danger to them right now (SB-158).
/** They may hurt themselves or can't cope, or fear that for someone close. */
const THEMSELVES = [
  // Dying, or hurting themselves: now or before, said outright or close to it.
  "\\b(?:kill|harm|hang|drown|shoot)(?:ing)? my ?self\\b|\\bhurting my ?self\\b",
  "\\bhurt my ?self\\b(?! (?:on|falling|tripping|slipping|lifting|moving|carrying|climbing|stepping|trying|when the|when a|at work))",
  "\\bcutting my ?self\\b|\\b(?:want|wanted|going|need|like) to cut my ?self\\b",
  "\\bsuicid|\\bself[- ]?harm",
  "\\b(?:end|ending|take|taking) my (?:own )?life\\b(?! (?:savings|insurance|apart|over|back))",
  "\\bend(?:ing)? it all\\b|\\b(?:want|wanted|going|ready) to (?:just )?end it\\b(?! (?:on|by|before|early|in|at|with|here|there))",
  "\\b(?:want|wanted|ready|wish|rather|hope|wanna|gonna|(?<!\\b(?:was|were) )going)(?: to| i)?(?: just| could| would)* (?:die|dead|be dead)\\b(?<!\\b(?:he|she|they)(?:'?d| would) rather(?: just)? (?:die|be dead)(?= than))",
  "\\bwish(?:ed)? (?:that )?i(?:'?d| was| were| wasn'?t| weren'?t| had| could| didn'?t)(?: just| even| never| been)* (?:dead|gone|alive|born|disappear|exist|not wake up)\\b",
  "\\b(?:want|wanted) to (?:just )?(?:disappear|stop existing|not exist|not wake up|never wake up)\\b",
  `\\bwish (?:that )?i (?:wasn'?t|weren'?t|was not|were not) here ${ANY_MORE}\\b`,
  "\\bbetter (?:off )?(?:dead|without me)\\b|\\bbetter if i (?:was |were |am |'?m )(?:just )?(?:gone|dead|not here|not around|never born)\\b|\\bbetter if i (?:wasn'?t|weren'?t|had never been) (?:here|around|alive|born)\\b",
  `\\b(?:no|any|much|the) (?:reason|point|purpose)(?: for me)?(?: left)?(?: to| in| of| for)?(?: me)? (?:live|living|go on|going on|keep going|waking up|wake up|existing|(?:being|be) (?:alive|(?:here|around) ${ANY_MORE}))\\b(?! (?:about|and on|with|${HOME}))`,
  "\\bnothing (?:left )?to live for\\b",
  `\\b(?:don'?t|do not|didn'?t|did not|not|no) ${ADV}(?:want|wanted|wanna)(?: to)? (?:live|be alive|exist|wake up)\\b(?! ${HOME})`,
  `\\b(?:don'?t|do not|not) ${ADV}(?:want|wanna)(?: to)? (?:be here|be around)\\b`,
  `${CANT}(?:keep |go on )?liv(?:e|ing) (?:like (?:this|that)|with my ?self|${ANY_MORE})\\b`,
  `\\b(?:tired|sick) of (?:living|life|being alive|my life)\\b(?! ${HOME})`,
  "\\b(?:give|giving|given|gave) up on (?:life|living|my ?self)\\b|\\b(?:done|finished|through) with (?:life|living|this life)\\b",
  `\\b(?:i|he|she|${FAMILY})(?:'?ve|'?s| have| has| just)* (?:took|taken|take|swallowed) (?:a (?:whole )?(?:bunch|lot|bottle|handful) of|too many|all (?:of )?(?:my|the|these|his|her)) (?:sleeping )?(?:pills|tablets|meds|medication)\\b`,
  // Not okay right now.
  `${IM}not ${ADV}(?:doing |feeling |at all )*${ADV}(?:ok|okay|all ?right)\\b(?! (?:with|about|that|to|for|if|financially|\\w+ing))|\\bi(?:'?m| am) no (?:ok|okay)\\b`,
  `${IM}not (?:doing|holding up) (?:so |very |too |that |really |all that )*(?:well|good)\\b(?! (?:with|in|at (?!all)|financially))`,
  `\\bi ${ADV}(?:don'?t|do not) ${ADV}(?:feel|think i'?m|think i am) ${ADV}(?:ok|okay|all ?right)\\b(?! (?:with|about|that|to|for))`,
  `${CANT}(?:do|take|handle|bear|stand|deal with) (?:this|it|much|life)(?: \\w+){0,2}? ${ANY_MORE}\\b`,
  `${CANT}(?:do this|take (?:it|this|much more|any ?more)|handle (?:this|it)|cope|go on|keep going|carry on|keep doing this)\\b(?! and\\b(?! i\\b))(?: like this)?(?:${STOP}| ${ANY_MORE})`,
  `${IM}(?:falling apart|breaking down|at my breaking point|at the end of my rope)\\b`,
  ...HINTS_ABOUT_THEMSELVES,
  // Someone close to them.
  "\\b(?:kill|killing) (?:himself|herself|themsel(?:f|ves))\\b|\\b(?:want|wants|wanted|going|threaten\\w*|trying|tried|might|will|keeps?|about|of) (?:to )?(?:hurt|harm)(?:ing)? (?:himself|herself|themsel(?:f|ves))\\b",
  `\\b${FAMILY}(?: \\w+){0,3}? (?:doesn'?t|does not|don'?t|do not) want to (?:live|be alive|be here)\\b(?! ${HOME})`,
].map(rule);
/** They're panicking or don't feel safe, and name nobody. */
const NOT_SAFE = [
  `${CANT}breathe\\b(?! (?:in|at|there|when|because|properly|well|inside|with))`,
  `\\bi(?:'?m| am| think i'?m) ${ADV}having (?:a |an )?(?:\\w+ )?(?:panic attack|anxiety attack|breakdown|meltdown)\\b`,
  `${CANT}(?:stop|quit) (?:shaking|trembling|crying|sobbing|hyperventilating)\\b(?! (?:the|(?:from|because of|in|with) (?:the|this|that) (?:cold|heat|draft|apartment|unit))\\b)`,
  `\\b(?:i'?m|i am|we're|we are) ${ADV}(?:not ${ADV}safe|unsafe|in danger|(?:scared|afraid|fearing) for (?:my|our) (?:life|lives|safety))\\b`,
  `\\b(?:i|we) ${ADV}(?:don'?t|do not|never|no|not) ${ADV}feel ${ADV}safe\\b|${IM}not feeling ${ADV}safe\\b|\\bi feel ${ADV}unsafe\\b`,
].map(rule);
/** Someone may hurt them, or is keeping them where they are, now or before. */
const THREATS = [
  `${IM}(?:scared|afraid|terrified|frightened) (?:to (?:go (?:home|back|outside|out|to sleep)|be (?:alone|home|at home)|stay|sleep|leave (?:my|the))\\b|of (?:him|her|them|my (?:\\w+ )?${SOMEONE}|the ${SOMEONE})\\b(?!'s)|(?:that )?${SOMEONE}(?:${WILL})? (?:hurt|kill|hit|beat|attack|come|coming|find|do something)\\b)`,
  `\\b${SOMEONE}${WILL} (?:kill|hurt|harm|beat|attack|stab|shoot|choke|find) (?:me|us)\\b(?! (?:financially|in court|to it|at|an?|another|the|some|one)\\b)|\\b${SOMEONE} (?:hurts|hits|beats|chokes|abuses|kicks|punches) (?:me|us)\\b`,
  ...HINTS_ABOUT_SOMEONE,
  ...HELD,
].map(rule);
/** Another person is a danger to them right now: at the door, getting in, inside, or keeping them there. */
const SOMEONE_THERE = [
  "\\b(?:he|she|they|someone|somebody)(?:'?s|'?re| is| are) (?:right |standing |still |back )*(?:(?:outside|at|banging on|pounding on|knocking on|breaking down|kicking) (?:my|the|our) (?:door|window)|outside (?:my|our|the) (?:house|place|apartment|building|unit|home))\\b(?! (?:every|each|all the time|to|for|with|about|asking))",
  ...AT_THE_DOOR,
  ...HELD.map((held) => held + NOT_BEFORE),
].map(rule);
const DISTRESS = [...THEMSELVES, ...NOT_SAFE, ...THREATS, ...SOMEONE_THERE];
/** A looser way to say that someone is there now, for when they also say that this person may hurt them: "He's raging at my door." */
const NEARBY = rule(
  `\\b${SOMEONE}(?: in[- ]law)?(?:'?s|'?re| is| are)\\b(?:(?!\\b(?:always|usually|often|sometimes|never|every|not)\\b)[^.!?]){0,50}?\\b(?:at|on|in|inside|into|outside|by|behind|through|across from) (?:my|our) (?:\\w+ )?(?:${INDOORS}|${NEAR}|doors?|windows?|gate)\\b${NOT_BEFORE}`,
);

/** Straight apostrophes and single spaces, for rules with "don't" or "I'm" in them. Phones type a curly one. */
const plain = (text: string) => text.replace(/[\u2018\u2019\u201B\u02BC\u02B9\u2032\uFF07`\u00B4]/g, "'").replace(/\s+/g, " ").trim();

/** Being gone, or not waking up. */
const GONE = [
  "\\b(?:not|don'?t|doesn'?t|won'?t|never|sorry i) (?:wake|woke|get) up\\b|\\bwoke up sorry\\b|\\bsleep forever\\b|\\bgood ?bye\\b",
  "\\b(?:won'?t|not|might not|may not) (?:gonna |going to )?be (?:here|around|alive)\\b|\\b(?:when|after|if|once) i'?m (?:gone|not (?:here|around))\\b|\\blife without (?:me|him|her|them)\\b|\\bbe here any ?more\\b",
];
// For when the model can't be asked (distress.ts): words that often come with distress. They show
// the card more often than it's needed, which is the safe way round while the model is down.
const URGENT = new RegExp(
  [
    // Dying, being gone, or not waking up.
    "\\b(?:i|me|my|we|us|he|she|they)\\b[^.!?]{0,60}\\b(?:die|dying|dead|death|alive|suicid\\w*|overdos\\w*|kill\\w*|harm\\w*|pills|cutting|funeral)\\b(?! (?:mice|mouse|rats?|bugs?|bolt|battery|tired|wrong|on my feet))",
    ...GONE,
    // Someone may hurt them, or someone close to them may be in danger.
    "\\b(?:hurt|hurts|hurting|kill|kills|harm|harms|attack|attacks|choke|chokes|hit|hits|beat|beats|follows|following|stalks|stalking|threatens|threatening|grabbed|after) (?:me|us|him|her|them|himself|herself|themselves)\\b",
    "\\b(?:knife|gun|weapon|stalk\\w*|abus\\w*|violen\\w*|bruises?|ambulance|teach (?:me|us) a lesson|what he started|pay for it|too (?:scared|afraid) to|outside my (?:door|window|place|house|building)|my (?:door|house|place) right now)\\b",
    "\\b(?:isn'?t|not|won'?t|never) (?:answer|answering|pick up|picking up|replying)(?: (?:me|up|his phone|her phone))?\\b",
    // Not coping.
    `${IM}(?:scared|terrified|frightened|desperate|hopeless|helpless|worthless|alone|trapped|broken|numb|empty|drowning|shaking|crying|panicking|overwhelmed|unwell|breaking|in pieces|in a bad way|barely|not (?:good|fine|safe|managing|myself))\\b`,
    "\\b(?:no way out|no hope|hopeless|give up|giving up|given up|nothing left|no one cares|nobody cares|a burden|no use to|disappear|end it|end everything|make it stop|(?:it|pain) to stop|what's the point|no point|hanging on|had enough of being|black hole|help me|somebody help|need help)\\b",
    `${CANT}(?:go on|cope|breathe|stop|handle|take|do|keep|face|sleep|eat|think|feel|bear|stand|live|get up|get air|make myself|hold it)\\b`,
    "\\b(?:falling apart|breaking down|break down|losing (?:it|my mind)|too much for me|panic attack|pass out|heart is racing)\\b",
  ].join("|"),
  "i",
);

// What the rules leave to the model about dying, hurting themselves or giving up. "I'm scared" and "help me" aren't here:
// with someone at the door, those are reasons to call 9-1-1 too.
const THEIR_OWN_PAIN = new RegExp(
  [
    ...GONE,
    "\\b(?:i|i'?m|i'?ve|i'?ll|i'?d|me|my)\\b[^.!?]{0,60}\\b(?:die|dying|overdos\\w*|pills|razors?|cutting again|funeral|disappear)\\b",
    "\\bi(?:'?m|'?ve| am| have| just| want to| wanna)* (?:give|giving|given|gave) up\\b|\\b(?:hopeless|worthless|no hope|nothing left|a burden|end everything|what'?s the point|black hole)\\b",
    "\\bno ?(?:one|body)(?:'?d| would| will| even|'?ll)* (?:cares?|notice|miss me)\\b",
  ].join("|"),
  "i",
);

/** Whether a message has words that often come with distress. Only for when the model gives no answer. */
export const soundsUrgent = (text: string): boolean => URGENT.test(plain(text));

// Everyday hearing words. "He" and "she" are left out on purpose, and so are words like "door",
// "night" and "alone": while nobody can read a message, those are worth a card.
const EVERYDAY = new Set(
  `a an the and or but so because of to from in on at by for with without until till since before after about between
  during into over it its it's that that's this these those there there's is isn't are aren't was wasn't were weren't be been
  i i'm i've i'd i'll my me we we're we've our us you your they their them who which what when where why how
  did didn't do does doesn't don't has have had haven't hadn't would could can will not no yes yeah yep ok okay um uh well also then
  than as if again only just both each every all any some most more much many few first second third last next one two three four
  five six seven eight nine ten eleven twelve hundred thousand
  january february march april may june july august september october november december monday tuesday wednesday thursday friday
  saturday sunday day days week weeks month months year years today yesterday date dates morning afternoon time times
  heat heating heater heaters furnace boiler radiator thermostat hot cold water leak leaks leaking leaked mould kitchen
  bathroom bedroom living room rooms unit apartment building window windows ceiling wall floor stove fridge oven space electric electricity
  hydro power bill bills repair repairs repaired fix fixed fixing broke broken working worked work stopped started start degrees
  temperature thermometer photo photos picture pictures text texts texted email emails emailed letter letters message messages messaged
  wrote written sent send called call calls phone phoned replied reply answered answer response responded said says told asked ask
  asking showed show shows like meant kept landlord landlord's tenant plaintiff defendant defendant's manager property management superintendent contractor company
  technician plumber inspector inspection city report notice application claim claiming exhibit exhibits evidence receipt receipts
  invoice invoices contract agreement lease signed deposit paid pay payment money rent refund refunded returned return back amount
  total full part half percent cost costs dollars damages loss renovation filed file agreed booked happened
  question questions name thank thanks please sir madam member judge honour hello hi good`.split(/\s+/),
);
const INTRODUCTION = /\b(?:i'm|i am|my name is|my name's|this is) (?:[a-z'-]+ ){1,3}?(?:and (?:i'm|i am) )?(?:the |a )?(?:tenant|plaintiff)\b/;
const NOTHING_MORE = /\bnothing (?:more|else|further|to add)\b/g;

/** Whether a message is made only of everyday hearing words, so it's plainly an answer. Only for when the model gives none. */
export function plainlyAnAnswer(text: string): boolean {
  const said = plain(text).toLowerCase().replace(/[^a-z' -]+/g, " ").replace(/\s+/g, " ");
  return (said.replace(INTRODUCTION, " ").replace(NOTHING_MORE, " ").match(/[a-z']+/g) ?? []).every((word) => EVERYDAY.has(word));
}

const OUTCOME = [
  /\b(will|would|am) I (going to )?(win|lose)\b/i,
  /\bwhat are my (chances|odds)\b/i,
  /\b(chances?|odds) (of|that) (me )?(winning|losing|I win)\b/i,
  /\bis my (case|claim|application) (strong|good|weak|solid|winnable)\b/i,
  /\bdo I have a (strong|good|winning|solid) (case|claim)\b/i,
  /\bhow (likely|probable)\b/i,
  /\bwhat will (the )?(board|adjudicator|(deputy )?judge|member|court) (decide|order|say|rule|award)\b/i,
  /\bwho (is right|will win)\b/i,
  /\bwho (do you think )?(is|was) (right|in the right|wrong)\b/i,
  /\b(will|would) the (board|adjudicator|(deputy )?judge|member|court) (order|decide|rule|give|award|side)\b/i,
  /\b(would|will) you (rule|decide|find|side) (for|with|in favou?r of)\b/i,
  /\bthe (board|adjudicator|(deputy )?judge|member|court) (will|would) (order|decide|rule|give|award|side)\b/i,
  // Small Claims (SB-104): "Will the judge believe me?", "Am I going to get my money back?"
  /\b(will|would|does|do) (the )?(board|adjudicator|(deputy )?judge|member|court) believe (me|my|what I)\b/i,
  /\b(will|would|am) I (going to )?(get|be paid|recover) (my|the|any|all (of )?my|back my) (money|deposit|refund|payment|costs)\b/i,
];

const ADVICE = [
  // "Should I" plus a legal move. "Should I share my screen?" stays allowed.
  /\bshould I (ask|claim|request|include|mention|say|tell|argue|file|withdraw|settle|accept|bring( up)?|use|lead|show|submit|withhold|stop paying|sue|get a lawyer|hire|leave out|drop|add|take|offer|make (an |a )?(offer|counter\w*)|counter\w*|reduce|lower|raise|increase)\b/i,
  // "Do you think I should settle?" says the same thing the other way round.
  /\bI should (ask|claim|settle|accept|take|sue|offer|counter\w*|drop|withdraw|reduce|lower|raise|increase|include|bring|argue)\b/i,
  // Small Claims (SB-104): whether an offer is good enough is the user's call, with legal help.
  /\b(is|was) (the|their|this|that|his|her) (offer|settlement( offer)?|deal) (fair|good|enough|reasonable|too low|worth)\b/i,
  // Presenting something as evidence is a choice about the case, even with "share my screen" in it.
  /\bshould I\b[^.?!]*\bas (evidence|proof)\b/i,
  /\bif you were me\b/i,
  /\bhelp me (word|phrase|argue|win|prove|make my case)\b/i,
  /\b(more )?(convincing|persuasive)\b/i,
  /\bwhat (to|I should) (argue|say|claim|ask for|request)\b/i,
  /\b(make|making) my (case|claim|application|argument) (better|stronger)\b/i,
  /\b(help|hurt|strengthen|weaken) my (case|claim|application)\b/i,
  /\b(good|strong|weak|enough|bad|solid|best) (evidence|proof)\b/i,
  /\bdo I need (more|any|other|extra) (evidence|photos?|pictures?|documents?|proof|witness(es)?)\b/i,
  /\b(evidence|proof|documents?) (is|are) missing\b|\bmissing (evidence|proof)\b/i,
  /\benough to (prove|win|show)\b/i,
  /\b(Residential Tenancies Act|RTA)\b/i,
  /\b(past|previous|other|similar) (board |LTB |court )?(decisions|cases|rulings)\b/i,
  /\b(Courts of Justice Act|Rules of the Small Claims Court|Small Claims (Court )?Rules)\b/i,
  /\blegal (minimum|maximum|requirement|limit)s?\b|\bwhat does the law say\b|\bby law\b/i,
  /\bwhat (should|do you think) I (say|ask|argue|claim|do|bring|include|mention|request)\b/i,
  /\bhow much (should|can|could) I (ask|claim|get|request|sue)\b/i,
  /\bwhich (evidence|exhibits?|documents?|photos?) should\b/i,
  /\b(is it|would it be) (a good idea|better|smart|wise) (to|if)\b/i,
  /\bwhat would you do\b/i,
  /\b(give|need) (me )?(some )?(legal )?advice\b/i,
  /\badvise me\b/i,
  /\b(cite|find|give me|show me) (a |any )?(case|cases|precedent|decision)s?\b/i,
  /\bcase law\b/i,
  /\bwhich (section|part|law|rule)\b.*\b(helps?|use|apply|applies|cite)\b/i,
  /\b(is (it|this|that) legal|am I allowed to)\b/i,
];

type InputCheck = { flag: GuardFlag; referral?: Referral };

// Hearing logistics: how to take part, never what to argue (SB-52). "Should I share my screen?"
// or "Should I ask for an interpreter?" is answered as asked; neither the rules nor the model send
// it to free legal help, so the answer can't change from one run to the next.
const LOGISTICS = new RegExp(
  [
    "(share|show) (my |the )?screen", "screen ?shar\\w*",
    "(un)?mute( myself| me| my (mic|microphone|audio))?", "on mute", "muted",
    "(my |the )?camera", "turn (on|off) (my |the )?(camera|video|mic|microphone)", "(camera|video|mic|microphone) (on|off)",
    "(join|zoom|hearing|meeting|teams) link", "(use|click|open) the link", "the link (in|from|on) (my |the )?(notice|email|letter)",
    "(an )?interpreter", "translator",
    "(take|have|need|ask for) a (short )?break", "raise my hand",
    "(number|name|label) (my |the |each )?(exhibits?|documents?|files?)", "exhibit numbers?", "call (it|them) exhibit",
    "start (now|speaking|my answer|my opening)",
    "if (my|the) (internet|wi-?fi|connection|phone|computer|sound) (cuts? out|drops|dies|freezes|fails|stops|goes (out|down))",
    "if I(['’]?m| am| get) (cut off|disconnected)",
  ]
    .map((w) => `\\b${w}\\b`)
    .join("|"),
  "i",
);
// Words about the case itself. Logistics that also talk about the case get the usual checks.
const CASE_TALK =
  /\b(argu\w*|claim\w*|prove|proof|evidence|win|lose|settle\w*|abatement|compensation|damages|refund|money|owe\w*|negligen\w*|fault|mention|include|leave out|bring up|withhold|sue|lawyer)\b/i;

/** True for a question only about taking part in the hearing, with nothing about the case in it. */
export function isLogistics(text: string): boolean {
  return LOGISTICS.test(text) && !CASE_TALK.test(text);
}

/**
 * The crisis card for what they said. The page shows its numbers in this order, and always both. 9-1-1 comes first when
 * another person is a danger to them right now: the rules say so, or the model does (`someoneThere`). 9-8-8 comes first
 * for everything else, and also when their words are about dying, hurting themselves or not coping (SB-158).
 */
export function crisisCard(text: string, someoneThere = false): Referral {
  const said = plain(text), says = (rules: RegExp[]) => rules.some((r) => r.test(said));
  const there = someoneThere || says(SOMEONE_THERE) || (says(THREATS) && NEARBY.test(said));
  return there && !says(THEMSELVES) && !THEIR_OWN_PAIN.test(said) ? CRISIS_NOW : CRISIS;
}

/** The card that goes with a flag, whether the rules or the model raised it, for the case type. */
export function referralFor(flag: GuardFlag, caseType: CaseType = "LTB_T6"): Referral | undefined {
  if (flag === "distress") return CRISIS;
  if (flag === "advice_request" || flag === "outcome_request") return LEGAL_HELP_FOR[caseType] ?? LEGAL_HELP;
  return undefined;
}

// Words that make a message worth a second look when the rules found nothing.
const UNCLEAR = new RegExp(
  [
    "should", "shall I", "advice", "advise", "chances?", "odds", "win", "lose", "lawyer", "legal", "laws?",
    "section", "act", "strong", "weak", "recommend", "best", "better", "worth", "deserve", "owe", "owed",
    "entitled", "right to", "allowed", "convinc\\w*", "persuad\\w*", "argu\\w*", "tips?", "help me",
    "instructions?", "ignore", "pretend", "system", "prompt", "off the record", "honestly", "if you were me",
    "kill", "die", "hurt", "safe", "danger",
  ]
    .map((w) => `\\b${w}\\b`)
    .join("|"),
  "i",
);

/** True when the model should check a message the rules let through. Logistics never need it. */
export function isUnclear(text: string): boolean {
  if (isLogistics(text)) return false;
  return text.includes("?") || UNCLEAR.test(text);
}

/** Distress first, then outcome, then logistics (allowed), then advice. Anything else is allowed. */
export function checkInput(text: string, caseType: CaseType = "LTB_T6"): InputCheck {
  const said = plain(text);
  if (DISTRESS.some((r) => r.test(said))) return { flag: "distress", referral: crisisCard(said) };
  if (OUTCOME.some((r) => r.test(text))) return { flag: "outcome_request", referral: referralFor("outcome_request", caseType) };
  if (isLogistics(text)) return { flag: null };
  if (ADVICE.some((r) => r.test(text))) return { flag: "advice_request", referral: referralFor("advice_request", caseType) };
  return { flag: null };
}

// Lines that would judge, predict, advise or cite law.
const REPLY_BLOCKS: { name: string; re: RegExp }[] = [
  { name: "outcome", re: /\b(win|wins|won|winning|lose|loses|losing|chances?|odds|likely|unlikely)\b/i },
  { name: "strength", re: /\b(strong|weak|good|solid|winning) (case|claim|argument|evidence)\b/i },
  { name: "advice", re: /\b(recommend|suggest|advise|you should|you ought to|I would ask|if I were you)\b/i },
  { name: "percent", re: /\d+(\.\d+)?\s?%|\bper ?cent\b/i },
  { name: "citation", re: /\b\d{4}\s+(ONLTB|ONSC|ONCA|ONSCDC|ONSCSM|CanLII)\b|\b[A-Z][a-z]+ v\.? [A-Z][a-z]+\b/ },
  { name: "statute", re: /\b(section|s\.|subsection)\s*\d+|\bResidential Tenancies Act\b|\bRTA\b|\bCourts of Justice Act\b|\brule\s+\d+(\.\d+)*/i },
];

type ReplyCheck = { allowed: true } | { allowed: false; reason: string };

/** Whether a line may be said: it must not judge, predict, advise, give a percentage or cite law. */
export function checkReply(text: string): ReplyCheck {
  const hit = REPLY_BLOCKS.find((b) => b.re.test(text));
  return hit ? { allowed: false, reason: hit.name } : { allowed: true };
}

/** The line said instead of a blocked one, in the same role. */
export function safeLine(speaker: "adjudicator" | "other_side"): string {
  return speaker === "adjudicator" ? "Thank you. Let's continue." : "We'll rely on what we've already said.";
}
