import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { LIMITS, type PackRes } from "../contract.ts";

const disposition = 'attachment; filename="pro-se-hearing-pack.pdf"';
const noStore = "private, no-store";

export type PackStorage = {
  put(key: string, bytes: Uint8Array): Promise<void>;
  sign(key: string, deadline: number): Promise<PackRes | null>;
};

/** Presign against whole epoch seconds, the precision supported by S3. */
export function packLinkWindow(now: number, deadline: number) {
  const second = Math.floor(now / 1000);
  const seconds = Math.min(LIMITS.linkSeconds, Math.floor(deadline / 1000) - second);
  return seconds > 0 ? {
    signingDate: new Date(second * 1000), expiresIn: seconds, expiresAt: new Date((second + seconds) * 1000).toISOString(),
  } : null;
}

export function createPackStorage(bucket: string, client = new S3Client({ maxAttempts: 2 })): PackStorage {
  return {
    async put(key, bytes) {
      await client.send(new PutObjectCommand({
        Bucket: bucket, Key: key, Body: bytes, ContentType: "application/pdf",
        ContentDisposition: disposition, CacheControl: noStore,
      }), { abortSignal: AbortSignal.timeout(8_000) });
    },
    async sign(key, deadline) {
      const window = packLinkWindow(Date.now(), deadline);
      if (!window) return null;
      const url = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
        signingDate: window.signingDate, expiresIn: window.expiresIn,
      });
      return Date.now() < Date.parse(window.expiresAt) ? { url, expiresAt: window.expiresAt } : null;
    },
  };
}
