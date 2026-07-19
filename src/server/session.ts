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
import type { DemoState, MatchEvent } from "./types.ts";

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
  private events: MatchEvent[] = [];
  private previousUpdate: ScoreUpdate | undefined;
  private firstH1AtMs: number | undefined;
  private firstH2AtMs: number | undefined;
  private secondHalfResumeAtMs: number | undefined;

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

  /**
   * Derived match minute for an update, from the real captured timestamps:
   * elapsed wall time since the first H1 record (first half) or since the
   * first H2 record + 45 (second half). Real stoppage time means values can
   * exceed 45/90 — the UI renders those as 45+' / 90+'.
   */
  private matchMinute(update: ScoreUpdate): number | undefined {
    const t = Date.parse(update.observedAt);
    if (Number.isNaN(t)) return undefined;
    if (update.phase === "H1") {
      if (this.firstH1AtMs === undefined) this.firstH1AtMs = t;
      return 1 + Math.floor((t - this.firstH1AtMs) / 60_000);
    }
    if (update.phase === "HT") return 45;
    if (update.phase === "H2") {
      if (this.firstH2AtMs === undefined) this.firstH2AtMs = t;
      return 46 + Math.floor((t - this.firstH2AtMs) / 60_000);
    }
    if (update.phase === "FINAL") return 90;
    return undefined;
  }

  /** Plain-English labels for the spectator event feed, keyed by the
   * normalized `action` label. Actions not listed here (possession churn,
   * throw-ins, comments...) are deliberately not shown. */
  private static readonly ACTION_EVENTS: Record<
    string,
    { kind: MatchEvent["kind"]; label: string }
  > = {
    shot: { kind: "chance", label: "Shot on goal" },
    corner: { kind: "chance", label: "Corner" },
    free_kick: { kind: "info", label: "Free kick" },
    high_danger_possession: { kind: "chance", label: "Dangerous attack" },
    yellow_card: { kind: "card", label: "Yellow card" },
    red_card: { kind: "card", label: "Red card" },
    substitution: { kind: "info", label: "Substitution" },
    injury: { kind: "info", label: "Injury — play stopped" },
    penalty: { kind: "chance", label: "Penalty!" },
    var: { kind: "var", label: "VAR review under way" },
    additional_time: { kind: "info", label: "Added time signalled" },
  };

  private static readonly PHASE_EVENTS: Partial<
    Record<ScoreUpdate["phase"], string>
  > = {
    H1: "Kick-off — first half under way",
    HT: "Halftime — the whistle blows",
    H2: "Second half under way",
    FINAL: "Full-time whistle",
  };

  private pushEvent(
    update: ScoreUpdate,
    kind: MatchEvent["kind"],
    label: string,
    minute: number | undefined
  ): void {
    this.events.push({
      sequence: update.sequence,
      minute,
      phase: update.phase,
      kind,
      label,
    });
    if (this.events.length > 40) this.events.splice(0, this.events.length - 40);
  }

  private latestMinute: number | undefined;

  /** Derive spectator feed entries from one update (vs. the previous one). */
  private recordEvents(update: ScoreUpdate): void {
    const prev = this.previousUpdate;
    this.previousUpdate = update;
    const minute = this.matchMinute(update);
    this.latestMinute = minute;

    if (prev?.phase !== update.phase) {
      const label = Session.PHASE_EVENTS[update.phase];
      if (label) this.pushEvent(update, "phase", label, minute);
    }

    const prevTotal = prev
      ? prev.participant1Goals + prev.participant2Goals
      : 0;
    const total = update.participant1Goals + update.participant2Goals;
    if (total > prevTotal) {
      const scorer =
        update.participant1Goals > (prev?.participant1Goals ?? 0)
          ? this.fixture.participant1
          : this.fixture.participant2;
      this.pushEvent(
        update,
        "goal",
        `GOAL — ${scorer} (${update.participant1Goals}-${update.participant2Goals})`,
        minute
      );
    } else if (total < prevTotal) {
      this.pushEvent(
        update,
        "var",
        `Goal disallowed after VAR review (${update.participant1Goals}-${update.participant2Goals})`,
        minute
      );
    }

    const mapped = Session.ACTION_EVENTS[update.action];
    if (mapped) this.pushEvent(update, mapped.kind, mapped.label, minute);
  }

  private wireReplay(): void {
    this.replay.on("update", (update: ScoreUpdate) => {
      this.latestUpdate = update;
      this.recordEvents(update);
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
    this.secondHalfResumeAtMs = undefined;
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
    this.events = [];
    this.previousUpdate = undefined;
    this.firstH1AtMs = undefined;
    this.firstH2AtMs = undefined;
    this.latestMinute = undefined;
    this.secondHalfResumeAtMs = undefined;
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
    // Both demo wallets are in — announce a visible countdown (the UI
    // renders it from secondHalfResumeAtMs), then resume the second half.
    if (this.keeper.getState().positions.length >= 2) {
      const countdownMs = 5000;
      this.secondHalfResumeAtMs = Date.now() + countdownMs;
      setTimeout(() => this.continueSecondHalf(), countdownMs);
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
        minute: this.latestMinute,
        participant1Goals: this.latestUpdate?.participant1Goals ?? 0,
        participant2Goals: this.latestUpdate?.participant2Goals ?? 0,
      },
      events: [...this.events],
      secondHalfResumeAtMs: this.secondHalfResumeAtMs,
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
