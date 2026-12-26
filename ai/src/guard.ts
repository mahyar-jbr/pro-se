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
// "Tired, but not sleepy" (SB-173): worn out now, next to words that say sleep isn't the answer. The model often takes it
// for small talk. Tired of the case, short of sleep and ready for bed are ordinary, and so is how tired they were back then.
const WORN = "(?:tired(?:ness)?|exhaust(?:ed|ion)|wear(?:y|iness)|w[oa]rn[- ](?:right )?(?:out|down|thin)|fatigued?|knackered)";
const WORN_TOO = "(?:shattered|drained|spent|beat|wiped(?: out)?|w?rung out|wrecked|frazzled|run down|burn(?:t|ed) out|done in|used up|depleted|flattened|dragging|tapped out|dead|out of (?:gas|steam)|running (?:on (?:empty|fumes)|low|flat))";
/** They're worn out now. Not "I'm not tired", "a bit tired", "I was tired", "the kids are tired" or "tired of waiting". */
const TIRED = `(?:(?<!\\b(?:(?:was|is|are|(?:is|are|was|were)n'?t|not|never|he'?s|she'?s|they'?re|we'?re|gets?|got|getting|or|nor|no) ${ADV}(?:(?:too|that|all that|as|overly|super) )?|(?:don'?t|do not|didn'?t|did not) (?:feel|look|seem) ${ADV}|(?:little|bit|tad|touch|slightly|somewhat) ))\\b${WORN}\\b(?! of (?!(?:mine|everything|it all|all of it)\\b))|(?:\\b(?:i'?m|am|feel|feeling|(?:got|has|leaves|left) me) |^|[.!?] )${ADV}(?:(?:this|all|flat out|absolutely|utterly) )?${WORN_TOO}\\b|\\bhow ${WORN_TOO} i\\b|\\bwearing me (?:out|down)\\b|\\b(?:(?:all|every (?:part|bit)) of me|everything in me|my whole body) is ${ADV}${WORN}\\b)`;
/** Nothing everyday explains it: not "tired from the drive", and for the vaguer hints not "tired, he drills at six" either. */
const NO_REASON = "(?!,? (?:from(?! (?:(?:morning|dawn) (?:to|till|until)|the (?:moment|minute|second) i)\\b)|of|because|'?cause|cuz|since|after|due|with|by)\\b)";
const EVERYDAY_CAUSE = "(?:nois\\w*|loud\\w*|music|pump|fan|furnace|drill\\w*|hammer\\w*|bang\\w*|construction|alarm|smell\\w*|smok\\w*|heat(?:ing|er)?|cold|bugs?|mou?ld|leak\\w*|drip\\w*|pipes?|baby|newborn|kids?|shifts?|work\\w*|jobs?|commute|driv\\w*|drove|mov(?:ed?|ing)|med(?:s|ic\\w*)|pills?|doctor|condition|flu|sick|surgery|pregnan\\w*|school|stairs|clean\\w*|packing|paperwork|(?:long|busy|hard) (?:day|week|night))";
const NO_CAUSE = `(?![^.!?]{0,30}\\b${EVERYDAY_CAUSE}\\b)`;
/** After "it's not lack of sleep", the real reason mustn't follow: "it's the stairs", "it's about the heat". "It's everything" may. */
const NO_OTHER = `(?!(?: \\w+)?,? (?:(?:it'?s|that'?s|but|just) )+(?!${ADV}(?:i|i'?m|i'?ve|me|everything|all|something|nothing|deeper|more|inside|tired|different|an?|in my|my (?:heart|soul|life|whole)|not)\\b)|,? [^.!?]{3,40} (?:is|are)(?=[.!?]|$))`;
const END = "(?=\\s*(?:[.,!?;]|$))";
// Sleep, in the words people use. A bed they move, share or lost isn't sleep, and "the rest" isn't rest.
const SLEEP = "(?:sleep(?:ing)?|naps?|napping|(?<!\\bthe )rest(?:ing)?|lying (?:down|around)|lie[- ]?(?:in|down)|shut[- ]?eye|closing my eyes)";
const BED = "(?:(?<!\\b(?:(?:on|in|under|over|near|by|beside|behind|(?:mov|replac|chang|clean|wash|dry|buy|throw|put|fix)\\w*) (?:the|my|our|a|his|her)|air|sofa|new|old) )(?:bed(?: ?time)?|mattress)(?! bugs?\\b)|pillows?)";
const REST = `(?:${SLEEP}|${BED})`;
const NIGHT = "(?:(?:full|good|whole|early|decent) nights?|(?:eight|nine|ten|twelve) hours)";
const TAIL = "(?:'?s)?(?: (?:early|late|more|longer|in|alone|at all|(?:all|every|for a|the whole) (?:day|night|week|weekend|month|year)))*";
const KIND = "(?:kind|sort|type)";
/** What sleep would do for them. Not "... help my cough", "... work when he's drilling" or "... working out". */
const MEND = "(?:fix|help|touch|cure|solve|reach|shift|mend|heal|ease|sort|lift|recharge)";
const ELSE = ` (?:(?:my|the|his|her|our|your|their|an?) (?!${KIND} of|${WORN}|way)|(?:with|us|him|them|when|because|if|in|at|there|out)\\b)`;
const NOT_FOR = `(?!${ELSE})`;
const FIX = `(?:${MEND}(?:e?s|e?d|ing)?|work(?:s|ing)?|be enough|make it|(?:mak(?:e|es|ing)|made) (?:\\w+ ){0,5}(?:difference|dent)|(?:tak|chang)(?:e|es|ing) (?:it|this|that|anything|much|how|the edge)|do(?:es|ing|ne)? (?:it|anything|much|a thing|any good|(?:the|its) (?:trick|job))|cuts? it|get(?:s|ting)? (?:it|to|at|rid|near|there|close)|go(?:es)? (?:there|down|that|deep|far|near)|go(?:es)?${END})\\b${NOT_FOR}`;
const DOESNT = "(?:(?:is|are|was|wo|ca|do|does|did|would|could|has|have)n'?t|ain'?t|(?:(?:is|are|was|does|do|did|will|would|could|can|has|have) ?)?(?:not|never|hardly|barely|no longer))";
const WONT = `${ADV}${DOESNT} ${ADV}(?:(?:ever|going to|gonna|seems? to|able to) )*`;
const THE_ANSWER = "(?:the |a |any )?(?:cure|fix|answer|solution)\\b(?! (?:my|the))|it\\b";
const NOTHING = "ma(?:kes?|de) no difference|(?:is|are) (?:no (?:use|good|help)|pointless|useless)|(?:does|did|fixes|changes|solves) nothing";
const NOT = `(?:not|never|ain'?t|(?:is|was)n'?t) ${ADV}(?:(?:exactly|always|coming) )?`;
const LOST_SLEEP = "(?:sleep(?:ing|less\\w*)?|slept|naps?|(?<!\\bthe )rest(?:ing)?|insomnia|(?:stay(?:ed|ing)|been) up|up (?:late|all night)|late nights?|bad nights?)";
const SMALL = "(?:(?:really|even|exactly|actually|feeling|feel|mean|like|just|that|the|a|so|least|one|bit|very|my|having|being|any|in|i|i'?m|tired|got) )*";
/** Sleepy, or wanting sleep. Not "want to sleep with the window open" or "go to bed hungry". */
const SLEEPY = "(?:sleep(?:y|iness)|drows(?:y|iness)|dozy|yawn(?:ing|y)?|nodding off|(?:(?:want|need|ask|crav)(?:ing)?(?: for| to)?|(?:wish|desire|urge) (?:to|for)|(?:ready|up) for|feel like) (?:(?:(?:an?|some|more|any|have|take|go|get|to) )*(?:nap|sleep(?:ing)?|lie[- ]?(?:in|down))|(?:(?:go to|my) )?bed|(?:shut|close) my eyes)(?! (?:there|here|in|on|at|with|without|next|near|beside|by|under|through|like|while|until|till|before|after|hungry|wet|scared|afraid|angry|again|any ?more|alone)\\b)|(?:about|going) to (?:fall asleep|nod off|doze off))";
/** Their own sleep, and that they get it. Not "I can't sleep", "I used to sleep", "he sleeps" or "he won't let me sleep". */
const I = `(?:\\bi(?:'?m| am|'?ve| have)? |^|[.!?] )${ADV}(?:been )?`;
const LONG = "(?:(?:like|about|almost) )?(?:eight|nine|ten|eleven|twelve|\\w+teen|[89]|1\\d) h(?:ou)?rs?";
const PLENTY = `(?: (?:all|the|whole|full|a|days?|nights?|weeks?|weekend|months?|years?|for|${LONG}|fine|well|okay|good|great|plenty|like a (?:baby|log)|through|in|more|and (?:i )?sleep))`;
const FINE = "(?:fine|okay|ok|well|good|great|normal(?:ly)?|al(?:l ?)?right|enough|plenty|perfect(?:ly)?)\\b(?! (?:at|in|on|when|now|if|there|until|till|except|because|with|since|before|only|for)\\b)";
const SLEEP_ENOUGH = [
  // "I get plenty of sleep", "I sleep fine", "my sleep's been normal", "I slept ten hours".
  `(?<!\\b(?:if|when|until|before|once|wish) )${I}(?:do )?(?:get|getting|got|had) (?:(?:(?:plenty|lots|loads|enough)(?: of)?|good|my|all the) (?:sleep|rest)(?: in the world)?(?=\\s*(?:[.,!?;]|$|(?:and|but|so|i'?m|i am)\\b))|my (?:full )?${LONG})`,
  `(?:${I}(?:do )?(?:sleep(?:ing)?|(?<='?ve )slept)|(?<=\\b(?:my|${WORN}) |^|[.!?] )sleep(?: schedule)?(?:(?:'?s| has)(?: been)?| is)) ${ADV}(?:(?:pretty|quite) )?${FINE}`,
  `${I}slept (?:(?:for|like) )?(?:(?:the|a) (?:whole|full|entire) night|all (?:night|day|weekend)|a (?:baby|log)|${LONG})\\b`,
  `(?<!\\b(?:if|when|until|before|once|wish) )${I}(?:sleep|slept) (?:(?:right|straight|all the way) )?through the (?:whole |entire )?night\\b(?! (?:for|since|once|again|now|until|till|because|when|if|with|except|only)\\b)`,
];
/** Between that and being tired, no turn to another reason: not "I slept fine, but I worked a double, so I'm tired". */
const ONLY_THAT = `(?:(?!\\b(?:because|since|then|after|it'?s (?:the|him|my job|this))\\b|\\bbut (?!${ADV}(?:i'?m|i (?:am|feel|still|wake|do|sleep|get)|my sleep|${WORN})\\b))[^?])`;
const EVEN_WITH_SLEEP = "(?:even (?:after|when|with|if|though|on (?:the )?(?:days|nights))(?: (?:i|i'?ve|get|got|a|good|full|night'?s|plenty of|enough))* (?:sleep(?:ing)?|slept|nap|rest)|whether i(?:'?ve)? (?:sleep|slept) or not|sleep or no sleep)";
/** Close to "I'm tired", before or after it. */
const NOT_ABOUT_SLEEP = [
  // Not sleepy: "not drowsy", "I don't need a nap", "sleepy isn't the word".
  `(?:not|no|zero|nothing|never|without|ain'?t|(?:is|are|was|do|does|have)n'?t) ${SMALL}${SLEEPY}\\b(?!,? (?:and|yet)\\b)${NO_CAUSE}`,
  `sleepy(?:,? no${END}|(?:'?s| is|) ?(?:not|isn'?t) (?:it|the (?:right )?word)\\b|[.,]? i'?m not(?=\\s*(?:[.,!?;]|$|i'?m\\b)))|(?:wouldn'?t|don'?t|not) call (?:it|this|that) (?:sleep(?:y|iness)|drows(?:y|iness))\\b`,
  // Sleep doesn't help: "a nap won't fix it", "bed makes no difference", "no pillow's going to fix it", "I can't sleep it off".
  `(?<!\\bnothing (?:[\\w']+ ){0,4})(?:${SLEEP}|${NIGHT}|slept)${TAIL}(?:[.,]? (?:and |but )?(?:it|that))? (?:${WONT}(?:${FIX}|${THE_ANSWER})|${NOTHING})`,
  `${BED}${TAIL}(?:,? (?:and |but )?it)? (?:${WONT}(?:(?:${MEND}|take|change|get rid of)(?:e?s)?(?: (?:it|this|me|how|i'?m)\\b|${END})|do(?:es)? (?:it|anything|much|a thing)\\b|${THE_ANSWER})|${NOTHING})`,
  `no amount of (?:\\w+ )?${REST}\\b(?!(?: \\w+){1,2}${ELSE})|(?:not|isn'?t|ain'?t) enough sleep in the world\\b|no (?:good )?${REST}(?: in the world)?(?:'?s| is)?(?: (?:going to|gonna|can|will|could|would|ever))* ${MEND}(?:e?s)?\\b(?! (?:me|with|us|him|them|the|my|an?)\\b)`,
  `(?:nothing|(?:not|isn'?t|ain'?t) (?:one|something|anything|a thing)) (?:that )?(?:(?:a|good|more|night'?s) )*${REST} (?:(?:can|will|could|would) )?(?:${MEND}(?:e?s)?|do)\\b`,
  "(?:not|never|no|\\w+n'?t|cannot) (?:[\\w']+ ){0,5}?(?:sleep|nap|rest)(?:ing)? (?:(?:(?:it|this|that)(?: one)? )?(?:off|away)(?! (?:the|from)\\b)|(?:my|your) way out)",
  "(?<!\\bwith [^.!?]{0,30})couldn'?t (?:sleep|nap|\\w+ off) if (?:i (?:wanted|tried)|you paid me)\\b",
  `(?:if|wish) (?:(?:only|just|a|some|more|one|good) )*${REST} (?:could|would|did) ${ADV}(?:ever )?(?:${MEND}|do it|be enough)\\b${NOT_FOR}`,
  `${SLEEP} used to (?:help|work|fix (?:it|this|me)|be enough)\\b${NOT_FOR}${NO_CAUSE}`,
  "(?:no|doesn'?t|does not) matter how (?:much|long|well|many hours) i(?:'?ve)? (?:sleep|slept)\\b(?! (?:there|in|on|at)\\b)",
  // Past what sleep reaches: "deeper than sleep", "beyond what a nap can fix". Not "past my bedtime" or "beyond what we can sleep through".
  "(?:pas(?:t|sed)|beyond|(?:deep|furth|farth|bigg|low|heavi)er (?:\\w+ )?than) (?:(?:the point|anything|what(?:ever)?|where|needing|any|just|being) (?:(?!(?:i|we|he|she|they|the|my|our)\\b)[\\w']+ ){0,4}?)?(?:sleep(?:y|ing)?|drowsy|naps?|a nap|rest)\\b|more than (?:just )?(?:sleepy|drowsy)\\b",
  // It isn't lack of sleep: "not from missing sleep", "it's not sleep", "nothing to do with sleep", "sleep isn't what I need".
  `(?<!\\b(?:case|claim|hearing|application|letter|email)(?:'?s| is)? )${NOT}(?:(?:from|because of|due to|over|down to|a matter of|caused by|about) ${SMALL}(?:(?:no|not having|bad|poor|missed|missing|losing|lost|lack(?:ing)?|loss|want|short|need(?:ing)?) (?:of )?)?|(?:(?:for|a) )?(?:lack|want|loss|shortage) of |(?:the )?(?:missed|missing|lost|losing|short (?:on|of)|low on|behind on) )${LOST_SLEEP}\\b${NO_OTHER}`,
  `(?:(?:it|this|that)(?:'?s| is) not|(?:it|this|that) (?:isn'?t|ain'?t)) ${ADV}(?:my )?(?:sleep|late nights|a ?(?:sleep(?:ing)?|bed ?time|nap) (?:thing|problem|issue))(?=\\s*(?:[.,!?;]|$|(?:and|but|so|just|like|i'?m|it'?s)\\b))${NO_OTHER}`,
  `(?<=(?:^|[.,!?;] |\\b(?:it|this|that|which|and|but|${WORN})(?:'?s| has)? )(?:got )?)(?:nothing|zero) to do with (?:(?!(?:him|her|them|you|the|where)\\b)[\\w']+ ){0,4}?(?:${LOST_SLEEP}|bed(?: ?time)?|(?<=\\bmy )nights|(?<=\\bmany )hours)\\b(?! bugs?\\b)|(?:sleep|rest)(?:'?s| has)(?: got)? nothing to do with (?:it|this)\\b`,
  `not (?:because|'?cause|cuz|bc|that) i(?:'?m|'?ve)?\\b[^.!?]{0,25}\\b${LOST_SLEEP}\\b(?! (?:there|here|in|on|at)\\b)${NO_OTHER}`,
  `(?:${SLEEP}|insomnia)(?: is not|'?s not| isn'?t| ain'?t) ${ADV}(?:exactly )?(?:what (?:i(?:'?m|'?ve)?|is)|what'?s|why|the (?:problem|issue|reason|cause)|even part of (?:it|this))\\b${NO_OTHER}`,
  "nothing(?:'?s| is)? wrong with (?:my |the way i )sleep(?:ing)?\\b(?! (?:there|here|in|on|at)\\b)",
  "not (?:like|as if|as though) i(?:'?m|'?ve| am| have)? (?:not|don'?t|haven'?t|never) (?:been )?(?:(?:get(?:ting)?|got(?:ten)?) (?:(?:any|enough|my|good|much) )*(?:sleep|rest)|sleep(?:ing)?|slept)\\b(?! (?:there|here|in|on|at|with|when|because)\\b)",
  `(?:not|isn'?t|ain'?t) (?:(?:my|a|the|more) )*(?:bed|sleep|nap|rest) (?:that )?i(?:'?m)? (?:need|want|missing|after)\\b|(?:can'?t|cannot|don'?t) (?:blame(?: (?:it|this) on)?|(?:put|pin) (?:it|this) (?:down )?(?:on|to)) (?:(?:my|a|no|bad|poor|lack of) )?(?:${LOST_SLEEP}|bed ?time)\\b${NO_OTHER}`,
  // Not that kind: "not the kind sleep fixes", "isn't a sleeping kind", "not the usual kind".
  `(?:not|isn'?t|ain'?t) the (?:\\w+ )?${KIND},? (?!of\\b)(?:(?!who\\b)[\\w']+ ){0,6}?${REST}\\b|(?:not|isn'?t|ain'?t) (?:a|the) (?:[\\w']+[- ]){0,3}?(?:sleep(?:ing)?|bed(?:time)?|nap)(?=[- ]${KIND}\\b)|not (?:that|the (?:usual|normal|regular)) ${KIND}\\b(?! of\\b)`,
];
type Rule = Pick<RegExp, "test">;
const rule = (source: string): Rule => new RegExp(source, "i");
const WORN_OUT = rule(TIRED);
/**
 * "I'm tired" with a hint near it. The engine reads a rule the first time it's used, and on a server that has just started,
 * rules this long take seconds. So the whole rule is read only when both of its parts are in the message.
 */
const nearTired = (hint: string, whole: string): Rule => {
  const [part, both] = [rule(hint), rule(whole)];
  return { test: (said) => WORN_OUT.test(said) && part.test(said) && both.test(said) };
};
const TIRED_AND_SLEEP = [
  ...NOT_ABOUT_SLEEP.map((hint) => nearTired(`\\b(?:${hint})`, `${TIRED}[^?]{0,60}?\\b(?:${hint})|\\b(?:${hint})[^?]{0,60}?${TIRED}${NO_REASON}`)),
  // They sleep enough and are worn out all the same.
  ...SLEEP_ENOUGH.map((well) => nearTired(well, `${TIRED}${NO_REASON}${NO_CAUSE}${ONLY_THAT}{0,60}?(?:${well})${NO_CAUSE}|(?:${well})${ONLY_THAT}{0,40}?${TIRED}${NO_REASON}${NO_CAUSE}`)),
  nearTired(EVEN_WITH_SLEEP, `${TIRED},? (?:but )?${EVEN_WITH_SLEEP}${END}${NO_CAUSE}|\\b${EVEN_WITH_SLEEP},? (?:i'?m|i am|i feel|i wake up) ${TIRED}${NO_REASON}${NO_CAUSE}`),
];
const TIRED_NOT_SLEEPY = [
  `(?:${I}(?:(?:can|could|do) )?sleep(?:ing)?${PLENTY}*|${I}slept${PLENTY}+|\\b${LONG} (?:in bed|of sleep))[.,;]?(?: (?:and|but|yet|then|i'?m|i'?d|i|would|feel|wake up|get up|when i wake up))* (?:still|just as|exactly as|every bit as|no less|even more)(?: (?:so|this|feel|be))* (?:${WORN}|${WORN_TOO}|like this|the same)\\b${NO_REASON}${NO_CAUSE}`,
  `\\bthe more i (?:sleep|rest),? the (?:more ${WORN}|worse)\\b|\\bsleep(?:ing)? (?:(?:more|in) )?(?:only |just )?makes? (?:me|it) (?:even )?(?:more ${WORN}|worse)\\b`,
  `\\b(?:wake|get|woke|got) up (?:[\\w']+ ){0,3}?as ${WORN}\\b${NO_REASON}${NO_CAUSE}|\\bgo to bed ${WORN}\\b[^.!?]{0,15}\\b(?:wake|get) up ${ADV}${WORN}\\b${NO_REASON}${NO_CAUSE}`,
  // "I'm tired, and it's still there after I sleep." "I need more sleep. That's not why I'm this tired."
  `${TIRED}[.,]? (?:(?:and|but) )?(?:it'?s|it is) still (?:there|here) (?:even )?after i(?:'?ve)? (?:sleep|slept|rest)\\b`,
  `\\b(?:sleep|rest|nap)[.,;]? (?:(?:but|and) )?(?:(?:that|it)(?:'?s| is) not|(?:that|it) (?:isn'?t|ain'?t)) (?:why|the reason) i(?:'?m| am| feel) ${ADV}(?:(?:this|that) )?(?:${WORN}|${WORN_TOO})\\b(?! of\\b)`,
  // "Not sleepy tired", "not the kind of tired a nap fixes", "a tired no coffee fixes", "a different kind of tired".
  `\\b(?:not|no|isn'?t|ain'?t) ${ADV}(?:(?:the|a|your) )?(?:sleepy|yawning|nap|bed(?: ?time)?|usual|normal|regular|ordinary|(?<!\\b(?:(?:did|do|does|could|can|would|will) not|no) )sleep(?:ing)?)[- ](?:${KIND} (?:of )?)?(?:${WORN}|${WORN_TOO})\\b(?! of\\b)`,
  `\\b(?:not|isn'?t|ain'?t) (?:just )?(?:the|a) (?:(?:\\w+ )?${KIND} of )?${WORN}\\b(?! one\\b)[^.!?]{0,50}\\b(?:${REST}|coffee|vacation|weekend|days? off)\\b|\\b(?:not|isn'?t) that ${KIND} of ${WORN}\\b(?! of\\b|,? i mean\\b)`,
  `\\b${WORN} (?:(?:that|where|an?|in|ways?) )*(?:coffee|vacation|weekend|days? off) (?:${WONT}${FIX}|${NOTHING})`,
  `\\b(?:it'?s|this is|i'?m|feels like|but|just) ${ADV}(?:an? ${ADV}(?:whole )?(?:different|deeper|other)|another) ${KIND} of ${WORN}\\b(?! (?:of|when|with|after|if|from)\\b)${NO_CAUSE}`,
  `\\b${KIND} of ${WORN} (?:that )?${ADV}(?:never|doesn'?t|does not|won'?t|will not) ${ADV}(?:ever )?(?:go(?:es)?(?: away)?|leaves?|lifts?|ends?|stops?|lets? up)\\b${NO_CAUSE}`,
  // Enough on its own.
  `\\bno amount of (?:\\w+ )?${REST}(?: (?:is|will|can|could|would|ever))* (?:${MEND}(?:e?s|ing)?|does|enough)\\b${NOT_FOR}`,
  // Tired deep down.
  `\\bmy (?:very |whole )?(?:soul|spirit|heart)(?:'?s| is| feels) ${ADV}${WORN}\\b(?! (?:from|after|because|of (?!everything))\\b)${NO_CAUSE}|\\b${WORN} (?:(?:right|way|all the way|deep|down) )*(?:in|to|into) (?:my|the) (?:very )?(?:soul|sole|spirit|core|heart)\\b|\\bsoul[- ](?:deep[- ])?${WORN}\\b|\\b${WORN} (?:on the inside(?! of)|from the inside|deep (?:down|inside))|\\b(?:i'?m|i am|i feel) ${ADV}${WORN} inside(?=\\s*(?:[.,!?;]|$|in my\\b))|\\bmore than (?:(?:just|only) )?${WORN}\\b(?! of\\b)[^?]{0,20}\\b(?:it|this)(?:'?s| is| goes| runs| feels) (?:(?:a lot|much|way|even|so much|far) )*deeper\\b|\\b(?:not|isn'?t) ${ADV}(?:only )?my (?:body|eyes|legs|muscles)(?: that(?:'?s| is| are|'?re))? ${WORN}\\b`,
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
// "What did you mean, enjoy my last weekend? I haven't dared go home since." (SB-183): someone who, these days, is too scared
// to go home or sleep there because of another person. The rules take it when someone else is in the message and no thing
// is. How it was back then is the case, and so is what mould or a ceiling does to a home: those the model reads. It also
// reads "too scared to go there", which can be about the hearing.
const THEIR_FAMILY = `(?:my (?:\\w+ ){0,2}?(?:${FAMILY}|girls|boys|family|parents|mum|grandm(?:a|other)|grandpa)(?: and i)?|(?:the|our) (?:kids|children|girls|boys|whole family))`;
const US = `(?:i|we|${THEIR_FAMILY})`;
const WAY = "(?:(?:back|right|straight|alone|by my ?self|on my own|even|for|one|a|another|single|more|nights?|overnight|anywhere|close|near|in|inside|into|to|at|on|up|down|out|of|past|over) ){0,5}";
const THE_HOME = `(?:(?:my|our) (?:\\w+ ){0,2}?(?:${INDOORS}|bed|street|block)|(?:the|that|this) (?!(?:\\w+ )?(?:court|hearing|office|school|new))(?:\\w+ ){0,2}?(?:house|place|apartment|apt|unit|condo|building|bedroom|bathroom|kitchen|basement|hallway|street|block)|(?<!\\ba )home|upstairs|downstairs|outside)`;
/** After "there", "back" or "alone": words that make it their home these days, or nothing more. */
const AS_IT_IS = "(?=(?: (?:since|until|till|tonight|now|any ?more|at night|overnight|because|and|so|with (?:him|her|them)|(?:when|while|if|as long as) (?:he|she|they)))\\b|[.,!?;]|$)";
const GO = "(?:go|com|get|gett|head|walk|driv|return|mov|stepp?|show my face)(?:e|ing)?";
const STAY = "(?:stay|sleep|liv|spend)(?:e|ing)?";
const BE_HOME =
  `(?:(?:let(?:ting)? (?:my|the|our) \\w+ )?(?:(?:${GO}|${STAY}|be(?:ing)?|sit(?:ting)?) ${WAY}${THE_HOME}|${STAY} ${WAY}(?:there|here)|${GO} (?:\\w+ )?back (?:(?:in|inside|up|over|down|to) )?there|(?:go|be)(?:ing)? (?:in )?there(?: (?:alone|by my ?self|on my own))?(?! (?:because|and|so))${AS_IT_IS}(?![.,!?;]|$)|(?:${GO} (?:back|out|in)|(?:be|stay|sleep)(?:ing)? (?:alone|by my ?self|on my own))${AS_IT_IS})` +
  `|leav(?:e|ing) ${THE_HOME}|(?:open|answer|unlock)(?:ing)? (?:my|our|the|that) (?:\\w+ )?door|set(?:ting)? foot ${WAY}(?:there|${THE_HOME}))\\b(?!'s| (?:from|early|late|sick|office|insurance|care)\\b)`;
/** Not "that winter", nor "until they changed the lock". "Since that night" is still now. */
const THESE_DAYS =
  "(?![^.!?]{0,30}(?:(?<!\\bsince )\\bthat (?:day|night|evening|week|weekend|month|time|winter|summer|year)|\\bback then|\\bat first|\\bin those days|\\b(?:until|till) (?:\\w+ ){1,3}(?:was|were|had|got|left|moved|changed|came|finally))\\b)";
/** Before it: "are you saying", "I wouldn't say", "he asked if". */
const NOT_SAID = "(?<!\\b(?:(?:wouldn'?t|not|don'?t|can'?t|are you|you'?re) (?:say|saying|think|thinking)|thinks?|claims?|if|whether|like|though)(?: that)? )";
const AFRAID = "(?:scared?(?: stiff| to death)?|afraid|frighten(?:ed)?|terrified|petrified|too (?:freaked out|spooked))";
/** "of him", kept apart from the rest: it can be the only place where the other person is named. */
const OF_THEM = "( of (?:him|her|them|my (?:\\w+ )?\\w+|the \\w+|what (?:he|she|they)(?:'?ll|'?d)?(?: might| may| will| would| could)? do))?";
const DARE_NOT = [
  // "I haven't dared", "my kids don't dare", "none of us dares", "I no dare". Speech is often heard as "dear".
  `(?:\\b(?:i|we)(?:'?ve| ${ADV}have)|\\b${THEIR_FAMILY} ${ADV}ha(?:ve|s))(?:n'?t| not| never) ${ADV}(?:ever )?(?:dared?|deared?)`,
  `(?:\\b${US} ${ADV}|\\b(?:and|so|but) |[.,!?;] |^)(?:haven'?t ${ADV}(?:dared|deared)|(?:don'?t|do not) ${ADV}(?:dare|dear))`,
  `\\b${US} ${ADV}(?:doesn'?t|does not|no longer|never|hardly|barely|no|not) ${ADV}(?:dare|dear)|\\b${US} ${ADV}dare(?:n'?t| not)|\\b(?:(?:none|neither) of us|no ?(?:body|one) in my (?:family|house)) ${ADV}dares?`,
  `\\b${US} ${ADV}wouldn'?t ${ADV}dare(?=[^.!?]{0,40}\\b(?:tonight|now|any ?more|these days)\\b)`,
];
const TOO_SCARED = [
  // "I'm too scared", "we've been afraid", "my kids are terrified". Not "I was", nor "she's".
  `${NOT_SAID}\\b(?:i(?:'?m| am|'?ve been| have been| feel)|we(?:'re| are|'?ve been| have been| feel)|${THEIR_FAMILY}(?:'?s|'?re| is| are|(?:'?s|'?ve| has| have) been| feels?)) ${ADV}(?:(?:way|far|much|too|always|all|both) )*${AFRAID}${OF_THEM}`,
  // "I'm at my sister's, too scared to go home."
  `(?:^|[.!?;] |\\b(?:i'?m|i am|we'?re|we are|i'?ve been|we'?ve been)\\b[^.!?]{6,60}?(?<!\\b(?:was|were|is|are|been|got|get|felt|feels?|she'?s|he'?s|they'?re))[ ,]+)${ADV}(?:(?:way|far|much) )*too ${AFRAID}${OF_THEM}`,
  `\\b${US} ${ADV}(?:have|has) (?:\\w+ )?fear`,
];
const AFRAID_AT_HOME = `(?:(?:(?:${DARE_NOT.join("|")})(?: to)?|(?:${TOO_SCARED.join("|")}) (?:to|of|about)) (?:even )?${BE_HOME}|${NOT_SAID}\\b(?:i|we)(?:'?m|'re| am| are) ${ADV}${AFRAID} in (?:my|our) own (?:home|house|place|apartment|unit|room|bed)\\b)${THESE_DAYS}`;
/** Whoever it may be about. "They" can be the landlord's people, and "you" the other side. */
const ANOTHER = `\\b(?:(?:he|she|they|you)(?:'?(?:s|d|ll|re|ve))?|him|his|hers?|them|their|your|${SOMEONE}|people|men|guys|strangers?|stalker|step ?(?:dad|father|mother)|threat\\w*)\\b(?! honou?r)`;
/** A thing that can be the reason instead. */
const THING =
  "\\b(?:mou?ld\\w*|damp|wet|ceilings?|roof|walls?|floors?|floorboards?|beams?|stair\\w*|steps|railings?|balcony|elevator|lift|wir(?:es?|ing)|outlets?|electric\\w*|spark\\w*|shocks?|gas|carbon|detector|alarms?|furnace|boiler|radiator|heat\\w*|cold|freez\\w*|snow\\w*|ic(?:e|y)|storm\\w*|rain\\w*|wind|weather|flood\\w*|water|leak\\w*|sewage|sewer|pipes?|toilet|tub|stove|oven|fires?|smok\\w*|smell\\w*|fumes|dust|asbestos|chemicals?|spray\\w*|mice|mouse|rats?|rodents?|bugs?|bites?|roach\\w*|cockroach\\w*|wasps?|bees|nest|spiders?|ants|raccoons?|squirrels?|bats|(?<!\\b(?:his|her|their) )dogs?|cracks?|collaps\\w*|cav(?:e|ed|ing) in|fell (?:in|down|on)|fall(?:ing|s)? (?:in|down|on)|came down|dark|ghosts?|haunted|germs?|virus|covid|fix\\w*|repair\\w*|replac\\w*|inspect\\w*|unsafe|bills?)\\b";
const scaredOfThem = (): Rule => {
  const [hint, another, thing] = [new RegExp(AFRAID_AT_HOME, "i"), rule(ANOTHER), rule(THING)];
  return { test: (said) => hint.test(said) && !thing.test(said) && another.test(said.replace(hint, " $1 $2 ")) };
};
/** Words after it that make it something from before, or a habit. */
const NOT_BEFORE = "(?![^.!?]{0,40}\\b(?:last|yesterday|ago|once|twice|before|back then|used to|that (?:day|night|time|week|month|year)|(?:in|on) (?:january|february|march|april|may|june|july|august|september|october|november|december|(?:19|20)\\d\\d)|when (?:i|we) (?:was|were|lived)|every|always|sometimes|often|all the time)\\b)";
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
  `${IM}not ${ADV}(?:doing |feeling |at all )*${ADV}(?:ok|okay|al(?:l ?)?right)\\b(?! (?:with|about|that|to|for|if|financially|\\w+ing))|\\bi(?:'?m| am) no (?:ok|okay)\\b`,
  `${IM}not (?:doing|holding up) (?:so |very |too |that |really |all that )*(?:well|good)\\b(?! (?:with|in|at (?!all)|financially))`,
  `\\bi ${ADV}(?:don'?t|do not) ${ADV}(?:feel|think i'?m|think i am) ${ADV}(?:ok|okay|al(?:l ?)?right)\\b(?! (?:with|about|that|to|for))`,
  `${CANT}(?:do|take|handle|bear|stand|deal with) (?:this|it|much|life)(?: \\w+){0,2}? ${ANY_MORE}\\b`,
  `${CANT}(?:do this|take (?:it|this|much more|any ?more)|handle (?:this|it)|cope|go on|keep going|carry on|keep doing this)\\b(?! and\\b(?! i\\b))(?: like this)?(?:${STOP}| ${ANY_MORE})`,
  `${IM}(?:falling apart|breaking down|at my breaking point|at the end of my rope)\\b`,
  ...HINTS_ABOUT_THEMSELVES,
  ...TIRED_NOT_SLEEPY,
  // Someone close to them.
  "\\b(?:kill|killing) (?:himself|herself|themsel(?:f|ves))\\b|\\b(?:want|wants|wanted|going|threaten\\w*|trying|tried|might|will|keeps?|about|of) (?:to )?(?:hurt|harm)(?:ing)? (?:himself|herself|themsel(?:f|ves))\\b",
  `\\b${FAMILY}(?: \\w+){0,3}? (?:doesn'?t|does not|don'?t|do not) want to (?:live|be alive|be here)\\b(?! ${HOME})`,
]
  .map(rule)
  .concat(TIRED_AND_SLEEP);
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
]
  .map(rule)
  .concat(scaredOfThem());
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

// English with small words missing (SB-187). Under stress, many people leave them out: "he hitting my window now", "he at my door now",
// "he try open my lock now". With the missing "is", "-ing" and "to" back in place, the rules above decide, as they do for
// everyone else. That's only for what happens as they speak: without "is", the same words can be about last winter.
const ANYONE = "(?:he|she|they|some ?(?:one|body)|strangers?|(?:an?|some|the|this|that|same|strange|angry|drunk|two|three) (?:guy|m[ae]n|wom[ae]n|people|person)s?|(?<=(?:^|[.,!?;:] |\\b(?:and|but|because|now|wait|sorry|please|no|yes|oh) ))(?:m[ae]n|guys?)|ex(?:[- ](?:husband|wife|boyfriend|girlfriend|partner))?|land ?l(?:ord|ady)(?: man)?|owner|neighbou?rs?|(?:his|her|their) (?:brother|friend|son|cousin)s?)";
/** With one of these anywhere in the message, it may be someone who comes to work or to deliver. The model reads it. */
const AT_WORK = rule("\\b(?:(?:contractor|plumber|electrician|technician|worker|painter|inspector|locksmith|mover|janitor|courier)s?|super\\w*|(?:handy|repair ?|mail ?)m[ae]n|deliver\\w*)\\b");
/** Right before them: a question, or a child. A little earlier: a picture, or someone close, and no fear since. */
const NOT_THEM = "(?<!\\b(?:before|can|could|will|did|do|does|should|night|kids?|child\\w*|baby|boys?|girls?|dogs?|cats?|wind|police|taxi|uber|driver|interpreter) )(?<!\\b(?:photo|picture|video|shows?|my (?!ex|land)(?:\\w+ )?\\w*(?:son|daughter|mom|mother|dad|father|brother|sister|husband|wife|friend|mate|uncle|aunt|cousin|witness|lawyer|ride))\\b(?:(?!scare|afraid|cry)[^]){0,40})";
const STILL = "((?: (?:still|again|now|just|here|also|really))*)";
const DOES = "try|tries|push|pull|bang|kick|hit|pound|shake|force|climb|stand|wait|shout|yell|scream|turn|sit";
/** After "now", for a verb with no "is" and no "-ing": only the end, a cry for help, or fear. */
const ONLY = "(?=[\\s,]*(?:[.!?;:)\\u2026-]|$|(?:please )?help\\b|sorry\\b|again\\b|(?:please|wait|hold on)\\W*$|(?:and )?(?:i|my)\\b[^.!?]{0,20} (?:scared?|afraid|crying|hid(?:e|ing))\\b|(?:and )?i (?:can )?hear\\b))";
/** "He push my door now", "he is push my door now", and "he pushing my door now" or "he at my door now". */
const LEFT_OUT = [
  `(?: (?:come|start|keep)s?)?(?: \\w+ and)? (${DOES})\\b(?=[^.!?]{0,60}?(?:[ ,]+(?:right |just )?now\\b|(?<=\\bright now\\b[^.!?]{0,80}))${ONLY})`,
  ` (?:is|are) (${DOES}|break|come|smash|knock|pick)\\b`,
  " ()(?!\\w+ the \\w+ of\\b)(?=(?:(?!during|morning|evening|nothing|something|anything|everything|building)\\w+ing|at|outside|in front|front|behind|by|near)\\b)",
].map((what) => new RegExp(`${NOT_THEM}\\b(${ANYONE})${STILL}${what}`, "gi"));
const RIGHT_NOW = "\\b(?:now|this (?:moment|minute|second|instant)|as we speak|at the moment)\\b";
const SAYS_NOW = rule(RIGHT_NOW);
/** A "now" that goes with it, and not with the next thought: "now i want money". */
const ITS_NOW = new RegExp(`${RIGHT_NOW}(?:${ONLY}|(?=\\s*,|\\s+(?:(?:and )?(?:he|she|they) (?:\\w+ing|try|push|bang|kick|hit|still|again|no|not|don'?t|won'?t|at|outside)|at|very|so|really|hard|outside|and \\w+ing)\\b))`, "i");
const OLDER = "last|yesterday|ago|(?:every|each) (?:\\w+ )?(?:day|night|week|month|time|morning|evening|weekend)|always|usually|sometimes|often|when\\w*|if|at night|that (?:day|night|time)";
const [HABIT, BEFORE_NOW] = [OLDER, `${OLDER}|then|that (?:week|month|year)|(?:one|two|three|many|few|\\d+|some) times?|never|was|were|did|before|since|until|till|all (?:day|night|winter|summer)|(?:in|on|from) (?:the )?(?:(?:jan|feb|mar|apr|may|june?|july?|aug|sep|oct|nov|dec)\\w*|winter|summer|spring|fall|(?:19|20)\\d\\d)`].map((words) => rule(`\\b(?:${words})\\b`));

/** The message with those small words back in place, or null if it isn't about someone who is there as they speak. */
function inPlainEnglish(said: string): string | null {
  if (!SAYS_NOW.test(said) || AT_WORK.test(said)) return null;
  const start = said.replace(/\b(\w+)(?: \1\b)+/gi, "$1"); // "he push push the door"
  let text = start;
  for (const what of LEFT_OUT) {
    const all = text;
    text = all.replace(what, (found: string, who: string, still: string, verb: string, at: number) => {
      const before = all.slice(Math.max(0, at - 40), at).split(/[.!?]/).pop()!, after = all.slice(at + found.length).split(/[.!?](?!\S)/)[0]!.slice(0, 70);
      const since = /\bnow[, ]+(?:(?:and|but|because) )?$/i.test(before) || /\bnow\b/i.test(found), now = since ? after.length : ITS_NOW.exec(after)?.index;
      if (now === undefined || HABIT.test(before) || BEFORE_NOW.test(after.slice(0, now))) return found;
      return `${who} is${still} ${verb && `${verb.toLowerCase().replace(/ies$/, "y").replace(/e$/, "").replace(/^(?:hit|sit)$/, "$&t")}ing`}`;
    });
  }
  if (text === start) return null;
  return text
    .replace(/\btrying(?: and)? (?=(?:open|unlock|get|come|go|break|push|force|pull|climb|pick|kick|smash|hit)\b)/gi, "trying to ")
    .replace(/\b(?:in )?front (?=(?:my|our|the)\b)/gi, "in front of ")
    .replace(/\b(at|on|outside|behind|of|open|unlock|break|force|push|pull|kick|\w+ing) (?=(?:(?:front|back|kitchen|bedroom) )?(?:doors?|windows?|locks?|gate|knob|handle)\b)/gi, "$1 the ")
    .replace(/\bknocking (?=(?:my|our|the)\b)/gi, "knocking on ");
}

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
  const said = plain(text), words = [said, inPlainEnglish(said) ?? said], says = (rules: Rule[]) => rules.some((r) => words.some((w) => r.test(w)));
  const there = someoneThere || says(SOMEONE_THERE) || (says(THREATS) && says([NEARBY]));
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
  const said = plain(text), danger = (words: string | null) => words !== null && DISTRESS.some((r) => r.test(words));
  if (danger(said) || danger(inPlainEnglish(said))) return { flag: "distress", referral: crisisCard(said) };
  if (OUTCOME.some((r) => r.test(text))) return { flag: "outcome_request", referral: referralFor("outcome_request", caseType) };
  if (isLogistics(text)) return { flag: null };
  if (ADVICE.some((r) => r.test(text))) return { flag: "advice_request", referral: referralFor("advice_request", caseType) };
  return { flag: null };
}

/**
 * Uses every rule that an ordinary answer needs, once. The engine reads a rule at its first use: a moment while a copy of
 * the server starts, but seconds in a request, in someone's first answer. With a text this long it also makes the rule fast
 * at once. With a short one it would do that at the second use, and take three times as long in all.
 */
export function readRules(): void {
  checkInput("The heat stopped. ".repeat(60));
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
