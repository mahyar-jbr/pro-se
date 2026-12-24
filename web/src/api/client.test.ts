/** Tests for the API client and for the mock's stub scripts. */
import { ApiRequestError, MESSAGES, api, buildPath, clearGuest, configureApi, ensureGuest, loadGuest } from "./client";
import { CRISIS_TEXT, REFERRAL_TEXT, createMockFetch } from "./mock";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  configureApi({ baseUrl: "/api", timeoutMs: 20_000, fetch: createMockFetch({ delayMs: 0 }), getAuthToken: async () => null });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("buildPath", () => {
  it("fills and encodes path parameters", () => {
    expect(buildPath("/cases/:id/timeline", { id: "a b" })).toBe("/cases/a%20b/timeline");
  });

  it("refuses a missing parameter", () => {
    expect(() => buildPath("/cases/:id", {})).toThrow(/Missing path parameter "id"/);
  });
});

describe("errors", () => {
  it("passes the server's plain message through", async () => {
    configureApi({ fetch: async () => jsonResponse(429, { error: { code: "rate_limited", message: "Come back tomorrow." } }) });
    await expect(api("GET /health", {})).rejects.toMatchObject({ code: "rate_limited", message: "Come back tomorrow.", status: 429 });
  });

  it("turns a non-JSON failure into a plain message", async () => {
    configureApi({ fetch: async () => new Response("<html>Bad gateway</html>", { status: 502 }) });
    await expect(api("GET /health", {})).rejects.toMatchObject({ code: "server_error", message: MESSAGES.server, status: 502 });
  });

  it("turns a dropped connection into a plain message", async () => {
    configureApi({ fetch: async () => { throw new TypeError("Failed to fetch"); } });
    await expect(api("GET /health", {})).rejects.toMatchObject({ code: "network", message: MESSAGES.network });
  });

  it("gives up after the timeout", async () => {
    configureApi({
      timeoutMs: 10,
      fetch: (_input, init) =>
        new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))),
    });
    const error = await api("GET /health", {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ code: "timeout", message: MESSAGES.timeout });
  });

  it("lets the screen cancel a call without showing an error", async () => {
    const controller = new AbortController();
    const call = api("GET /health", { signal: controller.signal });
    controller.abort();
    const error = await call.catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(ApiRequestError);
  });

  it("asks for nothing once the screen has gone, even when the sign-in's token comes after that", async () => {
    let tokenComes = (_token: string | null) => {};
    let asked = 0;
    const token = new Promise<string | null>((resolve) => (tokenComes = resolve));
    configureApi({ getAuthToken: () => token, fetch: async () => jsonResponse(200, { asked: ++asked }) });
    const controller = new AbortController();
    const call = api("POST /rounds", { body: { caseId: "c1", mode: "typed" }, signal: controller.signal });
    controller.abort();
    tokenComes("user-token");
    await expect(call).rejects.toMatchObject({ name: "AbortError" });
    expect(asked).toBe(0);
  });
});

describe("requests", () => {
  it("go to the API's own address with the signed-in token and no cookies", async () => {
    let seen: { url: string; init?: RequestInit } | undefined;
    configureApi({
      baseUrl: "https://api.example.test",
      getAuthToken: async () => "user-token",
      fetch: async (input, init) => {
        seen = { url: String(input), init };
        return jsonResponse(200, { ok: true, version: "t", db: "ok" });
      },
    });
    await api("GET /health", {});
    expect(seen?.url).toBe("https://api.example.test/health");
    expect(new Headers(seen?.init?.headers).get("Authorization")).toBe("Bearer user-token");
    expect(seen?.init?.credentials).toBe("omit");
  });

  it("send no Authorization header when signed out", async () => {
    let auth: string | null = "unset";
    configureApi({
      fetch: async (_input, init) => {
        auth = new Headers(init?.headers).get("Authorization");
        return jsonResponse(200, { ok: true, version: "t", db: "ok" });
      },
    });
    await api("GET /health", {});
    expect(auth).toBeNull();
  });
});

describe("guest token", () => {
  it("is saved once and sent on later calls", async () => {
    const seen: (string | null)[] = [];
    const mock = createMockFetch({ delayMs: 0 });
    configureApi({
      fetch: (input, init) => {
        seen.push(new Headers(init?.headers).get("X-Guest-Token"));
        return mock(input, init);
      },
    });
    const guest = await ensureGuest();
    expect(await ensureGuest()).toEqual(guest); // no second POST /guest
    await api("GET /cases/:id", { params: { id: guest.sampleCaseId } });
    expect(seen).toEqual([null, guest.guestToken]);
  });

  it("is asked for at once, while the sign-in client is still loading", async () => {
    let signInLoads = (_token: string | null) => {};
    configureApi({ getAuthToken: () => new Promise((resolve) => (signInLoads = resolve)) });
    const guest = await ensureGuest();
    // Every other call still waits to know who is calling
    let answered = false;
    const sample = api("GET /cases/:id", { params: { id: guest.sampleCaseId } }).finally(() => (answered = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(answered).toBe(false);
    signInLoads(null);
    expect((await sample).id).toBe(guest.sampleCaseId);
  });

  it("is asked for once when two screens need it at the same time", async () => {
    let posts = 0;
    const mock = createMockFetch({ delayMs: 0 });
    configureApi({
      fetch: (input, init) => {
        if (init?.method === "POST") posts++;
        return mock(input, init);
      },
    });
    const [a, b] = await Promise.all([ensureGuest(), ensureGuest()]);
    expect(a).toEqual(b);
    expect(posts).toBe(1);
  });

  it("is asked for again after a failed try", async () => {
    configureApi({ fetch: async () => { throw new TypeError("Failed to fetch"); } });
    await expect(ensureGuest()).rejects.toMatchObject({ code: "network" });
    configureApi({ fetch: createMockFetch({ delayMs: 0 }) });
    expect((await ensureGuest()).sampleCaseId).toBeTruthy();
  });

  it("is dropped when it has expired", () => {
    localStorage.setItem("shadowbox.guest", JSON.stringify({ guestToken: "t", sampleCaseId: "c", expiresAt: "2020-01-01T00:00:00Z" }));
    expect(loadGuest()).toBeNull();
    expect(localStorage.getItem("shadowbox.guest")).toBeNull();
  });

  it("is dropped when the server no longer knows it", async () => {
    await ensureGuest();
    configureApi({ fetch: async () => jsonResponse(401, { error: { code: "unauthorized", message: "Start the sample case again." } }) });
    await expect(api("GET /cases", {})).rejects.toMatchObject({ code: "unauthorized" });
    expect(loadGuest()).toBeNull();
    clearGuest();
  });
});

describe("the mock follows the stub scripts", () => {
  async function startRound() {
    const guest = await ensureGuest();
    const id = guest.sampleCaseId;
    const sample = await api("GET /cases/:id", { params: { id } });
    await expect(api("POST /rounds", { body: { caseId: id, mode: "typed" } })).rejects.toMatchObject({
      code: "invalid_input",
      message: "Check your timeline first",
    });
    await api("PUT /cases/:id/timeline", {
      params: { id },
      body: { events: sample.timeline.map(({ id: _id, ...e }) => ({ ...e, approved: true })) },
    });
    return api("POST /rounds", { body: { caseId: id, mode: "typed" } });
  }

  const say = (roundId: string, text: string, clientTurnId: string = crypto.randomUUID()) =>
    api("POST /turn", { body: { roundId, clientTurnId, text } });

  it("starts with every sample event unapproved", async () => {
    const guest = await ensureGuest();
    const sample = await api("GET /cases/:id", { params: { id: guest.sampleCaseId } });
    expect(sample.timeline.length).toBe(6);
    expect(sample.timeline.every((e) => !e.approved)).toBe(true);
  });

  it("opens at roll call, gives two replies on turn 2 and ends on turn 5", async () => {
    const open = await startRound();
    expect(open.phase).toBe("roll_call");
    expect(open.replies.map((r) => r.speaker)).toEqual(["adjudicator"]);

    const t1 = await say(open.roundId, "I'm Sam Rivera, the tenant.");
    expect(t1.next?.turn).toBe("opening");
    const t2 = await say(open.roundId, "There was no heat from November 3.");
    expect(t2.replies.map((r) => r.speaker)).toEqual(["other_side", "adjudicator"]);
    expect(t2.next?.turn).toBe("question");
    await say(open.roundId, "When did you send the technician?");
    await say(open.roundId, "On November 10 you replied. That's Exhibit 2.");
    const t5 = await say(open.roundId, "That's all.");
    expect(t5).toMatchObject({ roundDone: true, next: null });
    const seqs = [open, t1, t2, t5].flatMap((s) => s.replies.map((r) => r.seq));
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it("answers advice with the referral and distress with the crisis card, word for word", async () => {
    const open = await startRound();
    const advice = await say(open.roundId, "Should I ask for a rent abatement?");
    expect(advice).toMatchObject({ guard: "advice_request", referral: { kind: "legal_help", text: REFERRAL_TEXT } });
    const distress = await say(open.roundId, "test distress");
    expect(distress).toMatchObject({ guard: "distress", referral: { kind: "crisis", text: CRISIS_TEXT }, replies: [] });
  });

  it("returns the saved result when a turn is retried", async () => {
    const open = await startRound();
    const first = await say(open.roundId, "I'm the tenant.", "retry-1");
    const again = await say(open.roundId, "I'm the tenant.", "retry-1");
    expect(again).toEqual(first);
  });

  it("can fake a rate limit, a server error and a dropped connection", async () => {
    const open = await startRound();
    await expect(say(open.roundId, "test 429")).rejects.toMatchObject({ code: "rate_limited", status: 429 });
    await expect(say(open.roundId, "test error")).rejects.toMatchObject({ code: "server_error", status: 500 });
    await expect(say(open.roundId, "test offline")).rejects.toMatchObject({ code: "network" });
  });
});
