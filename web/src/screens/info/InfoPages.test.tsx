/** Tests for the How it works, Free legal help and Privacy pages. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthProvider } from "../../auth/AuthContext";
import { createMockAuth } from "../../auth/mockAuth";
import { MemoryRouter } from "react-router";
import { App } from "../../App";
import { configureApi } from "../../api/client";
import { createMockFetch } from "../../api/mock";
import { CRISIS_LINE, LEGAL_HELP, SMALL_CLAIMS_HELP } from "../../copy";

/** The mic check's notice, and what a long answer adds to it. The README says the same. */
const YOUR_VOICE =
  "When your browser supports it, your speech is turned into text on your device. Otherwise your browser's speech service may process it. In Chrome on a computer, the page also reads how loud you are, to find your pauses. It keeps no sound. You can always type instead.";

beforeEach(() => {
  localStorage.clear();
  configureApi({ baseUrl: "/api", getAuthToken: async () => null, fetch: createMockFetch({ delayMs: 0 }) });
});

function renderAt(path: string) {
  return render(
    <AuthProvider client={createMockAuth()}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </AuthProvider>,
  );
}

it("reaches every info page from the footer on any screen", async () => {
  renderAt("/");
  const footer = () => screen.getByRole("navigation", { name: "About Pro Se" });
  await userEvent.click(within(footer()).getByRole("link", { name: "How it works" }));
  expect(screen.getByRole("heading", { level: 1, name: "How Pro\u00A0Se works" }).textContent).toBe("How Pro\u00A0Se works");
  await userEvent.click(within(footer()).getByRole("link", { name: "Free legal help" }));
  expect(screen.getByRole("heading", { level: 1, name: "Free legal help" })).toBeTruthy();
  await userEvent.click(within(footer()).getByRole("link", { name: "Privacy" }));
  expect(screen.getByRole("heading", { level: 1, name: "Privacy" })).toBeTruthy();
});

it("lists every free legal help link, opening in a new tab, with the crisis line word for word", () => {
  renderAt("/free-legal-help");
  for (const help of LEGAL_HELP) {
    const link = screen.getByRole("link", { name: help.name });
    expect(link.getAttribute("href")).toBe(help.url);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noreferrer");
  }
  expect(screen.getByText((_, el) => el?.tagName === "P" && el.textContent === CRISIS_LINE)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Call or text 9-8-8" }).getAttribute("href")).toBe("tel:988");
  expect(screen.getByRole("link", { name: "Call 9-1-1" }).getAttribute("href")).toBe("tel:911");
});

it("lists Small Claims Court's own help under its name", () => {
  renderAt("/free-legal-help");
  const group = screen.getByRole("region", { name: "For Small Claims Court" });
  const links = within(group).getAllByRole("link");
  expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual(SMALL_CLAIMS_HELP.map((h) => [h.name, h.url]));
  for (const link of links) expect(link.getAttribute("target")).toBe("_blank");
  // The same hotline link as the AI's Small Claims referral
  expect(within(group).getByRole("link", { name: "Free Legal Advice Hotline" }).getAttribute("href")).toBe("https://www.probonoontario.org/");
});

it("only links to https addresses", () => {
  for (const help of [...LEGAL_HELP, ...SMALL_CLAIMS_HELP]) expect(help.url.startsWith("https://")).toBe(true);
});

it("shows each kind of hearing's order on How it works", () => {
  renderAt("/how-it-works");
  const order = (name: string) =>
    within(screen.getByRole("region", { name })).getAllByRole("listitem").map((li) => li.querySelector("strong")?.textContent);
  expect(order("At the LTB")).toEqual(["Roll call.", "How the hearing will run.", "Tenant's side.", "Landlord's side.", "Questions.", "Closing."]);
  expect(order("At Small Claims Court")).toEqual([
    "Calling the case.",
    "How the trial will run.",
    "Your side.",
    "The defendant's questions.",
    "The defendant's side.",
    "Closing.",
  ]);
  expect(screen.getByText("The same order as Steps to Justice's steps for a Small Claims trial.")).toBeTruthy();
  // Each room in miniature names its own court's people
  const rooms = (name: string) => [...screen.getByRole("region", { name }).querySelectorAll('[role="img"]')].map((room) => room.getAttribute("aria-label")).join(" ");
  expect(rooms("At the LTB")).toMatch(/adjudicator/i);
  expect(rooms("At Small Claims Court")).toMatch(/deputy judge.*defendant/i);
  expect(rooms("At Small Claims Court")).not.toMatch(/adjudicator|landlord/i);
});

it("says on Privacy what happens to your voice", () => {
  renderAt("/privacy");
  expect(screen.getByText((_, el) => el?.tagName === "LI" && el.textContent === `Your voice. ${YOUR_VOICE}`)).toBeTruthy();
});

it("names the AI on Privacy, as the last and widest protection", () => {
  renderAt("/privacy");
  const protect = screen.getByRole("heading", { name: "How we protect it" }).closest("section")!;
  const items = within(protect).getAllByRole("listitem");
  const ai = items.at(-1)!;
  expect(ai.querySelector("strong")?.textContent).toBe("The AI.");
  expect(ai.textContent).toContain("Pro\u00A0Se's AI is Claude, made by Anthropic.");
  // On a laptop it runs across both columns; no other protection does
  expect(items.filter((li) => li.classList.contains("guide-protect__wide"))).toEqual([ai]);
});
