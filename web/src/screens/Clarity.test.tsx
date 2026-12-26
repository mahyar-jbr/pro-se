/** Tests for scoring a round, the Clarity card and the tester survey. */
import { readFileSync } from "node:fs";
import { URL as NodeURL, fileURLToPath } from "node:url";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router";
import { SCORE_CAPTION } from "../../../api/contract";
import { api, configureApi, ensureGuest } from "../api/client";
import { createMockFetch, mockScore } from "../api/mock";
import { ClarityCard, ClarityChecks, ClarityNotes } from "../components/ClarityCard";
import { Rehearsal } from "./Rehearsal";
import { ScoreScreen } from "./ScoreScreen";

/** End the round, from the More sheet in the round's app bar. */
async function endRound() {
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  await userEvent.click(within(await screen.findByRole("dialog", { name: "More" })).getByRole("button", { name: /^End the round/ }));
}

let mock: ReturnType<typeof createMockFetch>;
let caseId: string;
let failScore: boolean;
/** While set, the score waits for this before it arrives. */
let holdScore: Promise<void> | null;

beforeEach(async () => {
  localStorage.clear();
  failScore = false;
  holdScore = null;
  mock = createMockFetch({ delayMs: 0 });
  configureApi({
    baseUrl: "/api",
    getAuthToken: async () => null,
    fetch: async (input, init) => {
      if (failScore && String(input).endsWith("/score")) throw new TypeError("Failed to fetch");
      if (holdScore && String(input).endsWith("/score")) await holdScore;
      return mock(input, init);
    },
  });
  caseId = (await ensureGuest()).sampleCaseId;
  const c = await api("GET /cases/:id", { params: { id: caseId } });
  await api("PUT /cases/:id/timeline", {
    params: { id: caseId },
    body: { events: c.timeline.map(({ id: _id, ...e }) => ({ ...e, approved: true })) },
  });
});

/** Another page, to come back from. */
function Pack() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Back to the score</button>;
}

function renderAt(path: string, reactStrictMode = false) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="cases/:id/rehearse" element={<Rehearsal />} />
        <Route path="cases/:id/rounds/:roundId" element={<ScoreScreen />} />
        <Route path="cases/:id" element={<p>Case page</p>} />
        <Route path="cases/:id/pack" element={<Pack />} />
      </Routes>
    </MemoryRouter>, { reactStrictMode },
  );
}

async function say(text: string) {
  const box = screen.getByRole("textbox");
  await userEvent.clear(box);
  await userEvent.type(box, text);
  await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
}

async function playRound(answers: string[]) {
  await screen.findByRole("log"); // the round starts as its screen opens
  for (const answer of answers) await say(answer);
}

const FIVE = [
  "I'm Sam Rivera, the tenant.",
  "The heat stopped on November 3. I texted the manager that day, Exhibit 1.",
  "When did you send the technician?",
  "I have a photo of the thermostat.",
  "That's all.",
];

it("shares one scoring request when the screen effect starts twice", async () => {
  const round = await api("POST /rounds", { body: { caseId, mode: "typed" } });
  let requests = 0;
  configureApi({ fetch: async (input, init) => {
    if (String(input).endsWith("/score")) requests++;
    return mock(input, init);
  } });
  renderAt(`/cases/${caseId}/rounds/${round.roundId}`, true);
  await screen.findByRole("region", { name: "Clarity" });
  expect(requests).toBe(1);
  const { rounds } = await api("GET /cases/:id", { params: { id: caseId } });
  expect(rounds[0]).toMatchObject({ id: round.roundId, checks: mockScore([], "x", true).checks });
});

it("scores the round when it ends, with the caption word for word", async () => {
  renderAt(`/cases/${caseId}/rehearse`);
  await playRound(FIVE);
  await userEvent.click(await screen.findByRole("button", { name: "Skip" })); // the round's last words
  const card = await screen.findByRole("region", { name: "Clarity" });
  const expected = mockScore(FIVE, "x");
  expect(card.querySelector(".sb-clarity__num")?.textContent).toBe(String(expected.clarity));
  expect(within(card).getByText(SCORE_CAPTION)).toBeTruthy();
  // The four checks sit beside the card (the right page on a laptop), labelled by its title
  const checks = within(screen.getByRole("list", { name: "Clarity" }))
    .getAllByRole("listitem")
    .map((row) => row.textContent);
  expect(checks.map((t) => t?.split(/(?=Said|Named|Answered|Kept)/)[0])).toEqual(["Dates", "Exhibits", "Answers", "Time"]);
  expect(checks[1]).toContain(`${expected.checks.exhibits} of 25`);
  const notes = screen.getByRole("region", { name: "For round 2" });
  expect(within(notes).getByText("This mentions evidence without its exhibit number.")).toBeTruthy();
});

it("never says anything about winning, odds or being ready", async () => {
  const score = mockScore(FIVE, "x");
  const { container } = render(
    <>
      <ClarityCard score={score} firstRound={40} previous={40} round={2} />
      <ClarityChecks score={score} />
      <ClarityNotes score={score} round={2} />
    </>,
  );
  const text = (container.textContent ?? "").replace(SCORE_CAPTION, "");
  expect(text).not.toMatch(/\b(win|won|lose|chance|odds|likely|ready|strong|weak|verdict|outcome)\b/i);
});

it("marks a note's quote as the record does: only the case's own exhibits", () => {
  const score = { ...mockScore(FIVE, "x"), highlights: [{ quote: "My photo is exhibit two, not exhibit nine.", note: "You were asked when. Start with the date." }] };
  const { container } = render(<ClarityNotes score={score} round={1} exhibits={[1, 2, 3]} />);
  expect(Array.from(container.querySelectorAll(".exhibit-tab")).map((m) => m.textContent)).toEqual(["exhibit two"]);
});

it("draws a ruler with this round's pointer and a hollow one where the last round landed", () => {
  const score = { ...mockScore(FIVE, "x"), clarity: 76 };
  const { rerender } = render(<ClarityCard score={score} round={2} previous={62} stage="a" />);
  const ruler = screen.getByRole("img", { name: "76 out of 100, up 14 from round 1" });
  expect(ruler.style.getPropertyValue("--sb-v")).toBe("76");
  // While the reveal plays the ink travels from the last round's place: there, halfway, all the way
  expect(ruler.style.getPropertyValue("--sb-show")).toBe("62");
  rerender(<ClarityCard score={score} round={2} previous={62} stage="b" />);
  expect(ruler.style.getPropertyValue("--sb-show")).toBe("69");
  rerender(<ClarityCard score={score} round={2} previous={62} stage="c" />);
  expect(ruler.style.getPropertyValue("--sb-show")).toBe("76");
  expect(within(ruler).getByText("Round 1")).toBeTruthy();
  expect(ruler.querySelectorAll(".sb-ruler__tick")).toHaveLength(51); // every second point
  expect(ruler.querySelectorAll(".sb-ruler__tick--major")).toHaveLength(11); // every tenth
});

it("scores a round the user ends early, and says when there's nothing to score", async () => {
  renderAt(`/cases/${caseId}/rehearse`);
  await playRound(["I'm the tenant. The heat stopped on November 3."]);
  await endRound();
  expect(await screen.findByRole("region", { name: "Clarity" })).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Start round 2" }));
  await screen.findByRole("log"); // the round starts as its screen opens
  await endRound();
  expect(screen.getByText("You ended the round before answering, so there's nothing to score yet.")).toBeTruthy();
});

it("says what a round that ended early didn't reach, with the score and before its checks", async () => {
  renderAt(`/cases/${caseId}/rehearse`);
  await playRound(["I'm the tenant."]);
  failScore = true;
  await endRound();
  await screen.findByRole("alert");
  expect(screen.queryByText(/^Not reached this round/)).toBeNull(); // it's about the score, so it comes with one
  failScore = false;
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  const card = await screen.findByRole("region", { name: "Clarity" });
  const line = screen.getByText("Not reached this round: Landlord's side, Questions, Closing.");
  expect(card.closest(".between__sheet")!.contains(line)).toBe(true);
  expect(line.compareDocumentPosition(screen.getByRole("list", { name: "Clarity" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("compares round 1 with the latest round", async () => {
  renderAt(`/cases/${caseId}/rehearse`);
  await playRound(["I'm the tenant."]);
  await endRound();
  const first = Number((await screen.findByRole("region", { name: "Clarity" })).querySelector(".sb-clarity__num")?.textContent);

  await userEvent.click(screen.getByRole("button", { name: "Start round 2" }));
  await playRound(["The heat stopped on November 3, Exhibit 1."]);
  await endRound();
  const card = await screen.findByRole("region", { name: "Clarity" });
  const latest = card.querySelector(".sb-clarity__num")?.textContent;
  expect(await within(card).findByText(`Round 1: ${first}. This round: ${latest}.`)).toBeTruthy();
});

it("gives the next round its number and the case's name, for its bar until the case has loaded there", async () => {
  renderAt(`/cases/${caseId}/rehearse`);
  await playRound(["I'm the tenant."]);
  await endRound();
  await screen.findByRole("region", { name: "Clarity" });
  configureApi({ fetch: () => new Promise(() => {}) }); // nothing answers for now
  await userEvent.click(screen.getByRole("button", { name: "Start round 2" }));
  const bar = within(document.querySelector(".sb-appbar") as HTMLElement);
  expect(bar.getByText("Round 2")).toBeTruthy();
  expect(bar.getByText("No heat, Nov 3 to Dec 14 (sample)")).toBeTruthy();
});

/** Where Start round 2 leads, and the way it asked for. */
function NextRound() {
  return <p>{`Round: ${(useLocation().state as { mode: string }).mode}`}</p>;
}

it.each([
  { saved: "voice", picture: "mic", other: "keyboard", starts: "voice" },
  { saved: "typed", picture: "keyboard", other: "mic", starts: "typed" },
  { saved: null, picture: "mic", other: "keyboard", starts: "voice" }, // storage is off, or was cleared
])("shows on Start round 2 how it will be answered, and starts it that way: $saved", async ({ saved, picture, other, starts }) => {
  const round = await api("POST /rounds", { body: { caseId, mode: "typed" } });
  if (saved) localStorage.setItem("shadowbox.answerMode", saved);
  render(
    <MemoryRouter initialEntries={[`/cases/${caseId}/rounds/${round.roundId}`]}>
      <Routes>
        <Route path="cases/:id/rounds/:roundId" element={<ScoreScreen />} />
        <Route path="cases/:id/rehearse" element={<NextRound />} />
      </Routes>
    </MemoryRouter>,
  );
  const next = await screen.findByRole("button", { name: "Start round 2" });
  expect(next.querySelector(`.lucide-${picture}`)).toBeTruthy();
  expect(next.querySelector(`.lucide-${other}`)).toBeNull();
  await userEvent.click(next);
  expect(screen.getByText(`Round: ${starts}`)).toBeTruthy();
});

it("on a laptop, opens the binder: the card and your rounds on the left page, what's next before the tester questions on the right", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));
  try {
    renderAt(`/cases/${caseId}/rehearse`);
    await playRound(["I'm the tenant."]);
    await endRound();
    const card = await screen.findByRole("region", { name: "Clarity" });
    const left = card.closest<HTMLElement>(".between__sheet")!;
    expect(within(left).getByRole("heading", { name: "Your rounds" })).toBeTruthy();
    const right = document.querySelector<HTMLElement>(".between__side")!;
    expect(within(right).getByRole("list", { name: "Clarity" })).toBeTruthy();
    const survey = within(right).getByRole("form", { name: "Two quick questions" });
    for (const next of [within(right).getByRole("button", { name: "Start round 2" }), within(right).getByRole("link", { name: "Get the hearing pack" })])
      expect(next.compareDocumentPosition(survey) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector(".sb-actionbar")).toBeNull(); // no bar pinned to the window
  } finally {
    vi.unstubAllGlobals();
  }
});

it("sends only the two survey answers, with the round's metrics id", async () => {
  renderAt(`/cases/${caseId}/rehearse`);
  await playRound(["I'm the tenant."]);
  await endRound();
  await screen.findByRole("region", { name: "Clarity" });

  await userEvent.click(screen.getByRole("button", { name: "Send answers" }));
  expect(screen.getByRole("alert").textContent).toBe("Pick an answer for both questions, or tap Skip.");
  await userEvent.click(screen.getByRole("radio", { name: "4" }));
  await userEvent.click(screen.getByRole("radio", { name: "No" }));
  // No free text: the survey has nowhere to type, so nothing personal reaches the metrics row.
  expect(within(screen.getByRole("form", { name: "Two quick questions" })).queryByRole("textbox")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Send answers" }));
  expect(await screen.findByText("Thanks. Your answers are saved with no name or case attached.")).toBeTruthy();
  expect(mock.feedback).toEqual([{ metricsId: expect.stringMatching(/^[0-9a-f-]{36}$/), morePrepared: 4, feltLikeAdvice: false }]);
});

it("offers Try again when the score doesn't load", async () => {
  renderAt(`/cases/${caseId}/rehearse`);
  await playRound(["I'm the tenant."]);
  failScore = true;
  await endRound();
  expect((await screen.findByRole("alert")).textContent).toContain("Check your connection");
  failScore = false;
  let release = () => {};
  holdScore = new Promise((resolve) => (release = resolve));
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.getByText("Checking how clearly you spoke")).toBeTruthy(); // in the error's place, at once
  expect(screen.queryByRole("alert")).toBeNull();
  release();
  expect(await screen.findByRole("region", { name: "Clarity" })).toBeTruthy();
});

it("reopens a past round's score without scoring it again", async () => {
  const round = await api("POST /rounds", { body: { caseId, mode: "typed" } });
  await api("POST /turn", { body: { roundId: round.roundId, clientTurnId: crypto.randomUUID(), text: "On November 3, Exhibit 1." } });
  const first = await api("POST /score", { body: { roundId: round.roundId } });
  renderAt(`/cases/${caseId}/rounds/${round.roundId}`);
  const card = await screen.findByRole("region", { name: "Clarity" });
  expect(within(card).getByText(String(first.clarity))).toBeTruthy();
  expect(document.querySelector(".between")?.className).not.toContain("reveal"); // no reveal for a past round
  const again = await api("POST /score", { body: { roundId: round.roundId } });
  expect(again.metricsId).toBe(first.metricsId);
});

it("keeps your rounds back until the score they sit under is in", async () => {
  const styles = document.head.appendChild(document.createElement("style"));
  styles.textContent = readFileSync(fileURLToPath(new NodeURL("../styles/clarity.css", import.meta.url)), "utf8");
  try {
    const round = await api("POST /rounds", { body: { caseId, mode: "typed" } });
    await api("POST /turn", { body: { roundId: round.roundId, clientTurnId: crypto.randomUUID(), text: "On November 3, Exhibit 1." } });
    await api("POST /score", { body: { roundId: round.roundId } });
    let release = () => {};
    holdScore = new Promise((resolve) => (release = resolve));
    renderAt(`/cases/${caseId}/rounds/${round.roundId}`);
    const rounds = await screen.findByText("Your rounds");
    expect(getComputedStyle(rounds).visibility).toBe("hidden"); // the card would push it down the page
    release();
    await screen.findByRole("region", { name: "Clarity" });
    expect(getComputedStyle(screen.getByRole("heading", { name: "Your rounds" })).visibility).toBe("visible");
  } finally {
    styles.remove();
  }
});

it("measures while the score is worked out, with the buttons down until it's in", async () => {
  let release = () => {};
  holdScore = new Promise((resolve) => (release = resolve));
  renderAt(`/cases/${caseId}/rehearse`);
  await playRound(["I'm the tenant."]);
  await endRound();
  const loading = await screen.findByText("Checking how clearly you spoke");
  expect(loading.closest(".sb-loading")?.querySelectorAll(".sb-measure i")).toHaveLength(21); // a ruler, its ticks drawing in
  expect(document.querySelector(".between")?.className).toContain("between--loading"); // the action bar stays down
  release();
  await screen.findByRole("region", { name: "Clarity" });
  expect(document.querySelector(".between")?.className).not.toContain("between--loading");
});

it("reveals the caption first and the number last, says the score once, and a key jumps to the end", async () => {
  renderAt(`/cases/${caseId}/rehearse`);
  await playRound(["I'm the tenant."]);
  await endRound();
  const card = await screen.findByRole("region", { name: "Clarity" });
  const page = document.querySelector<HTMLElement>(".between")!;
  expect(page.className).toContain("reveal reveal--a");
  // The card is complete in the page from the first frame; one polite line says the score and its caption
  const num = card.querySelector(".sb-clarity__num")?.textContent;
  expect(within(card).getByText(SCORE_CAPTION)).toBeTruthy();
  const said = Array.from(document.querySelectorAll('[aria-live="polite"]')).map((el) => el.textContent);
  expect(said).toContain(`Clarity ${num} out of 100. ${SCORE_CAPTION}`);
  await vi.waitFor(() => expect(page.className).toContain("reveal--b"), { timeout: 1500 }); // the first checks ink in
  fireEvent.keyDown(window, { key: "Tab" });
  expect(page.className).toContain("reveal--d"); // straight to the end
  // and it stays there: the stages still to come don't hide the buttons again
  await new Promise((done) => setTimeout(done, 800));
  expect(page.className).toContain("reveal--d");
});

it("reveals the score once: when you come back to the page, it's all there", async () => {
  renderAt(`/cases/${caseId}/rehearse`);
  await playRound(["I'm the tenant."]);
  await endRound();
  await screen.findByRole("region", { name: "Clarity" });
  expect(document.querySelector(".between")?.className).toContain("reveal");
  await userEvent.click(screen.getByRole("link", { name: "Get the hearing pack" }));
  await userEvent.click(screen.getByRole("button", { name: "Back to the score" }));
  await screen.findByRole("region", { name: "Clarity" });
  expect(document.querySelector(".between")?.className).not.toContain("reveal");
});

it("shows the end at once with reduced motion", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {} }));
  try {
    renderAt(`/cases/${caseId}/rehearse`);
    await playRound(["I'm the tenant."]);
    await endRound();
    await screen.findByRole("region", { name: "Clarity" });
    expect(document.querySelector(".between")?.className).toContain("reveal--d");
  } finally {
    vi.unstubAllGlobals();
  }
});
