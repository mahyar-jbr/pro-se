/**
 * The practice round: the hearing table and the part track on the cover, the record on the page,
 * and the answer dock (voice or typed). The guard's help and crisis cards arrive in the record.
 * After your last answer the round's last words are said, or shown for as long as they take to read,
 * and then it goes on to Between rounds, whose score has been worked out meanwhile.
 */
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type Ref } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import type { AiSpeaker, NextTurnInfo, Phase, Referral, RoundStepRes, StartRoundReq, Turn } from "../../../api/contract";
import { ApiRequestError, MESSAGES, api, keepTrying } from "../api/client";
import { askForScore } from "../api/score";
import { useCase } from "../api/useCase";
import { Ellipsis, FileText, MessageSquare, Pause, Phone, RotateCcw } from "lucide-react";
import { BackGuard } from "../components/BackGuard";
import { DayNight } from "../components/DayNight";
import { type AnswerMode, type RoundLabel, savedMode } from "../components/BeforeRound";
import { Button, ButtonAnchor, ButtonLink, IconButton } from "../components/Button";
import { ExhibitItem, ExhibitList, ViewExhibit, exhibitLook, usableExhibits } from "../components/casebits";
import { AppBar, Masthead } from "../components/frame";
import { AnswerDock, CasePage, HearingRoom, LastDock, PhaseTrack, Transcript, Turn as TurnEntry, type NewLines, type RoomMood } from "../components/round";
import type { MouthSource } from "../components/cast";
import { castFaces, castLines, type CastLine } from "../lib/cast";
import { useOneTap } from "../components/useOneTap";
import { useWide } from "../components/useWide";
import { CrisisNumbers, CrisisWords, Loading, Notice } from "../components/notices";
import { ActionList, Dialog, Sheet } from "../components/overlays";
import { formatDay, todayInToronto } from "../lib/dates";
import { answerLabel, budgetLine, deciderRole, partsFor, wordBudget, wordCount } from "../lib/hearing";
import { markMove } from "../lib/nav";
import {
  Listener,
  canListen,
  canSpeak,
  listenProblem,
  loadVoices,
  onDeviceStatus,
  pickVoices,
  speak,
  stopSpeaking,
  unlockSpeech,
  type Answer,
  type OnDevice,
  type Voicing,
} from "../voice/voice";
import { LETTERS_MAX_MS, lettersMs } from "../voice/mouth";
import { naturalVoicesOn, playLine, playThroughSilentSwitch, prepareLine, restAudio, unlockAudio } from "../voice/player";
import { usePageTitle } from "../components/newPage";

const READ_ALOUD_KEY = "shadowbox.readAloud";
/** The time now. Only event handlers and timers call it, never render. */
const nowMs = () => Date.now();
/** Motion only when the browser says it's welcome: reduced motion, or no way to ask, gets the calm version. */
const calmMotion = () => typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The record's own page where it scrolls by itself (a laptop), or null where the whole window scrolls. */
function recordPage(log: HTMLElement | null) {
  const page = log?.closest<HTMLElement>(".round__page");
  return page && getComputedStyle(page).overflowY === "auto" ? page : null;
}

/** How far down the record is, and how far down it goes. */
function recordPlace(log: HTMLElement | null) {
  const page = recordPage(log);
  const { scrollHeight, clientHeight } = page ?? document.documentElement;
  return { at: page ? page.scrollTop : window.scrollY, end: scrollHeight - clientHeight };
}

/** The record's lines since your last answer, oldest first. The newest is always there, even when it's yours. */
function linesSince(log: HTMLElement | null) {
  const lines: Element[] = [];
  for (let line = log?.lastElementChild; line && !(lines[0] && line.querySelector(".sb-turn--user")); line = line.previousElementSibling) lines.unshift(line);
  return lines;
}

/** Where the record's window starts: under the round's bar, which stays at the top on a phone, or 0 where it scrolls away. */
function underBar(log: HTMLElement | null) {
  const bar = log?.closest(".round")?.querySelector(".sb-appbar");
  return bar && getComputedStyle(bar).position === "fixed" ? bar.getBoundingClientRect().bottom : 0;
}

/**
 * What you answer with, the mic or the box you type in, where the answer box isn't pinned: with large
 * text on a small phone it goes on after the record. After your last answer it's Skip. Null where the
 * box is pinned, or a row of its own on a laptop.
 */
function looseAnswer(log: HTMLElement | null, dock: HTMLElement | null) {
  return dock && !recordPage(log) && getComputedStyle(dock).position === "static" ? dock.querySelector("textarea, .sb-mic, .sb-dock--last button") : null;
}

/**
 * How far to scroll so a line of the record ends clear of the answer box, in pixels: 0 or less when it
 * already does. An answer box that isn't pinned can be below the window, so the window's end counts too,
 * and for the box itself, or something in it, nothing else does.
 */
function behindDock(line: Element | null | undefined, dock: HTMLElement | null) {
  const box = dock?.getBoundingClientRect();
  if (!line || !dock || !box?.height) return 0;
  return line.getBoundingClientRect().bottom + 12 - Math.min(dock.contains(line) ? Infinity : box.top, window.innerHeight);
}

/** Your newest words still show above the answer box while your line ends less than this past its place. A line of words is 28px. */
const WORDS_SHOW = 24;

/** Each entry in the record, with when it started in the round. An AI line also says what kind of line it is, for the cast. */
type Item = ({ key: string; turn: Turn; cast?: CastLine } | { key: string; referral: Referral }) & { at?: number };
type Spoken = { key: string; turn: Turn };
/** Where AI lines are from: their round, and the answer they came after. */
type Source = { roundId: string; clientTurnId?: string };

/** The line you have to answer: the newest of theirs. A pause for distress asks nothing, so after one it's still the line before it. */
function questionIn(items: Item[]) {
  let question: Item | undefined;
  let before: Item | undefined;
  for (const item of items) {
    if ("turn" in item && item.turn.speaker === "user") before = question;
    else if ("turn" in item) question = item;
    else if (item.referral.kind === "crisis") question = before;
  }
  return question;
}

/** Whether there's an answer to score. Words that brought the crisis card aren't one, and each card follows one of your turns. */
function hasAnswer(items: Item[]) {
  const yours = items.filter((it) => "turn" in it && it.turn.speaker === "user").length;
  return yours > items.filter((it) => "referral" in it && it.referral.kind === "crisis").length;
}

/** `closing`: your last answer is in, and the round's last words are being said. */
type Status = "failed" | "starting" | "active" | "sending" | "closing" | "paused" | "conflict" | "ended" | "done";
type Problem = { message: string; canRetry: boolean };

const NO_ANSWER: Answer = { text: "", openMs: 0 };
/** Without sound, the round's last words stay up at the pace of subtitles: 20 characters a second. */
const READ_MS_PER_CHAR = 50;
/** From the round's last word to its score: a breath. */
const BREATH_MS = 1200;
/** The longest speaking time the server takes: 15 minutes, far past any answer's time limit. */
const MAX_SPOKEN_MS = 900_000;
/** The longest answer the server takes, in characters: about 700 words, or nearly five minutes of talking. */
const MAX_ANSWER_CHARS = 4000;

const errorMessage = (e: unknown) => (e instanceof ApiRequestError ? e.message : MESSAGES.server);

export function Rehearsal() {
  const { id: caseId = "" } = useParams();
  // How the round was started, and the bar's words until the case has loaded here
  const arrived = useLocation().state as ({ mode?: AnswerMode } & Partial<RoundLabel>) | null;
  const chosen = arrived?.mode;
  const navigate = useNavigate();

  const [progress, setProgress] = useState<Exclude<Status, "paused">>("starting");
  const [attempt, setAttempt] = useState(0); // each start of a round here
  // Kept apart from the rest, so an answer on its way is still on its way after a pause
  const [paused, setPaused] = useState(false);
  const inRound = progress === "active" || progress === "sending" || progress === "closing";
  const status: Status = paused && inRound ? "paused" : progress;
  const live = inRound && !paused;
  // The room as the round begins: low and empty, then lit, then everyone settles (null once it's up)
  const [arrival, setArrival] = useState<"dim" | "lit" | "settle" | null>("dim");
  const openedAt = useRef(nowMs());
  const [roundId, setRoundId] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [phase, setPhase] = useState<Phase>("roll_call");
  const [next, setNext] = useState<NextTurnInfo | null>(null);
  // The answer you haven't sent: in the box, or in the record while you answer by voice. The mic goes
  // on from it, unless it's whole: you tapped Stop and it didn't send, so the mic starts it again.
  const [draft, setDraft] = useState<Answer & { whole?: boolean }>(NO_ANSWER);
  const [pending, setPending] = useState<{ clientTurnId: string; text: string } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [startProblem, setStartProblem] = useState<{ message: string; timelineFirst: boolean } | null>(null);
  // Why Send did nothing: the box was empty, or held more than the server takes
  const [refused, setRefused] = useState<"empty" | "long" | null>(null);
  const submissionRef = useRef<{ roundId: string; sending: boolean } | null>(null);
  const conflictRef = useRef<HTMLElement>(null);
  const { state: caseState } = useCase(caseId);
  // The kind of hearing names the speakers and orders the parts: from the case, or from Before you start until it loads
  const caseType = caseState.status === "ready" ? caseState.data.type : arrived?.caseType;

  useEffect(() => {
    if (conflict) conflictRef.current?.focus();
  }, [conflict]);

  const scorePath = (id: string) => `/cases/${caseId}/rounds/${id}`;

  /**
   * A finished round goes to Between rounds, which scores it. A round with no answers has
   * nothing to score, so it stays here and says so.
   */
  function finish(id: string | null, answered: boolean, endedAt?: Phase) {
    if (!id || !answered) return;
    markMove("forward");
    navigate(scorePath(id), { replace: true, state: { endedAt, fresh: true }, viewTransition: true });
  }

  // ---- Voice ----------------------------------------------------------------
  const voiceIn = canListen();
  // The mic is blocked only when it failed (refused, missing). Choosing to type keeps "Use the mic" there.
  const [micBlocked, setMicBlocked] = useState(false);
  const [typing, setTyping] = useState(() => (chosen ?? savedMode()) === "typed");
  const [listening, setListening] = useState(false);
  // Whether the browser really listens yet. It only says "Listening" once it does, so no first words are lost unseen
  const [micOpen, setMicOpen] = useState(false);
  // Your line in the record until the reply saves it: its key, and when you began it
  const [line, setLine] = useState({ key: "", since: 0 });
  // The whole answer as the mic hears it, until the browser has settled the last words. Then it's the draft.
  const [caption, setCaption] = useState<{ settled: string; guessing: string } | null>(null);
  const [openMs, setOpenMs] = useState(0);
  const [voiceProblem, setVoiceProblem] = useState<string | null>(null);
  const [onDevice, setOnDevice] = useState<OnDevice>("unsupported");
  const [readAloud, setReadAloud] = useState(() => {
    try {
      return localStorage.getItem(READ_ALOUD_KEY) !== "off";
    } catch {
      return true;
    }
  });
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);
  // A line the mouths say without sound (replies muted, or nothing to read them), and what moves the talking mouth
  const [mouthing, setMouthing] = useState<string | null>(null);
  const [mouth, setMouth] = useState<MouthSource | null>(null);
  const [impatient, setImpatient] = useState(false);
  const listenerRef = useRef<Listener | null>(null);
  const rereading = useRef(false); // you've scrolled back up the record
  const micRef = useRef<HTMLButtonElement>(null);
  const skipRef = useRef<HTMLButtonElement>(null); // there only once your last answer is in
  // The device's own voices: not looked for yet, none (null), or the two picked
  const voicesRef = useRef<Record<AiSpeaker, Voicing> | null | undefined>(undefined);
  const [deviceVoices, setDeviceVoices] = useState<Record<AiSpeaker, Voicing> | null | undefined>(undefined);
  const speechRun = useRef(0);
  const speechAbort = useRef<AbortController | null>(null);
  const stopPlaying = useRef<(() => void) | null>(null);
  // Paused as of now, for a reply that comes meanwhile; it waits here to be read once the round goes on
  const pausedRef = useRef(false);
  const unread = useRef<(() => void) | null>(null);
  const impatientDone = useRef(false);
  // The lines still to be said, from the one being said now
  const unsaid = useRef<Spoken[]>([]);
  // Once your last answer is in: where its lines are from, and whether they've all been said
  const lastWords = useRef<Source | null>(null);
  const [lastSaid, setLastSaid] = useState(false);
  const readAloudRef = useRef(readAloud);
  useEffect(() => {
    readAloudRef.current = readAloud;
  }, [readAloud]);
  const micOn = voiceIn && !micBlocked;
  const mode = micOn && !typing ? "voice" : "typed";

  useEffect(() => {
    if (voiceIn) void onDeviceStatus().then(setOnDevice);
    const listener = listenerRef;
    const run = speechRun;
    const playing = stopPlaying;
    return () => {
      listener.current?.abort();
      run.current++; // cancels any reply still being read
      playing.current?.();
      stopSpeaking();
      restAudio();
    };
  }, [voiceIn]);

  // Only voices on the device read replies here; with none, it's as if the browser couldn't speak
  useEffect(() => {
    if (!canSpeak()) return;
    let live = true;
    void loadVoices().then((all) => {
      if (voicesRef.current === undefined) voicesRef.current = pickVoices(all);
      if (live) setDeviceVoices(voicesRef.current);
    });
    return () => {
      live = false;
    };
  }, []);
  const voiceOut = naturalVoicesOn() || (canSpeak() && deviceVoices !== null);

  // The listening clock, so the user sees time against the limit. It counts while the mic is open.
  useEffect(() => {
    if (!listening) return;
    const timer = setInterval(() => listenerRef.current && setOpenMs(listenerRef.current.openMs), 250);
    return () => clearInterval(timer);
  }, [listening]);
  const elapsed = (caption ? openMs : draft.openMs) / 1000;

  /** The device's own voices, looked for once: null when none is on the device. */
  async function deviceVoicings() {
    if (voicesRef.current === undefined) voicesRef.current = pickVoices(await loadVoices());
    return voicesRef.current;
  }

  /**
   * Says the new replies in order: in the natural voices where they're on, else the device's own
   * voice. With replies muted, or nothing to read them aloud, the mouths alone say each line and
   * the dock is ready at once. A newer run (or Skip) cancels the rest.
   */
  async function speakReplies(replies: Spoken[], round: Source) {
    if (replies.length === 0) return;
    const run = ++speechRun.current;
    if (!readAloudRef.current) return mouthReplies(replies, run);
    const controller = new AbortController();
    speechAbort.current = controller;
    // Ask for every line's voice at once, so the next one is ready as one ends
    const prepared = naturalVoicesOn()
      ? replies.map((r) => prepareLine({ ...round, seq: r.turn.seq, speaker: r.turn.speaker as AiSpeaker, text: r.turn.text }, controller.signal))
      : [];
    for (const [i, r] of replies.entries()) {
      if (speechRun.current !== run) return;
      unsaid.current = replies.slice(i);
      setSpeakingKey(r.key);
      setMouth(null);
      const buffer = await (prepared[i] ?? null);
      const playing = buffer && speechRun.current === run ? await playLine(buffer) : null;
      if (speechRun.current !== run) {
        playing?.stop();
        return;
      }
      if (playing) {
        stopPlaying.current = playing.stop;
        setMouth({ kind: "voice", analyser: playing.analyser });
        const heard = await playing.ended;
        stopPlaying.current = null;
        if (heard) continue;
      }
      const voices = canSpeak() ? await deviceVoicings() : null;
      if (speechRun.current !== run) return;
      if (!voices) {
        // Nothing here can read it aloud: the mouths say the rest, and the person can answer now
        setSpeakingKey(null);
        return mouthReplies(replies.slice(i), run);
      }
      setMouth({ kind: "letters", text: r.turn.text, loop: true });
      const spoken = await speak(r.turn.text, voices[r.turn.speaker as AiSpeaker]);
      if (!spoken) voicesRef.current = null; // stuck: the rest of the round doesn't wait on it
    }
    if (speechRun.current === run) {
      unsaid.current = [];
      setSpeakingKey(null);
      setMouth(null);
    }
  }

  /**
   * Without sound, the mouths say each line in turn (up to 8 seconds each), so it's clear who is
   * talking. Nothing waits on them, but the round's last words: those get the time it takes to read them.
   */
  async function mouthReplies(replies: Spoken[], run: number) {
    const last = lastWords.current !== null;
    for (const [i, r] of replies.entries()) {
      if (speechRun.current !== run) return;
      unsaid.current = replies.slice(i);
      setMouthing(r.key);
      setMouth({ kind: "letters", text: r.turn.text, whole: last });
      await new Promise((done) => window.setTimeout(done, last ? r.turn.text.length * READ_MS_PER_CHAR : lettersMs(r.turn.text, LETTERS_MAX_MS)));
    }
    if (speechRun.current === run) {
      unsaid.current = [];
      setMouthing(null);
      setMouth(null);
    }
  }

  /** Says the round's last words, or what a pause left of them. Once they're all said, the score opens by itself. */
  async function sayLastWords(from: Source) {
    await speakReplies(unsaid.current, from);
    if (unsaid.current.length === 0) setLastSaid(true);
  }

  function skipSpeech() {
    speechRun.current++;
    speechAbort.current?.abort();
    speechAbort.current = null;
    stopPlaying.current?.();
    stopPlaying.current = null;
    stopSpeaking();
    setSpeakingKey(null);
    setMouthing(null);
    setMouth(null);
  }

  function toggleReadAloud(on: boolean) {
    readAloudRef.current = on;
    setReadAloud(on);
    try {
      localStorage.setItem(READ_ALOUD_KEY, on ? "on" : "off");
    } catch {
      // storage off: the switch still works for this visit
    }
    const last = lastWords.current;
    if (!on || last) skipSpeech();
    if (last) void sayLastWords(last); // no reply comes after these, so they go on from here, aloud or not
  }

  /** A new line of yours in the record. */
  const beginLine = () => setLine({ key: crypto.randomUUID(), since: nowMs() });

  function startListening() {
    skipSpeech(); // the mic never listens over a reply
    setVoiceProblem(null);
    setProblem(null);
    const before = draft.whole || !draft.text.trim() ? NO_ANSWER : draft;
    setMicOpen(false);
    const listener = new Listener({
      onDevice: onDevice === "available",
      before,
      onOpen: () => setMicOpen(true),
      onText: (settled, guessing) => {
        // The browser may still settle the last words after the round has ended: they go nowhere
        if (submissionRef.current?.roundId === roundId) setCaption({ settled, guessing });
      },
      onProblem: (code) => {
        const found = listenProblem(code);
        if (!found) return;
        keepWords();
        setVoiceProblem(found.message);
        if (found.blocksMic) setMicBlocked(true);
        setFocusTarget("answer");
      },
    });
    try {
      listener.start();
    } catch {
      setVoiceProblem("Speech stopped working. Try again, or type your answer.");
      return;
    }
    listenerRef.current = listener;
    if (!before.text) beginLine(); // else your line goes on where it is
    rereading.current = false;
    setCaption({ settled: before.text, guessing: "" });
    setOpenMs(before.openMs);
    setListening(true);
  }

  /**
   * Stop sends the answer. From this tap until the reply has played, the mic can't open again: not
   * while the browser settles the last words, nor while the answer is on its way.
   */
  async function stopListening() {
    const listener = listenerRef.current;
    if (!listener) return;
    listenerRef.current = null;
    setListening(false);
    setProgress("sending");
    const stopped = listener.stop();
    setOpenMs(listener.openMs); // the clock holds here
    const answer = await stopped;
    if (submissionRef.current?.roundId !== roundId) return;
    setCaption(null);
    if (!answer) {
      setProgress("active");
      setVoiceProblem("We didn't catch that. Try again, or type your answer.");
      return;
    }
    setDraft({ ...answer, whole: true }); // stays if sending fails
    await send(answer);
  }

  /** Closes the mic and quiets any reply. */
  function stopVoice() {
    listenerRef.current?.abort();
    listenerRef.current = null;
    setListening(false);
    setCaption(null);
    skipSpeech();
  }

  /** The mic closes without Stop. The words already heard stay, to go on from by voice or to type on after. */
  function keepWords() {
    const heard = listenerRef.current?.heard;
    if (heard) setDraft(heard);
    stopVoice();
  }

  // ---------------------------------------------------------------------------

  const roundStart = useRef(0);
  const [startedAt, setStartedAt] = useState(0);
  const [slow, setSlow] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const readAloudId = useId();
  const [exhibitsOpen, setExhibitsOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [crisisOpen, setCrisisOpen] = useState(false);

  // A reply that's slow says so after 10 seconds. Nothing is lost by waiting.
  useEffect(() => {
    if (status !== "sending") return;
    const timer = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(timer);
  }, [status]);

  // When the page goes to the background (a call, the app switcher, the screen locking), the round pauses.
  const pauseRef = useRef(pause);
  useEffect(() => {
    pauseRef.current = pause;
  });
  useEffect(() => {
    if (!live) return;
    const onHide = () => {
      if (document.visibilityState === "hidden") pauseRef.current();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [live]);

  // The screen stays on while a round starts and for its length, so it doesn't lock in the middle of an answer.
  // Once it's live the lock is asked for again: a look at another page meanwhile has ended the first one.
  const starting = status === "starting";
  useEffect(() => {
    if (!live && !starting) return;
    let lock: WakeLockSentinel | null = null;
    let wanted = true;
    void navigator.wakeLock
      ?.request("screen")
      .then((l) => {
        if (wanted) lock = l;
        else void l.release();
      })
      .catch(() => {});
    return () => {
      wanted = false;
      void lock?.release();
    };
  }, [live, starting]);

  const wide = useWide();
  const oneTap = useOneTap();
  const roundTitle = useId();
  const answerRef = useRef<HTMLTextAreaElement>(null);
  const crisisRef = useRef<HTMLElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const problemRef = useRef<HTMLElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const questionRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLFormElement>(null);
  const [focusTarget, setFocusTarget] = useState<"answer" | "problem" | "crisis" | "end" | "skip" | null>(null);

  // On a laptop the round fills the window, so it opens at the top whatever the last screen's scroll was.
  useLayoutEffect(() => {
    if (wide) document.documentElement.scrollTop = 0;
  }, [wide]);

  // The record goes down by itself to keep what you need above the answer box. Someone who scrolls
  // back up to reread something is left there, until they come back down or something new comes.
  const leftAt = useRef(0); // how far down it last went
  const goDown = useCallback((by: number) => {
    const page = recordPage(logRef.current);
    if (by > 0 && page) page.scrollTop += by;
    else if (by > 0) window.scrollBy(0, by);
    leftAt.current = recordPlace(logRef.current).at;
  }, []);
  useEffect(() => {
    const onScroll = () => {
      const { at, end } = recordPlace(logRef.current);
      rereading.current = at < Math.min(leftAt.current, end) - WORDS_SHOW; // a smaller answer box moves the end up
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true }); // the record's own scroll doesn't bubble
    return () => window.removeEventListener("scroll", onScroll, { capture: true });
  }, []);

  /**
   * Keeps the question you have to answer in view above the answer box, with as many of the lines
   * before it as fit. A help or care card comes after the question: it shows as far as it goes
   * without pushing out the question's words or, on a phone, the reply it came with. On a laptop, a
   * reply read aloud to someone answering by voice shows from its start, and the record follows the
   * voice down to the question. So it does where the answer box isn't pinned: there the line to read,
   * or a help card that comes without one, starts at the top, and as much of the box as fits follows.
   */
  const showQuestion = useCallback(() => {
    const log = logRef.current;
    const question = questionRef.current;
    const lines = linesSince(log);
    const last = lines.at(-1);
    if (!log || !question || !last || rereading.current) return;
    const page = recordPage(log);
    const loose = looseAnswer(log, dockRef.current);
    const card = last.matches(".sb-notice--help, .sb-notice--crisis");
    // Only the voice dock has the mic: someone typing can answer while the reply is still being read.
    // After the last answer everyone follows the voice, or without sound the line whose turn it is
    const read = (page || loose) && (micRef.current || skipRef.current) ? log.querySelector(".sb-turn--speaking, [data-its-turn]") : null;
    const words = (line: Element) => line.querySelector(".sb-turn__text") ?? line;
    const first = card && page ? words(question) : lines.includes(question) ? lines[0]! : question;
    const top = page ? page.getBoundingClientRect().top + parseFloat(getComputedStyle(page).paddingTop) : underBar(log); // a laptop's record fades over its padding
    const behind = (line: Element) => behindDock(line, dockRef.current);
    const from = (line: Element) => line.getBoundingClientRect().top - top;
    if (loose) {
      const line = read ?? (lines.includes(question) || last.matches(".sb-notice--crisis") ? question : last);
      goDown(Math.min(behind(dockRef.current!), from(words(line)) - 8)); // a name ends 8px over its words, so none of it shows
    } else goDown(Math.max(Math.min(behind(last), from(first)), behind(read ?? (card ? question : last))));
  }, [goDown]);
  useLayoutEffect(() => {
    rereading.current = false;
    showQuestion();
  }, [items.length, status, wide, showQuestion]);

  // While you answer by voice, your words show in the record from the first one until they're saved
  const yourWords = caption ?? { settled: draft.text.trim(), guessing: "" };
  const yourLine: Item | null =
    mode === "voice" && (caption || yourWords.settled)
      ? { key: line.key, turn: { seq: -1, speaker: "user", text: yourWords.settled }, at: (line.since - startedAt) / 1000 }
      : null;
  const lineShown = yourLine !== null;
  // The round's last words without sound: the line whose turn it is
  const quietLine = status === "closing" ? mouthing : null;

  // Your own line goes in at the end of the record as the mic opens, and grows as your words are
  // heard: its newest words stay in view above the answer box, or with the mic where the box isn't pinned
  const followWords = useCallback(() => {
    const behind = behindDock(looseAnswer(logRef.current, dockRef.current) ?? logRef.current?.lastElementChild, dockRef.current);
    if (!rereading.current && behind >= WORDS_SHOW) goDown(behind);
  }, [goDown]);
  useLayoutEffect(() => {
    if (!lineShown) return;
    rereading.current = false;
    window.addEventListener("resize", followWords);
    return () => window.removeEventListener("resize", followWords);
  }, [lineShown, wide, followWords]);
  useLayoutEffect(() => {
    if (lineShown) followWords();
  }, [lineShown, caption, wide, followWords]);

  // The question stays in view as the voice goes on to the next line or ends, as you type (new text
  // in place of old shrinks the answer box for a moment, which moves the record), as you change how
  // you answer, and as the answer box or the window changes size
  useLayoutEffect(() => {
    if (live && !lineShown) showQuestion();
  }, [live, lineShown, speakingKey, quietLine, mode, draft.text, showQuestion]);
  useEffect(() => {
    const page = logRef.current?.closest(".round__page");
    if (!live || lineShown || !page || !dockRef.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(showQuestion);
    observer.observe(page);
    observer.observe(dockRef.current);
    // Android's keyboard makes the window shorter, but not the page or the box in it
    window.addEventListener("resize", showQuestion);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", showQuestion);
    };
  }, [live, lineShown, showQuestion]);

  /**
   * For a new part's card on a phone: where the bar ends, where the lines since your last answer
   * start in the window, and the newest of them, or the answer box where that's higher.
   */
  const newLines = useCallback((): NewLines | null => {
    const lines = linesSince(logRef.current);
    if (!lines.length) return null;
    const dock = dockRef.current?.getBoundingClientRect().top ?? window.innerHeight;
    const top = (line: Element) => Math.min(line.getBoundingClientRect().top, dock);
    return { from: underBar(logRef.current), first: top(lines[0]!), newest: top(lines.at(-1)!) };
  }, []);

  useEffect(() => {
    if (!focusTarget) return;
    const at = document.activeElement;
    const box = at?.closest('[aria-modal="true"]') ? null : answerRef.current; // a sheet you've opened keeps focus
    // You answer in the box or with the mic. The mic takes focus only when it's nowhere, because the
    // button you pressed has gone (Use the mic, Keep practising), never from something you moved on to.
    // An error does the same: its Try again has focus back when you pressed it and that failed too
    const lost = at === document.body;
    const notice = lost ? problemRef.current : null;
    const el = {
      answer: box ?? (lost ? micRef.current : null),
      problem: notice?.querySelector("button") ?? notice,
      crisis: crisisRef.current,
      end: endRef.current,
      skip: lost ? skipRef.current : null, // the box or the mic you answered with has gone
    }[focusTarget];
    el?.focus({ preventScroll: focusTarget === "answer" || focusTarget === "skip" });
    // Taller than the window (large text), the care card would come up by its end: it's read from its start
    if (el && el === crisisRef.current && !recordPage(logRef.current)) {
      const start = el.getBoundingClientRect().top - underBar(logRef.current);
      if (start < 0) window.scrollBy(0, start - 12);
    }
    if (box && el === box) {
      // A box that opens with words in it has its cursor in front of them: put it after, where typing goes on
      box.setSelectionRange(box.value.length, box.value.length);
      box.scrollTop = box.scrollHeight;
    }
    setFocusTarget(null);
  }, [focusTarget, status]);

  function addStep(step: RoundStepRes, userTurn?: Item, clientTurnId?: string) {
    const added: Item[] = [];
    const at = (nowMs() - roundStart.current) / 1000;
    if (userTurn) added.push(userTurn);
    const lines = castLines(step);
    step.replies.forEach((reply, i) => {
      const cast = lines[i];
      added.push({ key: `t${reply.seq}`, turn: reply, at, ...(cast ? { cast } : {}) });
    });
    if (step.referral) added.push({ key: crypto.randomUUID(), referral: step.referral });
    setSlow(false);
    setItems((prev) => [...prev, ...added]);
    const replies = added.filter((it): it is Spoken => "turn" in it && it.turn.speaker !== "user");
    const from: Source = { roundId: step.roundId, ...(clientTurnId ? { clientTurnId } : {}) };
    const crisis = step.referral?.kind === "crisis";
    const over = !crisis && (step.roundDone || !step.next);
    if (over) {
      lastWords.current = from;
      unsaid.current = replies;
    }
    const read = () => void (over ? sayLastWords(from) : speakReplies(replies, from));
    // Paused meanwhile, the round stays paused, and quiet. The crisis card's line never waits.
    if (pausedRef.current && !crisis) unread.current = read;
    else read();
    setPhase(step.phase);
    setNext(step.next);
    if (crisis) {
      setCrisisOpen(true);
      setProgress("active");
      holdRound(true);
      setFocusTarget("crisis");
    } else if (over) {
      askForScore(step.roundId);
      // From here a reload opens the score, not another round
      window.history.replaceState(window.history.state, "", scorePath(step.roundId));
      setProgress("closing");
      setFocusTarget("skip");
    } else {
      setProgress("active");
      setFocusTarget("answer");
    }
  }

  /**
   * As the round begins, once: the room waits in low light with its desks empty (at least half a
   * second, however quick the start), the light comes up, everyone settles, and the first line
   * comes. With reduced motion it's one short fade. Coming back from a pause never replays it.
   */
  async function lightsUp() {
    if (calmMotion()) {
      setArrival(null);
      return;
    }
    const wait = (ms: number) => new Promise((done) => window.setTimeout(done, ms));
    await wait(Math.max(0, 500 - (nowMs() - openedAt.current)));
    setArrival("lit");
    await wait(1000);
    setArrival("settle");
    await wait(800);
    setArrival(null);
  }

  /** The round has started: the lights come up, then its first line comes. */
  async function begin(step: RoundStepRes, signal: AbortSignal) {
    // Known at once, so the bar counts this round right while the lights come up
    submissionRef.current = { roundId: step.roundId, sending: false };
    setRoundId(step.roundId);
    await lightsUp();
    if (signal.aborted) return;
    roundStart.current = nowMs();
    setStartedAt(roundStart.current);
    setItems([]);
    lastWords.current = null;
    setLastSaid(false);
    // Someone who went to another page while it started comes back to a paused round, with nothing missed
    if (document.visibilityState === "hidden") holdRound(true);
    addStep(step);
  }

  /**
   * iOS plays sound only from a tap. The tap that starts a round opens it; a round reached without
   * one (a reload, or an in-app browser bringing the page back) opens it at the next tap here.
   */
  function openSound() {
    if (!voiceOut || !readAloudRef.current) return;
    unlockSpeech();
    unlockAudio();
  }

  function retry() {
    openSound();
    impatientDone.current = false;
    if (status === "conflict") {
      setConflict(null);
      setItems([]);
      setRoundId(null);
    }
    setProgress("starting");
    holdRound(false);
    setStartProblem(null);
    setArrival("dim");
    openedAt.current = nowMs();
    setAttempt((n) => n + 1);
  }

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The round starts as the screen opens (the tap that opened it unlocked speech on iPhone), and at each
  // retry. It keeps trying while the backend wakes, until you leave: the same start, sent again, gets the
  // round it already opened (SB-180).
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const body: StartRoundReq = { caseId, mode };
    keepTrying(() => api("POST /rounds", { body, signal }), signal)
      .then((step) => begin(step, signal))
      .catch((e: unknown) => {
        if (signal.aborted) return;
        setStartProblem({ message: errorMessage(e), timelineFirst: e instanceof ApiRequestError && e.code === "invalid_input" });
        setProgress("failed");
        setFocusTarget("problem");
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each attempt
  }, [attempt]);

  async function send(answer: Answer = draft) {
    const submission = submissionRef.current;
    if (status !== "active" || !roundId || submission?.roundId !== roundId || submission.sending) return;
    const text = answer.text.trim();
    if (!text || text.length > MAX_ANSWER_CHARS) {
      setRefused(text ? "long" : "empty");
      setProblem(null);
      setProgress("active");
      if (mode === "typed") answerRef.current?.focus();
      else {
        // A spoken answer can only be shortened in the box, so the box opens with the words in it
        setTyping(true);
        setFocusTarget("answer");
      }
      return;
    }
    submission.sending = true;
    skipSpeech(); // answering ends any reply still being read
    openSound(); // in the tap, so the replies can be heard even if this round opened without one
    setRefused(null);
    setProblem(null);
    setVoiceProblem(null);
    // Same text after a failure: reuse the id, so the server never saves the turn twice.
    const same = pending?.text === text ? pending : null;
    const clientTurnId = same?.clientTurnId ?? crypto.randomUUID();
    const spokenMs = answer.typed ? undefined : Math.min(answer.openMs, MAX_SPOKEN_MS);
    setPending({ clientTurnId, text });
    // Your line in the record becomes the saved one, in its place, with the time you began it. A typed
    // answer takes the time it goes.
    const { key, since } = yourLine ? line : { key: clientTurnId, since: nowMs() };
    const at = (since - roundStart.current) / 1000;
    setSlow(false);
    setProgress("sending");
    try {
      const step = await api("POST /turn", { body: { roundId, clientTurnId, text, ...(spokenMs != null ? { spokenMs } : {}) } });
      if (submissionRef.current !== submission) return;
      setDraft(NO_ANSWER);
      setPending(null);
      const userTurn: Item = { key, turn: { seq: -1, speaker: "user", text, ...(spokenMs != null ? { spokenMs } : {}) }, at };
      addStep(step, userTurn, clientTurnId);
    } catch (e) {
      if (submissionRef.current !== submission) return;
      setSlow(false);
      if (e instanceof ApiRequestError && e.status === 409) {
        submissionRef.current = null;
        stopVoice();
        setPending(null);
        setDraft(NO_ANSWER);
        setConflict(e.message);
        setProgress("conflict");
        return;
      }
      const canRetry = !(e instanceof ApiRequestError && (e.code === "rate_limited" || e.code === "invalid_input"));
      setProblem({ message: errorMessage(e), canRetry });
      setProgress("active");
      setFocusTarget("problem");
    } finally {
      submission.sending = false;
    }
  }

  function endRound() {
    setMoreOpen(false);
    setLeaveOpen(false);
    submissionRef.current = null;
    stopVoice();
    setDraft(NO_ANSWER); // an answer that wasn't sent ends with its round
    setRefused(null);
    if (!micBlocked) setVoiceProblem(null); // a blocked mic still is in the next round, and it says why
    setProgress("ended");
    setProblem(null);
    setFocusTarget("end");
    finish(roundId, hasAnswer(items), phase);
  }

  /** After the round's last words, or past them with Skip: the score. */
  function openScore() {
    skipSpeech();
    finish(roundId, true);
  }

  /** Pauses the round, or lets it go on. */
  function holdRound(on: boolean) {
    pausedRef.current = on;
    setPaused(on);
  }

  /** View opened a file: the mic closes with the words so far, even where the round stays in view beside it. */
  function closeMic() {
    if (listenerRef.current) keepWords();
  }

  function pause() {
    if (listenerRef.current) keepWords();
    else skipSpeech(); // an answer on its way stays in the record
    holdRound(true);
    setFocusTarget("end");
  }

  function resume() {
    setCrisisOpen(false);
    holdRound(false);
    const last = lastWords.current;
    // The crisis card can come on the round's last turn: no question is left, so the round is over
    if (!next && !last) {
      setProgress("done");
      setFocusTarget("end");
      finish(roundId, hasAnswer(items));
      return;
    }
    setFocusTarget(last ? "skip" : "answer");
    // A reply that came while the round was paused, or what the pause left of the round's last words
    const read = unread.current ?? (last && (() => void sayLastWords(last)));
    unread.current = null;
    if (!read) return;
    openSound(); // in the tap, as the reply is read now
    read();
  }

  // The case page and the exhibits sheet leave out a file that couldn't be read until it's replaced
  const exhibits = caseState.status === "ready" ? usableExhibits(caseState.data.exhibits) : [];
  const exhibitNumbers = caseState.status === "ready" ? exhibits.map((x) => x.number) : undefined;
  const words = wordCount(draft.text);

  const firstAdjudicatorKey = items.find((it) => "turn" in it && it.turn.speaker === "adjudicator")?.key;
  const lastUserItem = [...items].reverse().find((it) => "turn" in it && it.turn.speaker === "user");
  const question = questionIn(items);
  const lastCrisisItem = [...items].reverse().find((it) => "referral" in it && it.referral.kind === "crisis");
  // Who spoke last, so an answer is labelled for whoever asked
  const lastLine = [...items].reverse().find((it) => "turn" in it && it.turn.speaker !== "user");
  const askedBy = lastLine && "turn" in lastLine ? lastLine.turn.speaker : undefined;

  const crisis = status === "paused" && crisisOpen;
  // The cast's faces come from the part of the hearing and who is saying what, never from what was said (lib/cast.ts)
  const saying = items.find((it) => it.key === (speakingKey ?? mouthing));
  const castLine = saying && "turn" in saying ? (saying.cast ?? null) : null;
  const faces = castFaces({
    paused: status === "paused",
    line: castLine,
    waiting: status === "sending",
    answering: listening || (status === "active" && !speakingKey),
    impatient,
  });
  // The rep's one moment of impatience: once a round, for 2 seconds, while the adjudicator explains how the hearing will run
  const explaining = castLine?.speaker === "adjudicator" && castLine.phase === "procedure";
  useEffect(() => {
    if (!explaining || impatientDone.current) return;
    impatientDone.current = true;
    window.setTimeout(() => mounted.current && setImpatient(true), 1200);
    window.setTimeout(() => mounted.current && setImpatient(false), 3200);
  }, [explaining]);

  // On an iPhone set to silent, a typed round that reads its replies aloud plays like a media app,
  // so the voices are heard. Back to the browser's own choice when the round ends, replies are
  // muted, or the mic takes over (recording needs that choice).
  const playsThroughSilent = voiceOut && readAloud && mode === "typed" && inRound;
  useEffect(() => {
    if (!playsThroughSilent) return;
    return playThroughSilentSwitch();
  }, [playsThroughSilent]);
  const speakingTurn = items.find((it) => it.key === speakingKey);
  const lit = crisis ? null : listening ? "user" : speakingTurn && "turn" in speakingTurn ? speakingTurn.turn.speaker : null;
  const dockState = status === "sending" ? "waiting" : listening ? (micOpen ? "listening" : "opening") : speakingKey ? "speaking" : "ready";
  // Your line is in the record with the mic off: it goes on from there, unless that answer is whole
  const goesOn = dockState === "ready" && yourLine !== null && !draft.whole;
  // How the round feels, which the room shows in its light. An advice reply stays serious until the next question.
  const last = items.at(-1);
  const advising = last !== undefined && "referral" in last && last.referral.kind !== "crisis";
  const late = listening && next !== null && elapsed > next.timeLimitSec;
  const mood: RoomMood | null = crisis
    ? "care"
    : status === "paused"
      ? "hushed"
      : status === "sending"
        ? "thinking"
        : advising
          ? "serious"
          : late
            ? "late"
            : status === "active" && mode === "typed" && !speakingKey // a reply read aloud has the light
              ? "writing"
              : status === "active" && dockState === "ready"
                ? "yourturn"
                : status === "closing" && lastSaid // the light goes down, as Between rounds has it
                  ? "rest"
                  : null;
  const held = moreOpen || exhibitsOpen || leaveOpen;

  // The round's last words are said: a breath, and the score opens by itself. Never from under a pause, a
  // sheet or a question you've opened: then it waits until that's closed
  const openScoreRef = useRef(openScore);
  useEffect(() => {
    openScoreRef.current = openScore;
  });
  useEffect(() => {
    if (status !== "closing" || !lastSaid || held) return;
    const timer = setTimeout(() => openScoreRef.current(), BREATH_MS);
    return () => clearTimeout(timer);
  }, [status, lastSaid, held]);
  // Under way: the parts show, and the current part's moment is drawn over the room
  const underway = status !== "starting" && status !== "failed" && !crisis;
  const parts = partsFor(caseType);
  const part = parts.find((p) => p.id === phase) ?? parts[0]!;
  // The room and the parts of the hearing: in the cover on a phone, at the top of the right page on a laptop.
  const stage = (
    <>
      <HearingRoom
        speaking={lit}
        listening={dockState === "listening"}
        voice={lit !== null && dockState !== "opening"}
        lit
        mood={mood}
        moment={underway ? part.moment : undefined}
        begin={(status === "starting" || status === "failed") && arrival ? arrival : undefined}
        cast={{ faces, mouth }}
        caseType={caseType}
      />
      {/* On a fresh load the parts wait for the case, so a Small Claims round never shows the LTB's order first */}
      {status !== "failed" && !crisis && caseType && <PhaseTrack phase={phase} caseType={caseType} newLines={wide ? undefined : newLines} />}
    </>
  );
  // Until the round's ID is known, its number is the one on the button that started it: after a slow start,
  // the case may list this round already
  const counted = caseState.status === "ready" && (roundId || !arrived?.round) ? caseState.data.rounds.filter((r) => r.id !== roundId).length + 1 : undefined;
  const roundNumber = counted ?? arrived?.round ?? 1;
  usePageTitle(`Round ${roundNumber}`);
  const caseTitle = caseState.status === "ready" ? caseState.data.title : (arrived?.title ?? "");
  const back = () => {
    if (inRound) setLeaveOpen(true);
    else navigate(`/cases/${caseId}/practice`);
  };

  return (
    <div className={held ? "round round--held" : "round"} data-mood={mood ?? undefined} {...oneTap}>
      <Masthead
        bar={
          <AppBar
            // Under way, the way out says what it does. It asks first, like the browser's own Back.
            back={{ label: inRound || status === "starting" ? "End the round" : "Leave the round", onClick: back, inWords: inRound || status === "starting" }}
            title={`Round ${roundNumber}`}
            subtitle={status === "paused" ? "Paused" : <span className="round__case">{caseTitle}</span>}
            actions={
              // Pause is the promise: one tap, in the same place in every state. While paused (and at the
              // crisis pause) it shows pressed and only Keep practising resumes; Back and More stay usable.
              // Whole from the first frame, so nothing shifts as the round begins: both wait until it's live
              (inRound || status === "starting") && (
                <>
                  <IconButton
                    label="Pause the round"
                    icon={<Pause className="sb-icon" />}
                    className="round__pause"
                    aria-pressed={status === "paused"}
                    onClick={pause}
                    disabled={status !== "active" && status !== "closing"}
                  />
                  <IconButton
                    label="More"
                    icon={<Ellipsis className="sb-icon" />}
                    aria-haspopup="dialog"
                    onClick={() => setMoreOpen(true)}
                    disabled={status === "starting"}
                  />
                </>
              )
            }
          />
        }
      >
        {wide ? null : stage}
      </Masthead>

      {/* On a laptop the binder lies open: this page holds the record and the dock, the case's page sits beside it. */}
      <div className="round__spread">
        <div className="round__main">
          {wide && <div className="round__top">{stage}</div>}
          {/* On a laptop the record scrolls on its own, so it takes keyboard focus to scroll with the keys. */}
          <div
            className="round__page"
            role={wide ? "region" : undefined}
            aria-labelledby={wide ? roundTitle : undefined}
            tabIndex={wide ? 0 : undefined}
          >
            <h1 id={roundTitle} className="sb-visually-hidden">{`Round ${roundNumber}`}</h1>
            {status === "starting" && items.length === 0 && (
              <Loading>Starting the round…</Loading>
            )}
            {status === "failed" && startProblem && (
              <Notice
                kind="error"
                title="The round didn't start"
                ref={problemRef}
                actions={
                  <Button variant="secondary" onClick={retry}>
                    Try again
                  </Button>
                }
              >
                <p>{startProblem.message}</p>
                {startProblem.timelineFirst && (
                  <p>
                    <Link to={`/cases/${caseId}/timeline`}>Go to your timeline</Link>
                  </p>
                )}
              </Notice>
            )}

            {/* The care card stands alone right under the room, the only thing at full strength */}
            {crisis && lastCrisisItem && "referral" in lastCrisisItem && (
              <ReferralCard referral={lastCrisisItem.referral} ref={crisisRef} onResume={resume} />
            )}

            {items.length > 0 && (
              // While the care card is up the record is out of sight, kept in place for Keep practising
              <div className={crisis ? "round__record round__record--held" : "round__record"} inert={crisis} aria-hidden={crisis || undefined}>
              <Transcript ref={logRef}>
                {(yourLine ? [...items, yourLine] : items).map((item) => {
                  if ("referral" in item) {
                    if (crisis && item === lastCrisisItem) return null;
                    return <ReferralCard key={item.key} referral={item.referral} />;
                  }
                  const { turn } = item;
                  return (
                    <div key={item.key} ref={item === question ? questionRef : undefined} data-its-turn={quietLine === item.key || undefined}>
                      <TurnEntry
                        speaker={turn.speaker}
                        seconds={item.at}
                        text={turn.text}
                        interim={item === yourLine ? yourWords.guessing : undefined}
                        role={item.key === firstAdjudicatorKey ? deciderRole(caseType) : undefined}
                        status={speakingKey === item.key ? "speaking" : item === yourLine && dockState === "listening" ? "listening" : undefined}
                        fresh={item === yourLine || item === lastUserItem}
                        caseType={caseType}
                        exhibits={exhibitNumbers}
                      />
                    </div>
                  );
                })}
                {problem && (
                  <Notice
                    kind="error"
                    title="Your answer wasn't sent"
                    ref={problemRef}
                    focusable
                    actions={
                      problem.canRetry && (
                        <Button variant="secondary" icon={<RotateCcw className="sb-icon" />} onClick={() => void send()}>
                          Try again
                        </Button>
                      )
                    }
                  >
                    <p>{problem.message}</p>
                    {problem.canRetry && mode === "typed" && <p className="rehearsal__retry-hint">Your answer is still in the box.</p>}
                  </Notice>
                )}
              </Transcript>
              </div>
            )}

            {/* Only a round with nothing to score stays here. Any other is on its way to its score */}
            {(status === "done" || status === "ended") && !hasAnswer(items) && (
              <div className="rehearsal__end" ref={endRef} tabIndex={-1}>
                <h2>{status === "done" ? "The round is over" : "You ended the round"}</h2>
                <p>You ended the round before answering, so there's nothing to score yet.</p>
                <div className="rehearsal__end-actions">
                  <Button
                    onClick={() => {
                      setItems([]);
                      setRoundId(null);
                      retry();
                    }}
                  >
                    Start a new round
                  </Button>
                  <ButtonLink variant="secondary" to={`/cases/${caseId}/practice`}>
                    Back to your case
                  </ButtonLink>
                </div>
              </div>
            )}
          </div>

          {(status === "closing" || (live && next)) && (
            <form
              ref={dockRef}
              className="round__dock"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
              noValidate
            >
              {status === "closing" && <LastDock onSkip={openScore} skipRef={skipRef} />}
              {status !== "closing" && next && <AnswerDock
                state={dockState}
                mode={mode}
                answering={answerLabel(next.turn, caseType, askedBy)}
                timeLimitSec={next.timeLimitSec}
                timeLeftSec={next.timeLimitSec - elapsed}
                budget={<span className={words > wordBudget(next) ? "rehearsal__over" : undefined}>{budgetLine(words, next)}</span>}
                hint={
                  voiceProblem ??
                  (status === "sending" && slow ? "Getting the reply… Still working on it." : goesOn ? "Tap the mic to go on." : null)
                }
                canUseMic={micOn}
                value={draft.text}
                onChange={(value) => {
                  setDraft(value.trim() ? { text: value, openMs: draft.openMs, typed: true } : { ...NO_ANSWER, text: value });
                  if (refused === "empty") setRefused(null);
                }}
                onSend={() => void send()}
                onMic={() => void (listening ? stopListening() : startListening())}
                micRef={micRef}
                onSkip={skipSpeech}
                onToggleMode={() => {
                  if (listening) keepWords();
                  else if (typing) beginLine(); // for any words in the box: they show in the record now
                  setTyping((t) => !t);
                  setFocusTarget("answer");
                }}
                onExhibits={exhibits.length > 0 ? () => setExhibitsOpen(true) : undefined}
                refused={refused === "long" && draft.text.trim().length <= MAX_ANSWER_CHARS ? null : refused}
                answerRef={answerRef}
              />}
            </form>
          )}
        </div>
        {wide && caseState.status === "ready" && (
          <CasePage
            caseId={caseId}
            hearingDate={caseState.data.hearingDate}
            today={todayInToronto()}
            events={caseState.data.timeline}
            exhibits={exhibits}
            onOpenFile={closeMic}
            held={crisis}
            caseType={caseState.data.type}
          />
        )}
      </div>

      <Sheet title="More" open={moreOpen} onClose={() => setMoreOpen(false)}>
        <ActionList
          items={[
            {
              // The stop everyone knows: a filled square, so it can't pass for an empty checkbox
              icon: (
                <svg className="sb-stop" viewBox="0 0 12 12" aria-hidden="true">
                  <rect width="12" height="12" rx="2" fill="currentColor" />
                </svg>
              ),
              label: "End the round",
              description: "See how clearly you spoke",
              onClick: endRound,
            },
            // The voice dock has Your exhibits; while typing, the exhibits are here instead
            ...(exhibits.length > 0 && mode === "typed"
              ? [
                  {
                    icon: <FileText className="sb-icon" />,
                    label: `Your exhibits (${exhibits.length})`,
                    description: "Your numbered evidence",
                    onClick: () => {
                      setMoreOpen(false);
                      setExhibitsOpen(true);
                    },
                  },
                ]
              : []),
          ]}
        />
        {/* A setting, drawn as the switch it is, apart from the actions above */}
        {voiceOut && (
          <div className="sb-switchrow round__readaloud">
            <label className="sb-switchrow__label" htmlFor={readAloudId}>
              Read replies aloud
            </label>
            <input
              id={readAloudId}
              className="sb-switch"
              type="checkbox"
              role="switch"
              checked={readAloud}
              onChange={(e) => toggleReadAloud(e.target.checked)}
            />
          </div>
        )}
        <DayNight className="round__daynight" />
      </Sheet>

      <Sheet title="Your practice is paused" open={status === "paused" && !crisis} onClose={resume}>
        <div className="rehearsal__paused">
          <p>The round is paused. Take the time you need.</p>
          <div className="rehearsal__paused-actions">
            <Button size="lg" full onClick={resume}>
              Keep practising
            </Button>
            <Button variant="secondary" size="lg" full onClick={endRound}>
              End the round
            </Button>
          </div>
        </div>
      </Sheet>

      <Sheet title="Your exhibits" open={exhibitsOpen} onClose={() => setExhibitsOpen(false)}>
        <ExhibitList label="Your exhibits">
          {exhibits.map((x) => (
            <ExhibitItem
              key={x.id}
              number={x.number}
              {...exhibitLook(x)}
              title={x.title}
              meta={x.date ? formatDay(x.date) : undefined}
              status={{ tone: x.status === "read" ? "done" : "neutral", text: x.status === "read" ? "Read" : "Uploaded" }}
              view={<ViewExhibit caseId={caseId} exhibit={x} onOpen={closeMic} />}
            />
          ))}
        </ExhibitList>
      </Sheet>

      {status === "conflict" && (
        <Notice kind="error" title="Your answer wasn't sent" ref={conflictRef} focusable
          actions={<Button onClick={retry}>Start a new round</Button>}>
          <p>{conflict}</p>
        </Notice>
      )}

      <BackGuard active={inRound} onBack={() => setLeaveOpen(true)} />
      <Dialog
        title="Leave this round?"
        open={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        actions={
          <>
            <Button full onClick={endRound}>
              End the round
            </Button>
            <Button variant="secondary" full onClick={() => setLeaveOpen(false)}>
              Keep practising
            </Button>
          </>
        }
      >
        <p>What you said so far is scored when the round ends.</p>
      </Dialog>
    </div>
  );
}

/** The free legal help card, or the crisis card that pauses the round. The guard's copy, word for word. */
function ReferralCard({ referral, ref, onResume }: { referral: Referral; ref?: Ref<HTMLElement>; onResume?: () => void }) {
  const crisis = referral.kind === "crisis";
  if (!crisis) {
    return (
      <Notice
        kind="help"
        title="Free legal help"
        role="note"
        fresh
        links={referral.links.map((link) => ({ label: link.label, href: link.url, external: link.url.startsWith("http") }))}
      >
        <p>{referral.text}</p>
      </Notice>
    );
  }
  return (
    <Notice
      kind="crisis"
      title={onResume ? "Your practice is paused" : undefined}
      role="note"
      ref={ref}
      focusable
      fresh
      className={onResume ? "rehearsal__care" : undefined}
      actions={
        <>
          {/* In the order they come: 9-1-1 is first when the danger is right now. Texting 9-8-8 is the
              page's own button, right after the call to the same number. */}
          {referral.links.map((link) => (
            <Fragment key={link.url}>
              <ButtonAnchor variant="secondary" full href={link.url} icon={<Phone className="sb-icon" />}>
                <CrisisNumbers>{link.label}</CrisisNumbers>
              </ButtonAnchor>
              {link.url === "tel:988" && (
                <ButtonAnchor variant="secondary" full href="sms:988" icon={<MessageSquare className="sb-icon" />}>
                  <CrisisNumbers>Text 9-8-8</CrisisNumbers>
                </ButtonAnchor>
              )}
            </Fragment>
          ))}
          {onResume && (
            <Button variant="quiet" onClick={onResume}>
              Keep practising
            </Button>
          )}
        </>
      }
    >
      {onResume && <p>The round is paused. Take the time you need.</p>}
      <CrisisWords text={referral.text} />
    </Notice>
  );
}
