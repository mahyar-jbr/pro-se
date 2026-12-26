/** Tests for the typed practice round and its extras. */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, RouterProvider, Routes, createMemoryRouter } from "react-router";
import { api, configureApi, ensureGuest } from "../api/client";
import { CRISIS_TEXT, REFERRAL_TEXT, createMockFetch } from "../api/mock";
import { Rehearsal } from "./Rehearsal";

/** The crisis line, word for word, in one paragraph. */
const crisisLine = (_: string, el: Element | null) => el?.tagName === "P" && el.textContent === CRISIS_TEXT;

/** End the round, from the More sheet in the round's app bar. */
async function endRound() {
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  await userEvent.click(within(await screen.findByRole("dialog", { name: "More" })).getByRole("button", { name: /^End the round/ }));
}

let caseId: string;
let mock: ReturnType<typeof createMockFetch>;
let turnCalls: number;

async function approveTimeline() {
  const c = await api("GET /cases/:id", { params: { id: caseId } });
  await api("PUT /cases/:id/timeline", {
    params: { id: caseId },
    body: { events: c.timeline.map(({ id: _id, ...e }) => ({ ...e, approved: true })) },
  });
}

beforeEach(async () => {
  localStorage.clear();
  turnCalls = 0;
  mock = createMockFetch({ delayMs: 0 });
  configureApi({
    baseUrl: "/api",
    getAuthToken: async () => null,
    fetch: (input, init) => {
      if (String(input).endsWith("/turn")) turnCalls++;
      return mock(input, init);
    },
  });
  caseId = (await ensureGuest()).sampleCaseId;
});

/** `arrived` is what Before you start hands the round, such as the kind of hearing. */
function renderRehearsal(arrived?: Record<string, unknown>) {
  const path = `/cases/${caseId}/rehearse`;
  return render(
    <MemoryRouter initialEntries={[arrived ? { pathname: path, state: arrived } : path]}>
      <Routes>
        <Route path="cases/:id/rehearse" element={<Rehearsal />} />
        <Route path="cases/:id/timeline" element={<p>Case page</p>} />
        <Route path="cases/:id/rounds/:roundId" element={<p>Between rounds</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The app's real setup: a data router, so the round can catch a back move through history, and a move takes a moment. */
function renderWithDataRouter() {
  const router = createMemoryRouter(
    [
      {
        path: "*",
        element: (
          <Routes>
            <Route path="cases/:id/practice" element={<p>Rehearse tab</p>} />
            <Route path="cases/:id/rehearse" element={<Rehearsal />} />
            <Route path="cases/:id/rounds/:roundId" element={<p>Between rounds</p>} />
          </Routes>
        ),
      },
    ],
    { initialEntries: [`/cases/${caseId}/practice`, `/cases/${caseId}/rehearse`], initialIndex: 1 },
  );
  render(<RouterProvider router={router} />);
  return router;
}

const log = () => screen.getByRole("log", { name: "Hearing transcript" });
const cards = () => Array.from(log().querySelectorAll("article")).map((a) => a.getAttribute("aria-label"));

/** The round starts as its screen opens. */
async function startRound() {
  renderRehearsal();
  await screen.findByRole("log");
}

async function say(text: string) {
  const box = screen.getByRole("textbox");
  await userEvent.clear(box);
  await userEvent.type(box, text);
  await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
}

it("starts as it opens, with the adjudicator at roll call", async () => {
  await approveTimeline();
  renderRehearsal();
  expect(await screen.findByText(/Who is here for the tenant\?/)).toBeTruthy();
  expect(screen.getByRole("navigation", { name: "Parts of the hearing" }).textContent).toContain("Part 1 of 6: Roll call");
  expect(screen.getByText("the Board member who decides")).toBeTruthy();
  // Focus moves to the answer box in an effect after the first reply shows, so wait for it.
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Your answer to the adjudicator")));
});

it("asks for one round when the screen's effects run twice, as they do while we develop", async () => {
  await approveTimeline();
  let starts = 0;
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  configureApi({
    fetch: async (input, init) => {
      if (String(input).endsWith("/rounds")) {
        starts++;
        await held;
      }
      return mock(input, init);
    },
  });
  render(
    <MemoryRouter initialEntries={[`/cases/${caseId}/rehearse`]}>
      <Routes>
        <Route path="cases/:id/rehearse" element={<Rehearsal />} />
      </Routes>
    </MemoryRouter>,
    { reactStrictMode: true },
  );
  await vi.waitFor(() => expect(starts).toBe(1));
  expect(screen.getByText("Starting the round…")).toBeTruthy(); // the first run stopped without a word
  expect(screen.queryByRole("alert")).toBeNull();
  answer();
  expect(await screen.findByText(/Who is here for the tenant\?/)).toBeTruthy();
  expect(starts).toBe(1);
});

it("on a laptop, puts the hearing room and the parts at the top of the right page, and the case beside the record", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));
  try {
    await approveTimeline();
    renderRehearsal();
    const caseSide = await screen.findByRole("complementary", { name: "Your case" });
    const top = await vi.waitFor(() => document.querySelector<HTMLElement>(".round__top")!);
    expect(within(top).getByRole("img", { name: /^The hearing room/ })).toBeTruthy();
    expect(within(top).getByRole("navigation", { name: "Parts of the hearing" })).toBeTruthy();
    expect(document.querySelector(".sb-masthead .sb-room")).toBeNull(); // not on the cover as well
    expect(within(caseSide).getByRole("heading", { name: "Your timeline" })).toBeTruthy();
    expect(within(caseSide).getAllByRole("listitem").length).toBeGreaterThan(6); // six checked events and the exhibits
    expect(within(within(caseSide).getByRole("list", { name: "Your exhibits" })).getAllByRole("link", { name: /^View exhibit \d/ })).toHaveLength(6);
    // Both pages scroll on their own on a laptop, so the keys can reach them.
    expect(caseSide.tabIndex).toBe(0);
    expect(screen.getByRole("region", { name: /^Round \d+$/ }).tabIndex).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("opens your own files from a round too, each through the app's own address", async () => {
  configureApi({
    getAuthToken: async () => "user-token",
    // The API's links to a person's own files are signed, and they run out
    fetch: async (input, init) => {
      const response = await mock(input, init);
      return new Response((await response.text()).replace(/"blob:[^"]*"/g, '"https://files.example.test/a-file?signed=1"'), response);
    },
  });
  caseId = (await api("POST /cases", { body: { type: "LTB_T6", title: "No heat", consent: true } })).id;
  const { exhibitId, upload } = await api("POST /evidence/upload-url", {
    body: { caseId, fileName: "Letter.pdf", contentType: "application/pdf", sizeBytes: 8, sha256: "a-letter" },
  });
  await mock.upload(upload, new Blob(["%PDF-1.4"], { type: "application/pdf" }), "Letter.pdf", () => {});
  await api("POST /evidence/:exhibitId/read", { params: { exhibitId } });
  await api("PUT /cases/:id/timeline", {
    params: { id: caseId },
    body: { events: [{ date: "2026-11-03", what: "The letter came.", exhibitNumber: 1, source: "ai", approved: true }] },
  });
  await startRound();
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  await userEvent.click(await screen.findByRole("button", { name: /^Your exhibits \(1\)/ }));
  const view = within(await screen.findByRole("dialog", { name: "Your exhibits" })).getByRole("link", { name: "View exhibit 1 (opens in a new tab)" });
  expect(view.getAttribute("href")).toBe(`/cases/${caseId}/exhibits/1`);
});

it("sends the user back to the timeline when nothing is checked", async () => {
  renderRehearsal();
  expect((await screen.findByRole("alert")).textContent).toContain("Check your timeline first");
  await userEvent.click(screen.getByRole("link", { name: "Go to your timeline" }));
  expect(await screen.findByText("Case page")).toBeTruthy();
});

it("puts the keyboard back on Try again when the round still doesn't start", async () => {
  renderRehearsal(); // nothing is checked, so it can't
  const first = await screen.findByRole("button", { name: "Try again" });
  first.focus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => {
    const again = screen.getByRole("button", { name: "Try again" });
    expect(again).not.toBe(first);
    expect(document.activeElement).toBe(again);
  });
});

it("shows two replies in one turn and says who the user is talking to", async () => {
  await approveTimeline();
  await startRound();
  await say("I'm Sam Rivera, the tenant.");
  expect(await screen.findByLabelText("Your opening, to the adjudicator")).toBeTruthy();
  await say("There was no heat from November 3.");
  await screen.findByText("We sent someone as soon as we heard.");
  expect(cards()).toEqual(["Adjudicator", "You", "Adjudicator", "You", "Landlord's representative", "Adjudicator"]);
  expect(screen.getByRole("navigation", { name: "Parts of the hearing" }).textContent).toContain("Part 4 of 6: Landlord's side");
  expect(screen.getByLabelText("Your question for the landlord's representative")).toBeTruthy();
});

it("on a phone, keeps a new part's card clear of the lines since your answer, and of the answer box", async () => {
  // jsdom has no layout, so this stands in for it: the cover scrolled away with only its bar left in view, 56px tall; the card
  // 110px tall (60px with only its name), your answer at 20px and each line after it where `starts` says
  const starts = { first: 130, newest: 300, dock: 560 };
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = ".sb-partcard { top: 0px } .sb-appbar { position: fixed }";
  vi.stubGlobal("scrollBy", vi.fn());
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.size === "name" ? 60 : 110;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const fromEnd = this.parentElement?.matches(".sb-transcript") ? this.parentElement.children.length - Array.from(this.parentElement.children).indexOf(this) : 0;
    if (this.matches(".sb-appbar")) return { top: 0, bottom: 56 } as DOMRect;
    const top = this.matches(".round__dock") ? starts.dock : ([-300, starts.newest, starts.first][fromEnd] ?? 20);
    return { top, bottom: top + 40 } as DOMRect;
  });
  try {
    await approveTimeline();
    await startRound();
    await say("I'm here.");
    await screen.findByText(/When did you first tell the landlord/);
    await say("On November 3.");
    await screen.findByText("Do you have any questions for the landlord's representative?");
    const card = document.querySelector<HTMLElement>(".sb-partcard")!;
    expect(card.textContent).toContain("Landlord's side");
    await vi.waitFor(() => expect(card.dataset.size).toBe("whole")); // clear of both replies; your own answer may go under it
    expect(card.style.getPropertyValue("--view-top")).toBe("56px"); // from under the round's bar
    const move = (to: Partial<typeof starts>) => {
      Object.assign(starts, to);
      window.dispatchEvent(new Event("scroll"));
      return card.dataset.size;
    };
    expect(move({ first: 100 })).toBe("name"); // the first reply counts, not only the newest
    expect(move({ dock: 60 })).toBe("none"); // and so does the answer box
  } finally {
    style.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("answers advice with the referral card, word for word", async () => {
  await approveTimeline();
  await startRound();
  await say("Should I ask for a rent abatement?");
  const card = await screen.findByText(REFERRAL_TEXT);
  const notice = card.closest(".sb-notice") as HTMLElement;
  expect(within(notice).getByText("Free legal help")).toBeTruthy();
  const lso = within(notice).getByRole("link", { name: /^Law Society Referral Service/ });
  expect(lso.textContent).toBe("Law Society Referral Service (opens in a new tab)");
  expect(screen.getByRole("textbox")).toBeTruthy(); // the round goes on
  expect(document.querySelector(".round")?.getAttribute("data-mood")).toBe("serious"); // plain light until the next question
  await say("I'm the tenant.");
  await vi.waitFor(() => expect(document.querySelector(".round")?.getAttribute("data-mood")).toBe("writing"));
});

it("pauses the round on distress, with the crisis card focused", async () => {
  await approveTimeline();
  await startRound();
  await say("test distress");
  const text = await screen.findByText(crisisLine);
  await vi.waitFor(() => expect(document.activeElement).toBe(text.closest(".sb-notice")));
  expect(screen.getByRole("link", { name: "Call or text 9-8-8" }).getAttribute("href")).toBe("tel:988");
  expect(screen.getByRole("link", { name: "Call 9-1-1" }).getAttribute("href")).toBe("tel:911");
  expect(screen.getByRole("link", { name: "Text 9-8-8" }).getAttribute("href")).toBe("sms:988");
  expect(screen.getByRole("heading", { name: "Your practice is paused" })).toBeTruthy();
  const card = text.closest(".sb-notice") as HTMLElement;
  expect(card.textContent).toContain("The round is paused. Take the time you need.");
  // The ways to reach someone: the 9-8-8 ones first, then 9-1-1, then Keep practising
  expect(within(card).getAllByRole("link").map((l) => l.textContent)).toEqual(["Call or text 9-8-8", "Text 9-8-8", "Call 9-1-1"]);
  // With large text a button's words take two lines, and no number is split between them
  expect(within(card).getAllByRole("link").map((l) => l.querySelector(".sb-keep")?.textContent)).toEqual(["9-8-8", "9-8-8", "9-1-1"]);
  // The record rests under paper, out of the way, and the card stands alone outside it
  const record = document.querySelector(".round__record")!;
  expect(record.hasAttribute("inert")).toBe(true);
  expect(record.getAttribute("aria-hidden")).toBe("true");
  expect(record.contains(card)).toBe(false);
  expect(screen.queryByRole("textbox")).toBeNull(); // the crisis card takes the dock's place
  expect(screen.queryByRole("navigation", { name: "Parts of the hearing" })).toBeNull();
  expect(within(document.querySelector(".sb-appbar") as HTMLElement).getByText("Paused")).toBeTruthy(); // the cover says so
  // Pause shows pressed and can't resume by accident: only Keep practising does. End the round and More stay usable
  const pauseButton = screen.getByRole("button", { name: "Pause the round" });
  expect(pauseButton.getAttribute("aria-pressed")).toBe("true");
  expect((pauseButton as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "More" }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByRole("button", { name: "End the round" })).toBeTruthy(); // the way out stays open
  expect(screen.getByRole("img", { name: "The hearing room in morning light. The round is paused." })).toBeTruthy();
  expect(document.querySelector(".round")?.getAttribute("data-mood")).toBe("care"); // the room steps back almost to dark
  await userEvent.click(screen.getByRole("button", { name: "Keep practising" }));
  await vi.waitFor(() => expect(screen.getByRole("textbox")).toBe(document.activeElement));
  // Everything comes back as it was, the help still in the record
  expect(document.querySelector(".round__record")?.hasAttribute("inert")).toBe(false);
  expect(within(log()).getByText(crisisLine)).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Your practice is paused" })).toBeNull();
});

it("puts Call 9-1-1 first when the danger is right now, and keeps the two 9-8-8 buttons together", async () => {
  await approveTimeline();
  await startRound();
  await say("test danger");
  const card = (await screen.findByText(crisisLine)).closest(".sb-notice") as HTMLElement;
  expect(within(card).getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
    ["Call 9-1-1", "tel:911"],
    ["Call or text 9-8-8", "tel:988"],
    ["Text 9-8-8", "sms:988"],
  ]);
  // Once you go on, the card in the record has the same order
  await userEvent.click(within(card).getByRole("button", { name: "Keep practising" }));
  expect(within(log()).getAllByRole("link").map((l) => l.textContent)).toEqual(["Call 9-1-1", "Call or text 9-8-8", "Text 9-8-8"]);
});

/** What the API sends on the last turn a round allows, when it brings the crisis card: no question after it. */
function cardOnLastTurn() {
  configureApi({
    baseUrl: "/api",
    getAuthToken: async () => null,
    fetch: async (input, init) => {
      const res = await mock(input, init);
      const step = await res.json();
      return Response.json(step.referral?.kind === "crisis" ? { ...step, roundDone: true, next: null } : step, { status: res.status });
    },
  });
}

it("goes on to the score when the crisis card comes on the round's last turn", async () => {
  await approveTimeline();
  cardOnLastTurn();
  renderWithDataRouter();
  await screen.findByRole("log");
  await say("I'm the tenant.");
  await say("test distress");
  const card = (await screen.findByText(crisisLine)).closest(".sb-notice") as HTMLElement;
  await act(() => new Promise((done) => setTimeout(done, 50)));
  expect(card.isConnected).toBe(true); // it stays up until they choose
  expect(within(card).getByRole("link", { name: "Call or text 9-8-8" })).toBeTruthy();
  await userEvent.click(within(card).getByRole("button", { name: "Keep practising" }));
  expect(await screen.findByText("Between rounds")).toBeTruthy();
});

it.each<[how: string, lastTurn: boolean, heading: string]>([
  ["and you end the round after it", false, "You ended the round"],
  ["on the round's last turn", true, "The round is over"],
])("has nothing to score when your only words brought the crisis card, %s", async (_, lastTurn, heading) => {
  await approveTimeline();
  if (lastTurn) cardOnLastTurn();
  await startRound();
  await say("test distress");
  await userEvent.click(await screen.findByRole("button", { name: "Keep practising" }));
  if (!lastTurn) await endRound();
  const end = (await screen.findByRole("heading", { name: heading })).parentElement!;
  expect(within(end).getByText("You ended the round before answering, so there's nothing to score yet.")).toBeTruthy();
  await vi.waitFor(() => expect(document.activeElement).toBe(end));
  expect(within(log()).getByText(crisisLine)).toBeTruthy(); // the ways to get help stay in the record
  expect(screen.queryByText("Between rounds")).toBeNull();
});

it.each<[what: string, said: string[]]>([
  ["an answer besides the words that brought the crisis card", ["test distress", "I'm the tenant."]],
  ["only a question that brought the free legal help card", ["Should I bring my lease?"]],
])("scores a round with %s", async (_, said) => {
  await approveTimeline();
  await startRound();
  for (const text of said) {
    await say(text);
    if (text === "test distress") await userEvent.click(await screen.findByRole("button", { name: "Keep practising" }));
  }
  await endRound();
  expect(await screen.findByText("Between rounds")).toBeTruthy();
});

it("marks the person's own dates and exhibits, never the other side's", async () => {
  await approveTimeline();
  await startRound();
  await say("I'm the tenant.");
  await say("The heat stopped on November 3, 2026. That's Exhibit 1, not Exhibit 12."); // the sample case has six
  const mine = (await screen.findByText(/The heat stopped on/, { selector: ".sb-turn__text" })) as HTMLElement;
  expect(Array.from(mine.querySelectorAll(".date-mark")).map((m) => m.textContent)).toEqual(["November 3, 2026"]);
  expect(Array.from(mine.querySelectorAll(".exhibit-tab")).map((m) => m.textContent)).toEqual(["Exhibit 1"]);
  for (const turn of log().querySelectorAll('article:not([aria-label="You"])')) expect(turn.querySelector(".date-mark, .exhibit-tab")).toBeNull();
  expect(log().querySelector("article time")?.textContent).toMatch(/^\d+:\d\d$/); // the record's timecode margin
});

it("ends the round from a button in its bar, which says so in words and asks first", async () => {
  await approveTimeline();
  await startRound();
  await say("I'm the tenant.");
  const end = screen.getByRole("button", { name: "End the round" });
  expect(end.textContent).toBe("End the round"); // on the button itself, not only for a screen reader
  expect(end.closest(".sb-appbar")).toBeTruthy();
  await userEvent.click(end);
  const dialog = await screen.findByRole("dialog", { name: "Leave this round?" });
  await userEvent.click(within(dialog).getByRole("button", { name: "Keep practising" }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("textbox")).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "End the round" }));
  await userEvent.click(within(await screen.findByRole("dialog", { name: "Leave this round?" })).getByRole("button", { name: "End the round" }));
  expect(await screen.findByText("Between rounds")).toBeTruthy();
});

it("pauses when the page goes to the background, and keeps the draft", async () => {
  await approveTimeline();
  await startRound();
  await userEvent.type(screen.getByRole("textbox"), "Half an answer");
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
  expect(await screen.findByText("The round is paused. Take the time you need.")).toBeTruthy();
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  await userEvent.click(screen.getByRole("button", { name: "Keep practising" }));
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Half an answer");
});

it("shows the rate limit message without a retry", async () => {
  await approveTimeline();
  await startRound();
  await say("test 429");
  expect((await screen.findByRole("alert")).textContent).toContain("You've practised a lot today. Come back tomorrow.");
  expect(screen.getByRole("button", { name: "Send answer" })).toBeTruthy();
});

it("keeps the answer after a network error and retries with the same turn id", async () => {
  await approveTimeline();
  const ids: string[] = [];
  let offline = true;
  configureApi({
    fetch: async (input, init) => {
      if (String(input).endsWith("/turn")) {
        ids.push(JSON.parse(String(init?.body)).clientTurnId);
        if (offline) throw new TypeError("Failed to fetch");
      }
      return mock(input, init);
    },
  });
  await startRound();
  await say("I'm the tenant.");
  expect((await screen.findByRole("alert")).textContent).toContain("Check your connection");
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("I'm the tenant.");
  offline = false;
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText("I'm the tenant.", { selector: ".sb-turn__text" });
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("blocks a stale round and starts a fresh one without resending the rejected answer", async () => {
  await approveTimeline();
  configureApi({
    fetch: (input, init) => {
      if (String(input).endsWith("/turn")) {
        turnCalls++;
        return Promise.resolve(Response.json({ error: {
          code: "invalid_input", message: "The round changed. Start a new round to keep practising.",
        } }, { status: 409 }));
      }
      return mock(input, init);
    },
  });
  await startRound();
  await say("This was for the earlier question.");
  const conflict = await screen.findByRole("alert", { name: "Your answer wasn't sent" });
  await vi.waitFor(() => expect(document.activeElement).toBe(conflict));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(turnCalls).toBe(1);

  await userEvent.click(within(conflict).getByRole("button", { name: "Start a new round" }));
  expect((await screen.findByRole("textbox") as HTMLTextAreaElement).value).toBe("");
  expect(turnCalls).toBe(1);
});

it("sends only one turn when the answer form is submitted twice in the same tick", async () => {
  await approveTimeline();
  await startRound();
  const box = screen.getByRole("textbox");
  await userEvent.type(box, "The heat stopped in November.");
  const form = box.closest("form")!;
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  await screen.findByText("The heat stopped in November.", { selector: ".sb-turn__text" });
  expect(turnCalls).toBe(1);
});

it("labels an answer for the landlord's representative when they asked", async () => {
  await approveTimeline();
  // The rep asks in Questions, as the T6 bank can: the step that wants an answer comes from them
  configureApi({
    fetch: async (input, init) => {
      const res = await mock(input, init);
      if (!String(input).endsWith("/turn")) return res;
      const step = await res.json();
      if (step.next?.turn === "answer") {
        step.replies = [{ ...step.replies[0], speaker: "other_side", text: "Did you ever let our technician in?" }];
        step.phase = "questions";
      }
      return new Response(JSON.stringify(step), { status: res.status, headers: { "Content-Type": "application/json" } });
    },
  });
  await startRound();
  for (const answer of ["I'm the tenant.", "No heat since November 3.", "When did you send someone?"]) await say(answer);
  expect(await screen.findByText("Did you ever let our technician in?")).toBeTruthy();
  expect(screen.getByLabelText("Your answer to the landlord's representative")).toBeTruthy();
});

it.each<[how: string, end: () => Promise<unknown>]>([
  [
    "when you skip its last words",
    async () => {
      await say("That's all.");
      await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
    },
  ],
  ["when you end it early", endRound],
])("goes straight to the score %s, and never says there's nothing to score", async (_, end) => {
  await approveTimeline();
  renderWithDataRouter();
  await screen.findByRole("log");
  for (const answer of ["I'm the tenant.", "No heat.", "When did you send someone?", "On November 10."]) await say(answer);
  // Everything added to the page on the way, even for one frame
  const added: string[] = [];
  const watch = new MutationObserver((changes) => changes.forEach((c) => c.addedNodes.forEach((node) => added.push(node.textContent ?? ""))));
  watch.observe(document.body, { childList: true, subtree: true });
  await end();
  await screen.findByText("Between rounds");
  watch.disconnect();
  expect(added).toContain("Between rounds");
  expect(added.filter((text) => /nothing to score|round is over|You ended the round/.test(text))).toEqual([]);
});

it("End round stops on screen only", async () => {
  await approveTimeline();
  await startRound();
  await endRound();
  expect(screen.getByRole("heading", { name: "You ended the round" })).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(turnCalls).toBe(0);
});

it("asks for text before sending", async () => {
  await approveTimeline();
  await startRound();
  await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
  expect(screen.getByRole("alert").textContent).toBe("Type your answer first.");
  expect(turnCalls).toBe(0);
  await userEvent.type(screen.getByRole("textbox"), "I");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("doesn't ask for text again when the next round begins", async () => {
  await approveTimeline();
  await startRound();
  await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
  await endRound();
  await userEvent.click(screen.getByRole("button", { name: "Start a new round" }));
  await screen.findByRole("textbox");
  expect(screen.queryByText("Type your answer first.")).toBeNull();
});

describe("an answer that's too long to send", () => {
  const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
  const write = (value: string) => fireEvent.change(box(), { target: { value } });
  const TOO_LONG = "That answer is too long to send. Shorten it, then send it again.";

  beforeEach(async () => {
    await approveTimeline();
    await startRound();
  });

  it("stays in the box, which says so until it's short enough, and then it sends", async () => {
    write("a".repeat(4_010));
    box().focus();
    box().setSelectionRange(5, 5);
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("alert").textContent).toBe(TOO_LONG);
    expect(box().getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(box().getAttribute("aria-describedby")!.split(" ")[0]!)?.textContent).toBe(TOO_LONG);
    expect(turnCalls).toBe(0);
    expect(box().value).toHaveLength(4_010);
    expect(document.activeElement).toBe(box());
    expect(box().selectionStart).toBe(5); // where they were typing

    write("a".repeat(4_001));
    expect(screen.getByRole("alert").textContent).toBe(TOO_LONG); // shorter, not short enough
    write("a".repeat(4_000));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(box().getAttribute("aria-invalid")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await screen.findByText(/When did you first tell the landlord/);
    expect(turnCalls).toBe(1);
  });

  it("doesn't count the spaces around it", async () => {
    write(`  ${"a".repeat(4_000)}\n\n`);
    await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await screen.findByText(/When did you first tell the landlord/);
  });

  it("takes the place of an earlier problem: one thing to fix at a time", async () => {
    write("test offline");
    await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Your answer wasn't sent");
    write(`test offline ${"a".repeat(4_000)}`);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("alert").textContent).toBe(TOO_LONG); // the only one
    expect(document.activeElement).toBe(box());
    expect(turnCalls).toBe(1);
  });

  it("doesn't follow you into the next round", async () => {
    write("a".repeat(4_001));
    await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await endRound();
    await userEvent.click(screen.getByRole("button", { name: "Start a new round" }));
    await screen.findByRole("textbox");
    expect(box().value).toBe("");
    write("a".repeat(4_001)); // nothing is wrong with this one until it's sent
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

it("works with the keyboard alone", async () => {
  await approveTimeline();
  renderRehearsal();
  const user = userEvent.setup();
  await screen.findByRole("log");
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox"))); // focus lands in the answer box
  await user.keyboard("I'm Sam Rivera, the tenant.");
  await user.keyboard("{Control>}{Enter}{/Control}"); // Ctrl+Enter sends
  await screen.findByText("I'm Sam Rivera, the tenant.", { selector: ".sb-turn__text" });
  expect(document.activeElement).toBe(screen.getByRole("textbox"));
  await user.keyboard("No heat since November 3.");
  await user.tab(); // to Send
  expect(document.activeElement?.textContent).toBe("Send answer");
  await user.keyboard("{Enter}");
  await screen.findByText("We sent someone as soon as we heard.");
});

describe("extras", () => {
  it("shows a word budget instead of a clock", async () => {
    await approveTimeline();
    await startRound();
    expect(screen.getByText("0 of about 150 words")).toBeTruthy();
    await userEvent.type(screen.getByRole("textbox"), "I'm the tenant here.");
    expect(screen.getByText("4 of about 150 words")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
    expect(await screen.findByText("0 of about 450 words")).toBeTruthy(); // the opening gets three minutes
    expect(screen.getByRole("textbox").getAttribute("aria-describedby")).toBe("answer-count");
  });

  it("says plainly when an answer runs long", async () => {
    await approveTimeline();
    await startRound();
    const box = screen.getByRole("textbox");
    await userEvent.click(box);
    await userEvent.paste(Array.from({ length: 151 }, () => "word").join(" "));
    const line = screen.getByText("151 words. About 150 fit in one minute.");
    expect(line.className).toContain("rehearsal__over");
  });

  it("opens the exhibits in a sheet from More, keeps focus inside, and closes with Close or Escape", async () => {
    await approveTimeline();
    await startRound();
    const more = screen.getByRole("button", { name: "More" });
    await userEvent.click(more);
    await userEvent.click(await screen.findByRole("button", { name: /^Your exhibits \(6\)/ }));
    const sheet = await screen.findByRole("dialog", { name: "Your exhibits" });
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(sheet.contains(document.activeElement)).toBe(true);
    expect(within(sheet).getAllByRole("listitem")).toHaveLength(6);
    expect(within(sheet).getByRole("link", { name: "View exhibit 3 (opens in a new tab)" })).toBeTruthy();
    for (let i = 0; i < 8; i++) await userEvent.tab();
    expect(sheet.contains(document.activeElement)).toBe(true);

    await userEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "Your exhibits" })).toBeNull());

    await userEvent.click(more);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "More" })).toBeNull());
    expect(document.activeElement).toBe(more);
  });

  it("pauses and resumes without losing the answer", async () => {
    await approveTimeline();
    await startRound();
    await userEvent.type(screen.getByRole("textbox"), "Half an answer");
    expect(document.querySelector(".round")?.getAttribute("data-mood")).toBe("writing"); // typing: the light rests on your seat
    const pauseButton = screen.getByRole("button", { name: "Pause the round" });
    expect(pauseButton.getAttribute("aria-pressed")).toBe("false");
    await userEvent.click(pauseButton);
    const sheet = await screen.findByRole("dialog", { name: "Your practice is paused" });
    // The bar's Pause shows pressed, in its place, until the round goes on
    expect(pauseButton.getAttribute("aria-pressed")).toBe("true");
    expect((pauseButton as HTMLButtonElement).disabled).toBe(true);
    expect(within(sheet).getByText("The round is paused. Take the time you need.")).toBeTruthy();
    expect(within(sheet).getAllByRole("button").map((b) => b.textContent || b.getAttribute("aria-label"))).toEqual(["Close", "Keep practising", "End the round"]);
    expect(document.querySelector(".round")?.getAttribute("data-mood")).toBe("hushed"); // the lights go down
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Keep practising" }));
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Half an answer");
    expect(pauseButton.getAttribute("aria-pressed")).toBe("false");
    expect((pauseButton as HTMLButtonElement).disabled).toBe(false);
    expect(turnCalls).toBe(0);
  });

  it("starts the next round running when the last one was ended from the pause", async () => {
    await approveTimeline();
    await startRound();
    await userEvent.click(screen.getByRole("button", { name: "Pause the round" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Your practice is paused" })).getByRole("button", { name: "End the round" }));
    await userEvent.click(await screen.findByRole("button", { name: "Start a new round" }));
    expect(await screen.findByRole("textbox")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pause the round" }).getAttribute("aria-pressed")).toBe("false");
  });
});

describe("the browser's back during a round", () => {
  it("asks first, and stays in the round until the person chooses", async () => {
    await approveTimeline();
    const router = renderWithDataRouter();
    await screen.findByRole("log");
    await say("I'm the tenant.");

    await act(() => router.navigate(-1));
    const dialog = await screen.findByRole("dialog", { name: "Leave this round?" });
    expect(router.state.location.pathname).toBe(`/cases/${caseId}/rehearse`);
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep practising" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("textbox")).toBeTruthy();

    await act(() => router.navigate(-1));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Leave this round?" })).getByRole("button", { name: "End the round" }));
    expect(await screen.findByText("Between rounds")).toBeTruthy();
  });

  it("lets back work as usual when no round is running", async () => {
    const router = renderWithDataRouter(); // nothing checked, so the round can't start
    await screen.findByRole("alert");
    await act(() => router.navigate(-1));
    expect(await screen.findByText("Rehearse tab")).toBeTruthy();
  });
});

describe("the round begins", () => {
  function motion(reduce: boolean) {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("reduced-motion") ? reduce : false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }));
  }
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("waits in low light with the desks empty, brings the light up, seats everyone, then the first line", async () => {
    motion(false);
    await approveTimeline();
    vi.useFakeTimers();
    renderRehearsal({ caseType: "LTB_T6" }); // from Before you start, which knows the kind of hearing
    // Small steps, so the start's promises and timers interleave as they would in a browser
    const advance = async (ms: number) => {
      for (let t = 0; t < ms; t += 50) await vi.advanceTimersByTimeAsync(Math.min(50, ms - t));
    };
    const room = () => document.querySelector(".sb-room")!;
    expect(room().getAttribute("data-begin")).toBe("dim");
    expect(screen.getByRole("img", { name: "The hearing room in morning light. The seats are still empty." })).toBeTruthy();
    expect(screen.getByText("Starting the round…")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Parts of the hearing" })).toBeTruthy(); // roll call, ready
    await advance(450);
    expect(room().getAttribute("data-begin")).toBe("dim"); // at least half a second, however quick the start
    await advance(150); // 0.6 s
    expect(room().getAttribute("data-begin")).toBe("lit");
    await advance(1000); // 1.6 s
    expect(room().getAttribute("data-begin")).toBe("settle");
    expect(screen.queryByText(/Who is here for the tenant\?/)).toBeNull(); // the first line waits for everyone
    await advance(800); // 2.4 s
    expect(room().hasAttribute("data-begin")).toBe(false);
    expect(screen.getByText(/Who is here for the tenant\?/)).toBeTruthy();
    expect(document.querySelector(".sb-partcard")).toBeNull(); // roll call brings no card: this was its moment
  });

  it("with reduced motion, goes straight from the empty room to the first line", async () => {
    motion(true);
    await approveTimeline();
    renderRehearsal();
    expect(await screen.findByText(/Who is here for the tenant\?/)).toBeTruthy();
    expect(document.querySelector(".sb-room")!.hasAttribute("data-begin")).toBe(false);
  });
});

it("shows the bar whole from the first frame: the round, the case's name, and Pause and More waiting", async () => {
  await approveTimeline();
  render(
    <MemoryRouter initialEntries={[{ pathname: `/cases/${caseId}/rehearse`, state: { mode: "typed", title: "No heat in winter", round: 3 } }]}>
      <Routes>
        <Route path="cases/:id/rehearse" element={<Rehearsal />} />
      </Routes>
    </MemoryRouter>,
  );
  // Before the case has loaded here, the bar already says which round of which case
  const bar = document.querySelector(".sb-appbar") as HTMLElement;
  expect(within(bar).getByText("Round 3")).toBeTruthy();
  expect(within(bar).getByText("No heat in winter")).toBeTruthy();
  // Pause and More are in their places from the start, and wait until the round is live
  expect((screen.getByRole("button", { name: "Pause the round" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "More" }) as HTMLButtonElement).disabled).toBe(true);
  await screen.findByText(/Who is here for the tenant\?/);
  expect((screen.getByRole("button", { name: "Pause the round" }) as HTMLButtonElement).disabled).toBe(false);
  expect((screen.getByRole("button", { name: "More" }) as HTMLButtonElement).disabled).toBe(false);
});

it("keeps the screen on from the start, and asks again once the round is live, since a look at another page ends it", async () => {
  const locks: { on: boolean }[] = [];
  const request = async () => {
    const lock = { on: true };
    locks.push(lock);
    return { release: async () => void (lock.on = false) };
  };
  Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
  try {
    await approveTimeline();
    const page = renderRehearsal();
    await vi.waitFor(() => expect(locks).toEqual([{ on: true }]));
    expect(screen.getByText("Starting the round…")).toBeTruthy();
    await screen.findByRole("log");
    await vi.waitFor(() => expect(locks).toEqual([{ on: false }, { on: true }]));
    await userEvent.click(screen.getByRole("button", { name: "Pause the round" }));
    expect(locks.some((lock) => lock.on)).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Keep practising" }));
    await vi.waitFor(() => expect(locks.at(-1)).toEqual({ on: true }));
    page.unmount();
    expect(locks.some((lock) => lock.on)).toBe(false);
  } finally {
    Reflect.deleteProperty(navigator, "wakeLock");
  }
});

describe("a Small Claims round", () => {
  beforeEach(async () => {
    configureApi({ baseUrl: "/api", getAuthToken: async () => "user-token", fetch: mock });
    const created = await api("POST /cases", {
      body: {
        type: "SMALL_CLAIMS",
        title: "Unpaid invoice",
        details: { plaintiffName: "Sam Rivera Design", defendantName: "Example Renovations Inc.", fileNumber: "SC-26-00001234-0000" },
        consent: true,
      },
    });
    caseId = created.id;
    await api("PUT /cases/:id/timeline", {
      params: { id: caseId },
      body: { events: [{ date: "2026-10-01", what: "Invoice sent for the finished kitchen.", source: "user", approved: true }] },
    });
  });

  it("calls the case, names the deputy judge and the defendant, and follows the trial's order", async () => {
    renderRehearsal();
    expect(
      await screen.findByText(/This is claim SC-26-00001234-0000, Sam Rivera Design against Example Renovations Inc\. Who is here for the plaintiff\?/),
    ).toBeTruthy();
    const parts = () => screen.getByRole("navigation", { name: "Parts of the trial" }).textContent;
    await vi.waitFor(() => expect(parts()).toContain("Part 1 of 6: Calling the case. Next: How the trial will run."));
    expect(parts()).toContain("Parts of the trial"); // the list's own title, on a laptop
    expect(screen.getByText("the judge who decides")).toBeTruthy();
    expect(cards()).toEqual(["Deputy judge"]);
    expect(screen.getByLabelText("Your answer to the deputy judge")).toBeTruthy();

    await say("Sam Rivera Design, the plaintiff.");
    expect(await screen.findByLabelText("Your opening, to the deputy judge")).toBeTruthy();
    await say("I finished the kitchen and wasn't paid the last part of the invoice.");
    expect(await screen.findByText(/When did you first send me the invoice\?/)).toBeTruthy();
    expect(cards()).toContain("The defendant");
    // Cross-examination: the answer goes to the defendant, who asked
    expect(screen.getByLabelText("Your answer to the defendant")).toBeTruthy();
    // The defendant's questions come before their side
    await vi.waitFor(() => expect(parts()).toContain("Part 4 of 6: The defendant's questions. Next: The defendant's side."));
    await say("On October 1. That's Exhibit 1.");
    expect(await screen.findByLabelText("Your question for the defendant")).toBeTruthy();
    await vi.waitFor(() => expect(parts()).toContain("Part 5 of 6: The defendant's side. Next: Closing."));
  });
});
