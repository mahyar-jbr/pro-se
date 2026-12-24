// The question bank: practice hearing lines in JSON (bank/*.json), with their types
// and the two views the hearing logic uses: the lines in order, and the pools.
import type { CaseType, Phase } from "../../api/contract.ts";
import t6 from "../bank/t6.json" with { type: "json" };
import smallClaims from "../bank/small-claims.json" with { type: "json" };
import beforeStart from "../bank/before-start.json" with { type: "json" };

type BankKind = "question" | "statement" | "position" | "answer" | "followup" | "aside";
type BankExpects = "opening" | "answer" | "question" | "none";
/** What someone can ask about right before the start and get an answer to: the six lines in before-start.json (SB-178). */
export type StartTopic = keyof typeof beforeStart.lines;

export type BankItem = {
  id: string;
  phase: Phase | "any";
  speaker: "adjudicator" | "other_side";
  kind: BankKind;
  expects: BankExpects;
  /**
   * What a person has to have said for this question to count as answered, in words for the model. The
   * adjudicator then leaves it out (SB-126). A question without it is always asked.
   */
  answeredBy?: string;
  /** Asked in that question's place when all its answer leaves out is the exhibit number (SB-126). */
  insteadOf?: string;
  /** Said back when the person answers that question with one of their own (SB-133). */
  repliesTo?: string;
  /** What their question is about, when this line answers only that (SB-178). The line without it answers any other question. */
  about?: StartTopic;
  /** Invites the person to speak, so all they may say is "Yes.": "Go ahead." comes first, and the question stays open (SB-133). */
  invites?: boolean;
  text: string;
  /** Placeholder name to the case or timeline field that fills it. */
  slots: Record<string, string>;
  /** Said instead of `text` when a slot has no value. */
  fallback?: string;
  source: string;
  note?: string;
};

export type Bank = {
  version: 1;
  caseType: CaseType;
  about: string;
  slotFields: Record<string, string>;
  sources: Record<string, { title: string; publisher: string; url: string }>;
  items: BankItem[];
};

/** The bank with the six answers about how the round runs, next to its own line for any other question (SB-178). */
export function withAnswers(bank: Bank): Bank {
  const other = bank.items.find((i) => i.repliesTo);
  if (!other) return bank;
  const answers = Object.entries(beforeStart.lines).map(([about, text]): BankItem => ({
    ...other, id: `${other.id}_${about}`, about: about as StartTopic, text, source: "practice-round",
  }));
  return { ...bank, sources: { ...bank.sources, "practice-round": beforeStart.source }, items: [...bank.items, ...answers] };
}

// The JSON's strings are checked against these types by bank/check-bank.ts.
const BANKS: Record<CaseType, Bank> = {
  LTB_T6: withAnswers(t6 as unknown as Bank),
  SMALL_CLAIMS: withAnswers(smallClaims as unknown as Bank),
};

/** The question bank for a case type. Throws for an unknown type. */
export function getBank(caseType: CaseType): Bank {
  const bank = BANKS[caseType];
  if (!bank) throw new Error(`There is no question bank for ${caseType} yet.`);
  return bank;
}

/** Lines that run in order: questions and statements. One asked instead of another has no place of its own. */
export function sequenceOf(bank: Bank): BankItem[] {
  return bank.items.filter((i) => (i.kind === "question" || i.kind === "statement") && !i.insteadOf);
}

/** Lines the hearing logic picks from when it needs one: positions, answers, followups or asides. */
export function poolOf(bank: Bank, kind: "position" | "answer" | "followup" | "aside"): BankItem[] {
  return bank.items.filter((i) => i.kind === kind);
}
