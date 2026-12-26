# Screens and flows

How the screens connect. Each screen named here is drawn at phone size (390px wide) in the design system, with its own notes on layout and states. On a tablet or a computer it's the same single column, centered.

Every key screen opens on a cover (`Masthead`) that names its subject: the case with its calendar leaf and binder tabs, the round with its hearing table, the results with their title. Forms open on a plain page. The cover is how a person always knows where they are.

## The map

```
Landing
 ├─ Try the sample case ─────────────► Sample case, Timeline tab
 └─ Start my own ─► Sign in ─► MyCases ─► NewCase ─► Evidence ⇄ AddAFile
                                                        │
                                                        ▼
                                                  TimelineCheck ── Looks right
                                                        │
                                                        ▼
                    BeforeRound ─► MicSetup (first time) ─► Rehearsal ⇄ AdviceLine
                         ▲                                     │   └─► Paused
                         │                                     ▼
                         └──── Start round N+1 ──────── BetweenRounds ─► HearingPack
```

A new screen opens at once, with no slide. Tabs change in place, sheets rise over the screen they belong to, and nothing opens in a new window except links that leave Pro Se.

## 1. First visit, with the sample case

1. **Landing.** The backend is woken as the page loads. The last line above its two buttons says who Pro Se is for. **Try the sample case** says "Opening the sample case" while a guest token is made, and keeps trying for about 45 seconds if the backend is slow to wake, then opens the made-up case of Sam Rivera on its Timeline tab. On a short phone the words are a size smaller and the room gives up some of its height, so **Try the sample case** is in view as the page opens.
2. **TimelineCheck.** Six events, already read from sample files. The person reads them and taps **Looks right**. On a phone it's in the action bar from the first moment, and what was saved last, or didn't save, shows over it. On a laptop it's above the calendar strip, so a short window shows it beside the events. Then the case opens Rehearse, with **Start a new round**: in the action bar on a phone or a tablet, and under the picture of the hearing room on a laptop or a phone on its side.
3. **BeforeRound.** Who the person is playing and what they're asking for (on the sample case only), about how long a round takes and that it can end early, how it runs, then what the score listens for. **Start round 1**. On a phone the buttons are in the action bar, and a shorter window shows less of the room, so the first two lines stay in view over them. On a laptop the buttons come right after those lines, above the room's picture, so a short window shows them too.
4. **MicSetup**, the first time on this device. Then the round.
5. **BetweenRounds.** The score, notes for next time, and the guest note: "Your practice answers are saved for 24 hours, then deleted."

A guest can practise up to 5 rounds. Nothing about the guest is kept after 24 hours.

## 2. Your own case

1. **MyCases**, empty the first time: "No cases yet. Start one with your hearing or trial notice nearby." **Start a new case** in the action bar. If the backend is slow to wake, the list and each case keep trying for about 45 seconds, like the sample case.
2. **NewCase.** The kind of hearing (the LTB's Form T6, or Small Claims Court for the person who sued), a short title, the hearing or trial date, optional details for the first lines, and the consent checkbox. **Create my case** opens the case on its Evidence tab.
3. **Evidence**, then **AddAFile**: take a photo, choose a photo, or choose a file. Each file becomes the next exhibit number, in the order they were picked, and is read in the background, two at a time. The person can keep adding while earlier files are read. Once a file is read, **View** on its card opens it in a new tab. A file that gave 20 dates, the most we list, says so on its card, because there may be more in it to add by hand.
4. **TimelineCheck.** Events from the files, in date order, each with its exhibit. **View**, beside the exhibit's sticker at the end of the date's line, opens the file to check the event against. Fix, add, then **Looks right**. A file added later brings back the action bar with its new events marked to check.
5. **BeforeRound**, then rounds, as in the sample.

A case row on MyCases opens the tab that needs attention: Evidence with no files, Timeline when it hasn't been checked, Rehearse otherwise.

**A forgotten password.** **Forgot your password?** on Sign in opens **ResetPassword**: the email, then **Send the link**. The answer is the same whether or not there's an account for that email, so the page never says who has one. The email's link opens **ChooseNewPassword**, which takes the one-time token out of the address bar at once. Saving the new password ends every session, and Sign in opens with "Your password has been changed. Sign in with your new password." A link that has expired or was used already offers **Get a new link**.

On a phone, the picture above these forms and Sign in shrinks with the window and goes on the shortest ones, so the button is in view as the page opens.

## 3. A round, turn by turn

```
ready ──tap mic──► listening ──tap stop──► waiting ──► speaking ──► ready
  │                    │                                  │
  └──Type instead──►  typed  ──Send answer──► waiting      └─ Skip stops the voice
```

- **Ready:** "Tap the mic and answer out loud." The timer shows the limit for this answer: 3 minutes for the opening, 1 minute after that. The question to answer stays in view above the answer box: after a long reply, while a typed answer grows, and beside a help or crisis card. In a short laptop window the room gets smaller to make space for it.
- **Listening:** from the moment the browser really listens. That can be a second or two after the tap in Firefox: until then a ring turns around the mic, the timer waits, and nothing says it's listening. Then the mic is a stop button, with a ring that moves with the voice. Words appear in the person's turn as they're heard; dates get the highlighter and exhibit numbers the sticker. The turn comes into view as the mic opens, and its newest words stay above the answer box as it grows. Someone who scrolls up to reread is left there until they scroll back down or a reply comes.
- **Interrupted** (a pause, a call, the screen locking, a lost connection): the words so far stay in the record and the timer holds. The line under the mic says "Tap the mic to go on.": the next tap goes on from those words, in the same turn, and Stop sends all of it. If nothing new is heard, nothing is sent and the words stay.
- **Waiting:** "Getting the reply…", from the tap on Stop until the reply comes. The person's words stay in the record while the browser settles the last of them, and the timer holds. The mic is off; **Type instead** waits too.
- **Speaking:** the reply arrives as a new turn and is read aloud, if that setting is on. On a laptop it shows from its start, and the record follows the voice down to the question. The mic stays off so it never hears the reply. **Skip** stops the voice.
- **A double tap** counts as one tap, anywhere in the round: a second one within half a second, in the same place, does nothing. Many people double-tap by habit or because a hand shakes, and the second tap would close the mic as it opens, open it again after Stop or under **Keep practising**, or close the pause as it comes up. A key held down is one press. A tap on the mic while it's off doesn't count, so it answers the first tap once it's back on.
- **By keyboard:** focus stays on the mic from one answer to the next, so Space or Enter opens it again when it's the person's turn. While the mic is off they do nothing. Someone who has moved to another control keeps their place. When the button they pressed goes away (**Use the mic**, or **Keep practising** after leaving the page or on the crisis card), focus goes to the mic. When **Try again** fails too, focus is back on it. A reply never takes focus out of a sheet that's open.
- **Over time:** the timer reads "+0:12 over" in ink and keeps counting. Nothing flashes or stops the person.
- **Who's speaking:** the hearing table lights the speaker's placard on every turn, and a polite live region says it in words.
- **Phases:** the phase track moves on when the adjudicator does. The last part is Closing; after it the round ends by itself (section 7). Each new part brings its card for three seconds. On a phone the card hangs from the cover, or from under the round's bar once the record has scrolled the cover away. It never covers the newest line or the answer box: where room is short it shows only the part's name, and where there's none it stays away. On a laptop it covers the list of parts, and there too it shows only the part's name where the list is too short for its words.

## 4. Typing instead

**Type instead** works in every state but waiting. Words already spoken come along, after anything typed before, and typing goes on from the end of them. The dock becomes a composer: the field, a word count against the budget (about 150 words, 450 for the opening), and **Send answer**. The keyboard's return key says Send and sends; Shift and return adds a line. Typed answers are marked and scored the same way, with time worked out from the words at 150 a minute. **Use the mic** goes back: any words in the box show in the record, and speaking goes on from the end of them.

## 5. The microphone

- **First time:** MicSetup explains, then the browser asks, then the person sees their own words come through. The first time, Firefox also asks to fetch its speech pack: the check waits for that, and its 8 seconds of quiet count only from when it listens. **Sounds good** starts the round. Some browsers settle the words late, or never, so words that show and then stop count as heard. A sound with no words doesn't. A phone shows less of the picture in a shorter window, and a laptop puts it on the page beside the words, so the button that leads on stays in view.
- **Not allowed, or no speech in this browser:** the round starts in typing mode. The case remembers, so later rounds open the same way, with **Use the mic** still there to try again.
- **Lost in the middle of an answer** (a call, the mic taken by another app): listening stops and a line in the dock says what happened. The words so far stay in the record to go on from. If the mic can't be used any more, they're in the composer instead.

## 6. When the hearing steps aside

- **Advice or a prediction** ("Will I win?"): the adjudicator says, in role, that they can't advise, and the free legal help card settles into the transcript (AdviceLine). The next question follows. Nothing is scored.
- **Distress:** the round pauses and the crisis card replaces the dock (Paused). The clock stops. **Keep practising** returns to the same question. On the round's last turn there's none to return to, so it goes on to the score. If the words that brought the card are all the person said, the round has nothing to score and says so.
- Both use the guard's fixed copy, word for word.

## 7. Leaving and ending a round

- **End the round**, a button in the round's bar where other screens have the back arrow: a dialog asks "Leave this round?" with **End the round** (scores what was said so far) and **Keep practising**. The browser's Back, the back gesture and Android's Back ask the same. When the round ends, BetweenRounds opens. Parts that weren't reached are named under the score.
- **After your last answer** come the round's last words: the other side's closing, then the adjudicator's "That's the end of this practice round." They show in the record and are read aloud. When replies are muted they stay up long enough to read, about 13 seconds for the two lines. **Skip** is all that's left in the dock and goes straight to the score. Otherwise the score opens by itself, a breath after the last word. It's worked out meanwhile, so nobody waits for it twice. A pause, a sheet or a question the person has opened holds it back, and a reload opens the score.
- **End the round** in More, or while the round is paused, ends it at once.
- **On a phone or a tablet** the round's bar stays at the top of the window while the record scrolls, so End the round, Pause and More are always one tap away. A very short window (a phone on its side, or Android's keyboard up) lets the bar go, so the question keeps its room.
- **View** on an exhibit, in **Your exhibits** or on a laptop's case page, opens its file in a new tab. The mic closes and the words so far stay in the record to go on from. Leaving for that tab pauses the round, as below.
- **The page goes to the background** (another app, the screen locking): listening stops and the round pauses. Coming back shows it paused, with **Keep practising**, and half an answer is still there to go on from. An answer that was already on its way still goes, and the round stays paused when its reply comes: the reply is read aloud once the round goes on. A round that starts while they're away waits for them the same way, before its first line. While a round starts and until it ends the screen is kept awake, so this only happens when the person leaves.

## 8. Between rounds, and the day itself

- **BetweenRounds:** the Clarity card reveals itself once, just after the round (coming back to the page shows it whole), then the round history and two optional questions for testers. A round that ended early says what it didn't reach right under the ruler, on the score's own sheet, because a check that had nothing to look at gives 0. **Start round N+1** and **Get the hearing pack** never wait behind those questions: they're in the action bar on a phone, and above the questions on a laptop.
- **HearingPack:** a PDF to print or keep on the phone, made from the checked timeline and the exhibits. It downloads as `pro-se-hearing-pack.pdf`. **Download PDF** and **Print** are always in view as the page opens: in the bottom bar on a phone, and beside the title on a laptop. When it's ready, a slip by the button says so and its link takes focus. If it can't be made, the error shows there and takes focus instead. Someone who has gone on to something else keeps their place, and a screen reader tells them.
- **After the hearing date:** the case header reads "Hearing was on…" and practice stays open until the case is deleted.

## 9. Slow moments and errors

- **After a long read** (a timeline, a score, the page before a round), the backend may have gone to sleep. The first touch, key or pointer move wakes it, and so does coming back to the page, so the next button is quick.
- **A round is slow to start:** the room waits in low light with "Starting the round…"; after 10 seconds a line adds "Still working on it." It keeps trying for about 45 seconds, then says "The round didn't start" with **Try again**. However often it tries, it's one round. **End the round** leaves at once. A daily limit, or a timeline that isn't checked yet, shows at once.
- **A reply is slow:** "Getting the reply…" stays; after 10 seconds a line adds "Still working on it." Nothing is lost by waiting.
- **An answer didn't send:** an error notice in the transcript, "Your answer wasn't sent", with what to do and **Try again**. The words are kept, a spoken answer's in the record above the notice; trying again can't send them twice. Tapping the mic instead says the answer again from the start.
- **An answer is too long to send** (over 4,000 characters, or nearly five minutes of talking): nothing goes, and the answer box says "That answer is too long to send. Shorten it, then send it again." until it's short enough. A spoken answer opens in the box with all its words, because that's where it can be shortened. **Use the mic** says it again from the start instead.
- **A file can't be used or read:** its row says why and offers the right fix: **Choose another file** when the file is the problem, **Try again** when the network was. A file that's the problem never hides **Check your timeline**.
- **Opening a person's own file:** its link lasts five minutes, so **View** asks for a fresh one each time, in the new tab, and the file takes that page's place. If the link can't be had, the tab says why and offers **Try again**. That tab starts with a copy of the sign-in, which goes as the file opens, so closing the case's own tab still signs the person out. A browser that saves the file instead of showing it stays on a page with the exhibit's card, and that tab stays signed in until it's closed. A tab opened another way, such as from the link's menu, may ask them to sign in first.
- **Offline:** a quiet line under the app bar, "You're offline. Your case is safe; practice needs a connection.", and actions that need the network wait, labelled, instead of failing.
- Errors never clear what the person typed, and never use red for anything but the error itself.

## 10. Keeping and deleting

- **Keeping:** a case is deleted 30 days after it's made. When the hearing is later than that, the person can keep it until the day after the hearing, once.
- **Deleting:** in Case settings, **Delete my case** opens a dialog that names what goes: "Your 6 files, your timeline and your practice answers are deleted now. This can't be undone." After **Delete my case**, MyCases opens with "Case deleted" announced and shown at the top.
