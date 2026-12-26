# Pro Se design system

Pro Se lets someone rehearse their Landlord and Tenant Board (and later Small Claims) hearing out loud, built from their own evidence, before the day it counts. Most people who use it will face that hearing alone, on a phone, often late at night, with a lot riding on it. Every screen should feel like a well-made hearing binder: a dark cloth cover with the case's name on it, white pages inside, documents with exhibit stickers, a highlighter, a ballpoint pen, and a record of what was said.

## Principles

1. **Calm before the hearing.** Quiet colors, one column, generous space. Nothing flashes, nothing counts down in red, nothing judges.
2. **Only your words get color.** The adjudicator and the other side are drawn in graphite: they are the shadows you box against. Your turns, your mic while it listens, your focus ring and anything you added are `you` blue. Never spend `you` on something the person didn't say, make or choose.
3. **Marked as you speak.** Clarity counts two things, so they are the only two marks: a `highlight` stroke behind a date the person said and an exhibit sticker on an exhibit number. Never use either mark for emphasis or decoration.
4. **No side looks right or wrong.** No red or green for a speaker, a phase or a score. Speakers differ by name, nameplate shape (solid, outlined, blue) and the band their turn lies on, never by color alone.
5. **Practice, never advice.** No word or visual suggests odds, strength, readiness or an outcome. Every score shows its caption: *How clearly you spoke, not how strong your case is.*
6. **Private, and says so.** State privacy facts plainly where they apply (before an upload, on a guest round, next to Delete my case), never only in fine print.

## Signature visuals

These are what make a screen look like Pro Se and nothing else. Each one comes from the hearing binder or the hearing room, and each one carries meaning, so none of them is decoration.

- **The cover** (`Masthead`). Key screens open on a dark cover of woven binder cloth, with a stitched edge (a 1.5px dashed line at 20% white, 10px in): the case, a round, the results. Binder tabs hang over the stitching. The landing page's cover is the exception: the hearing room in morning light beside the words, which sit on solid night, with no stitching. On a phone the room starts a little lower, so its clock hangs clear of the name in the bar. Its title is set in Source Serif, like the label on a binder. The first card on the page can lift onto the cover's lower edge, like a page pulled half out.
- **Binder tabs** (`Tabs`). Evidence, Timeline and Rehearse hang from the bottom of the cover as dividers; the chosen tab is the white page itself.
- **The calendar leaf** (`Stub`). The hearing day as a tear-off calendar leaf, on the case's cover, in every case row and on the printed pack. It's the date that everything else counts down to.
- **The hearing room** (`HearingRoom`). The room seen from your seat, drawn in ink: the adjudicator at a raised desk, the landlord's rep at a side table, and you in blue from behind at your own table. Same-size drawings stacked in one 2:1 box (`public/art/room/`), with the names as tent-card placards in HTML over them: solid ink, outlined, solid blue. Whoever is speaking keeps full colour and their speaking face under a pool of light, with voice bars over their placard while a voice plays; the others dim. It is one image named by who is speaking, and a polite live region says each change. 358 by 179 on a phone's cover, up to 560 by 280 on a laptop's right page.
- **The parts of the hearing** (`PhaseTrack`). On a cover, chips for the current part and what comes next; on a laptop, a list beside the room, done parts ticked and the current one filled.
- **The record** (`Transcript`, `Turn`). One sheet with a mono timecode margin set off by a hairline, like a court reporter's page. Your turns lie on a blue band and your words are written in ballpoint blue; the adjudicator's are in ink; the other side's lie on shade.
- **The highlighter and the sticker** (`DateMark`, `ExhibitTab`). A chisel-tip yellow stroke behind every date the person says, with a little more ink where it starts and stops, and a white exhibit label with a printed double rule on every exhibit number. They draw themselves the moment the words are heard, and they're the two things Clarity counts: what's marked is what the score counts, in numbers or in words ("november third", "exhibit number two"), because both read `api/dates.ts` and `api/exhibits.ts`. In "Exhibits 3 and 4" each number has its own sticker, and a number that isn't one of the case's exhibits stays plain. A date said in words can be longer than a phone's line; it runs on to the next, one stroke a line.
- **Nameplates** (`Nameplate`). The adjudicator's is a solid ink plate, the other side's an outlined graphite plate, yours a solid blue plate.
- **Documents** (`ExhibitItem`). Each exhibit is a card: the file on its 4:3 sheet, drawn as the thing it is (a screenshot in a phone's frame, a photo as a print with a white border turned a little, a PDF as its first page with a folded corner and a sheet behind), wearing its sticker over the top right corner, always "Exhibit 3" in full. Under it: the title, the kind and date ("Screenshot, Nov 3, 2026"), and the status chip, with View beside it once the file is read. The whole card opens the file, so a tap on its picture does too. In a row of the timeline, View and the sticker are one link, at the end of the date's line. The sample case's files show their own picture. So does a photo or screenshot that someone adds, from the moment it's picked, as a print, with a tall one cropped to its middle; when they come back, it loads once the page is there and its card is in view. A PDF of theirs, and a picture that can't load, shows the drawing of its kind. Decorative either way, beside the title that names them. Cards sit two to a row, three on a tablet's evidence tab and on a laptop's left page, and Add a file waits at the end as an empty sleeve. `Doc` is the small drawing alone, as on the landing page's steps.
- **The calendar ribbon** (`CalendarRibbon`). Above the timeline's list (and over the events on a laptop's evidence spread): every day from the first checked event's month to the last checked event as a thin tear-off page. Event days are inked, with their exhibit's sticker on a pin. Event days in a row share one number, "12–14", under the middle of the run, and one sticker for each exhibit, on the first of its days; numbers that would touch slide 4px apart. Stickers are placed by room and never overlap: each sits as low as it can, may slide sideways while it still covers its own day (its stem at least 8px inside it, less for days in a row on a phone), keeps 4px from its neighbours, and no stem rises within 3px of a lower sticker. Three rows, 26px apart (more with larger text), hold most months, and more are added when days in a row need them; where that would stand more than two rows taller than the stickers have to, stems pass behind the lower stickers instead. Stems drop straight to the middle of their own day, and each month's row is only as tall as its highest sticker; a highlighter edge runs along the span from the first event to the last; then a dotted break and the hearing day's leaf. From 600px wide the months share one row, days sized to fit, as long as a day keeps 5px; a case over more months than that stacks them, as everything under 600px does, one whole month a row, so nothing scrolls sideways and no row stops short. Stacked rows start 16px in, so a sticker on a month's first days has room beside its neighbour, and besides each event's day a day a week (the 1st, 8th, 15th, 22nd and 29th) and the row's last carry their number unless one of those is within two days. A hearing in the last event's month or the next one ends the rows on the hearing day, outlined, with its leaf beside it; a later one sits after the dotted break, so a phone never scrolls past empty months. It shows only the days the person checked and works nothing out from them. Decorative: the list beside it says the same in words.
- **The ruler and the scorecard** (`ClarityCard`, `RoundHistory`). The Clarity card is a sheet from the binder, three punched holes down its left, with the number as its one big thing (104px on a phone, 168px on a laptop) and the caption word for word under it. The score lands on a real ruler from 0 to 100: ticks hang from its top edge, every second point and a long one every tenth, an ink bar runs along its bottom up to this round's score, a solid pointer stands over this round and a hollow one, labelled, where the last round landed. Rounds add up on a scorecard, round by round and check by check, like a judge's card, with the points in mono.
- **The answer dock** (`AnswerDock`). A frosted bar like a phone-call screen: tools labelled under their icons, and one big round mic set in a well, with a ring that grows with your voice.
- **Clarity meters.** Four checks, each a row of five cells that fill one after another when a round ends; an empty cell is a groove in the paper. They sit beside the card, not on it: the right page on a laptop, under the card on a phone, followed by the notes for next time, each quoting the person's words on a blue tint. No dial, no grade, no color for good or bad.
- **The mic check** (`MicCheck`). Your table and the mic, and your own first words appearing in blue on a taped slip of paper as you say them.
- **The printed pack.** US Letter, on one page when everything fits, with the cover as its header band: the timeline and the exhibits with their stickers, a checklist to tick with a pen, the person's notes and where to find free help (the HearingPack screen).

## Content fundamentals

Write to "you", in sentence case, in short sentences with plain verbs. Use the hearing's own words (adjudicator, exhibit, T6) and explain each the first time ("Adjudicator, the Board member who decides"). Name a button for what it does and keep that name through the flow: **Delete my case** leads to "Case deleted". Errors say what happened and what to do next. No emoji, no exclamation marks, no "win", "chances", "strong case", "should" or "recommend". The full glossary and patterns are in the Voice and words section.

Real copy, as it ships:

- Buttons: "Try the sample case", "Start my own", "Looks right", "Delete my case", "Type instead", "Get the hearing pack"
- Score caption: "How clearly you spoke, not how strong your case is."
- Guest note: "Your practice answers are saved for 24 hours, then deleted."
- Footer: "Pro Se is a practice tool. It is not legal advice and not a lawyer."

## Color

Two themes: **Day** (`light`, the default) and **Night** (`dark`, for rehearsing late). Set `data-theme` on `<html>`; follow `prefers-color-scheme` until the person picks one. Night is composed for its own ground, not an inverted Day: marks keep their real-world colors (a yellow highlighter, a light sticker on a dark page), and things that sit higher are lighter.

By day the palette is committed black and white: white pages, an ink cover, ink type, and only two colors that mean something, the ballpoint blue that is yours and the highlighter that marks your dates.

| Role | Tokens | Rule |
| --- | --- | --- |
| Grounds | `desk`, `paper`, `shade` | `desk` is the page: white by day. `paper` is any sheet resting on it (cards, inputs, notices, sheets); by day it is white too, told apart by `shadow-paper`, never by a tint. `shade` is for recessed places: meter tracks, thumbnails, the other side's turns, disabled controls, pressed rows. |
| The cover | `cover`, `on-cover`, `cover-soft`, `cover-rule`, `cover-raise`, `you-on-cover` | The dark binder cover at the top of key screens, the only large dark field by day. `on-cover` for its titles, `cover-soft` for its secondary text, `cover-raise` for idle placards and unchosen tabs, `you-on-cover` for you and for focus on the cover. |
| Text | `ink`, `ink-soft` | `ink` for everything people read. `ink-soft` for hints, meta lines, role notes and timecodes. Both pass 7:1 on every ground in both themes. |
| Lines | `rule`, `rule-strong` | `rule` divides. `rule-strong` edges inputs, ruler ticks and the phase track; a control is never edged by `rule` alone. |
| You | `you`, `you-strong`, `you-tint`, `on-you` | Ballpoint blue. Your words in the record, your nameplate, the band behind your turns (`you-tint`), the listening mic, "Added by you", focus, text selection. |
| Marks | `highlight`, `highlight-edge`, `on-highlight`, `sticker`, `sticker-edge`, `on-sticker` | Dates the person said, and exhibit numbers. Nothing else. |
| Actions | `action`, `action-hover`, `on-action` | Ink buttons. One primary button per view. |
| Speakers | `speaker-adjudicator`, `on-speaker-adjudicator`, `speaker-other`, `speaker-you` | Solid ink plate, outlined graphite plate, solid blue plate. |
| Help | `help`, `help-tint` | The free legal help card and nothing else. |
| Errors | `alert`, `alert-tint` | Form and network errors only. Never a speaker, a phase or a score. The crisis card is ink, not red: it is not an error. |
| The clock | `late`, `late-tint` | The round's clock once the time is up, and nothing else. |
| Focus, overlays | `focus`, `scrim` | `focus` is `you`. `scrim` sits behind sheets. |
| The lit world | `wall`, `wall-1` to `wall-3`, `scene`, `night-solid`, `on-scene-soft`, `on-wall-soft`, the shelf's `plank` tokens, sleeves, tape, rings and the pack's pages | The drawn world's own colors, listed under `lit` in `tokens.json`. Named so Night can change them. Only `on-scene-soft` and `on-wall-soft` are for words. At night, drawings on a white ground dim a little (`plain-room-filter`). |
| Real paper | `sticker-bg`, `leaf-bg`, `doc`, `doc-shot`, `slip-hint` | What's in the person's hand stays paper at night, a shade dimmer: stickers, the calendar leaf, the holder's label, the slips and their documents. Their words keep Day's ink. Listed under `paper` in `tokens.json`. |

Every text pair passes WCAG 2.2 AA in both themes. A few to remember: `ink` on `desk` 17.9:1 by day and 17.1:1 at night; `you` on `paper` 7.4:1 and 8.2:1, and on its own band 6.6:1 and 7.6:1; `on-highlight` on `highlight` 13.8:1; `on-cover` on `cover` 16.1:1 and 15.7:1; `focus` is at least 6.7:1 on every page ground, and `you-on-cover` 9.6:1 on the cover. Non-text edges (`rule-strong`, `highlight-edge`, the sticker's rule, the focus ring) pass 3:1.

## Typography

Three faces, each with one job. All are open-licensed and self-hosted from npm (`@fontsource-variable/atkinson-hyperlegible-next`, `atkinson-hyperlegible-mono` and `source-serif-4`), never loaded from a font service, so no third party sees who visits.

- **Source Serif 4** (Adobe, by Frank Grießhammer) for titles only: the case's name on its cover, screen and section titles, sheet and dialog titles, the landing headline. Titles set like the documents in a binder are what make the product feel prepared and serious. It is a variable font with optical sizes, so large titles get the sharper display cut on their own. Until it arrives, Times New Roman stands in: it's about as wide, so a title keeps its lines.
- **Atkinson Hyperlegible Next** (Braille Institute) for everything people read or tap: body text, buttons, labels, the Clarity number. Designed for readers with low vision, it keeps 0 and O, and 1, l and I, clearly apart, and its zero is slashed on purpose. Dates and exhibit numbers are what Clarity counts, so numerals people can't misread are the point.
- **Atkinson Hyperlegible Mono** for the record: the transcript's timecodes, the answer timer, points on the scorecard and the ruler's numbers. Anything a court reporter or a scorekeeper would write down.

| Style | Face | Size / line | Weight | Use |
| --- | --- | --- | --- | --- |
| `display` | Serif | 44 / 48 | 600 | The landing page's one headline, on the cover (36 / 40 on a short phone). Never inside the app. |
| `title-1` | Serif | 32 / 38 | 600 | The one title of a screen: the case's name, My cases, Between rounds. |
| `title-2` | Serif | 24 / 30 | 600 | Section titles inside a page, the Clarity card's title. |
| `title-3` | Sans | 21 / 28 | 680 | Notices and the four checks. Sans, because these name parts of the tool. |
| `body` | Sans | 18 / 28 | 400 | Everything people read. |
| `body-strong` | Sans | 18 / 28 | 640 | A phrase inside body text, the score caption. |
| `label` | Sans | 16 / 22 | 640 | Buttons, field labels, nameplates, tabs. |
| `caption` | Sans | 16 / 24 | 400 | Hints, file details, role notes. |
| `fine` | Sans | 14 / 20 | 400 | The footer and legal fine print only. |
| `timecode` | Mono | 14 / 20 | 500 | The record's margin. |
| `timer` | Mono | 28 / 32 | 600 | The answer timer. |
| `tally` | Mono | 16 / 24 | 500 | Scorecard points, the ruler's numbers. |
| `score` | Sans | 64 / 64 | 800 | The Clarity number, always with its caption. |

- Serif never goes below 20px, never on a button, a number people must read, or a line of running text.
- The files: Atkinson Hyperlegible Next and Atkinson Hyperlegible Mono in Latin and Latin Extended (weights 200 to 800); Source Serif 4 (200 to 900, with optical sizes). Their licenses ship with the app in `web/public/licenses/`.

- Sizes are listed in px at the default text size, but every size, line height and space is set in rem (1rem is 16px by default). When someone makes text bigger in their browser or phone settings, the whole system grows with it, and the layouts reflow instead of clipping.
- **Large text on a phone** has its own layouts (`large-text.css`), in a window under 20rem wide: a small phone with bigger text, or any phone zoomed in far enough. What sits side by side goes one under another, a label may take two lines, and pictures, icons and round keys stop growing with the words. A 320px phone is exactly 20rem at the usual size, so nothing changes there. No page goes sideways up to 200% on a 320px phone. Check a new screen at 24px and 32px with the browser's own font-size setting: a font size set on the page itself doesn't reach the media queries. A grid column that holds words is `minmax(0, 1fr)`, because the default `auto` grows to its longest word.
- Body text is 18px (1.125rem). Nothing you tap or type into is under 16px, so phones never zoom into a field.
- On iPhone, the app can follow the Dynamic Type setting by setting `font: -apple-system-body` on `<html>` inside `@supports (font: -apple-system-body)`, then setting `font-family` back on `<body>`. At the default setting that makes 1rem 17px, so everything is about 6% larger; the layouts are built to take it.
- Use tabular figures (`font-variant-numeric: tabular-nums`) for timers, scores, timeline dates and exhibit numbers, so they never jump. Running text keeps the default proportional figures.
- Lines stop at `measure` (62ch). Set `text-wrap: balance` on headings and `text-wrap: pretty` on body text.
- Use only the weights above. Emphasis comes from weight, never from color, italics or capitals.

## Space and layout

- Spacing is a 4px grid in rem: `space-1` (4) to `space-8` (64). Tight inside a group, generous between groups: `space-3` between turns, `space-5` between groups, `space-7` between sections.
- Three sizes (the reasons are in [brief.md](brief.md)):
  - **Phone,** under 600px: one column, `page-max` wide (40rem), with `space-4` gutters.
  - **Tablet,** 600 to 959px: every screen keeps to a 46rem column, covers run edge to edge over it, and things that come in sets sit two to a row.
  - **Laptop and up,** 960px and wider: covers run edge to edge and content uses `wide-max` (76rem) with `gutter-wide` gutters. The binder opens: what sat one under another on a phone sits side by side. On the landing page, the headline takes five twelfths of the cover and the round sits in the other seven, hanging over the cover's edge onto the page. A round and Between rounds lie open on the binder's cloth as two pages that meet at a spine. In a round, the left page is the case (hearing day, the checked timeline with each event's exhibit sticker, exhibits) and the right page holds the hearing room with the parts of the hearing beside it, then the record, which scrolls on its own and fades at its top edge, then the dock as the page's last row. On a phone the room and the parts sit in the cover. Between rounds lies open on the desk, its pages rising onto the cover's edge with rings on the spine: the Clarity card and your rounds are the left page, and the four checks, the notes for next time, the next steps and the tester questions are the right one. Both pages of a round scroll on their own, so each takes keyboard focus and the arrow keys scroll it. On the case, the evidence tab opens the binder on the desk: your exhibits on the left page, three to a row, and your timeline (the ribbon over the events) on the right, with three rings on the spine. The timeline tab puts Looks right over the ribbon on the left page, in view beside the events it's about, and the Rehearse tab puts the hearing room and Start a new round beside your rounds and the hearing pack. Before you start and the mic check lie open too: the words and the buttons on the left page, the picture on the right. The case's hearing-day stub sits at the column's right edge. My cases stands each case up as a binder on a shelf (cloth, a stitched edge, the name in a metal label holder, the hearing day's leaf at its foot), ending in an empty slot to start a new case; on a phone the binders lie flat, one under another. New case is one sheet of paper on the desk, read top to bottom down to the consent, with Create my case under it. The hearing pack is a print preview: the sheet on the desk, two thirds of the width, with Download PDF and Print beside it. Plain pages use the same column. How it works and Privacy run their title across, then put each section's heading in the left margin, under a heavy rule, beside its content. Free legal help lays its services out as cards, three to a row. Sign in opens the binder on two pages under its cover: a drawing and why you need an account on the left, the form on the right, rings on the spine. With no cases yet, My cases shows a drawing beside No cases yet and its two ways in, and an unknown address shows a loose page from the binder and Go to the start.
- Almost everything you tap is `tap-min` (48px) in both directions, and nothing is under 44px: Apple asks for 44pt and Android for 48dp, and we meet both. The mic is `mic-size` (72px).
- Key screens open on a cover (`Masthead`): the case, a round, between rounds, My cases, the landing page. Forms, like New case, open on a plain page. The first card under a cover may lift onto its edge by `space-7`.
- The record has a 52px timecode margin set off by a hairline; every turn's text starts at the same edge, and notices that arrive in a round sit in that text column.
- One thing pins to the bottom of a screen at a time: the `AnswerDock` in a round, or an `ActionBar` where a screen ends in one decision. On a laptop an `ActionBar` sits where its content ends instead, with its buttons at their own width. The hearing pack is long, so there its buttons sit on the cover, beside the title. The question to answer, or the words being spoken, always sit above the dock, never under it, with Android's keyboard up too. Both pad themselves for the phone's safe area. Keep the focused element clear of them. A window under 30rem tall (a phone on its side) can't spare the room, so an `ActionBar` waits at the page's end there. Nor can large text, so there the `AnswerDock` comes after the record: the line to answer starts right under the round's bar, and once you speak, your newest words and the mic stay in view together. At 200% the mic and the time come first in it, to leave your words room.
- Only a round pins something to the top on a phone: its bar, on the cover's own cloth, because Pause and **End the round** are promises that have to be one tap away. With large text it stays, its keys no wider than 52px, and lets go only in a window under 14rem tall (a keyboard is up, or the phone is on its side).
- The main action sits in the bottom half of the screen, in reach of a thumb. The app bar holds only going back and small tools. In a round, going back ends something, so the arrow gives way to a button that says so: **End the round**.

## Shape, borders and depth

- Corners grow with the size of the thing: `radius-mark` (3px) for marks and documents, `radius-chip` for nameplates and chips, `radius-control` for buttons, inputs and tabs, `radius-card` (12px) for cards and notices, `radius-sheet` (20px) for sheets and the dock, `radius-round` for the mic only. Crisp corners, like the corner of a sheet.
- `border-hair` (1px) for inputs, secondary buttons and hairlines; `border-strong` (2px) for the crisis card and the checkbox.
- Never put a bar down one side of a box. To set something apart, use a full edge, a tinted ground or a nameplate.
- Depth is physical and short. A sheet rests on the page with `shadow-paper`, a 1px edge and a tight shadow. Small objects on a sheet (documents, the calendar leaf, the action tiles) carry `shadow-lift`. Keys (primary buttons, the mic) carry `shadow-control`: a light top edge and a short shadow. Only what floats casts a longer shadow: `shadow-dock` for the dock and the action bar, `shadow-sheet` for sheets, `shadow-pop` for dialogs. Never a large soft glow.
- Pinned bars are frosted: the paper color at 90% with a blur behind, so the page slides visibly underneath. On a phone or a tablet the button that leads on is in one, last on the page for the eye and the keyboard alike, and the page always ends above it. A window too short for a pinned bar (a phone on its side) lets go of it.
- The cover is binder cloth (`/art/textures/cloth.webp`, a 128px tile over `cover`) with its stitched edge. It is the only texture in the system.

## Motion

A few speeds and two curves, used the same way on every screen (the A++ craft tokens). Each has its reduced pair in `tokens.css`: with reduced motion every speed becomes `duration-fast`, nothing overshoots, and what moves, scales or turns is stopped where it's drawn.

| Token | Value | Use |
| --- | --- | --- |
| `duration-press` | 90ms | A button or tab giving under a finger: 1px down and 98.5%. Never links. |
| `duration-face` | 160ms | The cast's expressions crossfading. Mouths and blinks cut. |
| `duration-fast` | 200ms | Fades, hovers, every fade with reduced motion. (`duration-state` is the same.) |
| `duration-mark` | 300ms | A sticker stamping on; pencil turning to ink, rows 60ms apart. |
| `duration-sheet` | 320ms | Sheets and the exhibit drawer arriving. |
| `duration-mid` | 420ms | Cards that drop, the score's number, tab slides, the action bar rising, the highlighter's wipe, a label writing in. |
| `duration-turn` | 560ms | A binder page turning (the pack, Between rounds). |
| `duration-slow` | 900ms | Light coming up or going down; the focus fading in. |
| `duration-glide` | 1100ms | The light following a voice around the room. |
| `ease-move` | cubic-bezier(0.2, 0.7, 0.2, 1) | Anything that moves. |
| `ease-settle` | cubic-bezier(0.3, 1.25, 0.5, 1) | Things that land: stickers, part cards, the leaf clipping on, a binder leaning out, the lock lifting. |
| `ease-out`, `ease-in-out`, `ease-sheet` | as before | Older moves still on them; sheets sliding up. |

Loops and clocks, which aren't moves: the sunbeams drift over 14s (28s while you type, 30s at rest), the mic's call ring 3.2s, the thinking dots 1.2s, the measuring ruler 2.4s, the PDF's riffle 760ms. With reduced motion they stop at rest.

- Motion answers a tap or shows a change of state. Nothing moves on page load, and nothing moves to decorate. The landing's How it works is drawn, not animated: each step is a divider in the binder, its number on a tab, with a spot drawing of its own (the notice, your evidence, the mic, the four checks over a ruler). No step shows a score number, since a number alone reads as a grade. The lines we hold each have a drawing under a heavy rule, and the closing cover shows the people it's for, overlapping, with you among them in blue.
- The one authored moment: when the person says a date, a highlighter stroke wipes across it left to right; when they say an exhibit number, its sticker stamps on, from 114% and turned 6 degrees to where it rests. The same stamp everywhere a sticker goes on: the round, a file just read on Evidence, the landing's example card. Play each once, the moment it happens.
- Press feedback is 1px down and `scale(0.985)`, on buttons and tabs only. Never animate from `scale(0)`. Never use `transition: all`.
- Exits are quicker than entrances: a sheet takes 320ms to arrive and 200ms to leave.
- Hover effects only under `@media (hover: hover) and (pointer: fine)`.
- With reduced motion on, things fade instead of moving: marks fade in, sheets and tabs fade, the listening ring and the speaking bars hold still, and spinners pulse instead of turning.

### Every action, and what moves

| When | What moves | How |
| --- | --- | --- |
| Any button, mic, tool, tab or option is pressed | It sinks 1px to 98.5% and back | `duration-press`, `ease-move` |
| A button's job finishes ("Looks right", "Saved") | The label cross-fades with a 2px blur, and a check draws its own stroke | 220ms, `ease-out`; check 320ms |
| A tab is chosen | The paper tab cross-fades; the new panel slides 24px in from the side you moved toward, fading in | `duration-mid`, `ease-move`; fade `duration-fast` |
| A sheet opens or closes | It slides up over a fading scrim; down to close, or follows a finger and lets go | `ease-sheet`, 320ms in, 240ms out |
| A confirmation opens | It fades in from 97% | 200ms in, 150ms out |
| You move to another screen | Nothing: it opens at once. The design's slide (24px from the right going forward, from the left going back, with a fade) isn't used. The code still asks for it (`viewTransition`), but React Router leaves it out while every screen sits in `App`'s nested routes | None |
| The mic starts listening | It turns blue and becomes a stop button; a ring breathes around it and grows with your voice | 200ms; ring follows `level` |
| Your words are heard | Captions settle from `ink-soft` to ink; dates get the highlighter, exhibit numbers the sticker | `duration-mark`, once each |
| A reply arrives | The new turn settles in from 6px below; while it's read aloud its nameplate shows moving bars | 200ms |
| The dock changes mode or state | Its body cross-fades and settles in | 220ms |
| Someone starts speaking | Their seat in the hearing room lights, a pool of light opens over them and voice bars rise over their placard; the others dim. Reduced motion: bars hold still and the fades take 150ms | 300ms |
| The adjudicator or the rep talks (SB-89) | The mouth follows the voice's loudness (closed, open, wide, round, each held at least 90ms), or the line's letters at about 15 a second when there's no sound (up to 8s when replies are muted; the round's last words get the time it takes to read them, at 20 a second); the head moves about 1.2 degrees on a 2.4s loop and settles when the line ends. Faces come from the part of the hearing and who speaks, never from an answer (web/src/lib/cast.ts). Reduced motion: a still open mouth for the line, no head movement, no blinks | mouths cut; head settles 300ms |
| Between lines | Each speaker blinks on their own clock (120ms, every 2.5 to 6s); a new expression crossfades its eyes and brows. Paused, the crisis pause and the advice line: quiet faces, nothing moves | `duration-face` |
| A round ends | The score settles in; the pointer and the ruler's ink bar travel from where the last round landed (or from 0) to this round; then the four meters fill cell by cell, one check after another. With reduced motion only the number fades in | 320ms; ruler 700ms after 200ms; cells 420ms each, 120ms apart from 900ms |
| You name a new case | On New case, the title you type writes itself onto the fresh binder's label, left to right, and a picked hearing date clips the leaf on. The binder is decoration; the fields carry the words. Reduced motion: the title and leaf are just there | `duration-turn` write; `duration-mid` clip |
| A file is added or read | On Evidence's lit table the new file slides up onto the table, faded while it uploads; reading passes a band of warm light down it; once read, its sticker stamps on. Its chip changes from "Uploading…" to "Reading…" to "Read" with a drawn check. Reduced motion: no slide, the band holds still | `duration-turn` slide; band 1800ms; chip 200ms |
| You tap Looks right | Pencil until you check it: rows still to check (ink-soft, dotted) ink in one after another, and their outlined days and pins on the ribbon ink with them; then the case opens Rehearse. Reduced motion: a 200ms fade, all at once | `duration-mark` each, 60ms apart |
| Help or the crisis card appears | It settles into the transcript where it was triggered, never as a pop-up | 280ms |
| The theme changes | The switch's thumb slides; every color on the page cross-fades | 260ms; colors 300ms |
| The mic check hears you | Bars rise when the browser hears speech and pulse with each word, never with loudness; your words appear as they're heard | 90 to 140ms per change |

## States

- **Focus:** a 3px `focus` ring, `focus-gap` (2px) clear of the control, on every interactive element, shown with `:focus-visible`.
- **Hover** (pointer devices): primary goes to `action-hover`; secondary, quiet and toolbar buttons get a `shade` ground.
- **Pressed:** 1px down and `scale(0.985)`.
- **Disabled:** `shade` with `ink-soft` text. Say why nearby; a grey button alone explains nothing. Browsers take keyboard focus from a disabled button, so the mic, which comes back a moment later, is only marked off (`aria-disabled`) and keeps its place.
- **Loading:** a spinner inside the control and a word ending in an ellipsis character: "Reading…", "Saving…", "Getting the reply…". Keep content in place; mark the row that is working, never cover the page. A page that's loading says what it's loading ("Loading your case") beside a page that turns over its left edge like a book's, never a bare spinner, over soft bars in the shape of what's coming; after 10 seconds it adds "Still working on it." on a line of its own, and a screen reader reads out only that line then. What sits under a page isn't shown while the page loads, or it would jump when the page arrives: the footer comes back with the page or with "Still working on it.", and your rounds come with the score above them. Under reduced motion the page and the shimmer hold still.
- **Done:** a notice in ink on paper with a drawn check, read out politely: "Timeline saved. You can start practising." Notices come in five kinds, each with one job: done; info, on the shade with no colour; error, on the alert tint; free legal help, the only teal; and care, an ink edge, never red.
- **Offline:** a quiet line on the shade under every app bar, "You're offline. Your case is safe; practice needs a connection.", read out as it appears and gone when the connection is back.
- **Error:** what happened and how to fix it, next to the thing that failed, in `alert`. Keep what the person typed.
- **Empty:** an invitation to the next step, such as "Add your first file" or "Try the sample case". Never "Nothing here".

## Phones

Most people will practise on a phone, often in bed the night before. The phone is the main surface, not a smaller desktop.

- **The page:** `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">`. Never turn off zoom. Full-height screens use `100dvh` (with `100vh` before it as a fallback), so the browser's toolbars never hide the dock.
- **Safe areas:** the app bar pads for the notch and the sides; the dock, the action bar and sheets pad for the home indicator and the sides in landscape, all with `env(safe-area-inset-*)`.
- **The keyboard:** in typing mode the composer stays above the keyboard. Android does it with `interactive-widget=resizes-content`; on iPhone, read `window.visualViewport` and lift the dock by the keyboard's height.
- **Fields:** 16px or larger so nothing zooms; real `autocomplete`, `inputmode` and `enterkeyhint` values ("send" on the answer composer, "next" through the new-case form, "done" on its last field); `autocapitalize="sentences"` on answers.
- **Touch:** every control has `touch-action: manipulation`, so taps answer at once; the grey tap flash is off because every control draws its own pressed state; control labels can't be selected or long-pressed into a callout. Text people read stays selectable.
- **Scrolling:** `overscroll-behavior: none` on the page, so a pull can't reload the page in the middle of an answer. Sheets and the transcript keep their scroll to themselves. Each new page opens at its top; back and forward return to the place you left, on a page that loads first as soon as it's in, and the pack lies open at the section you left; from a link, it opens at its cover. A case's tabs share one page, so when you change tab they stay where they are, or come back to the top of the window if you were below them. A page that slides in from the side is cut at the screen's edge.
- **Gestures:** the browser's back gesture and Android's Back do exactly what the back button does. During a round, Back opens "Leave this round?" instead of leaving; push a history entry when the round starts so the gesture has something to undo. Sheets close with a downward swipe.
- **Staying awake:** hold a screen wake lock for the length of a round (the Screen Wake Lock API), so the phone doesn't lock in the middle of a long answer.
- **Interruptions:** when the page goes to the background (a call, the app switcher, the screen locking), stop listening, pause the round and keep any words already heard. Coming back shows the paused round with **Keep practising**; the words are still in the record, and the mic goes on from them.
- **Speech out loud:** iPhone only lets a page speak after a tap. Speak an empty utterance inside the **Start round** tap, so every reply after it can be read aloud.
- **Theme color:** two `<meta name="theme-color">` tags, one per `prefers-color-scheme`, set to each theme's `desk`; the theme switch repaints both when the person picks a theme, so the status bar matches the page.
- **No vibration.** iPhone browsers can't do it, and a buzz on only some phones would make the same moment feel different for different people.
- **Both orientations,** never locked. In landscape, the one column stays centered and the dock spans the width.

## Browser surfaces

Selection is `you-tint`; the caret is `you`; scrollbars are `rule-strong` on `desk`; links are underlined, 1px at a 0.22em offset (2px on hover); `color-scheme` and `<meta name="theme-color">` follow the theme (`desk`). `web/src/styles/base.css` sets these, along with the touch and scrolling rules above.

## Iconography

Icons are **Lucide** (ISC license), from the `lucide-react` package: a 24px grid, drawn at a 1.75px stroke for a finer line than Lucide's default, round caps and joins, drawn with `currentColor`. They render as inline SVG, so they take the text color. Use `icon-sm` (20px) inside buttons and chips and `icon-md` (24px) when an icon stands alone or leads a notice. Every icon sits next to visible words, except the mic, which has an accessible name and a hint line under it.

| Icon | Means |
| --- | --- |
| `mic`, `square`, `mic-off` | Answer out loud; stop and send; the mic is off while a reply plays |
| `keyboard`, `skip-forward`, `volume-2` | Type instead; skip the reply being read; read replies aloud (a setting) |
| `pause`, `play` | Pause the round; resume it |
| `image`, `file-text`, `camera`, `upload` | A photo or screenshot; a PDF; take a photo; add a file |
| `check`, `circle-check`, `pencil`, `trash-2`, `rotate-ccw`, `plus` | Looks right; a step finished; edit; delete; try again; add an event |
| `circle-alert`, `info` | An error; a note |
| `hand-helping`, `life-buoy`, `phone`, `external-link` | Free legal help; the crisis card; call; leaves Pro Se |
| `lock`, `eye-off`, `download` | Private; a number we hid; the hearing pack |
| `calendar`, `clock`, `sun`, `moon` | Hearing date; time; Day and Night themes |
| `arrow-left`, `chevron-right`, `chevron-down`, `x`, `ellipsis`, `settings` | Back; open; expand; close; more; case settings |

No emoji or Unicode symbols as icons. No gavels, scales of justice, courthouse columns, or any Tribunals Ontario or Government of Ontario mark or color scheme: Pro Se is not the Board and must never look like it.

## Logo

There is no symbol yet. The wordmark is the name set in Atkinson Hyperlegible Next at weight 800 with -0.02em tracking: `ink` on Day, Night's `ink` on Night, and `on-cover` on a cover. It stays in Atkinson, sturdy at the small sizes of an app bar, while titles around it are serif. Don't add a highlight, outline, gradient or icon to it.

## Accessibility floor

WCAG 2.2 AA on every screen, in both themes. Every spoken line has captions. Typing works everywhere speaking does, with the same four Clarity checks. Everything works with a keyboard alone, at 200% zoom, at 320px wide, and at both at once. Status changes (a file read, a reply arriving, a round paused) are announced through a polite live region; errors and the crisis card through `role="alert"`.

## In the app

The web app in `web/` follows this system:

- `web/src/styles/tokens.css` holds the tokens as CSS custom properties with the same names as `tokens.json`. Only the Day theme is in use; Night comes with the theme switch.
- `web/src/styles/base.css` sets the page, the type, links, focus, icons, buttons and fields; the other files in `web/src/styles/` style the screens.
- Every text and control color pair is listed in `web/scripts/check-contrast.mjs`, which `npm test` runs. Add a pair there for every new color combination.
- The components are built in `web/src/components/` as our own React, following each design card's markup, states and notes.

## Approved wording wins

Where the design's sample copy differs from wording already approved and shipped, the shipped wording stays until Mahyar approves the change. The fixed strings live in the code: the score caption and the guest note in `api/contract.ts`, the footer, consent and crisis lines in `web/src/copy.ts`, the guard's advice line and referral in `ai/src/guard.ts`, and the hearing-day checklist in `api/checklist.ts`.
