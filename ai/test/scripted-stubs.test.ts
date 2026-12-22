// Exercises the scripted request handler independently of its Hono adapter.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import seed from "../../sample/seed.json" with { type: "json" };
import { LIMITS, SCORE_CAPTION } from "../../api/contract.ts";
import type {
  ApiErrorCode, CaseListRes, CaseRes, CaseSummary, GuestRes, PackRes, ReadRes, RoundStepRes,
  ScoreRes, TimelineRes, UploadUrlRes,
} from "../../api/contract.ts";
import { createScriptedApi } from "../../api/stubs/index.ts";
import { CRISIS_TEXT, REFERRAL_TEXT } from "../src/guard.ts";

const DAY = 86_400_000;
const base = "http://stub.test";
const owner = { Authorization: "Bearer fixture-owner" };
const otherOwner = { Authorization: "Bearer fixture-other" };
const user = (headers: Headers) => {
  const token = headers.get("Authorization");
  return token === owner.Authorization ? "owner" : token === otherOwner.Authorization ? "other" : undefined;
};
const guestHeaders = ({ guestToken }: GuestRes) => ({ "X-Guest-Token": guestToken });

let time: number;
let handle: ReturnType<typeof createScriptedApi>;

beforeEach(() => {
  time = Date.parse("2026-12-08T00:00:00Z");
  handle = createScriptedApi({ mode: "local-scripted", now: () => time, fixtureUser: user, purgeSecret: "fixture-purge" });
});

afterEach(() => vi.unstubAllEnvs());

function request(path: string, options: { method?: string; body?: unknown; headers?: HeadersInit } = {}) {
  const headers = new Headers(options.headers);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  return handle(new Request(new URL(path, base), {
    method: options.method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  }));
}

const post = (path: string, body?: unknown, headers?: HeadersInit) => request(path, { method: "POST", body, headers });

async function succeeds<T>(response: Promise<Response>): Promise<T> {
  const res = await response;
  const body: unknown = await res.json();
  expect(res.status, JSON.stringify(body)).toBe(200);
  expect(res.headers.get("Content-Type")).toMatch(/^application\/json/);
  return body as T;
}

async function fails(response: Promise<Response>, status: number, code: ApiErrorCode) {
  const res = await response;
  expect(res.status).toBe(status);
  expect(res.headers.get("Content-Type")).toMatch(/^application\/json/);
  expect(await res.json()).toEqual({ error: { code, message: expect.any(String) } });
}

const newGuest = () => succeeds<GuestRes>(post("/guest"));
const newCase = (options: Record<string, unknown> = {}) => succeeds<CaseSummary>(post("/cases", {
  type: "LTB_T6", title: "No heat", consent: true, ...options,
}, owner));
const getCase = (id: string, headers: HeadersInit) => succeeds<CaseRes>(request(`/cases/${id}`, { headers }));
const start = (id: string, headers: HeadersInit) => succeeds<RoundStepRes>(post("/rounds", { caseId: id, mode: "typed" }, headers));
const turn = (id: string, headers: HeadersInit, text: string, clientTurnId = crypto.randomUUID()) =>
  post("/turn", { roundId: id, clientTurnId, text }, headers);

async function approveCase(id: string, headers: HeadersInit, what?: string) {
  const c = await getCase(id, headers);
  const events = c.timeline.length ? c.timeline.map(({ id: _id, ...event }) => ({ ...event, approved: true }))
    : [{ date: "2026-11-03", what: "I texted about the heat.", source: "user", approved: true }];
  if (what) events[0].what = what;
  return succeeds<TimelineRes>(request(`/cases/${id}/timeline`, { method: "PUT", body: { events }, headers }));
}

async function openingGuest() {
  const guest = await newGuest();
  const headers = guestHeaders(guest);
  await approveCase(guest.sampleCaseId, headers);
  const opening = await start(guest.sampleCaseId, headers);
  return { guest, headers, opening, id: opening.roundId };
}

describe("scripted API startup", () => {
  it("requires explicit local mode at runtime", () => {
    // An untyped caller can omit the required option.
    // @ts-expect-error Missing the explicit local mode.
    expect(() => createScriptedApi()).toThrow("only in explicit local mode");
  });

  it.each([
    ["NODE_ENV", "production"],
    ["AWS_LAMBDA_FUNCTION_NAME", "fixture-function"],
    ["AWS_LAMBDA_RUNTIME_API", "127.0.0.1:9001"],
    ["AWS_EXECUTION_ENV", "AWS_Lambda_nodejs22.x"],
    ["LAMBDA_TASK_ROOT", "/var/task"],
  ])("refuses to start in a deployment with %s set, even when opted in", (name, value) => {
    vi.stubEnv(name, value);
    expect(() => createScriptedApi({ mode: "local-scripted", fixtureUser: user, purgeSecret: "fixture-purge" }))
      .toThrow("only in explicit local mode");
  });
});

describe("scripted routes", () => {
  it("returns JSON health and safe errors for unknown routes, missing auth and bad JSON", async () => {
    expect(await succeeds(request("/health"))).toEqual({ ok: true, version: "scripted", db: "ok" });
    await fails(request("/not-supported/%3Ctest%3E"), 404, "not_found");
    await fails(request("/cases"), 401, "unauthorized");
    await fails(request("/cases", { headers: { Authorization: "Bearer arbitrary" } }), 401, "unauthorized");
    await fails(post("/cases", [], owner), 400, "invalid_input");
    await fails(handle(new Request(base + "/cases", {
      method: "POST", body: "{", headers: owner,
    })), 400, "invalid_input");
  });

  it("copies the complete seed per guest and isolates IDs, timeline edits and signed-in routes", async () => {
    const a = await newGuest();
    const b = await newGuest();
    const ha = guestHeaders(a);
    const hb = guestHeaders(b);
    expect(a.guestToken).not.toBe(b.guestToken);
    expect(a.sampleCaseId).not.toBe(b.sampleCaseId);
    expect(a.expiresAt).toBe(new Date(time + DAY).toISOString());
    const ca = await getCase(a.sampleCaseId, ha);
    const cb = await getCase(b.sampleCaseId, hb);
    expect(ca).toMatchObject({ ...seed.case, deleteAfter: a.expiresAt, canExtendDelete: false, rounds: [] });
    expect(ca.exhibits.map((e) => e.fileUrl)).toEqual(seed.exhibits.map((e) => e.file));
    expect(ca.exhibits[0].id).not.toBe(cb.exhibits[0].id);
    expect(ca.timeline).toHaveLength(seed.events.length);
    expect(ca.timeline.every((e) => e.source === "ai" && !e.approved)).toBe(true);
    expect(ca.timeline[0].id).not.toBe(cb.timeline[0].id);
    await fails(post("/rounds", { caseId: a.sampleCaseId, mode: "typed" }, ha), 400, "invalid_input");
    await fails(request(`/cases/${a.sampleCaseId}`, { headers: hb }), 404, "not_found");
    await fails(request(`/cases/${a.sampleCaseId}/timeline`, { method: "PUT", body: { events: [] }, headers: hb }), 404, "not_found");
    await fails(request(`/cases/${a.sampleCaseId}`), 401, "unauthorized");
    await fails(request("/cases", { headers: ha }), 401, "unauthorized");
    await fails(request(`/cases/${a.sampleCaseId}`, { method: "DELETE", headers: { ...ha, ...owner } }), 404, "not_found");
    const approved = await approveCase(a.sampleCaseId, ha, "My account number is 12345678.");
    expect(approved.timeline[0].what).toBe("My account number is [hidden].");
    expect(await getCase(b.sampleCaseId, hb)).toEqual(cb);
    expect(await start(a.sampleCaseId, { ...ha, ...owner })).toMatchObject({
      phase: "roll_call", replies: [{ speaker: "adjudicator", seq: 1, text: expect.stringContaining(seed.case.details.fileNumber) }],
      next: { turn: "answer", timeLimitSec: 60 }, guard: null, roundDone: false,
    });
  });

  it("validates case mutations, masks saved fields, and lists, extends and deletes only owned cases", async () => {
    await fails(post("/cases", { type: "LTB_T6", title: "Case", consent: false }, owner), 400, "invalid_input");
    await fails(post("/cases", { type: "OTHER", title: "Case", consent: true }, owner), 400, "invalid_input");
    const c = await newCase({ title: "Account 12345678", details: { fileNumber: "Case 123456789" } });
    expect(c).toMatchObject({ title: "Account [hidden]", details: { fileNumber: "Case [hidden]" }, canExtendDelete: false });
    expect(c.deleteAfter).toBe(new Date(time + 30 * DAY).toISOString());
    expect(await succeeds<CaseListRes>(request("/cases", { headers: owner }))).toEqual({ cases: [{ ...c, roundCount: 0 }] });
    expect(await succeeds<CaseListRes>(request("/cases", { headers: otherOwner }))).toEqual({ cases: [] });
    const patch = (body: unknown, headers = owner) => request(`/cases/${c.id}`, { method: "PATCH", body, headers });
    await fails(patch({ title: "Changed" }, otherOwner), 404, "not_found");
    await fails(patch({ title: "Changed", hearingDate: "2027-02-30" }), 400, "invalid_input");
    expect((await getCase(c.id, owner)).title).toBe(c.title);
    const updated = await succeeds<CaseSummary>(patch({
      hearingDate: "2027-05-01", extendDelete: true, notes: "Card 4111 1111 1111 1111",
      details: { tenantName: "Sam Rivera", unitAddress: "Unit 4, 88 Example Avenue" },
    }));
    expect(updated).toMatchObject({
      hearingDate: "2027-05-01", deleteAfter: new Date(time + 60 * DAY).toISOString(),
      canExtendDelete: false, notes: "Card [hidden]",
      details: { tenantName: "Sam Rivera", unitAddress: "Unit 4, 88 Example Avenue" },
    });
    await fails(patch({ extendDelete: true }), 400, "invalid_input");
    expect(await succeeds<CaseSummary>(patch({ hearingDate: null }))).not.toHaveProperty("hearingDate");
    await approveCase(c.id, owner);
    const round = await start(c.id, owner);
    expect(await succeeds(request(`/cases/${c.id}`, { method: "DELETE", headers: owner }))).toEqual({ deleted: true });
    await fails(request(`/cases/${c.id}`, { headers: owner }), 404, "not_found");
    await fails(turn(round.roundId, owner, "I am here"), 404, "not_found");
  });

  it("validates timeline replacements before changing state", async () => {
    const g = await newGuest();
    const headers = guestHeaders(g);
    const put = (events: unknown) => request(`/cases/${g.sampleCaseId}/timeline`, {
      method: "PUT", body: { events }, headers,
    });
    const c = await getCase(g.sampleCaseId, headers);
    await fails(put(null), 400, "invalid_input");
    await fails(put([{ date: "2026-11-03", what: "A note", source: "admin", approved: true }]), 400, "invalid_input");
    await fails(put([{ date: "2026-11-03", what: "A note", source: "user", approved: true, exhibitNumber: 99 }]), 400, "invalid_input");
    expect((await getCase(g.sampleCaseId, headers)).timeline).toEqual(c.timeline);
  });

  it("keeps a Small Claims case's claim number and both names", async () => {
    const details = { fileNumber: "SC-26-00001234-0000", plaintiffName: "Sam Rivera Design", defendantName: "Example Renovations Inc." };
    const claim = await newCase({ type: "SMALL_CLAIMS", title: "Unpaid kitchen invoice", details });
    expect(claim).toMatchObject({ type: "SMALL_CLAIMS", details });
    expect((await getCase(claim.id, owner)).details).toEqual(details);
  });

  it("issues short-lived fixture uploads, handles scripted read retries, and discards file bytes", async () => {
    const c = await newCase();
    const uploadBody = { caseId: c.id, fileName: "fail-read 123456789.pdf", contentType: "application/pdf", sizeBytes: 50 };
    await fails(post("/evidence/upload-url", uploadBody, otherOwner), 404, "not_found");
    await fails(post("/evidence/upload-url", { ...uploadBody, contentType: "image/heic" }, owner), 400, "invalid_input");
    await fails(post("/evidence/upload-url", { ...uploadBody, sizeBytes: LIMITS.maxFileBytes + 1 }, owner), 413, "too_large");
    const ticket = await succeeds<UploadUrlRes>(post("/evidence/upload-url", uploadBody, owner));
    expect(ticket).toMatchObject({ exhibitNumber: 1, expiresAt: new Date(time + 300_000).toISOString(),
      upload: { fields: { "Content-Type": "application/pdf", key: expect.stringMatching(/^scripted\//) } } });
    const path = `/evidence/${ticket.exhibitId}/read`;
    await fails(post(path, undefined, otherOwner), 404, "not_found");
    await fails(post(path, undefined, owner), 400, "invalid_input");
    const receive = (url: string) => handle(new Request(url, { method: "POST", body: "fictional bytes" }));
    expect((await receive(ticket.upload.url)).status).toBe(204);
    await fails(receive(ticket.upload.url), 404, "not_found");
    await fails(post(path, undefined, owner), 500, "server_error");
    expect((await getCase(c.id, owner)).exhibits[0]).toMatchObject({
      status: "failed", failReason: "network", contentType: "application/pdf",
    });
    const read = await succeeds<ReadRes>(post(path, undefined, owner));
    expect(read).toEqual({
      exhibit: { id: ticket.exhibitId, number: 1, title: "Uploaded exhibit 1", status: "read", contentType: "application/pdf" },
      summary: "A file you added.", events: [],
    });
    const bad = await succeeds<UploadUrlRes>(post("/evidence/upload-url", { ...uploadBody, fileName: "fail-upload.pdf" }, owner));
    await fails(receive(bad.upload.url), 500, "server_error");
    const expires = await succeeds<UploadUrlRes>(post("/evidence/upload-url", { ...uploadBody, fileName: "sample.pdf" }, owner));
    expect(expires.exhibitNumber).toBe(3);
    time += 300_000;
    await fails(receive(expires.upload.url), 404, "not_found");
  });

  it("checks pack ownership and returns an expiring fictional PDF", async () => {
    const g = await newGuest();
    const other = await newGuest();
    const path = `/pack/${g.sampleCaseId}`;
    await fails(request(path, { headers: guestHeaders(other) }), 404, "not_found");
    const pack = await succeeds<PackRes>(request(path, { headers: guestHeaders(g) }));
    expect(pack.expiresAt).toBe(new Date(time + 300_000).toISOString());
    expect(pack.url).toMatch(/^data:application\/pdf;base64,/);
    expect(atob(pack.url.split(",")[1])).toMatch(/^%PDF-1.4[\s\S]*Scripted hearing pack[\s\S]*%%EOF/);
  });

  it("counts only expired rows on authenticated fixture purge and rejects expired guest tokens", async () => {
    const g = await newGuest();
    const c = await newCase();
    const purge = (secret: string) => post("/purge", undefined, { "X-Purge-Secret": secret });
    await fails(purge("wrong"), 401, "unauthorized");
    expect(await succeeds(purge("fixture-purge"))).toEqual({ deletedCases: 0 });
    time += DAY;
    await fails(request(`/cases/${g.sampleCaseId}`, { headers: guestHeaders(g) }), 401, "unauthorized");
    expect(await succeeds(purge("fixture-purge"))).toEqual({ deletedCases: 1 });
    expect(await succeeds(purge("fixture-purge"))).toEqual({ deletedCases: 0 });
    time += 29 * DAY;
    expect(await succeeds(purge("fixture-purge"))).toEqual({ deletedCases: 1 });
    await fails(request(`/cases/${c.id}`, { headers: owner }), 404, "not_found");
  });
});

describe("scripted hearing", () => {
  it("returns two replies on turn 2 and ends on turn 5, even with concurrent retry requests", async () => {
    const { id, headers } = await openingGuest();
    const firstKey = crypto.randomUUID();
    const [first, repeat] = await Promise.all([
      succeeds<RoundStepRes>(turn(id, headers, "I am here.", firstKey)),
      succeeds<RoundStepRes>(turn(id, headers, "I am here.", firstKey)),
    ]);
    expect(first).toEqual(repeat);
    expect(first).toMatchObject({ replies: [{ seq: 3 }], next: { turn: "opening", timeLimitSec: 180 } });
    const two = await succeeds<RoundStepRes>(turn(id, headers, "The heat stopped."));
    expect(two).toMatchObject({ phase: "respondent_case", next: { turn: "question", timeLimitSec: 60 },
      replies: [{ seq: 5, speaker: "other_side" }, { seq: 6, speaker: "adjudicator", questionId: expect.any(String) }] });
    for (let count = 3; count < 5; count++) {
      expect((await succeeds<RoundStepRes>(turn(id, headers, "I emailed."))).roundDone).toBe(false);
    }
    const finalKey = crypto.randomUUID();
    const final = await succeeds<RoundStepRes>(turn(id, headers, "That is all.", finalKey));
    expect(final).toMatchObject({ roundDone: true, next: null, phase: "closing", replies: [{ seq: 12 }] });
    expect(await succeeds(turn(id, headers, "A different body for the same ID.", finalKey))).toEqual(final);
    await fails(turn(id, headers, "One more thing."), 400, "invalid_input");
  });

  it("gives the scripted advice and crisis referrals and closes on a guarded fifth turn", async () => {
    const { id, headers } = await openingGuest();
    expect(await succeeds(turn(id, headers, "Should I ask for this?"))).toMatchObject({
      guard: "advice_request", referral: { kind: "legal_help", text: REFERRAL_TEXT }, roundDone: false,
    });
    expect(await succeeds(turn(id, headers, "test distress"))).toMatchObject({
      guard: "distress", referral: { kind: "crisis", text: CRISIS_TEXT }, replies: [], roundDone: false,
    });
    await succeeds(turn(id, headers, "Answer 3"));
    await succeeds(turn(id, headers, "Answer 4"));
    expect(await succeeds(turn(id, headers, "test distress"))).toMatchObject({
      guard: "distress", replies: [], roundDone: true, next: null, phase: "closing",
    });
  });

  it("returns scripted 429 and 500 errors without advancing the turn or saving the retry key", async () => {
    const { id, headers } = await openingGuest();
    const key = crypto.randomUUID();
    const limited = await turn(id, headers, "TEST 429", key);
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({
      error: { code: "rate_limited", message: "You've practised a lot today. Come back tomorrow." },
    });
    await fails(turn(id, headers, "test error", key), 500, "server_error");
    await fails(post("/turn", { roundId: id, clientTurnId: key, text: "" }, headers), 400, "invalid_input");
    expect(await succeeds(turn(id, headers, "I am here.", key))).toMatchObject({ replies: [{ seq: 3 }] });
    expect(await succeeds(turn(id, headers, "I emailed."))).toMatchObject({ replies: [{ seq: 5 }, { seq: 6 }] });
  });

  it("isolates rounds, scores and feedback, closes on scoring, and masks quoted text", async () => {
    const { id, headers, guest } = await openingGuest();
    const b = await newGuest();
    const hb = guestHeaders(b);
    await fails(turn(id, hb, "I emailed."), 404, "not_found");
    await fails(post("/score", { roundId: id }, hb), 404, "not_found");
    await succeeds(turn(id, headers, "I emailed the bill with account 12345678."));
    const score = await succeeds<ScoreRes>(post("/score", { roundId: id }, headers));
    expect(score).toMatchObject({
      caption: SCORE_CAPTION, clarity: 45, checks: { dates: 0, exhibits: 0, answers: 20, time: 25 },
      highlights: [{ quote: "I emailed the bill with account [hidden].", note: expect.any(String) }],
    });
    expect(await succeeds(post("/score", { roundId: id }, headers))).toEqual(score);
    expect((await getCase(guest.sampleCaseId, headers)).rounds).toMatchObject([{ id, clarity: 45 }]);
    await fails(turn(id, headers, "Another answer."), 400, "invalid_input");
    const answers = { metricsId: score.metricsId, morePrepared: 5, feltLikeAdvice: false };
    await fails(post("/feedback", answers, hb), 404, "not_found");
    await fails(post("/feedback", { ...answers, morePrepared: 6 }, headers), 400, "invalid_input");
    await fails(post("/feedback", { ...answers, feltLikeAdvice: "false" }, headers), 400, "invalid_input");
    await fails(post("/feedback", { ...answers, comment: "Legacy survey input" }, headers), 400, "invalid_input");
    expect(await succeeds(post("/feedback", answers, headers))).toEqual({ saved: true });
  });

  it("caps each guest independently at five rounds", async () => {
    const { headers, guest } = await openingGuest();
    for (let i = 1; i < LIMITS.roundsPerGuestToken; i++) await start(guest.sampleCaseId, headers);
    await fails(post("/rounds", { caseId: guest.sampleCaseId, mode: "typed" }, headers), 429, "rate_limited");
    expect((await openingGuest()).opening.roundDone).toBe(false);
  });
});
