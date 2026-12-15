# API

The Nolo API: one Hono app that serves every route in `contract.ts`. In AWS it runs on a Lambda behind a Function URL (deployed by `infra/template.yaml`); locally it runs with plain Node, with no Docker and no AWS.

| Path | What it does |
|---|---|
| `contract.ts` | The API contract: every route's request and response types, the AI module's interface and shared limits. Changes need Mahyar's and Kasra's approval |
| `src/app.ts` | The shared Hono app. The Lambda serves `/health` and uses the contract's error shape for unknown paths |
| `src/lambda.ts` | The Lambda handler for Function URL requests |
| `src/speech-routes.ts` | `POST /speech` (SB-88): speaks one AI line of the caller's own round, found by its number, never text the client sends |
| `src/speech-cap.ts` | The voices' daily cap (D105): counts each new line's characters in `usage/speech/<YYYY-MM-DD>.json` in the stack's bucket with a conditional write, and says no past 14,000 a day in production or 2,000 on dev, or when the count can't be read or written |
| `src/nightly.ts` | The nightly check: calls `/health` and emails an alert through SNS if it fails |
| `src/dev.ts` | The local server, on http://127.0.0.1:8787, with optional [scripted routes](stubs/README.md) |
| `scripts/bundle.ts` | Bundles both handlers, with the AI module and the contract, into `dist/` for `sam deploy` |
| `test/` | Unit tests and local HTTP integration tests |

```bash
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

The browser uses the Gen 3 client in token mode and keeps the session in `sessionStorage` (D79). Hono verifies the access token against the configured backend's `/auth/jwks` with its publishable key. Verification requires ES256, the backend origin as issuer and audience, an expiry and a nonblank subject. The request keeps the verified subject for server-side ownership decisions and forwards the original JWT to the Data API. An invalid Authorization header returns an uncached 401 even when a guest token is present.

| Protected routes | Ownership check |
|---|---|
| `GET /cases`, `POST /cases`, `PATCH /cases/:id` | A signed-in JWT is required. The list and edits are scoped to the caller's unexpired cases through RLS. Creation records consent, and the database derives the owner from `auth.uid()`. Both writes require D77. |
| `GET /cases/:id`, `PUT /cases/:id/timeline` | The case snapshot and timeline RPCs check the owner. Signed-in replacement also requires D77. |
| `POST /rounds`, `POST /turn` | The hearing RPCs check case ownership and expiry. Signed-in writes require D77. The daily round quota follows PostgreSQL's `auth.uid()`. |
| `POST /score`, `POST /feedback` | The scoring RPCs check the owning, unexpired round and its private metrics association. Signed-in writes require D77. |
| `POST /speech` | The hearing-context RPC checks access before any saved AI reply is spoken. The signed-in hourly cap follows the verified subject across token renewal. |

Guest calls use the existing SigV4 transport and the database checks the digest, case and expiry. `POST /guest` and `GET /health` are public. The route inventory above covers the current Lambda.

1. Use a disposable Finch-backed Gen 3 project with all fifteen migrations and a local D77 proof initialized as described in the [migration runbook](../migrations/README.md#initialize-the-d77-proof-hash). Use two fictional accounts. In a real browser, test sign-up with email verification off, sign-in, reload, JWT renewal before expiry, sign-out and closing and reopening the tab. Verify the session stays in tab storage and the API receives the access token.
2. Create a case for each user with consent, and check that a request without consent is refused. Confirm each list only shows its owner's unexpired cases, cross-user edits return 404, and case-management routes reject guest credentials. Run signed-in create and edit with a wrong D77 proof and confirm they return 403. Approve an event for each user's hearing checks. [Case management verification](../db/case-management.md#verification-and-release)
3. For the other protected routes, test the owner, the other user's credentials, and the allowed guest paths and their ownership boundaries. Across all protected routes, test missing credentials and an invalid Bearer header alongside a valid guest token. Check forged and expired JWTs, and use a signed test fixture to check issuer, audience and missing claims independently of the signature check. Test scoring and feedback, owned speech, the account's daily hearing limit and the speech cap across token renewal.
4. Use **Forgot your password?** on the built site. Request a link for a fictional account and for an unregistered address and compare the confirmation. Open the Mailpit email, wait for the token to leave the address bar, and change the password in the browser. Confirm the old password fails, the new one can read the account's case, and both previously signed-in browser sessions return to sign-in. The local Data API can still accept an already-issued JWT until its expiry. Check Hono rejects that JWT once expired, separately from checking session revocation. [Amplify password reset](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-password.html#reset-a-password) · [Local auth and Mailpit](https://docs.aws.amazon.com/amplify/latest/userguide/backend-local-auth.html#read-auth-emails) · [Amplify session behaviour](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-sessions.html#tokens-for-data-api-calls)
5. Reopen the used email link. Request a second reset with another fictional account and let it expire before reopening it. For a faster expiry test, set `emailAndPassword.resetPasswordTokenExpiresIn` to `300` only in the disposable project's configuration. Open a copy of each form before use or expiry, then try to submit it afterwards to exercise the app's **Get a new link** state.

### Used and expired email links

Amplify Gen 3 sends valid links to the trusted `redirectTo` set by the browser. Used or expired email links stop at the backend's `/auth/callback/error` page with `INVALID_TOKEN`. The supported auth configuration controls the token lifetime and trusted origins. It has no setting to send this error back to Nolo at `/reset-password?error=INVALID_TOKEN`. Nolo already accepts that query and offers a new link when Gen 3 rejects a token after the form has opened. [Amplify password reset errors](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-password.html#errors) · [Supported auth configuration](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-config.html)

From the managed error page, return to Nolo's sign-in page and choose **Forgot your password?** again. An approved custom SMTP setup could add a separate link to `/forgot-password` in the reset email alongside the managed reset link. The separate link would carry no reset token and would let the user request a fresh email. [Amplify email templates](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-email.html#change-the-email-templates)
