/** Tests for Before you start: the brief before every round, and the way in. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { GUEST_NOTE, SCORE_CAPTION } from "../../../api/contract";
import { api, configureApi, ensureGuest } from "../api/client";
import { createMockFetch } from "../api/mock";
import { savedMode } from "../components/BeforeRound";
import { BeforeStart } from "./BeforeStart";

let sampleId: string;
let mock: ReturnType<typeof createMockFetch>;

beforeEach(async () => {
  localStorage.clear();
  mock = createMockFetch({ delayMs: 0 });
  configureApi({ baseUrl: "/api", getAuthToken: async () => null, fetch: mock });
  sampleId = (await ensureGuest()).sampleCaseId;
});

/** Where Before you start leads, and the way it asked for. */
function Arrived(props: { at: string }) {
  const arrived = useLocation().state as { mode?: string; title?: string; round?: number } | null;
  return (
    <>
      <p>{`${props.at}: ${arrived?.mode ?? "no mode"}`}</p>
      {arrived?.title && <p>{`For the bar: Round ${arrived.round}, ${arrived.title}`}</p>}
    </>
  );
}

function renderBefore() {
  return render(
    <MemoryRouter initialEntries={[`/cases/${sampleId}/before`]}>
      <Routes>
        <Route path="cases/:id/before" element={<BeforeStart />} />
        <Route path="cases/:id/mic" element={<Arrived at="Mic check" />} />
        <Route path="cases/:id/rehearse" element={<Arrived at="Round" />} />
      </Routes>
    </MemoryRouter>,
  );
}

it("says how the practice runs and what the score listens for, the line included", async () => {
  renderBefore();
  expect(screen.getByRole("heading", { level: 1, name: "Before you start" })).toBeTruthy();
  // Who runs it waits for the case, so a Small Claims case never shows the LTB's words first
  expect(screen.queryByText(/runs your practice/)).toBeNull();
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(await screen.findByText("The adjudicator runs your practice in the same order as a real LTB hearing. You can pause at any time.")).toBeTruthy();
  const checks = screen.getByRole("region", { name: "What your score listens for" });
  expect(within(checks).getAllByRole("term").map((t) => t.textContent)).toEqual(["Dates", "Exhibits", "Answers", "Time"]);
  expect(checks.textContent).toContain(SCORE_CAPTION);
  expect(checks.textContent).toContain(GUEST_NOTE); // the sample's answers go after 24 hours
  expect(screen.getByRole("img", { name: "The hearing room in morning light. The seats are still empty." })).toBeTruthy();
  // The parts of the hearing, in order, with none under way yet
  const parts = screen.getByRole("navigation", { name: "Parts of the hearing" });
  expect(within(parts).getAllByRole("listitem")[0]?.textContent).toBe("Roll call");
  expect(parts.querySelector("[aria-current]")).toBeNull();
  expect(parts.textContent).not.toContain("Part 1 of 6");
});

it("says the deputy judge runs a Small Claims practice, in the trial's order", async () => {
  configureApi({ baseUrl: "/api", getAuthToken: async () => "user-token", fetch: mock });
  const { id } = await api("POST /cases", { body: { type: "SMALL_CLAIMS", title: "Unpaid invoice", consent: true } });
  render(
    <MemoryRouter initialEntries={[`/cases/${id}/before`]}>
      <Routes>
        <Route path="cases/:id/before" element={<BeforeStart />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(
    await screen.findByText("The deputy judge runs your practice in the same order as a real Small Claims trial. You can pause at any time."),
  ).toBeTruthy();
  const parts = screen.getByRole("navigation", { name: "Parts of the trial" });
  expect(within(parts).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "Calling the case",
    "How the trial will run",
    "Your side",
    "The defendant's questions",
    "The defendant's side",
    "Closing",
  ]);
  expect(screen.getByRole("region", { name: "What your score listens for" }).textContent).toContain("“The job was finished on September 12.”");
});

it("knows the kind of case from the case page, so nothing jumps while the case loads here", () => {
  configureApi({ fetch: () => new Promise(() => {}) }); // it never comes
  render(
    <MemoryRouter initialEntries={[{ pathname: `/cases/${sampleId}/before`, state: { caseType: "SMALL_CLAIMS" } }]}>
      <Routes>
        <Route path="cases/:id/before" element={<BeforeStart />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByText(/^The deputy judge runs your practice/)).toBeTruthy();
  expect(screen.getByRole("navigation", { name: "Parts of the trial" })).toBeTruthy();
  expect(screen.getByText("September 12").closest<HTMLElement>(".sb-brief__eg")!.style.visibility).toBe("");
});

it("on the sample case, says who you're playing and what you're asking for, and how long a round takes before every round", async () => {
  const role = "You're playing Sam Rivera, a tenant whose apartment had no heat from November 3 to December 14. You're asking for some of the rent back and the extra hydro cost.";
  const { unmount } = renderBefore();
  const screenful = screen.getByRole("region", { name: "Before you start" });
  const who = within(screenful).getByText(role);
  const length = within(screenful).getByText(/^A full round takes about \d+ minutes\. After your first answer, you can end it early and still get a score\.$/);
  expect(length.previousElementSibling).toBe(who); // the two lines that stay in view over the buttons on a phone
  unmount();
  localStorage.clear(); // the same case, but not the sample of someone trying it out: in your own you play yourself
  renderBefore();
  expect(screen.queryByText(role)).toBeNull();
  expect(screen.getByText(/^A full round takes about \d+ minutes\./)).toBeTruthy();
});

it("on a first round, offers the microphone check or typing", async () => {
  renderBefore();
  await screen.findByText(/^The adjudicator runs your practice/); // the case is in: the bar's title below comes from it
  expect(screen.getByRole("link", { name: "Check your microphone" }).getAttribute("href")).toBe(`/cases/${sampleId}/mic`);
  await userEvent.click(screen.getByRole("button", { name: "Type my answers" }));
  expect(await screen.findByText("Round: typed")).toBeTruthy();
  expect(savedMode()).toBe("typed"); // next time it starts that way
  // The round's bar can say which round of which case before the case loads there
  expect(screen.getByText("For the bar: Round 1, No heat, Nov 3 to Dec 14 (sample)")).toBeTruthy();
});

it("keeps the way in at the window's edge on a phone, and beside the words on a laptop", () => {
  const { unmount } = renderBefore();
  const bar = document.querySelector<HTMLElement>(".sb-actionbar")!;
  expect(within(bar).getByRole("link", { name: "Check your microphone" })).toBeTruthy();
  expect(within(bar).getByRole("button", { name: "Type my answers" })).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Type my answers" })).toHaveLength(1); // once on the page
  unmount();

  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));
  try {
    renderBefore();
    expect(document.querySelector(".sb-actionbar")).toBeNull();
    const page = screen.getByRole("region", { name: "Before you start" });
    expect(within(page).getByRole("link", { name: "Check your microphone" })).toBeTruthy();
    expect(within(page).getByRole("button", { name: "Type my answers" })).toBeTruthy();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("once this device speaks, starts round N by voice, with the check and typing a tap away", async () => {
  localStorage.setItem("shadowbox.answerMode", "voice");
  const c = await api("GET /cases/:id", { params: { id: sampleId } });
  renderBefore();
  const start = await screen.findByRole("button", { name: `Start round ${c.rounds.length + 1}` });
  expect(screen.getByRole("link", { name: "Check your microphone" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Type my answers" })).toBeTruthy();
  await userEvent.click(start);
  expect(await screen.findByText("Round: voice")).toBeTruthy();
});

it("once this device types, starts round N typed, with the check a tap away", async () => {
  localStorage.setItem("shadowbox.answerMode", "typed");
  renderBefore();
  await userEvent.click(await screen.findByRole("button", { name: "Start round 1" }));
  expect(await screen.findByText("Round: typed")).toBeTruthy();
});

it("leaves typing out when this device already types", async () => {
  localStorage.setItem("shadowbox.answerMode", "typed");
  renderBefore();
  await screen.findByRole("button", { name: "Start round 1" });
  expect(screen.getByRole("link", { name: "Check your microphone" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Type my answers" })).toBeNull();
});
