# MatchPulse

> The right market, at the right moment — settled by proof.

MatchPulse is a template-driven live-sports market engine for Solana. Live
matches create thousands of fleeting market opportunities that manual
operators cannot launch fast enough; MatchPulse turns pre-audited templates,
TxLINE events, and consensus odds into automatically opened markets whose
results can be proof-validated on Solana.

The same engine can run a registry of parameterized, pre-audited goals, cards,
corners, and match-phase templates. This MVP proves the complete market
lifecycle with one halftime total-goals template.

Built for the Solana × TxODDS World Cup hackathon.

## Submission links

- **Public repository:** [github.com/SidharthK2/matchpulse](https://github.com/SidharthK2/matchpulse)
- **Free interactive demo:** [sidharthk2.github.io/matchpulse](https://sidharthk2.github.io/matchpulse/) — browser simulation; no wallet, account, sign-in, API key, or payment required
- **105-second demo video:** [hosted MP4](https://sidharthk2.github.io/matchpulse/demo.mp4)
- **Public documentation:** [product and technical specification](https://github.com/SidharthK2/matchpulse/blob/main/docs/MATCHPULSE_SPEC.md)
- **Program build ID:** `C9LywjeC78XKzNEnxC3RAoXKeWfNhBMQ6MwVi3g5jYYK` — local/test build; devnet publication is not claimed until the account is verified

The copy-ready submission draft and remaining checklist are in
[`docs/SUBMISSION.md`](docs/SUBMISSION.md).

## Why it exists

Live sport creates thousands of short-lived, marketable moments, but an
operator cannot manually notice, price, open, lock, and settle every one in
time. MatchPulse turns those operations into deterministic software. The
long-term product is a registry of parameterized, pre-audited templates for
goals, halftime, cards, corners, and other meaningful events. Each template
fixes its trigger, wording, lock rule, odds input, proof keys, and settlement
predicate before it can be selected; “dynamic” does not mean arbitrary bets.

## What this MVP proves

The implemented template asks one production-shaped question at halftime:

> Will the match finish with at least `N` goals?

1. **Detect** — the normalized `halftime_finalised` TxLINE record fires once
   for the configured fixture.
2. **Calibrate** — TxLINE StablePrice consensus odds select the valid totals
   line nearest 50%. For the captured match, line 2.5 becomes `N = 3`. A
   specified `halftimeTotal + 2` fallback keeps proof-less test fixtures usable.
3. **Create** — the keeper initializes a deterministic Market PDA.
4. **Predict** — each wallet can create one immutable Position PDA and escrow a
   fixed 0.1 SOL stake in the Market PDA.
5. **Lock** — the keeper locks at the first normalized second-half update.
6. **Settle** — any signer can submit the final TxLINE proof. The program builds
   the YES/NO predicate and validates it through txoracle's `validate_stat_v2`
   CPI.
7. **Claim** — winners split the pot equally through a permissionless crank;
   void and zero-winner markets refund stakes.

TxLINE odds **calibrate the question; they do not price shares**. There is no
AMM, order book, variable stake, or odds-weighted payout in this MVP.

## Quickstart from a clean clone

### Prerequisites

- Node.js **22.18+** (Node 24 is verified) and pnpm **11.6.0** via Corepack.
- Rust via rustup; [`rust-toolchain.toml`](rust-toolchain.toml) pins **1.89.0**.
- Anchor CLI **1.1.2** selected with AVM and Agave/Solana CLI **3.1.10** for
  the full local-chain demo.
- Internet access on first setup. The full demo clones TxODDS' txoracle program
  and the required daily-root account from devnet.
- Ports **8787** (server) and **8899** (local validator) available.

Install and run the credential-free engine checks or simulated UI:

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm --dir app build
pnpm smoke:engine
pnpm demo:mock
```

The expected mock-server signal is:

```text
MatchPulse demo server (memory mode, fixture "mock", mock variant "default") listening on http://localhost:8787
```

No `.env`, TxLINE token, API key, or wallet is needed. The real score stream,
halftime odds, and proof response are committed under `fixtures/captured/`.
Memory mode is visibly labelled **SIMULATED** and is not presented as an
on-chain proof.

### Full proof-backed local demo

The rotated program identity is intentionally not committed. Before a local
deployment, the repository owner must place its matching 0600 keypair at
`.keys/matchpulse-program-keypair.json`. Then run:

```bash
pnpm demo:local
```

Expected terminal success signal:

```text
MatchPulse demo server (anchor mode, fixture "captured") listening on http://localhost:8787
```

Open [http://localhost:8787](http://localhost:8787), press **Run live demo**,
then place Player A on YES and Player B on NO. Success is visible as **“TxLINE
result proven on-chain”**, final score **France 0–2 Spain**, outcome **NO**, and
Player B's **Claim 0.2 SOL** action. Explorer links use the custom local RPC;
Chromium or Firefox works best because Safari blocks HTTPS-to-localhost
Explorer requests.

Useful verification commands:

```bash
pnpm smoke:engine
pnpm check
```

## TxLINE API integration and feedback

The default demo makes no TxLINE REST request at runtime. It deterministically
replays responses captured on 2026-07-18 by `scripts/txline/capture.ts` for
fixture `18237038`:

| Purpose                    | Exact request                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------- |
| Short-lived guest JWT      | `POST https://txline-dev.txodds.com/auth/guest/start`                                                   |
| Full historical score feed | `GET https://txline-dev.txodds.com/api/scores/historical/18237038`                                      |
| Fixture metadata/proof     | `GET https://txline-dev.txodds.com/api/fixtures/validation?fixtureId=18237038&timestamp=1784063054751`  |
| Halftime odds snapshot     | `GET https://txline-dev.txodds.com/api/odds/snapshot/18237038?asOf=1784058876702`                       |
| Final goal-stat proof      | `GET https://txline-dev.txodds.com/api/scores/stat-validation?fixtureId=18237038&seq=1026&statKeys=1,2` |

The four authenticated GETs required both
`Authorization: Bearer <guest JWT>` and a long-lived `X-Api-Token` obtained
through TxLINE's devnet subscribe/activate flow. That token is needed only to
capture a different fixture.

What worked well: historical `asOf` odds returned genuine fixture-specific
consensus markets, including `OVERUNDER_PARTICIPANT_GOALS`, and
`stat-validation` returned the complete on-chain proof input. Integration
friction worth documenting: the historical-score GET returned concatenated
SSE frames rather than JSON; payloads use PascalCase; halftime is
`Action === "halftime_finalised"`; finished score records have no top-level
`Period`; and the finished fixture's odds endpoint returned `[]` without an
`asOf` timestamp. Full provenance is in
[`fixtures/captured/README.md`](fixtures/captured/README.md).

## Honest status and trust boundary

- **Real captured data.** The default replay is France v Spain, World Cup
  fixture `18237038` (2026-07-14; HT 0–1, FT 0–2). All 1,027 TxLINE records,
  halftime odds, and settlement proof are committed with provenance; the UI
  downsamples to 82 records without changing their original sequence numbers.
- **Proof-enforced YES/NO outcome once pinned.** The captured market is created
  with `requires_proof=true`. The permissionless settlement instruction builds
  its predicate from the stored threshold, pins fixture ID plus goal keys 1 and
  2 at period 100, and rejects the keeper-only fallback. The keeper therefore
  cannot use `settle_market` to choose a false YES/NO outcome for that market.
- **Keeper and void remain trusted.** The keeper supplies the opening score,
  threshold, odds flag, sequence, payload hash, and `requires_proof` at creation
  and controls create/lock timing; those opening claims are recorded but are not
  oracle-proven on-chain. The authority can void any Open or Locked market and
  trigger refunds without proving the abandonment reason. The MVP prevents a
  false proof-backed YES/NO result, but not delayed/censored creation or locking,
  or an authority-selected refund instead of settlement. Proof-less fixtures use
  the explicitly trusted keeper fallback.
- **Real lamports, non-production money.** Positions escrow and pay actual
  lamports on the selected cluster, but the demo uses localnet/devnet SOL only.
  Close instructions cannot sweep unpaid winnings or refunds.
- **Deliberate non-goals.** No mainnet wagering, AMM/order book, variable stakes,
  multiple simultaneous fixtures/templates, production keeper decentralization,
  or MEV protection.

## Architecture

```text
captured TxLINE ─▶ adapter ─▶ normalized replay ─▶ keeper ─▶ ChainClient ─▶ Solana
                                                            ├─ memory (simulation)
                                                            └─ Anchor + txoracle CPI
                                                     │
                                                     └────▶ WS :8787 ─▶ React UI
```

- [`programs/matchpulse/`](programs/matchpulse/) — Anchor market, escrow,
  proof settlement, claims, refunds, and rent-safe close instructions.
- [`src/`](src/) — TxLINE adapters, replay driver, threshold selection, keeper,
  chain clients, and HTTP/WebSocket server.
- [`app/`](app/) — one-screen React/Vite demo.
- [`docs/MATCHPULSE_SPEC.md`](docs/MATCHPULSE_SPEC.md) and
  [`docs/CONTRACTS.md`](docs/CONTRACTS.md) — product scope and exact internal
  interfaces.

## License

[ISC](LICENSE)
