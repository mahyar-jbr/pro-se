/**
 * Before you start, before every round: how the practice runs and the four things the score
 * listens for, then the way in. On a first round that's the microphone check, or typing. Once this
 * device has a way of answering, it's Start round N that way, with the check (and typing, after a
 * spoken round) a tap away. The cover shows the room in morning light before anyone sits down,
 * only your seat ready, with the parts of the hearing along its edge. On a laptop the binder lies
 * open: the room and the way in on the left page, the four checks on the right.
 */
import { useLocation, useParams } from "react-router";
import { Keyboard, Lock, Mic } from "lucide-react";
import { GUEST_NOTE, SCORE_CAPTION, type CaseType } from "../../../api/contract";
import { loadGuest } from "../api/client";
import { useCase } from "../api/useCase";
import { ScoreChecks, nextRoundLabel, saveMode, savedMode, useStartRound, type AnswerMode } from "../components/BeforeRound";
import { Button, ButtonLink } from "../components/Button";
import { AppBar, Masthead } from "../components/frame";
import { HearingRoom, PhaseTrack } from "../components/round";
import { useWide } from "../components/useWide";
import { usePageTitle } from "../components/newPage";
import { ROUND_LENGTH, SAMPLE_ROLE } from "../copy";
import { briefLead } from "../lib/hearing";

export function BeforeStart() {
  usePageTitle("Before you start");
  const { id = "" } = useParams();
  const { state } = useCase(id);
  const wide = useWide();
  const startRound = useStartRound(id, state.status === "ready" ? nextRoundLabel(state.data) : undefined);
  const mode = savedMode();
  const isGuest = loadGuest()?.sampleCaseId === id;
  const round = state.status === "ready" ? state.data.rounds.length + 1 : null;
  // The case page says which kind of hearing it is, so nothing jumps once the case has loaded here
  const arrived = useLocation().state as { caseType?: CaseType } | null;
  const caseType = state.status === "ready" ? state.data.type : arrived?.caseType;

  function start(next: AnswerMode) {
    saveMode(next);
    startRound(next);
  }

  const room = <HearingRoom speaking={null} listening={false} lit empty />;

  const ways = (
    <div className="before__ways">
      {mode ? (
        <>
          <Button size="lg" full icon={mode === "voice" ? <Mic className="sb-icon" /> : <Keyboard className="sb-icon" />} onClick={() => start(mode)}>
            {round ? `Start round ${round}` : "Start a new round"}
          </Button>
          <div className="before__quiet">
            <ButtonLink variant="quiet" icon={<Mic className="sb-icon" />} to={`/cases/${id}/mic`}>
              Check your microphone
            </ButtonLink>
            {mode === "voice" && (
              <Button variant="quiet" icon={<Keyboard className="sb-icon" />} onClick={() => start("typed")}>
                Type my answers
              </Button>
            )}
          </div>
        </>
      ) : (
        <>
          <ButtonLink size="lg" full icon={<Mic className="sb-icon" />} to={`/cases/${id}/mic`}>
            Check your microphone
          </ButtonLink>
          <Button variant="secondary" size="lg" full icon={<Keyboard className="sb-icon" />} onClick={() => start("typed")}>
            Type my answers
          </Button>
        </>
      )}
    </div>
  );

  return (
    <div className="before binder-screen">
      <Masthead bar={<AppBar back={{ label: "Back to your case", to: `/cases/${id}/practice` }} />}>
        {!wide && room}
        {/* The order and who runs it follow the kind of hearing, so they wait for the case rather than show the wrong one */}
        {!wide && caseType && <PhaseTrack phase="roll_call" before caseType={caseType} />}
      </Masthead>
      <div className="page binder-spread">
          <section className="binder-spread__page binder-spread__page--left before__left" aria-labelledby="before-title">
            <h1 id="before-title">Before you start</h1>
            {isGuest && <p className="before__role">{SAMPLE_ROLE}</p>}
            <p className="before__lead">{caseType && briefLead(caseType)}</p>
            <p className="before__lead">{ROUND_LENGTH}</p>
            {wide && ways}
            {wide && room}
          </section>
          <section className="binder-spread__page binder-spread__page--right before__right" aria-labelledby="before-checks">
            <h2 id="before-checks">What your score listens for</h2>
            <ScoreChecks caseType={caseType} />
            <p className="sb-brief__note">
              <Lock className="sb-icon" aria-hidden="true" />
              <span>{SCORE_CAPTION}</span>
            </p>
            {isGuest && <p className="sb-brief__note">{GUEST_NOTE}</p>}
            {!wide && ways}
          </section>
          <span className="sb-rings binder-spread__rings" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
      </div>
    </div>
  );
}
