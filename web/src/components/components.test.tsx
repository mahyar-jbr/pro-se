/** Tests for the shared components: roles, names, states and keyboard use. */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { useRef, useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { Upload } from "lucide-react";
import { FOOTER_NOTE } from "../copy";
import { Button } from "./Button";
import { ExhibitItem, ViewExhibit, usableExhibits } from "./casebits";
import { Checkbox, Choice, TextField } from "./fields";
import { ActionBar, AppBar, Footer, Masthead, TabPanel, Tabs } from "./frame";
import { EmptyState, Notice, StatusChip } from "./notices";
import { Dialog, Sheet } from "./overlays";

async function expectAccessible(container: HTMLElement) {
  const result = await axe.run(container, { rules: { "color-contrast": { enabled: false } }, resultTypes: ["violations"] });
  expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

const SECTIONS = [
  { id: "evidence", label: "Evidence", count: 6 },
  { id: "timeline", label: "Timeline", count: 0 },
  { id: "rehearse", label: "Rehearse" },
] as const;
type Section = (typeof SECTIONS)[number]["id"];

function CaseCover() {
  const [tab, setTab] = useState<Section>("timeline");
  return (
    <MemoryRouter>
      <Masthead
        bar={<AppBar back={{ label: "Back to my cases", to: "/cases" }} title="Round 2" subtitle="No heat, Unit 4" />}
        tabs={<Tabs label="Case sections" tabs={SECTIONS} current={tab} onChange={setTab} />}
      >
        <h1 className="sb-masthead__title">No heat, Unit 4</h1>
      </Masthead>
      <TabPanel id={tab}>
        <p>The {tab} page</p>
      </TabPanel>
      <ActionBar note="Rehearsal opens once your timeline looks right.">
        <Button full>Looks right</Button>
      </ActionBar>
      <Footer />
    </MemoryRouter>
  );
}

it("draws the cover, the binder tabs and their panel, the action bar and the footer", async () => {
  const { container } = render(<CaseCover />);
  expect(screen.getByRole("link", { name: "Back to my cases" }).getAttribute("href")).toBe("/cases");
  const tabs = screen.getAllByRole("tab");
  expect(tabs.map((t) => t.textContent)).toEqual(["Evidence6", "Timeline", "Rehearse"]); // a count of 0 shows nothing
  expect(screen.getByRole("tab", { name: "Timeline" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("tabpanel", { name: "Timeline" }).textContent).toBe("The timeline page");
  expect(screen.getByText("Rehearsal opens once your timeline looks right.")).toBeTruthy();
  expect(screen.getByText(FOOTER_NOTE.replaceAll("\u00A0", " "))).toBeTruthy();
  expect(within(screen.getByRole("navigation", { name: "About Pro Se" })).getAllByRole("link")).toHaveLength(3);
  await expectAccessible(container);
});

it("scrolls the tabs to the chosen one where they're wider than the page", async () => {
  // Large text on a small phone: each tab 120px wide, in a strip 200px wide
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const strip = this.closest('[role="tablist"]');
    if (!strip || strip === this) return { left: 0, right: 200 } as DOMRect;
    const left = [...strip.children].indexOf(this) * 120 - strip.scrollLeft;
    return { left, right: left + 120 } as DOMRect;
  });
  try {
    render(<CaseCover />);
    const strip = screen.getByRole("tablist");
    expect(strip.scrollLeft).toBe(40); // Timeline, the second, is whole
    screen.getByRole("tab", { name: "Timeline" }).focus();
    await userEvent.keyboard("{End}");
    expect(strip.scrollLeft).toBe(160);
    await userEvent.keyboard("{Home}");
    expect(strip.scrollLeft).toBe(0);
  } finally {
    vi.restoreAllMocks();
  }
});

it("moves between tabs with the arrow keys, Home and End, and only the chosen tab is in the Tab order", async () => {
  render(<CaseCover />);
  const user = userEvent.setup();
  const tab = (name: string) => screen.getByRole("tab", { name: new RegExp(`^${name}`) });
  expect(tab("Timeline").tabIndex).toBe(0);
  expect(tab("Evidence").tabIndex).toBe(-1);
  tab("Timeline").focus();
  await user.keyboard("{ArrowRight}");
  expect(document.activeElement).toBe(tab("Rehearse"));
  expect(tab("Rehearse").getAttribute("aria-selected")).toBe("true");
  await user.keyboard("{ArrowRight}"); // wraps around
  expect(document.activeElement).toBe(tab("Evidence"));
  await user.keyboard("{End}");
  expect(document.activeElement).toBe(tab("Rehearse"));
  await user.keyboard("{Home}");
  expect(document.activeElement).toBe(tab("Evidence"));
  await user.keyboard("{ArrowLeft}");
  expect(screen.getByRole("tabpanel").textContent).toBe("The rehearse page");
});

it("shows a busy button as busy, and cross-fades a changed label", () => {
  const { rerender } = render(<Button>Save notes</Button>);
  expect(screen.getByRole("button").querySelector(".sb-btn__label--swap")).toBeNull();
  rerender(<Button loading>Saving…</Button>);
  const busy = screen.getByRole("button", { name: "Saving…" });
  expect(busy.getAttribute("aria-busy")).toBe("true");
  expect((busy as HTMLButtonElement).disabled).toBe(true);
  expect(busy.querySelector(".sb-spinner")?.getAttribute("aria-hidden")).toBe("true");
  expect(busy.querySelector(".sb-btn__label--swap")).toBeTruthy();
});

it("ties a field's hint, count and error to it, and marks it invalid", async () => {
  const { container } = render(
    <>
      <TextField label="Short title" hint="Just for you." count="0 of 80 characters" error="Give your case a short title." />
      <Checkbox label="I understand" description="Your files are private." error='Tick "I understand" to go on.' />
    </>,
  );
  const field = screen.getByLabelText("Short title");
  expect(field.getAttribute("aria-invalid")).toBe("true");
  const described = (field.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent);
  expect(described).toEqual(["Just for you.", "Give your case a short title.", "0 of 80 characters"]);
  const box = screen.getByRole("checkbox", { name: "I understand" });
  expect(box.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByRole("checkbox", { description: /Your files are private./ })).toBe(box);
  await expectAccessible(container);
});

it("asks one question as large options over real radios, and skips options that aren't ready", async () => {
  const picked: string[] = [];
  function Question() {
    const [value, setValue] = useState<"t6" | "sc" | null>(null);
    return (
      <Choice
        legend="What kind of hearing?"
        options={[
          { value: "t6", label: "Repairs (Form T6)" },
          { value: "sc", label: "Small Claims (coming later)", disabled: true },
        ]}
        value={value}
        onChange={(v) => {
          picked.push(v);
          setValue(v);
        }}
      />
    );
  }
  const { container } = render(<Question />);
  const group = screen.getByRole("group", { name: "What kind of hearing?" });
  expect(within(group).getAllByRole("radio")).toHaveLength(2);
  expect((screen.getByRole("radio", { name: "Small Claims (coming later)" }) as HTMLInputElement).disabled).toBe(true);
  await userEvent.click(screen.getByText("Repairs (Form T6)"));
  expect((screen.getByRole("radio", { name: "Repairs (Form T6)" }) as HTMLInputElement).checked).toBe(true);
  expect(picked).toEqual(["t6"]);
  await expectAccessible(container);
});

it("opens a sheet with focus inside, and closes it with Escape or the scrim", async () => {
  function WithSheet() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Add a file</Button>
        <Sheet title="Add a file" open={open} onClose={() => setOpen(false)}>
          <Button variant="secondary">Choose a photo</Button>
        </Sheet>
      </>
    );
  }
  const { container } = render(<WithSheet />);
  const opener = screen.getByRole("button", { name: "Add a file" });
  await userEvent.click(opener);
  const sheet = screen.getByRole("dialog", { name: "Add a file" });
  expect(document.activeElement).toBe(within(sheet).getByRole("button", { name: "Choose a photo" }));
  expect(document.body.style.overflow).toBe("hidden");
  await expectAccessible(container);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(opener);
  expect(document.body.style.overflow).toBe("");

  await userEvent.click(opener);
  await userEvent.click(container.ownerDocument.querySelector(".sb-scrim") as HTMLElement);
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it.each([
  ["lets go of focus", false],
  ["leaves focus where it has gone", true],
])("a sheet that opened by itself %s as it closes", async (_, movedOn) => {
  function ByItself() {
    const [open, setOpen] = useState(true);
    const next = useRef<HTMLButtonElement>(null);
    const close = () => {
      setOpen(false);
      if (movedOn) next.current?.focus();
    };
    return (
      <>
        <button ref={next}>Next</button>
        <Sheet title="Your practice is paused" open={open} onClose={close}>
          <Button onClick={close}>Keep practising</Button>
        </Sheet>
      </>
    );
  }
  render(<ByItself />);
  const button = screen.getByRole("button", { name: "Keep practising" });
  expect(document.activeElement).toBe(button);
  await userEvent.click(button);
  expect(screen.getByRole("dialog")).toBeTruthy(); // still on its way out
  expect(document.activeElement).toBe(movedOn ? screen.getByRole("button", { name: "Next" }) : document.body);
});

it("keeps a destructive dialog open on a scrim tap; only its buttons or Escape close it", async () => {
  function WithDialog() {
    const [open, setOpen] = useState(true);
    return (
      <Dialog alert title="Delete this case?" open={open} onClose={() => setOpen(false)} actions={<Button onClick={() => setOpen(false)}>Keep my case</Button>}>
        <p>This can't be undone.</p>
      </Dialog>
    );
  }
  render(<WithDialog />);
  const dialog = screen.getByRole("alertdialog", { name: "Delete this case?" });
  expect(screen.getByRole("alertdialog", { description: "This can't be undone." })).toBe(dialog);
  await userEvent.click(document.querySelector(".sb-scrim") as HTMLElement);
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

it("draws notices, chips and empty states with their roles, words and hidden icons", async () => {
  const { container } = render(
    <>
      <Notice kind="help" title="Free legal help" links={[{ label: "Law Society Referral Service", href: "https://lso.ca/" }]}>
        <p>These free services can help.</p>
      </Notice>
      <Notice kind="error" title="Your answer wasn't sent">
        <p>Check your connection, then try again.</p>
      </Notice>
      <StatusChip tone="working">Reading…</StatusChip>
      <StatusChip tone="done">Read</StatusChip>
      <EmptyState icon={<Upload className="sb-icon" />} title="No files yet" action={<Button variant="secondary">Add a file</Button>}>
        <p>Add photos, screenshots or PDFs, up to 10.</p>
      </EmptyState>
    </>,
  );
  expect(screen.getByRole("region", { name: "Free legal help" })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("Your answer wasn't sent");
  const link = screen.getByRole("link", { name: /^Law Society Referral Service/ });
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.textContent).toBe("Law Society Referral Service (opens in a new tab)");
  expect(screen.getByText("Reading…").querySelector(".sb-spinner")?.getAttribute("aria-hidden")).toBe("true");
  expect(screen.getByRole("heading", { name: "No files yet" })).toBeTruthy();
  for (const svg of container.querySelectorAll("svg")) expect(svg.getAttribute("aria-hidden")).toBe("true");
  await expectAccessible(container);
});

it("counts the answer time over the limit without stopping anyone, and names the mic for its state", async () => {
  const { AnswerDock } = await import("./round");
  const noop = () => {};
  const dock = (state: "ready" | "opening" | "listening", left: number) => (
    <AnswerDock
      state={state}
      mode="voice"
      answering="Your answer to the adjudicator"
      timeLimitSec={60}
      timeLeftSec={left}
      budget={null}
      canUseMic
      value=""
      onChange={noop}
      onSend={noop}
      onMic={noop}
      onSkip={noop}
      onToggleMode={noop}
    />
  );
  const { rerender } = render(dock("ready", 60));
  expect(screen.getByRole("timer").getAttribute("aria-label")).toBe("1:00 left");
  expect(screen.getByRole("button", { name: "Start answering" }).getAttribute("aria-pressed")).toBe("false");
  rerender(dock("opening", 60)); // tapped, but the browser doesn't listen yet: nothing says that it does
  expect(screen.getByRole("button", { name: "Start answering" }).getAttribute("aria-busy")).toBe("true");
  expect(screen.queryByText(/Listening|Tap the mic/)).toBeNull();
  rerender(dock("listening", -12));
  expect(screen.getByRole("timer").textContent).toBe("+0:12over");
  expect(screen.getByRole("timer").getAttribute("aria-label")).toBe("0:12 over the 1:00 limit");
  expect(screen.getByRole("timer").className).toContain("sb-dock__time--over"); // the ochre pill, never red
  expect(screen.getByRole("button", { name: "Stop and send your answer" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText("Listening. Tap again when you're done.")).toBeTruthy();
});

it("shows a file on its way as the state it's in: faded while uploading, under the highlighter while read, grey when it failed", () => {
  const { container, rerender } = render(
    <ul>
      <ExhibitItem kind="photo" title="thermostat.jpg" status={{ tone: "working", text: "Uploading…" }} state="uploading" />
    </ul>,
  );
  const item = () => container.querySelector("li")!;
  expect(item().className).toContain("sb-file--uploading");
  rerender(
    <ul>
      <ExhibitItem kind="photo" title="thermostat.jpg" status={{ tone: "working", text: "Reading…" }} state="reading" />
    </ul>,
  );
  expect(item().className).toContain("sb-file--reading");
  rerender(
    <ul>
      <ExhibitItem
        kind="pdf"
        title="Hydro bill"
        status={{ tone: "alert", text: "Couldn't read" }}
        state="failed"
        failed={{ text: "Couldn't be read", action: <button type="button">Try again</button> }}
      />
    </ul>,
  );
  expect(item().className).toContain("sb-file--failed");
  expect(item().textContent).toContain("Couldn't be read");
  // A file waiting to be read isn't grey: it hasn't failed
  rerender(
    <ul>
      <ExhibitItem kind="pdf" title="Hydro bill" status={{ tone: "neutral", text: "Uploaded" }} failed={{ text: "Not read yet", action: null }} />
    </ul>,
  );
  expect(item().className).not.toMatch(/sb-file--(failed|reading|uploading)/);
});

it("opens an exhibit's file in a new tab: the sample's at once, a person's own through the app, and nothing where there's no file", () => {
  const link = () => screen.getByRole("link", { name: "View exhibit 2 (opens in a new tab)" });
  const { container, rerender } = render(<ViewExhibit caseId="case-1" exhibit={{ number: 2, fileUrl: "/sample/exhibit-2.png" }} />);
  expect(link().textContent).toBe("View");
  expect(link().getAttribute("href")).toBe("/sample/exhibit-2.png");
  expect(link().getAttribute("target")).toBe("_blank");
  expect(link().getAttribute("rel")).toBe("noreferrer");

  // A row of the timeline puts the exhibit's sticker in the link
  const sticker = <span>Exhibit 2</span>;
  rerender(
    <ViewExhibit caseId="case-1" exhibit={{ number: 2, fileUrl: "https://files.example.test/a-file?signed=1" }}>
      {sticker}
    </ViewExhibit>,
  );
  expect(link().textContent).toBe("View Exhibit 2"); // the words of its name, for voice control
  expect(link().getAttribute("href")).toBe("/cases/case-1/exhibits/2"); // it asks for a fresh link there
  expect(link().getAttribute("rel")).toBe("opener"); // so its tab starts with this tab's sign-in
  expect(container.innerHTML).not.toContain("signed="); // the link that runs out isn't on the page

  rerender(
    <ViewExhibit caseId="case-1" exhibit={{ number: 2 }}>
      {sticker}
    </ViewExhibit>,
  );
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText("Exhibit 2")).toBeTruthy();
});

it("lights the room for how the round feels, and says waiting and paused in its name", async () => {
  const { HearingRoom } = await import("./round");
  const room = (mood: "yourturn" | "thinking" | "hushed" | "care" | null, speaking: "adjudicator" | null = null) => (
    <HearingRoom speaking={speaking} listening={false} voice={speaking !== null} lit mood={mood} />
  );
  const { container, rerender } = render(room("yourturn"));
  const root = () => container.querySelector(".sb-room")!;
  expect(root().className).toContain("sb-room--mood-yourturn");
  expect(root().querySelector(".sb-room__focus")).not.toBeNull(); // the light follows the voice
  expect(screen.getByRole("img", { name: "The hearing room in morning light." })).toBeTruthy();
  rerender(room("thinking"));
  expect(screen.getByRole("img", { name: "The hearing room in morning light. Getting the reply…" })).toBeTruthy();
  rerender(room(null, "adjudicator"));
  expect(root().getAttribute("data-speaking")).toBe("adjudicator");
  expect(screen.getByRole("img", { name: "The hearing room in morning light. The adjudicator is speaking." })).toBeTruthy();
  rerender(room("hushed"));
  expect(screen.getByRole("img", { name: "The hearing room in morning light. The round is paused." })).toBeTruthy();
  rerender(room("care"));
  expect(root().className).toContain("sb-room--mood-care");
  expect(screen.getByRole("img", { name: "The hearing room in morning light. The round is paused." })).toBeTruthy();

  // Before a round the room has no moods and no focus: only the empty seats and yours
  rerender(<HearingRoom speaking={null} listening={false} lit empty mood="yourturn" />);
  expect(root().className).not.toContain("sb-room--mood");
  expect(root().querySelector(".sb-room__focus")).toBeNull();
});

it("keeps the name cards above the room's light, so each keeps its own colours whoever speaks", async () => {
  const { HearingRoom } = await import("./round");
  const { container, rerender } = render(<HearingRoom speaking="adjudicator" listening={false} voice lit />);
  const art = () => container.querySelector(".sb-room__art")!;
  const layers = () => [...art().children].map((el) => el.getAttribute("class"));
  const names = () => [...container.querySelectorAll(".sb-room__names > .sb-room__placard")].map((el) => el.textContent);
  // Painted after the focus, the beams and the shading, and outside the stage those lie over
  expect(layers().indexOf("sb-room__names")).toBeGreaterThan(layers().indexOf("sb-room__vignette"));
  expect(container.querySelector(".sb-room__stage .sb-room__placard")).toBeNull();
  expect(names()).toEqual(["Landlord's rep", "Adjudicator", "You"]);
  // Before a round, only your card
  rerender(<HearingRoom speaking={null} listening={false} lit empty />);
  expect(names()).toEqual(["You"]);
});

it("keeps a mark, a date's or an exhibit's, and the full stop or comma after it on one line", async () => {
  const { Marked } = await import("./round");
  const said = "On November 3, 2026, I texted him. That's Exhibit 1. His reply is Exhibit 2, then the photo. The heat came back on December 14.";
  const { container } = render(
    <p>
      <Marked text={said} />
    </p>,
  );
  const kept = Array.from(container.querySelectorAll(".sb-keep")).map((k) => k.textContent);
  expect(kept).toEqual(["November 3, 2026,", "Exhibit 1.", "Exhibit 2,", "December 14."]);
  expect(container.textContent).toBe(said);
});

it("lets a long date run on to the next line, and keeps a shorter one whole", async () => {
  const { Marked } = await import("./round");
  const { container } = render(
    <p>
      <Marked text="On November 17, 2026 I wrote, and on the twenty-seventh of november 2026 they came." fresh />
    </p>,
  );
  const marks = [...container.querySelectorAll("mark")].map((m) => [m.textContent, m.classList.contains("date-mark--long"), m.classList.contains("date-mark--fresh")]);
  expect(marks).toEqual([
    ["November 17, 2026", false, true],
    ["twenty-seventh of november 2026", true, true],
  ]);
});

it("hangs each part by its icon, and brings a new part's card for three seconds with its words read out", async () => {
  vi.useFakeTimers();
  try {
    const { PhaseTrack } = await import("./round");
    const { rerender } = render(<PhaseTrack phase="roll_call" />);
    const parts = screen.getByRole("navigation", { name: "Parts of the hearing" });
    const item = (name: string) => within(within(parts).getByRole("list")).getByText(name).closest("li")!;
    // Every part has its divider icon, hidden from screen readers; the current one is the step, with who has the floor
    expect(parts.querySelectorAll("li > svg")).toHaveLength(6);
    for (const icon of parts.querySelectorAll("li > svg")) expect(icon.getAttribute("aria-hidden")).toBe("true");
    expect(item("Roll call").getAttribute("aria-current")).toBe("step");
    expect(item("Roll call").textContent).toContain("The adjudicator confirms the file, the address and who is there.");
    // The first part brings no card: the round's start is its own moment
    expect(document.querySelector(".sb-partcard")).toBeNull();
    const live = within(parts).getByRole("status");
    expect(live.textContent).toBe("");

    rerender(<PhaseTrack phase="applicant_case" />);
    expect(item("Roll call").textContent).toBe("Roll call, done"); // ticked, in words too
    expect(item("Tenant's side").getAttribute("aria-current")).toBe("step");
    const card = document.querySelector(".sb-partcard")!;
    expect(card.getAttribute("aria-hidden")).toBe("true"); // for the eye; the live region says it once
    expect(card.textContent).toContain("Tenant's side");
    expect(live.textContent).toBe("Tenant's side. You explain the problem. The adjudicator asks one question at a time.");

    act(() => vi.advanceTimersByTime(3000));
    expect(document.querySelector(".sb-partcard")?.className).toContain("sb-partcard--folding");
    expect(live.textContent).toBe("");
    act(() => vi.advanceTimersByTime(200));
    expect(document.querySelector(".sb-partcard")).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

describe("a new part's card on a phone", () => {
  // jsdom has no layout, so these stand in for it: the card 90px under the track's top, or at the window's top edge once
  // it's pinned there; 110px tall whole and 60px with only its name
  let trackAt = { top: 0, bottom: 0 };
  let lines: { from?: number; first: number; newest: number } = { first: 0, newest: 0 };
  let style: HTMLStyleElement;
  beforeEach(() => {
    vi.useFakeTimers();
    style = document.head.appendChild(document.createElement("style"));
    style.textContent = ".sb-partcard { top: 90px } .sb-partcard[data-pinned] { top: 0px }";
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => trackAt as DOMRect);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.size === "name" ? 60 : 110;
    });
  });
  afterEach(() => {
    style.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function newPart(at: typeof trackAt, over: typeof lines) {
    [trackAt, lines] = [at, over];
    const { PhaseTrack } = await import("./round");
    const newLines = () => ({ from: 0, ...lines });
    const { rerender } = render(<PhaseTrack phase="roll_call" newLines={newLines} />);
    rerender(<PhaseTrack phase="applicant_case" newLines={newLines} />);
    act(() => vi.advanceTimersByTime(20)); // the next frame, once the record has moved
    return document.querySelector<HTMLElement>(".sb-partcard")!;
  }
  const place = (card: HTMLElement) => `${card.hasAttribute("data-pinned") ? "window" : "track"}, ${card.dataset.size}`;
  const inView = { top: 20, bottom: 60 };
  const away = { top: -340, bottom: -300 };

  it.each([
    ["hangs from the track while that's in view", inView, { first: 400, newest: 500 }, "track, whole"],
    ["hangs from the window once the cover has scrolled away", away, { first: 200, newest: 300 }, "window, whole"],
    ["shows only the part's name where the rest would cover the new lines", away, { first: 100, newest: 300 }, "window, name"],
    ["still names the part where it can only clear the newest line", away, { first: -40, newest: 90 }, "window, name"],
    ["stays away where even the name would cover the newest line", away, { first: -40, newest: 50 }, "window, none"],
  ])("%s", async (_what, at, over, expected) => {
    expect(place(await newPart(at, over))).toBe(expected);
  });

  it("follows the page while it's up, only ever getting smaller, and is still said once", async () => {
    const card = await newPart(away, { first: 200, newest: 300 });
    const live = screen.getByRole("status");
    const said = live.textContent;
    const scroll = (at: typeof trackAt, over: typeof lines) => {
      [trackAt, lines] = [at, over];
      window.dispatchEvent(new Event("scroll"));
      return place(card);
    };
    expect(scroll(away, { first: 100, newest: 300 })).toBe("window, name"); // a new line came in under it
    expect(scroll(away, { first: 400, newest: 500 })).toBe("window, name"); // room again, but no flicker
    expect(scroll(inView, { first: 400, newest: 500 })).toBe("track, name"); // scrolled back up to the cover
    expect(live.textContent).toBe(said);
    expect(said).toBe("Tenant's side. You explain the problem. The adjudicator asks one question at a time.");
  });

  it("hangs from under the round's bar while that stays at the window's top", async () => {
    const underTheBar = { top: 10, bottom: 50 };
    const card = await newPart(underTheBar, { from: 56, first: 200, newest: 300 });
    expect(place(card)).toBe("window, whole"); // the track is in the window, but behind the bar
    expect(card.style.getPropertyValue("--view-top")).toBe("56px");
  });

  it("stays at the top of the view when an iPhone's keyboard slides it down the window", async () => {
    const view = Object.assign(new EventTarget(), { offsetTop: 180 });
    vi.stubGlobal("visualViewport", view);
    const card = await newPart({ top: 60, bottom: 100 }, { first: 400, newest: 500 });
    expect(place(card)).toBe("window, whole"); // the track is in the window, but above what can be seen
    expect(card.style.getPropertyValue("--view-top")).toBe("180px");
    view.offsetTop = 0;
    view.dispatchEvent(new Event("scroll"));
    expect(place(card)).toBe("track, whole");
  });
});

it.each([
  ["keeps its words while it hangs only over the record's empty top", 130, undefined],
  ["shows only the part's name where the list is too short for them", 131, "name"],
])("a new part's card on a laptop %s", async (_what, card, size) => {
  // jsdom has no layout, so this stands in for it: a list 106px tall, and the card with its words
  const heights = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.className === "sb-partcard" ? card : 106;
  });
  const { PhaseTrack } = await import("./round");
  const { rerender } = render(<PhaseTrack phase="roll_call" />);
  rerender(<PhaseTrack phase="applicant_case" />);
  expect(document.querySelector<HTMLElement>(".sb-partcard")!.dataset.size).toBe(size);
  heights.mockRestore();
});

it("on Before you start, lists the parts with none under way and no card", async () => {
  const { PhaseTrack } = await import("./round");
  render(<PhaseTrack phase="roll_call" before />);
  const parts = screen.getByRole("navigation", { name: "Parts of the hearing" });
  expect(parts.querySelector("[aria-current]")).toBeNull();
  expect(parts.textContent).not.toContain("The adjudicator confirms the file");
  expect(document.querySelector(".sb-partcard")).toBeNull();
});

it("draws the part's moment over the room, and a new one when the part changes", async () => {
  const { HearingRoom } = await import("./round");
  const { container, rerender } = render(<HearingRoom speaking="adjudicator" listening={false} lit moment="roll-call" />);
  const moment = () => container.querySelector(".sb-room__moment");
  expect(moment()?.getAttribute("src")).toBe("/art/room/moment-roll-call.svg");
  expect(moment()?.getAttribute("alt")).toBe(""); // inside the room's picture, which has the words
  const first = moment();
  rerender(<HearingRoom speaking="user" listening={false} lit moment="tenant" />);
  expect(moment()?.getAttribute("src")).toBe("/art/room/moment-tenant.svg");
  expect(moment()).not.toBe(first); // a fresh layer, so it pops in
  rerender(<HearingRoom speaking="user" listening={false} lit />);
  expect(moment()).toBeNull();
});

it("leaves the site footer off a round, so the answer dock rests at the foot of the screen", async () => {
  const { Layout } = await import("./Layout");
  const at = (path: string) => (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Layout cover />}>
          <Route path="cases/:id/rehearse" element={<p>The round</p>} />
          <Route path="cases/:id/practice" element={<p>Rehearse</p>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
  const { unmount } = render(at("/cases/c-1/rehearse"));
  expect(screen.getByText("The round")).toBeTruthy();
  expect(screen.queryByRole("contentinfo")).toBeNull();
  unmount();
  render(at("/cases/c-1/practice"));
  expect(within(screen.getByRole("contentinfo")).getByText(FOOTER_NOTE.replaceAll("\u00A0", " "))).toBeTruthy(); // the binder's pages keep it
});

it("begins a round from the empty desks: low, then lit, then everyone settling in", async () => {
  const { HearingRoom } = await import("./round");
  const room = (begin?: "dim" | "lit" | "settle") => <HearingRoom speaking={null} listening={false} lit begin={begin} />;
  const { container, rerender } = render(room("dim"));
  const root = () => container.querySelector(".sb-room")!;
  const empty = () => container.querySelectorAll(".sb-room__seat--empty").length;
  const people = () => container.querySelectorAll(".sb-room__seat--adjudicator, .sb-room__seat--other").length;
  expect(root().getAttribute("data-begin")).toBe("dim");
  expect(screen.getByRole("img", { name: "The hearing room in morning light. The seats are still empty." })).toBeTruthy();
  // Both the empty desks and the people are drawn, so one crossfades into the other without a flicker
  expect([empty(), people()]).toEqual([2, 4]);
  rerender(room("lit"));
  expect(screen.getByRole("img", { name: "The hearing room in morning light. The seats are still empty." })).toBeTruthy();
  rerender(room("settle"));
  expect(screen.getByRole("img", { name: "The hearing room in morning light." })).toBeTruthy();
  expect([empty(), people()]).toEqual([2, 4]);
  rerender(room());
  expect(root().hasAttribute("data-begin")).toBe(false);
  expect([empty(), people()]).toEqual([0, 4]); // up: the empty desks are gone
});

it("leaves a file that couldn't be read out of the exhibits a hearing uses, in number order", () => {
  const ex = (number: number, status: "uploaded" | "read" | "failed") => ({ id: `ex-${number}`, number, title: `File ${number}`, status });
  const all = [ex(3, "read"), ex(1, "failed"), ex(4, "uploaded"), ex(2, "read")];
  expect(usableExhibits(all).map((x) => x.number)).toEqual([2, 3, 4]);
  expect(all.map((x) => x.number)).toEqual([3, 1, 4, 2]); // the case's own list is left as it was
});
