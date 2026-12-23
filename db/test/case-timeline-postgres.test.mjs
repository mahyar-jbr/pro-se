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

async function asTransaction(client, role, subject, run) {
  assert(roles.has(role));
  try {
    await client.query("begin");
    await client.query(`set local role ${role}`);
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: subject })]);
    const result = await run(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

async function as(role, sql, args = [], subject) {
  const client = await pool.connect();
  try {
    const result = await asTransaction(client, role, subject, (transaction) => transaction.query(sql, args));
    return result.rows;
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

// One day's events, in an order that neither their words nor a random ID would give.
const sameDay = ["Plum", "Fig", "Apple", "Quince", "Cherry", "Lime", "Damson", "Olive", "Kiwi", "Mango"].map((name) => `Note ${name}.`);
const older = [1, 2].map(() => ({ id: undefined, access: guestAccess() }));

/** Two timelines from before events had an order of their own (SB-134), with their rows stored in turns. */
async function savedBeforeTheOrder() {
  for (const saved of older) {
    ({ rows: [{ id: saved.id }] } = await pool.query(`insert into public.cases (guest_token_hash, type, title)
      values ($1, 'LTB_T6', 'Fictional older case') returning id`, [digest(saved.access)]));
  }
  for (const what of sameDay) for (const { id } of older) {
    await pool.query("insert into public.events (case_id, event_date, what, source) values ($1, '2026-11-16', $2, 'user')", [id, what]);
  }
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
  for (const file of files) {
    if (file.endsWith("_keep_event_order_and_refuse_closing_rounds.sql")) await savedBeforeTheOrder();
    await as("sb30_migration_owner", await readFile(new URL(file, schemaDir), "utf8"));
  }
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
  for (const changes of [{ userId: blake.jwt }, { extendDelete: false }]) {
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

test("a Small Claims case runs on the real routes from create to score and into its pack", async () => {
  const { signedInRoutes } = await import("../../api/test/fixtures/sb106-native-routes.mjs");
  const { send, packText } = await signedInRoutes({ rpc, subject: "fictional-plaintiff", proof });
  const names = { plaintiffName: "Sam Rivera Design", defendantName: "Example Renovations Inc." };
  const details = { fileNumber: "SC-25-00012345-0000", ...names };
  const created = await send("POST", "/cases", { type: "SMALL_CLAIMS", title: "Unpaid kitchen invoice", consent: true, details: names });
  assert.deepEqual(created.details, names);
  assert.deepEqual((await send("PATCH", `/cases/${created.id}`, { details })).details, details);
  assert.deepEqual((await send("GET", "/cases")).cases.map((item) => item.details), [details]);
  await send("PUT", `/cases/${created.id}/timeline`, { events: [
    { date: "2026-09-14", what: "I finished the kitchen work and sent the invoice.", source: "user", approved: true },
    { date: "2026-09-20", what: "They paid a part with SC-30-56930902-5904.", source: "user", approved: true },
  ] });
  await send("PATCH", `/cases/${created.id}`, { notes: "My SIN is SC-04-64542-86." });

  const { roundId, ...opening } = await send("POST", "/rounds", { caseId: created.id, mode: "typed" });
  const replies = [...opening.replies];
  for (let step = opening; !step.roundDone;) {
    step = await send("POST", "/turn", { roundId, clientTurnId: randomUUID(), text: step.next.turn === "question"
      ? "When did you read the invoice?" : "I finished the work on September 14, 2026. My SIN is SC-04-64542-86." });
    replies.push(...step.replies);
  }
  // This claim number adds up like a card's, so the roll call leaves it out. Its own field and the pack keep it.
  assert.equal(replies[0].text, "Good morning. This is a Small Claims Court trial. Who is here for the plaintiff?");
  // This name comes from the hearing's own read of the case, after the opening.
  assert(replies.some(({ text }) => text === "Good morning, Your Honour. I'm the defendant, Example Renovations Inc."));
  assert.deepEqual(replies.filter(({ questionId }) => !questionId?.startsWith("sc.")), []);
  assert.equal(replies.at(-1).questionId, "sc.closing.end");

  const { clarity, metricsId } = await send("POST", "/score", { roundId });
  const { rows } = await pool.query("select case_type, clarity from public.metrics where id = $1", [metricsId]);
  assert.deepEqual(rows, [{ case_type: "SMALL_CLAIMS", clarity }]);
  const scored = await send("GET", `/cases/${created.id}`);
  assert.deepEqual([scored.details, scored.rounds.map((round) => round.clarity)], [details, [clarity]]);
  const text = await packText(created.id);
  assert(text.includes("Court Small Claims Court Plaintiff Sam Rivera Design Defendant Example Renovations Inc. " +
    "Claim number SC-25-00012345-0000 Practice so far 1 round"));
  assert.doesNotMatch(text, /LTB|Hearing-day/);
  // A SIN and a card written like claim numbers are hidden in the timeline, the notes and the turns, so in the pack too.
  assert(text.includes("They paid a part with SC-[hidden]."));
  assert(text.includes("My SIN is SC-[hidden]."));
  const { rows: said } = await pool.query("select text from public.turns where round_id = $1", [roundId]);
  assert(said.some((turn) => turn.text.endsWith("My SIN is SC-[hidden].")));
  assert.doesNotMatch(JSON.stringify([scored, said, text]), /04-64542-86|30-56930902-5904/);
});

const uploadDigest =(text = randomUUID()) => createHash("sha256").update(text).digest("base64");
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

test("events on the same day keep the order they were added in, in the case, the round and the pack", async () => {
  const [{ signedInRoutes }, { createAi }] = await Promise.all([
    import("../../api/test/fixtures/sb106-native-routes.mjs"), import("../../ai/src/index.ts")]);
  const subject = "fictional-same-day-owner";
  const ai = createAi();
  let heard;
  const { send, packText } = await signedInRoutes({ rpc, subject, proof,
    ai: { ...ai, openRound: (facts, options) => { heard = facts.events; return ai.openRound(facts, options); } } });
  const { id } = await send("POST", "/cases", { type: "LTB_T6", title: "Fictional same day", consent: true, details: {} });
  const { exhibitId } = await reserveEvidence(subject, id);
  const what = (events) => events.map((event) => event.what);
  const save = (events) => send("PUT", `/cases/${id}/timeline`, { events: events.map((event) => ({ source: "user", approved: true, ...event })) });
  const before = { date: "2026-11-03", what: "Note Before." }, after = { date: "2026-12-14", what: "Note After." };
  // Every third event names the exhibit, so they come through the join with it.
  const day = sameDay.map((text, i) => ({ date: "2026-11-16", what: text, ...(i % 3 ? {} : { exhibitNumber: 1 }) }));

  for (const events of [day, day.toReversed()]) {
    const { timeline } = await save([after, ...events, before]);
    const expected = [before.what, ...what(events), after.what];
    assert.deepEqual(what(timeline), expected);
    const read = (await send("GET", `/cases/${id}`)).timeline;
    assert.deepEqual(read, timeline);
    // The browser sends back what it was given.
    assert.deepEqual(what((await save(read.map(({ id: _, ...event }) => event))).timeline), expected);
  }
  const saved = [before.what, ...sameDay.toReversed(), after.what];
  await send("POST", "/rounds", { caseId: id, mode: "typed" });
  assert.deepEqual(what(heard), saved);
  const pack = await packText(id);
  assert.deepEqual(saved.map((text) => pack.indexOf(text)), saved.map((text) => pack.indexOf(text)).sort((a, b) => a - b));
  assert(saved.every((text) => pack.includes(text)));

  // A file's suggestions follow what's there, in the file's own order and without its repeats.
  const lease = randomUUID();
  assert.equal((await claimEvidence(subject, exhibitId, lease)).status, "ready");
  const found = ["Note Yew.", "Note Birch.", "Note Yew.", "Note Oak.", "Note Alder."].map((text) => ({ date: "2026-11-16", what: text }));
  const { read } = await finishEvidence(subject, exhibitId, lease, { title: "Fictional evidence", summary: "Fictional description",
    maskedText: "", events: [{ date: "2026-12-14", what: "Note Elm." }, ...found] });
  const added = ["Note Yew.", "Note Birch.", "Note Oak.", "Note Alder."];
  const ofFile = sameDay.toReversed().filter((_, i, { length }) => (length - 1 - i) % 3 === 0);
  assert.deepEqual(what(read.events), [...ofFile, ...added, "Note Elm."]);
  assert.deepEqual(what((await send("GET", `/cases/${id}`)).timeline), [...saved.slice(0, -1), ...added, after.what, "Note Elm."]);
});

test("the sample case and timelines saved before the change keep their order within a day", async () => {
  const access = guestAccess();
  const sample = { ...seed, events: seed.events.map((item) => ({ ...item, date: "2026-11-16" })) };
  const { sampleCaseId } = await rpc("service_role", "select public.create_sample_guest($1, $2) as result", [digest(access), sample]);
  assert.deepEqual((await readCase(transport, access, sampleCaseId)).body.timeline.map((item) => item.what), seed.events.map((item) => item.what));
  for (const { id: olderId, access: olderAccess } of older) {
    assert.deepEqual((await readCase(transport, olderAccess, olderId)).body.timeline.map((item) => item.what), sameDay);
    const { rows } = await pool.query("select added_seq from public.events where case_id = $1 order by 1", [olderId]);
    assert.deepEqual(rows.map((row) => row.added_seq), sameDay.map((_, i) => i + 1));
  }
});

test("an event's number counts only its own case, whatever other owners save in between", async () => {
  const note = (what) => ({ date: "2026-11-16", source: "user", approved: true, what });
  const save = (subject, id, ...words) => replaceWithProof(subject, { case_id: id, events: words.map(note) }, proof);
  // What an owner can read for themselves, with their own sign-in.
  const numbers = async (subject) => (await as("authenticated",
    "select added_seq, what from public.events order by added_seq", [], subject)).map((row) => `${row.added_seq} ${row.what}`);
  /** The same steps for each owner, and after each one whatever happens elsewhere. */
  const steps = async (subject, elsewhere) => {
    const { id } = await createOwned(subject);
    const { exhibitId } = await reserveEvidence(subject, id), lease = randomUUID(), seen = [];
    await claimEvidence(subject, exhibitId, lease);
    for (const step of [
      () => save(subject, id, "One.", "Two.", "Three."),
      () => finishEvidence(subject, exhibitId, lease, { title: "Fictional evidence", summary: "Fictional description",
        maskedText: "", events: [{ date: "2026-11-16", what: "Four." }, { date: "2026-11-15", what: "Five." }] }),
      () => assert.rejects(replaceWithProof(subject, { case_id: id, events: [note("Lost."), { ...note("Lost."), exhibitNumber: 9 }] }, proof)),
      () => save(subject, id, "Six.", "Seven."),
      () => save(subject, id),
      () => save(subject, id, "Eight."),
    ]) {
      await step();
      await elsewhere();
      seen.push(await numbers(subject));
    }
    return { id, seen };
  };

  const alone = await steps("fictional-quiet-owner", async () => {});
  assert.deepEqual(alone.seen, [["1 One.", "2 Two.", "3 Three."], ["1 One.", "2 Two.", "3 Three.", "4 Five.", "5 Four."],
    ["1 One.", "2 Two.", "3 Three.", "4 Five.", "5 Four."], ["1 Six.", "2 Seven."], [], ["1 Eight."]]);

  const { id: theirs } = await createOwned("fictional-busy-owner");
  const amongOthers = await steps("fictional-watched-owner", async () => {
    await Promise.all([save("fictional-busy-owner", theirs, ...sameDay), guestCase()]);
  });
  assert.deepEqual(amongOthers.seen, alone.seen);
  assert.deepEqual(await numbers("fictional-busy-owner"), sameDay.map((what, i) => `${i + 1} ${what}`));

  // Two writers that skip the case's lock can't give two events the same number.
  const writers = await Promise.all([pool.connect(), pool.connect()]);
  try {
    const [first, second] = writers.map((client) => (sql, ...args) => client.query(sql, args));
    const add = "insert into public.events (case_id, event_date, what, source) values ($1, '2026-11-16', 'Without the lock.', 'user')";
    await first("begin");
    await first(add, alone.id);
    const refused = assert.rejects(second(add, alone.id), { code: "23505" });
    await first("commit");
    await refused;
  } finally {
    writers.forEach((client) => client.release());
  }
  assert.deepEqual(await numbers("fictional-quiet-owner"), ["1 Eight.", "2 Without the lock."]);

  // Nobody can choose a number, with or without the API's proof.
  for (const role of ["authenticated", "service_role"]) {
    for (const sql of ["update public.events set added_seq = 99 where case_id = $1",
      "insert into public.events (case_id, event_date, what, source, added_seq) values ($1, '2026-11-16', 'Numbered by hand.', 'user', 99)"]) {
      await assert.rejects(as(role, `with proven as (select set_config('shadowbox.via_api', 'on', true)) ${sql}`, [alone.id], "fictional-quiet-owner"), { code: "42501" });
    }
  }
});

const beginDelete = (subject, caseId, writeProof = proof) => rpc("authenticated",
  "select public.begin_owned_case_deletion($1, $2) as result", [caseId, writeProof], subject);
const finishDelete = (subject, caseId, writeProof = proof) => rpc("authenticated",
  "select public.finish_owned_case_deletion($1, $2) as result", [caseId, writeProof], subject);

const reserveReplacement = (subject, target, id, request, sha, authorization = proof) => rpc("authenticated",
  "select public.reserve_evidence_replacement($1,$2,$3,'application/pdf',120,$4,$5) as result",
  [target, id, request, sha, authorization], subject);
const currentEvidence = (subject, id, lease, request) => rpc("authenticated",
  "select public.claim_current_evidence_read($1,$2,$3,$4) as result", [id, lease, proof, request], subject);
const finishCurrentEvidence = (subject, id, lease, object, result, failure = null) => rpc("authenticated",
  "select public.finish_current_evidence_read($1,$2,$3,$4,$5,$6) as result", [id, lease, proof, result, failure, object], subject);
const acceptsObject = (target, subject, key) => rpc("service_role",
  "select public.case_accepts_storage_object($1,$2,$3) as result", [target, subject, key]);
const retiredObjects = () => rpc("service_role", "select public.take_retired_evidence_objects() as result", []);

async function failedUpload(subject, reason = "unreadable") {
  const { id: target } = await createOwned(subject);
  const sha = uploadDigest();
  const { exhibitId: id } = await reserveEvidence(subject, target, sha);
  const lease = randomUUID();
  assert.equal((await claimEvidence(subject, id, lease)).status, "ready");
  assert.equal((await finishEvidence(subject, id, lease, null, reason)).status, "failed");
  return { target, id, sha, key: `cases/${subject}/${target}/exhibits/${id}.pdf` };
}

test("replacement uses the same full-case slot, preserves events and signs a new object generation", async () => {
  const { target, id, key } = await failedUpload(alice.jwt, "too_many_pages");
  for (let i = 0; i < 9; i++) assert.equal((await reserveEvidence(alice.jwt, target)).status, "reserved");
  const { rows: [event] } = await pool.query(`insert into public.events (case_id, event_date, what, exhibit_id, approved, source)
    values ($1,'2026-11-02','Approved fictional note',$2,true,'user') returning id`, [target, id]);
  const request = randomUUID();
  const sha = uploadDigest();
  const replace = () => reserveReplacement(alice.jwt, target, id, request, sha);
  const results = await Promise.all([replace(), replace(), replace()]);
  const [replacement] = results;
  assert.equal(replacement.exhibitId, id);
  assert.equal(replacement.exhibitNumber, 1);
  assert.notEqual(replacement.objectId, id);
  assert(results.every(({ objectId }) => objectId === replacement.objectId));
  assert.deepEqual(await reserveEvidence(alice.jwt, target, sha), { status: "mismatch" });
  assert.deepEqual(await claimEvidence(alice.jwt, id, randomUUID()), { status: "pending" });
  assert.equal(await acceptsObject(target, alice.jwt, key), false);
  assert.equal(await acceptsObject(target, alice.jwt, key.replace(id, replacement.objectId)), true);
  assert.deepEqual(await retiredObjects(), []);

  const lease = randomUUID();
  const work = await currentEvidence(alice.jwt, id, lease, request);
  assert.equal(work.objectId, replacement.objectId);
  assert.equal(work.sha256, sha);
  assert.deepEqual(await currentEvidence(alice.jwt, id, randomUUID(), request), { status: "pending" });
  const saved = await finishEvidence(alice.jwt, id, lease, {
    title: "Replacement", date: "2026-11-03", summary: "Fictional summary", maskedText: "[hidden]",
    events: [{ date: "2026-11-03", what: "New fictional suggestion" }],
  });
  assert.equal(saved.read.exhibit.id, id);
  assert.deepEqual(saved.read.events.map(({ id, exhibitNumber, approved }) => ({ id, exhibitNumber, approved })), [
    { id: event.id, exhibitNumber: 1, approved: true }, { id: saved.read.events[1].id, exhibitNumber: 1, approved: false },
  ]);
  assert.equal((await readCase(transport, alice, target)).body.exhibits.length, 10);
  assert.equal((await currentEvidence(alice.jwt, id, randomUUID(), request)).status, "read");
  assert.deepEqual(await rpc("authenticated", "select public.evidence_download_objects($1,$2) as result", [target, proof], alice.jwt),
    { [id]: replacement.objectId });
  assert.deepEqual(await reserveReplacement(alice.jwt, target, id, randomUUID(), uploadDigest()), { status: "conflict" });
});

test("replacement fences competing requests, failed reads and stale retries", async () => {
  const { target, id, sha } = await failedUpload(alice.jwt);
  const requests = [randomUUID(), randomUUID()];
  const results = await Promise.all(requests.map((request) => reserveReplacement(alice.jwt, target, id, request, uploadDigest())));
  assert.deepEqual(results.map(({ status }) => status).sort(), ["conflict", "reserved"]);
  const winnerIndex = results.findIndex(({ status }) => status === "reserved");
  const winning = requests[winnerIndex];
  assert.deepEqual(await reserveEvidence(alice.jwt, target, sha), { status: "mismatch" });
  assert.equal((await readCase(transport, alice, target)).body.exhibits.length, 1);
  const lease = randomUUID();
  assert.equal((await currentEvidence(alice.jwt, id, lease, winning)).status, "ready");
  assert.deepEqual(await reserveReplacement(alice.jwt, target, id, randomUUID(), uploadDigest()), { status: "conflict" });
  assert.equal((await finishCurrentEvidence(alice.jwt, id, lease, results[winnerIndex].objectId, null, "unreadable")).status, "failed");
  assert.equal((await currentEvidence(alice.jwt, id, randomUUID(), winning)).status, "failed");
  const retry = randomUUID();
  const another = await reserveReplacement(alice.jwt, target, id, retry, uploadDigest());
  assert.notEqual(another.objectId, results[winnerIndex].objectId);
  assert.deepEqual(await currentEvidence(alice.jwt, id, randomUUID(), winning), { status: "pending" });
  assert.deepEqual(await reserveReplacement(alice.jwt, target, id, winning, uploadDigest()), { status: "conflict" });
  assert.deepEqual(await finishEvidence(alice.jwt, id, lease, null, "network"), { status: "pending" });
  const newLease = randomUUID();
  assert.equal((await currentEvidence(alice.jwt, id, newLease, retry)).status, "ready");
  const read = { title: "Current generation", summary: "Fictional replacement", maskedText: "", events: [] };
  assert.equal((await finishCurrentEvidence(alice.jwt, id, newLease, another.objectId, read)).status, "read");
  assert.deepEqual(await finishCurrentEvidence(alice.jwt, id, lease, results[winnerIndex].objectId, read), { status: "pending" });
  assert.equal((await currentEvidence(alice.jwt, id, randomUUID(), retry)).read.exhibit.title, read.title);
});

test("replacement enforces proof, owner, case, eligibility and pending deletion boundaries", async () => {
  const { target, id, key } = await failedUpload(alice.jwt);
  const { target: other } = await failedUpload(alice.jwt, "network");
  const request = randomUUID();
  const sha = uploadDigest();
  assert.equal(await reserveReplacement(blake.jwt, target, id, request, sha), null);
  assert.equal(await reserveReplacement(alice.jwt, other, id, request, sha), null);
  for (const badProof of [null, "invalid"]) {
    await assert.rejects(reserveReplacement(alice.jwt, target, id, request, sha, badProof), { code: "42501" });
  }
  await assert.rejects(as("anon", "select public.reserve_evidence_replacement($1,$2,$3,'application/pdf',120,$4,$5)",
    [target, id, request, sha, proof]), { code: "42501" });
  await assert.rejects(as("authenticated", "select retired_key from shadowbox_evidence.replacements", [], alice.jwt), { code: "42501" });
  assert.deepEqual(await as("authenticated", "update public.exhibits set replacement_object_id = $2 where id = $1 returning id",
    [id, randomUUID()], alice.jwt), []);
  const { rows: [{ id: network }] } = await pool.query("select id from public.exhibits where case_id = $1", [other]);
  assert.deepEqual(await reserveReplacement(alice.jwt, other, network, request, sha), { status: "conflict" });
  const rollback = new Error("Abort the fixture reservation");
  const client = await pool.connect();
  try {
    await assert.rejects(asTransaction(client, "authenticated", alice.jwt, async (transaction) => {
      const result = await transaction.query("select public.reserve_evidence_replacement($1,$2,$3,'application/pdf',120,$4,$5) as result",
        [target, id, request, sha, proof]);
      assert.equal(result.rows[0].result.status, "reserved");
      throw rollback;
    }), (error) => error === rollback);
  } finally {
    client.release();
  }
  assert.equal(await acceptsObject(target, alice.jwt, key), true);
  assert.equal((await pool.query("select 1 from shadowbox_evidence.replacements where case_id = $1", [target])).rowCount, 0);
  const replacement = await reserveReplacement(alice.jwt, target, id, request, sha);
  assert.equal((await beginDelete(alice.jwt, target)).status, "waiting");
  assert.equal(await reserveReplacement(alice.jwt, target, id, request, sha), null);
  assert.equal(await currentEvidence(alice.jwt, id, randomUUID(), request), null);
  assert.equal(await rpc("authenticated", "select public.evidence_download_objects($1,$2) as result", [target, proof], alice.jwt), null);
  assert.equal(await acceptsObject(target, alice.jwt, `cases/${alice.jwt}/${target}/exhibits/${replacement.objectId}.pdf`), false);
});

test("retired objects become due in bounded retry batches and late events stay eligible for cleanup", async () => {
  const { target, id, key } = await failedUpload(alice.jwt);
  const first = await reserveReplacement(alice.jwt, target, id, randomUUID(), uploadDigest());
  assert.equal(await acceptsObject(target, alice.jwt, key), false);
  await assert.rejects(as("authenticated", "select public.take_retired_evidence_objects()", [], alice.jwt), { code: "42501" });
  await pool.query("update shadowbox_evidence.replacements set retry_after = statement_timestamp() - interval '1 second' where case_id = $1", [target]);
  const firstBatch = await retiredObjects();
  assert.deepEqual(firstBatch, [key]);
  assert.deepEqual(await retiredObjects(), []);
  await pool.query("update shadowbox_evidence.replacements set retry_after = statement_timestamp() - interval '1 second' where case_id = $1", [target]);
  assert.deepEqual(await retiredObjects(), [key]);
  for (let i = 0; i < 2; i++) await rpc("service_role", "select public.finish_retired_evidence_object($1) as result", [key]);
  assert.deepEqual(await retiredObjects(), []);
  assert.equal(await acceptsObject(target, alice.jwt, key), false);
  assert.equal(await acceptsObject(target, alice.jwt, key.replace(id, first.objectId)), true);
  await pool.query("delete from public.cases where id = $1", [target]);
  assert.equal((await pool.query("select 1 from shadowbox_evidence.replacements where case_id = $1", [target])).rowCount, 0);
  assert.equal(await acceptsObject(target, alice.jwt, key), false);

  const more = await Promise.all(Array.from({ length: 6 }, () => failedUpload(alice.jwt)));
  for (const fixture of more) {
    await reserveReplacement(alice.jwt, fixture.target, fixture.id, randomUUID(), uploadDigest());
  }
  await pool.query("update shadowbox_evidence.replacements set retry_after = statement_timestamp() where case_id = any($1::uuid[])",
    [more.map(({ target }) => target)]);
  const batches = await Promise.all([retiredObjects(), retiredObjects()]);
  assert.deepEqual(batches.map((batch) => batch.length).sort(), [1, 5]);
  assert.deepEqual(batches.flat().sort(), more.map(({ key }) => key).sort());
});

test("Hono and local S3-compatible storage replace a failed PDF and remove a delayed upload", {
  skip: !process.env.SB97_S3_ENDPOINT,
}, async () => {
  const { verifyEvidenceReplacementStorage } = await import("../../api/test/fixtures/sb97-native-storage.mjs");
  const { id } = await createOwned(alice.jwt);
  await verifyEvidenceReplacementStorage({ rpc, subject: alice.jwt, proof, caseId: id, endpoint: process.env.SB97_S3_ENDPOINT });
});

const emptyDeletionState = {
  deletion_requested_at: null,
  last_upload_reserved_at: null,
  deletion_receipt: null,
};
const deletionColumnUpdates = Object.entries({
  deletion_requested_at: "2099-01-02T00:00:00Z",
  last_upload_reserved_at: "2099-01-01T00:00:00Z",
  deletion_receipt: Buffer.alloc(32, 1),
});
const directCaseUpdate = (column) => `update public.cases set ${column} = $2 where id = $1 returning id`;

async function deletionState(id) {
  const { rows: [state] } = await pool.query(`select deletion_requested_at, last_upload_reserved_at, deletion_receipt
    from public.cases where id = $1`, [id]);
  return state;
}

test("case owners cannot directly update deletion or upload fields without D77 authorization", async () => {
  const { id } = await createOwned(alice.jwt);
  assert.deepEqual(await as("authenticated", "select id from public.cases where id = $1", [id], alice.jwt), [{ id }]);
  assert.deepEqual(await deletionState(id), emptyDeletionState);
  for (const [column, value] of deletionColumnUpdates) {
    const [grant] = await as("authenticated", `select
      has_column_privilege('public.cases', $1, 'update') as allowed`, [column], alice.jwt);
    assert.equal(grant.allowed, true, column);
    assert.deepEqual(await as("authenticated", directCaseUpdate(column), [id, value], alice.jwt), [], column);
  }
  await assert.rejects(beginDelete(alice.jwt, id, null), { code: "42501" });
  await assert.rejects(beginDelete(alice.jwt, id, "fixture-wrong-proof"), { code: "42501" });
  assert.deepEqual(await deletionState(id), emptyDeletionState);
});

test("anonymous and non-owner updates cannot change case deletion or upload fields", async () => {
  const { id } = await createOwned(alice.jwt);
  assert.equal((await reserveEvidence(alice.jwt, id)).status, "reserved");
  assert.equal((await beginDelete(alice.jwt, id)).status, "waiting");
  const saved = await deletionState(id);

  for (const [column, value] of deletionColumnUpdates) {
    assert.deepEqual(await as("authenticated", directCaseUpdate(column), [id, value], blake.jwt), [], column);
    await assert.rejects(as("anon", directCaseUpdate(column), [id, value]), { code: "42501" });
  }
  // With valid proof, the write transaction must still obey owner RLS.
  const client = await pool.connect();
  try {
    await asTransaction(client, "authenticated", blake.jwt, async (transaction) => {
      await transaction.query("select private.authorize_write($1)", [proof]);
      for (const [column, value] of deletionColumnUpdates) {
        const { rows } = await transaction.query(directCaseUpdate(column), [id, value]);
        assert.deepEqual(rows, [], column);
      }
    });
  } finally {
    client.release();
  }
  assert.equal(await beginDelete(blake.jwt, id), null);
  assert.deepEqual(await deletionState(id), saved);
});

test("owner-authorized upload and deletion RPCs persist the intended case fields", async () => {
  const { id } = await createOwned(alice.jwt);
  assert.deepEqual(await deletionState(id), emptyDeletionState);
  assert.equal((await reserveEvidence(alice.jwt, id)).status, "reserved");
  const reserved = await deletionState(id);
  assert(reserved.last_upload_reserved_at instanceof Date);
  assert.deepEqual(reserved, { ...emptyDeletionState, last_upload_reserved_at: reserved.last_upload_reserved_at });

  assert.equal((await beginDelete(alice.jwt, id)).status, "waiting");
  const deleting = await deletionState(id);
  assert(deleting.deletion_requested_at >= reserved.last_upload_reserved_at);
  assert.equal(deleting.deletion_receipt.length, 32);
  assert.deepEqual(deleting.last_upload_reserved_at, reserved.last_upload_reserved_at);
  assert.equal((await beginDelete(alice.jwt, id)).status, "waiting");
  assert.deepEqual(await deletionState(id), deleting);
});

test("a case waiting for its files to be deleted starts no round and takes no timeline, just like a deleted one", async () => {
  const { signedInRoutes } = await import("../../api/test/fixtures/sb106-native-routes.mjs");
  const subject = "fictional-closing-owner";
  const { send } = await signedInRoutes({ rpc, subject, proof });
  const { exhibitNumber: _, ...approved } = event;
  for (const type of ["LTB_T6", "SMALL_CLAIMS"]) for (const checked of [true, false]) {
    const { id } = await send("POST", "/cases", { type, title: "Fictional closing case", consent: true, details: {} });
    const events = [{ ...approved, approved: checked }];
    const open = (status) => send("POST", "/rounds", { caseId: id, mode: "typed" }, status);
    const save = (status) => send("PUT", `/cases/${id}/timeline`, { events }, status);
    const { timeline } = await save(200);
    const opened = await open(checked ? 200 : 400);
    if (!checked) assert.equal(opened.error.message, "Check your timeline first.");
    assert.equal((await reserveEvidence(subject, id)).status, "reserved");
    await send("DELETE", `/cases/${id}`, undefined, 409);
    const refused = [await open(404), await save(404)];

    // The case can still be read as it was, and deleting it can be tried again.
    assert.deepEqual((await send("GET", `/cases/${id}`)).timeline, timeline);
    await send("DELETE", `/cases/${id}`, undefined, 409);

    // Once the wait is over and the case is gone, the answers are the same.
    await pool.query("update public.cases set last_upload_reserved_at = statement_timestamp() - interval '7 minutes' where id = $1", [id]);
    assert.equal((await beginDelete(subject, id)).status, "ready");
    assert.deepEqual([await open(404), await save(404)], refused);
    assert.equal(await finishDelete(subject, id), true);
    assert.deepEqual([await open(404), await save(404)], refused);
  }
});

test("a timeline that arrives while its case's deletion is being saved changes nothing", async () => {
  const subject = "fictional-closing-saver", { id } = await createOwned(subject);
  const save = (what) => replaceWithProof(subject, { case_id: id, events: [{ date: event.date, source: "user", approved: true, what }] }, proof);
  assert.equal((await save("Before.")).timeline[0].what, "Before.");
  const deleting = await pool.connect();
  let waiting;
  try {
    await deleting.query("begin");
    await deleting.query("update public.cases set deletion_requested_at = clock_timestamp() where id = $1", [id]);
    waiting = save("Too late.");
    const blocked = async () => (await pool.query(`select 1 from pg_stat_activity
      where wait_event_type = 'Lock' and query like '%replace_case_timeline%'`)).rowCount;
    for (let i = 0; i < 300 && !(await blocked()); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(await blocked(), 1);
    await deleting.query("commit");
  } finally {
    deleting.release();
  }
  assert.equal(await waiting, null);
  const { rows } = await pool.query("select what from public.events where case_id = $1", [id]);
  assert.deepEqual(rows, [{ what: "Before." }]);
});

test("the D77 marker clears after commit and rollback on the same connection", async () => {
  const committed = await createOwned(alice.jwt);
  const rolledBack = await createOwned(alice.jwt);
  const client = await pool.connect();
  const rollback = new Error("Roll back the authorized fixture operation");
  const requestDeletion = async (transaction, id) => {
    const { rows: [{ result }] } = await transaction.query(
      "select public.begin_owned_case_deletion($1, $2) as result", [id, proof]);
    assert.equal(result.status, "ready");
    const { rows: [{ enabled }] } = await transaction.query("select current_setting('shadowbox.via_api', true) = 'on' as enabled");
    assert.equal(enabled, true);
  };
  const assertNoDirectUpdate = async (transaction, id) => {
    const { rows: [{ marker }] } = await transaction.query("select current_setting('shadowbox.via_api', true) as marker");
    assert.notEqual(marker, "on");
    for (const [column, value] of deletionColumnUpdates) {
      const { rows } = await transaction.query(directCaseUpdate(column), [id, value]);
      assert.deepEqual(rows, [], column);
    }
  };
  try {
    await asTransaction(client, "authenticated", alice.jwt, (transaction) => requestDeletion(transaction, committed.id));
    const saved = await deletionState(committed.id);
    assert(saved.deletion_requested_at instanceof Date);
    await asTransaction(client, "authenticated", alice.jwt, (transaction) => assertNoDirectUpdate(transaction, committed.id));
    assert.deepEqual(await deletionState(committed.id), saved);

    await assert.rejects(asTransaction(client, "authenticated", alice.jwt, async (transaction) => {
      await requestDeletion(transaction, rolledBack.id);
      throw rollback;
    }), (error) => error === rollback);
    await asTransaction(client, "authenticated", alice.jwt, (transaction) => assertNoDirectUpdate(transaction, rolledBack.id));
    assert.deepEqual(await deletionState(rolledBack.id), emptyDeletionState);
  } finally {
    client.release();
  }
});

test("one-time extension uses Toronto midnight or the sixty-day cap and rejects expired, guest and other-owned cases", async () => {
  const [eligible] = await as("service_role", `insert into public.cases (user_id, type, title, hearing_date, consent_at)
    values ($1, 'LTB_T6', 'Fictional extension', (statement_timestamp() at time zone 'America/Toronto')::date + 33, statement_timestamp()) returning id`, [alice.jwt]);
  const [ineligible] = await as("service_role", `insert into public.cases (user_id, type, title, consent_at)
    values ($1, 'LTB_T6', 'No hearing', statement_timestamp()) returning id`, [alice.jwt]);
  assert.equal(await editOwned(blake.jwt, eligible.id, { extendDelete: true }), null);
  assert.deepEqual(await editOwned(alice.jwt, ineligible.id, { extendDelete: true }), { ineligibleExtension: true });
  const attempts = await Promise.all([editOwned(alice.jwt, eligible.id, { extendDelete: true }),
    editOwned(alice.jwt, eligible.id, { extendDelete: true })]);
  const updated = attempts.find(({ id }) => id);
  assert.equal(attempts.filter(({ ineligibleExtension }) => ineligibleExtension).length, 1);
  const { rows: [expected] } = await pool.query(`select (hearing_date + 2)::timestamp at time zone 'America/Toronto' as deadline
    from public.cases where id = $1`, [eligible.id]);
  assert.equal(new Date(updated.deleteAfter).toISOString(), expected.deadline.toISOString());
  assert.equal(updated.canExtendDelete, false);

  const far = await createOwned(alice.jwt);
  const saved = await editOwned(alice.jwt, far.id, { extendDelete: true, notes: "Fictional note" });
  const { rows: [cap] } = await pool.query("select created_at + interval '1440 hours' as deadline from public.cases where id = $1", [far.id]);
  assert.equal(new Date(saved.deleteAfter).toISOString(), cap.deadline.toISOString());
  assert.equal(saved.notes, "Fictional note");
  const sampleCase = await guestCase();
  assert.equal(await editOwned(alice.jwt, sampleCase.id, { extendDelete: true }), null);
  const { rows: [expired] } = await pool.query(`insert into public.cases (user_id, type, title, consent_at, created_at)
    values ($1, 'LTB_T6', 'Expired extension', now(), now() - interval '31 days') returning id`, [alice.jwt]);
  assert.equal(await editOwned(alice.jwt, expired.id, { extendDelete: true }), null);
});

test("case deletion waits for forms and reads, closes uploads, cascades identifying rows and replays only for its owner", async () => {
  const target = await createOwned(alice.jwt);
  const { exhibitId } = await reserveEvidence(alice.jwt, target.id);
  const lease = randomUUID();
  assert.equal((await claimEvidence(alice.jwt, exhibitId, lease)).status, "ready");
  const [metric] = await as("service_role", "insert into public.metrics (case_type, round_index, clarity) values ('LTB_T6', 1, 90) returning id");
  await pool.query(`insert into public.rounds (case_id, mode, started_at, closed_at, clarity, checks, highlights, metrics_id)
    values ($1, 'typed', now(), now(), 90, '{"dates":25,"exhibits":25,"answers":25,"time":15}', '[]', $2)`, [target.id, metric.id]);

  assert.equal(await beginDelete(blake.jwt, target.id), null);
  assert.equal(await finishDelete(blake.jwt, target.id), false);
  await assert.rejects(beginDelete(alice.jwt, target.id, "0".repeat(64)), { code: "42501" });
  for (const role of ["anon", "service_role"]) {
    await assert.rejects(as(role, "select public.begin_owned_case_deletion($1, $2)", [target.id, proof]), { code: "42501" });
  }
  const waiting = await beginDelete(alice.jwt, target.id);
  assert.equal(waiting.status, "waiting");
  assert(waiting.retryAfter > 0 && waiting.retryAfter <= 360);
  assert.equal(await reserveEvidence(alice.jwt, target.id), null);
  assert.equal(await claimEvidence(alice.jwt, exhibitId, randomUUID()), null);
  assert.equal(await finishEvidence(alice.jwt, exhibitId, lease, null, "network"), null);
  assert.equal(await finishDelete(alice.jwt, target.id), false);
  await pool.query("update public.cases set last_upload_reserved_at = now() - interval '7 minutes' where id = $1", [target.id]);
  assert.equal((await beginDelete(alice.jwt, target.id)).status, "waiting");
  await pool.query("update public.exhibits set read_claim_until = now() - interval '1 second' where id = $1", [exhibitId]);
  assert.deepEqual(await beginDelete(alice.jwt, target.id), { status: "ready" });
  assert.equal(await finishDelete(alice.jwt, target.id), true);
  assert.deepEqual(await beginDelete(alice.jwt, target.id), { status: "deleted" });
  assert.equal(await beginDelete(blake.jwt, target.id), null);
  assert.equal((await pool.query("select * from public.exhibits where id = $1", [exhibitId])).rowCount, 0);
  assert.equal((await pool.query("select * from public.rounds where case_id = $1", [target.id])).rowCount, 0);
  assert.equal((await pool.query("select * from public.metrics where id = $1", [metric.id])).rowCount, 1);
  await assert.rejects(as("authenticated", "select * from private.completed_case_deletions", [], alice.jwt), { code: "42501" });
});

test("a pending case remains visible for retries without fresh signed exhibit links", async () => {
  const target = await createOwned(alice.jwt);
  const { exhibitId } = await reserveEvidence(alice.jwt, target.id);
  const lease = randomUUID();
  assert.equal((await claimEvidence(alice.jwt, exhibitId, lease)).status, "ready");
  await finishEvidence(alice.jwt, exhibitId, lease, {
    title: "Fictional file", summary: "Fictional evidence", maskedText: "", events: [],
  });
  const withLinks = { ...transport, userExhibitFile: async (_id, exhibit) =>
    exhibit.contentType ? "https://s3.example.test/fixture-link" : undefined };
  const before = (await readCase(withLinks, alice, target.id)).body;
  assert.equal(before.canExtendDelete, true);
  assert.equal(before.exhibits[0].fileUrl, "https://s3.example.test/fixture-link");

  assert.equal((await beginDelete(alice.jwt, target.id)).status, "waiting");
  const pending = await readCase(withLinks, alice, target.id);
  assert.equal(pending.status, 200);
  assert.equal(pending.body.canExtendDelete, false);
  assert.equal(pending.body.exhibits[0].status, "read");
  assert.equal(pending.body.exhibits[0].fileUrl, undefined);
  assert.equal(pending.body.exhibits[0].contentType, undefined);
  assert.equal(await claimEvidence(alice.jwt, exhibitId, randomUUID()), null);
  assert.equal((await readCase(withLinks, blake, target.id)).status, 404);
});

test("upload reservations racing deletion either block cleanup for their forms or are refused", async () => {
  for (let i = 0; i < 5; i++) {
    const target = await createOwned(alice.jwt);
    const [upload, deletion] = await Promise.all([reserveEvidence(alice.jwt, target.id), beginDelete(alice.jwt, target.id)]);
    assert.equal(deletion.status, upload ? "waiting" : "ready");
  }
});

test("guest creation prunes at most twenty expired guests and service purge only lists eligible bounded case batches", async () => {
  // Earlier replacement and retention cases can leave queued deletions in this disposable database.
  await pool.query("delete from public.cases where delete_after <= now() or deletion_requested_at is not null");
  for (let i = 0; i < 45; i++) {
    await pool.query(`insert into public.cases (user_id, guest_token_hash, type, title, created_at)
      values (null, $1, 'LTB_T6', 'Expired guest', now() - interval '25 hours')`, [randomBytes(32)]);
  }
  const guest = await guestCase();
  const stale = async () => (await pool.query("select id from public.cases where user_id is null and delete_after <= now()")).rowCount;
  assert.equal(await stale(), 25);
  const prune = () => rpc("service_role", "select public.purge_expired_guests() as result");
  assert.equal(await prune(), 20);
  assert.equal(await stale(), 5);
  assert.equal(await prune(), 5);
  assert.equal(await prune(), 0);
  assert.equal(await stale(), 0);
  assert.equal((await readCase(transport, guest.access, guest.id)).status, 200);

  const active = await createOwned(blake.jwt);
  assert.equal(await rpc("service_role", "select public.finish_due_case_deletion($1, $2) as result", [active.id, blake.jwt]), false);
  assert.equal(await rpc("service_role", "select public.case_accepts_storage($1, $2) as result", [active.id, blake.jwt]), true);
  assert.equal(await rpc("service_role", "select public.case_accepts_storage($1, $2) as result", [active.id, alice.jwt]), false);
  const { rows: expiredCases } = await pool.query(`insert into public.cases (user_id, type, title, consent_at, created_at)
    select $1, 'LTB_T6', 'Expired fixture', now(), now() - interval '32 days'
    from generate_series(1, 11) returning id`, [alice.jwt]);
  await assert.rejects(as("authenticated", "select public.take_due_case_deletions()", [], alice.jwt), { code: "42501" });
  await assert.rejects(as("anon", "select public.purge_expired_guests()"), { code: "42501" });
  const pick = () => rpc("service_role", "select public.take_due_case_deletions() as result");
  const finish = ({ caseId, userId }) => rpc("service_role",
    "select public.finish_due_case_deletion($1, $2) as result", [caseId, userId]);
  const first = await pick();
  const second = await pick();
  const third = await pick();
  assert.equal(first.length, 5);
  assert.equal(second.length, 5);
  assert.equal(third.length, 1);
  assert.deepEqual(await pick(), []);
  const selected = [...first, ...second, ...third];
  const distinct = new Set(selected.map(({ caseId }) => caseId));
  assert.equal(distinct.size, selected.length);
  assert(!distinct.has(active.id));
  assert(expiredCases.every(({ id }) => distinct.has(id)));

  // Simulate a failed sweep for one case, finish the others, then retry after cooldown.
  const [failed, ...successful] = selected;
  assert.equal(await finish({ ...failed, userId: "not-owner" }), false);
  for (const row of successful) assert.equal(await finish(row), true);
  assert.deepEqual(await pick(), []);
  await pool.query("update public.cases set purge_attempted_at = now() - interval '2 minutes' where id = $1", [failed.caseId]);
  assert.deepEqual(await pick(), [failed]);
  assert.equal(await finish(failed), true);
  assert.equal(await finish(failed), false);
});

test("hearing pack guards enforce owner RLS, D77 and active non-deleting cases", async () => {
  const { id } = await createOwned(alice.jwt);
  const read = (subject, supplied = proof) => rpc("authenticated",
    "select public.owned_pack_deadline($1, $2) as result", [id, supplied], subject);
  await assert.rejects(read(alice.jwt, ""), { code: "42501" });
  await assert.rejects(read(alice.jwt, "wrong-proof"), { code: "42501" });
  assert((await read(alice.jwt)) > new Date());
  assert.equal(await read(blake.jwt), null);
  for (const role of ["anon", "service_role"]) {
    await assert.rejects(as(role, "select public.owned_pack_deadline($1, $2)", [id, proof]), { code: "42501" });
  }
  assert.equal((await rpc("authenticated", "select public.begin_owned_case_deletion($1, $2) as result",
    [id, proof], alice.jwt)).status, "ready");
  assert.equal(await read(alice.jwt), null);
  assert.equal(await rpc("authenticated", "select public.finish_owned_case_deletion($1, $2) as result",
    [id, proof], alice.jwt), true);
});

test("guest pack receipts isolate credentials and survive case deletion with bounded retryable claims", async () => {
  const guest = await guestCase();
  const reserve = (id, credentials) => rpc("service_role",
    "select public.reserve_guest_pack($1, $2) as result", [id, digest(credentials)]);
  const active = (id) => rpc("service_role", "select public.guest_pack_storage_active($1) as result", [id]);
  const take = () => rpc("service_role", "select public.take_due_guest_pack_deletions() as result");
  const finish = (id) => rpc("service_role", "select public.finish_guest_pack_deletion($1) as result", [id]);

  assert.equal(await reserve(guest.id, guestAccess()), null);
  assert.equal(await reserve(signedIn.id, guest.access), null);
  assert.equal(await active(guest.id), false);
  for (const role of ["anon", "authenticated", "service_role"]) {
    await assert.rejects(as(role, "select * from private.guest_pack_cleanup"), { code: "42501" });
    await assert.rejects(as(role, "delete from private.guest_pack_cleanup"), { code: "42501" });
  }
  for (const role of ["anon", "authenticated"]) {
    await assert.rejects(as(role, "select public.reserve_guest_pack($1, $2)", [guest.id, digest(guest.access)]),
      { code: "42501" });
  }
  const [deadline, retryDeadline] = await Promise.all([reserve(guest.id, guest.access), reserve(guest.id, guest.access)]);
  assert.equal(+deadline, +retryDeadline);
  assert((deadline - Date.now()) > 86_390_000);
  assert.equal(await active(guest.id), true);
  assert.equal(await finish(guest.id), false);
  assert.deepEqual(await take(), []);

  const expiredCredential = guestAccess();
  const expired = await pool.query(`insert into public.cases (type, title, guest_token_hash, created_at)
    values ('LTB_T6', 'Expired guest pack fixture', $1, now() - interval '25 hours') returning id`, [digest(expiredCredential)]);
  const expiredId = expired.rows[0].id;
  assert.equal(await reserve(expiredId, expiredCredential), null);

  const { rows: receipts } = await pool.query(`insert into private.guest_pack_cleanup (case_id, delete_after, next_attempt_at)
    select gen_random_uuid(), now() - interval '2 minutes', now() - interval '1 minute'
    from generate_series(1, 10) returning case_id`);
  await pool.query(`insert into private.guest_pack_cleanup values ($1, now() - interval '2 minutes', now() - interval '1 minute')`, [expiredId]);
  assert(await rpc("service_role", "select public.purge_expired_guests() as result") > 0);
  assert.equal((await pool.query("select 1 from public.cases where id = $1", [expiredId])).rowCount, 0);
  assert.equal(await active(expiredId), false);

  const batches = await Promise.all([take(), take()]);
  assert.deepEqual(batches.map(({ length }) => length), [5, 5]);
  const ids = [...batches.flat(), ...await take()];
  assert.equal(ids.length, 11);
  assert.equal(new Set(ids).size, 11);
  assert(ids.includes(expiredId) && receipts.every(({ case_id }) => ids.includes(case_id)));
  assert.deepEqual(await take(), []);
  const [retry, ...successes] = ids;
  for (const id of successes) assert.equal(await finish(id), true);
  await pool.query("update private.guest_pack_cleanup set next_attempt_at = now() where case_id = $1", [retry]);
  assert.deepEqual(await take(), [retry]);
  assert.equal(await finish(retry), true);
  assert.equal(await finish(retry), false);
});

test("hearing pack HTTP and S3 storage, owner deletion, guest purge and late object cleanup", {
  skip: !process.env.SB57_S3_ENDPOINT,
}, async () => {
  const { verifyPackStorage } = await import("../../api/test/fixtures/sb57-native-storage.mjs");
  const { id } = await createOwned(alice.jwt);
  await verifyPackStorage({ rpc, pool, subject: alice.jwt, proof, caseId: id,
    sample: await guestCase(), endpoint: process.env.SB57_S3_ENDPOINT });
});
