// MatchPulse: halftime-triggered, odds-calibrated binary total-goals
// prediction market. See docs/MATCHPULSE_SPEC.md and docs/CONTRACTS.md
// (section 2) for the authoritative product/interface definitions.
//
// Exactly one template is supported: "Will the match finish with at least
// N goals?" (template_id == TEMPLATE_TOTAL_GOALS). Positions stake real
// lamports into a fixed-stake escrow held by the Market PDA itself; claims,
// refunds, and rent-reclaim on close are all permissionless cranks guarded
// by on-chain invariants (see docs/CONTRACTS.md section 2).

use anchor_lang::prelude::*;

declare_id!("C9LywjeC78XKzNEnxC3RAoXKeWfNhBMQ6MwVi3g5jYYK");

// Typed CPI into TxODDS' txoracle program (see
// `programs/matchpulse/idls/txoracle.json`, copied verbatim from
// `github.com/txodds/tx-on-chain`'s `examples/devnet/idl/txoracle.json`).
// `declare_program!` generates `txoracle::{cpi, types, program, ID, ...}`
// from that IDL at build time (searches `idls/` in ancestors of
// `CARGO_MANIFEST_DIR`) — no manual CPI/discriminator plumbing needed.
// This path worked cleanly against anchor-lang 1.1.2; no manual-CPI
// fallback was required.
declare_program!(txoracle);

#[program]
pub mod matchpulse {
    use super::*;

    /// Creates the `Market` PDA for `(fixture_id, template_id)`. Signer
    /// becomes the stored authority (the keeper). `threshold` must exceed
    /// the halftime goal total (otherwise the outcome would already be
    /// determined) and only the total-goals template is supported.
    pub fn create_market(
        ctx: Context<CreateMarket>,
        fixture_id: i64,
        template_id: u8,
        threshold: u8,
        odds_derived: bool,
        opening_sequence: u64,
        halftime_participant1_goals: u8,
        halftime_participant2_goals: u8,
        opening_payload_hash: [u8; 32],
        stake_lamports: u64,
        requires_proof: bool,
    ) -> Result<()> {
        require!(
            template_id == TEMPLATE_TOTAL_GOALS,
            ErrorCode::InvalidTemplate
        );

        let halftime_total = halftime_participant1_goals
            .checked_add(halftime_participant2_goals)
            .ok_or(ErrorCode::InvalidThreshold)?;
        require!(threshold > halftime_total, ErrorCode::InvalidThreshold);
        require!(stake_lamports > 0, ErrorCode::InvalidStake);

        let market = &mut ctx.accounts.market;
        market.authority = ctx.accounts.authority.key();
        market.fixture_id = fixture_id;
        market.template_id = template_id;
        market.status = STATUS_OPEN;
        market.threshold = threshold;
        market.odds_derived = odds_derived;
        market.opening_sequence = opening_sequence;
        market.settlement_sequence = 0;
        market.halftime_participant1_goals = halftime_participant1_goals;
        market.halftime_participant2_goals = halftime_participant2_goals;
        market.opened_at = Clock::get()?.unix_timestamp;
        market.locked_at = 0;
        market.outcome = OUTCOME_NO;
        market.opening_payload_hash = opening_payload_hash;
        market.settlement_proof_hash = [0u8; 32];
        market.stake_lamports = stake_lamports;
        market.yes_count = 0;
        market.no_count = 0;
        market.pot_lamports = 0;
        market.claimed_lamports = 0;
        market.requires_proof = requires_proof;
        market.bump = ctx.bumps.market;
        Ok(())
    }

    /// Creates the caller's `Position` PDA recording a single, immutable
    /// prediction, and transfers `market.stake_lamports` from the caller
    /// into the Market PDA account itself (the pot rides on top of the
    /// account's rent-exempt balance; see docs/CONTRACTS.md's "Stakes"
    /// section). Requires the market to still be Open; the PDA `init`
    /// constraint enforces one position per (market, user).
    pub fn predict(ctx: Context<Predict>, prediction: u8) -> Result<()> {
        require!(
            ctx.accounts.market.status == STATUS_OPEN,
            ErrorCode::MarketNotOpen
        );
        require!(prediction <= 1, ErrorCode::InvalidPrediction);

        let stake_lamports = ctx.accounts.market.stake_lamports;
        anchor_lang::system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                anchor_lang::system_program::Transfer {
                    from: ctx.accounts.user.to_account_info(),
                    to: ctx.accounts.market.to_account_info(),
                },
            ),
            stake_lamports,
        )?;

        let market = &mut ctx.accounts.market;
        if prediction == PREDICTION_YES {
            market.yes_count = market
                .yes_count
                .checked_add(1)
                .ok_or(ErrorCode::MathOverflow)?;
        } else {
            market.no_count = market
                .no_count
                .checked_add(1)
                .ok_or(ErrorCode::MathOverflow)?;
        }
        market.pot_lamports = market
            .pot_lamports
            .checked_add(stake_lamports)
            .ok_or(ErrorCode::MathOverflow)?;

        let position = &mut ctx.accounts.position;
        position.market = ctx.accounts.market.key();
        position.user = ctx.accounts.user.key();
        position.prediction = prediction;
        position.claimed = false;
        position.submitted_at = Clock::get()?.unix_timestamp;
        position.bump = ctx.bumps.position;
        Ok(())
    }

    /// Permissionless claim: pays out (or refunds) a position once its
    /// market is Settled or Void, per the payout rule in
    /// docs/CONTRACTS.md's "Stakes" section. Any signer may crank this
    /// (fee payer only) — lamports always go to the account recorded as
    /// `position.user`, constrained by `address`.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let market_status = ctx.accounts.market.status;
        require!(
            market_status == STATUS_SETTLED || market_status == STATUS_VOID,
            ErrorCode::MarketStillActive
        );
        require!(!ctx.accounts.position.claimed, ErrorCode::NothingToClaim);

        let stake_lamports = ctx.accounts.market.stake_lamports;
        let outcome = ctx.accounts.market.outcome;
        let winner_count = if outcome == OUTCOME_YES {
            ctx.accounts.market.yes_count
        } else {
            ctx.accounts.market.no_count
        };

        let payout = if market_status == STATUS_VOID || winner_count == 0 {
            stake_lamports
        } else if ctx.accounts.position.prediction == outcome {
            ctx.accounts.market.pot_lamports / winner_count as u64
        } else {
            return err!(ErrorCode::NothingToClaim);
        };

        let market = &mut ctx.accounts.market;
        let new_claimed_lamports = market
            .claimed_lamports
            .checked_add(payout)
            .ok_or(ErrorCode::MathOverflow)?;
        require!(
            new_claimed_lamports <= market.pot_lamports,
            ErrorCode::MathOverflow
        );

        **market.to_account_info().try_borrow_mut_lamports()? = market
            .to_account_info()
            .lamports()
            .checked_sub(payout)
            .ok_or(ErrorCode::MathOverflow)?;
        **ctx.accounts.user.try_borrow_mut_lamports()? = ctx
            .accounts
            .user
            .lamports()
            .checked_add(payout)
            .ok_or(ErrorCode::MathOverflow)?;

        market.claimed_lamports = new_claimed_lamports;

        let position = &mut ctx.accounts.position;
        position.claimed = true;
        Ok(())
    }

    /// Moves an Open market to Locked (no further predictions accepted).
    /// Only the stored authority may sign (enforced by `has_one`).
    pub fn lock_market(ctx: Context<LockMarket>) -> Result<()> {
        let market = &mut ctx.accounts.market;
        require!(market.status == STATUS_OPEN, ErrorCode::MarketNotOpen);

        market.status = STATUS_LOCKED;
        market.locked_at = Clock::get()?.unix_timestamp;
        Ok(())
    }

    /// Moves a Locked market to Settled with the proven `outcome` (0 No,
    /// 1 Yes). No re-settlement is possible once Settled. This is the
    /// keeper-submitted fallback path: permitted ONLY when
    /// `market.requires_proof == false`, so the authority can never bypass
    /// proof settlement on a market pinned to proof-only settlement.
    pub fn settle_market(
        ctx: Context<SettleMarket>,
        outcome: u8,
        settlement_sequence: u64,
        settlement_proof_hash: [u8; 32],
    ) -> Result<()> {
        require!(outcome <= 1, ErrorCode::InvalidOutcome);

        let market = &mut ctx.accounts.market;
        require!(market.status == STATUS_LOCKED, ErrorCode::MarketNotLocked);
        require!(!market.requires_proof, ErrorCode::ProofRequired);

        market.status = STATUS_SETTLED;
        market.outcome = outcome;
        market.settlement_sequence = settlement_sequence;
        market.settlement_proof_hash = settlement_proof_hash;
        Ok(())
    }

    /// Moves a Locked market to Settled by proving the claimed outcome
    /// directly against TxLINE's on-chain daily score root, via CPI into
    /// txoracle's `validate_stat_v2` (see docs/MATCHPULSE_SPEC.md's "TxLINE
    /// proof target"). Permissionless: any signer may submit a valid proof
    /// (it is its own authorization); the signer only pays fees, and is not
    /// checked against `market.authority`.
    ///
    /// The `NDimensionalStrategy` is never caller-supplied: this handler
    /// always constructs `stat[0] + stat[1] { GreaterThan (threshold - 1) }`
    /// for outcome == Yes, or `{ LessThan threshold }` for outcome == No,
    /// from `market.threshold`. Only the Merkle proof payload comes from the
    /// caller. The handler also pins `payload.fixture_summary.fixture_id` to
    /// `market.fixture_id` and the two proven stat keys to `1`
    /// (participant 1 goals) / `2` (participant 2 goals) at `period == 100`
    /// (full match) — otherwise a caller could settle this market with an
    /// unrelated (but validly-proven) fixture/stat.
    ///
    /// `validate_stat_v2` is declared to return `bool` rather than reverting
    /// on a false predicate (confirmed empirically: see
    /// `tests/matchpulse-settle-with-proof.ts`, which settles the same real
    /// proof as both NO — succeeds — and YES — fails via `InvalidProof`
    /// without a CPI panic/revert). Both semantics are handled regardless:
    /// a `false` return is rejected by the `require!` below, and if the
    /// oracle ever changed to revert-on-false instead, `invoke_signed`'s
    /// `Err` would already propagate out of this instruction via `?`.
    ///
    /// `settlement_sequence` is set from `payload.ts` (the batch timestamp
    /// TxLINE proves the stats under) — `StatValidationInput` carries no
    /// separate TxLINE record `Seq` field, so this is the closest
    /// deterministic value available in the proof itself.
    /// `settlement_proof_hash` is the SHA-256 digest of the Borsh-serialized
    /// `payload` (deterministic and byte-exact for a given proof).
    pub fn settle_market_with_proof(
        ctx: Context<SettleMarketWithProof>,
        outcome: u8,
        payload: txoracle::types::StatValidationInput,
    ) -> Result<()> {
        require!(outcome <= 1, ErrorCode::InvalidOutcome);

        let market = &ctx.accounts.market;
        require!(market.status == STATUS_LOCKED, ErrorCode::MarketNotLocked);
        require!(
            payload.fixture_summary.fixture_id == market.fixture_id,
            ErrorCode::ProofFixtureMismatch
        );
        require!(payload.stats.len() == 2, ErrorCode::ProofStatShapeMismatch);
        require!(
            payload.stats[0].stat.key == 1
                && payload.stats[0].stat.period == 100
                && payload.stats[1].stat.key == 2
                && payload.stats[1].stat.period == 100,
            ErrorCode::ProofStatShapeMismatch
        );

        let threshold = market.threshold as i32;
        let predicate = if outcome == OUTCOME_YES {
            txoracle::types::StatPredicate::Binary {
                index_a: 0,
                index_b: 1,
                op: txoracle::types::BinaryExpression::Add,
                predicate: txoracle::types::TraderPredicate {
                    threshold: threshold - 1,
                    comparison: txoracle::types::Comparison::GreaterThan,
                },
            }
        } else {
            txoracle::types::StatPredicate::Binary {
                index_a: 0,
                index_b: 1,
                op: txoracle::types::BinaryExpression::Add,
                predicate: txoracle::types::TraderPredicate {
                    threshold,
                    comparison: txoracle::types::Comparison::LessThan,
                },
            }
        };
        let strategy = txoracle::types::NDimensionalStrategy {
            geometric_targets: vec![],
            distance_predicate: None,
            discrete_predicates: vec![predicate],
        };

        let settlement_sequence = payload.ts as u64;
        let mut hash_input = Vec::with_capacity(512);
        AnchorSerialize::serialize(&payload, &mut hash_input)
            .map_err(|_| error!(ErrorCode::ProofStatShapeMismatch))?;
        let settlement_proof_hash = solana_sha256_hasher::hash(&hash_input).to_bytes();

        let cpi_program_id = ctx.accounts.txoracle_program.key();
        let cpi_accounts = txoracle::cpi::accounts::ValidateStatV2 {
            daily_scores_merkle_roots: ctx.accounts.daily_scores_merkle_roots.to_account_info(),
        };
        let is_valid = txoracle::cpi::validate_stat_v2(
            CpiContext::new(cpi_program_id, cpi_accounts),
            payload,
            strategy,
        )?
        .get();
        require!(is_valid, ErrorCode::InvalidProof);

        let market = &mut ctx.accounts.market;
        market.status = STATUS_SETTLED;
        market.outcome = outcome;
        market.settlement_sequence = settlement_sequence;
        market.settlement_proof_hash = settlement_proof_hash;
        Ok(())
    }

    /// Voids an Open or Locked market (explicit failure conditions only,
    /// e.g. an abandoned fixture). Sets outcome = Void. No status
    /// regression: a Settled or already-Void market cannot be voided.
    pub fn void_market(ctx: Context<VoidMarket>) -> Result<()> {
        let market = &mut ctx.accounts.market;
        require!(
            market.status == STATUS_OPEN || market.status == STATUS_LOCKED,
            ErrorCode::InvalidMarketStatus
        );

        market.status = STATUS_VOID;
        market.outcome = OUTCOME_VOID;
        Ok(())
    }

    /// Closes a Position PDA once its market is Settled or Void, returning
    /// rent to the user who paid for it. Rent hygiene only — it does not
    /// alter any market outcome, which is final before this can run.
    /// Requires the position to owe nothing: either already claimed, or a
    /// loser of a settled market with a non-zero winner count (nothing was
    /// ever owed to it).
    pub fn close_position(ctx: Context<ClosePosition>) -> Result<()> {
        let market = &ctx.accounts.market;
        let position = &ctx.accounts.position;

        let winner_count = if market.outcome == OUTCOME_YES {
            market.yes_count
        } else {
            market.no_count
        };
        let is_settled_loser = market.status == STATUS_SETTLED
            && winner_count > 0
            && position.prediction != market.outcome;

        require!(
            position.claimed || is_settled_loser,
            ErrorCode::PayoutNotClaimed
        );
        Ok(())
    }

    /// Closes a Settled or Void market, returning rent to the authority.
    /// Close all positions first: their PDA seeds include the market key,
    /// and close_position needs the market account to verify finality.
    /// Requires all owed payouts to already be claimed
    /// (`claimed_lamports >= owed`, per docs/CONTRACTS.md's close_market
    /// section) — the authority can never sweep the pot out from under
    /// unclaimed winners or refunds.
    pub fn close_market(ctx: Context<CloseMarket>) -> Result<()> {
        let market = &ctx.accounts.market;

        let winner_count = if market.outcome == OUTCOME_YES {
            market.yes_count
        } else {
            market.no_count
        };

        let owed = if market.status == STATUS_SETTLED && winner_count > 0 {
            let per_winner = market
                .pot_lamports
                .checked_div(winner_count as u64)
                .ok_or(ErrorCode::MathOverflow)?;
            per_winner
                .checked_mul(winner_count as u64)
                .ok_or(ErrorCode::MathOverflow)?
        } else {
            let total_positions = (market.yes_count as u64)
                .checked_add(market.no_count as u64)
                .ok_or(ErrorCode::MathOverflow)?;
            market
                .stake_lamports
                .checked_mul(total_positions)
                .ok_or(ErrorCode::MathOverflow)?
        };

        require!(
            market.claimed_lamports >= owed,
            ErrorCode::PayoutsOutstanding
        );
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(fixture_id: i64, template_id: u8)]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, fixture_id.to_le_bytes().as_ref(), &[template_id]],
        bump
    )]
    pub market: Account<'info, Market>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Predict<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        mut,
        seeds = [MARKET_SEED, market.fixture_id.to_le_bytes().as_ref(), &[market.template_id]],
        bump = market.bump
    )]
    pub market: Account<'info, Market>,
    #[account(
        init,
        payer = user,
        space = 8 + Position::INIT_SPACE,
        seeds = [POSITION_SEED, market.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub position: Account<'info, Position>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    /// Any signer; fee payer only. Permissionless crank — lamports always
    /// go to the account matching `position.user`, not this signer.
    pub signer: Signer<'info>,
    #[account(
        mut,
        seeds = [MARKET_SEED, market.fixture_id.to_le_bytes().as_ref(), &[market.template_id]],
        bump = market.bump
    )]
    pub market: Account<'info, Market>,
    #[account(
        mut,
        seeds = [POSITION_SEED, market.key().as_ref(), position.user.as_ref()],
        bump = position.bump
    )]
    pub position: Account<'info, Position>,
    /// CHECK: payout destination; constrained to the user recorded in the position.
    #[account(mut, address = position.user)]
    pub user: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct LockMarket<'info> {
    pub authority: Signer<'info>,
    #[account(
        mut,
        seeds = [MARKET_SEED, market.fixture_id.to_le_bytes().as_ref(), &[market.template_id]],
        bump = market.bump,
        has_one = authority @ ErrorCode::UnauthorizedAuthority
    )]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct SettleMarket<'info> {
    pub authority: Signer<'info>,
    #[account(
        mut,
        seeds = [MARKET_SEED, market.fixture_id.to_le_bytes().as_ref(), &[market.template_id]],
        bump = market.bump,
        has_one = authority @ ErrorCode::UnauthorizedAuthority
    )]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct SettleMarketWithProof<'info> {
    /// Any signer; fee payer only. A valid TxLINE proof is the sole
    /// authorization for this instruction, so there is no `has_one`
    /// authority check here (unlike `SettleMarket`).
    pub settler: Signer<'info>,
    #[account(
        mut,
        seeds = [MARKET_SEED, market.fixture_id.to_le_bytes().as_ref(), &[market.template_id]],
        bump = market.bump
    )]
    pub market: Account<'info, Market>,
    pub txoracle_program: Program<'info, txoracle::program::Txoracle>,
    /// CHECK: TxODDS' `daily_scores_merkle_roots` PDA
    /// (seeds `["daily_scores_roots", epoch_day_le_u16]` under the
    /// txoracle program — see docs/MATCHPULSE_SPEC.md / capture notes).
    /// Its discriminator, owner, and PDA derivation are all verified inside
    /// txoracle's own `validate_stat_v2` handler (it returns `InvalidPda` /
    /// `AccountDiscriminatorMismatch` / `InvalidOwner` otherwise); this
    /// program does not re-derive the seeds itself since the exact epoch
    /// windowing is txoracle-internal.
    pub daily_scores_merkle_roots: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ClosePosition<'info> {
    pub authority: Signer<'info>,
    #[account(
        seeds = [MARKET_SEED, market.fixture_id.to_le_bytes().as_ref(), &[market.template_id]],
        bump = market.bump,
        has_one = authority @ ErrorCode::UnauthorizedAuthority,
        constraint = market.status == STATUS_SETTLED || market.status == STATUS_VOID
            @ ErrorCode::MarketStillActive
    )]
    pub market: Account<'info, Market>,
    #[account(
        mut,
        seeds = [POSITION_SEED, market.key().as_ref(), position.user.as_ref()],
        bump = position.bump,
        close = user
    )]
    pub position: Account<'info, Position>,
    /// CHECK: rent destination; constrained to the user recorded in the position.
    #[account(mut, address = position.user)]
    pub user: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseMarket<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        mut,
        seeds = [MARKET_SEED, market.fixture_id.to_le_bytes().as_ref(), &[market.template_id]],
        bump = market.bump,
        has_one = authority @ ErrorCode::UnauthorizedAuthority,
        constraint = market.status == STATUS_SETTLED || market.status == STATUS_VOID
            @ ErrorCode::MarketStillActive,
        close = authority
    )]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct VoidMarket<'info> {
    pub authority: Signer<'info>,
    #[account(
        mut,
        seeds = [MARKET_SEED, market.fixture_id.to_le_bytes().as_ref(), &[market.template_id]],
        bump = market.bump,
        has_one = authority @ ErrorCode::UnauthorizedAuthority
    )]
    pub market: Account<'info, Market>,
}

pub mod constants {
    use super::*;

    #[constant]
    pub const MARKET_SEED: &[u8] = b"market";

    #[constant]
    pub const POSITION_SEED: &[u8] = b"position";

    /// The only supported market template: "at least N goals".
    #[constant]
    pub const TEMPLATE_TOTAL_GOALS: u8 = 1;

    /// Market.status: 0 Open, 1 Locked, 2 Settled, 3 Void.
    #[constant]
    pub const STATUS_OPEN: u8 = 0;
    #[constant]
    pub const STATUS_LOCKED: u8 = 1;
    #[constant]
    pub const STATUS_SETTLED: u8 = 2;
    #[constant]
    pub const STATUS_VOID: u8 = 3;

    /// Market.outcome / Position.prediction: 0 No, 1 Yes, (outcome only) 2 Void.
    #[constant]
    pub const OUTCOME_NO: u8 = 0;
    #[constant]
    pub const OUTCOME_YES: u8 = 1;
    #[constant]
    pub const OUTCOME_VOID: u8 = 2;

    /// Position.prediction values (share the same encoding as outcome's
    /// No/Yes cases).
    #[constant]
    pub const PREDICTION_NO: u8 = 0;
    #[constant]
    pub const PREDICTION_YES: u8 = 1;
}

pub mod error {
    use super::*;

    #[error_code]
    pub enum ErrorCode {
        #[msg("Only template_id 1 (total goals) is supported")]
        InvalidTemplate,
        #[msg("threshold must be greater than the halftime goal total")]
        InvalidThreshold,
        #[msg("prediction must be 0 (No) or 1 (Yes)")]
        InvalidPrediction,
        #[msg("outcome must be 0 (No) or 1 (Yes)")]
        InvalidOutcome,
        #[msg("Market must be Open for this action")]
        MarketNotOpen,
        #[msg("Market must be Locked for this action")]
        MarketNotLocked,
        #[msg("Market must be Open or Locked to be voided")]
        InvalidMarketStatus,
        #[msg("Market must be Settled or Void before it can be closed")]
        MarketStillActive,
        #[msg("Only the stored authority can perform this action")]
        UnauthorizedAuthority,
        #[msg("txoracle validate_stat_v2 rejected the supplied proof/predicate")]
        InvalidProof,
        #[msg("proof payload fixture_id does not match this market's fixture_id")]
        ProofFixtureMismatch,
        #[msg("proof payload must prove exactly stat keys 1 and 2 at period 100")]
        ProofStatShapeMismatch,
        #[msg("stake_lamports must be greater than zero")]
        InvalidStake,
        #[msg("checked math overflow/underflow")]
        MathOverflow,
        #[msg(
            "this position has nothing to claim (loser of a settled market, or already refunded)"
        )]
        NothingToClaim,
        #[msg("close_position requires the position's payout to be claimed first")]
        PayoutNotClaimed,
        #[msg("settle_market is disabled on this market; it requires proof-based settlement via settle_market_with_proof")]
        ProofRequired,
        #[msg("close_market requires all owed payouts to be claimed first")]
        PayoutsOutstanding,
    }
}

pub mod state {
    use super::*;

    #[account]
    #[derive(InitSpace)]
    pub struct Market {
        pub authority: Pubkey,
        pub fixture_id: i64,
        pub template_id: u8,
        pub status: u8,
        pub threshold: u8,
        pub odds_derived: bool,
        pub opening_sequence: u64,
        pub settlement_sequence: u64,
        pub halftime_participant1_goals: u8,
        pub halftime_participant2_goals: u8,
        pub opened_at: i64,
        pub locked_at: i64,
        pub outcome: u8,
        pub opening_payload_hash: [u8; 32],
        pub settlement_proof_hash: [u8; 32],
        pub stake_lamports: u64,
        pub yes_count: u16,
        pub no_count: u16,
        pub pot_lamports: u64,
        pub claimed_lamports: u64,
        pub requires_proof: bool,
        pub bump: u8,
    }

    #[account]
    #[derive(InitSpace)]
    pub struct Position {
        pub market: Pubkey,
        pub user: Pubkey,
        pub prediction: u8,
        pub claimed: bool,
        pub submitted_at: i64,
        pub bump: u8,
    }
}

use constants::*;
use error::ErrorCode;
use state::{Market, Position};
