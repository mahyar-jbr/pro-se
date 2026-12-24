/**
 * Between rounds: how clearly the person spoke, the four checks, the scorer's notes for next time,
 * the rounds so far, Start round N+1 or Get the hearing pack, and the two tester questions, which
 * never come before what's next. On a laptop the binder lies open: the Clarity card and your rounds
 * on the left page, the rest on the right. Behind the cover the hearing room rests, empty, under a
 * night scrim.
 *
 * Just after a round, the score is revealed on one clock for the whole page: the caption and an
 * empty ruler (a), the first two checks ink in as the ruler travels halfway (b), the other two and
 * the rest of the way (c), then the number, with the notes and the rounds (d). The buttons rise
 * after it. A tap or a key jumps to the end; with reduced motion it's the end at once. The card is
 * complete in the page from the first frame, and one polite line says the score and its caption.
 */
import { useEffect, useId, useRef, useState } from "react";
import { useLocation, useNavigate, useNavigationType, useParams } from "react-router";
import { Download, Keyboard, Mic } from "lucide-react";
import type { Phase, ScoreRes } from "../../../api/contract";
import { GUEST_NOTE } from "../../../api/contract";
import { ApiRequestError, MESSAGES, loadGuest } from "../api/client";
import { scoreOf } from "../api/score";
import { useCase } from "../api/useCase";
import { savedMode, type RoundLabel } from "../components/BeforeRound";
import { Button, ButtonLink } from "../components/Button";
import { usableExhibits } from "../components/casebits";
import { ClarityCard, ClarityChecks, ClarityNotes, type RevealStage } from "../components/ClarityCard";
import { ActionBar, AppBar, Masthead } from "../components/frame";
import { Loading, Notice } from "../components/notices";
import { HearingRoom } from "../components/round";
import { Survey } from "../components/Survey";
import { useWide } from "../components/useWide";
import { shortDay, todayInToronto } from "../lib/dates";
import { partsFor } from "../lib/hearing";
import { markMove } from "../lib/nav";
import { canSpeak, unlockSpeech } from "../voice/voice";
import { unlockAudio } from "../voice/player";
import { usePageTitle, useReturnPlace } from "../components/newPage";

const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** POST /score returns the saved score, so opening this again never scores twice. */
export function ScoreScreen() {
  usePageTitle("Between rounds");
  const { id: caseId = "", roundId = "" } = useParams();
  const navigate = useNavigate();
  const ended = (useLocation().state as { endedAt?: Phase; fresh?: boolean } | null) ?? {};
  const byHistory = useNavigationType() === "POP";
  const { state: caseState, reload: reloadCase } = useCase(caseId);
  const isGuest = loadGuest()?.sampleCaseId === caseId;
  const [score, setScore] = useState<{ status: "loading" } | { status: "ready"; data: ScoreRes } | { status: "error"; message: string }>({
    status: "loading",
  });
  const [attempt, setAttempt] = useState(0);
  const inFlight = useRef<{ roundId: string; score: Promise<ScoreRes> } | null>(null);
  // With reduced motion there's no reveal: the end state at once
  const [stage, setStage] = useState<RevealStage>(() => (reducedMotion() ? "d" : "a"));
  const wide = useWide();
  const titleId = useId();

  useEffect(() => {
    let live = true;
    const request = inFlight.current?.roundId === roundId ? inFlight.current : {
      roundId, score: scoreOf(roundId),
    };
    inFlight.current = request;
    request.score
      .then((data) => {
        if (!live) return;
        setScore({ status: "ready", data });
        reloadCase(); // so this round's score counts in the comparison and the list
      })
      .catch((e: unknown) => live && setScore({ status: "error", message: e instanceof ApiRequestError ? e.message : MESSAGES.server }))
      .finally(() => { if (inFlight.current === request) inFlight.current = null; });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloadCase changes with every load
  }, [roundId, attempt]);

  const rounds = caseState.status === "ready" ? [...caseState.data.rounds].sort((a, b) => a.startedAt.localeCompare(b.startedAt)) : [];
  const index = rounds.findIndex((r) => r.id === roundId);
  const round = index >= 0 ? index + 1 : rounds.length + 1;
  const scored = rounds.filter((r) => r.clarity != null);
  const first = scored[0];
  const firstRound = scored.length >= 2 && first && first.id !== roundId ? (first.clarity ?? null) : null;
  const previous = index > 0 ? (rounds[index - 1]?.clarity ?? null) : null;
  const caseType = caseState.status === "ready" ? caseState.data.type : undefined;
  const exhibits = caseState.status === "ready" ? usableExhibits(caseState.data.exhibits).map((x) => x.number) : undefined;
  const parts = partsFor(caseType);
  const notReached = ended.endedAt ? parts.slice(parts.findIndex((p) => p.id === ended.endedAt) + 1) : [];

  // The case may not list this round yet: its score comes first
  const nextNumber = rounds.length + (index >= 0 ? 1 : 2);
  // The next round is answered the way this device answered last time, and its button shows which
  const nextMode = savedMode() ?? "voice";

  function nextRound() {
    if (canSpeak()) unlockSpeech(); // iPhone reads replies aloud only after a tap
    unlockAudio(); // the natural voices, where they're on
    markMove("forward");
    const label: Partial<RoundLabel> = { round: nextNumber, ...(caseState.status === "ready" && { title: caseState.data.title, caseType: caseState.data.type }) };
    navigate(`/cases/${caseId}/rehearse`, { state: { mode: nextMode, ...label }, viewTransition: true });
  }

  const ready = score.status === "ready" ? score.data : null;
  useReturnPlace(score.status !== "loading" && caseState.status !== "loading");
  // The reveal plays once, just after a round, not when you come back to the page or reload it,
  // and never holds back a score that didn't load
  const reveal = ended.fresh === true && !byHistory && score.status !== "error";
  const hasScore = ready !== null;

  useEffect(() => {
    if (!reveal || !hasScore || reducedMotion()) return;
    const timers = [setTimeout(() => setStage("b"), 600), setTimeout(() => setStage("c"), 1200), setTimeout(() => setStage("d"), 1800)];
    // A tap or a key jumps to the end and stays there: the later stages mustn't bring the buttons down again
    const skip = () => {
      timers.forEach(clearTimeout);
      setStage("d");
    };
    window.addEventListener("pointerdown", skip);
    window.addEventListener("keydown", skip);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener("pointerdown", skip);
      window.removeEventListener("keydown", skip);
    };
  }, [reveal, hasScore]);

  const roundList = rounds.length > 0 && (
    <section className="sb-rounds between__later" aria-labelledby="rounds-title">
      <h2 id="rounds-title" className="sb-rounds__title">
        Your rounds
      </h2>
      <ol className="sb-rounds__list">
        {rounds.map((r, i) => {
          const current = r.id === roundId;
          return (
            <li key={r.id} className={current ? "sb-round sb-round--current" : "sb-round"} aria-current={current ? "true" : undefined}>
              <span className="sb-round__name">{`Round ${i + 1}`}</span>
              <span className="sb-round__date">{shortDay(todayInToronto(new Date(r.startedAt)))}</span>
              <span className="sb-round__score">{r.clarity != null ? r.clarity : "–"}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );

  const actions = (
    <>
      <Button size="lg" full={!wide} icon={nextMode === "voice" ? <Mic className="sb-icon" /> : <Keyboard className="sb-icon" />} onClick={nextRound}>
        {`Start round ${nextNumber}`}
      </Button>
      <ButtonLink variant="secondary" full={!wide} icon={<Download className="sb-icon" />} to={`/cases/${caseId}/pack`} viewTransition>
        Get the hearing pack
      </ButtonLink>
    </>
  );

  const pageClass = ["between", score.status === "loading" && "between--loading", reveal && "reveal", reveal && `reveal--${stage}`];
  return (
    <div className={pageClass.filter(Boolean).join(" ")}>
      <Masthead
        deep
        bar={
          <AppBar
            back={{ label: "Back to the case", to: `/cases/${caseId}/practice` }}
            title={`Round ${round}`}
            subtitle={caseState.status === "ready" ? caseState.data.title : undefined}
          />
        }
      >
        {/* The hearing room rests behind the cover: empty, the light low, under a night scrim */}
        <div className="between__rest" aria-hidden="true">
          <HearingRoom speaking={null} listening={false} lit empty mood="rest" />
        </div>
        <h1 className="sb-masthead__title">Between rounds</h1>
      </Masthead>
      <p className="sb-visually-hidden" aria-live="polite">
        {ready ? `Clarity ${ready.clarity} out of 100. ${ready.caption}` : ""}
      </p>

      <div className="page page--under">
        {/* A sheet from the binder: on a laptop, its left page */}
        <div className="sb-lift between__sheet">
          {score.status === "loading" && (
            <Loading className="between__loading" ruler>
              Checking how clearly you spoke
            </Loading>
          )}
          {score.status === "error" && (
            <Notice
              kind="error"
              title="Your score didn't load"
              actions={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setScore({ status: "loading" });
                    setAttempt((n) => n + 1);
                  }}
                >
                  Try again
                </Button>
              }
            >
              <p>{score.message}</p>
            </Notice>
          )}
          {ready && (
            <ClarityCard score={ready} titleId={titleId} round={round} previous={previous} firstRound={firstRound} stage={reveal ? stage : undefined} />
          )}
          {/* With the score, because a check that had nothing to look at in a short round gives nothing */}
          {notReached.length > 0 && score.status !== "error" && (
            <p className="between__short between__later">Not reached this round: {notReached.map((p) => p.label).join(", ")}.</p>
          )}
          {wide && roundList}
          {wide && (
            <span className="sb-rings between__rings" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
        </div>

        {/* On a laptop this is the right page; on a phone it adds no box. */}
        <div className="between__side">
          {ready && <ClarityChecks score={ready} titleId={titleId} />}
          {ready && ready.highlights.length > 0 && (
            <div className="between__later">
              <ClarityNotes score={ready} round={round} exhibits={exhibits} />
            </div>
          )}
          {!wide && roundList}
          {wide && <div className="between__actions">{actions}</div>}
          {ready && (
            <div className="between__later">
              <Survey metricsId={ready.metricsId} />
            </div>
          )}
          {isGuest && <p className="between__guest between__later">{GUEST_NOTE}</p>}
        </div>
      </div>

      {!wide && <ActionBar>{actions}</ActionBar>}
    </div>
  );
}
