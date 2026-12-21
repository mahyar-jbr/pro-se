import { DeleteObjectCommand, DeleteObjectsCommand, ListObjectsV2Command, type S3Client } from "@aws-sdk/client-s3";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.ts";
import { caseStoragePrefix, createCaseStorage, type CaseStorage, type CaseStorageScope } from "../src/case-storage.ts";
import { caseStorageEventRecords, clearLateCaseObject, isStorageEvent, reconcileCaseStorage } from "../src/retention.ts";

const origin = "https://backend.example.test";
const caseId = "27bf718c-2f37-4ca5-812b-cdc53d35e5d3";
const subject = "fictional-owner";
const scope = { caseId, userId: subject };
const secret = "fictional-purge-credential";
const prefix = caseStoragePrefix(scope);
const keys = await generateKeyPair("ES256");
const jwk = { ...await exportJWK(keys.publicKey), kid: "fixture" };
const sign = (id: string) => new SignJWT({ sub: id }).setProtectedHeader({ alg: "ES256", kid: jwk.kid })
  .setIssuer(origin).setAudience(origin).setExpirationTime("2 minutes").sign(keys.privateKey);
const owner = await sign(subject);
const neighbor = await sign("fictional-neighbor");
const bearer = (jwt: string) => ({ Authorization: `Bearer ${jwt}` });

function fixture() {
  let state: "ready" | "waiting" | "deleted" = "ready";
  const calls: string[] = [];
  let purgedGuests = 20;
  let dueCases = [scope];
  let retired: string[] = [];
  const storage = {
    clear: vi.fn<CaseStorage["clear"]>().mockResolvedValue(undefined),
    deleteObject: vi.fn<CaseStorage["deleteObject"]>().mockResolvedValue(undefined),
  };
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname.split("/").at(-1)!;
    if (path === "jwks") return Response.json({ keys: [jwk] });
    calls.push(path);
    if (path === "begin_owned_case_deletion") {
      if (new Headers(init?.headers).get("Authorization") !== `Bearer ${owner}`) return Response.json(null);
      expect(JSON.parse(String(init?.body))).toEqual({ p_case_id: caseId, p_proof: "fictional-write-proof" });
      return Response.json({ status: state, ...(state === "waiting" ? { retryAfter: 300 } : {}) });
    }
    if (path === "finish_owned_case_deletion") {
      state = "deleted";
      return Response.json(true);
    }
    if (path === "purge_expired_guests") return Response.json(purgedGuests);
    if (path === "take_due_case_deletions") return Response.json(dueCases);
    if (path === "finish_due_case_deletion") return Response.json(true);
    if (path === "take_retired_evidence_objects") return Response.json(retired);
    if (path === "finish_retired_evidence_object") return Response.json(null);
    if (path === "case_accepts_storage_object") {
      return Response.json(state === "ready" && !retired.includes(JSON.parse(String(init?.body)).p_key));
    }
    throw new Error("Unexpected fixture call");
  });
  const env = { backendUrl: origin, publishableKey: "fictional-public-key", writeProof: "fictional-write-proof",
    purgeSecret: secret, awsRegion: "us-east-1", version: "fixture", fetch };
  const app = createApp(env, undefined, undefined, undefined, undefined, storage);
  return {
    app, env, storage, calls, fetch,
    setState: (status: typeof state) => { state = status; },
    setPurgeWork: (guests: number, cases: CaseStorageScope[]) => { purgedGuests = guests; dueCases = cases; },
    setRetired: (keys: string[]) => { retired = keys; },
  };
}

function fixtureCredentials() {
  vi.stubEnv("AWS_ACCESS_KEY_ID", "local-fixture");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "local-fixture");
  vi.stubEnv("AWS_SESSION_TOKEN", "");
  vi.stubEnv("AWS_PROFILE", "");
}
afterEach(() => vi.unstubAllEnvs());

describe("case retention routes", () => {
  const url = "/cases/" + caseId;
  it("authorizes before storage, leaves the case on failure and replays a completed request", async () => {
    const f = fixture();
    const remove = (headers: HeadersInit) => f.app.request(url, { method: "DELETE", headers });
    expect((await remove({ "X-Guest-Token": "g".repeat(43) })).status).toBe(401);
    expect((await remove(bearer(neighbor))).status).toBe(404);
    expect(f.storage.clear).not.toHaveBeenCalled();

    f.setState("waiting");
    const waiting = await remove(bearer(owner));
    expect(waiting.status).toBe(409);
    expect(waiting.headers.get("Retry-After")).toBe("300");
    expect(waiting.headers.get("Cache-Control")).toBe("no-store");
    expect(f.storage.clear).not.toHaveBeenCalled();

    f.setState("ready");
    f.storage.clear.mockRejectedValueOnce(new Error("fictional storage outage"));
    expect((await remove(bearer(owner))).status).toBe(503);
    expect(f.calls).not.toContain("finish_owned_case_deletion");

    const saved = await remove({ ...bearer(owner), "X-User-Id": "unverified" });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ deleted: true });
    expect(f.storage.clear).toHaveBeenLastCalledWith(scope, expect.any(AbortSignal));
    expect(f.calls.at(-1)).toBe("finish_owned_case_deletion");
    expect(await (await remove(bearer(owner))).json()).toEqual({ deleted: true });
    expect(f.storage.clear).toHaveBeenCalledTimes(2);
  });

  it("rejects missing and bad purge secrets and only finalizes cases whose storage was cleared", async () => {
    fixtureCredentials();
    const f = fixture();
    const purge = (value?: string) => f.app.request("/purge", {
      method: "POST", headers: value ? { "X-Purge-Secret": value } : {}, body: JSON.stringify({ caseId: "spoofed" }),
    });
    for (const presented of [undefined, "x".repeat(513), "wrong-secret"]) expect((await purge(presented)).status).toBe(403);
    expect(f.calls).toEqual([]);
    f.storage.clear.mockRejectedValueOnce(new Error("fictional partial deletion"));
    const failed = await purge(secret);
    expect(failed.status).toBe(503);
    expect(failed.headers.get("X-Purge-More")).toBe("true");
    expect([...f.calls].sort()).toEqual(["purge_expired_guests", "take_due_case_deletions", "take_retired_evidence_objects"]);
    const result = await purge(secret);
    expect(result.status).toBe(200);
    expect(result.headers.get("X-Purge-More")).toBe("true");
    expect(await result.json()).toEqual({ deletedCases: 21 });
    expect(f.calls.at(-1)).toBe("finish_due_case_deletion");
    expect(f.fetch.mock.calls.every(([, init]) => new Headers(init?.headers).get("Authorization")?.startsWith("AWS4-HMAC-SHA256"))).toBe(true);
  });

  it("signals continuation when only the personal batch fills and stops on an empty batch", async () => {
    fixtureCredentials();
    const f = fixture();
    const purge = () => f.app.request("/purge", { method: "POST", headers: { "X-Purge-Secret": secret } });
    const personal = Array.from({ length: 5 }, () => ({ userId: subject, caseId: crypto.randomUUID() }));
    f.setPurgeWork(0, personal);
    const full = await purge();
    expect(full.headers.get("X-Purge-More")).toBe("true");
    expect(await full.json()).toEqual({ deletedCases: 5 });
    f.setPurgeWork(0, []);
    const done = await purge();
    expect(done.headers.get("X-Purge-More")).toBe("false");
    expect(await done.json()).toEqual({ deletedCases: 0 });
  });

  it("leaves HTTP deletion unable to mark any case when the rollout gate is off", async () => {
    const f = fixture();
    const staged = createApp(f.env);
    expect((await staged.request("/cases/" + caseId, { method: "DELETE", headers: bearer(owner) })).status).toBe(503);
    expect((await staged.request("/purge", { method: "POST", headers: { "X-Purge-Secret": secret } })).status).toBe(503);
    expect(f.calls).toEqual([]);
  });

  it("cleans a retired object in an active case and acknowledges only successful nightly deletions", async () => {
    fixtureCredentials();
    const f = fixture();
    const key = prefix + "exhibits/retired.pdf";
    const active = prefix + "exhibits/current.pdf";
    const notify = (object: string) => clearLateCaseObject({ source: "aws.s3", "detail-type": "Object Created",
      detail: { bucket: { name: "test-bucket" }, object: { key: object } } }, "test-bucket", f.storage, f.env);
    f.setPurgeWork(0, []);
    f.setRetired([key]);
    await notify(active);
    await notify(key);
    expect(f.storage.deleteObject).toHaveBeenCalledExactlyOnceWith(key);
    const purge = () => f.app.request("/purge", { method: "POST", headers: { "X-Purge-Secret": secret } });
    f.storage.deleteObject.mockRejectedValueOnce(new Error("Temporary outage"));
    expect((await purge()).status).toBe(503);
    expect(f.calls).not.toContain("finish_retired_evidence_object");
    expect(await (await purge()).json()).toEqual({ deletedCases: 0 });
    expect(f.calls.at(-1)).toBe("finish_retired_evidence_object");
  });

  it("ignores Function URL events and preserves active storage while cleaning late uploads", async () => {
    fixtureCredentials();
    const f = fixture();
    const key = prefix + "exhibits/late.pdf";
    const event = { source: "aws.s3", "detail-type": "Object Created", detail: { bucket: { name: "test-bucket" }, object: { key } } };
    expect(isStorageEvent(event)).toBe(true);
    expect(isStorageEvent({ ...event, requestContext: {} })).toBe(false);
    await clearLateCaseObject(event, "different-bucket", f.storage, f.env);
    expect(f.calls).toEqual([]);
    await clearLateCaseObject(event, "test-bucket", f.storage, f.env);
    expect(f.storage.deleteObject).not.toHaveBeenCalled();
    f.setState("deleted");
    await clearLateCaseObject(event, "test-bucket", f.storage, f.env);
    expect(f.storage.deleteObject).toHaveBeenCalledExactlyOnceWith(key);
  });
  it("retries only unfinished queue notifications and rejects an HTTP envelope", async () => {
    fixtureCredentials();
    const f = fixture();
    f.setState("deleted");
    const key = prefix + "exhibits/late.pdf";
    const body = JSON.stringify({ source: "aws.s3", "detail-type": "Object Created",
      detail: { bucket: { name: "test-bucket" }, object: { key } } });
    const event = { Records: [{ eventSource: "aws:sqs", messageId: "first", body },
      { eventSource: "aws:sqs", messageId: "second", body }] };
    expect(caseStorageEventRecords({ ...event, requestContext: {} })).toBeUndefined();
    const liveObjects = new Set([key]);
    f.storage.deleteObject.mockImplementation(async (object) => { liveObjects.delete(object); })
      .mockRejectedValueOnce(new Error("fictional S3 interruption"));
    const records = caseStorageEventRecords(event)!;
    expect(await reconcileCaseStorage(records, "test-bucket", f.storage, f.env))
      .toEqual({ batchItemFailures: [{ itemIdentifier: "first" }] });
    expect(liveObjects.size).toBe(0);
    expect(await reconcileCaseStorage(records.slice(0, 1), "test-bucket", f.storage, f.env))
      .toEqual({ batchItemFailures: [] });
    expect(liveObjects.size).toBe(0);
    expect(f.storage.deleteObject).toHaveBeenCalledTimes(3);
  });

});

describe("case storage", () => {
  it("checks per-object deletion errors and re-lists the exact prefix before completing", async () => {
    const key = prefix + "packs/test.pdf";
    const send = vi.fn()
      .mockResolvedValueOnce({ Contents: [{ Key: key }] })
      .mockResolvedValueOnce({ Errors: [{ Code: "InternalError" }] })
      .mockResolvedValueOnce({ Contents: [{ Key: key }] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Contents: [] });
    const storage = createCaseStorage("test-bucket", { send } as unknown as S3Client);
    const signal = AbortSignal.timeout(2_000);
    await expect(storage.clear(scope, signal)).rejects.toThrow("cleanup is incomplete");
    await expect(storage.clear(scope, signal)).resolves.toBeUndefined();
    expect(send.mock.calls.map(([command]) => command.constructor)).toEqual([
      ListObjectsV2Command, DeleteObjectsCommand, ListObjectsV2Command, DeleteObjectsCommand, ListObjectsV2Command,
    ]);
    expect(send.mock.calls[0][0].input.Prefix).toBe(prefix);
    expect(send.mock.calls[1][0].input.Delete.Objects).toEqual([{ Key: key }]);
    await storage.deleteObject(key).catch(() => {});
    expect(send.mock.calls.at(-1)?.[0]).toBeInstanceOf(DeleteObjectCommand);
  });

  it("refuses unexpected keys without deleting them", async () => {
    const send = vi.fn().mockResolvedValue({ Contents: [{ Key: "cases/neighbor/k.pdf" }] });
    const storage = createCaseStorage("test-bucket", { send } as unknown as S3Client);
    await expect(storage.clear(scope, AbortSignal.timeout(2_000))).rejects.toThrow("Invalid case storage listing");
    expect(send).toHaveBeenCalledOnce();
    await expect(storage.deleteObject("ops/state")).rejects.toThrow("Invalid case object");
    expect(() => caseStoragePrefix({ ...scope, userId: "../outside" })).toThrow("Invalid case storage scope");
  });
});
