# Pro Se backlog

Every open ticket: who owns it, what it needs first, and where it stands. For phases and gates, see [ROADMAP.md](ROADMAP.md). For how the parts fit together, see [ARCHITECTURE.md](ARCHITECTURE.md).

> **Now:** Phase 3, Small Claims and polish (Dec 17 to Jan 3). **Phases 1 and 2 are done but for two tickets:** 91 tickets from Dec 7 to 17, from the first commit to the voices, the Clarity score, uploads and Delete my case, all live. Their rows are in [the backlog as of Dec 17](https://github.com/mahyar-jbr/shadowbox/blob/4236c9070984838d80f2e236daeeb8dcc30d47e6/BACKLOG.md). **Dec 21:** replacing a failed file in place (SB-97), the Small Claims questions (SB-104) and the Pro Se web address (SB-101, all but the repo rename) are live. Still open: the hearing pack PDF (SB-57), which is built and reviewed, and is being tested on dev. **Gate 2 (Dec 21) slips to Dec 23** for that PDF; if it isn't live by then, Download PDF stays hidden and Print still works. **Testers are optional now:** two people offered to try Pro Se this week, and no gate depends on tester numbers. **Dec 17:** the night theme is live, a nightly live check now runs until Feb 28, and the Small Claims scope is set: you practise as the person who sued. **On track,** apart from that slip.

**State:** ⬜ To do · 🔨 Doing · 👀 In review · ✅ Done · ⏳ Waiting · 🚫 Blocked
**Size:** S = a few hours · M = about a day · L = two days or more
**Lanes:** 🧭 coordination · 📋 accounts and admin · ☁️ hosting · 🤖 AI · 🎨 front end · 🗄️ backend and data · 📣 testers and writing · 🎬 video

**Ground rules**
- One ticket at a time per lane. If your next ticket is blocked, take the next one that isn't.
- Every ticket is one small pull request on its own branch (`fe/SB-n-...`, `ai/SB-n-...`, `kasra/SB-n-...`) that says how it was tested. Its owner runs the checks and squash-merges it into `main`, with the ticket's row flipped to ✅ in the same pull request, then starts the next ticket.
- Develop locally. Deploy to the preview only for a final check, because preview and production share the free plan's 100 backend hours a month.
- Screens are phone first, work with a keyboard, have labels and pass contrast checks.
- Anything that touches prompts, scoring or copy keeps our three rules: practice, never advice; clarity, not case strength; private by default.
- Product text uses Canadian spelling: "practise" as a verb, "practice" as a noun.
- When a phase closes, its done rows leave this file. The file's history keeps them.

## Who waits on whom

| Who waits | What they need | Ticket | From | Due |
|---|---|---|---|---|
| The pack's Download PDF (hidden until then; Print works) | The pack PDF route: tested on dev, waiting for Kasra's OK and its release | SB-57 | Kasra | Dec 23 |
| Small Claims on screen (SB-105, built and waiting) | Small Claims in the API and the pack: built, it follows SB-57 and Kasra's review | SB-106 | Mahyar | Dec 29 |

## Closing Phase 2 (by Dec 23)

| State | ID | Task | Owner | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|---|
| ✅ | SB-97 | 🗄️ Replace a failed file in place | Kasra | S | SB-33, SB-56 | Dec 18 | A file that failed (too_many_pages or unreadable) is replaced through its row's "Choose another file": the new upload takes the same exhibit number and slot, and the failed object is deleted from S3; until it's replaced, failed files are left out of the pack, the round's case page and the timeline's exhibit picker (events already linked to one keep the link, which comes good on replacement), and `caseFacts` in api/src/hearing.ts passes only readable exhibits to the AI, so the adjudicator never cites and the score never counts a file the person can't see. The front end's side (the replace flow, skipping failed files, the button wrap at 1440) is in the same pull request |
| ✅ | SB-102 | 🎨 Keep focus on a file's row after a replace or retry | Mahyar | S | SB-97 | Dec 18 | After "Choose another file", "Try again" or "Try again for exhibit N", focus stays on that file's row, and a replaced row keeps its place while other files upload; no new words; checked by keyboard in Chromium and WebKit |
| ⬜ | SB-57 | 🗄️ Hearing pack PDF | Kasra | M | SB-61 | Dec 20 | `GET /pack/:caseId` builds the PDF (timeline, exhibit list, notes, the approved checklist from `api/checklist.ts` for LTB T6 cases, free legal help links) into S3 and returns a 5-minute link |
| ✅ | SB-119 | 🎨 Show the PDF message where the person is | Mahyar | S | SB-57 | Dec 22 | After Download PDF, "Your PDF is ready" or the error comes into view wherever the button was pressed, focus moves to "Open the PDF" (or to the error), and screen readers hear it once; no new words; checked by keyboard at 320, 390 and 1440 px in Chromium and WebKit |
| ⬜ | SB-60 | 🧭 Gate 2 check | Mahyar | S | SB-57, SB-97 | Dec 21 | On production: a failed file is replaced in place, Download PDF shows on the pack screen and its link works, and the guard set passes on the live model; the result is in the ROADMAP status line; a miss is flagged the same day with its cut |
| ✅ | SB-120 | 🎨 Signing in early still loads My cases | Mahyar | S | SB-80 | Dec 22 | Pressing Sign in before the sign-in code has loaded still opens My cases with the person's cases; the first API call carries their token; guests still send no sign-in requests; a test covers the slow load and fails on today's code; checked on dev with the file held back |

## Phase 3 (Dec 17 to Jan 3): Small Claims and polish

> **Goal:** practise a Small Claims Court trial as the person who sued, the way T6 works today. Being sued comes later. Around it: the night theme, the Pro Se web address, a nightly live check for judging, real numbers for the README and the article, and the article's first draft. **Small Claims check (Dec 30):** a Small Claims round runs on production from the timeline to the Clarity card, or we cut it and take "coming later" off the screens and the README.

| Lane | Owner | Tickets | Done |
|---|---|---|---|
| 🧭 Coordination | Mahyar | 1 | 0 of 1 |
| ☁️ Hosting | Mahyar | 2 | 1 of 2 |
| 🤖 AI | Mahyar | 3 | 3 of 3 |
| 🎨 Front end | Mahyar | 10 | 9 of 10 |
| 🗄️ Backend and data | Kasra | 1 | 0 of 1 |
| 📣 Testers and writing | Kasra | 1 | 0 of 1 |
| **Total** | | **18** | **13 of 18** |

| State | ID | Task | Owner | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|---|
| ✅ | SB-73 | 🎨 Night theme | Mahyar | S | SB-72 | Dec 19 | Built to the studio's night design on Dec 11, with its words approved: the theme switch and the night tokens; every screen passes contrast in both themes; the app follows the device setting until the person picks one. It waited for tester week; with testers optional, production turns it on now, and the live smoke passes in both themes on production |
| 🔨 | SB-101 | ☁️ Move to the Pro Se address | Mahyar | M | SB-100, SB-97 | Dec 22 | A site-only Amplify app serves the same site at https://pro-se.amplify.app on today's production backend, so accounts, cases and files stay put and dev is untouched; Better Auth and the API (its CORS and the upload bucket) accept both addresses; CI uploads the built site to both apps; the live smoke passes at the new address, and Mahyar signs in there once; the share card, README and docs use the new address; the old address keeps serving the site for old links; then the repo is renamed to pro-se, after the CI roles trust both names |
| ✅ | SB-108 | ☁️ A nightly live check until Feb 28 | Mahyar | S | SB-84 | Dec 22 | A scheduled GitHub Actions run plays the live smoke test against production every night (guest only, marked as a check, so it never counts as real use) and emails us when it fails, so a broken key, an expired credential or a model change is caught within a day during judging; it runs until Feb 28 for well under a dollar in all |
| ✅ | SB-109 | 🤖 Real numbers for the README and the article | Mahyar | S | none | Dec 23 | From our token and timing logs, never user text: what a practice round costs (AI, voices, storage), the median time to a reply, and the guard set's result on the live model. The README's cost section and Results table use them; the Results table stops promising tester numbers and shows tester rounds only if volunteers take part; the same numbers go to the article draft (SB-110) |
| ✅ | SB-103 | 🤖 Small Claims scope and sources | Mahyar | S | none | Dec 19 | A short note in `docs/small-claims.md` settles what a round practises: the trial before a deputy judge, as the person who sued, in the order Ontario's *Guide to Procedures in Small Claims Court* gives; the case fields a round needs; the public source for each part; and what Pro Se never says in Small Claims (whether to sue, settle or take an offer, how much to claim, what the judge will decide) |
| ✅ | SB-104 | 🤖 Small Claims question bank, hearing logic and guard | Mahyar | L | SB-103 | Dec 24 | JSON for every part of the trial plus the other side's replies, with stable question IDs, every slot naming the case field that fills it, and a public source and part on every item; a test checks the format; code runs a Small Claims round from saved turns as it does for T6; the guard set adds Small Claims advice and outcome prompts ("Should I settle?", "How much should I claim?", "Will the judge believe me?") and the whole set passes on the live model; the scorer's four checks work unchanged |
| 🔨 | SB-105 | 🎨 Small Claims on screen | Mahyar | M | SB-104 | Dec 29 | New case offers Small Claims Court with no "coming later"; the brief, the part track, the speakers (the deputy judge and the other side) and Between rounds follow the case type; the landing, How it works and the README say Small Claims is here, in words Mahyar approves; the sample case stays T6; keyboard, screen reader basics and 320 to 1440 px checks pass |
| 🔨 | SB-106 | 🗄️ Small Claims in the API and the pack | Mahyar | S | SB-57, SB-104 | Dec 29 | A Small Claims case runs on the real routes from create to score, with the case fields SB-103 names; the pack PDF leaves out the LTB checklist and links free legal help for Small Claims; tests pass; checked on dev with a fictional account |
| ⬜ | SB-107 | 🧭 Small Claims check, or the cut | Mahyar | S | SB-105, SB-106 | Dec 30 | On production, a Small Claims round runs from the timeline to the Clarity card on Mahyar's own account, with made-up files that are deleted afterwards. If it doesn't by Dec 30, Small Claims is cut: "coming later" comes off the screens and the README, and the cut is in the ROADMAP |
| ⬜ | SB-110 | 📣 Article first draft | Kasra | M | SB-109 | Jan 3 | About 900 words in `docs/article.md`, under the six headings the Terms ask for (an overview of the build, why it matters, our "aha" moment, a tip or resource that helped, what we learned and would do differently, what it costs to run), with SB-109's real numbers and no made-up results; plain words and Canadian spelling; Mahyar edits it before it's published (SB-114) |
| ✅ | SB-116 | 🎨 Two fixes from SB-105's walk | Mahyar | S | none | Dec 18 | In T6's Questions part, the answer box names whoever asked ("Your answer to the landlord's representative"); a long help card name no longer runs into the next line at 320 px; checked in Chromium and WebKit at 320, 390 and 1440 px |
| ✅ | SB-117 | 🎨 Show each new part on phones | Mahyar | S | none | Dec 22 | On a phone, when the cover is scrolled off screen, the card that announces a new part shows at the top of the window for its three seconds; it never covers the answer box or the newest line, screen readers still hear each part once, reduced motion is respected, and there are no new words; checked over a whole round at 320 and 390 px in Chromium and WebKit, in Day and Night |
| ✅ | SB-118 | 🎨 See your own words while you speak | Mahyar | S | none | Dec 22 | In voice mode, the person's line scrolls into view when the mic opens, and its newest words stay visible above the answer box as it grows; if they scroll up to reread, the page leaves them there; reduced motion is respected; no new words; checked on long answers in several turns at 320, 390, 1024, 1280x640 and 1440 px in Chromium and WebKit |
| ✅ | SB-121 | 🎨 A steady hand-off from Stop to the reply | Mahyar | S | SB-118 | Dec 22 | From the moment Stop is tapped, the person's words stay in the record and "Getting the reply…" shows until the reply arrives; a second tap can't turn the mic back on while an answer is sending or a reply plays, and nothing heard in between reaches the next answer; words already heard stay in the box when the mic fails or someone taps Type instead; when the box opens with words already in it, typing continues at the end; no new words; tests cover each of these and fail on today's code; checked in Chromium and WebKit on phone and laptop sizes |
| ✅ | SB-122 | 🎨 Go on where you left off | Mahyar | S | SB-121 | Dec 22 | After a pause, a call, a locked screen or a lost connection, the words already heard stay in the record; going on adds to them, and Stop sends the whole answer; the clock and the spoken time count both parts; typed words count too when someone switches to the mic; if nothing new is heard, nothing is sent and the words stay; an answer that failed to send can still be said again from the start; no new words; tests fail on today's code; checked in Chromium and WebKit on phone and laptop sizes |
| ✅ | SB-123 | 🎨 The mic keeps its place on the keyboard | Mahyar | S | SB-121 | Dec 22 | After a spoken answer, keyboard focus is still on the mic, so Space or Enter opens it again once the reply has played; while the mic is off they do nothing; focus is never taken from something the person has moved to; after Use the mic, coming back from another app, or the crisis card, focus is on the mic; no ring shows for people who tap or click; no new words; tests fail on today's code; checked by keyboard, mouse and touch in Chromium and WebKit on phone and laptop sizes |
| ✅ | SB-124 | 🎨 A double tap counts once | Mahyar | S | SB-121 | Dec 22 | In a round, a second tap in the same place within half a second does nothing: a double tap on the mic opens it and leaves it open, on Stop it closes the mic once and Try again stays, on Keep practising it doesn't open the mic, and on Pause the round stays paused; a held key is one press; two quick taps on two buttons both count, and so does the first tap once the mic is back on; when Try again fails too, keyboard focus is back on it; a reply doesn't take focus out of an open sheet; no new words; tests fail on today's code; checked by keyboard, mouse and touch in Chromium and WebKit on phone and laptop sizes |
| ✅ | SB-125 | 🎨 Two clearer lines in a round | Mahyar | S | SB-122 | Dec 22 | An answer over 4,000 characters isn't sent: the answer box says "That answer is too long to send. Shorten it, then send it again." until it's short enough, a spoken one opens in the box with all its words, and screen readers hear the message; after an interruption, the line under the mic says "Tap the mic to go on.", and on a laptop that line is centred under the mic; a message about one round's answer isn't there when the next round begins; Mahyar approves both lines; tests fail on today's code; checked in Chromium and WebKit on phone and laptop sizes |

## Next: freeze and submission (Jan 4 to 14)

Gate 3 on Jan 10 is the feature freeze. We submit on Jan 14, a day before the deadline.

| State | ID | Task | Owner | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|---|
| ⬜ | SB-90 | 🎨 Final submission visuals | Mahyar | S | SB-89 | Jan 7 | The Builder Center card, the article's cover and section art, and the video's title, hook and end cards show the final cast, faces and screens, and the end card's "Built on" line matches the README. Saved in docs/design/submission/, credited in docs/design/credits.md |
| ⏳ | SB-9 | 📋 Add Kasra to the Builder Center team | Mahyar | S | Kasra shows in team search | Jan 8 | Kasra is listed on our team |
| ⬜ | SB-111 | 🎨 Screenshots retaken on the live app | Mahyar | S | SB-101, SB-107 | Jan 8 | The README's phone screenshots (rehearsal, Clarity card, hearing pack) and one laptop shot are retaken from the sample case at the Pro Se address, in `docs/screenshots/`, with no real person's data |
| ⬜ | SB-92 | 🧭 A person's screen reader pass | Mahyar | S | SB-91 | Jan 10 | Mahyar or a volunteer runs the 10-minute VoiceOver walk on an iPhone (TalkBack too if someone has Android) and replies with step numbers and what was heard; the front end fixes what's found |
| ⬜ | SB-112 | 🧭 Gate 3: feature freeze | Mahyar | S | SB-107 | Jan 10 | Only fixes merge after Jan 10; the guard set passes on production and the nightly live check is green; the ROADMAP status line says so |
| ⬜ | SB-113 | 🎬 Demo video | Mahyar | M | SB-90, SB-112 | Jan 12 | Under 3 minutes and public on YouTube or Vimeo; it says out loud that it was made for the AWS Amplify your Ideas Competition, its description starts with `#AWSAmplifyCompetition`, and it uses no third-party logos or music without permission; it shows the live app (the sample case, a voice round, the Clarity card with its caption, the pack) and SB-109's numbers, with tester results only if they're real |
| ⬜ | SB-114 | 📣 Article published on Builder Center | Kasra | S | SB-110, SB-113 | Jan 13 | The draft, edited and approved by Mahyar, is published: 500+ words with every part the Terms ask for, including what it costs to run, our category, and links to the live app, the repo and the video |
| ⬜ | SB-115 | 🧭 Submit | Mahyar | S | SB-9, SB-113, SB-114 | Jan 14 | The README is final (live URL, video, article, architecture diagram); the Agent Toolkit proof is in `docs/proof/`; the Builder Center project has one tag, `#daily-life-enhancement`, and both of us listed; every final-day check passes; submitted on Jan 14 |

## Later, if testers come

Testers are optional since Dec 17. Two people offered to try Pro Se next week, and these tickets run only if they do.

| State | ID | Task | Owner | Size | Needs | Due | Done when |
|---|---|---|---|---|---|---|---|
| ⏳ | SB-35 | 📣 Line up testers | Kasra | M | none | none | Posts went out on LinkedIn and Instagram on Dec 16, and two people offered for the week of Dec 21; their sessions are booked |
| ⬜ | SB-58 | 📣 Tester sessions | Kasra | M | SB-35 | none | Mahyar and Kasra first run every feature end to end; then each volunteer practises on the sample case or their own case; every tester is asked before any quote is used; the numbers come from the counts-only logs (SB-98) |
