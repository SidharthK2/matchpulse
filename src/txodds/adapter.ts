import { createHash } from "node:crypto";
import type { NormalizedMatchUpdate } from "./types.ts";
import { ON_CHAIN_STATUS } from "./types.ts";

/**
 * Adapter boundary between the (unknown) TxODDS feed and our internal model.
 *
 * Everything in here that touches the raw payload shape is provisional and
 * must be rewritten against the official TxODDS documentation.
 */

/** Deterministic sha256 over the exact raw payload string. */
export function hashRawPayload(rawJson: string): string {
  return createHash("sha256").update(rawJson, "utf8").digest("hex");
}

/** Hex hash → 32-byte array, the shape `update_settlement` expects on-chain. */
export function hashToResultHashBytes(hexHash: string): number[] {
  const bytes = Buffer.from(hexHash, "hex");
  if (bytes.length !== 32) {
    throw new Error(`expected 32-byte hash, got ${bytes.length} bytes`);
  }
  return Array.from(bytes);
}

/**
 * Normalize one raw feed message into our internal model.
 *
 * TODO(hackathon): this currently parses OUR OWN mock fixture shape
 * (see fixtures/mock-match-update.json). Replace the field access below
 * with the real TxODDS payload shape from the official docs.
 */
export function normalizeMatchUpdate(
  raw: unknown,
  rawJson: string
): NormalizedMatchUpdate {
  const r = raw as Record<string, unknown>;

  const status = String(r.state ?? "scheduled");
  if (!(status in ON_CHAIN_STATUS)) {
    throw new Error(`unmapped feed status: ${status}`);
  }

  const score = (r.score ?? {}) as Record<string, unknown>;

  return {
    externalMatchId: String(r.matchId ?? ""),
    sequence: Number(r.sequence ?? 0),
    observedAt: String(r.observedAt ?? ""),
    status: status as NormalizedMatchUpdate["status"],
    homeScore: score.home === undefined ? undefined : Number(score.home),
    awayScore: score.away === undefined ? undefined : Number(score.away),
    rawPayloadHash: hashRawPayload(rawJson),
  };
}

/** Map a normalized update to the on-chain status code (0..5). */
export function toOnChainStatus(update: NormalizedMatchUpdate): number {
  return ON_CHAIN_STATUS[update.status];
}
