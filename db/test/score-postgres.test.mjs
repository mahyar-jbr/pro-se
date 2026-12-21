// Real PostgreSQL with fixture Data API roles and the complete SB-55 migration chain.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

const socket = process.env.SB55_PG_SOCKET;
const driver = process.env.SB55_PG_DRIVER;
if (!socket || !isAbsolute(socket) || !/\/shadowbox-sb55\.\w+\/socket$/.test(socket) ||
  !driver || !isAbsolute(driver)) throw new Error("Set the disposable SB-55 socket and pg driver.");
const { default: { Pool } } = await import(pathToFileURL(driver));
const pool = new Pool({ host: socket, database: "postgres", user: "sb55_test_admin", max: 8 });
const roles = new Set(["anon", "authenticated", "service_role", "sb55_migration_owner"]);
const proof = randomBytes(32).toString("hex");
const hash = (text) => createHash("sha256").update(text).digest();
const alice = { role: "authenticated", subject: "fictional-alice", proof };
const bob = { ...alice, subject: "fictional-bob" };
const guest = () => ({ role: "service_role", digest: hash(randomUUID()) });
const result = { checks: { dates: 25, exhibits: 0, answers: 17, time: 25 }, highlights: [
  { quote: "The heat stopped in November.", note: "Name the date." },
] };

async function as({ role, subject }, sql, args = []) {
  assert(roles.has(role));
  const conn = await pool.connect();
  try {
    await conn.query("begin");
    await conn.query(`set local role ${role}`);
    await conn.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: subject })]);
    const { rows } = await conn.query(sql, args);
    await conn.query("commit");
    return rows;
  } catch (error) {
    await conn.query("rollback");
    throw error;
  } finally {
    conn.release();
  }
}
const rpc = async (actor, statement, args) => (await as(actor, statement, args))[0].value;
const claim = (actor, round, lease = randomUUID()) => rpc(actor,
  "select public.claim_round_score($1,$2,$3,$4) as value", [round, lease, actor.digest ?? null, actor.proof ?? null]);
const finish = (actor, round, lease, payload = result) => rpc(actor,
  "select public.finish_round_score($1,$2,$3,$4,$5) as value", [round, lease, payload, actor.digest ?? null, actor.proof ?? null]);
const feedback = (actor, metric, prepared = 4, advice = false) => rpc(actor,
  "select public.save_round_feedback($1,$2,$3,$4,$5) as value", [metric, prepared, advice, actor.digest ?? null, actor.proof ?? null]);
const read = (actor, caseId) => rpc(actor, "select public.read_case_snapshot($1,$2) as value", [caseId, actor.digest ?? null]);
const metric = async (id) => (await pool.query("select * from public.metrics where id = $1", [id])).rows[0];
const countMetrics = async () => (await pool.query("select count(*)::int as count from public.metrics")).rows[0].count;
async function fixture(actor, closed = false, expired = false) {
  const { rows: [{ id: caseId }] } = await pool.query(`insert into public.cases (user_id, guest_token_hash, type, title, consent_at, created_at)
    values ($1,$2,'LTB_T6','Fictional scoring case',case when $1::text is not null then statement_timestamp() end,
      statement_timestamp() - case when $3 then interval '25 hours' else interval '0 hours' end) returning id`,
  [actor.subject ?? null, actor.digest ?? null, expired]);
  const { rows: [{ id: round }] } = await pool.query(
    "insert into public.rounds (case_id, mode, closed_at) values ($1, 'typed', case when $2 then statement_timestamp() end) returning id",
    [caseId, closed]);
  await pool.query(`insert into public.turns (round_id,seq,speaker,question_id,text,client_turn_id) values
    ($1,1,'adjudicator','t6.applicant.why_filed','Why did you file?',null),
    ($1,2,'user',null,'The heat stopped in November.',$2)`, [round, randomUUID()]);
  return { round, caseId };
}

before(async () => {
  const { rows: [settings] } = await pool.query(`select current_setting('server_version_num') as version,
    current_setting('listen_addresses') as listen, to_regclass('public.cases') as cases`);
  assert.deepEqual([settings.version.slice(0, 2), settings.listen, settings.cases], ["17", "", null]);
  await pool.query(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create role sb55_migration_owner nologin;
    grant create on database postgres to sb55_migration_owner;
    grant create on schema public to sb55_migration_owner;
    create schema auth;
    create function auth.uid() returns text language sql stable set search_path = '' as $$
      select nullif(current_setting('request.jwt.claims',true),'')::jsonb ->> 'sub'
    $$;
    grant usage on schema auth to anon, authenticated, service_role, sb55_migration_owner;`);
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of (await readdir(dir)).filter((name) => /^\d{14}_\w+\.sql$/.test(name)).sort()) {
    await as({ role: "sb55_migration_owner" }, await readFile(new URL(file, dir), "utf8"));
  }
  await as({ role: "sb55_migration_owner" }, "insert into private.write_proof(hash) values($1)", [hash(proof)]);
});
after(() => pool.end());

test("score claims include only read exhibits for signed-in users and guests", async () => {
  for (const actor of [alice, guest()]) {
    const { round, caseId } = await fixture(actor);
    await as({ role: "service_role" }, `insert into public.exhibits (case_id, title, status) values
      ($1,'First readable','read'), ($1,'Unreadable','failed'), ($1,'Still uploading','uploaded'),
      ($1,'Too many pages','failed'), ($1,'Network failure','failed'), ($1,'Second readable','read')`, [caseId]);
    assert.deepEqual((await claim(actor, round)).input.exhibits, [
      { number: 1, title: "First readable" }, { number: 6, title: "Second readable" },
    ]);
  }
});

test("guest and signed-in scoring persists all checks, ends open rounds, and replays the exact snapshot", async () => {
  for (const actor of [alice, guest()]) {
    const { round, caseId } = await fixture(actor, actor === alice);
    const unscored = (await read(actor, caseId)).rounds[0];
    assert(!("clarity" in unscored) && !("checks" in unscored));
    const lease = randomUUID();
    const work = await claim(actor, round, lease);
    assert.equal(work.status, "ready");
    assert.deepEqual(work.input.transcript.map(({ seq, questionId }) => ({ seq, questionId })),
      [{ seq: 1, questionId: "t6.applicant.why_filed" }, { seq: 2, questionId: undefined }]);
    const saved = await finish(actor, round, lease);
    assert.equal(saved.score.clarity, 67);
    assert.deepEqual(saved.score.checks, result.checks);
    assert.deepEqual(saved.score.highlights, result.highlights);
    assert.deepEqual(await claim(actor, round), saved);
    assert.deepEqual(await finish(actor, round, randomUUID(), { checks: {}, highlights: [] }), saved);
    const scored = (await read(actor, caseId)).rounds[0];
    assert.deepEqual(scored, { ...unscored, clarity: 67, checks: result.checks });
    assert.equal((await pool.query("select closed_at is not null as closed from public.rounds where id=$1", [round])).rows[0].closed, true);
    assert.deepEqual(await feedback(actor, saved.score.metricsId, 5, true), { saved: true });
    // Identical submissions both acknowledge the update to the same anonymous row.
    assert.deepEqual(await Promise.all([
      feedback(actor, saved.score.metricsId, 5, true),
      feedback(actor, saved.score.metricsId, 5, true),
    ]), [{ saved: true }, { saved: true }]);
    assert.deepEqual(await metric(saved.score.metricsId), {
      id: saved.score.metricsId, case_type: "LTB_T6", round_index: 1, clarity: 67,
      more_prepared: 5, felt_like_advice: true, comment: null,
    });
    await pool.query("delete from public.cases where id=$1", [caseId]);
    assert.equal(await feedback(actor, saved.score.metricsId), null);
    assert.equal((await metric(saved.score.metricsId)).more_prepared, 5);
  }
});

test("concurrent claims run one scorer, concurrent saves return one receipt, and old leases are fenced", async () => {
  const actor = guest();
  const { round } = await fixture(actor);
  const leases = Array.from({ length: 6 }, () => randomUUID());
  const claims = await Promise.all(leases.map((lease) => claim(actor, round, lease)));
  assert.equal(claims.filter(({ status }) => status === "ready").length, 1);
  assert.equal(claims.filter(({ status }) => status === "pending").length, 5);
  const stale = leases[claims.findIndex(({ status }) => status === "ready")];
  await pool.query("update shadowbox_scoring.claims set expires_at = clock_timestamp() - interval '1s' where round_id=$1", [round]);
  const fresh = randomUUID();
  assert.equal((await claim(actor, round, fresh)).status, "ready");
  assert.deepEqual(await finish(actor, round, stale), { status: "pending" });
  const before = await countMetrics();
  const receipts = await Promise.all(Array.from({ length: 4 }, () => finish(actor, round, fresh)));
  assert.deepEqual(receipts, Array(4).fill(receipts[0]));
  assert.deepEqual(await finish(actor, round, stale), receipts[0]);
  assert.equal(await countMetrics(), before + 1);
});

test("a round close and an in-flight turn use the same lock, and stored turn retries still replay", async () => {
  const nextStep = { phase: "applicant_case", guard: null, roundDone: false, next: { turn: "answer", timeLimitSec: 60 },
    replies: [{ seq: 4, speaker: "adjudicator", questionId: "t6.applicant.problem", text: "What is the issue?" }] };
  for (const actor of [alice, guest()]) {
    const { round } = await fixture(actor);
    const clientId = randomUUID();
    const turn = () => rpc(actor, "select public.save_hearing_turn($1,$2,2,$3,$4,null,$5,$6) as value",
      [round, clientId, "The heater failed.", nextStep, actor.digest ?? null, actor.proof ?? null]);
    const [step, work] = await Promise.all([turn(), claim(actor, round)]);
    assert.equal(work.status, "ready");
    assert.equal(work.input.transcript.length, step.status === "saved" ? 4 : 2);
    if (step.status === "saved") assert.deepEqual(await turn(), step);
    else assert.equal(step.status, "closed");
    assert.equal((await rpc(actor, "select public.hearing_turn_context($1,$2,$3) as value",
      [round, randomUUID(), actor.digest ?? null])).status, "closed");
  }
});

test("ownership, expiry, proof and anonymous privileges protect both scoring and feedback", async () => {
  const owner = guest();
  const outsider = guest();
  const { round } = await fixture(owner);
  const { round: privateRound } = await fixture(alice);
  assert.equal(await claim(outsider, round), null);
  assert.equal(await claim(alice, round), null);
  assert.equal(await claim(owner, privateRound), null);
  assert.equal(await claim(bob, privateRound), null);
  await assert.rejects(claim({ ...alice, proof: undefined }, privateRound), { code: "42501" });
  await assert.rejects(claim({ ...alice, proof: "0".repeat(64) }, privateRound), { code: "42501" });
  await assert.rejects(claim({ role: "anon" }, round), { code: "42501" });
  await assert.rejects(as(alice, "select * from shadowbox_scoring.claims"), { code: "42501" });
  await assert.rejects(as(alice, "select * from public.metrics"), { code: "42501" });
  const lease = randomUUID();
  await claim(owner, round, lease);
  const { score } = await finish(owner, round, lease);
  for (const noAccess of [alice, outsider]) assert.equal(await feedback(noAccess, score.metricsId), null);
  await assert.rejects(feedback(owner, score.metricsId, 6), { code: "22023" });
  assert.equal((await metric(score.metricsId)).more_prepared, null);
  const expired = guest();
  const { round: expiredRound } = await fixture(expired, true, true);
  const { rows: [{ id: expiredMetric }] } = await pool.query(`insert into public.metrics (case_type,round_index,clarity)
    values ('LTB_T6',1,67) returning id`);
  await pool.query(`update public.rounds set clarity=67, checks=$1, highlights=$2, metrics_id=$3 where id=$4`,
    [result.checks, JSON.stringify(result.highlights), expiredMetric, expiredRound]);
  assert.equal(await claim(expired, expiredRound), null);
  assert.equal(await finish(expired, expiredRound, lease), null);
  assert.equal(await feedback(expired, expiredMetric), null);
});

test("invalid checks and an insert failure roll back the complete score and permit a retry", async () => {
  const { round } = await fixture(alice);
  const lease = randomUUID();
  await claim(alice, round, lease);
  const before = await countMetrics();
  for (const points of [-1, 26, 1.5, "25"]) {
    await assert.rejects(finish(alice, round, lease, { ...result, checks: { ...result.checks, dates: points } }), { code: "22023" });
  }
  await pool.query(`create function public.sb55_fixture() returns trigger language plpgsql as $$
    begin raise exception 'Fictional save failure'; end $$;
    create trigger sb55_fixture before update of metrics_id on public.rounds
      for each row execute function public.sb55_fixture()`);
  try {
    await assert.rejects(finish(alice, round, lease), { code: "P0001" });
    assert.equal(await countMetrics(), before);
    assert.equal((await pool.query("select clarity from public.rounds where id=$1", [round])).rows[0].clarity, null);
  } finally {
    await pool.query("drop trigger sb55_fixture on public.rounds; drop function public.sb55_fixture()");
  }
  assert.deepEqual(await finish(alice, round, lease, null), { status: "released" });
  const retry = randomUUID();
  assert.equal((await claim(alice, round, retry)).status, "ready");
  assert.equal((await finish(alice, round, retry)).status, "saved");
  assert.equal(await countMetrics(), before + 1);
});
