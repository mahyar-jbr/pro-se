/** Tests for the case page and its timeline. */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router";
import { api, configureApi, ensureGuest } from "../api/client";
import { createMockFetch } from "../api/mock";
import type { Exhibit, TimelineEvent } from "../../../api/contract";
import { Timeline } from "../components/Timeline";
import { CaseScreen } from "./CaseScreen";

let sampleId: string;
let mock: ReturnType<typeof createMockFetch>;

beforeEach(async () => {
  localStorage.clear();
  process.env.TZ = "America/Toronto";
  mock = createMockFetch({ delayMs: 0 });
  configureApi({ baseUrl: "/api", getAuthToken: async () => null, fetch: mock });
  sampleId = (await ensureGuest()).sampleCaseId;
});

/** Before you start, with the kind of case it was told. */
function Before() {
  const navigate = useNavigate();
  return (
    <>
      <p>{`Before you start: ${(useLocation().state as { caseType?: string } | null)?.caseType}`}</p>
      <button onClick={() => navigate(-1)}>The browser's Back</button>
    </>
  );
}

function renderCase(path = `/cases/${sampleId}`) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="cases/:id" element={<CaseScreen />} />
        <Route path="cases/:id/evidence" element={<CaseScreen tab="evidence" />} />
        <Route path="cases/:id/timeline" element={<CaseScreen tab="timeline" />} />
        <Route path="cases/:id/practice" element={<CaseScreen tab="practice" />} />
        <Route path="cases/:id/before" element={<Before />} />
        <Route path="cases/:id/rehearse" element={<p>Rehearsal</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const timelineItems = () => within(screen.getByRole("list", { name: "Timeline" })).getAllByRole("listitem");
/** Looks right inks the rows in where you can see them, then the case opens Rehearse. */
const rehearseOpens = () =>
  vi.waitFor(() => expect(screen.getByRole("tab", { name: "Rehearse" }).getAttribute("aria-selected")).toBe("true"), { timeout: 3000 });

/** Checks the sample's events through the API, those `approved` picks by their place in date order. */
async function checkTimeline(approved: (i: number) => boolean = () => true) {
  const c = await api("GET /cases/:id", { params: { id: sampleId } });
  const events = [...c.timeline]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ date, what, exhibitNumber, source }, i) => ({ date, what, ...(exhibitNumber === undefined ? {} : { exhibitNumber }), source, approved: approved(i) }));
  await api("PUT /cases/:id/timeline", { params: { id: sampleId }, body: { events } });
}

const laptop = () => vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));

it("opens the case on its cover, with the binder tabs, at the part that needs attention", async () => {
  renderCase();
  expect(await screen.findByRole("heading", { level: 1, name: "No heat, Nov\u00a03 to Dec\u00a014 (sample)" })).toBeTruthy(); // each month kept beside its day
  expect(screen.getByText(/^Sample case\./)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Back to the start" }).getAttribute("href")).toBe("/");
  expect(screen.queryByRole("button", { name: "Case settings" })).toBeNull(); // the sample has no settings
  expect(screen.getByRole("tab", { name: "Timeline" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("tab", { name: /^Evidence/ }).textContent).toBe("Evidence6");

  await userEvent.click(screen.getByRole("tab", { name: /^Evidence/ }));
  const files = within(await screen.findByRole("list", { name: "Your evidence" })).getAllByRole("listitem");
  expect(files).toHaveLength(6);
  expect(files[0]?.textContent).toContain("Exhibit 1");
  expect(screen.queryByRole("button", { name: "Add a file" })).toBeNull(); // nothing to add to the sample
});

it("names a Small Claims case on its cover, with its trial day", async () => {
  configureApi({ baseUrl: "/api", getAuthToken: async () => "user-token", fetch: mock });
  const { id } = await api("POST /cases", { body: { type: "SMALL_CLAIMS", title: "Unpaid invoice", hearingDate: "2030-03-02", consent: true } });
  renderCase(`/cases/${id}`);
  expect(await screen.findByRole("heading", { level: 1, name: "Unpaid invoice" })).toBeTruthy();
  expect(screen.getByText("Small Claims Court, as the plaintiff")).toBeTruthy();
  expect(document.querySelector(".sb-casehead__date span")?.textContent).toBe("Trial on March 2, 2030");
});

it("tells Before you start which kind of case it is", async () => {
  configureApi({ baseUrl: "/api", getAuthToken: async () => "user-token", fetch: mock });
  const { id } = await api("POST /cases", { body: { type: "SMALL_CLAIMS", title: "Unpaid invoice", consent: true } });
  await api("PUT /cases/:id/timeline", { params: { id }, body: { events: [{ date: "2026-10-01", what: "Invoice sent.", source: "user", approved: true }] } });
  renderCase(`/cases/${id}/practice`);
  await userEvent.click(await screen.findByRole("link", { name: "Start a new round" }));
  expect(await screen.findByText("Before you start: SMALL_CLAIMS")).toBeTruthy();
});

it("shows the sample timeline oldest first, with Toronto dates and exhibit numbers", async () => {
  renderCase();
  await screen.findByRole("heading", { name: "Check your timeline" });
  const items = timelineItems();
  expect(items).toHaveLength(6);
  expect(items[0]?.querySelector("time")?.getAttribute("dateTime")).toBe("2026-11-03");
  expect(items[0]?.textContent).toContain("Nov 3");
  expect(items[0]?.textContent).toContain("2026");
  expect(items[0]?.textContent).toContain("Exhibit 1");
  expect(items[5]?.textContent).toContain("Dec 2");
  expect(screen.getAllByText("To check")).toHaveLength(6);
  expect(screen.getByText("Rehearsal opens once your timeline looks right.")).toBeTruthy();
});

it("opens an exhibit from every row that names one, and from its card on the Evidence tab", async () => {
  renderCase();
  await screen.findByRole("heading", { name: "Check your timeline" });
  const views = (rows: HTMLElement[]) => rows.map((row) => within(row).getByRole("link", { name: /^View exhibit \d \(opens in a new tab\)$/ }).getAttribute("href"));
  const files = ["1.png", "2.png", "3.jpg", "4.pdf", "5.pdf", "6.pdf"].map((file) => `/sample/exhibit-${file}`);
  expect(views(timelineItems())).toEqual(files);
  await userEvent.click(screen.getByRole("tab", { name: /^Evidence/ }));
  expect(views(within(await screen.findByRole("list", { name: "Your evidence" })).getAllByRole("listitem"))).toEqual(files);
});

it("has no View on a row whose file couldn't be read, or that names no exhibit", () => {
  render(
    <MemoryRouter>
      <Timeline
        caseId="case-1"
        exhibits={[{ id: "ex-1", number: 1, title: "fail-pages.pdf", status: "failed", failReason: "too_many_pages" }]}
        events={[
          { id: "ev-1", date: "2026-11-03", what: "Texted the manager.", exhibitNumber: 1, source: "user", approved: true },
          { id: "ev-2", date: "2026-11-04", what: "Called the office.", source: "user", approved: true },
        ]}
        onSaved={() => {}}
      />
    </MemoryRouter>,
  );
  expect(timelineItems().map((row) => row.textContent)).toEqual([
    "Nov 3, 2026Exhibit 1Texted the manager.Added by you",
    "Nov 4, 2026Called the office.Added by you",
  ]);
  expect(screen.queryByRole("link", { name: /^View/ })).toBeNull();
});

it("saves the timeline with Looks right, then opens Rehearse and offers practice", async () => {
  renderCase();
  await userEvent.click(await screen.findByRole("button", { name: "Looks right" }));
  await rehearseOpens();
  expect(screen.getByText("Timeline saved. You can start practising.")).toBeTruthy();
  // Focus moves in an effect just after the message appears, so wait for it rather than race it.
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Timeline saved. You can start practising."));
  await userEvent.click(screen.getByRole("tab", { name: "Timeline" }));
  expect(await screen.findByText("Your timeline is checked.")).toBeTruthy();
  expect(screen.queryByText("To check")).toBeNull();
  expect(screen.queryByRole("button", { name: "Looks right" })).toBeNull();
  await userEvent.click(screen.getByRole("tab", { name: "Rehearse" }));
  const start = await screen.findByRole("link", { name: "Start a new round" });
  expect(start.getAttribute("href")).toBe(`/cases/${sampleId}/before`); // Before you start, every round
});

it("says Timeline saved as you arrive, and leaves focus alone when you come back", async () => {
  renderCase();
  await userEvent.click(await screen.findByRole("button", { name: "Looks right" }));
  await rehearseOpens();
  const saved = () => screen.getByText("Timeline saved. You can start practising.").closest(".sb-notice");
  await vi.waitFor(() => expect(document.activeElement).toBe(saved()));
  await userEvent.click(screen.getByRole("link", { name: "Start a new round" }));
  await userEvent.click(await screen.findByRole("button", { name: "The browser's Back" }));
  await screen.findByRole("link", { name: "Start a new round" });
  await act(() => new Promise((done) => setTimeout(done, 50)));
  expect(document.activeElement).not.toBe(saved());
});

it("edits an event in a sheet, which then needs checking again", async () => {
  renderCase();
  await userEvent.click(await screen.findByRole("button", { name: "Looks right" }));
  await rehearseOpens();
  await userEvent.click(screen.getByRole("tab", { name: "Timeline" }));
  await screen.findByText("Your timeline is checked.");

  await userEvent.click(screen.getByRole("button", { name: "Edit the event on November 12, 2026" }));
  const sheet = screen.getByRole("dialog", { name: "Edit the event" });
  const what = within(sheet).getByLabelText("What happened");
  await userEvent.clear(what);
  await userEvent.type(what, "Thermostat showed 15°C in the living room.");
  await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));

  await screen.findByText("Event saved. Check it, then tap Looks right."); // the sheet has the words too, before they're saved
  expect(screen.getByText("Thermostat showed 15°C in the living room.")).toBeTruthy();
  expect(screen.getAllByText("To check")).toHaveLength(1);
  expect(screen.getAllByText("Added by you")).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Looks right" })).toBeTruthy();
});

it("deletes an event from its sheet, after asking", async () => {
  renderCase();
  await userEvent.click(await screen.findByRole("button", { name: "Edit the event on December 2, 2026" }));
  await userEvent.click(screen.getByRole("button", { name: "Delete this event" }));
  await userEvent.click(screen.getByRole("button", { name: "Keep it" }));
  expect(screen.getByRole("button", { name: "Delete this event" })).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Delete this event" }));
  await userEvent.click(within(screen.getByRole("group", { name: "Delete this event?" })).getByRole("button", { name: "Delete" }));
  expect(await screen.findByText("Event deleted.")).toBeTruthy();
  expect(timelineItems()).toHaveLength(5);
});

it("adds an event, and says what's missing first", async () => {
  renderCase();
  await userEvent.click(await screen.findByRole("button", { name: "Add an event" }));
  const sheet = screen.getByRole("dialog", { name: "Add an event" });
  await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));
  expect(within(sheet).getByText("Pick the date it happened.")).toBeTruthy();
  expect(within(sheet).getByText("Say what happened.")).toBeTruthy();

  await userEvent.type(within(sheet).getByLabelText("Date"), "2026-11-20");
  await userEvent.type(within(sheet).getByLabelText("What happened"), "Space heaters bought.");
  await userEvent.selectOptions(within(sheet).getByLabelText("Exhibit"), "4");
  await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));

  await screen.findByText("Event added. Check it, then tap Looks right.");
  const items = timelineItems();
  expect(items).toHaveLength(7);
  expect(items[4]?.textContent).toContain("Nov 20"); // sorted into place
  expect(items[4]?.textContent).toContain("Space heaters bought.");
  expect(items[4]?.textContent).toContain("Exhibit 4");
  expect(items[4]?.textContent).toContain("Added by you");
});

it("offers only readable files for a new pick, and keeps a failed file on an event that already points at it", async () => {
  const exhibits: Exhibit[] = [
    { id: "ex-1", number: 1, title: "fail-pages.pdf", status: "failed", failReason: "too_many_pages" },
    { id: "ex-2", number: 2, title: "Lease", status: "read" },
  ];
  const events: TimelineEvent[] = [
    { id: "ev-1", date: "2026-11-03", what: "Texted the manager about the heat.", exhibitNumber: 1, source: "user", approved: true },
  ];
  render(
    <MemoryRouter>
      <Timeline caseId="case-1" events={events} exhibits={exhibits} onSaved={() => {}} />
    </MemoryRouter>,
  );
  const picks = (sheet: HTMLElement) => within(within(sheet).getByLabelText("Exhibit")).getAllByRole("option").map((o) => o.textContent);

  await userEvent.click(screen.getByRole("button", { name: "Add an event" }));
  const add = screen.getByRole("dialog", { name: "Add an event" });
  expect(picks(add)).toEqual(["No exhibit", "Exhibit 2: Lease"]); // the file that couldn't be read isn't offered
  await userEvent.click(within(add).getByRole("button", { name: "Cancel" }));

  await userEvent.click(screen.getByRole("button", { name: "Edit the event on November 3, 2026" }));
  const edit = screen.getByRole("dialog", { name: "Edit the event" });
  // Its own link stays, as the replacement takes the same number
  expect(picks(edit)).toEqual(["No exhibit", "Exhibit 1: fail-pages.pdf", "Exhibit 2: Lease"]);
  expect((within(edit).getByLabelText("Exhibit") as HTMLSelectElement).value).toBe("1");
});

it("puts each event still to check in pencil, sketches the ribbon from the first event, and inks them in turn", async () => {
  renderCase();
  await screen.findByRole("heading", { name: "Check your timeline" });
  const rows = timelineItems();
  expect(rows.every((item) => item.classList.contains("sb-event--check"))).toBe(true);
  // The ribbon is there from the first event; on a phone the work comes first, the sketch after it
  const ribbonIs = (where: "over" | "under") => {
    const ribbon = document.querySelector(".sb-ribbon");
    expect(ribbon).not.toBeNull();
    const list = screen.getByRole("list", { name: "Timeline" });
    const after = ribbon!.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_PRECEDING;
    expect(after ? "under" : "over").toBe(where);
  };
  ribbonIs("under");

  // Looks right inks the rows in where you can see them, each waiting its turn, then opens Rehearse
  await userEvent.click(screen.getByRole("button", { name: "Looks right" }));
  await vi.waitFor(() => expect(document.querySelector(".sb-event--check")).toBeNull());
  expect(timelineItems().map((item) => item.style.getPropertyValue("--sb-ink"))).toEqual(rows.map((_, i) => String(i)));
  ribbonIs("under"); // it stays put while the ink goes in
  await rehearseOpens();

  await userEvent.click(screen.getByRole("tab", { name: "Timeline" }));
  await screen.findByText("Your timeline is checked.");
  ribbonIs("over"); // all checked: the inked ribbon on top
  expect(timelineItems().every((item) => item.style.getPropertyValue("--sb-ink") === "")).toBe(true); // nothing left waiting

  // An edit puts that event back in pencil, and the list first again
  await userEvent.click(screen.getByRole("button", { name: "Edit the event on November 12, 2026" }));
  await userEvent.click(within(screen.getByRole("dialog", { name: "Edit the event" })).getByRole("button", { name: "Save" }));
  await screen.findByText("Event saved. Check it, then tap Looks right.");
  expect(document.querySelectorAll(".sb-event--check")).toHaveLength(1);
  ribbonIs("under");
});

it("inks the rows in their turn, however long the save takes", async () => {
  configureApi({
    fetch: async (input, init) => {
      const res = await mock(input, init);
      if (init?.method === "PUT") await new Promise((done) => setTimeout(done, 1000)); // longer than the ink itself
      return res;
    },
  });
  renderCase();
  await userEvent.click(await screen.findByRole("button", { name: "Looks right" }));
  await vi.waitFor(() => expect(document.querySelector(".sb-event--check")).toBeNull(), { timeout: 3000 });
  expect(timelineItems().map((item) => item.style.getPropertyValue("--sb-ink"))).toEqual(["0", "1", "2", "3", "4", "5"]);
});

it("on a phone, keeps Looks right in the bar at the window's edge, with what happened last over it", async () => {
  let offline = true;
  configureApi({
    fetch: async (input, init) => {
      if (offline && init?.method === "PUT") throw new TypeError("Failed to fetch");
      return mock(input, init);
    },
  });
  renderCase();
  await screen.findByRole("heading", { name: "Check your timeline" });
  const bar = () => within(document.querySelector<HTMLElement>(".sb-actionbar")!);
  const hint = "Rehearsal opens once your timeline looks right.";
  expect(bar().getByText(hint)).toBeTruthy();
  // It can stay at the window's edge only outside the list's own column
  expect(document.querySelector(".timeline .sb-actionbar")).toBeNull();

  await userEvent.click(bar().getByRole("button", { name: "Looks right" }));
  expect((await bar().findByRole("alert")).textContent).toContain("Check your connection");
  expect(screen.queryByText(hint)).toBeNull(); // one message at a time, so the bar stays low

  offline = false;
  await userEvent.click(screen.getByRole("button", { name: "Edit the event on November 12, 2026" }));
  await userEvent.click(within(screen.getByRole("dialog", { name: "Edit the event" })).getByRole("button", { name: "Save" }));
  const saved = await bar().findByText("Event saved. Check it, then tap Looks right.");
  await vi.waitFor(() => expect(document.activeElement?.contains(saved)).toBe(true));
  expect(screen.queryByRole("alert")).toBeNull();

  await userEvent.click(bar().getByRole("button", { name: "Looks right" }));
  await rehearseOpens();
  await userEvent.click(screen.getByRole("tab", { name: "Timeline" }));
  await screen.findByText("Your timeline is checked.");
  expect(document.querySelector(".sb-actionbar")).toBeNull(); // nothing left to press
});

it("says so in the sheet when an edit doesn't save, and keeps what was typed", async () => {
  configureApi({
    fetch: async (input, init) => {
      if (init?.method === "PUT") throw new TypeError("Failed to fetch");
      return mock(input, init);
    },
  });
  renderCase();
  await userEvent.click(await screen.findByRole("button", { name: "Edit the event on November 12, 2026" }));
  const sheet = screen.getByRole("dialog", { name: "Edit the event" });
  const what = within(sheet).getByLabelText<HTMLTextAreaElement>("What happened");
  await userEvent.type(what, " In the morning.");
  await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));
  expect((await within(sheet).findByRole("alert")).textContent).toContain("Check your connection");
  expect(what.value).toContain("In the morning.");
  expect(screen.getAllByRole("alert")).toHaveLength(1); // not again behind the sheet
});

it("keeps Rehearse to the way to the timeline until the timeline is checked", async () => {
  renderCase(`/cases/${sampleId}/practice`);
  expect(await screen.findByText("Check your timeline first, then you can practise.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Go to your timeline" }).getAttribute("href")).toBe(`/cases/${sampleId}/timeline`);
  expect(screen.queryByRole("link", { name: "Start a new round" })).toBeNull();
  expect(screen.queryByRole("link", { name: "See your hearing pack" })).toBeNull();
});

it("lists each round with its Clarity and the way to its score, beside the hearing pack", async () => {
  await checkTimeline();
  const round = await api("POST /rounds", { body: { caseId: sampleId, mode: "typed" } });
  await api("POST /turn", { body: { roundId: round.roundId, clientTurnId: crypto.randomUUID(), text: "On November 3, 2026, I texted the property manager. That's Exhibit 1." } });
  const { clarity } = await api("POST /score", { body: { roundId: round.roundId } });
  renderCase(`/cases/${sampleId}/practice`);

  const rounds = await screen.findByRole("list", { name: "Your practice rounds" });
  expect(screen.getByRole("heading", { name: "Your practice rounds" })).toBeTruthy();
  expect(within(rounds).getByRole("listitem").textContent).toBe(`Round 1:Clarity ${clarity}.See the score`);
  const link = within(rounds).getByRole("link", { name: `Round 1: Clarity ${clarity}. See the score` });
  expect(link.getAttribute("href")).toBe(`/cases/${sampleId}/rounds/${round.roundId}`);
  expect(screen.getByRole("link", { name: "Start a new round" })).toBeTruthy();
  const pack = screen.getByRole("region", { name: "Hearing pack" });
  expect(within(pack).getByRole("link", { name: "See your hearing pack" }).getAttribute("href")).toBe(`/cases/${sampleId}/pack`);
});

it("keeps Start a new round in view: in the bar at a phone's edge, in the page on its side and on a laptop", async () => {
  await checkTimeline();
  const start = () => screen.findByRole("link", { name: "Start a new round" }); // one on the page, never two
  const phone = renderCase(`/cases/${sampleId}/practice`);
  expect((await start()).closest(".sb-actionbar")).not.toBeNull();
  // It can stay at the window's edge only outside the page's own column. Last on the page, as people see it.
  expect(document.querySelector(".practice .sb-actionbar")).toBeNull();
  const pack = screen.getByRole("link", { name: "See your hearing pack" });
  expect(pack.compareDocumentPosition(await start()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  phone.unmount();

  for (const room of ["(max-height: 29.98rem)", "(min-width: 960px)"]) {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === room, media: query, addEventListener() {}, removeEventListener() {} }));
    try {
      const view = renderCase(`/cases/${sampleId}/practice`);
      expect((await start()).previousElementSibling?.className).toBe("practice__room"); // right under the hearing room
      expect(document.querySelector(".sb-actionbar")).toBeNull();
      view.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  }
});

it("on a laptop, opens the timeline across two pages: Looks right over the ribbon on the left, the events on the right", async () => {
  laptop();
  try {
    await checkTimeline((i) => i > 0); // all but Nov 3
    renderCase(`/cases/${sampleId}/timeline`);
    const left = (await screen.findByRole("region", { name: "Check your timeline" })) as HTMLElement;
    // Looks right comes before the ribbon, for the eye and for the keyboard, so a short window still shows it
    const looksRight = screen.getByRole("button", { name: "Looks right" }); // the only one
    expect(left.contains(looksRight)).toBe(true);
    const ribbon = left.querySelector(".sb-ribbon")!;
    expect(looksRight.compareDocumentPosition(ribbon) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(left).getByText("Rehearsal opens once your timeline looks right.")).toBeTruthy();
    expect(document.querySelector(".sb-actionbar")).toBeNull(); // the pinned bar is for smaller windows
    const right = left.nextElementSibling as HTMLElement;
    expect(within(right).getByRole("list", { name: "Timeline" })).toBeTruthy();
    expect(within(right).getByRole("button", { name: "Add an event" })).toBeTruthy();
    expect(within(right).getAllByText("To check")).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps what's typed in the sheet when the window crosses the laptop width", async () => {
  let wide = true;
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return query === "(min-width: 960px)" && wide;
    },
    media: query,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }));
  try {
    renderCase(`/cases/${sampleId}/timeline`);
    await userEvent.click(await screen.findByRole("button", { name: "Edit the event on November 12, 2026" }));
    await userEvent.type(within(screen.getByRole("dialog", { name: "Edit the event" })).getByLabelText("What happened"), " In the morning.");
    expect(document.querySelector(".case-spread")).not.toBeNull();

    wide = false;
    act(() => listeners.forEach((listener) => listener()));
    expect(document.querySelector(".case-spread")).toBeNull(); // one column now
    const what = within(screen.getByRole("dialog", { name: "Edit the event" })).getByLabelText<HTMLTextAreaElement>("What happened");
    expect(what.value).toContain("In the morning.");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("says plainly when your case can't load, and tries again", async () => {
  configureApi({ getAuthToken: async () => "a-token" });
  const own = await api("POST /cases", { body: { type: "LTB_T6", title: "No heat", consent: true } });
  let fail = true;
  const gone = { error: { code: "not_found", message: "We couldn't find that case." } };
  configureApi({ fetch: async (input, init) => (fail ? Response.json(gone, { status: 404 }) : mock(input, init)) });
  renderCase(`/cases/${own.id}`);
  expect((await screen.findByRole("alert")).textContent).toContain(gone.error.message);
  fail = false;
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
});

it("slides a tab's page in from the side you moved toward", async () => {
  renderCase(`/cases/${sampleId}/evidence`);
  const panel = async () => (await screen.findByRole("tabpanel")) as HTMLElement;
  expect((await panel()).hasAttribute("data-from")).toBe(false); // arriving on a case: a fade, no slide
  await userEvent.click(screen.getByRole("tab", { name: "Timeline" }));
  expect((await panel()).getAttribute("data-from")).toBe("right"); // Timeline is to the right of Evidence
  await userEvent.click(screen.getByRole("tab", { name: /^Evidence/ }));
  expect((await panel()).getAttribute("data-from")).toBe("left");
});

it("knows which way you moved from a case opened at the part that needs attention", async () => {
  renderCase(); // opens on Timeline, the part that needs attention
  await screen.findByRole("tabpanel");
  await userEvent.click(screen.getByRole("tab", { name: /^Evidence/ }));
  expect((await screen.findByRole("tabpanel")).getAttribute("data-from")).toBe("left");
});
