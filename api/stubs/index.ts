// In-memory scripted API for local development and integration tests.
import seedData from "../../sample/seed.json" with { type: "json" };
import { LIMITS, UPLOAD_TYPES } from "../contract.ts";
import type { CaseRes, CaseSummary, Exhibit, FeedbackReq, Routes, SampleSeed, TimelineEvent } from "../contract.ts";
import { openRound, scoreRound, takeTurn } from "./hearing.ts";
import type { ScriptedRound } from "./hearing.ts";
import {
  boolean, caseDetails, choose, date, fail, id, integer, invalid, limitMessage, masked,
  object, optionalMasked, phases, serverMessage, StubError, text,
} from "./input.ts";

const seed: SampleSeed = seedData as SampleSeed;
const DAY = 86_400_000;
const GUEST_AGE = LIMITS.guestDataHours * 3_600_000;
const LINK_AGE = LIMITS.linkSeconds * 1000;
const iso = (time: number) => new Date(time).toISOString();

type Upload = { ticket: string; expiresAt: number; received: boolean; failUpload: boolean; failReadOnce: boolean };
type StubCase = {
  summary: CaseSummary;
  timeline: TimelineEvent[];
  exhibits: Exhibit[];
  createdAt: number;
  extended: boolean;
  rounds: Map<string, ScriptedRound>;
  uploads: Map<string, Upload>;
};
type Cases = Map<string, StubCase>;
type Guest = { cases: Cases; expiresAt: number; roundsStarted: number };
type Route = keyof Routes;
type Context = { req: Request; params: Record<string, string>; body: Record<string, unknown>; user?: Cases; guest?: Guest };
type RouteTable = {
  [K in Route]: {
    access: "public" | "user" | "session" | "purge";
    json?: true;
    run: (context: Context) => Routes[K]["res"];
  };
};

export type StubOptions = {
  mode: "local-scripted";
  now?: () => number;
  /** Fixture identity lookup for signed-in paths. By default those paths are disabled. */
  fixtureUser?: (headers: Headers) => string | undefined;
  /** Fixture credential for /purge. The route is disabled unless configured. */
  purgeSecret?: string;
};

function stubCase(summary: CaseSummary, createdAt: number): StubCase {
  return { summary, createdAt, extended: false, timeline: [], exhibits: [], rounds: new Map(), uploads: new Map() };
}

function roundSummaries(rounds: StubCase["rounds"]): CaseRes["rounds"] {
  return Array.from(rounds.values(), (round) => ({
    id: round.id, startedAt: round.startedAt, ...(round.score && { clarity: round.score.clarity, checks: round.score.checks }),
  }));
}

function notFound(subject: string): never {
  throw new StubError(404, "not_found", `We couldn't find that ${subject}.`);
}

function caseFor(context: Context, caseId: string): StubCase {
  return context.user?.get(caseId) ?? context.guest?.cases.get(caseId) ?? notFound("case");
}

function owned(context: Context, caseId: string): StubCase {
  return context.user?.get(caseId) ?? notFound("case");
}

function roundFor(context: Context, roundId: string): ScriptedRound {
  for (const cases of [context.user, context.guest?.cases]) {
    for (const c of cases?.values() ?? []) {
      const round = c.rounds.get(roundId);
      if (round) return round;
    }
  }
  return notFound("round");
}

function scoredRound(context: Context, metricsId: string): ScriptedRound {
  for (const cases of [context.user, context.guest?.cases]) {
    for (const c of cases?.values() ?? []) {
      for (const round of c.rounds.values()) if (round.score?.metricsId === metricsId) return round;
    }
  }
  return notFound("score");
}

function sampleCase(now: number): StubCase {
  const c = stubCase({
    ...structuredClone(seed.case),
    id: crypto.randomUUID(),
    deleteAfter: iso(now + GUEST_AGE),
    canExtendDelete: false,
  }, now);
  c.exhibits = seed.exhibits.map((fixture) => ({
    id: crypto.randomUUID(), number: fixture.number, title: fixture.title,
    date: fixture.date, status: "read", fileUrl: fixture.file,
    contentType: fixture.file.endsWith(".png") ? "image/png" : fixture.file.endsWith(".jpg") ? "image/jpeg" : "application/pdf",
  }));
  c.timeline = seed.events.map((event) => ({
    ...event, id: crypto.randomUUID(), source: "ai", approved: false,
  }));
  return c;
}

function parseTimeline(body: Context["body"], c: StubCase): TimelineEvent[] {
  if (!Array.isArray(body.events)) invalid("Send a list of timeline events.");
  return body.events.map((event: unknown) => {
    const entry = object(event);
    const exhibitNumber = entry.exhibitNumber === undefined ? undefined : integer(entry.exhibitNumber, 1);
    if (exhibitNumber !== undefined && !c.exhibits.some((exhibit) => exhibit.number === exhibitNumber)) {
      invalid("Choose an exhibit from this case.");
    }
    return {
      id: crypto.randomUUID(), date: date(entry.date), what: masked(entry.what), exhibitNumber,
      source: choose(entry.source, ["ai", "user"]), approved: boolean(entry.approved),
    };
  });
}

function updateCase(c: StubCase, body: Context["body"]): CaseSummary {
  const current = c.summary;
  const title = body.title === undefined ? current.title : masked(body.title, "Give your case a short title.");
  const hearingDate = body.hearingDate === null ? undefined
    : body.hearingDate === undefined ? current.hearingDate : date(body.hearingDate);
  const details = body.details === undefined ? current.details : caseDetails(body.details);
  const notes = body.notes === undefined ? current.notes : optionalMasked(body.notes);
  let deleteAfter = current.deleteAfter;
  let canExtendDelete = !c.extended && !!hearingDate && hearingDate > deleteAfter.slice(0, 10);
  if (body.extendDelete !== undefined && body.extendDelete !== true) invalid("Choose how long to keep this case.");
  if (body.extendDelete) {
    if (!canExtendDelete || !hearingDate) invalid("This case can't be kept longer.");
    deleteAfter = iso(Math.min(
      Date.parse(hearingDate + "T23:59:59Z") + DAY,
      c.createdAt + LIMITS.extendedDeleteMaxDays * DAY,
    ));
    c.extended = true;
    canExtendDelete = false;
  }
  c.summary = { ...current, title, hearingDate, details, notes, deleteAfter, canExtendDelete };
  return c.summary;
}

function fixturePack(): string {
  const stream = "BT /F1 18 Tf 72 720 Td (Scripted hearing pack) Tj ET\n";
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${stream.length}>>\nstream\n${stream}endstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.join("")}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return "data:application/pdf;base64," + btoa(pdf);
}

const PACK = fixturePack();

/** Creates a Fetch handler only for an explicitly requested local fixture. */
export function createScriptedApi(options: StubOptions) {
  if (options?.mode !== "local-scripted" || process.env.NODE_ENV === "production" ||
    process.env.AWS_LAMBDA_FUNCTION_NAME !== undefined || process.env.AWS_LAMBDA_RUNTIME_API !== undefined ||
    process.env.LAMBDA_TASK_ROOT !== undefined || process.env.AWS_EXECUTION_ENV?.startsWith("AWS_Lambda_")) {
    throw new Error("The scripted API is available only in explicit local mode.");
  }
  const { now = Date.now, fixtureUser, purgeSecret } = options;
  const guests = new Map<string, Guest>();
  const users = new Map<string, Cases>();

  function fixtureCases(headers: Headers): Cases | undefined {
    const identity = fixtureUser?.(headers);
    if (!identity) return undefined;
    const cases = users.get(identity) ?? new Map<string, StubCase>();
    users.set(identity, cases);
    return cases;
  }

  function authenticatedGuest(headers: Headers): Guest | undefined {
    const guest = guests.get(headers.get("X-Guest-Token") ?? "");
    return guest && guest.expiresAt > now() ? guest : undefined;
  }

  const routes = {
    "GET /health": { access: "public", run: () => ({ ok: true, version: "scripted", db: "ok" }) },
    "POST /guest": {
      access: "public",
      run: () => {
        const c = sampleCase(now());
        const token = crypto.randomUUID();
        const expiresAt = Date.parse(c.summary.deleteAfter);
        guests.set(token, { cases: new Map([[c.summary.id, c]]), expiresAt, roundsStarted: 0 });
        return { guestToken: token, sampleCaseId: c.summary.id, expiresAt: c.summary.deleteAfter };
      },
    },
    "POST /cases": {
      access: "user", json: true,
      run: (context) => {
        const { body } = context;
        if (body.consent !== true) invalid("Please confirm you understand how we handle your files.");
        const createdAt = now();
        const deleteAfter = iso(createdAt + LIMITS.deleteAfterDays * DAY);
        const hearingDate = body.hearingDate === undefined ? undefined : date(body.hearingDate);
        const c = stubCase({
          id: crypto.randomUUID(), type: choose(body.type, ["LTB_T6", "SMALL_CLAIMS"]),
          title: masked(body.title, "Give your case a short title."), hearingDate,
          details: body.details === undefined ? {} : caseDetails(body.details), deleteAfter,
          canExtendDelete: !!hearingDate && hearingDate > deleteAfter.slice(0, 10),
        }, createdAt);
        context.user!.set(c.summary.id, c);
        return c.summary;
      },
    },
    "GET /cases": {
      access: "user",
      run: ({ user }) => ({
        cases: Array.from(user!.values(), (c) => ({
          ...c.summary,
          roundCount: c.rounds.size,
          lastClarity: roundSummaries(c.rounds).findLast((round) => round.clarity !== undefined)?.clarity,
        })),
      }),
    },
    "GET /cases/:id": {
      access: "session",
      run: (context) => {
        const c = caseFor(context, context.params.id);
        return { ...c.summary, exhibits: c.exhibits, timeline: c.timeline, rounds: roundSummaries(c.rounds) };
      },
    },
    "PATCH /cases/:id": {
      access: "user", json: true,
      run: (context) => updateCase(owned(context, context.params.id), context.body),
    },
    "DELETE /cases/:id": {
      access: "user",
      run: ({ user, params }) => {
        if (!user!.delete(params.id)) notFound("case");
        return { deleted: true };
      },
    },
    "PUT /cases/:id/timeline": {
      access: "session", json: true,
      run: (context) => {
        const c = caseFor(context, context.params.id);
        c.timeline = parseTimeline(context.body, c);
        return { timeline: c.timeline };
      },
    },
    "POST /evidence/upload-url": {
      access: "user", json: true,
      run: (context) => {
        const { body, req } = context;
        const c = owned(context, id(body.caseId));
        if (body.replace !== undefined) invalid("Evidence replacement requires the local database backend.");
        const fileName = text(body.fileName, "Choose a file to upload.");
        const contentType = choose(body.contentType, UPLOAD_TYPES);
        if (integer(body.sizeBytes, 1) > LIMITS.maxFileBytes) {
          throw new StubError(413, "too_large", "This file is over 10 MB.");
        }
        if (c.exhibits.length >= LIMITS.filesPerCase) invalid("This case already has 10 files.");
        const exhibitId = crypto.randomUUID();
        const exhibitNumber = (c.exhibits.at(-1)?.number ?? 0) + 1;
        const ticket = crypto.randomUUID();
        const expiresAt = now() + LINK_AGE;
        c.exhibits.push({ id: exhibitId, number: exhibitNumber, title: "Untitled", status: "uploaded", contentType });
        c.uploads.set(exhibitId, {
          ticket, expiresAt, received: false,
          failUpload: fileName.includes("fail-upload"), failReadOnce: fileName.includes("fail-read"),
        });
        return {
          exhibitId, exhibitNumber, expiresAt: iso(expiresAt),
          upload: {
            url: new URL(`/__stub/uploads/${ticket}`, req.url).href,
            fields: { key: `scripted/${c.summary.id}/exhibits/${exhibitId}`, "Content-Type": contentType },
          },
        };
      },
    },
    "POST /evidence/:exhibitId/read": {
      access: "user",
      run: ({ user, params }) => {
        for (const c of user!.values()) {
          const exhibit = c.exhibits.find((item) => item.id === params.exhibitId);
          const upload = c.uploads.get(params.exhibitId);
          if (!exhibit || !upload) continue;
          if (!upload.received) invalid("That file didn't finish uploading. Add it again.");
          if (upload.failReadOnce) {
            upload.failReadOnce = false;
            exhibit.status = "failed";
            exhibit.failReason = "network";
            throw new StubError(500, "server_error", "We couldn't read this file. Try again.");
          }
          delete exhibit.failReason;
          Object.assign(exhibit, { title: `Uploaded exhibit ${exhibit.number}`, status: "read" });
          return { exhibit, summary: "A file you added.", events: [] };
        }
        return notFound("file");
      },
    },
    "POST /rounds": {
      access: "session", json: true,
      run: (context) => {
        const { body, guest } = context;
        choose(body.mode, ["voice", "typed"]);
        const phase = body.phase === undefined ? "roll_call" : choose(body.phase, phases);
        const c = caseFor(context, id(body.caseId));
        if (!c.timeline.some((event) => event.approved)) invalid("Check your timeline first");
        const guestCase = guest?.cases.has(c.summary.id) ? guest : undefined;
        if (guestCase && guestCase.roundsStarted >= LIMITS.roundsPerGuestToken) {
          throw new StubError(429, "rate_limited", limitMessage);
        }
        const round: ScriptedRound = {
          id: crypto.randomUUID(), startedAt: iso(now()), userTurns: 0,
          repliesByTurnId: new Map(), transcript: [], done: false,
        };
        c.rounds.set(round.id, round);
        if (guestCase) guestCase.roundsStarted++;
        return openRound(round, c.summary.details, phase);
      },
    },
    "POST /turn": {
      access: "session", json: true,
      run: (context) => {
        const { body } = context;
        const round = roundFor(context, id(body.roundId));
        return takeTurn(round, id(body.clientTurnId), text(body.text),
          body.spokenMs === undefined ? undefined : integer(body.spokenMs, 0));
      },
    },
    "POST /score": {
      access: "session", json: true,
      run: (context) => scoreRound(roundFor(context, id(context.body.roundId))),
    },
    "POST /feedback": {
      access: "session", json: true,
      run: (context) => {
        const { body } = context;
        const metricsId = id(body.metricsId);
        const round = scoredRound(context, metricsId);
        if (Object.keys(body).some((key) => !["metricsId", "morePrepared", "feltLikeAdvice"].includes(key))) {
          invalid("Send only the survey choices.");
        }
        round.feedback = {
          metricsId, morePrepared: integer(body.morePrepared, 1, 5) as FeedbackReq["morePrepared"],
          feltLikeAdvice: boolean(body.feltLikeAdvice),
        };
        return { saved: true };
      },
    },
    "GET /pack/:caseId": {
      access: "session",
      run: (context) => {
        caseFor(context, context.params.caseId);
        return { url: PACK, expiresAt: iso(now() + LINK_AGE) };
      },
    },
    "POST /purge": {
      access: "purge",
      run: () => {
        let deletedCases = 0;
        const time = now();
        for (const [token, guest] of guests) {
          if (guest.expiresAt > time) continue;
          deletedCases += guest.cases.size;
          guests.delete(token);
        }
        for (const cases of users.values()) {
          for (const [caseId, c] of cases) {
            if (Date.parse(c.summary.deleteAfter) > time) continue;
            cases.delete(caseId);
            deletedCases++;
          }
        }
        return { deletedCases };
      },
    },
  } satisfies RouteTable;

  const compiled = (Object.keys(routes) as Route[]).map((key) => {
    const [method, path] = key.split(" ");
    return { method, parts: path.slice(1).split("/"), route: routes[key] };
  });

  async function receiveFixture(ticket: string, req: Request): Promise<Response> {
    for (const cases of users.values()) {
      for (const c of cases.values()) {
        for (const upload of c.uploads.values()) {
          if (upload.ticket !== ticket || upload.expiresAt <= now() || upload.received) continue;
          if (upload.failUpload) throw new StubError(500, "server_error", "The upload didn't finish. Try again.");
          // A fixture upload is acknowledged without retaining any submitted bytes.
          await req.body?.cancel();
          if (!cases.has(c.summary.id) || upload.received || upload.expiresAt <= now()) return notFound("upload");
          upload.received = true;
          return new Response(null, { status: 204 });
        }
      }
    }
    return notFound("upload");
  }

  return async (req: Request): Promise<Response> => {
    try {
      const path = new URL(req.url).pathname;
      const parts = path.slice(1).split("/");
      if (req.method === "POST" && parts.length === 3 && parts[0] === "__stub" && parts[1] === "uploads") {
        return await receiveFixture(parts[2], req);
      }
      const match = compiled.find(({ method, parts: template }) => method === req.method &&
        template.length === parts.length &&
        template.every((part, i) => part.startsWith(":") ? parts[i] !== "" : part === parts[i]));
      if (!match) return fail(404, "not_found", "We couldn't find that route.");

      const { route } = match;
      const guarded = route.access === "user" || route.access === "session";
      const user = guarded ? fixtureCases(req.headers) : undefined;
      const guest = route.access === "session" ? authenticatedGuest(req.headers) : undefined;
      if (guarded && !user && !guest) return fail(401, "unauthorized", "Sign in or open the sample case first.");
      if (route.access === "purge" && (!purgeSecret || req.headers.get("X-Purge-Secret") !== purgeSecret)) {
        return fail(401, "unauthorized", "This route needs its fixture credential.");
      }
      const params = Object.fromEntries(match.parts.flatMap((part, i) => part.startsWith(":") ? [[part.slice(1), parts[i]]] : []));
      const body = "json" in route ? object(await req.json().catch(() => invalid("Send valid JSON."))) : {};
      return Response.json(route.run({ req, params, body, user, guest }), { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return error instanceof StubError
        ? fail(error.status, error.code, error.message)
        : fail(500, "server_error", serverMessage);
    }
  };
}
