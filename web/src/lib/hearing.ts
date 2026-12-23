/**
 * The practice hearing in words: its parts in order, the answer box's label, the typed word
 * budget, the four Clarity checks, the date and exhibit marks in the person's words, and timecodes.
 */
import type { CaseType, ClarityChecks, NextTurn, NextTurnInfo, Phase, Speaker } from "../../../api/contract";
import { TYPED_WORDS_PER_MINUTE } from "../../../api/contract";
import { dateSpans } from "../../../api/dates";
import { exhibitSpans } from "../../../api/exhibits";

/**
 * A part of the hearing as the user sees it: its name, who has the floor in it (How it works'
 * words), who is lit in its miniature room, and its moment drawn over the room
 * (public/art/room/moment-*.svg).
 */
export type Part = { id: Phase; label: string; line: string; speaking: Speaker; moment: string };

/** The LTB's public order. */
const T6_PARTS: Part[] = [
  {
    id: "roll_call",
    label: "Roll call",
    line: "The adjudicator confirms the file, the address and who is there.",
    speaking: "adjudicator",
    moment: "roll-call",
  },
  {
    id: "procedure",
    label: "How the hearing will run",
    line: "The adjudicator explains the order and asks if you have questions.",
    speaking: "adjudicator",
    moment: "procedure",
  },
  {
    id: "applicant_case",
    label: "Tenant's side",
    line: "You explain the problem. The adjudicator asks one question at a time.",
    speaking: "user",
    moment: "tenant",
  },
  {
    id: "respondent_case",
    label: "Landlord's side",
    line: "The landlord's representative gives their side. You can ask them questions.",
    speaking: "other_side",
    moment: "landlord",
  },
  {
    id: "questions",
    label: "Questions",
    line: "The adjudicator can ask either side about dates and exhibits.",
    speaking: "adjudicator",
    moment: "questions",
  },
  { id: "closing", label: "Closing", line: "Each side gives a short summary.", speaking: "user", moment: "closing" },
];

/**
 * A Small Claims trial, as the person who sued, in docs/small-claims.md's order (SB-103). The
 * defendant's questions come before the defendant's side, because cross-examination happens during
 * the plaintiff's case. The trial reuses the hearing room, its cast and its moments.
 */
const SMALL_CLAIMS_PARTS: Part[] = [
  {
    id: "roll_call",
    label: "Calling the case",
    line: "The deputy judge names your claim and asks who is here for each side.",
    speaking: "adjudicator",
    moment: "roll-call",
  },
  {
    id: "procedure",
    label: "How the trial will run",
    line: "The deputy judge explains the order. Documents go by exhibit number.",
    speaking: "adjudicator",
    moment: "procedure",
  },
  {
    id: "applicant_case",
    label: "Your side",
    line: "You give your opening and your evidence. The deputy judge asks one question at a time.",
    speaking: "user",
    moment: "tenant",
  },
  {
    id: "questions",
    label: "The defendant's questions",
    line: "The defendant asks you a question or two about your evidence.",
    speaking: "other_side",
    moment: "questions",
  },
  {
    id: "respondent_case",
    label: "The defendant's side",
    line: "The defendant gives their side. You can ask them a question.",
    speaking: "other_side",
    moment: "landlord",
  },
  {
    id: "closing",
    label: "Closing",
    line: "You sum up, then the defendant does. You may get a last word if the defendant brings up something new.",
    speaking: "user",
    moment: "closing",
  },
];

/** The parts of a case's hearing, in its order. */
export function partsFor(caseType: CaseType = "LTB_T6"): Part[] {
  return caseType === "SMALL_CLAIMS" ? SMALL_CLAIMS_PARTS : T6_PARTS;
}

/** What the list of them is called: Small Claims Court holds a trial, the LTB a hearing. */
export function partsTitle(caseType: CaseType = "LTB_T6"): string {
  return caseType === "SMALL_CLAIMS" ? "Parts of the trial" : "Parts of the hearing";
}

/**
 * What each speaker is called on screen, for each kind of hearing: in full (the record), and short
 * for the room's nameplates. Small Claims' words are Mahyar's (D134): "The defendant" in the record,
 * "Defendant" on its nameplate.
 */
const NAMES: Record<CaseType, Record<Speaker, { full: string; short: string }>> = {
  LTB_T6: {
    adjudicator: { full: "Adjudicator", short: "Adjudicator" },
    other_side: { full: "Landlord's representative", short: "Landlord's rep" },
    user: { full: "You", short: "You" },
  },
  SMALL_CLAIMS: {
    adjudicator: { full: "Deputy judge", short: "Deputy judge" },
    other_side: { full: "The defendant", short: "Defendant" },
    user: { full: "You", short: "You" },
  },
};

/** A speaker's name on screen: in the record and the answer box, or `short` on the room's nameplates. */
export function speakerName(speaker: Speaker, caseType: CaseType = "LTB_T6", short = false): string {
  const name = NAMES[caseType][speaker];
  return short ? name.short : name.full;
}

/** Before you start: who runs the practice, and in what order. */
export function briefLead(caseType: CaseType = "LTB_T6"): string {
  return caseType === "SMALL_CLAIMS"
    ? "The deputy judge runs your practice in the same order as a real Small Claims trial. You can pause at any time."
    : "The adjudicator runs your practice in the same order as a real LTB hearing. You can pause at any time.";
}

/** Who the adjudicator is, said once beside their first line in the record. */
export function deciderRole(caseType: CaseType = "LTB_T6"): string {
  return caseType === "SMALL_CLAIMS" ? "the judge who decides" : "the Board member who decides";
}

/**
 * The label on the answer box, so the user always knows who they're talking to. An answer goes to
 * whoever asked: the other side, when they asked last (as the landlord's rep can in Questions, and
 * the defendant in Small Claims' cross-examination).
 */
export function answerLabel(turn: NextTurn, caseType: CaseType = "LTB_T6", askedBy?: Speaker): string {
  // "The defendant" already has its article: "for the defendant", never "for the the defendant"
  const other = speakerName("other_side", caseType).toLowerCase().replace(/^the /, "");
  if (turn === "question") return `Your question for the ${other}`;
  if (turn === "answer" && askedBy === "other_side") return `Your answer to the ${other}`;
  const to = speakerName("adjudicator", caseType).toLowerCase();
  return turn === "opening" ? `Your opening, to the ${to}` : `Your answer to the ${to}`;
}

/** Words in a typed answer, for the word budget. */
export function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/** Typed turns are timed by words (D24): 60 s is about 150 words, 3 minutes about 450. */
export function wordBudget(next: NextTurnInfo): number {
  return Math.round((next.timeLimitSec * TYPED_WORDS_PER_MINUTE) / 60);
}

/** "12 of about 150 words", or, when over, "170 words. About 150 fit in one minute." */
export function budgetLine(count: number, next: NextTurnInfo): string {
  const budget = wordBudget(next);
  if (count <= budget) return `${count} of about ${budget} words`;
  const minutes = Math.round(next.timeLimitSec / 60);
  const span = minutes === 1 ? "one minute" : minutes === 3 ? "three minutes" : `${minutes} minutes`;
  return `${count} words. About ${budget} fit in ${span}.`;
}

/** The four things Clarity counts, in the order they're named everywhere: the brief, the card, the pack. */
export const CLARITY_CHECKS: { key: keyof ClarityChecks; name: string; what: string }[] = [
  { key: "dates", name: "Dates", what: "Said real dates" },
  { key: "exhibits", name: "Exhibits", what: "Named evidence by its number" },
  { key: "answers", name: "Answers", what: "Answered the question asked" },
  { key: "time", name: "Time", what: "Kept to time" },
];

/** A piece of the person's own words: plain text, a date they said, or an exhibit they named. */
export type MarkedPart = string | { date: string } | { exhibit: string };

/**
 * Splits the person's words so their dates get the highlighter and their exhibit numbers the
 * sticker, one each: the ones the score counts, as said or typed (api/dates.ts, api/exhibits.ts).
 * With the numbers of the case's `exhibits`, any other number stays plain, as the score skips it.
 * Display only: the scorer decides what counts. Only ever used on the person's own turns.
 */
export function markParts(text: string, exhibits?: readonly number[]): MarkedPart[] {
  const marks = [
    ...dateSpans(text).map((at) => ({ ...at, as: "date" as const })),
    ...exhibitSpans(text).filter((it) => !exhibits || exhibits.includes(it.number)).map((at) => ({ ...at, as: "exhibit" as const })),
  ].sort((a, b) => a.start - b.start);
  const parts: MarkedPart[] = [];
  let last = 0;
  for (const { start, end, as } of marks) {
    if (start < last) continue; // no word is ever marked, or shown, twice
    if (start > last) parts.push(text.slice(last, start));
    const words = text.slice(start, end);
    parts.push(as === "date" ? { date: words } : { exhibit: words });
    last = end;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** "1:08": when a turn started in the round, for the record's margin. */
export function timecode(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
