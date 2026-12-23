/**
 * The timeline as a calendar ribbon: a strip of tear-off days from the first event's month to the
 * last event. Pencil until you check it: a day whose events are still to check is drawn in outline,
 * and inks with its row once checked. Days with an event carry their exhibit's sticker on a pin, as
 * low as it can sit: stickers never touch, and each stem passes beside the lower ones, or behind
 * them where days in a row leave no room (placePins, measured after each layout). Event days in a
 * row share one number, "12–14", and one sticker for each exhibit; no two numbers touch
 * (placeNumbers). A highlighter edge runs along the span from the first event to the last, as yellow
 * always marks dates. Then a dotted break and the hearing day's leaf. From 600px the months share one
 * row, as long as they fit it. Where they don't, and under 600px, they stack, one whole month a row,
 * so nothing scrolls sideways and no row stops short; a hearing in the last event's month or the next
 * one ends its row, outlined, with the leaf beside it, and a later one sits after the break. It works
 * nothing out from the dates ("42 days without heat" and the like): only the events' own days.
 * Decorative: the list of events beside it says the same in words, To check included.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { TimelineEvent } from "../../../api/contract";
import { Stub } from "./casebits";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_MS = 86_400_000;
/** Under this width the months stack instead of sharing one row. */
const NARROW = 600;
/** The smallest a day gets, in px. */
const SMALLEST = 5;
/** And in a month's own row, on a phone zoomed in to half its width. */
const SMALLEST_STACKED = 3;
/** A stacked row's sides: 16px before it, 12px after, and room for the last day's number. */
const STACKED_SIDES = 46;
/** The hearing leaf at the end of its month's row, with the space before it. */
const INLINE_LEAF = 62;
/** A track's top padding, by its highest row of pins (from 0, or -1 with none), a --sb-rise each. */
const rise = (top: number) => (top < 0 ? "14px" : `calc(16px + ${top + 1} * var(--sb-rise))`);
/** Days numbered in a stacked row, a week apart, besides each event's, the hearing's and the row's last. */
const WEEKLY = [1, 8, 15, 22, 29];

type RibbonDay = {
  date: string;
  day: number;
  weekend: boolean;
  inSpan: boolean;
  /** Its number shows under it. */
  label: boolean;
  /** The last of the event days in a row that starts here: they share one number, "12–14". */
  to?: number;
  hearing: boolean;
  /** An event's day, with the first event's exhibit; `check` while every event that day is still to check. */
  event?: { exhibit?: number; check: boolean };
  /** That exhibit's sticker, unless an earlier day in the same run carries it; `check` while all its days are. */
  pin?: { exhibit: number; check: boolean };
};
export type RibbonMonth = {
  name: string;
  days: RibbonDay[];
  /** The hearing day ends this row, with its leaf. */
  leaf: boolean;
};

const utc = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y!, m! - 1, d!);
};
const monthOf = (t: number) => {
  const d = new Date(t);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
};

/**
 * The ribbon's days, a month at a time. In one row they run from the first event's month to the
 * day after the last. Stacked, every month runs to its end; a hearing in the last event's month or
 * the next one ends the rows instead, as their last day. Event days in a row share one number.
 * Pencil until you check it: a day whose events are all still to check is drawn in outline, and
 * inks once one of them is checked.
 */
export function ribbonMonths(events: TimelineEvent[], opts: { stacked?: boolean; hearingDate?: string } = {}): RibbonMonth[] {
  const sorted = [...events].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) return [];
  const first = utc(sorted[0]!.date);
  const last = utc(sorted.at(-1)!.date);
  const firstDay = new Date(first);
  const start = Date.UTC(firstDay.getUTCFullYear(), firstDay.getUTCMonth(), 1);
  let end = last + DAY_MS;
  let hearing: number | undefined;
  if (opts.stacked) {
    const lastDay = new Date(last);
    end = Date.UTC(lastDay.getUTCFullYear(), lastDay.getUTCMonth() + 1, 0);
    const h = opts.hearingDate ? utc(opts.hearingDate) : undefined;
    if (h !== undefined && h > last && monthOf(h) - monthOf(last) <= 1) end = hearing = h;
  }
  const byDay = new Map<string, RibbonDay["event"]>();
  // One pin a day, the first event's exhibit, in outline while every event that day is still to check
  for (const e of sorted) {
    const day = byDay.get(e.date);
    if (!day) byDay.set(e.date, { exhibit: e.exhibitNumber, check: !e.approved });
    else if (e.approved) day.check = false;
  }
  // Each event's day and the hearing's always show their number; a weekly one gives way near them
  const anchors = [...byDay.keys()].map(utc).concat(hearing ?? []);
  const nearAnchor = (t: number) => anchors.some((a) => a !== t && Math.abs(a - t) <= 2 * DAY_MS);
  const months: RibbonMonth[] = [];
  let lastLabel = 0;
  for (let t = start; t <= end; t += DAY_MS) {
    const d = new Date(t);
    const name = `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    if (months.at(-1)?.name !== name) {
      months.push({ name, days: [], leaf: false });
      lastLabel = -Infinity;
    }
    const month = months.at(-1)!;
    const date = d.toISOString().slice(0, 10);
    const day = d.getUTCDate();
    const event = byDay.get(date);
    const isHearing = t === hearing;
    const rowEnd = t === end || new Date(t + DAY_MS).getUTCDate() === 1;
    const label =
      Boolean(event) ||
      isHearing ||
      (opts.stacked ? (WEEKLY.includes(day) || rowEnd) && !nearAnchor(t) && t - lastLabel >= 2 * DAY_MS : day === 1);
    if (label) lastLabel = t;
    if (isHearing) month.leaf = true;
    const wd = d.getUTCDay();
    month.days.push({ date, day, weekend: wd === 0 || wd === 6, inSpan: t >= first && t <= last, label, hearing: isHearing, event });
  }
  // Event days in a row are one run: its first day says the run's number, and each exhibit's sticker
  // stands once, on the first of its days
  for (const { days } of months) {
    let run: RibbonDay | null = null;
    let pins: NonNullable<RibbonDay["pin"]>[] = [];
    for (const d of days) {
      if (!d.event) {
        run = null;
        continue;
      }
      if (run) {
        run.to = d.day;
        d.label = false;
      } else {
        run = d;
        pins = [];
      }
      const { exhibit, check } = d.event;
      if (exhibit === undefined) continue;
      const pinned = pins.find((pin) => pin.exhibit === exhibit);
      if (!pinned) pins.push((d.pin = { exhibit, check }));
      else if (!check) pinned.check = false;
    }
  }
  return months;
}

/** About how wide a month's name is under its days ("December 2026" at 14px). */
const nameWidth = (m: RibbonMonth) => m.name.length * 8;

/**
 * Whether the months share one row in this width, with days this wide: every day (a short month is as
 * wide as its name), a little space after each month, the break and the leaf.
 */
export function sharesRow(width: number, months: RibbonMonth[], withLeaf: boolean, day = SMALLEST): boolean {
  const row = months.reduce((n, m) => n + Math.max(m.days.length * (day + 1), nameWidth(m)) + 8, 0);
  return width >= NARROW && 38 + row + (withLeaf ? 38 + 66 : 0) <= width;
}

/**
 * How wide each day is, in px, for the ribbon's own width: the widest that fits. In one row, up to 24.
 * Stacked, up to 22, each month's row fits on its own, with the leaf on the row that ends at the hearing.
 */
export function ribbonDayWidth(width: number, months: RibbonMonth[], withLeaf: boolean): number {
  const oneRow = sharesRow(width, months, withLeaf);
  const smallest = oneRow ? SMALLEST : SMALLEST_STACKED;
  for (let day = oneRow ? 24 : 22; day > smallest; day--) {
    if (oneRow ? sharesRow(width, months, withLeaf, day) : months.every((m) => STACKED_SIDES + m.days.length * (day + 1) + (m.leaf ? INLINE_LEAF : 0) <= width)) return day;
  }
  return smallest;
}

/** Where a pin's sticker sits: its row (0 is lowest) and how far it slides from centred on its day, in px. */
export type PinPlace = { row: number; dx: number };

/**
 * Places exhibit stickers on a track (the studio's rule). Each sits as low as it can. A sticker may
 * slide sideways while it still covers its own day, its stem at least 8px inside it; stickers in a
 * row stay 4px apart, and no stem rises within 3px of a lower sticker. Every choice of 3 rows is
 * tried (up to 10 pins on a track), keeping the fewest raised, then the lowest top row, then the
 * least sliding. Where 3 rows can't hold them, `stack` adds more. `x` is each pin's day centre and
 * `w` its sticker's width, in the track's px, in day order; `minL` and `maxR` bound the stickers.
 * Days in a row sit closer than 11px on a phone: there a sticker covers less of its own day, so the
 * next day's stem still passes beside it.
 */
export function placePins(pins: readonly { x: number; w: number }[], minL: number, maxR: number): PinPlace[] {
  const GAP = 4;
  const CLEAR = 3;
  const closest = Math.min(...pins.slice(1).map((p, i) => p.x - pins[i]!.x));
  const EDGE = Math.min(8, closest - CLEAR - 0.5);
  const ROWS = 3;
  const n = pins.length;

  /** The stickers in these rows, each as near the middle of its day as it can be; null when they don't fit. */
  function seat(rows: number[], behind = false) {
    const lo: number[] = [];
    const hi: number[] = [];
    for (let i = 0; i < n; i++) {
      const { x, w } = pins[i]!;
      lo[i] = Math.max(x - w + EDGE, minL);
      hi[i] = Math.min(x - EDGE, maxR - w);
      for (let j = 0; j < i; j++) if (rows[j] === rows[i]) lo[i] = Math.max(lo[i]!, lo[j]! + pins[j]!.w + GAP);
      for (let j = 0; j < n && !behind; j++) {
        if (rows[j]! <= rows[i]!) continue; // only stems that rise past this sticker
        if (pins[j]!.x < x) lo[i] = Math.max(lo[i]!, pins[j]!.x + CLEAR);
        else hi[i] = Math.min(hi[i]!, pins[j]!.x - CLEAR - w);
      }
      if (lo[i]! > hi[i]!) return null;
    }
    // Pull each sticker back toward the middle of its day, right to left, clear of its neighbour
    const left: number[] = [];
    const next: Record<number, number> = {};
    let shift = 0;
    for (let i = n - 1; i >= 0; i--) {
      const r = rows[i]!;
      const centred = pins[i]!.x - pins[i]!.w / 2;
      const neighbour = next[r];
      const cap = neighbour === undefined ? hi[i]! : Math.min(hi[i]!, neighbour - GAP - pins[i]!.w);
      const l = Math.min(cap, Math.max(lo[i]!, centred));
      left[i] = l;
      next[r] = l;
      shift += Math.abs(l - centred);
    }
    return { shift, out: rows.map((row, i) => ({ row, dx: left[i]! - (pins[i]!.x - pins[i]!.w / 2) })) };
  }

  /**
   * As many rows as it takes, from the lowest up, each holding as many of the stickers left as it can;
   * null when the stems leave one no room. With `behind`, stems pass behind the lower stickers instead.
   */
  function stack(behind: boolean) {
    type Way = { held: number[]; end: number; from: number };
    const rows: number[] = [];
    let left = pins.map((_, i) => i);
    for (let row = 0; left.length > 0; row++) {
      // Day by day: for each number of stickers in this row, the way that leaves the most room after them
      let ways: Way[] = [{ held: [], end: -Infinity, from: minL }];
      for (const i of left) {
        const { x, w } = pins[i]!;
        const kept: Record<number, Way> = {};
        const keep = (way: Way) => {
          const other = kept[way.held.length];
          if (!other || way.from < other.from) kept[way.held.length] = way;
        };
        for (const way of ways) {
          if (behind) keep(way);
          else if (way.end + CLEAR <= x) keep({ ...way, from: Math.max(way.from, x + CLEAR) }); // its stem rises past this row
          const l = Math.max(way.from, x - w + EDGE);
          if (l <= Math.min(x - EDGE, maxR - w)) keep({ held: [...way.held, i], end: l + w, from: l + w + GAP });
        }
        ways = Object.values(kept);
      }
      const { held } = ways.at(-1)!;
      if (held.length === 0) return null;
      for (const i of held) rows[i] = row;
      left = left.filter((i) => !held.includes(i));
    }
    return rows;
  }

  let best: { lift: number; top: number; shift: number; out: PinPlace[] } | null = null;
  for (let code = 0; n <= 10 && code < ROWS ** n; code++) {
    const rows: number[] = [];
    for (let i = 0, c = code; i < n; i++, c = Math.floor(c / ROWS)) rows.push(c % ROWS);
    const lift = rows.reduce((a, b) => a + b, 0);
    const top = Math.max(0, ...rows);
    if (best && lift > best.lift) continue;
    const seated = seat(rows);
    if (!seated) continue;
    const { shift, out } = seated;
    if (!best || lift < best.lift || (lift === best.lift && (top < best.top || (top === best.top && shift < best.shift))))
      best = { lift, top, shift, out };
  }
  if (best) return best.out;
  // More rows, every stem in the clear, unless that stands more than two rows taller than it has to
  const clear = stack(false);
  const low = stack(true) ?? pins.map((_, i) => i);
  const seated = clear && Math.max(...clear) <= Math.max(...low) + 2 ? seat(clear) : seat(low, true);
  return seated?.out ?? low.map((row) => ({ row, dx: 0 }));
}

/**
 * Slides day numbers just far enough to stay 4px apart, none past the ends: how far each moves, in
 * px. Numbers that would touch share the move, so each stays as near its own day as it can. `x` is
 * each number's own middle and `w` its width, in the track's px, in day order.
 */
export function placeNumbers(nums: readonly { x: number; w: number }[], minL: number, maxR: number): number[] {
  const GAP = 4;
  // Numbers that would touch join a group, which stands where their own places average out
  const groups: { nums: { x: number; w: number }[]; own: number; left: number; w: number }[] = [];
  for (const num of nums) {
    let g = { nums: [num], own: num.x - num.w / 2, left: 0, w: num.w };
    for (;;) {
      g.left = Math.max(minL, Math.min(g.own, maxR - g.w));
      const before = groups.at(-1);
      if (!before || before.left + before.w + GAP <= g.left) break;
      groups.pop();
      const all = [...before.nums, ...g.nums];
      const shift = before.w + GAP;
      g = { nums: all, own: (before.own * before.nums.length + (g.own - shift) * g.nums.length) / all.length, left: 0, w: shift + g.w };
    }
    groups.push(g);
  }
  const moves: number[] = [];
  for (const { nums: inside, left } of groups) {
    let at = left;
    for (const { x, w } of inside) {
      moves.push(at + w / 2 - x);
      at += w + GAP;
    }
  }
  return moves;
}

/** Where each day's sticker and number sit, by date. */
type Places = { pins: Record<string, PinPlace>; nums: Record<string, number> };

/** An exhibit's sticker on its pin, in its row (--sb-row), slid by --sb-dx while the stem stays on its day. */
function Pin(props: { date: string; exhibit: number; check: boolean; place?: PinPlace }) {
  const { row, dx } = props.place ?? { row: 0, dx: 0 };
  return (
    <span className={`sb-ribbon__pin${props.check ? " sb-ribbon__pin--check" : ""}`} data-date={props.date} style={{ "--sb-row": row, "--sb-dx": `${dx.toFixed(1)}px` } as CSSProperties}>
      <span className="sb-ribbon__sticker">Exhibit {props.exhibit}</span>
    </span>
  );
}

/** A day's number, or a run's ("12–14") under the middle of its days, slid by --sb-dx to stay clear of the next one. */
function DayNumber(props: { d: RibbonDay; dx?: number }) {
  const { d } = props;
  return (
    <span className="sb-ribbon__num" data-date={d.date} style={{ "--sb-run": (d.to ?? d.day) - d.day, "--sb-dx": `${(props.dx ?? 0).toFixed(1)}px` } as CSSProperties}>
      {d.to ? `${d.day}–${d.to}` : d.day}
    </span>
  );
}

function Month(props: { month: RibbonMonth; leaf?: ReactNode; places: Places | null }) {
  return (
    <div className="sb-ribbon__month">
      <div className="sb-ribbon__days">
        {props.month.days.map((d) => (
          <span
            key={d.date}
            className={[
              "sb-ribbon__day",
              d.weekend && "sb-ribbon__day--weekend",
              d.event && "sb-ribbon__day--event",
              d.event?.check && "sb-ribbon__day--check",
              d.inSpan && "sb-ribbon__day--span",
              d.hearing && "sb-ribbon__day--hearing",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {d.pin && <Pin date={d.date} {...d.pin} place={props.places?.pins[d.date]} />}
            {d.label && <DayNumber d={d} dx={props.places?.nums[d.date]} />}
          </span>
        ))}
        {props.leaf}
      </div>
      <span className="sb-ribbon__name">{props.month.name}</span>
    </div>
  );
}

export function CalendarRibbon(props: { events: TimelineEvent[]; hearingDate?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // Fits itself to its own width, and again whenever that changes.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Stickers are measured, so a web font arriving late means measuring again
  const [fontsReady, setFontsReady] = useState(false);
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => live && setFontsReady(true));
    return () => {
      live = false;
    };
  }, []);

  const row = ribbonMonths(props.events);
  const stacked = !sharesRow(width, row, Boolean(props.hearingDate));
  const months = stacked ? ribbonMonths(props.events, { stacked: true, hearingDate: props.hearingDate }) : row;
  const layoutKey = [width, fontsReady, props.hearingDate, ...props.events.map((e) => `${e.date}:${e.exhibitNumber ?? ""}`)].join("|");
  const [placed, setPlaced] = useState<(Places & { key: string; rises: string[] }) | null>(null);
  // After each layout, measure each track's stickers, days and numbers, and place them before the paint.
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || width === 0) return;
    const pins: Places["pins"] = {};
    const nums: Places["nums"] = {};
    const rises: string[] = [];
    root.querySelectorAll<HTMLElement>(".sb-ribbon__track").forEach((track, t) => {
      const els = [...track.querySelectorAll<HTMLElement>(".sb-ribbon__pin")];
      const box = track.getBoundingClientRect();
      const measured = els.map((el) => {
        const day = el.parentElement!.getBoundingClientRect();
        return { x: day.left + day.width / 2 - box.left, w: el.offsetWidth };
      });
      let top = -1;
      placePins(measured, 0, track.offsetWidth).forEach((place, i) => {
        pins[els[i]!.dataset.date!] = place;
        top = Math.max(top, place.row);
      });
      rises[t] = rise(top);
      const labels = [...track.querySelectorAll<HTMLElement>(".sb-ribbon__num")];
      const spots = labels.map((el) => {
        const own = el.getBoundingClientRect(); // on its own days: nothing has slid yet
        return { x: own.left + own.width / 2 - box.left, w: own.width };
      });
      placeNumbers(spots, 0, track.offsetWidth).forEach((dx, i) => (nums[labels[i]!.dataset.date!] = dx));
    });
    setPlaced({ key: layoutKey, pins, nums, rises });
  }, [layoutKey, width]);
  const current = placed?.key === layoutKey ? placed : null;
  const leaf = props.hearingDate ? <Stub date={props.hearingDate} small /> : null;
  const dayWidth = { "--sb-day": `${ribbonDayWidth(width, months, Boolean(leaf))}px` } as CSSProperties;
  return (
    <div className={stacked ? "sb-ribbon sb-ribbon--narrow" : "sb-ribbon"} ref={ref} aria-hidden="true">
      {width > 0 &&
        (stacked ? (
          <>
            {months.map((m, i) => (
              <div key={m.name} className="sb-ribbon__track" style={{ ...dayWidth, paddingTop: current?.rises[i] }}>
                <Month month={m} leaf={m.leaf ? leaf : null} places={current} />
              </div>
            ))}
            {leaf && !months.some((m) => m.leaf) && (
              <div className="sb-ribbon__end">
                <span className="sb-ribbon__gap" />
                {leaf}
              </div>
            )}
          </>
        ) : (
          <div className="sb-ribbon__track" style={{ ...dayWidth, paddingTop: current?.rises[0] }}>
            {months.map((m) => (
              <Month key={m.name} month={m} places={current} />
            ))}
            {leaf && (
              <>
                <span className="sb-ribbon__gap" />
                {leaf}
              </>
            )}
          </div>
        ))}
    </div>
  );
}
