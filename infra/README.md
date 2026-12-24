# Infrastructure

AWS resources Pro Se runs in its own account, in us-east-1, as CloudFormation and AWS SAM templates. Amplify Gen 3 itself (hosting, Postgres, sign-in, the Data API) is set up by `amplify.jsonc` at the repo root, not here.

| Template | What it creates |
|---|---|
| `template.yaml` (+ `samconfig.toml`) | The API stack, once per Amplify app: the Hono API on Lambda, the evidence bucket and the nightly check |
| `ci-role.yaml` | GitHub's OIDC provider and the role CI's guard-live job assumes to run the guard test set against the live model before every deploy (D91). It trusts only this repository's `guard-live` environment, which accepts `main` only, and may only read the Anthropic key's one SSM parameter and call Nova 2 Lite through the `us.` profile |
| `deploy-role.yaml` | The role CI's "Deploy production" job assumes to run `aws amplifygen3 deploy -e production`. Only this repository's `production` environment can assume it |
| `deploy-site-copy.sh` (a script, no template) | Builds the site with production's settings and uploads it to `pro-se`, the app behind the public address. See [The Pro Se address](#the-pro-se-address) |
| `ai-cap.sh` (a script, no template) | Shows what the AI has cost today, and can raise its daily cap for that day. See [The AI's daily cost cap](#the-ais-daily-cost-cap) |
| `api-deploy-role.yaml` (+ `deploy-api-code.sh`) | The role CI's "Deploy the API" job assumes to put new code on the API stacks' Lambdas: update the code, publish a version, move the `live` alias. Nothing else. Only this repository's `api-production` environment can assume it |

## Signing in to AWS

Local AWS work (stack deploys, change sets, `aws amplifygen3` on dev) uses console credentials through `aws login`, with no access keys. The `shadowbox` profile in `~/.aws/config` holds only `login_session` (your IAM user) and `region = us-east-1`. Sign in with:

```bash
aws login --profile shadowbox
aws sts get-caller-identity --profile shadowbox   # answers as your IAM user
```

The CLI refreshes the credentials by itself while the login session lasts. When it says "Your session has expired", run `aws login --profile shadowbox` again. The IAM user needs the AWS managed policy `SignInLocalDevelopmentAccess` (`signin:AuthorizeOAuth2Access` and `signin:CreateOAuth2Token`).

**If the browser shows `400 Bad Request` at `signin.aws.amazon.com/oauth`** and the CLI just waits, the cause is a known AWS sign-in issue with stale console cookies ([aws/aws-cli#10186](https://github.com/aws/aws-cli/issues/10186)). On Dec 16 this fixed it: sign in to the AWS console yourself first, as your IAM user (not the root email), then run `aws login --profile shadowbox` again. Updating the CLI doesn't help.

## The API stack

One stack per Amplify Gen 3 app: `shadowbox-dev-api` for the dev app and `shadowbox-api` for production. Each holds:

- **The API:** the Hono app in `api/` on one Lambda, behind a Function URL with CORS for the app's addresses only. Every deploy publishes a version and points the `live` alias at it. It runs at most 50 requests at once in production and 10 on dev.
- **The evidence bucket:** private, encrypted, HTTPS only, with CORS for pre-signed POST uploads from the app. A lifecycle rule deletes anything under `cases/` after 61 days, as a backstop to the nightly purge, and another deletes the AI's daily counts after a day.
- **The nightly check:** a Lambda that EventBridge Scheduler runs at 3 AM Toronto time. It calls `/health` and emails the alert address through SNS if it fails. In production a second schedule uses the same Lambda to keep the app awake during judging. See [Awake during judging](#awake-during-judging).

The API may call Nova 2 Lite only through the `us.` inference profile, so prompts stay in US Regions.

### Deploy

Needs the AWS CLI, the AWS SAM CLI and Pro Se's AWS account. Bundle from the repo root, then deploy from `infra/`, where SAM finds `template.yaml` and `samconfig.toml`. If SAM can't read your `aws login` session, run `eval "$(aws configure export-credentials --profile shadowbox --format env)"` first.

```bash
# 1. Bundle the Lambda code into api/dist
npm ci --prefix ai && npm ci --prefix api && npm run bundle --prefix api

# 2. Read the backend's URL and publishable key for the app
aws amplifygen3 backend info -e production --app shadowbox --output json

# 3. Deploy (dev: --config-env dev, and the dev app's values). SAM shows the change set
#    and asks before it changes anything.
cd infra
sam deploy --config-env prod --parameter-overrides \
  AppName=shadowbox \
  AllowedOrigins=https://pro-se.amplify.app,https://shadowbox.amplify.app \
  BackendUrl=<BackendUrl> PublishableKey=<PublishableKey> \
  PurgeSecret=<32+ random characters> WriteProof=<64 hex characters> \
  AlertEmail=<alert address> AppVersion=$(git -C .. rev-parse --short HEAD) DeployId=$(date +%s)
```

Then confirm the SNS subscription email, and check the stack's `ApiUrl` output: `curl <ApiUrl>health` answers `{"ok":true,...}`. The web app's `VITE_API_BASE_URL` is that `ApiUrl` without its trailing slash: `aws amplifygen3 var set VITE_API_BASE_URL <ApiUrl without the slash> -e production --app shadowbox` (dev: `-e preview --app shadowbox-dev`), then the app's next deploy builds it in.

**The purge secret.** Make it with `openssl rand -hex 24` for a stack's first deploy. On later deploys, pass the one the stack already has, so it doesn't change under you:

```bash
FN=$(aws cloudformation describe-stack-resource --stack-name shadowbox-api \
  --logical-resource-id ApiFunction --query StackResourceDetail.PhysicalResourceId --output text)
PURGE=$(aws lambda get-function-configuration --function-name "$FN" \
  --query Environment.Variables.PURGE_SECRET --output text)
# ... sam deploy ... PurgeSecret="$PURGE" ...
```

To keep a copy in a password manager, copy it straight to the clipboard, paste it, then copy something else. It never shows on screen and never goes in an email or a file: `aws lambda get-function-configuration --function-name "$FN" --query Environment.Variables.PURGE_SECRET --output text | pbcopy`.

**The write proof** (D77). Make each stack's `WriteProof` with `openssl rand -hex 32` for its first deploy, a different one per app; on later deploys pass the one the stack already has (`--query Environment.Variables.WRITE_PROOF`, as for the purge secret). Then store its SHA-256 hash, never the proof itself, in that app's database, once after the backend's first deploy with SB-28's migrations:

```bash
HASH=$(aws lambda get-function-configuration --function-name "$FN" \
  --query Environment.Variables.WRITE_PROOF --output text | tr -d '\n' | shasum -a 256 | cut -d' ' -f1)
aws amplifygen3 db query --app shadowbox --env production \
  "insert into private.write_proof (hash) values (decode('$HASH', 'hex'))"
```

For the dev app, use `--app shadowbox-dev --env preview`. Until that row exists, every write answers `403`. To change the proof, insert the new hash, deploy the stack with the new proof, then delete the old row.

### The model and its key

The stack's `AiProvider` picks where the API's model calls go (D90), set as `AI_PROVIDER` on the Lambda: `anthropic` for Claude through the Anthropic API, or `nova` for Nova 2 Lite on Bedrock. It defaults to `nova`, so a stack changes provider only when its own deploy says so. The Anthropic key lives only in the SSM SecureString `/shadowbox/anthropic-api-key` in us-east-1, in the Shadowbox workspace of the Claude Console (a monthly spend limit, US-only inference). The API role may read that one parameter and nothing else in SSM; the Lambda reads it once per container and never logs it. Every request also asks for US-only inference (`inference_geo: "us"`).

When that limit or the credits are used up, the app finishes rounds on its own lines, and the nightly check emails us "the AI isn't answering" with the reason (SB-157).

Mahyar stores or replaces the key himself, at a hidden prompt, so it never lands in shell history, a file or a message:

```bash
read -rs "KEY?Anthropic key (hidden): "; echo
printf '%s' "$KEY" | aws ssm put-parameter --region us-east-1 --name /shadowbox/anthropic-api-key \
  --type SecureString --tier Standard --overwrite --value file:///dev/stdin
unset KEY
aws ssm get-parameter --region us-east-1 --name /shadowbox/anthropic-api-key --with-decryption \
  --query 'length(Parameter.Value)'    # a length, never the key
```

To switch a stack, add `AiProvider=anthropic` (or `nova`) to its `sam deploy --parameter-overrides`. A new container reads a replaced key; to make every container read it at once, deploy the stack again.

### Spoken replies

The API's role may call Amazon Polly's `SynthesizeSpeech` in us-east-1 only (SB-88). `POST /speech` speaks one AI line of the caller's own round, found by its number, never text the client sends; lines that are the same for everyone are static files under `/voice` on the site (`npm run voices:prerender` in `ai/`). Each request logs one `tts_call` line with the characters billed, never the text. Polly bills by character: about $30 per million for the generative voices, so a full round with no static lines is about 6 cents.

**The daily cap (D105).** Before each call to Polly, the API adds the line's characters to the day's count: `usage/speech/<YYYY-MM-DD>.json` (UTC days) in the stack's own bucket, outside every user's folder, holding only `{date, characters}`. It writes with `If-Match` on the ETag it read (`If-None-Match: *` for the day's first line), so two servers can't both spend the last characters. Past 14,000 characters a day in production (`AppName=shadowbox`) or 2,000 on dev, or when the count can't be read or written, `/speech` answers `429`, logs a `tts_cap` line (counts only) and the browser reads the line in the device's own voice. Lines kept in memory and the static files never count. The role's existing S3 access to its bucket covers it, so there is no template change. Today's count:

```bash
BUCKET=$(aws cloudformation describe-stacks --stack-name shadowbox-api \
  --query "Stacks[0].Outputs[?OutputKey=='EvidenceBucketName'].OutputValue" --output text)
aws s3 cp "s3://${BUCKET}/usage/speech/$(date -u +%F).json" -
```

### The AI's daily cost cap

The AI may cost $1.60 a day in production (`AppName=shadowbox`) and 40 cents on dev (SB-161, `api/src/ai-cap.ts`). The API adds up what each model call cost, from its tokens, in `usage/ai/<YYYY-MM-DD>.json` (UTC days) in the stack's own bucket, outside every user's folder. The file holds the day's total and each network's part, under a scrambled name that changes every day, never an address or any text. A lifecycle rule deletes it after a day.

- **A normal turn isn't slower.** Each call is checked against the count its server saw last. The server reads and writes the count once per request, while the request waits for the model's answer, with `If-Match` on the ETag it read. A new server starts with its second request, because its first still has connections to open. So a day can go over by a few turns.
- **At three quarters of the cap**, everything but the crisis check stops until midnight UTC (7 PM in Toronto in winter). Rounds go on from the app's own lines, the score uses its rules, and files can't be read. The last quarter is kept for the crisis check. If that's used up too, the crisis rules still work.
- **One network** can use a quarter of production's day at most. On dev it can use the whole day, because dev is for our tests.
- **If the count can't be read or written**, the AI goes on, and the API logs an `ai_cap` line with the error's name.
- **We hear about it the next morning.** The nightly check emails us when the cap was reached, or when the count can't be read.

To see today's cost, or to raise the cap for today only, on a day when many people practise:

```bash
infra/ai-cap.sh shadowbox      # today's cost and cap
infra/ai-cap.sh shadowbox 3    # today's cap is now $3
```

The usual caps are in `api/src/ai-cap.ts`. The live checks below don't count toward them.

### Nova's Region

The API calls Nova 2 Lite through the `us.` profile, which keeps prompts in US Regions wherever it's called from. It calls from us-east-1 unless the stack's `NovaRegion` says otherwise (`us-east-1`, `us-east-2` or `us-west-2`, set as `NOVA_REGION` on the Lambda). A new account can get Nova access and quotas in one US Region before another (check with `aws bedrock get-foundation-model-availability --region <r> --model-id amazon.nova-2-lite-v1:0` and the Bedrock quotas in Service Quotas). To switch, add `NovaRegion=<r>` to the `sam deploy` above, update the CI role stack (`ci-role.yaml`, which already allows all three), and set the repo variable for the live guard set: `gh variable set NOVA_REGION --body <r>`.

### New code from CI

After every check passes on `main`, CI's "Deploy the API" job bundles `api/` and runs `infra/deploy-api-code.sh` on `shadowbox-dev-api`, then `shadowbox-api`. It runs only when something bundled into the API changed since the last successful API deploy, or when "Run workflow" starts it. For each stack it:

1. updates the API function's code and publishes a version;
2. moves the `live` alias to it;
3. checks `/health`, and moves the alias back if it doesn't answer ok, which also stops production from getting the code;
4. updates the nightly check's code.

It never changes the template or the settings (backend, secrets, origins): those still go through `sam deploy` above, with its change set. `/health` reports the commit built into the bundle.

**A release window** (a migration the new API code needs): pause API deploys (`gh variable set DEPLOY_API --body off`) before the merge. The merge's run deploys production's site and applies the migration; its "Deploy production" log says how many were applied. Then `gh variable set DEPLOY_API --body on` and press "Run workflow" on `main` (`gh workflow run ci.yml --ref main`): the live guard set runs on it too, then the API goes to dev and production. "Run workflow" also redeploys production's site, which takes a few build minutes.

### Run the nightly check by hand

Pass `{"dryRun":true}`, so it logs what it would email instead of emailing. It also asks the stack's AI one made-up question (about 0.02 cents). On dev, a dry run is the only time it does:

```bash
FN=$(aws cloudformation describe-stack-resource --stack-name shadowbox-dev-api \
  --logical-resource-id NightlyFunction --query StackResourceDetail.PhysicalResourceId --output text)
aws lambda invoke --function-name "$FN" --cli-binary-format raw-in-base64-out \
  --payload '{"dryRun":true}' /dev/stdout
```

Deploys never run it: only its 3 AM schedule does.

### Awake during judging

On weekdays from January 18 to February 12, 2027, the `shadowbox-awake` schedule starts the nightly Lambda every 3 minutes with `{"job":"awake"}`, and it calls `/health` (SB-169). The exact days and hours, and the stop before 75 backend hours, are in `api/src/awake.ts`. The schedule starts firing on January 1 and does nothing before the 18th. Dev has the same schedule, switched off.

- **The code goes out first, then the template.** Older code doesn't know the job, so it would run a whole nightly check every 3 minutes. `sam deploy` from the repo brings both at once.
- **Try any moment by hand** on dev, with the `FN` from above. It makes the same two calls as the real run, and a dry run never emails:

  ```bash
  aws lambda invoke --function-name "$FN" --cli-binary-format raw-in-base64-out \
    --payload '{"job":"awake","at":"2027-01-19T15:00:00Z","dryRun":true}' /dev/stdout
  ```

- **See what it did:** search the nightly Lambda's log for `awake`. Each line has the month's backend hours, or the reason there was no call.
- **Switch it off early:** in the AWS console, EventBridge, Schedules, `shadowbox-awake`, Disable. The nightly check goes on.

### Live checks from the dev Lambda

A direct invoke runs a live check inside the dev API Lambda, against the fictional sample case (`api/src/selftest.ts`). Only IAM principals can invoke it directly, the public Function URL can't, and the production stack refuses:

```bash
FN=$(aws cloudformation describe-stack-resource --stack-name shadowbox-dev-api \
  --logical-resource-id ApiFunction --query StackResourceDetail.PhysicalResourceId --output text)
SITE=https://preview-6yth--shadowbox-dev.amplify.app
# Keep the braces: in zsh, "$FN:live" reads :l as "lowercase" and calls a function that doesn't exist.
aws lambda invoke --function-name "${FN}:live" --cli-binary-format raw-in-base64-out --cli-read-timeout 300 \
  --payload "{\"selfTest\":\"image\",\"siteUrl\":\"$SITE\"}" /dev/stdout    # one model call with an image (SB-14)
#   {"selfTest":"reader","siteUrl":"..."}  the six sample files, each under 10 s (SB-15)
#   {"selfTest":"turns","count":20}        median turn time and schema checks (SB-17)
#   {"selfTest":"play","phase":"respondent_case","answers":["Why did the technician not come?"],"runs":5}
#       made-up answers played from any part of the hearing, with the lines that came back; add
#       "caseType":"SMALL_CLAIMS" for a fictional claim or "score":true for the score (SB-127);
#       "say":{"t6.applicant.started":"On November 3.","*":"No."} answers by the question's ID or its
#       own words instead of in order, so a round that leaves questions out still gets the right answers (SB-126)
```

### Roll back the API

```bash
aws lambda list-versions-by-function --function-name <ApiFunction name> --query 'Versions[].Version'
aws lambda update-alias --function-name <ApiFunction name> --name live --function-version <last good version>
```

The Function URL serves the `live` alias, so this takes effect at once. The next `sam deploy` moves the alias forward again.

**Hearing packs (SB-57).** The first successful guest PDF object write is the rollback boundary, even if nobody downloads the file. `VITE_PACK_PDF` controls the web button. `deploy-api-code.sh` switches the `live` alias before the health probe, so an authorized pack request can write to S3 during that check.

For the first rollout, apply migration 19 after migration 18, then stage a reviewed cleanup-only API and nightly bundle. That API leaves generation unavailable while keeping the guest-pack purge and SQS consumer active. Verify the cleanup-only version is live before promoting a bundle that serves packs. A failed health check then restores a version that can clean up objects written during the promotion.

After a guest PDF write, restore a cleanup-capable revision or complete a verified drain of guest objects, cleanup receipts and queued notifications before reverting to a pre-SB-57 API. Follow the [hearing pack deployment and rollback procedure](../db/hearing-pack.md#deploy-and-roll-back) for the staging and drain checks.

## The Pro Se address

https://pro-se.amplify.app is a second Amplify app, `pro-se`, with no backend: Basic allows two per account, and production and dev use both. It serves the same site as https://shadowbox.amplify.app, on production's backend and API. After each production deploy, CI runs `infra/deploy-site-copy.sh shadowbox production pro-se production`, which reads production's plain variables, backend URL and publishable key, builds the site in GitHub Actions and uploads it. If one of those addresses is missing from the built site, it stops before the upload. So `pro-se` needs no variables of its own: change a switch on `shadowbox`, then "Run workflow" puts it on both addresses.

Two lists must name an address before its pages can sign in, call the API or upload:

- **Sign-in:** `trustedOrigins` in `amplify.jsonc`, under `env.production.backend.auth`. It takes effect with the next production deploy. Password-reset links go back to the address that asked for them.
- **The API and the upload bucket:** the API stack's `AllowedOrigins`, comma-separated. To change only that on a stack that is already running, make a change set, check that it lists nothing but `ApiFunctionUrl` and `EvidenceBucket`, then run it (without `--include-property-values` it also lists everything that only refers to those two):

```bash
STACK=shadowbox-api
ORIGINS='https://pro-se.amplify.app\,https://shadowbox.amplify.app'   # the backslash keeps it one value
KEEP=$(aws cloudformation describe-stacks --stack-name "$STACK" \
  --query "Stacks[0].Parameters[?ParameterKey!='AllowedOrigins'].ParameterKey" --output text \
  | tr '\t' '\n' | sed 's/.*/ParameterKey=&,UsePreviousValue=true/')
aws cloudformation create-change-set --stack-name "$STACK" --change-set-name allowed-origins \
  --use-previous-template --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND \
  --parameters $(echo $KEEP) "ParameterKey=AllowedOrigins,ParameterValue=$ORIGINS" --query Id --output text
aws cloudformation wait change-set-create-complete --stack-name "$STACK" --change-set-name allowed-origins
aws cloudformation describe-change-set --stack-name "$STACK" --change-set-name allowed-origins \
  --include-property-values \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,Replacement]' --output text
aws cloudformation execute-change-set --stack-name "$STACK" --change-set-name allowed-origins
```

The first upload to a new app is run by hand from a clean checkout, because it creates the app and its IAM roles and CI's role can't.

## Auth email limits

Gen 3's backend sends sign-in emails (password reset, for us) from a shared no-reply address, with these limits ([quotas](https://docs.aws.amazon.com/amplify/latest/userguide/quotas-chapter.html), [auth emails](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-email.html), checked Dec 11):

- 5 requests a minute for emails to one address. The 6th gets `429` `over_request_rate_limit` with an `X-Retry-After` header, in seconds.
- One reset email a minute to the same address. A faster request still answers `200` ("check your email"), but no email goes out.
- 100 auth emails a day per AWS account, across all backends, so dev and production share them. After that, none until the next UTC day.
- None to domains reserved for testing, such as example.com.

So in the tester week (Dec 16 to 21), run at most one reset check on dev. To test resets, use a real inbox you can read; the fictional `@example.com` accounts never get mail.

What we saw on Dec 11: every reset request that answered `200` sent its email within seconds, so none were dropped. Gmail files reset emails with the same subject in one conversation, so open the whole thread to find the newest link. Two requests made a second after the user was created answered `400`; we didn't keep their bodies, and it didn't happen again.

## Set up the CI roles

Once, with the account's admin profile:

```bash
aws cloudformation deploy --template-file infra/ci-role.yaml --stack-name shadowbox-ci-role --capabilities CAPABILITY_NAMED_IAM --region us-east-1
aws cloudformation deploy --template-file infra/deploy-role.yaml --stack-name shadowbox-deploy-role --capabilities CAPABILITY_NAMED_IAM --region us-east-1
aws cloudformation deploy --template-file infra/api-deploy-role.yaml --stack-name shadowbox-api-deploy-role --capabilities CAPABILITY_NAMED_IAM --region us-east-1

# The guard set's environment accepts workflow runs from main only (D91), so pull
# requests and forks can never assume the role that reads the model key.
printf '%s' '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}' \
  | gh api -X PUT repos/mahyar-jbr/pro-se/environments/guard-live --input -
gh api -X POST repos/mahyar-jbr/pro-se/environments/guard-live/deployment-branch-policies -f name=main -f type=branch

# Each stack's RoleArn output becomes a secret, so the account ID never shows in the
# repo's public Actions logs. Piping it in keeps it off the screen too.
aws cloudformation describe-stacks --stack-name shadowbox-ci-role --region us-east-1 \
  --query "Stacks[0].Outputs[?OutputKey=='RoleArn'].OutputValue" --output text | gh secret set AWS_GUARD_ROLE_ARN --env guard-live
aws cloudformation describe-stacks --stack-name shadowbox-deploy-role --region us-east-1 \
  --query "Stacks[0].Outputs[?OutputKey=='RoleArn'].OutputValue" --output text | gh secret set AWS_DEPLOY_ROLE_ARN --env production
aws cloudformation describe-stacks --stack-name shadowbox-api-deploy-role --region us-east-1 \
  --query "Stacks[0].Outputs[?OutputKey=='RoleArn'].OutputValue" --output text | gh secret set AWS_API_DEPLOY_ROLE_ARN --env api-production

# A repo variable switches each job on, once its role and the AWS side are ready.
gh variable set AI_PROVIDER --body anthropic  # the model the stacks use (D90), for the guard set
# After changing AI_PROVIDER, press "Run workflow" on main: a push that only changes docs won't play the guard set.
gh variable set GUARD_LIVE --body on          # once that model answers: every deploy then waits for the live guard set
gh variable set DEPLOY_PRODUCTION --body on   # once the production app exists
gh variable set DEPLOY_API --body on          # once both API stacks exist
```

The deploy jobs run in GitHub environments named `production` and `api-production` (repo Settings, Environments), which hold their roles' secrets (`gh api -X PUT repos/<owner>/<repo>/environments/<name>` creates one). Every job that signs in to AWS also masks the account ID in its logs.
