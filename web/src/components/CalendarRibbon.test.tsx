import { render } from "@testing-library/react";
import type { TimelineEvent } from "../../../api/contract";
import { CalendarRibbon, placeNumbers, placePins, ribbonDayWidth, ribbonMonths, sharesRow, type PinPlace } from "./CalendarRibbon";

const ev = (date: string, exhibitNumber?: number, approved = true): TimelineEvent => ({ id: date, date, what: "x", exhibitNumber, source: "ai", approved });
const sample = [ev("2026-11-03", 1), ev("2026-11-10", 2), ev("2026-11-12", 3), ev("2026-11-17", 4), ev("2026-11-24", 5), ev("2026-12-02", 6), ev("2026-12-14")];

it("lays out every day from the first event's month to the day after the last, December included", () => {
  const months = ribbonMonths(sample);
  expect(months.map((m) => m.name)).toEqual(["November 2026", "December 2026"]);
  expect(months[0]!.days).toHaveLength(30);
  expect(months[1]!.days.at(-1)!.date).toBe("2026-12-15");
  const pinned = months.flatMap((m) => m.days).filter((d) => d.event?.exhibit !== undefined);
  expect(pinned.map((d) => d.event!.exhibit)).toEqual([1, 2, 3, 4, 5, 6]);
  const dec14 = months[1]!.days.find((d) => d.date === "2026-12-14")!;
  expect(dec14.event).toBeTruthy(); // an event with no exhibit is inked without a pin
  expect(dec14.event!.exhibit).toBeUndefined();
  expect(months[0]!.days.find((d) => d.date === "2026-11-02")!.inSpan).toBe(false);
  expect(months[1]!.days.find((d) => d.date === "2026-12-14")!.inSpan).toBe(true);
  expect(months[1]!.days.find((d) => d.date === "2026-12-15")!.inSpan).toBe(false);
});

it("draws every event, in outline while every event on its day is still to check", () => {
  const months = ribbonMonths([ev("2026-11-03", 1), ev("2026-11-10", 2, false), ev("2026-11-10", 3), ev("2026-12-02", 6, false)]);
  expect(months.map((m) => m.name)).toEqual(["November 2026", "December 2026"]);
  const day = (date: string) => months.flatMap((m) => m.days).find((d) => d.date === date)!;
  expect(day("2026-11-03").event).toEqual({ exhibit: 1, check: false });
  expect(day("2026-12-02").event).toEqual({ exhibit: 6, check: true }); // pencil until checked
  expect(day("2026-11-10").event).toEqual({ exhibit: 2, check: false }); // one of its events is checked
  // Nothing checked yet: the whole ribbon is sketched in pencil
  const sketched = ribbonMonths(sample.map((e) => ({ ...e, approved: false }))).flatMap((m) => m.days.filter((d) => d.event));
  expect(sketched.length).toBeGreaterThan(0);
  expect(sketched.every((d) => d.event!.check)).toBe(true);
});

it("fits the days to the ribbon's own width, and stacks months when narrow", () => {
  const months = ribbonMonths(sample);
  const laptop = ribbonDayWidth(640, months, true);
  expect(laptop).toBeGreaterThanOrEqual(5);
  // 45 days, each with a 1px gap, plus the fixed parts, fit in 640px
  expect(45 * (laptop + 1) + 38 + 2 * 8 + 38 + 66).toBeLessThanOrEqual(640);
  expect(ribbonDayWidth(358, months, true)).toBe(9); // a phone: one month a row, 31 days fit
  expect(ribbonDayWidth(4000, months, true)).toBe(24); // never wider than a day should be
});

it("shares one row only where every month fits it, and stacks a case over several months on a tablet", () => {
  const long = [ev("2026-06-03", 1), ev("2026-12-14", 2)]; // June to December, 198 days
  expect(sharesRow(704, ribbonMonths(sample), true)).toBe(true);
  expect(sharesRow(599, ribbonMonths(sample), true)).toBe(false); // a phone's width never shares
  expect(sharesRow(704, ribbonMonths(long), true)).toBe(false);
  expect(sharesRow(1400, ribbonMonths(long), true)).toBe(true);

  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(704);
  const { container, rerender } = render(<CalendarRibbon events={long} hearingDate="2027-01-20" />);
  expect(container.querySelectorAll(".sb-ribbon--narrow > .sb-ribbon__track")).toHaveLength(8); // a row a month, to the hearing's
  rerender(<CalendarRibbon events={sample} hearingDate="2027-01-20" />);
  expect(container.querySelectorAll(".sb-ribbon:not(.sb-ribbon--narrow) > .sb-ribbon__track")).toHaveLength(1);
  width.mockRestore();
});

it("fits a whole month on a phone zoomed in to 200%", () => {
  const months = ribbonMonths(sample, { stacked: true });
  const day = ribbonDayWidth(181, months, false);
  expect(day).toBe(3);
  for (const m of months) expect(46 + m.days.length * (day + 1)).toBeLessThanOrEqual(181);
});

it("keeps a short last month as wide as its name, so the row still fits", () => {
  const months = ribbonMonths([ev("2026-11-03", 1), ev("2026-12-02", 6)]); // December is 3 days
  expect(months[1]!.days).toHaveLength(3);
  const day = ribbonDayWidth(681, months, true);
  const row = 30 * (day + 1) + Math.max(3 * (day + 1), "December 2026".length * 8);
  expect(38 + 2 * 8 + 38 + 66 + row).toBeLessThanOrEqual(681);
});

const numbered = (m: { days: { day: number; label: boolean }[] }) => m.days.filter((d) => d.label).map((d) => d.day);

it("stacks whole months through the hearing's month, which ends on the hearing day with its leaf", () => {
  const months = ribbonMonths(sample, { stacked: true, hearingDate: "2027-01-20" });
  expect(months.map((m) => [m.name, m.days.length, m.leaf])).toEqual([
    ["November 2026", 30, false],
    ["December 2026", 31, false],
    ["January 2027", 20, true],
  ]);
  const jan20 = months[2]!.days.at(-1)!;
  expect([jan20.date, jan20.hearing, jan20.inSpan]).toEqual(["2027-01-20", true, false]);
  // Every event's day and the hearing's, and a day a week unless one of those is close by
  expect(months.map(numbered)).toEqual([
    [3, 10, 12, 17, 24, 29],
    [2, 8, 14, 22, 29, 31],
    [1, 8, 15, 20],
  ]);
});

it("runs the last month to its end when the hearing is further off, so no row stops short", () => {
  const months = ribbonMonths([ev("2026-11-03", 1), ev("2026-12-02", 6)], { stacked: true, hearingDate: "2027-04-20" });
  expect(months.map((m) => m.name)).toEqual(["November 2026", "December 2026"]);
  expect(months[1]!.days).toHaveLength(31);
  expect(months.some((m) => m.leaf)).toBe(false); // the leaf sits after the break instead
  expect(months[1]!.days.find((d) => d.date === "2026-12-03")!.inSpan).toBe(false);
  // A weekly number gives way to an event close by, and a month's last day to the 29th beside it
  const spaced = ribbonMonths([ev("2026-11-03", 1), ev("2026-12-20", 2)], { stacked: true });
  expect(spaced.map(numbered)).toEqual([
    [3, 8, 15, 22, 29],
    [1, 8, 15, 20, 29, 31],
  ]);
  // An event on a month's last day doesn't start a row with only the 1st in it
  expect(ribbonMonths([ev("2026-11-03", 1), ev("2026-11-30", 2)], { stacked: true }).map((m) => m.name)).toEqual(["November 2026"]);
  // In one row, only events and each month's 1st carry a number
  expect(numbered(ribbonMonths(sample)[0]!)).toEqual([1, 3, 10, 12, 17, 24]);
});

it("gives event days in a row one number, within their month, and leaves the hearing its own", () => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(358);
  const row = ["2026-11-12", "2026-11-13", "2026-11-14", "2026-11-16", "2026-11-30", "2026-12-01", "2026-12-02"];
  const { container } = render(<CalendarRibbon events={row.map((d) => ev(d, 1))} hearingDate="2026-12-03" />);
  const months = [...container.querySelectorAll(".sb-ribbon__track")];
  expect(months.map((m) => [...m.querySelectorAll(".sb-ribbon__num")].map((n) => n.textContent))).toEqual([
    ["1", "8", "12–14", "16", "22", "30"],
    ["1–2", "3"],
  ]);
  width.mockRestore();
});

it("pins an exhibit once in a run of days, on its first, in outline until one of its days is checked", () => {
  const run = [ev("2026-11-10", 1, false), ev("2026-11-11", 2, false), ev("2026-11-12", 1), ev("2026-11-13", 2, false), ev("2026-11-15", 1, false)];
  const days = ribbonMonths(run, { stacked: true })[0]!.days;
  expect(days.filter((d) => d.pin).map((d) => [d.day, d.pin])).toEqual([
    [10, { exhibit: 1, check: false }], // checked on the 12th
    [11, { exhibit: 2, check: true }],
    [15, { exhibit: 1, check: true }], // a new run
  ]);
  expect(days.filter((d) => d.event?.check).map((d) => d.day)).toEqual([10, 11, 13, 15]); // each day still says its own
});

it("fits the longest stacked row, with the leaf on the hearing's row", () => {
  const months = ribbonMonths(sample, { stacked: true, hearingDate: "2027-01-20" });
  const day = ribbonDayWidth(358, months, true);
  expect(day).toBe(9);
  for (const m of months) expect(46 + m.days.length * (day + 1) + (m.leaf ? 62 : 0)).toBeLessThanOrEqual(358);
  // A hearing late in the month leaves less room for its row's days
  const late = ribbonMonths([ev("2026-11-03", 1), ev("2026-12-02", 6)], { stacked: true, hearingDate: "2026-12-30" });
  expect(late.at(-1)!.leaf).toBe(true);
  expect(ribbonDayWidth(358, late, true)).toBe(7);
});

/** Checks the rule's promises for a placement: each sticker covers its own day with its stem at least
 * 8px inside (less where days sit closer than 11px), stays within the track, keeps 4px from its row's
 * neighbours, and no stem rises within 3px of a lower sticker. */
function keepsTheRule(pins: { x: number; w: number }[], placed: PinPlace[], maxR: number, inside = 8) {
  const left = pins.map((p, i) => p.x - p.w / 2 + placed[i]!.dx);
  pins.forEach((p, i) => {
    expect(left[i]! + inside - 1e-6).toBeLessThanOrEqual(p.x);
    expect(left[i]! + p.w - inside + 1e-6).toBeGreaterThanOrEqual(p.x);
    expect(left[i]!).toBeGreaterThanOrEqual(-1e-6);
    expect(left[i]! + p.w).toBeLessThanOrEqual(maxR + 1e-6);
    pins.forEach((_, j) => {
      if (j <= i) return;
      if (placed[j]!.row === placed[i]!.row) expect(left[j]! - (left[i]! + p.w)).toBeGreaterThanOrEqual(4 - 1e-6);
    });
    pins.forEach((q, j) => {
      if (placed[j]!.row <= placed[i]!.row) return; // a stem rising past this sticker
      expect(q.x < left[i]! - 3 + 1e-6 || q.x > left[i]! + p.w + 3 - 1e-6).toBe(true);
    });
  });
}

it("places a phone's November stickers by room: only Exhibit 3 rises, one row, and its stem passes clear", () => {
  // Days 10px apart from 12px in, stickers about 58px wide: Nov 3, 10, 12, 17 and 24
  const pins = [3, 10, 12, 17, 24].map((d) => ({ x: 12 + (d - 1) * 10 + 4.5, w: 58 }));
  const placed = placePins(pins, 0, 358);
  expect(placed.map((p) => p.row)).toEqual([0, 0, 1, 0, 0]);
  keepsTheRule(pins, placed, 358);
});

it("keeps days in a row clear of each other's stems on a phone, and none cut off at the edge", () => {
  // Days 10px apart, closer than the 11px that 8px inside and 3px clear would need
  const day = (d: number) => ({ x: 16 + (d - 1) * 10 + 4.5, w: 61 });
  const three = [12, 13, 14].map(day);
  const placed = placePins(three, 0, 346);
  expect(placed.map((p) => p.row)).toEqual([0, 1, 0]); // only the middle one rises
  keepsTheRule(three, placed, 346, 6.5);
  const first = [1, 2].map(day);
  const atEdge = placePins(first, 0, 346);
  expect(atEdge.map((p) => p.row)).toEqual([1, 0]);
  keepsTheRule(first, atEdge, 346, 6.5);
});

it("keeps stickers centred on their days when there's room, all on the lowest row", () => {
  const pins = [40, 140, 240].map((x) => ({ x, w: 58 }));
  expect(placePins(pins, 0, 400)).toEqual(pins.map(() => ({ row: 0, dx: 0 })));
});

it("slides a sticker in from the track's edge instead of cutting it off", () => {
  const pins = [{ x: 16.5, w: 58 }]; // a pin on the 1st of a month, 12px in
  const [place] = placePins(pins, 0, 358);
  expect(place!.row).toBe(0);
  expect(place!.dx).toBeCloseTo(12.5); // its left edge lands on the track's, its stem still inside it
  keepsTheRule(pins, [place!], 358);
});

it("adds rows for six days in a row and more, every stem still in the clear", () => {
  const day = (d: number) => ({ x: 16 + (d - 1) * 10 + 4.5, w: 61 }); // a phone's days
  const six = [10, 11, 12, 13, 14, 15].map(day);
  const placed = placePins(six, 0, 346);
  expect(placed.map((p) => p.row)).toEqual([0, 1, 2, 3, 1, 0]);
  keepsTheRule(six, placed, 346, 6.5);
  // No room before a month's first days: the stickers step down to the right
  const first = [1, 2, 3, 4, 5, 6].map(day);
  const atEdge = placePins(first, 0, 346);
  expect(atEdge.map((p) => p.row)).toEqual([5, 4, 3, 2, 1, 0]);
  keepsTheRule(first, atEdge, 346, 6.5);
});

it("never lays one sticker over another, or takes one off its day, however many there are", () => {
  const rows = (dates: number[], day: number) => {
    const maxR = 16 + 31 * day + 12;
    const pins = dates.map((d) => ({ x: 16 + (d - 1) * day + (day - 1) / 2, w: 61 }));
    const placed = placePins(pins, 0, maxR);
    const left = pins.map((p, i) => p.x - p.w / 2 + placed[i]!.dx);
    pins.forEach((p, i) => {
      expect(left[i]!).toBeGreaterThanOrEqual(-1e-6);
      expect(left[i]! + p.w).toBeLessThanOrEqual(maxR + 1e-6);
      expect(left[i]!).toBeLessThan(p.x);
      expect(left[i]! + p.w).toBeGreaterThan(p.x);
      const next = pins.findIndex((_, j) => j > i && placed[j]!.row === placed[i]!.row);
      if (next > 0) expect(left[next]! - (left[i]! + p.w)).toBeGreaterThanOrEqual(4 - 1e-6);
    });
    return Math.max(...placed.map((p) => p.row)) + 1;
  };
  const run = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
  for (const day of [6, 10, 22]) for (const count of [6, 10]) for (let from = 1; from + count <= 32; from++) rows(run(from, count), day);
  // Every second or third day: stems pass behind lower stickers rather than build a tower of 10 rows
  for (const step of [2, 3]) for (const day of [10, 22]) expect(rows(run(0, 10).map((i) => 1 + step * i), day)).toBeLessThanOrEqual(4);
});

it("slides day numbers 4px apart, each as near its own day as it can, none past the ends", () => {
  // The 10th and the 12th on the smallest phone, days 7px apart: they share the move. The 24th stays.
  const near = placeNumbers([{ x: 82, w: 14.4 }, { x: 96, w: 14.4 }, { x: 180, w: 14.4 }], 0, 288);
  expect(near[0]).toBeCloseTo(-2.2);
  expect(near[1]).toBeCloseTo(2.2);
  expect(near[2]).toBeCloseTo(0);
  // Every other day of a month, on a track with no room to spare at its end
  const nums = Array.from({ length: 15 }, (_, i) => ({ x: 20 + i * 15, w: i < 5 ? 7.2 : 14.4 }));
  const left = placeNumbers(nums, 0, 240).map((dx, i) => nums[i]!.x - nums[i]!.w / 2 + dx);
  left.forEach((l, i) => i > 0 && expect(l - (left[i - 1]! + nums[i - 1]!.w)).toBeGreaterThanOrEqual(4 - 1e-6));
  expect(left[0]).toBeGreaterThanOrEqual(0);
  expect(left.at(-1)! + 14.4).toBeLessThanOrEqual(240 + 1e-6);
});
