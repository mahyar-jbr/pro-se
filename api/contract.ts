/**
 * Shadowbox API contract, version 1.
 *
 * The one source of truth for what the browser, the backend routes and the
 * AI module send each other. Types and shared constants only: no runtime
 * logic and no imports. Change it only through a pull request that both
 * Mahyar and Kasra approve.
 *
 * Conventions
 * - JSON in and out. Times are ISO 8601 strings; dates are YYYY-MM-DD.
 * - IDs are UUIDs.
 * - The API has its own address (the Lambda's Function URL; the web app reads it
 *   from VITE_API_BASE_URL), with CORS for the app's addresses only.
 * - Signed-in users send their Better Auth token as `Authorization: Bearer <token>`
 *   (a 15-minute token from the Gen 3 backend's /auth/token). The API reads the
 *   Data API with that token, so row-level security checks every row. Writes go
 *   only through the API's narrow, owner-checked operations, which send the same
 *   token plus a proof only the server holds; the browser never writes to the
 *   Data API directly (D77).
 * - Guests send the `X-Guest-Token` header and can reach only their own copy
 *   of the sample case.
 * - Every error is an `ApiError` with a plain message that is safe to show.
 * - Routes marked "Phase 2" are typed now so their shapes don't change later.
 */

// ---------------------------------------------------------------------------
// Limits and shared constants
// ---------------------------------------------------------------------------

export const LIMITS = {
  roundsPerUserPerDay: 15,
  roundsPerGuestToken: 5,
  guestRoundsPerIpPerDay: 50,
  guestRoundsPerDay: 200,
  filesPerCase: 10,
  maxFileBytes: 10 * 1024 * 1024,
  maxPdfPages: 10,
  /** Masked text kept per exhibit. */
  maxStoredTextChars: 1500,
  userTurnsPerRound: 20,
  /** Upload forms and download links. */
  linkSeconds: 300,
  deleteAfterDays: 30,
  /** The one-time extension never goes past this many days after creation. */
  extendedDeleteMaxDays: 60,
  guestDataHours: 24,
} as const;

/** Time allowed for the user's next turn, in seconds. */
export const TIME_LIMITS_SEC = { opening: 180, answer: 60, question: 60 } as const;

/** Typed turns are timed from their word count at this speaking rate. */
export const TYPED_WORDS_PER_MINUTE = 150;

/** Shown on every score card, word for word. */
export const SCORE_CAPTION = "How clearly you spoke, not how strong your case is." as const;

/** Shown when a guest starts the sample case, word for word. */
export const GUEST_NOTE = "Your practice answers are saved for 24 hours, then deleted." as const;

/** The browser converts HEIC and shrinks photos first, so HEIC never reaches the API. */
export const UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export type UploadType = (typeof UPLOAD_TYPES)[number];

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

export type CaseType = "LTB_T6" | "SMALL_CLAIMS";

export type Speaker = "adjudicator" | "other_side" | "user";
export type AiSpeaker = Exclude<Speaker, "user">;

/** The LTB's public order for a hearing. */
export type Phase =
  | "roll_call"
  | "procedure"
  | "applicant_case"
  | "respondent_case"
  | "questions"
  | "closing";

/** What the user's next turn is. "question" means the user asks the other side a question. */
export type NextTurn = "opening" | "answer" | "question";

/** The user's next turn, so the browser can show a timer or a word budget. */
export type NextTurnInfo = { turn: NextTurn; timeLimitSec: number };

export type GuardFlag =
  | "advice_request"
  | "outcome_request"
  | "distress"
  | "injection"
  | "off_topic"
  | null;

export type ApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "invalid_input"
  | "rate_limited"
  | "too_large"
  | "guard_blocked"
  | "server_error";

export type ApiError = { error: { code: ApiErrorCode; message: string } };

/**
 * Optional facts for the roll call ("This is file ..., for ..."). All optional.
 * An LTB T6 case uses fileNumber, unitAddress, tenantName and landlordName. A Small Claims case uses
 * fileNumber (the claim number), plaintiffName and defendantName, as on the claim (docs/small-claims.md).
 * They are the user's own details: private to them, never masked, deleted with the case.
 */
export type CaseDetails = {
  fileNumber?: string;
  unitAddress?: string;
  tenantName?: string;
  landlordName?: string;
  /** Small Claims: the user's name, or their company's, as on the claim. */
  plaintiffName?: string;
  /** Small Claims: the person or company sued, as on the claim. */
  defendantName?: string;
};

export type ExhibitFailReason = "too_many_pages" | "unreadable" | "network";

export type Exhibit = {
  id: string;
  /** 1, 2, 3 ... per case. Never reused after a delete. */
  number: number;
  title: string;
  /** The document's own date, if it shows one. */
  date?: string;
  status: "uploaded" | "read" | "failed";
  /** Absent only for legacy exhibits with no recorded file type. */
  contentType?: UploadType;
  failReason?: ExhibitFailReason;
  /** Sample case: a static path. Real cases: a signed link that lasts LIMITS.linkSeconds. */
  fileUrl?: string;
};

export type TimelineEvent = {
  id: string;
  date: string;
  /** Neutral and short. The reader aims for under 25 words and keeps up to 60, so a sentence isn't cut in half (SB-151). */
  what: string;
  exhibitNumber?: number;
  source: "ai" | "user";
  approved: boolean;
};

export type Turn = {
  seq: number;
  speaker: Speaker;
  text: string;
  /** For adjudicator turns: which bank question was asked. */
  questionId?: string;
  /** For user turns: how long the mic was open, from tap to stop. Absent means typed. */
  spokenMs?: number;
};

export type Referral = {
  kind: "legal_help" | "crisis";
  text: string;
  links: { label: string; url: string }[];
};

export type ClarityChecks = { dates: number; exhibits: number; answers: number; time: number };

/** A short quote from the user and a note about delivery only. */
export type Highlight = { quote: string; note: string };

// ---------------------------------------------------------------------------
// Routes: requests and responses
// ---------------------------------------------------------------------------

// POST /guest (no auth)
export type GuestRes = { guestToken: string; sampleCaseId: string; expiresAt: string };

// POST /cases (session). Consent is asked for every new case.
export type CreateCaseReq = {
  type: CaseType;
  title: string;
  hearingDate?: string;
  details?: CaseDetails;
  consent: true;
};

export type CaseSummary = {
  id: string;
  type: CaseType;
  title: string;
  hearingDate?: string;
  details: CaseDetails;
  notes?: string;
  deleteAfter: string;
  /** True when the hearing is after deleteAfter and the case hasn't been extended yet. */
  canExtendDelete: boolean;
};

// GET /cases (session)
export type CaseListRes = {
  cases: (CaseSummary & { roundCount: number; lastClarity?: number })[];
};

// GET /cases/:id (session or guest)
export type CaseRes = CaseSummary & {
  exhibits: Exhibit[];
  timeline: TimelineEvent[];
  rounds: { id: string; startedAt: string; clarity?: number; checks?: ClarityChecks }[];
};

// PATCH /cases/:id (session)
/**
 * `extendDelete` moves deleteAfter to the day after the hearing, but never past
 * LIMITS.extendedDeleteMaxDays after creation. Once per case.
 * `hearingDate: null` clears the date.
 */
export type UpdateCaseReq = {
  title?: string;
  hearingDate?: string | null;
  details?: CaseDetails;
  notes?: string;
  extendDelete?: true;
};

// DELETE /cases/:id (session). Phase 2. Deletes the files and every row now.
export type DeleteCaseRes = { deleted: true };

// PUT /cases/:id/timeline (session or guest)
/**
 * Replaces the whole timeline. "Looks right" sends every event with approved: true.
 * Fails with not_found once the case is being deleted, like one that's gone.
 */
export type TimelineReq = { events: Omit<TimelineEvent, "id">[] };
export type TimelineRes = { timeline: TimelineEvent[] };

// POST /evidence/upload-url (session)
export type UploadUrlReq = {
  caseId: string;
  fileName: string;
  contentType: UploadType;
  sizeBytes: number;
  /** Base64 SHA-256 of the prepared bytes. Also makes retrying the same file idempotent per case. */
  sha256: string;
  /** Replace this failed exhibit in place. Reuse requestId when retrying the same replacement. */
  replace?: { exhibitId: string; requestId: string };
};

/**
 * A pre-signed POST: send every entry of `fields`, then the file, as multipart
 * form data to `url`. S3 enforces the size limit and the content type.
 */
export type UploadUrlRes = {
  exhibitId: string;
  exhibitNumber: number;
  upload: { url: string; fields: Record<string, string> };
  expiresAt: string;
};

// POST /evidence/:exhibitId/read (session)
/** Bind the read to the replacement that the client just uploaded. */
export type ReadEvidenceReq = { replacementRequestId: string };
export type ReadRes = { exhibit: Exhibit; summary: string; events: TimelineEvent[] };

// POST /rounds (session or guest)
/**
 * Fails with invalid_input ("Check your timeline first") when the case has no approved events,
 * and with not_found once the case is being deleted, like one that's gone.
 * The same start, sent again within 2 minutes and before an answer, gets the same round and first lines (SB-180).
 */
export type StartRoundReq = { caseId: string; mode: "voice" | "typed"; phase?: Phase };

// POST /turn (session or guest)
/**
 * `clientTurnId` is a new UUID for each user turn. A retry with the same id
 * returns the saved result instead of saving the turn twice.
 */
export type TurnReq = { roundId: string; clientTurnId: string; text: string; spokenMs?: number };

/** What POST /rounds and POST /turn both return. */
export type RoundStepRes = {
  roundId: string;
  /** One or more AI turns, in order. */
  replies: Turn[];
  phase: Phase;
  /** The user's next turn. Null when the round is done. */
  next: NextTurnInfo | null;
  /** What the guard caught in the user's text, if anything. */
  guard: GuardFlag;
  /** Shown as a card. A crisis referral also pauses the round on screen. */
  referral?: Referral;
  roundDone: boolean;
};

// POST /speech (session or guest). SB-88: one AI line of the caller's own round, spoken by
// Amazon Polly. 200 is audio/mpeg with Cache-Control: no-store; 404 when the number isn't an AI
// line of the caller's round; 503 when the voice isn't available, so the browser voice reads it.
// Lines that are the same for everyone are static files at /voice/<key>.mp3 on the site (keys in
// /voice/manifest.json; ai/src/voice.ts says how a key is made), so the browser asks here less.
export type SpeechReq = {
  roundId: string;
  /** The line's `seq`, from the step's `replies`. The text is never sent. */
  seq: number;
  /** The turn that produced the line. Needed once the round has ended. */
  clientTurnId?: string;
};

// POST /score (session or guest). Phase 2.
/**
 * Ends the round if it's still open. A second call returns the saved score:
 * no new Nova call and no new metrics row.
 */
export type ScoreReq = { roundId: string };
export type ScoreRes = {
  /** 0 to 100. */
  clarity: number;
  /** Each 0 to 25. */
  checks: ClarityChecks;
  /** Up to 3, about delivery only. */
  highlights: Highlight[];
  caption: typeof SCORE_CAPTION;
  /** The round's anonymous metrics row (no user or case ID). POST /feedback sends it back. */
  metricsId: string;
};

// POST /feedback (session or guest). Phase 2.
/** Structured answers only: no free text, so nothing a person types reaches the anonymous metrics row. */
export type FeedbackReq = {
  metricsId: string;
  morePrepared: 1 | 2 | 3 | 4 | 5;
  feltLikeAdvice: boolean;
};
export type FeedbackRes = { saved: true };

// GET /pack/:caseId (session or guest). Phase 2.
export type PackRes = { url: string; expiresAt: string };

// GET /health (no auth). The landing page calls it as it loads, to wake the backend.
export type HealthRes = { ok: boolean; version: string; db: "ok" | "down" };

// POST /purge (header X-Purge-Secret). Phase 2. Called once a night.
export type PurgeRes = { deletedCases: number };

/** Every route, for a typed client and typed handlers. `void` means no body. */
export interface Routes {
  "POST /guest": { req: void; res: GuestRes };
  "POST /cases": { req: CreateCaseReq; res: CaseSummary };
  "GET /cases": { req: void; res: CaseListRes };
  "GET /cases/:id": { req: void; res: CaseRes };
  "PATCH /cases/:id": { req: UpdateCaseReq; res: CaseSummary };
  "DELETE /cases/:id": { req: void; res: DeleteCaseRes };
  "PUT /cases/:id/timeline": { req: TimelineReq; res: TimelineRes };
  "POST /evidence/upload-url": { req: UploadUrlReq; res: UploadUrlRes };
  "POST /evidence/:exhibitId/read": { req: ReadEvidenceReq | void; res: ReadRes };
  "POST /rounds": { req: StartRoundReq; res: RoundStepRes };
  "POST /turn": { req: TurnReq; res: RoundStepRes };
  "POST /score": { req: ScoreReq; res: ScoreRes };
  "POST /feedback": { req: FeedbackReq; res: FeedbackRes };
  "GET /pack/:caseId": { req: void; res: PackRes };
  "GET /health": { req: void; res: HealthRes };
  "POST /purge": { req: void; res: PurgeRes };
}

// ---------------------------------------------------------------------------
// The AI module (ai/). The routes call these; nothing else calls Nova.
// ---------------------------------------------------------------------------

/** What the hearing logic may know about a case. The route builds it from approved events only. */
export type CaseFacts = {
  caseType: CaseType;
  title: string;
  hearingDate?: string;
  details: CaseDetails;
  events: { date: string; what: string; exhibitNumber?: number }[];
  /** Numbers and titles only, never file contents. */
  exhibits: { number: number; title: string; date?: string }[];
};

/** A saved round. The hearing logic rebuilds its state from these turns. */
export type RoundState = { phase: Phase; turns: Turn[] };

/** One step of the hearing. The route numbers the turns and saves them. */
export type AiStep = {
  replies: { speaker: AiSpeaker; text: string; questionId?: string }[];
  phase: Phase;
  next: NextTurnInfo | null;
  roundDone: boolean;
  guard: GuardFlag;
  referral?: Referral;
};

export type ReadEvidenceInput = {
  caseType: CaseType;
  file: { s3Key: string; contentType: UploadType; fileName: string };
  exhibitNumber: number;
};

export type ReadEvidenceResult = {
  title: string;
  date?: string;
  /** Under 40 neutral words. */
  summary: string;
  /** At most LIMITS.maxStoredTextChars. Empty since SB-151: the reader copies no text out of the file. */
  maskedText: string;
  events: { date: string; what: string }[];
};

export type ScoreInput = {
  caseType: CaseType;
  transcript: Turn[];
  exhibits: { number: number; title: string }[];
};

export type ScoreResult = { checks: ClarityChecks; highlights: Highlight[] };

export interface AiModule {
  /** Starts a round: the adjudicator opens at roll call, or at `startPhase`. */
  openRound(facts: CaseFacts, opts?: { startPhase?: Phase }): Promise<AiStep>;
  /**
   * One user turn: guard on the input, hearing logic, replies, guard on the
   * output (regenerated once if blocked). The route masks `userText` first.
   */
  turn(facts: CaseFacts, round: RoundState, userText: string): Promise<AiStep>;
  readEvidence(input: ReadEvidenceInput): Promise<ReadEvidenceResult>;
  /** Rule checks plus Nova for the answers check. Delivery only, never the merits. */
  score(input: ScoreInput): Promise<ScoreResult>;
}

// ---------------------------------------------------------------------------
// The sample case seed (sample/seed.json)
// ---------------------------------------------------------------------------

/** Hand-checked and fictional. Guest mode copies these rows; every event starts unapproved. */
export type SampleSeed = {
  version: 1;
  case: {
    type: CaseType;
    title: string;
    hearingDate: string;
    details: CaseDetails;
    notes?: string;
  };
  exhibits: {
    number: number;
    title: string;
    date?: string;
    /** Static path served by the web app, for example "/sample/exhibit-3.jpg". */
    file: string;
    summary: string;
    maskedText: string;
  }[];
  events: { date: string; what: string; exhibitNumber?: number }[];
};
