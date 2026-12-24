# Pro Se web app

The screens of Pro Se: a React, TypeScript and Vite single-page app, phone first. For what Pro Se is, see the [main README](../README.md). For how the parts fit together, see [ARCHITECTURE.md](../ARCHITECTURE.md).

## Run it

Needs Node.js 22.12 or later.

```bash
cd web
npm install
npm run dev          # http://localhost:5173, with the built-in mock backend
```

npm ends the install with "3 high severity vulnerabilities". All three are [one notice](https://github.com/advisories/GHSA-q747-mqgr-4gh7) about signing in by phone number, in a library that Amplify's sign-in package uses. Pro Se isn't affected, because people sign in with an email and a password only.

With no API address set, `npm run dev` uses a mock backend that runs in the browser. It follows the same scripts as our route stubs, so every screen works without a server:

| Type this in a practice round | And you get |
|---|---|
| "should I ..." or "will I win" | The free legal help card |
| "test distress" | The crisis card, and the round pauses |
| "test danger" | The same card with "Call 9-1-1" first, as when someone is at the door |
| (your 2nd answer) | Two replies in a row: the other side, then the adjudicator |
| (your 5th answer) | The end of the round, then Between rounds with its Clarity score |
| "test 429", "test error", "test offline" | A rate limit, a server error, a dropped connection |

On the upload screen, a file name with "fail-read" fails its first read, one with "fail-upload" fails to upload, and one with "35-dates" gives that many dates, up to the 20 we list.

**Against the local API.** The API's scripted routes serve all 16 routes over HTTP, with the same scripts as the mock ([api/stubs/README.md](../api/stubs/README.md)). In one terminal:

```bash
npm ci --prefix ai     # the API uses the AI module, so it needs both
cd api
npm ci
SHADOWBOX_API_MODE=local-scripted SHADOWBOX_FIXTURE_USER_TOKEN=local-dev-token npm run dev   # http://127.0.0.1:8787
```

In another:

```bash
cd web
VITE_API_BASE_URL=http://127.0.0.1:8787 VITE_FIXTURE_USER_TOKEN=local-dev-token npm run dev
```

The local API answers the app on port 5173 only. Signing in stays on this device, and every signed-in call sends the fixture token, so the signed-in screens work too.

**On a phone.** Phones only allow the microphone on secure pages, so `npm run dev:phone` serves the app over HTTPS on your local network. Open the `https://` address it prints on a phone on the same Wi-Fi, and accept the warning about the local certificate.

## Settings

Copy `.env.example` to `.env.local` to point the app at a real backend.

| Setting | What it does |
|---|---|
| `VITE_API_BASE_URL` | The API's address, for example its Lambda Function URL. Empty in `npm run dev` means the mock |
| `AMPLIFY_BACKEND_URL`, `AMPLIFY_BACKEND_PUBLISHABLE_KEY` | Gen 3's backend address and publishable key, both public, for sign-in through Gen 3's own client. Amplify sets them for every build. For a local run against a backend, set them in the shell (`aws amplifygen3 backend info` prints them), not in `.env.local` |
| `VITE_MOCK_API` | `1` uses the mock even when an API address is set |
| `VITE_FIXTURE_USER_TOKEN` | Dev only. Signs in on this device and sends this token, for the local API's signed-in routes. Use the API's `SHADOWBOX_FIXTURE_USER_TOKEN` |
| `VITE_NATURAL_VOICES` | `1` reads replies in the natural voices (Amazon Polly, SB-88) and moves the cast's mouths with them. Set it per environment: `aws amplifygen3 var set VITE_NATURAL_VOICES 1 -e preview --app shadowbox-dev` for dev. Set in dev and production. Unset, replies use the device's own voices, which never leave the device |
| `VITE_NIGHT_THEME` | `1` allows Night (SB-73): the app follows the device's dark mode until the person picks Day or Night. Set in dev and production. Without it the app is always Day |
| `VITE_PACK_PDF` | `1` shows Download PDF on the hearing pack. Set it per environment once the pack's PDF route (SB-57) is live there. Without it the pack offers Print, which browsers can save as a PDF |

## Test, check and build

```bash
npm test             # unit and screen tests (Vitest), then the color contrast check
npm run test:watch   # tests again on every save
npm run typecheck    # TypeScript, strict
npm run lint         # ESLint, including the React hooks rules
npm run build        # production build in web/dist, with the landing page written into index.html
npm run thumbs       # remakes the sample case's thumbnails; needs pdftoppm and cwebp (brew install poppler webp)
npm run record       # films the demo video's clips; needs ffmpeg and poppler. See video/README.md
BASE_URL=https://pro-se.amplify.app npm run smoke   # the live smoke test, against a real site
```

CI runs lint, tests and the build on every pull request and every push to `main`.

**Live smoke test.** `smoke/sample-round.smoke.ts` (Playwright, separate from the unit tests) is one new guest walking the sample case on a real site: open `/sample`, Looks right, round 1 typed, an answer with a date and "Exhibit 1" to every question, end the round, the Clarity caption word for word, then the hearing pack. It never makes an account. A failure names its step and keeps a screenshot and a trace in `test-results/`. It needs `BASE_URL`; run `npx playwright install chromium` once, or add `PW_CHANNEL=chrome` to use your own Chrome. CI runs it against production after each production deploy of the site or the API, and reports a failure without failing the run for now; the "Live smoke test" workflow's Run workflow button runs it by hand.

**Sample thumbnails.** Each file in `public/sample/` has a small WebP in `public/sample/thumbs/`: an image scaled down, or a PDF's first page. They are made ahead of time by `npm run thumbs` and committed, so the build needs no PDF tools. A test fails if a sample file changes without them; run `npm run thumbs` and commit what it writes.

**Without JavaScript.** Search bots and AI judges may not run scripts, so the build writes the landing page into `dist/index.html` as plain HTML, and React replaces it when the app starts. The build fails if the headline, "The lines we hold" or the `/sample` link go missing. To see what they see, run `npm run build && npx vite preview`, then `curl -s http://localhost:4173/`.

What the tests cover:
- Every screen's behavior, against the mock: the timeline, the round brief and mic check, a typed and a spoken round, the browser's back during a round, the guard's referral and crisis cards, scoring, upload, sign-in, a forgotten password and deletion.
- **Accessibility:** `src/a11y.test.tsx` runs axe over every screen. `scripts/check-contrast.mjs` checks every color pair we use against WCAG 2.2 AA.
- **Dates:** calendar days never shift with the device's time zone.

## Where things are

```
src/
  main.tsx       starts the app: fonts, styles, real API or mock, and the data router
  prerender.tsx  the landing page as HTML, for the build step below
  App.tsx        routes, and which screens need sign-in
  copy.ts        wording that must stay word for word (footer, consent, crisis line, legal help links)
  api/           typed client for api/contract.ts, the mock backend, and the case loader hook
  auth/          sign-in through Better Auth, and its mock
  components/    the design system's components (Button, fields, notices, overlays, frame), the case's pieces (casebits, EvidencePanel, Timeline, CaseData), the round's pieces (BeforeRound for the brief and mic check, round, BackGuard for the browser's back), and the Clarity card, survey and layout
  screens/       one file per screen; info/ holds How it works, Free legal help and Privacy
  lib/           plain helpers with no React: dates, hearing words and marks, photo preparation, screen move direction
  voice/         speech to text and text to speech in the browser, and fakes for tests
  styles/        tokens.css (the design tokens), base.css, components.css (the shared components), marks.css (the date and exhibit marks), then one file per area, and large-text.css (large text on a phone)
scripts/
  check-contrast.mjs  checks every color pair against WCAG 2.2 AA
  prerender.mjs  after the build, puts the landing page into dist/index.html
```

Tests sit next to the code they test, as `*.test.ts(x)`. The design system (principles, tokens, type, motion, screens and wording) is in [docs/design/](../docs/design/README.md).

## House rules

- **The line holds in every screen.** Practice, never advice. Clarity, not case strength. Private by default. Wording that carries it lives in `copy.ts`, and changes need Mahyar's OK. The pack's hearing-day checklist lives in `../api/checklist.ts`, shared with the PDF route, under the same rule.
- **Plain language,** about a grade 8 reading level. No em dashes.
- **Use the tokens,** not raw colors or sizes. Add a pair to `check-contrast.mjs` for every new color combination.
- **Icons are Lucide** (`lucide-react`), always next to words. Fonts are self-hosted from npm; their licenses are in `public/licenses/`.
- **Every control can be used with a keyboard,** has a name, and shows the focus ring.
- **Dates are calendar days.** Use `lib/dates.ts`, never `new Date("YYYY-MM-DD")`. What counts as a date in someone's words lives in `../api/dates.ts`, and an exhibit in `../api/exhibits.ts`, both shared with the score.
