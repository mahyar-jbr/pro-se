/**
 * Free legal help: where to get the advice Pro Se can't give, as a directory of index cards, the
 * Duty Counsel line pulled out, Small Claims Court's own services under their name, and the crisis
 * line on a plain card with no picture near it.
 */
import { ExternalLink, MessageSquare, Phone } from "lucide-react";
import { ButtonAnchor } from "../../components/Button";
import { GuidePage } from "../../components/Guide";
import { CrisisNumbers, CrisisWords, WithIcon } from "../../components/notices";
import { CRISIS_LINE, LEGAL_HELP, PRODUCT_NAME, SMALL_CLAIMS_HELP, type LegalHelp } from "../../copy";

/** A directory of index cards, each service's name its link. */
function HelpList(props: { services: readonly LegalHelp[] }) {
  return (
    <ul className="help-list">
      {props.services.map((h) => (
        <li key={h.url} className="help-list__item">
          <a className="help-list__name" href={h.url} target="_blank" rel="noreferrer">
            <WithIcon words={h.name} icon={<ExternalLink aria-hidden="true" />} />
          </a>
          <span className="help-list__by">{h.by}</span>
          <p className="help-list__what">{h.what}</p>
        </li>
      ))}
    </ul>
  );
}

export function FreeLegalHelp() {
  return (
    <GuidePage
      title="Free legal help"
      lead={`${PRODUCT_NAME} can't give legal advice. These services can.`}
      art={{ src: "/art/scenes/help-desk", small: 1200, large: 2400, at: "50% 60%" }}
    >
      <HelpList services={LEGAL_HELP} />
      <p className="guide-pull">On your hearing day, you can also ask for Tenant Duty Counsel: free legal help at the hearing.</p>
      <section className="help-group" aria-labelledby="help-small-claims">
        <h2 className="guide__sub" id="help-small-claims">
          For Small Claims Court
        </h2>
        <HelpList services={SMALL_CLAIMS_HELP} />
      </section>
      <div className="guide-care" role="note">
        <CrisisWords text={CRISIS_LINE} />
        <div className="guide-care__ways">
          <ButtonAnchor variant="secondary" full href="tel:988" icon={<Phone className="sb-icon" />}>
            <CrisisNumbers>Call or text 9-8-8</CrisisNumbers>
          </ButtonAnchor>
          <ButtonAnchor variant="secondary" full href="sms:988" icon={<MessageSquare className="sb-icon" />}>
            <CrisisNumbers>Text 9-8-8</CrisisNumbers>
          </ButtonAnchor>
          <ButtonAnchor variant="secondary" full href="tel:911" icon={<Phone className="sb-icon" />}>
            <CrisisNumbers>Call 9-1-1</CrisisNumbers>
          </ButtonAnchor>
        </div>
      </div>
    </GuidePage>
  );
}
