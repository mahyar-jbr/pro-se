import type { CaseDetails, CreateCaseReq, UpdateCaseReq } from "../api/contract.ts";
import { maskNumbers } from "./mask.ts";

export const isCaseId = (value: string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

export function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const detailFields = ["fileNumber", "unitAddress", "tenantName", "landlordName", "plaintiffName", "defendantName"] as const;
const editableFields = ["title", "hearingDate", "details", "notes", "extendDelete"];
export type CaseEdits = UpdateCaseReq;

function validatedText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string" || value.length > maxLength || value.includes("\0")) return null;
  return value.trim();
}

export function parseCaseEdits(value: unknown): CaseEdits | undefined {
  if (!isRecord(value) || Object.keys(value).some((key) => !editableFields.includes(key))) return;

  const edits: CaseEdits = {};
  if ("extendDelete" in value) {
    if (value.extendDelete !== true) return;
    edits.extendDelete = true;
  }
  if ("title" in value) {
    const title = validatedText(value.title, 80);
    if (!title) return;
    edits.title = maskNumbers(title);
  }
  if ("hearingDate" in value) {
    if (value.hearingDate !== null && !isDate(value.hearingDate)) return;
    edits.hearingDate = value.hearingDate;
  }
  if ("details" in value) {
    const { details } = value;
    if (!isRecord(details) || Object.keys(details).some((key) => !detailFields.some((field) => field === key))) return;
    const caseDetails: CaseDetails = {};
    for (const field of detailFields) {
      if (!(field in details)) continue;
      const text = validatedText(details[field], 120);
      if (text === null) return;
      if (text) caseDetails[field] = text;
    }
    edits.details = caseDetails;
  }
  if ("notes" in value) {
    const notes = validatedText(value.notes, 2000);
    if (notes === null) return;
    edits.notes = maskNumbers(notes);
  }
  return edits;
}

export function parseNewCase(value: unknown): CreateCaseReq | undefined {
  if (!isRecord(value)) return;
  const { type, consent, ...fields } = value;
  if ((type !== "LTB_T6" && type !== "SMALL_CLAIMS") || consent !== true || "notes" in fields || "extendDelete" in fields) return;
  const edits = parseCaseEdits(fields);
  if (!edits?.title || edits.hearingDate === null) return;
  const { title, hearingDate, details } = edits;
  return { type, consent, title, ...(hearingDate && { hearingDate }), ...(details && { details }) };
}
