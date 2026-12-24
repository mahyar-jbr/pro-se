// The AI module. The API routes call these four functions; nothing else calls a model.
// The hearing logic (openRound, turn) is plain code over the question bank. The
// scorer uses rules only here; the reader is still canned until its ticket lands.
import type { AiModule } from "../../api/contract.ts";
import { cannedReadEvidence } from "./canned.ts";
import { scoreRound } from "./score.ts";
import * as hearing from "./hearing.ts";

/** The module with code only, no model: for local runs and tests. */
export function createAi(): AiModule {
  return {
    openRound: async (facts, opts) => hearing.openRound(facts, opts),
    turn: async (facts, round, userText) => hearing.turn(facts, round, userText),
    readEvidence: cannedReadEvidence,
    score: (input) => scoreRound(input),
  };
}

export { createModelAi, type ModelDeps } from "./replies.ts";
export { ReaderError } from "./reader.ts";
export { checkModel, type ModelCheck } from "./check.ts";
export { maskNumbers } from "./mask.ts";
export { AI_PROVIDER, NOVA_MODEL_ID, NOVA_REGION, modelFor, priceOf, type AiProvider } from "./config.ts";
export { callModelJson, type ConverseFn, type JsonCallOptions, type JsonCallResult } from "./model.ts";
export { modelConverse } from "./provider.ts";
export { consoleLogger, type AiCallLog, type AiJob, type Logger } from "./log.ts";
export { createSpeech, voiceKey, SpeechCapReached, VOICES, MAX_SPOKEN_CHARS, SPEECH_CACHE_MS, type Speak, type SpeechDeps, type SpeechLog, type VoicedSpeaker } from "./voice.ts";
