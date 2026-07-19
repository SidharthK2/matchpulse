// Browser-only judge simulation used by ?mock=1 and the GitHub Pages build.
// It has no server, wallet, RPC connection, or on-chain side effects.
//
// The opening snapshot is deliberately paused at halftime with an open market,
// so a judge can immediately Predict → Continue → Claim. The start command
// always restores this exact snapshot instead of entering an idle state that a
// browser-only demo has no replay engine to advance.
import type { ClientCommand, DemoState } from "./types";

function simulationRef(kind: string): string {
  return `browser-${kind}-${Math.random().toString(36).slice(2, 9)}`;
}

function iso(): string {
  return new Date().toISOString();
}

export function createInitialMockState(): DemoState {
  return {
    fixture: {
      fixtureId: "18237038",
      participant1: "France",
      participant2: "Spain",
    },
    replay: {
      status: "paused",
      lastSequence: 30,
      phase: "HT",
      minute: 45,
      participant1Goals: 0,
      participant2Goals: 1,
    },
    events: [
      {
        sequence: 2,
        minute: 1,
        phase: "H1",
        kind: "phase",
        label: "Kick-off — first half under way",
      },
      {
        sequence: 15,
        minute: 21,
        phase: "H1",
        kind: "goal",
        label: "GOAL — Spain (0-1)",
      },
      {
        sequence: 24,
        minute: 37,
        phase: "H1",
        kind: "chance",
        label: "France shot saved",
      },
      {
        sequence: 30,
        minute: 45,
        phase: "HT",
        kind: "phase",
        label: "Halftime — Spain lead 0-1",
      },
    ],
    trigger: { fired: true, firedAtSequence: 30 },
    threshold: {
      n: 3,
      oddsDerived: true,
      oddsLine: 2.5,
      overImpliedPct: 54,
    },
    market: {
      address: "browser-simulation-market",
      status: "open",
      question: "Will the match finish with at least 3 goals?",
      halftimeParticipant1Goals: 0,
      halftimeParticipant2Goals: 1,
      openingSequence: 30,
      stakeSol: 0.1,
      potSol: 0,
      txs: {},
    },
    positions: [],
    winners: [],
    timeline: [
      {
        at: "2026-07-18T14:00:00Z",
        message: "Browser simulation loaded: France vs Spain.",
      },
      { at: "2026-07-18T14:09:00Z", message: "Spain score (0-1)." },
      { at: "2026-07-18T14:10:00Z", message: "Halftime reached (0-1)." },
      {
        at: "2026-07-18T14:10:01Z",
        message:
          "Trigger fired at sequence 30. Threshold N=3 (demo odds line 2.5).",
      },
      {
        at: "2026-07-18T14:10:02Z",
        message: "Simulated market created and opened.",
      },
    ],
    chainMode: "memory",
  };
}

/** Client-side resolution of the second half, used both when the operator
 * sends {type:"continue"} and (in a real server) after the grace-period/
 * timeout auto-continue. Locks the market, plays out a deterministic finish,
 * and settles — this mock has no real-time replay engine behind it. */
function resolveSecondHalf(state: DemoState, note: string): DemoState {
  const market = state.market;
  if (!market) return state;
  const winners = state.positions
    .filter((position) => position.prediction === "NO")
    .map((position) => position.wallet);
  const settledMarket = {
    ...market,
    status: "settled" as const,
    outcome: "NO" as const,
    txs: { ...market.txs },
  };
  return {
    ...state,
    replay: {
      ...state.replay,
      status: "finished",
      phase: "FINAL",
      minute: 90,
      participant1Goals: 0,
      participant2Goals: 2,
      lastSequence: 58,
    },
    events: [
      ...state.events,
      {
        sequence: 31,
        minute: 46,
        phase: "H2",
        kind: "phase",
        label: "Second half under way",
      },
      {
        sequence: 44,
        minute: 71,
        phase: "H2",
        kind: "goal",
        label: "GOAL — Spain (0-2)",
      },
      {
        sequence: 58,
        minute: 90,
        phase: "FINAL",
        kind: "phase",
        label: "Full-time whistle",
      },
    ],
    market: settledMarket,
    verification: {
      validated: true,
      summary:
        "Browser simulation check: final total 2 < threshold 3. Outcome NO.",
    },
    winners,
    timeline: [
      ...state.timeline,
      { at: iso(), message: note },
      { at: iso(), message: "Second-half kickoff. Simulated market locked." },
      { at: iso(), message: "Final score 0-2. Match finalised." },
      { at: iso(), message: "Simulated result check passed. Outcome NO." },
      {
        at: iso(),
        message:
          winners.length > 0
            ? `Market settled. Winner: ${winners.join(" & ")}.`
            : "Market settled. No NO position was entered.",
      },
    ],
  };
}

function withFailure(state: DemoState, message: string): DemoState {
  return {
    ...state,
    timeline: [...state.timeline, { at: iso(), message }],
  };
}

/** Reducer for the interactive browser simulation. */
export function applyMockCommand(
  state: DemoState,
  cmd: ClientCommand
): DemoState {
  if (cmd.type === "start") {
    return createInitialMockState();
  }

  if (cmd.type === "predict") {
    if (!state.market || state.market.status !== "open") {
      return withFailure(
        state,
        `predict FAILED: market is not open for wallet ${cmd.wallet}.`
      );
    }
    if (state.positions.some((p) => p.wallet === cmd.wallet)) {
      return withFailure(
        state,
        `predict FAILED: wallet ${cmd.wallet} already has a position.`
      );
    }
    const nextPositions = [
      ...state.positions,
      {
        wallet: cmd.wallet,
        address: simulationRef(`position-${cmd.wallet.toLowerCase()}`),
        prediction: cmd.prediction,
        tx: simulationRef(`prediction-${cmd.wallet.toLowerCase()}`),
        claimed: false,
      },
    ];
    return {
      ...state,
      market: {
        ...state.market,
        potSol: nextPositions.length * state.market.stakeSol,
      },
      positions: nextPositions,
      timeline: [
        ...state.timeline,
        {
          at: iso(),
          message: `Wallet ${cmd.wallet} predicted ${cmd.prediction}.`,
        },
      ],
    };
  }

  if (cmd.type === "continue") {
    if (state.replay.status !== "paused") {
      return withFailure(state, "continue FAILED: replay is not paused.");
    }
    return resolveSecondHalf(
      state,
      "Continue command received. Resuming second half."
    );
  }

  if (cmd.type === "claim") {
    const market = state.market;
    if (!market) {
      return withFailure(
        state,
        `claim FAILED: no market yet for wallet ${cmd.wallet}.`
      );
    }
    const position = state.positions.find((p) => p.wallet === cmd.wallet);
    if (!position) {
      return withFailure(
        state,
        `claim FAILED: wallet ${cmd.wallet} holds no position.`
      );
    }
    if (position.claimed) {
      return withFailure(
        state,
        `claim FAILED: wallet ${cmd.wallet} already claimed.`
      );
    }
    const eligible =
      market.status === "void" ||
      (market.status === "settled" &&
        (position.prediction === market.outcome || state.winners.length === 0));
    if (!eligible) {
      return withFailure(
        state,
        `claim FAILED: wallet ${cmd.wallet} has nothing to claim.`
      );
    }
    const payoutSol =
      market.status === "void" || state.winners.length === 0
        ? market.stakeSol
        : market.potSol / state.winners.length;
    return {
      ...state,
      positions: state.positions.map((p) =>
        p.wallet === cmd.wallet
          ? {
              ...p,
              claimed: true,
              payoutSol,
              claimTx: simulationRef(`claim-${cmd.wallet.toLowerCase()}`),
            }
          : p
      ),
      timeline: [
        ...state.timeline,
        {
          at: iso(),
          message: `Wallet ${cmd.wallet} claimed ${payoutSol} simulated SOL.`,
        },
      ],
    };
  }

  return state;
}
