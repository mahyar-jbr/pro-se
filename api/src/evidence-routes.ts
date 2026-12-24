import { randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { isCaseId, isDate, isRecord } from "../../db/case-input.ts";
import { maskNumbers } from "../../db/mask.ts";
import {
  LIMITS, UPLOAD_TYPES, type ApiError, type CaseType, type Exhibit, type ExhibitFailReason,
  type ReadEvidenceInput, type ReadEvidenceResult, type ReadRes, type UploadType, type UploadUrlReq, type UploadUrlRes,
} from "../contract.ts";
import type { AppEnv } from "./app.ts";
import { createUserRpc } from "./data-api.ts";
import { validateEvidenceFile } from "./evidence-file.ts";
import { evidenceExtensions, EvidenceFileError, evidenceKey, evidenceLinkSeconds, type EvidenceStorage } from "./evidence-storage.ts";
import type { createRequestAccess } from "./user-auth.ts";

const maxBodyBytes = 4096;
const error = (code: ApiError["error"]["code"], message: string): ApiError => ({ error: { code, message } });
const unauthorized = error("unauthorized", "Sign in to add or read evidence.");
const forbidden = error("forbidden", "Could not authorize the evidence request.");
const invalid = error("invalid_input", "Choose a JPEG, PNG, WebP or PDF to upload.");
const missing = error("not_found", "We couldn't find that case or file.");
const tooLarge = error("too_large", "This file is over 10 MB.");
const unavailable = error("server_error", "Evidence uploads and reads are unavailable. Try again in a minute.");
const pending = error("invalid_input", "This file is already being read. Try again shortly.");
const replacementConflict = error("invalid_input", "This exhibit changed. Refresh the case and try again.");

export type EvidenceDeps = {
  storage: EvidenceStorage;
  read: (input: ReadEvidenceInput, bytes: Uint8Array) => Promise<ReadEvidenceResult>;
};

type SignedIn = Extract<Awaited<ReturnType<ReturnType<typeof createRequestAccess>>>, { kind: "signed-in" }>;
type UploadReservation = {
  status: "reserved"; exhibitId: string; exhibitNumber: number; deleteAfter: string; objectId?: string;
} | { status: "full" | "mismatch" | "conflict" };
type ReadReady = {
  status: "ready"; caseId: string; caseType: CaseType; number: number; contentType: UploadType; sizeBytes: number; sha256: string;
  objectId?: string | null;
};
type SavedRead = { status: "read" | "failed"; caseId: string; deleteAfter: string; read: ReadRes; objectId?: string | null };
type ReadPending = { status: "pending" };

const isUploadType = (value: unknown): value is UploadType => UPLOAD_TYPES.some((type) => value === type);
const isSha256 = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9+/]{43}=$/.test(value) &&
  Buffer.from(value, "base64").toString("base64") === value;
const isReplacement = (value: unknown): value is NonNullable<UploadUrlReq["replace"]> =>
  isRecord(value) && Object.keys(value).length === 2 && typeof value.exhibitId === "string" && isCaseId(value.exhibitId) &&
  typeof value.requestId === "string" && isCaseId(value.requestId);

function cleanText(text: string, maxChars: number): string {
  return Array.from(maskNumbers(text.replaceAll("\0", "").replace(/[\uD800-\uDFFF]/gu, "\uFFFD")).trim()).slice(0, maxChars).join("");
}

function cleanRead(result: ReadEvidenceResult): ReadEvidenceResult {
  const title = cleanText(result.title, 200);
  const summary = cleanText(result.summary, 600);
  if (!title || !summary) throw new EvidenceFileError("unreadable");
  return {
    title, summary,
    ...(isDate(result.date) ? { date: result.date } : {}),
    maskedText: cleanText(result.maskedText, LIMITS.maxStoredTextChars),
    events: result.events.slice(0, 20).flatMap(({ date, what }) => {
      const text = cleanText(what, 400);
      return isDate(date) && text ? [{ date, what: text }] : [];
    }),
  };
}

export async function signedEvidenceLink(storage: EvidenceStorage, userId: string, caseId: string, exhibit: Exhibit,
  deleteAfter: string, objectId = exhibit.id): Promise<string | undefined> {
  if (exhibit.status !== "read" || !exhibit.contentType) return;
  const seconds = evidenceLinkSeconds(deleteAfter);
  if (!(seconds > 0)) return;
  try {
    return await storage.download(evidenceKey(userId, caseId, objectId, exhibit.contentType), exhibit.contentType,
      `exhibit-${exhibit.number}.${evidenceExtensions[exhibit.contentType]}`, seconds);
  } catch {
    // A signing failure must not hide the case or log the key or URL.
    return undefined;
  }
}

export function registerEvidenceRoutes(app: Hono, env: AppEnv, access: ReturnType<typeof createRequestAccess>, evidence?: EvidenceDeps) {
  const userRpc = createUserRpc(env);
  const write = (handler: (c: Context, user: SignedIn, proof: string, deps: EvidenceDeps) => Promise<Response>) =>
    async (c: Context) => {
      c.header("Cache-Control", "no-store");
      const user = await access(c.req.raw.headers);
      if (user?.kind !== "signed-in") return c.json(unauthorized, 401);
      if (!env.writeProof) return c.json(forbidden, 403);
      if (!evidence) return c.json(unavailable, 503);
      try {
        return await handler(c, user, env.writeProof, evidence);
      } catch (cause) {
        if (isRecord(cause) && cause.status === 401) return c.json(unauthorized, 401);
        if (isRecord(cause) && (cause.status === 403 || cause.code === "42501")) return c.json(forbidden, 403);
        return c.json(unavailable, 500);
      }
    };

  app.post("/evidence/upload-url", bodyLimit({
    maxSize: maxBodyBytes,
    onError: (c) => {
      c.header("Cache-Control", "no-store");
      return c.json(invalid, 413);
    },
  }), write(async (c, user, proof, deps) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    if (!isRecord(body) || Object.keys(body).some((key) => !["caseId", "fileName", "contentType", "sizeBytes", "sha256", "replace"].includes(key))) {
      return c.json(invalid, 400);
    }
    const { caseId, fileName, contentType, sizeBytes, sha256, replace } = body;
    if (typeof caseId !== "string" || !isCaseId(caseId) || !isUploadType(contentType) || !isSha256(sha256) ||
      typeof fileName !== "string" || !fileName.trim() || fileName.length > 255 || fileName.includes("\0") ||
      typeof sizeBytes !== "number" || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1) return c.json(invalid, 400);
    if (sizeBytes > LIMITS.maxFileBytes) return c.json(tooLarge, 413);
    if (replace !== undefined && !isReplacement(replace)) return c.json(invalid, 400);

    const args = { p_case_id: caseId, p_content_type: contentType, p_bytes: sizeBytes, p_sha256: sha256, p_proof: proof };
    const allocation = replace
      ? await userRpc<UploadReservation | null>("reserve_evidence_replacement", user.jwt,
        { ...args, p_exhibit_id: replace.exhibitId, p_request_id: replace.requestId })
      : await userRpc<UploadReservation | null>("reserve_evidence_upload", user.jwt, args);
    if (!allocation) return c.json(missing, 404);
    if (allocation.status === "full") return c.json(error("invalid_input", "This case already has 10 files."), 400);
    if (allocation.status === "conflict" || (replace && allocation.status === "mismatch")) return c.json(replacementConflict, 409);
    if (allocation.status !== "reserved") return c.json(invalid, 400);
    if (replace && (!allocation.objectId || allocation.exhibitId.toLowerCase() !== replace.exhibitId.toLowerCase() ||
      allocation.objectId === allocation.exhibitId)) return c.json(unavailable, 503);

    const now = Date.now();
    const seconds = evidenceLinkSeconds(allocation.deleteAfter, now);
    if (!(seconds > 0)) return c.json(missing, 404);
    const { exhibitId, exhibitNumber } = allocation;
    const upload = await deps.storage.upload({ key: evidenceKey(user.userId, caseId, allocation.objectId ?? exhibitId, contentType),
      contentType, sizeBytes, sha256 }, seconds);
    return c.json({ exhibitId, exhibitNumber, upload, expiresAt: new Date(now + seconds * 1000).toISOString() } satisfies UploadUrlRes);
  }));

  app.post("/evidence/:exhibitId/read", bodyLimit({ maxSize: maxBodyBytes, onError: (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(invalid, 413);
  } }), write(async (c, user, proof, deps) => {
    const id = c.req.param("exhibitId") ?? "";
    if (!isCaseId(id)) return c.json(missing, 404);
    let replacementRequestId: string | null = null;
    if (c.req.raw.body) {
      const body: unknown = await c.req.json().catch(() => undefined);
      if (!isRecord(body) || Object.keys(body).length !== 1 || typeof body.replacementRequestId !== "string" ||
        !isCaseId(body.replacementRequestId)) return c.json(invalid, 400);
      replacementRequestId = body.replacementRequestId;
    }
    const args = { p_exhibit_id: id, p_claim_id: randomUUID(), p_proof: proof };
    const claim = await userRpc<ReadReady | SavedRead | ReadPending | null>("claim_current_evidence_read", user.jwt,
      { ...args, p_replacement_request_id: replacementRequestId });
    if (!claim) return c.json(missing, 404);
    if (claim.status === "pending") return c.json(pending, 409);
    if (replacementRequestId && !claim.objectId) return c.json(unavailable, 503);
    let saved: SavedRead | ReadPending | null = claim.status === "ready" ? null : claim;
    if (claim.status === "ready") {
      let result: ReadEvidenceResult | null = null;
      let failure: ExhibitFailReason | null = null;
      try {
        const key = evidenceKey(user.userId, claim.caseId, claim.objectId ?? id, claim.contentType);
        const bytes = await deps.storage.read({ key, contentType: claim.contentType, sizeBytes: claim.sizeBytes, sha256: claim.sha256 });
        await validateEvidenceFile(bytes, claim.contentType);
        result = cleanRead(await deps.read({
          caseType: claim.caseType, exhibitNumber: claim.number,
          file: { s3Key: key, contentType: claim.contentType, fileName: `exhibit-${claim.number}` },
        }, bytes));
      } catch (cause) {
        failure = cause instanceof EvidenceFileError ? cause.reason : "network";
      }
      saved = await userRpc<SavedRead | ReadPending | null>("finish_current_evidence_read", user.jwt,
        { ...args, p_result: result, p_failure: failure, p_object_id: claim.objectId ?? null });
    }
    if (!saved) return c.json(missing, 404);
    if (saved.status === "pending") return c.json(pending, 409);

    const { exhibit, summary, events } = saved.read;
    const fileUrl = await signedEvidenceLink(deps.storage, user.userId, saved.caseId, exhibit, saved.deleteAfter, claim.objectId ?? id);
    return c.json({ exhibit: { ...exhibit, ...(fileUrl ? { fileUrl } : {}) }, summary, events } satisfies ReadRes);
  }));
}
