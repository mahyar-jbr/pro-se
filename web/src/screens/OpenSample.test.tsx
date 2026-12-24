/** Tests for opening the sample case while the backend wakes: it sleeps when nobody uses it, and one wake took 30 seconds. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { App } from "../App";
import { MESSAGES, configureApi, ensureGuest } from "../api/client";
import { createMockFetch } from "../api/mock";
import { AuthProvider } from "../auth/AuthContext";
import { createMockAuth } from "../auth/mockAuth";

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

const openSample = () =>
  render(
    <AuthProvider client={createMockAuth()}>
      <MemoryRouter initialEntries={["/sample"]}>
        <App />
      </MemoryRouter>
    </AuthProvider>,
  );
/** Lets time pass in half seconds, so each screen is drawn before it asks for more. */
async function pass(seconds: number) {
  for (let ms = 0; ms < seconds * 1000; ms += 500) await act(() => vi.advanceTimersByTimeAsync(500));
}
const theCase = () => screen.queryByRole("heading", { level: 1, name: /^No heat/ });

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

it("opens by itself when the backend takes 30 seconds to wake", async () => {
  wakesAfter(30_000);
  openSample();
  const line = screen.getByText("Opening the sample case");
  const heard = hear(line);
  for (let second = 1; second < 30; second++) {
    await pass(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Opening the sample case")).toBe(line); // the same line all along
  }
  expect(heard).toEqual(["Still working on it."]);

  await pass(2);
  expect(theCase()).toBeTruthy();
  expect(calls.filter((c) => c === "POST /api/guest")).toHaveLength(3); // one at a time, none after the answer
});

it("opens by itself for someone who comes back to it, who has their guest already", async () => {
  answerWith(awake);
  const guest = ensureGuest();
  await pass(0.5);
  await guest;
  calls = [];

  wakesAfter(30_000);
  openSample();
  await pass(29);
  expect(screen.getByText("Loading your case")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  await pass(2);
  expect(theCase()).toBeTruthy();
  expect(calls.some((c) => c.startsWith("POST"))).toBe(false); // no second guest
});

it("says so after about 45 seconds, and starts over with Try again", async () => {
  wakesAfter(70_000);
  openSample();
  await pass(45);
  expect(screen.queryByRole("alert")).toBeNull();
  await pass(2);
  expect(screen.getByRole("alert").textContent).toContain("The sample case didn't open");
  expect(screen.getByRole("alert").textContent).toContain(MESSAGES.server);
  expect(screen.getByRole("link", { name: "Go to the start" })).toBeTruthy();
  const asked = calls.length;
  await pass(10);
  expect(calls).toHaveLength(asked); // it has stopped

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.getByText("Opening the sample case")).toBeTruthy();
  await pass(15);
  expect(theCase()).toBeTruthy();
});

it("opens when a dropped connection comes back, and says so when it doesn't", async () => {
  let offline = true;
  answerWith((input, init) => (offline ? Promise.reject(new TypeError("Failed to fetch")) : awake(input, init)));
  const first = openSample();
  await pass(5);
  expect(screen.queryByRole("alert")).toBeNull();
  offline = false;
  await pass(2);
  expect(theCase()).toBeTruthy();
  first.unmount();

  localStorage.clear();
  offline = true;
  openSample();
  await pass(45);
  expect(screen.getByRole("alert").textContent).toContain(MESSAGES.network);
});

it("shows a refusal at once, and doesn't ask again", async () => {
  answerWith(async () => refuse(429, "rate_limited", "You've practised a lot today. Come back tomorrow."));
  openSample();
  await pass(0.5);
  expect(screen.getByRole("alert").textContent).toContain("You've practised a lot today. Come back tomorrow.");
  await pass(60);
  expect(calls).toHaveLength(1);
});

it("stops asking when you leave", async () => {
  wakesAfter(600_000);
  const page = openSample();
  await pass(11); // between two tries
  page.unmount();
  await pass(60);
  expect(calls).toHaveLength(1);
});
