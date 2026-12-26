/**
 * The Evidence tab: the case's files as numbered exhibits, each drawn as the document it
 * is, and Add a file. Photos are shrunk and stripped in the browser, files go up two at a
 * time, and each is read into the timeline. Files added together are numbered in the order they
 * were picked. A file that fails says why and how to fix it.
 */
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Camera, EyeOff, FileText, Image, Info, Lock, Plus, RotateCcw, Upload } from "lucide-react";
import type { CaseRes, Exhibit, ExhibitFailReason, ReadRes, TimelineEvent, UploadUrlReq } from "../../../api/contract";
import { LIMITS, UPLOAD_TYPES } from "../../../api/contract";
import { ApiRequestError, MESSAGES, api, uploadFile } from "../api/client";
import { mediumDay } from "../lib/dates";
import { FileProblem, fileKind, fileSha256, prepareFile } from "../lib/photos";
import { Button, ButtonLink } from "./Button";
import { ExhibitItem, ExhibitList, ViewExhibit, exhibitLook, ownPhoto } from "./casebits";
import { EmptyState, Notice } from "./notices";
import { ActionList, Sheet } from "./overlays";

/** Files go through these steps two at a time. */
const AT_ONCE = 2;

type Item = {
  key: string;
  /** Its row in the list. A replacement takes over the row of the file it replaces, so the row keeps its place and focus. */
  row: string;
  file: File;
  name: string;
  /** The photo itself, straight from the device, on its card from the moment it's picked. */
  photo?: string;
  step: "waiting" | "preparing" | "uploading" | "reading" | "done" | "failed";
  progress: number;
  message?: string;
  failReason?: ExhibitFailReason;
  /** The exhibit stays allocated even if upload or reading fails. */
  exhibitId?: string;
  uploaded?: boolean;
  prepared?: Awaited<ReturnType<typeof prepareFile>> & { sha256: string };
  exhibitNumber?: number;
  title?: string;
  /** The file's own link, once it's read, so View is there before the other files are done. */
  fileUrl?: string;
  /** It gave as many dates as we list, so its card says so. */
  most?: boolean;
  replace?: UploadUrlReq["replace"];
  /** Why the exhibit this file replaces failed, shown again if the server refuses the replacement. */
  replacing?: ExhibitFailReason;
  /** The file itself is the problem, so trying it again can't help. */
  chooseAnotherFile?: boolean;
};

/** The row another file takes over, and its exhibit, if the file that failed there got as far as a number. */
type ReplacementTarget = { row: string; exhibit?: { id: string; number: number; reason?: ExhibitFailReason } };

const messageOf = (e: unknown) => (e instanceof FileProblem || e instanceof ApiRequestError ? e.message : MESSAGES.server);

type SavedReadAttempt = "reading" | { message: string; reason?: ExhibitFailReason };

function readFailure(reason?: ExhibitFailReason): string {
  switch (reason) {
    case "too_many_pages": return "This PDF has more than 10 pages. Upload only the pages you need.";
    case "unreadable": return "We couldn't read this file. Try a clearer copy, or add the events yourself.";
    default: return "We couldn't read this file just now. Try again.";
  }
}

function needsAnotherFile(reason?: ExhibitFailReason): boolean {
  return reason === "too_many_pages" || reason === "unreadable";
}

const wantsAnotherFile = (it: Item) => Boolean(it.chooseAnotherFile) || needsAnotherFile(it.failReason);

const FULL = "This case already has 10 files, the most it can hold.";

/** The reader lists the first 20 dates of a file, in the file's own order (ai/src/reader.ts). */
const MOST_DATES = 20;
const ADD_OTHERS = `We list up to ${MOST_DATES} dates from each file. Add any others you need yourself.`;

/**
 * Did this file give as many dates as we list? Only events still as the reader wrote them count: one the
 * person adds or changes becomes theirs (Timeline.tsx). So the line never shows for a file that gave fewer.
 */
const gaveMost = (events: readonly TimelineEvent[], number: number) =>
  events.filter((e) => e.source === "ai" && e.exhibitNumber === number).length >= MOST_DATES;

const addOthers = <p className="sb-file__meta">{ADD_OTHERS}</p>;

/** What a screen reader hears once a file is read: its number, and that there may be more dates in it. */
const added = (name: string, { exhibit, events }: ReadRes) =>
  `${name} added as Exhibit ${exhibit.number}.${gaveMost(events, exhibit.number) ? ` ${ADD_OTHERS}` : ""}`;

const ITEM_STATUS: Record<Item["step"], { tone: "neutral" | "working" | "done" | "alert"; text: string }> = {
  waiting: { tone: "neutral", text: "Waiting" },
  preparing: { tone: "working", text: "Getting it ready…" },
  uploading: { tone: "working", text: "Uploading…" },
  reading: { tone: "working", text: "Reading…" },
  done: { tone: "done", text: "Read" },
  failed: { tone: "alert", text: "Didn't upload" },
};

/** The first look of a file that was just picked. Its photo needs `URL.revokeObjectURL` in the end. */
const pickedItem = (file: File) => ({ file, name: file.name, step: "waiting" as const, progress: 0,
  ...(fileKind(file) === "photo" ? { photo: URL.createObjectURL(file) } : {}) });
const letGo = (items: Item[]) => items.forEach((it) => it.photo && URL.revokeObjectURL(it.photo));

export function EvidencePanel(props: {
  data: CaseRes;
  reload: () => void;
  /** Asks for new links to the files, for when one doesn't work. */
  relink: () => void;
  isSample: boolean;
  /** How many of the case's 10 slots are in use, files on their way included, so the tab says the same. */
  onCount?: (used: number | null) => void;
}) {
  const { data, reload, relink, isSample } = props;
  const caseId = data.id;
  const [items, setItems] = useState<Item[]>([]);
  const [limitError, setLimitError] = useState<string | null>(null);
  const [savedReads, setSavedReads] = useState<Record<string, SavedReadAttempt | undefined>>({});
  const [announcement, setAnnouncement] = useState("");
  const [adding, setAdding] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const replacementRef = useRef<HTMLInputElement>(null);
  const replacementTarget = useRef<{ target: ReplacementTarget; row: HTMLElement | null } | null>(null);
  const running = useRef(0);
  const queue = useRef<string[]>([]);
  /** Settles once every file started so far has its exhibit number, or has failed to get one. */
  const numbered = useRef<Promise<void>>(Promise.resolve());
  const itemsRef = useRef<Item[]>([]);
  useEffect(() => () => letGo(itemsRef.current), []);

  function patch(key: string, change: Partial<Item>) {
    itemsRef.current = itemsRef.current.map((it) => (it.key === key ? { ...it, ...change } : it));
    setItems(itemsRef.current);
  }

  /** The next place in line for an exhibit number: wait for `turn`, then `pass` it on. */
  function joinLine() {
    const turn = numbered.current;
    let pass = () => {};
    const passed = new Promise<void>((resolve) => (pass = resolve));
    numbered.current = turn.then(() => passed);
    return { turn, pass };
  }

  async function process(key: string) {
    const item = itemsRef.current.find((it) => it.key === key);
    if (!item) return;
    let { exhibitId, uploaded } = item;
    // The server numbers new files as their requests come in, so a small file waits for the big photo picked before it
    const line = exhibitId ? null : joinLine();
    try {
      if (!exhibitId || !uploaded) {
        patch(key, { step: "preparing", message: undefined, progress: 0 });
        let prepared = item.prepared;
        if (!prepared) {
          const file = await prepareFile(item.file);
          prepared = { ...file, sha256: await fileSha256(file.blob) };
          patch(key, { prepared });
        }
        await line?.turn;
        const link = await api("POST /evidence/upload-url", {
          body: { caseId, fileName: prepared.name, contentType: prepared.type, sizeBytes: prepared.blob.size, sha256: prepared.sha256,
            ...(item.replace ? { replace: item.replace } : {}) },
        });
        line?.pass();
        exhibitId = link.exhibitId;
        patch(key, { step: "uploading", exhibitId, exhibitNumber: link.exhibitNumber });
        await uploadFile(link.upload, prepared.blob, prepared.name, (progress) => patch(key, { progress }));
        uploaded = true;
        patch(key, { uploaded });
      }
      patch(key, { step: "reading", message: undefined, failReason: undefined });
      const read = await api("POST /evidence/:exhibitId/read", { params: { exhibitId },
        ...(item.replace ? { body: { replacementRequestId: item.replace.requestId } } : {}) });
      if (read.exhibit.status === "failed") {
        const reason = read.exhibit.failReason;
        patch(key, { step: "failed", failReason: reason, message: readFailure(reason) });
        setAnnouncement(`${item.name} couldn't be read.`);
        return;
      }
      const { number, title, fileUrl } = read.exhibit;
      patch(key, { step: "done", prepared: undefined, exhibitNumber: number, title, fileUrl, most: gaveMost(read.events, number) });
      setAnnouncement(added(item.name, read));
    } catch (e) {
      const chooseAnotherFile = e instanceof FileProblem || Boolean(item.replace && !uploaded &&
        e instanceof ApiRequestError && (e.status === 400 || e.status === 409 || e.status === 413));
      // A refused replacement, most often the same file picked again, shows the exhibit's own reason again.
      const refused = chooseAnotherFile && e instanceof ApiRequestError && e.status === 409;
      patch(key, refused
        ? { step: "failed", message: readFailure(item.replacing), failReason: item.replacing, chooseAnotherFile }
        : { step: "failed", message: messageOf(e), chooseAnotherFile });
      setAnnouncement(uploaded ? `${item.name} couldn't be read.` : `${item.name} didn't upload.`);
    } finally {
      line?.pass(); // a file that failed before it had a number doesn't hold up the rest
    }
  }

  function pump() {
    while (running.current < AT_ONCE && queue.current.length > 0) {
      const key = queue.current.shift()!;
      running.current++;
      void process(key).finally(() => {
        running.current--;
        pump();
        if (running.current === 0 && queue.current.length === 0) reload();
      });
    }
  }

  function enqueue(keys: string[]) {
    queue.current.push(...keys);
    pump();
  }

  // Slots in use: the case's exhibits, plus files in this visit the case doesn't show yet.
  // A file that failed before the server made its exhibit takes no slot.
  const exhibits = [...data.exhibits].sort((a, b) => a.number - b.number);
  const existingIds = new Set(exhibits.map((x) => x.id));
  const pending = items.filter((it) => !(it.step === "failed" && !it.exhibitId) && !(it.exhibitId && existingIds.has(it.exhibitId)));
  const used = existingIds.size + pending.length;
  const room = LIMITS.filesPerCase - used;
  const { onCount } = props;
  useEffect(() => {
    onCount?.(used);
  }, [onCount, used]);
  useEffect(() => () => onCount?.(null), [onCount]);

  function addFiles(list: FileList | File[]) {
    const files = Array.from(list);
    if (files.length === 0) return;
    if (files.length > room) {
      setLimitError(room <= 0 ? FULL : `A case holds up to 10 files. You can add ${room} more.`);
      return;
    }
    setLimitError(null);
    const added: Item[] = files.map((file) => {
      const key = crypto.randomUUID();
      return { key, row: key, ...pickedItem(file) };
    });
    itemsRef.current = [...itemsRef.current, ...added];
    setItems(itemsRef.current);
    enqueue(added.map((it) => it.key));
  }

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    if (e.target.files) addFiles(e.target.files);
    e.target.value = ""; // the same file can be picked again after a failure
  }

  function pick(input: HTMLInputElement | null) {
    setAdding(false);
    input?.click();
  }

  function replaceFile(e: ChangeEvent<HTMLInputElement>) {
    const picked = replacementTarget.current;
    const file = e.target.files?.[0];
    replacementTarget.current = null;
    e.target.value = "";
    if (!picked || !file) return;
    const { target: { row: rowKey, exhibit }, row } = picked;
    if (!exhibit && room <= 0) return setLimitError(FULL); // a file that never got a number holds no slot
    const item: Item = { key: crypto.randomUUID(), row: rowKey, ...pickedItem(file),
      ...(exhibit ? { exhibitId: exhibit.id, exhibitNumber: exhibit.number, replacing: exhibit.reason,
        replace: { exhibitId: exhibit.id, requestId: crypto.randomUUID() } } : {}) };
    // The new file takes the old one's place in the list, even while other files are still on their way
    const old = (it: Item) => (exhibit ? it.exhibitId === exhibit.id : it.row === rowKey);
    const at = itemsRef.current.findIndex(old);
    letGo(itemsRef.current.filter(old));
    const others = itemsRef.current.filter((it) => !old(it));
    itemsRef.current = at < 0 ? [...others, item] : [...others.slice(0, at), item, ...others.slice(at)];
    setItems(itemsRef.current);
    setLimitError(null);
    row?.focus();
    enqueue([item.key]);
  }

  async function retryStuck(exhibit: Exhibit) {
    const unread = `Exhibit ${exhibit.number} couldn't be read.`;
    setSavedReads((reads) => ({ ...reads, [exhibit.id]: "reading" }));
    try {
      const read = await api("POST /evidence/:exhibitId/read", { params: { exhibitId: exhibit.id } });
      const { status, title, failReason: reason } = read.exhibit;
      setSavedReads((reads) => ({
        ...reads, [exhibit.id]: status === "failed" ? { message: readFailure(reason), reason } : undefined,
      }));
      setAnnouncement(status === "failed" ? unread : added(title, read));
      reload();
    } catch (e) {
      setSavedReads((reads) => ({ ...reads, [exhibit.id]: { message: messageOf(e) } }));
      setAnnouncement(unread);
    }
  }

  const live = new Map(items.filter((it) => it.exhibitId).map((it) => [it.exhibitId!, it]));
  const unlisted = items.filter((it) => !it.exhibitId || !existingIds.has(it.exhibitId));
  const readyForTimeline = items.some((it) => it.step === "done") &&
    items.every((it) => it.step === "done" || (it.step === "failed" && wantsAnotherFile(it)));

  function failureAction(file: string, retry: () => void, choose: boolean, target: ReplacementTarget, reading = false) {
    const label = choose ? "Choose another file" : "Try again";
    const Icon = choose ? FileText : RotateCcw;
    return (
      <Button
        variant="secondary"
        icon={<Icon className="sb-icon" />}
        onClick={(e) => {
          // The button goes away while the file is worked on, so its row takes focus and keeps the person's place
          const row = e.currentTarget.closest<HTMLElement>(".sb-file");
          if (!choose) {
            row?.focus();
            retry();
          } else {
            replacementTarget.current = { target, row };
            replacementRef.current?.click();
          }
        }}
        aria-label={`${label} for ${file}`}
        disabled={reading}
      >
        {label}
      </Button>
    );
  }

  function exhibitRow(x: Exhibit) {
    const it = live.get(x.id);
    const row = it?.row ?? x.id;
    const meta = x.date ? mediumDay(x.date) : undefined;
    if (it && it.step !== "done") return itemRow(it, x.number);
    const attempt = savedReads[x.id];
    const reading = attempt === "reading";
    const failed = x.status === "failed" || (attempt !== undefined && !reading);
    const reason = reading ? x.failReason : attempt?.reason ?? x.failReason;
    if (x.status === "read")
      return (
        <ExhibitItem key={row} focusable number={x.number} {...exhibitLook(x)} photo={it?.photo ?? ownPhoto(x)} onPhotoFail={relink}
          title={x.title} meta={meta} status={{ tone: "done", text: "Read" }} view={<ViewExhibit caseId={caseId} exhibit={x} />}>
          {gaveMost(data.timeline, x.number) && addOthers}
        </ExhibitItem>
      );
    return (
      <ExhibitItem
        key={row}
        focusable
        number={x.number}
        {...exhibitLook(x)}
        title={x.title}
        meta={meta}
        status={reading ? { tone: "working", text: "Reading…" } : failed ? { tone: "alert", text: "Couldn't read" } : { tone: "neutral", text: "Uploaded" }}
        state={reading ? "reading" : failed ? "failed" : undefined}
        failed={
          isSample
            ? undefined
            : {
                text: reading ? undefined : attempt?.message ?? (reason ? readFailure(reason) : failed ? undefined : "Not read yet"),
                action: failureAction(`exhibit ${x.number}`, () => void retryStuck(x), needsAnotherFile(reason),
                  { row, exhibit: { id: x.id, number: x.number, reason } }, reading),
              }
        }
      />
    );
  }

  function itemRow(it: Item, number = it.exhibitNumber) {
    return (
      <ExhibitItem
        key={it.row}
        focusable
        number={number}
        kind={fileKind(it.file)}
        photo={it.photo}
        title={it.title ?? it.name}
        status={it.step === "failed" && it.uploaded ? { tone: "alert", text: "Couldn't read" } : ITEM_STATUS[it.step]}
        view={number !== undefined && <ViewExhibit caseId={caseId} exhibit={{ number, fileUrl: it.fileUrl }} />}
        state={it.step === "failed" ? "failed" : it.step === "reading" ? "reading" : it.step === "done" ? undefined : "uploading"}
        fresh
        failed={it.step === "failed" ? {
          text: it.message ?? MESSAGES.server,
          action: failureAction(it.name, () => enqueue([it.key]), wantsAnotherFile(it),
            { row: it.row, exhibit: it.exhibitId && number ? { id: it.exhibitId, number, reason: it.failReason ?? it.replacing } : undefined }),
        } : undefined}
      >
        {it.step === "uploading" && <progress className="sb-file__bar" max={1} value={it.progress} aria-label={`Uploading ${it.name}`} />}
        {it.most && addOthers}
      </ExhibitItem>
    );
  }

  const empty = exhibits.length === 0 && unlisted.length === 0;
  const addButton = (
    <Button variant="secondary" icon={<Upload className="sb-icon" />} onClick={() => setAdding(true)} aria-haspopup="dialog">
      Add a file
    </Button>
  );

  return (
    <div className="evidence">
      {!empty && (
        <div className="evidence__bar">
          <p className="evidence__count">
            {used} of {LIMITS.filesPerCase} files
          </p>
        </div>
      )}
      {!isSample && room <= 0 && <p className="evidence__full">You've added 10 files, the most a case can hold.</p>}

      {limitError && (
        <Notice kind="error">
          <p>{limitError}</p>
        </Notice>
      )}

      {empty ? (
        <EmptyState art="/art/empty/files.svg" title="No files yet" action={isSample ? undefined : addButton}>
          <p>Photos, screenshots of texts, emails and PDFs. Up to 10 files for each case.</p>
        </EmptyState>
      ) : (
        <ExhibitList>
          {/* Keep the same row and focus when an upload appears in the saved exhibits. */}
          {[...exhibits.map(exhibitRow), ...unlisted.map((it) => itemRow(it))]}
          {/* An empty sleeve waits for the next file */}
          {!isSample && room > 0 && (
            <li className="sb-file sb-file--add">
              <button type="button" className="sb-file__sleeve" onClick={() => setAdding(true)} aria-haspopup="dialog">
                <Plus className="sb-icon" />
                Add a file
              </button>
            </li>
          )}
        </ExhibitList>
      )}

      <p className="page-note">
        <Lock className="sb-icon" />
        <span>Text that looks like an account or card number is hidden in what we save.</span>
      </p>

      <p className="sb-visually-hidden" role="status">
        {announcement}
      </p>

      {readyForTimeline && (
        <p>
          <ButtonLink to={`/cases/${caseId}/timeline`}>Check your timeline</ButtonLink>
        </p>
      )}

      {!isSample && (
        <>
          <Sheet title="Add a file" open={adding} onClose={() => setAdding(false)}>
            <ActionList
              items={[
                { icon: <Camera className="sb-icon" />, label: "Take a photo", description: "Use your camera", onClick: () => pick(cameraRef.current) },
                { icon: <Image className="sb-icon" />, label: "Choose a photo", description: "From your photo library", onClick: () => pick(photoRef.current) },
                {
                  icon: <FileText className="sb-icon" />,
                  label: "Choose a file",
                  description: "A PDF of up to 10 pages, or an image",
                  onClick: () => pick(fileRef.current),
                },
              ]}
            />
            <p className="page-note">
              <EyeOff className="sb-icon" />
              <span>Photos are made smaller before upload, which also removes location data.</span>
            </p>
            <p className="page-note">
              <Info className="sb-icon" />
              <span>Have many screenshots from one text thread? Put them in one PDF.</span>
            </p>
          </Sheet>
          <input ref={cameraRef} className="sb-visually-hidden" type="file" accept="image/*" capture="environment" onChange={onPick} tabIndex={-1} aria-hidden="true" />
          <input ref={photoRef} className="sb-visually-hidden" type="file" accept="image/*" multiple onChange={onPick} tabIndex={-1} aria-hidden="true" />
          <input ref={replacementRef} id="evidence-replacement-file" className="sb-visually-hidden" type="file"
            accept={UPLOAD_TYPES.join(",")} onChange={replaceFile} tabIndex={-1} aria-hidden="true" />
          <input
            ref={fileRef}
            id="evidence-files"
            className="sb-visually-hidden"
            type="file"
            multiple
            accept={UPLOAD_TYPES.join(",")}
            onChange={onPick}
            tabIndex={-1}
            aria-hidden="true"
          />
        </>
      )}
    </div>
  );
}
