/**
 * Going back returns to the place you left, on the pages that load before they can show themselves:
 * the score, a case, My cases and the pack. While they load they're short, so the browser alone can't do it.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useNavigate } from "react-router";
import { App } from "./App";
import { api, configureApi } from "./api/client";
import { createMockFetch } from "./api/mock";
import { AuthProvider } from "./auth/AuthContext";
import { createMockAuth } from "./auth/mockAuth";

function BrowserBack() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>The browser's Back</button>;
}

const page = document.documentElement;

/** Opens the app at a page of a new case with one round. */
async function start(path: (id: string, round: string) => string) {
  localStorage.clear();
  const mock = createMockFetch({ delayMs: 30 });
  const auth = createMockAuth();
  await auth.signUp("robin@example.test", "warm-home-2026");
  configureApi({ baseUrl: "/api", fetch: mock, upload: mock.upload, getAuthToken: () => auth.getToken() });
  const { id } = await api("POST /cases", { body: { type: "LTB_T6", title: "Mould at Birch Road", consent: true } });
  await api("PUT /cases/:id/timeline", { params: { id }, body: { events: [{ date: "2026-11-03", what: "Mould found.", source: "user", approved: true }] } });
  const { roundId } = await api("POST /rounds", { body: { caseId: id, mode: "typed" } });
  render(
    <AuthProvider client={auth}>
      <MemoryRouter initialEntries={[path(id, roundId)]}>
        <App />
        <BrowserBack />
      </MemoryRouter>
    </AuthProvider>,
  );
}

function scrollTo(place: number) {
  page.scrollTop = place;
  window.dispatchEvent(new Event("scroll"));
}

it.each([
  { name: "the score page", path: (id: string, round: string) => `/cases/${id}/rounds/${round}`, loading: "Checking how clearly you spoke", leave: "Get the hearing pack", place: 540 },
  { name: "a case", path: (id: string) => `/cases/${id}/practice`, loading: "Loading your case", leave: "See your hearing pack", place: 610 },
  { name: "My cases", path: () => "/cases", loading: "Loading your cases", leave: /^Mould at Birch Road/, place: 480 },
])("goes back to your place on $name", async ({ path, loading, leave, place }) => {
  await start(path);
  const link = await screen.findByRole("link", { name: leave });
  await vi.waitFor(() => expect(screen.queryByText(loading)).toBeNull());
  scrollTo(place);
  await userEvent.click(link);
  expect(page.scrollTop).toBe(0); // the next page opens at its top

  await userEvent.click(screen.getByRole("button", { name: "The browser's Back" }));
  expect(await screen.findByText(loading)).toBeTruthy();
  expect(page.scrollTop).toBe(0);
  await vi.waitFor(() => expect(screen.queryByText(loading)).toBeNull());
  await vi.waitFor(() => expect(page.scrollTop).toBe(place));
});

it("goes back to the section and the place you left in the pack, and opens it at the cover from a link", async () => {
  await start((id) => `/cases/${id}/pack`);
  const open = () => screen.getAllByRole("tab").find((tab) => tab.getAttribute("aria-selected") === "true")?.getAttribute("aria-label");
  await screen.findByRole("tab", { name: "Cover" });
  expect(open()).toBe("Cover");
  await userEvent.click(screen.getByRole("tab", { name: "3 Hearing-day checklist" }));
  scrollTo(320);
  await userEvent.click(screen.getByRole("link", { name: "Back to the case" }));
  await screen.findByRole("link", { name: "See your hearing pack" });
  expect(page.scrollTop).toBe(0);

  await userEvent.click(screen.getByRole("button", { name: "The browser's Back" }));
  await screen.findByRole("tab", { name: "Cover" });
  expect(open()).toBe("3 Hearing-day checklist");
  await vi.waitFor(() => expect(page.scrollTop).toBe(320));

  await userEvent.click(screen.getByRole("link", { name: "Back to the case" }));
  await userEvent.click(await screen.findByRole("link", { name: "See your hearing pack" }));
  await screen.findByRole("tab", { name: "Cover" });
  expect(open()).toBe("Cover");
  expect(page.scrollTop).toBe(0);
});
