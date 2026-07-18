import { createHash } from "node:crypto";
import type { MatchPhase, OddsObservation, ScoreUpdate } from "./types.ts";

/**
 * Adapter boundary between the raw TxLINE feed and MatchPulse's normalized
 * model (CONTRACTS.md section 1). Only this file (and mock.ts, which loads
 * fixtures for it) may know the raw payload shapes.
 *
 * The mock fixtures under fixtures/mock-replay*.json and fixtures/mock-odds.json
 * use an INVENTED raw shape (not a captured TxLINE payload) so the pipeline
 * can be exercised end-to-end before real captured payloads replace them per
 * MATCHPULSE_SPEC.md's "Demo fixture" section. Field names below are mapped
 * from that invented mock shape; real integration must remap this file
 * against captured TxLINE payloads rather than guessing.
 */

/** Deterministic sha256 over the exact raw payload string. */
export function hashRawPayload(rawJson: string): string {
  return createHash("sha256").update(rawJson, "utf8").digest("hex");
}

/** Hex hash -> 32-byte array, the shape on-chain hash fields expect. */
export function hashToPayloadHashBytes(hexHash: string): number[] {
  const bytes = Buffer.from(hexHash, "hex");
  if (bytes.length !== 32) {
    throw new Error(`expected 32-byte hash, got ${bytes.length} bytes`);
  }
  return Array.from(bytes);
}

/**
 * Raw mock score record shape (fixtures/mock-replay*.json `records[]`).
 * NOT a TxLINE payload shape — see module docstring.
 */
interface RawMockScoreRecord {
  seq: number;
  occurredAt: string;
  statusId: number;
  periodId: number;
  participant1Goals: number;
  participant2Goals: number;
  eventLabel: string;
}

/**
 * Map the mock (statusId, periodId) pair to a MatchPhase.
 *
 * statusId 100 + periodId 100 signals `game_finalised` per the spec's
 * settlement rule; statusId 40 signals an abandoned/cancelled fixture.
 * These sentinel values mirror the real TxLINE statusId/period semantics
 * referenced in MATCHPULSE_SPEC.md; a real integration must confirm them
 * against captured payloads rather than assume this mock mapping holds.
 */
function mapPhase(statusId: number, periodId: number): MatchPhase {
  if (statusId === 40) return "ABANDONED";
  if (statusId === 100 && periodId === 100) return "FINAL";
  switch (periodId) {
    case 0:
      return "PRE";
    case 1:
      return "H1";
    case 2:
      return "HT";
    case 3:
      return "H2";
    default:
      return "OTHER";
  }
}

/**
 * Normalize one raw mock score record into a ScoreUpdate.
 *
 * `rawJson` must be the exact raw JSON substring/bytes this record was
 * derived from — it is hashed verbatim into `rawPayloadHash` so the hash is
 * reproducible from the original payload, not from our re-serialization.
 */
export function normalizeScoreUpdate(
  fixtureId: string,
  raw: unknown,
  rawJson: string
): ScoreUpdate {
  const r = raw as RawMockScoreRecord;

  return {
    fixtureId,
    sequence: Number(r.seq),
    observedAt: String(r.occurredAt),
    phase: mapPhase(Number(r.statusId), Number(r.periodId)),
    participant1Goals: Number(r.participant1Goals),
    participant2Goals: Number(r.participant2Goals),
    action: String(r.eventLabel ?? "unknown"),
    rawPayloadHash: hashRawPayload(rawJson),
  };
}

/**
 * Raw mock odds market shape (fixtures/mock-odds.json `markets[]`).
 * NOT a TxLINE payload shape — see module docstring.
 */
interface RawMockOddsMarket {
  superOddsType: string;
  marketParameters: Record<string, unknown>;
  prices: Array<{ outcome: string; impliedProbabilityPct: number }>;
}

interface RawMockOddsPayload {
  fixtureId: string;
  capturedAt: string;
  markets: RawMockOddsMarket[];
}

/**
 * Normalize a raw mock odds payload into zero or more OddsObservations, one
 * per totals-market line found.
 *
 * Per MATCHPULSE_SPEC.md, totals-market presence is fixture-specific and
 * must not be assumed: this walks `markets[]` looking dynamically for a
 * `superOddsType` that denotes a full-match totals (over/under goals)
 * market, rather than indexing into a fixed position. If none is found
 * (empty array returned), the caller falls back to `halftimeTotal + 2`.
 */
export function normalizeOddsObservations(
  raw: unknown,
  rawJson: string
): OddsObservation[] {
  const r = raw as RawMockOddsPayload;
  const rawPayloadHash = hashRawPayload(rawJson);
  const observations: OddsObservation[] = [];

  for (const market of r.markets ?? []) {
    if (!isFullMatchTotalsMarket(market)) continue;

    const line = Number(market.marketParameters.line);
    const over = market.prices.find((p) => p.outcome === "OVER");
    const under = market.prices.find((p) => p.outcome === "UNDER");
    if (!Number.isFinite(line) || !over || !under) continue;

    observations.push({
      fixtureId: String(r.fixtureId),
      observedAt: String(r.capturedAt),
      totalsLine: line,
      overImpliedPct: Number(over.impliedProbabilityPct),
      underImpliedPct: Number(under.impliedProbabilityPct),
      rawPayloadHash,
    });
  }

  return observations;
}

/** Dynamic detection of a full-match totals market — never assumed present. */
function isFullMatchTotalsMarket(market: RawMockOddsMarket): boolean {
  const type = String(market.superOddsType ?? "").toUpperCase();
  return (
    type.includes("TOTAL") &&
    market.marketParameters != null &&
    "line" in market.marketParameters &&
    Array.isArray(market.prices)
  );
}
