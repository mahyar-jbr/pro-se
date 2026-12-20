import { createHash } from "node:crypto";
import type { Hono } from "hono";
import { isCaseId, isRecord } from "../../db/case-input.ts";
import { tokenDigest } from "../../db/guest.ts";
import type { ApiError, CaseRes } from "../contract.ts";
import type { AppEnv } from "./app.ts";
import { caseStoragePrefix, guestPackPrefix, type CaseStorage } from "./case-storage.ts";
import { createUserRpc } from "./data-api.ts";
import { createServiceRpc } from "./guest-data-api.ts";
import { renderHearingPack } from "./pack-pdf.ts";
import type { PackStorage } from "./pack-storage.ts";
import type { createRequestAccess } from "./user-auth.ts";

const unauthorized = { error: { code: "unauthorized", message: "Sign in or open the sample case." } } satisfies ApiError;
const missing = { error: { code: "not_found", message: "We couldn't find that case." } } satisfies ApiError;
const unavailable = { error: { code: "server_error", message: "Could not make your PDF. Try again in a minute." } } satisfies ApiError;

export function registerPack(app: Hono, env: AppEnv, access: ReturnType<typeof createRequestAccess>,
  storage?: PackStorage, cleanup?: CaseStorage) {
  const userRpc = createUserRpc(env);
  const serviceRpc = createServiceRpc(env);
  app.get("/pack/:caseId", async (c) => {
    c.header("Cache-Control", "no-store");
    const identity = await access(c.req.raw.headers);
    if (!identity) return c.json(unauthorized, 401);
    const caseId = c.req.param("caseId").toLowerCase();
    if (!isCaseId(caseId)) return c.json(missing, 404);
    if (!storage || !cleanup?.clearGuestPacks || (identity.kind === "signed-in" && !env.writeProof)) {
      return c.json(unavailable, 503);
    }
    const digest = identity.kind === "guest" ? tokenDigest(identity.token) : undefined;
    const checkDeadline = () => identity.kind === "signed-in"
      ? userRpc<string | null>("owned_pack_deadline", identity.jwt, { p_case_id: caseId, p_proof: env.writeProof })
      : serviceRpc<string | null>("reserve_guest_pack", { p_case_id: caseId, p_token_digest: digest });
    try {
      const snapshot = identity.kind === "signed-in"
        ? await userRpc<CaseRes | null>("read_case_snapshot", identity.jwt, { case_id: caseId })
        : await serviceRpc<CaseRes | null>("read_case_snapshot", { case_id: caseId, token_digest: digest });
      if (!snapshot || !active(snapshot.deleteAfter)) return c.json(missing, 404);

      const deadline = await checkDeadline();
      if (!active(deadline)) return c.json(missing, 404);
      const now = new Date();
      const bytes = await renderHearingPack(snapshot, now);
      if (!active(deadline)) return c.json(missing, 404);

      const prefix = identity.kind === "signed-in"
        ? `${caseStoragePrefix({ caseId, userId: identity.userId })}pack/`
        : guestPackPrefix(caseId);
      const key = `${prefix}${createHash("sha256").update(bytes).digest("hex")}.pdf`;
      await storage.put(key, bytes);

      // An S3 write runs outside the database transaction. Refuse the link if
      // deletion/expiry raced the write. The object notification is a second
      // cleanup path, even if this request stops before it can delete.
      const currentDeadline = await checkDeadline();
      if (!active(currentDeadline)) {
        await cleanup.deleteObject(key);
        return c.json(missing, 404);
      }
      const result = await storage.sign(key, Date.parse(currentDeadline));
      return result ? c.json(result) : c.json(missing, 404);
    } catch (error) {
      if (identity.kind === "signed-in" && isRecord(error) && error.status === 401) return c.json(unauthorized, 401);
      return c.json(unavailable, 503);
    }
  });
}

function active(deadline: string | null): deadline is string {
  return deadline !== null && Date.parse(deadline) > Date.now();
}
