import { keepTogether } from "./words";

describe("keepTogether", () => {
  it("ties each month to its day, so a title never breaks between them", () => {
    expect(keepTogether("No heat, Nov 3 to Dec 14 (sample)")).toBe("No heat, Nov\u00a03 to Dec\u00a014 (sample)");
    expect(keepTogether("Mould since September 2025, seen Jan. 9")).toBe("Mould since September 2025, seen Jan.\u00a09");
  });

  it("ties each unit to its number", () => {
    expect(keepTogether("No heat in Unit 4 (sample case)")).toBe("No heat in Unit\u00a04 (sample case)");
    expect(keepTogether("Leak from apt. 12B into unit 2")).toBe("Leak from apt.\u00a012B into unit\u00a02");
  });

  it("leaves other words as they were typed", () => {
    expect(keepTogether("Unpaid invoice 14")).toBe("Unpaid invoice 14");
    expect(keepTogether("The unit above floods mine")).toBe("The unit above floods mine");
  });
});
