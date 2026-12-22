/** Tests for a forgotten password, through the whole app: asking for a link, then choosing a new password with it. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RouterProvider, createMemoryRouter } from "react-router";
import { App } from "../App";
import { configureApi, MESSAGES } from "../api/client";
import { createMockFetch } from "../api/mock";
import { AuthProvider } from "../auth/AuthContext";
import { AuthError, LINK_DEAD, type AuthClient } from "../auth/authClient";
import { createMockAuth } from "../auth/mockAuth";

const CHANGED = "Your password has been changed. Sign in with your new password.";

beforeEach(() => {
  localStorage.clear();
  const mock = createMockFetch({ delayMs: 0 });
  configureApi({ baseUrl: "/api", fetch: mock, upload: mock.upload });
});

function renderAt(path: string, auth: AuthClient = createMockAuth()) {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  const view = render(
    <AuthProvider client={auth}>
      <RouterProvider router={router} />
    </AuthProvider>,
  );
  return { router, view };
}

/** An account whose owner forgot the password, and the links the mock "emails" (it writes them to the console). */
async function forgetful() {
  const auth = createMockAuth();
  await auth.signUp("sam@example.test", "old-password");
  await auth.signOut();
  const links: string[] = [];
  vi.spyOn(console, "info").mockImplementation((line: string) => void links.push(line.replace("Reset link: ", "")));
  return { auth, links };
}

async function askForLink(email: string) {
  await userEvent.type(await screen.findByLabelText("Email"), email);
  await userEvent.click(screen.getByRole("button", { name: "Send the link" }));
}

afterEach(() => vi.restoreAllMocks());

it("offers a way back in from Sign in, but not while creating an account", async () => {
  renderAt("/sign-in");
  const forgot = await screen.findByRole("link", { name: "Forgot your password?" });
  expect(forgot.getAttribute("href")).toBe("/forgot-password");
  await userEvent.click(screen.getByRole("button", { name: "Create an account" }));
  expect(screen.queryByRole("link", { name: "Forgot your password?" })).toBeNull();
});

it("answers the same for any email, so it never says who has an account", async () => {
  const { auth, links } = await forgetful();
  const answers: string[] = [];
  for (const email of ["nobody@example.test", "sam@example.test"]) {
    const { view } = renderAt("/forgot-password", auth);
    expect(await screen.findByRole("heading", { level: 1, name: "Reset your password" })).toBeTruthy();
    await askForLink(email);
    const sent = await screen.findByRole("status", { name: "Check your email" });
    // Focus moves to what happened, as the form is gone (in an effect, so wait for it)
    await vi.waitFor(() => expect(document.activeElement).toBe(sent));
    expect(sent.textContent).toContain("Check your email");
    answers.push(sent.textContent!.replace(email, "[email]"));
    expect(screen.queryByRole("button", { name: "Send the link" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to sign in" }).getAttribute("href")).toBe("/sign-in");
    view.unmount();
  }
  expect(answers[0]).toBe(answers[1]);
  expect(answers[0]).toBe(
    "Check your emailIf there's an account for [email], a link to reset your password is on its way. It can take a few minutes, so check your spam folder too.",
  );
  // Only the real account got a link
  expect(links).toHaveLength(1);
});

it("asks for an email first, and says so when the link can't be sent", async () => {
  const auth: AuthClient = {
    ...createMockAuth(),
    requestReset: async () => {
      throw new AuthError(MESSAGES.network);
    },
  };
  renderAt("/forgot-password", auth);
  await userEvent.click(await screen.findByRole("button", { name: "Send the link" }));
  expect(screen.getByText("Enter your email address.")).toBeTruthy();
  await askForLink("sam@example.test");
  expect((await screen.findByRole("alert")).textContent).toContain(MESSAGES.network);
  expect(screen.getByRole("button", { name: "Send the link" })).toBeTruthy();
});

it("takes the link's token out of the address, saves the new password, then Sign in asks for it", async () => {
  const { auth, links } = await forgetful();
  const first = renderAt("/forgot-password", auth);
  await askForLink("sam@example.test");
  await screen.findByRole("status", { name: "Check your email" });
  first.view.unmount();

  const link = new URL(links[0]!);
  expect(link.pathname).toBe("/reset-password");
  const { router } = renderAt(link.pathname + link.search, auth);
  expect(await screen.findByRole("heading", { level: 1, name: "Choose a new password" })).toBeTruthy();
  // The one-time token stays with this page, out of the address bar and the browser's history
  await vi.waitFor(() => expect(router.state.location.search).toBe(""));
  expect(router.state.location.state).toEqual({ token: link.searchParams.get("token") });

  const field = screen.getByLabelText(/New password/);
  await userEvent.type(field, "short");
  await userEvent.click(screen.getByRole("button", { name: "Save new password" }));
  expect(screen.getByText("Use at least 8 characters for your password.")).toBeTruthy();
  await userEvent.clear(field);
  await userEvent.type(field, "new-password");
  await userEvent.click(screen.getByRole("button", { name: "Save new password" }));

  expect(await screen.findByRole("heading", { level: 1, name: "Sign in" })).toBeTruthy();
  expect(screen.getByText(CHANGED).closest("[role=status]")).toBeTruthy();
  await userEvent.type(screen.getByLabelText("Email"), "sam@example.test");
  await userEvent.type(screen.getByLabelText("Password"), "new-password");
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("heading", { level: 1, name: "My cases" })).toBeTruthy();
});

it("offers a new link when the link is used, expired or cut short", async () => {
  const { auth, links } = await forgetful();
  await auth.requestReset("sam@example.test", "http://localhost/reset-password");
  const token = new URL(links[0]!).searchParams.get("token")!;
  await auth.resetPassword(token, "new-password");

  // Used already: the backend refuses it when the new password is sent
  const used = renderAt(`/reset-password?token=${token}`, auth);
  await userEvent.type(await screen.findByLabelText(/New password/), "another-password");
  await userEvent.click(screen.getByRole("button", { name: "Save new password" }));
  expect((await screen.findByRole("alert")).textContent).toContain(LINK_DEAD);
  expect(screen.getByRole("link", { name: "Get a new link" }).getAttribute("href")).toBe("/forgot-password");
  expect(screen.queryByLabelText(/New password/)).toBeNull();
  used.view.unmount();

  // Expired: the backend sends the link back with an error in place of a token. Cut short: no token at all.
  for (const path of ["/reset-password?error=INVALID_TOKEN", "/reset-password"]) {
    const { view } = renderAt(path, auth);
    expect((await screen.findByRole("alert")).textContent).toContain(LINK_DEAD);
    expect(screen.getByRole("link", { name: "Get a new link" })).toBeTruthy();
    expect(screen.queryByLabelText(/New password/)).toBeNull();
    view.unmount();
  }
});
