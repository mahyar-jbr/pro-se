/** Tests for the voice loop, with fake speech engines. */
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import type { TurnReq } from "../../../api/contract";
import { api, configureApi, ensureGuest } from "../api/client";
import { createMockFetch } from "../api/mock";
import { FakeRecognition, fakeRecognitionCtor, fakeSynth } from "../voice/fakes";
import { configurePlayer } from "../voice/player";
import { configureVoice } from "../voice/voice";
import { Rehearsal } from "./Rehearsal";

const voices = [
  { name: "Clara", lang: "en-CA", localService: true },
  { name: "Sam", lang: "en-US", localService: true },
];

let now: number;
let turns: TurnReq[];
let spoken: unknown[];
let caseId: string;

afterEach(() => configurePlayer({ enabled: false }));

async function setup(
  opts: { manualSpeech?: boolean; recognition?: boolean; readAloud?: boolean; typed?: boolean; voices?: Partial<SpeechSynthesisVoice>[] } = {},
) {
  localStorage.clear();
  if (opts.typed) localStorage.setItem("shadowbox.answerMode", "typed");
  if (opts.readAloud === false) localStorage.setItem("shadowbox.readAloud", "off");
  FakeRecognition.reset();
  now = 0;
  turns = [];
  spoken = [];
  const speech = fakeSynth(opts.voices ?? voices, opts.manualSpeech);
  configureVoice({
    Recognition: opts.recognition === false ? null : fakeRecognitionCtor,
    synth: speech.synth,
    makeUtterance: speech.makeUtterance,
    now: () => now,
  });
  const mock = createMockFetch({ delayMs: 0 });
  configureApi({
    baseUrl: "/api",
    getAuthToken: async () => null,
    fetch: (input, init) => {
      if (String(input).endsWith("/turn")) turns.push(JSON.parse(String(init?.body)));
      if (String(input).endsWith("/speech")) spoken.push(JSON.parse(String(init?.body)));
      return mock(input, init);
    },
  });
  caseId = (await ensureGuest()).sampleCaseId;
  const c = await api("GET /cases/:id", { params: { id: caseId } });
  await api("PUT /cases/:id/timeline", {
    params: { id: caseId },
    body: { events: c.timeline.map(({ id: _id, ...e }) => ({ ...e, approved: true })) },
  });
  render(
    <MemoryRouter initialEntries={[`/cases/${caseId}/rehearse`]}>
      <Routes>
        <Route path="cases/:id/rehearse" element={<Rehearsal />} />
      </Routes>
    </MemoryRouter>,
  );
  return speech;
}

/** The round starts as its screen opens. */
async function startRound() {
  await screen.findByRole("log");
}

it("reads replies in the adjudicator's voice, with a Speaking label and Skip; the mic waits", async () => {
  const speech = await setup({ manualSpeech: true });
  await startRound();
  await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
  const line = speech.spoken.at(-1)!;
  expect(line.text).toMatch(/Who is here for the tenant\?/);
  expect(line.voice?.name).toBe("Clara");
  expect(screen.getByText("Speaking")).toBeTruthy();
  expect(screen.getByRole("img", { name: "The hearing room in morning light. The adjudicator is speaking." })).toBeTruthy();
  expect((screen.getByRole("button", { name: "The mic is off while the reply plays" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Type instead" }) as HTMLButtonElement).disabled).toBe(false); // typing still works

  expect(document.querySelector(".round")?.hasAttribute("data-mood")).toBe(false); // the light is on the speaker

  expect(screen.queryByRole("button", { name: "Your exhibits" })).toBeNull(); // Skip has its place while the reply plays

  const skip = screen.getByRole("button", { name: "Skip" });
  await userEvent.click(skip);
  expect(screen.queryByText("Speaking")).toBeNull();
  // The same button, in the same place, is Your exhibits again: focus on Skip doesn't get lost
  expect(screen.getByRole("button", { name: "Your exhibits" })).toBe(skip);
  expect(document.activeElement).toBe(skip);
  expect((screen.getByRole("button", { name: "Start answering" }) as HTMLButtonElement).disabled).toBe(false);
  expect(document.querySelector(".round")?.getAttribute("data-mood")).toBe("yourturn"); // the warm pool on your seat
});

it("moves the light to a reply read aloud while you type, then back to your seat", async () => {
  const speech = await setup({ manualSpeech: true, typed: true });
  await startRound();
  await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
  expect(screen.getByRole("textbox")).toBeTruthy(); // typed mode
  expect(screen.getByRole("img", { name: "The hearing room in morning light. The adjudicator is speaking." })).toBeTruthy();
  expect(document.querySelector(".round")?.hasAttribute("data-mood")).toBe(false); // the light is on the speaker, not your seat
  speech.finish();
  await vi.waitFor(() => expect(document.querySelector(".round")?.getAttribute("data-mood")).toBe("writing"));
});

it("gives the other side a different voice", async () => {
  const speech = await setup();
  await startRound();
  await userEvent.click(screen.getByRole("button", { name: "Type instead" }));
  await userEvent.type(screen.getByRole("textbox"), "I'm the tenant.");
  await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
  await userEvent.type(await screen.findByLabelText("Your opening, to the adjudicator"), "No heat since November 3.");
  await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
  await screen.findByText("We sent someone as soon as we heard.");
  await vi.waitFor(() => expect(speech.spoken.some((u) => u.text === "We sent someone as soon as we heard.")).toBe(true));
  const otherSide = speech.spoken.find((u) => u.text === "We sent someone as soon as we heard.")!;
  expect(otherSide.voice?.name).toBe("Sam");
});

it("listens on a tap, shows live captions, and sends the answer with how long the mic was open", async () => {
  await setup();
  await startRound();
  await userEvent.click(await screen.findByRole("button", { name: "Start answering" }));
  const rec = FakeRecognition.latest;
  expect(rec.started).toBe(true);
  rec.hear("I'm Sam Rivera,", "the ten");
  expect(await screen.findByText("the ten")).toBeTruthy();
  rec.hear("the tenant."); // no leading space: Safari sends pieces like this
  now = 6_500;
  await userEvent.click(screen.getByRole("button", { name: "Stop and send your answer" }));
  await screen.findByText("I'm Sam Rivera, the tenant.", { selector: ".sb-turn__text" });
  expect(turns).toHaveLength(1);
  expect(turns[0]).toMatchObject({ text: "I'm Sam Rivera, the tenant.", spokenMs: 6_500 });
});

it("sends typed answers with no spokenMs", async () => {
  await setup();
  await startRound();
  await userEvent.click(screen.getByRole("button", { name: "Type instead" }));
  await userEvent.type(screen.getByRole("textbox"), "I'm the tenant.");
  await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
  await screen.findByText("I'm the tenant.", { selector: ".sb-turn__text" });
  expect(turns[0]).not.toHaveProperty("spokenMs");
});

it("says so when nothing was heard", async () => {
  await setup();
  await startRound();
  await userEvent.click(await screen.findByRole("button", { name: "Start answering" }));
  await userEvent.click(screen.getByRole("button", { name: "Stop and send your answer" }));
  expect(await screen.findByText("We didn't catch that. Try again, or type your answer.")).toBeTruthy();
  expect(turns).toHaveLength(0);
});

it("drops to typing when the mic is refused", async () => {
  await setup();
  await startRound();
  await userEvent.click(await screen.findByRole("button", { name: "Start answering" }));
  FakeRecognition.latest.fail("not-allowed");
  expect(await screen.findByText("Your browser didn't allow the microphone. You can type your answer instead.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^(Start answering|Stop and send your answer)$/ })).toBeNull();
  await userEvent.type(screen.getByRole("textbox"), "Typing instead.");
  await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
  await screen.findByText("Typing instead.", { selector: ".sb-turn__text" });
});

it("stays quiet with Read replies aloud off, and remembers it", async () => {
  const speech = await setup({ readAloud: false });
  await startRound();
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  expect((await screen.findByRole("switch", { name: "Read replies aloud" }) as HTMLInputElement).checked).toBe(false);
  await new Promise((r) => setTimeout(r, 20));
  expect(speech.spoken.filter((u) => u.text)).toHaveLength(0);
  await userEvent.click(screen.getByRole("switch", { name: "Read replies aloud" }));
  expect(localStorage.getItem("shadowbox.readAloud")).toBe("on");
});

it("works typed-only when the browser can't listen", async () => {
  await setup({ recognition: false });
  await startRound();
  expect(screen.queryByRole("button", { name: /^(Start answering|Stop and send your answer)$/ })).toBeNull();
  expect(screen.getByRole("textbox")).toBeTruthy();
});

it("opens typed when typing was chosen, with Use the mic still there", async () => {
  await setup({ typed: true });
  await startRound();
  expect(screen.getByRole("textbox")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Use the mic" }));
  expect(screen.getByRole("button", { name: "Start answering" })).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("opens the exhibits from the dock while speaking your answers, and keeps More for ending the round", async () => {
  await setup();
  await startRound();
  const exhibits = await screen.findByRole("button", { name: "Your exhibits" });
  expect(exhibits.getAttribute("aria-haspopup")).toBe("dialog");
  await userEvent.click(exhibits);
  const sheet = await screen.findByRole("dialog", { name: "Your exhibits" });
  expect(within(sheet).getAllByRole("listitem")).toHaveLength(6);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "Your exhibits" })).toBeNull());
  // The bar's More ends the round; the exhibits live in the dock now, not twice
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  const more = await screen.findByRole("dialog", { name: "More" });
  expect(within(more).getByRole("button", { name: /^End the round/ })).toBeTruthy();
  expect(within(more).queryByRole("button", { name: /^Exhibits/ })).toBeNull();
});

it("reads replies only in voices on the device: with only network voices, nothing goes to them", async () => {
  const speech = await setup({ voices: [{ name: "Google US English", lang: "en-US", localService: false }] });
  await startRound();
  await new Promise((r) => setTimeout(r, 20));
  expect(speech.spoken.filter((u) => u.text)).toHaveLength(0);
  expect(screen.queryByText("Speaking")).toBeNull();
  expect((screen.getByRole("button", { name: "Start answering" }) as HTMLButtonElement).disabled).toBe(false);
  // As in a browser that can't speak: no switch for something that can't happen
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  await screen.findByRole("dialog", { name: "More" });
  expect(screen.queryByRole("switch", { name: "Read replies aloud" })).toBeNull();
});

/** The cast's drawing for a seat, once it has loaded. */
const cast = (seat: "adjudicator" | "other") => document.querySelector<SVGElement>(`.sb-room__cast.sb-room__seat--${seat}`);

it("gives the cast the moment's faces: the adjudicator talks while a reply plays, then listens; paused, both are quiet", async () => {
  const speech = await setup({ manualSpeech: true });
  await startRound();
  await vi.waitFor(() => expect(cast("adjudicator")).not.toBeNull());
  await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
  expect(cast("adjudicator")!.dataset.expression).toBe("speaking");
  expect(cast("adjudicator")!.hasAttribute("data-talking")).toBe(true);
  // Without a way to ask about motion the round stays calm: a still open mouth for the length of the line
  expect(cast("adjudicator")!.dataset.mouth).toBe("open");
  expect(cast("other")!.dataset.expression).toBe("neutral");

  speech.finish();
  await vi.waitFor(() => expect(cast("adjudicator")!.dataset.expression).toBe("attentive")); // your turn
  expect(cast("adjudicator")!.hasAttribute("data-talking")).toBe(false);
  expect(cast("adjudicator")!.dataset.mouth).toBe("closed");

  await userEvent.click(screen.getByRole("button", { name: "Pause the round" }));
  expect(cast("adjudicator")!.dataset.eyes).toBe("eyesClosed");
  expect(cast("other")!.dataset.eyes).toBe("eyesClosed");
});

it("with replies muted, the mouths still say the line, and the person can answer at once", async () => {
  const speech = await setup({ readAloud: false });
  await startRound();
  await vi.waitFor(() => expect(cast("adjudicator")?.hasAttribute("data-talking")).toBe(true));
  expect(speech.spoken.filter((u) => u.text)).toHaveLength(0);
  expect(screen.queryByText("Speaking")).toBeNull();
  expect((screen.getByRole("button", { name: "Start answering" }) as HTMLButtonElement).disabled).toBe(false);
});

it("asks for the natural voice by the line's number, and reads with the device's voice when it can't be had", async () => {
  const context = {
    state: "running",
    resume: async () => {},
    suspend: async () => {},
    decodeAudioData: async () => ({}),
    createBuffer: () => ({}),
    createBufferSource: () => ({ connect() {}, start() {} }),
    destination: {},
  };
  configurePlayer({
    enabled: true,
    makeContext: () => context as unknown as AudioContext,
    fetch: async () => new Response("", { status: 404 }), // no list of static lines yet
  });
  const speech = await setup({ manualSpeech: true });
  await startRound();
  await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true)); // the mock has no voice service: 503
  expect(speech.spoken.at(-1)!.text).toMatch(/Who is here for the tenant\?/);
  expect(spoken).toHaveLength(1);
  expect(spoken[0]).toEqual({ roundId: expect.any(String), seq: 1 });
});

it("opens the sound in the Send tap when the round opened without one (a reload, or an in-app browser bringing the page back)", async () => {
  // iOS opens sound only in code that runs inside a tap: note whether each resume() came from one
  let inTap = false;
  const resumedInTap: boolean[] = [];
  const context = {
    state: "suspended",
    resume: async () => {
      resumedInTap.push(inTap);
    },
    suspend: async () => {},
    decodeAudioData: async () => ({}),
    createBuffer: () => ({}),
    createBufferSource: () => ({ connect() {}, start() {} }),
    destination: {},
  };
  configurePlayer({
    enabled: true,
    makeContext: () => context as unknown as AudioContext,
    fetch: async () => new Response("", { status: 404 }),
  });
  const speech = await setup({ typed: true });
  await startRound();
  // This round opened straight on its screen: nothing has opened the sound yet
  expect(resumedInTap).toEqual([]);
  expect(speech.spoken.filter((u) => !u.text)).toHaveLength(0);

  const tapStarts = () => (inTap = true);
  const tapEnds = () => (inTap = false);
  window.addEventListener("click", tapStarts, true);
  window.addEventListener("click", tapEnds);
  try {
    await userEvent.type(screen.getByRole("textbox"), "I'm the tenant.");
    await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
  } finally {
    window.removeEventListener("click", tapStarts, true);
    window.removeEventListener("click", tapEnds);
  }
  expect(resumedInTap).toEqual([true]); // the natural voices, opened in the tap
  expect(speech.spoken.filter((u) => !u.text)).toHaveLength(1); // the device's voice, opened in the tap
});

describe("an iPhone set to silent", () => {
  let session: { type: string };
  beforeEach(() => {
    session = { type: "auto" };
    Object.defineProperty(navigator, "audioSession", { value: session, configurable: true });
  });
  afterEach(() => {
    delete (navigator as { audioSession?: unknown }).audioSession;
  });

  it("plays a typed round's voices like a media app, and gives the browser its choice back when the round ends", async () => {
    await setup({ typed: true });
    await startRound();
    await vi.waitFor(() => expect(session.type).toBe("playback"));
    cleanup(); // the round's screen closes
    expect(session.type).toBe("auto");
  });

  it("leaves the browser's own choice while the mic is the way to answer, since recording needs it", async () => {
    await setup();
    await startRound();
    expect(screen.getByRole("button", { name: "Type instead" })).toBeTruthy(); // voice mode
    await screen.findByText(/Who is here for the tenant\?/);
    expect(session.type).toBe("auto");
    await userEvent.click(screen.getByRole("button", { name: "Type instead" }));
    await vi.waitFor(() => expect(session.type).toBe("playback"));
  });

  it("leaves it alone when replies aren't read aloud", async () => {
    await setup({ typed: true, readAloud: false });
    await startRound();
    await screen.findByText(/Who is here for the tenant\?/);
    expect(session.type).toBe("auto");
  });
});
