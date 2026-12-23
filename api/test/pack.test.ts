import { createHash } from "node:crypto";
import { S3Client } from "@aws-sdk/client-s3";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import seed from "../../sample/seed.json" with { type: "json" };
import { FOOTER_NOTE, LEGAL_HELP } from "../../web/src/copy.ts";
import { HEARING_DAY_CHECKLIST, HEARING_DAY_TITLE } from "../checklist.ts";
import { SCORE_CAPTION, type CaseRes } from "../contract.ts";
import { createApp } from "../src/app.ts";
import { type CaseStorage } from "../src/case-storage.ts";
import { renderHearingPack } from "../src/pack-pdf.ts";
import { createPackStorage, packLinkWindow, type PackStorage } from "../src/pack-storage.ts";
import { reconcileCaseStorage } from "../src/retention.ts";

const caseId = "27bf718c-2f37-4ca5-812b-cdc53d35e5d3";
const origin = "https://backend.example.test";
const subject = "fictional-owner";
const secret = "fictional-purge-secret";
const token = "g".repeat(43);
const digest = `\\x${createHash("sha256").update(token).digest("hex")}`;
const guestKey = `cases/.guest/${caseId}/pack/${"b".repeat(64)}.pdf`;
const keys = await generateKeyPair("ES256");
const jwk = { ...await exportJWK(keys.publicKey), kid: "fixture" };
const sign = (sub: string) => new SignJWT({ sub })
  .setProtectedHeader({ alg: "ES256", kid: jwk.kid }).setIssuer(origin).setAudience(origin)
  .setExpirationTime("5 minutes").sign(keys.privateKey);
const owner = await sign(subject);
const other = await sign("fictional-neighbour");
const bearer = (jwt: string) => ({ Authorization: `Bearer ${jwt}` });
const guest = { "X-Guest-Token": token };

const snapshot: CaseRes = {
  ...seed.case, type: "LTB_T6", id: caseId, canExtendDelete: false, deleteAfter: "2099-12-21T00:00:00.000Z",
  exhibits: seed.exhibits.map(({ title, date, number }) => ({
    id: `exhibit-${number}`, number, title, date, status: "read",
    fileUrl: "https://example.test/secret-evidence-url",
  })),
  timeline: seed.events.map((event, index) => ({
    ...event, approved: true, id: `event-${index}`, source: "user",
  })),
  rounds: [{ id: "round-secret", startedAt: "2026-12-20T12:00:00Z", clarity: 78 }],
};

function fixture(proof: string | null = "fictional-proof") {
  let deadline: string | null = snapshot.deleteAfter;
  let purgeWork: string[] = [];
  let activeGuest = true;
  const storage = {
    put: vi.fn<PackStorage["put"]>().mockResolvedValue(undefined),
    sign: vi.fn<PackStorage["sign"]>().mockResolvedValue({ url: "https://example.test/signed-pack", expiresAt: snapshot.deleteAfter }),
  };
  const cleanup = {
    clear: vi.fn<CaseStorage["clear"]>().mockResolvedValue(undefined),
    clearGuestPacks: vi.fn<NonNullable<CaseStorage["clearGuestPacks"]>>().mockResolvedValue(undefined),
    deleteObject: vi.fn<CaseStorage["deleteObject"]>().mockResolvedValue(undefined),
  };
  const calls: string[] = [];
  const env = { backendUrl: origin, publishableKey: "fixture-key", writeProof: proof ?? undefined, purgeSecret: secret,
    awsRegion: "us-east-1", version: "fixture",
    fetch: vi.fn<typeof fetch>(async (input, init) => {
      const name = new URL(String(input)).pathname.split("/").at(-1)!;
      if (name === "jwks") return Response.json({ keys: [jwk] });
      const auth = new Headers(init?.headers).get("authorization");
      const args = JSON.parse(String(init?.body));
      calls.push(name);
      if (name === "purge_expired_guests") return Response.json(2);
      if (name === "take_due_case_deletions") return Response.json([]);
      if (name === "take_retired_evidence_objects") return Response.json([]);
      if (name === "take_due_guest_pack_deletions") return Response.json(purgeWork);
      if (name === "finish_guest_pack_deletion") return Response.json(true);
      if (name === "guest_pack_storage_active") return Response.json(activeGuest);
      if (name === "read_case_snapshot") {
        expect(args.case_id).toBe(caseId);
        const owns = auth === `Bearer ${owner}` || (auth?.startsWith("AWS4-HMAC-SHA256") && args.token_digest === digest);
        return Response.json(owns ? snapshot : null);
      }
      expect(args.p_case_id).toBe(caseId);
      if (name === "owned_pack_deadline") {
        expect(auth).toBe(`Bearer ${owner}`);
        expect(args.p_proof).toBe("fictional-proof");
        return Response.json(deadline);
      }
      if (name === "reserve_guest_pack") {
        expect(auth).toMatch(/^AWS4-HMAC-SHA256/);
        expect(args.p_token_digest).toBe(digest);
        return Response.json(deadline);
      }
      throw new Error("Unexpected pack fixture RPC");
    }),
  };
  const app = createApp(env, undefined, undefined, undefined, undefined, cleanup, storage);
  return { hits: (headers?: HeadersInit) => app.request(`/pack/${caseId}`, { headers }), app, env, storage, cleanup, calls,
    setDeadline: (value: string | null) => { deadline = value; },
    setPurgeWork: (value: string[]) => { purgeWork = value; },
    setActiveGuest: (value: boolean) => { activeGuest = value; },
  };
}

beforeEach(() => {
  vi.stubEnv("AWS_ACCESS_KEY_ID", "local-fixture");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "local-fixture");
  vi.stubEnv("AWS_SESSION_TOKEN", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("hearing pack route and storage", () => {
  it.each([
    [bearer(owner), `cases/${subject}/${caseId}/pack/`, "owned_pack_deadline"],
    [guest, `cases/.guest/${caseId}/pack/`, "reserve_guest_pack"],
  ])("creates a private PDF with the existing response contract", async (headers, prefix, check) => {
    const f = fixture();
    const response = await f.hits(headers);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ url: "https://example.test/signed-pack", expiresAt: snapshot.deleteAfter });
    const [key, bytes] = f.storage.put.mock.calls[0];
    expect(key).toMatch(new RegExp(`^${prefix.replace(".", "\\.")}[0-9a-f]{64}\\.pdf$`));
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect(f.storage.sign).toHaveBeenCalledWith(key, Date.parse(snapshot.deleteAfter));
    expect(f.calls).toEqual(["read_case_snapshot", check, check]);
  });

  it("fails closed for missing, invalid and cross-owner credentials, expiry and pending deletion", async () => {
    const f = fixture();
    expect((await f.hits()).status).toBe(401);
    expect((await f.hits({ ...guest, ...bearer("invalid") })).status).toBe(401);
    expect((await f.hits(bearer(other))).status).toBe(404);
    expect((await f.hits({ "X-Guest-Token": "h".repeat(43) })).status).toBe(404);
    f.setDeadline("2020-01-01T00:00:00.000Z");
    expect((await f.hits(guest)).status).toBe(404);
    f.setDeadline(null);
    expect((await f.hits(bearer(owner))).status).toBe(404);
    expect(f.storage.put).not.toHaveBeenCalled();
    expect(f.storage.sign).not.toHaveBeenCalled();
    expect((await fixture(null).hits(bearer(owner))).status).toBe(503);
  });

  it("retries a storage failure without minting a link for the failed request", async () => {
    const f = fixture();
    f.storage.put.mockRejectedValueOnce(new Error("Private fixture"));
    const failed = await f.hits(guest);
    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain("Private fixture");
    expect(f.storage.sign).not.toHaveBeenCalled();
    expect((await f.hits(guest)).status).toBe(200);
    expect(f.storage.put.mock.calls[0][0]).toBe(f.storage.put.mock.calls[1][0]);
  });

  it.each([guest, bearer(owner)])("deletes a write racing case deletion and issues no link", async (headers) => {
    const f = fixture();
    f.storage.put.mockImplementationOnce(async () => f.setDeadline(null));
    expect((await f.hits(headers)).status).toBe(404);
    expect(f.storage.sign).not.toHaveBeenCalled();
    expect(f.cleanup.deleteObject).toHaveBeenCalledWith(f.storage.put.mock.calls[0][0]);
  });

  it("uses five minutes or the case deadline, rounded down to the S3 signature precision", async () => {
    expect(packLinkWindow(1234, 999_999)?.expiresAt).toBe(new Date(301_000).toISOString());
    expect(packLinkWindow(1234, 99_999)?.expiresAt).toBe(new Date(99_000).toISOString());
    expect(packLinkWindow(1234, 1999)).toBeNull();
    const client = new S3Client({ region: "us-east-1", endpoint: "http://127.0.0.1:9900", forcePathStyle: true,
      credentials: { accessKeyId: "fixture", secretAccessKey: "fixture" } });
    const deadline = Date.now() + 20_700;
    const result = (await createPackStorage("fixture", client).sign(guestKey, deadline))!;
    const fields = new URL(result.url).searchParams;
    const start = fields.get("X-Amz-Date")!;
    const signedAt = Date.parse(start.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z"));
    expect(Date.parse(result.expiresAt)).toBe(signedAt + 1000 * Number(fields.get("X-Amz-Expires")));
    expect(Date.parse(result.expiresAt)).toBeLessThanOrEqual(deadline);
    expect(Date.parse(result.expiresAt)).toBeGreaterThan(deadline - 1000);
  });

  it("sweeps guest PDFs privately in bounded batches and keeps failed cleanup available for retry", async () => {
    const f = fixture();
    f.setPurgeWork([caseId]);
    const request = () => f.app.request("/purge", { method: "POST", headers: { "X-Purge-Secret": secret } });
    f.cleanup.clearGuestPacks.mockRejectedValueOnce(new Error("S3 unavailable"));
    expect((await request()).status).toBe(503);
    expect(f.calls).not.toContain("finish_guest_pack_deletion");
    f.setPurgeWork(Array(5).fill(caseId));
    const result = await request();
    expect(result.status).toBe(200);
    expect(result.headers.get("X-Purge-More")).toBe("true");
    expect(await result.json()).toEqual({ deletedCases: 2 });
    expect(f.calls.filter((name) => name === "finish_guest_pack_deletion")).toHaveLength(5);
  });

  it("reconciles guest pack notifications repeatedly, ignores other prefixes and retries S3 failures", async () => {
    const f = fixture();
    const record = (key: string) => ({ messageId: "fixture",
      body: JSON.stringify({ source: "aws.s3", "detail-type": "Object Created",
        detail: { bucket: { name: "fixture" }, object: { key } } }) });
    const reconcile = (key: string) => reconcileCaseStorage([record(key)], "fixture", f.cleanup, f.env);
    expect(await reconcile(guestKey)).toEqual({ batchItemFailures: [] });
    expect(f.cleanup.deleteObject).not.toHaveBeenCalled();
    f.setActiveGuest(false);
    f.cleanup.deleteObject.mockRejectedValueOnce(new Error("S3 unavailable"));
    expect(await reconcile(guestKey)).toEqual({ batchItemFailures: [{ itemIdentifier: "fixture" }] });
    expect(await reconcile(guestKey)).toEqual({ batchItemFailures: [] });
    expect(await reconcile(guestKey)).toEqual({ batchItemFailures: [] });
    expect(await reconcile(guestKey.replace("/pack/", "/exhibits/"))).toEqual({ batchItemFailures: [] });
    expect(f.cleanup.deleteObject).toHaveBeenCalledTimes(3);
    expect(f.cleanup.deleteObject).toHaveBeenCalledWith(guestKey);
  });
});

/** Each page's pieces of text, with how far each sits from the page's left edge and its top. */
async function pdfPages(fixture: CaseRes) {
  const loading = getDocument({ data: await renderHearingPack(fixture, new Date("2026-12-20T15:00:00Z")) });
  const doc = await loading.promise;
  try {
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      expect(page.view).toEqual([0, 0, 612, 792]);
      const entries = (await page.getTextContent()).items.filter((item) => "str" in item);
      for (const entry of entries) {
        const [, , , , x, y] = entry.transform;
        expect(x).toBeGreaterThanOrEqual(47);
        expect(x + entry.width).toBeLessThan(567);
        expect(y).toBeGreaterThan(20);
        expect(y).toBeLessThan(771);
      }
      pages.push(entries.map((entry) => ({ text: entry.str, x: entry.transform[4], top: 792 - entry.transform[5] })));
    }
    return pages;
  } finally {
    await loading.destroy();
  }
}
async function pdfText(fixture: CaseRes, minX = 0, maxX = Infinity) {
  return (await pdfPages(fixture)).map((page) =>
    page.filter(({ x }) => x >= minX && x <= maxX).map(({ text }) => text).join(" "));
}
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

describe("hearing pack PDF", () => {
  it("prints the exact approved wording, dates, history and no private URLs", async () => {
    const pages = await pdfText(snapshot);
    const text = flat(pages.join(" "));
    for (const value of [snapshot.title, snapshot.notes!, HEARING_DAY_TITLE, ...HEARING_DAY_CHECKLIST, SCORE_CAPTION, "Your rounds", "Clarity 78 out of 100"]) {
      expect(text).toContain(flat(value));
    }
    expect(text).toContain("Hearing January 20, 2027 Application LTB Form T6, repairs Tenant Sam Rivera " +
      "Landlord Example Property Management Ltd. Address Unit 4, 88 Example Avenue, Toronto File number SAMPLE-T6-0001 Practice so far 1 round");
    for (const { url, name, by } of LEGAL_HELP) {
      expect(text).toContain(`${name} (${by})`);
      expect(text.replaceAll(" ", "")).toContain(url);
      // A long address breaks after a slash or a hyphen, never inside a word, so people can type it from paper.
      const printed = new RegExp([...url].map((char) => char.replace(/[^\w]/, "\\$&")).join(" ?")).exec(text)?.[0];
      expect(printed).not.toMatch(/[^/-] /);
    }
    pages.forEach((page, i) => {
      expect(flat(page)).toContain(flat(FOOTER_NOTE));
      expect(page).toContain(`Page ${i + 1} of ${pages.length}`);
    });
    expect(text).not.toContain("secret-evidence-url");
    expect(text).not.toContain("round-secret");
  });

  it("filters failed exhibits and unchecked events, keeps approved linked events and shows readable replacements", async () => {
    const failed = { ...snapshot.exhibits[1], status: "failed" as const, title: "Unreadable exhibit fixture" };
    const approved = { ...snapshot.timeline[1], what: "Fictional approved linked event" };
    const earlier = { ...snapshot.timeline[0], what: "Fictional earlier event" };
    const single = { ...snapshot, exhibits: [failed], timeline: [approved, earlier,
      { ...snapshot.timeline[2], approved: false, what: "Private draft fixture" }] };
    const text = flat((await pdfText(single)).join(" "));
    expect(text).not.toContain(failed.title);
    expect(text).not.toContain("Private draft fixture");
    expect(text).toContain(`${approved.what} Exhibit 2`);
    expect(text.indexOf(earlier.what)).toBeLessThan(text.indexOf(approved.what));
    expect(flat((await pdfText({ ...single, exhibits: [{ ...failed, status: "read", title: "Readable replacement" }] })).join(" ")))
      .toContain("Exhibit 2 Readable replacement");
  });

  it("gives a Small Claims case its own facts and free legal help, and nothing from the LTB", async () => {
    const text = flat((await pdfText({ ...snapshot, type: "SMALL_CLAIMS", title: "Unpaid kitchen invoice", hearingDate: "2027-02-04",
      notes: undefined, exhibits: [], timeline: [], details: {
        fileNumber: "SC-26-00001234-0000", plaintiffName: "Sam Rivera Design", defendantName: "Example Renovations Inc." } })).join(" "));
    expect(text).toContain("Trial February 4, 2027 Court Small Claims Court Plaintiff Sam Rivera Design " +
      "Defendant Example Renovations Inc. Claim number SC-26-00001234-0000 Practice so far 1 round");
    const help = text.slice(text.indexOf("Free legal help")).replaceAll(" ", "");
    let last = -1;
    for (const service of [
      "Free Legal Advice Hotline (Pro Bono Ontario) https://www.probonoontario.org/",
      "Go to your trial (Steps to Justice) https://stepstojustice.ca/steps/tribunals-and-courts/4-go-your-trial/",
      "Small Claims Court guided pathways (Steps to Justice) https://stepstojustice.ca/guided-pathways/small-claims-court/",
      "Small Claims Court (Superior Court of Justice) https://www.ontariocourts.ca/scj/small-claims-court/",
      "Law Society Referral Service (Law Society of Ontario) https://lso.ca/public-resources/finding-a-lawyer-or-paralegal/law-society-referral-service",
    ]) {
      const at = help.indexOf(service.replaceAll(" ", ""));
      expect(at).toBeGreaterThan(last);
      last = at;
    }
    expect(help.match(/https:/g)).toHaveLength(5);
    expect(text).not.toMatch(/LTB|Landlord|Tenant|Application|Address|File number|Hearing-day/);
  });

  it("renders a single-page empty case with the LTB checklist omitted for Small Claims", async () => {
    const pages = await pdfText({ ...snapshot, type: "SMALL_CLAIMS", hearingDate: undefined, notes: undefined,
      details: {}, exhibits: [], timeline: [], rounds: [] });
    expect(pages).toHaveLength(1);
    const text = flat(pages[0]);
    for (const empty of ["No checked events yet.", "No exhibits yet.", "No notes yet.", "Practice so far 0 rounds"]) expect(text).toContain(empty);
    expect(text).not.toContain(HEARING_DAY_TITLE);
    expect(text).not.toContain("Your rounds"); // no rounds, no section
    expect(text).not.toMatch(/No date saved|File number|Address|—/); // only saved facts, never a dash for a blank
  });

  const small: CaseRes = { ...snapshot, type: "SMALL_CLAIMS", title: "Unpaid kitchen invoice", notes: "Ask for the deposit.",
    details: { plaintiffName: "Sam Rivera Design", defendantName: "Example Renovations Inc." } };
  const rounds = (count: number) => Array.from({ length: count }, (_, i) =>
    ({ id: `round-${i}`, startedAt: `2026-12-${String(i + 1).padStart(2, "0")}T15:00:00Z`, clarity: 60 + i }));
  const events = (count: number) => Array.from({ length: count }, (_, i) => ({ ...snapshot.timeline[0], id: `event-${i}`,
    date: new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10), exhibitNumber: (i % 6) + 1,
    what: `Begin${i} ${"the heat is still off ".repeat(i % 4)}finish${i}.` }));

  it("puts Your rounds under Free legal help when only that column has room, so the pack stays on one page", async () => {
    const base = { ...small, timeline: events(6), exhibits: snapshot.exhibits.slice(0, 4) };
    expect(await pdfText({ ...base, rounds: [] })).toHaveLength(1);
    const pages = await pdfText({ ...base, rounds: rounds(3) }, 330);
    expect(pages).toHaveLength(1);
    expect(flat(pages[0])).toMatch(/Free legal help .* Your rounds .* Round 3: Clarity 62 out of 100/);
  });

  it.each([
    ["T6", snapshot], ["Small Claims", small],
    ["Small Claims with long notes", { ...small, notes: "Ask for the deposit. ".repeat(20), exhibits: snapshot.exhibits.slice(0, 4) }],
  ])("%s: no nearly empty last page, no event or list cut in two, and exhibits before rounds", async (_, base) => {
    for (const eventCount of [2, 7, 12, 30]) for (const roundCount of [0, 1, 5, 15]) {
      const pages = await pdfPages({ ...base, timeline: events(eventCount), rounds: rounds(roundCount) });
      const on = (words: string) => pages.flatMap((page, i) => page.some(({ text }) => text.includes(words)) ? [i] : []);
      const what = `${eventCount} events, ${roundCount} rounds`;
      for (let i = 0; i < eventCount; i++) {
        expect(on(`Begin${i} `), what).toHaveLength(1);
        expect(on(`finish${i}.`), what).toEqual(on(`Begin${i} `));
      }
      for (const list of ["Your exhibits", "Your rounds", "Free legal help"]) {
        expect(on(list), what).toHaveLength(list === "Your rounds" && !roundCount ? 0 : 1);
      }
      if (roundCount) { // on an earlier page, or on the same one to the left or higher up
        const [exhibits, practice] = ["Your exhibits", "Your rounds"].map((list) =>
          pages.flatMap((page, i) => page.filter(({ text }) => text === list).map((at) => ({ ...at, page: i })))[0]);
        const first = exhibits.page - practice.page || (exhibits.x < 50 ? 0 : exhibits.top - practice.top);
        expect(first, what).toBeLessThanOrEqual(0);
      }
      if (pages.length === 1) continue;
      const last = pages.at(-1)!.filter(({ top }) => top > 60 && top < 740); // between the band and the footer
      expect(Math.max(...last.map(({ top }) => top)), what).toBeGreaterThan(225);
      expect(Math.min(...last.map(({ x }) => x)), what).toBeLessThan(50);
    }
  }, 20_000);

  it("keeps tall rows, unbroken notes and non-Latin text when they flow across pages", async () => {
    const word = "Réparation".repeat(118);
    const pages = await pdfText({ ...snapshot, title: "Été à Montréal · 臺灣 한국어",
      notes: `Début note\n${word}\nFin note\nالعربية · עברית · हिन्दी`,
      timeline: Array.from({ length: 9 }, (_, i) => ({
        ...snapshot.timeline[0], id: `long-${i}`, what: `Début événement ${i} ${word} Fin événement ${i}`,
      })),
    });
    const text = flat(pages.join(" "));
    expect(pages.length).toBeGreaterThan(3);
    expect(text).toContain("Été à Montréal · 臺灣 한국어");
    const notesPages = await pdfText({ ...snapshot, notes: `Début note\n${word}\nFin note` }, 330);
    const notesOnly = flat(notesPages.join(" ")).replace(/Your notes|Page \d+ of \d+|Pro Se is a practice tool[^.]*\./g, "");
    expect(notesOnly.replaceAll(" ", "")).toContain(`Débutnote${word}Finnote`);
    for (let i = 0; i < 9; i++) expect(text).toContain(`Fin événement ${i}`);
    expect(text).toContain("Fin note");
    // Exercise font shaping for RTL and Indic text, even though a PDF text
    // extractor may present their glyphs in a different reading order.
    expect(text).toMatch(/[\u0600-\u06ff]/u);
    expect(text).toMatch(/[\u0590-\u05ff]/u);
    expect(text).toMatch(/[\u0900-\u097f]/u);
  }, 20_000);

  it("wraps long CJK text without spaces and retains the entire timeline", async () => {
    const count = 16;
    const sentence = "房屋管理員在工作日查看了維修記錄。".repeat(89);
    const pages = await pdfText({ ...snapshot, timeline: Array.from({ length: count }, (_, index) => ({
      ...snapshot.timeline[0], id: `cjk-${index}`, what: `起始${index}${sentence}最後${index}`,
    })) }, 121, 252);
    const text = flat(pages.join(" ")).replaceAll("What happened", "").replace(/\s+/gu, "");
    expect(text.match(/房屋管理員在工作日查看了維修記錄。/gu)).toHaveLength(count * 89);
    expect(text).toContain("起始0");
    expect(text).toContain(`最後${count - 1}`);
  }, 20_000);
});
