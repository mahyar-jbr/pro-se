// The year of a date that a file shows without one, like "Mon, Sep 14" above a text message (SB-147).
// The model used to make the year up. Now it reports a date in pieces, as the file shows it, and a
// missing year is worked out here.

/** A date as the evidence reader reports it. `year` is null when the file doesn't show one beside that date. */
export type ShownDate = {
  /** "09-14". */
  date?: string | null;
  year?: string | number | null;
  /** "Mon", when the file shows it beside the date. */
  weekday?: string | null;
};

const DAY = 86_400_000;
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/** With a weekday, a date can be this far ahead of today: a message can name a hearing that's still to come. */
const DAYS_AHEAD = 365;
/** Without one, it can be this far after the file's own date: "January 20" in a letter from December. */
const DAYS_AFTER_FILE = 120;

type Parts = { month: number; day: number; year?: number; weekday?: number };

/** Midnight UTC of a real day. There is no February 30, and no February 29 in most years. */
function dayOf(year: number, { month, day }: Parts): number | undefined {
  const at = Date.UTC(year, month - 1, day);
  const real = new Date(at);
  return real.getUTCFullYear() === year && real.getUTCMonth() === month - 1 && real.getUTCDate() === day ? at : undefined;
}

function partsOf(shown: ShownDate | null | undefined): Parts | undefined {
  const m = /^(?:(\d{4})-)?(\d{1,2})-(\d{1,2})$/.exec(shown?.date?.trim() ?? "");
  if (!m) return undefined;
  const year = Number(/\d{4}|\d{2}/.exec(String((shown!.year === undefined ? m[1] : shown!.year) ?? ""))?.[0] ?? 0);
  const weekday = WEEKDAYS.indexOf(shown!.weekday?.trim().slice(0, 3).toLowerCase() ?? "");
  return {
    month: Number(m[2]),
    day: Number(m[3]),
    ...(year ? { year: year < 100 ? 2000 + year : year } : {}),
    ...(weekday >= 0 ? { weekday } : {}),
  };
}

/** The latest such day that isn't after `limit`. Every weekday comes round within 40 years, on February 29 too. */
function latest(parts: Parts, limit: number): number | undefined {
  const last = new Date(limit).getUTCFullYear();
  for (let year = last; year > last - 40; year--) {
    const at = dayOf(year, parts);
    if (at !== undefined && at <= limit && (parts.weekday === undefined || new Date(at).getUTCDay() === parts.weekday)) return at;
  }
  return undefined;
}

/** Today in Toronto, as YYYY-MM-DD. */
export function todayInToronto(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/**
 * The file's own date and the dates in it, as YYYY-MM-DD, in the order given; undefined for one that isn't
 * a real day. A year the file shows is kept. Without one:
 *
 * - "Mon, Sep 14": the latest year in which September 14 is a Monday, up to a year ahead of today.
 * - "Sep 14": the latest year that isn't long after the file's own date or, when that isn't known, after
 *   the latest date in the file that is.
 * - "Sep 14" with nothing else to go by: the latest year that isn't in the future.
 */
export function withYears(own: ShownDate | null | undefined, others: ShownDate[], today: string): { own?: string; others: (string | undefined)[] } {
  const now = Date.parse(today);
  const known = (parts: Parts | undefined) =>
    !parts ? undefined : parts.year !== undefined ? dayOf(parts.year, parts) : parts.weekday !== undefined ? latest(parts, now + DAYS_AHEAD * DAY) : undefined;

  const all = [own, ...others].map(partsOf);
  const [ownDay, ...days] = all.map(known);
  const inFile = days.filter((d) => d !== undefined);
  const near = ownDay ?? (inFile.length ? Math.max(...inFile) : undefined);
  const limit = near === undefined ? now : near + DAYS_AFTER_FILE * DAY;

  const [ownDate, ...dates] = all.map((parts, i) => {
    const at = [ownDay, ...days][i] ?? (parts && parts.year === undefined && parts.weekday === undefined ? latest(parts, limit) : undefined);
    return at === undefined ? undefined : new Date(at).toISOString().slice(0, 10);
  });
  return { ...(ownDate ? { own: ownDate } : {}), others: dates };
}
