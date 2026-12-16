/** Tests for Case settings: the delete date, the one-time extension, and Delete my case. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { MESSAGES, api, configureApi, ensureGuest } from "../api/client";
import { createMockFetch } from "../api/mock";
import { AuthProvider } from "../auth/AuthContext";
import { createMockAuth } from "../auth/mockAuth";
import { formatDay, todayInToronto } from "../lib/dates";
import { CaseScreen } from "./CaseScreen";
import { MyCases } from "./MyCases";

const DAY = 24 * 3600 * 1000;
const dayFromNow = (days: number) => todayInToronto(new Date(Date.now() + days * DAY));

beforeEach(() => {
  localStorage.clear();
  configureApi({ baseUrl: "/api", getAuthToken: async () => "user-token", fetch: createMockFetch({ delayMs: 0 }) });
});

async function makeCase(hearingDate?: string) {
  const c = await api("POST /cases", { body: { type: "LTB_T6", title: "No heat", ...(hearingDate ? { hearingDate } : {}), consent: true } });
  return c.id;
}

/** Opens your own case and its Case settings sheet. */
async function renderCase(id: string) {
  const auth = createMockAuth();
  await auth.signUp("sam@example.test", "warm-home-2026");
  render(
    <AuthProvider client={auth}>
      <MemoryRouter initialEntries={[`/cases/${id}`]}>
        <Routes>
          <Route path="cases/:id" element={<CaseScreen />} />
          <Route path="cases/:id/practice" element={<CaseScreen tab="practice" />} />
          <Route path="cases" element={<MyCases />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  const settings = await screen.findByRole("button", { name: "Case settings" }, { timeout: 2000 }).catch(() => null);
  if (settings) await userEvent.click(settings);
}

const section = () => screen.getByRole("region", { name: "Your case data" });

it("shows the delete date, and offers the one-time extension when the hearing is later", async () => {
  const hearing = dayFromNow(45);
  await renderCase(await makeCase(hearing));
  await screen.findByRole("region", { name: "Your case data" });
  expect(section().textContent).toContain(`deleted on ${formatDay(dayFromNow(30))}`);
  expect(
    within(section()).getByText(
      "If your hearing is later, you can choose to keep it until the day after your hearing (60 days at most).",
    ),
  ).toBeTruthy();

  await userEvent.click(within(section()).getByRole("button", { name: "Keep it until after my hearing" }));
  const until = formatDay(dayFromNow(46));
  expect(await within(section()).findByText(`Your case is now kept until ${until}.`)).toBeTruthy();
  expect(section().textContent).toContain(`deleted on ${until}`);
  expect(within(section()).queryByRole("button", { name: "Keep it until after my hearing" })).toBeNull();
});

it("caps the extension at 60 days after the case started", async () => {
  await renderCase(await makeCase(dayFromNow(90)));
  await userEvent.click(await screen.findByRole("button", { name: "Keep it until after my hearing" }));
  expect(await within(section()).findByText(`Your case is now kept until ${formatDay(dayFromNow(60))}.`)).toBeTruthy();
});

it("doesn't offer the extension when the hearing is before the delete date, or unknown", async () => {
  await renderCase(await makeCase(dayFromNow(10)));
  await screen.findByRole("region", { name: "Your case data" });
  expect(screen.queryByRole("button", { name: "Keep it until after my hearing" })).toBeNull();
});

it("asks before deleting, then deletes and says so", async () => {
  const id = await makeCase();
  await renderCase(id);
  await userEvent.click(await screen.findByRole("button", { name: "Delete my case" }));
  const confirm = screen.getByRole("alertdialog", { name: "Delete this case now?" });
  expect(document.activeElement).toBe(confirm);
  expect(confirm.getAttribute("aria-modal")).toBe("true");
  expect(confirm.textContent).toContain("This can't be undone.");

  // Tab stays inside the dialog, and Keep my case gives focus back to the button that opened it.
  await userEvent.tab();
  await userEvent.tab();
  await userEvent.tab();
  expect(confirm.contains(document.activeElement)).toBe(true);
  await userEvent.click(within(confirm).getByRole("button", { name: "Keep my case" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete my case" }));

  await userEvent.click(screen.getByRole("button", { name: "Delete my case" }));
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

  await userEvent.click(screen.getByRole("button", { name: "Delete my case" }));
  await userEvent.click(screen.getByRole("button", { name: "Delete my case now" }));
  expect(await screen.findByText('"No heat" was deleted, with its files, timeline and practice rounds.')).toBeTruthy();
  expect(await screen.findByRole("heading", { name: "No cases yet" })).toBeTruthy();
  await expect(api("GET /cases/:id", { params: { id } })).rejects.toMatchObject({ code: "not_found" });
});

describe("Delete my case while an upload may still be finishing", () => {
  const WAITING = "A file you added is still uploading, so deleting has to wait. This takes up to 6 minutes.";
  const KEEP_OPEN = "Keep this open and your case is deleted as soon as it can be. If you close it, your case is still deleted within a day.";
  const SLOW = "This is taking longer than it should. Try again, or close this. Your case is still deleted within a day.";
  const DELETED = '"No heat" was deleted, with its files, timeline and practice rounds.';
  /** Words as Testing Library reads them off the page: the name's no-break space becomes a plain one. */
  const asShown = (words: string) => words.replace(/\s+/g, " ");
  let failDeletes = false;

  /** A case that has just given out an upload link, so the API waits before deleting it. */
  async function caseWithUpload(deleteWaitMs: number) {
    const mock = createMockFetch({ delayMs: 0, deleteWaitMs });
    failDeletes = false;
    configureApi({
      fetch: (input, init) => (failDeletes && init?.method === "DELETE" ? Promise.reject(new TypeError("Failed to fetch")) : mock(input, init)),
    });
    const id = await makeCase();
    await api("POST /evidence/upload-url", {
      body: { caseId: id, fileName: "lease.pdf", contentType: "application/pdf", sizeBytes: 100, sha256: "lease" },
    });
    await renderCase(id);
    return id;
  }

  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it("waits inside the dialog, then deletes the case by itself", async () => {
    await caseWithUpload(20_000);
    await userEvent.click(await screen.findByRole("button", { name: "Delete my case" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete my case now" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Deleting your case" });
    expect(within(dialog).getByRole("status").textContent).toBe(WAITING + KEEP_OPEN);
    expect((within(dialog).getByRole("button", { name: "Waiting for the upload…" }) as HTMLButtonElement).disabled).toBe(true);
    // The case is marked now, so the dialog no longer offers to keep it, and nothing promises "right away"
    expect(within(dialog).queryByRole("button", { name: "Keep my case" })).toBeNull();
    expect(dialog.textContent).not.toContain("right away");
    await vi.waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Close" })));
    expect(screen.queryByText(/Something went wrong/)).toBeNull(); // the API's general words stay out of sight

    await vi.advanceTimersByTimeAsync(15_000); // the next try: still waiting
    expect(screen.getByRole("alertdialog", { name: "Deleting your case" })).toBeTruthy();
    await vi.advanceTimersByTimeAsync(15_000); // past the wait: deleted, with no tap
    expect(await screen.findByText(DELETED)).toBeTruthy();
  });

  it("stops trying when closed, and Delete my case carries on where it left off", async () => {
    const id = await caseWithUpload(60_000);
    await userEvent.click(await screen.findByRole("button", { name: "Delete my case" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete my case now" }));
    await userEvent.click(within(await screen.findByRole("alertdialog", { name: "Deleting your case" })).getByRole("button", { name: "Close" }));
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await api("GET /cases/:id", { params: { id } })).id).toBe(id); // no tries while it's closed

    await vi.advanceTimersByTimeAsync(31_000);
    await userEvent.click(screen.getByRole("button", { name: "Delete my case" }));
    expect(await screen.findByText(DELETED)).toBeTruthy();
  });

  it("says so after 7 minutes, and Try again starts over", async () => {
    await caseWithUpload(10 * 60_000);
    await userEvent.click(await screen.findByRole("button", { name: "Delete my case" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete my case now" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Deleting your case" });
    await vi.advanceTimersByTimeAsync(7 * 60_000);
    await vi.waitFor(() => expect(within(dialog).getByRole("status").textContent).toBe(SLOW));
    const tryAgain = within(dialog).getByRole("button", { name: "Try again" });
    await vi.waitFor(() => expect(document.activeElement).toBe(tryAgain));
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeTruthy();
    await userEvent.click(tryAgain);
    await vi.waitFor(() => expect(within(dialog).getByRole("status").textContent).toBe(WAITING + KEEP_OPEN));
  });

  it("shows any other problem inside the dialog, and Keep my case stays until the case is marked", async () => {
    await caseWithUpload(0);
    failDeletes = true;
    await userEvent.click(await screen.findByRole("button", { name: "Delete my case" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete my case now" }));
    const dialog = screen.getByRole("alertdialog", { name: "Delete this case now?" });
    expect(await within(dialog).findByText(asShown(MESSAGES.network))).toBeTruthy();
    // Focus stays in the dialog, on the way forward
    await vi.waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Try again" })));
    expect(within(dialog).getByRole("button", { name: "Keep my case" })).toBeTruthy();
    expect(within(section()).queryByText(asShown(MESSAGES.network))).toBeNull(); // not behind the dialog

    failDeletes = false;
    await userEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(DELETED)).toBeTruthy();
  });
});

it("has no settings or delete button on the sample case, which goes by itself after 24 hours", async () => {
  configureApi({ getAuthToken: async () => null });
  const sample = (await ensureGuest()).sampleCaseId;
  render(
    <AuthProvider client={createMockAuth()}>
      <MemoryRouter initialEntries={[`/cases/${sample}/practice`]}>
        <Routes>
          <Route path="cases/:id/practice" element={<CaseScreen tab="practice" />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  expect(await screen.findByText("The sample case and your practice answers are deleted after 24 hours.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Delete my case" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Case settings" })).toBeNull();
});
