import type { MatchPhase } from "../txodds/types.ts";

/** Server <-> UI WebSocket protocol — CONTRACTS.md section 4, verbatim. */

export type ClientCommand =
  | { type: "start" } // start/restart replay
  | { type: "predict"; wallet: "A" | "B"; prediction: "YES" | "NO" }
  | { type: "claim"; wallet: "A" | "B" } // after settlement
  | { type: "continue" }; // resume second half from the halftime pause

export interface DemoState {
  fixture: { fixtureId: string; participant1: string; participant2: string };
  replay: {
    status: "idle" | "playing" | "paused" | "finished"; // "paused" = halftime, market open
    lastSequence: number;
    phase: MatchPhase;
    participant1Goals: number;
    participant2Goals: number;
  };
  trigger: { fired: boolean; firedAtSequence?: number };
  threshold?: {
    n: number;
    oddsDerived: boolean;
    oddsLine?: number; // present when oddsDerived
    overImpliedPct?: number;
  };
  market?: {
    address: string;
    status: "open" | "locked" | "settled" | "void";
    question: string; // "Will the match finish with at least N goals?"
    outcome?: "YES" | "NO" | "VOID";
    halftimeParticipant1Goals: number;
    halftimeParticipant2Goals: number;
    openingSequence: number;
    stakeSol: number; // fixed stake per position, in SOL
    potSol: number; // total staked, in SOL
    txs: { create?: string; lock?: string; settle?: string; void?: string };
  };
  positions: Array<{
    wallet: "A" | "B";
    address: string;
    prediction: "YES" | "NO";
    tx: string;
    claimed: boolean;
    payoutSol?: number; // present once claimed
    claimTx?: string;
  }>;
  verification?: { validated: boolean; summary: string; tx?: string };
  winners: string[]; // wallet labels, e.g. ["A"]
  timeline: Array<{ at: string; message: string }>; // lifecycle log, oldest first
  chainMode: "memory" | "anchor";
  cluster?: string; // RPC url when chainMode === "anchor"
}
