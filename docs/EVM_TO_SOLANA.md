# EVM → Solana, for a Solidity/Foundry engineer

## Terminology mappings

| EVM | Solana |
| --- | --- |
| Contract | Program (code only, stateless) |
| Contract storage | Separate data accounts owned by the program |
| Function call | Instruction |
| ABI | IDL (`target/idl/*.json`) |
| `msg.sender` | Explicit signer account passed into the instruction |
| Mapping-derived storage slot | Usually a PDA (program-derived address) |
| Contract-to-contract call | CPI (cross-program invocation) |
| ERC-20 | SPL Token (one shared token program + mint/token accounts) |
| Foundry anvil | Local validator / Surfpool |
| viem / ethers | `@anchor-lang/core` TypeScript client |

## The mental model shift

**Programs don't own their state implicitly.** On EVM, a contract *is* its
storage. On Solana, a program is pure code; state lives in separate accounts.
`MatchSettlement` here is one account per match, not a mapping inside the
program.

**Transactions list every account they touch.** There is no dynamic storage
access. The client must pass every account an instruction reads or writes —
that's why the TypeScript test passes `settlement` and `authority` explicitly.

**Account ownership = write permission.** Only the program that owns an
account may modify its data. The runtime enforces this before your code runs.

**PDAs replace mapping keys.** A PDA is an address derived from seeds +
program id (`["match", match_id_le_bytes]` here). It has **no private key** —
nobody can ever sign as it with a wallet. The deriving program can "sign" for
it programmatically (used in CPIs, e.g. a vault paying out).

**Constraints are the security boundary.** In Anchor, the `#[derive(Accounts)]`
struct is where auth happens — the equivalent of your `require(msg.sender ==
owner)` lives in attributes:

- `Signer<'info>` — this account must have signed the tx (`msg.sender` proof).
- `#[account(mut)]` — account may be written; omitting it rejects writes.
- `seeds = [...], bump` — the passed account must be exactly this PDA;
  a forged look-alike account fails verification.
- `has_one = authority` — field stored in state must equal the passed
  account's key (our access control on `update_settlement`).
- `init, payer, space` — creates the account, charges rent to payer.
- `Account<'info, T>` — checks the account is owned by this program and
  deserializes as `T` (8-byte discriminator prevents type confusion).

Forgetting a constraint is the Solana equivalent of an unprotected
`selfdestruct` — most Solana exploits are missing account validation, not
reentrancy.

**Fees & rent.** No gas auction; fees are per-signature (plus optional
priority fees). Accounts carry a "rent-exempt" lamport balance proportional
to their size — that's the transfer you see when `init` runs.
