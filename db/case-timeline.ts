/** Server-side case reads and timeline replacement. */
import type { ApiError, CaseRes, Exhibit, TimelineReq, TimelineRes } from "../api/contract.ts";
import { isCaseId, isDate, isRecord } from "./case-input.ts";
import { tokenDigest } from "./guest.ts";
import { maskNumbers } from "./mask.ts";

export type CaseAccess = { kind: "signed-in"; jwt: string } | { kind: "guest"; token: string } | null;
type GuestCase = { case_id: string; token_digest: string };
export type CaseTimelineTransport = {
  readAsUser(jwt: string, args: { case_id: string }): Promise<CaseRes | null>;
  readAsGuest(args: GuestCase): Promise<CaseRes | null>;
  replaceAsUser(jwt: string, args: { case_id: string } & TimelineReq): Promise<TimelineRes | null>;
  replaceAsGuest(args: GuestCase & TimelineReq): Promise<TimelineRes | null>;
  sampleExhibitFile(number: number): string | undefined;
  userExhibitFile?(caseId: string, exhibit: Exhibit, deleteAfter: string): Promise<string | undefined>;
};

type Result<T> = { status: 200; body: T } | { status: 400 | 401 | 403 | 404 | 500; body: ApiError };
const guestToken = /^[A-Za-z0-9_-]{43}$/;

const unauthorized = { status: 401, body: { error: { code: "unauthorized", message: "Sign in or open the sample case." } } } as const;
const notFound = { status: 404, body: { error: { code: "not_found", message: "We couldn't find that case." } } } as const;
const invalidTimeline = { status: 400, body: { error: {
  code: "invalid_input", message: "Check the dates, text, exhibits, sources and approvals in your timeline.",
} } } as const;

function validAccess(access: CaseAccess): access is NonNullable<CaseAccess> {
  return access !== null && (access.kind === "guest" ? guestToken.test(access.token) : Boolean(access.jwt.trim()));
}

function guestArgs(caseId: string, token: string): GuestCase {
  return { case_id: caseId, token_digest: tokenDigest(token) };
}

function parseTimeline(body: unknown): TimelineReq | undefined {
  if (!isRecord(body) || Object.keys(body).length !== 1 || !Array.isArray(body.events) || body.events.length > 200) return;

  const events: TimelineReq["events"] = [];
  for (const event of body.events) {
    if (!isRecord(event) || Object.keys(event).some((key) => !["date", "what", "source", "approved", "exhibitNumber"].includes(key))) return;
    const { date, what, source, approved, exhibitNumber } = event;
    if (!isDate(date) || typeof what !== "string" || !what.trim() || what.length > 2000 || what.includes("\0") ||
      (source !== "ai" && source !== "user") || typeof approved !== "boolean") return;
    if (exhibitNumber !== undefined && (typeof exhibitNumber !== "number" ||
      !Number.isInteger(exhibitNumber) || exhibitNumber < 1 || exhibitNumber > 2_147_483_647)) return;

    events.push({ date, what: maskNumbers(what), source, approved, ...(exhibitNumber === undefined ? {} : { exhibitNumber }) });
  }
  return { events };
}

/** Read a case using its guest credentials or the signed-in user's JWT and RLS. */
export async function readCase(transport: CaseTimelineTransport, access: CaseAccess, caseId: string): Promise<Result<CaseRes>> {
  if (!validAccess(access)) return unauthorized;
  if (!isCaseId(caseId)) return notFound;

  try {
    const snapshot = access.kind === "guest"
      ? await transport.readAsGuest(guestArgs(caseId, access.token))
      : await transport.readAsUser(access.jwt, { case_id: caseId });
    if (!snapshot) return notFound;

    const { id, type, title, hearingDate, details, notes, deleteAfter, canExtendDelete, exhibits, timeline, rounds } = snapshot;
    return {
      status: 200,
      body: {
        id, type, title, details, deleteAfter: new Date(deleteAfter).toISOString(), canExtendDelete,
        ...(hearingDate === undefined ? {} : { hearingDate }), ...(notes === undefined ? {} : { notes }),
        exhibits: await Promise.all(exhibits.map(async ({ id: exhibitId, number, title, date, status, contentType, failReason }) => {
          const exhibit: Exhibit = { id: exhibitId, number, title, status,
            ...(date ? { date } : {}), ...(contentType ? { contentType } : {}), ...(failReason ? { failReason } : {}) };
          const fileUrl = access.kind === "guest" ? transport.sampleExhibitFile(number)
            : await transport.userExhibitFile?.(id, exhibit, deleteAfter);
          return { ...exhibit, ...(fileUrl ? { fileUrl } : {}) };
        })),
        timeline,
        rounds: rounds.map(({ id, startedAt, clarity, checks }) => ({
          id, startedAt: new Date(startedAt).toISOString(),
          ...(clarity === undefined ? {} : { clarity, ...(checks === undefined ? {} : { checks }) }),
        })),
      },
    };
  } catch (error) {
    if (access.kind === "signed-in" && isRecord(error) && error.status === 401) return unauthorized;
    return { status: 500, body: { error: { code: "server_error", message: "Could not read the case." } } };
  }
}

/** Replace the complete timeline with validated and masked events. */
export async function replaceTimeline(transport: CaseTimelineTransport, access: CaseAccess, caseId: string, body: unknown): Promise<Result<TimelineRes>> {
  if (!validAccess(access)) return unauthorized;
  if (!isCaseId(caseId)) return notFound;
  const request = parseTimeline(body);
  if (!request) return invalidTimeline;

  try {
    const { events } = request;
    const result = access.kind === "guest"
      ? await transport.replaceAsGuest({ ...guestArgs(caseId, access.token), events })
      : await transport.replaceAsUser(access.jwt, { case_id: caseId, events });
    return result ? { status: 200, body: { timeline: result.timeline } } : notFound;
  } catch (error) {
    if (isRecord(error)) {
      if (error.code === "23503") {
        return { status: 400, body: { error: { code: "invalid_input", message: "Choose exhibits from this case." } } };
      }
      // Gen 3 redacts owner-role constraint errors behind a generic write conflict.
      if (error.code === "22023" || (error.status === 409 && error.code === "WRITE_CONFLICT")) return invalidTimeline;
      if (access.kind === "signed-in") {
        if (error.status === 401) return unauthorized;
        if (error.code === "42501" || error.status === 403) {
          return { status: 403, body: { error: { code: "forbidden", message: "Could not authorize the timeline save." } } };
        }
      }
    }
    return { status: 500, body: { error: { code: "server_error", message: "Could not save the timeline." } } };
  }
}
