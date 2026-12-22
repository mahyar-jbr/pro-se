/** Optional RustFS + real HTTP fixture. Its Data API adapter uses native PostgreSQL roles. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { createApp } from "../../src/app.ts";
import { createCaseStorage } from "../../src/case-storage.ts";
import { createPackStorage } from "../../src/pack-storage.ts";
import { reconcileCaseStorage } from "../../src/retention.ts";
import { tokenDigest } from "../../../db/guest.ts";

const origin = "https://sb57-fixture.example.test";
const purgeSecret = "fictional-purge-credential";
const params = {
  read_case_snapshot: ["case_id", "token_digest"],
  reserve_guest_pack: ["p_case_id", "p_token_digest"],
  owned_pack_deadline: ["p_case_id", "p_proof"],
  begin_owned_case_deletion: ["p_case_id", "p_proof"],
  finish_owned_case_deletion: ["p_case_id", "p_proof"],
  purge_expired_guests: [],
  take_due_case_deletions: [],
  finish_due_case_deletion: ["p_case_id", "p_user_id"],
  take_due_guest_pack_deletions: [],
  finish_guest_pack_deletion: ["p_case_id"],
  take_retired_evidence_objects: [],
  finish_retired_evidence_object: ["p_key"],
  case_accepts_storage_object: ["p_case_id", "p_user_id", "p_key"],
  guest_pack_storage_active: ["p_case_id"],
};

export async function verifyPackStorage({ rpc, pool, subject, proof, caseId, sample, endpoint }) {
  const storageUrl = new URL(endpoint);
  assert.equal(storageUrl.origin, "http://127.0.0.1:" + storageUrl.port);
  const bucket = "sb57-fixture-" + randomUUID().slice(0, 8);
  const client = new S3Client({ endpoint, forcePathStyle: true, region: "us-east-1", maxAttempts: 1,
    credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY } });
  await client.send(new CreateBucketCommand({ Bucket: bucket }));
  const storage = createPackStorage(bucket, client);
  const cleanup = createCaseStorage(bucket, client);
  const keys = await generateKeyPair("ES256");
  const token = await new SignJWT({ sub: subject }).setProtectedHeader({ alg: "ES256", kid: "fixture" })
    .setIssuer(origin).setAudience(origin).setExpirationTime("5 minutes").sign(keys.privateKey);
  const transport = async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, origin);
    if (url.pathname === "/auth/jwks") return Response.json({ keys: [{ ...await exportJWK(keys.publicKey), kid: "fixture" }] });
    const name = url.pathname.split("/").at(-1);
    assert(Object.hasOwn(params, name));
    const auth = new Headers(init.headers).get("authorization");
    const service = auth.startsWith("AWS4-HMAC-SHA256 ");
    if (!service) assert.equal(auth, "Bearer " + token);
    const body = JSON.parse(init.body);
    const args = params[name].map((param) => body[param] ?? null);
    const sql = `select public.${name}(${args.map((_, index) => "$" + (index + 1)).join(",")}) as result`;
    return Response.json(await rpc(service ? "service_role" : "authenticated", sql, args, service ? undefined : subject));
  };
  const env = { awsRegion: "us-east-1", backendUrl: origin, publishableKey: "local-fixture",
    writeProof: proof, purgeSecret, fetch: transport, version: "fixture" };
  const browserURL = process.env.SB57_BROWSER_URL;
  if (browserURL) assert.match(browserURL, /^http:\/\/127\.0\.0\.1:\d+$/);
  const front = new Hono();
  if (browserURL) front.use("*", cors({ origin: browserURL, allowHeaders: ["X-Guest-Token", "Content-Type"] }));
  front.route("/", createApp(env, undefined, undefined, undefined, undefined, cleanup, storage));
  const server = serve({ fetch: front.fetch, hostname: "127.0.0.1", port: browserURL ? 18758 : 0 });
  try {
    if (!server.listening) await new Promise((resolve, reject) => server.once("listening", resolve).once("error", reject));
    const api = "http://127.0.0.1:" + server.address().port;
    const owner = { authorization: "Bearer " + token };
    const guest = { "X-Guest-Token": sample.access.token };
    const pack = (id, headers) => fetch(`${api}/pack/${id}`, { headers });
    const urlFor = async (id, headers) => {
      const response = await pack(id, headers);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const { url, expiresAt } = await response.json();
      assert(Date.parse(expiresAt) - Date.now() <= 300_000);
      assert.equal(new URL(url).origin, storageUrl.origin);
      return url;
    };
    const ownUrl = await urlFor(caseId, owner);
    const guestUrl = await urlFor(sample.id, guest);
    for (const url of [ownUrl, guestUrl]) {
      const object = await fetch(url);
      assert.equal(object.status, 200);
      assert.equal(object.headers.get("content-type"), "application/pdf");
      assert.equal(object.headers.get("content-disposition"), 'attachment; filename="pro-se-hearing-pack.pdf"');
      assert.equal(object.headers.get("cache-control"), "private, no-store");
      assert.equal(Buffer.from(await object.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
      const response = await fetch(url.split("?")[0]);
      assert.equal(response.status, 403);
      await response.body.cancel();
    }
    for (const response of [await pack(caseId, guest), await pack(sample.id, owner)]) {
      assert.equal(response.status, 404);
      await response.body.cancel();
    }

    if (browserURL) {
      const { chromium } = await import("../../../web/node_modules/playwright/index.mjs");
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ acceptDownloads: true });
        await page.addInitScript(({ sampleCaseId, guestToken }) => {
          localStorage.setItem("shadowbox.guest", JSON.stringify({ sampleCaseId, guestToken,
            expiresAt: "2099-12-21T00:00:00.000Z" }));
        }, { sampleCaseId: sample.id, guestToken: sample.access.token });
        await page.goto(`${browserURL}/cases/${sample.id}/pack`);
        await page.getByRole("button", { name: "Print" }).waitFor();
        await page.getByRole("button", { name: "Download PDF" }).click();
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          page.getByRole("link", { name: "Open the PDF" }).click(),
        ]);
        assert.equal(download.suggestedFilename(), "pro-se-hearing-pack.pdf");
        const file = await download.createReadStream();
        const parts = [];
        for await (const chunk of file) parts.push(chunk);
        assert.equal(Buffer.concat(parts).subarray(0, 5).toString(), "%PDF-");
      } finally {
        await browser.close();
      }
    }

    const ownKey = decodeURIComponent(new URL(ownUrl).pathname.slice(bucket.length + 2));
    const short = await storage.sign(ownKey, Date.now() + 2300);
    assert(short);
    await setTimeout(Math.max(0, Date.parse(short.expiresAt) - Date.now()) + 1100);
    const stale = await fetch(short.url);
    assert.equal(stale.status, 403);
    await stale.body.cancel();

    const removed = await fetch(`${api}/cases/${caseId}`, { method: "DELETE", headers: owner });
    assert.equal(removed.status, 200);
    assert.deepEqual(await removed.json(), { deleted: true });
    const gone = await fetch(ownUrl);
    assert.equal(gone.status, 404);
    await gone.body.cancel();

    // Force an expired disposable guest in the fixture, bypassing the production
    // retention trigger rather than attempting to change anyone's real deadline.
    await pool.query("alter table public.cases disable trigger user");
    try {
      await pool.query(`update public.cases set created_at = now() - interval '25 hours',
        delete_after = now() - interval '1 hour' where id = $1`, [sample.id]);
    } finally {
      await pool.query("alter table public.cases enable trigger user");
    }
    await pool.query(`update private.guest_pack_cleanup set delete_after = now() - interval '1 hour',
      next_attempt_at = now() - interval '1 minute' where case_id = $1`, [sample.id]);
    const expired = await pack(sample.id, guest);
    assert.equal(expired.status, 404);
    await expired.body.cancel();
    const purge = await fetch(`${api}/purge`, { method: "POST", headers: { "X-Purge-Secret": purgeSecret } });
    assert.equal(purge.status, 200);
    await purge.body.cancel();
    assert.equal(await rpc("service_role", "select public.owns_sample_guest_case($1, $2) as result",
      [tokenDigest(sample.access.token), sample.id]), false);
    assert.equal((await pool.query("select 1 from private.guest_pack_cleanup where case_id = $1", [sample.id])).rowCount, 0);
    const removedGuest = await fetch(guestUrl);
    assert.equal(removedGuest.status, 404);
    await removedGuest.body.cancel();

    const lateKey = decodeURIComponent(new URL(guestUrl).pathname.slice(bucket.length + 2));
    const lateBytes = new TextEncoder().encode("fictional delayed upload");
    await storage.put(lateKey, lateBytes);
    const notification = { messageId: "fixture", body: JSON.stringify({ source: "aws.s3", "detail-type": "Object Created",
      detail: { bucket: { name: bucket }, object: { key: lateKey } } }) };
    for (let i = 0; i < 2; i++) {
      assert.deepEqual(await reconcileCaseStorage([notification], bucket, cleanup, env), { batchItemFailures: [] });
    }
    const goneAgain = await fetch(guestUrl);
    assert.equal(goneAgain.status, 404);
    await goneAgain.body.cancel();
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    client.destroy();
  }
}
