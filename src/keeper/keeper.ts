import { EventEmitter } from "node:events";
import type { OddsObservation, ScoreUpdate } from "../txodds/types.ts";
import { evaluateTrigger } from "../engine/trigger.ts";
import { STAKE_LAMPORTS } from "../engine/config.ts";
import {
  selectThreshold,
  type ThresholdSelection,
} from "../engine/threshold.ts";
import type {
  ChainClient,
  ChainMarket,
  TxLineStatValidationResponse,
} from "../chain/types.ts";

export interface TimelineEvent {
  at: string;
  message: string;
}

export interface PositionRecord {
  wallet: "A" | "B";
  address: string;
  prediction: "YES" | "NO";
  tx: string;
  claimed: boolean;
  payoutLamports?: number;
  claimTx?: string;
}

export interface VerificationResult {
  validated: boolean;
  summary: string;
  tx?: string;
}

export interface KeeperState {
  lastProcessedSequence: number;
  trigger: { fired: boolean; firedAtSequence?: number };
  threshold?: ThresholdSelection;
  market?: ChainMarket;
  halftimeParticipant1Goals?: number;
  halftimeParticipant2Goals?: number;
  openingSequence?: number;
  lockedAtSequence?: number;
  positions: PositionRecord[];
  verification?: VerificationResult;
  winners: string[];
  timeline: TimelineEvent[];
}

function initialState(): KeeperState {
  return {
    lastProcessedSequence: 0,
    trigger: { fired: false },
    positions: [],
    winners: [],
    timeline: [],
  };
}

/**
 * Keeper state machine (MATCHPULSE_SPEC.md "Deterministic opportunity rule" /
 * "Market timing" / "Settlement rule"):
 *
 *   HT update, trigger conditions met -> select threshold -> createMarket
 *   first H2 update -> lockMarket
 *   FINAL update -> compute outcome (finalTotal >= N ? YES : NO) -> settleMarket
 *   ABANDONED update -> voidMarket
 *
 * Consumes normalized ScoreUpdates one at a time via handleUpdate(); talks to
 * chain state only through the injected ChainClient (never Anchor directly).
 * Emits "change" whenever KeeperState mutates, so the server can push a
 * fresh DemoState snapshot.
 */
export class Keeper extends EventEmitter {
  private readonly chain: ChainClient;
  private readonly oddsObservations: OddsObservation[];
  private readonly settlementProof: TxLineStatValidationResponse | undefined;
  private state: KeeperState = initialState();

  constructor(
    chain: ChainClient,
    oddsObservations: OddsObservation[],
    settlementProof?: TxLineStatValidationResponse
  ) {
    super();
    this.chain = chain;
    this.oddsObservations = oddsObservations;
    this.settlementProof = settlementProof;
  }

  getState(): KeeperState {
    // Shallow-ish defensive copy so callers can't mutate internal state.
    return {
      ...this.state,
      trigger: { ...this.state.trigger },
      threshold: this.state.threshold ? { ...this.state.threshold } : undefined,
      market: this.state.market
        ? { ...this.state.market, txs: { ...this.state.market.txs } }
        : undefined,
      positions: [...this.state.positions],
      timeline: [...this.state.timeline],
      winners: [...this.state.winners],
    };
  }

  reset(): void {
    this.state = initialState();
    this.emit("change");
  }

  private log(message: string): void {
    this.state.timeline.push({ at: new Date().toISOString(), message });
  }

  /** Public timeline entry — the server uses this to surface command failures. */
  note(message: string): void {
    this.log(message);
    this.emit("change");
  }

  async handleUpdate(update: ScoreUpdate): Promise<void> {
    const marketExists = this.state.market !== undefined;
    const halftimeTotal = update.participant1Goals + update.participant2Goals;

    if (!this.state.trigger.fired) {
      const fires = evaluateTrigger(update, {
        lastProcessedSequence: this.state.lastProcessedSequence,
        marketExists,
      });
      if (fires) {
        await this.guarded("Market creation", () =>
          this.fireTriggerAndCreateMarket(update, halftimeTotal)
        );
      }
    }

    if (
      update.phase === "H2" &&
      this.state.market &&
      this.state.market.status === "open" &&
      this.state.lockedAtSequence === undefined
    ) {
      await this.guarded("Market lock", () => this.lockMarket(update));
    }

    if (
      update.phase === "FINAL" &&
      this.state.market &&
      this.state.market.status === "locked"
    ) {
      await this.guarded("Settlement", () => this.settleFromFinal(update));
    } else if (
      update.phase === "ABANDONED" &&
      this.state.market &&
      (this.state.market.status === "open" ||
        this.state.market.status === "locked")
    ) {
      await this.guarded("Void", () => this.voidFromAbandonment());
    }

    this.state.lastProcessedSequence = update.sequence;
    this.emit("change");
  }

  /**
   * Chain actions can fail for reasons the demo operator must see in the UI
   * (e.g. re-running against a validator where the Market PDA already exists
   * — one market per fixture, so a re-run needs a validator reset). Surface
   * the failure in the timeline instead of only on the console, and don't
   * let it kill update processing.
   */
  private async guarded(label: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.log(`${label} FAILED: ${message}`);
      // eslint-disable-next-line no-console
      console.error(`Keeper: ${label} failed:`, err);
    }
  }

  private async fireTriggerAndCreateMarket(
    update: ScoreUpdate,
    halftimeTotal: number
  ): Promise<void> {
    this.state.trigger = { fired: true, firedAtSequence: update.sequence };
    this.log(
      `Halftime trigger fired at sequence ${update.sequence} (score ${update.participant1Goals}-${update.participant2Goals})`
    );

    const selection = selectThreshold(this.oddsObservations, halftimeTotal);
    this.state.threshold = selection;
    this.log(
      selection.oddsDerived
        ? `Threshold selected: N=${selection.n} (odds-derived, line ${selection.oddsLine}, over-implied ${selection.overImpliedPct}%)`
        : `Threshold selected: N=${selection.n} (fallback: halftimeTotal + 2)`
    );

    const chainMarket = await this.chain.createMarket({
      fixtureId: update.fixtureId,
      threshold: selection.n,
      oddsDerived: selection.oddsDerived,
      openingSequence: update.sequence,
      halftimeParticipant1Goals: update.participant1Goals,
      halftimeParticipant2Goals: update.participant2Goals,
      openingPayloadHash: update.rawPayloadHash,
      stakeLamports: STAKE_LAMPORTS,
      // A market with a proof on hand is pinned to proof-only settlement:
      // the program rejects the authority fallback for it (ProofRequired).
      requiresProof: this.settlementProof !== undefined,
    });

    this.state.market = chainMarket;
    this.state.halftimeParticipant1Goals = update.participant1Goals;
    this.state.halftimeParticipant2Goals = update.participant2Goals;
    this.state.openingSequence = update.sequence;
    this.log(
      `Market created at ${chainMarket.address} (tx ${chainMarket.txs.create})`
    );
  }

  private async lockMarket(update: ScoreUpdate): Promise<void> {
    const { tx } = await this.chain.lockMarket();
    const market = this.state.market!;
    this.state.market = {
      ...market,
      status: "locked",
      txs: { ...market.txs, lock: tx },
    };
    this.state.lockedAtSequence = update.sequence;
    this.log(
      `Market locked at second-half kickoff, sequence ${update.sequence} (tx ${tx})`
    );
  }

  private async settleFromFinal(update: ScoreUpdate): Promise<void> {
    const finalTotal = update.participant1Goals + update.participant2Goals;
    const n = this.state.threshold!.n;
    const outcome: "YES" | "NO" = finalTotal >= n ? "YES" : "NO";

    this.log(
      `Final record received (sequence ${update.sequence}): total ${finalTotal} vs N=${n} -> ${outcome}`
    );

    // Prefer trustless settlement: prove the outcome on-chain via txoracle's
    // validate_stat_v2 CPI when we hold a proof and the chain client supports
    // it. No silent fallback — if the proof path fails, guarded() surfaces it
    // in the timeline rather than quietly settling on keeper authority.
    const proofPath =
      this.settlementProof !== undefined &&
      this.chain.settleMarketWithProof !== undefined;

    let tx: string;
    let verificationSummary: string;
    if (proofPath) {
      ({ tx } = await this.chain.settleMarketWithProof!({
        outcome,
        proof: this.settlementProof!,
      }));
      if (this.chain.simulatesProofs) {
        verificationSummary = `SIMULATED proof validation (memory mode — no real CPI): total ${finalTotal} vs threshold ${n} -> ${outcome}`;
        this.log("Settled via SIMULATED proof validation (memory mode)");
      } else {
        verificationSummary = `txoracle validate_stat_v2 CPI proved goal stats (keys 1,2) against Solana-anchored root: total ${finalTotal} vs threshold ${n} -> ${outcome}`;
        this.log("Settled via on-chain TxLINE proof (validate_stat_v2 CPI)");
      }
    } else {
      ({ tx } = await this.chain.settleMarket({
        outcome,
        settlementSequence: update.sequence,
        settlementProofHash: update.rawPayloadHash,
      }));
      verificationSummary = `TxLINE final total ${finalTotal} vs threshold ${n} -> ${outcome} (keeper-submitted outcome; no on-chain proof for this fixture)`;
    }

    const market = this.state.market!;
    this.state.market = {
      ...market,
      status: "settled",
      outcome,
      txs: { ...market.txs, settle: tx },
    };
    this.state.verification = {
      validated: true,
      summary: verificationSummary,
      tx,
    };
    this.state.winners = this.computeWinners(outcome);
    this.log(
      `Market settled: ${outcome} (tx ${tx}); winners: ${
        this.state.winners.join(", ") || "none"
      }`
    );
  }

  private async voidFromAbandonment(): Promise<void> {
    const { tx } = await this.chain.voidMarket();
    const market = this.state.market!;
    this.state.market = {
      ...market,
      status: "void",
      outcome: "VOID",
      txs: { ...market.txs, void: tx },
    };
    this.state.verification = {
      validated: false,
      summary:
        "Fixture abandoned/cancelled — no valid final TxLINE proof; market voided",
      tx,
    };
    this.state.winners = [];
    this.log(`Market voided due to abandonment (tx ${tx})`);
  }

  private computeWinners(outcome: "YES" | "NO"): string[] {
    return this.state.positions
      .filter((p) => p.prediction === outcome)
      .map((p) => p.wallet);
  }

  async predict(wallet: "A" | "B", prediction: "YES" | "NO"): Promise<void> {
    if (!this.state.market) {
      throw new Error("Keeper: cannot predict, no market has been created yet");
    }
    const { positionAddress, tx } = await this.chain.predict(
      wallet,
      prediction
    );
    this.state.positions.push({
      wallet,
      address: positionAddress,
      prediction,
      tx,
      claimed: false,
    });
    this.log(
      `Wallet ${wallet} staked ${
        STAKE_LAMPORTS / 1e9
      } SOL on ${prediction} (position ${positionAddress}, tx ${tx})`
    );
    this.emit("change");
  }

  /** Claims the wallet's payout (winner share or refund) after settlement. */
  async claim(wallet: "A" | "B"): Promise<void> {
    const position = this.state.positions.find((p) => p.wallet === wallet);
    if (!position) {
      throw new Error(`Keeper: wallet ${wallet} has no position to claim`);
    }
    if (position.claimed) {
      throw new Error(`Keeper: wallet ${wallet} already claimed`);
    }
    const { tx, payoutLamports } = await this.chain.claim(wallet);
    position.claimed = true;
    position.payoutLamports = payoutLamports;
    position.claimTx = tx;
    this.log(`Wallet ${wallet} claimed ${payoutLamports / 1e9} SOL (tx ${tx})`);
    this.emit("change");
  }
}
