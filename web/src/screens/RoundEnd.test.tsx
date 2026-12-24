/** Tests for the end of a round: its last words, after your last answer, and then the score, which opens by itself. */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { Route, RouterProvider, Routes, createMemoryRouter } from "react-router";
import { api, configureApi, ensureGuest } from "../api/client";
import { createMockFetch } from "../api/mock";
import { FakeRecognition, fakeRecognitionCtor, fakeSynth } from "../voice/fakes";
import { configureVoice } from "../voice/voice";
import { Rehearsal } from "./Rehearsal";
import { ScoreScreen } from "./ScoreScreen";

const LANDLORD = "In closing, we responded when we were told about the problem, and we ask the Board to take that into account.";
const END = "Thank you both. In a real hearing, the Board usually sends a written decision afterward. That's the end of this practice round.";
/** How long the two lines get without sound, at 20 characters a second, and then the breath before the score, each to the nearest half second. */
const READ_MS = 12_000;
const BREATH_MS = 1500;

let caseId: string;
let speech: ReturnType<typeof fakeSynth>;
/** The rounds a score was asked for, in order. */
let asked: string[];

/**
 * Starts a round and gives its last answer: the first one, so the round is short. It's typed, unless it's `spoken`.
 * `aloud`: replies are read aloud. `noScore`: the first request for the score fails.
 */
async function giveLastAnswer(opts: { aloud?: boolean; spoken?: boolean; noScore?: boolean } = {}) {
  localStorage.clear();
  if (!opts.spoken) localStorage.setItem("shadowbox.answerMode", "typed");
  if (!opts.aloud) localStorage.setItem("shadowbox.readAloud", "off");
  speech = fakeSynth([{ name: "Clara", lang: "en-CA", localService: true }, { name: "Sam", lang: "en-US", localService: true }], true);
  configureVoice({ Recognition: opts.spoken ? fakeRecognitionCtor : null, synth: speech.synth, makeUtterance: speech.makeUtterance });
  asked = [];
  const mock = createMockFetch({ delayMs: 0 });
  configureApi({
    baseUrl: "/api",
    getAuthToken: async () => null,
    fetch: async (input, init) => {
      if (String(input).endsWith("/score")) {
        asked.push(JSON.parse(String(init?.body)).roundId);
        if (opts.noScore && asked.length === 1) throw new TypeError("Failed to fetch");
      }
      const res = await mock(input, init);
      if (!String(input).endsWith("/turn")) return res;
      const step = await res.json();
      const replies = [
        { seq: 3, speaker: "other_side", text: LANDLORD },
        { seq: 4, speaker: "adjudicator", text: END },
      ];
      return Response.json({ ...step, replies, phase: "closing", next: null, roundDone: true });
    },
  });
  caseId = (await ensureGuest()).sampleCaseId;
  const c = await api("GET /cases/:id", { params: { id: caseId } });
  await api("PUT /cases/:id/timeline", { params: { id: caseId }, body: { events: c.timeline.map(({ id: _id, ...e }) => ({ ...e, approved: true })) } });
  const app = (
    <Routes>
      <Route path="cases/:id/practice" element={<p>Rehearse tab</p>} />
      <Route path="cases/:id/rehearse" element={<Rehearsal />} />
      <Route path="cases/:id/rounds/:roundId" element={<ScoreScreen />} />
    </Routes>
  );
  const router = createMemoryRouter([{ path: "*", element: app }], { initialEntries: [`/cases/${caseId}/practice`, `/cases/${caseId}/rehearse`], initialIndex: 1 });
  render(<RouterProvider router={router} />);
  const words = "No heat from November 3 to December 14.";
  if (opts.spoken) {
    fireEvent.click(await screen.findByRole("button", { name: "Start answering" }));
    act(() => FakeRecognition.latest.hear(words));
    fireEvent.click(screen.getByRole("button", { name: "Stop and send your answer" }));
  } else {
    const box = await screen.findByRole("textbox");
    if (opts.aloud) act(() => speech.finish()); // roll call
    fireEvent.change(box, { target: { value: words } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
  }
  await screen.findByRole("button", { name: "Skip" });
}

const record = () => within(screen.getByRole("log"));
const press = (name: string | RegExp, within_ = screen as Pick<typeof screen, "getByRole">) => fireEvent.click(within_.getByRole("button", { name }));
/** Time goes by in small steps, so the page is drawn along the way as it would be in a browser. */
async function pass(ms: number) {
  for (let t = 0; t < ms; t += 100) await act(() => vi.advanceTimersByTimeAsync(Math.min(100, ms - t)));
}
const score = () => screen.queryByRole("region", { name: "Clarity" });
/** Who has the floor in the record. */
const speaking = () => screen.queryByText("Speaking")?.closest("article")?.getAttribute("aria-label") ?? null;
/** Skip takes over focus a moment after it shows, as the box or the mic you answered with has gone. */
const skipHasFocus = () => vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Skip" })));
/** Without sound, the line the record goes to. */
const itsTurn = () => document.querySelector("[data-its-turn] article")?.getAttribute("aria-label") ?? null;

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

it("shows the last words with nothing left to answer, leaves time to read them, then opens the score", async () => {
  await giveLastAnswer();
  expect(record().getByText(LANDLORD)).toBeTruthy();
  expect(record().getByText(END)).toBeTruthy();
  expect(record().getByText(/^No heat from/)).toBeTruthy(); // your last answer, too
  expect(screen.queryByRole("textbox")).toBeNull();
  await skipHasFocus();
  expect(itsTurn()).toMatch(/^Landlord's representative/); // each line gets its turn, so large text shows both
  await pass(READ_MS - 1000);
  expect(itsTurn()).toMatch(/^Adjudicator/);
  expect(record().getByText(END)).toBeTruthy();
  expect(score()).toBeNull();
  await pass(1000 + BREATH_MS);
  expect(score()).toBeTruthy();
});

it("has Skip in the mic's place after a spoken last answer", async () => {
  await giveLastAnswer({ spoken: true });
  expect(record().getByText(/^No heat from/)).toBeTruthy();
  expect(document.querySelector(".sb-mic")).toBeNull();
  await skipHasFocus();
  await pass(READ_MS + BREATH_MS);
  expect(score()).toBeTruthy();
});

it("reads them aloud, one after the other, and opens the score after the last", async () => {
  await giveLastAnswer({ aloud: true });
  await vi.waitFor(() => expect(speech.spoken.at(-1)!.text).toBe(LANDLORD));
  expect(speaking()).toMatch(/^Landlord's representative/);
  act(() => speech.finish());
  await vi.waitFor(() => expect(speech.spoken.at(-1)!.text).toBe(END));
  expect(speaking()).toMatch(/^Adjudicator/);
  await pass(5000);
  expect(record().getByText(END)).toBeTruthy(); // it waits for the voice, however long that takes
  act(() => speech.finish());
  await pass(700);
  expect(speaking()).toBeNull();
  expect(score()).toBeNull(); // a breath first
  await pass(BREATH_MS);
  expect(score()).toBeTruthy();
});

it("opens the score even when the voice never says it has finished", async () => {
  await giveLastAnswer({ aloud: true });
  await pass(60_000);
  expect(speech.spoken.filter((u) => u.text === LANDLORD)).toHaveLength(1);
  expect(score()).toBeTruthy();
});

it("works out the score meanwhile, once, and Skip goes straight to it", async () => {
  await giveLastAnswer({ aloud: true });
  expect(asked).toHaveLength(1);
  press("Skip");
  await pass(100);
  expect(score()).toBeTruthy();
  expect(speech.isSpeaking()).toBe(false);
  expect(asked).toHaveLength(1);
});

it("asks for the score again when it couldn't be worked out ahead of time", async () => {
  await giveLastAnswer({ noScore: true });
  expect(asked).toHaveLength(1);
  press("Skip");
  await pass(100);
  expect(score()).toBeTruthy();
  expect(asked).toHaveLength(2);
});

it.each<[how: string, away: () => void]>([
  ["you pause", () => press("Pause the round")],
  ["the page goes to the background", () => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    fireEvent(document, new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  }],
])("stops when %s, and goes on from the line it was at", async (_, away) => {
  await giveLastAnswer({ aloud: true });
  await vi.waitFor(() => expect(speech.spoken.at(-1)!.text).toBe(LANDLORD));
  act(() => speech.finish());
  await vi.waitFor(() => expect(speech.spoken.at(-1)!.text).toBe(END));
  act(away);
  await screen.findByRole("dialog", { name: "Your practice is paused" });
  await pass(60_000);
  expect(speech.isSpeaking()).toBe(false);
  expect(score()).toBeNull();
  const before = speech.spoken.length;
  press("Keep practising");
  await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
  expect(speech.spoken.slice(before).map((u) => u.text).filter(Boolean)).toEqual([END]);
  act(() => speech.finish());
  await pass(BREATH_MS);
  expect(score()).toBeTruthy();
});

it("never opens the score from under a question you've opened", async () => {
  await giveLastAnswer();
  press("End the round");
  await screen.findByRole("dialog", { name: "Leave this round?" });
  await pass(60_000);
  expect(score()).toBeNull();
  press("Keep practising", within(screen.getByRole("dialog", { name: "Leave this round?" })));
  await pass(BREATH_MS);
  expect(score()).toBeTruthy();
});

it("ends at once when you end the round, with every part reached", async () => {
  await giveLastAnswer();
  press("End the round");
  press("End the round", within(await screen.findByRole("dialog", { name: "Leave this round?" })));
  await pass(100);
  expect(score()).toBeTruthy();
  expect(screen.queryByText(/^Not reached this round/)).toBeNull();
  expect(asked).toHaveLength(1);
});

it("goes on without sound when you turn the voices off", async () => {
  await giveLastAnswer({ aloud: true });
  await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
  press("More");
  fireEvent.click(await screen.findByRole("switch", { name: "Read replies aloud" }));
  expect(speech.isSpeaking()).toBe(false);
  press("Close", within(screen.getByRole("dialog", { name: "More" })));
  await pass(READ_MS - 1000);
  expect(score()).toBeNull(); // time to read them, from the line that was cut off
  await pass(1000 + BREATH_MS);
  expect(score()).toBeTruthy();
});

it("opens the score, not another round, after a reload", async () => {
  await giveLastAnswer();
  expect(window.location.pathname).toBe(`/cases/${caseId}/rounds/${asked[0]}`);
});
