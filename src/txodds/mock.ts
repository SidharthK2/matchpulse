import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { OddsObservation, ScoreUpdate } from "./types.ts";
import { normalizeOddsObservations, normalizeScoreUpdate } from "./adapter.ts";

/**
 * Loads the hand-written mock replay/odds fixtures (fixtures/mock-replay*.json,
 * fixtures/mock-odds.json) and runs them through the adapter to produce
 * normalized ScoreUpdate[] / OddsObservation[]. These fixtures are clearly
 * labeled mock — NOT real TxLINE payloads (see CONTRACTS.md section 5) —
 * and exist only so the engine/keeper/server pipeline can be exercised
 * before real captured TxLINE payloads replace them per the spec's
 * "Demo fixture" section.
 */

export type MockReplayVariant = "default" | "yes";

function fixturesDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, "..", "..", "fixtures");
}

/**
 * Selects the YES-settling fixture variant when explicitly asked, either via
 * the `variant` argument or the `MATCHPULSE_MOCK_VARIANT=yes` env var (the
 * env var lets `pnpm demo:mock` flip the demo outcome without a code change).
 * Default variant (mock-replay.json) finishes 2-1 and settles NO; the "yes"
 * variant (mock-replay-yes.json) adds one more H2 goal so it finishes 3-1
 * and settles YES against the same N=4 odds-derived threshold.
 */
function resolveVariant(variant?: MockReplayVariant): MockReplayVariant {
  if (variant) return variant;
  const envVariant = process.env.MATCHPULSE_MOCK_VARIANT;
  return envVariant === "yes" ? "yes" : "default";
}

interface RawMockReplayFile {
  fixtureId: string;
  participant1: string;
  participant2: string;
  records: unknown[];
}

/**
 * Loads fixtures/mock-replay.json (or the "yes" variant) and normalizes every
 * record into a ScoreUpdate, in file order (already sequence-ordered).
 */
export function loadMockReplay(variant?: MockReplayVariant): {
  fixtureId: string;
  participant1: string;
  participant2: string;
  updates: ScoreUpdate[];
} {
  const resolved = resolveVariant(variant);
  const filename =
    resolved === "yes" ? "mock-replay-yes.json" : "mock-replay.json";
  const rawJson = readFileSync(join(fixturesDir(), filename), "utf8");
  const parsed = JSON.parse(rawJson) as RawMockReplayFile;

  const updates = parsed.records.map((record) => {
    // Each record is hashed from its own canonical re-serialization: the mock
    // fixture stores many records in one JSON file, so there is no
    // independently-captured raw byte stream per message to hash instead.
    // A real integration hashes the exact bytes as received off the wire.
    const recordJson = JSON.stringify(record);
    return normalizeScoreUpdate(parsed.fixtureId, record, recordJson);
  });

  return {
    fixtureId: parsed.fixtureId,
    participant1: parsed.participant1,
    participant2: parsed.participant2,
    updates,
  };
}

/** Loads fixtures/mock-odds.json and normalizes it into OddsObservation[]. */
export function loadMockOdds(): OddsObservation[] {
  const rawJson = readFileSync(join(fixturesDir(), "mock-odds.json"), "utf8");
  const raw = JSON.parse(rawJson);
  return normalizeOddsObservations(raw, rawJson);
}
