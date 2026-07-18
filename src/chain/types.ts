/**
 * ChainClient interface — CONTRACTS.md section 3, verbatim.
 *
 * The keeper never imports Anchor directly; it talks through this interface.
 * src/chain/memory.ts provides InMemoryChainClient (engine smoke tests and
 * mock demo mode). src/chain/anchor.ts (integration step, not part of this
 * build) would implement it against the deployed program.
 */

/**
 * Raw shape of TxLINE's `GET /scores/stat-validation` response (captured
 * verbatim in fixtures/captured/proofs.json — see its README). Pure data,
 * shared by the anchor client (which transforms it into the on-chain
 * StatValidationInput) and the keeper (which passes it through opaquely).
 */
export interface TxLineProofNode {
  hash: number[];
  isRightSibling: boolean;
}

export interface TxLineStatValidationResponse {
  ts: number;
  statsToProve: Array<{ key: number; value: number; period: number }>;
  eventStatRoot: number[];
  summary: {
    fixtureId: number;
    updateStats: {
      updateCount: number;
      minTimestamp: number;
      maxTimestamp: number;
    };
    eventStatsSubTreeRoot: number[];
  };
  statProofs: TxLineProofNode[][];
  subTreeProof: TxLineProofNode[];
  mainTreeProof: TxLineProofNode[];
}

export interface ChainMarket {
  address: string; // base58
  status: "open" | "locked" | "settled" | "void";
  outcome?: "YES" | "NO" | "VOID";
  /** Fixed stake per position (lamports), set at market creation. */
  stakeLamports: number;
  /** Total staked so far (lamports) — stake * number of positions. */
  potLamports: number;
  txs: { create?: string; lock?: string; settle?: string; void?: string };
}

export interface ChainClient {
  /**
   * True when this client cannot perform real proof validation and only
   * simulates it (memory mode). The keeper words the verification result
   * accordingly — "validated on-chain" claims are reserved for real CPIs.
   */
  readonly simulatesProofs?: boolean;
  createMarket(args: {
    fixtureId: string;
    threshold: number;
    oddsDerived: boolean;
    openingSequence: number;
    halftimeParticipant1Goals: number;
    halftimeParticipant2Goals: number;
    openingPayloadHash: string; // sha256 hex
    stakeLamports: number; // fixed stake per position (keeper-chosen)
    requiresProof: boolean; // true when a TxLINE proof exists for the fixture
  }): Promise<ChainMarket>;
  predict(
    wallet: "A" | "B",
    prediction: "YES" | "NO"
  ): Promise<{ positionAddress: string; tx: string }>;
  /**
   * Claim the wallet's payout after settlement (winner share, or refund on
   * void / zero-winner markets). Permissionless crank on-chain; funds go to
   * the position's recorded user regardless of who cranks.
   */
  claim(wallet: "A" | "B"): Promise<{ tx: string; payoutLamports: number }>;
  lockMarket(): Promise<{ tx: string }>;
  settleMarket(args: {
    outcome: "YES" | "NO";
    settlementSequence: number;
    settlementProofHash: string;
  }): Promise<{ tx: string }>;
  /**
   * Trustless settlement: prove the claimed outcome on-chain via txoracle's
   * validate_stat_v2 (CPI). Optional — clients that can't (or shouldn't)
   * prove fall back to settleMarket, and the keeper labels the settlement
   * accordingly. The memory client simulates it.
   */
  settleMarketWithProof?(args: {
    outcome: "YES" | "NO";
    proof: TxLineStatValidationResponse;
  }): Promise<{ tx: string }>;
  voidMarket(): Promise<{ tx: string }>;
  getMarket(): Promise<ChainMarket | null>;
}
