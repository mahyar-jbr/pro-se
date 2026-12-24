import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.ts";
import { createRequestAccess } from "../src/user-auth.ts";

const origin = "https://backend.example.test";
const subject = "verified-fictional-user";
const guestToken = "g".repeat(43);
const id = "199fc2bf-4da4-4e2f-9c4e-cf5a54934c2a";
const signingKey = await generateKeyPair("ES256");
const jwk = { ...await exportJWK(signingKey.publicKey), kid: "fixture", alg: "ES256" };

function sign(claims: { sub?: string; exp?: number }, { kid = jwk.kid, issuer = origin, key = signingKey } = {}) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "ES256", kid })
    .setIssuer(issuer)
    .setAudience(origin)
    .sign(key.privateKey);
}

function fixture(keys: typeof fetch = async () => Response.json({ keys: [jwk] })) {
  const send = vi.fn<typeof fetch>(async (url, init) => String(url) === origin + "/auth/jwks"
    ? keys(url, init)
    : Response.json({ unexpected: true }, { status: 500 }));
  return { send, env: { backendUrl: origin, publishableKey: "public-fixture", fetch: send, version: "test" } };
}

describe("request authentication", () => {
  it("keeps the verified subject and original token despite client identity headers", async () => {
    const { env, send } = fixture();
    const access = createRequestAccess(env);
    const jwt = await sign({ sub: subject, exp: Math.floor(Date.now() / 1000) + 60 });
    const headers = new Headers({
      Authorization: `Bearer ${jwt}`, "X-Guest-Token": guestToken, "X-User-Id": "unverified-user",
    });
    expect(await access(headers)).toEqual({ kind: "signed-in", jwt, userId: subject });
    headers.delete("Authorization");
    expect(await access(headers)).toEqual({ kind: "guest", token: guestToken });
    expect(send).toHaveBeenCalledOnce();
  });

  it("requires both a subject and an expiry on otherwise valid signed tokens", async () => {
    const { env } = fixture();
    const access = createRequestAccess(env);
    for (const claims of [{ sub: subject }, { exp: Math.floor(Date.now() / 1000) + 60 }]) {
      const jwt = await sign(claims);
      const headers = new Headers({ Authorization: `Bearer ${jwt}`, "X-Guest-Token": guestToken });
      expect(await access(headers)).toBeNull();
    }
  });

  it.each([
    ["GET", "/cases"],
    ["POST", "/cases"],
    ["PATCH", `/cases/${id}`],
    ["GET", `/cases/${id}`],
    ["PUT", `/cases/${id}/timeline`],
    ["POST", "/rounds"],
    ["POST", "/turn"],
    ["POST", "/score"],
    ["POST", "/feedback"],
    ["POST", "/speech"],
  ])("%s %s requires credentials and rejects invalid Bearer alongside guest credentials", async (method, path) => {
    const { env, send } = fixture();
    const speak = vi.fn(async () => new Uint8Array());
    const app = createApp(env, undefined, undefined, speak);
    for (const headers of [new Headers(), new Headers({ Authorization: "Bearer malformed", "X-Guest-Token": guestToken })]) {
      const res = await app.request(path, {
        method,
        headers,
        ...(method === "GET" ? {} : { body: "{}" }),
      });
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toMatchObject({ error: { code: "unauthorized" } });
    }
    expect(send).not.toHaveBeenCalled();
    expect(speak).not.toHaveBeenCalled();
  });
});

describe("when the keys can't be read (SB-167)", () => {
  const now = () => Math.floor(Date.now() / 1000);
  const valid = () => sign({ sub: subject, exp: now() + 600 });
  const ask = (app: ReturnType<typeof createApp>, jwt: string, method = "GET", path = "/cases") => app.request(path, {
    method,
    headers: { Authorization: `Bearer ${jwt}`, "X-Guest-Token": guestToken },
    ...(method === "GET" ? {} : { body: "{}" }),
  });
  const ourTrouble = { error: { code: "server_error", message: "Something went wrong on our side. Try again in a minute." } };
  const noConnection: typeof fetch = async () => { throw new TypeError("fetch failed"); };
  /** A backend that's waking up can answer before it has its keys (SB-180). */
  const noKeysYet: typeof fetch = async () => Response.json({ keys: [] });

  /** The clock is ours, and so is the time limit, so a slow backend takes no time here. */
  const fakeClock = () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const limit = new AbortController();
      setTimeout(() => limit.abort(new DOMException("The operation timed out.", "TimeoutError")), ms);
      return limit.signal;
    });
  };
  const after = (ms: number): typeof fetch => (_url, init) => new Promise((done, fail) => {
    setTimeout(() => done(Response.json({ keys: [jwk] })), ms);
    init?.signal?.addEventListener("abort", () => fail(init.signal!.reason));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("waits up to 10 seconds for a backend that's waking up", async () => {
    fakeClock();
    const access = createRequestAccess(fixture(after(9_900)).env);
    const jwt = await valid();
    const waking = access(new Headers({ Authorization: `Bearer ${jwt}` }));
    await vi.advanceTimersByTimeAsync(9_900);
    expect(await waking).toEqual({ kind: "signed-in", jwt, userId: subject });

    const { env, send } = fixture(after(10_100));
    const late = ask(createApp(env), jwt);
    await vi.advanceTimersByTimeAsync(10_000);
    const res = await late;
    expect([res.status, await res.json()]).toEqual([500, ourTrouble]);
    expect(send).toHaveBeenCalledOnce();
  });

  it.each<[string, typeof fetch]>([
    ["there's no connection", noConnection],
    ["they answer 500", async () => Response.json({ keys: [jwk] }, { status: 500 })],
    ["they answer 404", async () => Response.json({ keys: [jwk] }, { status: 404 })],
    ["the answer isn't JSON", async () => new Response("<html>")],
    ["the answer has no keys", async () => Response.json({ ok: true })],
    ["the list of keys is empty", noKeysYet],
  ])("says it's our trouble when %s, and lets nobody in", async (_why, keys) => {
    const { env, send } = fixture(keys);
    const res = await ask(createApp(env), await valid());
    expect([res.status, await res.json()]).toEqual([500, ourTrouble]);
    // Nothing was read or saved for them.
    expect(send.mock.calls.map(([url]) => String(url))).toEqual([origin + "/auth/jwks"]);
  });

  it("never turns into \"Sign in\" on the way, on any route that takes a sign-in", async () => {
    const speak = vi.fn(async () => new Uint8Array());
    const { env, send } = fixture(noConnection);
    const app = createApp({ ...env, writeProof: "proof" }, undefined, undefined, speak);
    const open = ["/guest", "/health", "/purge"];
    const routes = new Set(app.routes.filter((r) => r.method !== "ALL" && !open.includes(r.path)).map((r) => `${r.method} ${r.path}`));
    expect(routes.size).toBeGreaterThanOrEqual(14);
    const jwt = await valid();
    for (const route of routes) {
      const [method, path] = route.split(" ");
      const res = await ask(app, jwt, method, path.replace(/:\w+/g, id));
      expect([route, res.status, res.headers.get("cache-control"), await res.json()]).toEqual([route, 500, "no-store", ourTrouble]);
    }
    expect(send.mock.calls.every(([url]) => String(url) === origin + "/auth/jwks")).toBe(true);
    expect(speak).not.toHaveBeenCalled();
  });

  it.each([["there was no connection", noConnection], ["the list of keys was empty", noKeysYet]])("lets them in on the very next request after %s", async (_why, asleep) => {
    let awake = false;
    const { env } = fixture(async (url, init) => awake ? Response.json({ keys: [jwk] }) : asleep(url, init));
    const access = createRequestAccess(env);
    const jwt = await valid();
    const headers = new Headers({ Authorization: `Bearer ${jwt}` });
    await expect(access(headers)).rejects.toThrow();
    awake = true;
    expect(await access(headers)).toEqual({ kind: "signed-in", jwt, userId: subject });
  });

  it("still says \"Sign in\" for a token that's bad, expired, someone else's or signed with a key we don't have", async () => {
    const claims = { sub: subject, exp: now() + 600 };
    const app = createApp(fixture().env);
    const jwt = await valid();
    for (const token of [
      await sign({ sub: subject, exp: now() - 60 }),
      await sign(claims, { key: await generateKeyPair("ES256") }),
      await sign(claims, { kid: "another" }),
      await sign(claims, { issuer: "https://elsewhere.example.test" }),
      `${jwt.slice(0, jwt.lastIndexOf("."))}.AAAA`,
      `e30.${jwt.split(".").slice(1).join(".")}`,
    ]) {
      const res = await ask(app, token);
      expect([res.status, await res.json()]).toMatchObject([401, { error: { code: "unauthorized" } }]);
    }
  });

  it.each([["can't be read", noConnection], ["are an empty list", noKeysYet]])("doesn't call a key unknown when the newest keys %s, and keeps the ones it has", async (_why, asleep) => {
    let awake = true;
    const { env } = fixture(async (url, init) => awake ? Response.json({ keys: [jwk] }) : asleep(url, init));
    const access = createRequestAccess(env);
    const headers = async (kid?: string) => new Headers({ Authorization: `Bearer ${await sign({ sub: subject, exp: now() + 600 }, { kid })}` });
    expect((await access(await headers()))?.kind).toBe("signed-in");
    // Half a minute on, a new key may have replaced this one, so they're read again.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    expect(await access(await headers("another"))).toBeNull();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    awake = false;
    await expect(access(await headers("another"))).rejects.toThrow();
    expect((await access(await headers()))?.kind).toBe("signed-in");
  });
});
