# Credits

## Illustrations
- People: Open Peeps by Pablo Stanley (https://www.openpeeps.com/), CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/).
  Busts generated with DiceBear's open-peeps style (https://www.dicebear.com/styles/open-peeps/), DiceBear by Florian Körner, MIT.
  Files: web/public/art/people/*.svg (each keeps its credit in its metadata; the landing's closing cover shows person-1 to
  person-6) and the seats in web/public/art/room/.
- The hearing room, spot drawings (web/public/art/spots/), empty states, the "you" silhouette (people/you.svg), the textures
  (textures/cloth.webp) and the brand mark were made for Pro Se.
  The favicon and app icons use the mark (you, in blue, from behind, facing a lit nameplate).
  Files include `web/public/favicon.svg`, `web/public/favicon-32.png`, `web/public/apple-touch-icon.png`,
  `web/public/art/brand/app-icon.svg` and `web/public/art/brand/icon-*.png`.
- The empty desks before a round (web/public/art/room/seat-adjudicator-empty.svg and seat-rep-empty.svg) are our seat
  drawings without their people, made for Pro Se.
- The parts of a hearing drawn over the room on How it works (web/public/art/room/moment-*.svg) were made for Pro Se.
- The talking cast in a round (web/src/components/castArt.ts): the same two seat drawings in layers, with each expression's
  eyes and brows taken from Open Peeps faces (CC0, via DiceBear's open-peeps style, MIT). The four talking mouths and the two
  resting ones were drawn for Pro Se in the same style (design-wip/tools/build_cast.py).
- Sample exhibit thumbnails are made from our own fictional sample files.

## Generated images
Generated with Higgsfield on Dec 10 and Dec 16, 2026 (GPT Image 2.6 for the pictures, MAGI-2 for the landing's loop), on our Higgsfield
plan, from our own drawings (the hearing room and its seats above). Higgsfield's Terms of Use (Oct 23, 2026), section 4.4, put no restriction on commercial use of the
outputs, and the outputs are ours. They are illustrations, not photos of real people or places. The prompts, models and job
ids are kept with the design files, outside this repo (design-wip/higgsfield/TALLY.md).

| File | What it shows | Made from |
|---|---|---|
| web/public/art/room/room-lit-1200.webp and room-lit-2400.webp | The hearing room in morning light, behind the seat drawings | Our hearing room drawing, repainted, then upscaled with ByteDance Image Upscale |
| web/public/art/room/room-night-1200.webp and room-night-2400.webp | The same hearing room at night, behind the seat drawings: the moon in the window and a lamp over the desks | The morning-light picture above, regraded with ffmpeg by the studio (SB-73). Nothing new was generated |
| web/public/art/scenes/mic-desk-phone-750.webp, mic-desk-phone-1500.webp, mic-desk-wide-1200.webp and mic-desk-wide-2400.webp | The mic check's close-up of your table, mic and binder | Crops of a generated close-up of our hearing room, repainted from our room drawing |
| web/public/art/scenes/hero-1280.webp and hero-2560.webp | The hearing room in morning light with everyone seated, on the landing and How it works | Our hearing room drawing and its Open Peeps people, repainted, then upscaled with ByteDance Image Upscale |
| web/public/art/scenes/hero-1280.webm, hero-1280.mp4, hero-phone-720.webp, hero-phone-720.webm and hero-phone-720.mp4 | The landing's lit room: its five-second loop, and the phone's square still and loop | The still above, animated with MAGI-2 (job bccacfef); the phone's files are a square crop of the still and the loop |
| web/public/art/scenes/help-desk-1200.webp and help-desk-2400.webp | A community legal clinic's front counter, on Free legal help | Generated with our hearing pack picture (itself made from our printed pack) as its reference (job 5fe4931c), then upscaled with ByteDance Image Upscale (job e705e66f) |
| web/public/art/scenes/binder-lock-1200.webp and binder-lock-2400.webp | A closed binder with a small padlock, on Privacy and Sign in | Generated with our hearing pack picture (itself made from our printed pack) as its reference (job 041b8e6f), then upscaled with ByteDance Image Upscale (job dd2affa1) |
| web/public/art/scenes/pack-800.webp and pack-1600.webp | A hearing pack ready by the door, on the landing's closing band | Generated with our printed pack and the hearing room still as references (job b29d23ae), then upscaled with ByteDance Image Upscale (job 5e853649) |
| web/public/art/scenes/hero-night-1280.webp, hero-night-2560.webp, hero-night-phone-720.webp and the loops hero-night-1280.webm, hero-night-1280.mp4, hero-night-phone-720.webm and hero-night-phone-720.mp4 | The landing's lit room at night, still and looping | The morning-light stills and loops above, regraded with ffmpeg by the studio (SB-73). Nothing new was generated |
| web/public/art/scenes/mic-desk-night-phone-750.webp, mic-desk-night-phone-1500.webp, mic-desk-night-wide-1200.webp and mic-desk-night-wide-2400.webp | The mic check's table at night | The Day crops above, regraded with ffmpeg by the studio (SB-73) |
| web/public/art/scenes/binder-lock-night-1200.webp, binder-lock-night-2400.webp, help-desk-night-1200.webp, help-desk-night-2400.webp, pack-night-800.webp and pack-night-1600.webp | The locked binder, the clinic's counter and the pack by the door, at night | The Day pictures above, regraded with ffmpeg by the studio (SB-73) |
| web/public/art/brand/social-prose.png | The Pro Se link preview: a kitchen table at night where someone in blue practises with a phone, beside the name, the headline and "A practice tool, not legal advice." | Generated with our hero still, the pack picture and the night hero as references (job cc245fdb, GPT Image 2.6). The phone's screen shows a second generated picture of our hearing room (job 96d270aa). The studio laid out the card and set the words in code. Nothing else was generated |
| docs/design/submission/project-card-1600x900.png, article-cover-1600x900.png and thumbnail-1280x720.png | Someone in blue practising out loud at a kitchen table at night, with the name and the headline. The phones show real screens of the app | Generated with our hero still, the pack picture and the night hero as references (job a8dd07a9, GPT Image 2.6). The studio made the room wider, put in the screens and set the words in code. Nothing else was generated |
| docs/design/submission/article-section-1.png | The app's four steps, as four real phone screens on the same kitchen table | The kitchen picture above. The phones, numbers and words are set in code. Nothing new was generated |
| docs/design/submission/article-section-2.png | The hearing room in morning light, with everyone seated | A crop of the landing's hero still above (job e2fdc46b), with the ink line around the person in blue redrawn in code. Nothing new was generated |
| docs/design/submission/article-section-3.png | The person in blue speaking, beside a real Clarity card from the app | The empty hearing room in morning light (room-lit above, job 1b1bbd21) and the person from the kitchen picture, put together in code. Nothing new was generated |
| docs/design/submission/article-section-4.png | The clinic's front counter as the sun comes up | The help desk pictures above, Night and Day, joined in code. Nothing new was generated |
| docs/design/submission/article-section-5.png | The mic on your table, beside a real answer from a practice round | The mic check's table above and a real screen of the app, put together in code. Nothing new was generated |
| docs/design/submission/article-section-6.png | A close-up of the hearing pack's table, with half a coin | A crop of the hearing pack picture above (job b29d23ae). The coin is drawn in code. Nothing new was generated |
| docs/design/submission/end.png | The film's last card: the name, the address and one line, on the binder's cloth | Drawn in code, with our own cloth texture. Nothing was generated |

Every generated image added later gets its entry here, in the same change that adds it.

## Fonts
- Source Serif 4 by Frank Grießhammer for Adobe, SIL Open Font License 1.1.
- Atkinson Hyperlegible Next and Atkinson Hyperlegible Mono by the Braille Institute, SIL Open Font License 1.1.

## Icons
- Lucide, ISC License.

No trademarks, logos or courtroom imagery are used. No Tribunals Ontario or Government of Ontario marks.
