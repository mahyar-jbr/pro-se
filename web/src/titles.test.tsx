/**
 * The browser's tab names the screen, never the person's case. Tab titles end up in the browser's
 * history, on shared screens and in screen shares, so nothing the person typed or uploaded (a case
 * title, a name, an address, a file's name) may appear in one.
 */
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { App } from "./App";
import { api, configureApi, ensureGuest } from "./api/client";
import { createMockFetch } from "./api/mock";
import { AuthProvider } from "./auth/AuthContext";
import { createMockAuth } from "./auth/mockAuth";
import { HOME_TITLE } from "./components/newPage";
import { keepTogether } from "./lib/words";

/** Words only the person knows: none of them may reach the tab. */
const PRIVATE = { title: "Mould at Birch Road", tenantName: "Robin Okafor", landlordName: "Larkspur Holdings", unitAddress: "41 Birch Road, Unit 2B" };

beforeEach(() => {
  localStorage.clear();
  const mock = createMockFetch({ delayMs: 0 });
  configureApi({ baseUrl: "/api", fetch: mock, upload: mock.upload });
});

function renderAt(path: string, auth = createMockAuth()) {
  return render(
    <AuthProvider client={auth}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </AuthProvider>,
  );
}

it("names the landing, the guides and the sample case by their screens", async () => {
  const id = (await ensureGuest()).sampleCaseId;
  const sample = await api("GET /cases/:id", { params: { id } });
  const cases: [string, string, string][] = [
    ["/", "Rehearse your hearing out loud.", HOME_TITLE],
    ["/privacy", "Privacy", "Privacy | Pro Se"],
    ["/free-legal-help", "Free legal help", "Free legal help | Pro Se"],
    ["/forgot-password", "Reset your password", "Reset your password | Pro Se"],
    ["/reset-password?token=one-time", "Choose a new password", "Choose a new password | Pro Se"],
    [`/cases/${id}/timeline`, keepTogether(sample.title), "Timeline | Pro Se"],
    [`/cases/${id}/before`, "Before you start", "Before you start | Pro Se"],
    [`/cases/${id}/pack`, "Hearing pack", "Hearing pack | Pro Se"],
    ["/no-such-page", "This page isn't here", "This page isn't here | Pro Se"],
  ];
  for (const [path, heading, title] of cases) {
    const view = renderAt(path);
    await screen.findByRole("heading", { level: 1, name: heading });
    // The title is set just after the page shows, so wait for it rather than read it at once
    await vi.waitFor(() => expect(document.title, path).toBe(title));
    view.unmount();
  }
  // Leaving a page puts the site's own title back
  expect(document.title).toBe(HOME_TITLE);
});

it("never puts a case's own words in the tab, on any of its screens", async () => {
  const auth = createMockAuth();
  await auth.signUp("robin@example.test", "warm-home-2026");
  configureApi({ getAuthToken: () => auth.getToken() });
  const { id } = await api("POST /cases", {
    body: { type: "LTB_T6", title: PRIVATE.title, consent: true, details: { tenantName: PRIVATE.tenantName, landlordName: PRIVATE.landlordName, unitAddress: PRIVATE.unitAddress } },
  });
  const seen: string[] = [];
  for (const [path, title] of [
    [`/cases/${id}`, "Evidence | Pro Se"], // no files yet: the case opens on Evidence
    [`/cases/${id}/timeline`, "Timeline | Pro Se"],
    [`/cases/${id}/practice`, "Rehearse | Pro Se"],
    [`/cases/${id}/pack`, "Hearing pack | Pro Se"],
    ["/cases", "My cases | Pro Se"],
  ] as const) {
    const view = renderAt(path, auth);
    // Each screen shows the person's words on the page, which is where they belong
    await screen.findAllByText(new RegExp(PRIVATE.title));
    await vi.waitFor(() => expect(document.title, path).toBe(title));
    seen.push(document.title);
    view.unmount();
  }
  for (const words of Object.values(PRIVATE)) {
    for (const part of words.split(/[ ,]+/).filter((w) => w.length > 3)) {
      expect(seen.filter((t) => t.includes(part)), `"${part}" reached a tab title`).toEqual([]);
    }
  }
});
