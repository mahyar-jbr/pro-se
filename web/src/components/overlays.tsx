/**
 * Overlays: a bottom sheet for a short task that belongs to the screen under it, a
 * dialog for the few things that can't be taken back, and the action list used in sheets.
 * Both move focus in, keep it in, close on Escape and give focus back to the opener.
 * Keep them mounted and set `open`; they play their exit, then leave the page. They draw
 * at the end of the page, so a dialog can open over a sheet, and only the top one listens.
 */
import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { ChevronRight, X } from "lucide-react";
import { IconButton } from "./Button";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function reducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Stays mounted for `exitMs` after `open` turns false, so the exit can play. */
function usePresence(open: boolean, exitMs: number) {
  const [wasOpen, setWasOpen] = useState(open);
  const [closing, setClosing] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    setClosing(!open);
  }
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => setClosing(false), reducedMotion() ? 0 : exitMs);
    return () => window.clearTimeout(timer);
  }, [closing, exitMs]);
  return { mounted: open || closing, closing: closing && !open };
}

/** Focus moves in, stays in, and goes back where it came from; Escape asks to close; the page behind doesn't scroll. */
function useModal(ref: RefObject<HTMLElement | null>, active: boolean, onEscape: (() => void) | undefined, focus: "first" | "container") {
  const escape = useRef(onEscape);
  useEffect(() => {
    escape.current = onEscape;
  });
  useEffect(() => {
    const node = ref.current;
    if (!active || !node) return;
    const returnTo = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const inBody = FOCUSABLE.split(", ")
      .map((s) => `[data-overlay-body] ${s}`)
      .join(", ");
    const first = focus === "first" ? node.querySelector<HTMLElement>(inBody) : null;
    (first ?? node).focus({ preventScroll: true });

    function onKey(e: KeyboardEvent) {
      if (!node) return;
      // Only the overlay on top answers the keyboard.
      const layers = document.querySelectorAll('[aria-modal="true"]');
      if (layers[layers.length - 1] !== node) return;
      if (e.key === "Escape") {
        if (escape.current) {
          e.preventDefault();
          escape.current();
        }
        return;
      }
      if (e.key !== "Tab") return;
      const all = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (all.length === 0) {
        e.preventDefault();
        node.focus();
        return;
      }
      const head = all[0];
      const tail = all[all.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === head || at === node)) {
        e.preventDefault();
        tail?.focus();
      } else if (!e.shiftKey && at === tail) {
        e.preventDefault();
        head?.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      if (returnTo && returnTo !== document.body && document.contains(returnTo)) returnTo.focus({ preventScroll: true });
      // It came from nowhere: don't leave it in a sheet that's on its way out
      else if (node.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    };
  }, [active, ref, focus]);
}

/** A bottom sheet with a title, a close button, and a top edge you can pull down to dismiss. */
export function Sheet(props: { title: ReactNode; open: boolean; onClose: () => void; children: ReactNode }) {
  const titleId = useId();
  const presence = usePresence(props.open, 240);
  const sheetRef = useRef<HTMLElement>(null);
  const drag = useRef<{ y: number; last: number; t: number; v: number } | null>(null);
  useModal(sheetRef, props.open && presence.mounted, props.onClose, "first");
  if (!presence.mounted) return null;

  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button, a, input, textarea, select")) return;
    drag.current = { y: e.clientY, last: e.clientY, t: e.timeStamp, v: 0 };
    if (sheetRef.current) sheetRef.current.style.transition = "none";
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    const el = sheetRef.current;
    if (!d || !el) return;
    d.v = (e.clientY - d.last) / Math.max(1, e.timeStamp - d.t);
    d.last = e.clientY;
    d.t = e.timeStamp;
    const dy = e.clientY - d.y;
    el.style.transform = `translateY(${dy > 0 ? dy : dy * 0.15}px)`;
    const scrim = el.previousElementSibling as HTMLElement | null;
    if (scrim) scrim.style.opacity = String(1 - Math.max(0, Math.min(1, dy / el.offsetHeight)));
  }
  function up() {
    const d = drag.current;
    const el = sheetRef.current;
    if (!d || !el) return;
    drag.current = null;
    const dy = d.last - d.y;
    el.style.transition = "";
    const scrim = el.previousElementSibling as HTMLElement | null;
    if (scrim) scrim.style.opacity = "";
    if (dy > el.offsetHeight * 0.25 || (dy > 24 && d.v > 0.5)) {
      el.style.transform = "translateY(100%)";
      props.onClose();
    } else {
      el.style.transform = "";
    }
  }

  return createPortal(
    <div className={presence.closing ? "sb-sheet-layer sb-sheet-layer--closing" : "sb-sheet-layer"}>
      <div className="sb-scrim" onClick={props.onClose} aria-hidden="true" />
      <section ref={sheetRef} className="sb-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="sb-sheet__drag" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <span className="sb-sheet__grabber" aria-hidden="true" />
          <div className="sb-sheet__head">
            <h2 id={titleId} className="sb-sheet__title">
              {props.title}
            </h2>
            <IconButton label="Close" icon={<X className="sb-icon" />} onClick={props.onClose} />
          </div>
        </div>
        <div className="sb-sheet__body" data-overlay-body>
          {props.children}
        </div>
      </section>
    </div>,
    document.body,
  );
}

/**
 * A confirmation in the middle of the screen. Name the thing and what happens to it.
 * `alert` is for a destructive one: the scrim doesn't close it, Escape does.
 */
export function Dialog(props: { title: ReactNode; open: boolean; onClose: () => void; alert?: boolean; children: ReactNode; actions: ReactNode }) {
  const titleId = useId();
  const descId = useId();
  const presence = usePresence(props.open, 160);
  const boxRef = useRef<HTMLElement>(null);
  useModal(boxRef, props.open && presence.mounted, props.onClose, "container");
  if (!presence.mounted) return null;
  return createPortal(
    <div className={presence.closing ? "sb-dialog-layer sb-dialog-layer--closing" : "sb-dialog-layer"}>
      <div className="sb-scrim" onClick={props.alert ? undefined : props.onClose} aria-hidden="true" />
      <section
        ref={boxRef}
        className="sb-dialog"
        role={props.alert ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
      >
        <h2 id={titleId} className="sb-dialog__title">
          {props.title}
        </h2>
        <div id={descId} className="sb-dialog__body">
          {props.children}
        </div>
        <div className="sb-dialog__actions">{props.actions}</div>
      </section>
    </div>,
    document.body,
  );
}

export type ActionItem = { icon: ReactNode; label: string; description?: string; to?: string; onClick?: () => void; disabled?: boolean };

/** Rows of choices inside a sheet: an icon, a label and one line of help. With `to`, a row is a link. */
export function ActionList(props: { items: readonly ActionItem[] }) {
  return (
    <ul className="sb-actions">
      {props.items.map((it) => {
        const inner = (
          <>
            <span className="sb-action__icon" aria-hidden="true">
              {it.icon}
            </span>
            <span className="sb-action__text">
              <span className="sb-action__label">{it.label}</span>
              {it.description && <span className="sb-action__desc">{it.description}</span>}
            </span>
            {/* A row that does something reads as an action, never as a box to tick */}
            <ChevronRight className="sb-icon sb-action__go" aria-hidden="true" />
          </>
        );
        return (
          <li key={it.label}>
            {it.to && !it.disabled ? (
              <Link className="sb-action" to={it.to} onClick={it.onClick}>
                {inner}
              </Link>
            ) : (
              <button type="button" className="sb-action" onClick={it.onClick} disabled={it.disabled}>
                {inner}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
