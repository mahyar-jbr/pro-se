// Real PostgreSQL, in a private disposable cluster, with fixture Data API roles.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { LIMITS } from "../../api/contract.ts";
import { untilBlocked } from "./until-blocked.mjs";

const socket = process.env.SB31_PG_SOCKET;
const driver = process.env.SB31_PG_DRIVER;
if (!socket || !isAbsolute(socket) || !/\/shadowbox-sb31\.\w+\/socket$/.test(socket) ||
  !driver || !isAbsolute(driver)) throw new Error("Set the disposable SB-31 socket and pg driver.");
const { default: { Pool } } = await import(pathToFileURL(driver));
const pool = new Pool({ host: socket, database: "postgres", user: "sb31_test_admin", max: 12 });
const roles = new Set(["anon", "authenticated", "service_role", "sb31_migration_owner"]);
const proof = randomBytes(32).toString("hex");
const hash = (text) => createHash("sha256").update(text).digest();

async function as(role, sql, params = [], userId = null) {
  assert(roles.has(role));
  const connection = await pool.connect();
  try {
    await connection.query("begin");
    await connection.query(`set local role ${role}`);
    await connection.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId })]);
    await connection.query("set local timezone to 'Pacific/Kiritimati'");
    const result = await connection.query(sql, params);
    await connection.query("commit");
    return result.rows;
  } catch (error) {
    await connection.query("rollback");
    throw error;
  } finally {
    connection.release();
  }
}

const alice = { role: "authenticated", userId: "fictional-alice", proof };
const bob = { ...alice, userId: "fictional-bob" };
const guest = (ipKey = hash("fictional-ip")) => ({ role: "service_role", digest: hash(randomUUID()), ipKey });
const rpc = async (caller, sql, params) => (await as(caller.role, sql, params, caller.userId))[0].value;

async function makeCase(caller, approved = true, type = "LTB_T6") {
  const { rows: [{ id }] } = await pool.query(`insert into public.cases (user_id, guest_token_hash, type, title, consent_at)
    values ($1,$2,$3,'Fictional hearing',case when $1::text is not null then statement_timestamp() end) returning id`,
  [caller.userId ?? null, caller.digest ?? null, type]);
  await pool.query(`insert into public.events (case_id,event_date,what,source,approved)
    values ($1,'2026-12-02','Fictional approved fact','user',$2)`, [id, approved]);
  return id;
}

const opening = {
  next: { turn: "answer", timeLimitSec: 60 }, phase: "roll_call", roundDone: false, guard: null,
  replies: [{ seq: 1, speaker: "adjudicator", questionId: "fixture.first", text: "Fictional opening." }],
};
const answerStep = (seq, roundDone = false) => ({
  ...opening, roundDone, ...(roundDone ? { next: null } : {}),
  replies: [{ seq, speaker: "other_side", questionId: "fixture.bank.reply", text: "Fictional reply." }],
});
/** Another start: no two of these say the same, so none is taken for one that's sent again (SB-180). */
let openings = 0;
const another = () => ({ ...opening, replies: [{ ...opening.replies[0], text: `Fictional opening ${++openings}.` }] });
const start = (caller, caseId, step = opening, mode = "typed") => rpc(caller,
  "select public.start_hearing_round($1, $2, $3, token_digest => $4, p_proof => $5, guest_ip_key => $6) as value",
  [caseId, mode, JSON.stringify(step), caller.digest ?? null, caller.proof ?? null, caller.ipKey ?? null]);
const context = (caller, roundId, clientId) => rpc(caller, "select public.hearing_turn_context($1,$2,$3) as value",
  [roundId, clientId, caller.digest ?? null]);
const save = (caller, roundId, clientId, expected, step) => rpc(caller,
  "select public.save_hearing_turn($1,$2,$3,$4,$5, spoken_ms => $6, token_digest => $7, p_proof => $8) as value",
  [roundId, clientId, expected, "Fictional masked answer", JSON.stringify(step), 1200, caller.digest ?? null, caller.proof ?? null]);

before(async () => {
  const { rows: [settings] } = await pool.query(`select current_setting('server_version_num') as version,
    current_setting('listen_addresses') as listen, to_regclass('public.cases') as cases`);
  assert.deepEqual([settings.version.slice(0, 2), settings.listen, settings.cases], ["17", "", null]);
  await pool.query(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create role sb31_migration_owner nologin;
    grant create on database postgres to sb31_migration_owner;
    grant create on schema public to sb31_migration_owner;
    create schema auth;
    create function auth.uid() returns text language sql stable set search_path = '' as $$
      select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
    $$;
    grant usage on schema auth to anon, authenticated, service_role, sb31_migration_owner;
  `);
  const directory = new URL("../../migrations/", import.meta.url);
  for (const file of (await readdir(directory)).filter((file) => /^\d{14}_\w+\.sql$/.test(file)).sort()) {
    if (file.endsWith("_limit_hearing_rounds.sql")) {
      for (const caller of [{ ...alice, userId: "fictional-cutover" }, guest()]) {
        const id = await makeCase(caller);
        await pool.query(`insert into public.rounds (case_id, mode, started_at) values
          ($1, 'typed', statement_timestamp()), ($1, 'typed', statement_timestamp() - interval '1 day')`, [id]);
      }
    }
    await as("sb31_migration_owner", await readFile(new URL(file, directory), "utf8"));
  }
  await as("sb31_migration_owner", "insert into private.write_proof (hash) values ($1)", [hash(proof)]);
});
after(() => pool.end());

const quotas = async () => (await pool.query(`select scope, used, quota_day::text as day,
    encode(scope_key, 'hex') as key from shadowbox_rate_limits.round_counts order by quota_day, scope, scope_key`)).rows;

test("the migration seeds today's retained rounds, hides counters, and retires the legacy RPC signature", async () => {
  const { rows: [{ day, old_signature }] } = await pool.query(`select
    ((statement_timestamp() at time zone 'UTC')::date)::text as day,
    to_regprocedure('public.start_hearing_round(uuid,text,jsonb,bytea,text)') as old_signature`);
  assert.equal(old_signature, null);
  assert.deepEqual(await quotas(), [
    { scope: "guest_total", used: 1, day, key: "" },
    { scope: "user", used: 1, day, key: hash("fictional-cutover").toString("hex") },
  ]);
  for (const role of ["anon", "authenticated", "service_role"]) {
    await assert.rejects(as(role, "select * from shadowbox_rate_limits.round_counts"), { code: "42501" });
  }
  await assert.rejects(as("authenticated", "select shadowbox_rate_limits.count_guest_round($1)", [hash("fictional-ip")]), { code: "42501" });
  await assert.rejects(as("service_role", "select shadowbox_rate_limits.count_user_round()"), { code: "42501" });
  await assert.rejects(as("authenticated", "select shadowbox_rate_limits.count_user_round()", [], alice.userId), { code: "42501" });

  const owner = guest();
  const id = await makeCase(owner);
  const oldResult = await rpc(owner, "select public.start_hearing_round($1, $2, $3, $4, null) as value",
    [id, "typed", opening, owner.digest]);
  assert.equal(oldResult, null);
  assert.equal(await start({ ...owner, ipKey: Buffer.alloc(31) }, id), null);
  assert.equal((await quotas()).find(({ scope }) => scope === "guest_total").used, 1);
});

test("guest opens count atomically under concurrency and unapproved cases cannot open", async () => {
  const owner = guest();
  const caseId = await makeCase(owner, false);
  assert.equal((await start(owner, caseId)).status, "unapproved");
  await pool.query("update public.events set approved = true where case_id = $1", [caseId]);
  const attempts = await Promise.all(Array.from({ length: 9 }, () => start(owner, caseId, another())));
  assert.equal(attempts.filter((result) => result.status === "saved").length, LIMITS.roundsPerGuestToken);
  assert.equal(attempts.filter((result) => result.status === "guest_limit").length, 4);
  assert.equal(await start(guest(), caseId), null);
  const { rows: [{ count }] } = await pool.query("select count(*)::integer from public.rounds where case_id = $1", [caseId]);
  assert.equal(count, LIMITS.roundsPerGuestToken);

  const expired = guest();
  const { rows: [{ id: expiredCase }] } = await pool.query(`
    insert into public.cases (guest_token_hash, type, title, created_at)
    values ($1, 'LTB_T6', 'Fictional expired hearing', statement_timestamp() - interval '24 hours')
    returning id`, [expired.digest]);
  const { rows: [{ id: expiredRound }] } = await pool.query(
    "insert into public.rounds (case_id, mode) values ($1, 'typed') returning id", [expiredCase]);
  assert.equal(await start(expired, expiredCase), null);
  assert.equal(await context(expired, expiredRound, randomUUID()), null);
  assert.equal(await save(expired, expiredRound, randomUUID(), 0, answerStep(2)), null);
});

test("a case waiting to be deleted opens no round and uses none of the day's rounds, even when both arrive at once", async () => {
  const owner = { ...alice, userId: "fictional-closing-owner" };
  for (const type of ["LTB_T6", "SMALL_CLAIMS"]) {
    const caseId = await makeCase(owner, true, type);
    assert.equal((await start(owner, caseId)).status, "saved");
    const before = await quotas();
    // The round waits for the deletion's lock on the case, then sees what it saved.
    const deleting = await pool.connect();
    let waiting;
    try {
      await deleting.query("begin");
      await deleting.query("update public.cases set deletion_requested_at = clock_timestamp() where id = $1", [caseId]);
      waiting = start(owner, caseId, another());
      await untilBlocked(pool, "start_hearing_round");
      await deleting.query("commit");
    } finally {
      deleting.release();
    }
    assert.equal(await waiting, null);
    assert.equal(await start(owner, caseId, another()), null);
    assert.deepEqual(await quotas(), before);
    const { rows: [{ count }] } = await pool.query("select count(*)::integer from public.rounds where case_id = $1", [caseId]);
    assert.equal(count, 1);
  }
});

/** Each on their own network or account, so that one test's rounds don't count in another's. */
const people = [
  ["a guest", () => guest(hash(randomUUID()))],
  ["a signed-in person", () => ({ ...alice, userId: `fictional-${randomUUID()}` })],
];
const roundIds = async (caseId) => (await pool.query(
  "select id from public.rounds where case_id = $1 order by started_at", [caseId])).rows.map(({ id }) => id);

for (const [who, person] of people) {
  test(`${who} whose start is sent again gets the round it opened, and it counts once`, async () => {
    const owner = person(), caseId = await makeCase(owner);
    const first = await start(owner, caseId), counted = await quotas(), { roundId } = first.response;
    assert.equal(first.status, "saved");
    await pool.query("update public.rounds set started_at = started_at - interval '110 seconds' where id = $1", [roundId]);
    for (let i = 0; i < 3; i++) assert.deepEqual(await start(owner, caseId), first);
    assert.deepEqual(await roundIds(caseId), [roundId]);
    assert.deepEqual(await quotas(), counted);
    assert.deepEqual((await context(owner, roundId, randomUUID())).turns, opening.replies);
    assert.equal((await save(owner, roundId, randomUUID(), 1, answerStep(3))).status, "saved");
  });

  test(`${who} whose two starts arrive at the same moment opens one round, and it counts once`, async () => {
    const owner = person(), caseId = await makeCase(owner);
    const used = async () => (await quotas()).reduce((sum, row) => sum + row.used, 0), before = await used();
    // Another writer has the case, so both starts are waiting for it when it's free.
    const writer = await pool.connect();
    let starts;
    try {
      await writer.query("begin");
      await writer.query("select id from public.cases where id = $1 for no key update", [caseId]);
      starts = [start(owner, caseId), start(owner, caseId)];
      await untilBlocked(pool, "start_hearing_round", 2);
      await writer.query("commit");
    } finally {
      writer.release();
    }
    const [one, other] = await Promise.all(starts);
    assert.equal(one.status, "saved");
    assert.deepEqual(other, one);
    assert.deepEqual(await roundIds(caseId), [one.response.roundId]);
    // A guest's round counts for the network and for the day.
    assert.equal(await used() - before, owner.ipKey ? 2 : 1);
  });

  test(`${who} never gets back a round with an answer in it, one that's over, or one from two minutes ago`, async () => {
    const changes = {
      "an answer": (owner, roundId) => save(owner, roundId, randomUUID(), 1, answerStep(3)),
      "its end": (_, roundId) => pool.query("update public.rounds set closed_at = statement_timestamp() where id = $1", [roundId]),
      "two minutes": (_, roundId) => pool.query("update public.rounds set started_at = started_at - interval '2 minutes' where id = $1", [roundId]),
    };
    for (const [what, change] of Object.entries(changes)) {
      const owner = person(), caseId = await makeCase(owner);
      const { response: { roundId } } = await start(owner, caseId);
      await change(owner, roundId);
      const next = await start(owner, caseId);
      assert.equal(next.status, "saved", what);
      assert.deepEqual((await roundIds(caseId)).sort(), [roundId, next.response.roundId].sort(), what);
      // The new one is the round that a start sent again gets.
      assert.deepEqual(await start(owner, caseId), next, what);
    }
  });

  test(`${who} opens a new round with any other start`, async () => {
    const [line] = opening.replies, says = (...replies) => ({ ...opening, replies });
    const others = {
      "the other mode": [opening, "voice"],
      "another part of the hearing": [{ ...opening, phase: "applicant_case" }],
      "other words": [says({ ...line, text: "Other fictional words." })],
      "another question": [says({ ...line, questionId: "fixture.other" })],
      "another speaker": [says({ ...line, speaker: "other_side" })],
      "a line without an ID": [says({ seq: 1, speaker: line.speaker, text: line.text })],
      "one line more": [says(line, { ...line, seq: 2, text: "Fictional second line." })],
    };
    for (const [what, other] of Object.entries(others)) {
      const owner = person(), caseId = await makeCase(owner);
      const first = await start(owner, caseId), next = await start(owner, caseId, ...other);
      assert.equal(next.status, "saved", what);
      assert.deepEqual(await roundIds(caseId), [first.response.roundId, next.response.roundId], what);
      // Sent again, each start still gets its own round.
      assert.deepEqual(await start(owner, caseId), first, what);
      assert.deepEqual(await start(owner, caseId, ...other), next, what);
    }
  });
}

test("the last round a limit allows comes back when its start is sent again, and one more round is still refused", async () => {
  for (const [[, person], limit, refused] of [
    [people[0], LIMITS.roundsPerGuestToken, "guest_limit"], [people[1], LIMITS.roundsPerUserPerDay, "daily_limit"],
  ]) {
    const owner = person(), caseId = await makeCase(owner);
    for (let n = 1; n < limit; n++) assert.equal((await start(owner, caseId, another())).status, "saved");
    const last = await start(owner, caseId), counted = await quotas();
    assert.equal(last.status, "saved");
    assert.deepEqual(await start(owner, caseId), last);
    assert.equal((await start(owner, caseId, another())).status, refused);
    assert.deepEqual(await start(owner, caseId), last);
    assert.equal((await roundIds(caseId)).length, limit);
    assert.deepEqual(await quotas(), counted);
    // With an answer in it, that round isn't given back: this would be one more.
    assert.equal((await save(owner, last.response.roundId, randomUUID(), 1, answerStep(3))).status, "saved");
    assert.equal((await start(owner, caseId)).status, refused);
  }
});

test("a round that was just started is given back only to its owner, and only while they could start one", async () => {
  const [[, visitor], [, member]] = people;
  for (const [owner, strangers] of [[visitor(), [visitor(), member()]], [member(), [visitor(), member()]]]) {
    const caseId = await makeCase(owner), first = await start(owner, caseId);
    for (const stranger of strangers) assert.equal(await start(stranger, caseId), null);
    await assert.rejects(start({ role: "anon" }, caseId), { code: "42501" });
    if (owner.userId) for (const wrong of [undefined, randomBytes(32).toString("hex")]) {
      await assert.rejects(start({ ...owner, proof: wrong }, caseId), { code: "42501" });
    }
    await pool.query("update public.events set approved = false where case_id = $1", [caseId]);
    assert.equal((await start(owner, caseId)).status, "unapproved");
    await pool.query("update public.events set approved = true where case_id = $1", [caseId]);
    assert.deepEqual(await start(owner, caseId), first);
    // A signed-in person's case is being deleted, and a guest's is a day old. The table's own trigger never moves that deadline.
    await pool.query(owner.userId ? `update public.cases set deletion_requested_at = clock_timestamp() where id = '${caseId}'`
      : `begin; set local session_replication_role = replica;
        update public.cases set created_at = created_at - interval '1 day', delete_after = delete_after - interval '1 day' where id = '${caseId}'; commit`);
    assert.equal(await start(owner, caseId), null);
    assert.deepEqual(await roundIds(caseId), [first.response.roundId]);
  }
});

/** The same two people on the API's own routes, each with a case that's ready to practise. */
async function onRoutes() {
  const { guestRoutes, signedInRoutes } = await import("../../api/test/fixtures/sb106-native-routes.mjs");
  const call = async (role, sql, params, userId) => (await as(role, sql, params, userId))[0].result;
  const token = randomBytes(32).toString("base64url"), subject = `fictional-${randomUUID()}`;
  return [
    { ...guestRoutes({ rpc: call, token, proof }), caseId: await makeCase({ ...guest(), digest: hash(token) }) },
    { ...await signedInRoutes({ rpc: call, subject, proof }), caseId: await makeCase({ ...alice, userId: subject }) },
  ];
}
const answer = (send, roundId, text = "I'm Sam Rivera, the tenant.") =>
  send("POST", "/turn", { roundId, clientTurnId: randomUUID(), text });

test("trying again after a slow start gives the round that was saved, on the API's routes", async () => {
  for (const { send, caseId } of await onRoutes()) {
    const open = () => send("POST", "/rounds", { caseId, mode: "voice" });
    const first = await open();
    // The browser had stopped waiting by then, so nobody saw this round. They try again.
    assert.deepEqual(await open(), first);
    assert.deepEqual((await send("GET", `/cases/${caseId}`)).rounds.map(({ id }) => id), [first.roundId]);
    await answer(send, first.roundId);
    const second = await open();
    assert.notEqual(second.roundId, first.roundId);
    assert.deepEqual(second.replies, first.replies);
  }
});

test("a guest's fifth start sent again gives the fifth round, and a sixth is refused in the same words", async () => {
  const [{ send, caseId }] = await onRoutes();
  const open = (status) => send("POST", "/rounds", { caseId, mode: "typed" }, status);
  let round = await open();
  for (let n = 1; n < LIMITS.roundsPerGuestToken; n++) {
    await answer(send, round.roundId);
    round = await open();
  }
  assert.equal((await roundIds(caseId)).length, LIMITS.roundsPerGuestToken);
  assert.deepEqual(await open(), round);
  await answer(send, round.roundId);
  assert.deepEqual(await open(429), { error: { code: "rate_limited", message: "You've practised a lot today. Come back tomorrow." } });
});

test("a start after an edit of the case is a new round if a first line changed, and any round reads the case as it is now", async () => {
  const [, { send }] = await onRoutes();
  const { id: caseId } = await send("POST", "/cases", { type: "LTB_T6", title: "Fictional heat", consent: true, details: {
    fileNumber: "LTB-T-000123-26", unitAddress: "12 Fictional Lane", tenantName: "Sam Rivera", landlordName: "Example Rentals" } });
  const told = (date) => send("PUT", `/cases/${caseId}/timeline`, { events: [
    { date: "2026-10-01", what: "The heat stopped working.", source: "user", approved: true },
    { date, what: "Told the landlord about the heat by text.", source: "user", approved: true },
  ] });
  const open = (phase) => send("POST", "/rounds", { caseId, mode: "typed", phase });
  const names = (lines, day) => lines.some(({ text }) => text.includes(day));
  await told("2026-10-03");
  const start = await open(), landlord = await open("respondent_case");
  assert(names(landlord.replies, "October 3, 2026"));

  // The landlord's first lines name the day they were told, so this part starts a new round.
  await told("2026-10-05");
  const changed = await open("respondent_case");
  assert.notEqual(changed.roundId, landlord.roundId);
  assert(names(changed.replies, "October 5, 2026"));

  // Nothing at roll call comes from the timeline, so the round with nothing said in it is still right.
  assert.deepEqual(await open(), start);
  const lines = [];
  for (let step = start; !step.roundDone;) {
    step = await answer(send, start.roundId, step.next.turn === "question" ? "When did you read my text?" : "It stopped working on October 1, 2026.");
    lines.push(...step.replies);
  }
  assert(names(lines, "October 5, 2026"));
  assert(!names(lines, "October 3, 2026"));

  const { roundId } = await open();
  await send("PATCH", `/cases/${caseId}`, { details: { fileNumber: "LTB-T-000456-26", unitAddress: "12 Fictional Lane" } });
  const renamed = await open();
  assert.notEqual(renamed.roundId, roundId);
  assert(names(renamed.replies, "LTB-T-000456-26"));
});

test("signed-in reads and writes are owner scoped and missing or incorrect proofs fail", async () => {
  const caseId = await makeCase(alice);
  for (const caller of [{ ...alice, proof: undefined }, { ...alice, proof: randomBytes(32).toString("hex") }]) {
    await assert.rejects(start(caller, caseId), { code: "42501" });
  }
  await assert.rejects(start({ role: "anon" }, caseId), { code: "42501" });
  assert.equal(await start(bob, caseId), null);
  assert.equal(await start(guest(), caseId), null);
  const { response: { roundId } } = await start(alice, caseId);
  const clientId = randomUUID();
  assert.equal(await context(bob, roundId, clientId), null);
  assert.equal(await save(bob, roundId, clientId, 1, answerStep(3)), null);
  assert.equal(await save(guest(), roundId, clientId, 1, answerStep(3)), null);
  await assert.rejects(save({ ...alice, proof: undefined }, roundId, clientId, 1, answerStep(3)), { code: "42501" });
  assert.deepEqual((await context(alice, roundId, clientId)).turns, opening.replies);
});

test("a stale transcript cannot commit, duplicate IDs replay after close, and failed replies roll back the user turn", async () => {
  const owner = guest();
  const { response: { roundId } } = await start(owner, await makeCase(owner));
  const clientId = randomUUID();
  assert.equal((await save(owner, roundId, clientId, 0, answerStep(2))).status, "changed");
  await assert.rejects(save(owner, roundId, clientId, 1, answerStep(2)), { code: "23505" });
  assert.deepEqual((await context(owner, roundId, clientId)).turns, opening.replies);
  const receipts = await Promise.all(Array.from({ length: 4 }, (_, i) => {
    const step = answerStep(3, true);
    step.replies[0].text = `Fictional competing reply ${i}.`;
    return save(owner, roundId, clientId, 1, step);
  }));
  assert(receipts.every((result) => result.status === "saved" && result.response.roundDone));
  assert.deepEqual(receipts, Array(4).fill(receipts[0]));
  assert.deepEqual(await context(owner, roundId, clientId), receipts[0]);
  assert.equal((await context(owner, roundId, randomUUID())).status, "closed");
  const { rows } = await pool.query("select seq, speaker, question_id, bank_item_id from public.turns where round_id = $1 order by seq", [roundId]);
  assert.deepEqual(rows, [
    { seq: 1, speaker: "adjudicator", question_id: "fixture.first", bank_item_id: null },
    { seq: 2, speaker: "user", question_id: null, bank_item_id: null },
    { seq: 3, speaker: "other_side", question_id: null, bank_item_id: "fixture.bank.reply" },
  ]);
});

test("simultaneous distinct IDs can save only one answer to the same sequence", async () => {
  const { response: { roundId } } = await start(alice, await makeCase(alice));
  const ids = [randomUUID(), randomUUID()];
  const receipts = await Promise.all(ids.map((id) => save(alice, roundId, id, 1, answerStep(3))));
  assert.deepEqual(receipts.map(({ status }) => status).sort(), ["changed", "saved"]);
  const { rows } = await pool.query(
    "select seq, client_turn_id from public.turns where round_id = $1 order by seq", [roundId]);
  assert.deepEqual(rows, [
    { seq: 1, client_turn_id: null },
    { seq: 2, client_turn_id: ids[receipts.findIndex(({ status }) => status === "saved")] },
    { seq: 3, client_turn_id: null },
  ]);
});

test("the database closes at the contract turn limit even if an incoming AI step stays open", async () => {
  const { response: { roundId } } = await start(alice, await makeCase(alice));
  let receipt;
  for (let i = 0; i < LIMITS.userTurnsPerRound; i++) {
    receipt = (await save(alice, roundId, randomUUID(), 2 * i + 1, answerStep(2 * i + 3))).response;
  }
  assert.equal(receipt.roundDone, true);
  assert.equal(receipt.next, null);
  assert.equal((await save(alice, roundId, randomUUID(), 41, answerStep(43))).status, "closed");
});

test("the verified owner gets 15 concurrent openings across cases, even after deleting a case", async () => {
  const owner = { ...alice, userId: "fictional-user-limit" };
  const ids = await Promise.all([makeCase(owner), makeCase(owner)]);
  const attempts = await Promise.all(Array.from({ length: 18 }, (_, i) => start(owner, ids[i % ids.length], another())));
  assert.equal(attempts.filter(({ status }) => status === "saved").length, LIMITS.roundsPerUserPerDay);
  assert.equal(attempts.filter(({ status }) => status === "daily_limit").length, 3);
  await pool.query("delete from public.cases where id = any($1::uuid[])", [ids]);
  const replacement = await makeCase(owner);
  assert.equal((await start(owner, replacement)).status, "daily_limit");
  const legacySignedIn = await rpc(owner, "select public.start_hearing_round($1, $2, $3, null, $4) as value",
    [replacement, "typed", opening, proof]);
  assert.equal(legacySignedIn.status, "daily_limit");
  assert.equal(await start(bob, replacement), null);
  assert.equal((await start(bob, await makeCase(bob))).status, "saved");
});

test("guest IP and global quotas serialize across tokens and survive case deletion", async () => {
  await pool.query("delete from shadowbox_rate_limits.round_counts where scope in ('guest_total', 'guest_ip')");
  async function guestsOn(label, count) {
    return Promise.all(Array.from({ length: count }, async () => {
      const caller = guest(hash(label));
      return { caller, caseId: await makeCase(caller) };
    }));
  }
  async function openFive(group) {
    return Promise.all(group.flatMap(({ caller, caseId }) =>
      Array.from({ length: LIMITS.roundsPerGuestToken }, () => start(caller, caseId, another()))));
  }

  const ipGroup = await guestsOn("fictional-shared-ip", 11);
  const ipResults = await openFive(ipGroup);
  assert.equal(ipResults.filter(({ status }) => status === "saved").length, LIMITS.guestRoundsPerIpPerDay);
  assert.equal(ipResults.filter(({ status }) => status === "daily_limit").length, 5);
  const ipQuotas = await quotas();
  assert.equal(ipQuotas.find(({ scope }) => scope === "guest_total").used, 50);
  const ipQuota = ipQuotas.find(({ scope }) => scope === "guest_ip");
  const daySuffix = Buffer.alloc(4);
  daySuffix.writeInt32BE((Date.parse(ipQuota.day) - Date.UTC(2000, 0, 1)) / 86_400_000);
  assert.equal(ipQuota.used, LIMITS.guestRoundsPerIpPerDay);
  assert.equal(ipQuota.key, hash(Buffer.concat([ipGroup[0].caller.ipKey, daySuffix])).toString("hex"));
  for (const { caseId } of ipGroup) await pool.query("delete from public.cases where id = $1", [caseId]);
  const freshToken = guest(hash("fictional-shared-ip"));
  assert.equal((await start(freshToken, await makeCase(freshToken))).status, "daily_limit");

  for (const label of ["fictional-ip-2", "fictional-ip-3"]) {
    const opened = await openFive(await guestsOn(label, 10));
    assert(opened.every(({ status }) => status === "saved"));
  }
  const crossing = await openFive([
    ...await guestsOn("fictional-ip-4", 6), ...await guestsOn("fictional-ip-5", 6),
  ]);
  assert.equal(crossing.filter(({ status }) => status === "saved").length, 50);
  assert.equal(crossing.filter(({ status }) => status === "daily_limit").length, 10);
  const newest = guest(hash("fictional-ip-6"));
  assert.equal((await start(newest, await makeCase(newest))).status, "daily_limit");
  const rows = await quotas();
  assert.equal(rows.find(({ scope }) => scope === "guest_total").used, LIMITS.guestRoundsPerDay);
  assert.equal(rows.filter(({ scope }) => scope === "guest_ip").reduce((sum, row) => sum + row.used, 0), LIMITS.guestRoundsPerDay);
  assert.equal((await start(bob, await makeCase(bob))).status, "saved");
});

test("quota keys reset and stale counters are pruned using the database UTC day", async () => {
  await pool.query("update shadowbox_rate_limits.round_counts set quota_day = quota_day - 1");
  const owner = { ...alice, userId: "fictional-user-limit" };
  assert.equal((await start(owner, await makeCase(owner))).status, "saved");
  const sameIp = guest(hash("fictional-shared-ip"));
  assert.equal((await start(sameIp, await makeCase(sameIp))).status, "saved");
  const { rows: [{ day }] } = await pool.query("select ((statement_timestamp() at time zone 'UTC')::date)::text as day");
  const rows = await quotas();
  assert.deepEqual(rows.map(({ scope, used }) => [scope, used]), [["guest_ip", 1], ["guest_total", 1], ["user", 1]]);
  assert(rows.every((row) => row.day === day));
});

test("invalid credentials, unapproved cases and a failed reply insert never consume quota", async () => {
  const owner = guest(hash("fictional-rollback-ip"));
  const caseId = await makeCase(owner, false);
  const userCase = await makeCase(alice);
  const before = await quotas();
  assert.equal((await start(owner, caseId)).status, "unapproved");
  assert.equal(await start(guest(owner.ipKey), caseId), null);
  assert.equal(await start(bob, userCase), null);
  await assert.rejects(start({ ...alice, proof: undefined }, userCase), { code: "42501" });
  await pool.query("update public.events set approved = true where case_id = $1", [caseId]);

  const duplicate = { ...opening, replies: [...opening.replies, ...opening.replies] };
  await assert.rejects(start(owner, caseId, duplicate), { code: "23505" });
  await assert.rejects(start(alice, userCase, duplicate), { code: "23505" });
  assert.deepEqual(await quotas(), before);
  const { rows: [{ count }] } = await pool.query("select count(*)::int from public.rounds where case_id in ($1,$2)", [caseId, userCase]);
  assert.equal(count, 0);
  assert.equal((await start(owner, caseId)).status, "saved");
  assert.equal((await start(alice, userCase)).status, "saved");
});
