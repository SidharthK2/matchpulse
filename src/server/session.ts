import { EventEmitter } from "node:events";
import {
  loadMockOdds,
  loadMockReplay,
  type MockReplayVariant,
} from "../txodds/mock.ts";
import {
  loadCapturedOdds,
  loadCapturedProof,
  loadCapturedReplay,
} from "../txodds/captured.ts";
import type { TxLineStatValidationResponse } from "../chain/types.ts";
import { ReplayDriver } from "../engine/replay.ts";
import { Keeper } from "../keeper/keeper.ts";
import type { ChainClient } from "../chain/types.ts";
import type { OddsObservation, ScoreUpdate } from "../txodds/types.ts";
import type { DemoState } from "./types.ts";

/** Which fixture source feeds the replay/odds — CONTRACTS.md section 5 (mock) vs. the real captured TxLINE fixture. */
export type FixtureSource = "mock" | "captured";

export interface SessionOptions {
  /** Factory so each start() gets a fresh ChainClient (memory mode: one market per run). */
  chainClientFactory: () => ChainClient;
  chainMode: "memory" | "anchor";
  cluster?: string;
  /** Defaults to "captured" — the real TxLINE demo fixture (France v Spain). */
  fixtureSource?: FixtureSource;
  mockVariant?: MockReplayVariant;
  /** Milliseconds between emitted replay updates. */
  paceMs?: number;
  /** How long the replay holds at HT after the keeper has reacted, before auto-resuming. */
  htHoldMs?: number;
}

interface LoadedFixture {
  fixtureId: string;
  participant1: string;
  participant2: string;
  updates: ScoreUpdate[];
}

function loadReplay(options: SessionOptions): LoadedFixture {
  return options.fixtureSource === "mock"
    ? loadMockReplay(options.mockVariant)
    : loadCapturedReplay();
}

function loadOdds(options: SessionOptions): OddsObservation[] {
  return options.fixtureSource === "mock" ? loadMockOdds() : loadCapturedOdds();
}

function loadProof(
  options: SessionOptions
): TxLineStatValidationResponse | undefined {
  // Only the captured fixture has a real TxLINE proof; mock mode settles
  // via the keeper-submitted fallback path.
  return options.fixtureSource === "mock" ? undefined : loadCapturedProof();
}

/**
 * Orchestrates one demo run: replay -> keeper -> chain client, per
 * CONTRACTS.md section 4. Wraps the pieces the engine/keeper/chain modules
 * provide into a single object the WS server can drive: start(), predict(),
 * and a "change" event whenever the derived DemoState should be re-pushed.
 */
export class Session extends EventEmitter {
  private readonly options: SessionOptions;
  private readonly fixture: {
    fixtureId: string;
    participant1: string;
    participant2: string;
  };

  private chain: ChainClient;
  private keeper: Keeper;
  private replay: ReplayDriver;
  private latestUpdate: ScoreUpdate | undefined;
  private pendingUpdate: Promise<void> = Promise.resolve();
  private safetyResumeTimer: NodeJS.Timeout | undefined;

  constructor(options: SessionOptions) {
    super();
    this.options = options;

    const { fixtureId, participant1, participant2 } = loadReplay(options);
    this.fixture = { fixtureId, participant1, participant2 };

    this.chain = options.chainClientFactory();
    this.keeper = new Keeper(this.chain, loadOdds(options), loadProof(options));
    this.replay = this.buildReplayDriver();
    this.wireReplay();
  }

  private buildReplayDriver(): ReplayDriver {
    const { updates } = loadReplay(this.options);
    return new ReplayDriver(updates, {
      paceMs: this.options.paceMs,
      pauseAtPhase: "HT",
      autoResumeMs: undefined, // resume is driven explicitly once the keeper reacts (see wireReplay)
    });
  }

  private wireReplay(): void {
    this.replay.on("update", (update: ScoreUpdate) => {
      this.latestUpdate = update;
      // Serialize updates behind the previous one: chain transactions can
      // take longer than the replay pace, and overlapping handleUpdate
      // calls would race on keeper/chain state (duplicate locks etc.).
      this.pendingUpdate = this.pendingUpdate
        .then(() => this.keeper.handleUpdate(update))
        .catch((err) => {
          // eslint-disable-next-line no-console
          console.error("keeper.handleUpdate failed:", err);
        });
      this.emit("change");
    });

    this.replay.on("paused", () => {
      // Halftime pause: hold until positions are in (or an explicit
      // continue / long safety timeout) — a fixed short window is not
      // reliable once real transaction latency is involved.
      void this.pendingUpdate.then(() => {
        this.emit("change");
        this.safetyResumeTimer = setTimeout(
          () => this.continueSecondHalf(),
          this.options.htHoldMs ?? 180_000
        );
      });
    });

    this.replay.on("resumed", () => this.emit("change"));
    this.replay.on("finished", () => this.emit("change"));
  }

  /** Resumes the second half (idempotent — no-op unless paused). */
  continueSecondHalf(): void {
    if (this.safetyResumeTimer) {
      clearTimeout(this.safetyResumeTimer);
      this.safetyResumeTimer = undefined;
    }
    this.replay.resume();
  }

  /** Surface a failed client command in the visible timeline. */
  noteFailure(label: string, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    this.keeper.note(`${label} FAILED: ${message}`);
  }

  /** Starts (or restarts) the demo: fresh chain client, fresh keeper, replay from the top. */
  start(): void {
    // Kill the previous driver first: its "update" handler resolves
    // this.keeper dynamically, so a still-ticking old replay would feed
    // stale updates into the fresh keeper on a mid-run restart.
    if (this.safetyResumeTimer) {
      clearTimeout(this.safetyResumeTimer);
      this.safetyResumeTimer = undefined;
    }
    this.pendingUpdate = Promise.resolve();
    this.replay.stop();
    this.replay.removeAllListeners();
    this.chain = this.options.chainClientFactory();
    this.keeper = new Keeper(
      this.chain,
      loadOdds(this.options),
      loadProof(this.options)
    );
    this.latestUpdate = undefined;
    this.replay = this.buildReplayDriver();
    this.wireReplay();
    this.replay.start();
    this.emit("change");
  }

  async predict(wallet: "A" | "B", prediction: "YES" | "NO"): Promise<void> {
    await this.keeper.predict(wallet, prediction);
    // Both demo wallets are in — give the operator a moment to see the
    // positions land, then resume the second half automatically.
    if (this.keeper.getState().positions.length >= 2) {
      setTimeout(() => this.continueSecondHalf(), 2000);
    }
    this.emit("change");
  }

  async claim(wallet: "A" | "B"): Promise<void> {
    await this.keeper.claim(wallet);
    this.emit("change");
  }

  buildDemoState(): DemoState {
    const keeperState = this.keeper.getState();
    const replayStatus = this.replay.getStatus();

    const state: DemoState = {
      fixture: this.fixture,
      replay: {
        status: replayStatus,
        lastSequence: this.latestUpdate?.sequence ?? 0,
        phase: this.latestUpdate?.phase ?? "PRE",
        participant1Goals: this.latestUpdate?.participant1Goals ?? 0,
        participant2Goals: this.latestUpdate?.participant2Goals ?? 0,
      },
      trigger: { ...keeperState.trigger },
      positions: keeperState.positions.map((p) => ({
        wallet: p.wallet,
        address: p.address,
        prediction: p.prediction,
        tx: p.tx,
        claimed: p.claimed,
        payoutSol:
          p.payoutLamports !== undefined ? p.payoutLamports / 1e9 : undefined,
        claimTx: p.claimTx,
      })),
      winners: [...keeperState.winners],
      timeline: [...keeperState.timeline],
      chainMode: this.options.chainMode,
    };

    if (this.options.cluster) state.cluster = this.options.cluster;

    if (keeperState.threshold) {
      state.threshold = {
        n: keeperState.threshold.n,
        oddsDerived: keeperState.threshold.oddsDerived,
        oddsLine: keeperState.threshold.oddsLine,
        overImpliedPct: keeperState.threshold.overImpliedPct,
      };
    }

    if (keeperState.market && keeperState.threshold) {
      state.market = {
        address: keeperState.market.address,
        status: keeperState.market.status,
        question: `Will the match finish with at least ${keeperState.threshold.n} goals?`,
        outcome: keeperState.market.outcome,
        halftimeParticipant1Goals: keeperState.halftimeParticipant1Goals ?? 0,
        halftimeParticipant2Goals: keeperState.halftimeParticipant2Goals ?? 0,
        openingSequence: keeperState.openingSequence ?? 0,
        stakeSol: keeperState.market.stakeLamports / 1e9,
        // All stakes are equal, so the live pot is stake * positions.
        potSol:
          (keeperState.market.stakeLamports * keeperState.positions.length) /
          1e9,
        txs: { ...keeperState.market.txs },
      };
    }

    if (keeperState.verification) {
      state.verification = { ...keeperState.verification };
    }

    return state;
  }
}
