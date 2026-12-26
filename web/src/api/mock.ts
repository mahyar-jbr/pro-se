/**
 * A fake backend in the browser, for building screens before the route stubs land.
 * Same scripts as the stubs: "should I" gives the referral, "test distress" the
 * crisis card, the 2nd turn two replies, the 5th turn ends the round. A Small Claims
 * case of your own runs a short trial in docs/small-claims.md's order instead.
 * Also: "test danger" (the crisis card with 9-1-1 first), "test 429" (rate limit),
 * "test error" (server error), "test offline" (network).
 * Dev only: the app loads it only when VITE_MOCK_API=1.
 */
import type {
  ApiError,
  ApiErrorCode,
  CaseListRes,
  CaseType,
  CaseRes,
  CaseSummary,
  CreateCaseReq,
  UpdateCaseReq,
  ReadRes,
  FeedbackReq,
  PackRes,
  ScoreReq,
  ScoreRes,
  UploadUrlReq,
  UploadUrlRes,
  Exhibit,
  GuestRes,
  HealthRes,
  Referral,
  RoundStepRes,
  StartRoundReq,
  TimelineEvent,
  TimelineReq,
  TurnReq,
} from "../../../api/contract";
import { LIMITS, SCORE_CAPTION, TIME_LIMITS_SEC, UPLOAD_TYPES } from "../../../api/contract";
import type { UploadFn } from "./client";
import { CRISIS_LINE, LEGAL_HELP, PRODUCT_NAME } from "../copy";

export const REFERRAL_TEXT =
  "I can't give legal advice. For free help, talk to Tenant Duty Counsel on your hearing day, a community legal clinic, or the Law Society Referral Service. Want to keep practising?";

export const CRISIS_TEXT = CRISIS_LINE;

const legalHelp: Referral = {
  kind: "legal_help",
  text: REFERRAL_TEXT,
  links: LEGAL_HELP.slice(0, 3).map((h) => ({ label: h.name, url: h.url })),
};

const crisis: Referral = {
  kind: "crisis",
  text: CRISIS_TEXT,
  links: [
    { label: "Call or text 9-8-8", url: "tel:988" },
    { label: "Call 9-1-1", url: "tel:911" },
  ],
};

/** The same card when the danger is right now, such as someone at the door: 9-1-1 comes first. */
const dangerNow: Referral = { ...crisis, links: [...crisis.links].reverse() };

const SAMPLE_ID = "00000000-0000-4000-8000-000000000001";

const exhibits: Exhibit[] = [
  { id: "ex-1", number: 1, title: "Text to the property manager", date: "2026-11-03", status: "read", contentType: "image/png", fileUrl: "/sample/exhibit-1.png" },
  { id: "ex-2", number: 2, title: "Reply from the property manager", date: "2026-11-10", status: "read", contentType: "image/png", fileUrl: "/sample/exhibit-2.png" },
  { id: "ex-3", number: 3, title: "Photo of the thermostat", date: "2026-11-12", status: "read", contentType: "image/jpeg", fileUrl: "/sample/exhibit-3.jpg" },
  { id: "ex-4", number: 4, title: "Follow-up email", date: "2026-11-17", status: "read", contentType: "application/pdf", fileUrl: "/sample/exhibit-4.pdf" },
  { id: "ex-5", number: 5, title: "City inspection notice", date: "2026-11-24", status: "read", contentType: "application/pdf", fileUrl: "/sample/exhibit-5.pdf" },
  { id: "ex-6", number: 6, title: "Hydro bill", date: "2026-12-02", status: "read", contentType: "application/pdf", fileUrl: "/sample/exhibit-6.pdf" },
];

const seedEvents: Omit<TimelineEvent, "id">[] = [
  { date: "2026-11-03", what: "Tenant texted the property manager that the heat wasn't working and the unit was 16°C.", exhibitNumber: 1, source: "ai", approved: false },
  { date: "2026-11-10", what: "Property manager replied that a technician was booked for the next week.", exhibitNumber: 2, source: "ai", approved: false },
  { date: "2026-11-12", what: "Thermostat showed 15°C.", exhibitNumber: 3, source: "ai", approved: false },
  { date: "2026-11-17", what: "Tenant emailed that there was still no heat and space heaters were in use.", exhibitNumber: 4, source: "ai", approved: false },
  { date: "2026-11-24", what: "City property standards inspection notice issued.", exhibitNumber: 5, source: "ai", approved: false },
  { date: "2026-12-02", what: "Hydro bill showed higher use.", exhibitNumber: 6, source: "ai", approved: false },
];

type MockRound = {
  caseId: string;
  caseType: CaseType;
  mode: StartRoundReq["mode"];
  /** The answer to its start. */
  opening?: RoundStepRes;
  userTurns: number;
  seq: number;
  done: boolean;
  byClientTurnId: Map<string, RoundStepRes>;
  startedAt: string;
  texts: string[];
  score?: ScoreRes;
};

const MONTHS = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b/i;
const EXHIBIT = /\bexhibit\s+\d+\b/i;
const EVIDENCE_WORDS = /\b(text|photo|photos|picture|email|bill|notice|letter|exhibit|screenshot)\b/i;
/** Words that say something happened, so a missing date matters. An introduction isn't flagged. */
const EVENT_WORDS = /\b(stopped|started|texted|emailed|called|told|came|fixed|broke|sent|visited|showed|happened|reported)\b/i;

/** A one-page PDF that says it's a stand-in, so Download works with the mock. */
const MOCK_PDF =
  "data:application/pdf;base64," +
  btoa(
    "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
      "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n" +
      "4 0 obj<</Length 58>>stream\nBT /F1 18 Tf 72 720 Td (Mock hearing pack: built by the API) Tj ET\nendstream endobj\n" +
      "5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF",
  );

/**
 * Mock scoring: simple delivery-only rules, never the merits. The real scorer lives in ai/.
 * `early`: the round ended before your side was over, so a check with nothing to look at gives 0.
 */
export function mockScore(texts: string[], metricsId: string, early = false): ScoreRes {
  const share = (hits: number, of: number) => (of > 0 ? Math.round((25 * hits) / of) : early ? 0 : 25);
  // Dates count over answers that mention something happening (an introduction isn't one).
  const events = texts.filter((t) => EVENT_WORDS.test(t) || MONTHS.test(t));
  const dated = events.filter((t) => MONTHS.test(t)).length;
  const evidence = texts.filter((t) => EVIDENCE_WORDS.test(t));
  const numbered = evidence.filter((t) => EXHIBIT.test(t)).length;
  const long = texts.filter((t) => t.trim().split(/\s+/).length > 150).length;
  const checks = {
    dates: share(dated, events.length),
    exhibits: share(numbered, evidence.length),
    answers: texts.length ? 20 : 0,
    time: share(texts.length - long, texts.length),
  };
  const quote = (t: string) => {
    const words = t.trim().split(/\s+/);
    return words.length > 12 ? `${words.slice(0, 12).join(" ")}...` : t.trim();
  };
  // At most one note per answer, about delivery only.
  const highlights: ScoreRes["highlights"] = [];
  const used = new Set<string>();
  const undated = events.find((t) => !MONTHS.test(t));
  if (undated) {
    highlights.push({ quote: quote(undated), note: "This answer didn't say when it happened." });
    used.add(undated);
  }
  const unnumbered = evidence.find((t) => !EXHIBIT.test(t) && !used.has(t));
  if (unnumbered) highlights.push({ quote: quote(unnumbered), note: "This mentions evidence without its exhibit number." });
  return {
    clarity: checks.dates + checks.exhibits + checks.answers + checks.time,
    checks,
    highlights,
    caption: SCORE_CAPTION,
    metricsId,
  };
}

type MockOptions = {
  delayMs?: number;
  /** How long deleting a case waits after its last upload link, as the API does: the link's 5 minutes and one more. */
  deleteWaitMs?: number;
};

/** What the mock storage received, for tests and for checking photos in a browser. */
type MockUpload = { exhibitId: string; fileName: string; fields: Record<string, string>; blob: Blob };

export function createMockFetch({ delayMs = 400, deleteWaitMs = 6 * 60_000 }: MockOptions = {}) {
  let timeline: TimelineEvent[] = seedEvents.map((e, i) => ({ ...e, id: `ev-${i + 1}` }));
  let nextId = timeline.length + 1;
  const rounds = new Map<string, MockRound>();
  const ownCases = new Map<string, CaseRes>();
  const createdAt = new Map<string, number>();
  /** When each case last gave out an upload link: deleting waits until that link can't be used. */
  const lastUploadLink = new Map<string, number>();
  const DAY = 24 * 3600 * 1000;

  const summaryOf = ({ exhibits: _e, timeline: _t, rounds: _r, ...summary }: CaseRes): CaseSummary => summary;

  /** The one-time extension: the day after the hearing, never past 60 days after creation. */
  function extendedDeleteAfter(c: CaseRes): string {
    const afterHearing = Date.parse(`${c.hearingDate}T23:59:59Z`) + DAY;
    const cap = (createdAt.get(c.id) ?? Date.now()) + LIMITS.extendedDeleteMaxDays * DAY;
    return new Date(Math.min(afterHearing, cap)).toISOString();
  }

  function updateCase(id: string, req: UpdateCaseReq): Response {
    const c = ownCases.get(id);
    if (!c) return fail(404, "not_found", "We couldn't find that case.");
    if (req.title !== undefined) {
      if (!req.title.trim()) return fail(400, "invalid_input", "Give your case a short title.");
      c.title = req.title.trim();
    }
    if (req.hearingDate === null) delete c.hearingDate;
    else if (req.hearingDate !== undefined) c.hearingDate = req.hearingDate;
    if (req.details !== undefined) c.details = req.details;
    if (req.notes !== undefined) c.notes = req.notes;
    if (req.extendDelete) {
      if (!c.canExtendDelete) return fail(400, "invalid_input", "This case can't be kept longer.");
      c.deleteAfter = extendedDeleteAfter(c);
      c.canExtendDelete = false;
    }
    return json(200, summaryOf(c));
  }
  const uploads: MockUpload[] = [];
  const readAttempts = new Map<string, number>();
  const reserved = new Map<string, string>();
  const feedback: FeedbackReq[] = [];

  const findExhibit = (exhibitId: string) => {
    for (const c of ownCases.values()) {
      const exhibit = c.exhibits.find((x) => x.id === exhibitId);
      if (exhibit) return { c, exhibit };
    }
    return null;
  };
  const replacements = new Map<string, { requestId: string; objectId: string; sha256: string }>();
  const replacementOwners = new Map<string, string>();
  const spentRequests = new Set<string>();

  function uploadUrl(req: UploadUrlReq): Response {
    if (req.caseId === SAMPLE_ID) return fail(403, "forbidden", "The sample case already has its evidence.");
    const c = ownCases.get(req.caseId);
    if (!c) return fail(404, "not_found", "We couldn't find that case.");
    if (!(UPLOAD_TYPES as readonly string[]).includes(req.contentType)) return fail(400, "invalid_input", `${PRODUCT_NAME} takes photos, screenshots and PDFs.`);
    if (req.sizeBytes > LIMITS.maxFileBytes) return fail(413, "too_large", "This file is over 10 MB.");
    if (req.replace) {
      const { exhibitId, requestId } = req.replace;
      const exhibit = c.exhibits.find((file) => file.id === exhibitId);
      if (!exhibit) return fail(404, "not_found", "We couldn't find that file.");
      let attempt = replacements.get(exhibitId);
      if (attempt?.requestId !== requestId) {
        if (spentRequests.has(requestId) || exhibit.status !== "failed" ||
          (exhibit.failReason !== "too_many_pages" && exhibit.failReason !== "unreadable")) {
          return fail(409, "invalid_input", "This exhibit changed. Refresh the case and try again.");
        }
        attempt = { requestId, objectId: crypto.randomUUID(), sha256: req.sha256 };
        replacements.set(exhibitId, attempt);
        replacementOwners.set(attempt.objectId, exhibitId);
        spentRequests.add(requestId);
        readAttempts.delete(exhibitId);
        exhibit.contentType = req.contentType;
        exhibit.title = "Untitled";
      }
      if (attempt.sha256 !== req.sha256) return fail(409, "invalid_input", "This exhibit changed. Refresh the case and try again.");
      lastUploadLink.set(c.id, Date.now());
      return json(200, { exhibitId, exhibitNumber: exhibit.number,
        upload: { url: `/mock-storage/${attempt.objectId}`, fields: { key: `cases/user/${c.id}/exhibits/${attempt.objectId}`, "Content-Type": req.contentType } },
        expiresAt: new Date(Date.now() + LIMITS.linkSeconds * 1000).toISOString(),
      } satisfies UploadUrlRes);
    }
    const retryKey = `${req.caseId}:${req.sha256}`;
    const existing = req.sha256 && c.exhibits.find((exhibit) => exhibit.id === reserved.get(retryKey));
    if (!existing && c.exhibits.length >= LIMITS.filesPerCase) return fail(400, "invalid_input", "This case already has 10 files.");
    lastUploadLink.set(c.id, Date.now());
    const number = existing ? existing.number : Math.max(0, ...c.exhibits.map((x) => x.number)) + 1;
    const exhibitId = existing ? existing.id : crypto.randomUUID();
    if (!existing) {
      c.exhibits.push({ id: exhibitId, number, title: "Untitled", status: "uploaded", contentType: req.contentType });
      reserved.set(retryKey, exhibitId);
    }
    const res: UploadUrlRes = {
      exhibitId,
      exhibitNumber: number,
      upload: { url: `/mock-storage/${exhibitId}`, fields: { key: `cases/user/${c.id}/exhibits/${exhibitId}`, "Content-Type": req.contentType } },
      expiresAt: new Date(Date.now() + LIMITS.linkSeconds * 1000).toISOString(),
    };
    return json(200, res);
  }

  const uploadedObjects = new Map<string, MockUpload>();
  function readEvidence(exhibitId: string, replacementRequestId?: string): Response {
    const found = findExhibit(exhibitId);
    if (!found) return fail(404, "not_found", "We couldn't find that file.");
    const replacement = replacements.get(exhibitId);
    if (replacementRequestId && replacement?.requestId !== replacementRequestId) {
      return fail(409, "invalid_input", "This exhibit changed. Refresh the case and try again.");
    }
    const stored = uploadedObjects.get(replacement?.objectId ?? exhibitId);
    if (!stored) return fail(400, "invalid_input", "That file didn't finish uploading. Add it again.");
    const attempts = (readAttempts.get(exhibitId) ?? 0) + 1;
    readAttempts.set(exhibitId, attempts);
    const failReason = stored.fileName.includes("fail-read") && attempts === 1 ? "network"
      : stored.fileName.includes("fail-pages") ? "too_many_pages"
      : stored.fileName.includes("fail-unreadable") ? "unreadable" : undefined;
    if (failReason) {
      found.exhibit.status = "failed";
      found.exhibit.failReason = failReason;
      return json(200, { exhibit: { ...found.exhibit }, summary: "", events: [] } satisfies ReadRes);
    }
    const words = stored.fileName.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || "File";
    found.exhibit.title = words.charAt(0).toUpperCase() + words.slice(1);
    found.exhibit.status = "read";
    found.exhibit.fileUrl = URL.createObjectURL(stored.blob); // the API's is a signed link that lasts five minutes
    delete found.exhibit.failReason;
    const dates = Math.min(20, Number(/(\d+) dates/.exec(words)?.[1] ?? 0)); // the reader keeps a file's first 20
    const events = Array.from({ length: dates }, (_, i): TimelineEvent => ({ id: `ev-${nextId++}`, source: "ai", approved: false,
      date: `2026-11-${String(i + 1).padStart(2, "0")}`, what: `Line ${i + 1} of the file.`, exhibitNumber: found.exhibit.number }));
    found.c.timeline.push(...events);
    const res: ReadRes = { exhibit: { ...found.exhibit }, summary: "A file you added.", events };
    return json(200, res);
  }

  function createCase(req: CreateCaseReq): Response {
    if (req.consent !== true) return fail(400, "invalid_input", "Please confirm you understand how we handle your files.");
    if (!req.title?.trim()) return fail(400, "invalid_input", "Give your case a short title.");
    const created = Date.now();
    const deleteAfter = new Date(created + 30 * 24 * 3600 * 1000).toISOString();
    const c: CaseRes = {
      id: crypto.randomUUID(),
      type: req.type,
      title: req.title.trim(),
      ...(req.hearingDate ? { hearingDate: req.hearingDate } : {}),
      details: req.details ?? {},
      deleteAfter,
      canExtendDelete: !!req.hearingDate && req.hearingDate > deleteAfter.slice(0, 10),
      exhibits: [],
      timeline: [],
      rounds: [],
    };
    ownCases.set(c.id, c);
    createdAt.set(c.id, created);
    const { exhibits: _e, timeline: _t, rounds: _r, ...summary } = c;
    return json(200, summary satisfies CaseSummary);
  }

  const sampleCase = (): CaseRes => ({
    id: SAMPLE_ID,
    type: "LTB_T6",
    title: "No heat, Nov 3 to Dec 14 (sample)",
    hearingDate: "2027-03-10",
    details: {
      fileNumber: "TST-00000-26",
      unitAddress: "Unit 4, 88 Example Avenue, Toronto",
      tenantName: "Sam Rivera",
      landlordName: "Example Property Management Ltd.",
    },
    deleteAfter: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    canExtendDelete: false,
    exhibits,
    timeline,
    rounds: [...rounds.entries()]
      .filter(([, r]) => r.caseId === SAMPLE_ID)
      .map(([id, r]) => ({
        id,
        startedAt: r.startedAt,
        ...(r.score ? { clarity: r.score.clarity, checks: r.score.checks } : {}),
      })),
  });

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fail = (status: number, code: ApiErrorCode, message: string) =>
    json(status, { error: { code, message } } satisfies ApiError);

  function step(round: MockRound, replies: { speaker: "adjudicator" | "other_side"; text: string; questionId?: string }[], extra: Partial<RoundStepRes>, roundId: string): RoundStepRes {
    return {
      roundId,
      replies: replies.map((r) => ({ ...r, seq: ++round.seq })),
      phase: "applicant_case",
      next: { turn: "answer", timeLimitSec: TIME_LIMITS_SEC.answer },
      guard: null,
      roundDone: false,
      ...extra,
    };
  }

  function startRound(req: StartRoundReq): Response {
    const own = req.caseId === SAMPLE_ID ? undefined : ownCases.get(req.caseId);
    if (req.caseId !== SAMPLE_ID && !own) return fail(404, "not_found", "We couldn't find that case.");
    if (!(own?.timeline ?? timeline).some((e) => e.approved)) return fail(400, "invalid_input", "Check your timeline first");
    const caseType = own?.type ?? "LTB_T6";
    const d = own?.details ?? {};
    // No second period after a name or address that already ends in one, as in the real bank (SB-17)
    const ended = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
    const first =
      caseType === "SMALL_CLAIMS"
        ? {
            speaker: "adjudicator" as const,
            text: `This is claim ${d.fileNumber ?? "SC-26-00001234-0000"}, ${d.plaintiffName ?? "the plaintiff"} against ${ended(d.defendantName ?? "the defendant")} Who is here for the plaintiff?`,
            questionId: "sc.roll_call.plaintiff",
          }
        : {
            speaker: "adjudicator" as const,
            text: `This is file ${d.fileNumber ?? "TST-00000-26"}, for ${ended(d.unitAddress ?? "Unit 4, 88 Example Avenue, Toronto")} Who is here for the tenant?`,
            questionId: "t6.roll_call.tenant",
          };
    // The same start, sent again within two minutes and before an answer, gets the round it already opened (SB-180)
    const again = [...rounds.values()].find(
      (r) => r.caseId === req.caseId && r.mode === req.mode && r.opening?.replies[0]?.text === first.text && !r.userTurns && !r.done && Date.now() - Date.parse(r.startedAt) < 120_000,
    );
    if (again) return json(200, again.opening);
    const roundId = crypto.randomUUID();
    const round: MockRound = {
      caseId: req.caseId,
      caseType,
      mode: req.mode,
      userTurns: 0,
      seq: 0,
      done: false,
      byClientTurnId: new Map(),
      startedAt: new Date().toISOString(),
      texts: [],
    };
    rounds.set(roundId, round);
    own?.rounds.push({ id: roundId, startedAt: round.startedAt });
    round.opening = step(round, [first], { phase: "roll_call" }, roundId);
    return json(200, round.opening);
  }

  /** A short Small Claims trial in docs/small-claims.md's order: your side, the defendant's questions, their side, then closings. */
  function smallClaimsStep(round: MockRound, roundId: string): RoundStepRes {
    const answer = { turn: "answer" as const, timeLimitSec: TIME_LIMITS_SEC.answer };
    if (round.userTurns === 1) {
      return step(
        round,
        [{ speaker: "adjudicator", text: "Please give your opening. Tell me what happened, and what you're asking for.", questionId: "sc.applicant.opening" }],
        { phase: "applicant_case", next: { turn: "opening", timeLimitSec: TIME_LIMITS_SEC.opening } },
        roundId,
      );
    }
    if (round.userTurns === 2) {
      return step(
        round,
        [
          { speaker: "adjudicator", text: "Does the defendant have any questions for the plaintiff?", questionId: "sc.questions.invite" },
          { speaker: "other_side", text: "When did you first send me the invoice?" },
        ],
        { phase: "questions", next: answer },
        roundId,
      );
    }
    if (round.userTurns === 3) {
      return step(
        round,
        [
          { speaker: "other_side", text: "The work wasn't finished, so I didn't pay the rest." },
          { speaker: "adjudicator", text: "Do you have a question for the defendant?", questionId: "sc.respondent.questions_for" },
        ],
        { phase: "respondent_case", next: { turn: "question", timeLimitSec: TIME_LIMITS_SEC.question } },
        roundId,
      );
    }
    if (round.userTurns === 4) {
      return step(round, [{ speaker: "adjudicator", text: "Please give your closing statement.", questionId: "sc.closing.plaintiff" }], { phase: "closing", next: answer }, roundId);
    }
    round.done = true;
    return step(
      round,
      [{ speaker: "adjudicator", text: "Thank you both. In a real trial, the judge may decide right away or later, in writing. That's the end of this practice round.", questionId: "sc.closing.end" }],
      { phase: "closing", next: null, roundDone: true },
      roundId,
    );
  }

  function takeTurn(req: TurnReq): Response {
    const round = rounds.get(req.roundId);
    if (!round) return fail(404, "not_found", "We couldn't find that round. Start a new one.");
    const saved = round.byClientTurnId.get(req.clientTurnId);
    if (saved) return json(200, saved);
    if (round.done) return fail(400, "invalid_input", "This round is over. Start a new one.");

    const text = req.text.toLowerCase();
    if (text.includes("test 429")) return fail(429, "rate_limited", "You've practised a lot today. Come back tomorrow.");
    if (text.includes("test error")) return fail(500, "server_error", "Something went wrong on our side. Try again in a minute.");

    round.seq++; // the user's own turn
    round.userTurns++;
    round.texts.push(req.text);
    let res: RoundStepRes;
    if (/test (?:distress|danger)/.test(text)) {
      res = step(round, [], { guard: "distress", referral: text.includes("test danger") ? dangerNow : crisis }, req.roundId);
    } else if (/\bshould i\b|\bwill i win\b/.test(text)) {
      res = step(round, [{ speaker: "adjudicator", text: "I can't give advice in a hearing. Let's keep going when you're ready." }], { guard: "advice_request", referral: legalHelp }, req.roundId);
    } else if (round.caseType === "SMALL_CLAIMS") {
      res = smallClaimsStep(round, req.roundId);
    } else if (round.userTurns === 2) {
      res = step(
        round,
        [
          { speaker: "other_side", text: "We sent someone as soon as we heard." },
          { speaker: "adjudicator", text: "Do you have any questions for the landlord's representative?", questionId: "t6.respondent.questions_for" },
        ],
        { phase: "respondent_case", next: { turn: "question", timeLimitSec: TIME_LIMITS_SEC.question } },
        req.roundId,
      );
    } else if (round.userTurns >= 5) {
      round.done = true;
      res = step(
        round,
        [
          { speaker: "other_side", text: "In closing, we responded when we were told about the problem, and we ask the Board to take that into account.", questionId: "t6.closing.landlord" },
          { speaker: "adjudicator", text: "Thank you both. In a real hearing, the Board usually sends a written decision afterward. That's the end of this practice round.", questionId: "t6.closing.end" },
        ],
        { phase: "closing", next: null, roundDone: true },
        req.roundId,
      );
    } else {
      res = step(round, [{ speaker: "adjudicator", text: "When did you first tell the landlord about the problem, and how?", questionId: "t6.applicant.told_landlord" }], { next: { turn: round.userTurns === 1 ? "opening" : "answer", timeLimitSec: round.userTurns === 1 ? TIME_LIMITS_SEC.opening : TIME_LIMITS_SEC.answer } }, req.roundId);
    }
    round.byClientTurnId.set(req.clientTurnId, res);
    return json(200, res);
  }

  const upload: UploadFn = async (target, blob, fileName, onProgress) => {
    if (fileName.includes("fail-upload")) throw new TypeError("Failed to fetch");
    const objectId = target.url.split("/").pop() ?? "";
    const exhibitId = replacementOwners.get(objectId) ?? objectId;
    onProgress(0.5);
    await new Promise((resolve) => setTimeout(resolve, delayMs / 2));
    onProgress(1);
    const entry = { exhibitId, fileName, fields: target.fields, blob };
    uploads.push(entry);
    uploadedObjects.set(objectId, entry);
  };

  const mockFetch = async function mockFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://mock.local");
    const path = url.pathname.replace(/^\/api/, "");
    const method = (init.method ?? "GET").toUpperCase();
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;

    if (body?.text && String(body.text).toLowerCase().includes("test offline")) {
      throw new TypeError("Failed to fetch");
    }
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, delayMs);
      init.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      });
    });

    const route = `${method} ${path}`;
    const signedIn = /^Bearer \S+/.test(new Headers(init.headers).get("Authorization") ?? "");
    const ownRoute =
      route === "POST /cases" ||
      route === "GET /cases" ||
      route === "POST /evidence/upload-url" ||
      /^POST \/evidence\//.test(route) ||
      (/^(GET|PATCH|DELETE) \/cases\/[\w-]+$/.test(route) && !route.endsWith(`/cases/${SAMPLE_ID}`)) ||
      (/^PUT \/cases\/[\w-]+\/timeline$/.test(route) && route !== `PUT /cases/${SAMPLE_ID}/timeline`);
    if (ownRoute && !signedIn) return fail(401, "unauthorized", "Sign in to see your own cases.");
    if (route === "GET /health") return json(200, { ok: true, version: "mock", db: "ok" } satisfies HealthRes);
    if (route === "POST /guest")
      return json(200, {
        guestToken: crypto.randomUUID(),
        sampleCaseId: SAMPLE_ID,
        expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      } satisfies GuestRes);
    if (route === `GET /cases/${SAMPLE_ID}`) return json(200, sampleCase());
    if (route === "POST /cases") return createCase(body as CreateCaseReq);
    if (route === "GET /cases")
      return json(200, {
        cases: [...ownCases.values()].map(({ exhibits: _e, timeline: _t, rounds, ...summary }) => ({ ...summary, roundCount: rounds.length })),
      } satisfies CaseListRes);
    const own = /^(GET|PATCH|DELETE) \/cases\/([\w-]+)$/.exec(route);
    if (own?.[2] && ownCases.has(own[2])) {
      const id = own[2];
      if (own[1] === "GET") return json(200, ownCases.get(id));
      if (own[1] === "PATCH") return updateCase(id, body as UpdateCaseReq);
      // An upload may still be finishing: the API answers 409 with its general words until it's safe
      if (Date.now() < (lastUploadLink.get(id) ?? -Infinity) + deleteWaitMs) {
        return fail(409, "server_error", "Something went wrong on our side. Try again in a minute.");
      }
      ownCases.delete(id);
      return json(200, { deleted: true });
    }
    if (route === `PUT /cases/${SAMPLE_ID}/timeline`) {
      timeline = (body as TimelineReq).events.map((e) => ({ ...e, id: `ev-${nextId++}` }));
      return json(200, { timeline });
    }
    // Your own case's timeline, as you check and fix it, so its rounds can start
    const ownTimeline = /^PUT \/cases\/([\w-]+)\/timeline$/.exec(route);
    const timed = ownTimeline?.[1] ? ownCases.get(ownTimeline[1]) : undefined;
    if (timed) {
      timed.timeline = (body as TimelineReq).events.map((e) => ({ ...e, id: `ev-${nextId++}` }));
      return json(200, { timeline: timed.timeline });
    }
    if (route === "POST /rounds") return startRound(body as StartRoundReq);
    if (route === "POST /evidence/upload-url") return uploadUrl(body as UploadUrlReq);
    const read = /^POST \/evidence\/([\w-]+)\/read$/.exec(route);
    if (read?.[1]) return readEvidence(read[1], (body as { replacementRequestId?: string } | undefined)?.replacementRequestId);
    if (route === "POST /turn") return takeTurn(body as TurnReq);
    // No voice service here, as on a server without one: the browser's own voice reads the line
    if (route === "POST /speech") return fail(503, "server_error", "The voice isn't available right now.");
    if (route === "POST /score") {
      const round = rounds.get((body as ScoreReq).roundId);
      if (!round) return fail(404, "not_found", "We couldn't find that round.");
      round.done = true; // scoring ends an open round
      round.score ??= mockScore(round.texts, crypto.randomUUID(), round.userTurns < 2); // your side is two answers here
      // A round of your own case keeps its score on the case, as the sample's do
      const saved = ownCases.get(round.caseId)?.rounds.find((r) => r.id === (body as ScoreReq).roundId);
      if (saved) Object.assign(saved, { clarity: round.score.clarity, checks: round.score.checks });
      return json(200, round.score);
    }
    const pack = /^GET \/pack\/([\w-]+)$/.exec(route);
    if (pack?.[1]) {
      if (pack[1] !== SAMPLE_ID && !ownCases.has(pack[1])) return fail(404, "not_found", "We couldn't find that case.");
      const res: PackRes = { url: MOCK_PDF, expiresAt: new Date(Date.now() + LIMITS.linkSeconds * 1000).toISOString() };
      return json(200, res);
    }
    if (route === "POST /feedback") {
      if (!body || typeof body !== "object" || Object.keys(body).length !== 3) {
        return fail(400, "invalid_input", "Pick an answer for each question.");
      }
      const { metricsId, morePrepared, feltLikeAdvice } = body as FeedbackReq;
      if (typeof metricsId !== "string" || !Number.isInteger(morePrepared) || morePrepared < 1 || morePrepared > 5 ||
        typeof feltLikeAdvice !== "boolean") return fail(400, "invalid_input", "Pick an answer for each question.");
      if (![...rounds.values()].some((round) => round.score?.metricsId === metricsId)) {
        return fail(404, "not_found", "We couldn't find that round.");
      }
      feedback.push({ metricsId, morePrepared, feltLikeAdvice });
      return json(200, { saved: true });
    }
    return fail(404, "not_found", `The mock has no route for ${route}.`);
  };
  return Object.assign(mockFetch, { upload, uploads, feedback });
}
