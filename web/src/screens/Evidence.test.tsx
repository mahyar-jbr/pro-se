/** Tests for the Evidence tab: the files as exhibits, Add a file, limits, two at a time, and retries. */
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import type { CaseRes } from "../../../api/contract";
import { api, configureApi, type UploadFn } from "../api/client";
import { createMockFetch } from "../api/mock";
import { CaseScreen } from "./CaseScreen";

/** A photo that takes a while to shrink, until it's let go, and one that can't be opened. */
const photos = vi.hoisted(() => ({ slow: { name: "", until: Promise.resolve() }, broken: "" }));

// jsdom has no canvas. The real photo steps are tested in photos.test.ts and in a browser.
vi.mock("../lib/photos", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lib/photos")>();
  return {
    ...original,
    fileSha256: async (file: File) => file.name,
    prepareFile: async (file: File) => {
      if (file.name === photos.slow.name) await photos.slow.until;
      if (file.name === photos.broken) throw new original.FileProblem("This photo couldn't be opened here. Save it as a JPEG and try again.");
      if (original.fileKind(file) !== "photo") return original.prepareFile(file);
      return { blob: file, name: original.jpegName(file.name), type: "image/jpeg" };
    },
  };
});

let mock: ReturnType<typeof createMockFetch>;
let caseId: string;
let linkCalls: number;
let readCalls: number;
let maxAtOnce: number;
let loseUploadReply: boolean;
let rejectReplacement: boolean;
let held: { name: string; until: Promise<void> } | undefined;

/** Holds the uploads of files whose name has this in it, until the returned function is called. */
function holdUploads(name: string) {
  let release!: () => void;
  held = { name, until: new Promise<void>((resolve) => (release = resolve)) };
  return release;
}

/** Keeps this photo shrinking until the returned function is called. */
function slowToShrink(name: string) {
  let release!: () => void;
  photos.slow = { name, until: new Promise<void>((resolve) => (release = resolve)) };
  return release;
}

beforeEach(async () => {
  localStorage.clear();
  photos.slow = { name: "", until: Promise.resolve() };
  photos.broken = "";
  linkCalls = 0;
  readCalls = 0;
  maxAtOnce = 0;
  loseUploadReply = false;
  rejectReplacement = false;
  held = undefined;
  mock = createMockFetch({ delayMs: 20 });
  let active = 0;
  const countingUpload: UploadFn = async (...args) => {
    active++;
    maxAtOnce = Math.max(maxAtOnce, active);
    try {
      if (held && args[2].includes(held.name)) await held.until;
      await mock.upload(...args);
    } finally {
      active--;
    }
  };
  configureApi({
    baseUrl: "/api",
    getAuthToken: async () => "user-token",
    upload: countingUpload,
    fetch: async (input, init) => {
      const upload = String(input).endsWith("/evidence/upload-url");
      if (upload) linkCalls++;
      if (String(input).endsWith("/read")) readCalls++;
      if (upload && rejectReplacement && JSON.parse(String(init?.body)).replace) {
        rejectReplacement = false;
        return Response.json({ error: { code: "invalid_input", message: "This exhibit changed. Refresh the case and try again." } },
          { status: 409 });
      }
      const response = await mock(input, init);
      if (upload && loseUploadReply) {
        loseUploadReply = false;
        throw new Error("Fixture connection loss after reserving the exhibit");
      }
      return response;
    },
  });
  caseId = (await api("POST /cases", { body: { type: "LTB_T6", title: "No heat", consent: true } })).id;
});

function renderEvidence() {
  const view = render(
    <MemoryRouter initialEntries={[`/cases/${caseId}/evidence`]}>
      <Routes>
        <Route path="cases/:id/evidence" element={<CaseScreen tab="evidence" />} />
        <Route path="cases/:id/timeline" element={<p>Timeline tab</p>} />
      </Routes>
    </MemoryRouter>,
  );
  const input = () => view.container.querySelector<HTMLInputElement>("#evidence-files")!;
  const replacement = () => view.container.querySelector<HTMLInputElement>("#evidence-replacement-file")!;
  return { ...view, input, replacement };
}

const pdf = (name: string) => new File(["%PDF-1.4"], name, { type: "application/pdf" });
const jpg = (name: string) => new File(["jpeg"], name, { type: "image/jpeg" });

const evidence = () => within(screen.getByRole("list", { name: "Your evidence" }));
const newFileFailures = [
  { name: "fail-pages.pdf", reason: "too_many_pages", message: "This PDF has more than 10 pages. Upload only the pages you need." },
  { name: "fail-unreadable.pdf", reason: "unreadable", message: "We couldn't read this file. Try a clearer copy, or add the events yourself." },
];

/** A file that's in the case already, uploaded and read, when the person opens it. */
async function saveFile(name: string) {
  const file = pdf(name);
  const link = await api("POST /evidence/upload-url", {
    body: { caseId, fileName: name, contentType: "application/pdf", sizeBytes: file.size, sha256: name },
  });
  await mock.upload(link.upload, file, name, () => {});
  return (await api("POST /evidence/:exhibitId/read", { params: { exhibitId: link.exhibitId } })).exhibit;
}

async function saveFailedPdf(name: string) {
  const exhibit = await saveFile(name);
  expect(exhibit.status).toBe("failed");
  return exhibit;
}

it("starts empty, and adds files through the Add a file sheet", async () => {
  renderEvidence();
  expect(await screen.findByRole("heading", { name: "No files yet" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Add a file" }));
  const sheet = screen.getByRole("dialog", { name: "Add a file" });
  for (const name of ["Take a photo", "Choose a photo", "Choose a file"]) expect(within(sheet).getByRole("button", { name: new RegExp(`^${name}`) })).toBeTruthy();
  expect(sheet.textContent).toContain("Have many screenshots from one text thread? Put them in one PDF.");
  expect(sheet.textContent).toContain("Photos are made smaller before upload, which also removes location data.");
  await userEvent.click(within(sheet).getByRole("button", { name: /^Choose a file/ }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("uploads and reads each file, two at a time, then offers the timeline", async () => {
  const release = holdUploads("thermostat"); // still on its way while the other two go, one after the other
  const { input } = renderEvidence();
  await screen.findByRole("heading", { name: "No files yet" });

  await userEvent.upload(input(), [jpg("thermostat.jpg"), pdf("hydro-bill.pdf"), jpg("text-to-manager.jpg")]);
  await screen.findByText("Text to manager", undefined, { timeout: 3000 });
  release();

  expect(await screen.findByRole("link", { name: "Check your timeline" }, { timeout: 3000 })).toBeTruthy();
  const rows = evidence().getAllByRole("listitem").map((li) => li.textContent);
  // Each card: its sticker, title, kind and status; then the empty sleeve for the next file
  expect(rows).toEqual(["Exhibit 1ThermostatPhotoReadView", "Exhibit 2Hydro billPDFReadView", "Exhibit 3Text to managerPhotoReadView", "Add a file"]);
  expect(maxAtOnce).toBe(2);
  expect(mock.uploads.map((u) => u.fields["Content-Type"])).toEqual(["application/pdf", "image/jpeg", "image/jpeg"]); // as they came in
  expect(await screen.findByText("3 of 10 files")).toBeTruthy();
  // The panel's own status, not the app bar's offline line (empty while online)
  const said = screen.getAllByRole("status").map((s) => s.textContent ?? "");
  expect(said.some((t) => t.includes("added as Exhibit"))).toBe(true);
});

it("calls a screenshot a photo from the start, so its card doesn't turn into another one once it's read", async () => {
  const release = holdUploads("texts");
  const { input } = renderEvidence();
  await screen.findByRole("heading", { name: "No files yet" });
  await userEvent.upload(input(), new File(["png"], "texts.png", { type: "image/png" }));
  const card = () => evidence().getAllByRole("listitem")[0]!.textContent;
  await vi.waitFor(() => expect(card()).toBe("Exhibit 1texts.pngPhotoUploading…"), { timeout: 3000 });
  release();
  await vi.waitFor(() => expect(card()).toBe("Exhibit 1TextsPhotoReadView"), { timeout: 3000 });
});

describe("A photo is on its card", () => {
  const picture = (card = 0) => evidence().getAllByRole("listitem")[card]!.querySelector("img")?.getAttribute("src");

  it("from the moment it's picked, and it's the same one once it's read", async () => {
    const release = holdUploads("thermostat");
    const { input } = renderEvidence();
    await screen.findByRole("heading", { name: "No files yet" });
    await userEvent.upload(input(), [jpg("thermostat.jpg"), pdf("hydro-bill.pdf")]);
    const picked = picture();
    expect(picked).toMatch(/^blob:/);
    expect(picture(1)).toBeUndefined(); // a PDF keeps its drawing
    release();
    await screen.findByText("Thermostat", undefined, { timeout: 3000 });
    await screen.findByRole("link", { name: "Check your timeline" });
    expect(picture()).toBe(picked);
  });

  it("changes with the file that replaces it, and none is held on to after the page closes", async () => {
    const made = vi.spyOn(URL, "createObjectURL");
    const gone = vi.spyOn(URL, "revokeObjectURL");
    const { input, replacement, unmount } = renderEvidence();
    await screen.findByRole("heading", { name: "No files yet" });
    await userEvent.upload(input(), jpg("fail-unreadable.jpg"));
    await userEvent.click(await screen.findByRole("button", { name: "Choose another file for fail-unreadable.jpg" }, { timeout: 3000 }));
    const [first] = made.mock.results.map((r) => r.value as string);
    expect(picture()).toBe(first);
    await userEvent.upload(replacement(), jpg("clearer.jpg"));
    const second = picture();
    expect(second).toMatch(/^blob:/);
    expect(second).not.toBe(first);
    expect(gone.mock.calls).toEqual([[first]]);
    await screen.findByText("Clearer", undefined, { timeout: 3000 });
    expect(picture()).toBe(second);
    unmount();
    expect(gone.mock.calls).toEqual([[first], [second]]);
  });

  it("again when the person comes back, and an old link gets a new one, quietly and once", async () => {
    const link = await api("POST /evidence/upload-url", {
      body: { caseId, fileName: "thermostat.jpg", contentType: "image/jpeg", sizeBytes: 4, sha256: "t" },
    });
    await mock.upload(link.upload, jpg("thermostat.jpg"), "thermostat.jpg", () => {});
    await api("POST /evidence/:exhibitId/read", { params: { exhibitId: link.exhibitId } });
    let asked = 0;
    let offline = false;
    configureApi({
      baseUrl: "/api",
      getAuthToken: async () => "user-token",
      fetch: async (input, init) => {
        if (offline) throw new Error("Fixture: no connection");
        const answer = (await (await mock(input, init)).json()) as CaseRes;
        asked++;
        answer.exhibits[0]!.fileUrl = `https://files.example.test/e1?signature=${asked}`;
        return Response.json(answer);
      },
    });
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000_000);
    renderEvidence();
    await screen.findByText("Thermostat");
    expect(picture()).toBe("https://files.example.test/e1?signature=1");
    const fail = () => fireEvent.error(evidence().getAllByRole("listitem")[0]!.querySelector("img")!);

    fail();
    await vi.waitFor(() => expect(picture()).toBe("https://files.example.test/e1?signature=2"));
    fail(); // the new one doesn't work either: the drawing stays, and nobody asks again and again
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(asked).toBe(2);

    offline = true;
    clock.mockReturnValue(1_000_000_000 + 5 * 60_000);
    fail();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(screen.getByText("Thermostat")).toBeTruthy(); // the case stays as it was
  });
});

describe("Files added together are numbered in the order they were picked", () => {
  const rows = () => evidence().getAllByRole("listitem").map((li) => li.textContent);
  const aMoment = () => new Promise((done) => setTimeout(done, 120)); // longer than an upload link takes here

  it("even when a later one is ready first", async () => {
    const shrunk = slowToShrink("big-photo.jpg");
    const { input } = renderEvidence();
    await screen.findByRole("heading", { name: "No files yet" });
    await userEvent.upload(input(), [jpg("big-photo.jpg"), pdf("lease.pdf"), pdf("notice.pdf")]);
    await aMoment();
    expect(linkCalls).toBe(0); // the lease is ready, and waits for the photo's number
    shrunk();
    await screen.findByRole("link", { name: "Check your timeline" }, { timeout: 3000 });
    expect(rows()).toEqual(["Exhibit 1Big photoPhotoReadView", "Exhibit 2LeasePDFReadView", "Exhibit 3NoticePDFReadView", "Add a file"]);
  });

  it("and one that can't be opened neither holds up the rest nor lets them past", async () => {
    const shrunk = slowToShrink("big-photo.jpg");
    photos.broken = "broken.jpg";
    const { input, replacement } = renderEvidence();
    await screen.findByRole("heading", { name: "No files yet" });
    await userEvent.upload(input(), [jpg("big-photo.jpg"), jpg("broken.jpg"), pdf("lease.pdf")]);
    await evidence().findByText("Didn't upload"); // which starts the lease, with the photo still shrinking
    await aMoment();
    expect(linkCalls).toBe(0);
    shrunk();
    await vi.waitFor(() => expect(rows()).toContain("Exhibit 2LeasePDFReadView"), { timeout: 3000 });
    expect(rows()).toContain("Exhibit 1Big photoPhotoReadView");
    // The photo chosen in its place gets the next number
    await userEvent.click(evidence().getByRole("button", { name: "Choose another file for broken.jpg" }));
    await userEvent.upload(replacement(), jpg("screenshot.jpg"));
    await vi.waitFor(() => expect(rows()).toContain("Exhibit 3ScreenshotPhotoReadView"), { timeout: 3000 });
  });
});

describe("A file we can't use", () => {
  const word = (name: string) => new File(["notes"], name, { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  const rows = () => evidence().getAllByRole("listitem").map((li) => li.textContent);

  it("offers another file, which takes its place, and doesn't hide the next step", async () => {
    const { input, replacement } = renderEvidence();
    await screen.findByRole("heading", { name: "No files yet" });
    fireEvent.change(input(), { target: { files: [pdf("lease.pdf"), word("notes.docx")] } }); // as when the picker shows all files
    expect(await screen.findByRole("link", { name: "Check your timeline" }, { timeout: 3000 })).toBeTruthy();
    // It says why, nothing calls it a PDF, and trying the same file again isn't offered
    expect(rows()).toEqual(["Exhibit 1LeasePDFReadView", "notes.docxDidn't uploadPro\u00A0Se takes photos, screenshots and PDFs.Choose another file", "Add a file"]);
    const button = evidence().getByRole("button", { name: "Choose another file for notes.docx" });
    const row = button.closest("li");
    await userEvent.click(button);
    fireEvent.change(replacement(), { target: { files: [jpg("notes.jpg")] } });
    expect(document.activeElement).toBe(row);
    expect(row?.textContent).toContain("notes.jpg");
    expect(screen.queryByRole("link", { name: "Check your timeline" })).toBeNull(); // until this one is read too
    await vi.waitFor(() => expect(rows()).toEqual(["Exhibit 1LeasePDFReadView", "Exhibit 2NotesPhotoReadView", "Add a file"]), { timeout: 3000 });
    expect(document.activeElement).toBe(row);
    expect(await screen.findByRole("link", { name: "Check your timeline" })).toBeTruthy();
    expect(linkCalls).toBe(2);
  });

  it("can't bring in an eleventh once the case is full", async () => {
    const { input, replacement } = renderEvidence();
    await screen.findByRole("heading", { name: "No files yet" });
    fireEvent.change(input(), { target: { files: [word("notes.docx")] } });
    await evidence().findByText("Didn't upload");
    await userEvent.upload(input(), Array.from({ length: 10 }, (_, i) => pdf(`page-${i + 1}.pdf`)));
    await screen.findByRole("link", { name: "Check your timeline" }, { timeout: 5000 });
    await userEvent.click(evidence().getByRole("button", { name: "Choose another file for notes.docx" }));
    await userEvent.upload(replacement(), jpg("notes.jpg"));
    expect(screen.getByRole("alert").textContent).toBe("This case already has 10 files, the most it can hold.");
    expect(evidence().getByRole("button", { name: "Choose another file for notes.docx" })).toBeTruthy();
    expect(linkCalls).toBe(10);
  });
});

describe("A file that gives 20 dates, the most we list", () => {
  const line = "We list up to 20 dates from each file. Add any others you need yourself.";
  const cards = () => evidence().getAllByRole("listitem");
  const said = () => screen.getAllByRole("status").map((s) => s.textContent);

  it("says so on its card and to a screen reader, right after the read, and not for a file with 19", async () => {
    const release = holdUploads("slow");
    const { input } = renderEvidence();
    await screen.findByRole("heading", { name: "No files yet" });
    await userEvent.upload(input(), [pdf("statement-35-dates.pdf"), pdf("slow.pdf")]);
    expect(await within(await screen.findByRole("list", { name: "Your evidence" })).findByText(line)).toBeTruthy(); // the other file is still on its way
    expect(cards()[0]!.textContent).toBe(`Exhibit 1Statement 35 datesPDFReadView${line}`);
    expect(said()).toContain(`statement-35-dates.pdf added as Exhibit 1. ${line}`);
    release();
    await screen.findByRole("link", { name: "Check your timeline" });

    await userEvent.upload(input(), [pdf("letter-19-dates.pdf")]);
    await vi.waitFor(() => expect(said()).toContain("letter-19-dates.pdf added as Exhibit 3."));
    await screen.findByText("3 of 10 files");
    expect(cards().map((li) => li.textContent!.includes(line))).toEqual([true, false, false, false]);
  });

  it("still says so on its card when the person comes back to the case, and isn't announced again", async () => {
    await saveFile("statement-35-dates.pdf");
    await saveFile("letter-19-dates.pdf");
    renderEvidence();
    await screen.findByRole("list", { name: "Your evidence" });
    expect(cards().map((li) => li.textContent!.includes(line))).toEqual([true, false, false]);
    expect(said().join("")).not.toContain(line);
  });

  it("never counts dates the person added, or changed, as the file's own", async () => {
    await saveFile("letter-19-dates.pdf");
    await saveFile("statement-35-dates.pdf");
    const { timeline } = await api("GET /cases/:id", { params: { id: caseId } });
    const events = timeline.map(({ id: _id, ...e }) => e);
    const own = { date: "2026-12-01", what: "I called the office.", source: "user", approved: false } as const;
    // One more for the letter by hand, and one of the statement's moved to it: an edited event is the person's
    const moved = { ...events.at(-1)!, exhibitNumber: 1, source: "user" } as const;
    await api("PUT /cases/:id/timeline", { params: { id: caseId }, body: { events: [...events.slice(0, -1), moved, { ...own, exhibitNumber: 1 }] } });
    renderEvidence();
    await screen.findByRole("list", { name: "Your evidence" });
    expect(evidence().queryByText(line)).toBeNull();
  });

  it("says so after a saved file is read again too, with that file's result", async () => {
    await saveFailedPdf("fail-read-35-dates.pdf");
    renderEvidence();
    await userEvent.click(await screen.findByRole("button", { name: "Try again for exhibit 1" }));
    expect(await evidence().findByText(line)).toBeTruthy();
    expect(said()).toContain(`Fail read 35 dates added as Exhibit 1. ${line}`);
  });
});

it("checks the 10-file limit before asking for any upload link", async () => {
  const { input } = renderEvidence();
  await screen.findByRole("heading", { name: "No files yet" });
  await userEvent.upload(input(), Array.from({ length: 11 }, (_, i) => pdf(`page-${i + 1}.pdf`)));
  expect(screen.getByRole("alert").textContent).toBe("A case holds up to 10 files. You can add 10 more.");
  expect(linkCalls).toBe(0);
});

it("retries only the reading when a newly uploaded file has a network failure", async () => {
  const { input } = renderEvidence();
  await screen.findByRole("heading", { name: "No files yet" });
  await userEvent.upload(input(), [pdf("fail-read-lease.pdf")]);
  expect(await screen.findByText("We couldn't read this file just now. Try again.", { exact: true })).toBeTruthy();
  expect(evidence().getByText("Couldn't read")).toBeTruthy();
  expect(evidence().queryByRole("link", { name: /^View/ })).toBeNull(); // nothing to open until it's read
  expect(screen.getAllByRole("status").map((status) => status.textContent)).toContain("fail-read-lease.pdf couldn't be read.");
  await userEvent.click(screen.getByRole("button", { name: "Try again for fail-read-lease.pdf" }));
  expect(await evidence().findByText("Fail read lease")).toBeTruthy();
  await vi.waitFor(() => expect(evidence().getByText("Read")).toBeTruthy());
  expect(evidence().getByRole("link", { name: "View exhibit 1 (opens in a new tab)" })).toBeTruthy();
  expect(linkCalls).toBe(1);
  expect(mock.uploads).toHaveLength(1);
});

it("says plainly when an upload can't reach storage", async () => {
  const { input } = renderEvidence();
  await screen.findByRole("heading", { name: "No files yet" });
  await userEvent.upload(input(), [jpg("fail-upload.jpg")]);
  expect(await evidence().findByText("Didn't upload")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Try again for fail-upload.jpg" })).toBeTruthy();
});

it("retries a saved network failure without requesting another upload", async () => {
  const original = await saveFailedPdf("fail-read-photo.pdf");
  expect(original.failReason).toBe("network");

  renderEvidence();
  await screen.findByRole("list", { name: "Your evidence" });
  expect(evidence().getByText("Couldn't read")).toBeTruthy();
  expect(evidence().getByText("We couldn't read this file just now. Try again.")).toBeTruthy();
  expect(evidence().queryByRole("button", { name: /^Choose another file/ })).toBeNull();
  await userEvent.click(evidence().getByRole("button", { name: "Try again for exhibit 1" }));
  await vi.waitFor(() => expect(evidence().getByText("Read")).toBeTruthy());

  const saved = await api("GET /cases/:id", { params: { id: caseId } });
  expect(saved.exhibits).toMatchObject([{ id: original.id, number: 1, status: "read" }]);
  expect(linkCalls).toBe(1);
  expect(mock.uploads).toHaveLength(1);
});

it.each(newFileFailures)("replaces a new $reason failure in its existing slot", async ({ name, reason, message }) => {
  const { input, replacement } = renderEvidence();
  await screen.findByRole("heading", { name: "No files yet" });
  await userEvent.upload(input(), pdf(name));
  expect(await evidence().findByText(message, { exact: true })).toBeTruthy();
  expect(evidence().queryByRole("button", { name: /^Try again/ })).toBeNull();
  const before = await api("GET /cases/:id", { params: { id: caseId } });
  expect(before.exhibits).toHaveLength(1);
  const original = before.exhibits[0]!;
  expect(original).toMatchObject({ number: 1, status: "failed", failReason: reason });

  const picker = vi.spyOn(replacement(), "click");
  await userEvent.click(evidence().getByRole("button", { name: `Choose another file for ${name}` }));
  expect(picker).toHaveBeenCalledOnce();
  expect(readCalls).toBe(1);
  await userEvent.upload(replacement(), pdf("updated-document.pdf"));
  expect(await screen.findByRole("link", { name: "Check your timeline" })).toBeTruthy();
  expect(await screen.findByText("1 of 10 files")).toBeTruthy();
  const saved = await api("GET /cases/:id", { params: { id: caseId } });
  expect(saved.exhibits).toMatchObject([{ id: original.id, number: 1, status: "read", title: "Updated document" }]);
});

it.each(newFileFailures)("offers another file for a previously saved $reason failure", async ({ name, reason, message }) => {
  const original = await saveFailedPdf(name);
  expect(original.failReason).toBe(reason);

  const { replacement } = renderEvidence();
  await screen.findByRole("list", { name: "Your evidence" });
  expect(evidence().getByText(message, { exact: true })).toBeTruthy();
  expect(evidence().queryByRole("button", { name: "Try again for exhibit 1" })).toBeNull();
  const picker = vi.spyOn(replacement(), "click");
  await userEvent.click(evidence().getByRole("button", { name: "Choose another file for exhibit 1" }));
  expect(picker).toHaveBeenCalledOnce();
  expect(readCalls).toBe(1);
});

it("offers another file if a saved network retry finds an unreadable file", async () => {
  const original = await saveFailedPdf("fail-read-fail-unreadable.pdf");
  expect(original.failReason).toBe("network");

  renderEvidence();
  await userEvent.click(await screen.findByRole("button", { name: "Try again for exhibit 1" }));
  expect(await screen.findByRole("button", { name: "Choose another file for exhibit 1" })).toBeTruthy();
  expect(evidence().queryByRole("button", { name: "Try again for exhibit 1" })).toBeNull();
  expect(linkCalls).toBe(1);
});

it("allows a full case to replace an exhibit, but still denies an eleventh file", async () => {
  const original = await saveFailedPdf("fail-pages.pdf");
  for (let i = 2; i <= 10; i++) {
    await api("POST /evidence/upload-url", {
      body: { caseId, fileName: `reserved-${i}.pdf`, contentType: "application/pdf", sizeBytes: 8, sha256: String(i) },
    });
  }
  const { input, replacement } = renderEvidence();
  await screen.findByText("10 of 10 files");
  expect(evidence().getByRole<HTMLButtonElement>("button", { name: "Choose another file for exhibit 1" }).disabled).toBe(false);
  expect(await screen.findByText("You've added 10 files, the most a case can hold.")).toBeTruthy();
  await userEvent.upload(input(), pdf("extra.pdf"));
  expect(screen.getByRole("alert").textContent).toBe("This case already has 10 files, the most it can hold.");
  expect(linkCalls).toBe(10);
  await userEvent.click(evidence().getByRole("button", { name: "Choose another file for exhibit 1" }));
  await userEvent.upload(replacement(), pdf("confirmed.pdf"));
  expect(await evidence().findByText("Confirmed")).toBeTruthy();
  const saved = await api("GET /cases/:id", { params: { id: caseId } });
  expect(saved.exhibits).toHaveLength(10);
  expect(saved.exhibits[0]).toMatchObject({ id: original.id, number: 1, status: "read" });
});

it("reuses the same replacement after a lost form response", async () => {
  const original = await saveFailedPdf("fail-pages.pdf");
  const { replacement } = renderEvidence();
  await userEvent.click(await screen.findByRole("button", { name: "Choose another file for exhibit 1" }));
  loseUploadReply = true;
  await userEvent.upload(replacement(), pdf("new-scan.pdf"));
  await userEvent.click(await screen.findByRole("button", { name: "Try again for new-scan.pdf" }));
  await screen.findByText("New scan");
  const saved = await api("GET /cases/:id", { params: { id: caseId } });
  expect(saved.exhibits).toMatchObject([{ id: original.id, number: 1, status: "read" }]);
  expect(linkCalls).toBe(3);
  expect(mock.uploads).toHaveLength(2);
});

it("lets the user choose a different replacement after a reservation conflict", async () => {
  const original = await saveFailedPdf("fail-pages.pdf");
  const { replacement } = renderEvidence();
  await userEvent.click(await screen.findByRole("button", { name: "Choose another file for exhibit 1" }));
  rejectReplacement = true;
  await userEvent.upload(replacement(), pdf("rejected-scan.pdf"));
  await userEvent.click(await screen.findByRole("button", { name: "Choose another file for rejected-scan.pdf" }));
  expect(evidence().queryByRole("button", { name: "Try again for rejected-scan.pdf" })).toBeNull();
  await userEvent.upload(replacement(), pdf("clearer-scan.pdf"));
  await screen.findByText("Clearer scan");
  const saved = await api("GET /cases/:id", { params: { id: caseId } });
  expect(saved.exhibits).toMatchObject([{ id: original.id, number: 1, status: "read" }]);
  expect(mock.uploads).toHaveLength(2);
});

it.each(newFileFailures)("shows the $reason reason again when the server refuses a replacement", async ({ name, message }) => {
  await saveFailedPdf(name);
  const { replacement } = renderEvidence();
  await userEvent.click(await screen.findByRole("button", { name: "Choose another file for exhibit 1" }));
  rejectReplacement = true;
  await userEvent.upload(replacement(), pdf(name));
  const again = await evidence().findByRole("button", { name: `Choose another file for ${name}` });
  expect(evidence().getByText(message, { exact: true })).toBeTruthy();
  expect(evidence().queryByText("This exhibit changed. Refresh the case and try again.")).toBeNull();

  // Refused again after another pick, the row keeps the same reason
  await userEvent.click(again);
  rejectReplacement = true;
  await userEvent.upload(replacement(), pdf("second-try.pdf"));
  await evidence().findByRole("button", { name: "Choose another file for second-try.pdf" });
  expect(evidence().getByText(message, { exact: true })).toBeTruthy();
});

describe("While a file is worked on, its row keeps its place and focus", () => {
  const rowOf = (text: string) => evidence().getByText(text).closest("li");

  it("keeps focus on the row after Choose another file", async () => {
    await saveFailedPdf("fail-pages.pdf");
    const { replacement } = renderEvidence();
    await userEvent.click(await screen.findByRole("button", { name: "Choose another file for exhibit 1" }));
    const row = rowOf("Exhibit 1");
    // A browser opens the picker from the button and only sends the change; user-event's upload would focus the input
    fireEvent.change(replacement(), { target: { files: [pdf("updated-document.pdf")] } });
    expect(document.activeElement).toBe(row);
    await evidence().findByText("Updated document");
    expect(rowOf("Exhibit 1")).toBe(row);
    expect(document.activeElement).toBe(row);
  });

  it("keeps focus on the row after Try again", async () => {
    const { input } = renderEvidence();
    await screen.findByRole("heading", { name: "No files yet" });
    await userEvent.upload(input(), pdf("fail-read.pdf"));
    const again = await evidence().findByRole("button", { name: "Try again for fail-read.pdf" });
    const row = again.closest("li");
    await userEvent.click(again);
    expect(document.activeElement).toBe(row);
    await evidence().findByText("Read");
    expect(document.activeElement).toBe(row);
  });

  it("keeps focus on a saved file's row after Try again", async () => {
    await saveFailedPdf("fail-read-photo.pdf");
    renderEvidence();
    const again = await screen.findByRole("button", { name: "Try again for exhibit 1" });
    const row = again.closest("li");
    await userEvent.click(again);
    expect(document.activeElement).toBe(row);
    await evidence().findByText("Read");
    expect(document.activeElement).toBe(row);
  });

  it("keeps a replaced file in its place while another file is still on its way", async () => {
    const release = holdUploads("slow");
    const { input, replacement } = renderEvidence();
    await screen.findByRole("heading", { name: "No files yet" });
    await userEvent.upload(input(), [pdf("fail-pages.pdf"), pdf("slow.pdf")]);
    await userEvent.click(await evidence().findByRole("button", { name: "Choose another file for fail-pages.pdf" }));
    await userEvent.upload(replacement(), pdf("new-scan.pdf"));
    const rows = () => evidence().getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(rows()[0]).toContain("new-scan.pdf");
    expect(rows()[1]).toContain("slow.pdf");
    release();
    await evidence().findByText("New scan");
    await evidence().findByText("Slow");
    expect(rows()[0]).toContain("New scan");
  });
});

it("counts the same files on the Evidence tab and in the panel, files on their way included", async () => {
  const { input } = renderEvidence();
  await screen.findByRole("heading", { name: "No files yet" });
  const tab = screen.getByRole("tab", { name: /^Evidence/ });
  const shown = () => screen.getByText(/^\d+ of 10 files$/).textContent!.split(" ")[0]!;
  await userEvent.upload(input(), [jpg("thermostat.jpg"), pdf("hydro-bill.pdf"), jpg("text-to-manager.jpg")]);
  // Right away, before the case has heard of them all
  await screen.findByText(/^\d+ of 10 files$/);
  expect(tab.textContent).toContain(shown());
  // And once every file is in
  await screen.findByRole("link", { name: "Check your timeline" }, { timeout: 3000 });
  expect(shown()).toBe("3");
  expect(tab.textContent).toContain("3");
});

it("can retry after a lost upload form response without allocating another exhibit", async () => {
  const { input } = renderEvidence();
  await screen.findByRole("heading", { name: "No files yet" });
  loseUploadReply = true;
  await userEvent.upload(input(), [pdf("retry-document.pdf")]);
  await userEvent.click(await screen.findByRole("button", { name: "Try again for retry-document.pdf" }));
  expect(await evidence().findByText("Retry document")).toBeTruthy();
  await vi.waitFor(() => expect(evidence().getByText("Read")).toBeTruthy());
  expect(linkCalls).toBe(2);
  const saved = await api("GET /cases/:id", { params: { id: caseId } });
  expect(saved.exhibits).toHaveLength(1);
  expect(mock.uploads).toHaveLength(1);
});
