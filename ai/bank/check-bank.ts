// Checks a question bank file's format. Run from the repo root:
//   node ai/bank/check-bank.ts                         (checks ai/bank/t6.json)
//   node ai/bank/check-bank.ts ai/bank/small-claims.json  (checks another bank)
// Node 22.18 or later runs TypeScript directly.
import { readFileSync } from "node:fs";
import type { CaseType, Phase } from "../../api/contract.ts";
import { withAnswers } from "../src/bank.ts";

type Kind = "question" | "statement" | "position" | "answer" | "followup" | "aside";
type Expects = "opening" | "answer" | "question" | "none";
type Item = {
  id: string;
  phase: Phase | "any";
  speaker: "adjudicator" | "other_side";
  kind: Kind;
  expects: Expects;
  answeredBy?: string;
  insteadOf?: string;
  repliesTo?: string;
  about?: string;
  invites?: boolean;
  text: string;
  slots: Record<string, string>;
  fallback?: string;
  source: string;
  note?: string;
};
type Bank = {
  version: 1;
  caseType: CaseType;
  about: string;
  slotFields: Record<string, string>;
  sources: Record<string, { title: string; publisher: string; url: string }>;
  items: Item[];
};

const PHASES: Phase[] = ["roll_call", "procedure", "applicant_case", "respondent_case", "questions", "closing"];
// The order each case type's lines run in. In a Small Claims trial the defendant questions the
// plaintiff during the plaintiff's side, before the defendant's own side (docs/small-claims.md).
const PHASE_ORDER: Record<CaseType, Phase[]> = {
  LTB_T6: PHASES,
  SMALL_CLAIMS: ["roll_call", "procedure", "applicant_case", "questions", "respondent_case", "closing"],
};
const KINDS: Kind[] = ["question", "statement", "position", "answer", "followup", "aside"];
const EXPECTS: Expects[] = ["opening", "answer", "question", "none"];
const SEQUENCE_KINDS: Kind[] = ["question", "statement"];
const PREFIX: Record<CaseType, string> = { LTB_T6: "t6", SMALL_CLAIMS: "sc" };
// Words that would turn a practice line into advice, a judgment or a prediction.
const NOT_ALLOWED = /\b(should|recommend|advise|advice|win|lose|chances?|likely|strong|weak|guarantee|lawyer)\b/i;
const MAX_WORDS = 40;

const file = process.argv[2] ?? new URL("./t6.json", import.meta.url).pathname;
// With the six answers before the start (before-start.json, SB-178), so they get the same checks.
const bank = withAnswers(JSON.parse(readFileSync(file, "utf8"))) as Bank;

const problems: string[] = [];
const fail = (msg: string) => problems.push(msg);
const words = (s: string) => s.trim().split(/\s+/).length;
const placeholders = (s: string) => [...s.matchAll(/\{([A-Za-z]+)\}/g)].map((m) => m[1]);

if (bank.version !== 1) fail("version must be 1");
if (!(bank.caseType in PREFIX)) fail("caseType is not a CaseType");
for (const [key, src] of Object.entries(bank.sources)) {
  if (!src.title?.trim() || !src.publisher?.trim()) fail(`source ${key}: needs a title and a publisher`);
  if (!/^https:\/\//.test(src.url ?? "")) fail(`source ${key}: url must start with https://`);
}

const seen = new Set<string>();
for (const item of bank.items) {
  const at = item.id || "(an item with no id)";
  const idPattern = new RegExp(`^${PREFIX[bank.caseType]}\\.[a-z_]+\\.[a-z_]+$`);
  if (!idPattern.test(item.id)) fail(`${at}: id must look like ${PREFIX[bank.caseType]}.<group>.<name>`);
  if (seen.has(item.id)) fail(`${at}: id is used twice`);
  seen.add(item.id);

  if (!KINDS.includes(item.kind)) fail(`${at}: unknown kind "${item.kind}"`);
  if (item.phase === "any") {
    if (item.kind !== "followup") fail(`${at}: only followups can have phase "any"`);
  } else if (!PHASES.includes(item.phase)) fail(`${at}: unknown phase "${item.phase}"`);
  if (item.speaker !== "adjudicator" && item.speaker !== "other_side") fail(`${at}: unknown speaker`);
  if (!EXPECTS.includes(item.expects)) fail(`${at}: unknown expects "${item.expects}"`);
  if (item.kind === "question" && item.expects === "none") fail(`${at}: a question must expect a user turn`);
  if (["statement", "position", "answer", "aside"].includes(item.kind) && item.expects !== "none")
    fail(`${at}: a ${item.kind} must expect "none"`);
  if (!(item.source in bank.sources)) fail(`${at}: source "${item.source}" isn't in sources`);

  for (const [label, line] of [["text", item.text], ["fallback", item.fallback]] as const) {
    if (line === undefined) continue;
    if (!line.trim()) fail(`${at}: ${label} is empty`);
    if (words(line) > MAX_WORDS) fail(`${at}: ${label} is over ${MAX_WORDS} words`);
    const bad = line.match(NOT_ALLOWED);
    if (bad) fail(`${at}: ${label} uses "${bad[0]}", which reads like advice or a prediction`);
    if (line.includes("\u2014")) fail(`${at}: ${label} has an em dash`);
  }

  // Every placeholder is a slot, every slot is a placeholder, and every slot names a known field.
  const inText = placeholders(item.text).sort();
  const slotNames = Object.keys(item.slots ?? {}).sort();
  if (inText.join() !== slotNames.join())
    fail(`${at}: placeholders {${inText.join(", ")}} don't match slots {${slotNames.join(", ")}}`);
  for (const [name, field] of Object.entries(item.slots ?? {}))
    if (!(field in bank.slotFields)) fail(`${at}: slot ${name} names an unknown field "${field}"`);
  if (slotNames.length && !item.fallback) fail(`${at}: has slots, so it needs a fallback for missing values`);
  if (item.fallback && placeholders(item.fallback).length) fail(`${at}: the fallback can't have placeholders`);
}

// The hearing runs in order: every phase has lines, the user's side opens, the user gets
// to question the other side, and the round ends on a closing line that expects nothing.
const sequence = bank.items.filter((i) => SEQUENCE_KINDS.includes(i.kind) && !i.insteadOf);
const order = PHASE_ORDER[bank.caseType] ?? PHASES;
const phaseOrder = sequence.map((i) => order.indexOf(i.phase as Phase));
if (phaseOrder.some((p, i) => i > 0 && p < phaseOrder[i - 1]))
  fail("question and statement lines must be listed in hearing order");
for (const phase of PHASES)
  if (!sequence.some((i) => i.phase === phase)) fail(`phase ${phase} has no question or statement lines`);
const firstApplicant = sequence.find((i) => i.phase === "applicant_case");
if (firstApplicant && firstApplicant.expects !== "opening") fail("the user's side (applicant_case) must start with an opening");
if (!sequence.some((i) => i.phase === "respondent_case" && i.expects === "question"))
  fail("the other side's part (respondent_case) needs a line that lets the user ask a question");
const last = sequence.at(-1);
if (!last || last.phase !== "closing" || last.expects !== "none")
  fail("the last line must be a closing line that expects nothing, so the round ends");
for (const kind of ["position", "answer", "followup"] as Kind[])
  if (!bank.items.some((i) => i.kind === kind)) fail(`the bank needs at least one ${kind}`);

// SB-126: what the adjudicator can leave out. Only their own questions in the user's side, never the
// opening. A line asked instead of one of those is a question in the same place, and the bank has one
// line that says some questions are already answered.
const isAskedInUsersSide = (i?: Item) =>
  i?.kind === "question" && i.phase === "applicant_case" && i.speaker === "adjudicator" && i.expects === "answer";
for (const item of bank.items) {
  if (item.answeredBy !== undefined && !(item.answeredBy.trim() && !item.insteadOf && isAskedInUsersSide(item)))
    fail(`${item.id}: only the adjudicator's questions in the user's side can be left out (answeredBy)`);
  if (item.insteadOf === undefined) continue;
  const replaced = bank.items.find((i) => i.id === item.insteadOf);
  if (!isAskedInUsersSide(item) || !replaced?.answeredBy) fail(`${item.id}: insteadOf must name a question that can be left out`);
  if (bank.items.some((i) => i !== item && i.insteadOf === item.insteadOf)) fail(`${item.id}: another line is already asked instead of ${item.insteadOf}`);
}
const asides = bank.items.filter((i) => i.kind === "aside" && !i.repliesTo);
if (asides.some((i) => i.speaker !== "adjudicator" || i.phase !== "applicant_case")) fail("an aside is the adjudicator's, in the user's side");
if (asides.length !== (bank.items.some((i) => i.answeredBy) ? 1 : 0)) fail("a bank with questions that can be left out needs exactly one aside");

// SB-133: "Do you have any questions before we start?" has one line for when they do, in the same part, next to the
// ones that answer only a question about one thing (SB-178).
for (const item of bank.items) {
  if (item.repliesTo === undefined) continue;
  const to = bank.items.find((i) => i.id === item.repliesTo);
  if (item.kind !== "aside" || item.speaker !== "adjudicator" || to?.kind !== "question" || to.speaker !== "adjudicator" || to.phase !== item.phase)
    fail(`${item.id}: repliesTo must name the adjudicator's question it follows, in the same part`);
}
const asksIfTheyHaveOne = (i: Item) => i.expects === "question" || (i.phase === "procedure" && i.expects === "answer");
for (const item of sequence)
  if (item.phase === "procedure" && item.expects === "answer" && bank.items.filter((i) => i.repliesTo === item.id && !i.about).length !== 1)
    fail(`${item.id}: needs exactly one line for any question they have (repliesTo)`);

// Someone invited to speak may just say "Yes.", and there's one line for that: "Go ahead."
for (const item of bank.items) {
  if (item.invites !== undefined && !(item.invites === true && item.kind === "question" && item.speaker === "adjudicator"))
    fail(`${item.id}: only the adjudicator's questions can invite the person to speak (invites)`);
  if (item.kind === "question" && asksIfTheyHaveOne(item) && !item.invites) fail(`${item.id}: asks if they have a question, so it needs invites`);
}
const goAhead = bank.items.filter((i) => i.id.endsWith(".followup.go_ahead"));
if (goAhead.length !== 1 || goAhead[0].speaker !== "adjudicator" || goAhead[0].text.includes("?"))
  fail("the bank needs exactly one go_ahead followup, the adjudicator's, that asks nothing itself");

if (problems.length) {
  console.error(`${file}: ${problems.length} problem(s)\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(
  `${file} is OK: ${bank.items.length} items (${sequence.length} in sequence), ${Object.keys(bank.sources).length} sources.`,
);
