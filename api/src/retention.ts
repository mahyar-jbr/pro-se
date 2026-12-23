import { createHash, timingSafeEqual } from "node:crypto";
import type { Hono } from "hono";
import { isCaseId, isRecord } from "../../db/case-input.ts";
import type { ApiError, DeleteCaseRes, PurgeRes } from "../contract.ts";
import type { AppEnv } from "./app.ts";
import { caseObjectScope, guestPackCaseId, type CaseStorage, type CaseStorageScope } from "./case-storage.ts";
import { createUserRpc } from "./data-api.ts";
import { createServiceRpc } from "./guest-data-api.ts";
import type { createRequestAccess } from "./user-auth.ts";

const unauthorized = { error: { code: "unauthorized", message: "Sign in to manage your cases." } } satisfies ApiError;
const refused = { error: { code: "forbidden", message: "This action is unavailable." } } satisfies ApiError;
const missing = { error: { code: "not_found", message: "We couldn't find that case." } } satisfies ApiError;
const failed = { error: { code: "server_error", message: "Something went wrong on our side. Try again in a minute." } } satisfies ApiError;
const guestBatchLimit = 20;
const personalBatchLimit = 5;
const retiredBatchLimit = 5;
/** take_due_guest_pack_deletions claims at most 5 guest folders (migration 19). */
const guestPackBatchLimit = 5;

type Deletion = { status: "ready" | "deleted" } | { status: "waiting"; retryAfter: number };

/** Whether a caller sent the stack's secret, the one the nightly Lambda has. Takes the same time for any guess. */
export function validSecret(value: string | undefined, secret: string | undefined): boolean {
  if (!secret || !value || value.length > 512) return false;
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(value), hash(secret));
}

export function registerRetention(app: Hono, env: AppEnv, access: ReturnType<typeof createRequestAccess>, storage?: CaseStorage) {
  const userRpc = createUserRpc(env);
  const serviceRpc = createServiceRpc(env);
  app.delete("/cases/:id", async (c) => {
    c.header("Cache-Control", "no-store");
    const user = await access(c.req.raw.headers);
    if (user?.kind !== "signed-in") return c.json(unauthorized, 401);
    const id = c.req.param("id");
    if (!isCaseId(id)) return c.json(missing, 404);
    if (!env.writeProof || !storage) return c.json(failed, 503);

    const args = { p_case_id: id, p_proof: env.writeProof };
    try {
      const result = await userRpc<Deletion | null>("begin_owned_case_deletion", user.jwt, args);
      if (!result) return c.json(missing, 404);
      if (result.status === "waiting") {
        c.header("Retry-After", String(result.retryAfter));
        return c.json(failed, 409);
      }
      if (result.status === "deleted") return c.json({ deleted: true } satisfies DeleteCaseRes);
      if (result.status !== "ready") return c.json(failed, 503);
      await storage.clear({ userId: user.userId, caseId: id }, AbortSignal.timeout(8_000));
      if (await userRpc<boolean>("finish_owned_case_deletion", user.jwt, args) !== true) return c.json(failed, 503);
      return c.json({ deleted: true } satisfies DeleteCaseRes);
    } catch (error) {
      if (isRecord(error) && error.status === 401) return c.json(unauthorized, 401);
      if (isRecord(error) && (error.status === 403 || error.code === "42501")) return c.json(refused, 403);
      return c.json(failed, 503);
    }
  });

  app.post("/purge", async (c) => {
    c.header("Cache-Control", "no-store");
    if (!validSecret(c.req.header("X-Purge-Secret"), env.purgeSecret)) return c.json(refused, 403);
    if (!storage) return c.json(failed, 503);
    try {
      const deadline = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(18_000)]);
      let deletedCases = await serviceRpc<number>("purge_expired_guests", {}, deadline);
      const clearGuestPacks = storage.clearGuestPacks;
      const [due, retired, duePacks] = await Promise.all([
        serviceRpc<CaseStorageScope[]>("take_due_case_deletions", {}, deadline),
        serviceRpc<string[]>("take_retired_evidence_objects", {}, deadline),
        clearGuestPacks ? serviceRpc<string[]>("take_due_guest_pack_deletions", {}, deadline) : Promise.resolve<string[]>([]),
      ]);
      // The aggregate may be small even when one class filled its entire batch.
      c.header("X-Purge-More", String(deletedCases === guestBatchLimit || due.length === personalBatchLimit
        || retired.length === retiredBatchLimit || duePacks.length === guestPackBatchLimit));
      const sweepDeadline = AbortSignal.any([deadline, AbortSignal.timeout(8_000)]);
      const caseDeletion = due.map(async (scope) => {
        await storage.clear(scope, sweepDeadline);
        return serviceRpc<boolean>("finish_due_case_deletion", { p_case_id: scope.caseId, p_user_id: scope.userId }, deadline);
      });
      const retiredDeletion = retired.map(async (key) => {
        await storage.deleteObject(key);
        await serviceRpc("finish_retired_evidence_object", { p_key: key }, deadline);
      });
      const guestPackDeletion = clearGuestPacks ? duePacks.map(async (caseId) => {
        await clearGuestPacks(caseId, sweepDeadline);
        await serviceRpc<boolean>("finish_guest_pack_deletion", { p_case_id: caseId }, deadline);
      }) : [];
      const [cases, objects, packs] = await Promise.all([
        Promise.allSettled(caseDeletion), Promise.allSettled(retiredDeletion), Promise.allSettled(guestPackDeletion),
      ]);
      if ([...cases, ...objects, ...packs].some((outcome) => outcome.status === "rejected")) return c.json(failed, 503);
      deletedCases += cases.filter((outcome) => outcome.status === "fulfilled" && outcome.value).length;
      return c.json({ deletedCases } satisfies PurgeRes);
    } catch {
      return c.json(failed, 503);
    }
  });
}

/** EventBridge calls this on completed writes. Function URL envelopes cannot be storage events. */
export function isStorageEvent(event: unknown): boolean {
  return isRecord(event) && !("requestContext" in event) && event.source === "aws.s3" && event["detail-type"] === "Object Created";
}

export async function clearLateCaseObject(event: unknown, bucket: string | undefined,
  storage: CaseStorage | undefined, env: AppEnv): Promise<void> {
  if (!isRecord(event) || !isRecord(event.detail) || !isRecord(event.detail.bucket) || !isRecord(event.detail.object) ||
    !bucket || event.detail.bucket.name !== bucket || typeof event.detail.object.key !== "string") return;
  const key = event.detail.object.key;
  const scope = caseObjectScope(key);
  const guestId = guestPackCaseId(key);
  if (!scope && !guestId) return;

  try {
    if (!storage) throw new Error();
    const serviceRpc = createServiceRpc(env);
    const active = scope
      ? await serviceRpc<boolean>("case_accepts_storage_object", { p_case_id: scope.caseId, p_user_id: scope.userId, p_key: key })
      : await serviceRpc<boolean>("guest_pack_storage_active", { p_case_id: guestId });
    if (active === false) await storage.deleteObject(key);
    else if (active !== true) throw new Error();
  } catch {
    // Fail the async invocation for retry without logging the event or object key.
    throw new Error("Could not reconcile case storage.");
  }
}

/** Process S3 notifications from the stack queue, retrying only unfinished messages. */
export function caseStorageEventRecords(event: unknown): { messageId: string; body: string }[] | undefined {
  if (!isRecord(event) || "requestContext" in event || !Array.isArray(event.Records) || !event.Records.length) return;
  const records: { messageId: string; body: string }[] = [];
  for (const record of event.Records) {
    if (!isRecord(record) || record.eventSource !== "aws:sqs" ||
      typeof record.messageId !== "string" || typeof record.body !== "string") return;
    records.push({ messageId: record.messageId, body: record.body });
  }
  return records;
}

export async function reconcileCaseStorage(records: { messageId: string; body: string }[], bucket: string | undefined,
  storage: CaseStorage | undefined, env: AppEnv): Promise<{ batchItemFailures: { itemIdentifier: string }[] }> {
  const results = await Promise.allSettled(records.map(async ({ body }) => {
    const event: unknown = JSON.parse(body);
    if (isStorageEvent(event)) await clearLateCaseObject(event, bucket, storage, env);
  }));
  return {
    batchItemFailures: results.flatMap((result, index) =>
      result.status === "rejected" ? [{ itemIdentifier: records[index]!.messageId }] : []),
  };
}
