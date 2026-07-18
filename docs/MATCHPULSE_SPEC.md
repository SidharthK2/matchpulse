# MatchPulse — Frozen MVP Specification (v1)

> Status: FROZEN 2026-07-18. Changes require a deliberate v1.x amendment noted in the changelog at the bottom. Anything not in this document is out of scope.

## Product definition

MatchPulse watches live football score updates from TxLINE. When a match enters a predefined high-tension state, it automatically opens a short-lived binary prediction market on Solana. Users predict whether another goal will be scored, and the market settles from a cryptographically validated TxLINE final score.

## One-line pitch

MatchPulse turns tense second-half football moments into automatically created, verifiably settled micro-markets on Solana.

## Memorable line

When the match tightens, a market opens.

## Problem

Existing prediction markets are generally created manually before a match and settled through an opaque operator or generic oracle. They do not react automatically to meaningful live-match states.

MatchPulse demonstrates that verified live sports data can drive the complete market lifecycle:

1. Detect an opportunity.
2. Create the market.
3. Accept predictions.
4. Lock the market.
5. Verify the final match data.
6. Settle transparently.

## MVP market

Exactly one template is supported:

> Will another goal be scored before the match is finalized?

Outcomes:

- `YES`
- `NO`
- `VOID`

No other market templates are part of the MVP.

## Deterministic opportunity rule

A market is created on the first TxLINE score update satisfying every condition:

- The match is in the second half: phase `H2`.
- At least one goal has already been scored.
- The score difference is zero or one.
- The update sequence is newer than every previously processed sequence.
- No market has previously been created for this fixture.
- The fixture is explicitly configured as eligible for the demo.

In pseudocode:

```text
phase == H2
AND totalGoals >= 1
AND abs(participant1Goals - participant2Goals) <= 1
AND sequence > lastProcessedSequence
AND marketDoesNotExist(fixtureId)
```

"Interesting" therefore has one objective meaning: a second-half match with at least one goal that remains tied or separated by one goal.

## Market timing

- The market opens immediately when the trigger fires.
- The prediction window lasts 20 seconds.
- The opening score and opening TxLINE sequence are immutable.
- Each wallet may submit exactly one prediction.
- A prediction cannot be changed.
- Once the deadline passes, the market can be locked.
- No positions are accepted after locking.

For the MVP, the keeper is trusted to submit the opening score promptly. This is not presented as MEV-safe production infrastructure.

## Settlement rule

Let:

```text
openingTotal = openingParticipant1Goals + openingParticipant2Goals
finalTotal   = finalParticipant1Goals + finalParticipant2Goals
```

Then:

```text
YES  if finalTotal > openingTotal
NO   if finalTotal == openingTotal
VOID if finalTotal < openingTotal
     or the fixture is abandoned/cancelled
     or a valid final TxLINE proof cannot be obtained
```

A final record must represent `game_finalised`. The first MVP supports one completed group-stage fixture, avoiding extra-time and penalty-shootout ambiguity.

## TxLINE's indispensable role

TxLINE is used for all three critical stages:

1. Historical replay or live score updates drive the UI.
2. TxLINE phase, team-goal totals, fixture ID, and sequence drive deterministic market creation.
3. TxLINE's Solana-anchored proof validates the final goal total used for settlement.

The market cannot be created or credibly settled without TxLINE data.

Odds are deliberately excluded from v1. They can improve future opportunity scoring, but they are not necessary for the first complete product and must not become decorative sponsor integration.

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
opening_sequence
settlement_sequence
opening_participant1_goals
opening_participant2_goals
opened_at
lock_at
outcome
opening_payload_hash
settlement_proof_hash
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
submitted_at
bump
```

Prediction values:

```text
0 = No
1 = Yes
```

There are no tokens, deposits, odds, payouts, claims, or pooled funds in the MVP. Positions are proof-of-prediction records.

## Authority model

- A configured keeper creates and locks markets from normalized TxLINE updates.
- Any wallet may create its own Position PDA while the market is open.
- Settlement should be permissionless when supplied with a valid TxLINE proof.
- The authority may void a market only for explicitly supported failure conditions.
- Every authority action is visible on-chain.

## TxLINE proof target

The final settlement predicate uses:

```text
Participant 1 total goals: stat key 1
Participant 2 total goals: stat key 2
Operation: Add
Comparison: GreaterThan
Threshold: openingTotal
```

The intended final integration calls TxLINE's `validate_stat_v2` against its daily score-root PDA.

**Two-predicate settlement (v1 amendment — see Integration notes):** the settle instruction takes the claimed outcome and proves it directly, so a false predicate never needs to be interpreted:

- Settle `YES`: prove `(stat1 + stat2) GreaterThan openingTotal`.
- Settle `NO`: prove `(stat1 + stat2) EqualTo openingTotal` against a `game_finalised` record.
- An invalid proof must revert rather than settle.

If atomic CPI integration cannot be completed before submission, the honest fallback is:

1. Execute and display TxLINE's on-chain validation.
2. Record its proof data and transaction receipt.
3. Have the keeper submit the resulting outcome to MatchPulse.
4. Clearly label settlement as auditable but not yet atomically trustless.

## Normalized off-chain update

Only the adapter knows the external TxLINE payload shape. The rest of MatchPulse consumes:

```text
fixtureId
sequence
observedAt
phase
participant1Goals
participant2Goals
action
rawPayloadHash
```

Raw field names must be mapped from an observed TxLINE payload rather than guessed.

## Demo fixture

Use one completed World Cup group-stage fixture available through TxLINE historical replay.

The fixture ID is configuration. Before integration is considered complete, the repository must contain:

- One captured real replay sequence.
- Its real fixture ID.
- At least one eligible H2 trigger update.
- A later `game_finalised` record.
- Validation data for goal stat keys `1` and `2`.

Mock data remains available only for local tests.

## Demo sequence

The entire demo should take under three minutes:

1. Start replaying the selected fixture.
2. Show the live score and TxLINE sequence changing.
3. The deterministic rule becomes true.
4. MatchPulse automatically creates the market.
5. Wallet A predicts `YES`.
6. Wallet B predicts `NO`.
7. The 20-second window closes.
8. A later replay update contains another goal.
9. The final record arrives.
10. TxLINE validates the final total against its Solana-anchored root.
11. MatchPulse settles `YES`.
12. The UI identifies Wallet A as the winner and displays the market PDA, proof result, and transaction receipt.

## UI scope

One screen only:

- Fixture and live score
- Replay status
- Opportunity-rule indicators
- Active market question
- 20-second countdown
- `YES` and `NO` prediction buttons
- Market lifecycle timeline
- TxLINE verification result
- Winning wallets
- Solana transaction/account links

No dashboards, market discovery, wallet portfolios, animations, or administration interface.

## Explicit non-goals

The MVP does not include:

- Real-money wagering
- Token custody or payouts
- AMM or order book
- Market pricing
- AI
- Odds-based triggers
- Multiple fixtures at once
- Multiple market templates
- Knockout-stage extra time or penalties
- Player props
- Production-grade keeper decentralization
- Production MEV protection
- Arbitrary market creation

## Definition of done

MatchPulse is complete only when one command or UI action can run the full fixture replay and produce:

- An automatically created Market PDA
- Two Position PDAs from distinct users
- A locked market
- A real TxLINE validation result
- A settled outcome
- A visible winner
- A settlement receipt linked to Solana

Anything that does not help achieve this exact sequence is out of scope.

## Integration notes (verified against the devnet IDL, 2026-07-18)

Checked against [txoracle.json](https://github.com/txodds/tx-on-chain/blob/main/examples/devnet/idl/txoracle.json):

- `validate_stat_v2(payload: StatValidationInput, strategy: NDimensionalStrategy)` takes a single read-only `daily_scores_merkle_roots` account. It is declared to return `bool`, but the program also defines error `6021 PredicateFailed` alongside `6023 InvalidStatProof`. It is therefore **unverified whether a false predicate returns `false` or reverts the transaction** — and a CPI cannot catch a revert. The two-predicate settlement design above (prove `GreaterThan` for YES, `EqualTo` for NO) is correct under either semantics and is the frozen approach. Confirm the actual behavior during payload capture.
- `Comparison` supports `GreaterThan`, `LessThan`, `EqualTo`; `BinaryExpression` supports `Add`, `Subtract` — everything the two predicates need exists.
- `fixture_id` is `i64` → Market PDA seed uses 8-byte little-endian encoding.
- Demo pacing: the 20-second window requires two wallet signatures during a live demo. Since replay pacing is under our control, the demo harness should auto-submit Wallet A/B predictions (pre-funded local keypairs) rather than rely on manual signing.

## Changelog

- **v1 (2026-07-18):** Initial freeze. Amendment folded in at freeze time: NO settles via a second `EqualTo` predicate rather than by interpreting a false `GreaterThan` proof (see Integration notes).
