// The words the model's prompts use for a round's people and place, per case type (SB-104).
// Lines users read come from the banks and guard.ts, not from here.
import type { CaseType } from "../../api/contract.ts";

/** Someone's name in a prompt, and the same as an owner: "the landlord", "the landlord's". */
export type Named = { name: string; own: string };

export type Roles = {
  /** The person practising: "tenant". */
  user: string;
  /** Who asks the questions: "adjudicator". */
  adjudicator: string;
  /** The other side, as the model plays it: "the landlord's representative". */
  otherSide: string;
  /** "hearing" or "trial". */
  event: string;
  /** Where the round happens, after "in": "a practice hearing at Ontario's Landlord and Tenant Board". */
  setting: string;
  /** Who decides in a real case: "the Board". */
  decider: string;
  /** A rule for positions that put blame on the user, when the bank has such positions. */
  positionRule?: string;
  /** Who "we" or "I" is when the other side speaks, and what a timeline may call each side (SB-131). */
  side: Named & { about: string };
  /** How the other side speaks of themselves, in the prompt that writes their answer. */
  self: string;
  /** The records the other side would have to check: "our records", as in the bank's own line. */
  records: string;
  /** What an event has to say for its date to be when the other side was first told (SB-131). */
  told: string;
  /** How the evidence reader names people, when a file can leave out who is who (SB-139). */
  namesRule?: string;
};

export const ROLES: Record<CaseType, Roles> = {
  LTB_T6: {
    user: "tenant",
    adjudicator: "adjudicator",
    otherSide: "the landlord's representative",
    event: "hearing",
    setting: "a practice hearing at Ontario's Landlord and Tenant Board",
    decider: "the Board",
    positionRule: "Pick a position that blames the tenant only if the facts mention damage the tenant could have caused.",
    side: {
      name: "the landlord's side",
      own: "the landlord's",
      about: "The landlord's side is the landlord and anyone who works for them, such as a property manager, a building manager, a superintendent or a handyman. The resident or the occupant is the tenant.",
    },
    self: "we and our for the landlord's side",
    records: "our records",
    told: "the tenant told the landlord, or someone who works for the landlord, about the problem",
  },
  SMALL_CLAIMS: {
    user: "plaintiff",
    adjudicator: "deputy judge",
    otherSide: "the defendant",
    event: "trial",
    setting: "a practice trial at Ontario's Small Claims Court",
    decider: "the judge",
    side: {
      name: "the defendant",
      own: "the defendant's",
      about: "The client, the customer, the contractor, the shop and the like may be either side: go by what the case is about.",
    },
    self: "I and my for yourself, also where a line calls you the owner, the shop or the like,",
    records: "my records",
    told: "the plaintiff raised the dispute with the defendant, as in a complaint or a request for money, a refund or a repair",
    namesRule: "Name people the way the file does. Never say who the plaintiff or the defendant is unless the file does.",
  },
};

/** The roles for a case type, LTB T6's when the type is unknown. */
export function rolesFor(caseType: CaseType): Roles {
  return ROLES[caseType] ?? ROLES.LTB_T6;
}
