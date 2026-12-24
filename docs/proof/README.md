# Proof: the Amplify skill in the AWS Agent Toolkit

The hackathon Terms ask us to install the AWS Agent Toolkit with the AWS Amplify skill "and use it to build the application". This folder shows both: the install, then each step of the build the skill guided.

| What | Value |
|---|---|
| Skill | `aws-amplify`, version v3 (covers Amplify Gen 3: `amplify.jsonc`, `aws amplifygen3`) |
| Installed with | AWS CLI 2.43.3 (the toolkit needs 2.35.0 or later) |
| Installed to | The shared skills folder, `~/.agents/skills` |

## The install

```
$ aws agent-toolkit add-skill --skill-name aws-amplify --agent universal --region us-east-1
  Installed aws-amplify (v3) to Universal (Codex, Devin, Gemini CLI, OpenCode, Windsurf) — ~/.agents/skills.
```

This is the command's own output, copied as it printed.

## Screenshot

![The add-skill command in a terminal, answering that aws-amplify v3 is already installed](agent-toolkit-install.png)

The same command, run again later the same day in Mahyar's terminal, so it answers that `aws-amplify` (v3) is already installed in `~/.agents/skills`. Nothing else is on screen.

## How the skill built the app

We read the skill's own files (`SKILL.md` and `references/` in `~/.agents/skills/aws-amplify`) before each Gen 3 step and did what they say. These are the steps it guided, with the skill file behind each one.

| Date | Ticket | Step | What the skill told us | Skill file |
|---|---|---|---|---|
| Dec 7 | SB-11 | Set up the Gen 3 app in our repo | `local init --type fullstack` adds the backend files and `migrations/`. `amplify.jsonc` sits at the repo root and builds the web app in `web/`, publishing `web/dist` | `getting-started.md`, `backend-start.md`, `backend-local-setup.md`, `core-app.md` |
| Dec 7 | SB-11 | Make deep links work | `spa_fallback` serves `index.html` for every page of a single-page app | `core-routes.md` |
| Dec 7 | SB-11 | Set up sign-in | A `backend.auth` block replaces the defaults whole, so it must keep email and password on. Set `appName` so users don't see "App". List in `trustedOrigins` only origins Amplify doesn't host, such as the local dev server, and never `*` | `backend-auth-config.md`, `backend-local-dev-server.md` |
| Dec 7 | SB-11 | Run the backend on this machine | `local run` starts Postgres, sign-in and the Data API on Docker. We tested sign-up and a token against it | `backend-local-run.md` |
| Dec 7 | SB-11 | Set the rules for database changes | Each change is a new file in `migrations/`. Never edit one that has run. Every table's migration also grants access and turns on row-level security | `SKILL.md` (Backend Rules 2 and 4), `backend-migrations-create.md`, `backend-migrations-applied.md` |
| Dec 7 | SB-12 | Check the Gen 3 facts our design depends on | On a deployed app, sign-in keeps the session in the browser and sends a token, with no cookies across sites, so the web app, backend and API can live on different addresses. Each environment's database starts empty. Results in [ARCHITECTURE.md, section 14](../../ARCHITECTURE.md#14-facts-we-checked) | `backend-sdk-auth.md`, `backend-environments.md` |
| Dec 7 | SB-13 | Deploy production only from CI | GitHub Actions signs in with OIDC and a role to assume. A production deploy waits for the owner's own yes, so it runs only from CI on `main`, after every check passes | `SKILL.md` (Critical Rule 3), `deployment-ci-cd.md` |
| Dec 7 | SB-13 | Handle the new account's app limit | Creating the first app failed because the new account's app limit was 0. The skill's error table says not to retry `create` and to contact AWS Support, so we asked AWS to raise the limit | `troubleshooting-errors.md` |
| Dec 8 | SB-13 | Create the production app | Check the credentials with `app list` first. Make sure the name isn't someone else's app with `app get --app shadowbox`. `create` keeps an existing `amplify.jsonc`, and it did: "Configuration file unchanged" | `SKILL.md` (Critical Rule 1), `getting-started.md`, `core-app.md` |
| Dec 8 | SB-13 | Keep pushes and pull requests from deploying | A trigger needs a tracked branch, and an app with no Git connection tracks none. So we dropped the `env edit --deploy-on-push disable` step we had planned and read the settings back with `env get`: "Deploy on push: Disabled" | `core-env.md` |
| Dec 8 | SB-13 | Create the dev app with its own backend | `deploy --app shadowbox-dev` creates a missing app without rewriting `amplify.jsonc`, which keeps naming production. We had planned `create --name shadowbox-dev`, which would not have kept it. We built locally first | `agent-workflows.md`, `SKILL.md` (Critical Rule 2) |
| Dec 8 | SB-13 | Check the deploy before calling it done | Backend `READY`, the backend's `/health` 200 and `migration list` from the CLI; deep links loaded in a real headless browser, not only with `curl`; URLs taken from the CLI's output, never built by hand | `backend-add.md`, `agent-workflows.md` ("Before You Hand Off"), `SKILL.md` (Critical Rule 5) |
| Dec 8 | SB-13 | First production deploy, from CI | Production deploys wait for the owner's yes. Mahyar's yes went to CI: after every check passed on `main`, the "Deploy production" job ran `aws amplifygen3 deploy -e production` through an OIDC role | `SKILL.md` (Critical Rule 3), `deployment-ci-cd.md` |
| Dec 8 | SB-46 | Prove the write path before Kasra builds it | On the local stack, as two test users: the Data API serves only `public` and calls functions through `/rest/rpc`; a definer helper goes in a schema of its own; test policies as users through the Data API, not SQL. The publishable key there is `hpk_v1.local` | `backend-local-setup.md`, `backend-auth-data-api.md`, `backend-auth-policies.md`, `backend-postgres-best-practices.md`, `backend-auth-keys.md` |

## Captured as it happened: creating the apps

[`sb13-create-apps.log`](sb13-create-apps.log) is the log of SB-13 on Dec 8, 2026, from a clean copy of `main`. Before each step it names the skill file that guided it and quotes that file, then shows the command and what the command printed. Only the AWS account ID and local folder paths are hidden. One excerpt:

```
## Step 6: create the dev app with its first preview deploy
# Skill: references/agent-workflows.md, Sequencing Rules
# "With --app it creates a missing app and its IAM roles without asking ... and the deploy that creates it writes no amplify.jsonc."
# So amplify.jsonc keeps naming the production app, and the dev app gets its own backend and free hours.
$ aws amplifygen3 deploy --app shadowbox-dev
Deploying to App "shadowbox-dev"
...
  ✓ Deployment succeeded! (34s)
...
✓ Backend READY on branch source-upload: no migrations to apply; /health answers 200 after 1s
```

The production app's first deploy ran from CI on `main`, in the public "Deploy production" job of the CI workflow.

