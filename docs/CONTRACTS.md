# MatchPulse internal contracts (v1.3.2 build)

Authoritative boundary definitions between the three components. If a contract
must change, change this file first. Product scope lives in
`MATCHPULSE_SPEC.md`; this file is only the how.

Components and directory ownership:

- **Program** — `programs/matchpulse/`, `tests/` (Anchor smoke tests)
- **Engine/server** — `src/` (adapter, replay, keeper, ws server), `fixtures/`
- **UI** — `app/` (Vite + React, one screen)

## 1. Normalized off-chain shapes (TypeScript)

```ts
export type MatchPhase =
  | "PRE"
  | "H1"
  | "HT"
  | "H2"
  | "FINAL"
  | "ABANDONED"
  | "OTHER";

export interface ScoreUpdate {
  fixtureId: string; // decimal string of TxLINE i64
  sequence: number;
  observedAt: string; // ISO-8601
  phase: MatchPhase;
  participant1Goals: number;
  participant2Goals: number;
  action: string; // free-form label, e.g. "goal", "phase_change", "game_finalised"
  rawPayloadHash: string; // sha256 hex of exact raw payload bytes
}

export interface OddsObservation {
  fixtureId: string;
  observedAt: string;
  totalsLine: number; // e.g. 3.5
  overImpliedPct: number; // de-margined, 0..100
  underImpliedPct: number;
  rawPayloadHash: string;
}
```

Only the adapter (`src/txodds/`) may know raw payload shapes. Everything else
consumes these.

## 2. On-chain program interface

Program name `matchpulse`, ID
[`C9LywjeC78XKzNEnxC3RAoXKeWfNhBMQ6MwVi3g5jYYK`](https://explorer.solana.com/address/C9LywjeC78XKzNEnxC3RAoXKeWfNhBMQ6MwVi3g5jYYK?cluster=devnet).

Market PDA: seeds `["market", fixture_id.to_le_bytes() /* i64, 8 bytes */, [template_id] /* u8, 1 byte */]`.
Position PDA: seeds `["position", market.key(), user.key()]`.

`template_id = 1` (TOTAL_GOALS) is the only template.

Market fields: `authority: Pubkey`, `fixture_id: i64`, `template_id: u8`,
`status: u8`, `threshold: u8`, `odds_derived: bool`, `opening_sequence: u64`,
`settlement_sequence: u64`, `halftime_participant1_goals: u8`,
`halftime_participant2_goals: u8`, `opened_at: i64`, `locked_at: i64`,
`outcome: u8`, `opening_payload_hash: [u8; 32]`,
`settlement_proof_hash: [u8; 32]`, `stake_lamports: u64`,
`yes_count: u16`, `no_count: u16`, `pot_lamports: u64`,
`claimed_lamports: u64`, `requires_proof: bool`, `bump: u8`.

Position fields: `market: Pubkey`, `user: Pubkey`, `prediction: u8`,
`claimed: bool`, `submitted_at: i64`, `bump: u8`.

### Stakes (v1.3)

Each position stakes exactly `market.stake_lamports` (fixed at market
creation; demo uses 0.1 SOL). The stake is transferred from the user into
the Market PDA account itself on `predict` (system-program CPI; the pot
rides on top of the account's rent-exempt balance and is tracked by
`pot_lamports`/`claimed_lamports` — payouts must never dip into rent).

Payout rule on Settled: winners (prediction == outcome) split
`pot_lamports` equally — `payout = pot_lamports / winner_count` where
`winner_count` is `yes_count` or `no_count` per the outcome. Integer
division; the remainder stays in the market and goes to the authority when
the market is closed. If `winner_count == 0`, or the market is Void, every
position may reclaim exactly its stake instead.

Enums (u8):

- status: `0 Open, 1 Locked, 2 Settled, 3 Void`
- outcome: `0 No, 1 Yes, 2 Void` (only meaningful once status is Settled/Void)
- prediction: `0 No, 1 Yes`

Instructions:

```text
create_market(fixture_id: i64, template_id: u8, threshold: u8,
              odds_derived: bool, opening_sequence: u64,
              halftime_participant1_goals: u8, halftime_participant2_goals: u8,
              opening_payload_hash: [u8; 32], stake_lamports: u64,
              requires_proof: bool)
  signer: authority (keeper). init Market. Requires threshold >
  halftime total, template_id == 1, and stake_lamports > 0.
  requires_proof pins YES/NO settlement to the proof instruction: the
  keeper sets it true when a TxLINE settlement proof exists. This flag
  is supplied by the creator rather than independently verified on-chain;
  even when true, authority void remains possible while Open/Locked.

predict(prediction: u8)
  signer: user (any wallet). init Position AND transfers
  market.stake_lamports from user into the Market PDA. Requires
  market.status == Open and prediction <= 1. One position per
  (market, user) via PDA init. Increments yes_count/no_count and
  pot_lamports.

claim()
  signer: anyone (permissionless crank — lamports always go to the
  account matching position.user, passed as a mut UncheckedAccount
  constrained by address). Market must be Settled or Void;
  position.claimed must be false. Pays the payout rule above, marks
  claimed = true, adds the paid amount to claimed_lamports. Rejects
  losers of a settled market with winner_count > 0 (NothingToClaim).

lock_market()
  signer: authority (has_one). Open -> Locked. Sets locked_at.

settle_market(outcome: u8, settlement_sequence: u64,
              settlement_proof_hash: [u8; 32])
  signer: authority. Keeper-submitted FALLBACK path, permitted ONLY when
  market.requires_proof == false (rejects with ProofRequired otherwise —
  the authority cannot use this fallback to write a YES/NO outcome on a
  proof-pinned market). Locked -> Settled. outcome must be 0 or 1.

void_market()
  signer: authority. Open|Locked -> Void. Sets outcome = 2. The program
  does not receive or verify an abandonment reason; restricting this to
  documented failure conditions is keeper policy, not an on-chain proof.

close_position()
  signer: authority. Market must be Settled or Void. Requires the
  position to owe nothing: position.claimed == true, OR it is a loser
  of a settled market with winner_count > 0. Closes the Position PDA,
  rent back to the position's recorded user.

close_market()
  signer: authority. Market must be Settled or Void AND all owed
  payouts must be claimed: claimed_lamports >= owed, where owed =
  (pot / winner_count) * winner_count for a settled market with
  winners, else stake * (yes_count + no_count) (void / zero-winner
  refunds). Rejects with PayoutsOutstanding otherwise — the authority
  can never sweep the pot from under unclaimed winners. Closes the
  Market PDA, remaining lamports (rent + rounding remainder) to the
  authority. Close all positions first (their seeds include the market
  key and close_position needs the market account to verify finality).
```

All transitions enforced; anything else rejects. No re-settlement. The
close instructions are rent hygiene on finished markets only — they never
alter an outcome, and they exist so a demo re-run against the same
validator can re-init the deterministic Market PDA (AnchorChainClient
sweeps a finished market before create_market; an Open/Locked market is
never swept).

### Trust boundary

- `create_market`, `lock_market`, and `void_market` are authority actions.
  The program records but does not oracle-verify the supplied halftime score,
  threshold, odds flag, opening sequence/hash, or `requires_proof` flag.
- Once a market has `requires_proof == true`, `settle_market` cannot set a
  YES/NO outcome. `settle_market_with_proof` is permissionless, constructs the
  predicate from stored market state, and pins the proof to the stored fixture,
  stat keys 1/2, and period 100.
- Authority void remains available from Open or Locked even on a proof-pinned
  market. It refunds positions and cannot redirect the pot, but the program
  does not prove why the market was voided.
- Consequently, the captured demo's YES/NO outcome is proof-enforced; market
  creation/locking availability and the decision to void remain keeper-trusted.

## 3. ChainClient interface (keeper ↔ chain)

The keeper never imports Anchor directly; it talks through this interface.
`src/chain/types.ts` defines it; `src/chain/memory.ts` provides
`InMemoryChainClient` (used by engine smoke tests and mock demo mode);
`src/chain/anchor.ts` implements it against the deployed program and TxODDS
txoracle.

```ts
export interface ChainMarket {
  address: string; // base58
  status: "open" | "locked" | "settled" | "void";
  outcome?: "YES" | "NO" | "VOID";
  stakeLamports: number;
  potLamports: number;
  txs: { create?: string; lock?: string; settle?: string; void?: string };
}

export interface ChainClient {
  readonly simulatesProofs?: boolean;
  createMarket(args: {
    fixtureId: string;
    threshold: number;
    oddsDerived: boolean;
    openingSequence: number;
    halftimeParticipant1Goals: number;
    halftimeParticipant2Goals: number;
    openingPayloadHash: string; // sha256 hex
    stakeLamports: number;
    requiresProof: boolean;
  }): Promise<ChainMarket>;
  predict(
    wallet: "A" | "B",
    prediction: "YES" | "NO"
  ): Promise<{ positionAddress: string; tx: string }>;
  claim(wallet: "A" | "B"): Promise<{ tx: string; payoutLamports: number }>;
  lockMarket(): Promise<{ tx: string }>;
  settleMarket(args: {
    outcome: "YES" | "NO";
    settlementSequence: number;
    settlementProofHash: string;
  }): Promise<{ tx: string }>;
  settleMarketWithProof?(args: {
    outcome: "YES" | "NO";
    proof: TxLineStatValidationResponse;
  }): Promise<{ tx: string }>;
  voidMarket(): Promise<{ tx: string }>;
  getMarket(): Promise<ChainMarket | null>;
}
```

Demo wallets "A" and "B" are server-held keypairs generated under the ignored
`.keys/` directory and funded by the local harness (no wallet-adapter). The
rotated program identity is a separate ignored key at
`.keys/matchpulse-program-keypair.json`; it must be supplied by the repository
owner before a fresh local deployment.

## 4. Server ↔ UI WebSocket protocol

Server: HTTP + WebSocket on **port 8787**. `GET /` serves the built UI
(`app/dist`); WS endpoint at path `/ws`. The server pushes the FULL
`DemoState` snapshot (JSON) on connect and after every state change. The
client sends demo commands; the server orchestrates the keeper and the two
server-held demo wallets.

Client → server:

```ts
type ClientCommand =
  | { type: "start" } // start/restart replay
  | { type: "predict"; wallet: "A" | "B"; prediction: "YES" | "NO" }
  | { type: "claim"; wallet: "A" | "B" } // after settlement
  | { type: "continue" }; // resume second half from the halftime pause
```

Server → client (every message is the whole state):

```ts
export interface DemoState {
  fixture: { fixtureId: string; participant1: string; participant2: string };
  replay: {
    status: "idle" | "playing" | "paused" | "finished"; // "paused" = halftime, market open, waiting for positions/continue
    lastSequence: number;
    phase: MatchPhase;
    minute?: number; // derived match minute of the latest update (absent pre-match)
    participant1Goals: number;
    participant2Goals: number;
  };
  // Spectator event feed derived server-side from the replay stream (goals
  // by score diff, the rest from action labels), oldest first, capped at 40.
  events: Array<{
    sequence: number;
    minute?: number;
    phase: MatchPhase;
    kind: "goal" | "var" | "card" | "chance" | "phase" | "info";
    label: string; // plain-English, e.g. "GOAL — Spain (0-1)"
  }>;
  // Epoch ms when the second half auto-resumes (set once both demo wallets
  // hold positions) — the UI renders a countdown from it.
  secondHalfResumeAtMs?: number;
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
    stakeSol: number; // fixed stake per position, in SOL (e.g. 0.1)
    potSol: number; // total staked, in SOL
    txs: { create?: string; lock?: string; settle?: string; void?: string };
  };
  positions: Array<{
    wallet: "A" | "B";
    address: string;
    prediction: "YES" | "NO";
    tx: string;
    claimed: boolean;
    payoutSol?: number; // present once claimed (0 for a rejected/loser claim never happens — losers can't claim)
    claimTx?: string;
  }>;
  verification?: { validated: boolean; summary: string; tx?: string };
  winners: string[]; // wallet labels, e.g. ["A"]
  timeline: Array<{ at: string; message: string }>; // lifecycle log, oldest first
  chainMode: "memory" | "anchor";
  cluster?: string; // RPC url when chainMode === "anchor"
}
```

Explorer links (UI): `https://explorer.solana.com/tx/<sig>?cluster=custom&customUrl=http%3A%2F%2Flocalhost%3A8899` (same pattern with `/address/<pubkey>` for accounts). Render links only when `chainMode === "anchor"`.

### Halftime pause semantics

The replay pauses at the HT record and stays paused until ONE of: both
demo wallets hold positions (resumes after a 5s countdown announced via
`secondHalfResumeAtMs`), a client sends
{type:"continue"}, or a long safety timeout (MATCHPULSE_HT_HOLD_MS,
default 180s) fires so an unattended run never hangs. While paused,
DemoState.replay.status === "paused".

### Command errors

Failed commands (predict/claim/continue) surface as timeline entries
("<action> FAILED: ...") pushed by the server — the UI renders the
timeline, so failures are always visible to the operator.

## 5. Mock replay fixtures

`fixtures/mock-replay.json`: ordered array of raw mock score payloads that the
adapter normalizes into `ScoreUpdate`s. Must contain: PRE record, H1 kickoff,
two H1 goals (1-1), an HT record, H2 kickoff, one H2 goal, a FINAL
(`game_finalised`-style) record. Sequences strictly increasing from 1.

`fixtures/mock-odds.json`: raw mock odds payload(s) including a totals market
whose nearest-50% line is 3.5 (so N = 4 and the mock match, finishing 2-1,
settles NO — a deliberately non-obvious outcome; the demo script may also use
a 3-goal finish variant to settle YES).

Both files are clearly labelled mock and remain for isolated tests. The real
captured TxLINE fixture under `fixtures/captured/` is the default replay used by
`pnpm demo:local`.

## 6. Conventions

- pnpm only. Node 24 runs TS directly: explicit `.ts` import extensions,
  `import type` for type-only imports.
- Anchor tests: `@anchor-lang/core`, run via `anchor test --validator legacy`.
  Solana bins may need `export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"`.
- Off-chain smoke tests live OUTSIDE `tests/` (that glob belongs to
  `anchor test`) — use `src/**/*.smoke.ts` run via a pnpm script.
- Smoke tests only, per project direction: happy path + the few rejections
  that guard money-adjacent invariants. No exhaustive suites.
