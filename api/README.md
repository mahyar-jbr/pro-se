# API

The Pro Se API: one Hono app that serves every route in `contract.ts`. In AWS it runs on a Lambda behind a Function URL (deployed by `infra/template.yaml`); locally it runs with plain Node, with no Docker and no AWS.

| Path | What it does |
|---|---|
| `contract.ts` | The API contract: every route's request and response types, the AI module's interface and shared limits. Changes need Mahyar's and Kasra's approval |
| `src/app.ts` | The shared Hono app. The Lambda serves `/health` and uses the contract's error shape for unknown paths |
| `src/lambda.ts` | The Lambda handler for Function URL requests |
| `src/speech-routes.ts` | `POST /speech` (SB-88): speaks one AI line of the caller's own round, found by its number, never text the client sends |
| `src/speech-cap.ts` | The voices' daily cap: counts each new line's characters in `usage/speech/<YYYY-MM-DD>.json` in the stack's bucket with a conditional write, and says no past 14,000 a day in production or 2,000 on dev, or when the count can't be read or written |
| `src/ai-cap.ts` | The AI's daily cost cap (SB-161): adds up what each model call cost in `usage/ai/<YYYY-MM-DD>.json` in the stack's bucket, beside the request's own work, and stops the AI past $1.60 a day in production or 40 cents on dev, the crisis check last |
| `src/ai-check.ts` | `POST /ai-check`: whether the AI answers (SB-157), and whether its daily cap was reached (SB-161). Only the nightly check calls it, with the stack's secret in `X-Purge-Secret`, as for `/purge` |
| `src/nightly.ts` | The nightly check: calls `/health`, asks the live app's AI and whether its daily cap was reached, purges expired cases and reads the free plan's usage, and emails an alert through SNS if something's wrong |
| `src/awake.ts` | Keeps the live app awake on weekdays during judging (SB-169): the nightly Lambda's second job calls `/health` every 3 minutes in the plan's hours, and stops before the month's backend hours reach 75 of 100 |
| `src/dev.ts` | The local server, on http://127.0.0.1:8787, with optional [scripted routes](stubs/README.md) |
| `scripts/bundle.ts` | Bundles both handlers, with the AI module and the contract, into `dist/` for `sam deploy` |
| `test/` | Unit tests and local HTTP integration tests |

```bash
npm ci --prefix ai     # the API uses the AI module, so it needs both
cd api
npm ci
npm run dev            # http://127.0.0.1:8787; set AMPLIFY_BACKEND_URL=http://localhost:3001 to use the local backend
SHADOWBOX_API_MODE=local-scripted npm run dev
npm test
npm run typecheck
npm run bundle         # dist/lambda.mjs and dist/nightly.mjs
```

Live verification of a Lambda build requires a separate deployment. The production bundle serves the real health path and excludes the scripted backend.

## SB-32 authentication acceptance

The browser uses the Gen 3 client in token mode and keeps the session in `sessionStorage`. Hono verifies the access token against the configured backend's `/auth/jwks` with its publishable key. Verification requires ES256, the backend origin as issuer and audience, an expiry and a nonblank subject. The request keeps the verified subject for server-side ownership decisions and forwards the original JWT to the Data API. An invalid Authorization header returns an uncached 401 even when a guest token is present. The key read waits up to 10 seconds, because the backend may be waking up. If the keys can't be read, or the answer has none in it yet, nobody is let in and the API answers 500, so a 401 always means the token itself didn't pass. An answer without keys is never kept: the next request reads them again (SB-180).

| Protected routes | Ownership check |
|---|---|
| `GET /cases`, `POST /cases`, `PATCH /cases/:id` | A signed-in JWT is required. The list and edits are scoped to the caller's unexpired cases through RLS. Creation records consent, and the database derives the owner from `auth.uid()`. Both writes require the write proof. |
| `GET /cases/:id`, `PUT /cases/:id/timeline` | The case snapshot and timeline RPCs check the owner. Signed-in replacement also requires the write proof. |
| `POST /rounds`, `POST /turn` | The hearing RPCs check case ownership and expiry. Signed-in writes require the write proof. The daily round quota follows PostgreSQL's `auth.uid()`. |
| `POST /score`, `POST /feedback` | The scoring RPCs check the owning, unexpired round and its private metrics association. Signed-in writes require the write proof. |
| `POST /speech` | The hearing-context RPC checks access before any saved AI reply is spoken. The signed-in hourly cap follows the verified subject across token renewal. |

The write proof is a secret that only the API holds. Without it, the database refuses a signed-in write, even one with a valid token ([how the API writes](../ARCHITECTURE.md#8-api)).

Guest calls use the existing SigV4 transport and the database checks the digest, case and expiry. `POST /guest` and `GET /health` are public. The route inventory above covers the current Lambda.

1. Use a disposable Finch-backed Gen 3 project with all fifteen migrations and a local write proof initialized as described in the [migration runbook](../migrations/README.md#initialize-the-write-proofs-hash). Use two fictional accounts. In a real browser, test sign-up with email verification off, sign-in, reload, JWT renewal before expiry, sign-out and closing and reopening the tab. Verify the session stays in tab storage and the API receives the access token.
2. Create a case for each user with consent, and check that a request without consent is refused. Confirm each list only shows its owner's unexpired cases, cross-user edits return 404, and case-management routes reject guest credentials. Run signed-in create and edit with a wrong write proof and confirm they return 403. Approve an event for each user's hearing checks. [Case management verification](../db/case-management.md#verification-and-release)
3. For the other protected routes, test the owner, the other user's credentials, and the allowed guest paths and their ownership boundaries. Across all protected routes, test missing credentials and an invalid Bearer header alongside a valid guest token. Check forged and expired JWTs, and use a signed test fixture to check issuer, audience and missing claims independently of the signature check. Test scoring and feedback, owned speech, the account's daily hearing limit and the speech cap across token renewal.
4. Use **Forgot your password?** on the built site. Request a link for a fictional account and for an unregistered address and compare the confirmation. Open the Mailpit email, wait for the token to leave the address bar, and change the password in the browser. Confirm the old password fails, the new one can read the account's case, and both previously signed-in browser sessions return to sign-in. The local Data API can still accept an already-issued JWT until its expiry. Check Hono rejects that JWT once expired, separately from checking session revocation. [Amplify password reset](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-password.html#reset-a-password) · [Local auth and Mailpit](https://docs.aws.amazon.com/amplify/latest/userguide/backend-local-auth.html#read-auth-emails) · [Amplify session behaviour](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-sessions.html#tokens-for-data-api-calls)
5. Reopen the used email link. Request a second reset with another fictional account and let it expire before reopening it. For a faster expiry test, set `emailAndPassword.resetPasswordTokenExpiresIn` to `300` only in the disposable project's configuration. Open a copy of each form before use or expiry, then try to submit it afterwards to exercise the app's **Get a new link** state.

### Used and expired email links

Amplify Gen 3 sends valid links to the trusted `redirectTo` set by the browser. Used or expired email links stop at the backend's `/auth/callback/error` page with `INVALID_TOKEN`. The supported auth configuration controls the token lifetime and trusted origins. It has no setting to send this error back to Pro Se at `/reset-password?error=INVALID_TOKEN`. Pro Se already accepts that query and offers a new link when Gen 3 rejects a token after the form has opened. [Amplify password reset errors](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-password.html#errors) · [Supported auth configuration](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-config.html)

From the managed error page, return to Pro Se's sign-in page and choose **Forgot your password?** again. An approved custom SMTP setup could add a separate link to `/forgot-password` in the reset email alongside the managed reset link. The separate link would carry no reset token and would let the user request a fresh email. [Amplify email templates](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-email.html#change-the-email-templates)

## SB-33 evidence rollout and acceptance

Use a fictional personal case on dev. The upload and read routes require a verified signed-in JWT, case ownership, an active retention window, consent and the write proof. The Lambda uses its stack's existing private evidence bucket and stays on the configured Claude or Nova adapter. The browser sends prepared bytes directly to S3. The form lasts at most five minutes and pins the exact key, media type, byte count and SHA-256. Submitting the same prepared bytes again in the same case renews the form for the same exhibit. A changed file gets a new reservation. Unfinished reservations count toward the ten-file limit.

The reader checks the reserved object metadata, byte count, checksum and file format before calling the model. PDF page counts come from the file's page tree, with a limit of ten pages. A short database claim coordinates concurrent reads while the Lambda works outside the transaction. Finalization saves a masked title, date and summary, then adds up to 20 unapproved events in the same transaction up to the timeline's existing 200-event limit. A retry of a completed read returns the saved exhibit and its current timeline events. Failed reads store `too_many_pages`, `unreadable` or `network`. The Evidence panel offers **Choose another file** for page-limit and unreadable-file failures and **Try again** for network failures. Replacement keeps the existing exhibit number, slot and event links, even when the case has ten files. A timed-out invocation releases its read claim after 60 seconds. Links to validated files are signed, open the file in the browser and last at most five minutes. S3 answers with the exhibit's own type, one of the four we accept, so an uploaded file never opens as a web page. Case responses omit the storage-key field. Treat the signed forms and links themselves as private. [Replacement contract and rollout](../db/evidence-replacement.md)

### Upload checksum contract

SB-33 adds a required `sha256` string to [`UploadUrlReq`](./contract.ts). It is the standard, padded Base64 encoding of the 32-byte SHA-256 digest, computed over the exact bytes the browser will send to S3 after file preparation. Missing or invalid digests return HTTP 400. The API includes the digest in the signed S3 POST policy and verifies it again before reading. The digest is scoped to the case for retry deduplication. The same prepared file keeps its exhibit ID and number, including after a lost response. A client calling the new route must send this field. [Mahyar's approval and hosted dev results](https://github.com/mahyar-jbr/pro-se/pull/155#issuecomment-7632007059).

### Deployment and rollback

1. Confirm the release window with Mahyar. The existing main workflow can run the site/migration deployment and the API promotion independently. Coordinate the API gate so that the migration runs first.
2. On dev, apply `20261211185101_add_evidence_uploads_and_reads.sql` and verify 16 migrations applied with zero pending. It adds exhibit metadata and RPCs and extends the existing snapshot JSON. The previous Lambda's RPC signatures and response fields still work. Verify guest creation, an existing signed-in case read and an edit against the old revision before promoting the new one.
3. Promote the API through the normal workflow after confirming the ledger. Verify the web build uses the matching API and bucket origins. The existing stack template grants the API role access to its own evidence bucket. The bucket blocks public access, enforces TLS, and allows browser GET and POST from the configured app origins. This ticket needs no SAM change.
4. Run the signed-in evidence acceptance below on dev with fictional fixtures. On production, confirm the migration ledger before promoting a Lambda that calls the new RPCs. Keep production acceptance guest-only, because we make no test accounts or made-up cases there, and check the existing sample-case evidence.
5. If the new Lambda fails acceptance, restore its previous live alias and keep the additive migration and uploaded data. If the browser build also needs to roll back, restore the previous compatible site build. Keep the migration ledger intact. Diagnose in dev before resuming promotion.

### Hosted evidence acceptance on dev

- Sign in with a fictional dev account, create a case with consent and upload a fictional JPEG and a PDF. Confirm the browser sends the POSTs directly to the private bucket. Check the two unique exhibit numbers, titles, dates and types. Verify an actual configured-model reader call succeeded using the aggregate `reader` outcome log. Keep evidence text, token values, forms and signed URLs out of logs and screenshots.
- Confirm a fictional account or card number is masked in the generated events and stored text. The events should begin unapproved. Edit an event, choose **Looks right**, reload and retry the completed read. Confirm the edit and approvals survive and no duplicate event appears.
- Fetch a read exhibit through the signed `fileUrl` returned by the API. Check that the object requires the signature and the link fails after its expiry. Repeat with a second fictional user and a sample guest to verify neither can obtain links or read the first user's private exhibit. Guest evidence continues to use the six static files.
- Verify the eleventh file and a file over 10 MB are refused. Try an over-ten-page PDF and a corrupt or type-mismatched upload. Verify **Choose another file** on each failure immediately and after reloading. Check the page-limit copy reads “This PDF has more than 10 pages. Upload only the pages you need.” Choose a different fictional file and verify the failed exhibit keeps its slot and number. Interrupt an upload or reader response and verify **Try again** uses the existing exhibit when a reservation was already made.

Local acceptance uses a disposable Finch-backed Gen 3 stack, a loopback-only S3-compatible server and a fictional Converse fixture passed to the existing reader. Use the real Hono routes with the fixture backend JWT, write-proof hash and bucket. Check S3's own policy enforcement by testing a valid POST, then individually changing the signed key, type, byte count and bytes. Hosted S3 permissions, CORS and model acceptance are checked separately during release.

## SB-98 tester activity counts

The API emits a single JSON message for a newly saved score or a successful survey save. Its application payload contains only `type` and `check`. Lambda places the object under `message` in its JSON log envelope. [Lambda Node.js structured logging](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-logging.html).

```jsonl
{"type":"round_scored","check":false}
{"type":"survey_saved","check":true}
```

In CloudWatch Logs Insights, select the production API Lambda's log group and the tester window. Logs Insights matches the JSON boolean as `message.check = 0` for ordinary traffic or `message.check = 1` for automated checks. The application payload still uses JSON booleans. [Hosted dev verification](https://github.com/mahyar-jbr/pro-se/pull/172#issuecomment-7787076045).

`bin(1d)` groups by UTC day. For a Toronto calendar day, select the time range from midnight to the next midnight in Toronto and remove `by bin(1d)`. [Logs Insights aggregation](https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/CWL_QuerySyntax-Stats.html).

Gate 2's primary metric is real rounds that reached a score (`round_scored` with `message.check = 0`). The secondary metric is successful survey saves (`survey_saved` with `message.check = 0`). Occasional repeated survey saves are acceptable for Gate 2. The PM confirmed that no database-level deduplication is required.

```text
filter message.type = "round_scored" and message.check = 0
| stats count(*) as scored_rounds by bin(1d)
```

```text
filter message.type = "survey_saved" and message.check = 0
| stats count(*) as survey_saves by bin(1d)
```

To count tagged checks separately, use `message.check = 1` in either query.

- Only `X-Shadowbox-Check: 1` marks a request as a check. This caller-supplied marker does not identify testers. Send it on both scoring and feedback in automated and release checks. The live smoke may miss the score marker if its first answer closes the round before its header hook is installed. An untagged check is included in the ordinary totals.
- A saved-score replay emits no event. Concurrent score requests use the existing 60-second database lease. The API Lambda's 30-second execution limit is shorter than the lease. If a request could have outlived its lease, the API returns the successful receipt but suppresses the event because the database can return another caller's saved score.
- The survey RPC returns `saved: true` for both first and repeated saves. Identical retries and concurrent submissions can each produce an event for the same metrics row. The query counts successful save requests. The log contains no identifier for deduplicating them or tying a survey save to a scored round.
- Counts are best effort. A commit followed by a lost database response, a terminated invocation or a logging failure can leave a saved result without an event. Replaying an already saved score does not backfill its event. Use these aggregates for activity reporting.

## SB-57 hearing pack PDF

See [hearing pack storage, rollout and hosted checks](../db/hearing-pack.md). Download PDF uses the existing `VITE_PACK_PDF` flag. The print view works independently.
