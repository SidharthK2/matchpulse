# txodds-world-cup-starter

Environment-validation starter for the Solana/TxODDS hackathon. It proves the
local toolchain works end-to-end with one small PDA-backed Anchor program
("settlement guard") plus a clearly-bounded TxODDS adapter area. **This is not
the hackathon submission.**

## Toolchain (verified working together)

| Tool | Version |
| --- | --- |
| Rust | 1.96.0 (program pinned to 1.89.0 via `rust-toolchain.toml`) |
| Solana CLI (Agave) | 3.1.10 (pinned by avm as Anchor 1.1.2's companion) |
| Anchor CLI | 1.1.2 (via avm) |
| Surfpool | 1.5.0 (installed, but see Known limitations) |
| Node | 24.x, pnpm 11.x (no yarn/nvm — pnpm is the package manager) |

PATH additions live in `~/.zprofile` / `~/.profile` (Solana) and
`~/.local/bin` (Surfpool). avm/anchor come from `~/.cargo/bin`.

## Everyday commands

```bash
cd ~/repos/solana/txodds-world-cup-starter
anchor build                      # compile program + regenerate IDL/types
anchor test --validator legacy    # build, deploy to throwaway local validator, run mocha
pnpm txodds:mock                  # run the mock TxODDS normalization script
pnpm check                        # prettier + tsc + anchor test
```

`pnpm test:program` == `anchor test --validator legacy`.

## Project structure

```
programs/txodds-world-cup-starter/src/lib.rs   the whole on-chain program
tests/txodds-world-cup-starter.ts              mocha integration tests (TS)
target/idl/ , target/types/                    generated IDL + TS types (after build)
src/txodds/                                    TxODDS adapter boundary (internal model)
scripts/inspect-match-update.ts                mock feed → normalize → hash demo
fixtures/mock-match-update.json                hand-written mock (NOT TxODDS schema)
docs/EVM_TO_SOLANA.md                          EVM→Solana cheat sheet
.keys/hackathon-devnet.json                    burner wallet (gitignored, never commit)
```

## Wallet

Project-specific burner only, at `.keys/hackathon-devnet.json`
(pubkey `rTvMdxj6fShC121kFf1P6CvHAyCrBakFcekDoN2ErfJ`), wired up in
`Anchor.toml` `[provider]`. It holds nothing real. Never reuse a funded
wallet here; never commit `.keys/`.

## How the pieces fit (EVM translation)

- **PDA seed**: each match's state account lives at an address derived from
  `["match", u64_le(match_id)]` + program id — the moral equivalent of
  `mapping(uint64 => MatchSettlement)` storage slot derivation, but the
  "slot" is a standalone account. Rust side: `seeds = [MATCH_SEED,
  match_id.to_le_bytes()]` in `lib.rs`; TS side: `matchPda()` in the test.
- **Test → program flow**: `anchor build` emits `target/idl/*.json` (the ABI)
  and `target/types/*.ts`. The test does
  `program.methods.initializeMatch(id).accountsPartial({...}).rpc()` — Anchor
  encodes the instruction, lists the accounts, signs with the provider
  (burner) wallet, sends to the local validator, and the generated types keep
  it all typed. `anchor test` orchestrates: build → start throwaway
  validator → deploy → run mocha → tear down.
- **Auth**: `update_settlement` is guarded by `has_one = authority` +
  `Signer` — the on-chain `msg.sender == owner` check. See
  `docs/EVM_TO_SOLANA.md` for the full mapping.

## Localnet vs devnet

Everything defaults to **localnet** (`Anchor.toml` cluster + `solana config`
set to `http://localhost:8899`). For a devnet experiment:

```bash
solana config set --url devnet          # or pass --url devnet per command
solana balance .keys/hackathon-devnet.json --url devnet
solana airdrop 2 rTvMdxj6fShC121kFf1P6CvHAyCrBakFcekDoN2ErfJ --url devnet
anchor deploy --provider.cluster devnet # needs ~2 SOL of devnet funds
solana config set --url localhost       # switch back when done
```

Never point this project at mainnet; the burner must never hold real funds.

## Known limitations

- **Surfpool backend gap**: `anchor test` defaults to Surfpool, which starts
  a simnet but never deploys the program (tests fail with "This program may
  not be used for executing instructions"). Until that's understood, always
  use `--validator legacy` (already baked into the pnpm scripts).
- Tests fund the burner via an airdrop `before()` hook, so they work on any
  local backend regardless of genesis funding.
- `single`-file program template — fine for learning; switch to the
  `multiple` template layout if the real project grows.
- Node 24 runs the `src/txodds` TypeScript natively (type stripping); imports
  there need explicit `.ts` extensions and `import type` for type-only
  imports.

## Replace after official TxODDS docs arrive

- [ ] Real feed payload shape → rewrite `src/txodds/types.ts` +
      `normalizeMatchUpdate()` in `src/txodds/adapter.ts` (TODO markers inside).
- [ ] Transport (REST/stream/SSE?) + auth → new client next to `adapter.ts`,
      credentials via `.env` (see `.env.example`; never commit real values).
- [ ] Replace `fixtures/mock-match-update.json` with a captured real payload.
- [ ] Decide what actually goes on-chain (status codes, hash definition,
      match id mapping) — current choices are placeholders.
