# SB-56 case retention and deletion

SB-56 uses SB-33's evidence reservation and read leases. While SB-33 is open, review the SB-56 PR against the SB-33 branch. After SB-33 lands, replay the SB-56 commits on main and retarget the PR. The sixteen earlier migration files, including SB-33's dev-applied file, are preserved.

## Owner deletion

`DELETE /cases/:id` uses the verified Better Auth subject, the original JWT and D77. An owner-only invoker RPC locks the case before marking deletion requested. The existing evidence RPCs check that marker under the same row lock. New reservations and claims, in-flight read finalization, and edits are refused once deletion has been requested. Case settings can still be opened while the row is present so the owner can retry.

If a form may still be outstanding, the route returns 409 with `Retry-After` and keeps the case marked for cleanup. The storage wait lasts up to six minutes from the last reservation and also respects outstanding read leases. The extra time allows for the five-minute form, Lambda signing time and a transfer already underway. The migration conservatively starts a wait for pre-existing stored exhibits. A different account cannot use the deletion request or receipt. The service reviews pending deletions on nightly runs, including those requested before the retention date.

Once the wait ends, the API removes committed objects from the verified `cases/<owner>/<case>/` prefix. It checks per-object batch errors and re-lists the prefix before deleting PostgreSQL rows. A failed or interrupted sweep keeps the case pending, so retrying safely resumes any remaining work. Database cascades remove exhibits, events, rounds and turns and drop the link from rounds to anonymous metrics. An opaque, proof-keyed receipt lets the original owner replay a completed deletion for 24 hours. The receipt stores neither a case ID nor an owner ID and the purge removes expired receipts.

S3 may accept a signed request just before expiry and finish it later. The template routes completed writes under the stack's `cases/` prefix from S3 through EventBridge to an encrypted SQS queue. The Lambda checks the exact bucket, object scope and case accessibility. It deletes a late object for a closing, expired or missing case. Per-message retries preserve cleanup during transient failures. The staged stack must prove this path on dev before release. The existing lifecycle rule is a backstop for extended infrastructure outages. [AWS presigned request expiry](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html#PresignedUrl-Expiration)

## Extension and purge

The existing case-edit RPC handles `extendDelete: true` with the original JWT, D77 and a row lock. The existing trigger sets the deadline to Toronto midnight after the day following the hearing, capped at 60 days from creation. A simultaneous retry receives an ineligible response after the first extension. Other case edits keep the previously awarded deadline.

`POST /purge` accepts the stack's secret only in `X-Purge-Secret`. It prunes up to twenty expired guest cases, then uses service-only RPCs to take up to five expired personal cases or queued owner deletions. Attempts rotate to avoid starving other cases when one prefix fails. The API removes S3 objects before finalizing each personal case. Partial storage failure returns 503. Successful responses count only rows deleted by that call. `POST /guest` prunes up to twenty expired guests in the existing sample creation transaction. Guest evidence uses static files.

The nightly Lambda calls purge after a successful health check and alerts on failure. A dry run skips the purge. Logs contain aggregate counts and fixed failure messages. The existing 3 a.m. Toronto schedule remains the same.

## Deployment and verification

1. Apply migration `20261214120001_case_retention_and_purge.sql` after the sixteen predecessors. Check the previous Lambda's guest, personal, evidence and hearing paths with the upgraded schema. The older signatures remain available.
2. Coordinate the release with Mahyar. Apply migration 17 before promoting the new API. Use the reviewed SAM change set to add the bucket notification, the encrypted queue and its Lambda event source, and to pass the stack's existing `PurgeSecret` to the nightly function. Check that the bucket is unversioned. A code-only deployment without `CASE_STORAGE_EVENTS_READY` leaves owner deletion and purge unavailable. Allow time for the S3 EventBridge setting to take effect before exposing deletion.
3. On dev, use fictional files and two fictional users. Test **Keep it until after my hearing** and **Delete my case** in the browser. Confirm an upload form issued before deletion cannot create a lasting object. Verify the pending response, retries, empty S3 prefix, missing case and preserved anonymous metrics. Verify a delayed object notification removes an object for a deleted case and leaves an active case alone. Confirm unauthorized purge denial and the scheduled result. Check queue age and failed invocations during the release.
4. Production acceptance follows D87 and stays with the guest sample flow. Signed-in fixtures and S3 deletion acceptance belong on dev. The current confirmation uses its existing errors and retry action when the API returns a pending response. Review the pending experience with Mahyar before enabling it for testers.

For rollback, leave migration 17 in the ledger and preserve the queued deletion requests. Restore the previous compatible API revision if needed. The database gate still prevents new evidence forms for already-closing cases. Coordinate any rollback of the queue consumer separately so late uploads still get swept. Restoring an API revision cannot recover files or rows already deleted.
