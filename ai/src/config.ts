// Which model the AI module calls, and where.
import type { AiJob } from "./log.ts";

/**
 * The service every model call goes to (D90): "anthropic" (Claude through the Anthropic
 * API) or "nova" (Nova 2 Lite on Amazon Bedrock). A stack picks it with AI_PROVIDER; a
 * stack that doesn't say stays on Nova, so new code alone never changes a stack's provider.
 */
export type AiProvider = "anthropic" | "nova";
export function aiProvider(value: string | undefined): AiProvider {
  return value === "anthropic" ? "anthropic" : "nova";
}
export const AI_PROVIDER = aiProvider(process.env.AI_PROVIDER);

/** Nova 2 Lite through the US inference profile: prompts are processed only in US Regions. */
export const NOVA_MODEL_ID = "us.amazon.nova-2-lite-v1:0";
/** The US Regions the `us.` profile routes within. Calling from any of them keeps prompts in the US. */
export const US_REGIONS = ["us-east-1", "us-east-2", "us-west-2"] as const;

/**
 * The Region our Bedrock client calls from: NOVA_REGION when it is a US Region, else
 * us-east-1. A setting, because a new account can get Nova access in one US Region
 * before another.
 */
export function novaRegion(value: string | undefined): (typeof US_REGIONS)[number] {
  return US_REGIONS.find((r) => r === value) ?? "us-east-1";
}
export const NOVA_REGION = novaRegion(process.env.NOVA_REGION);

/** Claude Haiku 5.5: fast and cheap, and the model for every job unless a job's numbers show it needs more. */
export const ANTHROPIC_MODEL = "claude-haiku-5-5";
/** Jobs that run on a stronger model, each with the numbers that justify it in ARCHITECTURE.md. None yet. */
export const ANTHROPIC_JOB_MODELS: Partial<Record<AiJob, string>> = {};
/** The SSM SecureString that holds the Anthropic API key. Only the API roles may read it. */
export const ANTHROPIC_KEY_PARAMETER = "/shadowbox/anthropic-api-key";
/** The Region that parameter lives in. */
export const ANTHROPIC_KEY_REGION = "us-east-1";

/**
 * The model a job's calls use. ANTHROPIC_MODEL in the environment replaces the default for
 * every job, so a live check can measure another model without a code change.
 */
export function modelFor(job: AiJob, provider: AiProvider = AI_PROVIDER, env: NodeJS.ProcessEnv = process.env): string {
  if (provider === "nova") return NOVA_MODEL_ID;
  return env.ANTHROPIC_MODEL || ANTHROPIC_JOB_MODELS[job] || ANTHROPIC_MODEL;
}

/** Dollars per million tokens. Claude's are the prices with US inference, and Nova's are Bedrock's. */
export const MODEL_PRICES: Record<string, { input: number; output: number }> = {
  [ANTHROPIC_MODEL]: { input: 0.11, output: 0.55 },
  [NOVA_MODEL_ID]: { input: 0.33, output: 2.75 },
};

/** What a model's tokens cost. One that isn't listed counts as the dearest, so the daily cap (SB-161) comes sooner, not later. */
export function priceOf(model: string | undefined): { input: number; output: number } {
  const prices = Object.values(MODEL_PRICES);
  return MODEL_PRICES[model ?? ""] ?? { input: Math.max(...prices.map((p) => p.input)), output: Math.max(...prices.map((p) => p.output)) };
}

/** Every line the model writes for the user uses Canadian spelling (D76). */
export const CANADIAN_SPELLING =
  "Use Canadian spelling: colour, centre, mould, cheque, and practise as a verb (practice as a noun).";
