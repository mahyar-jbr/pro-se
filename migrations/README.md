# Database migrations

Every change to the Postgres schema is a new SQL file in this folder. Gen 3 runs them in name order on every deploy, each in its own transaction, before the site builds. Locally, `aws amplifygen3 local run` applies any that are pending.

## Add one

```bash
aws amplifygen3 local migration create --description "create cases"
# writes migrations/<14-digit UTC timestamp>_create_cases.sql
aws amplifygen3 local migration apply
aws amplifygen3 local migration list   # nothing pending
```

Check a deployed environment with `aws amplifygen3 migration list --env production`.

## Rules

- **Never edit a file that has run.** The deploy fails with a checksum mismatch. Write a new file instead.
- **Names come from the command:** `<timestamp>_<description>.sql`. Any other `.sql` name here breaks every deploy.
- **Each table's migration also grants it, turns on row-level security and adds its policies**, using `(select auth.uid())` for the owner. A new table has no grants, so without them the Data API answers `permission denied`. Never turn row-level security off or use `using (true)` on private data.
- **Data API tables go in `public`.** Server-only proof storage goes in `private`. `amplify` and `auth` belong to Gen 3.
- **Only add.** A rollback moves the site back but not the database, and the free plan has no point-in-time restore. Before anything that drops or rewrites data, take a dump: `aws amplifygen3 db dump --env production --output-file before.sql` (keep it out of git).
- A failed migration stops the deploy, and the site keeps serving the previous version.

## SB-28 schema and access

- A case has one Better Auth user ID or one 32-byte SHA-256 digest of a high-entropy guest token. Signed-in inserts default to `auth.uid()` and require `consent_at`. Guest inserts use the server-only `service_role`, omit consent, and set `user_id` to null. Guest reads and writes must scope the case by the supplied token digest and an unexpired deadline (`delete_after > statement_timestamp()`) before resolving dependent IDs. That check belongs in the guest service, since the Amplify service role bypasses RLS.
- A case owns exhibits, events and rounds. Rounds own turns. Case and round deletion cascade. Removing an exhibit detaches its events, and the composite foreign key rejects exhibit references across cases. A private trigger atomically allocates exhibit numbers on the case row. Import sample exhibits in seed order and use the returned IDs and numbers for events.
- The database sets `delete_after` to 24 hours for guests and 30 days for signed-in cases. An eligible signed-in case can set `retention_extended = true` once. The trigger keeps it through the day after the hearing in Toronto, capped at 60 days after creation. Changing the hearing date later leaves the awarded deadline in place. RLS hides expired signed-in cases and their children while purge catches up.
- `turns.client_turn_id` is required on the user row and unique within its round. `turns.step_result` can hold the original masked API response. A future turn route saves the user row, reply rows and response snapshot in one transaction, and reads the stored response for retries. The responsibility for masking user and evidence text remains with the API.
- The five case-facing tables grant authenticated owner reads. Child policies look up their parent through RLS. `anon` has no table access. The server-only service role retains its guest and purge scope.

See the [Amplify Data API role documentation](https://docs.aws.amazon.com/amplify/latest/userguide/backend-keys.html) and [RLS guidance](https://docs.aws.amazon.com/amplify/latest/userguide/backend-rls.html).

### Direct Data API review

The browser and Hono both use the user's JWT, which the Data API maps to `authenticated`. RLS can determine who owns a row, but it cannot prove the request passed through Hono.

| Table | What a direct write could bypass |
|---|---|
| `cases` | Consent, masking and case validation. Direct deletion also cascades through SQL without removing the S3 folder. |
| `exhibits` | Upload validation, masking, and control of file keys and read status. Direct deletion can remove the file's database record without cleaning up S3. |
| `events` | Masking and the timeline replacement workflow, including approval of input for practice. |
| `rounds` | Start and close validation, approved-timeline checks, round limits and the transcript used for scoring. |
| `turns` | Masking, hearing guards, saved reply integrity and replay protection. Deleting a user row also frees its retry ID. |

### Write proof

The write proof's migration restores only the column grants required for case edits, exhibit processing, timeline replacement, round lifecycle and turn persistence. Update and delete policies hide unauthorized rows. Insert policies reject unauthorized rows. Each mutation policy requires the transaction-local `shadowbox.via_api` marker and an owned, unexpired case, directly or through its parent. The authenticated role cannot change ownership, write raw score fields, or read `rounds.metrics_id`.

Store the SHA-256 digest of each backend's proof in `private.write_proof` using the server-side setup agreed in [PR #59](https://github.com/mahyar-jbr/pro-se/pull/59). The table has RLS and no grants to runtime roles. `private.proof_ok` reads it under a fixed search path. A route's narrow `SECURITY INVOKER` function should call `private.authorize_write(p_proof)` first and use the caller's JWT for all ownership checks and writes. This helper throws a generic authorization error on a missing or incorrect proof and sets the marker only for the current transaction. SB-28 adds the private helpers. The route tickets add the mutation RPCs that use them.

The Data API exposes RPCs in `public`. Keep arbitrary SQL and configuration setters out of that schema. Pass the proof as a bound RPC argument from Hono, and keep that argument out of responses, logs and committed files. Guest and purge operations keep their existing service-role grants and explicit authorization.

### S3 key boundary

An exhibit key, when present, must exactly match `cases/<ownerId>/<caseId>/exhibits/<exhibitId>.<ext>`. The trigger checks the actual parent owner and both row IDs, admits only a safe single-segment owner and supported extensions, rejects keys on guest exhibits, and prevents rebinding a populated key. For a trusted upload, allocate the exhibit first and use the returned ID to bind the key. Existing rows with noncanonical keys stop the migration for investigation.

When wiring uploads, downloads, reads and deletion, Hono must authorize the case and derive the key from validated, trusted IDs. Reject any stored key that differs and never use a request-supplied key, bucket, URL or prefix as S3 authority. For deletion, derive the exact case prefix, including its trailing slash, and verify successful storage cleanup before deleting the database case. These HTTP and S3 checks belong to the respective routes and remain unimplemented here.

### Scoring and survey privacy

- The unique `rounds.metrics_id` links an existing round to its score. Deleting the round or case leaves a metric without user, case or round IDs. A scoring transaction locks the owned round and either returns the existing score or saves one metric and its immutable link together.
- A feedback transaction must resolve the supplied `metricsId` through an owned, unexpired round and check the case's token digest for guests. `FeedbackReq` from SB-78 accepts only `metricsId`, `morePrepared` and `feltLikeAdvice`. The existing `metrics.comment` column is constrained to null, and its write grant was removed.

### Health and deployment order

`GET /health` calls the read-only `database_health` RPC with the existing Amplify publishable key. The function reports whether PostgreSQL sees all six application tables and returns a boolean without reading case rows. Hono returns `503` if the RPC fails, reports a missing table, or returns an unexpected response.

The database and API deploy jobs have independent prerequisites and use separate GitHub environments. When both deploy flags are enabled, a merge can start both jobs in parallel. The API health check rolls back a failed alias after promotion. It does not order the migration and promotion.

1. Verify all nine migrations and the Data API access matrix on a clean local Gen 3 backend. Record the results on PR #55.
2. Have the release owner apply and verify the same migrations on `shadowbox-dev` / `preview`. Seed the dev proof hash and verify that the Data API health RPC answers JSON `true`. Use fictional accounts for the write tests and keep their test RPC out of the committed schema.
3. Before merging, verify Mahyar's temporary rollout pause. `DEPLOY_API` must be `off` so CI skips promotion on both API stacks. Keep `DEPLOY_PRODUCTION` on so the production Amplify job can run.
4. After the approved merge, let the production Amplify CI job apply the migrations to `shadowbox` / `production`. Mahyar verifies that the production ledger has all nine migrations applied, initializes the production proof hash, and checks that the production Data API health RPC returns JSON `true`. Keep API promotion paused if any check fails.
5. Mahyar re-enables API deployment after those checks. The API workflow promotes dev first and then production. Confirm that both Lambda health endpoints return `db: "ok"` and identify the expected build. If a check fails, verify the prior live alias is serving before retrying.

### Initialize the write proof's hash

Run this after the migrations and the approved Lambda proof configuration are present. Use the same AWS account and credentials that administer the target stack and database. Each environment has its own proof.

| Environment | Lambda stack | Amplify app | Amplify environment |
|---|---|---|---|
| Dev | `shadowbox-dev-api` | `shadowbox-dev` | `preview` |
| Production | `shadowbox-api` | `shadowbox` | `production` |

The following Bash example defaults to dev. For the approved production step, replace its final invocation with `sb28_seed_proof shadowbox-api shadowbox production`. The proof goes straight from AWS CLI output into a hash process. The script rejects a missing or malformed value and sends only the digest to PostgreSQL.

```bash
(
  set +x
  set -euo pipefail

  sb28_seed_proof() {
    local sb28_stack="$1" sb28_app="$2" sb28_env="$3" sb28_function sb28_hash
    sb28_function=$(aws cloudformation describe-stack-resource --region us-east-1 \
      --stack-name "$sb28_stack" --logical-resource-id ApiFunction \
      --query 'StackResourceDetail.PhysicalResourceId' --output text --no-cli-pager)

    sb28_hash=$(aws lambda get-function-configuration --region us-east-1 \
      --function-name "$sb28_function" --qualifier live \
      --query 'Environment.Variables.WRITE_PROOF' --output text --no-cli-pager |
      python3 -c 'import hashlib, re, sys
proof = sys.stdin.buffer.read().strip()
if not re.fullmatch(rb"[0-9A-Fa-f]{64}", proof):
    sys.exit("WRITE_PROOF is missing or malformed on the live alias")
print(hashlib.sha256(proof).hexdigest())')

    aws amplifygen3 db query --app "$sb28_app" --env "$sb28_env" --no-cli-pager \
      "insert into private.write_proof (hash) values (decode('$sb28_hash', 'hex')) on conflict do nothing"
    aws amplifygen3 db query --app "$sb28_app" --env "$sb28_env" --no-cli-pager \
      "select exists (select 1 from private.write_proof where hash = decode('$sb28_hash', 'hex')) as live_proof_ready"
  }

  sb28_seed_proof shadowbox-dev-api shadowbox-dev preview
)
```

Expect `live_proof_ready = true` before continuing. If the live alias has no proof, finish the approved template configuration for that stack first. See the [API stack setup and rotation procedure](../infra/README.md#deploy).

### Standalone PostgreSQL verification

`db/test/sb28-postgres.mjs` applies the migrations in separate transactions on a fresh database, as a non-superuser migration owner. It tests real PostgreSQL 17 constraints, grants, proof validation, transaction isolation and RLS with fixture versions of Amplify's roles and `auth.uid()`. It also runs the SQL probe through Hono with an in-process Data API transport. Better Auth, PostgREST and the Amplify migration runner require a separate Gen 3 run. Guest coverage exercises scoped service-role lookups at the database boundary.

Use a disposable Unix-socket-only PostgreSQL 17 cluster, never the socket of an existing database. With the PostgreSQL 17 binaries on `PATH`, from the repo root:

```bash
npm ci --prefix api
SB28_TMP=$(mktemp -d /tmp/shadowbox-sb28.XXXXXX)
mkdir "$SB28_TMP/socket"
initdb -D "$SB28_TMP/data" -U sb28_test_admin --auth-local=trust --auth-host=reject --locale=C --encoding=UTF8
pg_ctl -D "$SB28_TMP/data" -l "$SB28_TMP/postgres.log" \
  -o "-c listen_addresses='' -c unix_socket_directories='$SB28_TMP/socket' -c unix_socket_permissions=0700" -w start
npm install --ignore-scripts --prefix "$SB28_TMP" pg
SB28_PG_SOCKET="$SB28_TMP/socket" SB28_PG_DRIVER="$SB28_TMP/node_modules/pg/lib/index.js" \
  node --test db/test/sb28-postgres.mjs
pg_ctl -D "$SB28_TMP/data" -m fast -w stop
```

### Local Gen 3 verification

Start a disposable backend with `aws amplifygen3 local run` and confirm that `aws amplifygen3 local migration list` shows all nine migrations applied. Create two fictional Better Auth users. In the disposable database, seed a generated proof's SHA-256 digest and use a temporary `SECURITY INVOKER` write RPC like the fixture in the native suite. Reload the Data API schema after adding the fixture.

| Data API check | Expected result |
|---|---|
| Missing or invalid credentials on a protected data request | Denied |
| Owner JWT and second user's JWT reading the same case | The owner sees the case and the second user sees zero rows |
| Owner JWT calling the table directly | Insert denied and update/delete affect zero rows |
| Test RPC with missing or incorrect proof | Denied |
| Test RPC with correct proof | Only the owning JWT can change the case |
| `GET /rest/rpc/database_health` with the publishable key | HTTP 200 with JSON `true` |
| The health RPC through Hono | HTTP 200 with `db: "ok"` |

Keep the test RPC, users and credentials in the disposable backend. PR #59 covers the Lambda's proof configuration.
