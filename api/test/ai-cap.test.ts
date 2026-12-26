// The AI's daily cost cap (SB-161): a count per UTC day in the bucket, kept beside the turns, that stops the crisis check last.
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { describe, expect, it, vi } from "vitest";
import { inDistress } from "../../ai/src/distress.ts";
import { priceOf, type AiJob, type ConverseFn } from "../../ai/src/index.ts";
import { rolesFor } from "../../ai/src/roles.ts";
import { AI_DAILY_CAP, aiDailyCap, createAiCap, MAX_NETWORKS, type AiCapDeps, type AiCapLog } from "../src/ai-cap.ts";

const DAY = Date.parse("2026-12-28T15:00:00Z");
const DATE = "2026-12-28", KEY = `usage/ai/${DATE}.json`;
const HOME = "192.0.2.10", OFFICE = "198.51.100.7";

type Count = { date: string; cost: number; networks: Record<string, number>; dollars?: number; stoppedAt?: string };
/** A day's file with this much used, in dollars. */
const used = (dollars: number, more: Partial<Count> = {}): Count => ({ date: DATE, cost: Math.round(dollars * 1e6), networks: {}, ...more });
const s3Error = (name: string, status: number, message = "fixture") => Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status } });
const settled = () => new Promise((done) => setTimeout(done, 0));

/** A bucket with S3's conditional writes: If-None-Match "*" creates, If-Match needs the current ETag. */
function bucket(today?: Count | string) {
  const store = new Map<string, { body: string; etag: string }>();
  const puts: PutObjectCommand["input"][] = [], gets: string[] = [];
  const opts: { fails?: Error; hangs?: boolean; beforePut?: () => void } = {};
  let version = 0;
  const write = (day: unknown, key = KEY) => store.set(key, { body: typeof day === "string" ? day : JSON.stringify(day), etag: `"v${++version}"` });
  if (today) write(today);
  const client = {
    async send(command: GetObjectCommand | PutObjectCommand): Promise<unknown> {
      if (opts.hangs) return new Promise<never>(() => {});
      if (opts.fails) throw opts.fails;
      if (command instanceof GetObjectCommand) {
        gets.push(command.input.Key!);
        const found = store.get(command.input.Key!);
        if (!found) throw s3Error("NoSuchKey", 404);
        return { ETag: found.etag, Body: { transformToString: async () => found.body } };
      }
      opts.beforePut?.();
      const { Key, Body, IfMatch, IfNoneMatch } = command.input, current = store.get(Key!);
      if ((IfNoneMatch === "*" && current) || (IfMatch !== undefined && current?.etag !== IfMatch)) throw s3Error("PreconditionFailed", 412);
      puts.push(command.input);
      write(String(Body), Key!);
      return {};
    },
  };
  return { client, store, puts, gets, write, opts, day: (key = KEY) => JSON.parse(store.get(key)?.body ?? "null") as Count };
}

/** An answer with these tokens. 1,000 in and 100 out on Claude Haiku 5.5 cost 165 millionths of a dollar. */
const answered = (inputTokens = 1_000, outputTokens = 100) => ({ usage: { inputTokens, outputTokens, totalTokens: 0 } }) as never;

/** A call that ends in this error, after the count beside it. */
const failing = (err: Error): ConverseFn => () => settled().then(() => Promise.reject(err));

/** One server, with its own memory of the count. It has asked the model before, unless it's new. */
function server(fake: ReturnType<typeof bucket>, { isNew = false, ...more }: Partial<AiCapDeps> & { isNew?: boolean } = {}) {
  const logs: AiCapLog[] = [], clock = { now: DAY };
  const cap = createAiCap({
    bucket: "fixture-bucket", cap: AI_DAILY_CAP.production, secret: "fictional-secret", client: fake.client,
    log: (entry) => logs.push(entry), now: () => clock.now, pause: async () => {}, headStart: async () => {}, ...more,
  });
  if (!isNew) void cap.meter(async () => answered(0, 0))({ modelId: undefined });
  // A model takes a second and the bucket takes a moment, so the count beside a call ends first
  const model = vi.fn<ConverseFn>(() => settled().then(() => answered()));
  const converse = cap.meter(model);
  const call = (job: AiJob = "followup", modelId = "claude-haiku-5-5", signal?: AbortSignal) =>
    converse({ modelId, messages: [{ role: "user", content: [{ text: "x".repeat(300) }] }], inferenceConfig: { maxTokens: 80 } }, signal, { job });
  /** One request with one call, and the count beside it. Says what came of it: "ok", or the error's name. */
  const ask = async (job: AiJob = "followup", from: unknown = HOME) => {
    const outcome = await cap.during(from, () => call(job)).then(() => "ok", (err: Error) => err.name);
    await settled();
    return outcome;
  };
  return { cap, converse, model, call, ask, logs, clock };
}

describe("the AI's daily cost cap", () => {
  it("is $1.60 on the live app with a quarter for one network, and 40 cents anywhere else", () => {
    expect(aiDailyCap("shadowbox")).toEqual({ dollars: 1.6, networkPart: 0.25 });
    for (const app of ["shadowbox-dev", "", undefined]) expect(aiDailyCap(app)).toEqual({ dollars: 0.4, networkPart: 1 });
  });

  it("adds what a request's calls cost to the day's count, with the server's next request", async () => {
    const fake = bucket(), { cap, call, ask } = server(fake);
    await cap.during(HOME, () => Promise.all([call(), call("crisis")]));
    await settled();
    expect(fake.puts).toHaveLength(0);
    await ask();
    expect(fake.day().cost).toBe(330);
    expect(fake.puts[0]).toMatchObject({ Bucket: "fixture-bucket", Key: KEY, IfNoneMatch: "*", ContentType: "application/json" });
    await ask();
    expect(fake.day().cost).toBe(495);
    expect(fake.puts[1]).toMatchObject({ IfMatch: '"v1"' });
  });

  it("reads and writes the count once for a request, however many calls it makes", async () => {
    const fake = bucket(), { cap, call } = server(fake);
    for (const done of [1, 2, 3]) {
      await cap.during(HOME, async () => {
        await Promise.all([call(), call("crisis")]);
        await call();
      });
      await settled();
      expect([fake.gets.length, fake.puts.length]).toEqual([done, done - 1]);
    }
  });

  it("starts counting with a new server's second request, and leaves nothing out", async () => {
    const fake = bucket(used(0.1)), { cap, call, ask } = server(fake, { isNew: true });
    await cap.during(HOME, async () => {
      await Promise.all([call(), call("crisis")]);
      await call();
    });
    await settled();
    expect([fake.gets.length, fake.puts.length]).toEqual([0, 0]);
    await ask();
    expect([fake.gets.length, fake.puts.length]).toEqual([1, 1]);
    expect(fake.day().cost).toBe(100_000 + 3 * 165);
  });

  it("lets a call leave before it counts, and counts at once when the cap stops the call", async () => {
    vi.useFakeTimers();
    try {
      const fake = bucket(used(1.6)), { cap, call, model } = server(fake, { headStart: undefined });
      const turn = () => cap.during(HOME, () => call()).then(() => "ok", (err: Error) => err.name);
      const first = turn();
      await vi.advanceTimersByTimeAsync(99);
      expect([model.mock.calls.length, fake.gets.length]).toEqual([1, 0]);
      await vi.advanceTimersByTimeAsync(1);
      expect(fake.gets).toHaveLength(1);
      expect(await first).toBe("ok");
      const second = turn();
      await vi.advanceTimersByTimeAsync(0);
      expect(fake.gets).toHaveLength(2);
      expect([await second, model.mock.calls.length]).toEqual(["daily_cap", 1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("knows each model's price, and counts one without a price as the dearest", async () => {
    for (const [modelId, cost] of [["claude-haiku-5-5", 165], ["us.amazon.nova-2-lite-v1:0", 605], ["someone-elses-model", 605]] as const) {
      const fake = bucket(), { cap, call, ask } = server(fake);
      await cap.during(HOME, () => call("followup", modelId));
      await ask();
      expect(fake.day().cost, modelId).toBe(cost);
    }
  });

  it("keeps no address: a network has another name every day, and none without the secret", async () => {
    const names = async (now: number, secret: string | undefined, from: unknown = HOME) => {
      const fake = bucket(), { ask, clock } = server(fake, { secret });
      clock.now = now;
      await ask("followup", from);
      await ask("followup", from);
      const [key] = fake.store.keys(), body = fake.store.get(key)!.body;
      expect(body).not.toContain(HOME);
      expect(fake.day(key).cost).toBe(165);
      return Object.keys(fake.day(key).networks);
    };
    const [today] = await names(DAY, "fictional-secret");
    expect(today).toMatch(/^[\w-]{16}$/);
    expect(await names(DAY, "fictional-secret")).toEqual([today]);
    expect(await names(DAY + 86_400_000, "fictional-secret")).not.toEqual([today]);
    expect(await names(DAY, "another-secret")).not.toEqual([today]);
    expect(await names(DAY, "fictional-secret", OFFICE)).not.toEqual([today]);
    // One home, by any of its IPv6 addresses
    expect(await names(DAY, "fictional-secret", "2001:db8:1:ab01::1")).toEqual(await names(DAY, "fictional-secret", "2001:db8:1:abff::9"));
    for (const [secret, from] of [[undefined, HOME], ["fictional-secret", null], ["fictional-secret", "not an address"]] as const) expect(await names(DAY, secret, from)).toEqual([]);
  });

  it("never makes a turn wait for the count", async () => {
    const fake = bucket(used(0.2)), { cap, call } = server(fake);
    fake.opts.hangs = true;
    await cap.during(HOME, async () => {
      await call();
      await call("crisis");
    });
    await cap.during(HOME, () => call());
  });

  it("stops every other job at three quarters, and the crisis check at the whole cap", async () => {
    for (const [dollars, followup, crisis] of [[1.19, "ok", "ok"], [1.2, "daily_cap", "ok"], [1.59, "daily_cap", "ok"], [1.6, "daily_cap", "daily_cap"]] as const) {
      const { ask, model } = server(bucket(used(dollars)));
      // The first request doesn't know the count yet
      await ask("crisis", OFFICE);
      model.mockClear();
      for (const job of ["followup", "reader", "scorer", "other_side", "guard"] as const) expect(await ask(job), `${job} at $${dollars}`).toBe(followup);
      expect(model).toHaveBeenCalledTimes(followup === "ok" ? 5 : 0);
      expect(await ask("crisis"), `crisis at $${dollars}`).toBe(crisis);
    }
  });

  it("gives one network a quarter of the live app's day, and leaves the rest to others", async () => {
    const fake = bucket(), { ask } = server(fake);
    await ask();
    await ask();
    const [home] = Object.keys(fake.day().networks);
    for (const [dollars, followup, crisis] of [[0.29, "ok", "ok"], [0.3, "daily_cap", "ok"], [0.4, "daily_cap", "daily_cap"]] as const) {
      fake.write(used(0.5, { networks: { [home]: dollars * 1e6 } }));
      await ask("crisis", OFFICE);
      expect(await ask("followup"), `$${dollars}`).toBe(followup);
      expect(await ask("crisis"), `$${dollars}`).toBe(crisis);
      expect(await ask("followup", OFFICE)).toBe("ok");
    }
  });

  it("counts a server's own calls at once, before and after they're in the file", async () => {
    const fake = bucket(), { cap, call, ask, model } = server(fake);
    await ask();
    await ask();
    const [home] = Object.keys(fake.day().networks);
    const outcome = () => call().then(() => "ok", (err: Error) => err.name);
    // A call of 9.9 cents takes the day past $1.20, or the network past 30 cents
    for (const [day, network] of [[1.15, 0], [0.5, 0.25]] as const) {
      fake.write(used(day, { networks: { [home]: network * 1e6 } }));
      await ask("crisis", OFFICE);
      model.mockImplementationOnce(() => settled().then(() => answered(900_000, 0)));
      expect(await cap.during(HOME, async () => [await outcome(), await outcome()])).toEqual(["ok", "daily_cap"]);
      await settled();
      const next = await cap.during(HOME, async () => {
        const first = await outcome();
        await settled();
        return [first, await outcome()];
      });
      expect(next).toEqual(["daily_cap", "daily_cap"]);
      expect(fake.day().networks[home]).toBeGreaterThanOrEqual(network * 1e6 + 99_000);
    }
  });

  it("lets one network use all of dev's day", async () => {
    const fake = bucket(), { ask } = server(fake, { cap: AI_DAILY_CAP.dev });
    await ask();
    await ask();
    const [home] = Object.keys(fake.day().networks);
    fake.write(used(0.29, { networks: { [home]: 290_000 } }));
    await ask();
    expect(await ask()).toBe("ok");
  });

  it("learns within one request what other servers counted, and loses nothing when two write at once", async () => {
    const fake = bucket(), one = server(fake), two = server(fake);
    await Promise.all([one.ask(), two.ask()]);
    await Promise.all([one.ask(), two.ask()]);
    expect(fake.day().cost).toBe(330);
    // Another server writes between this one's read and its write
    let first = true;
    fake.opts.beforePut = () => {
      if (first) fake.write(used(1.3));
      first = false;
    };
    await one.ask();
    expect(fake.day().cost).toBe(1_300_165);
    expect(await one.ask()).toBe("daily_cap");
    expect([...one.logs, ...two.logs].filter((l) => l.reason === "error")).toEqual([]);
  });

  it("leaves the count to the next request when others keep writing first", async () => {
    const fake = bucket(used(0.1)), { ask, logs } = server(fake, { attempts: 3 });
    await ask();
    fake.opts.beforePut = () => fake.write(used(0.1));
    await ask();
    expect(logs).toEqual([{ type: "ai_cap", date: DATE, reason: "error", dollars: 0.1002, errorName: "TooManyWriters" }]);
    fake.opts.beforePut = undefined;
    await ask();
    expect(fake.day().cost).toBe(100_330);
  });

  it("starts from zero at midnight UTC", async () => {
    const fake = bucket(used(1.6)), { ask, clock } = server(fake);
    await ask();
    expect(await ask("crisis")).toBe("daily_cap");
    clock.now = Date.parse("2026-12-28T23:59:59.999Z");
    expect(await ask("crisis")).toBe("daily_cap");
    clock.now = Date.parse("2026-12-29T00:00:00Z");
    expect(await ask()).toBe("ok");
    await ask();
    expect(fake.day("usage/ai/2026-12-29.json")).toMatchObject({ date: "2026-12-29" });
  });

  it("takes a cap we raised for the day, within one request, and keeps it", async () => {
    const fake = bucket(used(1.6)), { ask } = server(fake);
    await ask();
    expect(await ask()).toBe("daily_cap");
    fake.write(used(1.6, { dollars: 4 }));
    await ask();
    expect(await ask()).toBe("ok");
    await ask();
    expect(fake.day()).toMatchObject({ dollars: 4 });
    // Anything that isn't an amount leaves the usual cap
    for (const dollars of [0, -3, "9", null]) {
      fake.write(used(1.6, { dollars: dollars as number }));
      await ask();
      expect(await ask(), String(dollars)).toBe("daily_cap");
    }
  });

  it("says when the cap was reached, for the nightly check", async () => {
    const fake = bucket(used(1.1999)), { cap, ask, clock } = server(fake);
    expect(await cap.reached()).toEqual([]);
    await ask();
    clock.now += 60_000;
    await ask();
    await ask();
    expect(await cap.reached()).toEqual([{ stoppedAt: "2026-12-28T15:01:00.000Z", full: false }]);
    // The time stays, however far the day goes, and the next night still sees it
    clock.now += 3_600_000;
    for (let i = 0; i < 2; i++) await ask("crisis", OFFICE);
    expect(fake.day().cost).toBeGreaterThan(1_200_000);
    expect(await cap.reached()).toEqual([{ stoppedAt: "2026-12-28T15:01:00.000Z", full: false }]);
    fake.write({ ...fake.day(), cost: 1_600_000 });
    expect(await cap.reached()).toEqual([{ stoppedAt: "2026-12-28T15:01:00.000Z", full: true }]);
    clock.now = Date.parse("2026-12-29T08:00:00Z");
    expect(await cap.reached()).toEqual([{ stoppedAt: "2026-12-28T15:01:00.000Z", full: true }]);
    clock.now = Date.parse("2026-12-30T08:00:00Z");
    expect(await cap.reached()).toEqual([]);
  });

  it("goes on when the bucket can't be reached, says so with the error's name only, and catches up later", async () => {
    const fake = bucket(used(0.1)), { ask, logs, cap } = server(fake);
    fake.opts.fails = s3Error("AccessDenied", 403, "arn:aws:iam::fictional");
    expect([await ask(), await ask()]).toEqual(["ok", "ok"]);
    expect(logs.map(({ reason, errorName }) => [reason, errorName])).toEqual([["error", "AccessDenied"], ["error", "AccessDenied"]]);
    expect(JSON.stringify(logs)).not.toContain("arn:");
    await expect(cap.reached()).rejects.toThrow();
    fake.opts.fails = undefined;
    await ask();
    expect(fake.day().cost).toBe(100_330);
  });

  it("never writes over a count it can't read", async () => {
    for (const broken of ["", "null", "{}", '{"cost":-1,"networks":{}}', '{"cost":1.5,"networks":{}}', '{"cost":5}', '{"cost":5,"networks":{"a":"b"}}']) {
      const fake = bucket(), { ask, logs } = server(fake);
      fake.write(broken || " ");
      expect([await ask(), await ask()], broken).toEqual(["ok", "ok"]);
      expect(fake.puts).toHaveLength(0);
      expect(logs[0], broken).toMatchObject({ reason: "error", errorName: "UnreadableCount" });
    }
  });

  it("counts a call we gave up on as if it had answered, and a refused one as nothing", async () => {
    const named = (name: string) => Object.assign(new Error("fixture"), { name });
    const full = Math.ceil(100 * 0.11 + 80 * 0.55);
    for (const [err, cost] of [[named("timeout"), full], [named("connection_error"), full], [new Error("no answer in it"), full], [named("rate_limit_error"), 0], [named("api_error"), 0]] as const) {
      const fake = bucket(used(0.1)), { ask, model } = server(fake);
      model.mockImplementationOnce(failing(err));
      expect(await ask()).toBe(err.name);
      await ask();
      expect(fake.day().cost - 100_000, err.name).toBe(cost);
    }
    // Our own time limit, whatever the error is called
    const fake = bucket(used(0.1)), { cap, call, ask, model } = server(fake);
    model.mockImplementationOnce(failing(named("TimeoutError")));
    await cap.during(HOME, () => call("crisis", "claude-haiku-5-5", AbortSignal.abort()).catch(() => {}));
    await settled();
    await ask();
    expect(fake.day().cost - 100_000).toBe(full);
  });

  it("counts a file at the most one has ever used", async () => {
    const fake = bucket(), { cap, converse, ask, model } = server(fake);
    model.mockImplementationOnce(failing(Object.assign(new Error("fixture"), { name: "timeout" })));
    const file = { document: { format: "pdf", name: "file", source: { bytes: new Uint8Array(3) } } } as never;
    await cap.during(HOME, () => converse({ modelId: "claude-haiku-5-5", messages: [{ role: "user", content: [file] }], inferenceConfig: { maxTokens: 1_200 } }).catch(() => {}));
    await ask();
    expect(fake.day().cost).toBe(7_500 * 0.11 + 1_200 * 0.55);
  });

  it("keeps the file small: past 500 networks, the ones that cost least go", async () => {
    const networks = Object.fromEntries(Array.from({ length: MAX_NETWORKS + 20 }, (_x, i) => [`network-${i}`, i]));
    const fake = bucket(used(0.5, { networks })), { ask } = server(fake);
    await ask();
    await ask();
    const kept = fake.day().networks;
    expect(Object.keys(kept)).toHaveLength(MAX_NETWORKS);
    expect(kept["network-519"]).toBe(519);
    expect(kept["network-20"]).toBeUndefined();
    expect(fake.day().cost).toBe(500_165);
  });

  it("logs each stop once a day on a server, with no name or address in it", async () => {
    const fake = bucket(used(1.3)), { ask, logs, clock } = server(fake);
    for (let i = 0; i < 4; i++) await ask();
    expect(logs).toEqual([{ type: "ai_cap", date: DATE, reason: "day", dollars: 1.3002 }]);
    fake.write(used(1.7));
    for (let i = 0; i < 3; i++) await ask("crisis");
    expect(logs.slice(1)).toEqual([{ type: "ai_cap", date: DATE, reason: "day", dollars: 1.7002, full: true }]);
    clock.now += 86_400_000;
    fake.write({ ...used(1.3), date: "2026-12-29" }, "usage/ai/2026-12-29.json");
    for (let i = 0; i < 3; i++) await ask();
    expect(logs.at(-1)).toMatchObject({ date: "2026-12-29", reason: "day" });
  });

  it("counts all three questions of the crisis check (SB-183)", async () => {
    const fake = bucket(), { cap, ask } = server(fake), jobs: (AiJob | undefined)[] = [];
    let each = 0;
    // One answer that fits every question.
    const input = { means: "their rent", heard: "none", who: "none", fear: "none" };
    const answer = { ...(answered() as object), output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t", name: "answer", input } }] } } };
    const converse = cap.meter((asked, _signal, call) => {
      jobs.push(call?.job);
      const price = priceOf(asked.modelId!);
      each = 1_000 * price.input + 100 * price.output;
      return settled().then(() => answer as never);
    });
    await cap.during(HOME, () => inDistress("My rent is $1,500 a month.", "How much is your rent?", rolesFor("LTB_T6"), { converse, log: () => {} }));
    expect(jobs).toEqual(["crisis", "crisis", "crisis"]);
    await settled();
    await ask();
    expect(each).toBeGreaterThan(0);
    expect(fake.day().cost).toBe(Math.round(3 * each));
  });

  it("leaves the crisis rules working when even the crisis check has stopped", async () => {
    const { converse, ask, model } = server(bucket(used(1.6)));
    await ask();
    model.mockClear();
    const heard = (text: string) => inDistress(text, "How much is your rent?", rolesFor("LTB_T6"), { converse, log: () => {} }, { cardShown: true });
    expect(await heard("I can't go on any more.")).toBeTruthy();
    expect(await heard("My rent is $1,500 a month.")).toBeFalsy();
    expect(model).not.toHaveBeenCalled();
  });
});
