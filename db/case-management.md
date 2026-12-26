# Case management (SB-40)

`POST /cases`, `GET /cases` and `PATCH /cases/:id` require a verified access token in the `Authorization` header. Hono forwards the original JWT, so PostgreSQL's RLS and `auth.uid()` enforce ownership and expiry. The three new Data API functions run as `SECURITY INVOKER` and grant execute only to `authenticated`. Creation and editing require the existing write proof. Creation records consent at the server and uses the existing 30-day retention trigger.

The list includes every round in `roundCount` and sets `lastClarity` from the most recent scored round in hearing order. A score of zero is returned. A case without a score omits that field. Summaries contain the same fields as `CaseSummary` and omit internal ownership, consent and metrics fields.

The API validates dates, limits titles to 80 characters, notes to 2,000 and each roll-call detail to 120. It masks sensitive numbers in titles and notes. The six dedicated roll-call fields keep their values as specified by `CaseDetails`. A Small Claims case uses three of them: the claim number as `fileNumber`, and the plaintiff's and the defendant's names (SB-106). A supplied details object replaces the previous details. `hearingDate: null` clears the date, and an empty notes string clears the notes. Edits preserve the expiry. Retention extension, deletion and purge are handled by SB-56.

## Verification and release

Run `api/test/case-routes.test.ts` and the [native PostgreSQL case suite](case-timeline.md#verification). Use two fictional users in a disposable Finch-backed Gen 3 project. In Chrome, sign in to an empty **My cases** shelf, open **New case**, check that consent is required, create the case and return to the shelf. Use the hearing pack to save notes and refresh to verify the persisted mask. Use the second user to check list isolation and confirm the first user's case cannot be edited. Check that a case with saved Clarity and a newer unscored round shows both rounds and the last saved score.

Deploy `20261211170657_manage_signed_in_cases.sql` before promoting the Lambda that calls its three RPCs. Verify the new migration is on the dev and production ledgers. The migration adds RPCs and a private projection helper. Existing signatures, grants, policies and data stay compatible with the previous API. In a disposable project, keep that API running while applying the migration and check health, guest timeline, round openings, quota errors, turn replay, scoring and feedback on both schemas.

Apply `20261221222149_return_small_claims_case_names.sql` (SB-106) before the API that accepts the plaintiff's and the defendant's names. It replaces the bodies of the case summary and `read_case_snapshot` in place, so both return the two names when they are saved. Owners, grants and signatures stay the same, a T6 case reads as before, and the previous API keeps working on this schema.

After promotion, use an existing fictional dev account to verify case creation, list and edits. If the new Lambda needs to roll back, leave the additive migration in place. A rollback restores the earlier API surface while the case-management screens wait for the next working revision.
