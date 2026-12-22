import { DeleteObjectCommand, DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { isCaseId } from "../../db/case-input.ts";

const ownerPattern = /^[A-Za-z0-9_-]+$/;
const pageSize = 100;
const maxPages = 5;

export type CaseStorageScope = { caseId: string; userId: string };

export function caseStoragePrefix({ userId, caseId }: CaseStorageScope): string {
  if (!ownerPattern.test(userId) || !isCaseId(caseId)) throw new Error("Invalid case storage scope.");
  return `cases/${userId}/${caseId.toLowerCase()}/`;
}

/** Separate from user folders: authenticated owner IDs cannot contain a dot. */
export function guestPackPrefix(caseId: string): string {
  if (!isCaseId(caseId)) throw new Error("Invalid guest case storage scope.");
  return `cases/.guest/${caseId.toLowerCase()}/pack/`;
}

export function guestPackCaseId(key: string): string | undefined {
  const match = /^cases\/\.guest\/([a-f0-9-]+)\/pack\/[0-9a-f]{64}\.pdf$/.exec(key);
  return match && isCaseId(match[1]) ? match[1] : undefined;
}

export type CaseStorage = {
  clearGuestPacks?(caseId: string, signal: AbortSignal): Promise<void>;
  clear(scope: CaseStorageScope, signal: AbortSignal): Promise<void>;
  deleteObject(key: string): Promise<void>;
};

/** The stack's bucket has no versioning. Re-list from the start after each successful batch. */
export function createCaseStorage(bucket: string, client = new S3Client({ maxAttempts: 2 })): CaseStorage {
  async function clearPrefix(prefix: string, abortSignal: AbortSignal) {
    for (let page = 0; page <= maxPages; page++) {
      const listed = await client.send(new ListObjectsV2Command({
        Bucket: bucket, Prefix: prefix, MaxKeys: pageSize,
      }), { abortSignal });
      const objects = listed.Contents ?? [];
      if (objects.length === 0 && !listed.IsTruncated) return;
      if (page === maxPages || objects.length === 0) break;
      const keys = objects.map(({ Key }) => {
        if (!Key?.startsWith(prefix)) throw new Error("Invalid case storage listing.");
        return { Key };
      });
      const deleted = await client.send(new DeleteObjectsCommand({
        Bucket: bucket, Delete: { Objects: keys, Quiet: true },
      }), { abortSignal });
      if (deleted.Errors?.length) throw new Error("Case storage cleanup is incomplete.");
    }
    throw new Error("Case storage cleanup is incomplete.");
  }
  return {
    clear: (scope, signal) => clearPrefix(caseStoragePrefix(scope), signal),
    clearGuestPacks: (caseId, signal) => clearPrefix(guestPackPrefix(caseId), signal),
    async deleteObject(key) {
      if (!caseObjectScope(key) && !guestPackCaseId(key)) throw new Error("Invalid case object reference.");
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: AbortSignal.timeout(8_000) });
    },
  };
}

export function caseObjectScope(key: string): CaseStorageScope | undefined {
  const [root, userId, caseId, ...object] = key.split("/");
  if (root !== "cases" || !ownerPattern.test(userId ?? "") || !caseId || !isCaseId(caseId) ||
    caseId !== caseId.toLowerCase() || object.length === 0 || object.some((part) => !part || part === "." || part === "..")) return;
  return { userId, caseId };
}
