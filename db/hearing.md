# Rounds and turns (SB-31)

`POST /rounds` opens a typed or voice round, optionally at a specific hearing phase. It requires an owned, unexpired case with an approved timeline event. A case that's waiting for its files to be deleted gets the same 404 as one that's gone, whether or not an event is approved, and uses none of the day's rounds (SB-136). The hearing gets approved events and exhibit numbers, titles and dates. It receives no exhibit file content, storage keys or case notes. The API calls the existing code-based AI module locally and uses its Nova adapter in Lambda. The question bank for the case's type supplies the hearing: LTB T6 or Small Claims (SB-106).

`POST /turn` accepts a UUID retry ID, up to 4,000 UTF-16 code units of text and optional mic time up to 15 minutes. Both routes limit requests to 32 KiB and return `Cache-Control: no-store`. Text is masked before the AI sees it or PostgreSQL stores it. Masking can make a long answer longer: the AI still gets all of it, and PostgreSQL keeps its first 4,000 characters. If the masking would hide the case's file or claim number, the roll call uses its line without a number.

The case lock enforces five rounds per guest token, including simultaneous openings. The [daily round quotas](rate-limits.md) count successful openings in the same transaction. For turns, the API reads the saved sequence, calls the AI, then asks PostgreSQL to commit against that sequence. The database holds its round lock only while checking and writing. If a different submission advances the transcript, the stale request returns HTTP 409 and the rehearsal screen offers a fresh round. The user row, replies, phase and saved response commit together. Duplicate IDs return that response even after closure. Adjudicator question IDs and other-side bank item IDs let the engine reconstruct the hearing from the transcript. A round closes when the AI completes it or the saved user reaches 20 turns.

Signed-in mutations use D79 JWT verification and D77 proof authorization in the invoker RPCs. Guest operations use the branch-scoped SigV4 role and check digest, case ownership and expiry in PostgreSQL. Neither route returns scores, metrics IDs or storage internals.

## A start that's sent again (SB-180)

A start can take longer than the browser waits, and its round is saved all the same. So the same start, sent again, gets the round it already opened, with the same answer. It's the same start when the case, the mode, the phase and every first line are the same, and the round is less than two minutes old, still open and has no answer in it. Any other start opens a new round.

- `start_hearing_round` looks for that round after it has locked the case and checked the timeline, so two starts at the same moment open one round. It looks before it counts, so the round counts once, and a guest's fifth round can still come back.
- An edit of the timeline matters only if it changes a first line. A round keeps no facts: each turn reads the case as it is then.
- The function works with the API from before this change, and the new API works with the function from before it, so either can go first. To go back, run the function as `20261223025020_keep_event_order_and_refuse_closing_rounds.sql` has it.

## Verification

Run the API suite for Hono transport and AI-input checks. The native suite creates local Data API fixture roles, applies all checked-out migrations and checks locks, quotas, question IDs, ownership, proofs, idempotency and rollback. It also starts rounds on the API's own routes, so run `npm ci` in `api` and `ai` first. Use a disposable PostgreSQL 17 Unix socket, with the `pg` driver installed outside the repository.

```sh
sb31_scratch=$(mktemp -d /tmp/shadowbox-sb31.XXXXXX)
mkdir -m 700 "$sb31_scratch/socket"
initdb -D "$sb31_scratch/data" -U sb31_test_admin --auth-local=trust --auth-host=reject --locale=C --encoding=UTF8
pg_ctl -D "$sb31_scratch/data" -l "$sb31_scratch/postgres.log" \
  -o "-c listen_addresses='' -c unix_socket_directories=$sb31_scratch/socket -c unix_socket_permissions=0700" -w start
trap 'pg_ctl -D "$sb31_scratch/data" -m fast -w stop' EXIT
SB31_PG_SOCKET="$sb31_scratch/socket" \
  SB31_PG_DRIVER=/absolute/path/to/node_modules/pg/lib/index.js \
  node --test db/test/hearing-postgres.test.mjs
```

For HTTP verification, apply the checked-out schema to a fresh Finch-backed Amplify Gen 3 database. Start Hono with that loopback backend and a fictional D77 proof with its hash registered locally. Use fictional signed-in accounts and guest sessions to verify both routes and the saved transcript.

The twelve-migration Finch run completed guest and signed-in hearings through real HTTP. In Chrome, **Looks right** saved the timeline and opened Rehearse. A second submission advanced the round while the browser's answer was in flight. The browser received HTTP 409, blocked that answer, and opened a fresh round with an empty answer box. The database kept one turn, and retrying its ID returned the original saved response.

## Rollout and hosted smoke checks

Mahyar confirmed the deployment pause, completion of earlier promotions and twelve applied dev migrations, including `20261208204001_create_hearing_functions.sql`. Before resuming API promotion, Mahyar verifies the production migration ledger and brings the Nova circuit breaker onto main. After promotion, record both stacks' build versions and `/health` results. Steps 1, 2 and 4 are required for this release. Step 3 is deferred until AWS enables Nova 2 Lite access. [D89 release decision](https://github.com/mahyar-jbr/shadowbox/pull/81#issuecomment-7564272312)

1. On dev and production, create a fresh fictional guest with `POST /guest`. Read the sample case and check that `POST /rounds` returns `400 invalid_input` before timeline approval. Approve the sample events through `PUT /cases/:id/timeline`. Open a typed round with `POST /rounds` and `phase: "applicant_case"`. Check for HTTP 200, `Cache-Control: no-store`, an opening `roundId`, the next prompt and an adjudicator question ID. In a browser, confirm **Looks right** opens the Rehearse tab and the first prompt appears.
2. Answer the adjudicator's first applicant-case question with a relevant fictional date and exhibit from the sample timeline. Send `POST /turn` with a fresh UUID in `clientTurnId` and confirm HTTP 200 and `Cache-Control: no-store`. Replay the same UUID, compare the complete response, and check that the saved user answer appears once. Check an advice request returns a referral on a new UUID. Keep tokens, write proofs and transcript text out of reports.
3. **Deferred under D89.** When AWS enables access, Mahyar repeats an eligible answer and confirms an `ai_call` for `followup` on `us.amazon.nova-2-lite-v1:0` with `outcome: "ok"` and positive input and output token counts. Record the job, model, counts and build version. Gate 1 uses the bank and rules path under D65. A fallback can satisfy the route smoke test while live Nova verification remains pending.
4. On dev, repeat opening and answering as an existing fictional signed-in account using its Bearer token and owned, approved fixture case. Verify that a second existing fictional dev account cannot open or answer on the first account's behalf. Mahyar owns these hosted signed-in checks. Do not create production test accounts.

SB-31's hosted acceptance ends at opening and completing a hearing. The broader browser smoke also checks the Clarity card and PDF hearing pack. Those stages depend on separate releases and are outside these acceptance checks.
