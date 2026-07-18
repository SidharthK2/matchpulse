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

/* ---------------------------------------------------------------------------
 * Real captured TxLINE payload adapter (fixtures/captured/*.json).
 *
 * Everything above this line normalizes the INVENTED mock shape. Everything
 * below normalizes the REAL captured shape, which deviates from both the
 * spec's assumptions and the mock's invented shape in the ways documented in
 * fixtures/captured/README.md ("Real field-name deviations from the spec's
 * assumed shapes") — summarized here as the facts this code relies on:
 *
 *  - PascalCase fields throughout: Seq, Ts, StatusId, Action, Score, Stats,
 *    FixtureId. No lowerCamelCase mock fields exist on real records.
 *  - There is no top-level Period field. StatusId (plus the Action string
 *    for the two explicit boundary events) is the only phase signal.
 *  - StatusId is NOT present on every record (e.g. "corner", "possession",
 *    "comment" events omit it) — it must be carried forward from the last
 *    record that had it, not treated as absent/zero.
 *  - Score.Participant{1,2}.{H1,HT,H2,ET1,ET2,Total}.Goals uses
 *    presence-not-zero semantics: a missing `Goals` key means 0 goals in
 *    that window, not an error. Score itself is also frequently absent from
 *    a record entirely (most non-goal event types carry no Score at all),
 *    so the last-known goal totals must likewise carry forward.
 *  - Stats["1"]/Stats["2"] are the authoritative goal totals for
 *    SETTLEMENT specifically (this fixture's mid-match Stats values lag the
 *    Score-derived running total by roughly one goal-event, catching up
 *    asynchronously — they are NOT a reliable running score mid-match, only
 *    at the game_finalised record, which is also what proofs.json's
 *    statsToProve actually proves).
 *  - Odds totals market is named OVERUNDER_PARTICIPANT_GOALS.
 *    MarketParameters is a bare string "line=2.5" (not an object).
 *    De-margined implied probabilities live in a parallel Pct[] array
 *    (strings, sometimes the literal "NA" for thinly-quoted lines), keyed by
 *    position against PriceNames (["over","under"]).
 * ------------------------------------------------------------------------ */

interface RawCapturedParticipantScore {
  H1?: { Goals?: number };
  HT?: { Goals?: number };
  H2?: { Goals?: number };
  ET1?: { Goals?: number };
  ET2?: { Goals?: number };
  Total?: { Goals?: number };
}

/** Raw captured score record shape (fixtures/captured/score-replay.json `records[]`). */
export interface RawCapturedScoreRecord {
  FixtureId: number;
  Seq: number;
  Ts: number;
  Action: string;
  StatusId?: number;
  Score?: {
    Participant1?: RawCapturedParticipantScore;
    Participant2?: RawCapturedParticipantScore;
  } | null;
  Stats?: Record<string, number>;
}

/**
 * Carried across the FULL ordered record stream (not just the downsampled
 * subset) — StatusId, match stage, and goal totals are all carry-forward
 * fields on the real feed, so this state must be threaded through every
 * record in original order before any downsampling happens, or a kept
 * record could report a stale/wrong phase or score.
 */
export interface CapturedScoreCarryState {
  /**
   * Coarse match stage, advanced only by the two explicit boundary events
   * (see mapCapturedPhase doc) — never regresses.
   */
  stage: "PRE_OR_H1" | "H2" | "FINAL";
  lastStatusId: number | undefined;
  lastParticipant1Goals: number;
  lastParticipant2Goals: number;
}

export function initialCapturedScoreCarryState(): CapturedScoreCarryState {
  return {
    stage: "PRE_OR_H1",
    lastStatusId: undefined,
    lastParticipant1Goals: 0,
    lastParticipant2Goals: 0,
  };
}

/**
 * Map a real captured score record to a MatchPhase, given carried stage
 * state (mutated in place — see CapturedScoreCarryState doc).
 *
 * There is no generic "HT"/"H2" StatusId enum documented for this feed, and
 * empirically StatusId spends many records (spanning several minutes of
 * real time) at the same value either side of the actual halftime/H2
 * boundary — so it is NOT used to detect those boundaries. Per the
 * README ("Real field-name deviations", points 3-4) and this task's own
 * guidance, phase is instead derived from the two explicit boundary
 * events, with everything else falling in the range between them:
 *
 *   Action === "halftime_finalised"          -> HT  (exactly this one record)
 *   Action === "game_finalised" / StatusId 100 -> FINAL (exactly this one record)
 *   any record strictly BETWEEN those two     -> H2
 *   any record strictly BEFORE halftime        -> H1 once StatusId first
 *                                                  reaches 2 (kickoff), else PRE
 *
 * No ABANDONED signal was observed in this fixture (it finished in
 * regulation); an Action containing "abandon" is treated as a best-effort,
 * UNVERIFIED heuristic for that case since no real example exists to check
 * it against.
 */
function mapCapturedPhase(
  record: RawCapturedScoreRecord,
  state: CapturedScoreCarryState
): MatchPhase {
  if (record.Action === "game_finalised" || record.StatusId === 100) {
    state.stage = "FINAL";
    return "FINAL";
  }
  if (record.Action === "halftime_finalised") {
    // This record itself is HT; state.stage flips to H2 so every
    // subsequent record (not this one) reports H2 until FINAL.
    state.stage = "H2";
    return "HT";
  }
  if (state.stage === "FINAL") return "FINAL";
  if (state.stage === "H2") return "H2";

  if (String(record.Action).toLowerCase().includes("abandon")) {
    return "ABANDONED"; // heuristic — unverified against a real example
  }

  if (record.StatusId !== undefined) state.lastStatusId = record.StatusId;
  return state.lastStatusId === 2 ? "H1" : "PRE";
}

/** Presence-not-zero goal read: an absent `Goals` key means 0, per the README. */
function goalsOf(participant: RawCapturedParticipantScore | undefined): number {
  return participant?.Total?.Goals ?? 0;
}

/**
 * Normalize one real captured score record into a ScoreUpdate, threading
 * `state` (phase + goal carry-forward) across the FULL ordered stream.
 *
 * `rawJson` must be the exact raw JSON this record was captured as (here:
 * `JSON.stringify(record)` over the parsed SSE-frame payload — see
 * fixtures/captured/README.md point 1 on the SSE-frame response format,
 * already unwrapped by scripts/txline/capture.ts at capture time).
 */
export function normalizeCapturedScoreUpdate(
  fixtureId: string,
  record: RawCapturedScoreRecord,
  rawJson: string,
  state: CapturedScoreCarryState
): ScoreUpdate {
  const phase = mapCapturedPhase(record, state);

  if (record.Score) {
    state.lastParticipant1Goals = goalsOf(record.Score.Participant1);
    state.lastParticipant2Goals = goalsOf(record.Score.Participant2);
  }

  // At FINAL specifically, prefer Stats["1"]/Stats["2"] over the carried
  // Score total — per the README, Stats is the authoritative settlement
  // source (and what the stat-validation proof actually proves), whereas
  // Score's running total is known to lag Stats mid-match on this fixture.
  // They agree for this fixture (both 0-2); this preference matters for
  // correctness in general, not just for this specific replay.
  let participant1Goals = state.lastParticipant1Goals;
  let participant2Goals = state.lastParticipant2Goals;
  if (phase === "FINAL" && record.Stats) {
    if (record.Stats["1"] !== undefined) participant1Goals = record.Stats["1"];
    if (record.Stats["2"] !== undefined) participant2Goals = record.Stats["2"];
  }

  return {
    fixtureId,
    sequence: record.Seq,
    observedAt: new Date(record.Ts).toISOString(),
    phase,
    participant1Goals,
    participant2Goals,
    action: record.Action,
    rawPayloadHash: hashRawPayload(rawJson),
  };
}

/** Raw captured odds record shape (fixtures/captured/odds.json `response[]`). */
export interface RawCapturedOddsRecord {
  FixtureId: number;
  Ts: number;
  SuperOddsType: string;
  MarketParameters: string | null;
  PriceNames: string[] | null;
  Pct: string[] | null;
}

/**
 * Normalize the real captured odds snapshot into zero or more
 * OddsObservations, one per OVERUNDER_PARTICIPANT_GOALS line found (this
 * fixture's snapshot has five: lines 2, 2.25, 2.5, 2.75, 3 — see
 * fixtures/captured/README.md "Odds-replayability finding").
 *
 * `rawJsons[i]` must be the exact raw JSON `records[i]` was captured as.
 */
export function normalizeCapturedOddsObservations(
  records: RawCapturedOddsRecord[],
  rawJsons: string[]
): OddsObservation[] {
  const observations: OddsObservation[] = [];

  records.forEach((record, i) => {
    if (record.SuperOddsType !== "OVERUNDER_PARTICIPANT_GOALS") return;
    if (typeof record.MarketParameters !== "string") return;

    // Bare string "line=2.5", not a { line: 2.5 } object — per README point 7.
    const match = /^line=(-?[0-9.]+)$/.exec(record.MarketParameters);
    if (!match) return;
    const line = Number(match[1]);
    if (!Number.isFinite(line)) return;

    const priceNames = record.PriceNames ?? [];
    const pct = record.Pct ?? [];
    const overIndex = priceNames.indexOf("over");
    const underIndex = priceNames.indexOf("under");
    if (overIndex === -1 || underIndex === -1) return;

    // Pct entries are strings and are sometimes the literal "NA" for
    // thinly-quoted lines with no de-margined price yet — Number("NA") is
    // NaN, so those lines are correctly skipped rather than fabricated.
    const overImpliedPct = Number(pct[overIndex]);
    const underImpliedPct = Number(pct[underIndex]);
    if (!Number.isFinite(overImpliedPct) || !Number.isFinite(underImpliedPct)) {
      return;
    }

    observations.push({
      fixtureId: String(record.FixtureId),
      observedAt: new Date(record.Ts).toISOString(),
      totalsLine: line,
      overImpliedPct,
      underImpliedPct,
      rawPayloadHash: hashRawPayload(rawJsons[i]),
    });
  });

  return observations;
}
