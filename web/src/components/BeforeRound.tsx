/**
 * Before a round: the four things the score listens for, with the real marks, and the microphone
 * check, so the mic is sorted before the adjudicator speaks, never in the middle of an answer. The
 * check explains first, then asks the browser, then shows the person their own words. Nothing from
 * it is saved, and typing is always there.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { Keyboard, Lock, Mic, RotateCcw } from "lucide-react";
import type { CaseType } from "../../../api/contract";
import { PRODUCT_NAME, VOICE_NOTICE } from "../copy";
import { markMove } from "../lib/nav";
import { Listener, canListen, canSpeak, installOnDevice, listenProblem, onDeviceStatus, unlockSpeech, type OnDevice } from "../voice/voice";
import { unlockAudio } from "../voice/player";
import { loadCastArt } from "./cast";
import { Button } from "./Button";
import { AppBar, Masthead } from "./frame";
import { Plate } from "./Plate";
import { useWide } from "./useWide";

const MODE_KEY = "shadowbox.answerMode";

export type AnswerMode = "voice" | "typed";

/** The way this device answered last time, once the microphone check or typing has been chosen. */
export function savedMode(): AnswerMode | null {
  try {
    const mode = localStorage.getItem(MODE_KEY);
    return mode === "voice" || mode === "typed" ? mode : null;
  } catch {
    return null;
  }
}

export function saveMode(mode: AnswerMode) {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // storage off: the check runs again next time
  }
}

/**
 * Into the round, speaking or typing. iPhone reads replies aloud only after a tap, so the tap that
 * starts the round unlocks it.
 */
export function useStartRound(caseId: string, label?: RoundLabel) {
  const navigate = useNavigate();
  return (mode: AnswerMode, opts: { replace?: boolean } = {}) => {
    if (canSpeak()) unlockSpeech();
    unlockAudio(); // the natural voices, where they're on
    loadCastArt().catch(() => {}); // the cast's drawings, ready as the room settles
    markMove("forward");
    // The round's bar knows the case's name and the round's number from its first frame
    navigate(`/cases/${caseId}/rehearse`, { state: { mode, ...label }, replace: opts.replace, viewTransition: true });
  };
}

/**
 * What the round knows before the case has loaded there: the case's name and the round's number
 * for its bar, and the kind of hearing for its names and parts.
 */
export type RoundLabel = { title: string; round: number; caseType: CaseType };

/** The round's label for the next round of a loaded case. */
export function nextRoundLabel(c: { title: string; rounds: readonly unknown[]; type: CaseType }): RoundLabel {
  return { title: c.title, round: c.rounds.length + 1, caseType: c.type };
}

const CHECKS: { term: string; say: string; example?: (caseType: CaseType) => ReactNode }[] = [
  {
    term: "Dates",
    say: "Say when it happened.",
    example: (caseType) =>
      caseType === "SMALL_CLAIMS" ? (
        <>
          “The job was finished on <mark className="date-mark date-mark--fresh">September 12</mark>.”
        </>
      ) : (
        <>
          “The heat stopped on <mark className="date-mark date-mark--fresh">November 3</mark>.”
        </>
      ),
  },
  {
    term: "Exhibits",
    say: "Name the exhibit when you mention your evidence.",
    example: () => (
      <>
        “My text to him is <span className="exhibit-tab exhibit-tab--fresh">Exhibit 1</span>.”
      </>
    ),
  },
  { term: "Answers", say: "Answer the question in your first sentence, then explain." },
  { term: "Time", say: "Keep your opening under 3 minutes and each answer under 1." },
];

/**
 * The four things the score listens for, as cards behind divider tabs: what to do and, where it
 * helps, an example with the real marks (a highlighted date, a stickered exhibit). Delivery only.
 * The examples follow the kind of case; until that's known they keep their place, unseen.
 */
export function ScoreChecks(props: { caseType: CaseType | undefined }) {
  return (
    <dl className="sb-brief__list">
      {CHECKS.map((c, i) => (
        <div key={c.term} className="sb-brief__item" style={{ "--i": i } as CSSProperties}>
          <dt>{c.term}</dt>
          <dd>
            <span>{c.say}</span>
            {c.example && (
              <span className="sb-brief__eg" style={props.caseType ? undefined : { visibility: "hidden" }}>
                {c.example(props.caseType ?? "LTB_T6")}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

type CheckState = "ask" | "check" | "silent" | "heard" | "denied" | "unsupported";

/** The bars' heights, a voice's shape rather than a meter's. */
const BARS = [10, 18, 28, 40, 30, 46, 34, 22, 38, 26, 16, 24, 12];

/**
 * The sound check's scene: your table and the mic in morning light, with a ring around the mic and
 * thirteen ink bars beside it. They lie flat until the mic opens, breathe while it listens, rise
 * when the recognizer hears sound or speech and pulse with each word it hears, then settle. Words,
 * not loudness: no second mic stream, so this is the same path the round uses. Grey and dimmed when
 * nothing came or the mic can't be used. Decorative: the page says each state in words.
 */
function MicScene(props: { scene: "idle" | "listen" | "heard" | "off"; voice: boolean; beat: "" | "a" | "b" }) {
  return (
    <div className={`sb-micscene sb-micscene--${props.scene}${props.voice ? " sb-micscene--voice" : ""}`} aria-hidden="true">
      <Plate
        className="sb-micscene__art"
        src="/art/scenes/mic-desk-phone-750.webp"
        srcSet="/art/scenes/mic-desk-phone-750.webp 750w, /art/scenes/mic-desk-phone-1500.webp 1500w"
        sizes="(min-width: 960px) 630px, 100vw"
        width={750}
        height={500}
        decoding="async"
      />
      <span className="sb-micscene__ring" />
      <span className="sb-micscene__bars" data-beat={props.beat || undefined}>
        {BARS.map((h, i) => (
          <i key={i} style={{ "--h": h, "--d": `${(i * 83) % 600}ms`, "--db": `${(i * 29) % 120}ms` } as CSSProperties} />
        ))}
      </span>
    </div>
  );
}

/**
 * The microphone check, a sound check at your table: why, then the browser's own prompt, then the
 * person's own words on a taped slip, in their blue. Where the browser can fetch on-device speech,
 * a switch keeps it on the device. When nothing is heard, the mic is blocked or the browser can't
 * listen, it stays calm and offers typing. On a phone the scene sits on the cover, under the way back;
 * on a laptop the binder lies open, the words on the left page and the scene on the right.
 */
export function MicCheck(props: { back: { label: string; to: string }; onDone: (mode: AnswerMode) => void }) {
  const [state, setState] = useState<CheckState>(() => (canListen() ? "ask" : "unsupported"));
  const [words, setWords] = useState({ settled: "", guessing: "" });
  const [onDevice, setOnDevice] = useState<OnDevice>("unsupported");
  /** The browser could fetch on-device speech when the check opened, so the person has a choice. */
  const [offered, setOffered] = useState(false);
  const [keep, setKeep] = useState(true);
  /** The browser listens now, and not just since the tap: Firefox may ask, or fetch speech, first. */
  const [listening, setListening] = useState(false);
  /** Sound or speech is under way, or words just came: the bars rise. */
  const [voice, setVoice] = useState(false);
  /** Flips with each piece of words, so the bars pulse once for it. */
  const [beat, setBeat] = useState<"" | "a" | "b">("");
  const listener = useRef<Listener | null>(null);
  const heardAny = useRef(false);
  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const wide = useWide();
  const switchId = useId();
  const hintId = useId();

  useEffect(() => {
    if (canListen())
      void onDeviceStatus().then((status) => {
        setOnDevice(status);
        if (status === "downloadable" || status === "downloading") setOffered(true);
      });
    return () => {
      listener.current?.abort();
      clearTimeout(settle.current);
    };
  }, []);

  // After 8 seconds of listening with nothing heard, the words change. The check never fails loudly.
  useEffect(() => {
    if (state !== "check" || !listening) return;
    const timer = setTimeout(() => setState((s) => (s === "check" && !heardAny.current ? "silent" : s)), 8000);
    return () => clearTimeout(timer);
  }, [state, listening]);

  // The button that led here may be gone, so focus goes to what's happening now
  useEffect(() => {
    if (state !== "ask" && state !== "unsupported") statusRef.current?.focus();
  }, [state]);

  function stopListening() {
    listener.current?.abort();
    listener.current = null;
    clearTimeout(settle.current);
    setListening(false);
    setVoice(false);
  }

  function allow() {
    stopListening();
    heardAny.current = false;
    setWords({ settled: "", guessing: "" });
    setBeat("");
    const heard = () => setState((s) => (s === "check" || s === "silent" ? "heard" : s));
    // The bars lie down. Words that came count as heard, settled or not: some browsers settle them late, or never.
    const quiet = () => {
      setVoice(false);
      if (heardAny.current) heard();
    };
    const l = new Listener({
      onDevice: onDevice === "available" && keep,
      onText: (settled, guessing) => {
        setWords({ settled, guessing });
        if (!settled.trim() && !guessing.trim()) return;
        heardAny.current = true;
        // Each piece of words pulses the bars; a browser that never says speech started gets its rise here
        setBeat((b) => (b === "a" ? "b" : "a"));
        setVoice(true);
        clearTimeout(settle.current);
        settle.current = setTimeout(quiet, 900);
        if (settled.trim()) heard();
      },
      onProblem: (code) => {
        const found = listenProblem(code);
        if (!found) return;
        stopListening();
        setState((s) => (s === "heard" ? s : found.blocksMic ? "denied" : "silent"));
      },
      onOpen: () => setListening(true),
      onSound: (event) => {
        if (event === "start") setVoice(true);
        if (event === "end") {
          clearTimeout(settle.current);
          quiet();
        }
      },
    });
    try {
      l.start();
    } catch {
      setState("denied");
      return;
    }
    listener.current = l;
    setState("check");
  }

  function finish(mode: AnswerMode) {
    stopListening();
    saveMode(mode);
    props.onDone(mode);
  }

  async function choose(on: boolean) {
    setKeep(on);
    if (on && onDevice === "downloadable") {
      setOnDevice("downloading");
      await installOnDevice();
      setOnDevice(await onDeviceStatus());
    }
  }

  const typeInstead = (look: "quiet" | "secondary") => (
    <Button variant={look} size={look === "quiet" ? "md" : "lg"} full={look !== "quiet"} icon={<Keyboard className="sb-icon" />} onClick={() => finish("typed")}>
      Type my answers instead
    </Button>
  );

  const scene = state === "ask" ? "idle" : state === "check" ? "listen" : state === "heard" ? "heard" : "off";
  const picture = <MicScene scene={scene} voice={listening && voice} beat={listening ? beat : ""} />;
  /** A phone reads down from the cover. A laptop opens the binder, with the words where Before you start had them. */
  const layout = (words: ReactNode) =>
    wide ? (
      <>
        <Masthead bar={<AppBar back={props.back} />} />
        <div className="page binder-spread">
          <div className="binder-spread__page binder-spread__page--left sb-miccheck">{words}</div>
          <div className="binder-spread__page binder-spread__page--right">{picture}</div>
          <span className="sb-rings binder-spread__rings" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </div>
      </>
    ) : (
      <>
        <Masthead bar={<AppBar back={props.back} />}>{picture}</Masthead>
        <div className="page sb-miccheck">{words}</div>
      </>
    );

  if (state === "ask") {
    const switchOn = keep && (onDevice === "downloading" || onDevice === "available");
    return layout(
      <>
        <h1 className="sb-miccheck__title">Check your microphone</h1>
        <p className="sb-miccheck__lead">{VOICE_NOTICE}</p>
        {offered ? (
          <div className="sb-switchrow">
            <label className="sb-switchrow__label" htmlFor={switchId}>
              Keep my speech on this device
            </label>
            {switchOn && (
              <p className="sb-switchrow__hint" id={hintId}>
                This browser turns your speech into text on this device.
              </p>
            )}
            <input
              id={switchId}
              className="sb-switch"
              type="checkbox"
              role="switch"
              checked={switchOn}
              disabled={onDevice === "downloading"}
              aria-describedby={switchOn ? hintId : undefined}
              onChange={(e) => void choose(e.target.checked)}
            />
          </div>
        ) : (
          onDevice === "available" && <p className="sb-miccheck__fine">This browser turns your speech into text on this device.</p>
        )}
        <p className="sb-lockline">
          <Lock className="sb-icon" aria-hidden="true" />
          <span>{PRODUCT_NAME} keeps only the words, never a recording.</span>
        </p>
        <div className="sb-miccheck__actions">
          <Button size="lg" full icon={<Mic className="sb-icon" />} onClick={allow}>
            Turn on the microphone
          </Button>
          <p className="sb-miccheck__fine">Your browser will ask to use the microphone next.</p>
          {typeInstead("quiet")}
        </div>
      </>,
    );
  }

  const slip = state === "check" || state === "silent" || state === "heard";
  return layout(
    <>
      <h1 className="sb-visually-hidden">Check your microphone</h1>
      <p className={slip ? "sb-miccheck__status" : "sb-miccheck__status sb-miccheck__status--long"} role="status" tabIndex={-1} ref={statusRef}>
        {state === "check" && (
          <>
            Waiting to hear you
            <small>Say a sentence out loud, like your name and your unit number.</small>
          </>
        )}
        {state === "silent" && "Still nothing. Check the mic isn't muted, or type instead."}
        {state === "heard" && "We can hear you."}
        {state === "denied" &&
          "That's fine. You can type your answers, and your score works the same way. To speak later, allow the microphone for this site in your browser's settings, then try again."}
        {state === "unsupported" &&
          `Speaking doesn't work in this browser. You can type your answers, and your score works the same way. To speak, open ${PRODUCT_NAME} in Chrome or Safari.`}
      </p>
      {slip && (
        // What the mic heard, on a taped slip of paper in your blue
        <div className="sb-slip">
          {words.settled || words.guessing ? (
            <p className="sb-slip__words" aria-live="polite">
              {words.settled}
              {words.guessing && <span className="sb-slip__guess">{(words.settled ? " " : "") + words.guessing}</span>}
            </p>
          ) : (
            <p className="sb-slip__words sb-slip__words--empty">Your words will show here.</p>
          )}
        </div>
      )}
      {/* Its line is kept free until it's true, so nothing moves under a finger */}
      {(state === "check" || state === "heard") && <p className="sb-miccheck__fine">{listening ? "Listening… Nothing from this check is saved." : "\u00a0"}</p>}
      <div className="sb-miccheck__actions">
        {state === "check" && typeInstead("quiet")}
        {state === "silent" && (
          <>
            <Button size="lg" full icon={<RotateCcw className="sb-icon" />} onClick={allow}>
              Try the microphone again
            </Button>
            {typeInstead("secondary")}
          </>
        )}
        {state === "heard" && (
          <Button size="lg" full onClick={() => finish("voice")}>
            Sounds good
          </Button>
        )}
        {(state === "denied" || state === "unsupported") && (
          <Button size="lg" full icon={<Keyboard className="sb-icon" />} onClick={() => finish("typed")}>
            Type my answers
          </Button>
        )}
        {state === "denied" && (
          <Button variant="quiet" icon={<RotateCcw className="sb-icon" />} onClick={allow}>
            Try the microphone again
          </Button>
        )}
      </div>
    </>,
  );
}
