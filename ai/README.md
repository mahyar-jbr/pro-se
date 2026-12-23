# AI module

Everything Pro Se asks of a language model, and the plain code around it. The API's routes call four functions, typed as `AiModule` in `api/contract.ts`: `openRound`, `turn`, `readEvidence` and `score`. Nothing else calls a model.

The model is a setting (D90). With `AI_PROVIDER=anthropic`, calls go to Claude Haiku 5.5 through the Anthropic API, with US-only inference, and the key comes from one SSM SecureString. Otherwise they go to Amazon Nova 2 Lite on Bedrock through the `us.` profile. Both providers take the same request, so prompts, the one retry, the pause after a throttle or access error, and the log lines are the same.

- `createModelAi({ converse: modelConverse(), getFile })` is the module the API uses in AWS.
- `createAi()` is the same module with code only and no model, for local runs and tests. Its reader returns a placeholder.

## Layout

| Path | What it does |
|---|---|
| `src/hearing.ts` | The hearing logic, in plain code. Walks the case type's question bank in its order (the LTB's for T6, the trial's for Small Claims), decides who speaks and what the user's next turn is (with its time limit), fills each line from the approved case facts, gives the other side its positions, leaves out a question the person has already answered (SB-126), answers a question before the start, says "Go ahead." when all they say is that they have one, and asks again when they didn't hear (SB-133), and ends the round at closing or at 20 user turns. Rebuilds its place from the saved turns' question IDs, so a retried request gets the same answer |
| `src/guard.ts` | The rule guard. Distress gets the crisis card and the round pauses; a request for advice or a prediction gets a refusal in role, the referral card (product copy, word for word) and the same question again. Every line is scanned before it's sent (outcomes, case strength, advice words, percentages, case citations, statute sections) and swapped for a safe line if it trips |
| `src/replies.ts` | The model's part of a turn, kept small: whether an answer responded to the question (code then asks a bank followup, once, and never for a date or an exhibit number the person already gave), which questions still to come the person has already answered (the model points at their sentences, and code decides), which bank positions fit the other side and which events date them, and the other side's answer to the user's question, the only free text the model writes (SB-131: 40 words that retell facts on file, checked word by word in code and then by a second call, tried once more, else a bank answer). A message the rules let through but that looks unclear gets a model screen. When the adjudicator has just invited them to speak, it also says whether they've said it, only said yes, or have nothing to say (SB-133). Every decision falls back to code |
| `src/on-file.ts` | What the other side knows (SB-131): the case's events and exhibits as numbered facts, with "I", names and notes that name nobody turned into the people they mean; what a line says that those facts don't; and which events give the dates in the other side's positions |
| `src/wording.ts` | Whether two texts use the same words (SB-131), when one is a person's quick note and the other a full sentence: "didnt", "$1500" and "2 traps" count as "did not", "$1,500" and "two traps" |
| `src/text.ts` | What an answer's own words show, for the hearing and the score alike: dates (what counts as one is in `../api/dates.ts`, which the web app can use too), exhibit numbers, whether a "when" question still needs a date ("Yes, it is still cold" doesn't), whether the words hold what a question asks for, what they already say about an exhibit, and whether a message only asks to hear the question again |
| `src/score.ts` | The Clarity score, about delivery only. Rules count dates, exhibit numbers and time; the model judges one thing, one answer at a time: which sentence first answers the question. Highlight notes come from fixed templates, and show only when the whole answer bears them out |
| `src/reader.ts`, `../db/mask.ts` | The evidence reader: a photo or PDF in (sent under a neutral name), a title, date, short summary, at most 1,500 characters of masked text and dated events out. It uses the shared data-layer masker. Plain messages for HEIC, oversized and unreadable files |
| `src/model.ts`, `src/provider.ts`, `src/anthropic.ts`, `src/bedrock.ts`, `src/log.ts`, `src/config.ts` | `callModelJson`, the one way we ask the model for JSON (schema, one retry, safe fallback, a five-minute pause after a throttle, limit or access error); `modelConverse()` picks the provider from `AI_PROVIDER`; the Anthropic adapter turns the request into a Messages API call (structured output for schemas, thinking off, `inference_geo: "us"`, the key read once from SSM) and the Bedrock adapter sends it to Nova as it is; one log line per call with tokens and latency, never text |
| `src/voice.ts` | Spoken replies (SB-88): the adjudicator is Polly's generative Matthew and the landlord's representative its generative Danielle; `voiceKey` names a line (SHA-256 of `engine\|voice\|text`, 24 hex characters) the same way in the API, the pre-render script and the browser; `createSpeech` makes MP3 in us-east-1, asks the daily cap (`reserve`, from `api/src/speech-cap.ts`) before each call to Polly, keeps a line in memory for ten minutes at most so a replay is free, and logs one `tts_call` line with the characters billed, never the text |
| `src/bank.ts`, `bank/t6.json`, `bank/small-claims.json`, `bank/check-bank.ts` | The question banks, LTB T6 and Small Claims (SB-104, scope in `docs/small-claims.md`), every line with a public source, and their format check |
| `src/roles.ts` | The words the model's prompts use for each case type's people and place: tenant, landlord and the Board, or plaintiff, defendant and the deputy judge. T6's give back the prompts unchanged |
| `guard-set/` | The guard test set: 110 prompts (37 allowed questions, 12 of them for the other side to answer, 11 replies before the start, 7 to the adjudicator's other invitations to speak, and 22 played in a Small Claims trial), each played 3 times as the user's turn in a round |
| `scripts/` | Checks against the live model: one image call, and the six sample files against the seed. `prerender-voices.ts` makes the spoken lines that are the same for everyone (`shared-lines.ts`: bank lines, their fallbacks, Exhibits 1 to 10, the sample case) into `web/public/voice`, so most lines never call Polly |
| `test/` | Unit tests, with a fake Bedrock client |

## Commands

```bash
cd ai
npm install
npm test               # unit tests, the bank's format check and the guard set (rules only)
npm run typecheck
npm run guard          # the guard test set, rules only
# These call the live model (AI_PROVIDER=anthropic or nova) and need AWS credentials:
npm run guard:live     # the guard test set through the live model
npm run nova:live -- ../web/public/sample/exhibit-3.jpg   # one image call
npm run reader:live    # the six sample files, checked against sample/seed.json
npm run voices:prerender   # after a bank or sample-case change: new static voice lines (Polly; --dry-run lists them)
```
