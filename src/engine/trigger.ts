import type { ScoreUpdate } from "../txodds/types.ts";
import { isFixtureEligible } from "./config.ts";

/**
 * Deterministic opportunity rule (MATCHPULSE_SPEC.md):
 *
 *   phase == HT
 *   AND sequence > lastProcessedSequence
 *   AND marketDoesNotExist(fixtureId)
 *   AND fixtureIsEligible(fixtureId)
 */
export function evaluateTrigger(
  update: ScoreUpdate,
  context: { lastProcessedSequence: number; marketExists: boolean }
): boolean {
  if (update.phase !== "HT") return false;
  if (!(update.sequence > context.lastProcessedSequence)) return false;
  if (context.marketExists) return false;
  if (!isFixtureEligible(update.fixtureId)) return false;
  return true;
}
