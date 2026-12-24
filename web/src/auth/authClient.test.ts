/** Tests for sign-in over Gen 3's client (plain errors, tokens only when signed in, nothing personal sent) and its local stand-in. */
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { MESSAGES } from "../api/client";
import { authClientOver, createAuthClient, LINK_DEAD, ResetLinkError, type Gen3Auth } from "./authClient";
import { createMockAuth } from "./mockAuth";

vi.mock("@aws-amplifygen3/backend-client-js", () => ({
  createClient: vi.fn(() => ({
    auth: { $store: { get: () => ({ likelySignedIn: false }) }, getSession: async () => ({ data: { session: null }, error: null }) },
  })),
}));

type Problem = { code?: string; status?: number; message: string };
const sam = { id: "u1", email: "sam@example.test", name: "Pro Se user" };

/** A stand-in for Gen 3's auth client: one session, and a record of every call. */
function gen3(options: { session?: { access_token: string } | null; problem?: Problem } = {}) {
  const calls: string[] = [];
  let session = options.session ? { ...options.session, user: sam } : null;
  const result = <T>(data: T) => ({ data, error: options.problem ?? null });
  const auth = {
    $store: { get: () => ({ likelySignedIn: session !== null }) },
    getSession: async () => {
      calls.push("getSession");
      return { data: { session }, error: null };
    },
    signIn: {
      email: async (params: object) => {
        calls.push(`signIn ${JSON.stringify(params)}`);
        return result({ user: options.problem ? null : sam, session });
      },
    },
    signUp: {
      email: async (params: object) => {
        calls.push(`signUp ${JSON.stringify(params)}`);
        return result({ user: options.problem ? null : sam, session });
      },
    },
    signOut: async () => {
      calls.push("signOut");
      session = null;
      return { error: null };
    },
    requestPasswordReset: async (params: object) => {
      calls.push(`requestPasswordReset ${JSON.stringify(params)}`);
      return result({});
    },
    resetPassword: async (params: object) => {
      calls.push(`resetPassword ${JSON.stringify(params)}`);
      if (!options.problem) session = null; // the backend ends every session
      return result({});
    },
  };
  return { auth: auth as unknown as Gen3Auth, calls };
}

describe("authClient", () => {
  it("keeps the session in this tab only, sent in a header, never in a cookie", async () => {
    const client = createAuthClient("https://backend.example.test", "publishable-key");
    expect(await client.getSession()).toBeNull();
    expect(createClient).toHaveBeenCalledWith("https://backend.example.test", "publishable-key", {
      auth: { authMode: "token", sessionStore: "sessionStorage" },
    });
  });

  it("says plainly when the build has no backend address, and has no one signed in", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const client = createAuthClient("", "");
    expect(quiet).toHaveBeenCalledOnce();
    expect(await client.getSession()).toBeNull();
    expect(await client.getToken()).toBeNull();
    await expect(client.signIn("a@b.test", "long-enough")).rejects.toThrow(MESSAGES.server);
  });

  it("turns the backend's error codes into plain words", async () => {
    const signIn = (problem: Problem) => authClientOver(gen3({ problem }).auth).signIn("a@b.test", "nope-nope");
    await expect(signIn({ code: "invalid_credentials", status: 401, message: "x" })).rejects.toThrow("That email and password don't match.");
    await expect(signIn({ code: "INVALID_EMAIL_OR_PASSWORD", status: 401, message: "x" })).rejects.toThrow("That email and password don't match.");
    await expect(signIn({ status: 0, message: "Failed to fetch" })).rejects.toThrow(MESSAGES.network);
    await expect(signIn({ code: "something_new", status: 500, message: "x" })).rejects.toThrow(MESSAGES.server);
    const signUp = authClientOver(gen3({ problem: { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", status: 422, message: "x" } }).auth).signUp("a@b.test", "long-enough");
    await expect(signUp).rejects.toThrow("There's already an account with that email. Sign in instead.");
  });

  it("sends no name of the user's own when creating an account", async () => {
    const { auth, calls } = gen3({ session: { access_token: "jwt" } });
    expect(await authClientOver(auth).signUp("sam@example.test", "long-enough")).toEqual({ id: "u1", email: "sam@example.test" });
    expect(calls).toEqual([`signUp ${JSON.stringify({ email: "sam@example.test", password: "long-enough", name: "Pro Se user" })}`]);
  });

  it("gives the API the session's access token while signed in, and none after signing out", async () => {
    const { auth } = gen3({ session: { access_token: "the-session-jwt" } });
    const client = authClientOver(auth);
    expect(await client.getSession()).toEqual({ id: "u1", email: "sam@example.test" });
    expect(await client.getToken()).toBe("the-session-jwt");
    await client.signOut();
    expect(await client.getToken()).toBeNull();
    expect(await client.getSession()).toBeNull();
  });
});

describe("over Gen 3's real client", () => {
  /** A token that runs out then. Its parts have no "=" at the end, or the client can't read when that is. */
  const jwtUntil = (exp: number) => ["{}", JSON.stringify({ sub: "u1", email: "sam@example.test", exp }), "sig"].map((part) => btoa(part).replace(/=+$/, "")).join(".");
  const jwt = jwtUntil(4102444800);

  /** Gen 3's own client in token mode, over a stand-in backend that takes a moment to answer and records each request. */
  async function real() {
    const gen3Client = await vi.importActual<typeof import("@aws-amplifygen3/backend-client-js")>("@aws-amplifygen3/backend-client-js");
    const requests: string[] = [];
    const answers: Record<string, object> = {
      "/auth/sign-in/email": { user: sam, token: "session" },
      "/auth/get-session": { user: sam, session: { id: "s1", userId: sam.id } },
      "/auth/token": { token: jwt },
    };
    /** What the backend does instead of answering. */
    const trouble: { now: null | (() => Response) } = { now: null };
    const backend = async (input: RequestInfo | URL) => {
      const { pathname } = new URL(input instanceof Request ? input.url : String(input));
      requests.push(pathname);
      await new Promise((done) => setTimeout(done, 10));
      if (trouble.now) return trouble.now();
      const headers: HeadersInit = pathname === "/auth/sign-in/email" ? { "X-AmplifyGen3-Set-Session": JSON.stringify(["__Host-amplifygen3.session_token=one; Path=/; Secure"]) } : {};
      return Response.json(answers[pathname] ?? {}, { headers });
    };
    const { auth } = gen3Client.createClient("https://backend.example.test", "publishable-key", {
      auth: { authMode: "token", sessionStore: "memory" },
      global: { fetch: backend },
    });
    return { client: authClientOver(auth), requests, answers, trouble };
  }

  it("gives the first call its token when Sign in was pressed before the client had loaded", async () => {
    const { client } = await real();
    // As the client's file arrives, the app reads the session and the waiting sign-in goes out, both
    // before the client's own start-up check. That check then holds back the client's signed-in flag.
    void client.getSession();
    await client.signIn("sam@example.test", "long-enough");
    expect(await client.getToken()).toBe(jwt);
  });

  it("makes no request on a guest's calls", async () => {
    const { client, requests } = await real();
    expect(await Promise.all([client.getToken(), client.getToken()])).toEqual([null, null]);
    await new Promise((done) => setTimeout(done, 20)); // the client's own start-up check has run
    expect(await client.getToken()).toBeNull();
    expect(requests).toEqual([]);
  });

  it("doesn't take someone for signed out when the backend can't renew their token", async () => {
    const { client, answers, trouble } = await real();
    answers["/auth/token"] = { token: jwtUntil(1) }; // ran out long ago
    await client.signIn("sam@example.test", "long-enough");
    await new Promise((done) => setTimeout(done, 60)); // the client's own checks after a sign-in are over
    trouble.now = () => Response.json({ message: "waking" }, { status: 500 });
    await expect(client.getToken()).rejects.toMatchObject({ code: "server_error", status: 500, message: MESSAGES.server });
    trouble.now = () => {
      throw new TypeError("Failed to fetch");
    };
    await expect(client.getToken()).rejects.toMatchObject({ code: "network", status: null, message: MESSAGES.network });

    trouble.now = null;
    answers["/auth/get-session"] = {}; // but when the backend answers that nobody is signed in, there's no token
    expect(await client.getToken()).toBeNull();
  });
});

describe("password reset", () => {
  it("asks for the link with only the email and where the link should open", async () => {
    const { auth, calls } = gen3();
    await authClientOver(auth).requestReset("sam@example.test", "https://shadowbox.test/reset-password");
    expect(calls).toEqual([`requestPasswordReset ${JSON.stringify({ email: "sam@example.test", redirectTo: "https://shadowbox.test/reset-password" })}`]);
    const offline = authClientOver(gen3({ problem: { status: 0, message: "Failed to fetch" } }).auth);
    await expect(offline.requestReset("sam@example.test", "https://shadowbox.test/reset-password")).rejects.toThrow(MESSAGES.network);
  });

  it("saves the new password with the link's token, then forgets this tab's session", async () => {
    const { auth, calls } = gen3({ session: { access_token: "old-jwt" } });
    const client = authClientOver(auth);
    await client.resetPassword("one-time-token", "a-new-password");
    expect(calls).toEqual([`resetPassword ${JSON.stringify({ token: "one-time-token", newPassword: "a-new-password" })}`]);
    expect(await client.getToken()).toBeNull();
  });

  it("calls a refused link dead, and keeps a refused password's own words", async () => {
    const reset = (problem: Problem) => authClientOver(gen3({ problem }).auth).resetPassword("one-time-token", "a-new-password");
    await expect(reset({ code: "INVALID_TOKEN", status: 400, message: "invalid token" })).rejects.toBeInstanceOf(ResetLinkError);
    await expect(reset({ code: "something_new", status: 400, message: "x" })).rejects.toThrow(LINK_DEAD);
    await expect(reset({ code: "PASSWORD_TOO_SHORT", status: 400, message: "x" })).rejects.toThrow("Use at least 8 characters for your password.");
    await expect(reset({ code: "PASSWORD_TOO_SHORT", status: 400, message: "x" })).rejects.not.toBeInstanceOf(ResetLinkError);
    await expect(reset({ status: 0, message: "Failed to fetch" })).rejects.toThrow(MESSAGES.network);
    await expect(reset({ code: "over_request_rate_limit", status: 429, message: "x" })).rejects.toThrow(MESSAGES.server);
    await expect(reset({ status: 500, message: "x" })).rejects.toThrow(MESSAGES.server);
  });
});

describe("mockAuth", () => {
  it("emails a link only for an account, answers the same either way, and lets a link work once", async () => {
    const links: string[] = [];
    const log = vi.spyOn(console, "info").mockImplementation((line: string) => void links.push(line));
    const auth = createMockAuth();
    await auth.signUp("sam@example.test", "old-password");
    await auth.signOut();
    await expect(auth.requestReset("nobody@example.test", "http://localhost/reset-password")).resolves.toBeUndefined();
    expect(links).toEqual([]);
    await expect(auth.requestReset("Sam@Example.test ", "http://localhost/reset-password")).resolves.toBeUndefined();
    expect(links).toHaveLength(1);
    const token = new URL(links[0]!.replace("Reset link: ", "")).searchParams.get("token")!;
    await auth.resetPassword(token, "new-password");
    await expect(auth.signIn("sam@example.test", "old-password")).rejects.toThrow("That email and password don't match.");
    await expect(auth.signIn("sam@example.test", "new-password")).resolves.toMatchObject({ email: "sam@example.test" });
    await expect(auth.resetPassword(token, "another-password")).rejects.toBeInstanceOf(ResetLinkError);
    log.mockRestore();
  });

  it("sends the local scripted API's fixture token once signed in, and none when signed out", async () => {
    const auth = createMockAuth("local-dev-token");
    expect(await auth.getToken()).toBeNull();
    await auth.signUp("a@b.test", "long-enough");
    expect(await auth.getToken()).toBe("local-dev-token");
    await auth.signOut();
    expect(await auth.getToken()).toBeNull();
  });
});
