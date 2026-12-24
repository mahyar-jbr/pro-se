// The one way the AI module asks a model for JSON: build the request, validate the answer,
// retry once, fall back safely, and log counts only. The request is a Bedrock Converse
// request whichever provider serves it: Nova takes it as it is (bedrock.ts), and Claude's
// adapter translates it (anthropic.ts). While the provider answers with a throttle or an
// access error, calls skip it for a few minutes and fall back at once, so a turn answers
// from code instead of waiting on retries.
import type { ContentBlock, ConverseCommandInput, ConverseCommandOutput, Message } from "@aws-sdk/client-bedrock-runtime";
import { z } from "zod";
import { modelFor } from "./config.ts";
import { consoleLogger, type AiJob, type Logger } from "./log.ts";

/**
 * One model call. Tests pass a fake; the API passes `modelConverse()` from provider.ts, counted against
 * the day's cost cap (api/src/ai-cap.ts), which stops the crisis check last. So the call says which job it's for.
 */
export type ConverseFn = (input: ConverseCommandInput, signal?: AbortSignal, about?: { job: AiJob }) => Promise<ConverseCommandOutput>;

export type JsonCallOptions<T> = {
  job: AiJob;
  system: string;
  messages: Message[];
  schema: z.ZodType<T>;
  /**
   * "tool": the answer must match the schema (Nova: a forced tool call; Claude: structured output).
   * "text": the model writes the JSON in its reply. The Nova guide recommends this for reading files.
   */
  mode: "tool" | "text";
  /** Nova only: Claude Haiku 5.5 and later take no sampling settings. */
  temperature: number;
  maxTokens: number;
  /** Used when the model fails twice, so the caller always gets a valid value. */
  fallback: T;
  /**
   * For a list that can be longer than the reply (SB-151): how to close a reply that ran out of room, and
   * whether what it holds by then is enough. Without this, or without enough, it counts as a bad answer.
   */
  cutOff?: { close: string; enough: (value: T) => boolean };
  converse: ConverseFn;
  signal?: AbortSignal;
  toolName?: string;
  toolDescription?: string;
  /** Asks even while other calls skip the model, and gets its retry after a throttle too. Only for the crisis check. */
  evenWhenPaused?: boolean;
  log?: Logger;
  now?: () => number;
};

export type JsonCallResult<T> = { value: T; ok: boolean; attempts: number };

/**
 * An answer that means the provider can't serve us right now (throttled, over a quota or
 * spend limit, no access), rather than one bad answer. Adapters throw it with the original
 * error's name, so the log still says what happened.
 */
export class ServiceStopError extends Error {
  constructor(name: string, message: string) {
    super(message);
    this.name = name;
  }
}

/** How long every call skips the model after it answers with a throttle or an access error. */
export const MODEL_PAUSE_MS = 5 * 60_000;
let pausedUntil = 0;

/** Errors that pause the model: an adapter's ServiceStopError, or Bedrock's own names. */
function stopsModel(err: unknown): boolean {
  if (err instanceof ServiceStopError) return true;
  if (!(err instanceof Error)) return false;
  if (["ThrottlingException", "ServiceQuotaExceededException", "AccessDeniedException"].includes(err.name)) return true;
  return err.name === "ValidationException" && /operation not allowed/i.test(err.message);
}

/** Ends a pause at once. For tests. */
export function resetModelPause(): void {
  pausedUntil = 0;
}

const RETRY_NOTE = "Your last reply did not match the required format. Reply again, using only the required format.";

/** A JSON schema both providers accept: the zod schema without its "$schema" key. */
function toToolSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

/** The request for one attempt: the job's model, the prompt, and the answer's schema in tool mode. */
export function buildConverseInput<T>(o: JsonCallOptions<T>, retry: boolean): ConverseCommandInput {
  const toolName = o.toolName ?? "answer";
  const messages = retry ? withRetryNote(o.messages) : o.messages;
  return {
    modelId: modelFor(o.job),
    system: [{ text: o.system }],
    messages,
    inferenceConfig: { temperature: o.temperature, maxTokens: o.maxTokens },
    ...(o.mode === "tool"
      ? {
          toolConfig: {
            tools: [
              {
                toolSpec: {
                  name: toolName,
                  description: o.toolDescription ?? "Give your answer in this exact shape.",
                  inputSchema: { json: toToolSchema(o.schema) as never },
                },
              },
            ],
            toolChoice: { tool: { name: toolName } },
          },
        }
      : {}),
  };
}

/** Roles must alternate, so the retry note joins the last user message. */
function withRetryNote(messages: Message[]): Message[] {
  const copy = messages.map((m) => ({ ...m, content: [...(m.content ?? [])] }));
  const last = copy.at(-1);
  if (last?.role === "user") last.content.push({ text: RETRY_NOTE });
  else copy.push({ role: "user", content: [{ text: RETRY_NOTE }] });
  return copy;
}

/** The tool input, or the JSON object in the reply text, ended with `close` if it has no end. Undefined when there is none. */
export function extractJson(res: ConverseCommandOutput, mode: "tool" | "text", close = ""): unknown {
  const content: ContentBlock[] = res.output?.message?.content ?? [];
  if (mode === "tool") return content.find((b) => b.toolUse)?.toolUse?.input;
  const text = content.map((b) => b.text ?? "").join("");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1) + close);
  } catch {
    return undefined;
  }
}

/** The answer, when it matches the schema. A list that ran out of room can still be one, up to its last whole item. */
function answerIn<T>(res: ConverseCommandOutput, o: JsonCallOptions<T>): { value: T } | undefined {
  const whole = o.schema.safeParse(extractJson(res, o.mode));
  if (whole.success) return { value: whole.data };
  if (!o.cutOff || res.stopReason !== "max_tokens") return undefined;
  const part = o.schema.safeParse(extractJson(res, o.mode, o.cutOff.close));
  return part.success && o.cutOff.enough(part.data) ? { value: part.data } : undefined;
}

/**
 * Asks the model for JSON that matches `schema`. Validates the answer, tries once more
 * if it doesn't match, and returns `fallback` if it still doesn't. Logs one line
 * with tokens and latency, never text.
 */
export async function callModelJson<T>(o: JsonCallOptions<T>): Promise<JsonCallResult<T>> {
  const now = o.now ?? Date.now;
  const log = o.log ?? consoleLogger;
  const model = modelFor(o.job);
  const started = now();
  let inputTokens = 0;
  let outputTokens = 0;
  let errorName: string | undefined;

  if (started < pausedUntil && !o.evenWhenPaused) {
    log({ job: o.job, model, inputTokens, outputTokens, latencyMs: 0, attempts: 0, outcome: "fallback", errorName: "ModelPaused" });
    return { value: o.fallback, ok: false, attempts: 0 };
  }

  let attempts = 0;
  for (let attempt = 1; attempt <= 2; attempt++) {
    attempts = attempt;
    try {
      o.signal?.throwIfAborted();
      const res = await o.converse(buildConverseInput(o, attempt > 1), o.signal, { job: o.job });
      inputTokens += res.usage?.inputTokens ?? 0;
      outputTokens += res.usage?.outputTokens ?? 0;
      const answer = answerIn(res, o);
      if (answer) {
        log({ job: o.job, model, inputTokens, outputTokens, latencyMs: now() - started, attempts: attempt, outcome: "ok" });
        return { value: answer.value, ok: true, attempts: attempt };
      }
    } catch (err) {
      errorName = err instanceof Error ? err.name : "UnknownError";
      if (o.signal?.aborted) break;
      if (stopsModel(err)) {
        pausedUntil = now() + MODEL_PAUSE_MS;
        // One line per trip, so CloudWatch shows when and why the model was skipped.
        console.log(JSON.stringify({ type: "model_paused", job: o.job, model, errorName, pausedForMs: MODEL_PAUSE_MS }));
        if (!o.evenWhenPaused) break;
      }
    }
  }

  log({
    job: o.job,
    model,
    inputTokens,
    outputTokens,
    latencyMs: now() - started,
    attempts,
    outcome: "fallback",
    ...(errorName ? { errorName } : {}),
  });
  return { value: o.fallback, ok: false, attempts };
}
