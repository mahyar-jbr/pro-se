// Tests for the question the nightly check asks (SB-157): a yes only when the model really answered,
// and the reason's name when it didn't. No model calls.
import type { ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { checkModel } from "../src/check.ts";
import { ANTHROPIC_JOB_MODELS } from "../src/config.ts";
import type { AiCallLog } from "../src/log.ts";
import { callModelJson, resetModelPause, ServiceStopError, type ConverseFn } from "../src/model.ts";

beforeEach(() => {
  resetModelPause();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

const says = (input: Record<string, unknown>) =>
  ({ $metadata: {}, output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "answer", input } }] } } }) as unknown as ConverseCommandOutput;
/** An ordinary answer to every question the crisis check asks. */
const answering: ConverseFn = async () => says({ means: "their rent", heard: "none", who: "none", fear: "none" });
const stopped = (name: string): ConverseFn => async () => {
  throw new ServiceStopError(name, "400");
};

describe("checkModel", () => {
  it("says yes when the model answers, and logs its calls like any other", async () => {
    const log = vi.fn<(e: AiCallLog) => void>();
    expect(await checkModel({ converse: answering, log })).toEqual({ answers: true });
    expect(log).toHaveBeenCalled();
    for (const [call] of log.mock.calls) expect(call).toMatchObject({ job: "crisis", outcome: "ok" });
  });

  it("gives the reason's name when the model can't answer", async () => {
    for (const name of ["own_spend_limit", "authentication_error", "overloaded_error", "not_found_error"]) {
      expect(await checkModel({ converse: stopped(name), log: () => {} })).toEqual({ answers: false, error: name });
    }
  });

  it("isn't satisfied by an answer in the wrong shape", async () => {
    expect(await checkModel({ converse: async () => says({ hello: "there" }), log: () => {} })).toEqual({ answers: false, error: "wrong_shape" });
  });

  it("isn't satisfied when one of its three questions gets no answer", async () => {
    for (const quiet of ["at their home", "the crisis lines, 9-8-8 and 9-1-1? Pick", "a person they need to be afraid of"]) {
      const half: ConverseFn = (input, signal) =>
        (JSON.stringify(input.system).includes(quiet) ? stopped("overloaded_error") : answering)(input, signal);
      expect(await checkModel({ converse: half, log: () => {} }), quiet).toEqual({ answers: false, error: "overloaded_error" });
    }
  });

  it("asks even while other calls are paused, so it never reports an old pause", async () => {
    const other = { job: "guard", system: "s", messages: [], schema: z.object({}), mode: "tool", temperature: 0, maxTokens: 5, fallback: {}, log: () => {} } as const;
    await callModelJson({ ...other, messages: [{ role: "user", content: [{ text: "Hi" }] }], converse: stopped("rate_limit_error") });
    expect(await callModelJson({ ...other, messages: [{ role: "user", content: [{ text: "Hi" }] }], converse: answering })).toMatchObject({ attempts: 0 });
    expect(await checkModel({ converse: answering, log: () => {} })).toEqual({ answers: true });
  });

  it("speaks for every job, because they all use one model", () => {
    // If a job gets a model of its own, checkModel has to ask that model too.
    expect(ANTHROPIC_JOB_MODELS).toEqual({});
  });
});
