// The Lambda's entry point: what it does while a copy of it starts.
import { expect, it, vi } from "vitest";
import { readRules } from "../../ai/src/guard.ts";

vi.mock("../../ai/src/guard.ts", async (original) => ({ ...(await original<typeof import("../../ai/src/guard.ts")>()), readRules: vi.fn() }));

it("reads the rules before the first request, so nobody's first answer waits for them", async () => {
  const { handler } = await import("../src/lambda.ts");
  expect(readRules).toHaveBeenCalledOnce();
  expect(handler).toBeTypeOf("function");
}, 30_000); // it loads the whole server, which a busy machine does slowly
