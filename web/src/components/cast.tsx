/**
 * The talking cast in the round's room (SB-89): the adjudicator and the landlord's representative
 * as inline drawings whose eyes, brows and mouths change. The round sets each face (lib/cast.ts);
 * the mouths follow a voice's loudness or a line's letters (voice/mouth.ts); blinks and a small
 * movement of the head while talking keep them alive. With reduced motion a talking face holds a
 * still open mouth, with no blinks, no head movement and no crossfades. The drawings load in their
 * own file, so the first page never waits for them; until then the room shows its still seats.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AiSpeaker } from "../../../api/contract";
import type { Expression, Face } from "../lib/cast";
import { LETTERS_MAX_MS, letterMarks, loudnessMouth, readFrame, type Mouth } from "../voice/mouth";

/**
 * What moves a talking mouth: a playing voice, or a line's letters (looped while the device's voice reads
 * it, or `whole`, to its last letter, where there's time to read it).
 */
export type MouthSource = { kind: "voice"; analyser: AnalyserNode } | { kind: "letters"; text: string; loop?: boolean; whole?: boolean };

type Art = Record<AiSpeaker, string>;
type Look = { eyes: string; rest: "closed" | "flat" | "side" };

/** Each expression's eyes and brows, and its resting mouth (the studio's cast.js). */
const LOOKS: Record<AiSpeaker, Partial<Record<Expression, Look>> & { neutral: Look }> = {
  adjudicator: {
    neutral: { eyes: "smile", rest: "closed" },
    attentive: { eyes: "explaining", rest: "closed" },
    thinking: { eyes: "old", rest: "side" },
    speaking: { eyes: "explaining", rest: "closed" },
    quiet: { eyes: "eyesClosed", rest: "closed" },
  },
  other_side: {
    neutral: { eyes: "smile", rest: "closed" },
    firm: { eyes: "serious", rest: "flat" },
    skeptical: { eyes: "suspicious", rest: "flat" },
    impatient: { eyes: "tired", rest: "flat" },
    speaking: { eyes: "serious", rest: "closed" },
    quiet: { eyes: "eyesClosed", rest: "closed" },
  },
};

const SEAT_CLASS: Record<AiSpeaker, string> = { adjudicator: "sb-room__seat--adjudicator", other_side: "sb-room__seat--other" };
const BLINK_MS = 120;
const FADE_MS = 160;
const SETTLE_MS = 300;

/** Motion only when the browser says it's welcome. */
const calm = () => typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let art: Art | null = null;
let loading: Promise<Art> | null = null;

/** The drawings, in their own file. Start it early (as a round begins) and they're there when needed. */
export function loadCastArt(): Promise<Art> {
  loading ??= import("./castArt").then(
    (m) => (art = m.CAST_ART),
    (e: unknown) => {
      loading = null; // try again next time
      throw e;
    },
  );
  return loading;
}

/** The drawings once they've loaded; null until then, or when they aren't wanted. */
export function useCastArt(wanted: boolean): Art | null {
  const [loaded, setLoaded] = useState(art);
  useEffect(() => {
    if (!wanted || loaded) return;
    let live = true;
    loadCastArt().then(
      (a) => {
        if (live) setLoaded(a);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [wanted, loaded]);
  return wanted ? loaded : null;
}

/** Moves one drawing's mouth from a source until stopped; the mouth closes when it stops. */
function driveMouth(svg: SVGSVGElement, source: MouthSource): () => void {
  const set = (m: Mouth) => {
    if (svg.dataset.mouth !== m) svg.dataset.mouth = m;
  };
  set("closed");
  if (source.kind === "voice") {
    const { analyser } = source;
    const wave = new Float32Array(analyser.fftSize);
    const spectrum = new Float32Array(analyser.frequencyBinCount);
    const next = loudnessMouth();
    let frame = requestAnimationFrame(function step(t) {
      const { rms, centroid } = readFrame(analyser, wave, spectrum);
      const m = next(t, rms, centroid);
      if (m) set(m);
      frame = requestAnimationFrame(step);
    });
    return () => {
      cancelAnimationFrame(frame);
      set("closed");
    };
  }
  const marks = letterMarks(source.text, source.loop || source.whole ? Infinity : LETTERS_MAX_MS);
  const timers: number[] = [];
  const run = () => {
    for (const [t, m] of marks) timers.push(window.setTimeout(() => set(m), t));
    if (source.loop) timers.push(window.setTimeout(run, marks.at(-1)![0] + BLINK_MS));
  };
  run();
  return () => {
    timers.forEach((t) => clearTimeout(t));
    set("closed");
  };
}

/** One speaker at their seat, drawn inline so the face can change. */
export function CastSeat({ role, art: drawings, face, mouth }: { role: AiSpeaker; art: Art; face: Face; mouth: MouthSource | null }) {
  const ref = useRef<SVGSVGElement>(null);
  const id = `cast${useId().replace(/[^\w-]/g, "")}`;
  const html = useMemo(() => drawings[role].replaceAll("UID", id), [drawings, role, id]);
  const look = LOOKS[role][face.expression] ?? LOOKS[role].neutral;
  const quiet = face.expression === "quiet";
  const { talking } = face;

  // A new expression crossfades its eyes; blinks and mouths cut
  const firstLook = useRef(true);
  useLayoutEffect(() => {
    const svg = ref.current;
    if (firstLook.current || !svg || calm()) {
      firstLook.current = false;
      return;
    }
    svg.dataset.fade = "";
    const timer = window.setTimeout(() => delete svg.dataset.fade, FADE_MS + 40);
    return () => clearTimeout(timer);
  }, [look.eyes]);

  // The talking mouth: held open for the line with reduced motion; closed while the voice is on its way; then from its source
  useEffect(() => {
    const svg = ref.current;
    if (!svg || !talking) return;
    if (calm()) {
      svg.dataset.mouth = "open";
      return () => {
        svg.dataset.mouth = "closed";
      };
    }
    if (!mouth) {
      svg.dataset.mouth = "closed";
      return;
    }
    return driveMouth(svg, mouth);
  }, [talking, mouth]);

  // The head moves a little while the line is said, and settles when it ends
  const moving = talking && !quiet && mouth !== null;
  useEffect(() => {
    const svg = ref.current;
    const head = svg?.querySelector<SVGGElement>(".cast__head");
    if (!svg || !head || !moving || calm()) return;
    svg.dataset.moving = "";
    return () => {
      const now = getComputedStyle(head).transform;
      delete svg.dataset.moving;
      if (now && now !== "none" && typeof head.animate === "function") {
        head.animate([{ transform: now }, { transform: "none" }], { duration: SETTLE_MS, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
      }
    };
  }, [moving, html]);

  // Blinks: 120 ms, every 2.5 to 6 seconds, each speaker on their own clock; none when quiet
  useEffect(() => {
    const svg = ref.current;
    if (!svg || quiet || calm()) return;
    let wait = 0;
    let open = 0;
    const tick = () => {
      wait = window.setTimeout(
        () => {
          if (document.visibilityState === "visible") {
            svg.dataset.blink = "";
            open = window.setTimeout(() => delete svg.dataset.blink, BLINK_MS);
          }
          tick();
        },
        2500 + Math.random() * 3500,
      );
    };
    tick();
    return () => {
      clearTimeout(wait);
      clearTimeout(open);
      delete svg.dataset.blink;
    };
  }, [quiet, html]);

  return (
    <svg
      ref={ref}
      className={`sb-room__seat ${SEAT_CLASS[role]} sb-room__cast cast`}
      viewBox="0 0 1200 600"
      aria-hidden="true"
      focusable="false"
      data-expression={face.expression}
      data-eyes={look.eyes}
      data-rest={look.rest}
      data-talking={talking ? "" : undefined}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
