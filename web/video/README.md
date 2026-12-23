# The demo video's clips

One command plays the sample case with spoken answers, at laptop and phone size, and saves the clips the demo video is cut from. Run it again whenever the app changes.

```sh
cd web
npm run record                                             # both sizes, on the live site
npm run record -- --size phone                             # one size
npm run record -- --site http://localhost:5173             # another copy of the app
npm run record -- --upload --site https://<dev address>    # six files go in and are read (shot B)
```

It needs `ffmpeg`, `poppler` and the browser from `npx playwright install chromium`. A full take is about 11 minutes for each size. The computer stays silent, and it opens a browser of its own, so your own is never touched.

## What's real

Everything you see and hear. It's the real app, with its real replies, voices and scores. Only the microphone is swapped: the browser's speech recognition listens to Sam's sound files, and what it hears is what the app gets. If a score isn't what the video needs, record both rounds again. Never change a number.

## Sam's voice

Put a recording of each line in the `voice` folder of the clips' folder. Its name is in the report's Sound column, like `1-started.wav` for round 1 and `2-started.wav` for round 2. WAV, M4A and MP3 all work. The lines themselves are in [script.ts](script.ts).

Until a line has a recording, a computer voice reads it (`say`, on a Mac). That's for tests only, and the report says so.

The browser sends what it hears to its own online speech service, as it does with any microphone. So nobody's real voice goes in before they've said yes to that.

## What you get

The clips go to `video/`, beside the repo and never in it. `--out` changes that. Each take has its own folder:

| File | What it is |
|---|---|
| `report.md` | Read this first: what to look at, how long each clip is, what Sam said and what the app heard |
| `E-exact-date.mp4` and the others | The clips, named by shot. 1920x1080 for a laptop, 1170x2532 for a phone, 60 frames a second |
| `E-exact-date.srt` | Captions for every line in the clip |
| `E-exact-date.app.wav`, `.sam.wav` | The app's voices and Sam's, each on its own, in time with the picture |
| `take.mp4`, `take.json` | The whole film, and when each line, tap and name comes in it |
| `hearing-pack.pdf` | The pack's PDF, as the app made it |
| `stopped.png` | Only when a take stopped halfway: where it was. Its clips and its report go up to there |

Names of other services and products can't be in the video, so a clip ends before one shows, and the report says where. The list is in `script.ts`.

## Limits

A take uses two of a guest's five rounds, out of the 200 that all guests share in a day. Its scores are marked as checks, so they don't count as real use.

`--upload` makes one test account, so it refuses to run on the live site. The account's address and password stay in the clips' folder, in `accounts/`. The case is deleted after each take, which can take six minutes. When you're done, ask for the account to be removed, and delete its file: the next take then makes a new one.
