// Tests for callModelJson: success, retry, fallback, logging without text, and the request it builds.
import type { ConverseCommandInput, ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { NOVA_MODEL_ID } from "../src/config.ts";
import type { AiCallLog } from "../src/log.ts";
import { buildConverseInput, callModelJson, extractJson, MODEL_PAUSE_MS, resetModelPause, type JsonCallOptions } from "../src/model.ts";

// The model pause is shared by every call in the module, so each test starts without one.
beforeEach(() => resetModelPause());

const Reply = z.object({ text: z.string().min(1), responseId: z.string() });
type Reply = z.infer<typeof Reply>;

const SECRET_PROMPT = "PRIVATE-SYSTEM-PROMPT-TEXT";
const SECRET_USER = "PRIVATE-USER-WORDS";

function toolReply(input: unknown, tokens = { inputTokens: 100, outputTokens: 20 }): ConverseCommandOutput {
  return {
    output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t1", name: "answer", input: input as never } }] } },
    usage: { ...tokens, totalTokens: tokens.inputTokens + tokens.outputTokens },
    stopReason: "tool_use",
    metrics: { latencyMs: 1 },
    $metadata: {},
  } as ConverseCommandOutput;
}

function textReply(text: string): ConverseCommandOutput {
  return {
    output: { message: { role: "assistant", content: [{ text }] } },
    usage: { inputTokens: 50, outputTokens: 10, totalTokens: 60 },
    stopReason: "end_turn",
    metrics: { latencyMs: 1 },
    $metadata: {},
  } as ConverseCommandOutput;
}

function setup(replies: (ConverseCommandOutput | Error)[], overrides: Partial<JsonCallOptions<Reply>> = {}) {
  const calls: ConverseCommandInput[] = [];
  const logs: AiCallLog[] = [];
  const queue = [...replies];
  const options: JsonCallOptions<Reply> = {
    job: "other_side",
    system: SECRET_PROMPT,
    messages: [{ role: "user", content: [{ text: SECRET_USER }] }],
    schema: Reply,
    mode: "tool",
    temperature: 0.5,
    maxTokens: 200,
    fallback: { text: "Let's continue.", responseId: "fallback" },
    converse: async (input) => {
      calls.push(input);
      const next = queue.shift();
      if (next instanceof Error) throw next;
      if (!next) throw new Error("no reply queued");
      return next;
    },
    log: (entry) => logs.push(entry),
    now: (() => {
      let t = 1000;
      return () => (t += 250);
    })(),
    ...overrides,
  };
  return { options, calls, logs };
}

describe("callModelJson", () => {
  it("says which job each call is for, so the daily cap can stop the crisis check last (SB-161)", async () => {
    const jobs: unknown[] = [];
    for (const job of ["crisis", "scorer"] as const) {
      const { options } = setup([], { job, converse: async (_input, _signal, about) => { jobs.push(about); return toolReply({ text: "", responseId: "x" }); } });
      await callModelJson(options);
    }
    expect(jobs).toEqual([{ job: "crisis" }, { job: "crisis" }, { job: "scorer" }, { job: "scorer" }]);
  });

  it("doesn't pause the model when the daily cap says no, so it's back as soon as the cap is", async () => {
    const capped = Object.assign(new Error("fixture"), { name: "daily_cap" });
    const { options, logs } = setup([capped, capped, toolReply({ text: "We sent someone.", responseId: "t6.other.booked_quickly" })]);
    expect(await callModelJson(options)).toMatchObject({ ok: false, value: options.fallback });
    expect(logs[0]).toMatchObject({ outcome: "fallback", errorName: "daily_cap", inputTokens: 0 });
    expect(await callModelJson(options)).toMatchObject({ ok: true });
  });

  it("returns a valid answer on the first try and logs tokens and latency", async () => {
    const { options, calls, logs } = setup([toolReply({ text: "We sent someone.", responseId: "t6.other.booked_quickly" })]);
    const res = await callModelJson(options);
    expect(res).toEqual({ value: { text: "We sent someone.", responseId: "t6.other.booked_quickly" }, ok: true, attempts: 1 });
    expect(calls).toHaveLength(1);
    expect(logs).toEqual([
      { job: "other_side", model: NOVA_MODEL_ID, inputTokens: 100, outputTokens: 20, latencyMs: 250, attempts: 1, outcome: "ok" },
    ]);
  });

  it("retries once with a note when the first answer doesn't match the schema", async () => {
    const { options, calls, logs } = setup([toolReply({ text: "" }), toolReply({ text: "Fixed on Dec 14.", responseId: "x" })]);
    const res = await callModelJson(options);
    expect(res.ok).toBe(true);
    expect(res.attempts).toBe(2);
    const lastUser = calls[1].messages!.at(-1)!;
    expect(lastUser.role).toBe("user");
    expect(lastUser.content!.at(-1)!.text).toMatch(/required format/);
    expect(calls[0].messages!.at(-1)!.content).toHaveLength(1); // the first call wasn't changed
    expect(logs[0]).toMatchObject({ attempts: 2, outcome: "ok", inputTokens: 200, outputTokens: 40 });
  });

  it("returns the fallback after two bad answers", async () => {
    const { options, logs } = setup([toolReply({ nope: 1 }), toolReply("not an object")]);
    const res = await callModelJson(options);
    expect(res).toEqual({ value: options.fallback, ok: false, attempts: 2 });
    expect(logs[0]).toMatchObject({ outcome: "fallback", attempts: 2 });
  });

  it("returns the fallback when Bedrock throws, and logs only the error's name", async () => {
    const err = Object.assign(new Error(`throttled while reading ${SECRET_USER}`), { name: "ThrottlingException" });
    const { options, logs } = setup([err, err]);
    const res = await callModelJson(options);
    expect(res.ok).toBe(false);
    expect(logs[0]).toMatchObject({ outcome: "fallback", errorName: "ThrottlingException" });
  });

  it("never logs the prompt, the user's words or the reply", async () => {
    const { options, logs } = setup([toolReply({ text: "SECRET-REPLY", responseId: "x" })]);
    await callModelJson(options);
    const err = Object.assign(new Error(SECRET_USER), { name: "ValidationException" });
    const second = setup([err, err]);
    await callModelJson(second.options);
    const logged = JSON.stringify([...logs, ...second.logs]);
    for (const secret of [SECRET_PROMPT, SECRET_USER, "SECRET-REPLY"]) expect(logged).not.toContain(secret);
  });

  it("reads JSON from the reply text in text mode, fences and all", async () => {
    const { options } = setup([textReply('Here it is:\n```json\n{"text": "A text message.", "responseId": "r"}\n```')], {
      mode: "text",
    });
    const res = await callModelJson(options);
    expect(res).toMatchObject({ ok: true, value: { text: "A text message.", responseId: "r" } });
  });
});

describe("a list that ran out of room (SB-151)", () => {
  const List = z.object({ items: z.array(z.object({ n: z.number() })) });
  type List = z.infer<typeof List>;
  const ask = async (replies: [text: string, stopReason: string][], cutOff?: JsonCallOptions<List>["cutOff"]) => {
    let calls = 0;
    const { value, ok } = await callModelJson<List>({
      ...(setup([]).options as unknown as JsonCallOptions<List>),
      mode: "text",
      schema: List,
      fallback: { items: [] },
      cutOff,
      converse: async () => {
        const [text, stopReason] = replies[calls++];
        return { ...textReply(text), stopReason } as ConverseCommandOutput;
      },
    });
    return { items: value.items.length, ok, calls };
  };
  const three = { close: "]}", enough: (v: List) => v.items.length >= 3 };
  const cut = '{"items": [{"n": 1}, {"n": 2}, {"n": 3}, {"n": ';
  const whole = '{"items": [{"n": 1}]}';

  it("is an answer up to its last whole item, when that's enough", async () => {
    expect(await ask([[cut, "max_tokens"]], three)).toEqual({ items: 3, ok: true, calls: 1 });
  });

  it("is a bad answer when it isn't enough, when the model stopped by itself, and when the caller doesn't take part of a list", async () => {
    expect(await ask([[cut, "max_tokens"], [whole, "end_turn"]], { ...three, enough: (v) => v.items.length > 3 })).toEqual({ items: 1, ok: true, calls: 2 });
    expect(await ask([[cut, "end_turn"], [whole, "end_turn"]], three)).toEqual({ items: 1, ok: true, calls: 2 });
    expect(await ask([[cut, "max_tokens"], [whole, "end_turn"]])).toEqual({ items: 1, ok: true, calls: 2 });
  });

  it("doesn't change a whole answer, however short", async () => {
    expect(await ask([[whole, "end_turn"]], three)).toEqual({ items: 1, ok: true, calls: 1 });
  });
});

describe("buildConverseInput", () => {
  it("uses the US profile, the temperature and a forced tool whose schema Bedrock accepts", () => {
    const { options } = setup([]);
    const input = buildConverseInput(options, false);
    expect(input.modelId).toBe("us.amazon.nova-2-lite-v1:0");
    expect(input.inferenceConfig).toEqual({ temperature: 0.5, maxTokens: 200 });
    expect(input.toolConfig?.toolChoice).toEqual({ tool: { name: "answer" } });
    const json = input.toolConfig?.tools?.[0].toolSpec?.inputSchema?.json as Record<string, unknown>;
    expect(json).not.toHaveProperty("$schema");
    expect(json).toMatchObject({ type: "object", required: ["text", "responseId"] });
  });

  it("sends no tool config in text mode", () => {
    const { options } = setup([], { mode: "text" });
    expect(buildConverseInput(options, false).toolConfig).toBeUndefined();
  });
});

describe("extractJson", () => {
  it("returns undefined when there is nothing to read", () => {
    expect(extractJson(textReply("no json here"), "text")).toBeUndefined();
    expect(extractJson(textReply("{broken"), "text")).toBeUndefined();
    expect(extractJson(textReply("plain"), "tool")).toBeUndefined();
  });
});

describe("novaRegion", () => {
  it("uses a US Region from the setting, and us-east-1 for anything else", async () => {
    const { novaRegion } = await import("../src/config.ts");
    expect(novaRegion("us-west-2")).toBe("us-west-2");
    expect(novaRegion("us-east-2")).toBe("us-east-2");
    expect(novaRegion(undefined)).toBe("us-east-1");
    expect(novaRegion("eu-west-1")).toBe("us-east-1");
    expect(novaRegion("")).toBe("us-east-1");
  });
});

describe("the model pause", () => {
  const throttle = () => Object.assign(new Error("Too many tokens per day"), { name: "ThrottlingException" });

  it("stops retrying on a throttle, then answers from the fallback at once until the pause ends", async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));
    let t = 1_000;
    const now = () => t;
    const first = setup([throttle()], { now });
    const res = await callModelJson(first.options);
    expect(res).toMatchObject({ ok: false, attempts: 1 });
    expect(first.calls).toHaveLength(1);
    expect(first.logs[0]).toMatchObject({ outcome: "fallback", attempts: 1, errorName: "ThrottlingException" });
    expect(lines.map((l) => JSON.parse(l))).toEqual([{ type: "model_paused", job: "other_side", model: NOVA_MODEL_ID, errorName: "ThrottlingException", pausedForMs: MODEL_PAUSE_MS }]);

    t += 60_000;
    const during = setup([toolReply({ text: "x", responseId: "y" })], { now });
    expect(await callModelJson(during.options)).toEqual({ value: during.options.fallback, ok: false, attempts: 0 });
    expect(during.calls).toHaveLength(0);
    expect(during.logs[0]).toMatchObject({ outcome: "fallback", attempts: 0, errorName: "ModelPaused", latencyMs: 0 });

    t += MODEL_PAUSE_MS;
    const after = setup([toolReply({ text: "Back again.", responseId: "z" })], { now });
    expect(await callModelJson(after.options)).toMatchObject({ ok: true, attempts: 1 });
    expect(after.calls).toHaveLength(1);
    spy.mockRestore();
  });

  it("pauses on 'Operation not allowed' and on access errors, but not on other validation errors", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const notAllowed = Object.assign(new Error("Operation not allowed"), { name: "ValidationException" });
    const a = setup([notAllowed]);
    expect(await callModelJson(a.options)).toMatchObject({ attempts: 1 });
    expect((await callModelJson(setup([]).options)).attempts).toBe(0);

    resetModelPause();
    const denied = Object.assign(new Error("no access"), { name: "AccessDeniedException" });
    expect(await callModelJson(setup([denied]).options)).toMatchObject({ attempts: 1 });
    expect((await callModelJson(setup([]).options)).attempts).toBe(0);

    resetModelPause();
    const badInput = Object.assign(new Error("The model returned an error"), { name: "ValidationException" });
    const c = setup([badInput, badInput]);
    expect(await callModelJson(c.options)).toMatchObject({ ok: false, attempts: 2 });
    expect(c.calls).toHaveLength(2);
    const next = setup([toolReply({ text: "Still here.", responseId: "w" })]);
    expect(await callModelJson(next.options)).toMatchObject({ ok: true });
    spy.mockRestore();
  });
});

