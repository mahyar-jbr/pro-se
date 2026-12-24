/**
 * A round's score, asked for as its last words begin, so it's ready when Between rounds opens and
 * nobody waits twice. The API works a score out once, and turns down a second request meanwhile, so
 * Between rounds takes the answer to this one instead of asking again.
 */
import type { ScoreRes } from "../../../api/contract";
import { api } from "./client";

let asked: { roundId: string; score: Promise<ScoreRes> } | null = null;

const ask = (roundId: string) => api("POST /score", { body: { roundId } });

/** Asks ahead of time. If it fails, it's as if nobody had: Between rounds asks for itself, and says what's wrong. */
export function askForScore(roundId: string): void {
  const early = { roundId, score: ask(roundId) };
  asked = early;
  early.score.catch(() => {
    if (asked === early) asked = null;
  });
}

/** The score of a round: the answer that was asked for ahead of time, or one asked for now. */
export function scoreOf(roundId: string): Promise<ScoreRes> {
  const early = asked?.roundId === roundId ? asked.score : null;
  asked = null;
  return early ?? ask(roundId);
}
