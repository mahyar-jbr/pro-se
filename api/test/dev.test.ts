// Run the local Node entry point and exercise Hono over a real loopback socket.
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { SCORE_CAPTION } from "../contract.ts";
import type { Routes, TimelineReq } from "../contract.ts";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const fixture = {
  ...process.env, NODE_ENV: "development", PORT: "0", APP_VERSION: "local-test", AMPLIFY_BACKEND_URL: undefined,
  AWS_LAMBDA_FUNCTION_NAME: undefined, AWS_LAMBDA_RUNTIME_API: undefined, AWS_EXECUTION_ENV: undefined, LAMBDA_TASK_ROOT: undefined,
  NOLO_API_MODE: "local-scripted", NOLO_FIXTURE_USER_TOKEN: "fictional-user", NOLO_FIXTURE_PURGE_SECRET: "fictional-purge",
  SHADOWBOX_API_MODE: undefined, SHADOWBOX_FIXTURE_USER_TOKEN: undefined, SHADOWBOX_FIXTURE_PURGE_SECRET: undefined,
};

async function withServer(env: NodeJS.ProcessEnv, run: (base: string) => Promise<void>) {
  const child = spawn(process.execPath, ["src/dev.ts"], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  const closed = once(child, "close");
  let stdout = "";
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    const base = await new Promise<string>((resolve, reject) => {
      deadline = setTimeout(() => reject(new Error("Local API did not start.")), 5_000);
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
        const address = stdout.match(/Nolo API on (http:\/\/\S+)\n/);
        if (address) resolve(address[1]);
      });
      void closed.then(() => reject(new Error(`Local API exited before listening. ${stderr}`)), reject);
    });
    expect(new URL(base).hostname).toBe("127.0.0.1");
    await run(base);
  } finally {
    clearTimeout(deadline);
    child.kill();
    await closed;
  }
}

it("serves all 16 contract routes over HTTP and completes the scripted hearing", async () => {
  await withServer(fixture, async (base) => {
    const covered = new Set<keyof Routes>();
    async function send<K extends keyof Routes>(route: K, options: { path?: string; headers?: HeadersInit; body?: Routes[K]["req"] } = {}) {
      covered.add(route);
      const [method, path] = route.split(" ");
      const headers = new Headers(options.headers);
      if (options.body !== undefined) headers.set("Content-Type", "application/json");
      return fetch(base + (options.path ?? path), {
        method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body), signal: AbortSignal.timeout(4_000),
      });
    }
    async function ok<K extends keyof Routes>(route: K, options?: Parameters<typeof send<K>>[1]): Promise<Routes[K]["res"]> {
      const response = await send(route, options);
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      return response.json() as Promise<Routes[K]["res"]>;
    }

    expect(await ok("GET /health")).toEqual({ ok: true, version: "scripted", db: "ok" });
    const guest = await ok("POST /guest");
    const other = await ok("POST /guest");
    const headers = { "X-Guest-Token": guest.guestToken };
    const foreign = { "X-Guest-Token": other.guestToken };
    const casePath = `/cases/${guest.sampleCaseId}`;
    const sample = await ok("GET /cases/:id", { path: casePath, headers });
    expect(sample.exhibits).toHaveLength(6);
    expect(sample.timeline).toHaveLength(7);
    expect(sample.timeline.every((event) => !event.approved)).toBe(true);
    expect((await send("GET /cases/:id", { path: casePath, headers: foreign })).status).toBe(404);

    expect((await send("POST /rounds", { headers, body: { caseId: sample.id, mode: "typed" } })).status).toBe(400);
    const events: TimelineReq["events"] = sample.timeline.map(({ id: _id, ...event }) => ({ ...event, approved: true }));
    expect((await ok("PUT /cases/:id/timeline", { path: `${casePath}/timeline`, headers, body: { events } })).timeline)
      .toMatchObject(events);
    const opening = await ok("POST /rounds", { headers, body: { caseId: sample.id, mode: "typed" } });
    const firstId = crypto.randomUUID();
    const answer = (text: string, clientTurnId = crypto.randomUUID()) => ({ headers, body: { roundId: opening.roundId, text, clientTurnId } });
    const limited = await send("POST /turn", answer("test 429", firstId));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: { code: "rate_limited", message: "You've practised a lot today. Come back tomorrow." } });
    const failure = await send("POST /turn", answer("test error", firstId));
    expect(failure.status).toBe(500);
    expect(await failure.json()).toMatchObject({ error: { code: "server_error" } });
    const first = await ok("POST /turn", answer("I emailed the bill with account 12345678.", firstId));
    expect(first.replies[0].seq).toBe(3);
    expect(await ok("POST /turn", answer("I retried the same answer.", firstId))).toEqual(first);
    expect((await ok("POST /turn", answer("Here is Exhibit 2."))).replies).toHaveLength(2);
    expect(await ok("POST /turn", answer("Should I ask for extra rent?"))).toMatchObject({ guard: "advice_request", referral: { kind: "legal_help" } });
    expect(await ok("POST /turn", answer("test distress"))).toMatchObject({ guard: "distress", replies: [], referral: { kind: "crisis" } });
    expect(await ok("POST /turn", answer("That is my final answer."))).toMatchObject({ roundDone: true, phase: "closing", next: null });
    expect((await send("POST /turn", answer("A sixth answer."))).status).toBe(400);
    const scoreBody = { roundId: opening.roundId };
    expect((await send("POST /score", { headers: foreign, body: scoreBody })).status).toBe(404);
    const score = await ok("POST /score", { headers, body: scoreBody });
    expect(score.caption).toBe(SCORE_CAPTION);
    expect(score.highlights[0].quote).toContain("account [hidden]");
    expect(await ok("POST /score", { headers, body: scoreBody })).toEqual(score);
    expect((await ok("GET /cases/:id", { path: casePath, headers })).rounds).toEqual([{
      id: opening.roundId, startedAt: expect.any(String), clarity: score.clarity, checks: score.checks,
    }]);
    const feedback = { metricsId: score.metricsId, morePrepared: 4, feltLikeAdvice: false } as const;
    expect((await send("POST /feedback", { headers: foreign, body: feedback })).status).toBe(404);
    const legacyFeedback = { ...feedback, comment: "Fictional legacy input" };
    expect((await send("POST /feedback", { headers, body: legacyFeedback })).status).toBe(400);
    expect(await ok("POST /feedback", { headers, body: feedback })).toEqual({ saved: true });
    expect((await ok("GET /pack/:caseId", { path: `/pack/${sample.id}`, headers })).url).toMatch(/^data:application\/pdf;base64,/);

    const user = { Authorization: "Bearer fictional-user" };
    expect((await send("GET /cases", { headers: { Authorization: "Bearer arbitrary" } })).status).toBe(401);
    const signedIn = await ok("POST /cases", { headers: user, body: { type: "LTB_T6", title: "Fictional case", consent: true } });
    expect((await ok("GET /cases", { headers: user })).cases[0].id).toBe(signedIn.id);
    const signedInPath = `/cases/${signedIn.id}`;
    expect((await ok("PATCH /cases/:id", { path: signedInPath, headers: user, body: { notes: "My account number is 12345678" } })).notes)
      .toBe("My account number is [hidden]");
    const upload = await ok("POST /evidence/upload-url", { headers: user, body: {
      caseId: signedIn.id, fileName: "fail-read.pdf", contentType: "application/pdf", sizeBytes: 16,
    } });
    expect(new URL(upload.upload.url).origin).toBe(base);
    const form = new FormData();
    for (const [key, value] of Object.entries(upload.upload.fields)) form.set(key, value);
    form.set("file", new Blob(["fixture PDF"], { type: "application/pdf" }), "fixture.pdf");
    const uploaded = await fetch(upload.upload.url, { method: "POST", body: form, signal: AbortSignal.timeout(4_000) });
    expect(uploaded.status).toBe(204);
    expect((await fetch(upload.upload.url, { method: "POST", body: form, signal: AbortSignal.timeout(4_000) })).status).toBe(404);
    const exhibitPath = `/evidence/${upload.exhibitId}/read`;
    expect((await send("POST /evidence/:exhibitId/read", { path: exhibitPath, headers: user })).status).toBe(500);
    expect((await ok("POST /evidence/:exhibitId/read", { path: exhibitPath, headers: user })).exhibit.status).toBe("read");
    expect(await ok("DELETE /cases/:id", { path: signedInPath, headers: user })).toEqual({ deleted: true });
    expect((await send("POST /purge")).status).toBe(401);
    expect(await ok("POST /purge", { headers: { "X-Purge-Secret": "fictional-purge" } })).toEqual({ deletedCases: 0 });
    expect(covered.size).toBe(16);

    const preflight = (origin: string) => fetch(base + "/turn", { method: "OPTIONS", headers: {
      Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-guest-token",
    }, signal: AbortSignal.timeout(4_000) });
    expect((await preflight("http://localhost:5173")).headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:5173");
    expect((await preflight("https://example.com")).headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
}, 15_000);

it("keeps the standard health and requires a backend when the Nolo setting overrides the old scripted flag", async () => {
  await withServer({ ...fixture, NOLO_API_MODE: "", SHADOWBOX_API_MODE: "local-scripted" }, async (base) => {
    const health = await fetch(base + "/health", { signal: AbortSignal.timeout(4_000) });
    expect(health.status).toBe(503);
    expect(await health.json()).toEqual({ ok: false, version: "local-test", db: "down" });
    const guest = await fetch(base + "/guest", { method: "POST", signal: AbortSignal.timeout(4_000) });
    expect(guest.status).toBe(500);
    expect(guest.headers.get("Cache-Control")).toBe("no-store");
    expect(await guest.json()).toMatchObject({ error: { code: "server_error" } });
  });
}, 10_000);

it("accepts the legacy local-only variables and gives the Nolo fixture credential precedence", async () => {
  const legacy = {
    ...fixture, NOLO_API_MODE: undefined, NOLO_FIXTURE_PURGE_SECRET: undefined,
    SHADOWBOX_API_MODE: "local-scripted", SHADOWBOX_FIXTURE_USER_TOKEN: "fictional-legacy-user",
    SHADOWBOX_FIXTURE_PURGE_SECRET: "fictional-legacy-purge",
  };
  await withServer({ ...legacy, NOLO_FIXTURE_USER_TOKEN: undefined }, async (base) => {
    const response = await fetch(base + "/cases", { headers: { Authorization: "Bearer fictional-legacy-user" } });
    expect(response.status).toBe(200);
    expect((await fetch(base + "/purge", {
      method: "POST", headers: { "X-Purge-Secret": "fictional-legacy-purge" },
    })).status).toBe(200);
  });
  await withServer(legacy, async (base) => {
    const cases = (token: string) => fetch(base + "/cases", { headers: { Authorization: `Bearer ${token}` } });
    expect((await cases("fictional-legacy-user")).status).toBe(401);
    expect((await cases("fictional-user")).status).toBe(200);
  });
}, 10_000);

it.each([
  { NODE_ENV: "production" }, { AWS_LAMBDA_FUNCTION_NAME: "fictional-function" },
])("refuses scripted startup with deployment environment %j", async (deployment) => {
  await expect(promisify(execFile)(process.execPath, ["src/dev.ts"], {
    cwd, env: { ...fixture, ...deployment }, timeout: 5_000,
  })).rejects.toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("only in explicit local mode") });
});
