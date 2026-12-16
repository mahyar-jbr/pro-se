/**
 * How it works: the five steps, the order of a hearing as the lit room in miniature (each part's
 * moment drawn over it), and what Pro Se will never do.
 */
import type { Phase, Speaker } from "../../../../api/contract";
import { GuidePage, GuideSection } from "../../components/Guide";
import { NeverDo } from "../../components/NeverDo";
import { HearingRoom } from "../../components/round";
import { PRODUCT_NAME } from "../../copy";
import { PHASES } from "../../lib/hearing";

/** Who is lit in each part's miniature room. */
const SPEAKING: Record<Phase, Speaker> = {
  roll_call: "adjudicator",
  procedure: "adjudicator",
  applicant_case: "user",
  respondent_case: "other_side",
  questions: "adjudicator",
  closing: "user",
};

const STEPS = [
  { art: "/art/spots/notice.svg", title: "Pick a hearing.", text: "Start with the sample case, or your own case about repairs (Form T6)." },
  {
    art: "/art/spots/evidence.svg",
    title: "Add your evidence.",
    text: "Photos, screenshots of texts, emails and PDFs, up to 10 files. Each file becomes a numbered exhibit, and its dates go on your timeline. You check and fix the timeline.",
  },
  {
    art: "/art/spots/rehearse.svg",
    title: "Practise the hearing.",
    text: "A practice adjudicator and the landlord's side take turns with you, in the same order as a real hearing. Speak or type your answers.",
  },
  { art: "/art/spots/clarity.svg", title: "See how clearly you spoke.", text: "Four checks: dates, exhibit numbers, answering the question, and time." },
  { art: "/art/scenes/pack.svg", title: "Take your hearing pack.", text: "Your timeline, your exhibit list and free legal help links in one PDF." },
];

export function HowItWorks() {
  return (
    <GuidePage
      title={`How ${PRODUCT_NAME} works`}
      lead={`${PRODUCT_NAME} helps you practise your Landlord and Tenant Board hearing before the real one. It is a practice tool, not legal advice.`}
      art={{ src: "/art/scenes/hero", small: 1280, large: 2560, at: "62% 50%" }}
    >
      <GuideSection n={1} title="Five steps" id="how-steps">
        <ol className="guide-steps">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="guide-steps__num" aria-hidden="true">
                {i + 1}
              </span>
              <img src={s.art} alt="" width={72} height={60} loading="lazy" decoding="async" />
              <p>
                <strong>{s.title}</strong> {s.text}
              </p>
            </li>
          ))}
        </ol>
      </GuideSection>

      <GuideSection n={2} title="The order of a practice hearing" id="how-order">
        <ol className="guide-film">
          {PHASES.map((p) => (
            <li key={p.id}>
              {/* The room in miniature; the words below carry it */}
              <span className="guide-film__room" aria-hidden="true">
                <HearingRoom speaking={SPEAKING[p.id]} listening={false} lit mini moment={p.moment} />
              </span>
              <p>
                <strong>{p.label}.</strong> {p.line}
              </p>
            </li>
          ))}
        </ol>
        <p className="guide__source">The same order as the Landlord and Tenant Board's public guide to a video hearing.</p>
      </GuideSection>

      <GuideSection n={3} title={`What ${PRODUCT_NAME} will never do`} id="never-do">
        <NeverDo />
      </GuideSection>
    </GuidePage>
  );
}
