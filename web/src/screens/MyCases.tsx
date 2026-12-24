/**
 * My cases: the signed-in person's cases as binders standing on a shelf in the lit room, each with
 * its hearing day, and an empty slot to start a new case. With no cases yet, the empty plank and
 * the two ways in.
 */
import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { Lock, Plus } from "lucide-react";
import type { CaseListRes } from "../../../api/contract";
import { ApiRequestError, MESSAGES, api, keepTrying } from "../api/client";
import { Button, ButtonLink } from "../components/Button";
import { CaseBinder, CaseShelf, EmptyShelf } from "../components/casebits";
import { AppBar, Masthead } from "../components/frame";
import { AccountLinks, Brand } from "../components/Layout";
import { Loading, Notice } from "../components/notices";
import { DELETE_EXTENSION, DELETE_RULE } from "../copy";
import { todayInToronto } from "../lib/dates";
import { usePageTitle, useReturnPlace } from "../components/newPage";

type State = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: CaseListRes };
type Item = CaseListRes["cases"][number];

/** Cases with a hearing come first, soonest first; the rest keep their order. */
function bySoonestHearing(cases: readonly Item[]): Item[] {
  return [...cases].sort((a, b) => (a.hearingDate ?? "9999").localeCompare(b.hearingDate ?? "9999"));
}

export function MyCases() {
  usePageTitle("My cases");
  const [state, setState] = useState<State>({ status: "loading" });
  useReturnPlace(state.status !== "loading");
  const [attempt, setAttempt] = useState(0);
  const deleted = (useLocation().state as { deleted?: string } | null)?.deleted;
  const today = todayInToronto();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // It keeps trying while the backend wakes, as the sample case does
    keepTrying(() => api("GET /cases", { signal }), signal)
      .then((data) => setState({ status: "ready", data }))
      .catch((e: unknown) => {
        if (!signal.aborted)
          setState({
            status: "error",
            message: e instanceof ApiRequestError ? e.message : MESSAGES.server,
          });
      });
    return () => controller.abort();
  }, [attempt]);

  const cases = state.status === "ready" ? bySoonestHearing(state.data.cases) : [];

  return (
    <div className="my-cases">
      <Masthead bar={<AppBar brand={<Brand />} actions={<AccountLinks />} />}>
        <h1 className="sb-masthead__title">My cases</h1>
      </Masthead>

      <div className="page">
        {deleted && (
          <Notice kind="done" className="my-cases__deleted">
            <p>"{deleted}" was deleted, with its files, timeline and practice rounds.</p>
          </Notice>
        )}
        {state.status === "loading" && <Loading>Loading your cases</Loading>}
        {state.status === "error" && (
          <Notice
            kind="error"
            title="Your cases didn't load"
            actions={
              <Button
                variant="secondary"
                onClick={() => {
                  setState({ status: "loading" });
                  setAttempt((n) => n + 1);
                }}
              >
                Try again
              </Button>
            }
          >
            <p>{state.message}</p>
          </Notice>
        )}
        {state.status === "ready" &&
          (cases.length === 0 ? (
            <EmptyShelf title="No cases yet" lead="Start one with your hearing or trial notice nearby.">
              <ButtonLink size="lg" icon={<Plus className="sb-icon" />} to="/cases/new" viewTransition>
                Start a new case
              </ButtonLink>
              <ButtonLink variant="secondary" size="lg" to="/sample" viewTransition>
                Try the sample case
              </ButtonLink>
            </EmptyShelf>
          ) : (
            <CaseShelf>
              {cases.map((c) => (
                <CaseBinder
                  key={c.id}
                  to={`/cases/${c.id}`}
                  title={c.title}
                  hearingDate={c.hearingDate}
                  today={today}
                  rounds={c.roundCount}
                  lastClarity={c.lastClarity}
                  caseType={c.type}
                />
              ))}
            </CaseShelf>
          ))}
        <p className="page-note">
          <Lock className="sb-icon" />
          <span>
            {DELETE_RULE} {DELETE_EXTENSION}
          </span>
        </p>
      </div>
    </div>
  );
}
