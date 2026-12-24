import { describe, expect, it } from "vitest";
import { guestRoundIpKey, networkOf } from "../src/rate-limits.ts";

const proof = "2a".repeat(32);

describe("the network a guest's rounds are counted for (SB-162)", () => {
  it("is an IPv4 address as it is, with the key it always had", () => {
    expect(networkOf("192.0.2.10")).toBe("192.0.2.10");
    // A new key would start the day's count again
    expect(guestRoundIpKey("192.0.2.10", proof)).toBe("\\xb5360a7786de44d6daf7d247dc90b93e4f929da2bc598e4799e08dfa7db94150");
    expect(guestRoundIpKey("192.0.2.11", proof)).not.toBe(guestRoundIpKey("192.0.2.10", proof));
  });

  it.each([
    ["2001:db8:1:ab00::1", "2001:db8:1:ab00::/56"],
    ["2001:db8:1:abff:ffff:ffff:ffff:ffff", "2001:db8:1:ab00::/56"],
    ["2001:0DB8:0001:AB12:0000:0000:0000:0001", "2001:db8:1:ab00::/56"],
    ["2001:db8:1:ac00::1", "2001:db8:1:ac00::/56"],
    ["2001:db8:2:ab00::1", "2001:db8:2:ab00::/56"],
    ["2001:db8:1::1", "2001:db8:1:0::/56"],
    ["2001:db8::1", "2001:db8:0:0::/56"],
    ["2001:db8:1:ab12:5:6:7:8", "2001:db8:1:ab00::/56"],
    ["2001:db8:1:ab12:5:6:7::", "2001:db8:1:ab00::/56"],
    ["2001::ab12:5:6:7:8", "2001:0:0:ab00::/56"],
    ["::3:ab12:5:6:7:8", "0:0:3:ab00::/56"],
    ["::1", "0:0:0:0::/56"],
  ])("is the first 56 bits of %s", (address, network) => {
    expect(networkOf(address)).toBe(network);
  });

  it("is the IPv4 address when that's written as an IPv6 one", () => {
    for (const address of ["::ffff:192.0.2.10", "::FFFF:192.0.2.10", "::ffff:c000:20a", "0:0:0:0:0:ffff:c000:20a"]) expect(networkOf(address)).toBe("192.0.2.10");
  });

  it("gives one home one key, and another home another", () => {
    const key = (address: string) => guestRoundIpKey(address, proof);
    expect(key("2001:db8:1:abff::99")).toBe(key("2001:db8:1:ab00::1"));
    expect(key("2001:db8:1:ac00::1")).not.toBe(key("2001:db8:1:ab00::1"));
  });

  it("is nothing for anything that isn't an address", () => {
    for (const other of [undefined, null, 7, "", "example.com", "192.0.2.10, 192.0.2.11", "192.0.2.10:80", "[2001:db8::1]", "fe80::1%en0", "2001:db8::1/64"]) {
      expect(networkOf(other)).toBeUndefined();
      expect(guestRoundIpKey(other, proof)).toBeUndefined();
    }
  });
});
