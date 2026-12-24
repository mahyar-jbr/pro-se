/**
 * The Timeline tab: the events read from the files, in date order, each with its exhibit's sticker
 * and Edit. Events still to check are marked with the highlighter. Each can be edited or deleted
 * in a sheet, new ones added, and Looks right checks them all. Pencil until you check it: a row
 * still to check is in pencil, its day on the ribbon in outline, and Looks right inks them in one
 * after another. On a laptop the binder lies open: Looks right and the calendar ribbon on the left
 * page, the events on the right. A phone puts the work first: while anything is to check, the list,
 * then the sketched ribbon, with Looks right in the bar pinned under them; once all is checked, the
 * inked ribbon on top.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type SubmitEvent } from "react";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import type { Exhibit, TimelineEvent } from "../../../api/contract";
import { ApiRequestError, MESSAGES, api } from "../api/client";
import { byDay, formatDay, isDay, mediumDay } from "../lib/dates";
import { Button, IconButton } from "./Button";
import { TextField } from "./fields";
import { ViewExhibit } from "./casebits";
import { ActionBar } from "./frame";
import { Notice, StatusChip } from "./notices";
import { Sheet } from "./overlays";
import { CalendarRibbon } from "./CalendarRibbon";
import { useWide } from "./useWide";

type Draft = { date: string; what: string; exhibitNumber: string };
type NewEvent = Omit<TimelineEvent, "id">;

const MAX_WHAT = 300;

const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** How long Looks right's ink takes to go in: 300ms a row, 60ms apart (from the 11th, together); 200ms with reduced motion. */
const inkTime = (rows: number) => (rows === 0 ? 0 : reducedMotion() ? 200 : 300 + 60 * Math.min(rows - 1, 10));

function toRequest(events: readonly (TimelineEvent | NewEvent)[]): NewEvent[] {
  return events.map(({ date, what, exhibitNumber, source, approved }) => ({
    date,
    what,
    ...(exhibitNumber === undefined ? {} : { exhibitNumber }),
    source,
    approved,
  }));
}

/**
 * Each row's key from what it says. A save replaces the whole timeline and gives every event a new
 * id, so keyed by id the rows would be drawn afresh, already in ink, and Looks right's inking would
 * never show. Repeats of the same words on the same day are counted apart.
 */
function rowKeys(events: readonly TimelineEvent[]): string[] {
  const seen = new Map<string, number>();
  return events.map((e) => {
    const base = `${e.date}|${e.exhibitNumber ?? ""}|${e.what}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}|${n}`;
  });
}

/** One event: its date, its exhibit's sticker with View, what happened, Edit, and To check or Added by you. */
function EventRow(props: { caseId: string; event: TimelineEvent; exhibit?: Exhibit; onEdit: () => void; disabled: boolean; inkOrder?: number }) {
  const { event } = props;
  const toCheck = !event.approved;
  const mine = event.source === "user";
  // When Looks right inks several rows, each waits its turn
  const style = props.inkOrder === undefined ? undefined : ({ "--sb-ink": props.inkOrder } as CSSProperties);
  return (
    <li className={toCheck ? "sb-event sb-event--check" : "sb-event"} style={style}>
      <div className="sb-event__head">
        <time className="sb-event__date" dateTime={event.date}>
          {mediumDay(event.date)}
        </time>
        {event.exhibitNumber !== undefined && (
          <ViewExhibit caseId={props.caseId} exhibit={props.exhibit}>
            <span className="exhibit-tab">Exhibit {event.exhibitNumber}</span>
          </ViewExhibit>
        )}
      </div>
      <p className="sb-event__what">{event.what}</p>
      {(toCheck || mine) && (
        <p className="sb-event__tags">
          {toCheck && <StatusChip tone="check">To check</StatusChip>}
          {mine && <StatusChip tone="you">Added by you</StatusChip>}
        </p>
      )}
      <IconButton
        className="sb-event__edit"
        label={`Edit the event on ${formatDay(event.date)}`}
        icon={<Pencil className="sb-icon" />}
        onClick={props.onEdit}
        disabled={props.disabled}
      />
    </li>
  );
}

export function Timeline(props: {
  caseId: string;
  hearingDate?: string;
  events: TimelineEvent[];
  exhibits: Exhibit[];
  onSaved: (timeline: TimelineEvent[]) => void;
  /** After Looks right, so the case can open the Rehearse tab. */
  onApproved?: () => void;
}) {
  const { caseId, exhibits, onSaved } = props;
  const events = byDay(props.events);
  const keys = rowKeys(events);
  const wide = useWide();
  const titleId = useId();
  const [editing, setEditing] = useState<TimelineEvent | "new" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const statusRef = useRef<HTMLElement>(null);
  const [saves, setSaves] = useState(0);
  // The rows Looks right is inking, in their turn, until they're done
  const [inking, setInking] = useState<Record<string, number>>({});
  const inkCount = Object.keys(inking).length;
  // They keep their turns until the save is in, however long it takes: that's when the ink starts
  useEffect(() => {
    if (inkCount === 0 || saving) return;
    const done = setTimeout(() => setInking({}), inkTime(inkCount) + 200);
    return () => clearTimeout(done);
  }, [inkCount, saving]);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // After each save, move focus to the message so screen readers hear what happened.
  useEffect(() => {
    if (saves > 0) statusRef.current?.focus();
  }, [saves]);

  const toCheck = events.filter((e) => !e.approved).length;
  const allChecked = events.length > 0 && toCheck === 0;
  // There's checking to do, or the ink is still going in
  const checking = events.length > 0 && (!allChecked || inkCount > 0);

  function open(target: TimelineEvent | "new") {
    setError(null);
    setEditing(target);
  }

  async function save(next: (TimelineEvent | NewEvent)[], message: string) {
    setSaving(true);
    setError(null);
    try {
      const res = await api("PUT /cases/:id/timeline", { params: { id: caseId }, body: { events: toRequest(next) } });
      onSaved(res.timeline);
      setEditing(null);
      setStatus(message);
      setSaves((n) => n + 1);
      return true;
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.message : MESSAGES.server);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function approveAll() {
    const toInk = keys.filter((_, i) => !events[i]!.approved);
    setInking(Object.fromEntries(toInk.map((key, turn) => [key, turn])));
    const ok = await save(
      events.map((e) => ({ ...e, approved: true })),
      "Timeline saved. You can start practising.",
    );
    if (!ok) {
      setInking({});
      return;
    }
    // The rows ink in where you can see them, then the case moves on to Rehearse
    await new Promise((done) => setTimeout(done, inkTime(toInk.length)));
    if (live.current) props.onApproved?.();
  }

  const saveDraft = (target: TimelineEvent | "new", draft: Draft) => {
    const changed: NewEvent = {
      date: draft.date,
      what: draft.what.trim(),
      ...(draft.exhibitNumber ? { exhibitNumber: Number(draft.exhibitNumber) } : {}),
      source: "user",
      approved: false,
    };
    const next = target === "new" ? [...events, changed] : events.map((e) => (e.id === target.id ? changed : e));
    return save(next, target === "new" ? "Event added. Check it, then tap Looks right." : "Event saved. Check it, then tap Looks right.");
  };

  const remove = (target: TimelineEvent) =>
    save(
      events.filter((e) => e.id !== target.id),
      "Event deleted.",
    );

  const intro = (
    <>
      <h2 id={titleId}>Check your timeline</h2>
      {events.length === 0 ? (
        <p>No events yet. Add the first one below.</p>
      ) : (
        <p>Check each date and exhibit number. Practice uses only a checked timeline.</p>
      )}
    </>
  );

  const list = events.length > 0 && (
    <ol className="sb-timeline" aria-label="Timeline">
      {events.map((event, i) => (
        <EventRow
          key={keys[i]}
          caseId={caseId}
          event={event}
          exhibit={exhibits.find((x) => x.number === event.exhibitNumber)}
          onEdit={() => open(event)}
          disabled={saving}
          inkOrder={inking[keys[i]!]}
        />
      ))}
    </ol>
  );

  const add = (
    <Button variant="secondary" full icon={<Plus className="sb-icon" />} onClick={() => open("new")} disabled={saving}>
      Add an event
    </Button>
  );

  // What happened last. A save that fails in the sheet says so in the sheet.
  const failed = error && editing === null && (
    <Notice kind="error" title="That didn't save" level={3}>
      <p>{error}</p>
    </Notice>
  );
  const saved = status && (
    <Notice kind="done" className="timeline__status" focusable ref={statusRef}>
      <p>{status}</p>
    </Notice>
  );

  const looksRight = !allChecked && events.length > 0 && (
    <Button size="lg" full={!wide} icon={<Check className="sb-icon" />} onClick={() => void approveAll()} loading={saving && editing === null}>
      {saving && editing === null ? "Saving…" : "Looks right"}
    </Button>
  );
  const hint = "Rehearsal opens once your timeline looks right.";

  // In the page: on a laptop always, on a phone once there's nothing left to check
  const check = (
    <>
      {failed}
      {allChecked && <p className="timeline__done">Your timeline is checked.</p>}
      {saved}
      {looksRight && (
        <div className="timeline__check">
          {looksRight}
          <p className="timeline__hint">{hint}</p>
        </div>
      )}
    </>
  );

  const sheet = (
    <Sheet title={editing === "new" ? "Add an event" : "Edit the event"} open={editing !== null} onClose={() => setEditing(null)}>
      {editing !== null && (
        <EventForm
          key={editing === "new" ? "new" : editing.id}
          exhibits={exhibits}
          initial={
            editing === "new"
              ? { date: "", what: "", exhibitNumber: "" }
              : { date: editing.date, what: editing.what, exhibitNumber: editing.exhibitNumber?.toString() ?? "" }
          }
          saving={saving}
          error={error}
          onCancel={() => setEditing(null)}
          onSave={(draft) => saveDraft(editing, draft)}
          onDelete={editing === "new" ? undefined : () => void remove(editing)}
        />
      )}
    </Sheet>
  );

  // A laptop opens the binder: Looks right and the ribbon on the left page, the events on the right.
  // Looks right comes first, so it's in view on a short window, beside the events it's about.
  // The ribbon shows from the first event, sketched in pencil, so nothing pops in as events are checked.
  // On a phone it waits under the list while there's checking to do, then sits on top: the first
  // screen shows the first event to check.
  const ribbon = events.length > 0 && <CalendarRibbon events={events} hearingDate={props.hearingDate} />;
  const page =
    wide && events.length > 0 ? (
      <div className="case-spread timeline-spread">
        <section className="case-spread__page timeline__page" aria-labelledby={titleId}>
          {intro}
          {check}
          <CalendarRibbon events={events} hearingDate={props.hearingDate} />
        </section>
        <div className="case-spread__page timeline__page">
          {list}
          {add}
        </div>
        <span className="sb-rings case-spread__rings" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      </div>
    ) : (
      <div className="timeline">
        {intro}
        {!checking && ribbon}
        {list}
        {checking && ribbon}
        {add}
        {!checking && check}
      </div>
    );

  // The sheet sits outside both, so turning a tablet across the laptop width keeps what's typed in it.
  // The bar is outside the page's column too: inside it, it couldn't stay at the window's edge.
  return (
    <>
      {page}
      {!wide && checking && (
        <ActionBar note={failed || saved ? undefined : hint}>
          {failed || saved}
          {looksRight}
        </ActionBar>
      )}
      {sheet}
    </>
  );
}

function EventForm(props: {
  exhibits: Exhibit[];
  initial: Draft;
  saving: boolean;
  /** Why the last save didn't go through, shown here so it isn't hidden behind the sheet. */
  error: string | null;
  onCancel: () => void;
  onSave: (draft: Draft) => Promise<boolean>;
  onDelete?: () => void;
}) {
  const [draft, setDraft] = useState(props.initial);
  const [errors, setErrors] = useState<{ date?: string; what?: string }>({});
  const [confirming, setConfirming] = useState(false);
  const id = useId();

  function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const found: typeof errors = {};
    if (!isDay(draft.date)) found.date = "Pick the date it happened.";
    if (!draft.what.trim()) found.what = "Say what happened.";
    setErrors(found);
    if (Object.keys(found).length === 0) void props.onSave(draft);
  }

  return (
    <form className="event-form" onSubmit={submit} noValidate>
      <TextField label="Date" type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} error={errors.date} />
      <TextField
        multiline
        label="What happened"
        rows={3}
        maxLength={MAX_WHAT}
        value={draft.what}
        onChange={(e) => setDraft({ ...draft, what: e.target.value })}
        error={errors.what}
      />
      <div className="sb-field">
        <label className="sb-field__label" htmlFor={`${id}-exhibit`}>
          Exhibit
        </label>
        <select
          className="sb-field__input"
          id={`${id}-exhibit`}
          value={draft.exhibitNumber}
          onChange={(e) => setDraft({ ...draft, exhibitNumber: e.target.value })}
        >
          <option value="">No exhibit</option>
          {/* A file that couldn't be read isn't offered for a new pick. An event that already points at
              one keeps it: its replacement takes the same number. */}
          {props.exhibits
            .filter((x) => x.status !== "failed" || String(x.number) === props.initial.exhibitNumber)
            .map((x) => (
              <option key={x.id} value={x.number}>
                Exhibit {x.number}: {x.title}
              </option>
            ))}
        </select>
      </div>
      {props.error && (
        <Notice kind="error" title="That didn't save" level={3}>
          <p>{props.error}</p>
        </Notice>
      )}
      <div className="event-form__actions">
        <Button type="submit" size="lg" full loading={props.saving}>
          {props.saving ? "Saving…" : "Save"}
        </Button>
        <Button variant="secondary" size="lg" full onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
      {props.onDelete &&
        (confirming ? (
          <div className="event-form__confirm" role="group" aria-label="Delete this event?">
            <p>Delete this event?</p>
            <div className="event-form__actions">
              <Button variant="danger" size="lg" full onClick={props.onDelete} disabled={props.saving}>
                Delete
              </Button>
              <Button variant="secondary" size="lg" full onClick={() => setConfirming(false)}>
                Keep it
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="quiet" full className="event-form__delete" icon={<Trash2 className="sb-icon" />} onClick={() => setConfirming(true)}>
            Delete this event
          </Button>
        ))}
    </form>
  );
}
