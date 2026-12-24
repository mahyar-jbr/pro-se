/**
 * The case's own pieces: the calendar leaf for the hearing day, the case header on a
 * case's cover, and the binders on My cases' shelf.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { CaseType, Exhibit } from "../../../api/contract";
import { Plus } from "lucide-react";
import { hearingLine, leafParts } from "../lib/dates";
import { markMove } from "../lib/nav";
import { keepTogether } from "../lib/words";
import { StatusChip } from "./notices";

/** A tear-off calendar leaf for the hearing day. Hidden from screen readers; the date line carries the meaning. */
export function Stub(props: { date: string; small?: boolean }) {
  const leaf = leafParts(props.date);
  return (
    <span className={props.small ? "sb-stub sb-stub--sm" : "sb-stub"} aria-hidden="true">
      <span className="sb-stub__month">{leaf.month}</span>
      <span className="sb-stub__day">{leaf.date}</span>
      {!props.small && <span className="sb-stub__dow">{leaf.weekday}</span>}
    </span>
  );
}

/** The body of a case's cover: what kind of case, its name (the page's h1), the hearing line, and the leaf. */
export function CaseHeader(props: { kind: ReactNode; title: string; hearingDate?: string; today: string; caseType?: CaseType }) {
  const line = props.hearingDate ? hearingLine(props.hearingDate, props.today, false, props.caseType) : null;
  return (
    <div className="sb-casehead">
      {props.hearingDate && <Stub date={props.hearingDate} />}
      <div className="sb-casehead__text">
        <p className="sb-casehead__kind">{props.kind}</p>
        <h1 className="sb-casehead__title">{keepTogether(props.title)}</h1>
        {line && props.hearingDate && (
          <p className="sb-casehead__date">
            <span>
              {line.lead}
              <time dateTime={props.hearingDate}>{line.when}</time>
            </span>
            {line.chip && <StatusChip>{line.chip}</StatusChip>}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * A case as a binder on the shelf: cloth with a stitched edge, its name on the label holder with
 * when the hearing is, the practice so far, and the hearing day's leaf at its foot.
 */
export function CaseBinder(props: {
  to: string;
  title: string;
  hearingDate?: string;
  today: string;
  rounds: number;
  lastClarity?: number;
  sample?: boolean;
  caseType?: CaseType;
}) {
  const line = props.hearingDate ? hearingLine(props.hearingDate, props.today, true, props.caseType) : null;
  const practice = props.rounds
    ? `${props.rounds} ${props.rounds === 1 ? "round" : "rounds"}${props.lastClarity !== undefined ? `, latest Clarity ${props.lastClarity}` : ""}`
    : "No rounds yet";
  return (
    <li>
      <Link className="sb-binder" to={props.to} viewTransition onClick={() => markMove("forward")}>
        <span className="sb-binder__holder">
          <span className="sb-binder__title">{props.title}</span>
          {line && (
            <span className="sb-binder__when">
              {line.text}
              {line.chip && (
                <>
                  , <span className="sb-nowrap">{line.chip}</span>
                </>
              )}
            </span>
          )}
        </span>
        <span className="sb-binder__practice">{practice}</span>
        <span className="sb-binder__foot">
          {props.hearingDate && <Stub date={props.hearingDate} />}
          {props.sample && <StatusChip>Sample</StatusChip>}
        </span>
      </Link>
    </li>
  );
}

/** Two beams of morning sun across the wall, behind whatever stands in front of it. */
function WallBeams() {
  const beam = useId();
  return (
    <svg className="sb-wall__beams" viewBox="0 0 1200 600" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={beam} x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffd9a0" stopOpacity=".9" />
          <stop offset=".55" stopColor="#ffcf8a" stopOpacity=".35" />
          <stop offset="1" stopColor="#ffcf8a" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points="980,0 1080,0 520,600 330,600" fill={`url(#${beam})`} />
      <polygon points="1120,0 1190,0 760,600 640,600" fill={`url(#${beam})`} opacity=".8" />
    </svg>
  );
}

/**
 * New case: a fresh binder on the lit wall that labels itself as you type. Your short title writes
 * itself onto its label holder (two blank lines until then), and a picked hearing date clips its
 * leaf on, with the same hearing line as the shelf. Decoration only: the fields say it all. On a
 * phone it lies on a plank; `stand`, on a laptop's right page, it stands up like the shelf's.
 */
export function FreshBinder(props: { title: string; hearingDate?: string; today: string; stand?: boolean; caseType?: CaseType }) {
  const title = props.title.trim();
  const line = props.hearingDate ? hearingLine(props.hearingDate, props.today, true, props.caseType) : null;
  return (
    <div className={props.stand ? "sb-fresh sb-fresh--stand" : "sb-fresh"} aria-hidden="true">
      <WallBeams />
      <span className="sb-binder sb-binder--fresh">
        <span className="sb-binder__holder">
          {title ? (
            <span className="sb-binder__title">{title}</span>
          ) : (
            <>
              <span className="sb-binder__blank" />
              <span className="sb-binder__blank sb-binder__blank--short" />
            </>
          )}
          {line && (
            <span className="sb-binder__when">
              {line.text}
              {line.chip && (
                <>
                  , <span className="sb-nowrap">{line.chip}</span>
                </>
              )}
            </span>
          )}
        </span>
        <span className="sb-binder__foot">{props.hearingDate ? <Stub date={props.hearingDate} /> : <span className="sb-leafslot" />}</span>
      </span>
      <span className="sb-fresh__plank" />
    </div>
  );
}

/** The shelf the binders stand on, on the lit wall, ending with an empty slot to start a new case. */
export function CaseShelf(props: { children: ReactNode }) {
  return (
    <div className="sb-wall">
      <ul className="sb-shelf" aria-label="My cases">
        {props.children}
        <li>
          <Link className="sb-binder sb-binder--new" to="/cases/new" viewTransition onClick={() => markMove("forward")}>
            <Plus className="sb-icon" />
            Start a new case
          </Link>
        </li>
      </ul>
      <WallBeams />
    </div>
  );
}

/** No cases yet: the same wall with an empty plank, and what to do above it. */
export function EmptyShelf(props: { title: string; lead: string; children: ReactNode }) {
  return (
    <div className="sb-wall sb-wall--empty">
      <div className="sb-wall__stack">
        <h2 className="sb-wall__title">{props.title}</h2>
        <p className="sb-wall__lead">{props.lead}</p>
        <div className="sb-wall__actions">{props.children}</div>
      </div>
      <span className="sb-wall__plank" aria-hidden="true" />
      <WallBeams />
    </div>
  );
}

type DocKind = "pdf" | "photo" | "screenshot";

/** The line drawing of a kind of file: a page of text, message bubbles, or a photo of hills. */
function DocArt(props: { kind: DocKind }) {
  return (
    <svg className="sb-doc__art" viewBox="0 0 40 52" focusable="false">
      {props.kind === "pdf" && (
        <>
          <path className="sb-doc__ink" d="M7 9h17" />
          <path className="sb-doc__line" d="M7 16h26M7 21h26M7 26h26M7 31h19M7 38h26M7 43h12" />
        </>
      )}
      {props.kind === "screenshot" && (
        <>
          <rect className="sb-doc__bubble" x={6} y={10} width={20} height={8} rx={4} />
          <rect className="sb-doc__bubble sb-doc__bubble--me" x={14} y={22} width={20} height={8} rx={4} />
          <rect className="sb-doc__bubble" x={6} y={34} width={15} height={8} rx={4} />
        </>
      )}
      {props.kind === "photo" && (
        <>
          <circle className="sb-doc__sun" cx={27} cy={17} r={4} />
          <path className="sb-doc__hill" d="M4 42l11-14 8 9 5-5 8 10z" />
        </>
      )}
    </svg>
  );
}

/** A file's address without its link's signature, which is new each time the case is asked for. */
const fileOf = (link: string) => link.split("?")[0];

/**
 * A person's own photo, up to 2 MB of it: it loads once the page is there and its card is in view, and
 * the drawing stays until then, or for good if it can't load. A fresh link to a photo that's on show
 * changes nothing. To one that couldn't load it's another try.
 */
function OwnPhoto(props: { kind: DocKind; src: string; onFail?: () => void }) {
  const ref = useRef<HTMLImageElement>(null);
  const [link, setLink] = useState(props.src);
  const [seen, setSeen] = useState(typeof IntersectionObserver === "undefined");
  const [shown, setShown] = useState(false);
  const [failed, setFailed] = useState<string>();
  if (failed === link && props.src !== link) setLink(props.src);

  useEffect(() => {
    if (seen) return;
    const watch = new IntersectionObserver((cards) => cards.some((card) => card.isIntersecting) && setSeen(true), { rootMargin: "120px" });
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, [seen]);

  return (
    <>
      {!shown && <DocArt kind={props.kind} />}
      <img
        ref={ref}
        className={shown ? undefined : "sb-docsheet__next"}
        src={seen ? link : undefined}
        alt=""
        decoding="async"
        fetchPriority="low"
        onLoad={() => setShown(true)}
        onError={() => {
          setFailed(link);
          props.onFail?.();
        }}
      />
    </>
  );
}

/**
 * The file on its sheet, drawn as the thing it is: a screenshot in a phone's frame, a photo as a
 * print with a white border, a PDF as its first page with a folded corner and a sheet behind.
 * With `src`, the sample's thumbnail, and with `photo`, a person's own; if that doesn't load, the
 * drawing. Decorative either way: the card's title names the file.
 */
function DocSheet(props: { kind: DocKind; src?: string; photo?: string; onPhotoFail?: () => void }) {
  const [broken, setBroken] = useState(false);
  const { kind, src, photo } = props;
  let file = <DocArt kind={kind} />;
  if (src && !broken) file = <img src={src} alt="" decoding="async" loading="lazy" onError={() => setBroken(true)} />;
  else if (photo) file = <OwnPhoto key={fileOf(photo)} kind={kind} src={photo} onFail={props.onPhotoFail} />;
  return (
    <span className={`sb-docsheet sb-docsheet--${kind}`} aria-hidden="true">
      <span className="sb-docsheet__file">{file}</span>
    </span>
  );
}

/** What a file looks like from its name or link: a PDF, a screenshot (PNG), or a photo. */
function docKind(nameOrUrl: string | undefined): DocKind {
  const name = nameOrUrl ?? "";
  if (/\.png(\?|$)/i.test(name)) return "screenshot";
  return /\.(jpe?g|webp|heic|gif)(\?|$)/i.test(name) ? "photo" : "pdf";
}

const KIND_WORDS: Record<DocKind, string> = { pdf: "PDF", photo: "Photo", screenshot: "Screenshot" };

/**
 * The sample case's files ship with a thumbnail each (scripts/sample-thumbs.mjs): the picture for a
 * file at `/sample/...`. A photo that someone added has its own on the Evidence tab (`ownPhoto`).
 */
export function sampleThumb(fileUrl: string | undefined): string | undefined {
  const name = /^\/sample\/(exhibit-\d+)\.(png|jpe?g|pdf)$/i.exec(fileUrl ?? "")?.[1];
  return name ? `/sample/thumbs/${name}.webp` : undefined;
}

/** The exhibits a hearing uses, in number order. A file that couldn't be read stays out until it's replaced. */
export function usableExhibits(exhibits: readonly Exhibit[]): Exhibit[] {
  return exhibits.filter((x) => x.status !== "failed").sort((a, b) => a.number - b.number);
}

/** How an exhibit is drawn: its kind, and its own picture when it has one. */
export function exhibitLook(x: Pick<Exhibit, "fileUrl" | "title" | "contentType">) {
  const kind = x.contentType === "application/pdf" ? "pdf" : x.contentType === "image/png" ? "screenshot"
    : x.contentType ? "photo" : docKind(x.fileUrl ?? x.title);
  return { kind, thumb: sampleThumb(x.fileUrl) };
}

/** The link to a photo someone added, for its card. The sample's files have thumbnails, and a PDF is no picture. */
export function ownPhoto(x: Pick<Exhibit, "fileUrl" | "title" | "contentType">): string | undefined {
  return /^(https?|blob):/.test(x.fileUrl ?? "") && exhibitLook(x).kind !== "pdf" ? x.fileUrl : undefined;
}

/**
 * View: opens an exhibit's file in a new tab. The sample's files never move, so each opens as it is.
 * A person's own file has a signed link that lasts five minutes, so View goes to the app's own
 * address for it (screens/OpenExhibit.tsx), which asks for a fresh link each time: an old one is
 * never opened. That tab keeps its opener, because the sign-in is kept in the tab and only a tab
 * with an opener starts with a copy of it. A file with no link, one still to be read or one that
 * couldn't be, has no View: only `children`, the exhibit's sticker in a row of the timeline, where
 * it's part of the link.
 */
export function ViewExhibit(props: { caseId: string; exhibit: Pick<Exhibit, "number" | "fileUrl"> | undefined; onOpen?: () => void; children?: ReactNode }) {
  const { caseId, exhibit, children } = props;
  if (!exhibit?.fileUrl) return children;
  const signed = /^https?:/.test(exhibit.fileUrl);
  return (
    <a
      className="sb-view"
      href={signed ? `/cases/${caseId}/exhibits/${exhibit.number}` : exhibit.fileUrl}
      target="_blank"
      rel={signed ? "opener" : "noreferrer"}
      aria-label={`View exhibit ${exhibit.number} (opens in a new tab)`}
      onClick={props.onOpen}
    >
      <span className="sb-view__word">View</span>
      {children && <> {children}</>}
    </a>
  );
}

/**
 * One file in the evidence, as a document card: the file on its sheet wearing its exhibit sticker,
 * then its title, its kind and date, its status in words with View beside it, and a fix when it
 * failed. View covers the whole card, so a tap on the file's picture opens it too.
 */
export function ExhibitItem(props: {
  number?: number;
  /** Left out for a file of a kind we don't take: it's drawn as a page, and nothing calls it a PDF. */
  kind?: DocKind;
  /** The sample's thumbnail of the file. */
  thumb?: string;
  /** The person's own photo, and what to do when its link doesn't work. */
  photo?: string;
  onPhotoFail?: () => void;
  title: string;
  /** The document's date, or other details, after its kind. */
  meta?: ReactNode;
  status: { tone: "neutral" | "working" | "done" | "alert"; text: string };
  /** Its View link (ViewExhibit), beside its status. */
  view?: ReactNode;
  /** For a file that needs a hand: why (when there's more to say than its chip), and the button that fixes it. */
  failed?: { text?: string; action: ReactNode };
  /** How the file looks while it's on its way: faded with its bar, under the highlighter, or grey. */
  state?: "uploading" | "reading" | "failed";
  children?: ReactNode;
  fresh?: boolean;
  /** The row can take focus from script, for when its button goes away while the file is worked on. */
  focusable?: boolean;
}) {
  return (
    <li
      className={["sb-file", props.state && `sb-file--${props.state}`, props.fresh && "sb-file--fresh"].filter(Boolean).join(" ")}
      tabIndex={props.focusable ? -1 : undefined}
    >
      <DocSheet kind={props.kind ?? "pdf"} src={props.thumb} photo={props.photo} onPhotoFail={props.onPhotoFail} />
      {props.number !== undefined && <span className="exhibit-tab sb-file__sticker">Exhibit {props.number}</span>}
      <p className="sb-file__title">{props.title}</p>
      {props.kind && (
        <p className="sb-file__meta">
          {KIND_WORDS[props.kind]}
          {/* The date stays in one piece: "Nov 10, 2026" never breaks after "Nov" */}
          {props.meta && (
            <>
              , <span className="sb-file__date">{props.meta}</span>
            </>
          )}
        </p>
      )}
      <div className="sb-file__foot">
        <StatusChip tone={props.status.tone}>{props.status.text}</StatusChip>
        {props.view}
      </div>
      {props.children}
      {props.failed && (
        <div className="sb-file__actions">
          {props.failed.text && <p className="sb-file__meta">{props.failed.text}</p>}
          {props.failed.action}
        </div>
      )}
    </li>
  );
}

/** The ruled card holding a case's files. */
export function ExhibitList(props: { label?: string; children: ReactNode }) {
  return (
    <ul className="sb-files" aria-label={props.label ?? "Your evidence"}>
      {props.children}
    </ul>
  );
}
