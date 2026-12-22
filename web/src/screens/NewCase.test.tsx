/** Tests for consent and the new case form. */
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useParams } from "react-router";
import type { CreateCaseReq } from "../../../api/contract";
import { configureApi } from "../api/client";
import { createMockFetch } from "../api/mock";
import { CONSENT_INTRO, CONSENT_POINTS } from "../copy";
import { NewCase, pointIcon } from "./NewCase";

let sent: CreateCaseReq[];

beforeEach(() => {
  localStorage.clear();
  sent = [];
  const mock = createMockFetch({ delayMs: 0 });
  configureApi({
    baseUrl: "/api",
    getAuthToken: async () => "user-token",
    fetch: (input, init) => {
      if (String(input).endsWith("/cases") && init?.method === "POST") sent.push(JSON.parse(String(init.body)));
      return mock(input, init);
    },
  });
});

function CaseStandIn() {
  return <p>Case {useParams().id}</p>;
}

function renderNewCase() {
  return render(
    <MemoryRouter initialEntries={["/cases/new"]}>
      <Routes>
        <Route path="cases/new" element={<NewCase />} />
        <Route path="cases/:id" element={<CaseStandIn />} />
      </Routes>
    </MemoryRouter>,
  );
}

const tick = () => userEvent.click(screen.getByRole("checkbox", { name: "I understand" }));
const create = () => userEvent.click(screen.getByRole("button", { name: "Create my case" }));

it("shows the consent copy word for word, in the same form", () => {
  renderNewCase();
  expect(screen.getByRole("heading", { name: "Start your case" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: CONSENT_INTRO })).toBeTruthy();
  const points = screen.getAllByRole("listitem").map((li) => li.textContent);
  expect(points).toEqual([...CONSENT_POINTS]);
  expect(points).toContain(
    "Everything is deleted after 30 days, or right away when you tap Delete my case. If your hearing is later, you can choose to keep it until the day after your hearing (60 days at most).",
  );
  expect((screen.getByRole("checkbox", { name: "I understand" }) as HTMLInputElement).checked).toBe(false);
});

it("won't create the case until I understand is ticked", async () => {
  renderNewCase();
  await userEvent.type(screen.getByLabelText("Short title"), "No heat");
  await create();
  expect(screen.getByText('Tick "I understand" to go on.')).toBeTruthy();
  const box = screen.getByRole("checkbox", { name: "I understand" });
  expect(document.activeElement).toBe(box);
  // Read out politely as focus lands: the error is the box's own description, with no alert
  expect(box.getAttribute("aria-invalid")).toBe("true");
  const described = (box.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent);
  expect(described).toContain('Tick "I understand" to go on.');
  expect(screen.queryByRole("alert")).toBeNull();
  expect(sent).toHaveLength(0); // no case, so nothing can be uploaded
  await tick();
  expect(screen.queryByText('Tick "I understand" to go on.')).toBeNull();
});

it("labels a fresh binder as you type, out of a screen reader's way", async () => {
  const { container } = renderNewCase();
  const binder = container.querySelector(".sb-fresh") as HTMLElement;
  expect(binder.getAttribute("aria-hidden")).toBe("true"); // the fields say it all
  // Blank to start: two empty lines on the label, and an empty slot where the leaf goes
  expect(binder.querySelectorAll(".sb-binder__blank")).toHaveLength(2);
  expect(binder.querySelector(".sb-leafslot")).not.toBeNull();
  await userEvent.type(screen.getByRole("textbox", { name: "Short title" }), "No heat in winter");
  expect(binder.querySelector(".sb-binder__title")?.textContent).toBe("No heat in winter");
  expect(binder.querySelector(".sb-binder__blank")).toBeNull();
  // A real day clips the leaf on, with the same hearing line as the shelf
  const date = screen.getByLabelText("Hearing date, if you know it");
  fireEvent.change(date, { target: { value: "2030-06-1" } }); // not a day yet
  expect(binder.querySelector(".sb-stub")).toBeNull();
  fireEvent.change(date, { target: { value: "2030-06-14" } });
  expect(binder.querySelector(".sb-binder__when")?.textContent).toMatch(/^Hearing on Jun 14, 2030, in \d+ days$/);
  expect(binder.querySelector(".sb-stub__day")?.textContent).toBe("14");
  expect(binder.querySelector(".sb-leafslot")).toBeNull();
});

it("offers T6 and Small Claims as a real choice, T6 picked first", () => {
  renderNewCase();
  const hearing = screen.getByRole("group", { name: "What kind of hearing?" });
  const t6 = within(hearing).getByRole("radio", { name: "Landlord and Tenant Board: repairs and maintenance (Form T6)" }) as HTMLInputElement;
  const claims = within(hearing).getByRole("radio", { name: "Small Claims Court: you sued someone (you're the plaintiff)" }) as HTMLInputElement;
  expect(t6.checked).toBe(true);
  expect(claims.checked).toBe(false);
  expect(hearing.textContent).not.toContain("coming later");
});

it("creates a Small Claims case in its own words, with only its own details", async () => {
  renderNewCase();
  // A detail typed for T6 stays behind when the kind changes
  await userEvent.click(screen.getByRole("button", { name: "Details for the roll call (optional)" }));
  await userEvent.type(screen.getByLabelText("Tenant name"), "Sam Rivera");
  await userEvent.click(screen.getByRole("radio", { name: /^Small Claims Court/ }));

  expect(screen.getByText('Just for you, like "Unpaid invoice".')).toBeTruthy();
  expect(screen.getByRole("button", { name: "Details for when your case is called (optional)" }).getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("The practice deputy judge reads these out at the start, like a real trial.")).toBeTruthy();
  expect(screen.queryByLabelText("Tenant name")).toBeNull();
  await userEvent.type(screen.getByLabelText("Short title"), "Unpaid invoice");
  await userEvent.type(screen.getByLabelText("Trial date, if you know it"), "2027-03-02");
  await userEvent.type(screen.getByLabelText("Your name, as on your claim"), "Sam Rivera Design");
  await userEvent.type(screen.getByLabelText("Who you sued, as on your claim"), "Example Renovations Inc.");
  await userEvent.type(screen.getByLabelText("Claim number"), "SC-26-00001234-0000");
  await tick();
  await create();

  expect(await screen.findByText(/^Case [0-9a-f-]{36}$/)).toBeTruthy();
  expect(sent).toEqual([
    {
      type: "SMALL_CLAIMS",
      title: "Unpaid invoice",
      hearingDate: "2027-03-02",
      details: { plaintiffName: "Sam Rivera Design", defendantName: "Example Renovations Inc.", fileNumber: "SC-26-00001234-0000" },
      consent: true,
    },
  ]);
});

it("takes back the date's error once the date is real, or empty", async () => {
  renderNewCase();
  const date = screen.getByLabelText("Hearing date, if you know it");
  const error = "Pick a real date, or leave it empty.";
  for (const fixed of ["2027-03-02", ""]) {
    fireEvent.change(date, { target: { value: "0002-03-02" } }); // a year half typed
    await create();
    expect(screen.getByText(error)).toBeTruthy();
    fireEvent.change(date, { target: { value: "0020-03-02" } });
    expect(screen.getByText(error)).toBeTruthy(); // not yet
    fireEvent.change(date, { target: { value: fixed } });
    expect(screen.queryByText(error)).toBeNull();
  }
});

it("needs a title, then creates the case with consent and opens it", async () => {
  renderNewCase();
  await create();
  expect(screen.getByText("Give your case a short title.")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByLabelText("Short title"));
  expect(sent).toHaveLength(0);

  await userEvent.type(screen.getByLabelText("Short title"), "  ");
  expect(screen.getByText("Give your case a short title.")).toBeTruthy(); // spaces aren't a title
  await userEvent.type(screen.getByLabelText("Short title"), "No heat in winter ");
  expect(screen.queryByText("Give your case a short title.")).toBeNull(); // fixed, so it goes
  expect(screen.getByLabelText("Short title").getAttribute("aria-invalid")).toBeNull();
  await userEvent.type(screen.getByLabelText("Hearing date, if you know it"), "2027-02-10");
  const more = screen.getByRole("button", { name: "Details for the roll call (optional)" });
  expect(more.getAttribute("aria-expanded")).toBe("false");
  await userEvent.click(more);
  expect(more.getAttribute("aria-expanded")).toBe("true");
  await userEvent.type(screen.getByLabelText("LTB file number"), "TST-12345-26");
  await tick();
  await create();

  expect(await screen.findByText(/^Case [0-9a-f-]{36}$/)).toBeTruthy();
  expect(sent).toEqual([
    { type: "LTB_T6", title: "No heat in winter", hearingDate: "2027-02-10", details: { fileNumber: "TST-12345-26" }, consent: true },
  ]);
});

it("leaves out the optional parts when they're empty", async () => {
  renderNewCase();
  await userEvent.type(screen.getByLabelText("Short title"), "Mould");
  await tick();
  await create();
  await screen.findByText(/^Case /);
  expect(sent).toEqual([{ type: "LTB_T6", title: "Mould", consent: true }]);
});

it("asks for consent again for the next new case", async () => {
  const first = renderNewCase();
  await tick();
  first.unmount();
  renderNewCase();
  expect((screen.getByRole("checkbox", { name: "I understand" }) as HTMLInputElement).checked).toBe(false);
});

it("gives each consent promise its own icon, and any new one a plain check", () => {
  const icons = CONSENT_POINTS.map((point) => pointIcon(point));
  expect(new Set(icons).size).toBe(CONSENT_POINTS.length); // seven promises, seven icons
  expect(icons).not.toContain(pointIcon("A promise not written yet."));
  // The point naming the AI provider (D93) has its own icon, and only that point uses it
  const aiIcon = pointIcon("Your words are processed by Claude in the United States.");
  expect(icons.filter((icon) => icon === aiIcon)).toHaveLength(1);
  // So does the point naming the voice service (SB-88)
  const voiceIcon = pointIcon("Lines are read aloud by Amazon Polly.");
  expect(icons.filter((icon) => icon === voiceIcon)).toHaveLength(1);
  renderNewCase();
  const promises = within(screen.getByRole("region", { name: CONSENT_INTRO })).getAllByRole("listitem");
  expect(promises).toHaveLength(CONSENT_POINTS.length);
  for (const li of promises) expect(li.querySelector("svg")).toBeTruthy();
});
