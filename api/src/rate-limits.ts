import { createHmac } from "node:crypto";
import { isIP } from "node:net";

/**
 * The network an address belongs to: an IPv4 address as it is, and the first 56 bits of an IPv6 one.
 * A home gets a whole range of IPv6 addresses, often that size, and its devices keep changing theirs,
 * so everyone in it counts together, as they do behind one IPv4 address (SB-162).
 */
export function networkOf(sourceIp: unknown): string | undefined {
  if (typeof sourceIp !== "string" || sourceIp.includes("%")) return;
  const family = isIP(sourceIp);
  if (family !== 6) return family ? sourceIp : undefined;

  const address = new URL(`http://[${sourceIp}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(address);
  if (mapped) {
    const high = parseInt(mapped[1], 16);
    const low = parseInt(mapped[2], 16);
    return [high >>> 8, high & 255, low >>> 8, low & 255].join(".");
  }
  // "::" stands for as many zeros as are missing from the eight parts, 16 bits each
  const [start, end] = address.split("::").map((half) => (half ? half.split(":") : []));
  const parts = end ? [...start, ...Array<string>(8 - start.length - end.length).fill("0"), ...end] : start;
  const half = (parseInt(parts[3], 16) & 0xff00).toString(16);
  return `${parts.slice(0, 3).join(":")}:${half}::/56`;
}

/** Derive a network's key from the Lambda runtime's source address and the stack's existing secret. */
export function guestRoundIpKey(sourceIp: unknown, writeProof: string | undefined): string | undefined {
  if (!writeProof || !/^[a-f\d]{64}$/i.test(writeProof)) return;
  const network = networkOf(sourceIp);
  if (!network) return;

  const digest = createHmac("sha256", Buffer.from(writeProof, "hex"))
    .update("shadowbox/guest-round-ip/v1\0" + network)
    .digest("hex");
  return `\\x${digest}`;
}
