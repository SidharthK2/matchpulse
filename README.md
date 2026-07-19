# MatchPulse

> The right market, at the right moment — settled by proof.

Live sports produce thousands of marketable moments, but manually creating, pricing, and settling markets cannot scale with the game. MatchPulse is an autonomous live-sports market engine designed to unlock previously untapped liquidity around moments that are too brief to operate by hand: it detects the moment, selects a compelling provable question, opens the market, and settles the result from verified data.

The implemented MVP proves that complete lifecycle on Solana with one deliberately focused template. At halftime, real TxLINE consensus odds select the closest-to-even valid total-goals question; SOL positions are escrowed on-chain; and a TxLINE Merkle proof authorizes settlement without a human choosing the result. Built for the Solana × TxODDS World Cup hackathon.

![MatchPulse demo — settled market](docs/assets/demo-settled.png)

## The scalable opportunity

Traditional live markets require an operator to notice an event, choose and price a question, open it quickly, monitor its lifecycle, and later declare the winner. That operational bottleneck leaves much of a match's potential engagement and liquidity uncaptured.

MatchPulse turns market operations into software. The long-term product is a dynamic registry of audited templates that can respond to goals, halftime, cards, corners, match state, and other meaningful events. At each moment, the engine can:

1. **Detect** a meaningful live event from TxLINE.
2. **Filter** for templates that are still undecided and have a provable settlement path.
3. **Calibrate** eligible questions from live consensus probabilities, favouring markets near 50/50.
4. **Create and lock** the selected market according to the template's timing rules.
5. **Settle and pay** from TxLINE's on-chain proof rather than an operator's assertion.

“Dynamic” does not mean inventing arbitrary, unreviewed bets. Each template defines its trigger, wording, lock condition, odds input, proof keys, and on-chain settlement predicate in advance. The engine dynamically selects parameters—and, as the template registry expands, the strongest eligible template—while settlement remains deterministic and auditable.

## What this MVP proves

The current build implements the first production-shaped template end to end: **a full-match total-goals market opened at halftime**. The narrow template keeps the demonstration concrete while proving the reusable engine boundaries—live trigger, probability calibration, market creation, escrow, locking, proof settlement, and payout.

1. **Detect** — a deterministic rule watches TxLINE score updates; the halftime record of an eligible fixture fires the trigger.
2. **Calibrate** — TxLINE StablePrice consensus odds pick the question: the total-goals line nearest 50% implied probability becomes the threshold `N` ("Will the match finish with at least N goals?"). If no totals market is available, a specified fallback (`halftimeTotal + 2`) kicks in — odds enhance the market, they never block it.
3. **Create** — a Market PDA is initialized on Solana, keyed deterministically by fixture and template.
4. **Predict** — any wallet takes a YES/NO position (one per wallet, enforced by PDA init), staking a flat 0.1 SOL that is escrowed in the market account itself.
5. **Lock** — the first second-half update locks the market.
6. **Settle** — the final score settles the market via an on-chain Merkle proof, with the outcome, settlement sequence, and proof hash recorded on-chain.
7. **Claim** — winners split the pot equally through a permissionless `claim` instruction; the program pays the position's recorded owner, whoever cranks it. Void markets refund every stake. The authority can never sweep unclaimed payouts (`close_market` rejects until all owed claims are paid).

Every state transition is a visible on-chain transaction.

### Market mechanics in the MVP

TxLINE's displayed probability **calibrates the question; it does not set a share price**. Every participant takes one YES or NO position for a fixed 0.1 SOL stake. All stakes form a pari-mutuel pool and the winning side splits that pool equally. If nobody backed the winning side, every position can reclaim its stake. Odds-based share pricing, AMMs, and variable stakes are future liquidity modules, not claims made by this MVP.

## Quickstart

Prerequisites: Rust, **Anchor 1.1.2** (via avm, which pins Agave 3.1.10), **Node 24**, **pnpm** (sole package manager — no npm/yarn).

```bash
pnpm install
pnpm --dir app build      # build the UI once
pnpm demo:local           # validator + deploy + demo server, all in one
```

Open **http://localhost:8787** and press **Run live demo**. The replay pauses at halftime once the market opens — place **Player A on YES** and **Player B on NO** (0.1 SOL each); the second half continues automatically once both positions are confirmed (or press "Continue second half"). The market locks at the second-half kickoff and settles from the on-chain proof at the final record — then hit **Claim 0.2 SOL** on the winning player card. Re-running works — press Replay anytime; finished (or orphaned) markets are swept automatically.

Other commands:

```bash
pnpm demo:local:yes       # replay variant that settles YES (3-1 finish)
pnpm demo:mock            # no validator needed: in-memory chain simulation
pnpm smoke:engine         # off-chain engine smoke test
anchor test --validator legacy   # on-chain program smoke tests (20)
pnpm check                # lint + typecheck + anchor tests
```

Explorer links in the UI point at `explorer.solana.com` with `customUrl=localhost:8899` — use a Chromium browser or Firefox (Safari blocks HTTPS→localhost requests).

## Architecture

```
TxLINE payloads ──▶ adapter ──▶ normalized updates ──▶ keeper ──▶ ChainClient ──▶ Solana
(fixtures/*.json)  (src/txodds)  (replay driver,        (state      │
                                  src/engine)            machine)    ├─ memory.ts  (simulation)
                                                            │        └─ anchor.ts  (real program)
                                                            ▼
                                                  WS server :8787 ──▶ one-screen UI (app/)
```

- **`programs/matchpulse/`** — the Anchor program. Market PDA (`["market", fixture_id_le, template_id]`) and Position PDA (`["position", market, user]`), instructions `create_market` / `predict` (stake escrow) / `lock_market` / `settle_market_with_proof` (oracle CPI) / `settle_market` (fallback) / `void_market` / `claim` (pot payout), plus `close_market` / `close_position` for rent hygiene on finished markets. Strict status machine: Open → Locked → Settled, with Void reachable from Open/Locked; no regression, no re-settlement.
- **`src/`** — the off-chain engine: TxLINE adapter (the only module that knows raw payload shapes), replay driver with a halftime hold, deterministic trigger, threshold selection, keeper state machine, and the WebSocket demo server.
- **`app/`** — one-screen Vite + React + Tailwind + shadcn/ui demo UI over a full-snapshot WebSocket protocol.
- **`docs/MATCHPULSE_SPEC.md`** — the frozen product spec (scope authority). **`docs/CONTRACTS.md`** — the internal interface contracts between the three components.

## Honest status

- **Data: real.** The default replay is World Cup fixture 18237038 — **France v Spain, July 14 2026** (HT 0–1, final 0–2) — captured verbatim from TxLINE's historical API via their devnet free-tier subscription flow (`scripts/txline/`), including the halftime consensus odds (real totals market, line 2.5 → N=3) and the settlement Merkle proofs. Full provenance in `fixtures/captured/README.md`. The 1027-record stream is downsampled to 82 for demo pacing (every goal change kept, including a VAR reversal; original TxLINE sequence numbers preserved). Mock fixtures remain for offline tests (`pnpm demo:mock`).
- **Settlement: trustless.** `settle_market_with_proof` CPIs into TxODDS' txoracle `validate_stat_v2` on-chain: the predicate strategy is built inside our program from stored market state (YES proves total goals `GreaterThan N−1`, NO proves `LessThan N`), the proof is pinned to the market's fixture ID and goal stat keys at full-match period, and settlement is permissionless — a valid proof is its own authorization. The demo validator clones the oracle program and its Solana-anchored daily score root from devnet, so the proof verified in the demo is the real one. Markets created with a proof on hand are **pinned to proof-only settlement** (`requires_proof`) — the authority fallback `settle_market` is rejected on-chain for them, so trustlessness can't be bypassed. The keeper-submitted fallback exists only for fixtures without a proof (mock mode). Empirical note: `validate_stat_v2` returns `false` on a failed predicate (no revert); our program rejects `false` with `InvalidProof`.
- **Stakes: real SOL moves.** Every position escrows a flat 0.1 SOL in the market account; winners split the pot equally via permissionless `claim` (exact-payout asserted in tests), void markets refund, and close instructions refuse to sweep unclaimed payouts.
- **Not in scope** (deliberately — see the spec's non-goals): real-money wagering (local/devnet SOL only), odds-based pricing or AMMs, variable stakes, multiple fixtures/templates, production keeper decentralization.

## License

ISC
