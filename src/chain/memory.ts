import type {
  ChainClient,
  ChainMarket,
  TxLineStatValidationResponse,
} from "./types.ts";

/**
 * In-memory ChainClient implementation used by engine smoke tests and mock
 * demo mode (`pnpm demo:mock`). Enforces the same status-transition rules as
 * the on-chain program (CONTRACTS.md section 2):
 *
 *   Open -> Locked
 *   Locked -> Settled
 *   Open -> Void
 *   Locked -> Void
 *
 * No regression or re-settlement. Addresses and transaction signatures are
 * deterministic fabrications, clearly prefixed "mem-" so nothing downstream
 * can mistake them for real Solana addresses/signatures.
 */
export class InMemoryChainClient implements ChainClient {
  readonly simulatesProofs = true;
  private market: ChainMarket | undefined;
  private readonly positions = new Map<
    "A" | "B",
    {
      positionAddress: string;
      tx: string;
      prediction: "YES" | "NO";
      claimed: boolean;
    }
  >();
  private counter = 0;
  private fixtureId: string | undefined;
  private openingSequence: number | undefined;

  private nextId(label: string): string {
    this.counter += 1;
    return `mem-${label}-${this.counter}`;
  }

  private requireMarket(action: string): ChainMarket {
    if (!this.market) {
      throw new Error(
        `InMemoryChainClient: cannot ${action}, no market exists`
      );
    }
    return this.market;
  }

  async createMarket(args: {
    fixtureId: string;
    threshold: number;
    oddsDerived: boolean;
    openingSequence: number;
    halftimeParticipant1Goals: number;
    halftimeParticipant2Goals: number;
    openingPayloadHash: string;
    stakeLamports: number;
    requiresProof: boolean;
  }): Promise<ChainMarket> {
    if (this.market) {
      throw new Error(
        "InMemoryChainClient: cannot createMarket, a market already exists (memory mode is single-fixture)"
      );
    }
    this.fixtureId = args.fixtureId;
    this.openingSequence = args.openingSequence;

    const address = `mem-market-${args.fixtureId}-${args.openingSequence}`;
    const tx = this.nextId("tx-create");
    this.market = {
      address,
      status: "open",
      stakeLamports: args.stakeLamports,
      potLamports: 0,
      txs: { create: tx },
    };
    return { ...this.market };
  }

  async predict(
    wallet: "A" | "B",
    prediction: "YES" | "NO"
  ): Promise<{ positionAddress: string; tx: string }> {
    const market = this.requireMarket("predict");
    if (market.status !== "open") {
      throw new Error(
        `InMemoryChainClient: cannot predict, market status is "${market.status}" (expected "open")`
      );
    }
    if (this.positions.has(wallet)) {
      throw new Error(
        `InMemoryChainClient: wallet "${wallet}" already has a position (one position per wallet, PDA init semantics)`
      );
    }

    const positionAddress = `mem-position-${market.address}-${wallet}`;
    const tx = this.nextId(`tx-predict-${wallet}-${prediction.toLowerCase()}`);
    this.positions.set(wallet, {
      positionAddress,
      tx,
      prediction,
      claimed: false,
    });
    this.market = {
      ...market,
      potLamports: market.potLamports + market.stakeLamports,
    };
    return { positionAddress, tx };
  }

  /**
   * Mirrors the program's claim rule (CONTRACTS.md "Stakes (v1.3)"): winner
   * share = pot / winner_count on Settled; stake refund on Void or when no
   * position picked the settled outcome; losers of a settled market with
   * winners cannot claim; one claim per position.
   */
  async claim(
    wallet: "A" | "B"
  ): Promise<{ tx: string; payoutLamports: number }> {
    const market = this.requireMarket("claim");
    if (market.status !== "settled" && market.status !== "void") {
      throw new Error(
        `InMemoryChainClient: cannot claim, market status is "${market.status}"`
      );
    }
    const position = this.positions.get(wallet);
    if (!position) {
      throw new Error(
        `InMemoryChainClient: wallet "${wallet}" has no position`
      );
    }
    if (position.claimed) {
      throw new Error(
        `InMemoryChainClient: wallet "${wallet}" already claimed`
      );
    }
    const winnerCount = [...this.positions.values()].filter(
      (p) => p.prediction === market.outcome
    ).length;
    let payoutLamports: number;
    if (market.status === "void" || winnerCount === 0) {
      payoutLamports = market.stakeLamports;
    } else if (position.prediction === market.outcome) {
      payoutLamports = Math.floor(market.potLamports / winnerCount);
    } else {
      throw new Error(
        `InMemoryChainClient: wallet "${wallet}" predicted ${position.prediction}, nothing to claim`
      );
    }
    position.claimed = true;
    const tx = this.nextId(`tx-claim-${wallet}`);
    return { tx, payoutLamports };
  }

  async lockMarket(): Promise<{ tx: string }> {
    const market = this.requireMarket("lockMarket");
    if (market.status !== "open") {
      throw new Error(
        `InMemoryChainClient: cannot lock, market status is "${market.status}" (expected "open")`
      );
    }
    const tx = this.nextId("tx-lock");
    this.market = {
      ...market,
      status: "locked",
      txs: { ...market.txs, lock: tx },
    };
    return { tx };
  }

  async settleMarket(args: {
    outcome: "YES" | "NO";
    settlementSequence: number;
    settlementProofHash: string;
  }): Promise<{ tx: string }> {
    const market = this.requireMarket("settleMarket");
    if (market.status !== "locked") {
      throw new Error(
        `InMemoryChainClient: cannot settle, market status is "${market.status}" (expected "locked")`
      );
    }
    const tx = this.nextId("tx-settle");
    this.market = {
      ...market,
      status: "settled",
      outcome: args.outcome,
      txs: { ...market.txs, settle: tx },
    };
    return { tx };
  }

  /**
   * Simulated proof settlement: memory mode has no oracle to CPI into, so
   * this only mimics the real client's shape (same transition rules as
   * settleMarket, distinct tx prefix so the timeline shows which path ran).
   */
  async settleMarketWithProof(args: {
    outcome: "YES" | "NO";
    proof: TxLineStatValidationResponse;
  }): Promise<{ tx: string }> {
    const market = this.requireMarket("settleMarketWithProof");
    if (market.status !== "locked") {
      throw new Error(
        `InMemoryChainClient: cannot settle, market status is "${market.status}" (expected "locked")`
      );
    }
    const tx = this.nextId("tx-settle-proof-simulated");
    this.market = {
      ...market,
      status: "settled",
      outcome: args.outcome,
      txs: { ...market.txs, settle: tx },
    };
    return { tx };
  }

  async voidMarket(): Promise<{ tx: string }> {
    const market = this.requireMarket("voidMarket");
    if (market.status !== "open" && market.status !== "locked") {
      throw new Error(
        `InMemoryChainClient: cannot void, market status is "${market.status}" (expected "open" or "locked")`
      );
    }
    const tx = this.nextId("tx-void");
    this.market = {
      ...market,
      status: "void",
      outcome: "VOID",
      txs: { ...market.txs, void: tx },
    };
    return { tx };
  }

  async getMarket(): Promise<ChainMarket | null> {
    return this.market ? { ...this.market } : null;
  }

  /** Wallet -> {positionAddress, tx} recorded so far (memory-mode only helper). */
  getPositions(): ReadonlyMap<
    "A" | "B",
    { positionAddress: string; tx: string }
  > {
    return this.positions;
  }
}
