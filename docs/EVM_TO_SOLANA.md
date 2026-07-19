# EVM → Solana, for a Solidity/Foundry engineer

## Terminology mappings

| EVM                          | MatchPulse on Solana                                     |
| ---------------------------- | -------------------------------------------------------- |
| Contract                     | Program (code) plus separate state accounts              |
| Contract storage             | `Market` and `Position` accounts owned by the program    |
| Function call                | Instruction                                              |
| ABI                          | IDL at `target/idl/matchpulse.json` after `anchor build` |
| `msg.sender`                 | Explicit signer account in the instruction account list  |
| Mapping-derived storage slot | PDA (program-derived address)                            |
| Contract-to-contract call    | CPI (cross-program invocation)                           |
| ETH held by a contract       | Lamports held above the Market PDA's rent reserve        |
| Foundry Anvil                | `solana-test-validator`                                  |
| viem / ethers                | `@anchor-lang/core` TypeScript client                    |

## The mental model shift

**The program and its state are separate.**
`C9LywjeC78XKzNEnxC3RAoXKeWfNhBMQ6MwVi3g5jYYK` is the address used by the
MatchPulse executable when deployed. Each market and position is a different
account owned by that program, rather than entries in one contract's storage
mapping.

**Transactions list every account they touch.** There is no dynamic storage
access. The client must pass every account an instruction reads or writes —
for proof settlement that includes the Market PDA, txoracle program, and the
correct daily score-root PDA.

**Account ownership = write permission.** Only the program that owns an
account may modify its data. The runtime enforces this before your code runs.

**PDAs replace mapping keys.** MatchPulse derives:

```text
Market:   ["market", fixture_id as LE i64, template_id as u8]
Position: ["position", market pubkey, user pubkey]
```

A PDA has no private key. Its seeds prove which logical record it is, and the
program can mutate it after Anchor validates those seeds. One Position PDA per
`(market, user)` makes a second prediction from the same wallet fail at account
initialization.

**Constraints are the security boundary.** In Anchor, the `#[derive(Accounts)]`
struct is where auth happens — the equivalent of your `require(msg.sender ==
owner)` lives in attributes:

- `Signer<'info>` — this account must have signed the tx (`msg.sender` proof).
- `#[account(mut)]` — account may be written; omitting it rejects writes.
- `seeds = [...], bump` — the passed account must be exactly this PDA;
  a forged look-alike account fails verification.
- `has_one = authority` — field stored in state must equal the passed
  signer (used for keeper-only lock, fallback settlement, void, and cleanup).
- `init, payer, space` — creates the account, charges rent to payer.
- `Account<'info, T>` — checks the account is owned by this program and
  deserializes as `T` (8-byte discriminator prevents type confusion).

## Escrow and payout

`predict` transfers exactly `market.stake_lamports` from the user to the Market
PDA. That is a system-program CPI, not an SPL-token transfer. The market's
tracked pot sits above its rent-exempt balance. After settlement, `claim`
directly moves lamports from the program-owned Market PDA to the user recorded
in the Position PDA. Any signer can pay to crank a claim, but cannot redirect
the payout.

`close_market` computes the total still owed and rejects while a winner or
refund remains unpaid. The authority receives only rent and any integer-
division remainder after all obligations are satisfied.

## Oracle CPI versus an EVM oracle callback

There is no asynchronous callback. A caller submits the captured TxLINE proof
to `settle_market_with_proof`; MatchPulse constructs the total-goals predicate
inside its own instruction and synchronously CPIs into TxODDS txoracle's
`validate_stat_v2`. The same Solana transaction either validates the proof and
writes the outcome or fails atomically.

The handler pins the payload to the Market's fixture ID, goal stat keys 1 and 2,
and full-match period 100. YES proves `stat1 + stat2 > N - 1`; NO proves
`stat1 + stat2 < N`. A false oracle return is explicitly rejected.

## Authority and permissionless paths

- Keeper authority: `create_market`, `lock_market`, proof-less
  `settle_market`, `void_market`, and finished-account cleanup.
- Any position owner: `predict` while Open.
- Any fee payer: `settle_market_with_proof` and `claim`; a valid proof or
  recorded payout owner is the authorization.

A `requires_proof` market rejects the keeper-only YES/NO fallback. That does not
make the whole lifecycle trustless: the keeper still supplies opening fields
and timing, and the authority may void any Open or Locked market without an
on-chain proof of abandonment. The precise boundary is documented in
[`CONTRACTS.md`](CONTRACTS.md#trust-boundary).

**Fees & rent.** No gas auction; fees are per-signature (plus optional
priority fees). Accounts carry a "rent-exempt" lamport balance proportional
to their size. Local/devnet SOL in this repository has no mainnet value.
