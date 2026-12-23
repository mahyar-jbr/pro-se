/** Tests that calendar days never shift with the device's time zone. */
import { byDay, formatDay, hearingLine, isDay, keepDates, leafParts, shortDay, todayInToronto } from "./dates";

const originalTz = process.env.TZ;
afterEach(() => {
  process.env.TZ = originalTz;
});

describe("formatDay", () => {
  it.each(["America/Toronto", "America/Vancouver", "Pacific/Auckland", "UTC"])("shows the same day in %s", (tz) => {
    process.env.TZ = tz;
    expect(formatDay("2026-11-03")).toBe("November 3, 2026");
    expect(formatDay("2027-01-01")).toBe("January 1, 2027");
  });

  it("refuses anything that isn't a real day", () => {
    expect(() => formatDay("2026-02-30")).toThrow();
    expect(() => formatDay("Nov 3")).toThrow();
  });
});

describe("isDay", () => {
  it("accepts real days and leap days only", () => {
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2026-02-29")).toBe(false);
    expect(isDay("2026-13-01")).toBe(false);
    expect(isDay("2026-1-3")).toBe(false);
  });
});

describe("byDay", () => {
  it("puts the oldest first and keeps ties in order", () => {
    const sorted = byDay([
      { date: "2026-12-02", what: "c" },
      { date: "2026-11-03", what: "a" },
      { date: "2026-11-03", what: "b" },
    ]);
    expect(sorted.map((e) => e.what)).toEqual(["a", "b", "c"]);
  });
});

describe("todayInToronto", () => {
  it("is still yesterday in Toronto just after midnight UTC", () => {
    expect(todayInToronto(new Date("2026-11-04T03:30:00Z"))).toBe("2026-11-03");
    expect(todayInToronto(new Date("2026-11-04T05:30:00Z"))).toBe("2026-11-04");
  });
});

describe("keepDates", () => {
  it("ties each month to its day, so a title never breaks between them", () => {
    expect(keepDates("No heat, Nov 3 to Dec 14 (sample)")).toBe("No heat, Nov\u00a03 to Dec\u00a014 (sample)");
    expect(keepDates("Mould since September 2025, seen Jan. 9")).toBe("Mould since September 2025, seen Jan.\u00a09");
    expect(keepDates("Unpaid invoice 14")).toBe("Unpaid invoice 14");
  });
});

describe("hearingLine", () => {
  it("counts the days to the hearing as calendar days", () => {
    expect(hearingLine("2027-01-20", "2026-12-07")).toMatchObject({ text: "Hearing on January 20, 2027", chip: "in 44 days" });
    expect(hearingLine("2026-12-08", "2026-12-07", true)).toMatchObject({ text: "Hearing on Dec 8, 2026", chip: "tomorrow" });
    expect(hearingLine("2026-12-07", "2026-12-07")).toMatchObject({ text: "Hearing today, December 7, 2026", chip: null });
    expect(hearingLine("2026-12-01", "2026-12-07")).toMatchObject({ text: "Hearing was on December 1, 2026", chip: null });
  });

  it("calls a Small Claims case's day its trial", () => {
    expect(hearingLine("2027-01-20", "2026-12-07", false, "SMALL_CLAIMS")).toMatchObject({ text: "Trial on January 20, 2027", chip: "in 44 days" });
    expect(hearingLine("2026-12-07", "2026-12-07", true, "SMALL_CLAIMS")).toMatchObject({ text: "Trial today, Dec 7, 2026" });
    expect(hearingLine("2026-12-01", "2026-12-07", false, "SMALL_CLAIMS").text).toBe("Trial was on December 1, 2026");
    expect(hearingLine("2027-01-20", "2026-12-07", false, "LTB_T6").text).toBe("Hearing on January 20, 2027");
  });

  it("draws a calendar leaf from the day itself", () => {
    expect(leafParts("2027-01-20")).toEqual({ month: "Jan", date: 20, weekday: "Wed" });
    expect(shortDay("2026-11-03")).toBe("Nov 3");
  });
});
