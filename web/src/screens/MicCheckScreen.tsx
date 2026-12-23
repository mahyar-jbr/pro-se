/**
 * The microphone check, on its own page between Before you start and the round. Sounds good, or
 * typing, goes straight into the round, and the check leaves the history so Back skips it.
 */
import { useParams } from "react-router";
import { useCase } from "../api/useCase";
import { MicCheck, nextRoundLabel, useStartRound } from "../components/BeforeRound";
import { usePageTitle } from "../components/newPage";

export function MicCheckScreen() {
  usePageTitle("Check your microphone");
  const { id = "" } = useParams();
  // Only for the round's bar: its name and number, ready from its first frame
  const { state } = useCase(id);
  const startRound = useStartRound(id, state.status === "ready" ? nextRoundLabel(state.data) : undefined);
  return (
    <div className="mic-screen binder-screen">
      <MicCheck back={{ label: "Back to your case", to: `/cases/${id}/practice` }} onDone={(mode) => startRound(mode, { replace: true })} />
    </div>
  );
}
