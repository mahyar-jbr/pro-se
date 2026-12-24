import { createHash } from "node:crypto";
import { handle, type LambdaEvent } from "hono/aws-lambda";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.ts";
import { LIMITS, type AiStep, type CaseRes, type RoundStepRes, type Turn } from "../contract.ts";
import { createModelAi, type ConverseFn } from "../../ai/src/index.ts";
import type { HearingAI } from "../src/hearing.ts";
import { guestRoundIpKey } from "../src/rate-limits.ts";

const id = "c1050044-13ee-4b0c-ba7c-20e122640770";
const retryId = "6e9d9493-7d49-4948-8cf2-f10b99210645";
const guestToken = "X".repeat(43);
const guest = { "X-Guest-Token": guestToken };
const backendUrl = "https://backend.example";
const env = { backendUrl, publishableKey: "public-key", writeProof: "5a".repeat(32), awsRegion: "us-east-1", version: "test" };
const sourceIp = "192.0.2.10";
const rateLimited = { error: { code: "rate_limited", message: "You've practised a lot today. Come back tomorrow." } };
const step: AiStep = {
  phase: "applicant_case", guard: null, next: { turn: "answer", timeLimitSec: 60 },
  roundDone: false, replies: [{ speaker: "adjudicator", text: "Please tell me more.", questionId: "fixture.question" }],
};
const snapshot: CaseRes = {
  id, type: "LTB_T6", title: "Practice case", details: {}, deleteAfter: "2026-12-10T00:00:00Z",
  canExtendDelete: false, notes: "Confidential notes",
  timeline: [
    { id, date: "2026-12-01", what: "I photographed the meter in Exhibit #2.", source: "user", approved: true, exhibitNumber: 2 },
    { id, date: "2026-12-01", what: "Exhibit 1 shows the thermostat.", source: "user", approved: true, exhibitNumber: 1 },
    { id, date: "2026-12-02", what: "An unapproved fact.", source: "ai", approved: false },
  ],
  exhibits: [{ id, number: 1, title: "Photo", status: "read", fileUrl: "/sample/exhibit.jpg" },
    { id, number: 2, title: "Unreadable PDF", status: "failed", failReason: "too_many_pages" },
    { id, number: 3, title: "Upload in progress", status: "uploaded" }],
  rounds: [],
};

function hearingAi() {
  return {
    openRound: vi.fn<HearingAI["openRound"]>().mockResolvedValue(step),
    turn: vi.fn<HearingAI["turn"]>().mockResolvedValue(step),
    score: vi.fn(),
  };
}

function post(body: object, headers: HeadersInit = guest): RequestInit {
  return { method: "POST", headers, body: JSON.stringify(body) };
}

beforeEach(() => {
  vi.stubEnv("AWS_PROFILE", undefined);
  vi.stubEnv("AWS_ACCESS_KEY_ID", "fixture-access");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "fixture-secret");
  vi.stubEnv("AWS_SESSION_TOKEN", undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("Hono hearing routes", () => {
  it("sends only approved case facts to the AI and signs a guest's opening with the digest", async () => {
    const result = { ...step, roundId: id, replies: [{ ...step.replies[0], seq: 1 }] };
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(snapshot))
      .mockResolvedValueOnce(Response.json({ status: "saved", response: result }));
    const ai = hearingAi();
    const app = createApp({ ...env, fetch: send }, undefined, ai);
    const response = await app.request("/rounds", post({ caseId: id, mode: "voice", phase: "applicant_case" }),
      { requestContext: { http: { sourceIp } } });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(result);
    expect(ai.openRound).toHaveBeenCalledExactlyOnceWith({
      caseType: "LTB_T6", title: "Practice case", details: {}, hearingDate: undefined,
      events: [{ date: "2026-12-01", what: "I photographed the meter in the file." },
        { date: "2026-12-01", what: "Exhibit 1 shows the thermostat.", exhibitNumber: 1 }],
      exhibits: [{ number: 1, title: "Photo", date: undefined }],
    }, { startPhase: "applicant_case" });
    for (const [, req] of send.mock.calls) {
      const headers = new Headers(req?.headers);
      expect(headers.get("authorization")).toMatch(/^AWS4-HMAC-SHA256 /);
      expect(headers.get("x-guest-token")).toBeNull();
      expect(JSON.parse(String(req?.body))).toMatchObject({
        case_id: id, token_digest: `\\x${createHash("sha256").update(guestToken).digest("hex")}`,
      });
      expect(String(req?.body)).not.toContain(guestToken);
      expect(String(req?.body)).not.toContain(sourceIp);
      expect(String(req?.body)).not.toContain(env.writeProof);
      expect(String(req?.body)).not.toContain("p_proof");
    }
    expect(JSON.parse(String(send.mock.calls[0][1]?.body))).not.toHaveProperty("guest_ip_key");
    expect(JSON.parse(String(send.mock.calls[1][1]?.body))).toMatchObject({ guest_ip_key: guestRoundIpKey(sourceIp, env.writeProof) });
  });

  it("opens a Small Claims round on its own question, with the claim number and both names", async () => {
    const claim: CaseRes = { ...snapshot, type: "SMALL_CLAIMS", details: {
      fileNumber: "SC-26-00001234-0000", plaintiffName: "Sam Rivera Design", defendantName: "Example Renovations Inc." } };
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(claim))
      .mockImplementationOnce(async (_url, req) => Response.json({ status: "saved",
        response: { ...JSON.parse(String(req?.body)).step, roundId: id } }));
    // The default AI needs no model to open a round
    const app = createApp({ ...env, fetch: send });
    const response = await app.request("/rounds", post({ caseId: id, mode: "typed" }), { requestContext: { http: { sourceIp } } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ phase: "roll_call", next: { turn: "answer" }, replies: [{
      seq: 1, speaker: "adjudicator", questionId: "sc.roll_call.open",
      text: "Good morning. This is claim SC-26-00001234-0000, Sam Rivera Design against Example Renovations Inc. Who is here for the plaintiff?",
    }] });
  });

  it.each(["LTB_T6", "SMALL_CLAIMS"] as const)("lets the database say why a %s round with nothing checked can't start, from any part of the hearing", async (type) => {
    const unchecked: CaseRes = { ...snapshot, type, timeline: snapshot.timeline.map((event) => ({ ...event, approved: false })) };
    const phases = [undefined, "roll_call", "procedure", "applicant_case", "respondent_case", "questions", "closing"] as const;
    for (const phase of phases) {
      // Null is a case that's gone or being deleted: the same answer, checked or not (SB-136).
      for (const [answer, status, code] of [[{ status: "unapproved" }, 400, "invalid_input"], [null, 404, "not_found"]] as const) {
        const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(unchecked)).mockResolvedValueOnce(Response.json(answer));
        const response = await createApp({ ...env, fetch: send }).request("/rounds", post({ caseId: id, mode: "typed", phase }),
          { requestContext: { http: { sourceIp } } });
        expect(response.status).toBe(status);
        expect(await response.json()).toMatchObject({ error: { code } });
        expect(send).toHaveBeenCalledTimes(2);
      }
    }
  });

  it("lets the database say when a guest's rounds are used up, because it can give back the one they just started", async () => {
    const full: CaseRes = { ...snapshot, rounds: Array.from({ length: LIMITS.roundsPerGuestToken }, () => ({ id, startedAt: "2026-12-24T15:00:00Z" })) };
    const round = { ...step, roundId: id, replies: [{ ...step.replies[0], seq: 1 }] };
    for (const [answer, status, body] of [
      [{ status: "saved", response: round }, 200, round], [{ status: "guest_limit" }, 429, rateLimited],
    ] as const) {
      const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(full)).mockResolvedValueOnce(Response.json(answer));
      const response = await createApp({ ...env, fetch: send }, undefined, hearingAi()).request("/rounds", post({ caseId: id, mode: "typed" }),
        { requestContext: { http: { sourceIp } } });
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual(body);
    }
  });

  it.each([
    ["SMALL_CLAIMS", "SC-25-00012345-0000", "This is a Small Claims Court trial. Who is here for the plaintiff?"],
    ["SMALL_CLAIMS", "SC-04-64542-86", "This is a Small Claims Court trial. Who is here for the plaintiff?"],
    ["LTB_T6", "046 454 286", "This is a tenant application about maintenance. Who is here for the tenant?"],
  ] as const)("opens a %s round without the number when %j would be hidden", async (type, fileNumber, line) => {
    const details = { fileNumber, unitAddress: "12 Fictional Lane", plaintiffName: "Sam Rivera Design", defendantName: "Example Renovations Inc." };
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...snapshot, type, details }))
      .mockImplementationOnce(async (_url, req) => Response.json({ status: "saved",
        response: { ...JSON.parse(String(req?.body)).step, roundId: id } }));
    const app = createApp({ ...env, fetch: send });
    const response = await app.request("/rounds", post({ caseId: id, mode: "typed" }), { requestContext: { http: { sourceIp } } });
    expect(response.status).toBe(200);
    expect((await response.json()).replies[0].text).toBe("Good morning. " + line);
    const saved = String(send.mock.calls[1][1]?.body);
    expect(saved).not.toContain("[hidden]");
    expect(saved).not.toContain(fileNumber);
  });

  it("hides a SIN or a card written like a claim number in an answer, before the AI and the transcript", async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ status: "ready", phase: step.phase, turns: [{ ...step.replies[0], seq: 1 }], snapshot }))
      .mockResolvedValueOnce(Response.json({ status: "saved", response: { ...step, roundId: id } }));
    const ai = hearingAi();
    const response = await createApp({ ...env, fetch: send }, undefined, ai).request("/turn", post({
      roundId: id, clientTurnId: retryId, text: "My SIN is SC-04-64542-86. They paid with SC-30-56930902-5904.",
    }));
    expect(response.status).toBe(200);
    const heard = "My SIN is SC-[hidden]. They paid with SC-[hidden].";
    expect(ai.turn.mock.calls[0][2]).toBe(heard);
    expect(JSON.parse(String(send.mock.calls[1][1]?.body)).user_text).toBe(heard);
  });

  it("saves an answer that hiding its numbers made too long, and the AI still hears all of it", async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ status: "ready", phase: step.phase, turns: [{ ...step.replies[0], seq: 1 }], snapshot }))
      .mockResolvedValueOnce(Response.json({ status: "saved", response: { ...step, roundId: id } }));
    const ai = hearingAi();
    const text = "acct 12345 ".repeat(360) + "He is outside my door.";
    expect(text.length).toBeLessThanOrEqual(4000);
    const response = await createApp({ ...env, fetch: send }, undefined, ai).request("/turn", post({
      roundId: id, clientTurnId: retryId, text, spokenMs: 1200,
    }));
    expect(response.status).toBe(200);
    const heard = "acct [hidden] ".repeat(360) + "He is outside my door.";
    expect(ai.turn.mock.calls[0][2]).toBe(heard);
    expect(JSON.parse(String(send.mock.calls[1][1]?.body))).toMatchObject({
      round_id: id, client_turn_id: retryId, spoken_ms: 1200, user_text: heard.slice(0, 4000),
    });
  });

  it("counts whole characters when it shortens the saved answer, as the database does", async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ status: "ready", phase: step.phase, turns: [{ ...step.replies[0], seq: 1 }], snapshot }))
      .mockResolvedValueOnce(Response.json({ status: "saved", response: { ...step, roundId: id } }));
    const response = await createApp({ ...env, fetch: send }, undefined, hearingAi()).request("/turn", post({
      roundId: id, clientTurnId: retryId, text: "acct 12345 ".repeat(200) + "\u{1F4F7}".repeat(900),
    }));
    expect(response.status).toBe(200);
    const saved: string = JSON.parse(String(send.mock.calls[1][1]?.body)).user_text;
    expect(saved).toBe("acct [hidden] ".repeat(200) + "\u{1F4F7}".repeat(900));
    expect(Array.from(saved)).toHaveLength(3700);
  });

  it("swaps half an emoji for a stand-in, because the database refuses it", async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ status: "ready", phase: step.phase, turns: [{ ...step.replies[0], seq: 1 }], snapshot }))
      .mockResolvedValueOnce(Response.json({ status: "saved", response: { ...step, roundId: id } }));
    const ai = hearingAi();
    const response = await createApp({ ...env, fetch: send }, undefined, ai).request("/turn", post({
      roundId: id, clientTurnId: retryId, text: "I took this photo \u{1F4F7} on October 3 \uD83D",
    }));
    expect(response.status).toBe(200);
    const whole = "I took this photo \u{1F4F7} on October 3 \uFFFD";
    expect(ai.turn.mock.calls[0][2]).toBe(whole);
    expect(JSON.parse(String(send.mock.calls[1][1]?.body)).user_text).toBe(whole);
  });

  it("takes the IP only from the Function URL event and returns the exact quota error", async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(snapshot))
      .mockResolvedValueOnce(Response.json({ status: "daily_limit" }));
    const http = handle(createApp({ ...env, fetch: send }, undefined, hearingAi()));
    const invoke = (event: unknown) => http(event as LambdaEvent);
    const event = {
      version: "2.0", rawPath: "/rounds", rawQueryString: "", isBase64Encoded: false,
      headers: { ...guest, host: "app.lambda-url.example", "content-type": "application/json",
        "x-forwarded-for": "203.0.113.1", "x-real-ip": "203.0.113.2", forwarded: "for=203.0.113.3" },
      requestContext: { domainName: "app.lambda-url.example", http: { method: "POST", path: "/rounds", sourceIp } },
      body: JSON.stringify({ caseId: id, mode: "typed" }),
    };
    const missing = await invoke({ ...event, requestContext: { ...event.requestContext,
      http: { method: "POST", path: "/rounds" } } });
    expect(missing.statusCode).toBe(503);
    expect(missing.headers?.["cache-control"]).toBe("no-store");
    expect(JSON.parse(missing.body)).toMatchObject({ error: { code: "server_error" } });
    expect(send).not.toHaveBeenCalled();

    const limited = await invoke(event);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers?.["cache-control"]).toBe("no-store");
    expect(JSON.parse(limited.body)).toEqual(rateLimited);
    expect(JSON.parse(String(send.mock.calls[1][1]?.body)).guest_ip_key).toBe(guestRoundIpKey(sourceIp, env.writeProof));
  });

  it("canonicalizes equivalent IPs and fails closed for invalid provenance or secret", async () => {
    const ip = (value: unknown, proof: string | undefined = env.writeProof) => guestRoundIpKey(value, proof);
    expect(ip(sourceIp)).toMatch(/^\\x[a-f0-9]{64}$/);
    expect(ip("::FFFF:192.0.2.10")).toBe(ip(sourceIp));
    expect(ip("2001:0Db8:0000:0000:0000:0000:0000:0001")).toBe(ip("2001:db8::1"));
    expect(ip("2001:db8::2")).toBe(ip("2001:db8::1"));
    expect(ip("2001:db8:0:100::1")).not.toBe(ip("2001:db8::1"));
    expect(ip(sourceIp, "7f".repeat(32))).not.toBe(ip(sourceIp));
    expect(ip(sourceIp, "weak")).toBeUndefined();
    for (const invalid of [undefined, "example.com", "192.0.2.10, 192.0.2.11", "fe80::1%en0", "127.0.0.1:80"]) {
      expect(ip(invalid)).toBeUndefined();
    }
    const send = vi.fn<typeof fetch>();
    const app = createApp({ ...env, writeProof: undefined, fetch: send }, undefined, hearingAi());
    const response = await app.request("/rounds", post({ caseId: id, mode: "typed" }),
      { requestContext: { http: { sourceIp } } });
    expect(response.status).toBe(503);
    expect(send).not.toHaveBeenCalled();
  });

  it("verifies a signed-in JWT and masks user text before AI and D77 persistence", async () => {
    const { privateKey, publicKey } = await generateKeyPair("ES256");
    const jwt = await new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: "fixture" })
      .setIssuer(backendUrl).setAudience(backendUrl).setSubject("fictional-owner")
      .setExpirationTime("1m").sign(privateKey);
    const transcript = [{ ...step.replies[0], seq: 1 }];
    const result = { ...step, roundId: id, replies: [{ ...step.replies[0], seq: 3 }] };
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ keys: [{ ...await exportJWK(publicKey), kid: "fixture", alg: "ES256" }] }))
      .mockResolvedValueOnce(Response.json({ status: "ready", phase: step.phase, turns: transcript, snapshot }))
      .mockResolvedValueOnce(Response.json({ status: "saved", response: result }));
    const ai = hearingAi();
    const app = createApp({ ...env, fetch: send }, undefined, ai);
    const response = await app.request("/turn", post({
      roundId: id, clientTurnId: retryId, text: "Bank account number is 12345678.", spokenMs: 1200,
    }, { Authorization: `Bearer ${jwt}`, ...guest }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
    expect(ai.turn.mock.calls[0].slice(1)).toEqual([
      { phase: step.phase, turns: transcript }, "Bank account number is [hidden].",
    ]);
    const [, read, write] = send.mock.calls;
    expect(new Headers(read[1]?.headers).get("authorization")).toBe(`Bearer ${jwt}`);
    expect(new Headers(write[1]?.headers).get("authorization")).toBe(`Bearer ${jwt}`);
    expect(JSON.parse(String(read[1]?.body))).not.toHaveProperty("p_proof");
    expect(JSON.parse(String(write[1]?.body))).toEqual({
      round_id: id, client_turn_id: retryId, expected_seq: 1, spoken_ms: 1200,
      user_text: "Bank account number is [hidden].", p_proof: env.writeProof,
      step: { ...step, replies: result.replies },
    });
  });

  it("binds signed-in openings to the verified bearer and rejects a user-supplied quota identity", async () => {
    const { privateKey, publicKey } = await generateKeyPair("ES256");
    const jwt = await new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: "fixture" })
      .setIssuer(backendUrl).setAudience(backendUrl).setSubject("fictional-owner")
      .setExpirationTime("1m").sign(privateKey);
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ keys: [{ ...await exportJWK(publicKey), kid: "fixture", alg: "ES256" }] }))
      .mockResolvedValueOnce(Response.json(snapshot))
      .mockResolvedValueOnce(Response.json({ status: "daily_limit" }));
    const ai = hearingAi();
    const app = createApp({ ...env, fetch: send }, undefined, ai);
    const headers = { ...guest, Authorization: `Bearer ${jwt}` };
    const req = { caseId: id, mode: "typed" };
    expect((await app.request("/rounds", post({ ...req, userId: "another-owner" }, headers))).status).toBe(400);
    expect(ai.openRound).not.toHaveBeenCalled();
    const res = await app.request("/rounds", post(req, headers));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual(rateLimited);
    const [, read, write] = send.mock.calls;
    expect(new Headers(read[1]?.headers).get("authorization")).toBe(`Bearer ${jwt}`);
    expect(new Headers(write[1]?.headers).get("authorization")).toBe(`Bearer ${jwt}`);
    expect(JSON.parse(String(write[1]?.body))).toEqual({
      case_id: id, mode: "typed", p_proof: env.writeProof, step: { ...step, replies: [{ ...step.replies[0], seq: 1 }] },
    });
  });

  // SB-140: the last answer a round allows can be the one that brings the crisis card. The card still
  // shows, the round is over, and those words are never scored, quoted or sent to the scorer.
  it.each([
    { label: "with 19 answers before it", answers: LIMITS.userTurnsPerRound - 1 },
    { label: "when every message was one", answers: 0 },
  ])("shows the crisis card on a round's 20th answer, $label", async ({ answers }) => {
    const hint = "I've written a letter for each of my kids, for after.", answer = "It stopped on November 3, 2026. That's Exhibit 1.";
    const scored: string[] = [];
    const converse = vi.fn<ConverseFn>().mockImplementation(async (input) => {
      const system = input.system?.[0]?.text ?? "", said = input.messages?.[0]?.content?.[0]?.text ?? "";
      const crisis = system.includes("crisis lines");
      if (!crisis && said.includes("#")) scored.push(said);
      const value = crisis ? { means: "", heard: said.includes(hint) ? "danger" : "none" }
        : { answered: "yes", missing: "none", flag: "none", ids: ["t6.other.first_told"], text: "I'd have to check our records.", allow: true,
          verdicts: [...said.matchAll(/#(\d+) QUESTION/g)].map((m) => ({ i: Number(m[1]), answered: "yes" })) };
      return { output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "answer", input: value as never } }] } },
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }, stopReason: "tool_use", metrics: { latencyMs: 1 }, $metadata: {} };
    });
    const ai = createModelAi({ converse, log: () => {} });
    // The adjudicator asks the same question again and again, so that the round is long enough.
    const line = { speaker: "adjudicator" as const, text: "When did the problem start?", questionId: "t6.applicant.started" };
    const turns: Turn[] = [{ ...line, seq: 1 }];
    for (let n = 1; n < LIMITS.userTurnsPerRound; n++) {
      const pause = { speaker: "adjudicator" as const, text: "Let's pause here. Take all the time you need." };
      turns.push({ seq: 2 * n, speaker: "user", text: answers ? answer : hint }, { ...(answers ? line : pause), seq: 2 * n + 1 });
    }
    const send = vi.fn<typeof fetch>().mockImplementation(async (url, req) => {
      if (String(url).endsWith("/hearing_turn_context")) return Response.json({ status: "ready", phase: "applicant_case", turns, snapshot });
      const args = JSON.parse(String(req?.body));
      return Response.json({ status: "saved", response: { ...args.step, roundId: id } });
    });
    const app = createApp({ ...env, fetch: send }, undefined, { ...ai, score: vi.fn() });
    const response = await app.request("/turn", post({ roundId: id, clientTurnId: retryId, text: hint }));
    expect(response.status).toBe(200);
    const last: RoundStepRes = await response.json();
    expect(last).toMatchObject({ guard: "distress", referral: { kind: "crisis" }, roundDone: true, next: null });

    const transcript = [...turns, { seq: turns.length + 1, speaker: "user" as const, text: hint }, ...last.replies];
    const score = await ai.score({ caseType: "LTB_T6", transcript, exhibits: [{ number: 1, title: "Photo" }] });
    expect(JSON.stringify([score, scored])).not.toContain("letter for each");
    if (answers) expect(score.checks).toMatchObject({ dates: 25, exhibits: 25, answers: 25 });
    else {
      expect(score).toEqual({ checks: { dates: 0, exhibits: 0, answers: 0, time: 0 }, highlights: [] });
      expect(scored).toEqual([]);
    }
  });

  it.each([
    { label: "replays the persisted step for simultaneous identical IDs", otherId: retryId },
    { label: "returns 409 without recomputing when distinct IDs race", otherId: "26c962da-7fe4-4d4f-8e11-05327ef7411a" },
  ])("$label", async ({ otherId }) => {
    const opening: Turn = { ...step.replies[0], seq: 1 };
    let turns: Turn[] = [opening];
    const receipts = new Map<string, RoundStepRes>();
    const send = vi.fn<typeof fetch>().mockImplementation(async (url, req) => {
      const args = JSON.parse(String(req?.body));
      const saved = receipts.get(args.client_turn_id);
      if (saved) return Response.json({ status: "saved", response: saved });
      if (String(url).endsWith("/hearing_turn_context")) {
        return Response.json({ status: "ready", phase: step.phase, turns, snapshot });
      }
      expect(String(url)).toBe(backendUrl + "/rest/rpc/save_hearing_turn");
      if (args.expected_seq !== turns.at(-1)?.seq) return Response.json({ status: "changed" });
      const response: RoundStepRes = { ...args.step, roundId: id };
      turns = [...turns, { seq: args.expected_seq + 1, speaker: "user", text: args.user_text }, ...response.replies];
      receipts.set(args.client_turn_id, response);
      return Response.json({ status: "saved", response });
    });
    const ai = hearingAi();
    let releaseBoth!: () => void;
    const bothComputing = new Promise<void>((resolve) => { releaseBoth = resolve; });
    ai.turn.mockImplementation(async (_facts, _round, text) => {
      if (ai.turn.mock.calls.length === 2) releaseBoth();
      await bothComputing;
      return { ...step, replies: [{ ...step.replies[0], text: "Reply to " + text }] };
    });
    const app = createApp({ ...env, fetch: send }, undefined, ai);
    const responses = await Promise.all([
      app.request("/turn", post({ roundId: id, clientTurnId: retryId, text: "First answer." })),
      app.request("/turn", post({ roundId: id, clientTurnId: otherId, text: "Second answer." })),
    ]);
    expect(ai.turn.mock.calls.map((call) => call[1].turns)).toEqual([[opening], [opening]]);
    expect(send).toHaveBeenCalledTimes(4);
    expect(receipts.size).toBe(1);
    expect(responses.every((response) => response.headers.get("cache-control") === "no-store")).toBe(true);
    if (otherId === retryId) {
      expect(responses.map((response) => response.status)).toEqual([200, 200]);
      for (const response of responses) expect(await response.json()).toEqual(receipts.get(retryId));
    } else {
      const [saved, rejected] = responses.sort((a, b) => a.status - b.status);
      expect(saved.status).toBe(200);
      expect(await saved.json()).toEqual([...receipts.values()][0]);
      expect(rejected.status).toBe(409);
      expect(await rejected.json()).toEqual({ error: {
        code: "invalid_input", message: "The round changed. Start a new round to keep practising.",
      } });
    }
  });

  it("returns saved replies for a retry and rejects invalid input before AI processing", async () => {
    const result = { ...step, roundId: id, roundDone: true, next: null, replies: [{ ...step.replies[0], seq: 3 }] };
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ status: "saved", response: result }));
    const ai = hearingAi();
    const app = createApp({ ...env, fetch: send }, undefined, ai);
    const req = { roundId: id, clientTurnId: retryId, text: "A retry." };
    expect((await app.request("/turn", post({ ...req, spokenMs: -1 }))).status).toBe(400);
    expect((await app.request("/turn", post({ ...req, text: "x".repeat(4001) }))).status).toBe(400);
    const oversized = await app.request("/turn", post({ ...req, text: "x".repeat(33 * 1024) }));
    expect(oversized.status).toBe(413);
    expect(oversized.headers.get("cache-control")).toBe("no-store");
    expect((await app.request("/turn", post(req, { Authorization: "Bearer invalid", ...guest }))).status).toBe(401);
    expect(send).not.toHaveBeenCalled();
    expect(await (await app.request("/turn", post(req))).json()).toEqual(result);
    expect(ai.turn).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
