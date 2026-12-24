/** Tests for the shared states: something done, loading, and being offline. */
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { AppBar } from "./frame";
import { CRISIS_LINE } from "../copy";
import { CrisisWords, Loading, Notice, OfflineLine } from "./notices";

const OFFLINE = "You're offline. Your case is safe; practice needs a connection.";

function goOffline(offline: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => !offline });
  act(() => {
    window.dispatchEvent(new Event(offline ? "offline" : "online"));
  });
}

afterEach(() => {
  // Back to jsdom's own value
  delete (navigator as unknown as Record<string, unknown>).onLine;
  vi.useRealTimers();
});

it("keeps each number to call whole at the end of a line, and a link's arrow beside its last word", () => {
  const { container } = render(
    <>
      <CrisisWords text={CRISIS_LINE} />
      <Notice kind="help" title="Free legal help" links={[{ label: "Law Society Referral Service", href: "https://lso.ca/" }, { label: "Legal Aid", href: "tel:211", external: false }]} />
    </>,
  );
  expect(container.querySelector("p")!.textContent).toBe(CRISIS_LINE); // word for word
  expect([...container.querySelectorAll("p .sb-keep")].map((n) => n.textContent)).toEqual(["9-8-8", "9-1-1"]);
  expect([...container.querySelectorAll("a svg")].map((arrow) => arrow.closest(".sb-keep")!.textContent)).toEqual(["Service"]);
  // One box for all the words: on a laptop the link is a flex box, which drops the space between two
  const words = container.querySelector("a")!.firstElementChild!;
  expect(words.textContent).toBe("Law Society Referral Service");
});

it("says something is done politely, with a drawn check and no alert", () => {
  render(
    <Notice kind="done">
      <p>Timeline saved. You can start practising.</p>
    </Notice>,
  );
  const done = screen.getByRole("status");
  expect(done.textContent).toBe("Timeline saved. You can start practising.");
  expect(done.className).toContain("sb-notice--done");
  expect(done.querySelector("svg")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("names what's loading beside a turning page, and after 10 seconds adds that it's still working", () => {
  vi.useFakeTimers();
  render(<Loading>Loading your case</Loading>);
  const line = screen.getByRole("status");
  expect(line.textContent).toBe("Loading your case");
  expect(line.querySelector(".sb-pageturn")?.getAttribute("aria-hidden")).toBe("true");
  act(() => {
    vi.advanceTimersByTime(10_000);
  });
  expect(line.firstChild?.nextSibling?.firstChild?.textContent).toBe("Loading your case");
  expect(screen.getByText("Still working on it.").parentElement?.closest('[role="status"]')).toBe(line); // its own line
  expect(line.getAttribute("aria-atomic")).toBe("false"); // so only that line is read out then
});

it("shows the offline line under the app bar while the device is offline, and clears it when it's back", () => {
  render(
    <MemoryRouter>
      <AppBar title="Round 1" />
    </MemoryRouter>,
  );
  const region = screen.getByRole("status");
  expect(region.textContent).toBe(""); // there, empty, so the line is read out when it appears
  expect(region.previousElementSibling?.className).toContain("sb-appbar");
  goOffline(true);
  expect(region.textContent).toBe(OFFLINE);
  goOffline(false);
  expect(region.textContent).toBe("");
});

it("shows the offline line on its own too", () => {
  goOffline(true);
  render(<OfflineLine />);
  expect(screen.getByRole("status").textContent).toBe(OFFLINE);
});
