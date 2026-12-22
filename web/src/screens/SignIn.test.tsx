/** Tests for sign-in, My cases and sign-out, through the whole app. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { App } from "../App";
import { configureApi } from "../api/client";
import { createMockFetch } from "../api/mock";
import { AuthProvider } from "../auth/AuthContext";
import type { AuthClient, User } from "../auth/authClient";
import { createMockAuth } from "../auth/mockAuth";

beforeEach(() => {
  localStorage.clear();
  const mock = createMockFetch({ delayMs: 0 });
  configureApi({ baseUrl: "/api", fetch: mock, upload: mock.upload });
});

function renderApp(path: string, auth = createMockAuth()) {
  render(
    <AuthProvider client={auth}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </AuthProvider>,
  );
  return auth;
}

const account = () => screen.getByRole("navigation", { name: "Your account" });

async function createAccount(email = "sam@example.test", password = "warm-home-2026") {
  await userEvent.click(await screen.findByRole("button", { name: "Create an account" }));
  await userEvent.type(screen.getByLabelText("Email"), email);
  await userEvent.type(screen.getByLabelText("Password"), password);
  await userEvent.click(screen.getByRole("button", { name: "Create account" }));
}

it("asks for sign-in before My cases, then comes back to it", async () => {
  renderApp("/cases");
  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
  await createAccount();
  expect(await screen.findByRole("heading", { name: "My cases" })).toBeTruthy();
  expect(await screen.findByRole("heading", { name: "No cases yet" })).toBeTruthy();
  expect(screen.getByText("Start one with your hearing or trial notice nearby.")).toBeTruthy();
  // Both ways in: a case of your own, or the sample
  expect(screen.getByRole("link", { name: "Start a new case" }).getAttribute("href")).toBe("/cases/new");
  expect(screen.getByRole("link", { name: "Try the sample case" }).getAttribute("href")).toBe("/sample");
  expect(within(account()).getByRole("button", { name: "Sign out" })).toBeTruthy();
});

it("shows the locked binder, and opens the lock while it signs you in", async () => {
  const auth = createMockAuth();
  await auth.signUp("sam@example.test", "warm-home-2026");
  await auth.signOut();
  let release = () => {};
  const slow: AuthClient = {
    ...auth,
    signIn: (email, password) =>
      new Promise<User>((done) => {
        release = () => done(auth.signIn(email, password));
      }),
  };
  renderApp("/sign-in", slow);
  const art = document.querySelector(".sign-in__art")!;
  expect(art.getAttribute("aria-hidden")).toBe("true"); // the lock line says it in words
  expect(art.querySelector("img")!.getAttribute("src")).toBe("/art/scenes/binder-lock-1200.webp");

  await userEvent.type(await screen.findByLabelText("Email"), "sam@example.test");
  await userEvent.type(screen.getByLabelText("Password"), "warm-home-2026");
  const screenRoot = document.querySelector(".sign-in")!;
  expect(screenRoot.classList.contains("is-busy")).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(screen.getByRole("button", { name: "Signing in…" }).getAttribute("aria-busy")).toBe("true");
  expect(screenRoot.classList.contains("is-busy")).toBe(true); // the shackle lifts
  release();
  expect(await screen.findByRole("heading", { name: "My cases" })).toBeTruthy();
});

it("lists a new case in My cases", async () => {
  renderApp("/cases");
  await createAccount();
  await userEvent.click(await screen.findByRole("link", { name: "Start a new case" }));
  await userEvent.type(screen.getByLabelText("Short title"), "No heat in winter");
  await userEvent.type(screen.getByLabelText("Hearing date, if you know it"), "2027-02-10");
  await userEvent.click(screen.getByRole("checkbox", { name: "I understand" }));
  await userEvent.click(screen.getByRole("button", { name: "Create my case" }));
  expect(await screen.findByRole("heading", { level: 1, name: "No heat in winter" })).toBeTruthy();

  expect(screen.getByRole("tab", { name: "Evidence" }).getAttribute("aria-selected")).toBe("true"); // a new case opens on Evidence
  await userEvent.click(screen.getByRole("link", { name: "Back to my cases" }));
  const item = (await screen.findByRole("link", { name: /^No heat in winter/ })).closest("li")!;
  expect(item.textContent).toContain("Hearing on Feb 10, 2027");
  expect(item.textContent).toContain("No rounds yet");
  // The case stands on the shelf, then the empty slot for the next one
  const shelf = screen.getByRole("list", { name: "My cases" });
  expect(within(shelf).getAllByRole("link").map((l) => l.textContent)).toEqual([expect.stringMatching(/^No heat in winter/), "Start a new case"]);
  expect(screen.getByText(/^Everything is deleted after 30 days/)).toBeTruthy();
});

it("signs out, and My cases asks for sign-in again", async () => {
  renderApp("/cases");
  await createAccount();
  await screen.findByRole("heading", { name: "My cases" });
  await userEvent.click(within(account()).getByRole("button", { name: "Sign out" }));
  expect(await screen.findByRole("heading", { level: 1, name: "Rehearse your hearing out loud." })).toBeTruthy();
  expect(within(account()).getByRole("link", { name: "Sign in" })).toBeTruthy();
  await userEvent.click(screen.getByRole("link", { name: "Start my own" }));
  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
});

it("says plainly when the password is wrong or too short", async () => {
  const auth = createMockAuth();
  await auth.signUp("sam@example.test", "warm-home-2026");
  await auth.signOut();
  renderApp("/sign-in", auth);
  await userEvent.type(await screen.findByLabelText("Email"), "sam@example.test");
  await userEvent.type(screen.getByLabelText("Password"), "wrong-password");
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect((await screen.findByRole("alert")).textContent).toBe("That email and password don't match. Check them and try again.");

  await userEvent.click(screen.getByRole("button", { name: "Create an account" }));
  await userEvent.clear(screen.getByLabelText("Password"));
  await userEvent.type(screen.getByLabelText("Password"), "short");
  await userEvent.click(screen.getByRole("button", { name: "Create account" }));
  expect(screen.getByText("Use at least 8 characters for your password.")).toBeTruthy();
});

it("keeps the sample case open to anyone signed out", async () => {
  renderApp("/");
  await userEvent.click((await screen.findAllByRole("link", { name: "Try the sample case" }))[0]!);
  expect(await screen.findByText(/^Sample case\./)).toBeTruthy();
  await userEvent.click(screen.getByRole("link", { name: "Back to the start" }));
  expect(within(await screen.findByRole("navigation", { name: "Your account" })).getByRole("link", { name: "Sign in" })).toBeTruthy();
});

it("never sends someone off the site after sign-in", async () => {
  renderApp("/sign-in?next=//evil.example");
  await createAccount();
  expect(await screen.findByRole("heading", { name: "My cases" })).toBeTruthy();
});
