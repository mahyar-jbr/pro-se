# The printed hearing pack

The PDF the person brings into the real hearing (SB-57): their timeline, their exhibits, the hearing-day checklist and where to find free help. US Letter, on one page when everything fits, with the binder's cover as the first page's header band. The phone view of the pack follows the same order.

## Layout

The page is 8.5 by 11 inches (816 by 1056 px at 96 px per inch). Sizes below are in px at that scale; multiply by 0.75 for points.

- **The band:** a dark strip across the top (`cover` #16171b, text `on-cover` #f4f3ef), padded 40 top, 64 sides, 26 bottom. On the left, "Pro Se hearing pack" (Atkinson Hyperlegible Next, 15/20, weight 800, -0.02em), then the case name in Source Serif 4 (34/40, weight 600). On the right, in `cover-soft` #a3a5ac at 13/18: "Prepared Dec 11, 2026." and a line from the disclaimer, then the hearing day as a calendar leaf.
- **Facts:** under the band, 64 px side margins, three columns with a 24 px gap, 14/20. Each fact is a label in `ink-soft` #4f5158 over a value at weight 640: hearing (date and format), application (LTB Form T6, repairs), tenant, address, file number, and practice so far.
- **Two columns** (1.15 to 1, 32 px gap):
  - Left: **Your timeline** (date, what happened, exhibit sticker), **Your exhibits** (sticker, what it is, its date) and, after a round, **Your rounds** (its date, and its Clarity number under the caption). Tables at 13/18; header cells at weight 640 in `ink-soft` over a 1 px `rule-strong` #85877f line; rows divided by 1 px `rule` #e5e5e1. Dates are bold with tabular figures.
  - Right: **Hearing-day checklist** (an empty 12 px box with a 1.5 px ink edge before each item, to tick with a pen), **Your notes** (in a box with a 1 px `rule-strong` edge and 6 px corners), and **Free legal help** with each address written out, since paper can't be tapped.
  - Section titles in Source Serif 4, 18/24, weight 600.
- **More than one page:** the timeline stays on the left, and the checklist and the notes on the right. Your exhibits, Your rounds and Free legal help go under either of them, wherever there's room, so that the pack takes as few pages as it can and its last page is never nearly empty. Your exhibits come before Your rounds, higher up or to the left, unless that would take another page: they're what people look for on the day. The end of a page never cuts an event, unless it's taller than a page. It cuts a list only when the list is longer than a page, or when that saves a page.
- **Footer:** the disclaimer on the left and the page number on the right, 12/16 in `ink-soft`, over a 1 px `rule` line.

Exhibit stickers print as white labels with a printed double rule: a 1.5 px ink edge, 1.5 px of white, then a 0.75 px ink edge, 3 px corners.

## Wording

These are fixed. Where the design's sample differs, this wording wins:

- **The checklist** is the approved one, word for word, with its title: `HEARING_DAY_TITLE` and `HEARING_DAY_CHECKLIST` in `api/checklist.ts`, for LTB T6 cases only.
- **The disclaimer** is `FOOTER_NOTE` in `web/src/copy.ts`: "Pro Se is a practice tool. It is not legal advice and not a lawyer."
- **The case's facts** follow its type, in the on-screen pack's words. T6: Hearing, Application, Tenant, Landlord, Address and File number. Small Claims: Trial, Court, Plaintiff, Defendant and Claim number. A fact that isn't saved is left out.
- **Free legal help** is `legalHelpFor` in `web/src/copy.ts`: the list for the case's type. On screen each address is a link that opens in a new tab.
- **Practice so far** names the number of rounds. The design's sample also shows the latest Clarity number; if it's printed, the caption "How clearly you spoke, not how strong your case is." goes with it, as on every score.

## Rules

- Print is always the Day palette. The band is the only large dark area and stays, because it makes the pack easy to find in a stack of paper.
- Dates are bold with tabular figures, never highlighted: the highlighter is only for dates said out loud.
- Facts come only from the approved (checked) timeline and the case details. Nothing on the page suggests what to argue.
