/**
 * Normalized off-chain shapes — CONTRACTS.md section 1, verbatim.
 *
 * Only this directory (src/txodds/) may know the raw TxLINE payload shapes.
 * Everything else in MatchPulse (engine, keeper, server) consumes these
 * normalized types and must never inspect a raw payload directly.
 */

export type MatchPhase =
  | "PRE"
  | "H1"
  | "HT"
  | "H2"
  | "FINAL"
  | "ABANDONED"
  | "OTHER";

export interface ScoreUpdate {
  fixtureId: string; // decimal string of TxLINE i64
  sequence: number;
  observedAt: string; // ISO-8601
  phase: MatchPhase;
  participant1Goals: number;
  participant2Goals: number;
  action: string; // free-form label, e.g. "goal", "phase_change", "game_finalised"
  rawPayloadHash: string; // sha256 hex of exact raw payload bytes
}

export interface OddsObservation {
  fixtureId: string;
  observedAt: string;
  totalsLine: number; // e.g. 3.5
  overImpliedPct: number; // de-margined, 0..100
  underImpliedPct: number;
  rawPayloadHash: string;
}
