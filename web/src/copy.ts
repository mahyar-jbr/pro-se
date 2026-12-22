/**
 * Copy that must appear word for word. Change it only with Mahyar's approval.
 * Copy shared with the backend (score caption, guest note) lives in api/contract.ts.
 */

/** Keep the product name together in displayed copy. */
export const PRODUCT_NAME = "Pro\u00A0Se";

/** On every screen. */
export const FOOTER_NOTE = `${PRODUCT_NAME} is a practice tool. It is not legal advice and not a lawyer.`;

/** Who it's for, right above the landing's two buttons (SB-129). */
export const WHO_FOR = "For people in Ontario, Canada, who are going to a hearing without a lawyer.";

/** Who you are in the sample case, on Before you start (SB-129). Each date stays whole at the end of a line. */
export const SAMPLE_ROLE = "You're playing Sam Rivera, a tenant whose apartment had no heat from November\u00A03 to December\u00A014.";

/** Minutes in a full round, as measured on the live app. When that changes, only this number does. */
const ROUND_MINUTES = 10;
/** How long a round takes and how to finish early, on Before you start (SB-129). */
export const ROUND_LENGTH = `A full round takes about ${ROUND_MINUTES}\u00A0minutes. After your first answer, you can end it early and still get a score.`;

/** Shown with the crisis card and on the Free legal help page. */
export const CRISIS_LINE =
  "If you're thinking about hurting yourself or you don't feel safe, call or text 9-8-8 any time. If you're in danger right now, call 9-1-1.";

/** Free legal help. Every link checked in a browser on Dec 7, 2026. */
export const LEGAL_HELP = [
  {
    name: "Community legal clinics",
    by: "Legal Aid Ontario",
    url: "https://www.legalaid.on.ca/legal-clinics/",
    what: "Find a legal clinic near you.",
  },
  {
    name: "Getting legal help",
    by: "Tribunals Ontario",
    url: "https://tribunalsontario.ca/en/supports-and-services/getting-legal-help/",
    what: "The Landlord and Tenant Board's own list of ways to get legal help.",
  },
  {
    name: "Law Society Referral Service",
    by: "Law Society of Ontario",
    url: "https://lso.ca/public-resources/finding-a-lawyer-or-paralegal/law-society-referral-service",
    what: "A free consultation of up to 30 minutes with a lawyer or paralegal.",
  },
  {
    name: "Steps to Justice",
    by: "CLEO",
    url: "https://stepstojustice.ca/legal-topic/housing-law/",
    what: "Plain-language answers to housing law questions.",
  },
  {
    name: "Landlord and Tenant Board",
    by: "Tribunals Ontario",
    url: "https://tribunalsontario.ca/ltb/",
    what: "Forms, rules and information about your hearing.",
  },
] as const;

/**
 * The one-time delete extension, when the hearing is after the 30-day delete
 * date (D40). Approved by Mahyar (D66). Said the same way on the consent
 * screen and in Your case data.
 */
export const DELETE_EXTENSION =
  "If your hearing is later, you can choose to keep it until the day after your hearing (60 days at most).";

/** When a case is deleted, said the same way on the consent screen and on My cases. */
export const DELETE_RULE = "Everything is deleted after 30 days, or right away when you tap Delete my case.";

/** The consent screen, before any upload. Shown for every new case. */
export const CONSENT_INTRO = "Before you upload:";
export const CONSENT_POINTS = [
  "Your files are private to your account. We use them only to build your timeline and run your practice hearing.",
  "Files are stored with AWS in the United States.",
  "Your files and practice answers go to Claude, an AI made by Anthropic, in the United States, to read them and run your practice. Anthropic doesn't use them to train its AI.",
  "Lines from the adjudicator and the landlord's representative go to Amazon Polly, AWS's voice service, in the United States, to be read aloud.",
  "Text that looks like an account or card number is hidden in what we save.",
  `${DELETE_RULE} ${DELETE_EXTENSION}`,
  "The AI never gives legal advice and never predicts how your hearing will go.",
] as const;
export const CONSENT_CHECKBOX = "I understand";

/** Shown before anyone uses the microphone. */
export const VOICE_NOTICE =
  "When your browser supports it, your speech is turned into text on your device. Otherwise your browser's speech service may process it. You can always type instead.";

/** The Day or night switch, in the footer and the round's More sheet (SB-73, D108). */
export const DAY_NIGHT = { label: "Day or night", day: "Day", night: "Night", device: "Same as device" } as const;

/** The hearing room's picture, named at night (SB-73, D108). */
export const ROOM_AT_NIGHT = "The hearing room at night.";
