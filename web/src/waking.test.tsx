/** What people see while the backend wakes: it sleeps when nobody uses it, and one wake took 30 seconds. */
import { readFileSync } from "node:fs";
import { URL as NodeURL, fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { App } from "./App";
import { MESSAGES, configureApi, ensureGuest } from "./api/client";
import { createMockFetch } from "./api/mock";
import { AuthProvider } from "./auth/AuthContext";
import { createMockAuth } from "./auth/mockAuth";

type Send = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const awake = createMockFetch({ delayMs: 0 });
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

/** As the real API does, holds a call for 10 seconds and then fails it, until the backend wakes. */
function wakesAfter(ms: number) {
  const ready = Date.now() + ms;
  answerWith(async (input, init) => {
    const wait = Math.max(0, ready - Date.now());
    await later(Math.min(wait, 10_000));
    return wait > 10_000 ? refuse(500, "server_error", MESSAGES.server) : awake(input, init);
  });
}

async function open(path: string) {
  const auth = createMockAuth();
  if (path === "/cases") await auth.signUp("robin@example.test", "warm-home-2026");
  const page = render(
    <AuthProvider client={auth}>
      <MemoryRouter initialEntries={[path]}>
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
