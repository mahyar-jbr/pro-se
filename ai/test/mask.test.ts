// Unit tests for the shared sensitive-number masking module.
import { afterEach, describe, expect, it, vi } from "vitest";
import { maskNumbers } from "../../db/mask.ts";

describe("maskNumbers", () => {
  it.each([
    ["SIN 046454286", "SIN [hidden]"],
    ["SIN 046 454 286", "SIN [hidden]"],
    ["SIN: 046-454-286.", "SIN: [hidden]."],
    ["IDs 046 454 286 and 130-692-544", "IDs [hidden] and [hidden]"],
  ])("masks SIN-like nine-digit numbers in %j", (text, expected) => {
    expect(maskNumbers(text)).toBe(expected);
  });

  it.each([
    ["Card 4222222222222", "Card [hidden]"],
    ["Card 3782 822463 10005", "Card [hidden]"],
    ["Card: 4111-1111-1111-1111.", "Card: [hidden]."],
    ["Card: 4111-1111 1111-1111.", "Card: [hidden]."],
    ["Card: 411111111 1111111.", "Card: [hidden]."],
    ["Card 4000 0000 0000 0000 006", "Card [hidden]"],
  ])("masks Luhn-valid 13-to-19-digit card-like numbers in %j", (text, expected) => {
    expect(maskNumbers(text)).toBe(expected);
  });

  it.each([
    ["Account number: 4417 2093 55", "Account number: [hidden]"],
    ["My bank account number is 12345678", "My bank account number is [hidden]"],
    ["My account is 12345678.", "My account is [hidden]."],
    ["Account number is 1234 5678.", "Account number is [hidden]."],
    ["My account number was 1234-5678.", "My account number was [hidden]."],
    ["Account number is 12 345678901.", "Account number is [hidden]."],
    ["My account is 416-555-0123.", "My account is [hidden]."],
    ["Bank account number: 416 555 0123.", "Bank account number: [hidden]."],
    ["Account number: (416) 555-0123.", "Account number: [hidden]."],
    ["Account number: +1 (416) 555-0123.", "Account number: [hidden]."],
    ["Account number: 416.555.0123.", "Account number: [hidden]."],
    ["Account number: 1234  5678.", "Account number: [hidden]."],
    ["416-555-0123 was my bank account number.", "[hidden] was my bank account number."],
    ["12345678 account number.", "[hidden] account number."],
    ["acct. #00123", "acct. #[hidden]"],
    ["Transit: 12345", "Transit: [hidden]"],
    ["12-345-6789 is the account number", "[hidden] is the account number"],
    ["routing no. 021000021", "routing no. [hidden]"],
  ])("masks labelled 5-to-12-digit bank numbers in %j", (text, expected) => {
    expect(maskNumbers(text)).toBe(expected);
  });

  it("masks several kinds of sensitive number in one text", () => {
    const text = "SIN 046 454 286; card 4111 1111 1111 1111; transit 12345; account 9876543210.";
    expect(maskNumbers(text)).toBe("SIN [hidden]; card [hidden]; transit [hidden]; account [hidden].");
  });

  it.each([
    ["046454286 130692544", "[hidden] [hidden]"],
    ["046 454 286 130 692 544", "[hidden] [hidden]"],
    ["Card 4111 1111 1111 1111 046454286", "Card [hidden] [hidden]"],
    ["Card 4111 1111 1111 1111 046 454 286", "Card [hidden] [hidden]"],
    ["046454286 4111 1111 1111 1111", "[hidden] [hidden]"],
    ["Account is 12345678 2026-11-03", "Account is [hidden] 2026-11-03"],
    ["Account is 12345678 11/03/2026", "Account is [hidden] 11/03/2026"],
    ["Account is 12345678 148.20.", "Account is [hidden] 148.20."],
    ["Account is 1234 5678 046454286", "Account is [hidden] [hidden]"],
    ["Account is 1234 5678 046 454 286", "Account is [hidden] [hidden]"],
    ["Account is 12345678 416 555 0123", "Account is [hidden] 416 555 0123"],
    ["2026-11-03 046454286", "2026-11-03 [hidden]"],
    ["Phone: 416-555-0123 046454286", "Phone: 416-555-0123 [hidden]"],
    ["Phone: 416 555 0123 046 454 286", "Phone: 416 555 0123 [hidden]"],
    ["Phone: 416-555-0123 account number is 12345678", "Phone: 416-555-0123 account number is [hidden]"],
    ["Exhibit 4 046 454 286", "Exhibit 4 [hidden]"],
    ["Amount: $148 046454286", "Amount: $148 [hidden]"],
  ])("handles adjacent numbers in %j", (value, expected) => {
    expect(maskNumbers(value)).toBe(expected);
  });

  it.each([
    "Call me at 416-555-0123.",
    "Phone: +1 416 555 0123.",
    "Phone: (416) 555-0123.",
    "Phone: +1 (416) 555-0123.",
    "Phone: 416.555.0123.",
    "Phone 416-555-0123 4567.",
    "The dates are 2026-11-03 and 2026-12-02.",
    "The hearing starts on 2026-11-03 7:42 AM.",
    "The document says 11-03-2026 7:42 AM.",
    "The range is 2026-11-03-2026-11-04.",
    "Exhibit 123456789 and Exhibit 4111 1111 1111 1111.",
    "Amount due: $123456789.00; total $4111 1111 1111 1111 CAD.",
    "My account balance was $12345678.00.",
    "Sam Rivera lives at Unit 123456789, 88 Example Avenue.",
    "The address is 123456789 Example Avenue, Toronto.",
  ])("preserves legitimate phone, date, exhibit, money, name or address text in %j", (text) => {
    expect(maskNumbers(text)).toBe(text);
  });

  it.each([
    "Card 4111 1111 1111 1112 fails its checksum.",
    "Card 123-456-789-0123 is not partly a SIN.",
    "Reference 4222222222223 is not a valid card.",
    "A123456789Z is an identifier, not a SIN.",
    "Order 12345 has no bank label.",
    "transit 004 is only three digits.",
  ])("does not mask an invalid or out-of-scope candidate in %j", (text) => {
    expect(maskNumbers(text)).toBe(text);
  });

  // Without the rule for claim numbers, the digits of these three pass for a card's or a SIN's
  it.each([
    "This is claim SC-25-00012345-0000, against Example Renovations Inc.",
    "Claim number: SC-17-12345-00.",
    "sc-25-00012345-0000 2026-11-03",
  ])("keeps a Small Claims claim number in %j", (text) => {
    expect(maskNumbers(text)).toBe(text);
  });

  it.each([
    ["Claim SC-25-00012345-0000 4111 1111 1111 1111", "Claim SC-25-00012345-0000 [hidden]"],
    ["Claim SC-25-00012345-0000, SIN 046 454 286", "Claim SC-25-00012345-0000, SIN [hidden]"],
    ["SC-4111-1111-1111-1111", "SC-[hidden]"],
    ["SC-3782-822463-10005", "SC-[hidden]"],
    ["SC-046-454-286", "SC-[hidden]"],
    ["Number 25-00012345-0000", "Number [hidden]"],
    ["MISC-25-00012345-0000", "MISC-[hidden]"],
  ])("still hides a card or a SIN next to a claim number or its prefix in %j", (text, expected) => {
    expect(maskNumbers(text)).toBe(expected);
  });

  it.each(["", "No numbers here.", "SIN [hidden], card [hidden], account [hidden]."])(
    "handles empty and already-masked text in %j",
    (text) => {
      expect(maskNumbers(text)).toBe(text);
    },
  );

  it("never writes input or output to a console", () => {
    const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    expect(maskNumbers("SIN 046 454 286 and account 12345")).toBe("SIN [hidden] and account [hidden]");
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  afterEach(() => vi.restoreAllMocks());
});
