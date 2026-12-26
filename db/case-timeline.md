# Case reads and timeline saving (SB-30)

`case-timeline.ts` backs the Hono routes `GET /cases/:id` and `PUT /cases/:id/timeline`. Reads return the case, exhibits by number, timeline by event date and rounds by start time. Events on the same day come in the order they were added (SB-134): the order of the last save, then whatever a file's reading adds, in the file's own order. The snapshot exposes the fields in `CaseRes`. Guest exhibit URLs resolve through SB-29's static seed. Signed-in exhibit file URLs await the private storage signer.

Timeline replacement validates the `TimelineReq` dates, sources, approvals and exhibit numbers and masks `what` through `maskNumbers` before sending it to PostgreSQL. Requests allow up to 256 KiB of JSON, 200 events, and 2,000 UTF-16 code units per event's text. Approval stays per event. An empty array clears the timeline. The database locks the authorized case to serialize replacements and resolves exhibit numbers only within that case. It numbers events within their own case as they go in (`events.added_seq`), so the numbers say nothing about other cases, and nothing else can set them. A case that's waiting for its files to be deleted takes no changes: it gets the same 404 as one that's gone (SB-136). An invalid reference or insertion failure rolls back the whole replacement. Both routes send `Cache-Control: no-store`.

## Authentication and the Data API

- The access token verifier uses `jose`, ES256 and `/auth/jwks` on the configured `AMPLIFY_BACKEND_URL`. It sends the backend publishable key as `apikey` and requires a valid signature, unexpired token, matching issuer and audience, and a nonblank subject. In actual Gen 3 access tokens, both claims matched the backend origin on local Finch (`http://localhost:3001`) and dev (`https://source-upload-a7c54f--shadowbox-dev.backend.amplify.app`). Use the exact backend origin. An invalid Bearer header returns an uncached 401 even if a guest header is also supplied.
- Signed-in RPCs forward that same JWT and the publishable key. `read_case_snapshot` reads through RLS. `replace_case_timeline` calls `private.authorize_write(p_proof)` with `WRITE_PROOF` from Hono, then uses the authenticated role and RLS to replace the owner's unexpired timeline. Missing or incorrect proof fails authorization.
- Guest RPCs use the existing SigV4 transport. PostgreSQL checks the token digest, target case and expiry inside each operation. No new table grants are required. Tokens, proof, RPC bodies and database diagnostics stay out of logs and error responses.

## Dependency and rollout

PR #57 targets main, which contains the ten deployed migrations through [SB-29](https://github.com/mahyar-jbr/pro-se/pull/56). Keep the PR in draft until the hosted SB-29 guest smoke checks pass and Mahyar confirms the SB-30 deployment window. Verify that `20261208203501_create_case_timeline_functions.sql` is applied on each backend before promoting its Lambda revision. PR CI covers the unit tests and build. Native PostgreSQL and Finch tests run separately against disposable local databases.

### Hosted smoke tests

Run these checks on the dev and production API Function URLs after promotion. Check that `GET /health` returns `db: "ok"` and the expected build before exercising the case routes. Record status codes, cache headers and assertion results. Keep tokens, account details and case payloads out of logs.

1. Use `POST /guest` to create a fresh fictional guest case. Call `GET /cases/:id` with its `X-Guest-Token`. Expect 200 and `Cache-Control: no-store`, six numbered exhibits with their static `/sample/` URLs, seven chronological unapproved events and an empty round history. The response exposes neither the token digest nor storage keys.
2. Send the fixture JSON below to `PUT /cases/:id/timeline` on that guest case. Expect an uncached 200 and a `TimelineRes` containing just the new approved event, with `Bank account number is [hidden].` as its text. Repeat the read and compare the saved timeline to the PUT response. Try a replacement that references an absent exhibit number. Expect an uncached 400 and confirm the last accepted timeline is still present.
3. Use the release owner's dedicated fictional signed-in case and a real JWT from the same backend. Repeat the GET and PUT with `Authorization: Bearer <JWT>`. For this fixture, send the event without `exhibitNumber` unless its case has Exhibit 1. Check the masked response and persisted timeline as above. Hono supplies the write proof. A second fictional user attempting either route on the first user's case must receive 404. An unrelated guest must also receive 404 on the first guest's case.
4. Call both routes with missing or invalid credentials and expect uncached 401 responses. Use the results of both route checks for the release sign-off.

```json
{
  "events": [
    {
      "date": "2026-12-08",
      "what": "Bank account number is 12345678.",
      "source": "user",
      "approved": true,
      "exhibitNumber": 1
    }
  ]
}
```

## Verification

Run `npm --prefix api test` for Hono routing and JWT cases and `npm --prefix ai test -- test/case-timeline.test.ts` for service validation. The native suite uses PostgreSQL 17, a `pg` Node driver installed outside the repo and a new private Unix-socket cluster. It applies the checked-out migrations and creates local fixtures for the Amplify roles and JWT claims. Its Small Claims test (SB-106) runs the real Hono routes from create to score and into the pack, so install the API's packages first with `npm ci --prefix api`.

```sh
sb30_scratch=$(mktemp -d /tmp/shadowbox-sb30.XXXXXX)
mkdir -m 700 "$sb30_scratch/socket"
initdb -D "$sb30_scratch/data" -U sb30_test_admin --auth-local=trust --auth-host=reject --locale=C --encoding=UTF8
pg_ctl -D "$sb30_scratch/data" -l "$sb30_scratch/postgres.log" \
  -o "-c listen_addresses='' -c unix_socket_directories=$sb30_scratch/socket -c unix_socket_permissions=0700" -w start
trap 'pg_ctl -D "$sb30_scratch/data" -m fast -w stop' EXIT
SB30_PG_SOCKET="$sb30_scratch/socket" \
  SB30_PG_DRIVER=/absolute/path/to/node_modules/pg/lib/index.js \
  node --test db/test/case-timeline-postgres.test.mjs
```

For the full HTTP path, start a fresh local Gen 3 project with Finch and all checked-out migrations. Seed a disposable write proof hash with the migration runbook pattern and give the local Hono app the matching `WRITE_PROOF`. Use two fictional Gen 3 users and SB-29 guest sessions to check the owner, cross-user and cross-guest paths. Exercise a genuine JWT past expiry with a test clock, and verify a failed second insert leaves the old timeline intact.
