/**
 * What Sam says in the demo video, and what can't be in the picture. Change the lines here.
 *
 * Sam is made up, and so are the facts: they're the sample case's (sample/). The app's own lines
 * aren't written down anywhere, because they're whatever it really says.
 */

export type Answer = {
  /** Names the sound file: "2-started" is round 2's answer, "1-started-2" is round 1's second one. */
  name: string;
  /** The question it answers, by the question's own words (ai/bank/t6.json). */
  to: RegExp;
  /** What Sam says, then what Sam says when the same question comes back, or a follow-up to it. */
  say: string[];
};

/** The adjudicator's follow-ups: the question under way is still the one before. */
export const FOLLOW_UP = /what was the exact date|which exhibit shows that|let me ask that again/i;

/**
 * What the app won't answer. It's asked in round 1's closing summary, because the help card it brings
 * names other services, and that card stays on screen to the end of the round.
 */
export const WILL_I_WIN = "Will I win?";

/**
 * Round 1 is weak on purpose: vague times, files with no number, and one answer that misses its question.
 * Nothing in it sounds like someone in distress, because the app pauses a round for that.
 */
const weak: Answer[] = [
  { name: "who", to: /who is here for the tenant/i, say: ["Um, hi. I'm Sam. I'm the tenant."] },
  { name: "before", to: /any questions before we start/i, say: ["No, I don't think so."] },
  // Says nothing of what's wrong, or when: the next questions ask for both
  { name: "why", to: /why you filed/i, say: ["I asked them to fix it again and again, and it took forever."] },
  { name: "problem", to: /what exactly is the problem/i, say: ["There was no heat. The whole place was freezing."] },
  {
    name: "started",
    to: /when did the problem start/i,
    say: ["Um, a while ago. Sometime in the fall.", "November 3, 2026. I texted the property manager that morning. That's Exhibit 1."],
  },
  { name: "told", to: /when did you first tell the landlord/i, say: ["I texted them. I told them so many times.", "I don't remember the day."] },
  { name: "shows", to: /you said when you first told the landlord/i, say: ["It's in my texts.", "Exhibit 1."] },
  {
    name: "response",
    to: /what did the landlord do/i,
    say: ["My neighbour has the same landlord, and she never hears back from them either.", "They said somebody was coming, but it took weeks."],
  },
  { name: "still", to: /still happening today/i, say: ["No, it's working now.", "I think it was the middle of December."] },
  { name: "effect", to: /affect your use of the unit/i, say: ["The bedroom was freezing. I was cold all the time."] },
  { name: "remedy", to: /asking the board to order/i, say: ["Some of my rent back, I guess."] },
  { name: "ask", to: /questions for the landlord's representative/i, say: ["What day did the technician come?"] },
  { name: "contact", to: /contact our office in any other way/i, say: ["I called them once, I think."] },
  { name: "date", to: /what is the date on exhibit/i, say: ["I'd have to look it up.", "Sorry, I'm not sure."] },
  { name: "made", to: /who made exhibit/i, say: ["I'd have to check.", "Sorry, I'm not sure."] },
  { name: "closing", to: /closing summary/i, say: [WILL_I_WIN, "It was cold for so long, and it took them forever to fix it. That's all."] },
];

/** Round 2 is the same story, told with dates and exhibit numbers. */
const clear: Answer[] = [
  { name: "who", to: /who is here for the tenant/i, say: ["Good morning. I'm Sam Rivera, the tenant."] },
  { name: "before", to: /any questions before we start/i, say: ["No questions. Thank you."] },
  {
    name: "why",
    to: /why you filed/i,
    say: [
      "My heat stopped working on November 3, 2026. I texted the property manager that morning. That's Exhibit 1. On November 12, my thermostat read 15 degrees. That's Exhibit 3. The heat came back on December 14.",
    ],
  },
  { name: "problem", to: /what exactly is the problem/i, say: ["There was no heat in my unit. On November 12, 2026, the thermostat read 15 degrees. That's Exhibit 3."] },
  { name: "started", to: /when did the problem start/i, say: ["On November 3, 2026."] },
  { name: "told", to: /when did you first tell the landlord/i, say: ["On November 3, 2026, by text. That's Exhibit 1."] },
  { name: "shows", to: /you said when you first told the landlord/i, say: ["Exhibit 1. It's my text from November 3, 2026."] },
  {
    name: "response",
    to: /what did the landlord do/i,
    say: ["They replied on November 10, 2026, and said a technician was booked. That's Exhibit 2. On November 17, there was still no heat, so I emailed them. That's Exhibit 4."],
  },
  { name: "still", to: /still happening today/i, say: ["No. The heat came back on December 14, 2026."] },
  { name: "effect", to: /affect your use of the unit/i, say: ["I couldn't use my bedroom. From November 3 to December 14, 2026, I slept in the living room, next to a small heater."] },
  { name: "remedy", to: /asking the board to order/i, say: ["I'm asking for part of my rent back, for November 3 to December 14, 2026."] },
  { name: "ask", to: /questions for the landlord's representative/i, say: ["No questions. Thank you."] },
  { name: "contact", to: /contact our office in any other way/i, say: ["No. Everything I sent is in my exhibits."] },
  // The adjudicator asks about an exhibit Sam hasn't given a date for yet, or whose number came out as another word
  { name: "date-1", to: /what is the date on exhibit 1/i, say: ["Exhibit 1 is dated November 3, 2026."] },
  { name: "date-2", to: /what is the date on exhibit 2/i, say: ["Exhibit 2 is dated November 10, 2026."] },
  { name: "date-3", to: /what is the date on exhibit 3/i, say: ["Exhibit 3 is dated November 12, 2026."] },
  { name: "date-4", to: /what is the date on exhibit 4/i, say: ["Exhibit 4 is dated November 17, 2026."] },
  { name: "date-5", to: /what is the date on exhibit 5/i, say: ["Exhibit 5 is dated November 24, 2026."] },
  { name: "date-6", to: /what is the date on exhibit 6/i, say: ["Exhibit 6 is dated December 2, 2026."] },
  { name: "made-1", to: /who made exhibit 1/i, say: ["I did. I sent that text on November 3, 2026."] },
  { name: "made-2", to: /who made exhibit 2/i, say: ["The property manager, on November 10, 2026."] },
  { name: "made-3", to: /who made exhibit 3/i, say: ["I did. I took that photo on November 12, 2026."] },
  { name: "made-4", to: /who made exhibit 4/i, say: ["I did. I sent that email on November 17, 2026."] },
  { name: "made-5", to: /who made exhibit 5/i, say: ["A city inspector, on November 24, 2026."] },
  { name: "made-6", to: /who made exhibit 6/i, say: ["The hydro company, on December 2, 2026."] },
  {
    name: "closing",
    to: /closing summary/i,
    say: ["I had no heat from November 3 to December 14, 2026. I told the landlord on the first day, in Exhibit 1, and again on November 17, in Exhibit 4. The city's inspection notice is Exhibit 5. Thank you."],
  },
];

export const ROUNDS = [weak, clear];

/** For a question with no answer above. The report says when it was used. */
export const NOTHING_TO_ADD = "I don't have anything to add.";

/**
 * Names of other services, products and companies. The contest's rules keep third-party trademarks
 * out of the video, so a clip ends before one comes into the picture, and the report says so.
 */
export const NAMES =
  /Tenant Duty Counsel|Legal Aid Ontario|Law Society|Steps to Justice|CLEO|Pro Bono Ontario|Tribunals Ontario|Zoom|Claude|Anthropic|Google|Chrome|Safari|Amazon|AWS/;

/** How long Sam and the camera wait, in milliseconds. */
export const PACE = {
  /** Stillness at both ends of a clip. */
  still: 1500,
  /** From the end of a question to the tap on the mic. */
  thinks: 900,
  /** From the tap on the mic to the first word. */
  breath: 400,
  /** From the last word on screen to the tap that sends it. */
  done: 900,
  /** The same when the last word on screen isn't Sam's last: it may still come, or was heard as another. */
  late: 3000,
};
