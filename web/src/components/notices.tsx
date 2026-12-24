/**
 * Notices (something done, calm info notes, errors, free legal help and the care card), the
 * loading line, the offline line, status chips and empty states. Help and care cards always carry
 * the guard's fixed copy.
 */
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { Check, CircleAlert, ExternalLink, HandHelping, Info, LifeBuoy, WifiOff } from "lucide-react";
import { Spinner } from "./Button";

const NOTICE_ICON = { done: Check, info: Info, error: CircleAlert, help: HandHelping, crisis: LifeBuoy };

export type NoticeLink = { label: string; href: string; /** False for links inside Pro Se and phone numbers. */ external?: boolean };

/**
 * A card for the moments the hearing steps aside. Crisis and error notices are alerts; something
 * done is a polite status, its check drawn in ink; help and info are labelled by their title.
 * External links open in a new tab and say so.
 */
export function Notice(props: {
  kind: "done" | "info" | "error" | "help" | "crisis";
  title?: ReactNode;
  /** The title's heading level, so it fits the page's outline. Defaults to 2. */
  level?: 2 | 3;
  children?: ReactNode;
  links?: readonly NoticeLink[];
  actions?: ReactNode;
  /** Settles in where it was triggered (a card arriving in the transcript). */
  fresh?: boolean;
  /** Overrides the alert role: for a notice that's on the page from the start, or "group" for one read out by taking focus as it appears. */
  role?: string;
  className?: string;
  /** Lets the page move focus to it, as the crisis card does when it appears. */
  focusable?: boolean;
  ref?: Ref<HTMLElement>;
}) {
  const { ref } = props;
  const titleId = useId();
  const textId = useId();
  const Icon = NOTICE_ICON[props.kind];
  const Title = props.level === 3 ? "h3" : "h2";
  const urgent = props.kind === "crisis" || props.kind === "error";
  return (
    <section
      ref={ref}
      className={["sb-notice", `sb-notice--${props.kind}`, props.fresh && "sb-notice--fresh", props.className].filter(Boolean).join(" ")}
      aria-labelledby={props.title ? titleId : undefined}
      aria-describedby={props.role === "group" && props.children ? textId : undefined}
      role={props.role ?? (urgent ? "alert" : props.kind === "done" ? "status" : undefined)}
      tabIndex={props.focusable ? -1 : undefined}
    >
      <Icon className="sb-icon" />
      <div className="sb-notice__body">
        {props.title && (
          <Title id={titleId} className="sb-notice__title">
            {props.title}
          </Title>
        )}
        {props.children && (
          <div id={textId} className="sb-notice__text">
            {props.children}
          </div>
        )}
        {props.links && props.links.length > 0 && (
          <ul className="sb-notice__links">
            {props.links.map((l) => {
              const external = l.external !== false;
              return (
                <li key={l.href}>
                  <a href={l.href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                    {external ? (
                      <>
                        <WithIcon words={l.label} icon={<ExternalLink className="sb-icon" />} />
                        <span className="sb-visually-hidden"> (opens in a new tab)</span>
                      </>
                    ) : (
                      l.label
                    )}
                  </a>
                </li>
              );
            })}
          </ul>
        )}
        {props.actions && <div className="sb-notice__actions">{props.actions}</div>}
      </div>
    </section>
  );
}

/**
 * Words with an icon after them, kept on the last word's line, so words that wrap never leave the
 * icon alone. All in one box: side by side in a flex link, the two parts lose the space between them.
 */
export function WithIcon(props: { words: string; icon: ReactNode }) {
  const last = props.words.lastIndexOf(" ") + 1;
  return (
    <span>
      {last > 0 && props.words.slice(0, last)}
      <span className="sb-keep">
        {props.words.slice(last)}
        {props.icon}
      </span>
    </span>
  );
}

/** Words with each number to call (9-8-8, 9-1-1) kept whole at the end of a line. */
export function CrisisNumbers(props: { children: string }) {
  return props.children.split(/(\d-\d-\d)/).map((part, i) => (i % 2 === 0 ? part : <span key={i} className="sb-keep">{part}</span>));
}

/** The crisis line, word for word. */
export function CrisisWords(props: { text: string }) {
  return (
    <p>
      <CrisisNumbers>{props.text}</CrisisNumbers>
    </p>
  );
}

/**
 * What's loading, in words, beside a page that turns: never a bare spinner. After 10 seconds a line
 * under it says it's still working, so a slow connection doesn't look stuck. A screen reader says
 * what's loading once, then only the line that's added.
 */
export function Loading(props: { children: ReactNode; className?: string; ruler?: boolean }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <p className={["sb-loading", props.ruler && "sb-loading--ruler", props.className].filter(Boolean).join(" ")} role="status" aria-atomic="false">
      {props.ruler ? (
        // A ruler measuring: its ticks draw in from left to right, again and again
        <span className="sb-measure" aria-hidden="true">
          {Array.from({ length: 21 }, (_, i) => (
            <i key={i} style={{ ["--sb-i" as string]: i }} />
          ))}
        </span>
      ) : (
        <span className="sb-pageturn" aria-hidden="true" />
      )}
      <span>
        {props.children}
        {slow && <span className="sb-loading__slow">Still working on it.</span>}
      </span>
    </p>
  );
}

const onlineQuery = (onChange: () => void) => {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
};

/** Whether the device says it has a connection. Follows it as it changes. */
function useOnline(): boolean {
  return useSyncExternalStore(onlineQuery, () => navigator.onLine, () => true);
}

/**
 * The quiet line under the app bar when the device goes offline. The live region is always there,
 * empty while online, so the line is read out as it appears.
 */
export function OfflineLine() {
  const online = useOnline();
  return (
    <div className="sb-offline" role="status" data-offline={online ? undefined : ""}>
      {!online && (
        <>
          <WifiOff className="sb-icon" aria-hidden="true" />
          <span>You're offline. Your case is safe; practice needs a connection.</span>
        </>
      )}
    </div>
  );
}

/**
 * One to three words saying what state something is in. Working, done and alert carry an icon;
 * check is the highlighter's yellow, as on anything still to check, and you is what you added.
 */
export function StatusChip(props: { tone?: "neutral" | "working" | "done" | "alert" | "check" | "you"; children: ReactNode }) {
  const tone = props.tone ?? "neutral";
  return (
    <span className={`sb-chip sb-chip--${tone}`}>
      {tone === "working" && <Spinner small />}
      {tone === "done" && <Check className="sb-icon" />}
      {tone === "alert" && <CircleAlert className="sb-icon" />}
      {props.children}
    </span>
  );
}

/**
 * What a place is for before anything is in it, and the one action that fills it. With `art`, a
 * drawing of the moment instead of the small blank page (decorative: the words say the same).
 */
export function EmptyState(props: {
  icon?: ReactNode;
  art?: string;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  level?: 1 | 2 | 3;
}) {
  const Title = props.level === 1 ? "h1" : props.level === 3 ? "h3" : "h2";
  return (
    <div className={props.art ? "sb-empty sb-empty--art" : "sb-empty"}>
      {props.art ? (
        <img className="sb-empty__art" src={props.art} alt="" width={320} height={200} decoding="async" />
      ) : (
        <span className="sb-empty__icon" aria-hidden="true">
          {props.icon}
        </span>
      )}
      <div className="sb-empty__body">
        <Title className="sb-empty__title">{props.title}</Title>
        {props.children && <div className="sb-empty__text">{props.children}</div>}
        {props.action && <div className="sb-empty__action">{props.action}</div>}
      </div>
    </div>
  );
}
