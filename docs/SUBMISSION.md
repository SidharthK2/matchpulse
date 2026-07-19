# MatchPulse submission copy

Copy-ready answers for the Solana × TxODDS World Cup hackathon form. Re-check
all public links immediately before submitting and replace the one remaining
public Loom/YouTube video placeholder.

## Required links

- **Public repository:** https://github.com/SidharthK2/matchpulse
- **MVP (free GitHub Pages browser simulation):**
  https://sidharthk2.github.io/matchpulse/ — no wallet, account, sign-in, API
  key, or payment required
- **Hosted 105-second video backup:**
  https://sidharthk2.github.io/matchpulse/demo.mp4
- **Public Loom/YouTube video for the form:** `PUBLIC_VIDEO_URL_REQUIRED`
- **Public documentation:**
  https://github.com/SidharthK2/matchpulse/blob/main/docs/MATCHPULSE_SPEC.md
- **Program build ID:** `C9LywjeC78XKzNEnxC3RAoXKeWfNhBMQ6MwVi3g5jYYK`.
  Devnet deployment is not claimed until its Explorer account is verified.

## Project name

MatchPulse — Template-Driven Live Sports Markets

## Tagline

The right live market, launched automatically and settled by proof.

## One-sentence description

MatchPulse turns live-match moments into automatically opened,
odds-calibrated Solana markets and settles proof-backed results through
TxLINE; the MVP demonstrates the full lifecycle with one halftime total-goals
template.

## Short description

Live matches create thousands of fleeting market opportunities that manual
operators cannot launch fast enough. MatchPulse uses pre-audited templates plus
TxLINE events and odds to open relevant markets automatically, then validates
results with TxLINE proofs on Solana. The MVP demonstrates that lifecycle on a
real match replay—from halftime trigger to payout—showing how the same engine
can unlock market inventory that is currently too short-lived to list.

The Pages link is a clearly labelled, no-login browser simulation. The video
and full local path demonstrate actual Solana instructions, lamport escrow,
txoracle CPI proof validation, and payout; the browser simulation is never
presented as on-chain activity.

## Problem

Most sports prediction markets are created manually before kickoff and settled
by an operator or a generic oracle. That workflow misses short-lived moments
during the match: someone must notice the event, frame a still-undecided
question, calibrate it, open it quickly, stop accepting positions at the right
time, and later prove the outcome. The operational bottleneck limits both the
number and the quality of live markets.

## Solution

MatchPulse makes that lifecycle deterministic software. Each parameterized,
pre-audited template defines its trigger, wording, lock rule, odds input, proof
keys, and on-chain settlement predicate in advance. The engine can then select
parameters at the right moment without inventing an unreviewed bet.

The implemented template asks, “Will the match finish with at least `N`
goals?” At halftime, the engine chooses `N` from the valid full-match totals
line whose de-margined probability is nearest 50%. A deterministic fallback of
`halftimeTotal + 2` exists for fixtures without usable odds. Positions use a
flat 0.1 SOL stake and form an equal-split pari-mutuel pot; TxLINE probabilities
calibrate the question rather than pricing shares.

## Demo flow

1. Replay the real TxLINE stream for World Cup fixture `18237038`, France v
   Spain on 2026-07-14.
2. Normalize TxLINE's `halftime_finalised` record and fire the one-time trigger
   at sequence 478, score 0–1.
3. Select the real StablePrice totals line 2.5 and create the question “at least
   3 goals?”
4. Create the Market PDA; Player A stakes 0.1 SOL on YES and Player B stakes
   0.1 SOL on NO.
5. Lock at the first second-half update.
6. Receive the `game_finalised` record at sequence 1026, final score 0–2.
7. Submit TxLINE's proof for goal stat keys 1 and 2. MatchPulse builds the
   predicate `stat1 + stat2 < 3` and validates it through `validate_stat_v2`.
8. Settle NO, display the proof transaction, and let Player B claim the 0.2 SOL
   pot.

## How TxODDS / TxLINE is used

TxLINE is load-bearing at four stages:

1. Its historical score stream drives the replay and halftime trigger.
2. Fixture ID, action, phase, and sequence make market creation deterministic.
3. StablePrice consensus odds calibrate the threshold to the closest-to-even
   available question.
4. The final stat-validation payload is checked against TxODDS' Solana-anchored
   daily score root through a CPI into txoracle's `validate_stat_v2`.

The repository includes the complete captured payloads and their provenance so
the demonstration does not depend on old-fixture retention or a private API
token at judging time.

### Exact TxLINE requests used

| Purpose               | Exact request                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| Guest JWT             | `POST https://txline-dev.txodds.com/auth/guest/start`                                                   |
| Historical scores     | `GET https://txline-dev.txodds.com/api/scores/historical/18237038`                                      |
| Fixture validation    | `GET https://txline-dev.txodds.com/api/fixtures/validation?fixtureId=18237038&timestamp=1784063054751`  |
| Halftime odds         | `GET https://txline-dev.txodds.com/api/odds/snapshot/18237038?asOf=1784058876702`                       |
| Final goal-stat proof | `GET https://txline-dev.txodds.com/api/scores/stat-validation?fixtureId=18237038&seq=1026&statKeys=1,2` |

The four authenticated GETs used both a short-lived guest JWT and a long-lived
`X-Api-Token` obtained from the documented devnet subscribe/activate flow. The
committed demo itself makes no TxLINE API request and needs no `.env`, API key,
or token.

## Honest API feedback

**Paste-ready version:** TxLINE's historical `asOf` odds and stat-validation
proof were the strongest features: together they let us reconstruct a real
halftime market and validate its result on-chain. The main friction was
inconsistent response discovery—historical scores arrived as concatenated SSE
frames, production payloads used PascalCase, finished fixtures required an
`asOf` value for odds, and proof period data appeared only inside stat entries.
Clear response schemas, an explicit historical SSE content type, and one worked
`asOf` example would materially reduce integration time.

The historical `asOf` odds feature was the strongest part of the integration:
it returned real fixture-specific consensus odds for a finished match,
including the `OVERUNDER_PARTICIPANT_GOALS` market, and the stat-validation
endpoint returned the complete Merkle proof material needed by the on-chain
CPI.

The main integration friction was payload discoverability and consistency:

- `GET /scores/historical/{fixtureId}` returned concatenated SSE frames rather
  than a JSON array, despite being a finite historical GET.
- Real payloads use PascalCase and differ from the sample/mock assumptions.
- Halftime is expressed as `Action === "halftime_finalised"`, not an `HT` field.
- A finished score record has `StatusId === 100` but no top-level `Period`;
  `period: 100` appears inside each stat entry in the proof response.
- A current odds request for this finished fixture returned `[]`; historical
  odds appeared only when `asOf` was explicitly set inside the match window.
- `validate_stat_v2` returned `false` for a valid proof with a false predicate
  rather than reverting. MatchPulse explicitly rejects that `false` result.

Clearer endpoint response schemas, a documented historical SSE content type,
and a worked `asOf` example would materially shorten integration time.

## Solana implementation

- Anchor program ID:
  `C9LywjeC78XKzNEnxC3RAoXKeWfNhBMQ6MwVi3g5jYYK`.
- Market PDA seeds: `['market', fixture_id_le_i64, template_id_u8]`.
- Position PDA seeds: `['position', market_pubkey, user_pubkey]`.
- Market lifecycle: Open → Locked → Settled, with Void reachable from Open or
  Locked and no regression or re-settlement.
- Fixed lamport escrow in the Market PDA; exact equal-split payouts and refunds
  enforced on-chain.
- Permissionless proof settlement and claims; payouts always go to the owner
  recorded in the Position PDA.
- CPI into TxODDS txoracle with the predicate constructed inside MatchPulse and
  the proof pinned to fixture ID, stat keys 1/2, and period 100.
- Payout-safe close instructions reject while any winner or refund remains
  unpaid.

## Honest trust boundary

For the captured fixture, the Market is created with `requires_proof=true`.
After that flag is set, the authority-only fallback cannot produce a YES or NO
result: any signer may settle, but only a proof that satisfies the predicate
built from the stored threshold can succeed. This makes the outcome
proof-enforced, not keeper-declared.

The full system is not trustless. The keeper supplies the opening score,
threshold, odds-derived flag, sequence, hashes, and `requires_proof` flag, and
controls create/lock timing; MatchPulse records but does not oracle-prove those
opening claims. The authority can also void any Open or Locked market and
refund positions without proving an abandonment reason. Therefore the MVP
prevents a false proof-backed YES/NO outcome, but it does not prevent delayed or
censored creation/locking, or an authority-selected refund instead of
settlement. Fixtures created without a proof use an explicitly trusted keeper
fallback.

## What is complete

- Real 1,027-record TxLINE replay with preserved source sequence numbers.
- Real halftime StablePrice odds and threshold selection.
- Real captured goal-stat proof and txoracle CPI settlement.
- Deterministic Market and Position PDAs.
- On-chain fixed-stake escrow, equal-split claim, void refund, and payout-safe
  cleanup.
- One-screen replay UI with transaction/account references and visible
  simulation labels.
- Twenty Anchor integration tests plus captured-data and engine smoke tests.

## Deliberate non-goals

No mainnet wagering, AI/ML in the runtime market-selection or settlement logic,
AMM/order book, odds-priced shares, variable stakes, multiple simultaneous
fixtures/templates, production keeper decentralization, MEV protection, or
knockout-stage extra-time/penalty logic.

## Clean-clone evaluation

Prerequisites: Node.js 22.18+ (Node 24 verified), pnpm 11.6.0, Rust 1.89.0,
and—only for the full local chain path—Anchor CLI 1.1.2 with Agave/Solana CLI
3.1.10. Internet access is needed for dependency installation and to clone the
txoracle program/root account from devnet.

Credential-free engine and simulated UI:

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm --dir app build
pnpm smoke:engine
pnpm demo:mock
```

No TxLINE credentials are required. The expected terminal line is:

```text
MatchPulse demo server (memory mode, fixture "mock", mock variant "default") listening on http://localhost:8787
```

For the full proof-backed local deployment, the repository owner must first
provide the rotated, ignored program identity at
`.keys/matchpulse-program-keypair.json` with mode 0600, then run:

```bash
pnpm demo:local
```

The expected terminal line is:

```text
MatchPulse demo server (anchor mode, fixture "captured") listening on http://localhost:8787
```

The expected UI result is France 0–2 Spain, threshold 3, outcome NO, “TxLINE
result proven on-chain,” and a 0.2 SOL claim for Player B.

## Sponsor clarification questions

### 1. AI-agent eligibility wording

The listing says AI agents are eligible, while the Hackathon Terms say entries
must be human-created and not materially controlled by an agent. We used
human-directed coding agents as development tools while retaining product
decisions, review, and submission control. Is this eligible, and what
disclosure do you require?

### 2. Redistribution of captured TxLINE responses

May a public hackathon repository redistribute raw TxLINE devnet responses
captured under a valid free-tier subscription—historical score frames, a
point-in-time odds snapshot, fixture validation data, and the stat-validation
proof—solely to make the demo reproducible? The files contain no credentials or
personal data and include endpoint/timestamp provenance. If raw redistribution
is not permitted, may we publish a minimized or transformed fixture, and which
fields must be removed?

## Final submission checklist

- [x] Make `https://github.com/SidharthK2/matchpulse` public.
- [x] Verify the repository and Pages MVP are publicly accessible without an
      account; confirm the demo fits 1280×720 without scrolling.
- [x] Publish and verify the GitHub Pages MVP and hosted MP4 URLs above.
- [ ] Upload the final demo to public Loom/YouTube and replace
      `PUBLIC_VIDEO_URL_REQUIRED`.
- [ ] Deploy program `C9LywjeC78XKzNEnxC3RAoXKeWfNhBMQ6MwVi3g5jYYK` to
      devnet and verify its Explorer link.
- [ ] Resolve the two sponsor questions above; remove or amend captured files
      if required.
- [x] Run the 20-test Anchor suite, TypeScript checks, engine smokes, Rust
      formatting, app build, and documentation checks from the repository root.
- [ ] Re-test every public link in a signed-out browser.
