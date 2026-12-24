import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { PDFDocument } from "pdf-lib";
import { createApp } from "../../src/app.ts";
import { createCaseStorage } from "../../src/case-storage.ts";
import { createEvidenceStorage } from "../../src/evidence-storage.ts";
import { reconcileCaseStorage } from "../../src/retention.ts";

const origin = "https://sb97-fixture.example.test";
const params = {
  reserve_evidence_upload: ["p_case_id", "p_content_type", "p_bytes", "p_sha256", "p_proof"],
  reserve_evidence_replacement: ["p_case_id", "p_exhibit_id", "p_request_id", "p_content_type", "p_bytes", "p_sha256", "p_proof"],
  claim_current_evidence_read: ["p_exhibit_id", "p_claim_id", "p_proof", "p_replacement_request_id"],
  finish_current_evidence_read: ["p_exhibit_id", "p_claim_id", "p_proof", "p_result", "p_failure", "p_object_id"],
  read_case_snapshot: ["case_id"],
  evidence_download_objects: ["p_case_id", "p_proof"],
  replace_case_timeline: ["case_id", "events", "token_digest", "p_proof"],
  case_accepts_storage_object: ["p_case_id", "p_user_id", "p_key"],
};

export async function verifyEvidenceReplacementStorage({ rpc, subject, proof, caseId, endpoint }) {
  const storageUrl = new URL(endpoint);
  assert.equal(storageUrl.origin, "http://127.0.0.1:" + storageUrl.port);
  assert.notEqual(storageUrl.port, "");
  const bucket = "sb97-fixture-" + randomUUID().slice(0, 8);
  const client = new S3Client({ endpoint, forcePathStyle: true, region: "us-east-1", maxAttempts: 1,
    credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY } });
  await client.send(new CreateBucketCommand({ Bucket: bucket }));
  const storage = createEvidenceStorage(bucket, client);
  const cleanup = createCaseStorage(bucket, client);
  const keys = await generateKeyPair("ES256");
  const token = await new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: "fixture" }).setSubject(subject)
    .setIssuer(origin).setAudience(origin).setExpirationTime("5 minutes").sign(keys.privateKey);
  const transport = async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, origin);
    if (url.pathname === "/auth/jwks") return Response.json({ keys: [{ ...await exportJWK(keys.publicKey), kid: "fixture" }] });
    const name = url.pathname.split("/").at(-1);
    assert(Object.hasOwn(params, name));
    const auth = new Headers(init.headers).get("authorization");
    const service = name === "case_accepts_storage_object";
    if (service) assert.match(auth, /^AWS4-HMAC-SHA256 /);
    else assert.equal(auth, "Bearer " + token);
    const body = JSON.parse(init.body);
    const args = params[name].map((param) => param === "events" ? JSON.stringify(body[param]) : body[param] ?? null);
    const sql = `select public.${name}(${args.map((_, index) => "$" + (index + 1)).join(",")}) as result`;
    return Response.json(await rpc(service ? "service_role" : "authenticated", sql, args, service ? undefined : subject));
  };
  const env = { awsRegion: "us-east-1", backendUrl: origin, publishableKey: "local-fixture",
    writeProof: proof, fetch: transport, version: "fixture" };
  const app = createApp(env, undefined, undefined, undefined, { storage,
    read: async () => ({ title: "Fictional replacement", summary: "Fictional summary", maskedText: "Account number is 12345678",
      events: [{ date: "2026-11-03", what: "Account number is 12345678" }] }),
  });
  const request = (path, body, method = "POST") => app.request(path, {
    method, headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const requireJson = async (response) => {
    assert.equal(response.status, 200);
    return response.json();
  };
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 11; i++) pdf.addPage();
  const bad = await pdf.save();
  const good = await readFile(new URL("../../../web/public/sample/exhibit-1.png", import.meta.url));
  const reserve = (bytes, replace) => request("/evidence/upload-url", { caseId, fileName: replace ? "fictional.png" : "fictional.pdf",
    contentType: replace ? "image/png" : "application/pdf",
    sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("base64"), ...(replace ? { replace } : {}) });
  const post = async (upload, bytes, overrides = {}) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ ...upload.fields, ...overrides })) form.set(key, value);
    form.set("file", new Blob([bytes], { type: upload.fields["Content-Type"] }), "fictional");
    const response = await fetch(upload.url, { method: "POST", body: form });
    await response.body?.cancel();
    return response.status;
  };
  const before = await requireJson(await reserve(bad));
  const readPath = "/evidence/" + before.exhibitId + "/read";
  assert((await post(before.upload, bad)) < 300);
  assert.equal((await requireJson(await request(readPath))).exhibit.failReason, "too_many_pages");
  const timeline = await requireJson(await request(`/cases/${caseId}/timeline`, { events: [
    { date: "2026-11-02", what: "Fictional manual event", source: "user", exhibitNumber: before.exhibitNumber, approved: true },
  ] }, "PUT"));
  const replace = { exhibitId: before.exhibitId, requestId: randomUUID() };
  const after = await requireJson(await reserve(good, replace));
  assert.equal(after.exhibitId, before.exhibitId);
  assert.equal(after.exhibitNumber, before.exhibitNumber);
  assert.notEqual(after.upload.fields.key, before.upload.fields.key);
  assert((await post(after.upload, good, { key: before.upload.fields.key })) >= 400);
  const altered = Buffer.from(good);
  altered[altered.length - 1] ^= 1;
  // Some compatible servers check the signed form fields without hashing the bytes.
  if (await post(after.upload, altered) < 300) {
    await assert.rejects(storage.read({ key: after.upload.fields.key, contentType: "image/png", sizeBytes: good.length,
      sha256: createHash("sha256").update(good).digest("base64") }), { reason: "unreadable" });
  }
  assert((await post(after.upload, good)) < 300);
  const saved = await requireJson(await request(readPath, { replacementRequestId: replace.requestId }));
  assert.equal(saved.exhibit.status, "read");
  assert.equal(saved.exhibit.contentType, "image/png");
  assert.equal(saved.events.find(({ approved }) => approved).id, timeline.timeline[0].id);
  assert.equal(saved.events.find(({ source }) => source === "ai").what, "Account number is [hidden]");

  // Simulate a valid old form completing after the replacement.
  assert((await post(before.upload, bad)) < 300);
  const notification = (key) => ({ messageId: randomUUID(), body: JSON.stringify({
    source: "aws.s3", "detail-type": "Object Created", detail: { bucket: { name: bucket }, object: { key } },
  }) });
  const records = [notification(before.upload.fields.key), notification(after.upload.fields.key)];
  assert.deepEqual(await reconcileCaseStorage(records, bucket, cleanup, env), { batchItemFailures: [] });
  assert.deepEqual(await reconcileCaseStorage(records, bucket, cleanup, env), { batchItemFailures: [] });
  const oldLink = await storage.download(before.upload.fields.key, "application/pdf", "retired.pdf", 60);
  const old = await fetch(oldLink);
  assert.equal(old.status, 404);
  await old.body?.cancel();
  const snapshot = await requireJson(await request(`/cases/${caseId}`, undefined, "GET"));
  assert.equal(snapshot.exhibits.length, 1);
  const signed = await fetch(snapshot.exhibits[0].fileUrl);
  assert.equal(signed.status, 200);
  assert.equal(signed.headers.get("content-type"), "image/png");
  assert.equal(signed.headers.get("content-disposition"), `inline; filename="exhibit-${after.exhibitNumber}.png"`);
  assert.deepEqual(Buffer.from(await signed.arrayBuffer()), good);
}
