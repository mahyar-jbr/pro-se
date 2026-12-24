// Does the model answer? (SB-157) With the model off, the app still finishes a round: its own lines and
// rules take over. That's good for the person practising, but it hides the reason from us, and nobody
// would know at all on a day without visitors. So the nightly Lambda asks here, through the API's
// POST /ai-check. It runs the crisis check, the job that matters most, on one made-up answer, just as a
// turn does.
import { inDistress } from "./distress.ts";
import { consoleLogger, type AiCallLog } from "./log.ts";
import type { ModelDeps } from "./replies.ts";
import { rolesFor } from "./roles.ts";

/** Whether the model answered and, if it didn't, the reason's name as the log has it. Never any text. */
export type ModelCheck = { answers: true } | { answers: false; error: string };

export async function checkModel({ converse, log = consoleLogger }: ModelDeps): Promise<ModelCheck> {
  const calls: AiCallLog[] = [];
  await inDistress("My rent is $1,500 a month.", "How much is your rent?", rolesFor("LTB_T6"), {
    converse,
    log: (call) => {
      calls.push(call);
      log(call);
    },
  });
  const failed = calls.find((call) => call.outcome !== "ok");
  if (calls.length > 0 && !failed) return { answers: true };
  // No error's name: the model said something, twice, but not in the shape we asked for.
  return { answers: false, error: failed?.errorName ?? "wrong_shape" };
}
