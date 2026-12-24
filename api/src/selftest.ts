// Live checks that run inside the dev API Lambda, against the fictional sample case.
// They start only from a direct invoke (`aws lambda invoke`, which needs IAM: the public
// Function URL can't reach them) and only on the dev stack, so nothing here serves users
// (D78). They prove the AI module works from the Lambda's own role and network:
//
//   {"selfTest":"image","siteUrl":"https://preview-6yth--shadowbox-dev.amplify.app"}
//       one real model call with an image (SB-14)
//   {"selfTest":"reader","siteUrl":"..."}
//       the six sample files read and checked against the seed, each in under 10 s (SB-15)
//   {"selfTest":"turns","count":20}
//       turns through the hearing logic and the model: timing and schema validity (SB-17)
//   {"selfTest":"play","phase":"respondent_case","answers":["Why did the technician not come?"],"runs":5}
//       these made-up answers, played from that part of the hearing, with the lines that came back
//       (SB-127). "caseType":"SMALL_CLAIMS" plays a fictional claim; "score":true adds the score.
//       "say":{"t6.applicant.started":"On November 3.","*":"No."} answers by question instead, so a
//       round that leaves questions out still gets the right answers (SB-126). A line's own words work
//       too, for a question that names an exhibit: {"Who made Exhibit 2, and when?":"I did, on May 1."}
//
// Results are counts, timings and dates; only "play" returns lines, all about a fictional case,
// and none are logged. Every model call also logs its own line of counts.
import {
  LIMITS,
  type CaseFacts,
  type CaseType,
  type Phase,
  type ReadEvidenceInput,
  type RoundState,
  type SampleSeed,
  type Turn,
  type UploadType,
} from "../contract.ts";
import seedJson from "../../sample/seed.json" with { type: "json" };
import { consoleLogger, createModelAi, modelConverse, type AiCallLog, type ConverseFn } from "../../ai/src/index.ts";

const TESTS = ["image", "reader", "turns", "play"] as const;
export type SelfTestEvent = {
  selfTest: (typeof TESTS)[number];
  siteUrl?: string;
  count?: number;
  /** For "play": what to say (in order, or by the question that waits, as its words or its ID), from which part, how many times, and whether to score it. */
  answers?: string[];
  say?: Record<string, string>;
  phase?: Phase;
  caseType?: CaseType;
  runs?: number;
  score?: boolean;
};

/** A direct invoke asking for a self-test. Function URL events always carry requestContext. */
export function isSelfTest(event: unknown): event is SelfTestEvent {
  return (
    typeof event === "object" &&
    event !== null &&
    "selfTest" in event &&
    !("requestContext" in event) &&
    (TESTS as readonly string[]).includes(String((event as { selfTest: unknown }).selfTest))
  );
}

const seed = seedJson as unknown as SampleSeed;
const TYPES: Record<string, UploadType> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", pdf: "application/pdf" };

/** The sample case as the hearing logic sees it. */
export function sampleFacts(): CaseFacts {
  return {
    caseType: seed.case.type,
    title: seed.case.title,
    hearingDate: seed.case.hearingDate,
    details: seed.case.details,
    events: seed.events.map((e) => ({ date: e.date, what: e.what, exhibitNumber: e.exhibitNumber })),
    exhibits: seed.exhibits.map((x) => ({ number: x.number, title: x.title, date: x.date })),
  };
}

/** A fictional Small Claims claim, for "play". */
const CLAIM: CaseFacts = {
  caseType: "SMALL_CLAIMS",
  title: "Deposit not returned (fictional)",
  details: { plaintiffName: "Sam Rivera", defendantName: "Example Renovations Ltd." },
  events: [
    { date: "2026-08-04", what: "The plaintiff pays a $2,400 deposit for a kitchen renovation.", exhibitNumber: 1 },
    { date: "2026-09-15", what: "The plaintiff emails the defendant that no work has started.", exhibitNumber: 2 },
    { date: "2026-10-01", what: "The plaintiff asks for the deposit back in writing.", exhibitNumber: 3 },
  ],
  exhibits: [
    { number: 1, title: "Deposit receipt" },
    { number: 2, title: "Email about the start date" },
    { number: 3, title: "Letter asking for the deposit back" },
  ],
};

/** Typed tenant answers for the turns check: plain statements that name dates and exhibits. */
const ANSWERS = [
  "My name is Sam Rivera, and I'm the tenant.",
  "The heat stopped on November 3, 2026. I texted the property manager that night. That's exhibit 1.",
  "I followed up on November 10, 2026 by email, which is exhibit 2.",
  "The hydro bill in exhibit 3 shows we used much more electricity for space heaters.",
  "The heat was fixed on December 14, 2026, six weeks after I first reported it.",
  "I'm asking for a rent abatement for the weeks without heat.",
];
const QUESTION = "Why did it take until December 14 to fix the heat?";

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
}

function summarize(logs: AiCallLog[]) {
  return {
    modelCalls: logs.length,
    retried: logs.filter((l) => l.attempts > 1).length,
    fallbacks: logs.filter((l) => l.outcome === "fallback").length,
    errors: [...new Set(logs.map((l) => l.errorName).filter(Boolean))],
    inputTokens: logs.reduce((n, l) => n + l.inputTokens, 0),
    outputTokens: logs.reduce((n, l) => n + l.outputTokens, 0),
  };
}

/** Runs one self-test. Refuses outside the dev stack. */
export async function runSelfTest(
  event: SelfTestEvent,
  env: { appName?: string; converse?: ConverseFn } = { appName: process.env.APP_NAME },
) {
  if (env.appName !== "shadowbox-dev") return { ok: false, error: "Self-tests run only on the dev stack." };
  const logs: AiCallLog[] = [];
  const log = (entry: AiCallLog) => {
    logs.push(entry);
    consoleLogger(entry);
  };
  const converse = env.converse ?? modelConverse();

  if (event.selfTest === "turns") {
    const ai = createModelAi({ converse, log });
    const facts = sampleFacts();
    const count = Math.min(Math.max(event.count ?? 20, 1), 60);
    const times: number[] = [];
    let turns: Turn[] = [];
    const save = (replies: { speaker: Turn["speaker"]; text: string; questionId?: string }[]) => {
      for (const r of replies) turns.push({ seq: turns.length + 1, ...r });
    };
    let step = await ai.openRound(facts);
    save(step.replies);
    let rounds = 1;
    for (let i = 0; i < count; i++) {
      if (step.roundDone) {
        turns = [];
        step = await ai.openRound(facts);
        save(step.replies);
        rounds++;
      }
      const text = step.next?.turn === "question" ? QUESTION : ANSWERS[i % ANSWERS.length];
      const round: RoundState = { phase: step.phase, turns: [...turns] };
      const started = Date.now();
      step = await ai.turn(facts, round, text);
      times.push(Date.now() - started);
      turns.push({ seq: turns.length + 1, speaker: "user", text });
      save(step.replies);
    }
    return {
      ok: true,
      test: "turns",
      turns: times.length,
      rounds,
      medianMs: percentile(times, 50),
      p95Ms: percentile(times, 95),
      maxMs: Math.max(...times),
      ...summarize(logs),
    };
  }

  if (event.selfTest === "play") {
    const ai = createModelAi({ converse, log });
    const facts = event.caseType === "SMALL_CLAIMS" ? CLAIM : sampleFacts();
    const { answers = [], say = {} } = event;
    const playOnce = async () => {
      const turns: Turn[] = [];
      const guards: string[] = [];
      const ms: number[] = [];
      let step = await ai.openRound(facts, { startPhase: event.phase });
      const save = (replies: { speaker: Turn["speaker"]; text: string; questionId?: string }[]) => {
        for (const r of replies) turns.push({ seq: turns.length + 1, ...r });
      };
      save(step.replies);
      for (let n = 0; n < LIMITS.userTurnsPerRound && !step.roundDone; n++) {
        const waits = turns.at(-1);
        const text = answers[n] ?? say[waits?.text ?? ""] ?? say[waits?.questionId ?? ""] ?? say["*"];
        if (!text) break;
        const started = Date.now();
        step = await ai.turn(facts, { phase: step.phase, turns: [...turns] }, text);
        ms.push(Date.now() - started);
        if (step.guard) guards.push(step.guard);
        save([{ speaker: "user", text }, ...step.replies]);
      }
      return {
        lines: turns.map(({ speaker, text, questionId }) => ({ speaker, text, ...(questionId ? { questionId } : {}) })),
        guards,
        ms,
        done: step.roundDone,
        ...(event.score ? { score: await ai.score({ caseType: facts.caseType, transcript: turns, exhibits: facts.exhibits }) } : {}),
      };
    };
    const runs = Math.min(Math.max(event.runs ?? 1, 1), 10);
    return { ok: true, test: "play", played: await Promise.all(Array.from({ length: runs }, playOnce)), ...summarize(logs) };
  }

  const site = event.siteUrl ?? "";
  if (!/^https:\/\/[a-z0-9.-]+\.amplify\.app$/.test(site)) return { ok: false, error: "siteUrl must be the app's https://….amplify.app address." };
  const getFile = async (key: string) => {
    const res = await fetch(`${site}${key}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`fetch ${key}: ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  };
  const ai = createModelAi({ converse, log, getFile });
  const exhibits = event.selfTest === "image" ? seed.exhibits.filter((x) => x.file.endsWith(".jpg")).slice(0, 1) : seed.exhibits;

  const results: { exhibit: number; seconds: number; events?: number; problems: string[] }[] = [];
  for (const ex of exhibits) {
    const input: ReadEvidenceInput = {
      caseType: seed.case.type,
      exhibitNumber: ex.number,
      file: { s3Key: ex.file, contentType: TYPES[ex.file.split(".").pop() ?? ""], fileName: `exhibit-${ex.number}` },
    };
    const started = Date.now();
    let out;
    try {
      out = await ai.readEvidence(input);
    } catch (err) {
      const name = err instanceof Error ? err.name : "unknown";
      results.push({ exhibit: ex.number, seconds: Math.round((Date.now() - started) / 100) / 10, problems: [`read failed (${name})`] });
      continue;
    }
    const seconds = Math.round((Date.now() - started) / 100) / 10;
    const problems: string[] = [];
    if (seconds >= 10) problems.push(`took ${seconds} s`);
    if (ex.date && out.date !== ex.date) problems.push(`date ${out.date ?? "none"} instead of ${ex.date}`);
    for (const e of seed.events.filter((e) => e.exhibitNumber === ex.number))
      if (!out.events.some((o) => o.date === e.date)) problems.push(`missed the event on ${e.date}`);
    // The hydro bill shows an account number. Nothing we keep may hold it.
    const kept = [out.title, out.summary, ...out.events.map((e) => e.what)].join("\n").replace(/\d{4}-\d{2}-\d{2}/g, "");
    if (/\d(?:[ -]?\d){7}/.test(kept)) problems.push("showed a long number");
    results.push({ exhibit: ex.number, seconds, events: out.events.length, problems });
  }
  return {
    ok: results.every((r) => r.problems.length === 0) && !logs.some((l) => l.outcome === "fallback"),
    test: event.selfTest,
    results,
    ...summarize(logs),
  };
}
