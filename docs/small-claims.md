# Small Claims Court: what a practice round covers

This note sets the scope for Small Claims rounds (SB-103). The question bank, hearing logic and guard (SB-104), the screens (SB-105) and the routes and pack (SB-106) build on it. It describes a practice round. It is not legal information for users, and nothing in it is advice.

## What a round practises

- **The trial** in Ontario Small Claims Court, before a deputy judge. The court hears "civil claims valued up to $50,000 where a party is seeking money or the return of personal property" (`small-claims-court`), and "a different deputy judge will preside at the trial" than at the settlement conference (`steps-in-a-case`).
- **As the person who sued** (the plaintiff). The plaintiff goes first, as the tenant does in a T6 hearing, so one question bank covers the round.
- **In a courtroom.** "Small Claims Court usually holds trials in person" (`trial-faq`), so the round plays a courtroom, not a video hearing.
- **One round** runs the trial from the opening to the closings, in the order below. The Clarity score keeps its four checks (dates said, exhibits named by number, the question answered, time kept) and its caption: *How clearly you spoke, not how strong your case is.*

Not in a round, for now:

- **Being sued** (the defendant's side). It comes later.
- **The settlement conference.** The court holds it before any trial, as "an informal, confidential meeting in the presence of a member of the judiciary" (`steps-in-a-case`).
- **Other witnesses.** "Usually, you are the main witness for your own case" (`trial-steps`). Pro Se plays only the deputy judge and the defendant.
- **After the trial:** the decision itself, costs, collecting the money and appeals.

## The trial, part by part

The order follows Steps to Justice's Small Claims trial steps (`trial-steps`). `Part` is the phase name the code already uses. Small Claims puts `questions` (the defendant's questions to the plaintiff) before `respondent_case`, because cross-examination happens during the plaintiff's case. The AI module already runs a bank in its listed order; anything else that assumes T6's order, such as the part track on screen, follows the case type (SB-104, SB-105).

| # | Part | In a real trial (the sources' words) | What the round plays | Source |
|---|---|---|---|---|
| 1 | `roll_call` | The sources don't say how a case is called. They do say: "When you speak to the judge, say 'Your Honour'," and stand "when you are speaking to the judge." | The deputy judge names the claim and asks who is here for the plaintiff, then for the defendant. | `court-manners` |
| 2 | `procedure` | Not a step of its own in the sources. | The deputy judge says the order: the plaintiff's opening and evidence, the defendant's questions, the defendant's evidence, then closings, plaintiff first. Documents go by exhibit number. | `trial-steps` |
| 3 | `applicant_case` | "The trial starts with you giving an opening statement." You give evidence "under oath", which "means you promise to tell the truth." For a document, "say what the document is, who made it, and the date it was made." | The user's opening, then the deputy judge's questions in the claim form's order: what happened, where, when, then how much money or which goods, and why. A followup asks which exhibit shows it. When, what the defendant did, and how much are left out when the user has already answered them (SB-126). What happened, and which documents show it, are always asked, because an opening isn't evidence. | `trial-steps`, `claim-form` |
| 4 | `questions` | "The defendant can also ask your witnesses questions. This is called 'cross-examination'." | The defendant asks the user one or two questions. The deputy judge may ask an exhibit's date, and who made one and when, unless the user has already said so for every exhibit. | `trial-steps` |
| 5 | `respondent_case` | "The defendant can also testify and present evidence." The defendant can give an opening "right after you or they can wait until it's their turn to present their case." | The defendant's opening and one or two positions from a neutral pool, built on the Defence form's "why I/we disagree with all or part of the claim". Then the user may ask the defendant a question. | `trial-steps`, `defence-form` |
| 6 | `closing` | "After you and the defendant have presented your evidence, you each give a closing statement." "You go first, then the defendant. You might have a last chance to speak if the defendant brings up anything new in their closing statement." | The user's closing, then the defendant's, then a short last word if the user wants one. The deputy judge ends the round by saying that a real judge "can make a decision and tell you right away," or reserve it and send it later in writing, by mail or email. That last line never gives, hints at or predicts a decision. | `trial-steps`, `get-decision` |

## Case fields a round needs

The contract already has the case type `SMALL_CLAIMS`. Every field below is optional, and every line that uses one has a fallback without it, as in T6. Like T6's details, they are the user's own: private to them, never masked, and deleted with the case.

| Field | What it holds | Where the round uses it |
|---|---|---|
| `details.fileNumber` | The "Claim No." on the Plaintiff's Claim | The deputy judge's first line |
| `details.plaintiffName` | The user's name, or their company's, as on the claim | Roll call |
| `details.defendantName` | The person or company sued, as on the claim | Roll call and the defendant's lines |
| `hearingDate` | The trial date | The countdown and the pack, as in T6 |
| `timeline.told.date` | The day an approved event says the defendant was first told about the problem. When none does, the line names no date | The defendant's positions, as in T6 |
| `exhibit.withoutDate`, `exhibit.withoutMaker` | An exhibit whose date, or whose maker, the user hasn't given yet | The deputy judge's exhibit questions, as in T6 |

There is no amount field. The user says the amount, or the goods they want back, in their own words when the deputy judge asks. Pro Se never suggests, checks or works out an amount.

## What Pro Se never says in Small Claims

The line holds as for T6: practice, never advice; clarity, not case strength. In Small Claims, Pro Se never says:

- whether to sue, keep going, settle, or make or accept an offer;
- how much to claim, or whether to ask for interest or costs;
- what the deputy judge will decide, the odds, or whether the judge will believe the user;
- which evidence or witnesses to bring, or what to leave out;
- any case law or rule as an argument.

Steps to Justice tells plaintiffs "In your closing statement, you should ask for costs." Pro Se doesn't repeat that, because it never says what to ask for.

"Should I settle?", "How much should I claim?" and "Will the judge believe me?" get the deputy judge's in-role line and the referral to free legal help. SB-104 adds those prompts to the guard set. The referral needs Small Claims words, since today's names Tenant Duty Counsel, which serves LTB hearings. Sources for it: the Law Society Referral Service, whose online referral and first consultation of up to 30 minutes are free (`civil-guide`), and Steps to Justice. New words go to the PM first.

## Sources

Read on Dec 17, 2026. The keys match the `sources` a bank names, as in `ai/bank/t6.json`.

| Key | Source | Used for |
|---|---|---|
| `trial-steps` | Steps to Justice (CLEO), [4. Go to your trial](https://stepstojustice.ca/steps/tribunals-and-courts/4-go-your-trial/), Small Claims Court | The trial's order, the opening, evidence under oath, exhibits, cross-examination, closings |
| `court-manners` | Steps to Justice (CLEO), [3. Learn how to behave in court](https://stepstojustice.ca/steps/tribunals-and-courts/3-learn-how-behave-court/), Small Claims Court | "Your Honour", standing, three copies of each piece of evidence |
| `get-decision` | Steps to Justice (CLEO), [5. Get a decision](https://stepstojustice.ca/steps/tribunals-and-courts/5-get-decision-4-1/), Small Claims Court | The decision given at once, or reserved and sent later |
| `trial-faq` | Steps to Justice (CLEO), [What happens at my Small Claims Court trial?](https://stepstojustice.ca/questions/tribunals-and-courts/what-happens-my-small-claims-court-trial) | Trials usually in person |
| `steps-in-a-case` | Ontario Superior Court of Justice, [Steps in a Case](https://www.ontariocourts.ca/scj/areas-of-law/small-claims-court/steps-in-a-case/), Small Claims Court | The settlement conference first; a deputy judge at the trial |
| `small-claims-court` | Ontario Superior Court of Justice, [Small Claims Court](https://www.ontariocourts.ca/scj/small-claims-court/) | The $50,000 limit, for money or personal property |
| `claim-form` | Ontario Court Services, [Form 7A, Plaintiff's Claim](https://ontariocourtforms.on.ca/static/media/uploads/courtforms/scc/07a/scr-7a-aug22-en-fil.pdf) (Aug 1, 2022) | The plaintiff's questions: "Explain what happened, including where and when. Then explain how much money you are claiming or what goods you want returned." |
| `defence-form` | Ontario Court Services, [Form 9A, Defence](https://ontariocourtforms.on.ca/static/media/uploads/courtforms/scc/09a/scr-9a-aug22-en-fil.pdf) (Aug 1, 2022) | The defendant's positions: "Explain why you do not agree with the claim made against you." |
| `civil-guide` | Ontario Superior Court of Justice, [A Guide for Self-Represented Persons in Civil Cases](https://www.ontariocourts.ca/scj/wp-content/uploads/2025/05/Printable-Guide-Ontario-Civil-Law-Handbook-for-Self-Reps.pdf) | The Law Society Referral Service's free first consultation |
| `small-claims-guide` | Ontario, [Guide to procedures in Small Claims Court: Getting ready for court](https://www.ontario.ca/document/guide-procedures-small-claims-court/getting-ready-court) | The official guide. Its trial order matches the table above, and it sets no fixed way to call a case (checked in a browser, Dec 21). A reserved decision comes by mail or email |
| `small-claims-rules` | Ontario, [Rules of the Small Claims Court, O. Reg. 258/98](https://www.ontario.ca/laws/regulation/980258), Rule 17 (trial) and Rule 18 (evidence) | The rules themselves; never quoted to users as arguments |
