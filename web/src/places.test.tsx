/**
 * Going back returns to the place you left, on the pages that load before they can show themselves:
 * the score, a case and My cases. While they load they're short, so the browser alone can't do it.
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

it.each([
  { name: "the score page", path: (id: string, round: string) => `/cases/${id}/rounds/${round}`, loading: "Checking how clearly you spoke", leave: "Get the hearing pack", place: 540 },
  { name: "a case", path: (id: string) => `/cases/${id}/practice`, loading: "Loading your case", leave: "See your hearing pack", place: 610 },
  { name: "My cases", path: () => "/cases", loading: "Loading your cases", leave: /^Mould at Birch Road/, place: 480 },
])("goes back to your place on $name", async ({ path, loading, leave, place }) => {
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
  const link = await screen.findByRole("link", { name: leave });
  await vi.waitFor(() => expect(screen.queryByText(loading)).toBeNull());
  page.scrollTop = place;
  window.dispatchEvent(new Event("scroll"));
  await userEvent.click(link);
  expect(page.scrollTop).toBe(0); // the next page opens at its top

  await userEvent.click(screen.getByRole("button", { name: "The browser's Back" }));
  expect(await screen.findByText(loading)).toBeTruthy();
  expect(page.scrollTop).toBe(0);
  await vi.waitFor(() => expect(screen.queryByText(loading)).toBeNull());
  await vi.waitFor(() => expect(page.scrollTop).toBe(place));
});
