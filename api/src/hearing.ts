/** Validate and persist hearing steps produced by the shared AI module. */
import {
  LIMITS, type AiModule, type AiStep, type ApiError, type CaseFacts, type CaseRes,
  type Phase, type RoundState, type RoundStepRes, type StartRoundReq, type TurnReq,
} from "../contract.ts";
import { maskNumbers } from "../../db/mask.ts";

type Step = Omit<RoundStepRes, "roundId">;
type StoredStep = { status: "saved"; response: RoundStepRes };
type Unavailable = { status: "closed" | "changed" | "unapproved" | "guest_limit" | "daily_limit" };
export type HearingContext = StoredStep | { status: "closed" } | ({
  status: "ready"; snapshot: CaseRes | null;
} & RoundState);
export type HearingStore = {
  readCase(caseId: string): Promise<CaseRes | null>;
  open(request: StartRoundReq, step: Step): Promise<StoredStep | Unavailable | null>;
  readTurn(request: TurnReq): Promise<HearingContext | null>;
  save(request: TurnReq, expectedSeq: number, step: Step): Promise<StoredStep | Unavailable | null>;
};
export type HearingAI = Pick<AiModule, "openRound" | "turn">;
type Result = { status: 200; body: RoundStepRes } | {
  status: 400 | 401 | 403 | 404 | 409 | 429 | 500; body: ApiError;
};

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
/** The longest answer a person can send, and the most of it save_hearing_turn keeps. */
const maxAnswerChars = 4000;
const phases: readonly Phase[] = ["roll_call", "procedure", "applicant_case", "respondent_case", "questions", "closing"];
const fail = (status: Exclude<Result["status"], 200>, code: ApiError["error"]["code"], message: string): Result =>
  ({ status, body: { error: { code, message } } });
const invalid = () => fail(400, "invalid_input", "Check the information and try again.");
const unapproved = () => fail(400, "invalid_input", "Check your timeline first.");
const missing = () => fail(404, "not_found", "We couldn't find that case or round.");
const closed = () => fail(409, "invalid_input", "That round has ended.");
const changed = () => fail(409, "invalid_input", "The round changed. Start a new round to keep practising.");
const limited = () => fail(429, "rate_limited", "You've practised a lot today. Come back tomorrow.");
const success = (body: RoundStepRes): Result => ({ status: 200, body });

function dataFailure(error: unknown): Result {
  if (error && typeof error === "object" && "status" in error) {
    if (error.status === 401) return fail(401, "unauthorized", "Sign in or open the sample case.");
    if (error.status === 403) return fail(403, "forbidden", "Could not authorize the hearing save.");
  }
  return fail(500, "server_error", "Could not save the hearing step. Try again in a minute.");
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function openingRequest(body: unknown): StartRoundReq | undefined {
  if (!record(body) || Object.keys(body).some((key) => !["caseId", "mode", "phase"].includes(key))) return;
  const { caseId, mode, phase } = body;
  if (typeof caseId !== "string" || !uuid.test(caseId) || (mode !== "voice" && mode !== "typed")) return;
  if (phase !== undefined && !phases.some((candidate) => candidate === phase)) return;
  return { caseId, mode, phase: phase as Phase | undefined };
}

function turnRequest(body: unknown): TurnReq | undefined {
  if (!record(body) || Object.keys(body).some((key) => !["roundId", "clientTurnId", "text", "spokenMs"].includes(key))) return;
  const { roundId, clientTurnId, text, spokenMs } = body;
  if (typeof roundId !== "string" || !uuid.test(roundId) || typeof clientTurnId !== "string" || !uuid.test(clientTurnId) ||
    typeof text !== "string" || text.length > maxAnswerChars || !text.trim() || text.includes("\0")) return;
  if (spokenMs !== undefined && (typeof spokenMs !== "number" || !Number.isInteger(spokenMs) ||
    spokenMs < 0 || spokenMs > 900_000)) return;
  // PostgreSQL refuses half of a surrogate pair, such as an emoji cut in two.
  const whole = text.trim().replace(/[\uD800-\uDFFF]/gu, "\uFFFD");
  return { roundId, clientTurnId, text: maskNumbers(whole), spokenMs };
}

/** What's saved of an answer: hiding its numbers can make it longer than the database takes, and that would lose the turn. */
function savedAnswer(request: TurnReq): TurnReq {
  return { ...request, text: Array.from(request.text).slice(0, maxAnswerChars).join("") };
}

/**
 * The roll call reads the file or claim number aloud. If the masking would hide any of it, it's left out here, and
 * the bank's line without a number is used.
 */
function spokenDetails(details: CaseRes["details"]): CaseRes["details"] {
  const masked = Object.entries(details).map(([key, value]) => [key, maskNumbers(value)]);
  return Object.fromEntries(masked.filter(([key, value]) => key !== "fileNumber" || value === details.fileNumber));
}

function caseFacts(snapshot: CaseRes): CaseFacts {
  const exhibits = snapshot.exhibits.filter(({ status }) => status === "read");
  const readable = new Set(exhibits.map(({ number }) => number));
  return {
    caseType: snapshot.type,
    title: maskNumbers(snapshot.title),
    hearingDate: snapshot.hearingDate,
    details: spokenDetails(snapshot.details),
    events: snapshot.timeline.filter(({ approved }) => approved).map(({ date, what, exhibitNumber }) => ({
      date,
      what: maskNumbers(what).replace(/\bexhibit\s*#?\s*(\d+)\b/gi,
        (reference, number: string) => readable.has(Number(number)) ? reference : "the file"),
      ...(exhibitNumber !== undefined && readable.has(exhibitNumber) ? { exhibitNumber } : {}),
    })),
    exhibits: exhibits.map(({ number, title, date }) => ({ number, title: maskNumbers(title), date })),
  };
}

function numberedStep(step: AiStep, firstSeq: number, atLimit = false): Step {
  const { replies, phase, guard, referral } = step;
  const roundDone = step.roundDone || atLimit;
  return {
    phase, guard, roundDone, next: roundDone ? null : step.next,
    ...(referral ? { referral } : {}),
    replies: replies.map(({ speaker, text, questionId }, index) => ({
      seq: firstSeq + index, speaker, text: maskNumbers(text), ...(questionId ? { questionId } : {}),
    })),
  };
}

export async function openHearing(store: HearingStore, ai: HearingAI, body: unknown, guest: boolean): Promise<Result> {
  const request = openingRequest(body);
  if (!request) return invalid();
  try {
    const snapshot = await store.readCase(request.caseId);
    if (!snapshot) return missing();
    const facts = caseFacts(snapshot);
    if (guest && snapshot.rounds.length >= LIMITS.roundsPerGuestToken) return limited();
    const step = numberedStep(await ai.openRound(facts, { startPhase: request.phase }), 1);
    // The database also says whether the timeline is checked. A case that's being deleted is gone first of all.
    const result = await store.open(request, step);
    if (!result) return missing();
    if (result.status === "guest_limit" || result.status === "daily_limit") return limited();
    if (result.status === "unapproved") return unapproved();
    return result.status === "saved" ? success(result.response) : changed();
  } catch (error) {
    return dataFailure(error);
  }
}

export async function takeHearingTurn(store: HearingStore, ai: HearingAI, body: unknown): Promise<Result> {
  const request = turnRequest(body);
  if (!request) return invalid();
  try {
    const context = await store.readTurn(request);
    if (!context) return missing();
    if (context.status === "saved") return success(context.response);
    if (context.status === "closed") return closed();
    if (!context.snapshot) return missing();
    const { phase, turns, snapshot } = context;
    const userTurns = turns.filter((turn) => turn.speaker === "user").length;
    if (userTurns >= LIMITS.userTurnsPerRound) return closed();
    // An answer belongs to the transcript against which the AI processed it.
    const lastSeq = turns.at(-1)?.seq ?? 0;
    // The AI, with its crisis check, always hears the whole answer.
    const step = await ai.turn(caseFacts(snapshot), { phase, turns }, request.text);
    const result = await store.save(savedAnswer(request), lastSeq,
      numberedStep(step, lastSeq + 2, userTurns + 1 === LIMITS.userTurnsPerRound));
    if (!result) return missing();
    if (result.status === "saved") return success(result.response);
    return result.status === "closed" ? closed() : changed();
  } catch (error) {
    return dataFailure(error);
  }
}
