// Real PostgreSQL with fixture roles and JWT claims. Use a fresh local cluster.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { readCase, replaceTimeline } from "../case-timeline.ts";
import seed from "../../sample/seed.json" with { type: "json" };

const socket = process.env.SB30_PG_SOCKET;
const driver = process.env.SB30_PG_DRIVER;
if (!socket || !isAbsolute(socket) || !/\/shadowbox-sb30\.\w+\/socket$/.test(socket) ||
  !driver || !isAbsolute(driver)) {
  throw new Error("Set the private PostgreSQL socket and pg driver. See db/case-timeline.md.");
}
const { default: { Pool } } = await import(pathToFileURL(driver));
const pool = new Pool({ host: socket, database: "postgres", user: "sb30_test_admin", port: 5432 });
const schemaDir = new URL("../../migrations/", import.meta.url);
const roles = new Set(["anon", "authenticated", "service_role", "sb30_migration_owner"]);

async function as(role, sql, args = [], subject) {
  assert(roles.has(role));
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`set local role ${role}`);
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: subject })]);
    const result = await client.query(sql, args);
    await client.query("commit");
    return result.rows;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

const rpc = async (role, sql, args, subject) => (await as(role, sql, args, subject))[0].result;
const proof = randomBytes(32).toString("hex");
const listOwned = (subject) => rpc("authenticated", "select public.list_owned_cases() as result", [], subject);
const createOwned = (subject, consent = true, writeProof = proof) => rpc("authenticated",
  "select public.create_owned_case('LTB_T6', 'Fictional new case', $1, '2099-04-12', $2, $3) as result",
  [consent, { fileNumber: "123456789", tenantName: "Fictional Tenant" }, writeProof], subject);
const editOwned = (subject, caseId, changes, writeProof = proof) => rpc("authenticated",
  "select public.edit_owned_case($1, $2, $3) as result", [caseId, changes, writeProof], subject);
const replaceWithProof = (jwt, { case_id, events }, writeProof) => rpc("authenticated",
  "select public.replace_case_timeline($1, $2, p_proof => $3) as result",
  [case_id, JSON.stringify(events), writeProof], jwt);
const transport = {
  readAsUser: (jwt, { case_id }) => rpc("authenticated", "select public.read_case_snapshot($1) as result", [case_id], jwt),
  readAsGuest: ({ case_id, token_digest }) => rpc("service_role", "select public.read_case_snapshot($1, $2) as result", [case_id, token_digest]),
  replaceAsGuest: ({ case_id, token_digest, events }) => rpc("service_role",
    "select public.replace_case_timeline($1, $2, token_digest => $3) as result", [case_id, JSON.stringify(events), token_digest]),
  replaceAsUser: (jwt, args) => replaceWithProof(jwt, args, proof),
  sampleExhibitFile: (number) => seed.exhibits.find((exhibit) => exhibit.number === number)?.file,
};

const guestAccess = () => ({ kind: "guest", token: randomBytes(32).toString("base64url") });
const digest = (access) => `\\x${createHash("sha256").update(access.token).digest("hex")}`;
const alice = { kind: "signed-in", jwt: "fictional-alice" };
const blake = { kind: "signed-in", jwt: "fictional-blake" };
let signedIn;

async function guestCase() {
  const access = guestAccess();
  const { sampleCaseId: id } = await rpc("service_role", "select public.create_sample_guest($1, $2) as result", [digest(access), seed]);
  return { access, id };
}

before(async () => {
  const { rows: [settings] } = await pool.query(`select current_setting('server_version_num') as version,
    current_setting('listen_addresses') as listen, current_setting('server_encoding') as encoding,
    to_regclass('public.cases') as existing_cases`);
  assert.deepEqual([settings.version.slice(0, 2), settings.listen, settings.encoding, settings.existing_cases], ["17", "", "UTF8", null]);
  await pool.query(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create role sb30_migration_owner nologin;
    grant create on database postgres to sb30_migration_owner;
    grant create on schema public to sb30_migration_owner;
    create schema auth;
    create function auth.uid() returns text language sql stable set search_path = '' as $$
      select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
    $$;
    grant usage on schema auth to anon, authenticated, service_role, sb30_migration_owner;
  `);
  const files = (await readdir(schemaDir)).filter((file) => /^\d{14}_\w+\.sql$/.test(file)).sort();
  for (const file of files) await as("sb30_migration_owner", await readFile(new URL(file, schemaDir), "utf8"));
  await as("sb30_migration_owner", "insert into private.write_proof (hash) values ($1)", [createHash("sha256").update(proof).digest()]);
  [signedIn] = await as("service_role", `insert into public.cases (user_id, type, title, hearing_date, details, consent_at)
    values ($1, 'LTB_T6', 'Fictional case', '2099-06-01', '{"fileNumber":"SAMPLE","privateKey":"fixture"}', statement_timestamp()) returning id`, [alice.jwt]);
});

after(async () => pool.end());

const event = { date: "2026-12-02", what: "Tenant follow-up", source: "user", approved: true, exhibitNumber: 2 };

test("guest reads return the exact CaseRes shape, chronological seed and static exhibit files", async () => {
  const guest = await guestCase();
  const response = await readCase(transport, guest.access, guest.id);
  assert.equal(response.status, 200);
  const { id, deleteAfter, canExtendDelete, exhibits, timeline, rounds, ...sampleCase } = response.body;
  assert.equal(id, guest.id);
  assert.equal(new Date(deleteAfter).toISOString(), deleteAfter);
  assert.equal(canExtendDelete, false);
  assert.deepEqual(sampleCase, seed.case);
  assert.deepEqual(exhibits.map(({ id, ...exhibit }) => exhibit), seed.exhibits.map(({ number, title, date, file }) => ({
    number, title, date, status: "read", fileUrl: file,
    contentType: file.endsWith(".png") ? "image/png" : file.endsWith(".jpg") ? "image/jpeg" : "application/pdf",
  })));
  assert.deepEqual(timeline.map(({ id, ...event }) => event), seed.events.map((event) => ({ ...event, source: "ai", approved: false })));
  assert.deepEqual(rounds, []);
});

test("signed-in reads use RLS and project only API fields, including zero clarity", async () => {
  const [exhibit] = await as("service_role", "insert into public.exhibits (case_id, title) values ($1, 'Signed-in exhibit') returning id", [signedIn.id]);
  await as("service_role", "update public.exhibits set s3_key = $1, masked_text = 'Fixture private text' where id = $2",
    [`cases/${alice.jwt}/${signedIn.id}/exhibits/${exhibit.id}.pdf`, exhibit.id]);
  const [metric] = await as("service_role", "insert into public.metrics (case_type, round_index, clarity) values ('LTB_T6', 1, 0) returning id");
  const [later] = await as("service_role", "insert into public.rounds (case_id, mode) values ($1, 'typed') returning id, started_at", [signedIn.id]);
  const { rows: [earlier] } = await pool.query(`insert into public.rounds
    (case_id, mode, started_at, closed_at, clarity, checks, highlights, metrics_id)
    values ($1, 'typed', '2026-01-01T00:00:00Z', '2026-01-01T00:01:00Z', 0,
      '{"dates":0,"exhibits":0,"answers":0,"time":0}', '[]', $2) returning id, started_at`, [signedIn.id, metric.id]);

  const read = await readCase(transport, alice, signedIn.id);
  assert.equal(read.status, 200);
  assert.deepEqual(read.body.details, { fileNumber: "SAMPLE" });
  assert.equal(read.body.canExtendDelete, true);
  assert.deepEqual(read.body.exhibits, [{ id: exhibit.id, number: 1, title: "Signed-in exhibit", status: "uploaded" }]);
  assert.deepEqual(read.body.rounds, [
    { id: earlier.id, startedAt: earlier.started_at.toISOString(), clarity: 0, checks: { dates: 0, exhibits: 0, answers: 0, time: 0 } },
    { id: later.id, startedAt: later.started_at.toISOString() },
  ]);
  assert.equal((await readCase(transport, blake, signedIn.id)).status, 404);
  assert.equal(await rpc("service_role", "select public.read_case_snapshot($1) as result", [signedIn.id]), null);
});

test("guest reads and writes deny cross-case, signed-in and expired access", async () => {
  const first = await guestCase();
  const second = await guestCase();
  const expiredAccess = guestAccess();
  const { rows: [expired] } = await pool.query(`insert into public.cases (user_id, guest_token_hash, type, title, created_at)
    values (null, $1, 'LTB_T6', 'Expired sample', statement_timestamp() - interval '24 hours') returning id`, [digest(expiredAccess)]);
  assert.equal((await readCase(transport, alice, first.id)).status, 404);
  for (const [access, targetId] of [[first.access, second.id], [first.access, signedIn.id], [expiredAccess, expired.id], [first.access, randomUUID()]]) {
    assert.equal((await readCase(transport, access, targetId)).status, 404);
    assert.equal((await replaceTimeline(transport, access, targetId, { events: [] })).status, 404);
  }
  assert.equal((await readCase(transport, second.access, second.id)).body.timeline.length, 7);
});

test("guest replacement stores masked text, preserves approvals and accepts an empty timeline", async () => {
  const guest = await guestCase();
  const reversed = [event, { date: "2026-11-03", what: "Account number is 12345678. Exhibit 2 cost $148.20.", source: "ai", approved: false }];
  const saved = await replaceTimeline(transport, guest.access, guest.id, { events: reversed });
  assert.equal(saved.status, 200);
  const { timeline } = saved.body;
  assert.deepEqual(timeline.map(({ id, ...item }) => item), [
    { ...reversed[1], what: "Account number is [hidden]. Exhibit 2 cost $148.20." }, event,
  ]);
  const { rows } = await pool.query("select what, approved from public.events where case_id = $1 order by event_date", [guest.id]);
  assert.deepEqual(rows, timeline.map(({ what, approved }) => ({ what, approved })));
  assert.deepEqual((await readCase(transport, guest.access, guest.id)).body.timeline, timeline);
  assert.deepEqual(await replaceTimeline(transport, guest.access, guest.id, { events: [] }), { status: 200, body: { timeline: [] } });
  assert.deepEqual((await readCase(transport, guest.access, guest.id)).body.timeline, []);
});

test("malformed and cross-case exhibits or a failed database insert leave every original event intact", async () => {
  const guest = await guestCase();
  const other = await guestCase();
  const [{ number, id }] = await as("service_role", "insert into public.exhibits (case_id, title) values ($1, 'Extra exhibit') returning number, id", [other.id]);
  const original = (await readCase(transport, guest.access, guest.id)).body.timeline;
  assert.equal((await replaceTimeline(transport, guest.access, guest.id, { events: [event, { ...event, exhibitNumber: number }] })).status, 400);
  assert.equal((await replaceTimeline(transport, guest.access, guest.id, { events: [event, { ...event, exhibitId: id }] })).status, 400);
  assert.equal((await replaceTimeline(transport, guest.access, guest.id, { events: [event, { ...event, date: "2026-11-31" }] })).status, 400);
  await assert.rejects(transport.replaceAsGuest({ case_id: guest.id, token_digest: digest(guest.access), events: [event, { ...event, source: "invalid" }] }), { code: "23514" });
  assert.deepEqual((await readCase(transport, guest.access, guest.id)).body.timeline, original);
});

test("concurrent replacements leave one complete timeline", async () => {
  const guest = await guestCase();
  const inputs = ["First request", "Second request"].map((label) => ({ events: [
    { ...event, what: `${label} A` }, { ...event, what: `${label} B`, date: "2026-12-03" },
  ] }));
  const results = await Promise.all(inputs.map((input) => replaceTimeline(transport, guest.access, guest.id, input)));
  assert.ok(results.every((result) => result.status === 200 && result.body.timeline.length === 2));
  const final = (await readCase(transport, guest.access, guest.id)).body.timeline;
  assert.ok(results.some((result) => JSON.stringify(result.body.timeline) === JSON.stringify(final)));
});

test("only a valid proof and the owner can replace a signed-in timeline", async () => {
  const guest = await guestCase();
  await assert.rejects(as("anon", "select public.replace_case_timeline($1, $2)", [guest.id, "[]"]), { code: "42501" });
  assert.equal(await replaceWithProof(alice.jwt, { case_id: guest.id, events: [] }, proof), null);
  const req = { events: [{ date: event.date, source: event.source, approved: event.approved, what: "Bank account number is 12345678." }] };
  for (const badProof of [null, randomBytes(32).toString("hex")]) {
    await assert.rejects(replaceWithProof(alice.jwt, { case_id: signedIn.id, ...req }, badProof), { code: "42501" });
  }
  assert.equal((await replaceTimeline(transport, blake, signedIn.id, req)).status, 404);
  const saved = await replaceTimeline(transport, alice, signedIn.id, req);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.timeline[0].what, "Bank account number is [hidden].");
  assert.deepEqual(await as("authenticated", "delete from public.events where case_id = $1 returning id",
    [signedIn.id], alice.jwt), []);
  assert.deepEqual((await readCase(transport, alice, signedIn.id)).body.timeline, saved.body.timeline);
  await assert.rejects(as("anon", "select public.read_case_snapshot($1)", [guest.id]), { code: "42501" });
});

test("case creation requires consent and D77 and takes its owner and deadline from PostgreSQL", async () => {
  const subject = "fictional-case-creator";
  assert.deepEqual(await listOwned(subject), { cases: [] });
  await assert.rejects(createOwned(subject, false), { code: "22023" });
  await assert.rejects(createOwned(subject, null), { code: "22023" });
  for (const invalidProof of [null, "0".repeat(64)]) {
    await assert.rejects(createOwned(subject, true, invalidProof), { code: "42501" });
  }
  await assert.rejects(as("authenticated", `insert into public.cases (type, title, consent_at)
    values ('LTB_T6', 'Direct case', statement_timestamp())`, [], subject), { code: "42501" });
  const created = await createOwned(subject);
  const { rows: [stored] } = await pool.query(`select user_id, guest_token_hash, consent_at = created_at as consent_recorded,
    delete_after = created_at + interval '720 hours' as default_retention
    from public.cases where id = $1`, [created.id]);
  assert.deepEqual(stored, { user_id: subject, guest_token_hash: null, consent_recorded: true, default_retention: true });
  assert.deepEqual(created, {
    id: created.id, type: "LTB_T6", title: "Fictional new case", hearingDate: "2099-04-12",
    details: { fileNumber: "123456789", tenantName: "Fictional Tenant" },
    deleteAfter: created.deleteAfter, canExtendDelete: true,
  });
  assert.deepEqual(await listOwned(subject), { cases: [{ ...created, roundCount: 0 }] });
});

test("the case list has only active owned cases and the last saved Clarity including zero", async () => {
  const subject = "fictional-case-list-owner";
  const other = await createOwned(blake.jwt);
  const guest = await guestCase();
  const created = await createOwned(subject);
  const { rows: [{ id: expired }] } = await pool.query(`insert into public.cases
    (user_id, type, title, consent_at, created_at) values ($1, 'LTB_T6', 'Expired case',
      statement_timestamp(), statement_timestamp() - interval '31 days') returning id`, [subject]);
  await pool.query(`insert into public.rounds (case_id, mode, started_at) values
    ($1, 'typed', '2026-08-03T00:00Z'), ($2, 'typed', '2026-08-04T00:00Z')`, [created.id, other.id]);
  for (const [started, clarity] of [["2026-08-01T00:00Z", 87], ["2026-08-02T00:00Z", 0]]) {
    const [metric] = await as("service_role", `insert into public.metrics (case_type, round_index, clarity)
      values ('LTB_T6', 1, $1) returning id`, [clarity]);
    await pool.query(`insert into public.rounds (case_id, mode, started_at, closed_at, clarity, checks, highlights, metrics_id)
      values ($1, 'typed', $2, $2, $3, '{"dates":0,"exhibits":0,"answers":0,"time":0}', '[]', $4)`,
    [created.id, started, clarity, metric.id]);
  }
  assert.deepEqual(await listOwned(subject), { cases: [{ ...created, roundCount: 3, lastClarity: 0 }] });
  for (const id of [expired, other.id, guest.id]) assert.equal(await editOwned(subject, id, { title: "Denied" }), null);
  for (const role of ["anon", "service_role"]) {
    await assert.rejects(as(role, "select public.list_owned_cases()"), { code: "42501" });
    await assert.rejects(as(role, "select public.create_owned_case('LTB_T6','Denied',true,null,'{}',$1)", [proof]), { code: "42501" });
    await assert.rejects(as(role, "select public.edit_owned_case($1,'{}',$2)", [created.id, proof]), { code: "42501" });
  }
});

test("case edits keep the owner and retention, clear optional fields and preserve disjoint concurrent edits", async () => {
  const subject = "fictional-case-editor";
  const created = await createOwned(subject);
  for (const invalidProof of [null, "0".repeat(64)]) {
    await assert.rejects(editOwned(subject, created.id, { notes: "Denied" }, invalidProof), { code: "42501" });
  }
  for (const changes of [{ userId: blake.jwt }, { extendDelete: true }]) {
    await assert.rejects(editOwned(subject, created.id, changes), { code: "22023" });
  }
  assert.deepEqual(await as("authenticated", "update public.cases set title = 'Direct edit' where id = $1 returning id",
    [created.id], subject), []);
  await Promise.all([
    editOwned(subject, created.id, { title: "Updated title", hearingDate: null }),
    editOwned(subject, created.id, { details: { unitAddress: "12 Fictional Lane" }, notes: "" }),
  ]);
  const { cases } = await listOwned(subject);
  assert.deepEqual(cases, [{
    id: created.id, type: "LTB_T6", title: "Updated title", details: { unitAddress: "12 Fictional Lane" },
    notes: "", deleteAfter: created.deleteAfter, canExtendDelete: false, roundCount: 0,
  }]);
  const { rows: [stored] } = await pool.query("select user_id, retention_extended from public.cases where id = $1", [created.id]);
  assert.deepEqual(stored, { user_id: subject, retention_extended: false });
});

const uploadDigest = (text = randomUUID()) => createHash("sha256").update(text).digest("base64");
const reserveEvidence = (subject, caseId, sha = uploadDigest(), authorization = proof, type = "application/pdf", bytes = 120) =>
  rpc("authenticated", "select public.reserve_evidence_upload($1, $2, $3, $4, $5) as result", [caseId, type, bytes, sha, authorization], subject);
const claimEvidence = (subject, id, lease, authorization = proof) =>
  rpc("authenticated", "select public.claim_evidence_read($1, $2, $3) as result", [id, lease, authorization], subject);
const finishEvidence = (subject, id, lease, result, failure = null) =>
  rpc("authenticated", "select public.finish_evidence_read($1, $2, $3, $4, $5) as result", [id, lease, proof, result, failure], subject);

test("concurrent evidence reservations enforce the ten-file boundary, use unique numbers and replay the same digest", async () => {
  const target = await createOwned(alice.jwt);
  const same = uploadDigest();
  const replay = await Promise.all(Array.from({ length: 4 }, () => reserveEvidence(alice.jwt, target.id, same)));
  assert.equal(new Set(replay.map(({ exhibitId }) => exhibitId)).size, 1);
  const allocations = await Promise.all(Array.from({ length: 14 }, () => reserveEvidence(alice.jwt, target.id)));
  assert.equal(allocations.filter(({ status }) => status === "full").length, 5);
  const numbers = [replay[0], ...allocations.filter(({ status }) => status === "reserved")].map(({ exhibitNumber }) => exhibitNumber);
  assert.deepEqual(numbers.sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(await reserveEvidence(alice.jwt, target.id, same), replay[0]);
  assert.deepEqual(await reserveEvidence(alice.jwt, target.id, same, proof, "image/png"), { status: "mismatch" });
  const other = await createOwned(blake.jwt);
  assert.equal((await reserveEvidence(blake.jwt, other.id, same)).exhibitNumber, 1);
});

test("evidence requires ownership, consent, a live signed-in case and D77 proof, and raw keys remain private", async () => {
  const target = await createOwned(alice.jwt);
  const allocation = await reserveEvidence(alice.jwt, target.id);
  const id = allocation.exhibitId;
  const { rows: [record] } = await pool.query("select s3_key from public.exhibits where id = $1", [id]);
  assert.equal(record.s3_key, `cases/${alice.jwt}/${target.id}/exhibits/${id}.pdf`);
  assert.equal(await reserveEvidence(blake.jwt, target.id), null);
  assert.equal(await claimEvidence(blake.jwt, id, randomUUID()), null);
  assert.equal(await finishEvidence(blake.jwt, id, randomUUID(), null, "network"), null);
  for (const badProof of [null, "fixture-wrong-proof"]) {
    await assert.rejects(reserveEvidence(alice.jwt, target.id, uploadDigest(), badProof), { code: "42501" });
    await assert.rejects(claimEvidence(alice.jwt, id, randomUUID(), badProof), { code: "42501" });
  }
  for (const role of ["anon", "service_role"]) {
    await assert.rejects(as(role, "select public.claim_evidence_read($1, $2, $3)", [id, randomUUID(), proof]), { code: "42501" });
  }
  await assert.rejects(as("authenticated", "select s3_key from public.exhibits where id = $1", [id], alice.jwt), { code: "42501" });
  assert.deepEqual(await as("authenticated", "update public.exhibits set fail_reason = 'network' where id = $1 returning id", [id], alice.jwt), []);
  const fixtureGuest = await guestCase();
  assert.equal(await reserveEvidence(alice.jwt, fixtureGuest.id), null);
  const { rows: [expired] } = await pool.query(`insert into public.cases (user_id, type, title, consent_at, created_at)
    values ($1, 'LTB_T6', 'Expired fixture', statement_timestamp(), statement_timestamp() - interval '31 days') returning id`, [alice.jwt]);
  assert.equal(await reserveEvidence(alice.jwt, expired.id), null);
});

test("evidence leases serialize reads and roll back failed finalization without touching manual or approved events", async () => {
  const target = await createOwned(alice.jwt);
  const allocation = await reserveEvidence(alice.jwt, target.id);
  const id = allocation.exhibitId;
  const { timeline: [manual] } = (await replaceTimeline(transport, alice, target.id, {
    events: [{ date: "2026-11-17", what: "Edited manually.", source: "user", exhibitNumber: 1, approved: true }],
  })).body;
  const leases = Array.from({ length: 5 }, randomUUID);
  const claims = await Promise.all(leases.map((lease) => claimEvidence(alice.jwt, id, lease)));
  assert.equal(claims.filter(({ status }) => status === "pending").length, 4);
  const lease = leases[claims.findIndex(({ status }) => status === "ready")];
  assert(lease);
  const valid = {
    title: "Fictional evidence", date: "2026-11-17", summary: "Fictional description", maskedText: "Account: [hidden]",
    events: [{ date: "2026-11-16", what: "Tenant wrote a note." }, { date: "2026-11-17", what: manual.what }],
  };
  assert.deepEqual(await finishEvidence(alice.jwt, id, randomUUID(), valid), { status: "pending" });
  await assert.rejects(finishEvidence(alice.jwt, id, lease, { ...valid, events: [{ date: "2026-02-30", what: "Invalid date." }] }), { code: "22008" });
  const before = (await readCase(transport, alice, target.id)).body;
  assert.equal(before.exhibits[0].status, "uploaded");
  assert.deepEqual(before.timeline, [manual]);
  const failed = await finishEvidence(alice.jwt, id, lease, null, "too_many_pages");
  assert.equal(failed.read.exhibit.failReason, "too_many_pages");
  const retry = randomUUID();
  assert.equal((await claimEvidence(alice.jwt, id, retry)).status, "ready");
  const saved = await finishEvidence(alice.jwt, id, retry, { ...valid, events: [...valid.events, valid.events[0]] });
  assert.equal(saved.status, "read");
  assert.equal(saved.read.exhibit.contentType, "application/pdf");
  assert.equal(saved.read.exhibit.failReason, undefined);
  assert.deepEqual(saved.read.events.map(({ approved, source, what }) => ({ approved, source, what })), [
    { approved: false, source: "ai", what: valid.events[0].what }, { approved: true, source: "user", what: manual.what },
  ]);
  assert.deepEqual(await claimEvidence(alice.jwt, id, randomUUID()), saved);
  assert.deepEqual(await finishEvidence(alice.jwt, id, retry, valid), saved);
  assert.equal((await readCase(transport, alice, target.id)).body.timeline.length, 2);
});

test("adding evidence suggestions keeps the existing timeline within the approval limit", async () => {
  const target = await createOwned(alice.jwt);
  const { exhibitId } = await reserveEvidence(alice.jwt, target.id);
  await replaceTimeline(transport, alice, target.id, {
    events: Array.from({ length: 199 }, (_, i) => ({
      date: "2026-11-16", what: `Fictional manual entry ${i + 1}.`, source: "user", approved: true,
    })),
  });
  const lease = randomUUID();
  assert.equal((await claimEvidence(alice.jwt, exhibitId, lease)).status, "ready");
  const result = await finishEvidence(alice.jwt, exhibitId, lease, {
    title: "Fictional evidence", summary: "Fictional description", maskedText: "",
    events: [{ date: "2026-11-24", what: "Later suggestion." }, { date: "2026-11-23", what: "Earlier suggestion." }],
  });
  assert.equal(result.read.events.length, 1);
  assert.equal(result.read.events[0].what, "Earlier suggestion.");
  const { timeline } = (await readCase(transport, alice, target.id)).body;
  assert.equal(timeline.length, 200);
  assert.equal(timeline.filter(({ approved }) => approved).length, 199);
});
