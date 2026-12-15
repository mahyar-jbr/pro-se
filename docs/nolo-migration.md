# Nolo migration handoff

Stage 1 changes the source branding. The follow-up inventory covers 276 matching lines across 58 tracked text files. It matches the old name case-insensitively, with or without separators, and excludes this handoff and generated output.

The Gen 3 `backend.auth.appName` values are display strings used by managed auth pages and email. Stage 1 changes those values. The outer Amplify app name, auth URLs, D79 JWT identity and D77 controls keep their existing values. Verify a managed reset email on dev at the next approved deployment.

Coordinate the GitHub and domain cutovers with Mahyar. Before renaming GitHub, stage and verify the exact old and new OIDC subjects with their existing environment and audience restrictions. Add the Nolo origins to the approved Lambda and S3 CORS settings before routing traffic. Keep the previous web origin available during the session and reset-link transition. Review environment secrets, repository integrations and the live smoke targets in the same window.

Changing a physical AWS name can require replacement. Review a change set and service inventory first. Keep the Gen 3 identity, database and evidence paths together through any separate migration. Preserve existing storage keys, permissions, retention, quotas and anonymous metrics. Keep existing PostgreSQL names through backwards-compatible migrations, if a live rename is approved.

Use a coordinated compatibility window if local flags or browser keys are renamed later. Test active guest sessions, stored preferences, local scripted mode and pinned JWT identity before retiring the old keys. Preserve the quota hash domain and PostgreSQL identifiers unless an independently reviewed migration needs to move them. The short `SB-*` ticket IDs and `sb-` CSS names stay stable across all stages.

The review includes the public icon SVGs, new social card, five phone screenshots and sample evidence PDFs. Existing filenames and URLs stay stable. The three sample PDFs changed only in Author metadata. Original submission proofs remain historical. External AWS assets and hosted managed email remain release checks.

## Verification notes

The browser smoke passed on loopback with the production web build and the local scripted Hono backend. The guest flow covered the timeline, a round, Clarity, feedback and the browser print cover. Browser axe scans covered 13 views at 390 and 1440 CSS pixels in both themes. The same desktop rehearsal phase-list focus finding appeared in both themes on main and on this branch. The other 50 scans passed on each branch. Hosted email delivery and AWS acceptance are deferred to the approved release.

## Exact reference index

### Stage 2. Repository and domain cutover

| File | Lines | Reason |
| --- | --- | --- |
| [.github/workflows/smoke.yml](../.github/workflows/smoke.yml#L12) | 12, 21 | Current hosted URL needed for metadata, CORS, smoke tests or a runbook. |
| [README.md](../README.md#L190) | 190 | Current GitHub slug used by clone, API or administration references. |
| [api/src/selftest.ts](../api/src/selftest.ts#L6) | 6 | Current hosted URL needed for metadata, CORS, smoke tests or a runbook. |
| [infra/README.md](../infra/README.md#L177) | 177, 178 | Current GitHub slug used by clone, API or administration references. |
| [infra/README.md](../infra/README.md#L135) | 135 | Current hosted URL needed for metadata, CORS, smoke tests or a runbook. |
| [infra/api-deploy-role.yaml](../infra/api-deploy-role.yaml#L13) | 13 | Exact GitHub OIDC subject. Coordinate dual exact subjects with the rename. |
| [infra/ci-role.yaml](../infra/ci-role.yaml#L17) | 17 | Current GitHub slug used by clone, API or administration references. |
| [infra/ci-role.yaml](../infra/ci-role.yaml#L12) | 12 | Exact GitHub OIDC subject. Coordinate dual exact subjects with the rename. |
| [infra/deploy-role.yaml](../infra/deploy-role.yaml#L16) | 16 | Current GitHub slug used by clone, API or administration references. |
| [infra/deploy-role.yaml](../infra/deploy-role.yaml#L11) | 11 | Exact GitHub OIDC subject. Coordinate dual exact subjects with the rename. |
| [web/README.md](../web/README.md#L69) | 69 | Current hosted URL needed for metadata, CORS, smoke tests or a runbook. |
| [web/index.html](../web/index.html#L17) | 17, 20, 28 | Current hosted URL needed for metadata, CORS, smoke tests or a runbook. |
| [web/smoke/pictures.smoke.ts](../web/smoke/pictures.smoke.ts#L7) | 7 | Current hosted URL needed for metadata, CORS, smoke tests or a runbook. |
| [web/smoke/sample-round.smoke.ts](../web/smoke/sample-round.smoke.ts#L7) | 7, 73 | Current hosted URL needed for metadata, CORS, smoke tests or a runbook. |
| [web/src/brand.test.ts](../web/src/brand.test.ts#L36) | 36 | Current hosted URL needed for metadata, CORS, smoke tests or a runbook. |

### Stage 2. Coordinated operations changes

| File | Lines | Reason |
| --- | --- | --- |
| [.github/workflows/ci.yml](../.github/workflows/ci.yml#L121) | 121 | Exact SSM parameter path shared by the application and scoped IAM grants. |
| [ARCHITECTURE.md](../ARCHITECTURE.md#L68) | 68, 540 | Existing Anthropic workspace and US-only inference policy. |
| [ai/scripts/prerender-voices.ts](../ai/scripts/prerender-voices.ts#L7) | 7 | Existing developer AWS CLI profile used in operational examples. |
| [ai/src/anthropic.ts](../ai/src/anthropic.ts#L4) | 4 | Existing Anthropic workspace and US-only inference policy. |
| [ai/src/config.ts](../ai/src/config.ts#L35) | 35 | Exact SSM parameter path shared by the application and scoped IAM grants. |
| [infra/README.md](../infra/README.md#L71) | 71, 77, 80 | Exact SSM parameter path shared by the application and scoped IAM grants. |
| [infra/README.md](../infra/README.md#L24) | 24 | Existing developer AWS CLI profile used in operational examples. |
| [infra/ci-role.yaml](../infra/ci-role.yaml#L71) | 71 | Exact SSM parameter path shared by the application and scoped IAM grants. |
| [infra/template.yaml](../infra/template.yaml#L11) | 11 | Description of the deployed stack and its current purpose. |
| [infra/template.yaml](../infra/template.yaml#L58) | 58, 133 | Exact SSM parameter path shared by the application and scoped IAM grants. |
| [infra/template.yaml](../infra/template.yaml#L205) | 205 | Existing SNS topic display label. Coordinate with the notification owner. |

### Later infrastructure stage. Physical resource names

| File | Lines | Reason |
| --- | --- | --- |
| [.github/workflows/ci.yml](../.github/workflows/ci.yml#L215) | 215 | Exact AWS app identity used by deploy, usage or environment guards. |
| [.github/workflows/ci.yml](../.github/workflows/ci.yml#L307) | 307 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [ARCHITECTURE.md](../ARCHITECTURE.md#L91) | 91, 561 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [amplify.jsonc](../amplify.jsonc#L5) | 5 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [api/src/selftest.ts](../api/src/selftest.ts#L78) | 78 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [api/src/speech-cap.ts](../api/src/speech-cap.ts#L21) | 21 | Exact AWS app identity used by deploy, usage or environment guards. |
| [api/test/selftest.test.ts](../api/test/selftest.test.ts#L18) | 18 | Exact AWS app identity used by deploy, usage or environment guards. |
| [api/test/selftest.test.ts](../api/test/selftest.test.ts#L22) | 22, 47 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [api/test/speech-cap.test.ts](../api/test/speech-cap.test.ts#L53) | 53 | Exact AWS app identity used by deploy, usage or environment guards. |
| [api/test/speech-cap.test.ts](../api/test/speech-cap.test.ts#L54) | 54 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [api/test/usage.test.ts](../api/test/usage.test.ts#L17) | 17, 37, 43, 57, 63, 98, 100, 131, 132, 136 | Exact AWS app identity used by deploy, usage or environment guards. |
| [db/README.md](../db/README.md#L25) | 25 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [db/case-timeline.md](../db/case-timeline.md#L9) | 9 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [infra/README.md](../infra/README.md#L14) | 14, 31, 37, 44, 49, 63, 67, 90, 93, 104, 120, 133, 170, 171, 172, 182, 184, 186 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [infra/api-deploy-role.yaml](../infra/api-deploy-role.yaml#L4) | 4, 22, 46, 47, 57, 58 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [infra/ci-role.yaml](../infra/ci-role.yaml#L38) | 38 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [infra/deploy-api-code.sh](../infra/deploy-api-code.sh#L10) | 10 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [infra/deploy-role.yaml](../infra/deploy-role.yaml#L22) | 22 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [infra/samconfig.toml](../infra/samconfig.toml#L8) | 8, 16 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [infra/template.yaml](../infra/template.yaml#L4) | 4 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [migrations/README.md](../migrations/README.md#L73) | 73, 84, 115 | Existing AWS app, stack or role identifier and its scoped consumers. |
| [migrations/README.md](../migrations/README.md#L75) | 75, 85, 87 | Legacy backend and stack names used by live migration and proof runbooks. |
| [web/README.md](../web/README.md#L56) | 56 | Existing AWS app, stack or role identifier and its scoped consumers. |

### Compatibility. Keep through the rebrand

| File | Lines | Reason |
| --- | --- | --- |
| [api/README.md](../api/README.md#L21) | 21 | Existing local-only fixture variable used by scripts and tests. |
| [api/src/dev.ts](../api/src/dev.ts#L8) | 8, 9, 14 | Existing local-only fixture variable used by scripts and tests. |
| [api/src/rate-limits.ts](../api/src/rate-limits.ts#L22) | 22 | Keep the guest-IP HMAC namespace stable across daily quota windows. |
| [api/stubs/README.md](../api/stubs/README.md#L7) | 7, 13 | Existing local-only fixture variable used by scripts and tests. |
| [api/test/dev.test.ts](../api/test/dev.test.ts#L14) | 14, 145 | Existing local-only fixture variable used by scripts and tests. |
| [db/README.md](../db/README.md#L68) | 68 | Disposable database name or Unix socket guard used by the native suites. |
| [db/README.md](../db/README.md#L83) | 83 | Existing local-only fixture variable used by scripts and tests. |
| [db/case-timeline.md](../db/case-timeline.md#L45) | 45 | Disposable database name or Unix socket guard used by the native suites. |
| [db/hearing.md](../db/hearing.md#L16) | 16 | Disposable database name or Unix socket guard used by the native suites. |
| [db/test/case-timeline-postgres.test.mjs](../db/test/case-timeline-postgres.test.mjs#L13) | 13 | Disposable database name or Unix socket guard used by the native suites. |
| [db/test/guest-postgres.test.mjs](../db/test/guest-postgres.test.mjs#L14) | 14 | Disposable database name or Unix socket guard used by the native suites. |
| [db/test/hearing-postgres.test.mjs](../db/test/hearing-postgres.test.mjs#L103) | 103, 115, 117, 118, 119, 237, 282 | Database schema or D77 transaction marker used by the active schema. |
| [db/test/hearing-postgres.test.mjs](../db/test/hearing-postgres.test.mjs#L12) | 12 | Disposable database name or Unix socket guard used by the native suites. |
| [db/test/sb28-postgres.mjs](../db/test/sb28-postgres.mjs#L216) | 216, 218, 221, 273, 350 | Database schema or D77 transaction marker used by the active schema. |
| [db/test/sb28-postgres.mjs](../db/test/sb28-postgres.mjs#L14) | 14, 20 | Disposable database name or Unix socket guard used by the native suites. |
| [db/test/score-postgres.test.mjs](../db/test/score-postgres.test.mjs#L128) | 128, 168 | Database schema or D77 transaction marker used by the active schema. |
| [db/test/score-postgres.test.mjs](../db/test/score-postgres.test.mjs#L11) | 11 | Disposable database name or Unix socket guard used by the native suites. |
| [migrations/README.md](../migrations/README.md#L49) | 49 | Database schema or D77 transaction marker used by the active schema. |
| [migrations/README.md](../migrations/README.md#L129) | 129 | Disposable database name or Unix socket guard used by the native suites. |
| [web/.env.example](../web/.env.example#L14) | 14 | Existing local-only fixture variable used by scripts and tests. |
| [web/README.md](../web/README.md#L32) | 32, 55 | Existing local-only fixture variable used by scripts and tests. |
| [web/src/api/client.test.ts](../web/src/api/client.test.ts#L146) | 146, 148 | Existing browser storage key. Keep active guest sessions and preferences readable. |
| [web/src/api/client.ts](../web/src/api/client.ts#L105) | 105 | Existing browser storage key. Keep active guest sessions and preferences readable. |
| [web/src/components/BeforeRound.tsx](../web/src/components/BeforeRound.tsx#L19) | 19 | Existing browser storage key. Keep active guest sessions and preferences readable. |
| [web/src/screens/BeforeStart.test.tsx](../web/src/screens/BeforeStart.test.tsx#L86) | 86, 97, 104 | Existing browser storage key. Keep active guest sessions and preferences readable. |
| [web/src/screens/Rehearsal.tsx](../web/src/screens/Rehearsal.tsx#L45) | 45 | Existing browser storage key. Keep active guest sessions and preferences readable. |
| [web/src/screens/RehearsalVoice.test.tsx](../web/src/screens/RehearsalVoice.test.tsx#L29) | 29, 30, 179 | Existing browser storage key. Keep active guest sessions and preferences readable. |

### Permanent. Historical records and immutable SQL

| File | Lines | Reason |
| --- | --- | --- |
| [ARCHITECTURE.md](../ARCHITECTURE.md#L603) | 603, 645 | Captured architecture decision or historical test result. |
| [BACKLOG.md](../BACKLOG.md#L41) | 41, 55, 64, 218, 234 | Completed ticket and its original acceptance record. |
| [db/README.md](../db/README.md#L23) | 23 | Published workflow record on the original repository. |
| [db/case-timeline.md](../db/case-timeline.md#L15) | 15 | Published ticket discussion on the original repository. |
| [db/hearing.md](../db/hearing.md#L33) | 33 | Published ticket discussion on the original repository. |
| [db/score-feedback.md](../db/score-feedback.md#L13) | 13 | Published ticket discussion on the original repository. |
| [docs/design/credits.md](../docs/design/credits.md#L9) | 9, 13, 14, 17 | Artwork provenance under its original project name. |
| [docs/proof/README.md](../docs/proof/README.md#L40) | 40, 42, 56, 57 | Original hackathon and deployment evidence. |
| [docs/proof/sb13-create-apps.log](../docs/proof/sb13-create-apps.log#L1) | 1, 7, 22, 23, 30, 34, 65, 67, 84, 86, 104, 117, 136, 137, 138, 139, 148, 158, 159, 162, 171, 179, 187, 188 | Original hackathon and deployment evidence. |
| [migrations/20261208200501_create_cases.sql](../migrations/20261208200501_create_cases.sql#L33) | 33, 34, 38, 73, 75 | Immutable SQL. Its live schema and authorization names are listed separately below. |
| [migrations/20261208200502_create_exhibits.sql](../migrations/20261208200502_create_exhibits.sql#L15) | 15, 42, 44 | Immutable SQL. Its live schema and authorization names are listed separately below. |
| [migrations/20261208200505_create_rounds.sql](../migrations/20261208200505_create_rounds.sql#L28) | 28, 42, 44 | Immutable SQL. Its live schema and authorization names are listed separately below. |
| [migrations/20261208202101_enforce_server_write_boundaries.sql](../migrations/20261208202101_enforce_server_write_boundaries.sql#L57) | 57, 89, 92 | Immutable SQL. Its live schema and authorization names are listed separately below. |
| [migrations/20261208202102_authorize_server_writes.sql](../migrations/20261208202102_authorize_server_writes.sql#L33) | 33, 46, 50, 52, 56, 63, 67, 69, 76, 80, 89, 93, 95, 102, 106, 108 | Immutable SQL. Its live schema and authorization names are listed separately below. |
| [migrations/20261209205501_score_and_feedback.sql](../migrations/20261209205501_score_and_feedback.sql#L2) | 2, 3, 4, 6, 11, 12, 16, 29, 40, 48, 54, 59, 61, 64, 73, 82, 84, 85, 90, 119, 120, 124, 132, 139, 140, 141, 142, 150, 151, 175, 176, 184, 185 | Immutable SQL. Its live schema and authorization names are listed separately below. |
| [migrations/20261209210001_limit_hearing_rounds.sql](../migrations/20261209210001_limit_hearing_rounds.sql#L2) | 2, 3, 4, 6, 15, 16, 19, 22, 31, 35, 41, 44, 45, 48, 49, 51, 61, 62, 64, 67, 68, 77, 117, 119 | Immutable SQL. Its live schema and authorization names are listed separately below. |
| [migrations/README.md](../migrations/README.md#L51) | 51 | Published ticket discussion on the original repository. |
