import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useEffect, useRef, useState } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { HOME_TITLE, useNewPage, usePageTitle } from "./newPage";

function Page(props: { title: string; name?: string; focusesAnswer?: boolean; late?: boolean }) {
  usePageTitle(props.name ?? null);
  const answer = useRef<HTMLTextAreaElement>(null);
  const [ready, setReady] = useState(!props.late);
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
