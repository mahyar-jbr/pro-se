/**
 * The frame pieces: the app bar, the cover (masthead) for key screens, binder tabs and
 * their panels, the action bar pinned to the bottom, and the footer with its fixed line.
 */
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { ArrowLeft } from "lucide-react";
import { FOOTER_NOTE } from "../copy";
import { DayNight } from "./DayNight";
import { markMove } from "../lib/nav";
import { OfflineLine } from "./notices";

/** `inWords` puts the label itself on a button in place of the arrow, where leaving ends something. */
type Back = { label: string; to: string } | { label: string; onClick: () => void; inWords?: boolean };

/**
 * The top of a screen: a way back or the brand, where you are, and at most two tools.
 * The back label is the button's accessible name, so say where it goes.
 */
export function AppBar(props: { back?: Back; brand?: ReactNode; title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; className?: string }) {
  const { back } = props;
  return (
    <>
      <header className={["sb-appbar", props.className].filter(Boolean).join(" ")}>
        {back ? (
          "to" in back ? (
            <Link className="sb-icon-btn sb-appbar__back" to={back.to} aria-label={back.label} viewTransition onClick={() => markMove("back")}>
              <ArrowLeft className="sb-icon" />
            </Link>
          ) : (
            <button
              type="button"
              className={back.inWords ? "sb-btn sb-btn--secondary sb-appbar__words" : "sb-icon-btn sb-appbar__back"}
              aria-label={back.inWords ? undefined : back.label}
              onClick={() => {
                markMove("back");
                back.onClick();
              }}
            >
              {back.inWords ? back.label : <ArrowLeft className="sb-icon" />}
            </button>
          )
        ) : (
          (props.brand ?? <span aria-hidden="true" />)
        )}
        <div className="sb-appbar__titles">
          {props.title && <p className="sb-appbar__title">{props.title}</p>}
          {props.subtitle && <p className="sb-appbar__subtitle">{props.subtitle}</p>}
        </div>
        <div className="sb-appbar__actions">{props.actions}</div>
      </header>
      {/* Under the app bar on every screen, so being offline is never a surprise */}
      <OfflineLine />
    </>
  );
}

/**
 * The binder's cover at the top of a key screen: the app bar, the screen's subject, and
 * the binder tabs hanging from its lower edge. `deep` leaves room for the first card to
 * lift onto the edge (give that card's container the `sb-lift` class).
 */
export function Masthead(props: {
  bar?: ReactNode;
  tabs?: ReactNode;
  deep?: boolean;
  /** A picture behind the cover's bar and words, like the landing's lit room. */
  backdrop?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={["sb-masthead", props.deep && "sb-masthead--deep", props.className].filter(Boolean).join(" ")}>
      {props.backdrop}
      {props.bar}
      {props.children && <div className="sb-masthead__body">{props.children}</div>}
      {props.tabs}
    </div>
  );
}

export type TabItem<T extends string> = { id: T; label: string; count?: number };

/**
 * Binder tabs for the sections of one case. Tab enters the chosen tab; Left and Right
 * move and choose; Home and End jump to the ends. Pair each tab with a TabPanel. With large text
 * the tabs can be wider than the page: the strip scrolls, and the chosen tab is always in it.
 */
export function Tabs<T extends string>(props: { label: string; tabs: readonly TabItem<T>[]; current: T; onChange: (id: T) => void }) {
  const { tabs, current } = props;
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const view = strip.current?.getBoundingClientRect();
    const tab = document.getElementById(`tab-${current}`)?.getBoundingClientRect();
    if (view && tab) strip.current!.scrollLeft += Math.max(0, tab.right - view.right) - Math.max(0, view.left - tab.left);
  }, [current]);
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = Math.max(
      0,
      tabs.findIndex((t) => t.id === current),
    );
    const n = tabs.length;
    const next = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (next === undefined || n === 0) return;
    const tab = tabs[next];
    if (!tab) return;
    e.preventDefault();
    props.onChange(tab.id);
    document.getElementById(`tab-${tab.id}`)?.focus();
  }
  return (
    <div ref={strip} className="sb-tabs" role="tablist" aria-label={props.label} onKeyDown={onKey}>
      {tabs.map((t) => {
        const selected = t.id === current;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-controls={`panel-${t.id}`}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className="sb-tab"
            onClick={() => props.onChange(t.id)}
          >
            <span>{t.label}</span>
            {t.count !== undefined && t.count > 0 && <span className="sb-tab__count">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** The page under the binder tabs: the chosen tab's paper continues into it. */
export function TabPanel(props: { id: string; children: ReactNode; /** The side the reader moved toward, for the page to slide in from. */ from?: "left" | "right" }) {
  return (
    <section
      key={props.id}
      id={`panel-${props.id}`}
      role="tabpanel"
      aria-labelledby={`tab-${props.id}`}
      className="sb-tabpanel"
      data-from={props.from}
    >
      {props.children}
    </section>
  );
}

/** The pinned bottom of a screen whose job ends in one decision. One primary button, at most one secondary. */
export function ActionBar(props: { note?: ReactNode; children: ReactNode }) {
  return (
    <div className="sb-actionbar">
      {props.note && <p className="sb-actionbar__note">{props.note}</p>}
      <div className="sb-actionbar__buttons">{props.children}</div>
    </div>
  );
}

/** The line every page ends with, word for word, and the three links. */
export function Footer() {
  return (
    <footer className="sb-footer">
      <p className="sb-footer__line">{FOOTER_NOTE}</p>
      <nav aria-label="About Pro Se">
        <ul className="sb-footer__links">
          <li>
            <Link to="/how-it-works">How it works</Link>
          </li>
          <li>
            <Link to="/free-legal-help">Free legal help</Link>
          </li>
          <li>
            <Link to="/privacy">Privacy</Link>
          </li>
        </ul>
      </nav>
      <DayNight className="sb-footer__daynight" />
    </footer>
  );
}
