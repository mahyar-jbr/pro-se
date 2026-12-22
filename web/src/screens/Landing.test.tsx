/** Tests for the landing page. */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthProvider } from "../auth/AuthContext";
import { createMockAuth } from "../auth/mockAuth";
import { MemoryRouter, Route, Routes, useParams } from "react-router";
import { MESSAGES, configureApi } from "../api/client";
import { createMockFetch } from "../api/mock";
import { Layout } from "../components/Layout";
import { FOOTER_NOTE } from "../copy";
import { Landing } from "./Landing";
import { OpenSample } from "./OpenSample";

function CaseStandIn() {
  const { id } = useParams();
  return <p>Case {id}</p>;
}

function renderLanding() {
  return render(
    <AuthProvider client={createMockAuth()}>
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Landing />} />
            <Route path="sample" element={<OpenSample />} />
            <Route path="cases/:id" element={<CaseStandIn />} />
            <Route path="cases" element={<p>My cases</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

let calls: string[];

beforeEach(() => {
  localStorage.clear();
  calls = [];
  const mock = createMockFetch({ delayMs: 0 });
  configureApi({
    baseUrl: "/api",
    getAuthToken: async () => null,
    fetch: (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`);
      return mock(input, init);
    },
  });
});

it("shows the headline, the lines we hold and the footer note", () => {
  renderLanding();
  expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Rehearse your hearing out loud.");
  expect(screen.getByText("For people in Ontario, Canada, who are going to a hearing without a lawyer.")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Practice, never advice" })).toBeTruthy();
  expect(screen.getByText(FOOTER_NOTE.replaceAll("\u00A0", " "))).toBeTruthy();
});

it("wakes the backend as it loads", async () => {
  renderLanding();
  await waitFor(() => expect(calls).toContain("GET /api/health"));
});

it("opens the sample case with no account, through a real link", async () => {
  renderLanding();
  const link = screen.getAllByRole("link", { name: "Try the sample case" })[0]!;
  expect(link.getAttribute("href")).toBe("/sample");
  await userEvent.click(link);
  expect(await screen.findByText(/^Case 00000000-/)).toBeTruthy();
  expect(calls.filter((c) => c === "POST /api/guest")).toHaveLength(1);
});

it("says plainly when the sample case can't open, and tries again", async () => {
  let down = true;
  const mock = createMockFetch({ delayMs: 0 });
  configureApi({
    fetch: async (input, init) => {
      if (down && init?.method === "POST") throw new TypeError("Failed to fetch");
      return mock(input, init);
    },
  });
  renderLanding();
  await userEvent.click(screen.getAllByRole("link", { name: "Try the sample case" })[0]!);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("The sample case didn't open");
  expect(alert.textContent).toContain(MESSAGES.network);
  expect(screen.getByRole("link", { name: "Go to the start" })).toBeTruthy();

  down = false;
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(/^Case 00000000-/)).toBeTruthy();
});

it("shows the lines we hold, how it works, and where to find free legal help", () => {
  renderLanding();
  const lines = screen.getByRole("region", { name: "The lines we hold" });
  expect(Array.from(lines.querySelectorAll("h3")).map((h) => h.textContent)).toEqual([
    "Practice, never advice",
    "Clarity, not case strength",
    "Private by default",
  ]);
  expect(within(screen.getByRole("region", { name: "How it works" })).getAllByRole("listitem")).toHaveLength(4);
  const help = screen.getByRole("region", { name: "Need advice about your case?" });
  expect(within(help).getAllByRole("link")).toHaveLength(4);
  // Small Claims gets the hotline the AI's referral names too
  expect(within(help).getByRole("link", { name: /Free legal advice by phone, for Small Claims/ }).getAttribute("href")).toBe(
    "https://www.probonoontario.org/",
  );
});

it("draws each step and each line, with no score number standing alone in How it works", () => {
  renderLanding();
  const steps = within(screen.getByRole("heading", { name: "How it works" }).closest("section")!).getAllByRole("listitem");
  expect(steps.map((li) => li.querySelector("img")?.getAttribute("src"))).toEqual([
    "/art/spots/notice.svg",
    "/art/spots/evidence.svg",
    "/art/spots/rehearse.svg",
    "/art/spots/clarity.svg",
  ]);
  // A score on its own reads like a grade: the only bare numbers are the tabs, 1 to 4
  const bare = steps.flatMap((li) => [...li.querySelectorAll("*")].filter((el) => /^\s*\d+\s*$/.test(el.textContent ?? "")));
  expect(bare.map((el) => [el.className, el.textContent])).toEqual([1, 2, 3, 4].map((n) => ["landing-step__tab", String(n)]));
  expect(steps[3]!.querySelector("p")?.textContent).not.toMatch(/\d/);
  const lines = screen.getByRole("heading", { name: "The lines we hold" }).closest("section")!;
  expect([...lines.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
    "/art/spots/help.svg",
    "/art/spots/ruler.svg",
    "/art/spots/private.svg",
  ]);
  // Drawings and the crowd are decorative: the words beside them say the same
  for (const img of document.querySelectorAll("img")) expect(img.getAttribute("alt")).toBe("");
  expect(document.querySelector(".crowd")?.getAttribute("aria-hidden")).toBe("true");
  expect(document.querySelectorAll(".crowd img")).toHaveLength(7);
});

it("sends Start my own to My cases", async () => {
  renderLanding();
  await userEvent.click(screen.getByRole("link", { name: "Start my own" }));
  expect(await screen.findByText("My cases")).toBeTruthy();
});

/** An IntersectionObserver the test drives: `show` says an element came on screen or left it. */
class FakeWatch {
  static all: FakeWatch[] = [];
  targets: Element[] = [];
  constructor(private readonly callback: IntersectionObserverCallback) {
    FakeWatch.all.push(this);
  }
  observe(el: Element) {
    this.targets.push(el);
  }
  unobserve() {}
  disconnect() {
    this.targets = [];
  }
  takeRecords() {
    return [];
  }
  show(el: Element, onScreen: boolean) {
    this.callback([{ target: el, isIntersecting: onScreen } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
  static watching(el: Element) {
    return FakeWatch.all.find((w) => w.targets.includes(el));
  }
}

describe("the lit room and the proof card", () => {
  function motion(reduce: boolean) {
    FakeWatch.all = [];
    vi.stubGlobal("IntersectionObserver", FakeWatch);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("reduced-motion") ? reduce : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  }
  afterEach(() => vi.unstubAllGlobals());

  it("gives the wide and square loops their own keys, so a theme change can't mix them up", () => {
    motion(false);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      renderLanding();
      expect(errors.mock.calls.filter((call) => String(call[0]).includes("same key"))).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  it("shows the room's still first, and plays its loop only while it's on screen", () => {
    motion(false);
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    renderLanding();
    const room = document.querySelector(".landing-hero__room")!;
    expect(room.getAttribute("aria-hidden")).toBe("true"); // the words say it all
    expect(room.querySelector("img")!.getAttribute("src")).toBe("/art/scenes/hero-phone-720.webp");
    expect(room.querySelector("source")!.getAttribute("srcset")).toBe("/art/scenes/hero-1280.webp 1280w, /art/scenes/hero-2560.webp 2560w");
    const loops = [...room.querySelectorAll("video")];
    expect(loops.map((v) => [v.getAttribute("preload"), v.muted, v.autoplay])).toEqual([
      ["none", true, false],
      ["none", true, false],
    ]);

    const square = loops[1]!;
    const watch = FakeWatch.watching(square)!;
    expect(play).not.toHaveBeenCalled();
    act(() => watch.show(square, true));
    expect(play).toHaveBeenCalledTimes(1);
    act(() => watch.show(square, false));
    expect(pause).toHaveBeenCalled();
  });

  it("never loads the loop with reduced motion, and shows the marks as they are", () => {
    motion(true);
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    renderLanding();
    for (const video of document.querySelectorAll("video")) expect(FakeWatch.watching(video)).toBeUndefined();
    expect(play).not.toHaveBeenCalled();
    expect(document.querySelector(".landing-proof")!.classList.contains("landing-proof--still")).toBe(true);
  });

  it("proves How it works' line with a round's two turns, marked once when the card is first seen", () => {
    motion(false);
    renderLanding();
    const how = screen.getByRole("region", { name: "How it works" });
    const proof = within(how).getByRole("figure", { name: "What a practice round looks like" });
    expect(proof.compareDocumentPosition(within(how).getByRole("list")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // before step 1
    expect(proof.querySelector("mark.date-mark")?.textContent).toBe("November 3");
    expect(proof.querySelector(".exhibit-tab")?.textContent).toBe("Exhibit 1");

    expect(proof.classList.contains("landing-proof--waiting")).toBe(true);
    const watch = FakeWatch.watching(proof)!;
    act(() => watch.show(proof, true));
    expect(proof.classList.contains("landing-proof--seen")).toBe(true);
    expect(FakeWatch.watching(proof)).toBeUndefined(); // once: it stops watching
  });
});

it("shows the pack ready by the door in the closing band, as decoration that loads late", () => {
  renderLanding();
  expect(screen.getByText("Lawyers practise before a hearing.").textContent).toBe(
    "Lawyers practise before a hearing. People who go alone deserve the same.",
  );
  const pack = document.querySelector(".ring__pack")!;
  expect(pack.getAttribute("alt")).toBe(""); // the band's words carry it
  expect(pack.getAttribute("loading")).toBe("lazy"); // far below the fold
  expect(pack.getAttribute("srcset")).toBe("/art/scenes/pack-800.webp 800w, /art/scenes/pack-1600.webp 1600w");
});
