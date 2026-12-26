# Pro Se roadmap

What happens when, who owns it, and whether we're on track. For what Pro Se is, see [README.md](README.md). For how it's built, see [ARCHITECTURE.md](ARCHITECTURE.md).

> **Status (Dec 26, 2026): on track.** Every feature is built and live at pro-se.amplify.app, two weeks before the freeze: the sample case, sign-in and uploads, a hearing with two voices for the LTB and for Small Claims Court, the Clarity score, the hearing pack PDF, the night theme, Delete my case and a nightly purge. **Gate 1 passed on Dec 9,** five days early. **Gate 2 has one check left:** a signed-in round on production, due Jan 5. Every day, a check plays the whole sample case on the live app. Since Dec 10 the AI runs on Claude Haiku 5.5 through the Anthropic API, after AWS turned down our Nova requests twice. **New this week:** a practice round is shorter, about 5 minutes, listens better, scores more fairly and ends properly. Questions before the start get real answers. The AI reads every message for signs of distress, for someone at the door right now and for fear of a person, so the crisis card reaches more of the people who need it. Once it has shown, the same true answer mostly gets through. Long files are read, your own photos show on their cards, and events on the same day keep their order. A long spoken answer keeps its last words in Chrome on a computer, and speaking works as well in Firefox there. The first answer is as quick as the rest, the app keeps trying when it's slow to wake, and on weekdays during judging it will stay awake in the daytime. The AI has a daily spending cap. **Next:** we test every feature ourselves, end to end, and fix what we find. Then come the demo video and the article, with the freeze on Jan 10. Testers are optional: two people offered to try Pro Se, and no gate depends on tester numbers.

Everything we build holds to three rules: practice, never advice; clarity, not case strength; private by default. A milestone that breaks one of them isn't done.

## Key dates

| Date | What |
|---|---|
| Dec 7, 2026, 5:00 PM PST (8:00 PM Toronto) | Official start of the hackathon |
| **Dec 14** | Gate 1: a typed round works end to end on the live URL |
| Dec 16 | Uploads, Delete my case and the Pro Se name go live; our call for testers goes out |
| Dec 17 | Testers become optional: two people offered for next week, so no gate depends on tester numbers |
| **Dec 21** | Gate 2: Phase 2 closes, with replace in place and the hearing pack PDF live (both live by Dec 22, one check left) |
| Dec 24 to Jan 1 | Holidays: a slower week |
| **Jan 5** | The last check for Gate 2 and Small Claims: a signed-in round on production |
| **Jan 10** | Gate 3: feature freeze |
| **Jan 14** | We submit |
| Jan 15, 11:59 PM PST (2:59 AM Jan 16, Toronto) | Official deadline |
| Week of Jan 18 | Judging gate 1: AI scoring and human review pick the top 100 |
| Week of Jan 25 | Judging gate 2: AWS experts pick 50 finalists |
| Week of Feb 1 | Finalists get judge feedback and one week to revise |
| Week of Feb 8 | Judging gate 3: 10 winners, 2 per category |
| Week of Feb 22 | Winners announced |
| Until Feb 28 | The app stays live; a nightly check emails us if it is down or near a free-plan limit |

## The plan at a glance

```mermaid
gantt
    title Pro Se, Dec 7 to Jan 15
    dateFormat YYYY-MM-DD
    axisFormat %b %d
    section Gates
    Launch                         :milestone, m0, 2026-12-07, 0d
    Gate 1 typed round live        :milestone, m1, 2026-12-14, 0d
    Gate 2 Phase 2 closed          :milestone, m2, 2026-12-21, 0d
    Holidays                       :crit, hol, 2026-12-24, 2027-01-02
    Last signed-in check           :milestone, m5, 2027-01-05, 0d
    Gate 3 feature freeze          :milestone, m3, 2027-01-10, 0d
    We submit                      :milestone, m4, 2027-01-14, 0d
    section Front end
    Shell, timeline, typed round   :fe1, 2026-12-08, 2026-12-14
    Sign-in, consent, upload       :fe2, 2026-12-11, 2026-12-17
    Clarity card, voice, pack view :fe3, 2026-12-14, 2026-12-17
    Night theme                    :fe4, 2026-12-18, 2026-12-20
    Small Claims screens           :fe5, 2026-12-24, 2026-12-30
    Last small fixes               :fe7, 2026-12-24, 2026-12-26
    Final visuals, screenshots     :fe6, 2027-01-04, 2027-01-09
    section AI and hosting
    Account, app, API, budgets     :ai1, 2026-12-07, 2026-12-11
    Seed, hearing logic, replies   :ai2, 2026-12-09, 2026-12-13
    Reader, scorer, guard, CI      :ai3, 2026-12-12, 2026-12-16
    Pro Se address, nightly check  :ai4, 2026-12-18, 2026-12-23
    Small Claims bank and guard    :ai5, 2026-12-17, 2026-12-25
    Real numbers for the README    :ai6, 2026-12-21, 2026-12-24
    section Backend and data
    Stubs, tables, guest, turns    :be1, 2026-12-07, 2026-12-12
    Sign-in, cases, upload routes  :be2, 2026-12-11, 2026-12-14
    Scores, deletion, limits       :be3, 2026-12-14, 2026-12-18
    Pack PDF                       :be4, 2026-12-17, 2026-12-21
    Small Claims in the API        :be5, 2026-12-24, 2026-12-30
    section Testers (optional)
    Two volunteers                 :t1, 2026-12-21, 2026-12-28
    section Submission
    Our own full test              :s0, 2026-12-26, 2027-01-09
    Article draft                  :s1, 2026-12-28, 2027-01-04
    Demo video                     :s2, 2027-01-08, 2027-01-13
    README final, submit           :s3, 2027-01-11, 2027-01-15
```
*Phases 1 and 2 were built before the holidays. Small Claims fills the slow week, and January is for the freeze, the video and the article.*

## Phases and gates

| Phase | Dates | Goal | What we show at the gate | Exit criteria |
|---|---|---|---|---|
| 0. Understand and plan | Dec 6 to 7 | README, ARCHITECTURE and ROADMAP agreed | These three documents | Approved by Mahyar |
| 1. Setup and skeleton | Dec 7 to 13 | Repo, our own AWS account, Amplify app live, the sample case, typed rehearsal; sign-in, upload and the evidence reader if time allows | A typed round of the sample case on the live URL, from timeline to reply | Gate 1 on Dec 14 |
| 2. Score, guard, voice, pack | Dec 14 to 20 | By Dec 15, before testers: Clarity score, the model guard check, the full guard test set and CI. Then the voice loop, hearing pack, privacy features and nightly purge | Every Phase 2 feature live on production, the pack PDF and replace in place last | Gate 2 on Dec 21 |
| 3. Small Claims and polish | Dec 17 to Jan 3 | Small Claims practice as the person who sued; the night theme, the Pro Se web address, a nightly live check, real numbers, the article's first draft | A Small Claims round on production, or a decision to cut it | Small Claims works by Jan 5, or is fixed or cut by Jan 10 |
| 4. Freeze and final assets | Jan 4 to 10 | Final visuals, screenshots on the live app, a screen reader pass, the video recorded; tester rounds only if volunteers take part | The frozen app and its final screenshots | Gate 3 on Jan 10 (freeze) |
| 5. Submission | Jan 8 to 14 | Video, article, final README, Agent Toolkit proof, category tag | The submitted project | Submitted Jan 14 |
| 6. Judging | Jan 15 to Feb 28 | Stay live; revise if we're finalists | A working app at the public URL | Live the whole time |

## Who owns what

| Workstream | Owner |
|---|---|
| Screens, design, voice loop, consent, sample case | Mahyar |
| Hearing logic, AI prompts, question bank, guard and its tests, Clarity scorer | Mahyar |
| AWS account, Amplify project, environments, deploys, CI, nightly check, budget alerts, Agent Toolkit proof | Mahyar |
| API routes, Better Auth, S3 uploads, Postgres, masking, deletion, purge, hearing pack PDF | Kasra |
| README and article drafts, and tester sign-ups if volunteers take part | Kasra |
| Demo video | Mahyar |
| Plan, reviews, merges, schedule, decisions | Mahyar |
| Tester sessions, guard review, submission | Both |

## Milestone checklists

These are the big deliverables. Day-to-day tickets are in [BACKLOG.md](BACKLOG.md).

**Phase 0: plan (Dec 6 to 7)**
- [x] README, ARCHITECTURE and ROADMAP agreed

**Phase 1: setup and skeleton (Dec 7 to 13)**
- [x] Public repo with these documents as the first commit
- [x] Pro Se's own AWS account
- [x] Amplify skill installed in the AWS Agent Toolkit, proof saved in `docs/proof/`
- [x] Hackathon Rules read: Canada can enter, and a team of up to 5 shares one entry and one prize
- [x] Every "to verify" fact in ARCHITECTURE checked
- [x] API contract signed off (`api/contract.ts`), with scripted stubs the front end can build against
- [x] Amplify Gen 3 app live, `/health` answering, budget alerts on
- [x] Nightly check of health and free-plan usage
- [x] Guest token, the sample case and the hearing logic
- [x] Sign-in, upload to S3 and the evidence reader (landed in Phase 2 week)
- [x] **Gate 1:** a typed round end to end on the live URL (passed Dec 9)

**Phase 2: score, guard, voice, pack (Dec 14 to 20)**
- [x] By Dec 15: Clarity score card with the caption, the model guard check, the 58-prompt guard test set and CI on every pull request, rate limits
- [x] No tester session until the guard test set passes on production
- [x] Voice loop with captions, two voices and typed fallback
- [x] Round history and the hearing pack view
- [x] The hearing pack PDF (Dec 22)
- [x] Consent screen, masking, Delete my case with the one-time extension, nightly purge
- [x] Replace a failed file in place (Dec 21)
- [ ] **Gate 2:** every Phase 2 feature live on production (live since Dec 22; one signed-in check left, due Jan 5)

**Phase 3: Small Claims and polish (Dec 17 to Jan 3)**
- [x] Small Claims practice as the person who sued (live Dec 22; one signed-in check left)
- [x] Accessibility check: keyboard, labels, contrast, captions (Dec 12, repeated on every new screen)
- [x] Night theme on production (Dec 17)
- [x] The Pro Se web address, with the old one kept for rollback (Dec 21)
- [x] A nightly live check of the sample case that runs until Feb 28 (Dec 17)
- [x] Real token counts replace the cost estimates (Dec 21)
- [x] A schedule that keeps the app awake on weekdays during judging (Dec 24)
- [x] The last small fixes from our own walks (Dec 25 and 26)
- [ ] The article's first draft

**Phase 4: freeze and final assets (Jan 4 to 10)**
- [ ] We test every feature ourselves, end to end, on a computer and an iPhone (from Dec 26)
- [x] Final submission visuals (ready on Dec 25; a picture is made again if one of its screens changes)
- [x] Screenshots retaken on the live app (Dec 24); one is taken again after Jan 10 if its screen has changed
- [ ] A person's screen reader pass on an iPhone
- [x] Results in the README (Dec 21): cost per round, reply time and the guard set, plus tester rounds only if volunteers took part
- [ ] **Gate 3:** feature freeze on Jan 10

**Phase 5: submission (Jan 8 to 14)**
- [ ] Demo video under 3 minutes, public on YouTube or Vimeo. It says out loud that it was made for the AWS Amplify your Ideas Competition, its description starts with `#AWSAmplifyCompetition`, and it uses no third-party logos or music without permission
- [ ] Article of 500+ words published on AWS Builder Center, with every part the Terms ask for: what it costs to run, our category, and links to the live app, the repo and the video
- [ ] README final: live URL, video, article, architecture diagram
- [ ] Agent Toolkit proof shows the Amplify skill installed and used to build the app
- [ ] Builder Center project with one tag, `#daily-life-enhancement`, and both team members listed
- [ ] Guard test set passes on production; nightly check and budget alerts on
- [ ] **Submitted on Jan 14**

**Phase 6: judging (Jan 15 to Feb 28)**
- [ ] Live the whole time
- [ ] If we're finalists: judge feedback handled in the revision week

## Testers

- **Optional since Dec 17.** Our Dec 16 call for testers on LinkedIn and Instagram brought two volunteers, both free the week of Dec 21. Pro Se is a hackathon entry, so no gate depends on tester numbers, and we never present made-up results.
- **Before anyone tests:** we run every feature end to end ourselves.
- **The session:** 20 minutes, 3 rounds, on the sample case or their own case.
- **Safety first:** no session starts until the full guard test set passes on production.
- **What we measure:** Clarity in round 1 vs round 3; "Do you feel more prepared?" (1 to 5); "Did anything feel like legal advice?" (yes or no). Stored anonymously, with no user or case ID, and counted from logs that hold no words or IDs.
- **Who:** Kasra schedules; both of us run sessions.

## Risks

| Risk | Likely | Impact | What we do | Owner |
|---|---|---|---|---|
| Gen 3 works differently from our research | Happened | High | Gen 3 has no place for our own server code, so the API runs on Lambda (SB-46). Every other fact is checked with the Amplify skill and docs, and ARCHITECTURE is updated the same day | Mahyar |
| Production uses up the free plan's 100 backend hours and pauses until the 1st | Medium | High | Kept awake only on weekdays during judging, and never past 75 of the 100 hours (SB-169); develop locally; the preview only for a final check; nightly usage emails at 50% and 80% | Mahyar |
| The backend pauses after 7 days without use during judging | Medium | High | A call to the backend every night, which counts as use; the nightly email flags a pause the same day, and we resume it at once | Mahyar |
| Build hours (5 a month, shared across the account) run out and deploys stop | Medium | High | Pro Se's own AWS account; a static front end; tests in GitHub Actions; preview deploys only when needed | Mahyar |
| Canada can't enter, or the team rules change | Closed | High | Read on Dec 7: Canada isn't excluded, and a team of up to 5 shares one entry and one prize | Mahyar |
| The AI scorer can't read a page that needs JavaScript | Medium | High | The landing page's text is in the HTML itself, and nothing blocks bots (SB-67) | Mahyar |
| Not enough testers | Closed | Low | Closed on Dec 17: testers are optional, so no gate depends on them. The README, article and video use numbers we measure ourselves | Kasra |
| Small Claims isn't ready in time | Closed | Medium | Live on Dec 22, a week early | Mahyar |
| The AI key or a credential breaks during judging | Low | High | A nightly live run of the sample case emails us within a day of any failure, until Feb 28 | Mahyar |
| The move to the Pro Se address breaks something | Low | Medium | Done before the freeze, while nobody relies on the app; the old address stays up as the fallback | Mahyar |
| The guard lets advice through | Medium | High | Rules on both sides from the first build; the model check and the test set (148 prompts now) in CI before any tester; a new test for every failure; we ask every tester | Mahyar |
| Mahyar carries front end, AI, hosting and every review | High | High | Code runs the hearing and a hand-checked seed shortens the gate path. If behind, cut in this order: two voices to one, the pack's preview to download only, round history to round 1 vs latest | Mahyar |
| A judge meets a sleeping backend | Medium | Low | The landing page wakes it as it loads, and the first touch after a quiet spell wakes it again; the sample case and the start of a round keep trying for about 45 seconds; on weekdays during judging it's kept awake in the daytime (SB-169, SB-181) | Mahyar |
| Costs spike | Low | Medium | Budget alerts at $25, $50 and $100, plus an anomaly alert; a daily cap on the AI's cost and on the voices; limits per user, per guest and in total; our API answers at most 50 requests at once; token logs | Mahyar |
| The holiday slowdown | High | Medium | No gate during the holidays; Small Claims and polish are the parts we can cut | Both |
| Voice support varies by browser | High | Low | Typed mode always works; captions on every line; test Chrome and Safari on phones, and Firefox on a computer | Mahyar |
| Backend routes land late | Medium | Medium | Contract first; the front end builds against scripted stubs; wiring to the real routes on Dec 13, a day before the gate | Kasra |
| Kasra not yet on the Builder Center team | Medium | Medium | Retry after launch; must be done well before Jan 14 | Mahyar |

## If a gate slips

| Gate | What we cut |
|---|---|
| Dec 14: typed round not live | Drop Small Claims; ship LTB T6 only |
| Dec 21: the pack PDF or replace in place isn't live | Download PDF stays hidden (Print works); a failed file is deleted and added again |
| Jan 5: Small Claims doesn't work on production | Fix it by Jan 10, or cut it: take it off the screens and the README |
| Jan 10: features not done | Freeze anyway. Polish beats features |

We flag a slip the day it happens, with the cut that goes with it.

## How we stay on track

- **One backlog.** [BACKLOG.md](BACKLOG.md) lists every ticket with an ID, one owner, a size, a clear "done when" and its state. Each lane works on one ticket at a time.
- **Owners merge their own work.** Every change is a small pull request for one ticket that says how it was tested. Its owner runs the checks, checks it against the three rules and the API contract, squash-merges it into `main`, and starts the next ticket.
- **Gate check-ins** on Dec 14, Dec 21, Jan 5 and Jan 10. If a gate is missed, we pick the cut on the same day.
- **Living documents.** When a fact changes (a Gen 3 detail is confirmed, real numbers arrive, screenshots are ready), we update these files.

**A ticket is done when:**
- Its "done when" is met and shown working (on the preview, or locally if it can't be deployed yet).
- The pull request says how it was tested.
- Anything touching prompts, scoring or copy still holds the three rules, and the guard test set passes.
- It is merged into `main`, and its row in the backlog says ✅.

## After we submit

| When | What happens | What we do |
|---|---|---|
| Jan 15 to 17 | The deadline passes | Change only what keeps the app running; the Terms give finalists one week to revise. Check the live URL, the nightly email and spend daily |
| Week of Jan 18 | AI scoring and human review pick the top 100 | Stay live; watch errors, guest limits and backend hours |
| Week of Jan 25 | AWS experts pick 50 finalists | Stay live; check the sample case works signed out, every day; resume the backend at once if it pauses |
| Week of Feb 1 | Finalists get feedback and a week to revise | If we're finalists: sort the feedback, ship fixes in small pull requests, rerun the guard tests, update the README |
| Week of Feb 8 | Judges pick 10 winners | Stay live |
| Week of Feb 22 | Winners announced | Stay live |
| Feb 28 | Our live window ends (the Terms' judging period ran Jan 16 to Feb 12) | Turn off the nightly check; purge remaining cases; decide what's next |
