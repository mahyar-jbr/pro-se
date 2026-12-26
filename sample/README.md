# The sample case

Everything here is fictional: tenant Sam Rivera, Unit 4 at 88 Example Avenue, Toronto, with no heat from Nov 3 to Dec 14, 2026, and a T6 hearing on Mar 10, 2027.

- `seed.json` is the hand-checked sample case in the contract's `SampleSeed` shape (`api/contract.ts`). Guest mode copies its rows for each guest, with every event not yet approved, so each run includes the "Looks right" step. The evidence reader is tested against the same six files, but its output never replaces this seed.
- `check-seed.ts` checks the seed: exhibit numbering, file paths, dates in order, summaries under 40 words, events under 25 words, stored text under the limit, no unmasked long numbers. Run it from the repo root with `node sample/check-seed.ts`.

## The six files

The web app serves them as static files, so they live in `web/public/sample/` and appear at these paths. Each file's visible text must match its `maskedText` in `seed.json`, except that the hydro bill shows a fake account number where the seed has `[hidden]`.

| Exhibit | Path | What it is |
|---|---|---|
| 1 | `/sample/exhibit-1.png` | Screenshot of a text to the property manager, Nov 3 |
| 2 | `/sample/exhibit-2.png` | Screenshot of the reply, Nov 10 |
| 3 | `/sample/exhibit-3.jpg` | Photo of a thermostat at 15°C, Nov 12 |
| 4 | `/sample/exhibit-4.pdf` | Follow-up email, Nov 17 |
| 5 | `/sample/exhibit-5.pdf` | City property standards inspection notice, Nov 24 |
| 6 | `/sample/exhibit-6.pdf` | Hydro bill for November, Dec 2, with a fake account number |

No real logos, agencies or company names, and each file says "sample" somewhere on it.
