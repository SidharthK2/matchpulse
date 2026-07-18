/**
 * ChainClient interface — CONTRACTS.md section 3, verbatim.
 *
 * The keeper never imports Anchor directly; it talks through this interface.
 * src/chain/memory.ts provides InMemoryChainClient (engine smoke tests and
 * mock demo mode). src/chain/anchor.ts (integration step, not part of this
 * build) would implement it against the deployed program.
 */

export interface ChainMarket {
  address: string; // base58
  status: "open" | "locked" | "settled" | "void";
  outcome?: "YES" | "NO" | "VOID";
  txs: { create?: string; lock?: string; settle?: string; void?: string };
}

export interface ChainClient {
  createMarket(args: {
    fixtureId: string;
    threshold: number;
    oddsDerived: boolean;
    openingSequence: number;
    halftimeParticipant1Goals: number;
    halftimeParticipant2Goals: number;
    openingPayloadHash: string; // sha256 hex
  }): Promise<ChainMarket>;
  predict(
    wallet: "A" | "B",
    prediction: "YES" | "NO"
  ): Promise<{ positionAddress: string; tx: string }>;
  lockMarket(): Promise<{ tx: string }>;
  settleMarket(args: {
    outcome: "YES" | "NO";
    settlementSequence: number;
    settlementProofHash: string;
  }): Promise<{ tx: string }>;
  voidMarket(): Promise<{ tx: string }>;
  getMarket(): Promise<ChainMarket | null>;
}
