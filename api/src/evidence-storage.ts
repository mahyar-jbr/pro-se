import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { LIMITS, type ExhibitFailReason, type UploadType, type UploadUrlRes } from "../contract.ts";
import { isCaseId } from "../../db/case-input.ts";

export const evidenceExtensions: Record<UploadType, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf",
};

export function evidenceKey(userId: string, caseId: string, exhibitId: string, type: UploadType): string {
  const suffix = Object.hasOwn(evidenceExtensions, type) && evidenceExtensions[type];
  if (!/^[A-Za-z0-9_-]+$/.test(userId) || !isCaseId(caseId) || !isCaseId(exhibitId) || !suffix) {
    throw new Error("Invalid evidence reference.");
  }
  return `cases/${userId}/${caseId.toLowerCase()}/exhibits/${exhibitId.toLowerCase()}.${suffix}`;
}

export function evidenceLinkSeconds(deleteAfter: string, now = Date.now()): number {
  return Math.min(LIMITS.linkSeconds, Math.floor((Date.parse(deleteAfter) - now) / 1000));
}

export type EvidenceObject = { key: string; contentType: UploadType; sizeBytes: number; sha256: string };
export type EvidenceStorage = {
  upload(file: EvidenceObject, seconds: number): Promise<UploadUrlRes["upload"]>;
  read(file: EvidenceObject): Promise<Uint8Array>;
  download(key: string, type: UploadType, filename: string, seconds: number): Promise<string>;
};

export class EvidenceFileError extends Error {
  readonly reason: ExhibitFailReason;

  constructor(reason: ExhibitFailReason) {
    super("Evidence file could not be read.");
    this.reason = reason;
  }
}

export function createEvidenceStorage(bucket: string, client = new S3Client({ maxAttempts: 2 })): EvidenceStorage {
  return {
    upload: (file, seconds) => createPresignedPost(client, {
      Bucket: bucket, Key: file.key, Expires: seconds,
      // The SDK adds an exact match condition for every supplied field and the key.
      Fields: {
        "Content-Type": file.contentType,
        "x-amz-checksum-algorithm": "SHA256",
        "x-amz-checksum-sha256": file.sha256,
      },
      Conditions: [["content-length-range", file.sizeBytes, file.sizeBytes]],
    }),
    async read(file) {
      const got = await client.send(new GetObjectCommand({ Bucket: bucket, Key: file.key }), {
        abortSignal: AbortSignal.timeout(6_000),
      });
      // Keep the stream length bounded even if the response metadata is wrong.
      if (!(got.Body instanceof Readable)) throw new EvidenceFileError("network");
      try {
        if (got.ContentType !== file.contentType || got.ContentLength !== file.sizeBytes ||
          file.sizeBytes < 1 || file.sizeBytes > LIMITS.maxFileBytes) {
          throw new EvidenceFileError("unreadable");
        }
        const bytes = new Uint8Array(file.sizeBytes);
        let offset = 0;
        for await (const chunk of got.Body) {
          if (!(chunk instanceof Uint8Array) || offset + chunk.byteLength > bytes.byteLength) {
            throw new EvidenceFileError("unreadable");
          }
          bytes.set(chunk, offset);
          offset += chunk.byteLength;
        }
        if (offset !== bytes.byteLength || createHash("sha256").update(bytes).digest("base64") !== file.sha256) {
          throw new EvidenceFileError("unreadable");
        }
        return bytes;
      } finally {
        got.Body.destroy();
      }
    },
    // The file opens in the browser. S3 answers with the type given here, one of our four photo and PDF types, whatever
    // the object says, so an uploaded file can never open as a web page.
    download: (key, type, filename, seconds) => getSignedUrl(client, new GetObjectCommand({
      Bucket: bucket, Key: key, ResponseContentDisposition: `inline; filename="${filename}"`,
      ResponseContentType: type, ResponseCacheControl: "no-store",
    }), { expiresIn: seconds }),
  };
}
