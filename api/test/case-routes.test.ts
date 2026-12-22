import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.ts";

const backendUrl = "https://backend.example";
const caseId = "d838f4e5-ef6b-47e2-8a41-49df0d6295dc";
const path = `/cases/${caseId}`;
const signingKey = await generateKeyPair("ES256");
const wrongKey = await generateKeyPair("ES256");
const jwk = { ...await exportJWK(signingKey.publicKey), alg: "ES256", kid: "fixture" };
const summary = {
  id: caseId, type: "LTB_T6", title: "Fictional case", details: {},
  deleteAfter: "2027-01-10T16:00:00Z", canExtendDelete: false,
};

async function sign(options: { issuer?: string; audience?: string; subject?: string; expires?: number; forged?: boolean } = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: jwk.kid })
    .setIssuer(options.issuer ?? backendUrl)
    .setAudience(options.audience ?? backendUrl)
    .setSubject(options.subject ?? "fictional-user")
    .setExpirationTime(options.expires ?? now + 60)
    .sign(options.forged ? wrongKey.privateKey : signingKey.privateKey);
}

function appFixture(env: { writeProof?: string; backendUrl?: string; publishableKey?: string } = {}, editResult: unknown = summary) {
  const send = vi.fn<typeof fetch>().mockImplementation(async (target) => {
    if (String(target).endsWith("/auth/jwks")) return Response.json({ keys: [jwk] });
    if (String(target).endsWith("/rest/rpc/read_case_snapshot")) return Response.json(null);
    if (String(target).endsWith("/rest/rpc/list_owned_cases")) return Response.json({ cases: [{ ...summary, roundCount: 2, lastClarity: 0 }] });
    if (String(target).endsWith("/rest/rpc/create_owned_case")) return Response.json(summary);
    if (String(target).endsWith("/rest/rpc/edit_owned_case")) return Response.json(editResult);
    return Response.json({ timeline: [] });
  });
  const app = createApp({ backendUrl, publishableKey: "public-fixture", version: "test", fetch: send, ...env });
  return { app, send };
}

describe("case routes", () => {
  it("checks JWKS and forwards the verified original JWT and only the server proof", async () => {
    const { app, send } = appFixture({ writeProof: "server-proof-fixture" });
    const jwt = await sign();
    const headers = { Authorization: `Bearer ${jwt}`, "X-Guest-Token": "G".repeat(43) };
    const found = await app.request(path, { headers });
    expect(found.status).toBe(404);
    expect(found.headers.get("cache-control")).toBe("no-store");
    const saved = await app.request(path + "/timeline", {
      method: "PUT", headers, body: JSON.stringify({ events: [{
        date: "2026-12-08", what: "Bank account number is 12345678.", source: "user", approved: true,
      }] }),
    });
    expect(saved.status).toBe(200);
    expect(saved.headers.get("cache-control")).toBe("no-store");
    expect(send).toHaveBeenCalledTimes(3);
    expect(String(send.mock.calls[0][0])).toBe(backendUrl + "/auth/jwks");
    const jwksHeaders = new Headers(send.mock.calls[0][1]?.headers);
    expect(jwksHeaders.get("apikey")).toBe("public-fixture");
    expect(jwksHeaders.get("authorization")).toBeNull();
    const [readUrl, read] = send.mock.calls[1];
    expect(String(readUrl)).toBe(backendUrl + "/rest/rpc/read_case_snapshot");
    expect(JSON.parse(String(read?.body))).toEqual({ case_id: caseId });
    const [writeUrl, write] = send.mock.calls[2];
    expect(String(writeUrl)).toBe(backendUrl + "/rest/rpc/replace_case_timeline");
    for (const call of [read, write]) {
      const rpcHeaders = new Headers(call?.headers);
      expect(rpcHeaders.get("authorization")).toBe(`Bearer ${jwt}`);
      expect(rpcHeaders.get("x-guest-token")).toBeNull();
      expect(rpcHeaders.get("apikey")).toBe("public-fixture");
    }
    expect(JSON.parse(String(write?.body))).toEqual({
      case_id: caseId, p_proof: "server-proof-fixture",
      events: [{ date: "2026-12-08", what: "Bank account number is [hidden].", source: "user", approved: true }],
    });
  });

  it("rejects forged, expired, wrong-issuer, wrong-audience and blank-subject tokens before any data call", async () => {
    const { app, send } = appFixture();
    const badTokens = await Promise.all([
      sign({ forged: true }), sign({ expires: 1 }), sign({ issuer: "https://wrong.example" }),
      sign({ audience: "https://wrong.example" }), sign({ subject: " " }),
    ]);
    for (const token of badTokens) {
      const response = await app.request(path, {
        headers: { Authorization: `Bearer ${token}`, "X-Guest-Token": "G".repeat(43) },
      });
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: {
        code: "unauthorized", message: "Sign in or open the sample case.",
      } });
    }
    expect((await app.request(path)).status).toBe(401);
    expect(send).toHaveBeenCalledTimes(1);
    expect(String(send.mock.calls[0][0])).toBe(backendUrl + "/auth/jwks");
  });

  it("fails closed for unsafe backend URLs and a missing proof", async () => {
    const headers = { Authorization: `Bearer ${await sign()}` };
    const misconfigured = appFixture({ backendUrl: "http://backend.example" });
    expect((await misconfigured.app.request(path, { headers })).status).toBe(401);
    expect(misconfigured.send).not.toHaveBeenCalled();
    const missingKey = appFixture({ publishableKey: undefined });
    expect((await missingKey.app.request(path, { headers })).status).toBe(401);
    expect(missingKey.send).not.toHaveBeenCalled();
    const { app, send } = appFixture();
    const denied = await app.request(path + "/timeline", { method: "PUT", headers, body: '{"events":[]}' });
    expect(denied.status).toBe(403);
    expect(denied.headers.get("cache-control")).toBe("no-store");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("returns contract errors for oversized or malformed bodies without calling the database", async () => {
    const { app, send } = appFixture();
    const headers = { "X-Guest-Token": "G".repeat(43) };
    const oversized = await app.request(path + "/timeline", {
      method: "PUT", headers: { ...headers, "content-length": "1" }, body: "x".repeat(256 * 1024 + 1),
    });
    expect(oversized.status).toBe(413);
    expect(oversized.headers.get("cache-control")).toBe("no-store");
    expect(await oversized.json()).toMatchObject({ error: { code: "too_large" } });
    const malformed = await app.request(path + "/timeline", { method: "PUT", headers, body: '{"events":[' });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: { code: "invalid_input" } });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("signed-in case management", () => {
  const newCase = { type: "LTB_T6", title: "Fictional case", consent: true };

  it("rejects missing credentials, guest credentials and invalid Bearer tokens paired with a guest", async () => {
    const { app, send } = appFixture({ writeProof: "server-proof-fixture" });
    const guest = { "X-Guest-Token": "g".repeat(43) };
    for (const headers of [new Headers(), new Headers(guest), new Headers({ ...guest, Authorization: "Bearer invalid" })]) {
      for (const [method, route] of [["GET", "/cases"], ["POST", "/cases"], ["PATCH", path]]) {
        const response = await app.request(route, { method, headers });
        expect(response.status).toBe(401);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(await response.json()).toMatchObject({ error: { code: "unauthorized" } });
      }
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("forwards the verified JWT, masks title and notes and preserves the private roll-call details", async () => {
    const { app, send } = appFixture({ writeProof: "server-proof-fixture" });
    const jwt = await sign();
    const headers = { Authorization: `Bearer ${jwt}`, "X-User-Id": "unverified-owner" };
    const details = { fileNumber: "123456789", unitAddress: "12 Fictional Lane", tenantName: "Fictional Tenant" };
    const initial = await app.request("/cases", {
      method: "POST", headers, body: JSON.stringify({
        ...newCase, title: "  Account number is 12345678  ", hearingDate: "2028-02-29", details,
      }),
    });
    const edited = await app.request(path, {
      method: "PATCH", headers, body: JSON.stringify({
        title: "  SIN 123 456 789  ", notes: "Card 4111 1111 1111 1111, rent $1,450.", hearingDate: null, details: {},
      }),
    });
    const list = await app.request("/cases", { headers });
    for (const response of [initial, edited, list]) {
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(await initial.json()).toEqual(summary);
    expect(await edited.json()).toEqual(summary);
    expect(await list.json()).toEqual({ cases: [{ ...summary, roundCount: 2, lastClarity: 0 }] });
    const calls = send.mock.calls.slice(1);
    expect(calls.map(([url]) => String(url).split("/").at(-1))).toEqual(["create_owned_case", "edit_owned_case", "list_owned_cases"]);
    for (const [, options] of calls) {
      expect(new Headers(options?.headers).get("Authorization")).toBe(`Bearer ${jwt}`);
      expect(new Headers(options?.headers).get("X-User-Id")).toBeNull();
    }
    expect(calls.map(([, options]) => JSON.parse(String(options?.body)))).toEqual([
      { p_type: "LTB_T6", p_title: "Account number is [hidden]", p_consent: true, p_hearing_date: "2028-02-29",
        p_details: details, p_proof: "server-proof-fixture" },
      { p_case_id: caseId, p_changes: { title: "SIN [hidden]", notes: "Card [hidden], rent $1,450.", hearingDate: null, details: {} },
        p_proof: "server-proof-fixture" },
      {},
    ]);
  });

  it("creates and edits a Small Claims case with the plaintiff's and the defendant's names", async () => {
    const { app, send } = appFixture({ writeProof: "server-proof-fixture" });
    const headers = { Authorization: `Bearer ${await sign()}` };
    const details = { fileNumber: "SC-26-00001234-0000", plaintiffName: "Sam Rivera Design", defendantName: "Example Renovations Inc." };
    const status = async (method: string, route: string, body: object) =>
      (await app.request(route, { method, headers, body: JSON.stringify(body) })).status;
    expect(await status("POST", "/cases", { ...newCase, type: "SMALL_CLAIMS", details })).toBe(200);
    expect(await status("PATCH", path, { details })).toBe(200);
    const sent = send.mock.calls.slice(1).map(([, options]) => JSON.parse(String(options?.body)));
    expect(sent).toMatchObject([{ p_type: "SMALL_CLAIMS", p_details: details }, { p_changes: { details } }]);
    for (const name of ["plaintiffName", "defendantName"]) {
      expect(await status("PATCH", path, { details: { [name]: "x".repeat(121) } })).toBe(400);
    }
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("hides a SIN or a card written like a claim number everywhere but the claim number's own field", async () => {
    const { app, send } = appFixture({ writeProof: "server-proof-fixture" });
    const headers = { Authorization: `Bearer ${await sign()}` };
    const sin = "SC-04-64542-86", card = "SC-30-56930902-5904", details = { fileNumber: "SC-25-00012345-0000" };
    const request = (method: string, route: string, body: object) => app.request(route, { method, headers, body: JSON.stringify(body) });
    const answers = [
      await request("POST", "/cases", { ...newCase, type: "SMALL_CLAIMS", title: `Claim ${card}`, details }),
      await request("PATCH", path, { title: `Claim ${sin}`, notes: `My SIN is ${sin}. They paid with ${card}.` }),
      await request("PUT", `${path}/timeline`, { events: [{ date: "2026-12-08", what: `They paid with ${card}.`, source: "user", approved: true }] }),
    ];
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(send.mock.calls.slice(1).map(([, options]) => JSON.parse(String(options?.body)))).toMatchObject([
      { p_title: "Claim SC-[hidden]", p_details: details },
      { p_changes: { title: "Claim SC-[hidden]", notes: "My SIN is SC-[hidden]. They paid with SC-[hidden]." } },
      { events: [{ what: "They paid with SC-[hidden]." }] },
    ]);
  });

  it("forwards a validated retention extension through the existing D77 edit RPC", async () => {
    const { app, send } = appFixture({ writeProof: "server-proof-fixture" });
    const headers = { Authorization: `Bearer ${await sign()}` };
    const result = await app.request(path, { method: "PATCH", headers, body: JSON.stringify({ extendDelete: true }) });
    expect(result.status).toBe(200);
    expect(JSON.parse(String(send.mock.calls.at(-1)?.[1]?.body))).toEqual({
      p_case_id: caseId, p_changes: { extendDelete: true }, p_proof: "server-proof-fixture",
    });
  });

  it("rejects consent, ownership, date, size and field violations before calling a case RPC", async () => {
    const { app, send } = appFixture({ writeProof: "server-proof-fixture" });
    const headers = { Authorization: `Bearer ${await sign()}` };
    for (const body of [
      { ...newCase, consent: false }, { ...newCase, consent: "true" }, { ...newCase, consent: undefined },
      { ...newCase, userId: "foreign-owner" }, { ...newCase, type: "OTHER" }, { ...newCase, title: " " },
      { ...newCase, title: "x".repeat(81) }, { ...newCase, hearingDate: "2027-02-29" }, { ...newCase, hearingDate: null },
      { ...newCase, details: { tenantName: "x".repeat(121) } }, { ...newCase, details: { notes: "extra field" } },
    ]) {
      const response = await app.request("/cases", { method: "POST", headers, body: JSON.stringify(body) });
      expect(response.status).toBe(400);
    }
    for (const body of [
      { extendDelete: false }, { deleteAfter: "2099-01-01" }, { type: "SMALL_CLAIMS" }, { notes: "x".repeat(2001) },
      { notes: "embedded\0null" }, { details: [] }, { notes: null },
    ]) {
      const response = await app.request(path, { method: "PATCH", headers, body: JSON.stringify(body) });
      expect(response.status).toBe(400);
    }
    expect((await app.request(path, { method: "PATCH", headers, body: '{"notes":' })).status).toBe(400);
    const oversized = await app.request("/cases", {
      method: "POST", headers: { ...headers, "content-length": "1" }, body: "x".repeat(16385),
    });
    expect(oversized.status).toBe(413);
    expect(oversized.headers.get("cache-control")).toBe("no-store");
    expect((await app.request("/cases/not-an-id", { method: "PATCH", headers, body: "{}" })).status).toBe(404);
    expect(send).toHaveBeenCalledOnce();
  });

  it("fails closed without a write proof and hides a non-owned case behind 404", async () => {
    const headers = { Authorization: `Bearer ${await sign()}` };
    const noProof = appFixture();
    expect((await noProof.app.request("/cases", { method: "POST", headers, body: JSON.stringify(newCase) })).status).toBe(403);
    expect((await noProof.app.request(path, { method: "PATCH", headers, body: '{"notes":"Fictional"}' })).status).toBe(403);
    expect(noProof.send).toHaveBeenCalledOnce();
    const { app } = appFixture({ writeProof: "server-proof-fixture" }, null);
    const denied = await app.request(path, { method: "PATCH", headers, body: '{"notes":"Fictional"}' });
    expect(denied.status).toBe(404);
    expect(await denied.json()).toMatchObject({ error: { code: "not_found" } });
  });
});
