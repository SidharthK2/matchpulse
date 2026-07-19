// Dev-only mock DemoState + a tiny local reducer so ?mock=1 can be clicked
// through without a server. Never imported outside dev fallback.
//
// The default snapshot below starts at the halftime pause (replay.status ===
// "paused"), which exercises: the six-stage progress strip (stages 1-3 done,
// 4-6 pending), the "Continue second half" banner, and — once the operator
// clicks Continue twice in a row (the second click is invalid because the
// replay is no longer paused) — the FAILED-timeline red alert. Predict twice
// for the same wallet or claim before settlement to see the same alert.
import type { ClientCommand, DemoState } from "./types";

function fakeAddr(prefix: string): string {
  return `Mock${prefix}${Math.random().toString(36).slice(2, 10)}`;
}

function fakeTx(): string {
  return `MockTx${Math.random().toString(36).slice(2, 12)}`;
}

function iso(): string {
  return new Date().toISOString();
}

export const initialMockState: DemoState = {
  fixture: {
    fixtureId: "600123456",
    participant1: "Testland",
    participant2: "Republic of Mock",
  },
  replay: {
    status: "paused",
    lastSequence: 30,
    phase: "HT",
    minute: 45,
    participant1Goals: 1,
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
      sequence: 12,
      minute: 9,
      phase: "H1",
      kind: "goal",
      label: "GOAL — Testland (1-0)",
    },
    {
      sequence: 18,
      minute: 24,
      phase: "H1",
      kind: "chance",
      label: "Shot on goal",
    },
    {
      sequence: 25,
      minute: 38,
      phase: "H1",
      kind: "goal",
      label: "GOAL — Republic of Mock (1-1)",
    },
    {
      sequence: 30,
      minute: 45,
      phase: "HT",
      kind: "phase",
      label: "Halftime — the whistle blows",
    },
  ],
  trigger: { fired: true, firedAtSequence: 30 },
  threshold: {
    n: 4,
    oddsDerived: true,
    oddsLine: 3.5,
    overImpliedPct: 54,
  },
  market: {
    address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin",
    status: "open",
    question: "Will the match finish with at least 4 goals?",
    halftimeParticipant1Goals: 1,
    halftimeParticipant2Goals: 1,
    openingSequence: 30,
    stakeSol: 0.1,
    potSol: 0.2,
    txs: {
      create: "3rP8n6qJ1TZ9k2s5F4vXWc6oGmYtLh8dQeR7uAbNcVxK",
    },
  },
  positions: [],
  winners: [],
  timeline: [
    { at: "2026-07-18T14:00:00Z", message: "Replay started." },
    { at: "2026-07-18T14:09:00Z", message: "First-half goal (1-0)." },
    { at: "2026-07-18T14:09:40Z", message: "First-half goal (1-1)." },
    { at: "2026-07-18T14:10:00Z", message: "Halftime reached (1-1)." },
    {
      at: "2026-07-18T14:10:01Z",
      message:
        "Trigger fired at sequence 30. Threshold N=4 (odds-derived, line 3.5).",
    },
    {
      at: "2026-07-18T14:10:02Z",
      message: "Market created and opened.",
    },
  ],
  chainMode: "anchor",
  cluster: "http://localhost:8899",
};

/** Client-side resolution of the second half, used both when the operator
 * sends {type:"continue"} and (in a real server) after the grace-period/
 * timeout auto-continue. Locks the market, plays out a deterministic finish,
 * and settles — this mock has no real-time replay engine behind it. */
function resolveSecondHalf(state: DemoState, note: string): DemoState {
  const market = state.market;
  if (!market) return state;
  const settledMarket = {
    ...market,
    status: "settled" as const,
    outcome: "NO" as const,
    txs: { ...market.txs, lock: fakeTx(), settle: fakeTx() },
  };
  return {
    ...state,
    replay: {
      ...state.replay,
      status: "finished",
      phase: "FINAL",
      minute: 90,
      participant1Goals: 2,
      participant2Goals: 1,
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
        label: "GOAL — Testland (2-1)",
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
      summary: "TxLINE proof validated: total goals 3 < N (4). Outcome NO.",
      tx: fakeTx(),
    },
    winners: ["B"],
    timeline: [
      ...state.timeline,
      { at: iso(), message: note },
      { at: iso(), message: "Second-half kickoff. Market locked." },
      { at: iso(), message: "Final score 2-1. Match finalised." },
      { at: iso(), message: "TxLINE proof validated. Outcome NO." },
      { at: iso(), message: "Market settled. Winner: B." },
    ],
  };
}

function withFailure(state: DemoState, message: string): DemoState {
  return {
    ...state,
    timeline: [...state.timeline, { at: iso(), message }],
  };
}

/** Tiny local reducer purely for interactive render-checking under ?mock=1. */
export function applyMockCommand(
  state: DemoState,
  cmd: ClientCommand
): DemoState {
  if (cmd.type === "start") {
    return {
      ...initialMockState,
      replay: {
        status: "idle",
        lastSequence: 0,
        phase: "PRE",
        participant1Goals: 0,
        participant2Goals: 0,
      },
      events: [],
      trigger: { fired: false },
      threshold: undefined,
      market: undefined,
      positions: [],
      verification: undefined,
      winners: [],
      timeline: [{ at: iso(), message: "Replay started." }],
    };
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
    return {
      ...state,
      positions: [
        ...state.positions,
        {
          wallet: cmd.wallet,
          address: fakeAddr(`Pos${cmd.wallet}`),
          prediction: cmd.prediction,
          tx: fakeTx(),
          claimed: false,
        },
      ],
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
      market.status === "void" ? market.stakeSol : market.potSol;
    return {
      ...state,
      positions: state.positions.map((p) =>
        p.wallet === cmd.wallet
          ? { ...p, claimed: true, payoutSol, claimTx: fakeTx() }
          : p
      ),
      timeline: [
        ...state.timeline,
        {
          at: iso(),
          message: `Wallet ${cmd.wallet} claimed ${payoutSol} SOL.`,
        },
      ],
    };
  }

  return state;
}
