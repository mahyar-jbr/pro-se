// Tests for the self-tests' gates and the turns check, with a fake Nova.
import { describe, expect, it } from "vitest";
import type { ConverseFn } from "../../ai/src/index.ts";
import { isSelfTest, runSelfTest, sampleFacts } from "../src/selftest.ts";

describe("isSelfTest", () => {
  it("takes a direct invoke and refuses anything from the Function URL", () => {
    expect(isSelfTest({ selfTest: "turns", count: 3 })).toBe(true);
    expect(isSelfTest({ selfTest: "turns", requestContext: { http: { method: "POST" } } })).toBe(false);
    expect(isSelfTest({ selfTest: "play", answers: ["No."] })).toBe(true);
    expect(isSelfTest({ selfTest: "drop-tables" })).toBe(false);
    expect(isSelfTest({ rawPath: "/health" })).toBe(false);
    expect(isSelfTest(null)).toBe(false);
  });
});

// A fake Bedrock that answers each kind of call the way Nova would.
const converse: ConverseFn = async (input) => {
  const system = input.system?.[0]?.text ?? "";
  const answer = system.includes("is someone at their home")
    ? { means: "", who: "none" }
    : system.includes("is there a person they need to be afraid of")
    ? { means: "", fear: "none" }
    : system.includes("crisis lines")
    ? { means: "", heard: "none" }
    : system.includes("You check one thing")
    ? { answered: "yes", missing: "none" }
    : system.includes("has already answered, so they don't have to say the same thing twice.")
      ? { questions: [] }
      : system.includes("Pick the one or two positions")
        ? { ids: [] }
        : system.includes("You screen one message")
          ? { flag: "none", said: "no" }
          : system.includes("pick the answer that fits")
            ? { asks: "", answer: 0 }
            : system.includes("You check one line")
              ? { why: "", allow: true }
              : { facts: [2], text: "On November 10, 2026, we replied that a technician was booked for next week.", whole: true };
  return {
    output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "answer", input: answer } }] } },
    usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110 },
    stopReason: "tool_use",
    metrics: { latencyMs: 5 },
    $metadata: {},
  } as unknown as Awaited<ReturnType<ConverseFn>>;
};

describe("runSelfTest", () => {
  it("runs only on the dev stack", async () => {
    expect(await runSelfTest({ selfTest: "turns" }, { appName: "shadowbox" })).toEqual({ ok: false, error: "Self-tests run only on the dev stack." });
  });

  it("reads files only from the app's own amplify.app address", async () => {
    const res = await runSelfTest({ selfTest: "reader", siteUrl: "https://example.com" }, { appName: "shadowbox-dev" });
    expect(res.ok).toBe(false);
  });

  it("plays turns of the sample case and counts Nova's calls", async () => {
    const res = await runSelfTest({ selfTest: "turns", count: 3 }, { appName: "shadowbox-dev", converse });
    expect(res).toMatchObject({ ok: true, test: "turns", turns: 3, fallbacks: 0, errors: [] });
  });

  it("plays made-up answers from one part of the hearing, for either case type, and gives back the lines", async () => {
    const said = "Why did the technician not come?";
    const t6 = await runSelfTest({ selfTest: "play", phase: "respondent_case", answers: [said], runs: 2, score: true }, { appName: "shadowbox-dev", converse });
    expect(t6).toMatchObject({ ok: true, test: "play", fallbacks: 0 });
    const { played } = t6 as { played: { lines: { speaker: string; text: string }[]; guards: string[]; done: boolean; score?: { checks: object } }[] };
    expect(played).toHaveLength(2);
    const at = played[0].lines.findIndex((l) => l.speaker === "user");
    expect(played[0].lines[at].text).toBe(said);
    expect(played[0].lines[at + 1]).toEqual({ speaker: "other_side", text: "On November 10, 2026, we replied that a technician was booked for next week." });
    expect(played[0]).toMatchObject({ guards: [], done: false, score: { checks: { time: 25 } } });

    // By question: one answer has its own words, the rest get "*", and the round runs to its end.
    const say = { "t6.applicant.started": "It started on November 3.", "*": "Exhibit 1, from November 3." };
    const whole = (await runSelfTest({ selfTest: "play", say }, { appName: "shadowbox-dev", converse })) as typeof t6 & { played: { lines: { text: string; questionId?: string }[]; ms: number[]; done: boolean }[] };
    const { lines, ms, done } = whole.played[0];
    expect(lines[lines.findIndex((l) => l.questionId === "t6.applicant.started") + 1].text).toBe("It started on November 3.");
    expect([done, ms.length]).toEqual([true, 15]);
    // By a line's own words, which come before its ID: the answer can depend on the exhibit it names.
    const who = { "Who made Exhibit 3, and when?": "I took it on November 12.", "t6.questions.exhibit_who": "I'm not sure." };
    const named = (await runSelfTest({ selfTest: "play", phase: "questions", say: { ...say, ...who } }, { appName: "shadowbox-dev", converse })) as typeof whole;
    const at3 = named.played[0].lines.findIndex((l) => l.text === "Who made Exhibit 3, and when?");
    expect(named.played[0].lines[at3 + 1].text).toBe("I took it on November 12.");

    const claim = await runSelfTest({ selfTest: "play", caseType: "SMALL_CLAIMS", answers: ["I'm Sam Rivera."] }, { appName: "shadowbox-dev", converse });
    expect(JSON.stringify(claim)).toContain("Who is here for the plaintiff?");
    expect(await runSelfTest({ selfTest: "play", answers: [said] }, { appName: "shadowbox", converse })).toEqual({ ok: false, error: "Self-tests run only on the dev stack." });
  });
});

describe("sampleFacts", () => {
  it("gives the hearing logic the sample case, with exhibit numbers and titles only", () => {
    const facts = sampleFacts();
    expect(facts.caseType).toBe("LTB_T6");
    expect(facts.exhibits).toHaveLength(6);
    expect(Object.keys(facts.exhibits[0]).sort()).toEqual(["date", "number", "title"]);
  });
});
