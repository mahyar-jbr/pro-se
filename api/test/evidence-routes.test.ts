import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { LIMITS, UPLOAD_TYPES, type Exhibit, type ReadRes, type UploadType } from "../contract.ts";
import { createApp } from "../src/app.ts";
import { validateEvidenceFile } from "../src/evidence-file.ts";
import { signedEvidenceLink, type EvidenceDeps } from "../src/evidence-routes.ts";
import { createEvidenceStorage, evidenceExtensions, EvidenceFileError } from "../src/evidence-storage.ts";
import { S3Client } from "@aws-sdk/client-s3";

const origin = "https://backend.example.test";
const owner = "fictional-verified-owner";
const caseId = "199fc2bf-4da4-4e2f-9c4e-cf5a54934c2a";
const exhibitId = "98b73536-ba0e-4236-ab5a-980a29e3c35f";
const objectId = "4e5daaba-5765-4425-ab53-ae3a2cd33c54";
const replacementRequest = "f49067a5-313c-4758-9ed5-5984134cb6a3";
const proof = "fictional-api-testing-proof";
const deleteAfter = new Date(Date.now() + 86400_000).toISOString();
const key = `cases/${owner}/${caseId}/exhibits/${exhibitId}.pdf`;
const download = "https://files.example.test/signed";
const keys = await generateKeyPair("ES256");
const jwk = { ...await exportJWK(keys.publicKey), kid: "evidence-fixture" };
const bearer = async (subject = owner) => "Bearer " + await new SignJWT({})
  .setProtectedHeader({ alg: "ES256", kid: jwk.kid }).setIssuer(origin).setAudience(origin)
  .setSubject(subject).setExpirationTime("5 minutes").sign(keys.privateKey);
const sample = (name: string) => readFile(new URL(`../../web/public/sample/${name}`, import.meta.url));
const pdf = await sample("exhibit-6.pdf");
const sha256 = createHash("sha256").update(pdf).digest("base64");
const payload = { caseId, fileName: "A fictional PDF.pdf", contentType: "application/pdf", sizeBytes: pdf.length, sha256 };
const base: Exhibit = { id: exhibitId, title: "Untitled", number: 1, status: "uploaded", contentType: "application/pdf" };

async function fixture() {
  const authorization = await bearer();
  const stranger = await bearer("fictional-neighbour");
  const stored = vi.fn<EvidenceDeps["storage"]["read"]>(async () => pdf);
  const presign = vi.fn<EvidenceDeps["storage"]["upload"]>(async () => ({ url: "https://files.example.test", fields: {} }));
  const sign = vi.fn<EvidenceDeps["storage"]["download"]>(async () => download);
  const model = vi.fn<EvidenceDeps["read"]>(async () => ({
    title: "Fictional account 12345678", date: "2026-11-03",
    summary: "Account number is 12345678.", maskedText: "Card 4111111111111111 " + "x".repeat(2000),
    events: [{ date: "2026-11-03", what: "Bank account 12345678." }, { date: "2026-02-31", what: "Invalid date" }],
  }));
  let claim: string | undefined;
  let exhibit = { ...base };
  let result: ReadRes | undefined;
  let replaced = false;
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === "/auth/jwks") return Response.json({ keys: [jwk] });
    if (new Headers(init?.headers).get("Authorization") !== authorization) return Response.json(null);
    const body = JSON.parse(String(init?.body));
    if (path === "/rest/rpc/read_case_snapshot") {
      return Response.json({ id: caseId, type: "LTB_T6", title: "Fixture", details: {}, deleteAfter,
        canExtendDelete: false, exhibits: [{ ...exhibit, s3_key: key }], timeline: [], rounds: [] });
    }
    expect(body.p_proof).toBe(proof);
    if (path.endsWith("/evidence_download_objects")) return Response.json(replaced ? { [exhibitId]: objectId } : {});
    if (path.endsWith("/reserve_evidence_replacement")) {
      expect(body).toMatchObject({ p_exhibit_id: exhibitId, p_request_id: replacementRequest, p_sha256: sha256 });
      if (exhibit.status !== "failed") return Response.json({ status: "conflict" });
      replaced = true;
      return Response.json({ status: "reserved", exhibitId, exhibitNumber: 1, deleteAfter, objectId });
    }
    if (path.endsWith("/reserve_evidence_upload")) {
      expect(body).toEqual({ p_case_id: caseId, p_content_type: payload.contentType, p_bytes: payload.sizeBytes, p_sha256: sha256, p_proof: proof });
      return Response.json({ status: "reserved", exhibitId, exhibitNumber: 1, deleteAfter });
    }
    if (path.endsWith("/claim_current_evidence_read")) {
      if (body.p_replacement_request_id && (!replaced || body.p_replacement_request_id !== replacementRequest)) {
        return Response.json({ status: "pending" });
      }
      const object = replaced ? { objectId } : {};
      if (result?.exhibit.status === "read") return Response.json({ status: "read", caseId, deleteAfter, read: result, ...object });
      if (claim) return Response.json({ status: "pending" });
      claim = body.p_claim_id;
      return Response.json({ status: "ready", caseId, caseType: "LTB_T6", number: 1,
        contentType: payload.contentType, sizeBytes: payload.sizeBytes, sha256, ...object });
    }
    if (path.endsWith("/finish_current_evidence_read")) {
      expect(body.p_claim_id).toBe(claim);
      expect(body.p_object_id).toBe(replaced ? objectId : null);
      claim = undefined;
      if (body.p_failure) exhibit = { ...base, status: "failed", failReason: body.p_failure };
      else exhibit = { ...base, title: body.p_result.title, date: body.p_result.date, status: "read" };
      result = { exhibit, summary: body.p_result?.summary ?? "", events: body.p_result?.events.map((event: object) =>
        ({ ...event, id: "fixture-id", exhibitNumber: 1, approved: false, source: "ai" })) ?? [] };
      return Response.json({ status: result.exhibit.status, caseId, deleteAfter, read: result });
    }
    throw new Error("Unexpected fixture RPC");
  });
  const env = { backendUrl: origin, publishableKey: "public-fixture", writeProof: proof, version: "test", fetch };
  const create = (changes = {}) => createApp({ ...env, ...changes }, undefined, undefined, undefined, {
    storage: { read: stored, upload: presign, download: sign }, read: model,
  });
  const app = create();
  const path = `/evidence/${exhibitId}/read`;
  const request = (path: string, { method = "POST", body, auth = authorization }: { method?: string; body?: unknown; auth?: string | null } = {}) =>
    app.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: {
      "Content-Type": "application/json", "X-Guest-Token": "g".repeat(43), "X-User-Id": "spoofed",
      ...(auth ? { Authorization: auth } : {}),
    } });
  return { authorization, stranger, create, path, fetch, request, stored, model, presign, sign };
}

describe("private evidence routes", () => {
  it("binds a replacement POST and read to one generation without exposing the object ID", async () => {
    const f = await fixture();
    const replacement = { ...payload, replace: { exhibitId, requestId: replacementRequest } };
    expect((await f.request("/evidence/upload-url", { body: replacement })).status).toBe(409);
    expect(f.presign).not.toHaveBeenCalled();
    f.stored.mockRejectedValueOnce(new EvidenceFileError("unreadable"));
    expect((await f.request(f.path)).status).toBe(200);
    const result = await f.request("/evidence/upload-url", { body: replacement });
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ exhibitId, exhibitNumber: 1 });
    const newKey = key.replace(exhibitId, objectId);
    expect(f.presign).toHaveBeenCalledWith({ key: newKey, contentType: payload.contentType, sizeBytes: payload.sizeBytes, sha256 }, 300);
    expect((await f.request(f.path, { body: { replacementRequestId: exhibitId } })).status).toBe(409);
    expect(f.stored).toHaveBeenCalledTimes(1);
    const read = await f.request(f.path, { body: { replacementRequestId: replacementRequest } });
    expect(read.status).toBe(200);
    expect(await read.text()).not.toContain(objectId);
    expect(f.stored).toHaveBeenLastCalledWith(expect.objectContaining({ key: newKey, sha256 }));
    const saved = await f.request(`/cases/${caseId}`, { method: "GET" });
    expect(saved.status).toBe(200);
    expect(await saved.text()).not.toContain(objectId);
    expect(f.sign).toHaveBeenLastCalledWith(newKey, "application/pdf", "exhibit-1.pdf", 300);
  });
  it("requires a valid signed-in token and D77, with no S3 access on unauthorized attempts", async () => {
    const f = await fixture();
    for (const auth of [null, "Bearer bad.token.here"]) {
      for (const path of [f.path, "/evidence/upload-url"]) {
        const res = await f.request(path, { auth, body: payload });
        expect(res.status).toBe(401);
        expect(res.headers.get("Cache-Control")).toBe("no-store");
      }
    }
    expect((await f.request(f.path, { auth: f.stranger })).status).toBe(404);
    expect((await f.request("/evidence/upload-url", { auth: f.stranger, body: payload })).status).toBe(404);
    expect((await f.create({ writeProof: undefined }).request(f.path, {
      method: "POST", headers: { Authorization: f.authorization },
    })).status).toBe(403);
    expect(f.stored).not.toHaveBeenCalled();
    expect(f.presign).not.toHaveBeenCalled();
  });

  it("rejects unsupported types, oversized and malformed requests before storage or database operations", async () => {
    const f = await fixture();
    for (const [changes, status] of [
      [{ contentType: "image/svg+xml" }, 400], [{ sizeBytes: LIMITS.maxFileBytes + 1 }, 413], [{ sizeBytes: 0 }, 400],
      [{ sha256: "bad" }, 400], [{ fileName: "x".repeat(6000) }, 413], [{ userId: "spoofed" }, 400],
      [{ storageKey: "foreign" }, 400],
    ] as const) {
      expect((await f.request("/evidence/upload-url", { body: { ...payload, ...changes } })).status).toBe(status);
    }
    expect(f.presign).not.toHaveBeenCalled();
    expect(f.fetch.mock.calls.every(([url]) => new URL(String(url)).pathname === "/auth/jwks")).toBe(true);
  });

  it("signs a five-minute form using the JWT subject and never forwards the submitted filename", async () => {
    const f = await fixture();
    const res = await f.request("/evidence/upload-url", { body: payload });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ exhibitId, exhibitNumber: 1, upload: { url: "https://files.example.test" } });
    expect(f.presign).toHaveBeenCalledExactlyOnceWith({
      key, contentType: "application/pdf", sizeBytes: payload.sizeBytes, sha256,
    }, 300);
  });

  it("takes one read claim, masks all output, deduplicates concurrent retries and signs only owned read exhibits", async () => {
    const f = await fixture();
    let release = () => {};
    const hold = new Promise<void>((resolve) => { release = resolve; });
    f.stored.mockImplementationOnce(async () => { await hold; return pdf; });
    const inFlight = f.request(f.path);
    await vi.waitFor(() => expect(f.stored).toHaveBeenCalledOnce());
    expect((await f.request(f.path)).status).toBe(409);
    release();
    const response = await inFlight;
    expect(response.status).toBe(200);
    const read: ReadRes = await response.json();
    expect(read).toMatchObject({
      exhibit: { title: "Fictional account [hidden]", date: "2026-11-03", status: "read", contentType: "application/pdf", fileUrl: download },
      summary: "Account number is [hidden].", events: [{ what: "Bank account [hidden].", approved: false }],
    });
    const sent = f.fetch.mock.calls.find(([url]) => String(url).endsWith("/finish_current_evidence_read"));
    expect(JSON.parse(String(sent?.[1]?.body)).p_result.maskedText).toEqual("Card [hidden] " + "x".repeat(1486));
    expect(await (await f.request(f.path)).json()).toEqual(read);
    expect(f.model).toHaveBeenCalledOnce();
    expect(f.stored).toHaveBeenCalledOnce();
    const snapshot = await (await f.request(`/cases/${caseId}`, { method: "GET" })).json();
    expect(snapshot.exhibits).toEqual([read.exhibit]);
    expect(await f.request(`/cases/${caseId}`, { method: "GET", auth: f.stranger })).toHaveProperty("status", 404);
  });

  it("persists unsupported actual bytes and storage failures, then clears the reason on retry", async () => {
    const f = await fixture();
    f.stored.mockResolvedValueOnce(await sample("exhibit-1.png"));
    const first: ReadRes = await (await f.request(f.path)).json();
    expect(first.exhibit).toMatchObject({ status: "failed", failReason: "unreadable", contentType: "application/pdf" });
    expect(first.exhibit).not.toHaveProperty("fileUrl");
    expect(f.model).not.toHaveBeenCalled();
    f.stored.mockRejectedValueOnce(new Error("private storage details"));
    const second: ReadRes = await (await f.request(f.path)).json();
    expect(second.exhibit.failReason).toBe("network");
    const third: ReadRes = await (await f.request(f.path)).json();
    expect(third.exhibit.status).toBe("read");
    expect(third.exhibit).not.toHaveProperty("failReason");
  });
});

describe("evidence file validation", () => {
  it("checks genuine JPEG, PNG and WebP containers and rejects truncation and mismatched signatures", async () => {
    for (const [name, type] of [
      ["exhibit-3.jpg", "image/jpeg"], ["exhibit-1.png", "image/png"], ["thumbs/exhibit-3.webp", "image/webp"],
    ] as const) {
      const bytes = await sample(name);
      await expect(validateEvidenceFile(bytes, type)).resolves.toBeUndefined();
      await expect(validateEvidenceFile(bytes.subarray(0, 30), type)).rejects.toMatchObject({ reason: "unreadable" });
      await expect(validateEvidenceFile(pdf, type)).rejects.toMatchObject({ reason: "unreadable" });
    }
  });

  it("accepts ten real PDF pages, rejects eleven and rejects a corrupted PDF", async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < LIMITS.maxPdfPages; i++) doc.addPage();
    await expect(validateEvidenceFile(await doc.save(), "application/pdf")).resolves.toBeUndefined();
    doc.addPage();
    await expect(validateEvidenceFile(await doc.save(), "application/pdf")).rejects.toMatchObject({ reason: "too_many_pages" });
    await expect(validateEvidenceFile(Buffer.from("%PDF-1.7\nFake\n%%EOF\n"), "application/pdf")).rejects.toMatchObject({ reason: "unreadable" });
  });

  it("uses exact SDK policy conditions and signs a GET that opens as the exhibit's own type and is never cached", async () => {
    const client = new S3Client({ region: "us-east-1", credentials: { accessKeyId: "fixture", secretAccessKey: "fixture" } });
    const storage = createEvidenceStorage("fixture-bucket", client);
    const form = await storage.upload({ key, contentType: "application/pdf", sizeBytes: 500, sha256 }, 300);
    const policy = JSON.parse(Buffer.from(form.fields.Policy, "base64").toString());
    expect(policy.conditions).toEqual(expect.arrayContaining([
      { key }, { "Content-Type": "application/pdf" }, { "x-amz-checksum-sha256": sha256 },
      ["content-length-range", 500, 500],
    ]));
    expect(Date.parse(policy.expiration) - Date.now()).toBeGreaterThan(298_000);
    for (const type of UPLOAD_TYPES) {
      const name = `exhibit-1.${evidenceExtensions[type]}`;
      const url = new URL(await storage.download(key, type, name, 300));
      expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
      expect(url.searchParams.get("response-cache-control")).toBe("no-store");
      expect(url.searchParams.get("response-content-disposition")).toBe(`inline; filename="${name}"`);
      expect(url.searchParams.get("response-content-type")).toBe(type);
    }
  });

  it("gives no link to a file that isn't one of our four types, because it would open in the browser", async () => {
    const storage = { upload: vi.fn(), read: vi.fn(), download: vi.fn(async () => download) };
    const link = (contentType: string) => signedEvidenceLink(storage, owner, caseId,
      { ...base, status: "read", contentType: contentType as UploadType }, deleteAfter);
    for (const type of UPLOAD_TYPES) expect(await link(type)).toBe(download);
    storage.download.mockClear();
    for (const type of ["text/html", "image/svg+xml", "application/xhtml+xml", "toString"]) expect(await link(type)).toBeUndefined();
    expect(storage.download).not.toHaveBeenCalled();
  });
});
