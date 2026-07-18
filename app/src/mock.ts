// Dev-only mock DemoState + a tiny local reducer so ?mock=1 can be clicked
// through without a server. Never imported outside dev fallback.
import type { ClientCommand, DemoState } from "./types";

export const initialMockState: DemoState = {
  fixture: {
    fixtureId: "600123456",
    participant1: "Testland",
    participant2: "Republic of Mock",
  },
  replay: {
    status: "playing",
    lastSequence: 42,
    phase: "H2",
    participant1Goals: 2,
    participant2Goals: 1,
  },
  trigger: { fired: true, firedAtSequence: 30 },
  threshold: {
    n: 4,
    oddsDerived: true,
    oddsLine: 3.5,
    overImpliedPct: 47,
  },
  market: {
    address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin",
    status: "settled",
    question: "Will the match finish with at least 4 goals?",
    outcome: "NO",
    halftimeParticipant1Goals: 1,
    halftimeParticipant2Goals: 1,
    openingSequence: 30,
    stakeSol: 0.1,
    potSol: 0.2,
    txs: {
      create: "3rP8n6qJ1TZ9k2s5F4vXWc6oGmYtLh8dQeR7uAbNcVxK",
      lock: "5tKmZ2Fq9j7Yc1nR8dWvX3sHpLbA6oQeGmTr4uNyCwXz",
      settle: "7wRnA4Gp2k8Xd5sT9vYcQ1mLbH6oFeZr3uJyNwCxKtVs",
    },
  },
  positions: [
    {
      wallet: "A",
      address: "AwaLLetAKeyPub111111111111111111111111111",
      prediction: "YES",
      tx: "2qA9nR4Kp8Xc1sT6vYdQ3mLbH7oFeZr5uJyNwCxKtWs",
      claimed: false,
    },
    {
      wallet: "B",
      address: "BwaLLetBKeyPub222222222222222222222222222",
      prediction: "NO",
      tx: "4sB1nR8Kp2Xc9sT3vYdQ7mLbH1oFeZr9uJyNwCxKtYs",
      claimed: false,
    },
  ],
  verification: {
    validated: true,
    summary: "TxLINE proof validated: total goals 3 < N (4). Outcome NO.",
    tx: "8uCmB5Gq3k1Xd7sT2vYcQ9mLbH4oFeZr6uJyNwCxKtZs",
  },
  winners: ["B"],
  timeline: [
    { at: "2026-07-18T14:00:00Z", message: "Replay started." },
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
    { at: "2026-07-18T14:11:00Z", message: "Wallet A predicted YES." },
    { at: "2026-07-18T14:11:30Z", message: "Wallet B predicted NO." },
    {
      at: "2026-07-18T14:12:00Z",
      message: "Second-half kickoff. Market locked.",
    },
    {
      at: "2026-07-18T14:20:00Z",
      message: "Final score 2-1. Match finalised.",
    },
    {
      at: "2026-07-18T14:20:05Z",
      message: "TxLINE proof validated. Outcome NO.",
    },
    { at: "2026-07-18T14:20:06Z", message: "Market settled. Winner: B." },
  ],
  chainMode: "anchor",
  cluster: "http://localhost:8899",
};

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
      trigger: { fired: false },
      threshold: undefined,
      market: undefined,
      positions: [],
      verification: undefined,
      winners: [],
      timeline: [{ at: new Date().toISOString(), message: "Replay started." }],
    };
  }
  if (cmd.type === "predict") {
    if (!state.market || state.market.status !== "open") return state;
    if (state.positions.some((p) => p.wallet === cmd.wallet)) return state;
    const fakeAddr = `MockPos${cmd.wallet}${Math.random()
      .toString(36)
      .slice(2, 10)}`;
    const fakeTx = `MockTx${Math.random().toString(36).slice(2, 12)}`;
    return {
      ...state,
      positions: [
        ...state.positions,
        {
          wallet: cmd.wallet,
          address: fakeAddr,
          prediction: cmd.prediction,
          tx: fakeTx,
          claimed: false,
        },
      ],
      timeline: [
        ...state.timeline,
        {
          at: new Date().toISOString(),
          message: `Wallet ${cmd.wallet} predicted ${cmd.prediction}.`,
        },
      ],
    };
  }
  if (cmd.type === "claim") {
    const market = state.market;
    if (!market) return state;
    const position = state.positions.find((p) => p.wallet === cmd.wallet);
    if (!position || position.claimed) return state;
    const eligible =
      market.status === "void" ||
      (market.status === "settled" &&
        (position.prediction === market.outcome || state.winners.length === 0));
    if (!eligible) return state;
    const payoutSol =
      market.status === "void" ? market.stakeSol : market.potSol;
    const fakeClaimTx = `MockClaimTx${Math.random().toString(36).slice(2, 12)}`;
    return {
      ...state,
      positions: state.positions.map((p) =>
        p.wallet === cmd.wallet
          ? { ...p, claimed: true, payoutSol, claimTx: fakeClaimTx }
          : p
      ),
      timeline: [
        ...state.timeline,
        {
          at: new Date().toISOString(),
          message: `Wallet ${cmd.wallet} claimed ${payoutSol} SOL.`,
        },
      ],
    };
  }
  return state;
}
