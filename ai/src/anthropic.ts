// Claude through the Anthropic API (D90), behind the same ConverseFn as Nova. The adapter
// turns the Converse request into a Messages API request and the answer back into
// Converse's shape, so prompts, retries, the pause and the logs work the same for both
// providers. Every request asks for US-only inference, and the Shadowbox workspace allows
// only that. The key is read once per Lambda container from an SSM SecureString; it is
// never logged and never leaves this file.
import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import type { ContentBlock, ConverseCommandInput, ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { ANTHROPIC_KEY_PARAMETER, ANTHROPIC_KEY_REGION } from "./config.ts";
import { ServiceStopError, type ConverseFn } from "./model.ts";

type Params = Anthropic.MessageCreateParamsNonStreaming;

/** The two Messages API calls the adapter makes. Tests pass a fake. */
export type MessagesClient = {
  create(params: Params, signal?: AbortSignal): Promise<Anthropic.Message>;
  parse(params: Params, signal?: AbortSignal): Promise<Anthropic.Message & { parsed_output?: unknown }>;
};

/**
 * Per-call time limit. A turn answers within the Lambda's 30 s even when a call times out,
 * because the module falls back to code after its one retry.
 */
const TIMEOUT_MS = 12_000;

/**
 * Thinking off where the model allows it, so short JSON answers come back fast:
 * Haiku 5.5 turns it off with "disabled", Sonnet 5.5 with "between_tools". Any other
 * model keeps adaptive thinking at low effort.
 */
function thinkingFor(model: string): Pick<Params, "thinking" | "output_config"> {
  if (model.startsWith("claude-haiku-")) return { thinking: { type: "disabled" } };
  if (model === "claude-sonnet-5-5") return { thinking: { type: "between_tools" } };
  return { output_config: { effort: "low" } };
}

const base64 = (bytes: Uint8Array | undefined) => Buffer.from(bytes ?? new Uint8Array()).toString("base64");

/** One Converse content block as a Messages API block: text, an image, or a PDF. */
function toBlock(b: ContentBlock): Anthropic.ContentBlockParam {
  if (b.text !== undefined) return { type: "text", text: b.text };
  if (b.image?.format && b.image.source?.bytes) {
    const media = `image/${b.image.format}` as "image/jpeg" | "image/png" | "image/gif" | "image/webp";
    return { type: "image", source: { type: "base64", media_type: media, data: base64(b.image.source.bytes) } };
  }
  if (b.document?.format === "pdf" && b.document.source?.bytes) {
    return {
      type: "document",
      title: b.document.name ?? null,
      source: { type: "base64", media_type: "application/pdf", data: base64(b.document.source.bytes) },
    };
  }
  throw new Error("The AI module sent a content block the Anthropic adapter can't translate.");
}

/**
 * The Messages API request for a Converse request. Sampling settings are dropped (current
 * Claude models take none), max_tokens is a ceiling with room for Claude's tokenizer, and
 * tool mode becomes a structured output with the same schema.
 */
export function toAnthropicRequest(input: ConverseCommandInput): { params: Params; schema?: Record<string, unknown>; toolName?: string } {
  const model = input.modelId ?? "";
  const tool = input.toolConfig?.tools?.[0]?.toolSpec;
  const params: Params = {
    model,
    max_tokens: Math.max(1024, 2 * (input.inferenceConfig?.maxTokens ?? 0)),
    system: (input.system ?? []).map((s) => s.text ?? "").filter(Boolean).join("\n\n"),
    messages: (input.messages ?? []).map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: (m.content ?? []).map(toBlock) })),
    inference_geo: "us",
    ...thinkingFor(model),
  };
  const schema = tool?.inputSchema?.json as Record<string, unknown> | undefined;
  return schema ? { params, schema, toolName: tool?.name } : { params };
}

/** The answer in Converse's shape: the structured output as a tool call in tool mode, else the reply text. */
export function toConverseOutput(msg: Anthropic.Message, toolName?: string, parsed?: unknown): ConverseCommandOutput {
  const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  const content: ContentBlock[] = [];
  if (toolName !== undefined && parsed !== undefined && parsed !== null) {
    content.push({ toolUse: { toolUseId: msg.id, name: toolName, input: parsed as never } });
  } else if (text) {
    content.push({ text });
  }
  const inputTokens = msg.usage.input_tokens;
  const outputTokens = msg.usage.output_tokens;
  return {
    $metadata: {},
    output: { message: { role: "assistant", content } },
    stopReason: msg.stop_reason as never,
    usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
    metrics: { latencyMs: 0 },
  };
}

/** HTTP statuses that mean the API can't serve us now: rate or monthly limit, overload, bad key, no access, billing. */
const STOP_STATUSES = new Set([401, 402, 403, 429, 529]);

/**
 * A spend limit we set ourselves comes back as a 400, the status of a bad request, and so does an
 * empty credit balance (SB-157). The docs give no error code for the limit, only how its message
 * starts, so the message has to tell them from a request the API couldn't read. If the wording ever
 * changes, each job makes two refused calls before it falls back, and the nightly check (check.ts)
 * still emails us.
 */
function moneyStop(err: InstanceType<typeof Anthropic.APIError>): string | undefined {
  if (err.status !== 400) return undefined;
  const said = err.apiMessage ?? "";
  if (/^you have reached your specified\b.*\busage limits\b/i.test(said)) return "own_spend_limit";
  if (/^your credit balance is too low\b/i.test(said)) return "credits_used_up";
  return undefined;
}

/**
 * The SDK's error with a stable name for the log line (class names don't survive
 * minifying): the API's error code or type, such as rate_limit_error, or the connection failure.
 * Errors that mean the API can't serve us become a ServiceStopError, which pauses calls.
 */
export function namedError(err: unknown): unknown {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return Object.assign(new Error("timeout"), { name: "timeout" });
  if (err instanceof Anthropic.APIConnectionError) return Object.assign(new Error("connection"), { name: "connection_error" });
  if (err instanceof Anthropic.APIError) {
    const money = moneyStop(err);
    if (money) return new ServiceStopError(money, String(err.status));
    const name = err.errorCode ?? err.type ?? `http_${err.status ?? "unknown"}`;
    if (err.status !== undefined && STOP_STATUSES.has(err.status)) return new ServiceStopError(name, String(err.status));
    return Object.assign(new Error(String(err.status)), { name });
  }
  return err;
}

let cachedClient: Promise<MessagesClient> | undefined;

/** The client, with the key read from SSM on first use. A failed read is retried on the next call. */
function defaultMessagesClient(): Promise<MessagesClient> {
  cachedClient ??= (async () => {
    const ssm = new SSMClient({ region: ANTHROPIC_KEY_REGION, maxAttempts: 2 });
    let apiKey: string | undefined;
    try {
      const res = await ssm.send(new GetParameterCommand({ Name: ANTHROPIC_KEY_PARAMETER, WithDecryption: true }));
      apiKey = res.Parameter?.Value;
    } catch (err) {
      // Only the error's name: an SSM message could quote the parameter's settings.
      throw new ServiceStopError(err instanceof Error ? `key_${err.name}` : "key_unreadable", "key");
    }
    if (!apiKey) throw new ServiceStopError("key_missing", "key");
    // No hidden retries: the module retries once itself and pauses on limits.
    const client = new Anthropic({ apiKey, maxRetries: 0, timeout: TIMEOUT_MS });
    const messages: MessagesClient = {
      create: (p, signal) => client.messages.create(p, { signal }),
      parse: (p, signal) => client.messages.parse(p, { signal }),
    };
    return messages;
  })().catch((err: unknown) => {
    cachedClient = undefined;
    throw err;
  });
  return cachedClient;
}

/** Claude as a ConverseFn. The API passes it through modelConverse() when AI_PROVIDER is "anthropic". */
export function anthropicConverse(getClient: () => Promise<MessagesClient> = defaultMessagesClient): ConverseFn {
  return async (input, signal) => {
    const { params, schema, toolName } = toAnthropicRequest(input);
    const client = await getClient();
    try {
      signal?.throwIfAborted();
      if (schema) {
        const format = jsonSchemaOutputFormat(schema as { type: "object" });
        const res = await client.parse({ ...params, output_config: { ...params.output_config, format } }, signal);
        return toConverseOutput(res, toolName, res.parsed_output);
      }
      return toConverseOutput(await client.create(params, signal));
    } catch (err) {
      // Our own time limit: the signal says why, and the SDK's error for it has no type.
      throw signal?.aborted ? signal.reason : namedError(err);
    }
  };
}
