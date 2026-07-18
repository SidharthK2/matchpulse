# MatchPulse

> When the whistle blows for halftime, a market opens.

MatchPulse turns halftime into an automatically created, odds-calibrated, verifiably settled micro-market on Solana. Built for the Solana × TxODDS World Cup hackathon.

![MatchPulse demo — settled market](docs/assets/demo-settled.png)

## What it does

Most prediction markets are created manually before a match and settled by an opaque operator. MatchPulse demonstrates that verified live sports data can drive the **complete market lifecycle** with no human in the loop:

1. **Detect** — a deterministic rule watches TxLINE score updates; the halftime record of an eligible fixture fires the trigger.
2. **Calibrate** — TxLINE StablePrice consensus odds pick the question: the total-goals line nearest 50% implied probability becomes the threshold `N` ("Will the match finish with at least N goals?"). If no totals market is available, a specified fallback (`halftimeTotal + 2`) kicks in — odds enhance the market, they never block it.
3. **Create** — a Market PDA is initialized on Solana, keyed deterministically by fixture and template.
4. **Predict** — any wallet takes a YES/NO position (one per wallet, enforced by PDA init). Positions are proof-of-prediction records; no tokens, deposits, or payouts in this MVP.
5. **Lock** — the first second-half update locks the market.
6. **Settle** — the final score settles the market, with the outcome recorded on-chain along with the settlement sequence and proof hash.

Every state transition is a visible on-chain transaction.

## Quickstart

Prerequisites: Rust, **Anchor 1.1.2** (via avm, which pins Agave 3.1.10), **Node 24**, **pnpm** (sole package manager — no npm/yarn).

```bash
pnpm install
pnpm --dir app build      # build the UI once
pnpm demo:local           # validator + deploy + demo server, all in one
```

Open **http://localhost:8787**, press **Start**, and watch the replay: trigger fires at halftime, market opens with the odds-derived threshold, predict from wallets A and B, market locks at the second-half kickoff and settles from the final record. Re-running works — press Start again anytime.

Other commands:

```bash
pnpm demo:local:yes       # replay variant that settles YES (3-1 finish)
pnpm demo:mock            # no validator needed: in-memory chain simulation
pnpm smoke:engine         # off-chain engine smoke test
anchor test --validator legacy   # on-chain program smoke tests (12)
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

- **`programs/matchpulse/`** — the Anchor program. Market PDA (`["market", fixture_id_le, template_id]`) and Position PDA (`["position", market, user]`), instructions `create_market` / `predict` / `lock_market` / `settle_market` / `void_market`, plus `close_market` / `close_position` for rent hygiene on finished markets. Strict status machine: Open → Locked → Settled, with Void reachable from Open/Locked; no regression, no re-settlement.
- **`src/`** — the off-chain engine: TxLINE adapter (the only module that knows raw payload shapes), replay driver with a halftime hold, deterministic trigger, threshold selection, keeper state machine, and the WebSocket demo server.
- **`app/`** — one-screen Vite + React + Tailwind + shadcn/ui demo UI over a full-snapshot WebSocket protocol.
- **`docs/MATCHPULSE_SPEC.md`** — the frozen product spec (scope authority). **`docs/CONTRACTS.md`** — the internal interface contracts between the three components.

## Honest status

- **Data**: the replay currently uses clearly-labeled mock fixtures shaped per the TxLINE soccer feed spec. Replacing them with a captured real TxLINE replay sequence (plus its settlement Merkle proofs) is the integration step the spec defines before the demo fixture is considered done.
- **Settlement**: the keeper submits the outcome — the spec's documented fallback path. The target integration settles through TxLINE's `validate_stat_v2` on-chain with two predicates (YES proves total goals `GreaterThan N−1`, NO proves `LessThan N` against the `game_finalised` record), making settlement atomically trustless; the proof-hash and settlement-sequence fields are already recorded on-chain. See `docs/MATCHPULSE_SPEC.md`, "TxLINE proof target".
- **Not in scope** (deliberately — see the spec's non-goals): real-money wagering, payouts, AMMs, pricing, multiple fixtures/templates, production keeper decentralization.

## License

ISC
