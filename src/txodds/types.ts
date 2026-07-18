/**
 * INTERNAL normalized model — this is OUR shape, NOT the TxODDS schema.
 *
 * TxODDS payload structure, field names, auth, and transport are unknown
 * until the official hackathon documentation is available.
 *
 * TODO(hackathon): replace/extend once official TxODDS docs are in hand:
 *   - real field names + types of the feed payload
 *   - transport (REST poll / stream / websocket) and event framing
 *   - auth scheme
 */
export interface NormalizedMatchUpdate {
  externalMatchId: string;
  sequence: number;
  observedAt: string; // ISO-8601
  status:
    | "scheduled"
    | "live"
    | "provisional"
    | "verified"
    | "settled"
    | "disputed";
  homeScore?: number;
  awayScore?: number;
  /** sha256 hex of the exact raw payload bytes this update was derived from. */
  rawPayloadHash: string;
}

/** On-chain status codes used by the settlement guard program. */
export const ON_CHAIN_STATUS = {
  scheduled: 0,
  live: 1,
  provisional: 2,
  verified: 3,
  settled: 4,
  disputed: 5,
} as const satisfies Record<NormalizedMatchUpdate["status"], number>;
