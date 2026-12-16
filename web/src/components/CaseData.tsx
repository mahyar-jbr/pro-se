/** The Your case data section: delete date, the one-time extension, and Delete my case. */
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { CaseRes } from "../../../api/contract";
import { ApiRequestError, MESSAGES, api } from "../api/client";
import { DELETE_EXTENSION } from "../copy";
import { Button } from "./Button";
import { Notice } from "./notices";
import { Dialog } from "./overlays";
import { formatDay, todayInToronto } from "../lib/dates";

const deleteDay = (iso: string) => formatDay(todayInToronto(new Date(iso)));

/**
 * While an upload may still be finishing, the API won't delete yet (409): it waits until the case's
 * last upload link is 6 minutes old. The dialog tries again by itself this often, and says so if it
 * still can't after 7 minutes.
 */
const DELETE_RETRY_MS = 15_000;
const DELETE_GIVE_UP_MS = 7 * 60_000;

/** The delete date, the one-time extension, and Delete my case. Own cases only. */
export function CaseData(props: { data: CaseRes; onChange: (update: Partial<CaseRes>) => void }) {
  const { data } = props;
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [extending, setExtending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  // Delete my case, all of it inside the dialog. "Marked" from the first 409: the API has then taken
  // the request and deletes the case once its upload is safe (or the nightly purge does), so Keep my
  // case is no longer true.
  const [sending, setSending] = useState(false);
  const [marked, setMarked] = useState(false);
  const [slow, setSlow] = useState(false);
  const [deleteProblem, setDeleteProblem] = useState<string | null>(null);
  const waitingSince = useRef<number | null>(null);
  const retry = useRef<number | undefined>(undefined);
  const closeRef = useRef<HTMLButtonElement>(null);
  const tryAgainRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);

  useEffect(() => () => window.clearTimeout(retry.current), []);

  async function extend() {
    setExtending(true);
    setProblem(null);
    try {
      const updated = await api("PATCH /cases/:id", { params: { id: data.id }, body: { extendDelete: true } });
      props.onChange({ deleteAfter: updated.deleteAfter, canExtendDelete: updated.canExtendDelete });
      setStatus(`Your case is now kept until ${deleteDay(updated.deleteAfter)}.`);
    } catch (e) {
      setProblem(e instanceof ApiRequestError ? e.message : MESSAGES.server);
    } finally {
      setExtending(false);
    }
  }

  const deleted = () => navigate("/cases", { replace: true, state: { deleted: data.title } });

  async function deleteCase() {
    window.clearTimeout(retry.current);
    const wasMarked = waitingSince.current !== null;
    setSending(true);
    setDeleteProblem(null);
    setSlow(false);
    try {
      await api("DELETE /cases/:id", { params: { id: data.id } });
      deleted();
    } catch (e) {
      setSending(false);
      const code = e instanceof ApiRequestError ? e.status : null;
      if (wasMarked && code === 404) return deleted(); // already gone: the nightly purge, or another tab
      // Waiting on an upload, or a dropped connection while waiting: try again soon, up to 7 minutes
      if (code === 409 || (wasMarked && (code === null || code >= 500))) {
        if (!wasMarked && code === 409) {
          waitingSince.current = Date.now();
          setMarked(true);
        }
        if (Date.now() - waitingSince.current! >= DELETE_GIVE_UP_MS) {
          setSlow(true);
          return;
        }
        retry.current = window.setTimeout(() => void deleteCase(), DELETE_RETRY_MS);
        return;
      }
      setDeleteProblem(e instanceof ApiRequestError ? e.message : MESSAGES.server);
    }
  }

  function openDelete() {
    setConfirming(true);
    // Already asked for: carry on waiting where it left off
    if (waitingSince.current !== null) {
      waitingSince.current = Date.now();
      void deleteCase();
    }
  }

  function closeDelete() {
    window.clearTimeout(retry.current);
    setConfirming(false);
  }

  /** Try again after 7 minutes: another 7 minutes of trying. */
  function tryAgain() {
    if (waitingSince.current !== null) waitingSince.current = Date.now();
    void deleteCase();
  }

  // The button to act on gets the focus, which a button loses while it's busy: Close while it waits, Try
  // again once it's slow or something went wrong
  const waiting = marked && !slow && !deleteProblem;
  useEffect(() => {
    if (!confirming) return;
    if (marked) (slow || deleteProblem ? tryAgainRef : closeRef).current?.focus();
    else if (deleteProblem) deleteRef.current?.focus();
  }, [confirming, marked, slow, deleteProblem]);

  return (
    <section className="case-data" aria-labelledby="data-title">
      <h2 id="data-title">Your case data</h2>
      <p>
        Everything in this case is deleted on <strong>{deleteDay(data.deleteAfter)}</strong>.
      </p>

      {data.canExtendDelete && (
        <div className="case-data__extend">
          <p>{DELETE_EXTENSION}</p>
          <Button variant="secondary" onClick={() => void extend()} loading={extending} disabled={extending}>
            {extending ? "Saving…" : "Keep it until after my hearing"}
          </Button>
        </div>
      )}

      <p className="case-data__status" role="status">
        {status}
      </p>

      {problem && (
        <Notice kind="error" level={3}>
          <p>{problem}</p>
        </Notice>
      )}

      <Button variant="danger" onClick={openDelete}>
        Delete my case
      </Button>

      <Dialog
        alert
        open={confirming}
        onClose={() => {
          if (marked || !sending) closeDelete();
        }}
        title={marked ? "Deleting your case" : "Delete this case now?"}
        actions={
          marked ? (
            <>
              {waiting ? (
                <Button variant="danger" full loading disabled>
                  Waiting for the upload…
                </Button>
              ) : (
                <Button ref={tryAgainRef} variant="danger" full onClick={tryAgain}>
                  Try again
                </Button>
              )}
              <Button ref={closeRef} variant="secondary" full onClick={closeDelete}>
                Close
              </Button>
            </>
          ) : (
            <>
              <Button ref={deleteRef} variant="danger" full onClick={() => void deleteCase()} loading={sending}>
                {sending ? "Deleting…" : deleteProblem ? "Try again" : "Delete my case now"}
              </Button>
              <Button variant="secondary" full onClick={closeDelete} disabled={sending}>
                Keep my case
              </Button>
            </>
          )
        }
      >
        {!marked && <p>Your files, timeline and practice rounds are deleted right away. This can't be undone.</p>}
        <div role="status" className="case-data__deleting">
          {waiting && (
            <>
              <p>A file you added is still uploading, so deleting has to wait. This takes up to 6 minutes.</p>
              <p>Keep this open and your case is deleted as soon as it can be. If you close it, your case is still deleted within a day.</p>
            </>
          )}
          {marked && slow && !deleteProblem && (
            <p>This is taking longer than it should. Try again, or close this. Your case is still deleted within a day.</p>
          )}
        </div>
        {deleteProblem && (
          <Notice kind="error" level={3}>
            <p>{deleteProblem}</p>
          </Notice>
        )}
      </Dialog>
    </section>
  );
}
