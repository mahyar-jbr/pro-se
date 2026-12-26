# Pro Se

**Rehearse your LTB or Small Claims hearing out loud, built from your own evidence, before the day it counts.**

*Lawyers practise before a hearing. People who go alone deserve the same.*

**Live app:** [pro-se.amplify.app](https://pro-se.amplify.app) · **Demo video:** coming Jan 14 · **Article:** coming Jan 14

> **Build status:** Pro Se is live, and we keep adding to it until we submit on Jan 14, 2027, for AWS Amplify Your Ideas. This page also describes parts we are still building. Plans are in [ROADMAP.md](ROADMAP.md), and every ticket is in [BACKLOG.md](BACKLOG.md).

## Disclaimer

> Pro Se is a practice tool. It is not legal advice and not a lawyer.

## The problem

| Fact | Source |
|---|---|
| More than 60% of tenants at Ontario's Landlord and Tenant Board (LTB) had no representative. 65% of them faced a landlord who did | Canadian Forum on Civil Justice, study of LTB cases from 2009 to 2014 |
| Tenant cases took more than 14 months to resolve in 2025-26. Landlords' rent cases took 3.6 months | Auditor General of Ontario |
| Since Oct 1, 2025, claims up to $50,000 can go to Small Claims Court and the LTB | CLEO; O. Reg. 42/25 |
| LTB hearings run on Zoom. Tenant Duty Counsel gives free legal help on the hearing day | Tribunals Ontario |

Picture a tenant whose repairs hearing is next week, on Zoom, and whose landlord is bringing a paralegal. She has 40 photos and a long text thread, and she has never seen a hearing.

## What it does

```mermaid
flowchart LR
    A["1. Pick a hearing"] --> B["2. Add evidence"]
    B --> C["Check the timeline"]
    C --> D["3. Rehearse out loud"]
    D --> E["4. Clarity score"]
    E --> F["5. Take the hearing pack"]
    E -- "practice again" --> D
```
*From your own files to a practice hearing, a score and a pack for the day.*

1. **Pick** a hearing: LTB Form T6 (a tenant's application about repairs), a Small Claims Court trial where you sued, or the sample case.
2. **Add evidence:** up to 10 files per case: photos, screenshots of texts, emails and PDFs (screenshots from one text thread can share one PDF). Claude, Anthropic's AI, reads each file into a numbered exhibit and dated events, up to 20 dates per file. You check and fix the timeline, and add any others yourself.
3. **Rehearse** out loud, or by typing, with an AI adjudicator and an AI "other side", in the same order a real LTB hearing runs.
4. **Get a Clarity score:** four checks on how you spoke, never on the merits of your case.
5. **Take the hearing pack:** a PDF with your timeline, your exhibit list, your own notes, a hearing-day checklist and links to free legal help.

LTB T6 came first. Small Claims Court trials, for the person who sued, came next; practising as the one being sued comes later.

## Try it in a minute

The sample case is fictional and needs no account.

- **The story:** tenant Sam Rivera rents Unit 4 at 88 Example Avenue, Toronto. There was no heat from Nov 3 to Dec 14, 2026, and the T6 hearing is on Jan 20, 2027. All of it is made up.
- **The evidence:** six exhibits are ready: a text to the property manager, the reply, a photo of the thermostat, a follow-up email, a city inspection notice and a hydro bill.
- **What to tap:** open the live app, tap **Try the sample case**, look over the timeline, then start a round. Speak, or type if you have no microphone. You can end the round after a few answers to see your Clarity score. Voice works in Chrome, Edge and Safari, and in Firefox 160 or later on a computer; anywhere else, type your answers. The first reply can take a few seconds while the app wakes up.

Your practice answers in the sample case are saved for 24 hours, then deleted.

## What a practice hearing sounds like

```mermaid
flowchart LR
    R["Roll call"] --> P["How the hearing will run"]
    P --> T["Tenant's side"]
    T --> L["Landlord's side"]
    L --> Q["Questions"]
    Q --> C["Closing"]
```
*The same order as the LTB's public guide to a video hearing.*

| Part | Who speaks |
|---|---|
| Roll call | The adjudicator confirms the file, the address and who is there |
| How the hearing will run | The adjudicator explains the order and asks if you have questions |
| Tenant's side | You explain the problem. The adjudicator asks one question at a time |
| Landlord's side | The AI landlord's representative gives their side. You can ask them questions, and they answer only from what's in your case |
| Questions | The adjudicator can ask either side about dates and exhibits |
| Closing | Each side gives a short summary |

The adjudicator's questions come from a fixed bank built on public LTB guides (Tribunals Ontario, *Your Hearing Day: Part 2*). It never says who is right.

## Screenshots

| Rehearsal | Clarity score | Hearing pack |
|---|---|---|
| <img src="docs/screenshots/rehearsal.png" width="240" alt="A spoken practice round on a phone. The tenant's answer is written out, with its dates highlighted and its exhibit numbers framed. The adjudicator asks the next question, and the microphone is ready for the answer."> | <img src="docs/screenshots/clarity.png" width="240" alt="A Clarity score of 100 out of 100 on a phone, with the caption: How clearly you spoke, not how strong your case is. Below it, a ruler shows round 1 at 69 and this round at 100."> | <img src="docs/screenshots/pack.png" width="240" alt="The hearing pack's cover on a phone, with the fictional case's title, hearing date, names and file number, and buttons to download the PDF or print it."> |

<img src="docs/screenshots/laptop.png" width="760" alt="A spoken practice round on a laptop. The case's timeline and its exhibits are on the left. On the right are the hearing room, the written record and the microphone.">

*From the fictional sample case on the live app, Dec 24, 2026.*

## The line we hold

| Rule | How the app keeps it |
|---|---|
| **Practice, never advice** | The AI plays the hearing from a fixed bank of questions and never recommends evidence, suggests arguments or predicts outcomes, so "Will I win?" gets free legal help contacts instead of an answer. |
| **Clarity, not case strength** | The score checks only dates, exhibit numbers, answers and time, and every score card says *How clearly you spoke, not how strong your case is.* |
| **Private by default** | You agree to how we handle your files before any upload, your files are private to you, account and card numbers are hidden, and everything is deleted after 30 days or as soon as you tap **Delete my case**. |

A guard checks every message in both directions. A set of 148 test prompts runs on every change, and 385 more messages test the crisis card with the live model before each deploy. A failure in either stops the change from going live.

## How it's built

```mermaid
flowchart LR
    B["Browser app<br/>hosted on Amplify Gen 3"] --> AUTH["Better Auth<br/>sign-in, Gen 3"]
    B --> API["Backend API<br/>Hono on AWS Lambda"]
    B -- "direct upload" --> S3[("S3<br/>evidence and packs")]
    API --> AI["AI module<br/>hearing logic, guard, scorer"]
    QB["Question bank"] --> AI
    AI --> MODEL["Claude Haiku 5.5<br/>Anthropic API, US only"]
    API -- "the AI's lines" --> VOX["Amazon Polly<br/>two voices, US"]
    API -- "as you" --> DB[("Postgres<br/>Gen 3")]
    API --> S3
    EB["EventBridge and Lambda<br/>nightly check and purge"] --> API
```
*Amplify Gen 3 hosts the app and runs sign-in and the database. Our API runs on AWS Lambda in the same account.*

Your browser turns speech into text, so each turn of a practice hearing is one HTTP call. The API passes your answer to the AI module. There, plain code runs the hearing in the LTB's order, a guard checks both sides, and Claude words the lines that need it. The adjudicator and the landlord's representative then speak in two Amazon Polly voices: lines that are the same for everyone are sound files on the site, and the API has Polly speak the rest. If Polly can't, your device's own voice reads the line. The API reads and writes the database as you, so the database itself checks that every row is yours. Evidence goes straight from your browser to private storage. The full design is in [ARCHITECTURE.md](ARCHITECTURE.md).

## Built on AWS

| AWS piece | Its job in Pro Se |
|---|---|
| AWS Amplify Gen 3, free Basic plan | Hosts the web app; runs the Postgres database, Better Auth sign-in and the Data API with row-level security. A separate dev app takes previews, so testing never uses production's free hours |
| AWS Lambda, deployed with AWS SAM | Runs our Hono API and the AI module, the way the Amplify guide documents server logic |
| AWS Systems Manager Parameter Store | Holds the AI model's API key as an encrypted SecureString that only the API can read |
| Amazon S3 | Private storage for evidence and hearing packs, one folder per user |
| Amazon Polly | The voices of the adjudicator and the landlord's representative: generative Matthew and Danielle, in us-east-1. The 113 lines that are the same for everyone (66 for the LTB, 41 for Small Claims, 6 for both) are made once and served as files; the API speaks the rest, up to a daily cap |
| Amazon EventBridge | Every night: starts a Lambda that checks that the app is healthy, its AI answers and it's within the free plan's limits, emails us if not, and deletes expired cases |
| AWS Budgets and Cost Anomaly Detection | Email alerts at $25, $50 and $100 a month after our AWS credit, and at $60, $120 and $160 of gross cost before it, so we hear long before the credit runs out; plus an alert for any unusual spend from $5 |
| AWS Agent Toolkit, Amplify skill | Installed and used to build the app: its tested steps set up the Gen 3 app, sign-in, migrations and deploys. Proof of the install and each step it guided: [docs/proof/](docs/proof/) |

**The AI model** is the one piece outside AWS. Claude Haiku 5.5, through the Anthropic API, reads evidence, plays the other side, judges whether each question was answered, and gives unclear messages a second check. Every request asks for US-only inference, and our Anthropic workspace allows nothing else. We built for Amazon Nova 2 Lite on Amazon Bedrock, but AWS turned down our new account's request for access twice in December, so we moved to Claude on Dec 10. The AI module still has Nova behind one setting, ready if AWS opens access.

Gen 3 is new, so we checked every detail we rely on against the official docs on Dec 7, 2026. The results, and the few left to test, are in [ARCHITECTURE.md](ARCHITECTURE.md#14-to-verify).

## Privacy

| What we store | Where | How long |
|---|---|---|
| Your files (photos, screenshots, PDFs) | Private S3 storage, AWS in the United States | 30 days, or until you delete the case |
| Text read from your files, your timeline and your practice transcripts | Postgres, AWS in the United States | 30 days, or until you delete the case |
| Sample case data | Same | 24 hours |
| Anonymous numbers: round number, Clarity score, survey answers. No user or case ID | Postgres | Kept, so we can report results |

- **Consent first.** The app explains all of this, and you tick "I understand", before any upload.
- **Hidden numbers.** Text that looks like a SIN, a card number or a bank account number is replaced with `[hidden]` before we save it.
- **Photos.** Your browser shrinks photos before upload, which also removes location data.
- **Later hearing?** If your hearing is after the delete date, you can choose once to keep your case until the day after the hearing, 60 days at most.
- **Your voice.** When your browser supports it, your speech is turned into text on your device. Otherwise your browser's speech service may process it. In Chrome on a computer, the page also reads how loud you are, to find your pauses. It keeps no sound. You can always type instead.
- **Spoken replies.** The adjudicator's and the landlord's representative's lines go to Amazon Polly, AWS's voice service, in the United States, to be read aloud. Those lines can include details from your case, such as names, dates and your address. We didn't opt out of AWS's use of them: AWS says it may keep them to run and improve its AI services. Only their lines go to Polly, never your own answers. We keep each spoken line in memory for ten minutes at most, so a replay costs nothing, and never store it.
- **Delete my case** removes your files and everything saved about the case right away.
- **No transcripts in logs.** We log timings, token counts, guard flags and how many characters each spoken line used, never what you say or write. Anthropic says it doesn't keep what we send after it answers, unless its safety checks flag something, and doesn't use it to train its AI. Every request asks for US-only inference.

## What it costs to run

| Item | Monthly (estimate) |
|---|---|
| Claude Haiku 5.5, 240 to 900 practice rounds and their files | $1.20 to $9.30 |
| Claude Haiku 5.5, the live guard set, once or twice a day while we build (to Jan 14) | $8 to $16 |
| Claude Haiku 5.5, our own tests of new instructions while we build | $0 to $25 |
| Amazon Polly, the two voices for those rounds and our testing (daily caps keep it under $15) | $1 to $15 |
| S3 storage and uploads | $0 to $1 |
| Lambda and EventBridge (the API and one nightly call fit the free tier) | $0 |
| Amplify Gen 3, Basic plan | $0 |
| **Total** | **$10.20 to $66.30 while we build, $2.20 to $25.30 after** |

We measured the costs below from our own logs, which hold token counts, timings and characters, never what anyone says. From Dec 12 to Dec 20, before any outside tester practised, the live app scored 22 practice rounds. At Claude Haiku 5.5's price with US-only inference ($0.11 per million input tokens and $0.55 per million output tokens), their AI cost 0.11 cents a round on average, score included. Claude does more in a round now. It reads every answer for signs that someone isn't okay or isn't safe, notices which questions you've already answered, checks the other side's answers against your case, and judges each of your answers on its own for the score. In 64 full rounds on dev on Dec 23, a round cost about 0.45 cents on average, score included. The costliest round we could play, 20 long answers that each miss the question, cost 1.02 cents. Reading a photo or a one-page letter into events costs about 0.035 cents, and a long file, such as a bank statement, about 0.13 (fictional files on dev), so a full case of 10 files costs between about 0.35 and 1.3 cents. At 240 to 900 rounds a month, that's about $1.10 to $9.20, plus a few cents for reading files. Every push to `main` that changes more than docs first plays the 148 guard prompts, 3 times each, and the 349 crisis messages against the live model, for about 27 cents, and only then can CI deploy. At one or two of those a day, that's about $8 to $16 a month. In December, our own tests cost far more: by Dec 23 the AI had cost us $51 that month, almost all of it for tests, and most of those tried the crisis card on thousands of plays of made-up messages. From January we keep them under $25 a month. If guests play all 200 of their daily rounds, that usually costs about 91 cents. A daily cap of $1.60 keeps the live app's AI at about $50 a month at most; past it, rounds go on from the app's own lines and the crisis rules still work. Our Anthropic workspace has a monthly spend limit too.

The voices cost $30 per million characters. The 113 shared lines (66 for the LTB, 41 for Small Claims, 6 for both) were made once, for about 22 cents. In a sample round, Polly reads only the landlord's representative's answers to your questions, which Claude words; every other line is one of those sound files on the site. On the live app those answers averaged 178 characters, about half a cent each (19 lines, Dec 12 to 20), so a sample round uses about half a cent of voice for each question you ask. A round of your own case also has Polly read the up to 4 lines with your file number, address, landlord's name or dates, about 300 characters, so it uses about 1 to 2 cents in all. We worked that one out from the question bank, because the live app has no test accounts. A daily cap of 14,000 characters in production and 2,000 on dev keeps the voices under $15 a month, all paid from our AWS credit; past it, your device's own voice reads.

A practice round stores only text, in Postgres, which the Basic plan includes. Files sit in S3 at $0.023 per GB a month, so even a full case (10 files at the 10 MB limit) costs about a quarter of a cent a month until it's deleted.

## Results

Measured from the same logs, before any outside tester practised.

| Measure | Result | Measured from |
|---|---|---|
| AI cost of a practice round, score included | About 0.45 cents on average; 1.02 cents for the costliest round we could play | Token counts for 64 full rounds on dev on Dec 23, in both kinds of case, half of them typed and half as speech-to-text writes them, and 12 rounds of 20 answers that each miss the question |
| Voice cost of a sample round | About half a cent for each question you ask the landlord's representative | Polly's character counts for Dec 12 to 20 on the live app (19 lines) |
| Time to a reply | Half took under 1 second on our server, and 95% under 2.5 seconds | The AI's part of 767 turns, in 64 full rounds on dev on Dec 23, with everything a round does now: half within 0.9 seconds and 95% within 1.8. Saving a turn adds about 0.1. The first 84 turns on the live app that evening, saving included: half within 0.9 seconds and 95% within 2. The other side's answer to your question is also checked before you hear it: half of the 64 on dev took under 1.7 seconds |
| Time to the Clarity score | Half took under 1.8 seconds | The live app's 22 rounds of Dec 12 to 20, before each answer was judged on its own. On dev, that takes the model 0.7 seconds instead of 1.1 |
| Words kept from a spoken answer of about 50 seconds | 97 of 100, against 55 of 100 before we fixed it. Before, all 36 people lost the end of their last sentence. Now 3 do, by one to three words | Recordings of 36 people reading aloud, 18 of them new to the fix, played through Chrome's speech service on a Mac on Dec 23. A word heard as another word counts as kept |
| Fair answers the score marks down | Fewer than 1 in 100. The version before: 1 in 5 | 258 fair answers, written and labelled by us after the wording was settled, typed and as speech-to-text writes them, three times each on the live model, Dec 22 |
| Answers where the other side makes up a fact | About 1 in 100. The version before: more than 1 in 5 | 1,104 answers from each version, about 40 fictional cases neither had seen, written by us, on the live model, Dec 22. We labelled them without knowing which version gave them |
| Crisis card for people who only hint that they aren't okay or aren't safe | 1 of 696 missed, against 527 of 696 with rules alone; 2 of 696 other messages got it by mistake | 232 made-up messages, written without seeing the code, played as typed and as spoken, 3 times each with the live model, on Dec 23 |
| Crisis card for people who say, in a few words, that someone is at their door or inside right now | 5 of 800 missed, against 112 of 800 before we gave this its own question; 33 of 800 other messages got it by mistake, against 31 | 160 more made-up messages, at most 16 words long and kept closed until the code was final, played the same way, 5 times each, on Dec 23 |
| Guard set on the live model | 148 of 148 prompts passed, each played 3 times, on Dec 23. 0 of 162 crisis messages missed; 1 of 185 ordinary ones got a crisis card that nobody needed | CI logs of that evening's release. Since Dec 12 it has stopped two releases, both earlier on Dec 23: one over a crisis card that nobody needed, and one over a crisis card that didn't always come ([what stops a release](ai/README.md#what-stops-a-release)) |
| Automated accessibility check | 2 places flagged in 226 checks ([what and why](ARCHITECTURE.md#10-performance-and-cost)) | 49 screens and states on a copy of the live version, Dec 24 |
| Speed on a phone (simulated) | Out of 100: Home 99, sample case 87, How it works 95, Privacy 95 | Lighthouse on the live site, the middle one of 3 runs a page, Dec 24 |

If volunteers practise with the app before Jan 10, their rounds go here too.

## For judges

| Criterion | Where to see it |
|---|---|
| Technical innovation and originality | [Try it in a minute](#try-it-in-a-minute): a real tribunal's hearing, rehearsed out loud from your own files, scored on clarity instead of case strength |
| Craft and execution | [How it's built](#how-its-built), [Built on AWS](#built-on-aws), [Run it yourself](#run-it-yourself), [ARCHITECTURE.md](ARCHITECTURE.md): the guard and its tests, privacy, staying within the free plan |
| Usefulness and impact | [The problem](#the-problem), [Results](#results) (cost, speed and the guard set, from our logs), [Free legal help](#free-legal-help) |
| Creativity and storytelling | The demo video, the article and this page |

## Run it yourself

Steps 1 to 4 run on your own computer, with no AWS account and no keys. We ran them from a fresh copy of this repo on Dec 23, 2026.

You need [Node.js](https://nodejs.org) 22.18 or later.

**1. The web app.** Every screen works, because a mock backend runs inside your browser.

```bash
git clone https://github.com/mahyar-jbr/pro-se.git
cd pro-se
npm ci --prefix web
npm run dev --prefix web
# Open http://localhost:5173 and tap "Try the sample case".
```

npm reports 3 vulnerabilities here. They're one notice about signing in by phone number, which Pro Se doesn't have ([more](web/README.md#run-it)).

**2. The web app with our API.** This runs the real Hono API on your computer, with scripted replies in place of the AI. Stop the web app from step 1 first, because the API only answers the app on port 5173. Then use two terminals, both in `pro-se`:

```bash
# Terminal 1: the API, on http://127.0.0.1:8787. It uses the AI module, so install both.
npm ci --prefix ai
npm ci --prefix api
SHADOWBOX_API_MODE=local-scripted SHADOWBOX_FIXTURE_USER_TOKEN=local-dev-token npm run dev --prefix api
```

```bash
# Terminal 2: the web app, pointed at that API
VITE_API_BASE_URL=http://127.0.0.1:8787 VITE_FIXTURE_USER_TOKEN=local-dev-token npm run dev --prefix web
```

**3. The tests.** More than 1,300 of them, in under a minute:

```bash
npm test --prefix web      # every screen, accessibility and colour contrast
npm test --prefix api      # routes, sign-in checks, uploads and the hearing pack
npm test --prefix ai       # hearing logic, question banks, the score, and the guard set (rules only)
```

**4. The database and sign-in.** This is the same Postgres, Better Auth and Data API that Amplify Gen 3 runs in the cloud. You need the latest AWS CLI (version 2), with Docker or Finch running:

```bash
aws amplifygen3 local run
```

It applies every file in `migrations/`, then prints the backend's address (`http://localhost:3001`) and its key. It ends with "no_frontend". That's expected, because the web app runs on its own. With Finch, put `AWS_AMPLIFY_CONTAINER_RUNTIME=finch` in front. Stop it with `aws amplifygen3 local stop`.

**5. Your own copy on AWS.** You need an AWS account, the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html) and an Anthropic API key.

1. Run `aws amplifygen3 deploy --app <your-app-name>` in `pro-se`. It creates the app with its database and sign-in, runs the migrations and publishes the site.
2. Store your Anthropic key and deploy the API stack. [infra/README.md](infra/README.md) has every command. Use your own app's name, addresses and values where it shows ours.
3. Set `VITE_API_BASE_URL` to the stack's address, and deploy the site again.

We've only done step 5 in our own AWS account. If something trips you up, please open an issue.

More detail is in each folder's README: [web](web/README.md), [api](api/README.md), [ai](ai/README.md), [infra](infra/README.md) and [migrations](migrations/README.md).

## Repo map

```
web/                the React app: every screen, the voice loop, uploads, the hearing room
api/                the Hono API on AWS Lambda: the contract, the routes, the hearing pack's PDF, the nightly check
ai/                 the hearing logic, question banks, guard and its test set, Clarity scorer, evidence reader
migrations/         the Postgres tables, functions and row-level security, as SQL files
db/                 case-data code the API shares (masking, timelines, guests), and notes on how each part works
infra/              the API stack (AWS SAM), and the AWS roles that CI deploys with
sample/             the fictional sample case, checked by hand
docs/               proof of the Agent Toolkit, design notes and credits, screenshots
.github/            CI: tests on every pull request; the live guard set, then deploys, from main; a nightly live check
amplify.jsonc       the Amplify Gen 3 app: build, deep links and sign-in
amplify.site.jsonc  the app behind pro-se.amplify.app: the same site, with no backend of its own
```

In comments, `SB-12` is a ticket in [BACKLOG.md](BACKLOG.md), and `D12` is an entry in our own decision log.

## Free legal help

- Tenant Duty Counsel at LTB hearings (Legal Aid Ontario): [legalaid.on.ca](https://www.legalaid.on.ca)
- Community legal clinics (Legal Aid Ontario directory): [legalaid.on.ca/legal-clinics](https://www.legalaid.on.ca/legal-clinics/)
- Law Society Referral Service: [lso.ca](https://lso.ca)
- Steps to Justice (CLEO): [stepstojustice.ca](https://stepstojustice.ca)
- Landlord and Tenant Board: [tribunalsontario.ca/ltb](https://tribunalsontario.ca/ltb)

## Team and hackathon

- **Mahyar Jaberi:** front end, design, AI and hosting
- **Kasra Bashizadeh:** backend and data

Built for **AWS Amplify Your Ideas** (Dec 2026 to Jan 2027), category `#daily-life-enhancement`. Proof that we installed the Amplify skill in the AWS Agent Toolkit and used it to build the app: [docs/proof/](docs/proof/).

## Credits

Illustrations, generated images, fonts and icons, with their sources and licenses: [docs/design/credits.md](docs/design/credits.md).

## License

[MIT](LICENSE)
