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

export type CaseStorage = {
  clear(scope: CaseStorageScope, signal: AbortSignal): Promise<void>;
  deleteObject(key: string): Promise<void>;
};

/** The stack's bucket has no versioning. Re-list from the start after each successful batch. */
export function createCaseStorage(bucket: string, client = new S3Client({ maxAttempts: 2 })): CaseStorage {
  return {
    async clear(scope, abortSignal) {
      const prefix = caseStoragePrefix(scope);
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
    },
    async deleteObject(key) {
      if (!caseObjectScope(key)) throw new Error("Invalid case object reference.");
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
