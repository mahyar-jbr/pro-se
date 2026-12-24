/** What people see while the backend wakes: it sleeps when nobody uses it, and one wake took 30 seconds. And what wakes it before they need it. */
import { readFileSync } from "node:fs";
import { URL as NodeURL, fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { App } from "./App";
import { ApiRequestError, MESSAGES, api, configureApi, ensureGuest } from "./api/client";
import { createMockFetch } from "./api/mock";
import { AuthProvider } from "./auth/AuthContext";
import type { AuthClient } from "./auth/authClient";
import { createMockAuth } from "./auth/mockAuth";

type Send = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

let awake: ReturnType<typeof createMockFetch>;
const refuse = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What the page asked the API for, in order. */
let calls: string[];

function answerWith(send: Send) {
  configureApi({
    baseUrl: "/api",
    getAuthToken: async () => null,
    fetch: (input, init) => {
      calls.push(`${init?.method} ${String(input)}`);
      return send(input, init);
    },
  });
}

/** When the backend is awake. */
let up = 0;

/** As the real API does, holds a call for 10 seconds and then fails it, until the backend wakes. */
function wakesAfter(ms: number) {
  up = Date.now() + ms;
  answerWith(async (input, init) => {
    const wait = Math.max(0, up - Date.now());
    await later(Math.min(wait, 10_000));
    return wait > 10_000 ? refuse(500, "server_error", MESSAGES.server) : awake(input, init);
  });
}

async function signedIn() {
  const auth = createMockAuth();
  await auth.signUp("robin@example.test", "warm-home-2026");
  return auth;
}

async function open(at: string | { pathname: string; state: object }, client?: AuthClient) {
  const auth = client ?? (at === "/cases" ? await signedIn() : createMockAuth());
  const page = render(
    <AuthProvider client={auth}>
      <MemoryRouter initialEntries={[at]}>
        <App />
      </MemoryRouter>
    </AuthProvider>,
  );
  await pass(0);
  return page;
}
/** Lets time pass in half seconds, so each screen is drawn before it asks for more. */
async function pass(seconds: number) {
  await act(() => vi.advanceTimersByTimeAsync(0));
  for (let ms = 0; ms < seconds * 1000; ms += 500) await act(() => vi.advanceTimersByTimeAsync(500));
}
const theCase = () => screen.queryByRole("heading", { level: 1, name: /^No heat/ });

/** The two pages people open first: what each asks for, and what it says while it loads, when it can't and when it has. */
const PAGES = [
  { name: "the sample case", path: "/sample", ask: "POST /api/guest", loading: "Opening the sample case", failed: "The sample case didn't open", there: theCase },
  { name: "My cases", path: "/cases", ask: "GET /api/cases", loading: "Loading your cases", failed: "Your cases didn't load", there: () => screen.queryByText("No cases yet") },
];

/** What a screen reader says after `line` first appears: only what's added to it. */
function hear(line: HTMLElement) {
  expect(line.closest('[role="status"]')?.getAttribute("aria-atomic")).toBe("false");
  const heard: string[] = [];
  new MutationObserver((changes) => {
    for (const { addedNodes, type } of changes) heard.push(type === "childList" ? [...addedNodes].map((n) => n.textContent).join("") : "(changed)");
  }).observe(line.closest('[role="status"]')!, { childList: true, characterData: true, subtree: true });
  return heard;
}

beforeEach(() => {
  localStorage.clear();
  calls = [];
  awake = createMockFetch({ delayMs: 0 });
  vi.useFakeTimers();
});

afterEach(async () => {
  cleanup();
  await vi.advanceTimersByTimeAsync(10_000); // a call still held is over, so the next test makes its own
  vi.useRealTimers();
});

it.each(PAGES)("$name opens by itself when the backend takes 30 seconds to wake", async ({ path, ask, loading, there }) => {
  wakesAfter(30_000);
  await open(path);
  const line = screen.getByText(loading);
  const heard = hear(line);
  for (let second = 1; second < 30; second++) {
    await pass(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(loading)).toBe(line); // the same line all along
  }
  expect(heard).toEqual(["Still working on it."]);

  await pass(2);
  expect(there()).toBeTruthy();
  expect(calls.filter((c) => c === ask)).toHaveLength(3); // one at a time, none after the answer
});

it("the sample case opens by itself for someone who comes back to it, who has their guest already", async () => {
  answerWith(awake);
  const guest = ensureGuest();
  await pass(0.5);
  await guest;
  calls = [];

  wakesAfter(30_000);
  await open("/sample");
  await pass(29);
  expect(screen.getByText("Loading your case")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  await pass(2);
  expect(theCase()).toBeTruthy();
  expect(calls.some((c) => c.startsWith("POST"))).toBe(false); // no second guest
});

it.each(PAGES)("$name says so after about 45 seconds, and starts over with Try again", async ({ path, loading, failed, there }) => {
  wakesAfter(70_000);
  await open(path);
  await pass(45);
  expect(screen.queryByRole("alert")).toBeNull();
  await pass(2);
  expect(screen.getByRole("alert").textContent).toContain(failed);
  expect(screen.getByRole("alert").textContent).toContain(MESSAGES.server);
  const asked = calls.length;
  await pass(10);
  expect(calls).toHaveLength(asked); // it has stopped

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.getByText(loading)).toBeTruthy(); // in the error's place, at once
  expect(screen.queryByRole("alert")).toBeNull();
  await pass(15);
  expect(there()).toBeTruthy();
});

it("opens when a dropped connection comes back, and says so when it doesn't", async () => {
  let offline = true;
  answerWith((input, init) => (offline ? Promise.reject(new TypeError("Failed to fetch")) : awake(input, init)));
  const first = await open("/sample");
  await pass(5);
  expect(screen.queryByRole("alert")).toBeNull();
  offline = false;
  await pass(2);
  expect(theCase()).toBeTruthy();
  first.unmount();

  localStorage.clear();
  offline = true;
  await open("/sample");
  await pass(45);
  expect(screen.getByRole("alert").textContent).toContain(MESSAGES.network);
  expect(screen.getByRole("link", { name: "Go to the start" })).toBeTruthy();
});

it.each(PAGES)("$name loads without its footer, so nothing is thrown down the page when it opens", async ({ path, loading, there }) => {
  const styles = document.head.appendChild(document.createElement("style"));
  styles.textContent = readFileSync(fileURLToPath(new NodeURL("./styles/layout.css", import.meta.url)), "utf8");
  const footer = () => getComputedStyle(document.querySelector(".sb-footer")!).visibility;
  try {
    wakesAfter(15_000);
    await open(path);
    await pass(9);
    expect(screen.getByText(loading)).toBeTruthy();
    expect(footer()).toBe("hidden");
    await pass(2); // a wait this long says so, and gets its links back
    expect(screen.getByText("Still working on it.")).toBeTruthy();
    expect(footer()).toBe("visible");
    await pass(8);
    expect(there()).toBeTruthy();
    expect(footer()).toBe("visible");
  } finally {
    styles.remove();
  }
});

it("shows a refusal at once, and doesn't ask again", async () => {
  answerWith(async () => refuse(429, "rate_limited", "You've practised a lot today. Come back tomorrow."));
  await open("/sample");
  await pass(0.5);
  expect(screen.getByRole("alert").textContent).toContain("You've practised a lot today. Come back tomorrow.");
  await pass(60);
  expect(calls).toHaveLength(1);
});

it("stops asking when you leave", async () => {
  wakesAfter(600_000);
  const page = await open("/sample");
  await pass(11); // between two tries
  page.unmount();
  await pass(60);
  expect(calls).toHaveLength(1);
});

/** The answer to a call made while the backend is awake. */
async function soon<T>(call: Promise<T>) {
  await pass(0.5);
  return call;
}

/** A case with its timeline checked, so a round can start: the sample case for a guest, or your own. */
async function readyCase(whose: "sample" | "own" = "sample") {
  answerWith(awake);
  if (whose === "own") configureApi({ getAuthToken: async () => "a-token" });
  const id =
    whose === "sample"
      ? (await soon(ensureGuest())).sampleCaseId
      : (await soon(api("POST /cases", { body: { type: "LTB_T6", title: "No heat since November", consent: true } }))).id;
  const heat = { date: "2026-11-03", what: "The heat stopped working.", source: "user" as const, approved: true };
  await soon(api("PUT /cases/:id/timeline", { params: { id }, body: { events: [heat] } }));
  calls = [];
  return id;
}

describe("a round", () => {
  const START = "POST /api/rounds";
  const starts = () => calls.filter((c) => c === START).length;
  const starting = () => screen.queryByText("Starting the round…");
  const firstLine = () => screen.queryByText(/Who is here for the tenant\?/);
  const title = () => screen.getByRole("heading", { level: 1 }).textContent;
  const roundsOf = async (id: string) => (await soon(api("GET /cases/:id", { params: { id } }))).rounds.length;
  /** Into the round, as Before you start opens it. */
  const enter = (id: string, auth?: AuthClient) =>
    open({ pathname: `/cases/${id}/rehearse`, state: { mode: "typed", title: "No heat", round: 1, caseType: "LTB_T6" } }, auth);

  /** Signed in for longer than a token lasts: the next one comes from the backend, once it's awake. */
  async function tokenRanOut() {
    const auth = await signedIn();
    const getToken = async () => {
      if (Date.now() >= up) return auth.getToken();
      await later(10_000);
      throw new ApiRequestError("server_error", MESSAGES.server, 500);
    };
    return { ...auth, getToken };
  }

  it.each<{ who: string; whose: "sample" | "own"; auth?: () => Promise<AuthClient>; asked: number; bar: string }>([
    { who: "a guest", whose: "sample", asked: 3, bar: "No heat, Nov 3 to Dec 14 (sample)" },
    { who: "someone signed in", whose: "own", auth: signedIn, asked: 3, bar: "No heat since November" },
    { who: "someone signed in whose token has run out", whose: "own", auth: tokenRanOut, asked: 1, bar: "No heat since November" },
  ])("starts by itself for $who when the backend takes 30 seconds to wake", async ({ whose, auth, asked, bar }) => {
    const id = await readyCase(whose);
    wakesAfter(30_000);
    await enter(id, await auth?.());
    const line = starting()!;
    const heard = hear(line);
    for (let second = 1; second < 30; second++) {
      await pass(1);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(starting()).toBe(line); // the same line all along
    }
    expect(heard).toEqual(["Still working on it."]);

    await pass(8); // the next try, then the lights come up
    expect(firstLine()).toBeTruthy();
    expect(starts()).toBe(asked); // one at a time, none after the answer
    expect(await roundsOf(id)).toBe(1);
    expect(screen.getByText(bar)).toBeTruthy(); // the case has loaded too, and its exhibits with it
  });

  it("that was saved, but never answered, is the one the next try opens: no empty round, and the same number all along", async () => {
    const id = await readyCase();
    let lost = false;
    answerWith(async (input, init) => {
      if (init?.method === "GET") await later(3000); // so the case lists the round before anyone here has its ID
      const answer = await awake(input, init);
      if (lost || `${init?.method} ${String(input)}` !== START) return answer;
      lost = true;
      // Nothing comes, so the browser stops waiting after 20 seconds
      return new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
    });
    await enter(id);
    for (let second = 1; second <= 30; second++) {
      await pass(1);
      expect(title()).toBe("Round 1");
    }
    expect(firstLine()).toBeTruthy();
    expect(starts()).toBe(2);
    answerWith(awake);
    expect(await roundsOf(id)).toBe(1);
  });

  it("says so after about 45 seconds, and Try again keeps trying too", async () => {
    const id = await readyCase();
    wakesAfter(70_000);
    await enter(id);
    await pass(45);
    expect(starting()).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    await pass(2);
    expect(screen.getByRole("alert").textContent).toContain("The round didn't start");
    const asked = starts();
    await pass(10);
    expect(starts()).toBe(asked); // it has stopped

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(starting()).toBeTruthy(); // in the error's place, at once
    expect(screen.queryByRole("alert")).toBeNull();
    await pass(18);
    expect(firstLine()).toBeTruthy();
    expect(await roundsOf(id)).toBe(1);
  });

  it.each([
    { what: "a limit", status: 429, code: "rate_limited", says: "You've practised a lot today. Come back tomorrow." },
    { what: "a refusal", status: 400, code: "invalid_input", says: "Check your timeline first" },
  ])("shows $what at once, and doesn't ask again", async ({ status, code, says }) => {
    const id = await readyCase();
    answerWith(async (input, init) => (init?.method === "POST" ? refuse(status, code, says) : awake(input, init)));
    await enter(id);
    await pass(0.5);
    expect(screen.getByRole("alert").textContent).toContain(says);
    await pass(60);
    expect(starts()).toBe(1);
  });

  it("stops trying when you end it while it starts", async () => {
    const id = await readyCase();
    wakesAfter(30_000);
    await enter(id);
    await pass(13); // the second try is out
    expect(starts()).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "End the round" }));
    await pass(60);
    expect(screen.getByRole("link", { name: "Start a new round" })).toBeTruthy(); // the case page, with no question asked
    expect(starts()).toBe(2);
  });
});

describe("while someone reads", () => {
  const WAKE = "GET /api/health";
  const later5 = () => act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
  const page = (state: "visible" | "hidden") => {
    Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  afterEach(() => page("visible"));

  it.each<[how: string, sign: () => void]>([
    ["they move the pointer", () => fireEvent.pointerMove(document.body)],
    ["they touch the page", () => fireEvent.pointerDown(document.body)],
    ["they press a key", () => fireEvent.keyDown(document.body, { key: "Tab" })],
    ["they come back to the page", () => page("visible")],
  ])("the backend goes to sleep, and is woken once as %s", async (_, sign) => {
    const id = await readyCase();
    await open(`/cases/${id}/timeline`);
    await pass(0.5);
    calls = [];
    sign();
    await later5();
    expect(calls).toEqual([]); // awake at first, then left alone
    page("hidden");
    await pass(0.5);
    expect(calls).toEqual([]);
    for (let i = 0; i < 5; i++) sign();
    await pass(0.5);
    expect(calls).toEqual([WAKE]);
  });
});
