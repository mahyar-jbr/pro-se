/** /sample: opens the fictional sample case with no account, so the landing page and the submission can link to it. */
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { ApiRequestError, MESSAGES, ensureGuest, keepTrying } from "../api/client";
import { Button } from "../components/Button";
import { Loading, Notice } from "../components/notices";

/**
 * Makes or reuses a guest, then goes to its copy of the sample case. It keeps trying while the
 * backend wakes: making a guest uses none of the daily limits, and a copy nobody received is
 * deleted after 24 hours like any other.
 */
export function OpenSample() {
  const navigate = useNavigate();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    keepTrying(ensureGuest, signal)
      .then((guest) => {
        if (!signal.aborted) navigate(`/cases/${guest.sampleCaseId}`, { replace: true });
      })
      .catch((e: unknown) => {
        if (!signal.aborted) setError(e instanceof ApiRequestError ? e.message : MESSAGES.server);
      });
    return () => controller.abort();
  }, [attempt, navigate]);

  if (!error) {
    return (
      <Loading>Opening the sample case</Loading>
    );
  }
  return (
    <div>
      <Notice
        kind="error"
        title="The sample case didn't open"
        actions={
          <Button
            variant="secondary"
            onClick={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </Button>
        }
      >
        <p>{error}</p>
      </Notice>
      <p>
        <Link to="/">Go to the start</Link>
      </p>
    </div>
  );
}
