// The hearing logic: plain code, no model calls. It walks the case type's question bank
// in its listed order, leaves out what the person has already answered, decides who speaks
// and what the user's next turn is, fills each line from the approved case facts, and ends
// the round at closing or at the turn limit.
// Its state is rebuilt from the saved turns every time, so a retried request gives
// the same answer.
import {
  LIMITS,
  TIME_LIMITS_SEC,
  type AiStep,
  type CaseFacts,
  type GuardFlag,
  type NextTurn,
  type Phase,
  type RoundState,
  type Turn,
} from "../../api/contract.ts";
import { getBank, poolOf, sequenceOf, type Bank, type BankItem } from "./bank.ts";
import { checkInput, checkReply, GUARD_LINES, referralFor, safeLine } from "./guard.ts";
import { datesOnFile, type DatesOnFile } from "./on-file.ts";
import { asksAgain, asksNothing, clauses, exhibitNumbers, holdsAnswer, saysOfExhibit, sentences } from "./text.ts";

type Reply = AiStep["replies"][number];

/** A question the person has already answered, and the line to ask in its place when the exhibit number is missing. */
export type Answered = { id: string; ask?: BankItem };

/**
 * What the model decided for this turn, when it was asked (replies.ts). Without
 * choices the hearing runs on code alone.
 */
export type TurnChoices = {
  /** Questions still to come that the person has already answered (SB-126). */
  answered?: Answered[];
  /** A bank followup to ask before moving on, because the answer missed the question. */
  followup?: BankItem;
  /** The landlord's answer to the tenant's question, already checked and cut to length. */
  landlordAnswer?: string;
  /** The landlord's positions, picked from the bank to fit the facts. */
  positions?: BankItem[];
  /** The dates those positions can name, from the events that say so (SB-131). */
  dates?: DatesOnFile;
  /** What the model's input check found, for a message the rules let through. */
  flag?: GuardFlag;
  /** Whether they have a question before the start, when their words leave it open (SB-133). */
  asksBack?: boolean;
};

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "2026-11-03" becomes "November 3, 2026". */
export function spokenDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** Exhibit numbers a speaker has said ("Exhibit 3", "exhibit #4"): the user's, unless told otherwise. */
export function mentionedExhibits(turns: Turn[], speaker: Turn["speaker"] = "user"): Set<number> {
  return new Set(turns.filter((t) => t.speaker === speaker).flatMap((t) => exhibitNumbers(t.text)));
}

/** What a question about an exhibit is after, by its slot in the bank. */
const EXHIBIT_SLOTS: Record<string, "date" | "maker"> = { "exhibit.withoutDate": "date", "exhibit.withoutMaker": "maker" };
const asksOfExhibit = (item: BankItem) => Object.values(item.slots).map((field) => EXHIBIT_SLOTS[field]).find(Boolean);

/**
 * The exhibit to ask about, lowest number first: one the user hasn't mentioned and the adjudicator
 * hasn't asked about, else any the adjudicator hasn't asked about, else the first one. So "Who made
 * Exhibit 3?" follows "What is the date on Exhibit 2?", which already asked for a date. One whose date
 * (or maker) the user has given isn't asked about again, and undefined means nothing is left to ask.
 */
function pickExhibit(exhibits: number[], turns: Turn[], what: "date" | "maker"): number | undefined {
  const said = mentionedExhibits(turns);
  const asked = mentionedExhibits(turns, "adjudicator");
  const answers = turns.filter((t, i) => t.speaker === "user" && !stopped(turns, i)).map((t) => sentences(t.text).filter((s) => !s.endsWith("?")));
  const open = [...exhibits].sort((a, b) => a - b).filter((n) => !answers.some((words) => saysOfExhibit(what, n, words)));
  return open.find((n) => !said.has(n) && !asked.has(n)) ?? open.find((n) => !asked.has(n)) ?? open[0];
}

/** Whether the guard stopped the user's message at `i`: the line after one of those has no question ID. */
export const stopped = (turns: Turn[], i: number) => turns[i + 1]?.speaker === "adjudicator" && !turns[i + 1].questionId;

function slotValue(field: string, facts: CaseFacts, turns: Turn[], dates: DatesOnFile): string | undefined {
  switch (field) {
    case "details.fileNumber":
      return facts.details.fileNumber?.trim() || undefined;
    case "details.unitAddress":
      return facts.details.unitAddress?.trim() || undefined;
    case "details.tenantName":
      return facts.details.tenantName?.trim() || undefined;
    case "details.landlordName":
      return facts.details.landlordName?.trim() || undefined;
    case "details.plaintiffName":
      return facts.details.plaintiffName?.trim() || undefined;
    case "details.defendantName":
      return facts.details.defendantName?.trim() || undefined;
    case "timeline.told.date":
      return dates.told && spokenDate(dates.told);
    case "timeline.fixed.date":
      return dates.fixed && spokenDate(dates.fixed);
    case "exhibit.withoutDate":
    case "exhibit.withoutMaker": {
      const n = pickExhibit(facts.exhibits.map((e) => e.number), turns, EXHIBIT_SLOTS[field]);
      return n === undefined ? undefined : String(n);
    }
    default:
      return undefined;
  }
}

/** The line as spoken: slots filled from the facts, or the fallback if any value is missing. */
export function fillLine(item: BankItem, facts: CaseFacts, turns: Turn[], dates = datesOnFile(facts)): string {
  let text = item.text;
  for (const [name, field] of Object.entries(item.slots)) {
    const value = slotValue(field, facts, turns, dates);
    if (value === undefined) return item.fallback ?? item.text.replace(/\{[A-Za-z]+\}/g, "").trim();
    // A value that already ends a sentence ("Example Property Management Ltd.") takes the
    // place of the template's own period, so a line never reads "Ltd..". A comma or a
    // question mark after it stays, as in "Ltd.," or "Ltd.?". A replacer function also
    // keeps "$" in a value from being read as a replacement pattern.
    const slot = new RegExp(`\\{${name.replace(/[^A-Za-z0-9_]/g, "")}\\}(\\.?)`, "g");
    text = text.replace(slot, (_match, period: string) => value + (period && /[.!?]$/.test(value) ? "" : period));
  }
  return text;
}

function toReply(item: BankItem, facts: CaseFacts, turns: Turn[], dates?: DatesOnFile): Reply {
  return { speaker: item.speaker, text: fillLine(item, facts, turns, dates), questionId: item.id };
}

/** A line already said, in the same words. */
const sameLine = (item: BankItem, said: Turn): Reply => ({ speaker: item.speaker, text: said.text, questionId: item.id });

/**
 * The other side in code, used when the model doesn't pick. LTB T6: when the landlord was
 * first told, then either the date it was fixed (only when an event says so) or that they
 * booked someone quickly; positions that accuse the tenant are left for the model to choose
 * with care. Small Claims: when the plaintiff first raised it, and that the defendant tells
 * it differently.
 */
export function pickPositions(bank: Bank, dates: DatesOnFile): BankItem[] {
  const pool = new Map(poolOf(bank, "position").map((i) => [i.id.split(".").at(-1)!, i]));
  if (bank.caseType === "SMALL_CLAIMS") {
    return [pool.get("first_contact"), pool.get("disputes_events")].filter((i): i is BankItem => i !== undefined);
  }
  return [pool.get("first_told"), dates.fixed ? pool.get("fixed_on") : pool.get("booked_quickly")].filter(
    (i): i is BankItem => i !== undefined,
  );
}

function nextTurnInfo(expects: NextTurn) {
  return { turn: expects, timeLimitSec: TIME_LIMITS_SEC[expects] };
}

/**
 * Lines from `start` in the bank's order, up to and including the first one that
 * waits for the user. A question the person has already answered is left out, and the
 * adjudicator says so once, before a question they do ask. After the landlord's side
 * begins, the landlord's positions follow. Past the last line, the round is done.
 */
function stepFrom(
  bank: Bank,
  start: number,
  facts: CaseFacts,
  turns: Turn[],
  lead: Reply[] = [],
  { positions, dates = datesOnFile(facts), answered = [] }: TurnChoices = {},
): AiStep {
  const sequence = sequenceOf(bank);
  const replies = [...lead];
  const aside = poolOf(bank, "aside").find((a) => !a.repliesTo && !turns.some((t) => t.questionId === a.id));
  let leftOut = false;
  let phase: Phase = sequence[Math.min(start, sequence.length - 1)].phase as Phase;
  for (let i = start; i < sequence.length; i++) {
    const done = sequence[i].answeredBy && answered.find((a) => a.id === sequence[i].id);
    if (done && !done.ask) {
      leftOut = true;
      continue;
    }
    // They've already said it about every exhibit in the case.
    const about = asksOfExhibit(sequence[i]);
    if (about && facts.exhibits.length && pickExhibit(facts.exhibits.map((e) => e.number), turns, about) === undefined) continue;
    const item = (done && done.ask) || sequence[i];
    phase = item.phase as Phase;
    if (leftOut && aside && item.kind === "question" && item.phase === aside.phase) replies.push(toReply(aside, facts, turns));
    leftOut = false;
    replies.push(toReply(item, facts, turns));
    const startsLandlordSide = item.phase === "respondent_case" && sequence[i - 1]?.phase !== "respondent_case";
    if (startsLandlordSide) for (const p of positions ?? pickPositions(bank, dates)) replies.push(toReply(p, facts, turns, dates));
    if (item.expects !== "none") {
      return { replies, phase, next: nextTurnInfo(item.expects), roundDone: false, guard: null };
    }
  }
  return { replies, phase: "closing", next: null, roundDone: true, guard: null };
}

/** Each line's place in the hearing's order. A line asked instead of another takes that one's place. */
function placesOf(bank: Bank): Map<string, number> {
  const places = new Map(sequenceOf(bank).map((item, i) => [item.id, i]));
  for (const { id, insteadOf } of bank.items) {
    const place = insteadOf === undefined ? undefined : places.get(insteadOf);
    if (place !== undefined) places.set(id, place);
  }
  return places;
}

/** Where the hearing is: the line after the last one said that has a place in the order. */
function cursorFrom(bank: Bank, turns: Turn[]): number {
  const places = placesOf(bank);
  for (let t = turns.length - 1; t >= 0; t--) {
    const place = places.get(turns[t].questionId ?? "");
    if (place !== undefined) return place + 1;
  }
  return 0;
}

/** The last line said that has a place in the order, and its words: what the user was answering. */
export function lastAsked(bank: Bank, turns: Turn[]): { item: BankItem; said: Turn } | undefined {
  const places = placesOf(bank);
  const said = turns.findLast((t) => places.has(t.questionId ?? ""));
  return said && { item: bank.items.find((i) => i.id === said.questionId)!, said };
}

/** Whether a followup was just asked, so this answer moves the hearing on whatever it says. */
export function justFollowedUp(bank: Bank, turns: Turn[]): boolean {
  const followups = new Set(poolOf(bank, "followup").map((i) => i.id));
  const since = turns.slice(turns.findLastIndex((t) => t.speaker === "user") + 1);
  return since.some((t) => followups.has(t.questionId ?? ""));
}

/** The questions still to come that can be left out once the person has answered them. */
export function canLeaveOut(bank: Bank, turns: Turn[]): BankItem[] {
  return sequenceOf(bank).slice(cursorFrom(bank, turns)).filter((i) => i.answeredBy);
}

/**
 * What the person has said in their own side so far, sentence by sentence, each with the line it
 * answered. Their questions aren't part of it, and neither is a message the guard stopped.
 */
export function ownWords(bank: Bank, turns: Turn[]): { text: string; asked: string }[] {
  const items = new Map(bank.items.map((i) => [i.id, i]));
  const words: { text: string; asked: string }[] = [];
  let phase: BankItem["phase"] = "roll_call";
  let asked = "";
  turns.forEach((t, i) => {
    const item = items.get(t.questionId ?? "");
    if (item && item.phase !== "any") phase = item.phase;
    if (item && item.expects !== "none") asked = t.text;
    if (t.speaker !== "user" || phase !== "applicant_case" || stopped(turns, i)) return;
    for (const text of clauses(t.text)) if (!text.endsWith("?")) words.push({ text, asked });
  });
  return words;
}

/**
 * How many questions were left out because the person had already answered them, for the score: the
 * ones between two lines that were said, when the person's words before that hold the answer. A round
 * that starts at a later part, ends early or runs into the turn limit leaves lines out too, and none
 * of those count. `exhibits` are the numbers of the exhibits in the case.
 */
export function countLeftOut(bank: Bank, turns: Turn[], exhibits: number[]): number {
  const sequence = sequenceOf(bank);
  const places = placesOf(bank);
  let count = 0;
  let last: number | undefined;
  turns.forEach((t, i) => {
    const place = places.get(t.questionId ?? "");
    if (place === undefined) return;
    const between = last === undefined ? [] : sequence.slice(last + 1, place);
    last = place;
    if (!between.length || !between.every((q) => q.answeredBy || asksOfExhibit(q))) return;
    const before = turns.slice(0, i);
    const said = ownWords(bank, before).map((w) => w.text);
    count += between.filter((q) => {
      const about = asksOfExhibit(q);
      if (about) return exhibits.length > 0 && pickExhibit(exhibits, before, about) === undefined;
      return [said.join(" "), ...said].some((words) => holdsAnswer(q.text, words));
    }).length;
  });
  return count;
}

// The words people use to say they have no question: "No, thank you. That's all." Any other word
// means there's more to hear, so "No, that's not true, you never came" still gets an answer.
const NO_QUESTION_WORDS =
  "no nope none nothing dont do not i we have a any further other more questions question to ask for from " +
  "the landlord landlords representative defendant them him her me now at this time right moment today really " +
  "thank you thanks thats that is all it your sir maam um uh";
const DECLINES = /\b(?:no|nope|none|nothing|don[’']?t|do not|not (?:really|now|right now|today|at)|that(?:[’']?s| is) (?:all|it))\b/i;

/** Whether a message has no words but these, and "Your Honour". */
function onlyUses(vocabulary: string, text: string): boolean {
  const known = new Set(vocabulary.split(" "));
  const words = text.toLowerCase().replace(/[’']/g, "").match(/[a-z0-9]+/g) ?? [];
  return words.every((w) => known.has(w) || /^honou?r$/.test(w));
}

/** Whether someone invited to question the other side only says they have no question (SB-127). */
export function hasNoQuestion(text: string): boolean {
  return !text.includes("?") && DECLINES.test(text) && onlyUses(NO_QUESTION_WORDS, text);
}

// Before the start, people also say they're ready: "No, I understand. Let's start."
const READY_WORDS = `${NO_QUESTION_WORDS} yes yeah yep nah ok okay alright good fine great clear set ready im am think so got understand understood lets we can go ahead get going start started begin proceed`;
const READY = /\b(?:ready|ok(?:ay)?|alright|good|fine|great|clear|all set|understand|understood|got it|go ahead|proceed|(?:let[’']?s|can) (?:go|get|start|begin))\b/i;
const YES_WORDS = "yes yeah yep yup i do have ive got a one two few couple of just quick question questions actually please um uh your sir maam";
const YES = /\b(?:yes|yeah|yep|yup|i do|questions?)\b/i;
// How a question starts when nobody typed the question mark.
const ASKS =
  /^(?:(?:um+|uh+|well|so|ok(?:ay)?|hi|sorry|yes|yeah|no|not really|but|and|just)[,.]?\s+)*(?:how|what|when|where|which|who|why|can|could|may|do|does|is|are|am|will|would|should)\b|\bwondering\b/i;

/**
 * Whether they have a question before the start (SB-133). A question mark or "Yes, I do" says so, and
 * "No, I'm ready" says not. Anything else is for the model to say: undefined.
 */
export function asksBack(text: string): boolean | undefined {
  if (text.includes("?") || (YES.test(text) && onlyUses(YES_WORDS, text))) return true;
  return (DECLINES.test(text) || READY.test(text)) && onlyUses(READY_WORDS, text) ? false : undefined;
}

/** The adjudicator's line for when that question is answered with one of their own, if the bank has one. */
export const replyTo = (bank: Bank, asked?: BankItem): BankItem | undefined =>
  asked && poolOf(bank, "aside").find((a) => a.repliesTo === asked.id);

/** Every line is checked before it's sent; a blocked one becomes a safe line in the same role. */
function guarded(step: AiStep): AiStep {
  return {
    ...step,
    replies: step.replies.map((r) => (checkReply(r.text).allowed ? r : { ...r, text: safeLine(r.speaker) })),
  };
}

/** The adjudicator opens the round at roll call, or at `startPhase` to practise one part. */
export function openRound(facts: CaseFacts, opts: { startPhase?: Phase } = {}): AiStep {
  const bank = getBank(facts.caseType);
  const sequence = sequenceOf(bank);
  const start = opts.startPhase ? Math.max(0, sequence.findIndex((i) => i.phase === opts.startPhase)) : 0;
  return guarded(stepFrom(bank, start, facts, []));
}

/**
 * One user turn. `round.turns` are the saved turns before this one; `userText` is the
 * user's masked answer. The rule guard runs on both sides; the model's checks, followups and
 * wording join in later tickets.
 */
export function turn(facts: CaseFacts, round: RoundState, userText: string, choices: TurnChoices = {}): AiStep {
  const bank = getBank(facts.caseType);
  const sequence = sequenceOf(bank);
  const turns: Turn[] = [...round.turns, { seq: round.turns.length + 1, speaker: "user", text: userText }];
  const userTurns = turns.filter((t) => t.speaker === "user").length;
  const cursor = cursorFrom(bank, round.turns);

  if (cursor >= sequence.length) {
    return { replies: [], phase: "closing", next: null, roundDone: true, guard: null };
  }

  // The guard sees the user's words first. Distress pauses the round with the crisis
  // card. A request for advice or a prediction gets a refusal in role, the referral
  // card, and the same question again, so the hearing picks up where it was.
  const ruled = checkInput(userText, facts.caseType);
  const check = ruled.flag
    ? ruled
    : { flag: choices.flag ?? null, referral: referralFor(choices.flag ?? null, facts.caseType) };
  const last = lastAsked(bank, round.turns);
  const asked = last?.item;
  // The same question again, in the same words.
  const again = last && sameLine(last.item, last.said);
  // An injection attempt is logged and ignored: the hearing carries on as usual.
  if (check.flag && check.flag !== "injection" && asked && again && asked.expects !== "none") {
    const phase = asked.phase as Phase;
    const next = nextTurnInfo(asked.expects);
    const lines = GUARD_LINES[facts.caseType] ?? GUARD_LINES.LTB_T6;
    const lead = check.flag === "distress" ? lines.pause : check.flag === "off_topic" ? lines.offTopic : lines.noAdvice;
    const replies: Reply[] =
      check.flag === "distress"
        ? [{ speaker: "adjudicator", text: lead }]
        : [{ speaker: "adjudicator", text: lead }, again];
    return guarded({ replies, phase, next, roundDone: false, guard: check.flag, referral: check.referral });
  }

  if (userTurns >= LIMITS.userTurnsPerRound) {
    const end = sequence[sequence.length - 1];
    return guarded({ replies: [toReply(end, facts, turns)], phase: "closing", next: null, roundDone: true, guard: check.flag });
  }

  // They didn't hear it: the last question again, whether that was the hearing's next one or a followup (SB-133).
  const heard = round.turns.findLast((t) => t.questionId);
  const line = heard && bank.items.find((i) => i.id === heard.questionId);
  if (asked && line && line.expects !== "none" && asksAgain(userText)) {
    return guarded({ replies: [sameLine(line, heard)], phase: asked.phase as Phase, next: nextTurnInfo(line.expects), roundDone: false, guard: null });
  }

  // The answer missed the question: ask the followup, and stay on the same question. "Let me ask that
  // again" asks nothing itself, so the question follows it (SB-126).
  if (choices.followup && asked && again && asked.expects !== "none") {
    const repeats = asksNothing(choices.followup.text);
    return guarded({
      replies: [toReply(choices.followup, facts, turns), ...(repeats ? [again] : [])],
      phase: asked.phase as Phase,
      next: nextTurnInfo(repeats ? asked.expects : "answer"),
      roundDone: false,
      guard: check.flag,
    });
  }

  const lead: Reply[] = [];
  // They have a question before the start: the adjudicator says when that comes, and the hearing starts (SB-133).
  const reply = replyTo(bank, asked);
  if (reply && !check.flag && (asksBack(userText) ?? choices.asksBack ?? ASKS.test(userText))) lead.push(toReply(reply, facts, turns));

  // The user just asked the landlord a question: the landlord answers first. "No questions" needs no answer.
  const hasQuestion = asked?.expects === "question" && !hasNoQuestion(userText);
  if (hasQuestion && choices.landlordAnswer) {
    lead.push({ speaker: "other_side", text: choices.landlordAnswer });
  } else if (hasQuestion) {
    const used = new Set(round.turns.map((t) => t.questionId));
    const answers = poolOf(bank, "answer");
    const answer = answers.find((a) => !used.has(a.id)) ?? answers[0];
    if (answer) lead.push(toReply(answer, facts, turns));
  }

  return guarded({ ...stepFrom(bank, cursor, facts, turns, lead, choices), guard: check.flag });
}
