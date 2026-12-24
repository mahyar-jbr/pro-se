// The API Lambda's entry point. Function URL requests go to the Hono app. A direct
// invoke with {"selfTest": ...} runs a live check on the dev stack (selftest.ts); the
// public Function URL can't send one, because its events always carry requestContext.
import { handle } from "hono/aws-lambda";
import { consoleLogger, createModelAi, createSpeech, modelConverse } from "../../ai/src/index.ts";
import { readRules } from "../../ai/src/guard.ts";
import { readEvidence } from "../../ai/src/reader.ts";
import { aiDailyCap, createAiCap } from "./ai-cap.ts";
import { createAiCheck } from "./ai-check.ts";
import { createPackStorage } from "./pack-storage.ts";
import { createCaseStorage } from "./case-storage.ts";
import { caseStorageEventRecords, reconcileCaseStorage } from "./retention.ts";
import { createEvidenceStorage } from "./evidence-storage.ts";
import { createApp, envFromProcess } from "./app.ts";
import { isSelfTest, runSelfTest } from "./selftest.ts";
import { createSpeechCap, speechDailyLimit } from "./speech-cap.ts";

/** Polly for the AI's lines, counted against the day's cap in the stack's own bucket (D105). */
const speech = () =>
  createSpeech({ reserve: createSpeechCap({ bucket: process.env.EVIDENCE_BUCKET ?? "", limit: speechDailyLimit(process.env.APP_NAME) }) });

const env = envFromProcess();
const bucket = process.env.EVIDENCE_BUCKET;
const model = modelConverse();
/** What the AI costs, counted against the day's cap in the stack's own bucket (SB-161). */
const cap = bucket ? createAiCap({ bucket, cap: aiDailyCap(process.env.APP_NAME), secret: env.writeProof }) : undefined;
const converse = cap?.meter(model) ?? model;
const evidence = bucket ? {
  storage: createEvidenceStorage(bucket),
  read: (input: Parameters<typeof readEvidence>[0], bytes: Uint8Array) =>
    readEvidence(input, { converse, getFile: async () => bytes, log: consoleLogger, signal: AbortSignal.timeout(14_000) }),
} : undefined;
// Reconciliation runs during staging and rollback, even while HTTP deletion is disabled.
const caseStorage = bucket ? createCaseStorage(bucket) : undefined;
const deletionStorage = process.env.CASE_DELETION_ENABLED === "true" ? caseStorage : undefined;
const packStorage = bucket && deletionStorage ? createPackStorage(bucket) : undefined;
const http = handle(createApp(env, undefined, createModelAi({ converse, log: consoleLogger }), speech(), evidence, deletionStorage, packStorage,
  createAiCheck(model, cap)));

// Here, while this copy starts, and not in someone's first answer.
readRules();

/** Lambda's handler: Function URL requests, or a self-test from a direct invoke. */
export const handler = async (event: unknown, context: unknown) => {
  if (isSelfTest(event)) return runSelfTest(event);
  const records = caseStorageEventRecords(event);
  if (records) return reconcileCaseStorage(records, bucket, caseStorage, env);
  const request = () => http(event as never, context as never);
  const { requestContext } = event as { requestContext?: { http?: { sourceIp?: unknown } } };
  return cap ? cap.during(requestContext?.http?.sourceIp, request) : request();
};
