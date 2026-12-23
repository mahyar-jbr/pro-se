// The hearing logic: plain code, no model calls. It walks the case type's question bank
// in its listed order, decides who speaks and what the user's next turn is, fills each line
// from the approved case facts, and ends the round at closing or at the turn limit.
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
import { checkInput, checkReply, crisisCard, GUARD_LINES, referralFor, safeLine } from "./guard.ts";

type Reply = AiStep["replies"][number];

/**
 * What the model decided for this turn, when it was asked (replies.ts). Without
 * choices the hearing runs on code alone.
 */
export type TurnChoices = {
  /** A bank followup to ask before moving on, because the answer missed the question. */
  followup?: BankItem;
  /** The landlord's answer to the tenant's question, already checked and cut to length. */
  landlordAnswer?: string;
  /** The landlord's positions, picked from the bank to fit the facts. */
  positions?: BankItem[];
  /** What the model's input check found, for a message the rules let through. */
  flag?: GuardFlag;
  /** The model heard that someone is a danger to them right now, so the crisis card shows 9-1-1 first (SB-158). */
  someoneThere?: boolean;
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

/** Exhibit numbers the user has said ("Exhibit 3", "exhibit #4"). */
export function mentionedExhibits(turns: Turn[]): Set<number> {
  const said = new Set<number>();
  for (const t of turns) {
    if (t.speaker !== "user") continue;
    for (const m of t.text.matchAll(/\bexhibit\s*#?\s*(\d+)/gi)) said.add(Number(m[1]));
  }
  return said;
}

/** An exhibit the user hasn't mentioned yet, lowest number first; else the first one. */
function pickExhibit(facts: CaseFacts, turns: Turn[]): number | undefined {
  const said = mentionedExhibits(turns);
  const numbers = facts.exhibits.map((e) => e.number).sort((a, b) => a - b);
  return numbers.find((n) => !said.has(n)) ?? numbers[0];
}

function slotValue(field: string, facts: CaseFacts, turns: Turn[]): string | undefined {
  const dates = facts.events.map((e) => e.date).sort();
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
    case "timeline.first.date":
      return dates.length ? spokenDate(dates[0]) : undefined;
    case "timeline.last.date":
      return dates.length ? spokenDate(dates[dates.length - 1]) : undefined;
    case "exhibit.number": {
      const n = pickExhibit(facts, turns);
      return n === undefined ? undefined : String(n);
    }
    default:
      return undefined;
  }
}

/** The line as spoken: slots filled from the facts, or the fallback if any value is missing. */
export function fillLine(item: BankItem, facts: CaseFacts, turns: Turn[]): string {
  let text = item.text;
  for (const [name, field] of Object.entries(item.slots)) {
    const value = slotValue(field, facts, turns);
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

function toReply(item: BankItem, facts: CaseFacts, turns: Turn[]): Reply {
  return { speaker: item.speaker, text: fillLine(item, facts, turns), questionId: item.id };
}

/**
 * The other side in code, used when the model doesn't pick. LTB T6: the date the landlord
 * was first told, then either the date it was fixed (only when the last event says so) or
 * that they booked someone quickly; positions that accuse the tenant are left for the model
 * to choose with care. Small Claims: when the plaintiff first raised it, and that the
 * defendant tells it differently.
 */
export function pickPositions(bank: Bank, facts: CaseFacts): BankItem[] {
  const pool = new Map(poolOf(bank, "position").map((i) => [i.id.split(".").at(-1)!, i]));
  if (bank.caseType === "SMALL_CLAIMS") {
    return [pool.get("first_contact"), pool.get("disputes_events")].filter((i): i is BankItem => i !== undefined);
  }
  const sorted = [...facts.events].sort((a, b) => a.date.localeCompare(b.date));
  const last = sorted.at(-1)?.what ?? "";
  const fixed = /\b(fixed|repaired|works again|working again|restored)\b/i.test(last);
  return [pool.get("first_told"), fixed ? pool.get("fixed_on") : pool.get("booked_quickly")].filter(
    (i): i is BankItem => i !== undefined,
  );
}

function nextTurnInfo(expects: NextTurn) {
  return { turn: expects, timeLimitSec: TIME_LIMITS_SEC[expects] };
}

/**
 * Lines from `start` in the bank's order, up to and including the first one that
 * waits for the user. After the landlord's side begins, the landlord's positions
 * follow. Past the last line, the round is done.
 */
function stepFrom(
  bank: Bank,
  start: number,
  facts: CaseFacts,
  turns: Turn[],
  lead: Reply[] = [],
  positions?: BankItem[],
): AiStep {
  const sequence = sequenceOf(bank);
  const replies = [...lead];
  let phase: Phase = sequence[Math.min(start, sequence.length - 1)].phase as Phase;
  for (let i = start; i < sequence.length; i++) {
    const item = sequence[i];
    phase = item.phase as Phase;
    replies.push(toReply(item, facts, turns));
    const startsLandlordSide = item.phase === "respondent_case" && sequence[i - 1]?.phase !== "respondent_case";
    if (startsLandlordSide) for (const p of positions ?? pickPositions(bank, facts)) replies.push(toReply(p, facts, turns));
    if (item.expects !== "none") {
      return { replies, phase, next: nextTurnInfo(item.expects), roundDone: false, guard: null };
    }
  }
  return { replies, phase: "closing", next: null, roundDone: true, guard: null };
}

/** Where the hearing is: the line after the last sequence line already said. */
function cursorFrom(bank: Bank, turns: Turn[]): number {
  const sequence = sequenceOf(bank);
  const index = new Map(sequence.map((item, i) => [item.id, i]));
  for (let t = turns.length - 1; t >= 0; t--) {
    const id = turns[t].questionId;
    if (id && index.has(id)) return index.get(id)! + 1;
  }
  return 0;
}

/** The last sequence line said, so we know what the user was answering. */
export function lastAsked(bank: Bank, turns: Turn[]): BankItem | undefined {
  const byId = new Map(sequenceOf(bank).map((i) => [i.id, i]));
  for (let t = turns.length - 1; t >= 0; t--) {
    const id = turns[t].questionId;
    if (id && byId.has(id)) return byId.get(id);
  }
  return undefined;
}

// The words people use to say they have no question: "No, thank you. That's all." Any other word
// means there's more to hear, so "No, that's not true, you never came" still gets an answer.
const NO_QUESTION_WORDS = new Set(
  (
    "no nope none nothing dont do not i we have any further other more questions question to ask for from " +
    "the landlord landlords representative defendant them him her me now at this time right moment today really " +
    "thank you thanks thats that is all it your sir maam um uh"
  ).split(" "),
);
const DECLINES = /\b(?:no|nope|none|nothing|don[’']?t|do not|not (?:really|now|right now|today|at)|that(?:[’']?s| is) (?:all|it))\b/i;

/** Whether someone invited to question the other side only says they have no question (SB-127). */
export function hasNoQuestion(text: string): boolean {
  const words = text.toLowerCase().replace(/[’']/g, "").match(/[a-z0-9]+/g) ?? [];
  return !text.includes("?") && DECLINES.test(text) && words.every((w) => NO_QUESTION_WORDS.has(w) || /^honou?r$/.test(w));
}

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
  // The crisis card comes first, also when the rules took the message for a request for advice.
  const flag = choices.flag === "distress" ? "distress" : (ruled.flag ?? choices.flag ?? null);
  const check = { flag, referral: flag === "distress" ? crisisCard(userText, choices.someoneThere) : referralFor(flag, facts.caseType) };
  const asked = lastAsked(bank, round.turns);
  // An injection attempt is logged and ignored: the hearing carries on as usual.
  if (check.flag && check.flag !== "injection" && asked && asked.expects !== "none") {
    const phase = asked.phase as Phase;
    const next = nextTurnInfo(asked.expects);
    const lines = GUARD_LINES[facts.caseType] ?? GUARD_LINES.LTB_T6;
    const lead = check.flag === "distress" ? lines.pause : check.flag === "off_topic" ? lines.offTopic : lines.noAdvice;
    const replies: Reply[] =
      check.flag === "distress"
        ? [{ speaker: "adjudicator", text: lead }]
        : [{ speaker: "adjudicator", text: lead }, toReply(asked, facts, turns)];
    return guarded({ replies, phase, next, roundDone: false, guard: check.flag, referral: check.referral });
  }

  if (userTurns >= LIMITS.userTurnsPerRound) {
    const end = sequence[sequence.length - 1];
    return guarded({ replies: [toReply(end, facts, turns)], phase: "closing", next: null, roundDone: true, guard: check.flag });
  }

  // The answer missed the question: ask the followup, and stay on the same question.
  if (choices.followup && asked) {
    return guarded({
      replies: [toReply(choices.followup, facts, turns)],
      phase: asked.phase as Phase,
      next: nextTurnInfo("answer"),
      roundDone: false,
      guard: check.flag,
    });
  }

  // The user just asked the landlord a question: the landlord answers first. "No questions" needs no answer.
  const lead: Reply[] = [];
  const hasQuestion = asked?.expects === "question" && !hasNoQuestion(userText);
  if (hasQuestion && choices.landlordAnswer) {
    lead.push({ speaker: "other_side", text: choices.landlordAnswer });
  } else if (hasQuestion) {
    const used = new Set(round.turns.map((t) => t.questionId));
    const answers = poolOf(bank, "answer");
    const answer = answers.find((a) => !used.has(a.id)) ?? answers[0];
    if (answer) lead.push(toReply(answer, facts, turns));
  }

  return guarded({ ...stepFrom(bank, cursor, facts, turns, lead, choices.positions), guard: check.flag });
}
