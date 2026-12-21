import type { Context, Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { bodyLimit } from "hono/body-limit";
import { isCaseId, isRecord, parseCaseEdits, parseNewCase } from "../../db/case-input.ts";
import { readCase, replaceTimeline, type CaseTimelineTransport } from "../../db/case-timeline.ts";
import { sampleExhibitFile } from "../../db/guest.ts";
import type { ApiError, CaseListRes, CaseSummary } from "../contract.ts";
import type { AppEnv } from "./app.ts";
import { createUserRpc } from "./data-api.ts";
import { signedEvidenceLink } from "./evidence-routes.ts";
import type { EvidenceStorage } from "./evidence-storage.ts";
import { createServiceRpc } from "./guest-data-api.ts";
import type { createRequestAccess } from "./user-auth.ts";

const maxTimelineBytes = 256 * 1024;
const maxCaseBytes = 16 * 1024;
const tooLarge = { error: { code: "too_large", message: "The timeline is too large." } } as const;
const caseTooLarge = { error: { code: "too_large", message: "The case information is too large." } } as const;
const unauthorized = { error: { code: "unauthorized", message: "Sign in to manage your cases." } } satisfies ApiError;
const forbidden = { error: { code: "forbidden", message: "Could not authorize the case save." } } satisfies ApiError;
const invalid = { error: { code: "invalid_input", message: "Check the case information and try again." } } satisfies ApiError;
const missing = { error: { code: "not_found", message: "We couldn't find that case." } } satisfies ApiError;
const failed = { error: { code: "server_error", message: "Could not load or save your case. Try again in a minute." } } satisfies ApiError;
const noStore = createMiddleware(async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});

async function readBody(c: Context, maxBytes: number): Promise<{ oversized: true } | { body: unknown; oversized: false }> {
  try {
    const bytes = await c.req.arrayBuffer();
    if (bytes.byteLength > maxBytes) return { oversized: true };
    return { body: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), oversized: false };
  } catch {
    return { body: undefined, oversized: false };
  }
}

/** Register private case routes using the least-privileged transport for each identity. */
export function registerCaseRoutes(app: Hono, env: AppEnv, access: ReturnType<typeof createRequestAccess>, evidence?: EvidenceStorage) {
  const guestRpc = createServiceRpc(env);
  const userRpc = createUserRpc(env);
  const withSession = (handle: (c: Context, jwt: string) => Promise<Response>) => async (c: Context) => {
    const identity = await access(c.req.raw.headers);
    if (identity?.kind !== "signed-in") return c.json(unauthorized, 401);
    try {
      return await handle(c, identity.jwt);
    } catch (error) {
      if (isRecord(error) && error.status === 401) return c.json(unauthorized, 401);
      if (isRecord(error) && error.status === 403) return c.json(forbidden, 403);
      return c.json(failed, 500);
    }
  };
  const caseBodyLimit = bodyLimit({ maxSize: maxCaseBytes, onError: (c) => c.json(caseTooLarge, 413) });
  const writeCase = (handle: (c: Context, jwt: string, proof: string, body: unknown) => Promise<Response>) =>
    withSession(async (c, jwt) => {
      if (!env.writeProof) return c.json(forbidden, 403);
      const input = await readBody(c, maxCaseBytes);
      if (input.oversized) return c.json(caseTooLarge, 413);
      return handle(c, jwt, env.writeProof, input.body);
    });

  app.get("/cases", noStore, withSession(async (c, jwt) =>
    c.json(await userRpc<CaseListRes>("list_owned_cases", jwt, {}))));
  app.post("/cases", noStore, caseBodyLimit, writeCase(async (c, jwt, proof, body) => {
    if (isRecord(body) && body.consent !== true) {
      return c.json({ error: { code: "invalid_input", message: "Please confirm you understand how we handle your files." } }, 400);
    }
    const input = parseNewCase(body);
    if (!input) return c.json(invalid, 400);
    return c.json(await userRpc<CaseSummary>("create_owned_case", jwt, {
      p_type: input.type, p_title: input.title, p_consent: input.consent, p_hearing_date: input.hearingDate ?? null,
      p_details: input.details ?? {}, p_proof: proof,
    }));
  }));
  app.patch("/cases/:id", noStore, caseBodyLimit, writeCase(async (c, jwt, proof, body) => {
    const id = c.req.param("id") ?? "";
    if (!isCaseId(id)) return c.json(missing, 404);
    const changes = parseCaseEdits(body);
    if (!changes) return c.json(invalid, 400);
    const updated = await userRpc<CaseSummary | { ineligibleExtension: true } | null>("edit_owned_case", jwt, {
      p_case_id: id, p_changes: changes, p_proof: proof,
    });
    if (updated && "ineligibleExtension" in updated) {
      return c.json({ error: { code: "invalid_input", message: "This case can't be kept longer." } }, 400);
    }
    return updated ? c.json(updated) : c.json(missing, 404);
  }));

  const transport: CaseTimelineTransport = {
    readAsUser: (jwt, args) => userRpc("read_case_snapshot", jwt, args),
    readAsGuest: (args) => guestRpc("read_case_snapshot", args),
    replaceAsGuest: (args) => guestRpc("replace_case_timeline", args),
    replaceAsUser: (jwt, args) => {
      if (!env.writeProof) throw Object.assign(new Error("The write proof is unavailable."), { status: 403 });
      return userRpc("replace_case_timeline", jwt, { ...args, p_proof: env.writeProof });
    },
    sampleExhibitFile,
  };

  app.get("/cases/:id", noStore, async (c) => {
    const identity = await access(c.req.raw.headers);
    let objects: Promise<Record<string, string> | null> | undefined;
    const result = await readCase({
      ...transport,
      userExhibitFile: evidence && identity?.kind === "signed-in"
        ? async (id, exhibit, deleteAfter) => {
            if (exhibit.status !== "read" || !exhibit.contentType || !env.writeProof) return;
            objects ??= userRpc<Record<string, string> | null>("evidence_download_objects", identity.jwt,
              { p_case_id: id, p_proof: env.writeProof }).catch(() => null);
            const current = await objects;
            if (!current) return;
            return signedEvidenceLink(evidence, identity.userId, id, exhibit, deleteAfter, current[exhibit.id] ?? exhibit.id);
          }
        : undefined,
    }, identity, c.req.param("id"));
    return c.json(result.body, result.status);
  });
  app.put("/cases/:id/timeline", noStore, bodyLimit({
    maxSize: maxTimelineBytes,
    onError: (c) => c.json(tooLarge, 413),
  }), async (c) => {
    const identity = await access(c.req.raw.headers);
    const input = await readBody(c, maxTimelineBytes);
    if (input.oversized) return c.json(tooLarge, 413);
    const result = await replaceTimeline(transport, identity, c.req.param("id"), input.body);
    return c.json(result.body, result.status);
  });
}
