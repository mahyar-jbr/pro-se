# Database helpers

Shared data-layer helpers used before Pro Se stores user text.

`mask.ts` exports `maskNumbers(text)`, a pure TypeScript function that replaces sensitive-number candidates with `[hidden]`. A Small Claims claim number, like `SC-26-00001234-0000`, stays readable even when its digits add up like a card's or a SIN's. It has no dependencies and never logs its input. The API routes will call it before saving exhibit text, events, turns and feedback; the evidence reader already uses the same function as a second layer after Nova.

The unit tests live in `ai/test/mask.test.ts` so they run in the repository's existing TypeScript and Vitest setup.

## Sample guest sessions (SB-29)

`guest.ts` implements the service for `POST /guest`. It creates a 32-byte random token, sends its SHA-256 digest to the database, and returns the token, sample case ID and database expiry in `GuestRes`. The `create_sample_guest` Data API function inserts the case, six exhibits and seven unapproved events in one transaction. The expiry comes from SB-28's 24-hour retention trigger. Both guest functions use the caller's existing table privileges and grant execution only to the backend service role.

`ownsGuestCase` validates `X-Guest-Token` against the requested case ID and its active deadline in PostgreSQL. Use the same ownership and expiry predicate within protected queries or mutations when wiring guest routes. Sample exhibit rows have a null S3 key. After reading exhibits through an authorized guest case, resolve `fileUrl` from `sampleExhibitFile(number)`.

### Hono and the Data API

The real Hono app calls the guest RPCs through the Amplify Data API. Its transport signs each request with SigV4 using the Lambda execution role's credentials and the backend's AWS Region. The route returns the newly generated token with `Cache-Control: no-store`, including on errors. It keeps tokens, digests and Data API error details out of logs. Local scripted mode continues to use its fixture service.

Expired guest credentials fail authorization immediately. Physical cleanup is tracked in SB-56.

### Deploy the guest route

1. Confirm the SB-28 schema and database-backed API health on dev and production. [SB-28 rollout](https://github.com/mahyar-jbr/shadowbox/actions/runs/48208418811)
2. Before merging, have Mahyar set `DEPLOY_API=off` and confirm any earlier API promotion has finished. Keep `DEPLOY_PRODUCTION=on`. Confirm the API role on each stack has `amplifygen3:Connect` scoped to its own `BackendBranchArn`.
3. Apply `20261208203001_create_sample_guest_functions.sql` on `shadowbox-dev` / `preview` through the approved preview deploy. After the approved merge, let production CI apply it on `shadowbox` / `production`. Verify both migration ledgers list the guest migration as applied before either Lambda is promoted.
4. Have Mahyar re-enable API deployment and run the API workflow for the approved code. Verify the reported build and database health, then run the hosted guest smoke test on both API Function URLs. If the guest smoke fails, have Mahyar stop the rollout or restore the previous live alias.

Set `SB29_API_URL` to the approved stack's `ApiUrl` output and `SB29_BUILD_SHA` to the promoted commit. This smoke test creates one fictional guest case per invocation and prints only status. The smoke test also checks that the returned expiry is within a minute of 24 hours.

```sh
node --input-type=module - "$SB29_API_URL" "$SB29_BUILD_SHA" <<'JS'
const [base, build] = process.argv.slice(2);
if (!/^[0-9a-f]{7,40}$/.test(build) || new URL(base).protocol !== "https:") {
  throw new Error("Set the hosted API URL and build SHA.");
}
const request = (path, method) => fetch(new URL(path, base), {
  method, redirect: "error", signal: AbortSignal.timeout(20_000),
});
const health = await request("/health", "GET");
if (health.status !== 200) throw new Error("Health check failed.");
const status = await health.json();
if (status.ok !== true || status.db !== "ok" || status.version !== build.slice(0, 7)) {
  throw new Error("The expected build is not healthy.");
}
const response = await request("/guest", "POST");
if (response.status !== 200 || response.headers.get("cache-control") !== "no-store") {
  throw new Error("POST /guest failed its status or cache check.");
}
const guest = await response.json();
const remainingMs = Date.parse(guest?.expiresAt) - Date.now();
if (!guest || Object.keys(guest).sort().join(",") !== "expiresAt,guestToken,sampleCaseId" ||
    typeof guest.guestToken !== "string" || typeof guest.sampleCaseId !== "string" ||
    typeof guest.expiresAt !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(guest.guestToken) ||
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(guest.sampleCaseId) ||
    !Number.isFinite(remainingMs) || Math.abs(remainingMs - 86_400_000) > 60_000) {
  throw new Error("POST /guest returned an unexpected response.");
}
console.log("Hosted POST /guest passed (HTTP 200, no-store, guest contract and 24-hour expiry).");
JS
```

### Verification

Run `node --test db/test/guest.test.ts` for the service tests. The native suite uses PostgreSQL 17, the `pg` Node driver installed outside the repo, and the checked-out migrations, applied in filename order. The suite creates fixture roles in a fresh cluster and needs no AWS credentials.

```sh
sb29_scratch=$(mktemp -d /tmp/shadowbox-sb29.XXXXXX)
mkdir -m 700 "$sb29_scratch/socket"
initdb -D "$sb29_scratch/data" -U sb29_test_admin --auth-local=trust --auth-host=reject --locale=C --encoding=UTF8
pg_ctl -D "$sb29_scratch/data" -l "$sb29_scratch/postgres.log" \
  -o "-c listen_addresses='' -c unix_socket_directories=$sb29_scratch/socket -c unix_socket_permissions=0700" -w start
trap 'pg_ctl -D "$sb29_scratch/data" -m fast -w stop' EXIT
SB29_PG_SOCKET="$sb29_scratch/socket" \
  SB29_PG_DRIVER=/absolute/path/to/node_modules/pg/lib/index.js \
  node --test db/test/guest-postgres.test.mjs
```

To exercise the real HTTP route, start a disposable Amplify Gen 3 backend using Finch with the checked-out migration set. Use the loopback endpoint from the project's `amplify.local.json`. The local emulator accepts fictitious signing credentials.

```sh
cd api
env -u SHADOWBOX_API_MODE -u AWS_PROFILE -u AWS_SESSION_TOKEN \
  AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local AWS_REGION=us-east-1 \
  AMPLIFY_BACKEND_URL=http://127.0.0.1:3001 npm run dev
```

Send `POST /guest` to `http://127.0.0.1:8787/guest` and check for HTTP 200 and `Cache-Control: no-store`. Handle the returned token as a credential. The local integration check confirmed that concurrent requests return independent cases, each with the exact seed, a 24-hour deadline and static evidence references. It also confirmed digest-only storage, that the ownership RPC denies cross-guest, expired and signed-in cases, and that a failed insert rolls the whole copy back.
