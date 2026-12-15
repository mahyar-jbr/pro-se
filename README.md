# Nolo

**Rehearse your LTB or Small Claims hearing out loud, built from your own evidence, before the day it counts.**

*Boxers practise before a fight. People going to a hearing alone deserve the same.*

**Live app:** coming soon · **Demo video:** coming Jan 14 · **Article:** coming Jan 14

> **Build status:** we start building on Dec 7, 2026, for AWS Amplify Your Ideas. Nothing is live yet. This page describes what we are building, and we update it as each part ships. Plans are in [ROADMAP.md](ROADMAP.md), and every ticket is in [BACKLOG.md](BACKLOG.md).

## Disclaimer

> Nolo is a practice tool. It is not legal advice and not a lawyer.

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

1. **Pick** a hearing: LTB Form T6 (a tenant's application about repairs), Small Claims (later), or the sample case.
2. **Add evidence:** up to 10 files per case: photos, screenshots of texts, emails and PDFs (screenshots from one text thread can share one PDF). Claude, Anthropic's AI, reads each file into dated events and a numbered exhibit. You check and fix the timeline.
3. **Rehearse** out loud, or by typing, with an AI adjudicator and an AI "other side", in the same order a real LTB hearing runs.
4. **Get a Clarity score:** four checks on how you spoke, never on the merits of your case.
5. **Take the hearing pack:** a PDF with your timeline, your exhibit list, your own notes, a hearing-day checklist and links to free legal help.

We build LTB T6 end to end first. Small Claims comes after that works.

## Try it in a minute

The sample case is fictional and needs no account.

- **The story:** tenant Sam Rivera rents Unit 4 at 88 Example Avenue, Toronto. There was no heat from Nov 3 to Dec 14, 2026, and the T6 hearing is on Jan 20, 2027. All of it is made up.
- **The evidence:** six exhibits are ready: a text to the property manager, the reply, a photo of the thermostat, a follow-up email, a city inspection notice and a hydro bill.
- **What to tap:** open the live app, tap **Try the sample case**, look over the timeline, then start a round. Speak, or type if you have no microphone. You can end the round after a few answers to see your Clarity score. Voice works in Chrome, Edge and Safari, and in Firefox on a computer; anywhere else, type your answers. The first reply can take a few seconds while the app wakes up.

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
| Landlord's side | The AI landlord's representative gives their side. You can ask them questions |
| Questions | The adjudicator can ask either side about dates and exhibits |
| Closing | Each side gives a short summary |

The adjudicator's questions come from a fixed bank built on public LTB guides (Tribunals Ontario, *Your Hearing Day: Part 2*). It never says who is right.

## Screenshots

| Rehearsal | Clarity score | Hearing pack |
|---|---|---|
| <img src="docs/screenshots/rehearsal.png" width="240" alt="A practice round on a phone: the adjudicator asks a question, the tenant answers with a date and an exhibit number, the landlord's representative replies, and the answer box sits at the bottom with Tap to talk and Send."> | <img src="docs/screenshots/clarity.png" width="240" alt="A Clarity score of 71 out of 100, with the caption: How clearly you spoke, not how strong your case is. Below it, the four checks and two notes quoting the tenant's own answers."> | <img src="docs/screenshots/pack.png" width="240" alt="The hearing pack preview: the case title, hearing date, file details and a dated timeline with exhibit numbers."> |

*From the fictional sample case, on the app's built-in mock backend. We retake them on the live app by Jan 10.*

## The line we hold

| Rule | How the app keeps it |
|---|---|
| **Practice, never advice** | The AI plays the hearing from a fixed bank of questions and never recommends evidence, suggests arguments or predicts outcomes, so "Will I win?" gets free legal help contacts instead of an answer. |
| **Clarity, not case strength** | The score checks only dates, exhibit numbers, answers and time, and every score card says *How clearly you spoke, not how strong your case is.* |
| **Private by default** | You agree to how we handle your files before any upload, your files are private to you, account and card numbers are hidden, and everything is deleted after 30 days or as soon as you tap **Delete my case**. |

A guard checks every message in both directions. A set of 68 test prompts runs on every change, and a single failure stops that change from going live.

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

| AWS piece | Its job in Nolo |
|---|---|
| AWS Amplify Gen 3, free Basic plan | Hosts the web app; runs the Postgres database, Better Auth sign-in and the Data API with row-level security. A separate dev app takes previews, so testing never uses production's free hours |
| AWS Lambda, deployed with AWS SAM | Runs our Hono API and the AI module, the way the Amplify guide documents server logic |
| AWS Systems Manager Parameter Store | Holds the AI model's API key as an encrypted SecureString that only the API can read |
| Amazon S3 | Private storage for evidence and hearing packs, one folder per user |
| Amazon Polly | The voices of the adjudicator and the landlord's representative: generative Matthew and Danielle, in us-east-1. The 57 lines that are the same for everyone are made once and served as files; the API speaks the rest, up to a daily cap |
| Amazon EventBridge | Every night: starts a Lambda that checks the app is healthy and within the free plan's limits, emails us if not, and deletes expired cases |
| AWS Budgets and Cost Anomaly Detection | Email alerts at $25, $50 and $100 a month after our AWS credit, and at $60, $120 and $160 of gross cost before it, so we hear long before the credit runs out; plus an alert for any unusual spend from $5 |
| AWS Agent Toolkit, Amplify skill | Installed and used to build the app: its tested steps set up the Gen 3 app, sign-in, migrations and deploys. Proof of the install and each step it guided: [docs/proof/](docs/proof/) |

**The AI model** is the one piece outside AWS. Claude Haiku 5.5, through the Anthropic API, reads evidence, plays the other side, words follow-ups, judges whether each question was answered, and checks every message. Every request asks for US-only inference, and our Anthropic workspace allows nothing else. We built for Amazon Nova 2 Lite on Amazon Bedrock, but AWS turned down our new account's request for access twice in December, so we moved to Claude on Dec 10. The AI module still has Nova behind one setting, ready if AWS opens access.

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
- **Your voice.** When your browser supports it, your speech is turned into text on your device. Otherwise your browser's speech service may process it. You can always type instead.
- **Spoken replies.** The adjudicator's and the landlord's representative's lines go to Amazon Polly, AWS's voice service, in the United States, to be read aloud. Those lines can include details from your case, such as names, dates and your address. We didn't opt out of AWS's use of them: AWS says it may keep them to run and improve its AI services. Only their lines go to Polly, never your own answers. We keep each spoken line in memory for ten minutes at most, so a replay costs nothing, and never store it.
- **Delete my case** removes your files and everything saved about the case right away.
- **No transcripts in logs.** We log timings, token counts, guard flags and how many characters each spoken line used, never what you say or write. Anthropic says it doesn't keep what we send after it answers, unless its safety checks flag something, and doesn't use it to train its AI. Every request asks for US-only inference.

## What it costs to run

| Item | Monthly (estimate) |
|---|---|
| Claude Haiku 5.5, 240 to 900 practice rounds and their files | $0.30 to $1.30 |
| Claude Haiku 5.5, the live guard set on every push to `main`, while we build (to Jan 14) | $3 to $9 |
| Amazon Polly, the two voices for those rounds and our testing (daily caps keep it under $15) | $1 to $15 |
| S3 storage and uploads | $1 to $4 |
| Lambda and EventBridge (the API and one nightly call fit the free tier) | $0 |
| Amplify Gen 3, Basic plan | $0 |
| **Total** | **$5 to $30 while we build, $2.50 to $21 after** |

That is about 0.13 cents of AI per 15-minute practice round with its score (0.09 cents for the 20 turns, 0.04 cents for scoring), plus about 0.2 cents to read a case's files, measured from our own token logs on Dec 10 at Claude Haiku 5.5's price with US-only inference ($0.11 per million input tokens and $0.55 per million output tokens). Every push to `main` first plays the 68 guard prompts against the live model, for about 0.7 cents, and only then can CI deploy. If guests hit our daily cap of 200 rounds every day, guest rounds would cost about 26 cents a day, and our Anthropic workspace has a $50 monthly spend limit. The voices cost $30 per million characters. The 57 shared lines were made once, for about 10 cents; after that, a sample round uses about 0.3 to 1 cent of voice and a round of your own case about 1 to 2 cents. A daily cap of 14,000 characters in production and 2,000 on dev keeps the voices under $15 a month, all paid from our AWS credit; past it, your device's own voice reads.

## Results

| Measure | Target | Result |
|---|---|---|
| Practice rounds by real testers | 30 by Jan 10 | *Coming Jan 10* |
| Average Clarity, round 1 vs round 3 | Goes up | *Coming Jan 10* |
| "Did anything feel like legal advice?" | Nobody says yes | *Coming Jan 10* |
| "Do you feel more prepared?" (1 to 5) | 4 or higher on average | *Coming Jan 10* |

## For judges

| Criterion | Where to see it |
|---|---|
| Technical innovation and originality | [Try it in a minute](#try-it-in-a-minute): a real tribunal's hearing, rehearsed out loud from your own files, scored on clarity instead of case strength |
| Craft and execution | [How it's built](#how-its-built), [Built on AWS](#built-on-aws), [ARCHITECTURE.md](ARCHITECTURE.md): the guard and its tests, privacy, staying within the free plan |
| Usefulness and impact | [The problem](#the-problem), [Results](#results) from real testers, [Free legal help](#free-legal-help) |
| Creativity and storytelling | The demo video, the article and this page |

## Run it yourself

**The web app** (works today, with a built-in mock backend):

```bash
# Needs: Node.js 22.12 or later
git clone https://github.com/mahyar-jbr/shadowbox.git nolo
cd nolo/web
npm install
npm run dev        # opens the app with the mock backend
npm test           # unit tests and the color contrast check
npm run build      # production build in web/dist
```

To use a real API instead of the mock, copy `web/.env.example` to `web/.env.local` and set `VITE_API_BASE_URL`. The mock backend follows the same scripts as our route stubs. More in [web/README.md](web/README.md).

**The local backend** (Postgres, sign-in and the Data API, the same as Amplify Gen 3 runs them):

```bash
# Needs: the AWS CLI (latest version 2, which includes aws amplifygen3), and Docker or Finch running.
# No AWS account is needed to run it locally.
cd nolo
aws amplifygen3 local run
# Prints the backend's address (http://localhost:3001) and its publishable key.
# It ends with "no_frontend": that's expected, because the web app runs on its own (above).
```

With Finch instead of Docker, run `AWS_AMPLIFY_CONTAINER_RUNTIME=finch aws amplifygen3 local run`. Schema changes are new files in `migrations/`; the rules are in [migrations/README.md](migrations/README.md). Our API (Hono on AWS Lambda) gets its own steps when its stack lands.

## Repo map

Some folders are still planned; this list grows as each part lands.

```
amplify.jsonc  Amplify Gen 3 app: how the web app builds, deep links, sign-in settings
migrations/    Postgres tables, grants and row-level security, as SQL files
web/           React app: screens, voice loop, upload, consent, sample case
api/           the API contract, the pack's hearing-day checklist, and the Hono API on Lambda (routes land here)
ai/            hearing logic, question bank, guard and its test set, Clarity scorer, evidence reader
sample/        hand-checked seed for the fictional sample case
infra/         the API stack (AWS SAM), and the AWS roles for CI and production deploys
db/            shared sensitive-number masking; deletion lands with the data routes
docs/          Agent Toolkit proof, design notes
.github/       CI: lint, tests and the guard set on every pull request; production deploys from main
```

## Free legal help

- Tenant Duty Counsel at LTB hearings (Legal Aid Ontario): [legalaid.on.ca](https://www.legalaid.on.ca)
- Community legal clinics (Legal Aid Ontario directory): [legalaid.on.ca](https://www.legalaid.on.ca)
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
