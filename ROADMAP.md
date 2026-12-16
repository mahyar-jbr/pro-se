# Pro Se roadmap

What happens when, who owns it, and whether we're on track. For what Pro Se is, see [README.md](README.md). For how it's built, see [ARCHITECTURE.md](ARCHITECTURE.md).

> **Status (Dec 16, 2026):** Phase 2, score, guard, voice and pack. **Gate 1 passed on Dec 9**, five days early: a typed practice round of the sample case runs on the live URL from the timeline to the replies. Since Dec 10 the AI runs on Claude Haiku 5.5 through the Anthropic API, after AWS turned down our Nova requests twice. **The before-testers check passed on Dec 11**, four days early, on production with the natural voices on: the live guard set 58 of 58; a sample round ends with a Clarity card and the survey saves; rate limits answer with the plain message; the nightly check is on. **Dec 16:** uploads, Delete my case and the nightly purge are live, so testers can use their own files, and the name is now Pro Se (the web address moves after tester week). Next: Mahyar and Kasra run every feature end to end, then send the link to the testers who answered the Dec 16 call. **On track, with one risk:** enough testers for Gate 2 (10 real rounds by Dec 21).

Everything we build holds to three rules: practice, never advice; clarity, not case strength; private by default. A milestone that breaks one of them isn't done.

## Key dates

| Date | What |
|---|---|
| Dec 7, 2026, 5:00 PM PST (8:00 PM Toronto) | Official start of the hackathon |
| **Dec 14** | Gate 1: a typed round works end to end on the live URL |
| Dec 16 | Wave 1 testers start, once the full guard test set passes on production |
| **Dec 21** | Gate 2: 10 or more practice rounds by real testers |
| Dec 24 to Jan 1 | Holidays: a slower week |
| **Jan 10** | Gate 3: feature freeze; 30 tester rounds with before and after numbers |
| **Jan 14** | We submit |
| Jan 15, 11:59 PM PST (2:59 AM Jan 16, Toronto) | Official deadline, as the hackathon page gives it. The Terms say Jan 30, but judging starts Jan 16, so we keep Jan 15 |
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
    Gate 2 ten real rounds         :milestone, m2, 2026-12-21, 0d
    Holidays                       :crit, hol, 2026-12-24, 2027-01-02
    Gate 3 feature freeze          :milestone, m3, 2027-01-10, 0d
    We submit                      :milestone, m4, 2027-01-14, 0d
    section Front end
    Shell, timeline, typed round   :fe1, 2026-12-08, 2026-12-14
    Sign-in, consent, upload       :fe2, 2026-12-11, 2026-12-18
    Clarity card                   :fe3, 2026-12-14, 2026-12-16
    Voice loop                     :fe4, 2026-12-14, 2026-12-21
    Pack view, My case, delete     :fe5, 2026-12-17, 2026-12-22
    Accessibility check and polish :fe6, 2026-12-22, 2027-01-04
    section AI and hosting
    Account, app, API, budgets     :ai1, 2026-12-07, 2026-12-11
    Seed, hearing logic, replies   :ai2, 2026-12-09, 2026-12-13
    Reader, nightly usage check    :ai3, 2026-12-12, 2026-12-14
    Scorer, guard check, CI        :ai4, 2026-12-13, 2026-12-16
    Small Claims question bank     :ai5, 2026-12-22, 2027-01-04
    section Backend and data
    Stubs, tables, guest, turns    :be1, 2026-12-07, 2026-12-12
    Sign-in, cases, upload routes  :be2, 2026-12-11, 2026-12-14
    Scores, pack, deletion, limits :be3, 2026-12-14, 2026-12-21
    Reliability and tester fixes   :be4, 2026-12-22, 2027-01-04
    section Testers
    Wave 1                         :t1, 2026-12-16, 2026-12-22
    Wave 2                         :t2, 2027-01-04, 2027-01-11
    section Submission
    Demo video                     :s1, 2027-01-08, 2027-01-14
    README and article             :s2, 2027-01-08, 2027-01-14
```
*Most of the build happens before the holidays. The score and the full guard land before testers arrive on Dec 16, and Small Claims and polish fill the slow week.*

## Phases and gates

| Phase | Dates | Goal | What we show at the gate | Exit criteria |
|---|---|---|---|---|
| 0. Understand and plan | Dec 6 to 7 | README, ARCHITECTURE and ROADMAP agreed | These three documents | Approved by Mahyar |
| 1. Setup and skeleton | Dec 7 to 13 | Repo, our own AWS account, Amplify app live, the sample case, typed rehearsal; sign-in, upload and the evidence reader if time allows | A typed round of the sample case on the live URL, from timeline to reply | Gate 1 on Dec 14 |
| 2. Score, guard, voice, pack | Dec 14 to 20 | By Dec 15, before testers: Clarity score, the model guard check, the full guard test set and CI. Then the voice loop, hearing pack, privacy features and nightly purge | 10 or more rounds by real testers, with scores | Gate 2 on Dec 21 |
| 3. Small Claims and polish | Dec 22 to Jan 3 | Small Claims practice, accessibility, reliability, fixes from testers | A Small Claims round, or a decision to cut it | Small Claims works, or is cut |
| 4. Testers, wave 2 | Jan 4 to 10 | 30 rounds in total, numbers collected | Round 1 vs round 3 Clarity, preparedness, "felt like advice" | Gate 3 on Jan 10 (freeze) |
| 5. Submission | Jan 8 to 14 | Video, article, final README, Agent Toolkit proof, category tag | The submitted project | Submitted Jan 14 |
| 6. Judging | Jan 15 to Feb 28 | Stay live; revise if we're finalists | A working app at the public URL | Live the whole time |

## Who owns what

| Workstream | Owner |
|---|---|
| Screens, design, voice loop, consent, sample case | Mahyar |
| Hearing logic, AI prompts, question bank, guard and its tests, Clarity scorer | Mahyar |
| AWS account, Amplify project, environments, deploys, CI, nightly check, budget alerts, Agent Toolkit proof | Mahyar |
| API routes, Better Auth, S3 uploads, Postgres, masking, deletion, purge, hearing pack PDF | Kasra |
| README and article drafts, tester sign-ups and scheduling, before and after numbers | Kasra |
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
- [ ] Sign-in, upload to S3 and the evidence reader (may slip into Phase 2 week)
- [x] **Gate 1:** a typed round end to end on the live URL (passed Dec 9)

**Phase 2: score, guard, voice, pack (Dec 14 to 20)**
- [ ] By Dec 15: Clarity score card with the caption, the model guard check, the 58-prompt guard test set and CI on every pull request, rate limits
- [ ] No tester session until the guard test set passes on production
- [ ] Voice loop with captions, two voices and typed fallback
- [ ] Round history and the hearing pack PDF
- [ ] Consent screen, masking, Delete my case with the one-time extension, nightly purge
- [ ] **Gate 2:** 10 or more real tester rounds

**Phase 3: Small Claims and polish (Dec 22 to Jan 3)**
- [ ] Small Claims question bank and round, or a recorded decision to cut it
- [ ] Accessibility check: keyboard, labels, contrast, captions
- [ ] Fixes from wave 1 testers
- [ ] Real token counts replace the cost estimates

**Phase 4: testers, wave 2 (Jan 4 to 10)**
- [ ] 30 tester rounds in total
- [ ] Results and screenshots in the README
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

- **Where we find them:** law school advocacy clubs, student housing offices, tenant groups, and people we know who have a dispute.
- **The session:** 20 minutes, 3 rounds, on the sample case or their own case.
- **Safety first:** no session starts until the full guard test set passes on production.
- **What we measure:** Clarity in round 1 vs round 3; "Do you feel more prepared?" (1 to 5); "Did anything feel like legal advice?" (yes or no). Stored anonymously, with no user or case ID.
- **Waves:** wave 1 from Dec 16 to 21 (10 or more rounds); wave 2 from Jan 4 to 10 (30 rounds in total).
- **Who:** Kasra schedules; both of us run sessions.

## Risks

| Risk | Likely | Impact | What we do | Owner |
|---|---|---|---|---|
| Gen 3 works differently from our research | Happened | High | Gen 3 has no place for our own server code, so the API runs on Lambda (SB-46). Every other fact is checked with the Amplify skill and docs, and ARCHITECTURE is updated the same day | Mahyar |
| Production uses up the free plan's 100 backend hours and pauses until the 1st | Medium | High | No keep-alive; develop locally; the preview only for a final check; nightly usage emails at 50% and 80% | Mahyar |
| The backend pauses after 7 days without use during judging | Medium | High | A call every night; check whether web traffic counts as use; the nightly email flags a pause the same day, and we resume it at once | Mahyar |
| Build hours (5 a month, shared across the account) run out and deploys stop | Medium | High | Pro Se's own AWS account; a static front end; tests in GitHub Actions; preview deploys only when needed | Mahyar |
| Canada can't enter, or the team rules change | Closed | High | Read on Dec 7: Canada isn't excluded, and a team of up to 5 shares one entry and one prize | Mahyar |
| The AI scorer can't read a page that needs JavaScript | Medium | High | The landing page's text is in the HTML itself, and nothing blocks bots (SB-67) | Mahyar |
| Not enough testers | Medium | High | Outreach starts in week 1; the sample case works for testers with no case; a harder push in wave 2 | Kasra |
| The guard lets advice through | Medium | High | Rules on both sides from the first build; the model check and the 58-prompt test set in CI before any tester; a new test for every failure; we ask every tester | Mahyar |
| Mahyar carries front end, AI, hosting and every review | High | High | Code runs the hearing and a hand-checked seed shortens the gate path. If behind, cut in this order: two voices to one, the pack's preview to download only, round history to round 1 vs latest | Mahyar |
| A judge meets a sleeping backend | High | Low | The landing page wakes it as it loads; the first reply may take a few seconds | Mahyar |
| Costs spike | Low | Medium | Budget alerts at $25, $50 and $100, plus an anomaly alert; limits per user, per guest and in total; token logs | Mahyar |
| The holiday slowdown | High | Medium | No gate during the holidays; Small Claims and polish are the parts we can cut | Both |
| Voice support varies by browser | High | Low | Typed mode always works; captions on every line; test Chrome and Safari on phones | Mahyar |
| Backend routes land late | Medium | Medium | Contract first; the front end builds against scripted stubs; wiring to the real routes on Dec 13, a day before the gate | Kasra |
| Kasra not yet on the Builder Center team | Medium | Medium | Retry after launch; must be done well before Jan 14 | Mahyar |

## If a gate slips

| Gate | What we cut |
|---|---|
| Dec 14: typed round not live | Drop Small Claims; ship LTB T6 only |
| Dec 21: fewer than 10 real rounds | Testers use the sample case only; push outreach harder in wave 2 |
| Jan 10: features not done | Freeze anyway. Polish beats features |

We flag a slip the day it happens, with the cut that goes with it.

## How we stay on track

- **One backlog.** [BACKLOG.md](BACKLOG.md) lists every ticket with an ID, one owner, a size, a clear "done when" and its state. Each lane works on one ticket at a time.
- **Owners merge their own work.** Every change is a small pull request for one ticket that says how it was tested. Its owner runs the checks, checks it against the three rules and the API contract, squash-merges it into `main`, and starts the next ticket.
- **Gate check-ins** on Dec 14, Dec 21 and Jan 10. If a gate is missed, we pick the cut on the same day.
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
