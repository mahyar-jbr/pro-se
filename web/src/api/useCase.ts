/** A hook that loads one case and keeps it on screen while it reloads. */
import { useCallback, useEffect, useState } from "react";
import type { CaseRes } from "../../../api/contract";
import { ApiRequestError, MESSAGES, api, keepTrying, loadGuest } from "./client";

type CaseState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: CaseRes };

/** The last answer from the API, tagged with the request it answers. */
type Result = { key: string; data?: CaseRes; message?: string };

/** Loads one case. `reload` tries again; `replace` swaps in data a later call returned. */
export function useCase(id: string) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const key = `${id}#${attempt}`;

  useEffect(() => {
    const controller = new AbortController();
    const load = () => api("GET /cases/:id", { params: { id }, signal: controller.signal });
    // Someone back at the sample case has their guest already, so this is the call that meets a sleeping backend
    const sample = loadGuest()?.sampleCaseId === id;
    (sample ? keepTrying(load, controller.signal) : load())
      .then((data) => setResult({ key, data }))
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setResult({ key, message: e instanceof ApiRequestError ? e.message : MESSAGES.server });
      });
    return () => controller.abort();
  }, [id, key]);

  // Worked out from the last answer, so nothing is set during the effect itself.
  // A reload keeps the case on screen; only a first load (or one after an error) shows loading.
  let state: CaseState = { status: "loading" };
  if (result?.key === key) {
    state = result.data ? { status: "ready", data: result.data } : { status: "error", message: result.message ?? MESSAGES.server };
  } else if (result?.data && result.data.id === id) {
    state = { status: "ready", data: result.data };
  }

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const replace = useCallback((update: (data: CaseRes) => CaseRes) => {
    setResult((r) => (r?.data ? { ...r, data: update(r.data) } : r));
  }, []);

  return { state, reload, replace };
}
