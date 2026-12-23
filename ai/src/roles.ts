// The words the model's prompts use for a round's people and place, per case type (SB-104).
// The LTB T6 values give back the prompts exactly as they were before Small Claims, so T6
// rounds see no change. Lines users read come from the banks and guard.ts, not from here.
import type { CaseType } from "../../api/contract.ts";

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
  },
  SMALL_CLAIMS: {
    user: "plaintiff",
    adjudicator: "deputy judge",
    otherSide: "the defendant",
    event: "trial",
    setting: "a practice trial at Ontario's Small Claims Court",
    decider: "the judge",
    namesRule: "Name people the way the file does. Never say who the plaintiff or the defendant is unless the file does.",
  },
};

/** The roles for a case type, LTB T6's when the type is unknown. */
export function rolesFor(caseType: CaseType): Roles {
  return ROLES[caseType] ?? ROLES.LTB_T6;
}
