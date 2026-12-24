// Tests for the Anthropic adapter: the request it builds from a Converse request, the answer
// it gives back, and how API errors feed the module's retry and pause. No network calls.
import Anthropic from "@anthropic-ai/sdk";
import type { ConverseCommandInput } from "@aws-sdk/client-bedrock-runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { anthropicConverse, namedError, toAnthropicRequest, toConverseOutput, type MessagesClient } from "../src/anthropic.ts";
import { aiProvider, ANTHROPIC_JOB_MODELS, ANTHROPIC_MODEL, MODEL_PRICES, modelFor, NOVA_MODEL_ID, priceOf } from "../src/config.ts";
import type { AiCallLog } from "../src/log.ts";
import { buildConverseInput, callModelJson, resetModelPause, ServiceStopError, type JsonCallOptions } from "../src/model.ts";

beforeEach(() => resetModelPause());

const Verdict = z.object({ flag: z.enum(["advice_request", "none"]) });

function options(over: Partial<JsonCallOptions<z.infer<typeof Verdict>>> = {}): JsonCallOptions<z.infer<typeof Verdict>> {
  return {
    job: "guard",
    system: "You check one message.",
    messages: [{ role: "user", content: [{ text: "Should I sue?" }] }],
    schema: Verdict,
    mode: "tool",
    temperature: 0,
    maxTokens: 30,
    fallback: { flag: "none" },
    converse: async () => {
      throw new Error("each test passes its own converse");
    },
    ...over,
  };
}

/** A converse request as the module builds it, on a Claude model. */
function claudeInput(o = options(), model = "claude-haiku-5-5"): ConverseCommandInput {
  return { ...buildConverseInput(o, false), modelId: model };
}

function message(content: Anthropic.ContentBlock[], usage = { input_tokens: 120, output_tokens: 9 }): Anthropic.Message {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content,
    stop_reason: "end_turn",
    stop_sequence: null,
    usage,
  } as unknown as Anthropic.Message;
}

const text = (t: string) => ({ type: "text", text: t, citations: null }) as Anthropic.ContentBlock;

/** A fake Messages client that records requests and plays back answers or errors. */
function fakeClient(answers: Array<Anthropic.Message | Error>, parsed: unknown[] = []) {
  const requests: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const next = () => {
    const a = answers.shift();
    if (!a) throw new Error("no more answers");
    if (a instanceof Error) throw a;
    return a;
  };
  const client: MessagesClient = {
    create: async (p) => (requests.push(p), next()),
    parse: async (p) => (requests.push(p), { ...next(), parsed_output: parsed.shift() ?? null }),
  };
  return { client, requests };
}

/** The adapter on Claude Haiku 5.5, as the API runs it when AI_PROVIDER is "anthropic" (tests run without it). */
const claude = (client: MessagesClient): JsonCallOptions<unknown>["converse"] => {
  const converse = anthropicConverse(async () => client);
  return (input) => converse({ ...input, modelId: "claude-haiku-5-5" });
};

const apiError = (status: number, type: string, message = "detail", details?: { error_code: string }) =>
  Anthropic.APIError.generate(status, { type: "error", error: { type, message, details } }, message, new Headers());

/** What the docs say a limit we set ourselves sends back: a 400 whose message starts like this. */
const OWN_LIMITS = [
  "You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.",
  "You have reached your specified workspace API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.",
];
const NO_CREDITS = "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.";

describe("the provider setting", () => {
  it("is Nova unless a stack says anthropic", () => {
    expect(aiProvider("anthropic")).toBe("anthropic");
    expect(aiProvider(undefined)).toBe("nova");
    expect(aiProvider("Anthropic")).toBe("nova");
  });

  it("gives every job Claude Haiku 5.5, unless ANTHROPIC_MODEL names another", () => {
    expect(modelFor("guard", "anthropic", {})).toBe("claude-haiku-5-5");
    expect(modelFor("reader", "anthropic", {})).toBe("claude-haiku-5-5");
    expect(modelFor("reader", "anthropic", { ANTHROPIC_MODEL: "claude-sonnet-5-5" })).toBe("claude-sonnet-5-5");
    expect(modelFor("reader", "nova", { ANTHROPIC_MODEL: "claude-sonnet-5-5" })).toBe(NOVA_MODEL_ID);
  });

  it("have a price each, for the daily cost cap (SB-161)", () => {
    for (const model of [ANTHROPIC_MODEL, NOVA_MODEL_ID, ...Object.values(ANTHROPIC_JOB_MODELS)]) expect(MODEL_PRICES[model], model).toBeDefined();
    expect(priceOf(ANTHROPIC_MODEL)).toEqual({ input: 0.11, output: 0.55 });
    // One we forgot counts as the dearest
    for (const model of ["claude-sonnet-5-5", undefined]) expect(priceOf(model)).toEqual({ input: 0.33, output: 2.75 });
  });
});

describe("toAnthropicRequest", () => {
  it("keeps prompts in the US, turns thinking off on Haiku and drops sampling settings", () => {
    const { params, schema, toolName } = toAnthropicRequest(claudeInput(options({ temperature: 0.5 })));
    expect(params).toEqual({
      model: "claude-haiku-5-5",
      max_tokens: 1024,
      system: "You check one message.",
      messages: [{ role: "user", content: [{ type: "text", text: "Should I sue?" }] }],
      inference_geo: "us",
      thinking: { type: "disabled" },
    });
    expect(params).not.toHaveProperty("temperature");
    expect(toolName).toBe("answer");
    expect(schema).toMatchObject({ type: "object", properties: { flag: { enum: ["advice_request", "none"] } } });
  });

  it("gives long answers room: twice the Nova ceiling when that is above 1024", () => {
    expect(toAnthropicRequest(claudeInput(options({ maxTokens: 1200 }))).params.max_tokens).toBe(2400);
  });

  it("asks for no schema in text mode", () => {
    expect(toAnthropicRequest(claudeInput(options({ mode: "text" })))).not.toHaveProperty("schema");
  });

  it("turns thinking off the way each model allows", () => {
    expect(toAnthropicRequest(claudeInput(options(), "claude-sonnet-5-5")).params).toMatchObject({ thinking: { type: "between_tools" } });
    const opus = toAnthropicRequest(claudeInput(options(), "claude-opus-5-5")).params;
    expect(opus).not.toHaveProperty("thinking");
    expect(opus).toMatchObject({ output_config: { effort: "low" } });
  });

  it("sends images and PDFs as base64 blocks", () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const input = claudeInput(
      options({
        mode: "text",
        messages: [
          {
            role: "user",
            content: [
              { image: { format: "png", source: { bytes } } },
              { document: { format: "pdf", name: "exhibit-2", source: { bytes } } },
              { text: "Read it." },
            ],
          },
        ],
      }),
    );
    expect(toAnthropicRequest(input).params.messages[0].content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } },
      { type: "document", title: "exhibit-2", source: { type: "base64", media_type: "application/pdf", data: "AQID" } },
      { type: "text", text: "Read it." },
    ]);
  });

  it("refuses a block it can't translate", () => {
    const input = claudeInput(options({ messages: [{ role: "user", content: [{ document: { format: "docx", name: "x", source: { bytes: new Uint8Array(1) } } }] }] }));
    expect(() => toAnthropicRequest(input)).toThrow(/can't translate/);
  });
});

describe("toConverseOutput", () => {
  it("gives a structured output back as the tool call the module reads, with token counts", () => {
    const out = toConverseOutput(message([text('{"flag":"none"}')]), "answer", { flag: "none" });
    expect(out.output?.message?.content).toEqual([{ toolUse: { toolUseId: "msg_1", name: "answer", input: { flag: "none" } } }]);
    expect(out.usage).toEqual({ inputTokens: 120, outputTokens: 9, totalTokens: 129 });
  });

  it("gives the reply text back when there is no structured output", () => {
    expect(toConverseOutput(message([text('{"title":"A"}')])).output?.message?.content).toEqual([{ text: '{"title":"A"}' }]);
    expect(toConverseOutput(message([]), "answer", null).output?.message?.content).toEqual([]);
  });
});

describe("anthropicConverse with callModelJson", () => {
  it("asks for the schema as a structured output and returns the parsed answer", async () => {
    const { client, requests } = fakeClient([message([text('{"flag":"advice_request"}')])], [{ flag: "advice_request" }]);
    const log = vi.fn<(e: AiCallLog) => void>();
    const res = await callModelJson(options({ converse: claude(client), log }));
    expect(res).toEqual({ value: { flag: "advice_request" }, ok: true, attempts: 1 });
    expect(requests[0].output_config?.format).toMatchObject({ type: "json_schema", schema: { type: "object", additionalProperties: false } });
    expect(log.mock.calls[0][0]).toMatchObject({ inputTokens: 120, outputTokens: 9, outcome: "ok" });
  });

  it("reads JSON from the reply text in text mode", async () => {
    const { client, requests } = fakeClient([message([text('Here: {"flag":"none"}')])]);
    const res = await callModelJson(options({ mode: "text", converse: claude(client) }));
    expect(res).toMatchObject({ value: { flag: "none" }, ok: true });
    expect(requests[0]).not.toHaveProperty("output_config");
  });

  it("retries once after a bad request, then falls back, with the API's error type in the log", async () => {
    const { client } = fakeClient([apiError(400, "invalid_request_error"), apiError(400, "invalid_request_error")]);
    const log = vi.fn<(e: AiCallLog) => void>();
    const res = await callModelJson(options({ converse: claude(client), log }));
    expect(res).toEqual({ value: { flag: "none" }, ok: false, attempts: 2 });
    expect(log.mock.calls[0][0]).toMatchObject({ outcome: "fallback", errorName: "invalid_request_error" });
  });

  it("pauses calls after a rate or spend limit, an overload or a bad key, without retrying", async () => {
    for (const [status, type] of [
      [429, "rate_limit_error"],
      [529, "overloaded_error"],
      [401, "authentication_error"],
      [403, "permission_error"],
    ] as const) {
      resetModelPause();
      const lines: string[] = [];
      const spy = vi.spyOn(console, "log").mockImplementation((l: string) => void lines.push(l));
      const { client } = fakeClient([apiError(status, type)]);
      const res = await callModelJson(options({ converse: claude(client), log: () => {} }));
      spy.mockRestore();
      expect(res).toMatchObject({ ok: false, attempts: 1 });
      expect(JSON.parse(lines[0])).toMatchObject({ type: "model_paused", errorName: type });
      // The next call doesn't reach the API at all.
      expect(await callModelJson(options({ converse: claude(client), log: () => {} }))).toMatchObject({ attempts: 0 });
    }
  });

  it("pauses calls when our own spend limit or the credits run out, though both come back as a bad request (SB-157)", async () => {
    for (const [message, name] of [...OWN_LIMITS.map((m) => [m, "own_spend_limit"]), [NO_CREDITS, "credits_used_up"]]) {
      resetModelPause();
      const lines: string[] = [];
      const spy = vi.spyOn(console, "log").mockImplementation((l: string) => void lines.push(l));
      const { client, requests } = fakeClient([apiError(400, "invalid_request_error", message)]);
      const first = await callModelJson(options({ converse: claude(client), log: () => {} }));
      const second = await callModelJson(options({ converse: claude(client), log: () => {} }));
      spy.mockRestore();
      expect([first.attempts, second.attempts, requests.length], message).toEqual([1, 0, 1]);
      expect(JSON.parse(lines[0])).toMatchObject({ type: "model_paused", errorName: name });
      expect(lines.join()).not.toMatch(/regain|Billing/);
    }
  });

  it("knows our own limit in the body as the provider's client reads it", async () => {
    const real = new Anthropic({
      apiKey: "test",
      maxRetries: 0,
      fetch: async () => Response.json({ type: "error", error: { type: "invalid_request_error", message: OWN_LIMITS[1] }, request_id: "req_1" }, { status: 400 }),
    });
    const err = await real.messages.create({ model: "claude-haiku-5-5", max_tokens: 5, messages: [{ role: "user", content: "Hi" }] }).catch((e: unknown) => e);
    expect(namedError(err)).toBeInstanceOf(ServiceStopError);
    expect(namedError(err)).toMatchObject({ name: "own_spend_limit", message: "400" });
  });

  it("doesn't pause for a request the API couldn't read, whatever words it quotes", () => {
    for (const message of ["Could not process image", "messages.0.content: You have reached your specified API usage limits", "The note says your credit balance is too low", ""]) {
      const err = namedError(apiError(400, "invalid_request_error", message));
      expect(err, message).not.toBeInstanceOf(ServiceStopError);
      expect(err).toMatchObject({ name: "invalid_request_error" });
    }
  });

  it("uses the API's own code for the reason when there is one", () => {
    const cap = namedError(apiError(429, "rate_limit_error", "You have reached your API usage limits", { error_code: "enforced_spend_limit_reached" }));
    expect(cap).toBeInstanceOf(ServiceStopError);
    expect(cap).toMatchObject({ name: "enforced_spend_limit_reached" });
  });

  it("says so when our own time limit cut a call off, and doesn't try again", async () => {
    const slow: MessagesClient = {
      create: () => Promise.reject(new Error("not used")),
      parse: (_p, signal) => new Promise((_ok, no) => signal!.addEventListener("abort", () => no(new Anthropic.APIUserAbortError()))),
    };
    const converse = anthropicConverse(async () => slow);
    const log = vi.fn<(e: AiCallLog) => void>();
    const res = await callModelJson(options({ converse, log, signal: AbortSignal.timeout(20) }));
    expect(res).toMatchObject({ ok: false, attempts: 1 });
    expect(log.mock.calls[0][0]).toMatchObject({ outcome: "fallback", errorName: "TimeoutError" });
  });

  it("names a timeout and a lost connection, and keeps their messages out", () => {
    expect(namedError(new Anthropic.APIConnectionTimeoutError())).toMatchObject({ name: "timeout", message: "timeout" });
    expect(namedError(new Anthropic.APIConnectionError({ message: "socket hang up" }))).toMatchObject({ name: "connection_error", message: "connection" });
    expect(namedError(apiError(429, "rate_limit_error"))).toBeInstanceOf(ServiceStopError);
    const other = new Error("not from the SDK");
    expect(namedError(other)).toBe(other);
  });

  it("pauses when the key can't be read", async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((l: string) => void lines.push(l));
    const converse = anthropicConverse(async () => {
      throw new ServiceStopError("key_AccessDeniedException", "key");
    });
    const res = await callModelJson(options({ converse, log: () => {} }));
    spy.mockRestore();
    expect(res).toMatchObject({ ok: false, attempts: 1 });
    expect(JSON.parse(lines[0])).toMatchObject({ type: "model_paused", errorName: "key_AccessDeniedException" });
  });
});
