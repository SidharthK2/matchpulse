# MatchPulse — Frozen MVP Specification (v1.3.2)

> Status: FROZEN 2026-07-19 (v1.3.2). Changes require a deliberate amendment noted in the changelog at the bottom. Anything not in this document is out of scope.

## Product definition

MatchPulse watches live football data from TxLINE. At halftime of an eligible fixture, it automatically opens a binary total-goals prediction market on Solana, with the goal threshold selected from TxLINE consensus odds. Users predict whether the match will reach the threshold, and the market settles from a cryptographically validated TxLINE final score.

## One-line pitch

MatchPulse turns halftime into an automatically created, odds-calibrated, verifiably settled micro-market on Solana.

## Memorable line

When the whistle blows for halftime, a market opens.

## Problem

Existing prediction markets are generally created manually before a match and settled through an opaque operator or generic oracle. They do not react automatically to live match state, and their questions are not calibrated to be genuinely uncertain.

MatchPulse demonstrates that verified live sports data can drive the complete market lifecycle:

1. Detect the moment (halftime of an eligible fixture).
2. Calibrate the question (odds-selected threshold nearest 50%).
3. Create the market.
4. Accept predictions.
5. Lock the market.
6. Verify the final match data.
7. Settle transparently.

## MVP market

Exactly one template is supported:

> Will the match finish with at least `N` goals?

`N` is fixed at market creation and immutable. Outcomes:

- `YES`
- `NO`
- `VOID`

No other market templates are part of the MVP.

## Deterministic opportunity rule

A market is created on the first TxLINE score update satisfying every condition:

- The match has reached halftime: phase `HT`.
- The update sequence is newer than every previously processed sequence.
- No market has previously been created for this fixture.
- The fixture is explicitly configured as eligible for the demo.

In pseudocode:

```text
phase == HT
AND sequence > lastProcessedSequence
AND marketDoesNotExist(fixtureId)
AND fixtureIsEligible(fixtureId)
```

## Threshold selection

At trigger time the keeper selects `N`:

```text
if the captured odds data for this fixture contains a full-match
total-goals (over/under) market at halftime:
    take the totals line L whose over/under implied probabilities are
    nearest to 50% (StablePrice consensus, de-margined)
    N = ceil(L)            # line 3.5 -> "at least 4 goals"
    odds_derived = true
else:
    N = halftimeTotal + 2  # fallback: two more goals
    odds_derived = false
```

Odds **enhance** the trigger; they are never a hard dependency. If halftime odds are missing, unreplayable, or lack a totals market, the fallback threshold is used and the demo proceeds unchanged. The UI labels which mode produced `N`.

`N` must satisfy `N > halftimeTotal` (otherwise the outcome would already be determined); if the odds-derived line violates this, fall back.

## Market timing

- The market opens immediately when the halftime trigger fires.
- The threshold `N`, halftime score, and opening TxLINE sequence are immutable.
- Each wallet may submit exactly one prediction.
- A prediction cannot be changed.
- The keeper locks the market on the first processed update with phase `H2` (second-half kickoff). No positions are accepted after locking.
- In replay, halftime pacing is under our control, so the prediction window is as long as the demo needs. A live deployment would need a guaranteed minimum window; that is out of scope.

For the MVP, the keeper is trusted to create and lock markets promptly. It also
supplies the recorded opening score, sequence/hash, threshold derivation, and
`requires_proof` flag; those opening inputs are not oracle-validated by the
program. This is not presented as MEV-safe production infrastructure.

## Settlement rule

Let:

```text
finalTotal = finalParticipant1Goals + finalParticipant2Goals
```

Then:

```text
YES  if finalTotal >= N
NO   if finalTotal <  N
VOID if the fixture is abandoned/cancelled
     or a valid final TxLINE proof cannot be obtained
```

A raw final score record must have `Action === "game_finalised"` and
`StatusId === 100`. Real score records have no top-level `Period`; full-match
`period === 100` is carried by each `statsToProve[]` entry returned by the
stat-validation endpoint and is enforced during proof settlement. The first MVP
supports one completed group-stage fixture, avoiding extra-time and
penalty-shootout ambiguity.

## TxLINE's indispensable role

TxLINE is used for all four critical stages:

1. Historical replay or live score updates drive the UI.
2. TxLINE phase, fixture ID, and sequence drive deterministic market creation.
3. TxLINE StablePrice consensus odds calibrate the market threshold.
4. TxLINE's Solana-anchored proof validates the final goal total used for settlement.

The selected real demo uses TxLINE at all four stages. Score data is essential
to the trigger and proof-backed settlement; odds are load-bearing when present
because they select the question, with the explicitly labelled fallback above
for a fixture that lacks usable totals odds.

## On-chain design

### Market PDA

Seeds:

```text
["market", fixture_id_le, template_id]
```

`fixture_id` is an `i64` in the TxLINE oracle IDL; the seed is its 8-byte little-endian encoding.

Important fields:

```text
authority
fixture_id
template_id
status
threshold              // N
odds_derived           // bool: threshold from odds vs fallback
opening_sequence       // halftime record sequence
settlement_sequence
halftime_participant1_goals
halftime_participant2_goals
opened_at
locked_at
outcome
opening_payload_hash
settlement_proof_hash
stake_lamports
yes_count
no_count
pot_lamports
claimed_lamports
requires_proof
bump
```

Status values:

```text
0 = Open
1 = Locked
2 = Settled
3 = Void
```

Allowed transitions:

```text
Open -> Locked
Locked -> Settled
Open -> Void
Locked -> Void
```

No regression or re-settlement is allowed.

### Position PDA

Seeds:

```text
["position", market_pubkey, user_pubkey]
```

Fields:

```text
market
user
prediction
claimed
submitted_at
bump
```

Prediction values:

```text
0 = No
1 = Yes
```

**Stakes (v1.3):** each position stakes a fixed amount of SOL (0.1 SOL in the demo), escrowed in the Market PDA. Winners split the pot equally via a permissionless `claim`; void or zero-winner markets refund stakes. There is no odds-based pricing, no AMM, and no variable position sizing — the stake is flat and the split is equal.

## Authority model

- A configured keeper creates and locks markets from normalized TxLINE updates.
- Any wallet may create its own Position PDA while the market is open.
- Settlement is permissionless when supplied with a valid TxLINE proof.
- On a market created with `requires_proof = true`, the authority-only
  `settle_market` fallback is rejected, so it cannot write a YES/NO outcome.
- The creator supplies `requires_proof` and the other opening fields; their
  truth is not independently established by the MatchPulse program.
- The authority can void any Open or Locked market. The intended policy is to
  do so only for abandonment/cancellation or unavailable proof, but the program
  does not verify a void reason. Void positions are refundable.
- Every authority action is visible on-chain.

Therefore “proof-enforced” applies narrowly to the YES/NO outcome of a market
already pinned to proof settlement. Keeper timing, opening inputs, and the
choice to void instead of settle remain trusted.

## TxLINE proof target

Settlement uses full-match goal stat keys `1` (participant 1 goals) and `2` (participant 2 goals) via TxLINE's `validate_stat_v2` against its daily score-root PDA.

**Two-predicate settlement:** the settle instruction takes the claimed outcome and proves it directly, so a false predicate never needs to be interpreted:

- Settle `YES`: prove `(stat1 + stat2) GreaterThan (N - 1)`.
- Settle `NO`: prove `(stat1 + stat2) LessThan N` against a `game_finalised` record.
- An invalid proof must revert rather than settle.

The threshold is static and known at creation, so neither predicate depends on on-chain captured opening state.

The atomic CPI integration is implemented. The legacy authority settlement
instruction remains only for fixtures created with `requires_proof = false` and
is labelled keeper-submitted. There is no silent fallback if a proof-pinned
settlement fails.

## Normalized off-chain update

Only the adapter knows the external TxLINE payload shapes. The rest of MatchPulse consumes:

```text
// score update
fixtureId
sequence
observedAt
phase
participant1Goals
participant2Goals
action
rawPayloadHash

// odds observation (optional)
fixtureId
observedAt
totalsLine          // e.g. 3.5
overImpliedPct
underImpliedPct
rawPayloadHash
```

Raw field names must be mapped from observed TxLINE payloads rather than guessed. Odds parsing must inspect `SuperOddsType` and `MarketParameters` dynamically — totals-market presence is fixture-specific and must not be assumed.

## Demo fixture

The selected fixture is World Cup fixture `18237038`, France v Spain on
2026-07-14 (HT 0–1, final 0–2), completed in regulation. The repository
contains captured JSON for:

- The full real score replay sequence, including raw
  `Action === "halftime_finalised"` and later `game_finalised` records (the
  adapter normalizes these phases to `HT` and `FINAL`).
- The fixture's real fixture ID.
- The halftime-time odds data (or a recorded determination that no totals market / odds replay is available, activating fallback mode).
- The settlement Merkle proof data for goal stat keys `1` and `2` — captured at fixture-selection time, not fetched fresh at demo time, since proof-endpoint retention for old fixtures is unconfirmed.

Mock data remains available for isolated engine tests and the explicitly
labelled in-memory demo; the captured fixture is the default local replay.

## Demo sequence

The entire demo should take under three minutes:

1. Start replaying the selected fixture.
2. Show the live score and TxLINE sequence changing.
3. The halftime record arrives; the trigger fires.
4. MatchPulse selects `N` from consensus odds (or fallback) and automatically creates the market.
5. The UI shows the question, the odds-implied probability, and how `N` was derived.
6. Wallet A predicts `YES`.
7. Wallet B predicts `NO`.
8. Replay resumes; the first `H2` update locks the market.
9. Later updates show more goals; the final record arrives.
10. TxLINE validates the final total against its Solana-anchored root.
11. MatchPulse settles the proven outcome.
12. The UI identifies the winning wallet and displays the market PDA, proof result, and transaction receipt.

## UI scope

One screen only:

- Fixture and live score
- Replay status
- Trigger indicator (waiting for halftime / fired)
- Active market question with threshold `N` and its derivation (odds line + implied probability, or fallback)
- Market open/locked state
- `YES` and `NO` prediction buttons
- Market lifecycle timeline
- TxLINE verification result
- Winning wallets
- Solana transaction/account links

No dashboards, market discovery, wallet portfolios, animations, or administration interface.

## Explicit non-goals

The MVP does not include:

- Real-money wagering (stakes are devnet/local SOL with a flat 0.1 SOL size)
- SPL-token custody
- AMM or order book
- Market pricing (odds calibrate the question; payouts are an equal pot split, never odds-priced)
- AI
- Multiple fixtures at once
- Multiple market templates
- Next-goal / next-action / time-boxed markets
- Player, card, or corner markets
- Knockout-stage extra time or penalties
- Production-grade keeper decentralization
- Production MEV protection
- Arbitrary market creation

## Definition of done

MatchPulse is complete only when one command or UI action can run the full fixture replay and produce:

- An automatically created Market PDA with an odds-derived (or explicitly fallback) threshold
- Two Position PDAs from distinct users
- A locked market
- A real TxLINE validation result
- A settled outcome
- A visible winner
- A settlement receipt linked to Solana

Anything that does not help achieve this exact sequence is out of scope.

## Integration notes (verified against the devnet IDL, 2026-07-18)

Checked against [txoracle.json](https://github.com/txodds/tx-on-chain/blob/main/examples/devnet/idl/txoracle.json):

- ~~Unverified whether a false predicate returns `false` or reverts~~ **RESOLVED (2026-07-18, empirically):** `validate_stat_v2` returns `bool` via CPI return data and does NOT revert on a false predicate (tests settle the same real proof as NO → succeeds, YES → oracle returns `false`, our `require!` rejects with `InvalidProof`). The two-predicate design was correct under either semantics and is what shipped; an invalid proof (tampered Merkle node) errors inside txoracle's own handler and reverts the CPI.
- `Comparison` supports `GreaterThan`, `LessThan`, `EqualTo`; `BinaryExpression` supports `Add`, `Subtract` — everything both predicates need exists.
- `fixture_id` is `i64` → Market PDA seed uses 8-byte little-endian encoding.
- ~~Open question: odds replayability~~ **RESOLVED (2026-07-18):** historical odds replay works via `GET /odds/snapshot/{id}?asOf=<timestamp>` (without `asOf` the endpoint returns `[]` for finished fixtures). The captured fixture had a real `OVERUNDER_PARTICIPANT_GOALS` totals market at halftime, so the trigger runs in enhanced (odds-derived) mode on real data.
- Demo pacing: the prediction window requires two wallet signatures during a live demo. The demo harness should auto-submit Wallet A/B predictions (pre-funded local keypairs) rather than rely on manual signing.

## Changelog

- **v1.3.2 (2026-07-19):** Documentation-only reconciliation before
  submission: recorded the observed final-record shape (no top-level Period),
  the shipped CPI path, complete state fields, exact authority/void trust
  boundary, and the selected captured fixture. No program behaviour changed.
- **v1.3.1 (2026-07-18):** Trust-gap fixes from external review. (1) `requires_proof` flag on Market: set at creation when a TxLINE proof exists; the authority fallback `settle_market` is rejected on-chain for such markets (`ProofRequired`) — it cannot write a YES/NO outcome on a proof-pinned market. (2) `close_market` requires all owed payouts claimed (`PayoutsOutstanding`) — the authority can never sweep the pot from unclaimed winners. (3) Halftime pause is now deterministic: replay holds at HT until both demo positions land (auto-continue), an explicit continue command, or a long safety timeout — replacing the unreliable 5-second window. (4) Memory-mode settlement is labeled SIMULATED; on-chain wording is reserved for the real CPI. (5) Replay updates are serialized behind the previous chain action.
- **v1.3 (2026-07-18):** Stakes layer added (un-freezing the payouts non-goal in bounded form). `predict` escrows a flat 0.1 SOL stake into the Market PDA; new permissionless `claim` pays winners an equal pot split (refunds on Void or zero-winner markets); `close_position` refuses to close a position with an unclaimed payout; the demo sweep also voids orphaned Open/Locked markets from aborted runs so re-runs are always self-healing. Verified: 18 anchor tests incl. exact-payout assertion; full e2e with winner claiming 0.2 SOL on-chain.
- **v1.2 (2026-07-18):** All three integration prerequisites completed. (1) Real TxLINE data captured for World Cup fixture 18237038 (France v Spain) via the devnet free-tier subscription flow — score replay, halftime odds, and stat-key-1/2 settlement proofs — and the demo replays it by default. (2) `settle_market_with_proof` implemented: permissionless CPI into txoracle `validate_stat_v2` with the strategy built on-chain from market state, proof pinned to the market's fixture/stat keys/period; keeper-submitted `settle_market` remains as fallback for proof-less fixtures. Verified end to end on a validator with the oracle program + daily-roots account cloned from devnet. (3) Odds replayability confirmed (`asOf` parameter) — enhanced trigger mode on real data. Empirical finding recorded: `validate_stat_v2` returns `bool`, no revert on false predicate.
- **v1.1.1 (2026-07-18):** Added `close_market` / `close_position` instructions (authority-only, valid only on Settled/Void markets; rent returned to payer). Rent hygiene enabling demo re-runs on the same validator — the Market PDA is deterministic per fixture, so a finished market must be closed before the fixture can be replayed. Outcomes are final before closing is possible; lifecycle semantics unchanged.
- **v1.1 (2026-07-18):** Template changed from "another goal before finalized" (H2 tension trigger, 20-second window) to "at least N goals" (halftime trigger, odds-calibrated threshold, lock at second-half kickoff). Motivation: static threshold makes both settlement predicates independent of on-chain opening state; window becomes minutes instead of 20 seconds; odds become load-bearing sponsor integration with a specified fallback (`N = halftimeTotal + 2`) so the demo never depends on odds replayability. Market PDA swaps `opening_*_goals` semantics for `threshold` + `odds_derived` + recorded halftime score. Odds-based triggers removed from non-goals (now in scope in this bounded form).
- **v1 (2026-07-18):** Initial freeze. Amendment folded in at freeze time: NO settles via a second predicate rather than by interpreting a false `GreaterThan` proof (see Integration notes).
