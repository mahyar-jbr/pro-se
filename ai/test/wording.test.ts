// Tests for matching a quick note with the full sentence that retells it (SB-131). People write their own
// timelines, so "didnt", "$1500" and "2 traps" have to count as "did not", "$1,500" and "two traps", or
// the other side says it would have to check something the case does answer.
import { describe, expect, it } from "vitest";
import { addedTo } from "../src/on-file.ts";
import { stem } from "../src/wording.ts";

/** What an answer about May 4 adds to that day's note. */
const added = (answer: string, note: string) => addedTo(`${answer} on May 4, 2026.`, [{ text: note, date: "2026-05-04" }]);

describe("the same thing, written another way", () => {
  it.each([
    // amounts and numbers
    ["You paid a $1,500 deposit", "Paid $1500 deposit"],
    ["You paid a $1500 deposit", "Paid $1,500.00 deposit"],
    ["You paid a deposit of $1,500", "Paid a deposit of 1500 dollars"],
    ["You paid $1,500", "paid 1500"],
    ["You paid $65 for a filter", "Paid $ 65 for a filter"],
    ["You paid $40 for a trap", "Paid 40 dollars for a trap"],
    ["We put down two traps", "Put down 2 traps"],
    ["We put down 2 traps", "Put down two traps"],
    ["I booked it for sixty-five people", "Booked for 65 people"],
    ["The rent went up 3 percent", "Rent went up 3%"],
    // times and temperatures
    ["You texted at 7:42 a.m.", "Texted at 7:42 AM"],
    ["You called at 7:00 AM", "Called at 7am"],
    ["The heat was back on at 6 p.m.", "heat back on 6pm"],
    ["It was 14°C inside", "It was 14 degrees inside"],
    ["The unit was at 14 degrees Celsius", "Apt was 14 C"],
    // no apostrophes, short forms and spelling
    ["We didn't answer", "didnt answer"],
    ["We didn’t answer", "didnt answer"],
    ["We will not fix it", "They wont fix it"],
    ["We said we will call someone", "said theyll call someone"],
    ["Your daughter's bike was gone", "daughters bike gone"],
    ["We couldn't come", "They cant come"],
    ["There was mould in the bathroom", "Theres mold in bathroom"],
    ["I said they would be in your email", "said theyd be in my email"],
    ["The cheque bounced", "Check bounced"],
    ["The grey colour was wrong", "Gray color is wrong"],
    ["You met us at the community centre", "Met them at community center"],
    ["Apartment 4 had no heat", "Apt 4 had no heat"],
    ["You e-mailed photos", "emailed pics"],
    ["You sent an e-transfer of $300", "Etransferred $300"],
    ["You sent us an email", "E-mailed the landlord"],
    ["He said he will call someone", "he said ill call someone"],
    ["He said he's busy", "he said hes busy"],
    ["You said you'd call back", "said id call back"],
    ["He said he would come on Friday", "said hed come fri"],
    ["He said he'd look at it on Saturday", "said hed look at it sat"],
    ["You came without a key", "came w/o a key"],
    ["The air conditioner died", "a/c died"],
    ["Your air conditioning was off", "ac off"],
    // more words for the same thing
    ["You paid me a $4,000 deposit", "gave him 4000 deposit"],
    ["I paid you $300", "Defendant sent an e-transfer of $300"],
    ["You paid $650 for the laptop", "Bought the laptop for $650"],
    ["I sold you the laptop", "Bought the laptop"],
    ["We attended", "he came"],
    ["We said we would not pay for it", "he said hes not paying for it"],
    ["He said he would look at it", "Landlord said he is going to look at it"],
    ["The power came back on", "Power back on"],
    ["The power was restored", "Power back on"],
    ["The mould came back", "Mold back"],
    ["The heat came back", "The heat works again"],
    ["The heat was restored", "heat on again"],
    ["The hot water was working again", "Hot water restored"],
    ["You told the super about the problem", "told super"],
    ["We said it would take two weeks", "Said 2 weeks"],
    ["We said it'd be two weeks", "Said 2 weeks"],
    ["According to your texts with him, he said use bleach", "he said use bleach, according to texts"],
    ["You picked her up, and she was limping", "picked her up, limping"],
    ["The man on the phone said two hours", "guy on phone said 2 hrs"],
    // verbs in another form
    ["We cancelled the visit", "They cancel the visit"],
    ["I agreed to pay half and owed $900", "Agrees to pay half, owes $900"],
    ["We tied the railing with rope", "Ties the railing with rope"],
    ["The lamp caught fire", "Lamp catches fire"],
  ])("%j says nothing new for %j", (answer, note) => expect(added(answer, note)).toEqual([]));

  it.each([
    ["You paid a $1,550 deposit", "Paid $1500 deposit", ["$1550"]],
    ["You paid $1,500", "Paid $1,500.50", ["$1500"]],
    ["You paid $1,500 for a trap", "Paid $15 for a trap", ["$1500"]],
    ["You waited 3 days", "Waited 3 weeks", ["days"]],
    ["You called at 7 PM", "Called at 7 am", ["pm"]],
    ["You called fifteen times", "Called at 10:15", ["15", "times"]],
    ["The rent went up $3", "Rent went up 3%", ["$3"]],
    ["You sent a letter", "Wrote a letter", ["sent"]],
    ["You messaged me 4 times, and no tickets were sent", "no tickets. messaged 4 times", ["sent"]],
    ["We turned the heat off", "Turned the heat on", ["off"]],
    ["You paid me $900", "Gave him a quote for $900", ["paid"]],
    ["You paid me $1,100", "Sent a letter asking for $1,100", ["paid"]],
    ["You came home", "Stayed home", ["came"]],
    ["The heat came back", "The heat works", ["back"]],
    ["We would fix it", "Asked them to fix it, heat not working", ["would"]],
    ["He came on Saturday", "sat on the stairs, he came", ["saturday"]],
    ["We posted a notice on the door", "Notice on the door", ["posted"]],
    ["You called him", "Called the office", ["him"]],
  ])("%j adds to %j", (answer, note, more) => expect(added(answer, note)).toEqual(more));

  it("counts \"the same day\" as the date, and nothing else about days", () => {
    expect(added("The heat came back the same day,", "Heat came back")).toEqual([]);
    expect(added("The heat came back the next day,", "Heat came back")).toEqual(["next", "day"]);
  });
});

describe("a word in any form", () => {
  it.each([
    ..."add adds added adding|stop stops stopped stopping|call calls called calling|die dies died dying|use uses used using|replace replaces replaced replacing".split("|"),
    ..."reply replies replied replying|miss misses missed missing|sue sues sued suing|come comes came coming attend attends attended attending".split("|"),
    // as people type it on a phone
    ..."people ppl|building bldg|basement bsmt|room rooms rm|bedroom bdrm|bathroom bthrm|maintenance maint|technician tech|because bc cuz".split("|"),
    ..."month mth|year years yr yrs|weekend wknd|tomorrow tmrw|monday mon|tuesday tue tues|wednesday wed|thursday thu thur thurs|friday fri|sunday sun".split("|"),
  ])("%s", (forms) => expect(new Set(forms.split(" ").map(stem)).size).toBe(1));

  it("keeps different words apart", () => {
    const words = "paid sent told bought broke fixed fell filed left lost off of on in".split(" ");
    expect(new Set(words.map(stem)).size).toBe(words.length);
  });
});
