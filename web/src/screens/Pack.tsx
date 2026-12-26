/**
 * The hearing pack as a binder. On a phone, one page at a time: the cover, then each section,
 * behind divider tabs standing out at the right edge (the cover's tab, then 1 to 5). A tab or a
 * line in the cover's index turns the page over at the spine; going back, the page returns from
 * the left. Focus moves to the new page, and with reduced motion the page changes at once. On a
 * laptop the binder lies open: the cover on the left, its index the way in, and the section on the
 * right, with Download PDF and Print above it, in view as the page opens. While the PDF is made, the
 * page edges riffle; when it's ready, a slip by the button says so. Coming back to the pack by the
 * browser's Back or Forward, it lies open where you left it; opened from a link, it starts at the cover.
 * Printed, every page comes out in order, with no tabs and no turning.
 */
import { useEffect, useRef, useState, type AnimationEvent, type KeyboardEvent, type ReactNode, type SubmitEvent } from "react";
import { Link, useParams } from "react-router";
import { Download, Printer } from "lucide-react";
import { HEARING_DAY_CHECKLIST, HEARING_DAY_TITLE } from "../../../api/checklist";
import type { CaseRes, PackRes } from "../../../api/contract";
import { ApiRequestError, MESSAGES, api, loadGuest } from "../api/client";
import { useCase } from "../api/useCase";
import { FOOTER_NOTE, PRODUCT_NAME, legalHelpFor } from "../copy";
import { byDay, formatDay, mediumDay } from "../lib/dates";
import { keepTogether } from "../lib/words";
import { Button } from "../components/Button";
import { Stub, usableExhibits } from "../components/casebits";
import { ActionBar, AppBar, Masthead } from "../components/frame";
import { TextField } from "../components/fields";
import { Loading, Notice } from "../components/notices";
import { useWide } from "../components/useWide";
import { usePageTitle, useReturnOpen, useReturnPlace } from "../components/newPage";

const MAX_NOTES = 2000;

type SectionId = "timeline" | "exhibits" | "checklist" | "notes" | "help";
type PageId = "cover" | SectionId;

const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The pack's sections in order, numbered as the cover's index numbers them. A Small Claims case has no LTB checklist. */
function sectionsFor(c: CaseRes): { id: SectionId; title: string }[] {
  return [
    { id: "timeline" as const, title: "Your timeline" },
    { id: "exhibits" as const, title: "Your exhibits" },
    ...(c.type === "LTB_T6" ? [{ id: "checklist" as const, title: HEARING_DAY_TITLE }] : []),
    { id: "notes" as const, title: "Your notes" },
    { id: "help" as const, title: "Free legal help" },
  ];
}

/** The hearing pack: a binder built from the case, its notes, and a PDF from the API. */
/**
 * Download PDF waits for the pack's PDF route (SB-57): it shows where VITE_PACK_PDF is 1, switched
 * on per environment when the route is live there. Print works everywhere, cover and all, and
 * browsers can save it as a PDF.
 */
function pdfOn() {
  return import.meta.env.VITE_PACK_PDF === "1";
}

export function Pack() {
  usePageTitle("Hearing pack");
  const { id: caseId = "" } = useParams();
  const { state, reload, replace } = useCase(caseId);
  useReturnPlace(state.status !== "loading");
  const isSample = loadGuest()?.sampleCaseId === caseId;
  const wide = useWide();
  const [notes, setNotes] = useState<string | null>(null);
  const [notesState, setNotesState] = useState<"idle" | "saving" | "saved">("idle");
  const [notesError, setNotesError] = useState<string | null>(null);
  /** `goneOn` when the person is doing something else by the time it's made (or isn't). */
  const [pdf, setPdf] = useState<
    { status: "idle" | "making" } | { status: "ready"; data: PackRes; goneOn: boolean } | { status: "error"; message: string; goneOn: boolean }
  >({ status: "idle" });
  const downloadRef = useRef<HTMLButtonElement>(null);
  const linkRef = useRef<HTMLAnchorElement>(null);
  const errorRef = useRef<HTMLElement>(null);
  const [at, setAt] = useReturnOpen<PageId>("cover");
  /** The page being turned away from, while a turn plays; `back` when the new page returns from the left. */
  const [turn, setTurn] = useState<{ from: PageId; back: boolean } | null>(null);
  const focusTo = useRef<PageId | null>(null);

  // A turn ends on animationend, or after 700ms if that never comes (a hidden tab, an interrupted animation)
  useEffect(() => {
    if (!turn) return;
    const timer = setTimeout(() => setTurn(null), 700);
    return () => clearTimeout(timer);
  }, [turn]);

  // Focus follows the page that opened
  useEffect(() => {
    const target = focusTo.current;
    if (!target) return;
    focusTo.current = null;
    document.getElementById(`pack-page-${target}`)?.focus({ preventScroll: true });
  }, [at]);

  // And it moves to the PDF's message as it appears, which reads it out. Someone who has gone on to
  // something else keeps their place, and a live region tells them instead.
  useEffect(() => {
    if (pdf.status === "ready" && !pdf.goneOn) linkRef.current?.focus();
    if (pdf.status === "error" && !pdf.goneOn) errorRef.current?.focus();
  }, [pdf]);

  if (state.status === "loading") return <Loading>Loading your case</Loading>;
  if (state.status === "error") {
    return (
      <Notice
        kind="error"
        title="Your case didn't load"
        actions={
          <Button variant="secondary" onClick={reload}>
            Try again
          </Button>
        }
      >
        <p>{state.message}</p>
      </Notice>
    );
  }

  const c = state.data;
  const sections = sectionsFor(c);
  const first = sections[0]!.id;
  // On a laptop the cover is always open on the left, so the right page shows a section
  const shown: PageId = wide && at === "cover" ? first : at;
  const order: PageId[] = ["cover", ...sections.map((s) => s.id)];
  const events = byDay(c.timeline.filter((e) => e.approved));
  // A file that couldn't be read stays out of the pack until it's replaced
  const exhibits = usableExhibits(c.exhibits);
  const draft = notes ?? c.notes ?? "";

  /** Turns to a page. Focus follows it, except while the arrow keys move along the tabs. */
  function open(to: PageId, follow = true) {
    const goTo = wide && to === "cover" ? first : to;
    if (goTo === shown) return;
    if (follow) focusTo.current = goTo;
    setAt(goTo);
    // With reduced motion, or a turn already playing, the page changes at once
    if (reducedMotion() || turn) setTurn(null);
    else setTurn({ from: shown, back: order.indexOf(goTo) < order.indexOf(shown) });
  }

  function endTurn(e: AnimationEvent<HTMLElement>) {
    if (e.target === e.currentTarget) setTurn(null);
  }

  async function saveNotes(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    setNotesState("saving");
    setNotesError(null);
    try {
      const updated = await api("PATCH /cases/:id", { params: { id: c.id }, body: { notes: draft.trim() } });
      replace((data) => ({ ...data, notes: updated.notes ?? "" }));
      setNotes(null);
      setNotesState("saved");
    } catch (err) {
      setNotesError(err instanceof ApiRequestError ? err.message : MESSAGES.server);
      setNotesState("idle");
    }
  }

  async function makePdf() {
    // Pressing the button leaves focus on it or on something around it (Safari doesn't focus a button that's
    // tapped, and none can hold focus while it's off). Anywhere else, the person has moved it.
    const goneOn = () => document.activeElement?.contains(downloadRef.current) === false;
    setPdf({ status: "making" });
    try {
      const data = await api("GET /pack/:caseId", { params: { caseId: c.id } });
      setPdf({ status: "ready", data, goneOn: goneOn() });
    } catch (err) {
      setPdf({ status: "error", message: err instanceof ApiRequestError ? err.message : MESSAGES.server, goneOn: goneOn() });
    }
  }

  // The cover's facts in each kind of case's own words
  const claim = c.type === "SMALL_CLAIMS";
  const facts = (
    claim
      ? [
          c.hearingDate && { term: "Trial", value: formatDay(c.hearingDate) },
          { term: "Court", value: "Small Claims Court" },
          c.details.plaintiffName && { term: "Plaintiff", value: c.details.plaintiffName },
          c.details.defendantName && { term: "Defendant", value: c.details.defendantName },
          c.details.fileNumber && { term: "Claim number", value: c.details.fileNumber },
        ]
      : [
          c.hearingDate && { term: "Hearing", value: formatDay(c.hearingDate) },
          { term: "Application", value: "LTB Form T6, repairs" },
          c.details.tenantName && { term: "Tenant", value: c.details.tenantName },
          c.details.landlordName && { term: "Landlord", value: c.details.landlordName },
          c.details.unitAddress && { term: "Address", value: c.details.unitAddress },
          c.details.fileNumber && { term: "File number", value: c.details.fileNumber },
        ]
  ).filter((f): f is { term: string; value: string } => !!f);

  const heading = (id: SectionId, title: string) => (
    <h2 id={`pack-${id}`} className="pack-page__h">
      <span className="pack-page__n" aria-hidden="true">
        {sections.findIndex((s) => s.id === id) + 1}
      </span>
      {title}
    </h2>
  );

  const cover = (
    <>
      <p className="pack-page__k">{PRODUCT_NAME} hearing pack</p>
      <h2 className="pack-page__title">{keepTogether(c.title)}</h2>
      {c.hearingDate && <Stub date={c.hearingDate} />}
      {facts.length > 0 && (
        <dl className="pack-page__facts">
          {facts.map((f) => (
            <div key={f.term}>
              <dt>{f.term}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <ol className="pack-page__index">
        {sections.map((s, i) => (
          <li key={s.id}>
            <button type="button" onClick={() => open(s.id)}>
              <span className="pack-page__index-n">{i + 1}</span>
              <span className="pack-page__index-t">{s.title}</span>
              <span className="pack-page__dots" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
      {/* On paper only: the index's numbers as tabs on the page's edge, and the note at its foot */}
      <ol className="pack-page__edge" aria-hidden="true">
        {sections.map((s, i) => (
          <li key={s.id}>{i + 1}</li>
        ))}
      </ol>
      <p className="pack-page__printfoot">{FOOTER_NOTE}</p>
    </>
  );

  const content: Record<SectionId, ReactNode> = {
    timeline: (
      <section aria-labelledby="pack-timeline">
        {heading("timeline", "Your timeline")}
        {events.length === 0 ? (
          <p>
            No checked events yet. <Link to={`/cases/${c.id}/timeline`}>Check your timeline</Link> and they'll show here.
          </p>
        ) : (
          // The roles are explicit: on a phone the rows are laid out as a ledger, and a changed display can drop them
          <table className="pack__table pack__table--timeline" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Date</th>
                <th scope="col" role="columnheader">What happened</th>
                <th scope="col" role="columnheader">Exhibit</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {events.map((e) => (
                <tr key={e.id} role="row">
                  <td className="pack__date" role="cell">
                    <time dateTime={e.date}>{mediumDay(e.date)}</time>
                  </td>
                  <td role="cell">{e.what}</td>
                  <td className="pack__mark" role="cell">{e.exhibitNumber !== undefined ? <span className="exhibit-tab">Exhibit {e.exhibitNumber}</span> : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    ),
    exhibits: (
      <section aria-labelledby="pack-exhibits">
        {heading("exhibits", "Your exhibits")}
        {exhibits.length === 0 ? (
          <p>No exhibits yet.</p>
        ) : (
          <table className="pack__table pack__table--exhibits" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Exhibit</th>
                <th scope="col" role="columnheader">What it is</th>
                <th scope="col" role="columnheader">Dated</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {exhibits.map((x) => (
                <tr key={x.id} role="row">
                  <td className="pack__mark" role="cell">
                    <span className="exhibit-tab">Exhibit {x.number}</span>
                  </td>
                  <td role="cell">{x.title}</td>
                  <td className="pack__date" role="cell">{x.date ? mediumDay(x.date) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    ),
    checklist: (
      <section aria-labelledby="pack-checklist">
        {heading("checklist", HEARING_DAY_TITLE)}
        <ol className="pack__boxes">
          {HEARING_DAY_CHECKLIST.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ol>
      </section>
    ),
    notes: (
      <section aria-labelledby="pack-notes">
        {heading("notes", "Your notes")}
        <div className="pack__lined">
          {c.notes ? <p className="pack__notes">{c.notes}</p> : <p className="pack__notes pack__empty">No notes yet.</p>}
        </div>
        {!isSample && (
          <form className="pack__notes-form" onSubmit={saveNotes} noValidate>
            <TextField
              multiline
              label="Edit your notes"
              hint="Only you see these. They're printed in the pack."
              rows={5}
              maxLength={MAX_NOTES}
              value={draft}
              onChange={(e) => {
                setNotes(e.target.value);
                setNotesState("idle");
              }}
            />
            {notesError && (
              <Notice kind="error" level={3}>
                <p>{notesError}</p>
              </Notice>
            )}
            <div className="pack__actions">
              <Button type="submit" loading={notesState === "saving"}>
                {notesState === "saving" ? "Saving…" : "Save notes"}
              </Button>
              <p className="pack__saved" role="status">
                {notesState === "saved" ? "Notes saved." : ""}
              </p>
            </div>
          </form>
        )}
      </section>
    ),
    help: (
      <section aria-labelledby="pack-help">
        {heading("help", "Free legal help")}
        <ul className="pack__help">
          {legalHelpFor(c.type).map((h) => (
            <li key={h.url}>
              {h.name} ({h.by}):{" "}
              <a className="pack__url" href={h.url} target="_blank" rel="noreferrer">
                {h.url}
                <span className="sb-visually-hidden"> (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
        <p className="pack__foot">{FOOTER_NOTE}</p>
      </section>
    ),
  };

  // The pages in the stack: on a phone the cover and every section; on a laptop the sections only
  const stack: PageId[] = wide ? sections.map((s) => s.id) : order;
  const pageClass = (id: PageId) => {
    const cls = ["pack-page", id === "cover" && "pack-page--cover"];
    if (id === shown) cls.push("is-on", turn?.back ? "is-arriving" : "");
    else if (turn && id === turn.from) cls.push(turn.back ? "is-under" : "is-leaving");
    return cls.filter(Boolean).join(" ");
  };
  const tabs: PageId[] = wide ? sections.map((s) => s.id) : order;
  const tabName = (id: PageId) => {
    if (id === "cover") return "Cover";
    const i = sections.findIndex((s) => s.id === id);
    return `${i + 1} ${sections[i]!.title}`;
  };

  // The divider tabs: up and down move between them, Home and End go to the first and last
  function tabKeys(e: KeyboardEvent<HTMLButtonElement>, id: PageId) {
    const i = tabs.indexOf(id);
    const next =
      e.key === "ArrowDown" || e.key === "ArrowRight"
        ? tabs[(i + 1) % tabs.length]
        : e.key === "ArrowUp" || e.key === "ArrowLeft"
          ? tabs[(i - 1 + tabs.length) % tabs.length]
          : e.key === "Home"
            ? tabs[0]
            : e.key === "End"
              ? tabs[tabs.length - 1]
              : null;
    if (!next) return;
    e.preventDefault();
    open(next, false);
    document.getElementById(`pack-tab-${next}`)?.focus();
  }

  const actions = (
    <>
      {pdfOn() && (
        <Button ref={downloadRef} size="lg" full={!wide} icon={<Download className="sb-icon" />} onClick={() => void makePdf()} loading={pdf.status === "making"}>
          {pdf.status === "making" ? "Making the PDF…" : "Download PDF"}
        </Button>
      )}
      <Button variant="secondary" size="lg" full={!wide} icon={<Printer className="sb-icon" />} onClick={() => window.print()}>
        Print
      </Button>
    </>
  );

  // The PDF, or why it wasn't made, by the button that asked for it: in view wherever that was pressed
  const result =
    pdf.status === "ready" ? (
      <p className="sb-slip pack__ready" role={pdf.goneOn ? "status" : undefined}>
        <Download className="sb-icon" aria-hidden="true" />
        <span>
          <span id="pack-pdf-ready">Your PDF is ready.</span>{" "}
          <a
            ref={linkRef}
            href={pdf.data.url}
            target="_blank"
            rel="noreferrer"
            download="hearing-pack.pdf"
            aria-describedby="pack-pdf-ready pack-pdf-time"
          >
            Open the PDF
          </a>
          . <span id="pack-pdf-time">The link works for up to 5 minutes.</span>
        </span>
      </p>
    ) : pdf.status === "error" ? (
      <Notice kind="error" title="The PDF wasn't made" role={pdf.goneOn ? undefined : "group"} ref={errorRef} focusable>
        <p>{pdf.message}</p>
      </Notice>
    ) : null;

  return (
    <div className="pack">
      <Masthead bar={<AppBar back={{ label: "Back to the case", to: `/cases/${c.id}/practice` }} title={c.title} />}>
        <div className="pack__top">
          <div>
            <h1 className="sb-masthead__title">Hearing pack</h1>
            <p className="sb-masthead__lead">Your timeline, your exhibit list and your notes on one page, to have with you on the day.</p>
          </div>
          {wide && (
            <div className="pack__acts">
              <div className="pack__buttons">{actions}</div>
              {result}
            </div>
          )}
        </div>
      </Masthead>

      <div className="page pack__body">
        <article className={pdf.status === "making" ? "pack-binder is-making" : "pack-binder"} aria-label="Pack preview">
          <div className="pack-binder__spine" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          {wide && (
            <div className="pack-binder__left">
              <section className="pack-page pack-page--cover is-on" aria-label={c.title}>
                {cover}
              </section>
            </div>
          )}
          <div className="pack-binder__stack">
            {stack.map((id) => (
              <div
                key={id}
                id={`pack-page-${id}`}
                className={pageClass(id)}
                role="tabpanel"
                aria-labelledby={`pack-tab-${id}`}
                tabIndex={-1}
                hidden={!(id === shown || (turn !== null && id === turn.from))}
                onAnimationEnd={endTurn}
              >
                {id === "cover" ? cover : content[id]}
              </div>
            ))}
            <span className="pack-binder__edges" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
          </div>
          <div className="pack-binder__tabs" role="tablist" aria-label="Pack sections" aria-orientation="vertical">
            {tabs.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`pack-tab-${id}`}
                className={id === "cover" ? "pack-tab pack-tab--cover" : "pack-tab"}
                aria-selected={id === shown}
                aria-controls={`pack-page-${id}`}
                aria-label={tabName(id)}
                tabIndex={id === shown ? 0 : -1}
                onClick={() => open(id)}
                onKeyDown={(e) => tabKeys(e, id)}
              >
                {id === "cover" ? <i aria-hidden="true" /> : sections.findIndex((s) => s.id === id) + 1}
              </button>
            ))}
          </div>
        </article>
      </div>

      {!wide && (
        <ActionBar>
          {result}
          {actions}
        </ActionBar>
      )}
    </div>
  );
}
