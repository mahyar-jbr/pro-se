// Validation and safe error responses for the scripted API.
import type { ApiError, ApiErrorCode, CaseDetails, Phase } from "../contract.ts";
import { maskNumbers } from "../../db/mask.ts";

export class StubError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;

  constructor(status: number, code: ApiErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const serverMessage = "Something went wrong on our side. Try again in a minute.";
export const limitMessage = "You've practised a lot today. Come back tomorrow.";

export function invalid(message: string): never {
  throw new StubError(400, "invalid_input", message);
}

export function fail(status: number, code: ApiErrorCode, message: string): Response {
  return Response.json({ error: { code, message } } satisfies ApiError, {
    status, headers: { "Cache-Control": "no-store" },
  });
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Send a JSON object.");
  return value as Record<string, unknown>;
}

export function text(value: unknown, message = "Enter valid text."): string {
  if (typeof value !== "string" || !value.trim()) invalid(message);
  return value;
}

export function masked(value: unknown, message?: string): string {
  return maskNumbers(text(value, message).trim());
}

export function optionalMasked(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") invalid("Enter valid text.");
  return maskNumbers(value.trim());
}

export function date(value: unknown): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(value + "T00:00:00Z");
    if (Number.isFinite(parsed.valueOf()) && parsed.toISOString().startsWith(value)) return value;
  }
  return invalid("Enter a valid date.");
}

export function id(value: unknown): string {
  if (typeof value === "string" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)) return value;
  return invalid("Enter a valid ID.");
}

export function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max) return value;
  return invalid("Enter a valid number.");
}

export function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") invalid("Choose a valid option.");
  return value;
}

export function choose<const T extends string>(value: unknown, choices: readonly T[]): T {
  const match = choices.find((option) => option === value);
  return match ?? invalid("Choose a valid option.");
}

export const phases = [
  "roll_call", "procedure", "applicant_case", "respondent_case", "questions", "closing",
] as const satisfies readonly Phase[];

export function caseDetails(value: unknown): CaseDetails {
  const input = object(value);
  return {
    fileNumber: optionalMasked(input.fileNumber),
    unitAddress: optionalMasked(input.unitAddress),
    tenantName: optionalMasked(input.tenantName),
    landlordName: optionalMasked(input.landlordName),
    plaintiffName: optionalMasked(input.plaintiffName),
    defendantName: optionalMasked(input.defendantName),
  };
}
