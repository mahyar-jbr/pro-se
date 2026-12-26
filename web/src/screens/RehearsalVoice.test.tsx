/** Tests for the voice loop, with fake speech engines. */
import { act, cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import type { TurnReq } from "../../../api/contract";
import { api, configureApi, ensureGuest } from "../api/client";
import { CRISIS_TEXT, createMockFetch } from "../api/mock";
import { FakeRecognition, fakeRecognitionCtor, fakeSynth } from "../voice/fakes";
import { configurePlayer } from "../voice/player";
import { configureVoice } from "../voice/voice";
import { Rehearsal } from "./Rehearsal";

/** The crisis line, word for word, in one paragraph. */
const crisisLine = (_: string, el: Element | null) => el?.tagName === "P" && el.textContent === CRISIS_TEXT;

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
  opts: {
    manualSpeech?: boolean;
    recognition?: boolean;
    readAloud?: boolean;
    typed?: boolean;
    voices?: Partial<SpeechSynthesisVoice>[];
    /** The voice service answers. The mock has none. */
    voiced?: boolean;
    /** What happens to an answer on its way: wait for this, fail here, or give another reply. */
    turn?: () => void | Response | Promise<void | Response>;
  } = {},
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
    fetch: async (input, init) => {
      if (String(input).endsWith("/speech")) {
        spoken.push(JSON.parse(String(init?.body)));
        if (opts.voiced) return new Response(new Uint8Array([1]));
      }
      if (String(input).endsWith("/turn")) {
        turns.push(JSON.parse(String(init?.body)));
        const reply = await opts.turn?.();
        if (reply) return reply;
      }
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

/** What comes back when someone sounds distressed: a line from the adjudicator, and the care card. */
const pauseReply = (seq: number) =>
  Response.json({
    roundId: turns[0]!.roundId,
    replies: [{ seq, speaker: "adjudicator", text: "Let's pause here. Take all the time you need." }],
    phase: "roll_call",
    next: { turn: "answer", timeLimitSec: 60 },
    roundDone: false,
    guard: "distress",
    referral: { kind: "crisis", text: CRISIS_TEXT, links: [{ label: "Call or text 9-8-8", url: "tel:988" }] },
  });

it("reads replies in the adjudicator's voice, with a Speaking label and Skip; the mic waits", async () => {
  const speech = await setup({ manualSpeech: true });
  await startRound();
  await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
  const line = speech.spoken.at(-1)!;
  expect(line.text).toMatch(/Who is here for the tenant\?/);
  expect(line.voice?.name).toBe("Clara");
  expect(screen.getByText("Speaking")).toBeTruthy();
  expect(screen.getByRole("img", { name: "The hearing room in morning light. The adjudicator is speaking." })).toBeTruthy();
  expect(mic().getAttribute("aria-label")).toBe("The mic is off while the reply plays");
  expect(micIsOff()).toBe(true);
  expect((screen.getByRole("button", { name: "Type instead" }) as HTMLButtonElement).disabled).toBe(false); // typing still works

  expect(document.querySelector(".round")?.hasAttribute("data-mood")).toBe(false); // the light is on the speaker

  expect(screen.queryByRole("button", { name: "Your exhibits" })).toBeNull(); // Skip has its place while the reply plays

  const skip = screen.getByRole("button", { name: "Skip" });
  await userEvent.click(skip);
  expect(screen.queryByText("Speaking")).toBeNull();
  // The same button, in the same place, is Your exhibits again: focus on Skip doesn't get lost
  expect(screen.getByRole("button", { name: "Your exhibits" })).toBe(skip);
  expect(document.activeElement).toBe(skip);
  expect(mic().getAttribute("aria-label")).toBe("Start answering");
  expect(micIsOff()).toBe(false);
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

/**
 * jsdom has no layout, so this stands in for it. The lines sit one under another: cards 400px tall, theirs as tall as you
 * say, and yours 80px, with 28px more for every five words and 16px under the words. The answer box starts at 500px. On a
 * phone the window scrolls, the cover is above the record, and the round's bar stays over the window's top 56px; on a laptop
 * the record scrolls in its own page and fades over its top 24px. With large text on a small phone (loose) the answer box
 * isn't pinned: it comes after the last line, 300px tall with the mic at its top, and the window ends at 500px. The care
 * card has the record's place, taller than that window.
 */
function layOut(wide: boolean, theirs = 400, loose = false) {
  let answerBox = 500; // or, where that isn't pinned, the window's end
  let scrolled = 0; // the window's; a laptop's page keeps its own
  const resized: (() => void)[] = [];
  const lines = () => Array.from(document.querySelectorAll(".sb-transcript > *"));
  const page = () => document.querySelector(".round__page")!;
  const words = (line: Element) => line.querySelector(".sb-turn__text")!.textContent.split(/\s+/).filter(Boolean).length;
  const height = (line: Element) => (line.querySelector(".sb-turn--user") ? 80 + 28 * Math.ceil(words(line) / 5) : line.querySelector(".sb-turn") ? theirs : 400);
  const at = () => (wide ? page().scrollTop : scrolled);
  const start = wide ? 100 : 300;
  const end = () => start - at() + lines().reduce((sum, line) => sum + height(line), 0);

  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = wide
    ? ".round__page { overflow-y: auto; padding-top: 24px }"
    : `.sb-appbar { position: fixed } .round__dock { position: ${loose ? "static" : "sticky"} }`;
  if (loose) vi.stubGlobal("innerHeight", answerBox);
  if (wide) vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("scrollY", 0);
  vi.stubGlobal("scrollBy", (_x: number, y: number) => vi.stubGlobal("scrollY", (scrolled += y)));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(tell: () => void) {
        resized.push(tell);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(() => answerBox - start);
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(() => lines().reduce((sum, line) => sum + height(line), 0));
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const all = lines();
    const i = all.findIndex((line) => line.contains(this));
    if (loose && this.matches(".round__dock")) return { top: end(), bottom: end() + 300, height: 300 } as DOMRect;
    if (loose && this.closest(".round__dock")) return { top: end() + 8, bottom: end() + 80, height: 72 } as DOMRect;
    if (loose && this.matches(".sb-notice--crisis") && i < 0) return { top: start - at(), bottom: start - at() + 900, height: 900 } as DOMRect;
    if (this.matches(".round__dock")) return { top: answerBox, bottom: 700, height: 700 - answerBox } as DOMRect;
    if (this.matches(".round__page")) return { top: start, bottom: answerBox, height: answerBox - start } as DOMRect;
    if (this.matches(".sb-appbar")) return { top: 0, bottom: 56, height: 56 } as DOMRect;
    if (i < 0) return { top: 0, bottom: 0, height: 0 } as DOMRect;
    const top = start - at() + all.slice(0, i).reduce((sum, line) => sum + height(line), 0);
    return { top, bottom: top + height(all[i]!), height: height(all[i]!) } as DOMRect;
  });

  return {
    at,
    /** The page scrolls by this much, and the browser says so. By 0 is the event for a scroll the app made itself. */
    scroll(by: number) {
      // jsdom scrolls past the ends of a page; browsers don't
      if (wide) page().scrollTop = Math.max(0, Math.min(page().scrollTop, page().scrollHeight - page().clientHeight) + by);
      else vi.stubGlobal("scrollY", (scrolled += by));
      (wide ? page() : document).dispatchEvent(new Event("scroll", { bubbles: !wide })); // as browsers do: an element's doesn't bubble
    },
    /** The browser moves the record up by itself, before it says so. */
    slip(by: number) {
      if (wide) page().scrollTop -= by;
      else vi.stubGlobal("scrollY", (scrolled -= by));
    },
    /** The answer box grows until it starts here. */
    grow(to: number) {
      answerBox = to;
      act(() => resized.forEach((tell) => tell()));
    },
    /** Android's keyboard comes up or goes: the window ends here now. The record and the box keep their size, so only the window says so. */
    keyboard(to: number) {
      answerBox = to;
      act(() => void window.dispatchEvent(new Event("resize")));
    },
    /** The newest line with these words is whole: under the record's top edge (a phone's bar), and above the answer box. */
    inView(text: string) {
      const line = screen.getAllByText(text, { selector: ".sb-turn__text" }).at(-1)!.getBoundingClientRect();
      return line.top >= (wide ? start + 24 : 56) && line.bottom <= answerBox;
    },
    /** How far your newest words are behind the answer box. */
    hidden: () => Math.max(0, document.querySelector(".sb-turn--listening")!.getBoundingClientRect().bottom - 16 - answerBox),
    /** How far the first line with these words starts under the round's bar. */
    below: (text: string | RegExp) => screen.getAllByText(text, { selector: ".sb-turn__text" }).at(-1)!.getBoundingClientRect().top - 56,
    /** How much of the window is left under the mic. */
    underMic: () => answerBox - mic().getBoundingClientRect().bottom,
    undo() {
      style.remove();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    },
  };
}

it.each([
  ["phone", false],
  ["laptop", true],
])("on a %s, keeps your newest words above the answer box while you speak, and leaves you alone if you scroll up", async (_, wide) => {
  const layout = layOut(wide);
  const hear = (text: string) => {
    act(() => FakeRecognition.latest.hear(text));
    layout.scroll(0);
  };
  try {
    await setup();
    await startRound();
    await userEvent.click(await screen.findByRole("button", { name: "Start answering" }));
    expect(layout.hidden()).toBe(0); // your line comes into view as the mic opens
    for (let i = 0; i < 12; i++) {
      if (i === 6) layout.scroll(-10); // a nudge from the browser isn't the person scrolling away
      hear("There was no heat then."); // a new line of words each time
      expect(layout.hidden()).toBe(0);
    }

    layout.scroll(-300); // up, to reread the question
    const reading = layout.at();
    hear("I told the property manager.");
    hear("I told the city too.");
    expect(layout.at()).toBe(reading);

    layout.scroll(300 + 2 * 28); // and back down to your words
    for (let i = 0; i < 3; i++) {
      hear("The repair came in December.");
      expect(layout.hidden()).toBe(0);
    }

    layout.scroll(-300);
    await userEvent.click(screen.getByRole("button", { name: "Stop and send your answer" }));
    await userEvent.click(await screen.findByRole("button", { name: "Start answering" }));
    expect(layout.hidden()).toBe(0); // the next answer starts in view, wherever the last one left you
  } finally {
    layout.undo();
  }
});

it.each([
  ["phone", false],
  ["laptop", true],
])("on a %s, keeps the question you have to answer in view above the answer box, and leaves you alone if you scroll up", async (_, wide) => {
  const layout = layOut(wide, 180);
  const send = async (text: string, question: string) => {
    fireEvent.change(box(), { target: { value: text } });
    await tap("Send answer");
    await vi.waitFor(() => expect(layout.inView(question)).toBe(true));
  };
  const question = "Do you have any questions for the landlord's representative?";
  const refusal = "I can't give advice in a hearing. Let's keep going when you're ready.";
  try {
    await setup({ typed: true, readAloud: false, turn: () => (turns.at(-1)!.text === "I don't feel safe." ? pauseReply(10) : undefined) });
    await startRound();
    await send("I'm the tenant.", "When did you first tell the landlord about the problem, and how?");
    await send("There was no heat.", question); // after what the other side says

    layout.scroll(-200); // up, to reread that
    const reading = layout.at();
    await userEvent.type(box(), "Why did it");
    expect(layout.at()).toBe(reading);
    layout.scroll(200);
    layout.grow(400); // a longer answer
    expect(layout.inView(question)).toBe(true);
    layout.keyboard(320);
    expect(layout.inView(question)).toBe(true);
    layout.keyboard(400);
    layout.slip(100); // new words in place of old make the box small for a moment
    await userEvent.type(box(), " take so long?");
    expect(layout.inView(question)).toBe(true);

    layout.scroll(-200); // up again, and something new comes
    await send("Will I win?", refusal); // with the free legal help card under it
    expect(screen.getByText("Free legal help")).toBeTruthy();
    fireEvent.change(box(), { target: { value: "I don't feel safe." } });
    await tap("Send answer");
    await userEvent.click(await screen.findByRole("button", { name: "Keep practising" }));
    expect(screen.getByText(crisisLine)).toBeTruthy(); // the care card is in the record now, under your words
    expect(layout.inView(refusal)).toBe(true); // and the line to answer is the one before them
  } finally {
    layout.undo();
  }
});

it("on a laptop, shows a reply from its start while it's read aloud, then follows the voice down to the question", async () => {
  const layout = layOut(true, 250); // room for one line at a time
  const said = "We sent someone as soon as we heard.";
  const question = "Do you have any questions for the landlord's representative?";
  try {
    const speech = await setup({ manualSpeech: true });
    await startRound();
    for (const answer of ["I'm the tenant.", "There was no heat."]) {
      await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
      const rec = await speakUp(answer);
      await tapStop();
      await settle(rec);
    }
    await vi.waitFor(() => expect(speech.spoken.at(-1)!.text).toBe(said));
    expect(layout.inView(said)).toBe(true);
    expect(layout.inView(question)).toBe(false);
    act(() => speech.finish());
    await vi.waitFor(() => expect(speech.spoken.at(-1)!.text).toBe(question));
    expect(layout.inView(question)).toBe(true);
    act(() => speech.finish());
    await vi.waitFor(() => expect(mic().getAttribute("aria-label")).toBe("Start answering"));
    expect(layout.inView(question)).toBe(true);
  } finally {
    layout.undo();
  }
});

describe("with large text on a small phone, where the answer box comes after the record", () => {
  it("shows each question from its start, then your newest words with the mic under them", async () => {
    const layout = layOut(false, 700, true); // a question taller than the window
    const hear = (text: string) => {
      act(() => FakeRecognition.latest.hear(text));
      layout.scroll(0);
    };
    try {
      const speech = await setup({ manualSpeech: true });
      await startRound();
      await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
      expect(layout.below(/Who is here for the tenant\?/)).toBe(8);
      act(() => speech.finish());
      await vi.waitFor(() => expect(mic().getAttribute("aria-label")).toBe("Start answering"));
      expect(layout.below(/Who is here for the tenant\?/)).toBe(8); // the voice ends, and nothing moves

      await userEvent.click(mic());
      for (let i = 0; i < 6; i++) {
        hear("There was no heat then."); // a new line of words each time
        expect(layout.underMic()).toBe(12);
      }
      layout.scroll(-300); // up, to reread the question
      const reading = layout.at();
      hear("I told the property manager.");
      expect(layout.at()).toBe(reading);

      await tapStop();
      await settle(FakeRecognition.latest);
      await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
      expect(layout.below(speech.spoken.at(-1)!.text)).toBe(8); // the next question, wherever the last answer left you
    } finally {
      layout.undo();
    }
  });

  it("follows the voice down to the question, as far as the whole answer box needs", async () => {
    const layout = layOut(false, 120, true); // short lines
    const said = "We sent someone as soon as we heard.";
    const question = "Do you have any questions for the landlord's representative?";
    try {
      const speech = await setup({ manualSpeech: true });
      await startRound();
      for (const answer of ["I'm the tenant.", "There was no heat."]) {
        await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
        const rec = await speakUp(answer);
        await tapStop();
        await settle(rec);
      }
      await vi.waitFor(() => expect(speech.spoken.at(-1)!.text).toBe(said));
      expect(layout.below(said)).toBe(8);
      act(() => speech.finish());
      await vi.waitFor(() => expect(speech.spoken.at(-1)!.text).toBe(question));
      expect(document.querySelector(".round__dock")!.getBoundingClientRect().bottom).toBe(500 - 12);
      expect(layout.below(question)).toBe(12);
    } finally {
      layout.undo();
    }
  });

  it("shows the care card from its start, not its end", async () => {
    const layout = layOut(false, 400, true);
    try {
      await setup({ turn: () => pauseReply(3) });
      await startRound();
      const rec = await speakUp("I don't feel safe.");
      await tapStop();
      await settle(rec);
      const card = (await screen.findByText(crisisLine)).closest(".sb-notice")!;
      await vi.waitFor(() => expect(document.activeElement).toBe(card));
      expect(card.getBoundingClientRect().top).toBe(56 + 12); // right under the bar
    } finally {
      layout.undo();
    }
  });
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

/** Ends a round that has no answer yet, and starts the next. */
async function endAndStartAgain() {
  await leaveAndEnd();
  await userEvent.click(await screen.findByRole("button", { name: "Start a new round" }));
}

it("starts the next round without the last one's trouble with the mic", async () => {
  await setup();
  await startRound();
  await userEvent.click(await screen.findByRole("button", { name: "Start answering" }));
  await tapStop();
  await screen.findByText("We didn't catch that. Try again, or type your answer.");
  await endAndStartAgain();
  await screen.findByRole("button", { name: "Start answering" });
  expect(screen.getByText("Tap the mic and answer out loud.")).toBeTruthy();
});

it("still says why there's no mic in the next round, when it was refused", async () => {
  await setup();
  await startRound();
  await userEvent.click(await screen.findByRole("button", { name: "Start answering" }));
  FakeRecognition.latest.fail("not-allowed");
  await screen.findByText("Your browser didn't allow the microphone. You can type your answer instead.");
  await endAndStartAgain();
  await screen.findByRole("textbox");
  expect(screen.getByText("Your browser didn't allow the microphone. You can type your answer instead.")).toBeTruthy();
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

it("opens the exhibits from the dock while speaking your answers, and leaves them out of More", async () => {
  await setup();
  await startRound();
  const exhibits = await screen.findByRole("button", { name: "Your exhibits" });
  expect(exhibits.getAttribute("aria-haspopup")).toBe("dialog");
  await userEvent.click(exhibits);
  const sheet = await screen.findByRole("dialog", { name: "Your exhibits" });
  expect(within(sheet).getAllByRole("listitem")).toHaveLength(6);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "Your exhibits" })).toBeNull());
  // More can end the round too, like the bar's own button; the exhibits live in the dock now, not twice
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  const more = await screen.findByRole("dialog", { name: "More" });
  expect(within(more).getByRole("button", { name: /^End the round/ })).toBeTruthy();
  expect(within(more).queryByRole("button", { name: /^Your exhibits/ })).toBeNull();
});

it("reads replies only in voices on the device: with only network voices, nothing goes to them", async () => {
  const speech = await setup({ voices: [{ name: "Google US English", lang: "en-US", localService: false }] });
  await startRound();
  await new Promise((r) => setTimeout(r, 20));
  expect(speech.spoken.filter((u) => u.text)).toHaveLength(0);
  expect(screen.queryByText("Speaking")).toBeNull();
  expect(mic().getAttribute("aria-label")).toBe("Start answering");
  expect(micIsOff()).toBe(false);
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
  // Without a way to ask about motion the round stays calm: a still open mouth for the length of the line
  await vi.waitFor(() => expect(cast("adjudicator")!.dataset.mouth).toBe("open"));
  expect(cast("adjudicator")!.dataset.expression).toBe("speaking");
  expect(cast("adjudicator")!.hasAttribute("data-talking")).toBe(true);
  expect(cast("other")!.dataset.expression).toBe("neutral");

  speech.finish();
  await vi.waitFor(() => expect(cast("adjudicator")!.dataset.expression).toBe("attentive")); // your turn
  expect(cast("adjudicator")!.hasAttribute("data-talking")).toBe(false);
  await vi.waitFor(() => expect(cast("adjudicator")!.dataset.mouth).toBe("closed")); // a beat after the face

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
  expect(mic().getAttribute("aria-label")).toBe("Start answering");
  expect(micIsOff()).toBe(false);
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

it("goes on by itself when no voice ever finishes a line: its words show, the mic is ready, and the next line doesn't wait", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const node = { connect() {}, disconnect() {} };
  const context = {
    state: "running",
    currentTime: 0, // and there it stays: the sound is stuck
    resume: async () => {},
    suspend: async () => {},
    decodeAudioData: async () => ({ duration: 4 }),
    createBufferSource: () => ({ ...node, start() {}, stop() {} }),
    createAnalyser: () => ({ ...node }),
    destination: {},
  };
  configurePlayer({ enabled: true, makeContext: () => context as unknown as AudioContext, fetch: async () => new Response("", { status: 404 }) });
  try {
    const speech = await setup({ manualSpeech: true, voiced: true });
    await startRound();
    await screen.findByText("Speaking");
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(speech.isSpeaking()).toBe(false); // the natural voice still has the line
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(speech.spoken.at(-1)!.text).toMatch(/Who is here for the tenant\?/); // none of it was heard: the device's voice takes it
    expect(speech.isSpeaking()).toBe(true);
    expect(micIsOff()).toBe(true);

    await act(() => vi.advanceTimersByTimeAsync(25_000)); // and never says it has finished
    expect(speech.isSpeaking()).toBe(false);
    expect(screen.queryByText("Speaking")).toBeNull();
    expect(mic().getAttribute("aria-label")).toBe("Start answering");
    expect(micIsOff()).toBe(false);
    expect(within(screen.getByRole("log")).getByText(/Who is here for the tenant\?/)).toBeTruthy();

    const rec = await speakUp("I'm Sam Rivera, the tenant.");
    await tapStop();
    await settle(rec);
    await screen.findByText(/When did you first tell the landlord/);
    await vi.waitFor(() => expect(micIsOff()).toBe(false)); // neither voice is waited for again
    expect(speech.spoken.filter((u) => u.text)).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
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

const mic = () => document.querySelector<HTMLButtonElement>(".sb-mic")!;
const micIsOff = () => mic().getAttribute("aria-disabled") === "true";
const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const clock = () => screen.getByRole("timer").textContent;
/** Your newest line in the record. */
const yourLine = () => [...document.querySelectorAll(".sb-turn--user")].at(-1);
const yourWords = () => yourLine()?.querySelector(".sb-turn__text")?.textContent;
const yourTime = () => yourLine()?.querySelector("time")?.textContent;
const tap = (name: string) => userEvent.click(screen.getByRole("button", { name }));

/** The person switches to another app, or comes back. */
function page(state: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
}

/** Starts an answer, or goes on with one. After Stop the browser works on the last words until the test ends it, as a real one does. */
async function speakUp(...heard: [settled?: string, guessing?: string]) {
  await userEvent.click(await screen.findByRole("button", { name: "Start answering" }));
  const rec = FakeRecognition.latest;
  rec.stop = () => {};
  if (heard.length > 0) act(() => rec.hear(heard[0] ?? null, heard[1]));
  return rec;
}
const tapStop = () => tap("Stop and send your answer");
async function speakUpAndStop(heard: string) {
  const rec = await speakUp(heard);
  await tapStop();
  return rec;
}
const settle = (rec: FakeRecognition) => act(async () => rec.endByItself());
async function leaveAndEnd() {
  await tap("End the round");
  await userEvent.click(within(await screen.findByRole("dialog", { name: "Leave this round?" })).getByRole("button", { name: "End the round" }));
}

it("closes the mic and keeps the words when you open an exhibit's file, though the round is still in view", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} })); // a laptop, with the case beside the round
  try {
    await setup();
    await startRound();
    const rec = await speakUp("The heat stopped on November 3.");
    rec.stop = vi.fn();
    await userEvent.click(within(screen.getByRole("complementary", { name: "Your case" })).getByRole("link", { name: "View exhibit 1 (opens in a new tab)" }));
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Start answering" })).toBeTruthy());
    expect(yourWords()).toBe("The heat stopped on November 3.");
    expect(turns).toHaveLength(0);
    // With the mic closed, another file changes nothing
    await userEvent.click(screen.getByRole("link", { name: "View exhibit 2 (opens in a new tab)" }));
    expect(yourWords()).toBe("The heat stopped on November 3.");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("says it's listening only once the browser listens, and the time starts there", async () => {
  await setup();
  await startRound();
  await settle(await speakUpAndStop("Good morning."));
  FakeRecognition.ready = false; // Firefox lets its speech engine go between answers, and takes a second or two to start it again
  const rec = await speakUp();
  now += 2_000;
  expect(mic().getAttribute("aria-label")).toBe("Start answering");
  expect(mic().getAttribute("aria-busy")).toBe("true");
  expect(screen.queryByText(/Listening|Tap the mic/)).toBeNull();
  expect(document.querySelector(".sb-turn--listening")).toBeNull();
  expect(document.querySelector<HTMLElement>(".sb-room")!.dataset.voice).not.toBe("on");
  act(() => rec.sound("audiostart"));
  expect(document.querySelector<HTMLElement>(".sb-room")!.dataset.voice).toBe("on");
  expect(mic().getAttribute("aria-label")).toBe("Stop and send your answer");
  expect(mic().getAttribute("aria-busy")).toBeNull();
  expect(screen.getByText("Listening")).toBeTruthy();
  expect(screen.getByText("Listening. Tap again when you're done.")).toBeTruthy();
  now += 3_000;
  act(() => rec.hear("I'm the tenant."));
  await tapStop();
  await settle(rec);
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  expect(turns[1]).toMatchObject({ text: "I'm the tenant.", spokenMs: 3_000 });
});

it("sends an answer even when the mic was left on for longer than the server counts", async () => {
  await setup();
  await startRound();
  const rec = await speakUp("I'm the tenant.");
  now += 20 * 60_000;
  await tapStop();
  await settle(rec);
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  expect(turns[0]).toMatchObject({ text: "I'm the tenant.", spokenMs: 15 * 60_000 });
});

describe("from Stop to the reply", () => {
  const paused = () => document.querySelector(".round__pause")?.getAttribute("aria-pressed") === "true";
  const pausedSheet = () => screen.queryByRole("dialog", { name: "Your practice is paused" });

  /** Something the test holds until it says go. */
  function gate() {
    let open!: () => void;
    const opened = new Promise<void>((done) => (open = done));
    return { opened, open };
  }

  function expectWaiting() {
    expect(screen.getByText("Getting the reply…")).toBeTruthy();
    expect(mic().getAttribute("aria-label")).toBe("Waiting for the reply");
    expect(micIsOff()).toBe(true);
  }

  afterEach(() => {
    page("visible");
    vi.restoreAllMocks();
  });

  it("keeps your words in the record the whole way, in one line that becomes the saved one", async () => {
    const reply = gate();
    await setup({ turn: () => reply.opened });
    await startRound();
    const rec = await speakUp("I'm Sam Rivera,", "the ten");
    const line = yourLine();
    await tapStop();
    expect(yourWords()).toBe("I'm Sam Rivera, the ten");
    expect(screen.queryByText("Listening")).toBeNull();
    expectWaiting();
    act(() => rec.hear("the tenant.")); // the last words settle
    expect(yourWords()).toBe("I'm Sam Rivera, the tenant.");
    expectWaiting();
    await settle(rec);
    expect(turns).toHaveLength(1); // on its way
    expect(yourWords()).toBe("I'm Sam Rivera, the tenant.");
    expectWaiting();
    reply.open();
    await screen.findByText(/When did you first tell the landlord/);
    expect(yourLine()).toBe(line); // it never left the page
    expect(document.querySelectorAll(".sb-turn--user")).toHaveLength(1);
    expect(turns[0]!.text).toBe("I'm Sam Rivera, the tenant.");
  });

  it("holds the clock where you stopped it, until the reply", async () => {
    const reply = gate();
    await setup({ turn: () => reply.opened });
    await startRound();
    const rec = await speakUp("I'm Sam Rivera, the tenant.");
    now = 20_000;
    await vi.waitFor(() => expect(clock()).toBe("0:40left"));
    await tapStop();
    now = 21_000; // the browser takes a second to settle the last words
    await settle(rec);
    expect(clock()).toBe("0:40left");
    reply.open();
    await screen.findByText(/When did you first tell the landlord/);
    expect(clock()).toBe("3:00left"); // your opening is next
  });

  it("can't be talked over: tapping the mic again opens nothing until the reply has played", async () => {
    const reply = gate();
    const speech = await setup({ manualSpeech: true, turn: () => reply.opened });
    await startRound();
    await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
    const rec = await speakUp("I'm Sam Rivera, the tenant.");
    await tapStop();
    await userEvent.click(mic()); // the browser is still working out the last words
    await settle(rec);
    await userEvent.click(mic()); // the answer is on its way
    reply.open();
    await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
    await userEvent.click(mic()); // the reply is playing
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(speech.isSpeaking()).toBe(true);
    expect(turns).toHaveLength(1);
    act(() => speech.finish());
    await userEvent.click(await screen.findByRole("button", { name: "Start answering" }));
    expect(FakeRecognition.instances).toHaveLength(2);
  });

  it("keeps anything heard late out of the next answer", async () => {
    await setup();
    await startRound();
    const first = await speakUp("I'm Sam Rivera, the tenant.");
    await tapStop();
    await settle(first);
    const second = await speakUp("The heat stopped on November 3.");
    act(() => first.hear("Is it still on?"));
    expect(yourWords()).toBe("The heat stopped on November 3.");
    await tapStop();
    act(() => first.hear("Hello?"));
    await settle(second);
    await vi.waitFor(() => expect(turns).toHaveLength(2));
    expect(turns[1]!.text).toBe("The heat stopped on November 3.");
  });

  it("keeps the mic off if you leave and come back before the reply", async () => {
    const reply = gate();
    await setup({ turn: () => reply.opened });
    await startRound();
    const rec = await speakUp("I'm Sam Rivera, the tenant.");
    await tapStop();
    page("hidden"); // while the browser is still working out the last words
    await settle(rec);
    expect(turns).toHaveLength(1); // you had tapped Stop, so it goes
    expect(paused()).toBe(true);
    page("visible");
    await userEvent.click(screen.getByRole("button", { name: "Keep practising" }));
    expectWaiting();
    expect(yourWords()).toBe("I'm Sam Rivera, the tenant.");
    await userEvent.click(mic());
    expect(FakeRecognition.instances).toHaveLength(1);
    reply.open();
    expect(await screen.findByRole("button", { name: "Start answering" })).toBeTruthy();
  });

  it("stays paused when the reply comes while you're away, and reads it once you keep practising", async () => {
    const reply = gate();
    const speech = await setup({ manualSpeech: true, turn: () => reply.opened });
    await startRound();
    await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
    const rec = await speakUp("I'm Sam Rivera, the tenant.");
    await tapStop();
    await settle(rec);
    page("hidden");
    reply.open();
    await screen.findByText(/When did you first tell the landlord/);
    expect(paused()).toBe(true);
    expect(speech.isSpeaking()).toBe(false);
    page("visible");
    const opened = () => speech.spoken.filter((u) => !u.text).length;
    const before = opened();
    await userEvent.click(screen.getByRole("button", { name: "Keep practising" }));
    expect(opened()).toBe(before + 1); // the tap opens the sound again, as an iPhone needs
    await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
    expect(speech.spoken.at(-1)!.text).toMatch(/When did you first tell the landlord/);
    expect(micIsOff()).toBe(true);
  });

  it("waits, paused, when the round starts while you're away, and reads the opening once you keep practising", async () => {
    page("hidden");
    const speech = await setup({ manualSpeech: true });
    await startRound();
    expect(paused()).toBe(true);
    expect(pausedSheet()).toBeTruthy();
    expect(speech.isSpeaking()).toBe(false);
    page("visible");
    expect(paused()).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Keep practising" }));
    await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
    expect(speech.spoken.at(-1)!.text).toMatch(/Who is here for the tenant\?/);
    expect(paused()).toBe(false);
  });

  it("keeps your words in the record when they don't send, and Try again sends them once", async () => {
    let offline = true;
    await setup({
      turn: () => {
        if (offline) throw new TypeError("Failed to fetch");
      },
    });
    await startRound();
    const rec = await speakUp("I'm Sam Rivera,", "the tenant.");
    now = 6_500;
    await tapStop();
    await settle(rec); // the browser never settled the last words
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(yourWords()).toBe("I'm Sam Rivera, the tenant.");
    expect(document.querySelector(".sb-turn__interim")).toBeNull(); // sent, so no longer a guess
    expect(screen.queryByText("Your answer is still in the box.")).toBeNull(); // no box here: the words are right above
    const line = yourLine();
    const time = line?.querySelector("time")?.textContent;
    const start = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => start + 40_000); // they take a while to try again
    offline = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/When did you first tell the landlord/);
    expect(yourLine()).toBe(line);
    expect(line?.querySelector("time")?.textContent).toBe(time);
    expect(document.querySelectorAll(".sb-turn--user")).toHaveLength(1);
    expect(turns).toHaveLength(2);
    expect(turns[1]).toEqual(turns[0]);
    expect(turns[0]!.spokenMs).toBe(6_500);
  });

  it("moves words that didn't send from the record to the box when you type instead", async () => {
    await setup({
      turn: () => {
        throw new TypeError("Failed to fetch");
      },
    });
    await startRound();
    const rec = await speakUp("I'm Sam Rivera, the tenant.");
    await tapStop();
    await settle(rec);
    await screen.findByRole("alert");
    await userEvent.click(screen.getByRole("button", { name: "Type instead" }));
    expect(box().value).toBe("I'm Sam Rivera, the tenant.");
    expect(screen.getByText("Your answer is still in the box.")).toBeTruthy();
    expect(yourLine()).toBeUndefined();
  });

  it("drops an answer on its way when you end the round", async () => {
    const reply = gate();
    await setup({ turn: () => reply.opened });
    await startRound();
    const rec = await speakUp("I'm Sam Rivera, the tenant.");
    await tapStop();
    await settle(rec);
    await userEvent.click(screen.getByRole("button", { name: "End the round" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Leave this round?" })).getByRole("button", { name: "End the round" }));
    expect(await screen.findByRole("heading", { name: "You ended the round" })).toBeTruthy();
    expect(yourLine()).toBeUndefined();
  });

  it("gives the mic back when nothing was heard", async () => {
    await setup();
    await startRound();
    const rec = await speakUp();
    await tapStop();
    expectWaiting();
    await settle(rec);
    expect(screen.getByText("We didn't catch that. Try again, or type your answer.")).toBeTruthy();
    expect(micIsOff()).toBe(false);
    expect(yourLine()).toBeUndefined();
    expect(turns).toHaveLength(0);
  });

  /** What the server sends when someone sounds in distress. */
  const distress = () => pauseReply(3);

  it("pauses for distress as before: the adjudicator's line is read, the card is up, and the mic is there when you go on", async () => {
    const speech = await setup({ manualSpeech: true, turn: distress });
    await startRound();
    await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
    const rec = await speakUp("I don't feel safe.");
    await tapStop();
    await settle(rec);
    const card = (await screen.findByText(crisisLine)).closest(".sb-notice");
    await vi.waitFor(() => expect(document.activeElement).toBe(card));
    expect(speech.spoken.at(-1)!.text).toBe("Let's pause here. Take all the time you need.");
    expect(speech.isSpeaking()).toBe(true); // read at once, with the card up
    expect(pausedSheet()).toBeNull(); // the card, not the paused sheet
    expect(mic()).toBeNull(); // the card has the dock's place
    expect(document.querySelector(".round")?.getAttribute("data-mood")).toBe("care");
    expect(document.querySelector(".round__record")?.hasAttribute("inert")).toBe(true);
    act(() => speech.finish());
    await userEvent.click(screen.getByRole("button", { name: "Keep practising" }));
    expect(mic().getAttribute("aria-label")).toBe("Start answering");
  expect(micIsOff()).toBe(false);
    expect(speech.isSpeaking()).toBe(false); // nothing is read twice
    expect(yourWords()).toBe("I don't feel safe.");
  });

  it("pauses for distress the same way when you've left the page", async () => {
    const reply = gate();
    const speech = await setup({ manualSpeech: true, turn: () => reply.opened.then(distress) });
    await startRound();
    await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
    const rec = await speakUp("I don't feel safe.");
    await tapStop();
    await settle(rec);
    page("hidden");
    expect(pausedSheet()).toBeTruthy();
    reply.open();
    await screen.findByText(crisisLine);
    page("visible");
    await vi.waitFor(() => expect(pausedSheet()).toBeNull()); // the card has taken its place
    expect(speech.spoken.at(-1)!.text).toBe("Let's pause here. Take all the time you need.");
    act(() => speech.finish());
    await userEvent.click(screen.getByRole("button", { name: "Keep practising" }));
    expect(speech.isSpeaking()).toBe(false);
  });

  describe("by keyboard", () => {
    let browser: MutationObserver;
    beforeEach(() => {
      // As browsers do and jsdom doesn't: a button that gets disabled loses focus
      browser = new MutationObserver(() => {
        const at = document.activeElement as HTMLElement | null;
        if (at?.matches(":disabled")) at.blur();
      });
      browser.observe(document.body, { subtree: true, attributeFilter: ["disabled"] });
    });
    afterEach(() => browser.disconnect());

    /** Goes to a button and presses it. */
    async function press(name: string, key = "{Enter}") {
      screen.getByRole("button", { name }).focus();
      await userEvent.keyboard(key);
    }

    it.each([
      ["Space", " "],
      ["Enter", "{Enter}"],
    ])("you stay on the mic from one answer to the next: %s does nothing while it's off, then opens it again", async (_, key) => {
      const reply = gate();
      const speech = await setup({ manualSpeech: true, turn: () => reply.opened });
      await startRound();
      await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
      const pressAgain = async () => {
        await userEvent.keyboard(key);
        expect(document.activeElement).toBe(mic());
      };
      await press("Start answering", key);
      const rec = FakeRecognition.latest;
      rec.stop = () => {};
      act(() => rec.hear("I'm Sam Rivera, the tenant."));
      await pressAgain(); // Stop
      expectWaiting();
      await pressAgain(); // the browser is still working out the last words
      await settle(rec);
      expectWaiting();
      await pressAgain(); // the answer is on its way
      reply.open();
      await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
      await pressAgain(); // the reply is playing
      expect(speech.isSpeaking()).toBe(true);
      expect(FakeRecognition.instances).toHaveLength(1);
      act(() => speech.finish());
      await screen.findByRole("button", { name: "Start answering" });
      await pressAgain();
      expect(FakeRecognition.instances).toHaveLength(2);
      expect(turns).toHaveLength(1);
    });

    it.each<[string, string[]]>([
      ["the reply comes", ["I'm Sam Rivera, the tenant."]],
      ["nothing was heard", []],
    ])("you stay where you went while you waited, when %s", async (_, heard) => {
      await setup();
      await startRound();
      const rec = await speakUp(...heard);
      await tapStop();
      const more = screen.getByRole("button", { name: "More" });
      more.focus();
      await settle(rec);
      await screen.findByRole("button", { name: "Start answering" });
      expect(document.activeElement).toBe(more);
    });

    it("you're back on Pause after a pause", async () => {
      await setup();
      await startRound();
      await speakUp("The heat stopped");
      await press("Pause the round");
      await press("Keep practising");
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Pause the round" }));
    });

    it.each<[name: string, where: string, goThere: () => unknown]>([
      ["Use the mic", "under the box", () => press("Type instead")],
      [
        "Keep practising",
        "back from another app",
        async () => {
          // The round starts watching for this in an effect, so go on leaving until it notices
          await vi.waitFor(() => (page("hidden"), expect(paused()).toBe(true)));
          page("visible");
        },
      ],
      [
        "Keep practising",
        "on the care card",
        async () => {
          const rec = await speakUp("I don't feel safe.");
          await tapStop();
          await settle(rec);
          await screen.findByText(crisisLine);
        },
      ],
    ])("you're on the mic when the button you pressed has gone: %s, %s", async (name, _, goThere) => {
      await setup({ turn: distress });
      await startRound();
      (await screen.findByRole("button", { name: "Start answering" })).focus();
      await goThere();
      await screen.findByRole("button", { name });
      await press(name);
      expect(document.activeElement).toBe(mic());
      const mics = FakeRecognition.instances.length;
      await userEvent.keyboard(" ");
      expect(FakeRecognition.instances).toHaveLength(mics + 1);
    });

    describe("when an answer doesn't send", () => {
      const notSent = () => screen.findByRole("alert", { name: "Your answer wasn't sent" });
      const failed = () => Response.json({ error: { code: "server_error", message: "Something went wrong on our side. Try again in a minute." } }, { status: 500 });
      const usedUp = () => Response.json({ error: { code: "rate_limited", message: "You've practised a lot today. Come back tomorrow." } }, { status: 429 });
      const by = {
        voice: async () => {
          const rec = await speakUp("I'm the tenant.");
          mic().focus();
          await userEvent.keyboard(" ");
          await settle(rec);
        },
        typing: async () => {
          await press("Type instead");
          await userEvent.type(box(), "I'm the tenant.");
          await press("Send answer");
        },
      };

      it.each(["voice", "typing"] as const)("you're on Try again when it fails too, and on where you answer when it works, by %s", async (how) => {
        let reply = gate();
        let ok = false;
        await setup({ turn: async () => (await reply.opened, ok ? undefined : failed()) });
        await startRound();
        await by[how]();
        reply.open();
        await notSent();
        for (ok of [false, false, true]) {
          reply = gate();
          await press("Try again");
          expect(screen.queryByRole("alert")).toBeNull();
          expect(document.activeElement).toBe(document.body); // the button went with its notice
          reply.open();
          if (ok) break;
          await notSent();
          // Focus moves in an effect just after the notice appears, so wait for it rather than race it
          await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Try again" })));
        }
        await vi.waitFor(() => expect(document.activeElement).toBe(how === "voice" ? mic() : box()));
        expect(turns).toHaveLength(4);
      });

      it("you're on what it says when it can't be tried again", async () => {
        let reply = failed;
        await setup({ turn: () => reply() });
        await startRound();
        await by.typing();
        await notSent();
        reply = usedUp;
        await press("Try again");
        const notice = await screen.findByText("You've practised a lot today. Come back tomorrow.");
        expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
        await vi.waitFor(() => expect(document.activeElement).toBe(notice.closest("section")));
      });

      it("you stay where you were, or where you went meanwhile", async () => {
        let reply = gate();
        await setup({ turn: async () => (await reply.opened, failed()) });
        await startRound();
        await by.voice();
        reply.open();
        await notSent();
        expect(document.activeElement).toBe(mic());
        reply = gate();
        await press("Try again");
        const more = screen.getByRole("button", { name: "More" });
        more.focus();
        reply.open();
        await notSent();
        expect(document.activeElement).toBe(more);
      });
    });

    it("a reply leaves you in a sheet you opened while you waited", async () => {
      const reply = gate();
      await setup({ typed: true, turn: () => reply.opened });
      await startRound();
      await userEvent.type(box(), "I'm the tenant.{Enter}");
      await press("More");
      const sheet = await screen.findByRole("dialog", { name: "More" });
      const at = document.activeElement;
      expect(sheet.contains(at)).toBe(true);
      reply.open();
      await screen.findByText("I'm the tenant.", { selector: ".sb-turn__text" });
      expect(document.activeElement).toBe(at);
      await userEvent.keyboard("{Escape}");
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "More" }));
    });
  });
});

describe("a double tap", () => {
  /** The browser's clock, in ms, and where the finger is: over the mic, which Keep practising sits on top of. */
  let clockMs: number;
  const finger = { clientX: 195, clientY: 750 };
  beforeEach(() => void (clockMs = 5_000));

  /** One tap by a finger, on what's under it. False when the page keeps it from doing what it usually does, such as follow a link. */
  async function touch(el: Element, tapped: MouseEventInit = {}) {
    const click = createEvent.click(el, { detail: 1, ...finger, ...tapped });
    Object.defineProperty(click, "timeStamp", { value: clockMs });
    let followed = true;
    await act(async () => void (followed = fireEvent(el, click)));
    return followed;
  }
  const later = (ms: number) => void (clockMs += ms);
  const button = (name: string) => screen.getByRole("button", { name });
  const listening = () => mic().getAttribute("aria-pressed") === "true";
  const mics = () => FakeRecognition.instances.length;

  async function open(opts?: Parameters<typeof setup>[0]) {
    await setup(opts);
    await startRound();
    await screen.findByRole("button", { name: "Start answering" });
  }
  /** Your answer, with the mic still open. */
  async function answering(...heard: [string?]) {
    await touch(mic());
    if (heard[0]) act(() => FakeRecognition.latest.hear(heard[0]!));
    later(5_000);
  }

  it.each([
    [120, "in the same spot", finger],
    [480, "in the same spot", finger],
    [250, "at its other edge", { clientX: 225, clientY: 770 }],
  ])("opens the mic and leaves it open: %d ms apart, %s", async (gap, _, second) => {
    await open();
    await touch(mic());
    later(gap);
    await touch(mic(), second);
    expect(listening()).toBe(true);
    later(gap); // and a third
    await touch(mic());
    expect(listening()).toBe(true);
    expect(mics()).toBe(1);
    later(600);
    await touch(mic()); // this one is Stop
    expect(listening()).toBe(false);
  });

  it("stops the mic once, when nothing was heard", async () => {
    await open();
    await answering();
    await touch(mic());
    later(250);
    expect(micIsOff()).toBe(false); // the browser let the mic go at once
    await touch(mic());
    expect(listening()).toBe(false);
    expect(mics()).toBe(1);
    expect(screen.getByText("We didn't catch that. Try again, or type your answer.")).toBeTruthy();
    later(600);
    await touch(mic());
    expect(listening()).toBe(true);
  });

  it("stops the mic once, when the answer couldn't be sent: it's still there, with Try again", async () => {
    await open({ turn: () => Promise.reject(new TypeError("Failed to fetch")) });
    await answering("I'm the tenant.");
    await touch(mic());
    await screen.findByRole("button", { name: "Try again" });
    later(250);
    await touch(mic());
    expect(listening()).toBe(false);
    expect(mics()).toBe(1);
    expect(button("Try again")).toBeTruthy();
    expect(yourWords()).toBe("I'm the tenant.");
  });

  it("on Keep practising doesn't open the mic under it", async () => {
    await open();
    await userEvent.click(button("Pause the round"));
    await touch(await screen.findByRole("button", { name: "Keep practising" }));
    later(250);
    await touch(mic(), { clientX: 200, clientY: 745 });
    expect(mics()).toBe(0);
    later(600);
    await touch(mic());
    expect(listening()).toBe(true);
  });

  it("on Pause pauses the round, and it stays paused", async () => {
    await open();
    const place = { clientX: 306, clientY: 28 };
    await touch(button("Pause the round"), place);
    const sheet = await screen.findByRole("dialog", { name: "Your practice is paused" });
    later(250);
    await touch(sheet.previousElementSibling!, place); // the shade around the sheet, which closes it
    expect(button("Pause the round").getAttribute("aria-pressed")).toBe("true");
    later(600);
    await touch(sheet.previousElementSibling!, place);
    expect(button("Pause the round").getAttribute("aria-pressed")).toBe("false");
  });

  it("beside an open dialog closes it, and doesn't open the mic behind it", async () => {
    await open();
    await userEvent.click(button("End the round"));
    const dialog = await screen.findByRole("dialog", { name: "Leave this round?" });
    await touch(dialog.previousElementSibling!);
    later(250);
    await touch(mic());
    expect(mics()).toBe(0);
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("on a link follows it once", async () => {
    await open();
    await answering("Should I bring my lease?");
    await touch(mic());
    const link = within(await screen.findByRole("note", { name: "Free legal help" })).getAllByRole("link")[0]!;
    link.addEventListener("click", (e) => e.preventDefault(), { once: true }); // jsdom has nowhere to go
    later(5_000);
    const followed = vi.fn();
    link.addEventListener("click", followed);
    await touch(link, { clientX: 120, clientY: 400 });
    later(250);
    expect(await touch(link, { clientX: 120, clientY: 400 })).toBe(false);
    expect(followed).toHaveBeenCalledTimes(1);
  });

  it("isn't a tap that did nothing, then the next one: the mic answers as soon as it's on", async () => {
    const speech = await setup({ manualSpeech: true });
    await startRound();
    await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
    await touch(mic());
    expect(speech.isSpeaking()).toBe(true);
    act(() => speech.finish());
    await screen.findByRole("button", { name: "Start answering" });
    later(150);
    await touch(mic());
    expect(listening()).toBe(true);
  });

  it("isn't two quick taps on two buttons: Skip, then the mic", async () => {
    const speech = await setup({ manualSpeech: true });
    await startRound();
    await vi.waitFor(() => expect(speech.isSpeaking()).toBe(true));
    await touch(button("Skip"), { clientX: 250, clientY: 750 });
    later(200);
    await touch(mic());
    expect(listening()).toBe(true);
  });

  it("isn't two presses of a key, which some browsers give a place: both count", async () => {
    await open();
    await touch(mic(), { detail: 0 });
    later(200);
    await touch(mic(), { detail: 0 });
    expect(mics()).toBe(1);
    expect(listening()).toBe(false);
  });

  it("has a held key as its twin: Enter held on the mic opens it once", async () => {
    await open();
    mic().focus();
    await userEvent.keyboard("{Enter>8/}");
    expect(listening()).toBe(true);
    expect(mics()).toBe(1);
    await userEvent.keyboard("{Enter}");
    expect(listening()).toBe(false);
  });
});

describe("a spoken answer that's too long to send", () => {
  const TOO_LONG = "That answer is too long to send. Shorten it, then send it again.";
  const LONG = "The heat stopped. ".repeat(230).trim(); // 4,139 characters

  /** Five minutes of talking, up to Stop. */
  async function talkOn(opts?: Parameters<typeof setup>[0]) {
    await setup(opts);
    await startRound();
    const rec = await speakUp(LONG);
    now += 5 * 60_000;
    await tapStop();
    return rec;
  }

  it("opens in the box with all its words, to be shortened and sent from there", async () => {
    await settle(await talkOn());
    expect(screen.getByRole("alert").textContent).toBe(TOO_LONG);
    expect(turns).toHaveLength(0);
    expect(box().value).toBe(LONG);
    expect(yourLine()).toBeUndefined(); // in the box now, not in the record
    await vi.waitFor(() => expect(document.activeElement).toBe(box()));
    expect(box().selectionStart).toBe(LONG.length);

    fireEvent.change(box(), { target: { value: "The heat stopped on November 3." } });
    expect(screen.queryByRole("alert")).toBeNull();
    await tap("Send answer");
    await screen.findByText(/When did you first tell the landlord/);
    expect(turns).toHaveLength(1);
    expect(turns[0]!.text).toBe("The heat stopped on November 3.");
    expect(turns[0]).not.toHaveProperty("spokenMs"); // not the words they spoke, so not the time either
    expect(yourWords()).toBe("The heat stopped on November 3.");
  });

  it("can be said again instead, from the start", async () => {
    await settle(await talkOn());
    await tap("Use the mic");
    expect(yourWords()).toBe(LONG);
    expect(screen.getByText("Tap the mic and answer out loud.")).toBeTruthy();
    const again = await speakUp("The heat stopped on November 3.");
    now += 3_000;
    await tapStop();
    await settle(again);
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0]).toMatchObject({ text: "The heat stopped on November 3.", spokenMs: 3_000 });
  });

  it("is counted whole when it was interrupted", async () => {
    await setup();
    await startRound();
    await speakUp("a".repeat(2_000));
    await tap("Pause the round");
    await tap("Keep practising");
    const rest = await speakUp("b".repeat(1_999)); // 4,000 with the space between
    await tapStop();
    await settle(rest);
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0]!.text).toHaveLength(4_000);
    await screen.findByText(/When did you first tell the landlord/);

    await speakUp("a".repeat(2_000));
    await tap("Pause the round");
    await tap("Keep practising");
    const more = await speakUp("b".repeat(2_000));
    await tapStop();
    await settle(more);
    expect(screen.getByRole("alert").textContent).toBe(TOO_LONG);
    expect(box().value).toHaveLength(4_001);
    expect(turns).toHaveLength(1);
  });

  it("is said once: the next answer's box starts clean", async () => {
    await settle(await talkOn());
    await tap("Use the mic");
    const again = await speakUp("The heat stopped on November 3.");
    await tapStop();
    await settle(again);
    await screen.findByText(/When did you first tell the landlord/);
    await tap("Type instead");
    fireEvent.change(box(), { target: { value: LONG } });
    expect(screen.queryByRole("alert")).toBeNull(); // not before they've tried to send it
  });

  it("waits for you when you've left the page meanwhile", async () => {
    const rec = await talkOn();
    page("hidden");
    await settle(rec);
    page("visible");
    expect(screen.getByRole("dialog", { name: "Your practice is paused" })).toBeTruthy();
    await tap("Keep practising");
    expect(screen.getByRole("alert").textContent).toBe(TOO_LONG);
    expect(box().value).toBe(LONG);
    await vi.waitFor(() => expect(document.activeElement).toBe(box()));
    expect(turns).toHaveLength(0);
  });
});

describe("words already heard", () => {
  /** Starts an answer that never gets to Stop. */
  async function speakSome() {
    await setup();
    await startRound();
    await userEvent.click(await screen.findByRole("button", { name: "Start answering" }));
    act(() => FakeRecognition.latest.hear("The heat stopped on November 3.", "I texted"));
  }

  it("go to the box when you type instead, after anything already there", async () => {
    await speakSome();
    await userEvent.click(screen.getByRole("button", { name: "Type instead" }));
    expect(box().value).toBe("The heat stopped on November 3. I texted");
    expect(yourLine()).toBeUndefined();

    await userEvent.click(screen.getByRole("button", { name: "Use the mic" }));
    await userEvent.click(screen.getByRole("button", { name: "Start answering" }));
    act(() => FakeRecognition.latest.hear("the property manager."));
    await userEvent.click(screen.getByRole("button", { name: "Type instead" }));
    expect(box().value).toBe("The heat stopped on November 3. I texted the property manager.");
  });

  it("go to the box when the mic can't be used any more", async () => {
    await speakSome();
    act(() => FakeRecognition.latest.fail("audio-capture"));
    expect(box().value).toBe("The heat stopped on November 3. I texted");
    expect(yourLine()).toBeUndefined();
  });

  it("are there to type on after, whenever the box opens", async () => {
    await speakSome();
    await userEvent.click(screen.getByRole("button", { name: "Type instead" }));
    await userEvent.keyboard(" the property manager.");
    expect(box().value).toBe("The heat stopped on November 3. I texted the property manager.");

    await userEvent.click(screen.getByRole("button", { name: "Pause the round" }));
    await userEvent.click(screen.getByRole("button", { name: "Keep practising" }));
    await userEvent.keyboard(" Twice.");
    expect(box().value).toBe("The heat stopped on November 3. I texted the property manager. Twice.");

    // Only as it opens: a cursor the person has put somewhere stays there
    box().setSelectionRange(8, 8);
    await userEvent.keyboard("er");
    expect(box().value).toBe("The heater stopped on November 3. I texted the property manager. Twice.");
    expect(box().selectionStart).toBe(10);
  });
});

describe("an answer that was interrupted", () => {
  const HALF = "The heat stopped on November 3. I texted";

  beforeEach(() => {
    const start = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => start + now); // the record's times go by the test's clock too
  });
  afterEach(() => {
    page("visible");
    vi.restoreAllMocks();
  });

  /** Half an answer, begun 12 seconds into the round, with the mic open for 4. */
  async function halfAnswer(opts?: Parameters<typeof setup>[0]) {
    await setup(opts);
    await startRound();
    await screen.findByRole("button", { name: "Start answering" });
    now = 12_000;
    const rec = await speakUp("The heat stopped on November 3.", "I texted");
    now += 4_000;
    return rec;
  }
  async function pauseAndGoOn() {
    await tap("Pause the round");
    await tap("Keep practising");
  }

  it.each<[string, string, (rec: FakeRecognition) => unknown]>([
    ["a pause", "Tap the mic to go on.", pauseAndGoOn],
    [
      "a call or a locked screen",
      "Tap the mic to go on.",
      async () => {
        page("hidden");
        page("visible");
        await tap("Keep practising");
      },
    ],
    ["a lost connection", "Speech needs a connection here. Check it, or type your answer.", (rec) => act(() => rec.fail("network"))],
  ])("goes on where you left off after %s, and Stop sends all of it", async (_, hint, interrupt) => {
    const first = await halfAnswer();
    const line = yourLine();
    await interrupt(first);
    expect(screen.getByText(hint)).toBeTruthy();
    expect(yourWords()).toBe(HALF); // still in the record
    expect(yourLine()).toBe(line);
    expect(yourTime()).toBe("0:12");
    expect(screen.queryByText("Listening")).toBeNull();
    expect(clock()).toBe("0:56left");

    now += 60_000; // the time away doesn't count
    const second = await speakUp();
    expect(screen.getByText("Listening. Tap again when you're done.")).toBeTruthy();
    expect(yourWords()).toBe(HALF); // the mic is open, and nothing has gone
    expect(clock()).toBe("0:56left");
    act(() => second.hear("the property manager."));
    expect(yourWords()).toBe(`${HALF} the property manager.`);
    now += 3_000;
    await tapStop();
    expect(clock()).toBe("0:53left");
    await settle(second);
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0]).toMatchObject({ text: `${HALF} the property manager.`, spokenMs: 7_000 });
    expect(yourLine()).toBe(line);
    expect(yourTime()).toBe("0:12");
    expect(document.querySelectorAll(".sb-turn--user")).toHaveLength(1);
    await vi.waitFor(() => expect(clock()).toBe("3:00left")); // your opening is next
  });

  it("can be interrupted more than once", async () => {
    await halfAnswer();
    await pauseAndGoOn();
    await speakUp("the property");
    now += 1_000;
    await pauseAndGoOn();
    const last = await speakUp("manager.");
    now += 1_000;
    await tapStop();
    await settle(last);
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0]).toMatchObject({ text: `${HALF} the property manager.`, spokenMs: 6_000 });
  });

  it("is all there to type on after, and goes with the time you spoke when you don't", async () => {
    await halfAnswer();
    await pauseAndGoOn();
    await tap("Type instead");
    expect(box().value).toBe(HALF);
    expect(yourLine()).toBeUndefined(); // in the box now
    await tap("Send answer");
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0]).toMatchObject({ text: HALF, spokenMs: 4_000 });
  });

  it("counts words you typed when you go on by voice, and leaves out a time that isn't known", async () => {
    await setup({ typed: true });
    await startRound();
    await userEvent.type(box(), "I'm Sam Rivera,");
    now = 20_000;
    await tap("Use the mic");
    expect(screen.getByText("Tap the mic to go on.")).toBeTruthy();
    expect(yourWords()).toBe("I'm Sam Rivera,"); // the box has gone, the words haven't
    expect(yourTime()).toBe("0:20");
    const rec = await speakUp("the tenant.");
    expect(yourWords()).toBe("I'm Sam Rivera, the tenant.");
    now += 2_000;
    await tapStop();
    expect(clock()).toBe("0:58left");
    await settle(rec);
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0]!.text).toBe("I'm Sam Rivera, the tenant.");
    expect(turns[0]).not.toHaveProperty("spokenMs");
    expect(yourTime()).toBe("0:20");
  });

  it("goes on only once the mic is back on, when a reply was playing", async () => {
    await setup({ typed: true, manualSpeech: true });
    await startRound();
    await screen.findByText("Speaking");
    await userEvent.type(box(), "I'm Sam Rivera,");
    await tap("Use the mic");
    expect(screen.getByText("The mic is off while they speak.")).toBeTruthy();
    await tap("Skip");
    expect(screen.getByText("Tap the mic to go on.")).toBeTruthy();
  });

  it("keeps the time you spoke when you type on after it, and starts over when you clear the box", async () => {
    await halfAnswer();
    await tap("Type instead");
    await userEvent.type(box(), " the property manager.");
    await tap("Use the mic");
    expect(yourWords()).toBe(`${HALF} the property manager.`);
    expect(clock()).toBe("0:56left");
    await tap("Type instead");
    await userEvent.clear(box());
    await tap("Use the mic");
    expect(screen.getByText("Tap the mic and answer out loud.")).toBeTruthy(); // nothing to go on from
    expect(yourLine()).toBeUndefined();
    expect(clock()).toBe("1:00left");
    const rec = await speakUp("No heat since November 3.");
    now += 2_000;
    await tapStop();
    await settle(rec);
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0]).toMatchObject({ text: "No heat since November 3.", spokenMs: 2_000 });
  });

  it("isn't sent when nothing new is heard: it says so, and your words stay to go on from", async () => {
    await halfAnswer();
    await pauseAndGoOn();
    const silent = await speakUp();
    now += 5_000;
    await tapStop();
    await settle(silent);
    expect(screen.getByText("We didn't catch that. Try again, or type your answer.")).toBeTruthy();
    expect(turns).toHaveLength(0);
    expect(yourWords()).toBe(HALF);
    expect(clock()).toBe("0:56left");
    const more = await speakUp("the property manager.");
    await tapStop();
    await settle(more);
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0]).toMatchObject({ text: `${HALF} the property manager.`, spokenMs: 4_000 });
  });

  it("is kept apart from a whole answer that didn't send: the mic starts that one again", async () => {
    let offline = true;
    await setup({
      turn: () => {
        if (offline) throw new TypeError("Failed to fetch");
      },
    });
    await startRound();
    const whole = await speakUp("I'm the tenant.");
    now += 2_000;
    await tapStop();
    await settle(whole);
    await screen.findByRole("alert");
    expect(screen.getByText("Tap the mic and answer out loud.")).toBeTruthy(); // not to go on

    const silent = await speakUp();
    expect(yourWords()).toBe(""); // from the start
    await tapStop();
    await settle(silent);
    expect(yourWords()).toBe("I'm the tenant."); // nothing new heard, so nothing is lost
    await speakUp("Sam Rivera,");
    expect(yourWords()).toBe("Sam Rivera,");
    now += 1_000;
    await pauseAndGoOn();
    offline = false;
    const rest = await speakUp("the tenant.");
    now += 1_000;
    await tapStop();
    await settle(rest);
    await vi.waitFor(() => expect(turns).toHaveLength(2));
    expect(turns[1]).toMatchObject({ text: "Sam Rivera, the tenant.", spokenMs: 2_000 });
    expect(turns[1]!.clientTurnId).not.toBe(turns[0]!.clientTurnId);
  });

  it.each<[string, (rec: FakeRecognition) => unknown]>([
    ["with the mic on", leaveAndEnd],
    [
      "from a pause",
      async () => {
        await tap("Pause the round");
        await userEvent.click(within(screen.getByRole("dialog", { name: "Your practice is paused" })).getByRole("button", { name: "End the round" }));
      },
    ],
    [
      "before the last words settle",
      async (rec) => {
        await tapStop();
        await leaveAndEnd();
        act(() => rec.hear("I texted him."));
        await settle(rec);
      },
    ],
  ])("ends with its round: ended %s, the next round starts with nothing of yours", async (_, end) => {
    await end(await halfAnswer());
    await userEvent.click(await screen.findByRole("button", { name: "Start a new round" }));
    await screen.findByRole("button", { name: "Start answering" });
    expect(yourLine()).toBeUndefined();
    expect(clock()).toBe("1:00left");
    await tap("Type instead");
    expect(box().value).toBe("");
    expect(turns).toHaveLength(0);
  });

  it.each([
    ["phone", false],
    ["laptop", true],
  ])("on a %s, comes back into view when you go on, wherever you had scrolled to", async (_, wide) => {
    const layout = layOut(wide);
    try {
      await halfAnswer();
      await pauseAndGoOn();
      layout.scroll(-300); // up, to reread the question
      await speakUp("the property manager.");
      expect(layout.hidden()).toBe(0);
    } finally {
      layout.undo();
    }
  });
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
