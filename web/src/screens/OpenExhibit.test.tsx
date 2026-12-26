/** Tests for View on a person's own file: the tab it opens, which asks for a fresh link every time. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { App } from "../App";
import { MESSAGES, api, configureApi } from "../api/client";
import { createMockFetch } from "../api/mock";
import { AuthProvider } from "../auth/AuthContext";
import { createMockAuth } from "../auth/mockAuth";
import { openHere } from "../lib/nav";

// jsdom can't go to another site
vi.mock("../lib/nav", async (importOriginal) => ({ ...(await importOriginal<typeof import("../lib/nav")>()), openHere: vi.fn() }));

const WHO = { email: "sam@example.test", password: "warm-home-2026" };
let mock: ReturnType<typeof createMockFetch>;
let auth: ReturnType<typeof createMockAuth>;
let caseId: string;
/** How many times the API has signed the case's links. */
let signed: number;
/** The API turns the call down: an error on our side would be tried again for a while. */
let refused: boolean;
const GONE = { code: "not_found", message: "We couldn't find that case." };

async function addFile(fileName: string) {
  const { exhibitId, upload } = await api("POST /evidence/upload-url", {
    body: { caseId, fileName, contentType: "application/pdf", sizeBytes: 8, sha256: fileName },
  });
  await mock.upload(upload, new Blob(["%PDF-1.4"], { type: "application/pdf" }), fileName, () => {});
  await api("POST /evidence/:exhibitId/read", { params: { exhibitId } });
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  vi.mocked(openHere).mockClear();
  signed = 0;
  refused = false;
  mock = createMockFetch({ delayMs: 0 });
  auth = createMockAuth();
  await auth.signUp(WHO.email, WHO.password);
  configureApi({
    baseUrl: "/api",
    upload: mock.upload,
    getAuthToken: () => auth.getToken(),
    fetch: async (input, init) => {
      if (refused) return Response.json({ error: GONE }, { status: 404 });
      const response = await mock(input, init);
      if (init?.method !== "GET") return response;
      // Like the API, it signs each file's link again every time it sends the case
      signed++;
      return new Response((await response.text()).replace(/"blob:[^"]*"/g, `"https://files.example.test/a-file?signed=${signed}"`), response);
    },
  });
  caseId = (await api("POST /cases", { body: { type: "LTB_T6", title: "No heat", consent: true } })).id;
  await addFile("Letter.pdf");
  await addFile("fail-pages.pdf");
});

afterEach(() => {
  window.opener = null;
});

const openTab = (number: number | string) =>
  render(
    <AuthProvider client={auth}>
      <MemoryRouter initialEntries={[`/cases/${caseId}/exhibits/${number}`]}>
        <App />
      </MemoryRouter>
    </AuthProvider>,
  );
const opened = () => vi.mocked(openHere).mock.calls.map(([url]) => url.replace(/^.*\?/, ""));

it("opens the file with a link signed just now, each time", async () => {
  const first = openTab(1);
  await vi.waitFor(() => expect(opened()).toEqual(["signed=1"]));
  first.unmount();
  openTab(1);
  await vi.waitFor(() => expect(opened()).toEqual(["signed=1", "signed=2"]));

  // Where the browser saves the file instead of showing it, this page stays: the exhibit, with View to open it again
  expect(document.title).toBe("Exhibit 1 | Pro Se");
  expect(screen.getByRole("heading", { level: 1, name: "Exhibit 1" })).toBeTruthy();
  expect(screen.getByText("Letter")).toBeTruthy();
  expect(screen.getByRole("link", { name: "View exhibit 1 (opens in a new tab)" }).getAttribute("href")).toBe(`/cases/${caseId}/exhibits/1`);
  expect(screen.getByRole("link", { name: "Back to your case" }).getAttribute("href")).toBe(`/cases/${caseId}/evidence`);
});

it("says so when the link can't be had, and tries again", async () => {
  refused = true;
  openTab(1);
  expect((await screen.findByRole("alert")).textContent).toContain(GONE.message);
  expect(openHere).not.toHaveBeenCalled();

  refused = false;
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  await vi.waitFor(() => expect(opened()).toEqual(["signed=1"]));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("opens nothing for a file that has no link, or an exhibit that isn't there", async () => {
  const failed = openTab(2);
  expect((await screen.findByRole("alert")).textContent).toContain(MESSAGES.server);
  failed.unmount();
  for (const number of [9, "one"]) {
    const missing = openTab(number);
    expect(await screen.findByRole("heading", { level: 1, name: "This page isn't here" })).toBeTruthy();
    missing.unmount();
  }
  expect(openHere).not.toHaveBeenCalled();
});

it("asks a tab with no sign-in to sign in, then opens the file", async () => {
  await auth.signOut();
  openTab(1);
  await userEvent.type(await screen.findByLabelText("Email"), WHO.email);
  await userEvent.type(screen.getByLabelText("Password"), WHO.password);
  expect(openHere).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await vi.waitFor(() => expect(opened()).toEqual(["signed=1"]));
});

describe("the sign-in that View's tab starts with a copy of", () => {
  const leave = () => window.dispatchEvent(new Event("pagehide"));

  it("goes as the file takes the page's place", async () => {
    sessionStorage.setItem("session", "a copy");
    window.opener = {};
    openTab(1);
    await vi.waitFor(() => expect(openHere).toHaveBeenCalled());
    expect(sessionStorage.getItem("session")).toBe("a copy"); // still here, so View and Back work on this page
    leave();
    expect(sessionStorage.length).toBe(0);
  });

  it("stays when the person goes on to the case in this tab, or signed in here", async () => {
    sessionStorage.setItem("session", "in use");
    window.opener = {};
    const view = openTab(1);
    await userEvent.click(await screen.findByRole("link", { name: "Back to your case" }));
    await screen.findByRole("tab", { name: /^Evidence/ });
    leave();
    expect(sessionStorage.getItem("session")).toBe("in use");
    view.unmount();

    window.opener = null;
    openTab(1);
    await screen.findByText("Letter");
    leave();
    expect(sessionStorage.getItem("session")).toBe("in use");
  });
});
