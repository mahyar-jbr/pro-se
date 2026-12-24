/**
 * The Clarity score: the card with the number, the caption and the ruler; the four checks; and the
 * notes for next time. It shows delivery only, never case strength. On a laptop the card is the
 * binder's left page and the checks and notes open the right one; on a phone they follow the card.
 */
import { useId, type CSSProperties } from "react";
import type { ScoreRes } from "../../../api/contract";
import { CLARITY_CHECKS as CHECKS } from "../lib/hearing";
import { Marked } from "./round";

const clamp = (n: number, max: number) => Math.max(0, Math.min(max, Math.round(n)));

/** Five cells of five points each: the number, drawn. Decorative; the points are said in words. */
function Meter(props: { value: number; max: number; row: number }) {
  const value = Math.max(0, Math.min(props.max, props.value));
  const per = props.max / 5;
  return (
    <span className="sb-meter" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} className="sb-meter__cell">
          <span
            className="sb-meter__fill"
            // Cells fill in turn when the score arrives, row by row
            style={{ width: `${Math.max(0, Math.min(1, (value - i * per) / per)) * 100}%`, ["--sb-i" as string]: props.row * 5 + i }}
          />
        </span>
      ))}
    </span>
  );
}

/** Every second point a tick, every tenth a long one: a ruler's edge, drawn once for every score. */
const TICKS = Array.from({ length: 51 }, (_, i) => i * 2).map((x) => {
  const major = x % 10 === 0;
  return <line key={x} x1={x} x2={x} y1={0} y2={major ? 18 : 9} className={major ? "sb-ruler__tick sb-ruler__tick--major" : "sb-ruler__tick"} />;
});

/** The reveal's stages, on one clock for the whole page: the caption, then the checks and the ruler, the number last. */
export type RevealStage = "a" | "b" | "c" | "d";

/**
 * A ruler from 0 to 100: an ink bar along it up to this round's score, a solid pointer over it,
 * and a hollow one where the last round landed. No grade and no color. While the reveal plays, the
 * ink travels from the last round's place (or 0), halfway at stage b and all the way at c.
 */
function Ruler(props: { value: number; previous: number | null; round: number; stage?: RevealStage }) {
  const v = clamp(props.value, 100);
  const p = props.previous === null ? null : clamp(props.previous, 100);
  const from = p ?? 0;
  const shown = props.stage === "a" ? from : props.stage === "b" ? from + (v - from) / 2 : v;
  const label = `${v} out of 100${p !== null ? `, ${v >= p ? `up ${v - p}` : `down ${p - v}`} from round ${props.round - 1}` : ""}`;
  const at = (n: number) => ({ ["--sb-p" as string]: n }) as CSSProperties;
  return (
    <div className="sb-ruler" role="img" aria-label={label} style={{ ["--sb-v" as string]: v, ["--sb-show" as string]: shown } as CSSProperties}>
      {p !== null && p !== v && (
        <>
          <span className="sb-ruler__ghost-label" style={at(p)}>{`Round ${props.round - 1}`}</span>
          <span className="sb-ruler__ghost" style={at(p)} />
        </>
      )}
      <span className="sb-ruler__mark" style={at(v)} />
      <div className="sb-ruler__body">
        <svg className="sb-ruler__ticks" viewBox="0 0 100 18" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          {TICKS}
        </svg>
        <span className="sb-ruler__ink" />
      </div>
      <div className="sb-ruler__scale" aria-hidden="true">
        {[0, 25, 50, 75, 100].map((n) => (
          <span key={n} style={{ left: `${n}%` }}>
            {n}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * The score card. Delivery only: never strength, odds, readiness or an outcome. The caption
 * always shows, word for word.
 */
export function ClarityCard(props: {
  score: ScoreRes;
  /** Labels the card; the checks list shares it. */
  titleId?: string;
  /** This round's number, for the ruler. */
  round?: number;
  /** The last round's Clarity, drawn as a hollow pointer on the ruler. */
  previous?: number | null;
  /** Round 1's Clarity, when this is a later round. */
  firstRound?: number | null;
  /** While the reveal plays, where it has got to. The card is complete in the page throughout. */
  stage?: RevealStage;
}) {
  const { score, firstRound } = props;
  const ownId = useId();
  const titleId = props.titleId ?? ownId;
  return (
    <section className="sb-clarity" aria-labelledby={titleId}>
      <div className="sb-clarity__head">
        <h2 id={titleId} className="sb-clarity__title">
          Clarity
        </h2>
        {props.round !== undefined && <p className="sb-clarity__round">{`Round ${props.round}`}</p>}
      </div>
      <p className="sb-clarity__figure">
        <span className="sb-clarity__num">{score.clarity}</span>
        <span className="sb-clarity__of"> out of 100</span>
      </p>
      <p className="sb-clarity__caption">{score.caption}</p>
      <Ruler value={score.clarity} previous={props.previous ?? null} round={props.round ?? 1} stage={props.stage} />
      {firstRound != null && (
        <p className="sb-clarity__trend">
          Round 1: {firstRound}. This round: {score.clarity}.
        </p>
      )}
    </section>
  );
}

/** The four checks behind the number, each out of 25 and drawn as five cells. */
export function ClarityChecks(props: { score: ScoreRes; titleId?: string }) {
  return (
    <ul className="sb-checks" aria-labelledby={props.titleId}>
      {CHECKS.map((c, i) => (
        <li key={c.key} className="sb-crow">
          <div className="sb-crow__head">
            <span className="sb-crow__name">
              {c.name}
              <span className="sb-crow__what">{c.what}</span>
            </span>
            <span className="sb-crow__pts">
              <strong>{Math.round(props.score.checks[c.key])}</strong> of 25
            </span>
          </div>
          <Meter value={props.score.checks[c.key]} max={25} row={i} />
        </li>
      ))}
    </ul>
  );
}

/** The slips' slight turns, one each, so they read as paper laid down by hand. */
const TURNS = ["-0.7deg", "0.6deg", "-0.4deg"];

/** The scorer's notes for next time: the person's own words on taped slips, and what to change under each. */
export function ClarityNotes(props: { score: ScoreRes; round?: number; exhibits?: readonly number[] }) {
  const titleId = useId();
  if (props.score.highlights.length === 0) return null;
  return (
    <section className="sb-notes" aria-labelledby={titleId}>
      <h2 id={titleId} className="sb-notes__title">
        {props.round !== undefined ? `For round ${props.round + 1}` : "For your next round"}
      </h2>
      {props.score.highlights.slice(0, 3).map((h, i) => (
        // Two notes can quote the same answer, so the position is the key.
        <figure key={i} className="sb-quote" style={{ ["--sb-t" as string]: TURNS[i] } as CSSProperties}>
          <blockquote className="sb-slip">
            “<Marked text={h.quote} exhibits={props.exhibits} />”
          </blockquote>
          <figcaption>{h.note}</figcaption>
        </figure>
      ))}
    </section>
  );
}
