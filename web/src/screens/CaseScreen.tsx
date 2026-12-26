/** A case: its cover with the hearing day, the binder tabs (Evidence, Timeline, Rehearse), and Case settings. */
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useNavigationType, useParams } from "react-router";
import { Lock, Settings } from "lucide-react";
import type { CaseRes } from "../../../api/contract";
import { loadGuest } from "../api/client";
import { useCase } from "../api/useCase";
import { Button, ButtonLink, IconButton } from "../components/Button";
import { CalendarRibbon } from "../components/CalendarRibbon";
import { CaseData } from "../components/CaseData";
import { CaseHeader } from "../components/casebits";
import { EvidencePanel } from "../components/EvidencePanel";
import { ActionBar, AppBar, Masthead, TabPanel, Tabs } from "../components/frame";
import { Loading, Notice, StatusChip } from "../components/notices";
import { Sheet } from "../components/overlays";
import { Timeline } from "../components/Timeline";
import { useShort, useWide } from "../components/useWide";
import { byDay, mediumDay, todayInToronto } from "../lib/dates";
import { usePageTitle, useReturnPlace } from "../components/newPage";

export type CaseTab = "evidence" | "timeline" | "practice";

const TAB_ORDER: CaseTab[] = ["evidence", "timeline", "practice"];
/** Each tab's label, which also names the page in the browser's tab */
const TAB_LABELS: Record<CaseTab, string> = { evidence: "Evidence", timeline: "Timeline", practice: "Rehearse" };

/** Which way the reader moved between the case's tabs, so the new page slides in from that side. */
function useTabSlide(tab: CaseTab | undefined): "left" | "right" | undefined {
  const [seen, setSeen] = useState<{ tab: CaseTab | undefined; from?: "left" | "right" }>({ tab });
  if (seen.tab !== tab) {
    const from = tab && seen.tab ? (TAB_ORDER.indexOf(tab) > TAB_ORDER.indexOf(seen.tab) ? "right" : "left") : undefined;
    setSeen({ tab, from });
  }
  return seen.tab === tab ? seen.from : undefined;
}

/** Opened without a tab, a case shows the part that needs attention. */
function attentionTab(c: CaseRes, isSample: boolean): CaseTab {
  if (!isSample && c.exhibits.length === 0) return "evidence";
  if (c.timeline.length === 0 || c.timeline.some((e) => !e.approved)) return "timeline";
  return "practice";
}

export function CaseScreen(props: { tab?: CaseTab }) {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { state, reload, replace, relink } = useCase(id);
  const [settings, setSettings] = useState(false);
  // The Evidence tab counts what its panel counts, files on their way included
  const [evidenceCount, setEvidenceCount] = useState<number | null>(null);
  const wide = useWide();
  const isSample = loadGuest()?.sampleCaseId === id;
  // Opened without a tab, a case shows the part that needed attention when it opened, and stays
  // there until you choose another: a save (Looks right, a file read) never swaps the page out from
  // under you. Looks right moves on to Rehearse itself, once its ink has gone in.
  const [opened, setOpened] = useState<{ id: string; tab: CaseTab } | null>(null);
  if (!props.tab && state.status === "ready" && opened?.id !== id) setOpened({ id, tab: attentionTab(state.data, isSample) });
  const openedTab = opened?.id === id ? opened.tab : undefined;
  // The tab on show, for the slide
  const shown = props.tab ?? openedTab ?? (state.status === "ready" ? attentionTab(state.data, isSample) : undefined);
  const slideFrom = useTabSlide(shown);
  // The tab names the page, never the case's own title: tab titles show in history and screen shares
  usePageTitle(shown ? TAB_LABELS[shown] : "Your case");
  useReturnPlace(state.status !== "loading");
  const back = isSample ? { label: "Back to the start", to: "/" } : { label: "Back to my cases", to: "/cases" };

  if (state.status !== "ready") {
    return (
      <div className="case">
        <AppBar back={back} />
        <div className="page">
          {state.status === "loading" ? (
            <>
              <Loading>Loading your case</Loading>
              {/* The shape of what's coming, so the page doesn't jump when it arrives */}
              <div className="case-skeleton" aria-hidden="true">
                <span className="sb-skel" style={{ width: "60%" }} />
                <span className="sb-skel" />
                <span className="sb-skel" style={{ width: "85%" }} />
                <div className="case-skeleton__docs">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="case-skeleton__doc">
                      <span className="case-skeleton__sheet" />
                      <span className="sb-skel" style={{ width: "80%" }} />
                      <span className="sb-skel" style={{ width: "50%" }} />
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : (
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
          )}
        </div>
      </div>
    );
  }

  const c = state.data;
  const tab = props.tab ?? openedTab ?? attentionTab(c, isSample);
  const exhibits = [...c.exhibits].sort((a, b) => a.number - b.number);
  const open = (next: CaseTab, state?: unknown) => navigate(`/cases/${c.id}/${next}`, { replace: true, state });

  return (
    <div className="case">
      <Masthead
        bar={
          <AppBar
            back={back}
            actions={
              !isSample && (
                <IconButton label="Case settings" icon={<Settings className="sb-icon" />} aria-haspopup="dialog" onClick={() => setSettings(true)} />
              )
            }
          />
        }
        tabs={
          <Tabs
            label="Case sections"
            tabs={[
              { id: "evidence", label: TAB_LABELS.evidence, count: evidenceCount ?? exhibits.length },
              { id: "timeline", label: TAB_LABELS.timeline },
              { id: "practice", label: TAB_LABELS.practice },
            ]}
            current={tab}
            onChange={(next) => open(next)}
          />
        }
      >
        <CaseHeader
          kind={
            isSample
              ? "Sample case. The people and places are made up."
              : c.type === "SMALL_CLAIMS"
                ? "Small Claims Court, as the plaintiff"
                : "LTB Form T6, repairs"
          }
          title={c.title}
          hearingDate={c.hearingDate}
          today={todayInToronto()}
          caseType={c.type}
        />
      </Masthead>

      <TabPanel id={tab} from={slideFrom}>
        {tab === "evidence" &&
          (wide ? (
            // On a laptop the binder lies open: your exhibits on the left page, your timeline on the right.
            <div className="case-spread evidence-spread">
              <section className="case-spread__page" aria-labelledby="evidence-exhibits-title">
                <h2 id="evidence-exhibits-title">Your exhibits</h2>
                <EvidencePanel data={c} reload={reload} relink={relink} isSample={isSample} onCount={setEvidenceCount} />
              </section>
              <TimelinePage c={c} />
              <span className="sb-rings case-spread__rings" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </div>
          ) : (
            <EvidencePanel data={c} reload={reload} relink={relink} isSample={isSample} onCount={setEvidenceCount} />
          ))}
        {tab === "timeline" && (
          <Timeline
            caseId={c.id}
            hearingDate={c.hearingDate}
            events={c.timeline}
            exhibits={exhibits}
            onSaved={(timeline) => replace((data) => ({ ...data, timeline }))}
            onApproved={() => open("practice", { checked: true })}
          />
        )}
        {tab === "practice" && <PracticePanel c={c} isSample={isSample} />}
      </TabPanel>

      {!isSample && (
        <Sheet title="Case settings" open={settings} onClose={() => setSettings(false)}>
          <CaseData data={c} onChange={(update) => replace((data) => ({ ...data, ...update }))} />
        </Sheet>
      )}
    </div>
  );
}

/**
 * A laptop's right page on the evidence tab: the calendar ribbon over the events, each with its
 * exhibit's sticker. Events still to check say so; the ribbon shows only the checked ones.
 */
function TimelinePage(props: { c: CaseRes }) {
  const events = byDay(props.c.timeline);
  const reading = props.c.exhibits.some((x) => x.status === "uploaded");
  return (
    <section className="case-spread__page" aria-labelledby="evidence-timeline-title">
      <h2 id="evidence-timeline-title">Your timeline</h2>
      {events.length > 0 && (
        <>
          {events.some((e) => e.approved) && <CalendarRibbon events={events} hearingDate={props.c.hearingDate} />}
          <ol className="sb-events">
            {events.map((e) => (
              <li key={e.id}>
                <time dateTime={e.date}>{mediumDay(e.date)}</time>
                <div>
                  <p>{e.what}</p>
                  {!e.approved && <StatusChip tone="check">To check</StatusChip>}
                </div>
                {e.exhibitNumber !== undefined && <span className="exhibit-tab">Exhibit {e.exhibitNumber}</span>}
              </li>
            ))}
          </ol>
        </>
      )}
      {/* While files are still being read, or before any are, the drawing says what's coming */}
      {(events.length === 0 || reading) && (
        <div className="evidence-spread__fills">
          <img src="/art/empty/timeline.svg" alt="" width={320} height={200} decoding="async" />
          <p className="evidence-spread__empty">Your timeline fills in as your files are read.</p>
        </div>
      )}
    </section>
  );
}

/**
 * The Rehearse tab. Once the timeline is checked: the hearing room and Start a new round, which
 * opens Before you start, then the rounds so far and the hearing pack card. A phone keeps the start in
 * the bar at the window's edge; on its side it's too short for that, so the start follows the room. On a
 * laptop the binder lies open, the room and the start on the left page. Before that, one page: the
 * empty room and the way to the timeline.
 */
function PracticePanel(props: { c: CaseRes; isSample: boolean }) {
  const { c, isSample } = props;
  const wide = useWide();
  const short = useShort();
  const pinned = !wide && !short;
  const checked = (useLocation().state as { checked?: boolean } | null)?.checked === true;
  const byHistory = useNavigationType() === "POP";
  const statusRef = useRef<HTMLElement>(null);
  const canPractice = c.timeline.some((e) => e.approved);
  const rounds = [...c.rounds].sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  // Arriving from Looks right: say so, where focus lands. Coming back later, that's old news.
  useEffect(() => {
    if (checked && !byHistory) statusRef.current?.focus();
  }, [checked, byHistory]);

  const roundList = rounds.length > 0 && (
    <section className="practice__rounds" aria-labelledby="rounds-title">
      <h2 id="rounds-title">Your practice rounds</h2>
      <ol className="round-list" aria-labelledby="rounds-title">
        {rounds.map((r, i) => (
          <li key={r.id} className="round-list__item">
            <span className="round-list__n">Round {i + 1}:</span>
            {r.clarity != null ? (
              <>
                <span className="round-list__score">
                  Clarity <b>{r.clarity}</b>.
                </span>
                <Link to={`/cases/${c.id}/rounds/${r.id}`} aria-label={`Round ${i + 1}: Clarity ${r.clarity}. See the score`}>
                  See the score
                </Link>
              </>
            ) : (
              <span className="round-list__none">Not scored</span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
  const note = isSample && <p className="practice__note">The sample case and your practice answers are deleted after 24 hours.</p>;

  if (!canPractice) {
    return (
      <div className="practice practice--locked">
        <img className="practice__room practice__room--empty" src="/art/room/room-empty.svg" alt="" width={1200} height={600} decoding="async" />
        <div className="practice__locked">
          <Lock className="sb-icon" aria-hidden="true" />
          <p>Check your timeline first, then you can practise.</p>
          <ButtonLink to={`/cases/${c.id}/timeline`}>Go to your timeline</ButtonLink>
        </div>
        {roundList}
        {note}
      </div>
    );
  }

  const start = (
    <ButtonLink size="lg" full to={`/cases/${c.id}/before`} state={{ caseType: c.type }} viewTransition>
      Start a new round
    </ButtonLink>
  );

  return (
    <>
      <div className="practice case-spread case-spread--5-7">
        <div className="case-spread__page practice__page">
          {checked && (
            <Notice kind="done" className="practice__status" focusable ref={statusRef}>
              <p>Timeline saved. You can start practising.</p>
            </Notice>
          )}
          <img className="practice__room" src="/art/room/hearing-room.svg" alt="" width={1200} height={600} decoding="async" />
          {!pinned && start}
        </div>
        <div className="case-spread__page practice__page">
          {roundList}
          <section className="pack-card" aria-labelledby="pack-title">
            <img src="/art/scenes/pack.svg" alt="" width={256} height={170} loading="lazy" decoding="async" />
            <div className="pack-card__body">
              <h2 id="pack-title">Hearing pack</h2>
              <p>Your timeline, exhibit list and notes on one page, to print or keep on your phone.</p>
              <Link to={`/cases/${c.id}/pack`}>See your hearing pack</Link>
            </div>
          </section>
          {note}
        </div>
        <span className="sb-rings case-spread__rings" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      </div>
      {pinned && <ActionBar>{start}</ActionBar>}
    </>
  );
}
