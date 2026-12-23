/**
 * Calendar days ("2026-11-03") are days, not moments. `new Date("2026-11-03")`
 * means midnight UTC, which is still November 2 in Toronto. These helpers never
 * let a time zone near a calendar day.
 */
import type { CaseType } from "../../../api/contract";

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar day in YYYY-MM-DD form. */
export function isDay(value: string): boolean {
  const match = DAY.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function utcDate(day: string): Date {
  if (!isDay(day)) throw new Error(`Not a calendar day: ${day}`);
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

const longFormat = new Intl.DateTimeFormat("en-CA", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** "2026-11-03" becomes "November 3, 2026", whatever the device's time zone. */
export function formatDay(day: string): string {
  return longFormat.format(utcDate(day));
}

/** Oldest first. YYYY-MM-DD sorts correctly as text; ties keep their order. */
export function byDay<T extends { date: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Today's calendar day in Toronto, for hearing dates and delete dates. */
export function todayInToronto(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

const shortFormat = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
const mediumFormat = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("en-CA", { month: "short", timeZone: "UTC" });
const weekdayFormat = new Intl.DateTimeFormat("en-CA", { weekday: "short", timeZone: "UTC" });

/** "2026-11-03" becomes "Nov 3", for lists where the year sits apart. */
export function shortDay(day: string): string {
  return shortFormat.format(utcDate(day)).replace(".", "");
}

/** "2027-01-20" becomes "Jan 20, 2027", for lists. */
export function mediumDay(day: string): string {
  return mediumFormat.format(utcDate(day)).replace(".", "");
}

/** Words with each month kept beside its day ("Nov 3"), wherever the line they're on ends. */
export function keepDates(words: string): string {
  return words.replace(/\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?) (?=\d{1,2}\b)/g, "$1\u00a0");
}

/** The parts of a calendar leaf: "Jan", 20, "Wed". */
export function leafParts(day: string): { month: string; date: number; weekday: string } {
  const d = utcDate(day);
  return { month: monthFormat.format(d).replace(".", ""), date: d.getUTCDate(), weekday: weekdayFormat.format(d).replace(".", "") };
}

/** Whole days from one calendar day to another: 1 when `to` is tomorrow, negative when it's past. */
function daysBetween(from: string, to: string): number {
  return Math.round((utcDate(to).getTime() - utcDate(from).getTime()) / 86_400_000);
}

/**
 * The hearing line on a case's cover and in its row: "Hearing on January 20, 2027" with
 * "in 44 days" or "tomorrow", "Hearing today, ..." on the day, "Hearing was on ..." after.
 * A Small Claims case has a trial instead: "Trial on ...". A fact, never an alarm.
 */
export function hearingLine(
  hearingDate: string,
  today: string,
  short = false,
  caseType?: CaseType,
): { text: string; lead: string; when: string; chip: string | null } {
  const when = short ? mediumDay(hearingDate) : formatDay(hearingDate);
  const n = daysBetween(today, hearingDate);
  const day = caseType === "SMALL_CLAIMS" ? "Trial" : "Hearing";
  const lead = n > 0 ? `${day} on ` : n === 0 ? `${day} today, ` : `${day} was on `;
  const chip = n > 1 ? `in ${n} days` : n === 1 ? "tomorrow" : null;
  return { text: lead + when, lead, when, chip };
}
