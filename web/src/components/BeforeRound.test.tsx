/** Tests for the four checks and the microphone check. */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { VOICE_NOTICE } from "../copy";
import { FakeRecognition, fakeRecognitionCtor, fakeSynth } from "../voice/fakes";
import { configureVoice } from "../voice/voice";
import { MicCheck, ScoreChecks, savedMode, type AnswerMode } from "./BeforeRound";

function setVoice(recognition = true) {
  FakeRecognition.reset();
  const speech = fakeSynth([]);
  configureVoice({ Recognition: recognition ? fakeRecognitionCtor : null, synth: speech.synth, makeUtterance: speech.makeUtterance, now: () => 0 });
}

beforeEach(() => {
  localStorage.clear();
  setVoice();
});

/** The check on its page, with the way back on the cover. */
const renderCheck = (onDone: (mode: AnswerMode) => void = () => {}) =>
  render(
    <MemoryRouter>
      <MicCheck back={{ label: "Back to your case", to: "/cases/c1/practice" }} onDone={onDone} />
    </MemoryRouter>,
  );
const scene = () => document.querySelector(".sb-micscene")!;
/** What's happening now, said where focus lands (the cover has its own offline line). */
const status = () => document.querySelector<HTMLElement>(".sb-miccheck__status")!;

it("lists the four things the score listens for, delivery only", () => {
  render(<ScoreChecks caseType="LTB_T6" />);
  expect(screen.getAllByRole("term").map((t) => t.textContent)).toEqual(["Dates", "Exhibits", "Answers", "Time"]);
  const all = document.body.textContent ?? "";
  expect(all).toContain("Answer the question in your first sentence, then explain.");
  expect(all).toContain("Keep your opening under 3 minutes and each answer under 1.");
  expect(all).not.toContain("15 minutes");
});

it("gives an example from the person's own kind of case, unseen until that's known", () => {
  const eg = () => [...document.querySelectorAll<HTMLElement>(".sb-brief__eg")];
  const { rerender } = render(<ScoreChecks caseType={undefined} />);
  expect(eg().map((e) => e.style.visibility)).toEqual(["hidden", "hidden"]); // they keep their place, so nothing jumps
  rerender(<ScoreChecks caseType="LTB_T6" />);
  expect(eg().map((e) => e.textContent)).toEqual(["“The heat stopped on November 3.”", "“My text to him is Exhibit 1.”"]);
  expect(eg().map((e) => e.style.visibility)).toEqual(["", ""]);
  rerender(<ScoreChecks caseType="SMALL_CLAIMS" />);
  expect(eg().map((e) => e.textContent)).toEqual(["“The job was finished on September 12.”", "“My text to him is Exhibit 1.”"]);
  expect(eg()[0]!.querySelector("mark")?.textContent).toBe("September 12");
});

it("explains first, then hears the person's own words before the round", async () => {
  const done: AnswerMode[] = [];
  renderCheck((m) => done.push(m));
  expect(screen.getByRole("heading", { level: 1, name: "Check your microphone" })).toBeTruthy();
  expect(screen.getByText(VOICE_NOTICE)).toBeTruthy();
  expect(screen.getByText("Pro Se keeps only the words, never a recording.")).toBeTruthy();
  expect(FakeRecognition.instances).toHaveLength(0); // no prompt before the explanation

  // The browser can fetch on-device speech, so there's a choice: a switch, off until it's on the device
  const keep = await screen.findByRole("switch", { name: "Keep my speech on this device" });
  expect((keep as HTMLInputElement).checked).toBe(false);
  await userEvent.click(keep);
  expect(await screen.findByText("This browser turns your speech into text on this device.")).toBeTruthy();
  expect((screen.getByRole("switch", { name: "Keep my speech on this device" }) as HTMLInputElement).checked).toBe(true);
  expect(FakeRecognition.installs).toBe(1);

  await userEvent.click(screen.getByRole("button", { name: "Turn on the microphone" }));
  expect(status().textContent).toContain("Waiting to hear you");
  expect(status().getAttribute("role")).toBe("status");
  expect(document.activeElement).toBe(status()); // the button that was pressed is gone
  FakeRecognition.latest.hear("", "Sam Riv");
  expect(await screen.findByText("Sam Riv")).toBeTruthy();
  FakeRecognition.latest.hear("Sam Rivera, unit 4.");
  expect(await screen.findByText("We can hear you.")).toBeTruthy();
  expect(screen.getByText("Sam Rivera, unit 4.")).toBeTruthy();
  // It keeps listening, so the person can say more and see it
  expect(screen.getByText("Listening… Nothing from this check is saved.")).toBeTruthy();
  FakeRecognition.latest.hear("I live in unit 4.");
  expect(await screen.findByText("Sam Rivera, unit 4. I live in unit 4.")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Sounds good" }));
  expect(done).toEqual(["voice"]);
  expect(savedMode()).toBe("voice");
});

it("hears a browser that never settles the words: they show, then stop", async () => {
  const done: AnswerMode[] = [];
  renderCheck((m) => done.push(m));
  await userEvent.click(screen.getByRole("button", { name: "Turn on the microphone" }));
  const rec = FakeRecognition.latest;
  vi.useFakeTimers();
  try {
    for (const guess of ["My", "My name", "My name is Sam", "My name is Sam Rivera"]) {
      act(() => rec.hear("", guess));
      act(() => vi.advanceTimersByTime(600));
      expect(status().textContent).toContain("Waiting to hear you"); // more words keep coming, so don't cut in
    }
    act(() => vi.advanceTimersByTime(300));
    expect(status().textContent).toBe("We can hear you.");
    expect(screen.getByText("My name is Sam Rivera")).toBeTruthy(); // their words stay on the slip
  } finally {
    vi.useRealTimers();
  }
  await userEvent.click(screen.getByRole("button", { name: "Sounds good" }));
  expect(done).toEqual(["voice"]);
  expect(savedMode()).toBe("voice");
});

it("counts words it's still guessing once the browser says speech ended, but never a sound alone", async () => {
  renderCheck();
  await userEvent.click(screen.getByRole("button", { name: "Turn on the microphone" }));
  const rec = FakeRecognition.latest;
  act(() => rec.sound("speechstart"));
  act(() => rec.sound("speechend")); // a door, a cough
  expect(status().textContent).toContain("Waiting to hear you");
  act(() => rec.hear("", "My name is Sam"));
  expect(status().textContent).toContain("Waiting to hear you");
  act(() => rec.sound("speechend"));
  expect(status().textContent).toBe("We can hear you.");
});

it("on a laptop, opens the binder: the words and the buttons on the left page, the scene on the right", async () => {
  const onCover = () => document.querySelector(".sb-masthead .sb-micscene");
  const phone = renderCheck();
  expect(onCover()).not.toBeNull();
  phone.unmount();

  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));
  try {
    renderCheck();
    const left = screen.getByRole("heading", { level: 1, name: "Check your microphone" }).parentElement!;
    expect(left.className).toContain("binder-spread__page--left");
    expect(left.nextElementSibling?.contains(scene())).toBe(true);
    expect(document.querySelectorAll(".sb-micscene")).toHaveLength(1);
    expect(onCover()).toBeNull();
    await userEvent.click(within(left).getByRole("button", { name: "Turn on the microphone" }));
    expect(left.contains(status())).toBe(true);
    expect(document.activeElement).toBe(status());
    expect(within(left).getByRole("button", { name: "Type my answers instead" })).toBeTruthy();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("moves the bars with what the recognizer hears, not with loudness", async () => {
  renderCheck();
  expect(scene().className).toContain("sb-micscene--idle"); // flat until the mic opens
  await userEvent.click(screen.getByRole("button", { name: "Turn on the microphone" }));
  expect(scene().className).toContain("sb-micscene--listen");
  const rec = FakeRecognition.latest;
  act(() => rec.sound("speechstart"));
  expect(scene().className).toContain("sb-micscene--voice"); // speech began: they rise
  act(() => rec.sound("speechend"));
  expect(scene().className).not.toContain("sb-micscene--voice"); // and settle
  act(() => rec.hear("", "My name"));
  const bars = scene().querySelector(".sb-micscene__bars")!;
  expect(scene().className).toContain("sb-micscene--voice"); // words do the rise where speechstart never comes
  const first = bars.getAttribute("data-beat");
  act(() => rec.hear("", "My name is Sam"));
  expect(bars.getAttribute("data-beat")).not.toBe(first); // a pulse for each piece of words
  expect(bars.querySelectorAll("i")).toHaveLength(13);
});

it("says only what's true about on-device speech", async () => {
  FakeRecognition.availability = "available";
  const view = renderCheck();
  expect(await screen.findByText("This browser turns your speech into text on this device.")).toBeTruthy();
  expect(screen.queryByRole("switch")).toBeNull(); // nothing to choose
  view.unmount();

  FakeRecognition.availability = "unavailable";
  renderCheck();
  await screen.findByRole("button", { name: "Turn on the microphone" });
  await Promise.resolve();
  expect(screen.queryByText("This browser turns your speech into text on this device.")).toBeNull();
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.getByText("Pro Se keeps only the words, never a recording.")).toBeTruthy();
});

it("starts its 8 seconds only once the browser listens, and says it listens only then", async () => {
  FakeRecognition.ready = false; // Firefox asks first, and fetches speech
  vi.useFakeTimers();
  try {
    renderCheck();
    act(() => screen.getByRole("button", { name: "Turn on the microphone" }).click());
    const rec = FakeRecognition.latest;
    act(() => vi.advanceTimersByTime(60_000));
    expect(status().textContent).toContain("Waiting to hear you");
    expect(screen.queryByText(/^Listening/)).toBeNull();
    expect(screen.getByRole("button", { name: "Type my answers instead" })).toBeTruthy();
    act(() => rec.sound("audiostart"));
    expect(screen.getByText("Listening… Nothing from this check is saved.")).toBeTruthy();
    act(() => vi.advanceTimersByTime(7_900));
    expect(status().textContent).toContain("Waiting to hear you");
    act(() => vi.advanceTimersByTime(100));
    expect(status().textContent).toBe("Still nothing. Check the mic isn't muted, or type instead.");
  } finally {
    vi.useRealTimers();
  }
});

it("when nothing comes through, offers the microphone again or typing", async () => {
  const done: AnswerMode[] = [];
  renderCheck((m) => done.push(m));
  await userEvent.click(screen.getByRole("button", { name: "Turn on the microphone" }));
  FakeRecognition.latest.fail("network");
  await vi.waitFor(() => expect(status().textContent).toBe("Still nothing. Check the mic isn't muted, or type instead."));
  await userEvent.click(screen.getByRole("button", { name: "Try the microphone again" }));
  expect(FakeRecognition.instances).toHaveLength(2);
  expect(status().textContent).toContain("Waiting to hear you");
  await userEvent.click(screen.getByRole("button", { name: "Type my answers instead" }));
  expect(done).toEqual(["typed"]);
  expect(savedMode()).toBe("typed");
});

it("takes a no without blame, and the round is typed", async () => {
  const done: AnswerMode[] = [];
  renderCheck((m) => done.push(m));
  await userEvent.click(screen.getByRole("button", { name: "Turn on the microphone" }));
  FakeRecognition.latest.fail("not-allowed");
  expect(await screen.findByText(/^That's fine\. You can type your answers/)).toBeTruthy();
  const actions = screen.getByRole("button", { name: "Type my answers" }).parentElement!;
  // Typing first: it works right away, and fixing the browser's settings takes effort
  expect(within(actions).getAllByRole("button").map((b) => b.textContent)).toEqual(["Type my answers", "Try the microphone again"]);
  await userEvent.click(screen.getByRole("button", { name: "Type my answers" }));
  expect(done).toEqual(["typed"]);
  expect(savedMode()).toBe("typed");
});

it("offers typing only when the browser can't listen", async () => {
  setVoice(false);
  const done: AnswerMode[] = [];
  renderCheck((m) => done.push(m));
  expect(screen.getByText(/^Speaking doesn't work in this browser\./)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Turn on the microphone" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Try the microphone again" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Type my answers" }));
  expect(done).toEqual(["typed"]);
});
