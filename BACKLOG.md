# Shadowbox backlog

Every ticket for the current phase: who owns it, what it needs first, and where it stands. For phases and gates, see [ROADMAP.md](ROADMAP.md). For how the parts fit together, see [ARCHITECTURE.md](ARCHITECTURE.md).

> **Now:** Phase 1, setup and skeleton (Dec 7 to 13). **Gate 1 passed on Dec 9**, five days early: a typed round of the sample case runs on the live URL from the timeline to the replies. The AI runs on Claude Haiku 5.5 through the Anthropic API, live since Dec 10, so the Nova risk is closed. **The before-testers check passed on Dec 11**, four days early, with the natural voices live. **Next:** wave 1 testers from Dec 16. **On track, with two risks:** booking enough testers (SB-35) for Gate 2, which requires 10 rounds by Dec 21 (the call went out on LinkedIn and Instagram on Dec 16, and testers use the sample case as guests), and Delete my case and the purge (SB-56), which must be on before testers use their own files: its code and AWS pieces went live Dec 16 with deletion switched off, and it turns on after Kasra's checks on dev and Mahyar's OK. Uploads went live Dec 16 and My cases Dec 11; the name changes to Pro Se now (SB-100) and the address after tester week (SB-101).

**State:** ⬜ To do · 🔨 Doing · 👀 In review · ✅ Done · ⏳ Waiting · 🚫 Blocked
**🎯 Gate 1 path:** do these first. Everything else can slip into next week without missing the gate.
**Size:** S = a few hours · M = about a day · L = two days or more

**Ground rules**
- One ticket at a time per lane. If your next ticket is blocked, take the next one that isn't.
- Every ticket is one small pull request on its own branch (`fe/SB-n-...`, `ai/SB-n-...`, `kasra/SB-n-...`) that says how it was tested. Its owner runs the checks and squash-merges it into `main`, with the ticket's row flipped to ✅ in the same pull request, then starts the next ticket.
- Develop locally. Deploy to the preview only for a final check, because preview and production share the free plan's 100 backend hours a month.
- Screens are phone first, work with a keyboard, have labels and pass contrast checks.
- Anything that touches prompts, scoring or copy keeps our three rules: practice, never advice; clarity, not case strength; private by default.
- Product text uses Canadian spelling: "practise" as a verb, "practice" as a noun.

## Phase 1 at a glance

| Lane | Owner | Tickets | 🎯 | Done |
|---|---|---|---|---|
| 🧭 Setup and coordination | Mahyar | 8 | 6 | 8 of 8 |
| 📋 Accounts and admin | Mahyar | 3 | 1 | 2 of 3 |
| ☁️ Hosting | Mahyar | 7 | 6 | 7 of 7 |
| 🤖 AI | Mahyar | 7 | 6 | 7 of 7 |
| 🎨 Front end | Mahyar | 10 | 5 | 10 of 10 |
| 🗄️ Backend and data | Kasra | 9 | 6 | 9 of 9 |
| 📣 Sample files and testers | Kasra | 2 | 0 | 1 of 2 |
| **Total** | | **46** | **30** | **44 of 46** |

## Who waits on whom

Every Phase 1 wait is cleared. What people wait on now is in the [Phase 2](#phase-2-dec-14-to-20-score-guard-voice-pack) table.

## 🧭 Mahyar · Setup and coordination

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-1 | 🎯 Set up the local repo | S | none | Dec 7 | `main` branch; commit author checked; local commit hooks installed |
| ✅ | SB-2 | 🎯 First commit and public GitHub repo | S | SB-1 | Dec 7 | README, ARCHITECTURE, ROADMAP, BACKLOG and LICENSE pushed to `mahyar-jbr/shadowbox`, public; the commit shows Mahyar's account; every diagram renders on GitHub |
| ✅ | SB-3 | 🎯 Worktrees for front-end and AI work | S | SB-2 | Dec 7 | `wt-fe/` and `wt-ai/` exist on their own branches; `main` stays in the main checkout |
| ✅ | SB-4 | 🎯 Invite Kasra to the repo | S | SB-2 | Dec 7 | Kasra has accepted and can push a `kasra/` branch |
| ✅ | SB-5 | 🎯 API contract in `api/contract.ts` | M | SB-2, SB-4 | Dec 8 | Version 1 is on `main`: every route, the AI module's exports and `sample/seed.json`, type-checked. Done when Kasra signs off; any change he asks for lands as a pull request |
| ✅ | SB-6 | Phase 2 backlog | S | none | Dec 12 | Phase 2 tickets here, in the same format. Merged by Dec 15: the Nova guard check, the full guard test set, CI on every pull request, rate limits, the scorer and the Clarity card. No tester session starts until the guard set passes on production |
| ✅ | SB-7 | 🎯 Gate 1 check | S | all 🎯 | Dec 14 | A typed round of the sample case runs on the production URL, from timeline to replies; the result is in the ROADMAP status line; a miss is flagged the same day with its cut |
| ✅ | SB-36 | Fold the engineer reviews into the backlog and docs | S | SB-2 | Dec 7 | The front-end and AI review changes are in BACKLOG, ARCHITECTURE, ROADMAP and README; the doc checks pass; every diagram renders on GitHub |

## 📋 Mahyar · Accounts and admin

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-8 | Read the hackathon Rules page | S | none | Dec 7 | We know Canada can enter and how teams work; noted in ROADMAP |
| ⏳ | SB-9 | Add Kasra to the Builder Center team | S | Kasra shows in team search | Dec 10 | Kasra is listed on our team |
| ✅ | SB-45 | 🎯 Create a separate AWS account for Shadowbox | S | none | Dec 7 | The account exists, with MFA on the root user and a CLI login for daily work |

## ☁️ Mahyar · Hosting

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-10 | 🎯 Install the Amplify skill in the AWS Agent Toolkit | S | none; SB-45 if the toolkit needs the account | Dec 8 | AWS CLI 2.35 or later; a screenshot of the install command and its success message in `docs/proof/`, showing no account IDs, keys or agent names; the exact skill name noted |
| ✅ | SB-11 | 🎯 Scaffold the Gen 3 app | M | SB-10 | Dec 8 | The Gen 3 app (database, sign-in, Data API) hosts the React + Vite app in `web/` with no server-side rendering; deep links work through the SPA fallback; lint and Vitest run; the `migrations/` folder and its command written down; local runs with Finch on the Mac mini, and the front end runs on the MacBook Air without it; README "Run it yourself" updated |
| ✅ | SB-12 | 🎯 Check every "to verify" Gen 3 fact | M | none; skill rows need SB-10 | Dec 8 | Each "to verify" row in ARCHITECTURE section 14 marked confirmed or wrong, with a source; the plan changes written into ARCHITECTURE and the README cost section by the owner; the two rows that need a deploy (the 7-day pause, hours per awake hour) measured after SB-13 |
| ✅ | SB-13 | 🎯 Deploy the dev and production apps | M | SB-11, SB-45 | Dec 9 | A `shadowbox-dev` app for previews, with its own 100 backend hours; the production app deploys only `main`, from CI after the checks and the guard set pass (deploy-on-push and pull-request previews off); both serve the web app and deep links work; rollback steps in ARCHITECTURE section 11 |
| ✅ | SB-41 | 🎯 AWS Budgets alerts at $25, $50 and $100 | S | SB-45 | Dec 9 | The three alerts and AWS Cost Anomaly Detection email us, all set before the first Nova call |
| ✅ | SB-44 | Nightly check and usage watch | S | SB-46 | Dec 12 | A nightly Lambda in the API stack calls `/health` and reads backend hours, build compute and database size; it emails us when `/health` fails or a limit passes 50% or 80% (`/purge` joins it in Phase 2) |
| ✅ | SB-46 | 🎯 API stack on Lambda | M | SB-11, SB-45 | Dec 10 | One SAM template per app deploys the Hono API on a Lambda behind a Function URL (CORS for the app's addresses), the private S3 evidence bucket and the nightly Lambda; `/health` answers through it; rollback by Lambda alias; `api/contract.ts` updated for the API base URL and `Authorization: Bearer` with the user's token, signed off by Kasra; ARCHITECTURE sections 1, 3, 4, 8, 11 and 13 and the README build sections updated |

## 🤖 Mahyar · AI

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-14 | 🎯 AI module skeleton | S | SB-5; the live call needs SB-46 | Dec 10 | `ai/` exports `openRound`, `turn`, `readEvidence` and `score` with the contract's types, returning canned data; one shared helper gets JSON from the model (schema, one retry, safe fallback) behind one provider switch (Claude Haiku 5.5 now, Nova 2 Lite ready, D90); one real model call with an image works from the API Lambda, inference kept in the US; every call logs tokens and latency, never text |
| ✅ | SB-15 | Evidence reader | M | SB-14, SB-34 | Dec 13 | The six sample files are read into title, date, summary, events and at most about 1,500 characters of masked text, each in under 10 s on preview; the hydro bill's account number comes out as `[hidden]`; a HEIC or oversized file gets a plain message, not a crash; checked against the seed, never used as it |
| ✅ | SB-16 | 🎯 T6 question bank v1 | M | SB-3 | Dec 10 | JSON for all six phases plus the other side's responses; stable question IDs; every slot names the case or timeline field that fills it; every item has a phase and a public source; a test checks the format |
| ✅ | SB-17 | 🎯 Adjudicator and other-side replies | M | SB-43 | Dec 12 | Code fills bank questions from case facts, so most adjudicator lines need no model call; the model plays the other side and asks one short follow-up when an answer misses the question; code cuts replies at 40 words, at a sentence end; schema-valid on 50 test turns after one retry; median turn under 2.5 s on preview, over 20 turns |
| ✅ | SB-18 | 🎯 Guard v1: rules on both sides | S | SB-14 | Dec 12 | Advice, outcome and distress messages get the exact referral or crisis copy without calling Nova; replies are scanned for words like win, chances and recommend, percent amounts, case citations and statute sections, and swapped for a safe line; 14 tests pass, 4 of them allowed questions such as "Should I share my screen?" |
| ✅ | SB-42 | 🎯 Hand-checked sample seed | S | SB-5 | Dec 9 | `sample/seed.json` in the contract's shape, written from the sample case facts: case fields, six exhibits with static file paths, and events that start unapproved |
| ✅ | SB-43 | 🎯 Hearing logic in code | M | SB-14, SB-16 | Dec 11 | Plain code picks the phase, who speaks, the next question and when a phase ends, and ends the round at closing or after 20 user turns; each reply carries `nextTurn` and `timeLimitSec`; state rebuilds from saved turns; unit tests, no Nova calls |

## 🎨 Mahyar · Front end

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-19 | 🎯 Design basics | S | none | Dec 8 | Colors, type and spacing picked and passing WCAG AA contrast; styles for the two AI speakers; a tokens file (CSS variables) and a short note in `docs/` |
| ✅ | SB-20 | 🎯 App shell and landing | M | SB-5, SB-19 | Dec 9 | The React + Vite app in `web/`, on local mocks typed from the contract until the routes land; phone-first layout; footer copy on every screen; landing with **Try the sample case** and **Start my own** that calls `/health` as it loads, to wake the backend; a typed API client from the contract, with the API's base URL set per environment, that shows `ApiError.message`; signed-in calls send the user's token as `Authorization: Bearer`; the guest token kept and sent as `X-Guest-Token` |
| ✅ | SB-21 | 🎯 Case page and timeline | M | SB-20 | Dec 10 | A case page with Evidence, Timeline and Rehearse; events by date with exhibit numbers; **Looks right** saves; dates show correctly in Toronto time (unit test). Edit, add and delete may slip past the gate |
| ✅ | SB-22 | 🎯 Typed rehearsal screen | M | SB-20 | Dec 11 | Speaker cards, typed box, captions, current phase, who you're answering; several replies per turn; referral and crisis cards; Try again on a network error; the guest note at the start; End round stops on screen only. Against the scripted stubs (or the same scripts in local mocks), every case shows (two replies, referral, crisis with pause, `roundDone`, a 429 message, a network error), and a keyboard-only run passes |
| ✅ | SB-23 | Consent and new case screens | S | SB-27; SB-25 for a real case | Dec 13 | Exact consent copy and checkbox, asked for every new case; no path to upload without consent; type, hearing date and title create a case |
| ✅ | SB-24 | Evidence upload screen | M | SB-23 | Dec 13 | Photos converted and shrunk in the browser to JPEG (about 2,000 px, under 2 MB), which drops location data; the picker offers camera, library and files; JPEG, PNG, WebP and PDF only; at most 10 files, checked before any link is asked for; files read 2 at a time; stuck files get Try again; real uploads once SB-33 lands. Test: an iPhone photo arrives as JPEG under 2 MB with no GPS data |
| ✅ | SB-25 | Sign-in and My cases | S | SB-20, SB-32, SB-40 | Dec 13 | Email and password sign-in and sign-out; after sign-in, My cases lists your cases; signed-out users can still open the sample case |
| ✅ | SB-37 | Info pages | S | SB-20 | Dec 13 | How it works, Free legal help and Privacy pages; copy approved by Mahyar; every legal help link checked |
| ✅ | SB-38 | Rehearsal extras | S | SB-22 | Dec 13 | Exhibit drawer; in typed mode, a word budget (about 150 words for an answer, 450 for the opening) instead of a clock; pause |
| ✅ | SB-39 | 🎯 Wire the front end to the real routes | S | SB-22, SB-29, SB-30, SB-31 | Dec 13 | The sample case runs a typed round on the preview with no stubs, from timeline to replies |

## 🗄️ Kasra · Backend and data

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-26 | 🎯 Masking module | S | SB-4 | Dec 9 | SIN-like, card-like (Luhn) and bank-account-like numbers become `[hidden]`; unit tests for each, and for phone numbers and dates that must stay |
| ✅ | SB-27 | 🎯 Scripted route stubs | M | SB-5 | Dec 9 | The Hono app serves all 16 contract routes over loopback in explicit local mode. Scripted turns support advice and crisis referrals, two replies on turn 2, `roundDone` on turn 5, and `X-Guest-Token`. The Lambda bundle excludes the local stubs. |
| ✅ | SB-28 | 🎯 Postgres tables and real `/health` | S | SB-5, SB-11 | Dec 10 | Migrations in `migrations/` create cases, exhibits, events, rounds, turns (with `question_id`) and metrics as signed off in SB-5, each with its own grants and row-level security policies, and run on deploy in the dev and production apps; a database dump before any destructive one; `/health` returns the version and a real database check |
| ✅ | SB-29 | 🎯 Guest mode and the sample case | M | SB-28, SB-42 | Dec 11 | `POST /guest` returns a token and the guest's own copy of the sample case's rows from `sample/seed.json`, never copies of files; events start unapproved; guest rows are written with the Data API's service role and an explicit guest check, and set to delete after 24 hours |
| ✅ | SB-30 | 🎯 Read a case and save its timeline | S | SB-28 | Dec 11 | `GET /cases/:id` and `PUT /cases/:id/timeline`, through the Data API as the signed-in user, so row-level security checks ownership (guests: service role plus an explicit guest check) |
| ✅ | SB-31 | 🎯 Rounds and turns | M | SB-14, SB-26, SB-28 | Dec 11 | `POST /rounds` and `POST /turn` call `ai.openRound` and `ai.turn` (canned until SB-43 and SB-17 land), mask and save turns with their question IDs, and return `replies`; `clientTurnId` makes a retry safe; no approved events gives `invalid_input`; 5 rounds per guest token |
| ✅ | SB-32 | Better Auth sign-in | M | SB-11 | Dec 12 | Email and password sign-up, sign-in and sign-out with Gen 3's Better Auth; email verification off for the hackathon, password reset through the built-in email; the API checks the user's token on every signed-in route |
| ✅ | SB-33 | Evidence upload and read routes | M | SB-14, SB-26, SB-32, SB-46 | Dec 13 | `POST /evidence/upload-url` returns a pre-signed POST in the user's own folder, with a 10 MB limit and a fixed content type; bucket CORS allows only our app's addresses; `POST /evidence/:exhibitId/read` saves masked text and events; each exhibit returns its `contentType` and, when a read fails, a `failReason` (`too_many_pages`, `unreadable` or `network`), both added to the contract in this PR |
| ✅ | SB-40 | Create, list and edit cases | S | SB-28 | Dec 13 | `POST /cases` (consent required), `GET /cases` and `PATCH /cases/:id`, each checking the caller |

## 📣 Kasra · Sample files and testers

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-34 | Six sample evidence files | S | SB-4 | Real images and PDFs for Sam Rivera's case, dated Nov 3 to Dec 2, 2026: two texts, a thermostat photo, an email, a city notice and a hydro bill with a fake account number; no real logos, agencies or company names; served by the web app as static files |
| 🔨 | SB-35 | Line up wave 1 testers | M | none | Dec 13 | Sign-up message approved by Mahyar; at least 4 people (12 rounds) booked for Dec 16 to 21 |

---

## Phase 2 (Dec 14 to 20): score, guard, voice, pack

> **Before testers (Dec 15):** every 🎯 ticket due Dec 15 is merged and the before-testers check passes on production. No tester session starts until it does. **Gate 2 (Dec 21):** 10 or more real tester rounds. In Phase 2, 🎯 means needed before testers or for Gate 2.

| Lane | Owner | Tickets | 🎯 | Done |
|---|---|---|---|---|
| 🧭 Setup and coordination | Mahyar | 3 | 2 | 1 of 3 |
| 📋 Accounts and admin | Mahyar | 1 | 0 | 1 of 1 |
| ☁️ Hosting | Mahyar | 1 | 1 | 1 of 1 |
| 🤖 AI | Mahyar | 3 | 2 | 3 of 3 |
| 🎨 Front end | Mahyar | 8 | 1 | 7 of 8 |
| 🗄️ Backend and data | Kasra | 6 | 2 | 2 of 6 |
| 📣 Sample files and testers | Kasra | 1 | 1 | 0 of 1 |
| **Total** | | **23** | **9** | **15 of 23** |

| Who waits | What they need | Ticket | From | Due |
|---|---|---|---|---|
| Testers using their own cases | Evidence upload and read; Delete my case and the purge (the consent screen promises them) | SB-33; SB-56 | Kasra | Dec 13; Dec 15 |
| Gate 2 (10 tester rounds) | Wave 1 testers booked | SB-35 | Kasra | Dec 13 |
| Testers, for Download PDF (hidden until then, D106; Print works) | The pack PDF route | SB-57 | Kasra | Dec 20 |

### 🧭 Mahyar · Setup and coordination

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-59 | 🎯 Before-testers check | S | SB-47, SB-51 to SB-55 | Dec 15 | On production: the full guard test set passes, a sample round ends with a Clarity card and the survey, rate limits answer with the plain message, and the nightly check is on; the result is in the ROADMAP status line; testers start only after it passes |
| ⬜ | SB-60 | 🎯 Gate 2 check | S | SB-58 | Dec 21 | 10 or more real tester rounds with scores and survey answers; the numbers are in the ROADMAP status line; a miss is flagged the same day with its cut |
| ⬜ | SB-92 | A person's screen reader pass | S | SB-91 | Dec 15 | Mahyar or a tester runs FE's 10-minute VoiceOver walk on an iPhone (TalkBack too if someone has Android), sent by email on Dec 11, and replies with step numbers and what was heard; FE fixes what's found |

### 📋 Mahyar · Accounts and admin

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-61 | Approve the hearing-day checklist for the pack | S | none | Dec 17 | Mahyar approves neutral, sourced wording that gives no advice, before SB-57 builds the pack |

### ☁️ Mahyar · Hosting

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-53 | 🎯 CI on every pull request | M | SB-11 | Dec 15 | GitHub Actions runs lint (including a linter for `web/`), unit tests and the offline guard tests on every pull request and push, and owners merge only when it's green; on `main`, the full live guard set runs against the real model before every deploy, through a protected environment that can read only the model key (D91) |

### 🤖 Mahyar · AI

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-51 | 🎯 Clarity scorer | M | SB-14 | Dec 14 | `ai.score` returns the four checks and up to 3 highlights: rules count dates, exhibit numbers and time per turn (mic time, or words at 150 a minute); Nova judges only whether each question was answered; highlights are about delivery only; tests on sample transcripts, including one that fishes for a "strong case" note |
| ✅ | SB-52 | 🎯 Model guard check and the full test set | M | SB-18 | Dec 15 | A model check on unclear input and on every model reply, with one regeneration and then a safe line; 58 prompts, 12 of them allowed questions, each run 3 times, all pass |
| ✅ | SB-93 | The scorer pairs each answer with its own question | S | SB-55 | Dec 14 | The Answers check credits real answers (a controlled production round scored 19 of 25; the earlier zeros came from test answers that didn't answer the question). The bug: answers are paired with the last AI line before them, so the card's note quoted "No, I don't have any questions." against a later "when" question ("You were asked when. Start with the date."). Each answer is scored and quoted against the question it answered, with tests from that transcript; the check stays about delivery only, never case strength |

### 🎨 Mahyar · Front end

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-47 | 🎯 Clarity card and tester survey | M | SB-22 | Dec 15 | End round and the end of a round call `POST /score`; the card shows the score, the four checks, the caption word for word and up to 3 highlights, with round 1 vs latest; the two-question survey sends `POST /feedback`; works on mocks, then on the real routes |
| ✅ | SB-48 | Voice loop | L | SB-22 | Dec 18 | Tap to talk and tap to stop, live captions, on-device recognition where the browser offers it, the voice notice, two distinct voices with Skip, the mic off while a reply plays, a "Read replies aloud" switch, `spokenMs` sent per turn; typing works in every state; tested in Chrome and Safari on a phone |
| ✅ | SB-49 | My case screen | S | SB-25 | Dec 19 | The delete date; **Delete my case** with a confirm; when the hearing is after the delete date, the one-time "keep until the day after my hearing" with copy approved by Mahyar; round history |
| ✅ | SB-50 | Hearing pack view | M | SB-21 | Dec 20 | An HTML preview of the pack built from the case, a **Download PDF** button, and notes edited here (`PATCH /cases/:id`) |
| ✅ | SB-91 | Pre-tester sweep of the live site | S | SB-86 | Dec 14 | The guest sample-case flow, from the landing to the pack, checked on production at 390, 768 and 1440 in Chromium, WebKit and Firefox, keyboard-only and with screen reader basics, guest-only (D87); small fixes merged as their own PRs, anything bigger listed for the PM; the smoke test stays green |
| ✅ | SB-95 | Forgot password screens | S | SB-32 | Dec 12 | "Forgot your password?" on Sign in, Reset your password (the same answer whether or not an account exists) and Choose a new password where the email's link lands (the one-time token taken out of the address bar), through Gen 3's Better Auth client in token mode (D79), in the 11 lines Mahyar approved (D107); a used, expired or broken link offers Get a new link; the full reset checked on dev with a real email to a plus address on Mahyar's Gmail; Kasra's #142 acceptance then runs |
| ✅ | SB-96 | The round on short laptop windows | S | SB-91 | Dec 12 | Built to the studio's short-window frame (CSS only, no new words): on windows 960 px wide or more and up to 1000 px tall, a letterboxed room that keeps every face, card and bubble, the parts list at the room's height, a typed dock of 2 to 5 lines and less padding, so the record is about 330 px or more at 1440x790 (a real 1440x900 laptop's browser), up from 140; nothing changes at 1000 px and taller; the crisis card and the advice line with its Free legal help card fit whole; shots at 1440x790, 1440x900 and 1440x1080 |
| ✅ | SB-99 | Testers from Instagram and LinkedIn | S | SB-96 | Dec 16 | The guest sample case works from the landing to Between rounds inside Instagram's and LinkedIn's in-app browsers on phones (no speech recognition, so it falls back to typing; voices play after a tap or fall back quietly; no dead ends), and a pasted shadowbox.amplify.app link shows the right title, description and share image; any new words go to Mahyar first |

### 🗄️ Kasra · Backend and data

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-54 | 🎯 Rate limits | S | SB-31 | Dec 15 | 15 rounds a day per signed-in user; guests: 5 per token, 50 a day per IP, 200 a day in total; over a limit, `429 rate_limited` with "You've practised a lot today. Come back tomorrow." |
| ✅ | SB-55 | 🎯 Score and feedback routes | M | SB-31, SB-51 | Dec 15 | `POST /score` ends an open round, calls `ai.score`, saves Clarity and its four checks on the round and an anonymous metrics row, and returns `metricsId`; `GET /cases/:id` returns `rounds[].checks` (new contract field, added in this PR); a repeat call returns the saved score; `POST /feedback` saves the structured survey answers on that row, through an owned, unexpired round (D77); the live smoke test's temporary stop at the Clarity card (marked "delete once SB-55 is live") is removed, so the test runs through the pack again |
| 🔨 | SB-56 | Delete, extend and purge | M | SB-40, SB-46 | Dec 15 | `DELETE /cases/:id` removes the S3 folder, then the rows, at once; `PATCH /cases/:id` handles the one-time extension; `POST /purge` (shared secret) deletes cases past their date and guest rows over 24 hours, and the nightly Lambda calls it; `POST /guest` also deletes up to 20 expired cases |
| 🔨 | SB-97 | Replace a failed file in place | S | SB-33, SB-56 | Dec 15 | A file that failed (too_many_pages or unreadable) is replaced through its row's "Choose another file": the new upload takes the same exhibit number and slot, and the failed object is deleted from S3; until it's replaced, failed files are left out of the pack, the round's case page and the timeline's exhibit picker (events already linked to one keep the link, which comes good on replacement), and `caseFacts` in api/src/hearing.ts passes only readable exhibits to the AI, so the adjudicator never cites and the score never counts a file the person can't see. The backend is Kasra's; the front end's side (the replace flow, skipping failed files, the button wrap at 1440) is FE's after the SB-33 merge |
| ⬜ | SB-98 | Count real tester rounds without reading data | S | SB-55 | Dec 18 | The score and feedback routes log one counts-only JSON line when a round is scored and when a survey is saved, with check: true when the request carries X-Shadowbox-Check: 1 (the CI live smoke and every release check send it), so Gate 2's daily count is a log filter on production: rounds scored and surveys saved by real testers, with no database reads and no tester words or IDs |
| ⬜ | SB-57 | Hearing pack PDF | M | SB-61 | Dec 20 | `GET /pack/:caseId` builds the PDF (timeline, exhibit list, notes, the approved checklist from `api/checklist.ts` for LTB T6 cases, free legal help links) into S3 and returns a 5-minute link |

### 📣 Kasra · Sample files and testers

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ⬜ | SB-58 | 🎯 Run wave 1 tester sessions | M | SB-59 | Dec 21 | 10 or more real rounds from Dec 16 to 21, run by Mahyar and Kasra; every tester is asked before any quote is used; the numbers land in `metrics`; testers use their own cases and files only once SB-56 (Delete my case at once, and the purge) is live in production, since the consent screen promises it, and until then they use the sample case as guests |

---

## Pulled forward from Phase 3

The front end finished Phases 1 and 2 early, so these move up from Phase 3 (Dec 22 to Jan 3).

### 🎨 Mahyar · Front end

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-62 | Accessibility and phone check | M | SB-50 | Dec 12 | Every screen passes a keyboard-only run and a VoiceOver run on an iPhone; focus order, labels, captions and contrast checked; tested at 320, 390 and 430 px wide and in landscape; iOS Safari issues fixed (input zoom, safe areas, viewport height) |
| ✅ | SB-63 | README screenshots | S | SB-50 | Dec 12 | Three phone screenshots of the fictional sample case (rehearsal, Clarity card, hearing pack) in `docs/screenshots/`, shown in the README's Screenshots table; retaken on the live app by Jan 10 |

---

## From the hackathon Terms (Dec 7)

The official Terms ask for two things the plan didn't cover yet.

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-66 | 🤖 Proof that the Amplify skill was used to build the app | S | SB-13 (capture it as it happens) | Dec 14 | The Terms ask us to install the Amplify skill "and use it to build the application". `docs/proof/` adds a screenshot or log of the skill guiding a real step of the build, such as creating the Gen 3 apps, and its README lists the steps that used the skill; the main README's Agent Toolkit lines say installed and used; no account IDs, keys or agent names show |
| ✅ | SB-67 | 🎨 Landing page readable without JavaScript | S | none | Dec 15 | The Terms' ship gate says the app must be "accessible to both the AI scoring system and human judges". Fetching the page without running scripts (locally now, on the live URL once SB-13 lands) returns the landing page's headline, what Shadowbox does, the three rules and a link to the sample case, plus a page title and description; nothing blocks bots; the app works as before once scripts run |

---

## Design system migration

The front end moves to the Shadowbox design system: its tokens, the Atkinson Hyperlegible and Source Serif 4 fonts, Lucide icons, and the screen flows and voice in its notes. One ticket at a time, each a whole slice that ships working, so no half-moved screen reaches `main`. Each slice passes the SB-62 checks (keyboard, VoiceOver, 320 to 430 px) before it merges. SB-39 goes first whenever Kasra's routes land. Fixed strings stay word for word (the Clarity caption, the guest note, the guard's referral and crisis copy, consent, the checklist, the disclaimer); any other changed wording is listed in the pull request.

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-68 | 🎨 Design system foundation | M | SB-67 | Dec 9 | `web/` takes its colors, type, spacing, radius, shadows and motion from the design system's tokens as CSS variables (the day theme); the fonts and the Lucide icons in use are self-hosted with their license files; the design notes and tokens are in `docs/design/` so everyone can follow them; the old tokens and styles are gone; every screen still works; every text and control color pair passes contrast; motion respects reduced motion |
| ✅ | SB-69 | 🎨 Shared components | M | SB-68 | Dec 10 | App bar, action bar, buttons, text fields, checkboxes, choices, dialogs, sheets, tabs, notices, status chips, empty states, masthead and footer match their design cards, states included; each works with a keyboard and VoiceOver; the old versions are deleted |
| ✅ | SB-70 | 🎨 Arrive and build the case | L | SB-69 | Dec 11 | Landing (its build-time HTML from SB-67 stays in sync), My cases, New case, and the case's Evidence, Add a file and Timeline check screens follow the design, with its empty, loading, offline and error states; the forward and back slides respect reduced motion |
| ✅ | SB-71 | 🎨 Rehearse | L | SB-69 | Dec 13 | Before the round, mic setup and the round follow the design: the hearing table with the speaker lit and announced, the part track, the answer dock in voice and typed modes with the word budget, live date and exhibit marks, the timer that counts over without stopping anyone, the leave-round dialog, and a pause when the page goes to the background. The advice and distress screens use the guard's fixed copy word for word |
| ✅ | SB-72 | 🎨 Between rounds and the pack | M | SB-71 | Dec 14 | Between rounds (the Clarity card, round history, the tester questions, Start round N+1 and Get the hearing pack) and the hearing pack on the phone follow the design; the notes for next time are the scorer's highlights only; the caption shows word for word |
| 🔨 | SB-73 | 🎨 Night theme | S | SB-72 | Jan 3 | Built to the studio's night design on Dec 11, behind VITE_NIGHT_THEME (on for dev for review; production turns it on after Gate 2, Dec 21, so testers see a stable app). Words approved (D108): the theme switch and the night tokens; every screen passes contrast in both themes; the app follows the device setting until the person picks one |
| ✅ | SB-74 | 🎨 Approved copy from the design | S | SB-72 | Dec 9 | The landing uses the design's text (headline "Rehearse your hearing out loud.", the 4 steps, "The lines we hold", the closing line and the free help card), and its build-time HTML, title and description match; the round brief adds the design's intro and 4 delivery tips, without the round length or "Only you can see your practice"; the mic check adds "Shadowbox only gets the words, never a recording." under the voice notice; the crisis card gets the title "Your practice is paused" and a "Text 9-8-8" button, with the guard's text word for word; "Coming soon" is gone from How it works; the app's text uses Canadian spelling |
| ✅ | SB-75 | 🎨 Ask before the back gesture leaves a round | S | SB-71 | Dec 15 | The browser's back button, the back gesture and Android's Back during a round open "Leave this round?", as the app bar's back does |
| ✅ | SB-76 | 🎨 Front-end quality pass after the move | S | SB-74, SB-75 | Dec 15 | As SB-64, over all of `web/` after the design move: no dead code, a consistent layout, short notes where they help |
| ✅ | SB-77 | 🤖 Canadian spelling in the AI module | S | none | Dec 9 | The guard's copy, the question bank and every other line the AI module says use "practise" as a verb ("Want to keep practising"); the guard tests pass |
| ✅ | SB-78 | 🎨 Drop the optional survey comment | S | none | Dec 9 | The tester questions no longer ask "Anything else? (optional)"; the mock keeps only the structured answers; `comment` is gone from `FeedbackReq` in `api/contract.ts`, as Kasra agreed; tests pass |
| ✅ | SB-79 | 🎨 Buttons say what they show | S | none | Dec 10 | Every button and link whose spoken name differs from its visible text contains that text (WCAG 2.5.3), the retry button's "Try again" first; checked on every screen |
| ✅ | SB-80 | 🎨 Sign in with Gen 3's own client, in token mode | M | SB-79 | Dec 10 | Sign-up, sign-in and sign-out come from Gen 3's client (`createClient`, token mode, `sessionStorage`) and the API's Bearer token is the session's `access_token`, with no screen changed; on the dev site sign-up, sign-in, sign-out and a signed-in round work in Chrome and Safari, closing the tab signs you out, and no cookie crosses sites; tests pass (D79) |

---

## UI quality (Dec 8)

Mahyar's review of the live site: it looks like a phone app on a laptop, and the screens are too plain and text-heavy. Judges score craft and creativity, mostly on laptops. Both tickets keep the line, approved copy word for word (new wording listed in the pull request), and the SB-62 checks. Every pull request shows before and after screenshots at 390 px and 1440 px.

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-81 | 🎨 A real desktop and tablet layout | L | SB-80 | Dec 12 | From 960 px up, no screen is a phone column in empty space. The landing puts the hearing table beside the headline; the case and the round use the width (for example the timeline or exhibits beside the transcript); forms and info pages sit in a designed layout, not a bare column. Tablet sits in between. Phone stays as it is. Checked at 768, 1024, 1440 and 1920 px |
| ✅ | SB-82 | 🎨 Make every screen feel designed | L | SB-81 | Dec 15 | Every screen, not just the landing, uses the design system's covers, illustrations, cards, spacing and motion. How it works, Privacy and Free legal help become visual pages (steps as illustrated cards, the hearing order as a track); sign-in gets a brand panel on desktop; empty states get illustrations. Motion respects reduced motion; contrast and axe stay clean |
| ✅ | SB-83 | 🎨 The sample case's real files as thumbnails | S | SB-81 | Dec 10 | The sample case's files in `web/public/sample/` show as real thumbnails on the evidence cards and in the round's exhibits: an image's first frame, or a PDF's first page rendered to WebP at build time, with alt text from the exhibit title. Files people upload keep today's icon |
| ✅ | SB-84 | 🎨 Live smoke test of the sample case | M | none | Dec 13 | A Playwright test in `web/` (separate from the unit tests) takes a `BASE_URL`, opens `/sample`, waits for the timeline, taps Looks right, starts round 1 in typed mode, answers each question with a canned line that has a date and "Exhibit 1", ends the round, checks that the Clarity card shows the caption word for word and opens the hearing pack view. It never creates an account. A CI job runs it against production after each production deploy of the site or the API, reporting without blocking at first, and a manual Run workflow button runs it too. A failure names its step |

---

## Claude through the Anthropic API (Dec 10)

AWS turned down Nova 2 Lite access twice (Dec 9 and Dec 10), and testers start Dec 16. D90 (Mahyar): the AI module calls Claude through the Anthropic API now, and Nova on Bedrock stays a provider for when AWS opens it.

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-87 | 🎯 Claude as the AI module's provider | M | SB-14 | Dec 12 | One setting picks Claude (Anthropic API, US inference only) or Nova (Bedrock) behind the same interface, and the breaker and code-only answers still work. Claude Haiku 5.5 by default; a stronger model only where reader or scorer numbers show the need. The key lives only in an SSM SecureString that the API roles can read. All 58 guard prompts pass on Claude before any deploy. The live checks of SB-14, SB-15, SB-17, SB-52, SB-53 and SB-31's step 3 pass on dev, then production. Mahyar approves the consent and privacy wording; ARCHITECTURE and the README say what runs |

---

## Design studio (Dec 9)

Mahyar approved the A+ direction ("Ink and paper") and made the design tab the design studio for every screen. The studio designs each wave; FE builds it after the PM's review. Every wave keeps the line, approved copy word for word (new wording listed for Mahyar), licensed and credited assets, AA contrast and reduced motion.

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-85 | 🎨 Build design wave 1: every remaining screen and state | L | SB-82 | Dec 15 | First, the A+ pieces not yet live from SB-82: the landing's spot drawings in How it works (no bare score number in step 4), the drawings on The lines we hold, the row of people in the closing band, the cloth texture on the covers, and the collision-free ribbon pins. Then Sign-in, My cases, New case, every Evidence and Timeline state, the brief, mic check, every round state (advice line, crisis pause, leave dialog), Between rounds, the pack on the phone and in print, info pages, errors, offline and loading match the studio's wave 1; favicon, app icon and share image ship; before and after shots at 390 and 1440 in each PR |
| ✅ | SB-86 | 🎨 Build design wave 2 and the A++ plan: cast, character moments, craft | M | SB-85 | Dec 18 | The recurring cast, character moments per hearing part, the illustrated part track and micro-interactions from wave 2 are live, with the studio's A++ plan (hero, lit round, round start, Between rounds, pack, guides, craft tokens). The submission visuals moved to SB-90 |
| ⬜ | SB-90 | 🎨 Final submission visuals | S | SB-89 | Jan 7 | The Builder Center card, the article's cover and section art, and the video's title, hook and end cards from wave 2 show the final cast, faces and screens, and the end card's "Built on" line matches the README. Saved in docs/design/submission/, credited in docs/design/credits.md. The studio makes them once the app settles (after the Dec 21 gate); FE commits them |
| ✅ | SB-94 | 🎨 A++ upgrade passes: new case, evidence, timeline | M | SB-86 | Dec 14 | Built to the studio's aplus3 frames, with no new words. 2a: on New case, a blank binder labels itself as you type (short title on its label holder, hearing date on its leaf, the same "Hearing on …, in N days" line as My cases), decorative and aria-hidden. 2b: Evidence on a lit table, a band of warm light while files are read, and the exhibit sticker pressed on with the stamp token. 2c: Timeline rows that still need a look in pencil with outline pins, checked rows in ink, and Looks right inks the rest, at once with reduced motion. Matches the frames at 390 and 1440 with before and after shots, axe clean, with pencil text at 4.5:1 and outline pins at 3:1 added to the contrast check. If it isn't merged by Dec 14, it waits until after Gate 2 (Dec 21) so testers see a stable app |

---

## Voices and a living cast (Dec 10)

The adjudicator and the landlord's representative speak with natural voices and look alive while they talk. Expressions follow the role and the moment, never how good an answer was.

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-88 | 🤖 Natural voices with Amazon Polly | M | SB-87 | Dec 18 | Mahyar picked the voices by ear: Polly generative Matthew for the adjudicator and Danielle for the rep (D104). Replies are spoken by them from a server route, with captions always shown, Skip, and the on-device browser voices as fallback; no transcript in logs; guest caps apply, plus a daily Polly cap (14,000 characters in production, 2,000 on dev; live since #128) that falls back to the browser voice (D105); costs logged; the privacy page and the consent card name the voice service in Mahyar's approved wording, and say AWS may keep the lines (no opt-out, D104) |
| ✅ | SB-89 | 🎨 An expressive, talking cast | M | SB-86, SB-88 | Dec 20 | The adjudicator and the rep each have an expression set (respectful: never angry or mocking) and talking mouths in sync with the voice; expressions follow the role and the moment, never the quality of an answer; the crisis and advice states stay still; reduced motion swaps faces without mouth movement |

---

## Rename to Pro Se (Dec 16)

The app's name becomes Pro Se. The name changes now; the address moves after tester week, so testers' accounts and cases stay in one place.

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| 🔨 | SB-100 | Rename the visible name to Pro Se | M | none | Dec 18 | Every word people read says Pro Se: the app and its labels, tab titles, share card and manifest, the sign-in email sender name, README and docs, the sample PDFs and the printed pack. The address (shadowbox.amplify.app), the Amplify app names, the repo name and AWS resource names stay as they are; the contract and migrations are unchanged; the checks and both smoke tests pass |
| ⬜ | SB-101 | Move to the Pro Se address | M | SB-100 | Dec 23 | After tester week: a new Amplify app and address, the CI roles trusting both repo names before the repo rename, both API stacks redeployed with the new backend URL, key and allowed origins, the speech cap keyed to the new app name, and the old address kept for rollback; Mahyar says yes to the IAM and new-app steps |

---

## Quality pass before pausing

When a lane has finished its phase and is ahead of plan, it may pause, but only after this pass over its own code.

| State | ID | Task | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|
| ✅ | SB-64 | 🎨 Front-end code review and cleanup | M | SB-62, SB-63 | Dec 12 | Every file in `web/` read through: no dead code (unused files, exports, styles, tests or packages, no commented-out code); a consistent folder layout; a short header comment on each module and doc comments on shared functions; `web/README.md` explains how to run, test and build; tests, typecheck, lint and build pass |
| ✅ | SB-65 | 🤖 AI and hosting code review and cleanup | M | none | Dec 8 | Every file the AI and hosting lanes own (`ai/`, `infra/`, `sample/`, the API stack in `api/`, CI and root config) read through: no dead code; a layout that matches the README's repo map, updated where it has changed; a header comment on each module and doc comments on exported functions; a README in each package; tests, typecheck and the guard set pass |

---

## ✅ Done

| State | Item | Closed |
|---|---|---|
| ✅ | Phase 0: README, ARCHITECTURE and ROADMAP written and agreed | Dec 7 |
