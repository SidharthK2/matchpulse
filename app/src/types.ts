// Local declarations of the server <-> UI contract, from docs/CONTRACTS.md
// section 4. The UI owns no server code; this is a pure copy of the wire
// shapes it consumes.

export type MatchPhase =
  | "PRE"
  | "H1"
  | "HT"
  | "H2"
  | "FINAL"
  | "ABANDONED"
  | "OTHER";

export type ClientCommand =
  | { type: "start" }
  | { type: "predict"; wallet: "A" | "B"; prediction: "YES" | "NO" }
  | { type: "claim"; wallet: "A" | "B" }
  | { type: "continue" };

export interface MatchEvent {
  sequence: number;
  minute?: number;
  phase: MatchPhase;
  kind: "goal" | "var" | "card" | "chance" | "phase" | "info";
  label: string;
}

export interface DemoState {
  fixture: { fixtureId: string; participant1: string; participant2: string };
  replay: {
    // "paused" = halftime pause: market open, waiting for positions/continue
    status: "idle" | "playing" | "paused" | "finished";
    lastSequence: number;
    phase: MatchPhase;
    minute?: number;
    participant1Goals: number;
    participant2Goals: number;
  };
  // Spectator event feed, oldest first, capped server-side.
  events: MatchEvent[];
  // Epoch ms when the second half auto-resumes (both positions in).
  secondHalfResumeAtMs?: number;
  trigger: { fired: boolean; firedAtSequence?: number };
  threshold?: {
    n: number;
    oddsDerived: boolean;
    oddsLine?: number;
    overImpliedPct?: number;
  };
  market?: {
    address: string;
    status: "open" | "locked" | "settled" | "void";
    question: string;
    outcome?: "YES" | "NO" | "VOID";
    halftimeParticipant1Goals: number;
    halftimeParticipant2Goals: number;
    openingSequence: number;
    stakeSol: number;
    potSol: number;
    txs: { create?: string; lock?: string; settle?: string; void?: string };
  };
  positions: Array<{
    wallet: "A" | "B";
    address: string;
    prediction: "YES" | "NO";
    tx: string;
    claimed: boolean;
    payoutSol?: number;
    claimTx?: string;
  }>;
  verification?: { validated: boolean; summary: string; tx?: string };
  winners: string[];
  timeline: Array<{ at: string; message: string }>;
  chainMode: "memory" | "anchor";
  cluster?: string;
}
