import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useEffect, useRef, useState } from "react";
import { Link, MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { HOME_TITLE, useNewPage, usePageTitle, useReturnPlace } from "./newPage";

function Page(props: { title: string; name?: string; focusesAnswer?: boolean; late?: boolean }) {
  usePageTitle(props.name ?? null);
  const navigate = useNavigate();
  const answer = useRef<HTMLTextAreaElement>(null);
  const [ready, setReady] = useState(!props.late);
  useReturnPlace(ready && props.late === true); // as the pages that load first do
  useEffect(() => {
    if (props.focusesAnswer) answer.current?.focus();
    if (props.late) setTimeout(() => setReady(true), 30);
  }, [props.focusesAnswer, props.late]);
  return (
    <main id="main" tabIndex={-1}>
      {ready ? <h1>{props.title}</h1> : <p>Loading</p>}
      {props.focusesAnswer && <textarea ref={answer} aria-label="Your answer" />}
      <Link to="/pack">Get the hearing pack</Link>
      <Link to="/round">Start the round</Link>
      <Link to="/case">Open the case</Link>
      <button onClick={() => navigate(-1)}>Back</button>
      <button onClick={() => navigate(1)}>Forward</button>
    </main>
  );
}

/** A case: its cover and tabs stay, and only the part under them changes */
function Case(props: { tab: string }) {
  return (
    <main id="main" tabIndex={-1}>
      <h1>No heat in Unit 4</h1>
      <div role="tablist">
        <Link to="/cases/7/timeline">Timeline</Link>
        <Link to="/cases/7/practice">Rehearse</Link>
      </div>
      <h2>{props.tab}</h2>
      <Link to="/cases/8/timeline">Another case</Link>
    </main>
  );
}

/** Each screen is its own page, as in the app: nothing of the last one stays */
function Pages() {
  useNewPage();
  return (
    <Routes>
      <Route path="/" element={<Page key="landing" title="Rehearse your hearing out loud." />} />
      <Route path="/pack" element={<Page key="pack" title="Hearing pack" name="Hearing pack" />} />
      <Route path="/round" element={<Page key="round" title="Round 1" name="Round 1" focusesAnswer />} />
      <Route path="/case" element={<Page key="case" title="No heat in Unit 4 (sample case)" name="Your case" late />} />
      <Route path="/cases/:id/timeline" element={<Case tab="Your timeline" />} />
      <Route path="/cases/:id/practice" element={<Case tab="Your rounds" />} />
    </Routes>
  );
}

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Pages />
    </MemoryRouter>,
  );

it("keeps the landing's title, and leaves focus alone on the first page", () => {
  document.title = "";
  renderAt("/");
  expect(document.title).toBe(HOME_TITLE);
  expect(document.activeElement).toBe(document.body);
});

it("names each new page in the tab and moves focus to its heading, so a screen reader reads it", async () => {
  renderAt("/");
  await userEvent.click(screen.getByRole("link", { name: "Get the hearing pack" }));
  const heading = screen.getByRole("heading", { level: 1, name: "Hearing pack" });
  expect(document.title).toBe("Hearing pack | Pro Se");
  // The link that was clicked is gone, so focus would be lost; the heading takes it, outside the tab order
  expect(document.activeElement).toBe(heading);
  expect(heading.tabIndex).toBe(-1);
});

it("takes focus from a footer link to the new page's heading", async () => {
  render(
    <MemoryRouter initialEntries={["/"]}>
      <Pages />
      <footer>
        <Link to="/pack">Pack, from the footer</Link>
      </footer>
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByRole("link", { name: "Pack, from the footer" }));
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Hearing pack" }));
});

it("moves focus to the new page's heading in Safari too, where pressing a link leaves it on the page as a whole", () => {
  renderAt("/cases/7/timeline");
  const main = document.getElementById("main")!;
  main.focus(); // what Safari does, instead of focusing the link
  fireEvent.click(screen.getByRole("link", { name: "Another case" }));
  expect(document.getElementById("main")).toBe(main); // it stays from page to page, so focus isn't lost on the way
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "No heat in Unit 4" }));
});

it("leaves focus alone on the first page even when its effects run twice", () => {
  render(
    <StrictMode>
      <MemoryRouter initialEntries={["/pack"]}>
        <Pages />
      </MemoryRouter>
    </StrictMode>,
  );
  expect(document.title).toBe("Hearing pack | Pro Se");
  expect(document.activeElement).toBe(document.body);
});

it("leaves focus where a page puts it", async () => {
  renderAt("/");
  await userEvent.click(screen.getByRole("link", { name: "Start the round" }));
  expect(document.title).toBe("Round 1 | Pro Se");
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Your answer" }));
});

it("waits for a page that loads first", async () => {
  renderAt("/");
  await userEvent.click(screen.getByRole("link", { name: "Open the case" }));
  const heading = await screen.findByRole("heading", { level: 1, name: "No heat in Unit 4 (sample case)" });
  await vi.waitFor(() => expect(document.activeElement).toBe(heading));
  expect(document.title).toBe("Your case | Pro Se"); // the screen's name, never the case's title
});

describe("where a page opens", () => {
  const page = document.documentElement;
  beforeEach(() => {
    page.scrollTop = 0;
  });

  it("opens a new page at its top, however far down the last one you were", async () => {
    renderAt("/");
    page.scrollTop = 1500;
    await userEvent.click(screen.getByRole("link", { name: "Get the hearing pack" }));
    expect(page.scrollTop).toBe(0);
  });

  it("opens the page you're on at its top again, each time you press its own link", async () => {
    renderAt("/pack");
    for (let press = 0; press < 2; press++) {
      page.scrollTop = 900;
      await userEvent.click(screen.getByRole("link", { name: "Get the hearing pack" }));
      expect(page.scrollTop).toBe(0);
    }
  });

  it("keeps a case's tabs where they are when you change tab, or brings them back if you were below them", async () => {
    renderAt("/cases/7/timeline");
    const tabs = vi.spyOn(screen.getByRole("tablist"), "getBoundingClientRect");
    tabs.mockReturnValue({ top: 120 } as DOMRect);
    page.scrollTop = 80;
    await userEvent.click(screen.getByRole("link", { name: "Rehearse" }));
    expect(page.scrollTop).toBe(80);
    // From far down the page, they come back to the top of the window
    tabs.mockReturnValue({ top: -600 } as DOMRect);
    page.scrollTop = 900;
    await userEvent.click(screen.getByRole("link", { name: "Timeline" }));
    expect(page.scrollTop).toBe(300);
    // Another case is another page
    page.scrollTop = 900;
    await userEvent.click(screen.getByRole("link", { name: "Another case" }));
    expect(page.scrollTop).toBe(0);
  });

  it("leaves the place to the browser when you go back, and on the first page", async () => {
    page.scrollTop = 700; // a reload: the browser has already gone back to where you were
    renderAt("/");
    expect(page.scrollTop).toBe(700);
    await userEvent.click(screen.getByRole("link", { name: "Get the hearing pack" }));
    page.scrollTop = 700; // as the browser sets it on the way back
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    screen.getByRole("heading", { level: 1, name: "Rehearse your hearing out loud." });
    expect(page.scrollTop).toBe(700);
  });

  /** The person scrolls, or the browser does. */
  const scrollTo = (top: number) => {
    page.scrollTop = top;
    window.dispatchEvent(new Event("scroll"));
  };

  it("takes you back to your place on a page that loads first, once it has loaded", async () => {
    const loaded = () => screen.findByRole("heading", { level: 1, name: "No heat in Unit 4 (sample case)" });
    renderAt("/");
    scrollTo(300);
    await userEvent.click(screen.getByRole("link", { name: "Open the case" }));
    await loaded();
    expect(page.scrollTop).toBe(0); // a first visit opens at the top
    scrollTo(620);
    await userEvent.click(screen.getByRole("link", { name: "Get the hearing pack" }));
    // On the way back the page is short while it loads, so the browser can only take you a little way down
    page.scrollTop = 40;
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByText("Loading")).toBeTruthy();
    expect(page.scrollTop).toBe(40);
    await loaded();
    expect(page.scrollTop).toBe(620);
  });

  it("takes you back to the top of such a page if you never moved down it", async () => {
    const loaded = () => screen.findByRole("heading", { level: 1, name: "No heat in Unit 4 (sample case)" });
    renderAt("/");
    await userEvent.click(screen.getByRole("link", { name: "Open the case" }));
    await loaded();
    await userEvent.click(screen.getByRole("link", { name: "Get the hearing pack" }));
    page.scrollTop = 40; // as the browser leaves it
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await loaded();
    expect(page.scrollTop).toBe(0);
  });

  it("doesn't take the browser's own move on the way out for your place", async () => {
    renderAt("/pack");
    await userEvent.click(screen.getByRole("link", { name: "Get the hearing pack" }));
    await userEvent.click(screen.getByRole("link", { name: "Open the case" }));
    await screen.findByRole("heading", { level: 1, name: "No heat in Unit 4 (sample case)" });
    scrollTo(620);
    window.dispatchEvent(new PopStateEvent("popstate")); // the browser's Back, with this page still up
    scrollTo(15);
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await userEvent.click(screen.getByRole("button", { name: "Forward" }));
    await screen.findByRole("heading", { level: 1, name: "No heat in Unit 4 (sample case)" });
    expect(page.scrollTop).toBe(620);
  });
});
