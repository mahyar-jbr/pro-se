# Evidence replacement (SB-97)

## Proposed contract

`POST /evidence/upload-url` accepts an optional `replace` object with `exhibitId` and a client-generated `requestId`. The client keeps the request ID across retries of the same prepared file. The response still returns the original exhibit ID and number. `POST /evidence/:exhibitId/read` accepts an optional body with `replacementRequestId` to bind a read to that upload. Bodyless reads and ordinary uploads retain their existing request and response shapes. Both additions need contract review before publication. The prepared-byte SHA-256, content type and exact size remain in the signed POST policy and are checked again before the reader runs.

## Storage and ownership

Migration `20261216160001_replace_failed_evidence.sql` builds on SB-56. The reservation takes its owner from the caller's JWT and requires D77. It locks the case and rejects expired, unconsented and pending-deletion cases. Only a page-limit or unreadable failure is eligible. Concurrent distinct attempts are rejected while a reservation or read lease is active. An abandoned reservation may be replaced after six minutes. A successful reservation moves the exhibit to a new server-generated object key in the same case folder. The exhibit ID, number and timeline foreign keys stay fixed. Terminal validation failures stay on that exhibit, and network failures use the existing retry. An earlier request cannot reclaim a later replacement's slot or read its bytes.

The same database transaction records the superseded key for cleanup. New upload forms extend SB-56's case-deletion wait. The queue consumer uses the exact retired key so a delayed or duplicated write event deletes only the superseded object. Nightly purge claims up to five retired objects per request after a six-minute grace period. A failed deletion can be retried after its claim expires and a successful deletion leaves a private receipt until the case is deleted. Case deletion still sweeps the whole folder. Old upload forms target their old keys, and the object key for a new version is never reused.

The hearing keeps approved events and drops the structured exhibit reference whenever the associated file is unreadable. The scoring claim supplies only readable exhibits and the Clarity check credits only their numbers. Timeline storage and previously saved scores keep their existing records.

## Local and hosted verification

The native case-timeline suite has a storage integration test when `SB97_S3_ENDPOINT` points at a disposable S3-compatible fixture on `127.0.0.1`. Supply that fixture's access and secret keys in the process environment as `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. The test combines Hono, native PostgreSQL, signed multipart POSTs and signed downloads. It substitutes a provider fixture and an in-process transport for the managed Data API. It feeds synthetic object-created notifications to the real queue consumer.

After SB-56's staged deployment and acceptance, apply migration 18 on dev before publishing the SB-97 Lambda. Verify that the existing Lambda still handles ordinary uploads and reads, then promote the new Lambda before publishing the web picker. With fictional dev evidence, confirm replacement at ten files, an approved event retaining its exhibit reference, another failed replacement, duplicate and delayed uploads, deletion waiting for an outstanding form, retired-key retries and the signed download resolving to the new file. Confirm both hearing prompts and new Clarity scores use the readable exhibits. Production acceptance follows D87.

Keep migration 18 applied if rolling back. Before replacement has been used, the SB-56 Lambda can still handle the old flows on this schema. After any replacement, keep an SB-97-compatible API revision serving reads and queue cleanup. The older revision cannot read replacement generations. The web picker can be rolled back independently. Keep the SB-56 queue and purge active until cleanup has completed.
