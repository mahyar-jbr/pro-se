/** Tests for the hearing pack view. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { api, configureApi, ensureGuest } from "../api/client";
import { createMockFetch } from "../api/mock";
import { FOOTER_NOTE, LEGAL_HELP, SMALL_CLAIMS_HELP } from "../copy";
import { Pack } from "./Pack";

let mock: ReturnType<typeof createMockFetch>;
let patches: unknown[];
let failPack: boolean;
/** The PDF waits for this. */
let packMade: Promise<void>;

beforeEach(() => {
  localStorage.clear();
  patches = [];
  failPack = false;
  packMade = Promise.resolve();
  mock = createMockFetch({ delayMs: 0 });
  configureApi({
    baseUrl: "/api",
    getAuthToken: async () => "user-token",
    fetch: async (input, init) => {
      if (init?.method === "PATCH") patches.push(JSON.parse(String(init.body)));
      if (String(input).includes("/pack/")) await packMade;
      if (failPack && String(input).includes("/pack/")) throw new TypeError("Failed to fetch");
      return mock(input, init);
    },
  });
});

/** The checklist as Mahyar approved it, word for word. A change here needs his OK. */
const APPROVED_CHECKLIST = [
  "Find the Zoom link in your Notice of Video Hearing. Test your camera, microphone and internet the day before.",
  "Join a few minutes early, from a quiet place. Have your file number and the rental unit's address ready for the roll call.",
  "Keep this pack and your numbered exhibits where you can see them. When you talk about an event, say its date and its exhibit number.",
  "The LTB's rules say each side gives the other side and the LTB the evidence they will rely on at least 7 days before the hearing, unless the LTB orders otherwise (LTB Rules of Procedure, Rule 19.1).",
  "On your hearing day, you can ask for Tenant Duty Counsel: free legal help at the hearing. Community legal clinics and the Law Society Referral Service can help before then.",
  "If both sides agree, a Dispute Resolution Officer may help you try to settle on the day.",
];

let visits = 0;

/** Each time is a new visit, with its own place in the history: the pack opens where that place left it. */
function renderPack(id: string) {
  render(
    <MemoryRouter initialEntries={[{ pathname: `/cases/${id}/pack`, key: `visit-${++visits}` }]}>
      <main tabIndex={-1}>
        <Routes>
          <Route path="cases/:id/pack" element={<Pack />} />
          <Route path="cases/:id" element={<p>Case page</p>} />
        </Routes>
      </main>
    </MemoryRouter>,
  );
}

async function sampleWithTimelineChecked() {
  const id = (await ensureGuest()).sampleCaseId;
  const c = await api("GET /cases/:id", { params: { id } });
  await api("PUT /cases/:id/timeline", {
    params: { id },
    body: { events: c.timeline.map(({ id: _id, ...e }, i) => ({ ...e, approved: i !== 2 })) },
  });
  return id;
}

/** Opens a section from its divider tab and gives back its region. */
async function openSection(binder: HTMLElement, tab: string, region: string) {
  await userEvent.click(within(binder).getByRole("tab", { name: tab }));
  return within(binder).findByRole("region", { name: region });
}

it("opens on the cover, then turns to each section from its tab: checked events, exhibits, the checklist and help", async () => {
  renderPack(await sampleWithTimelineChecked());
  const binder = await screen.findByRole("article", { name: "Pack preview" });
  // The cover: the brand line, the facts and the index
  expect(within(binder).getByText("Pro Se hearing pack")).toBeTruthy();
  const facts = Array.from(binder.querySelectorAll(".pack-page__facts > div")).map((d) => [d.querySelector("dt")?.textContent, d.querySelector("dd")?.textContent]);
  expect(facts).toEqual([
    ["Hearing", "January 20, 2027"],
    ["Application", "LTB Form T6, repairs"],
    ["Tenant", "Sam Rivera"],
    ["Landlord", "Example Property Management Ltd."],
    ["Address", "Unit 4, 88 Example Avenue, Toronto"],
    ["File number", "TST-00000-26"],
  ]);
  // The divider tabs: the cover's, then 1 to 5, the open one selected
  const tabs = within(binder).getAllByRole("tab");
  expect(tabs.map((t) => t.getAttribute("aria-label"))).toEqual(["Cover", "1 Your timeline", "2 Your exhibits", "3 Hearing-day checklist", "4 Your notes", "5 Free legal help"]);
  expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");

  const timeline = await openSection(binder, "1 Your timeline", "Your timeline");
  expect(within(timeline).getAllByRole("row")).toHaveLength(6); // the header and only the checked ones
  expect(timeline.textContent).toContain("Nov 3, 2026");
  expect(timeline.querySelector(".exhibit-tab")?.textContent).toBe("Exhibit 1");
  expect(within(binder).getByRole("tab", { name: "1 Your timeline" }).getAttribute("aria-selected")).toBe("true");

  const exhibits = await openSection(binder, "2 Your exhibits", "Your exhibits");
  expect(within(exhibits).getAllByRole("row")).toHaveLength(7); // the header and 6 exhibits
  const checklist = await openSection(binder, "3 Hearing-day checklist", "Hearing-day checklist");
  expect(within(checklist).getAllByRole("listitem").map((li) => li.textContent)).toEqual(APPROVED_CHECKLIST);
  const notes = await openSection(binder, "4 Your notes", "Your notes");
  expect(within(notes).getByText("No notes yet.")).toBeTruthy();
  expect(screen.queryByLabelText("Edit your notes")).toBeNull(); // the sample case has no notes to edit
  const help = await openSection(binder, "5 Free legal help", "Free legal help");
  expect(within(help).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("target")])).toEqual(
    LEGAL_HELP.map((h) => [`${h.url} (opens in a new tab)`, h.url, "_blank"]),
  );
  expect(within(help).getByText(FOOTER_NOTE.replaceAll("\u00A0", " "))).toBeTruthy();
});

it("turns the page from the cover's index, moves focus to the new page, and the arrow keys move between tabs", async () => {
  renderPack(await sampleWithTimelineChecked());
  const binder = await screen.findByRole("article", { name: "Pack preview" });
  await userEvent.click(within(binder).getByRole("button", { name: /Your exhibits/ }));
  const page = document.getElementById("pack-page-exhibits")!;
  expect(page.getAttribute("role")).toBe("tabpanel");
  expect(document.activeElement).toBe(page); // the new page, where focus lands
  await vi.waitFor(() => expect(document.getElementById("pack-page-cover")?.hidden).toBe(true)); // the cover has turned away

  const tab = within(binder).getByRole("tab", { name: "2 Your exhibits" });
  tab.focus();
  await userEvent.keyboard("{ArrowDown}");
  expect(document.activeElement).toBe(within(binder).getByRole("tab", { name: "3 Hearing-day checklist" }));
  expect(within(binder).getByRole("tab", { name: "3 Hearing-day checklist" }).getAttribute("aria-selected")).toBe("true");
  await userEvent.keyboard("{Home}");
  expect(within(binder).getByRole("tab", { name: "Cover" }).getAttribute("aria-selected")).toBe("true");
});

it("says Hearing pack once at its top, with the case's name in the bar", async () => {
  const id = await sampleWithTimelineChecked();
  renderPack(id);
  const heading = await screen.findByRole("heading", { level: 1, name: "Hearing pack" });
  expect(screen.getAllByText("Hearing pack")).toEqual([heading]);
  expect(document.querySelector(".sb-appbar__titles")?.textContent).toBe((await api("GET /cases/:id", { params: { id } })).title);
});

it("keeps each month beside its day in the cover's title", async () => {
  renderPack(await sampleWithTimelineChecked());
  await screen.findByRole("article", { name: "Pack preview" });
  expect(document.querySelector(".pack-page__title")?.textContent).toBe("No heat, Nov\u00a03 to Dec\u00a014 (sample)");
});

it("offers Print, and keeps Download PDF hidden until the PDF route is live", async () => {
  renderPack(await sampleWithTimelineChecked());
  expect(await screen.findByRole("button", { name: "Print" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();
});

describe("where the PDF route is live (VITE_PACK_PDF=1)", () => {
  beforeEach(() => vi.stubEnv("VITE_PACK_PDF", "1"));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const LIVE = '[role="status"], [role="alert"], [aria-live]';

  const onALaptop = () => vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));

  /** Focus moves in an effect just after the message appears, so wait for it rather than race it. */
  const focusOn = (el: HTMLElement) => vi.waitFor(() => expect(document.activeElement).toBe(el));

  /** Holds the PDF back, as a real one takes a few seconds, until the test calls what this returns. */
  function holdPdf() {
    let made = () => {};
    packMade = new Promise((resolve) => (made = resolve));
    return made;
  }

  it.each([
    { on: "a phone", wide: false, actions: ".sb-actionbar" },
    { on: "a laptop", wide: true, actions: ".pack__acts" },
  ])("on $on, puts the PDF's link by the button and moves focus to it, so it's read out once", async ({ wide, actions }) => {
    if (wide) onALaptop();
    renderPack(await sampleWithTimelineChecked());
    const button = await screen.findByRole("button", { name: "Download PDF" });
    await userEvent.click(button);
    const link = await screen.findByRole("link", { name: "Open the PDF", description: "Your PDF is ready. The link works for up to 5 minutes." });
    expect(link.getAttribute("href")).toMatch(/^data:application\/pdf;base64,/);
    await focusOn(link);
    expect(link.closest(LIVE)).toBeNull(); // taking focus reads it out, so a live region doesn't say it again
    expect(link.closest(actions)?.contains(button)).toBe(true);
  });

  it("on a laptop, has its buttons on the cover, so nobody has to go past the pack to find them", async () => {
    onALaptop();
    renderPack(await sampleWithTimelineChecked());
    const pages = await screen.findByRole("article", { name: "Pack preview" });
    for (const name of ["Download PDF", "Print"]) {
      const button = screen.getByRole("button", { name });
      expect(button.closest(".sb-masthead")).not.toBeNull();
      expect(button.compareDocumentPosition(pages)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
  });

  it("moves focus to the link after a tap in Safari too, which leaves focus on the page around the button", async () => {
    renderPack(await sampleWithTimelineChecked());
    const made = holdPdf();
    await userEvent.click(await screen.findByRole("button", { name: "Download PDF" }));
    screen.getByRole("main").focus();
    made();
    const link = await screen.findByRole("link", { name: "Open the PDF" });
    await focusOn(link);
  });

  it("says plainly when the PDF can't be made, by the button, with focus on it; trying again makes it", async () => {
    renderPack(await sampleWithTimelineChecked());
    failPack = true;
    const button = await screen.findByRole("button", { name: "Download PDF" });
    await userEvent.click(button);
    const problem = await screen.findByRole("group", { name: "The PDF wasn't made", description: /Check your connection/ });
    await focusOn(problem);
    expect(problem.closest(LIVE)).toBeNull();
    expect(problem.closest(".sb-actionbar")?.contains(button)).toBe(true);

    failPack = false;
    await userEvent.click(button);
    const link = await screen.findByRole("link", { name: "Open the PDF" });
    await focusOn(link);
    expect(screen.queryByText("The PDF wasn't made")).toBeNull();
  });

  it.each([
    { how: "it's ready", fails: false, role: "status", words: "Your PDF is ready." },
    { how: "it wasn't made", fails: true, role: "alert", words: "The PDF wasn't made" },
  ])("leaves focus with someone who has gone on to something else, and tells them $how", async ({ fails, role, words }) => {
    renderPack(await sampleWithTimelineChecked());
    failPack = fails;
    const made = holdPdf();
    await userEvent.click(await screen.findByRole("button", { name: "Download PDF" }));
    const tab = screen.getByRole("tab", { name: "2 Your exhibits" });
    tab.focus();
    made();
    expect((await screen.findByText(words)).closest(LIVE)?.getAttribute("role")).toBe(role);
    expect(document.activeElement).toBe(tab);
  });
});

it("saves notes for your own case and shows them in the pack", async () => {
  const { id } = await api("POST /cases", {
    body: { type: "LTB_T6", title: "No heat", details: { fileNumber: "TST-12345-26" }, consent: true },
  });
  renderPack(id);
  const binder = await screen.findByRole("article", { name: "Pack preview" });
  expect(binder.querySelector(".pack-page__facts")?.textContent).toContain("File numberTST-12345-26");
  const timeline = await openSection(binder, "1 Your timeline", "Your timeline");
  expect(within(timeline).getByText("No checked events yet.", { exact: false })).toBeTruthy();
  const notes = await openSection(binder, "4 Your notes", "Your notes");
  expect(within(notes).getByText("No notes yet.")).toBeTruthy();

  await userEvent.type(within(notes).getByLabelText("Edit your notes"), "Bring the hydro bill.");
  await userEvent.click(within(notes).getByRole("button", { name: "Save notes" }));
  expect(await screen.findByText("Notes saved.")).toBeTruthy();
  expect(within(notes).getByText("Bring the hydro bill.", { selector: ".pack__notes" })).toBeTruthy(); // on the lined page
  expect(patches).toEqual([{ notes: "Bring the hydro bill." }]);
});

it("leaves a file that couldn't be read out of the exhibits until it's replaced", async () => {
  const { id } = await api("POST /cases", { body: { type: "LTB_T6", title: "No heat", consent: true } });
  for (const name of ["fail-pages.pdf", "lease.pdf"]) {
    const file = new Blob(["%PDF-1.4"], { type: "application/pdf" });
    const link = await api("POST /evidence/upload-url", { body: { caseId: id, fileName: name, contentType: "application/pdf", sizeBytes: file.size, sha256: name } });
    await mock.upload(link.upload, file, name, () => {});
    await api("POST /evidence/:exhibitId/read", { params: { exhibitId: link.exhibitId } });
  }
  renderPack(id);
  const binder = await screen.findByRole("article", { name: "Pack preview" });
  const exhibits = await openSection(binder, "2 Your exhibits", "Your exhibits");
  expect(within(exhibits).getAllByRole("row")).toHaveLength(2); // the header and the one that was read
  expect(exhibits.textContent).toContain("Lease");
  expect(exhibits.textContent).not.toContain("fail-pages");
});

it("leaves out the LTB checklist for a Small Claims case, and gives its facts and help in its own words", async () => {
  const { id } = await api("POST /cases", {
    body: {
      type: "SMALL_CLAIMS",
      title: "Unpaid invoice",
      hearingDate: "2027-03-02",
      details: { plaintiffName: "Sam Rivera Design", defendantName: "Example Renovations Inc.", fileNumber: "SC-26-00001234-0000" },
      consent: true,
    },
  });
  renderPack(id);
  const binder = await screen.findByRole("article", { name: "Pack preview" });
  expect(within(binder).getAllByRole("tab").map((t) => t.getAttribute("aria-label"))).toEqual([
    "Cover",
    "1 Your timeline",
    "2 Your exhibits",
    "3 Your notes",
    "4 Free legal help",
  ]);
  const facts = Array.from(binder.querySelectorAll(".pack-page__facts > div")).map((d) => [d.querySelector("dt")?.textContent, d.querySelector("dd")?.textContent]);
  expect(facts).toEqual([
    ["Trial", "March 2, 2027"],
    ["Court", "Small Claims Court"],
    ["Plaintiff", "Sam Rivera Design"],
    ["Defendant", "Example Renovations Inc."],
    ["Claim number", "SC-26-00001234-0000"],
  ]);
  const help = await openSection(binder, "4 Free legal help", "Free legal help");
  expect(within(help).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    ...SMALL_CLAIMS_HELP.map((h) => `${h.name} (${h.by}): ${h.url} (opens in a new tab)`),
    "Law Society Referral Service (Law Society of Ontario): https://lso.ca/public-resources/finding-a-lawyer-or-paralegal/law-society-referral-service (opens in a new tab)",
  ]);
});

it("prints the cover with the index's numbers as tabs on the edge, and the note at its foot", async () => {
  renderPack(await sampleWithTimelineChecked());
  const binder = await screen.findByRole("article", { name: "Pack preview" });
  const cover = binder.querySelector(".pack-page--cover")!;
  // On paper only, so hidden from screen readers: one tab per section, numbered as the index is
  const edge = cover.querySelector(".pack-page__edge")!;
  expect(edge.getAttribute("aria-hidden")).toBe("true");
  expect(Array.from(edge.querySelectorAll("li")).map((li) => li.textContent)).toEqual(["1", "2", "3", "4", "5"]);
  expect(cover.querySelector(".pack-page__printfoot")?.textContent).toBe(FOOTER_NOTE);
});
