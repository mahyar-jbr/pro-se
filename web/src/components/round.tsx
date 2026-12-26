/**
 * The round's own pieces: the hearing room (who is speaking), the parts of the hearing, the
 * record (each turn with its timecode, nameplate and words, the person's dates and exhibits
 * marked), and the answer dock with the mic set in a well, or typing. On a laptop, also the
 * case's own page beside it.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import {
  Briefcase,
  Check,
  ClipboardCheck,
  FileText,
  Keyboard,
  ListOrdered,
  MessageCircleQuestionMark,
  Mic,
  MicOff,
  Pause,
  Quote,
  SkipForward,
  Square,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { AiSpeaker, CaseType, Exhibit, Phase, Speaker, TimelineEvent } from "../../../api/contract";
import { ROOM_AT_NIGHT } from "../copy";
import type { Face } from "../lib/cast";
import { byDay, hearingLine, shortDay } from "../lib/dates";
import { markParts, partsFor, partsTitle, speakerName, timecode } from "../lib/hearing";
import { useTheme } from "../lib/theme";
import { Button, Spinner } from "./Button";
import { ExhibitItem, ExhibitList, Stub, ViewExhibit, exhibitLook } from "./casebits";
import { CastSeat, useCastArt, type MouthSource } from "./cast";
import { TextField } from "./fields";

const SEATS: Speaker[] = ["other_side", "adjudicator", "user"];
/** Each speaker's place in the room's drawings. */
const ROOM_SEAT: Record<Speaker, "adjudicator" | "other" | "you"> = { adjudicator: "adjudicator", other_side: "other", user: "you" };

/**
 * How the round feels, which the lit room shows in its light: your turn (a warm pool on your seat),
 * thinking (the adjudicator considers), writing (you type), late (over time, a late-afternoon light),
 * serious (an advice reply: plain light), hushed (paused: the lights go down), care (the crisis
 * pause: almost dark, and still) and rest (after a round: the room empty, the light low).
 */
export type RoomMood = "yourturn" | "thinking" | "writing" | "late" | "serious" | "hushed" | "care" | "rest";

/** The talking cast (SB-89): each speaker's face, and what moves the talking mouth. */
export type RoomCast = { faces: Record<AiSpeaker, Face>; mouth: MouthSource | null };

/** Who is speaking, in words: the room's name and its live region both say it. */
function whoSpeaks(on: Speaker | null, listening: boolean, caseType?: CaseType): string {
  if (on === "user") return listening ? "You're answering." : "Your turn to answer.";
  return on ? `The ${speakerName(on, caseType, true).toLowerCase()} is speaking.` : "";
}

/**
 * The hearing room from your seat: the adjudicator at a raised desk, the landlord's rep at a
 * side table, and you in blue from behind at your own table. Same-size drawings stacked in one
 * 2:1 box (public/art/room/); the names are HTML placards over them, above the light, so they
 * keep their own colours and stay readable whoever speaks. Whoever is speaking keeps
 * full colour under a pool of light and shows their speaking face; the others dim. Voice bars
 * rise over the speaker's placard and move only while a voice plays. The room is one image named
 * by who is speaking, and a polite live region says each change in words.
 *
 * `lit` sets it in morning light: a painted room behind the drawings, with light through the
 * window. `empty`, before a round, shows the desks without their people and only your seat ready.
 * In the lit room the light follows the voice: the room dims a little away from whoever has the
 * floor, and `mood` says how the round feels (see RoomMood).
 */
export function HearingRoom(props: {
  speaking: Speaker | null;
  listening: boolean;
  voice?: boolean;
  lit?: boolean;
  empty?: boolean;
  mood?: RoomMood | null;
  /** The part of the hearing drawn over the room (public/art/room/moment-*.svg): in the round, and on How it works. */
  moment?: string;
  /** In miniature: no name cards or voice bars (too small to read), and its pictures load as they come into view. */
  mini?: boolean;
  /**
   * The round beginning, once: `dim`, the room waits in low light with its desks empty, as on Before
   * you start; `lit`, the light comes up; `settle`, everyone takes their seat. Then it's left out.
   */
  begin?: "dim" | "lit" | "settle";
  /** In the round, the people are the talking cast instead of still drawings, once their drawings load. */
  cast?: RoomCast;
  /** The kind of hearing, for the names on the placards and in the live region. */
  caseType?: CaseType;
}) {
  const art = useCastArt(Boolean(props.cast) && !props.empty && !props.mini);
  // By day the painted room is in morning light; at night (SB-73) the same room by lamplight
  const night = useTheme().theme === "dark";
  const plate = night ? "room-night" : "room-lit";
  // Day or night changed with the room on screen: the old picture stays over the new one while it
  // fades out (sb-room__back--leaving), then goes
  const [plates, setPlates] = useState<{ now: string; leaving: string | null }>({ now: plate, leaving: null });
  if (plates.now !== plate) setPlates({ now: plate, leaving: plates.now });
  // The fade's end lets it go; this is in case the end never comes (a tab in the background)
  useEffect(() => {
    if (!plates.leaving) return;
    const gone = setTimeout(() => setPlates((p) => ({ ...p, leaving: null })), 1200);
    return () => clearTimeout(gone);
  }, [plates.leaving]);
  const cast = art && props.cast;
  const on = props.empty ? null : props.speaking;
  const said = whoSpeaks(on, props.listening, props.caseType);
  // Before a round the room has no mood; after one it rests (Between rounds)
  const mood = !props.lit ? null : props.empty ? (props.mood === "rest" ? "rest" : null) : props.mood;
  // Waiting and paused say so; the record and the dock say the rest
  const now = mood === "thinking" ? "Getting the reply…" : mood === "hushed" || mood === "care" ? "The round is paused." : said;
  const waiting = props.empty || props.begin === "dim" || props.begin === "lit";
  const label = props.lit
    ? `${night ? ROOM_AT_NIGHT : "The hearing room in morning light."} ${waiting ? "The seats are still empty." : props.begin ? "" : now}`.trim()
    : said
      ? `The hearing room. ${said}`
      : "The hearing room.";
  return (
    <div
      className={["sb-room", props.lit && "sb-room--lit", mood && `sb-room--mood-${mood}`, props.mini && "sb-room--mini"].filter(Boolean).join(" ")}
      data-speaking={on ? ROOM_SEAT[on] : "none"}
      data-voice={props.voice && !props.empty ? "on" : "off"}
      data-phase={props.empty ? "empty" : undefined}
      data-begin={props.begin}
    >
      <div className="sb-room__art" role="img" aria-label={label}>
        {props.lit ? (
          <>
            <img
              className="sb-room__back"
              src={`/art/room/${plate}-1200.webp`}
              srcSet={`/art/room/${plate}-1200.webp 1200w, /art/room/${plate}-2400.webp 2400w`}
              sizes="(min-width: 960px) 600px, 100vw"
              alt=""
              decoding="async"
              loading={props.mini ? "lazy" : undefined}
            />
            {/* In the crisis pause nothing moves, so the change is at once */}
            {plates.leaving && mood !== "care" && (
              <img
                key={plates.leaving}
                className="sb-room__back sb-room__back--leaving"
                src={`/art/room/${plates.leaving}-1200.webp`}
                srcSet={`/art/room/${plates.leaving}-1200.webp 1200w, /art/room/${plates.leaving}-2400.webp 2400w`}
                sizes="(min-width: 960px) 600px, 100vw"
                alt=""
                decoding="async"
                onAnimationEnd={() => setPlates((p) => ({ ...p, leaving: null }))}
              />
            )}
          </>
        ) : (
          <img src="/art/room/room.svg" alt="" decoding="async" loading={props.mini ? "lazy" : undefined} />
        )}
        <div className="sb-room__stage">
          <span className="sb-room__light" />
          {/* The desks without their people: before a round, and as one begins, until everyone settles */}
          {(props.empty || props.begin) && (
            <>
              <img className="sb-room__seat sb-room__seat--empty" src="/art/room/seat-rep-empty.svg" alt="" decoding="async" loading={props.mini ? "lazy" : undefined} />
              <img className="sb-room__seat sb-room__seat--empty" src="/art/room/seat-adjudicator-empty.svg" alt="" decoding="async" loading={props.mini ? "lazy" : undefined} />
            </>
          )}
          {props.empty ? null : cast ? (
            <>
              {(["other_side", "adjudicator"] as const).map((role) => (
                <CastSeat key={role} role={role} art={art} face={cast.faces[role]} mouth={cast.faces[role].talking ? cast.mouth : null} />
              ))}
            </>
          ) : (
            <>
              <img className="sb-room__seat sb-room__seat--other" src="/art/room/seat-rep-listening.svg" alt="" decoding="async" loading={props.mini ? "lazy" : undefined} />
              <img
                className="sb-room__seat sb-room__seat--other sb-room__face--speaking"
                src="/art/room/seat-rep-speaking.svg"
                alt=""
                decoding="async"
                loading={props.mini ? "lazy" : undefined}
              />
              <img className="sb-room__seat sb-room__seat--adjudicator" src="/art/room/seat-adjudicator-listening.svg" alt="" decoding="async" loading={props.mini ? "lazy" : undefined} />
              <img
                className="sb-room__seat sb-room__seat--adjudicator sb-room__face--speaking"
                src="/art/room/seat-adjudicator-speaking.svg"
                alt=""
                decoding="async"
                loading={props.mini ? "lazy" : undefined}
              />
            </>
          )}
          <img className="sb-room__seat sb-room__seat--you" src="/art/room/seat-you.svg" alt="" decoding="async" loading={props.mini ? "lazy" : undefined} />
          {props.moment && (
            <img
              key={props.moment}
              className="sb-room__moment"
              src={`/art/room/moment-${props.moment}.svg`}
              alt=""
              decoding="async"
              loading={props.mini ? "lazy" : undefined}
            />
          )}
          {!props.empty && (
            <span className="sb-room__voice">
              <span />
              <span />
              <span />
              <span />
            </span>
          )}
        </div>
        {(mood === "hushed" || mood === "care") && (
          <span className="sb-room__paused">
            <Pause className="sb-icon" />
            Paused
          </span>
        )}
        {props.lit && (
          <>
            {!props.empty && <span className="sb-room__focus" />}
            <svg className="sb-room__beams" viewBox="0 0 1200 600" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id="sb-room-beam" x1="1" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#ffd9a0" stopOpacity=".9" />
                  <stop offset=".55" stopColor="#ffcf8a" stopOpacity=".35" />
                  <stop offset="1" stopColor="#ffcf8a" stopOpacity="0" />
                </linearGradient>
              </defs>
              <polygon points="900,90 980,90 560,600 380,600" fill="url(#sb-room-beam)" />
              <polygon points="1000,90 1060,90 760,600 640,600" fill="url(#sb-room-beam)" opacity=".8" />
            </svg>
            <span className="sb-room__vignette" />
          </>
        )}
        {/* The name cards sit above the light, so each keeps its own colours as the light moves */}
        <div className="sb-room__names">
          {SEATS.filter((k) => !props.empty || k === "user").map((k) => (
            <span key={k} className={`sb-room__placard sb-room__placard--${ROOM_SEAT[k]}`}>
              {speakerName(k, props.caseType, true)}
            </span>
          ))}
        </div>
      </div>
      {!props.empty && (
        <p className="sb-visually-hidden" aria-live="polite">
          {said}
        </p>
      )}
    </div>
  );
}

/** Each part's divider icon (wave 2's part icons are these Lucide shapes). */
const PART_ICONS: Record<Phase, LucideIcon> = {
  roll_call: ClipboardCheck,
  procedure: ListOrdered,
  applicant_case: UserRound,
  respondent_case: Briefcase,
  questions: MessageCircleQuestionMark,
  closing: Quote,
};

/** How long a new part's card stays before it folds back into the track, and how long the fold takes (--duration-fast). */
const CARD_MS = 3000;
const FOLD_MS = 200;

/**
 * Where the lines that came with a new part start in the window, and the newest of them. The answer
 * box counts where it's higher. `from` is where the window is clear, under the round's bar.
 */
export type NewLines = { from: number; first: number; newest: number };

/** The space a phone's card keeps above those lines. */
const CARD_GAP = 8;

/** How far a laptop's card may hang below the list it covers: over the record's empty top, never its words. */
const CARD_HANG = 24;

/**
 * The parts of the hearing, in order, each with its divider icon: done ones ticked, the current
 * one open. On a phone they hang from the cover as binder dividers, the current one named; on a
 * laptop, a list beside the room, the current part with who has the floor in it. When the hearing
 * moves to a new part, its card drops in from the track for three seconds, then folds back into
 * it, and a polite live region reads the part's name and line. Screen readers also get the part
 * and what's next in one sentence. `before`, on Before you start, marks the first part without
 * saying it's under way. The parts and their order follow the kind of hearing. On a phone the record
 * scrolls the parts away, so `newLines` lets the card drop from under the round's bar instead, clear
 * of what was just said. On a laptop the card covers the list; where the list is too short for the
 * card's words, only the part's name shows.
 */
export function PhaseTrack(props: { phase: Phase; before?: boolean; caseType?: CaseType; newLines?: (() => NewLines | null) | undefined }) {
  const parts = partsFor(props.caseType);
  const index = Math.max(
    0,
    parts.findIndex((p) => p.id === props.phase),
  );
  const current = parts[index]!;
  const next = parts[index + 1];

  // A new part, later in the hearing than the last one shown, brings its card
  const [shown, setShown] = useState(index);
  const [card, setCard] = useState<{ index: number; folding: boolean } | null>(null);
  if (index !== shown) {
    setShown(index);
    if (index > shown && !props.before) setCard({ index, folding: false });
  }
  useEffect(() => {
    if (!card) return;
    const timer = window.setTimeout(
      () => (card.folding ? setCard(null) : setCard({ ...card, folding: true })),
      card.folding ? FOLD_MS : CARD_MS,
    );
    return () => window.clearTimeout(timer);
  }, [card]);
  const carded = card ? parts[card.index]! : null;
  const CardIcon = carded ? PART_ICONS[carded.id] : null;

  // On a phone the card hangs from the track while that's in view, else from under the round's bar.
  // It shows whole where it clears every new line. Where room is short only the part's name shows,
  // and where even that would cover the newest line, nothing does.
  const track = useRef<HTMLElement>(null);
  const cardBox = useRef<HTMLDivElement>(null);
  const cardIndex = card?.index;
  const { newLines } = props;
  useEffect(() => {
    if (cardIndex === undefined) return;
    if (!newLines) {
      const box = cardBox.current;
      if (box && track.current && box.offsetHeight > track.current.offsetHeight + CARD_HANG) box.dataset.size = "name";
      return;
    }
    let step = 0; // only ever forward while the card is up, so it never flickers
    const place = () => {
      const box = cardBox.current;
      const from = track.current?.getBoundingClientRect();
      const lines = newLines();
      if (!box || !from || !lines) return;
      const top = Math.max(lines.from, window.visualViewport?.offsetTop ?? 0); // an iPhone's keyboard slides the view down the window
      const pinned = from.bottom < top;
      box.toggleAttribute("data-pinned", pinned);
      box.style.setProperty("--view-top", `${top}px`);
      const sizes = [["whole", lines.first], ["name", lines.first], ["name", lines.newest], ["none", Infinity]] as const;
      for (; step < sizes.length; step++) {
        const [size, line] = sizes[step]!;
        box.dataset.size = size;
        // From the layout, not the box on screen, which is still dropping in
        const bottom = (pinned ? 0 : from.top) + parseFloat(getComputedStyle(box).top) + box.offsetHeight;
        if (bottom + CARD_GAP <= line) return;
      }
    };
    const frame = requestAnimationFrame(place); // once the record has moved to its newest line
    const view = window.visualViewport;
    window.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    view?.addEventListener("scroll", place);
    view?.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
      view?.removeEventListener("scroll", place);
      view?.removeEventListener("resize", place);
    };
  }, [cardIndex, newLines]);

  // Where the list scrolls (a short laptop window), the current part stays in view, and the list
  // takes a tab stop so the keys can scroll it too
  const list = useRef<HTMLOListElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const box = list.current;
    const part = box?.children[index];
    if (!box || !part || box.scrollHeight <= box.clientHeight) return;
    const at = part.getBoundingClientRect();
    const view = box.getBoundingClientRect();
    if (at.top < view.top) box.scrollTop -= view.top - at.top;
    else if (at.bottom > view.bottom) box.scrollTop += at.bottom - view.bottom;
  }, [index]);
  useEffect(() => {
    const box = list.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setScrolls(box.scrollHeight > box.clientHeight));
    observer.observe(box);
    return () => observer.disconnect();
  }, [index]);

  return (
    <nav className="sb-phases" aria-label={partsTitle(props.caseType)} ref={track}>
      {/* Before the round no part is under way yet: the list says the order, the first one marked */}
      {!props.before && (
        <p className="sb-visually-hidden">{`Part ${index + 1} of ${parts.length}: ${current.label}. ${next ? `Next: ${next.label}.` : "Last part."}`}</p>
      )}
      <p className="sb-phases__title" aria-hidden="true">
        {partsTitle(props.caseType)}
      </p>
      <ol className="sb-phases__parts" ref={list} tabIndex={scrolls ? 0 : undefined}>
        {parts.map((p, i) => {
          const state = i < index ? "done" : i === index ? "current" : "next";
          const Icon = PART_ICONS[p.id];
          return (
            <li
              key={p.id}
              className={`sb-phases__part sb-phases__part--${state}`}
              aria-current={state === "current" && !props.before ? "step" : undefined}
            >
              <Icon className="sb-icon sb-phases__icon" aria-hidden="true" />
              <span className="sb-phases__name">
                {p.label}
                {state === "done" && <span className="sb-visually-hidden">, done</span>}
              </span>
              {state === "done" && (
                <span className="sb-phases__check" aria-hidden="true">
                  <Check className="sb-icon" />
                </span>
              )}
              {state === "current" && !props.before && <span className="sb-phases__line">{p.line}</span>}
            </li>
          );
        })}
      </ol>
      {/* The new part's card, for the eye; its words go to the live region below */}
      {carded && (
        <div className={card?.folding ? "sb-partcard sb-partcard--folding" : "sb-partcard"} aria-hidden="true" key={carded.id} ref={cardBox}>
          <span className="sb-partcard__tab">{CardIcon && <CardIcon className="sb-icon" />}</span>
          <p className="sb-partcard__name">{carded.label}</p>
          <p className="sb-partcard__line">{carded.line}</p>
          <span className="sb-partcard__time" />
        </div>
      )}
      <p className="sb-visually-hidden" role="status">
        {carded && !card?.folding ? `${carded.label}. ${carded.line}` : ""}
      </p>
    </nav>
  );
}

/** A date longer than this, "November 17, 2026", may run on to the next line: "twenty-seventh of november 2026". */
const ONE_LINE_DATE = 17;

/**
 * The person's own words with their dates and exhibit numbers marked. `fresh` draws the marks as
 * they're heard. A mark keeps the full stop or comma after it on its line.
 */
export function Marked(props: { text: string; fresh?: boolean; exhibits?: readonly number[] }) {
  const parts = markParts(props.text, props.exhibits);
  const out: ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (typeof p === "string") {
      out.push(p);
      continue;
    }
    const long = "date" in p && p.date.length > ONE_LINE_DATE;
    const mark =
      "date" in p ? (
        <mark key={i} className={["date-mark", long && "date-mark--long", props.fresh && "date-mark--fresh"].filter(Boolean).join(" ")}>
          {p.date}
        </mark>
      ) : (
        <span key={i} className={props.fresh ? "exhibit-tab exhibit-tab--fresh" : "exhibit-tab"}>
          {p.exhibit}
        </span>
      );
    const after = parts[i + 1];
    const stop = typeof after === "string" ? /^[.,;:!?)”"]+/.exec(after)?.[0] : undefined;
    if (stop) {
      out.push(
        <span key={`keep-${i}`} className="sb-keep">
          {mark}
          {stop}
        </span>,
      );
      parts[i + 1] = (after as string).slice(stop.length);
    } else {
      out.push(mark);
    }
  }
  return <>{out}</>;
}

/**
 * One entry in the record: when it started, who spoke (on a nameplate), and what they said.
 * Only the person's own turns are marked.
 */
export function Turn(props: {
  speaker: Speaker;
  seconds?: number;
  text: string;
  /** Words still being guessed while the mic is open. */
  interim?: string;
  role?: string;
  status?: "speaking" | "listening";
  fresh?: boolean;
  /** The kind of hearing, for the nameplate. */
  caseType?: CaseType;
  /** The numbers of the case's exhibits: any other number they say stays plain. */
  exhibits?: readonly number[];
}) {
  const name = speakerName(props.speaker, props.caseType);
  const listening = props.status === "listening";
  const cls = ["sb-turn", `sb-turn--${props.speaker}`, props.status && `sb-turn--${props.status}`, props.fresh && "sb-turn--fresh"];
  return (
    <article className={cls.filter(Boolean).join(" ")} aria-label={name} aria-live={listening ? "polite" : undefined}>
      <div className="sb-turn__time">{props.seconds !== undefined && <time>{timecode(props.seconds)}</time>}</div>
      <div className="sb-turn__main">
        <div className="sb-turn__head">
          <span className={`sb-plate sb-plate--${props.speaker}`}>{name}</span>
          {props.role && <span className="sb-turn__role">{props.role}</span>}
          {props.status === "speaking" && (
            <span className="sb-turn__status">
              <span className="sb-eq" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              Speaking
            </span>
          )}
          {listening && (
            <span className="sb-turn__status">
              <Mic className="sb-icon" />
              Listening
            </span>
          )}
        </div>
        <p className="sb-turn__text">
          {props.speaker === "user" ? <Marked text={props.text} fresh={props.fresh} exhibits={props.exhibits} /> : props.text}
          {props.interim && <span className="sb-turn__interim">{(props.text ? " " : "") + props.interim}</span>}
          {listening && <span className="sb-turn__caret" aria-hidden="true" />}
        </p>
      </div>
    </article>
  );
}

/** The record of a round: one sheet with a timecode margin. Help and crisis notices sit in its text column. */
export function Transcript({ children, ref }: { children: ReactNode; ref?: Ref<HTMLElement> }) {
  return (
    <section ref={ref} className="sb-transcript" role="log" aria-label="Hearing transcript">
      {children}
    </section>
  );
}

type DockState = "ready" | "opening" | "listening" | "waiting" | "speaking";

const MIC: Record<DockState, { label: string; icon: ReactNode }> = {
  ready: { label: "Start answering", icon: <Mic className="sb-icon" /> },
  // Tapped, but the browser doesn't listen yet: a blink in most, a second or two in Firefox
  opening: { label: "Start answering", icon: <Mic className="sb-icon" /> },
  listening: { label: "Stop and send your answer", icon: <Square className="sb-icon" /> },
  waiting: { label: "Waiting for the reply", icon: <Spinner /> },
  speaking: { label: "The mic is off while the reply plays", icon: <MicOff className="sb-icon" /> },
};

const HINTS: Record<DockState, string> = {
  ready: "Tap the mic and answer out loud.",
  opening: "",
  listening: "Listening. Tap again when you're done.",
  waiting: "Getting the reply…",
  speaking: "The mic is off while they speak.",
};

const REFUSED = {
  empty: "Type your answer first.",
  long: "That answer is too long to send. Shorten it, then send it again.",
};

/** The time against the limit: "0:41 left", or "+0:12 over" in ink. It never stops anyone. */
function Clock(props: { left: number; limit: number }) {
  const over = props.left < 0;
  const shown = timecode(Math.abs(props.left));
  return (
    <p
      className={over ? "sb-dock__time sb-dock__time--over" : "sb-dock__time"}
      role="timer"
      aria-label={over ? `${shown} over the ${timecode(props.limit)} limit` : `${shown} left`}
    >
      <span className="sb-dock__clock">{over ? `+${shown}` : shown}</span>
      <span className="sb-dock__limit">{over ? "over" : "left"}</span>
    </p>
  );
}

/**
 * The bar pinned to the bottom of a round: who you're answering, the time or the word count,
 * and the mic (voice) or the answer box (typed). Typing works in every state but waiting.
 */
export function AnswerDock(props: {
  state: DockState;
  mode: "voice" | "typed";
  answering: string;
  timeLeftSec: number;
  timeLimitSec: number;
  /** Typed mode: the word count against the budget, in words. */
  budget: ReactNode;
  hint?: string | null;
  canUseMic: boolean;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onMic: () => void;
  onSkip: () => void;
  onToggleMode: () => void;
  /** Opens the exhibits sheet, from the voice dock's right side. */
  onExhibits?: () => void;
  /** Typed mode: why Send did nothing. */
  refused?: keyof typeof REFUSED | null;
  answerRef?: Ref<HTMLTextAreaElement>;
  micRef?: Ref<HTMLButtonElement>;
}) {
  const { state, answerRef, micRef } = props;
  if (props.mode === "typed") {
    const sendKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
      // The return key says Send, so it sends; Shift and return adds a line.
      if (e.key !== "Enter" || e.shiftKey || e.altKey || e.nativeEvent.isComposing) return;
      e.preventDefault();
      if (state !== "waiting") props.onSend();
    };
    return (
      <section className="sb-dock" aria-label="Your answer">
        <div className="sb-dock__typed sb-dock__body" key="typed">
          <TextField
            multiline
            id="answer"
            ref={answerRef}
            className="rehearsal__answer"
            label={props.answering}
            rows={3}
            enterKeyHint="send"
            autoCapitalize="sentences"
            value={props.value}
            onChange={(e) => props.onChange(e.target.value)}
            onKeyDown={sendKey}
            count={props.budget}
            // An alert, so it's read out even when focus was in the box already
            error={props.refused && <span role="alert">{REFUSED[props.refused]}</span>}
          />
          {props.hint && (
            <p className="sb-dock__hint" role="alert">
              {props.hint}
            </p>
          )}
          <div className="sb-dock__row">
            {props.canUseMic ? (
              <Button variant="quiet" icon={<Mic className="sb-icon" />} onClick={props.onToggleMode}>
                Use the mic
              </Button>
            ) : (
              <span aria-hidden="true" />
            )}
            <Button loading={state === "waiting"} onClick={props.onSend}>
              {state === "waiting" ? "Sending…" : "Send answer"}
            </Button>
          </div>
        </div>
      </section>
    );
  }
  const mic = MIC[state];
  // The mic is only marked off, never disabled: browsers take focus from a disabled button, and then
  // Space wouldn't open the mic for the next answer
  const micOff = state === "waiting" || state === "speaking";
  return (
    <section className="sb-dock" aria-label="Your answer">
      <div className="sb-dock__status">
        <p className="sb-dock__who">{props.answering}</p>
        <Clock left={props.timeLeftSec} limit={props.timeLimitSec} />
      </div>
      <div className="sb-dock__controls sb-dock__body" key="voice">
        {/* You can always type instead, even while a reply plays */}
        <button type="button" className="sb-dock__tool" onClick={props.onToggleMode} disabled={state === "waiting"}>
          <Keyboard className="sb-icon" />
          <span>Type instead</span>
        </button>
        <button
          ref={micRef}
          type="button"
          className="sb-mic"
          data-state={state}
          aria-label={mic.label}
          aria-pressed={state === "listening"}
          aria-busy={state === "opening" || undefined}
          aria-disabled={micOff || undefined}
          onClick={micOff ? undefined : props.onMic}
        >
          {mic.icon}
        </button>
        {/* While a reply plays, Skip takes Your exhibits' place. It's one button whose words change, so
            focus on Skip stays put, on Your exhibits, when the reply ends. */}
        {state === "speaking" || props.onExhibits ? (
          <button
            type="button"
            className="sb-dock__tool"
            aria-haspopup={state === "speaking" ? undefined : "dialog"}
            onClick={state === "speaking" ? props.onSkip : props.onExhibits}
          >
            {state === "speaking" ? <SkipForward className="sb-icon" /> : <FileText className="sb-icon" />}
            <span>{state === "speaking" ? "Skip" : "Your exhibits"}</span>
          </button>
        ) : (
          <span aria-hidden="true" />
        )}
      </div>
      <p className="sb-dock__hint" aria-live="polite">
        {props.hint ?? HINTS[state]}
      </p>
    </section>
  );
}

/** What's left of the dock once your last answer is in: Skip, past the round's last words to its score. */
export function LastDock({ onSkip, skipRef }: { onSkip: () => void; skipRef?: Ref<HTMLButtonElement> }) {
  return (
    <div className="sb-dock sb-dock--last">
      <Button ref={skipRef} variant="secondary" size="lg" className="sb-dock__body" icon={<SkipForward className="sb-icon" />} onClick={onSkip}>
        Skip
      </Button>
    </div>
  );
}

/**
 * A laptop's left page during a round: the hearing day, the checked timeline and the exhibits,
 * to glance at while answering, as the open binder shows them. It follows the record in reading
 * order; on a phone the exhibits are a tap away in More instead.
 */
export function CasePage(props: {
  caseId: string;
  hearingDate?: string;
  today: string;
  events: TimelineEvent[];
  exhibits: Exhibit[];
  /** View on one of the exhibits was used: its file is opening in a new tab. */
  onOpenFile?: () => void;
  held?: boolean;
  caseType?: CaseType;
}) {
  const titleId = useId();
  const events = byDay(props.events.filter((e) => e.approved));
  return (
    // Shown only on a laptop, where it scrolls on its own: focusable, so the keys can scroll it.
    <aside
      className={props.held ? "sb-casepage sb-casepage--held" : "sb-casepage"}
      aria-labelledby={titleId}
      tabIndex={0}
      inert={props.held}
      aria-hidden={props.held || undefined}
    >
      <h2 id={titleId} className="sb-visually-hidden">
        Your case
      </h2>
      {props.hearingDate && (
        <div className="sb-casepage__day">
          <Stub date={props.hearingDate} small />
          <p>{hearingLine(props.hearingDate, props.today, true, props.caseType).text}</p>
        </div>
      )}
      {events.length > 0 && (
        <>
          <h3 className="sb-casepage__title">Your timeline</h3>
          <ol className="sb-casepage__events">
            {events.map((e) => (
              <li key={e.id}>
                <time dateTime={e.date}>{shortDay(e.date)}</time>
                <span>{e.what}</span>
                {e.exhibitNumber !== undefined && <span className="exhibit-tab sb-casepage__exhibit">Exhibit {e.exhibitNumber}</span>}
              </li>
            ))}
          </ol>
        </>
      )}
      {props.exhibits.length > 0 && (
        <>
          <h3 className="sb-casepage__title">Your exhibits</h3>
          <ExhibitList label="Your exhibits">
            {props.exhibits.map((x) => (
              <ExhibitItem
                key={x.id}
                number={x.number}
                {...exhibitLook(x)}
                title={x.title}
                meta={x.date ? shortDay(x.date) : undefined}
                status={{ tone: x.status === "read" ? "done" : "neutral", text: x.status === "read" ? "Read" : "Uploaded" }}
                view={<ViewExhibit caseId={props.caseId} exhibit={x} onOpen={props.onOpenFile} />}
              />
            ))}
          </ExhibitList>
        </>
      )}
    </aside>
  );
}
