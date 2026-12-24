/**
 * Privacy: what we keep, where, for how long, and how it's protected. A ruler shows how long things
 * are kept, for the eye only: the list under it says it all in words.
 */
import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router";
import { Calendar, CircleCheck, Cpu, EyeOff, FileText, Image, Mic, Trash2, Volume2 } from "lucide-react";
import { GuidePage, GuideSection } from "../../components/Guide";
import { PRODUCT_NAME } from "../../copy";

const KEEP = [
  {
    term: "Your files",
    text: "Photos, screenshots and PDFs you upload. Kept in private storage with AWS in the United States for 30 days, or until you delete the case.",
  },
  {
    term: "What we read from them",
    text: "The text read from your files, your timeline and your practice answers. Same place, same 30 days, or until you delete the case.",
  },
  { term: "The sample case", text: "Your practice answers on the sample case are deleted after 24 hours." },
  {
    term: "Anonymous numbers",
    text: `Round numbers, Clarity scores and survey answers, with no name or case attached. We keep these to report how well ${PRODUCT_NAME} works.`,
  },
];

/** How we protect it. `wide`: the longest, the one people most need, runs across both columns on a laptop. */
const PROTECT: { icon: ReactNode; title: string; text: string; wide?: boolean }[] = [
  { icon: <CircleCheck className="sb-icon" />, title: "You agree first.", text: `Before any upload, ${PRODUCT_NAME} explains all of this and you tick "I understand".` },
  {
    icon: <EyeOff className="sb-icon" />,
    title: "Numbers are hidden.",
    text: "Text that looks like a SIN, a card number or a bank account number is replaced with [hidden] before we save it.",
  },
  { icon: <Image className="sb-icon" />, title: "Photos are shrunk.", text: "Your browser makes photos smaller before upload, which also removes location data." },
  {
    icon: <Calendar className="sb-icon" />,
    title: "A later hearing?",
    text: "If your hearing is after the delete date, you can choose once to keep your case until the day after the hearing, 60 days at most.",
  },
  {
    icon: <Mic className="sb-icon" />,
    title: "Your voice.",
    text: "When your browser supports it, your speech is turned into text on your device. Otherwise your browser's speech service may process it. In Chrome on a computer, the page also reads how loud you are, to find your pauses. It keeps no sound. You can always type instead.",
  },
  { icon: <Trash2 className="sb-icon" />, title: "Delete my case", text: "removes your files and everything saved about the case right away." },
  {
    icon: <FileText className="sb-icon" />,
    title: "No transcripts in our logs.",
    text: "We log timings and counts, never what you say or write.",
  },
  {
    icon: <Volume2 className="sb-icon" />,
    title: "Spoken replies.",
    text: "When the practice adjudicator or deputy judge and the other side speak, Amazon Polly, AWS's voice service, turns their lines into speech in the United States. Those lines can include details from your case, such as names, dates and your address. AWS says it may keep them to run and improve its AI services.",
  },
  {
    icon: <Cpu className="sb-icon" />,
    title: "The AI.",
    wide: true,
    text: `${PRODUCT_NAME}'s AI is Claude, made by Anthropic. To read your files and run your practice, we send them and your answers to Anthropic, which processes them in the United States. Anthropic says it doesn't keep them after it answers, unless its safety checks flag something, and doesn't use them to train its AI.`,
  },
];

/** How long things are kept, on a ruler: decoration only. */
const MARKS = [
  { at: 1.7, when: "24 hours", what: "The sample case" },
  { at: 50, when: "30 days", what: "Your files" },
  { at: 100, when: "60 days at most", what: "A later hearing?" },
];

export function Privacy() {
  return (
    <GuidePage title="Privacy" lead={`What ${PRODUCT_NAME} keeps, where, and for how long.`} art={{ src: "/art/scenes/binder-lock", small: 1200, large: 2400, at: "50% 70%" }}>
      <GuideSection n={1} title="What we keep" id="privacy-keep">
        <div className="guide-keep" aria-hidden="true">
          <div className="guide-keep__line" />
          {MARKS.map((m, i) => (
            <span
              key={m.when}
              className={i === MARKS.length - 1 ? "guide-keep__mark guide-keep__mark--end" : "guide-keep__mark"}
              style={{ ["--sb-p" as string]: m.at } as CSSProperties}
            >
              <b>{m.when}</b>
              <i>{m.what}</i>
            </span>
          ))}
        </div>
        <dl className="keep-list">
          {KEEP.map((k) => (
            <div key={k.term} className="keep-list__item">
              <dt>{k.term}</dt>
              <dd>{k.text}</dd>
            </div>
          ))}
        </dl>
      </GuideSection>

      <GuideSection n={2} title="How we protect it" id="privacy-protect">
        <ul className="rules guide-protect">
          {PROTECT.map((p) => (
            <li key={p.title} className={p.wide ? "guide-protect__wide" : undefined}>
              <span className="guide-protect__ic" aria-hidden="true">
                {p.icon}
              </span>
              <p>
                <strong>{p.title}</strong> {p.text}
              </p>
            </li>
          ))}
        </ul>
      </GuideSection>
      <p className="guide__end">
        Questions about your case itself? See <Link to="/free-legal-help">free legal help</Link>.
      </p>
    </GuidePage>
  );
}
