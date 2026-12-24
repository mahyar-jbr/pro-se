/**
 * Runs axe over every screen. jsdom has no layout, so color contrast is left to
 * web/scripts/check-contrast.mjs and the browser check; everything else
 * (names, labels, roles, headings, lists, landmarks, ARIA) is checked here.
 * axe's label-in-name rule needs layout too, so that one is checked here by hand.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { MemoryRouter } from "react-router";
import { App } from "./App";
import { api, configureApi, ensureGuest } from "./api/client";
import { createMockFetch } from "./api/mock";
import { AuthProvider } from "./auth/AuthContext";
import { createMockAuth } from "./auth/mockAuth";

/** End the round, from the More sheet in the round's app bar. */
async function endRound() {
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  await userEvent.click(within(await screen.findByRole("dialog", { name: "More" })).getByRole("button", { name: /^End the round/ }));
}

async function expectAccessible(container: HTMLElement) {
  const result = await axe.run(container, {
    rules: { "color-contrast": { enabled: false } },
    resultTypes: ["violations"],
  });
  const problems = result.violations.map(
    (v) => `${v.id}: ${v.help}\n  ${v.nodes.map((n) => n.target.join(" ")).join("\n  ")}`,
  );
  expect(problems).toEqual([]);
  expectNamesContainWhatTheyShow(container);
}

/** WCAG 2.5.3: a button's or link's spoken name contains the words it shows, so voice control can use them. */
function expectNamesContainWhatTheyShow(container: HTMLElement) {
  const squash = (s: string) => s.replace(/\s+/g, "").toLowerCase();
  const mismatched: string[] = [];
  for (const role of ["button", "link"] as const) {
    const names = new Map<Element, string>();
    within(container).queryAllByRole(role, { name: (name, el) => (names.set(el, name), true) });
    for (const [el, name] of names) {
      const shown = squash(el.textContent ?? "");
      if (shown && !squash(name).includes(shown)) mismatched.push(`${role} shows "${el.textContent}" but is named "${name}"`);
    }
  }
  expect(mismatched).toEqual([]);
}

let mock: ReturnType<typeof createMockFetch>;

beforeEach(() => {
  localStorage.clear();
  mock = createMockFetch({ delayMs: 0 });
  configureApi({ baseUrl: "/api", fetch: mock, upload: mock.upload });
});

async function renderAt(path: string, signedIn = false) {
  const auth = createMockAuth();
  if (signedIn) await auth.signUp("sam@example.test", "warm-home-2026");
  const view = render(
    <AuthProvider client={auth}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </AuthProvider>,
  );
  return Object.assign(view.container, { unmount: view.unmount });
}

async function sampleId(checked = false) {
  const id = (await ensureGuest()).sampleCaseId;
  if (checked) {
    const c = await api("GET /cases/:id", { params: { id } });
    await api("PUT /cases/:id/timeline", {
      params: { id },
      body: { events: c.timeline.map(({ id: _id, ...e }) => ({ ...e, approved: true })) },
    });
  }
  return id;
}

it("landing", async () => {
  const c = await renderAt("/");
  await screen.findByRole("heading", { level: 1 });
  await expectAccessible(c);
});

it("info pages", async () => {
  for (const path of ["/how-it-works", "/free-legal-help", "/privacy"]) {
    const c = await renderAt(path);
    await screen.findByRole("heading", { level: 1 });
    await expectAccessible(c);
    c.unmount();
  }
});

it("sign in, with errors showing", async () => {
  const c = await renderAt("/sign-in");
  await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  await expectAccessible(c);
});

it("a forgotten password: the request with its error, the email sent, and the new password and a dead link", async () => {
  const c = await renderAt("/forgot-password");
  await userEvent.click(await screen.findByRole("button", { name: "Send the link" }));
  await expectAccessible(c);
  await userEvent.type(screen.getByLabelText("Email"), "sam@example.test");
  await userEvent.click(screen.getByRole("button", { name: "Send the link" }));
  await screen.findByRole("status", { name: "Check your email" });
  await expectAccessible(c);
  c.unmount();
  const reset = await renderAt("/reset-password?token=one-time");
  await userEvent.click(await screen.findByRole("button", { name: "Save new password" }));
  await expectAccessible(reset);
  reset.unmount();
  const dead = await renderAt("/reset-password");
  await screen.findByRole("link", { name: "Get a new link" });
  await expectAccessible(dead);
});

it("my cases and a new case, consent and form with errors", async () => {
  const c = await renderAt("/cases/new", true);
  await userEvent.click(await screen.findByRole("button", { name: "Create my case" }));
  await expectAccessible(c);
  await userEvent.click(screen.getByRole("button", { name: "Details for the roll call (optional)" }));
  await userEvent.click(screen.getByRole("checkbox", { name: "I understand" }));
  await expectAccessible(c);
  c.unmount();

  const list = await renderAt("/cases", true);
  await screen.findByRole("heading", { name: "No cases yet" });
  await expectAccessible(list);
});

it("case page, timeline editing and the pack", async () => {
  const id = await sampleId();
  const c = await renderAt(`/cases/${id}`);
  await screen.findByRole("button", { name: "Looks right" });
  await expectAccessible(c);
  await userEvent.click(screen.getByRole("button", { name: "Edit the event on November 3, 2026" }));
  await expectAccessible(c);
  c.unmount();

  const pack = await renderAt(`/cases/${id}/pack`);
  await screen.findByRole("article", { name: "Pack preview" });
  await expectAccessible(pack);
});

it("your own case: the cover and tabs, Case settings, the delete confirm and adding a file", async () => {
  const auth = createMockAuth();
  await auth.signUp("sam@example.test", "warm-home-2026");
  configureApi({ getAuthToken: () => auth.getToken() });
  const { id } = await api("POST /cases", { body: { type: "LTB_T6", title: "No heat", consent: true } });
  const view = render(
    <AuthProvider client={auth}>
      <MemoryRouter initialEntries={[`/cases/${id}`]}>
        <App />
      </MemoryRouter>
    </AuthProvider>,
  );
  await screen.findByRole("heading", { name: "No files yet" });
  await expectAccessible(view.container);
  await userEvent.click(screen.getByRole("button", { name: "Add a file" }));
  await expectAccessible(document.body);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  await userEvent.click(screen.getByRole("button", { name: "Case settings" }));
  await userEvent.click(await screen.findByRole("button", { name: "Delete my case" }));
  await expectAccessible(document.body);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await expectAccessible(document.body);
});

it("your own case: a file that couldn't be read, with Try again", async () => {
  const auth = createMockAuth();
  await auth.signUp("sam@example.test", "warm-home-2026");
  configureApi({ getAuthToken: () => auth.getToken() });
  const { id } = await api("POST /cases", { body: { type: "LTB_T6", title: "No heat", consent: true } });
  const link = await api("POST /evidence/upload-url", {
    body: { caseId: id, fileName: "fail-read-photo.jpg", contentType: "image/jpeg", sizeBytes: 4, sha256: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" },
  });
  await mock.upload(link.upload, new Blob(["x"], { type: "image/jpeg" }), "fail-read-photo.jpg", () => {});
  await api("POST /evidence/:exhibitId/read", { params: { exhibitId: link.exhibitId } }).catch(() => {});
  const view = render(
    <AuthProvider client={auth}>
      <MemoryRouter initialEntries={[`/cases/${id}/evidence`]}>
        <App />
      </MemoryRouter>
    </AuthProvider>,
  );
  await screen.findByRole("button", { name: "Try again for exhibit 1" });
  await expectAccessible(view.container);
  view.unmount();

  // Its own tab, from an old link: there's no file to open
  const tab = render(
    <AuthProvider client={auth}>
      <MemoryRouter initialEntries={[`/cases/${id}/exhibits/1`]}>
        <App />
      </MemoryRouter>
    </AuthProvider>,
  );
  await screen.findByRole("button", { name: "Try again" });
  await expectAccessible(tab.container);
});

it("before a round: the Rehearse tab, Before you start, and the microphone check", async () => {
  const id = await sampleId(true);
  const c = await renderAt(`/cases/${id}/practice`);
  await userEvent.click(await screen.findByRole("link", { name: "Start a new round" }));
  await screen.findByRole("heading", { level: 1, name: "Before you start" });
  await expectAccessible(c);
  await userEvent.click(screen.getByRole("link", { name: "Check your microphone" }));
  await screen.findByRole("heading", { level: 1, name: "Check your microphone" });
  await expectAccessible(c);
});

it("rehearsal: a round with the referral and crisis cards, and the score", async () => {
  const id = await sampleId(true);
  const c = await renderAt(`/cases/${id}/rehearse`);
  await screen.findByRole("log");
  await expectAccessible(c);
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  await screen.findByRole("dialog", { name: "More" });
  await expectAccessible(document.body);
  await userEvent.click(screen.getByRole("button", { name: /^Your exhibits/ }));
  await screen.findByRole("dialog", { name: "Your exhibits" });
  await expectAccessible(document.body);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await userEvent.click(screen.getByRole("button", { name: "End the round" }));
  await screen.findByRole("dialog", { name: "Leave this round?" });
  await expectAccessible(document.body);
  await userEvent.click(screen.getByRole("button", { name: "Keep practising" }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const say = async (text: string) => {
    await userEvent.type(screen.getByRole("textbox"), text);
    await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
  };
  await say("Should I ask for an abatement?");
  await screen.findByText("Free legal help", { selector: ".sb-notice__title" });
  await expectAccessible(c);

  await say("test distress");
  await screen.findByRole("button", { name: "Keep practising" });
  await expectAccessible(c);
  await userEvent.click(screen.getByRole("button", { name: "Keep practising" }));

  await say("The heat stopped on November 3, Exhibit 1.");
  await endRound();
  await screen.findByRole("region", { name: "Clarity" });
  await expectAccessible(c);
});

it("not found", async () => {
  const c = await renderAt("/nowhere");
  await screen.findByRole("heading", { level: 1 });
  await expectAccessible(c);
});
