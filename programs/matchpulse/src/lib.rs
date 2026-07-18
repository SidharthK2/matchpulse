// MatchPulse: halftime-triggered, odds-calibrated binary total-goals
// prediction market. See docs/MATCHPULSE_SPEC.md and docs/CONTRACTS.md
// (section 2) for the authoritative product/interface definitions.
//
// Exactly one template is supported: "Will the match finish with at least
// N goals?" (template_id == TEMPLATE_TOTAL_GOALS). There are no tokens,
// deposits, or payouts — positions are proof-of-prediction records only.

use anchor_lang::prelude::*;

declare_id!("68R9rPV4Sy891v68SatEaFAqrxnnUVinULfS1zGCzo7f");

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
    ) -> Result<()> {
        require!(
            template_id == TEMPLATE_TOTAL_GOALS,
            ErrorCode::InvalidTemplate
        );

        let halftime_total = halftime_participant1_goals
            .checked_add(halftime_participant2_goals)
            .ok_or(ErrorCode::InvalidThreshold)?;
        require!(threshold > halftime_total, ErrorCode::InvalidThreshold);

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
        market.bump = ctx.bumps.market;
        Ok(())
    }

    /// Creates the caller's `Position` PDA recording a single, immutable
    /// prediction. Requires the market to still be Open; the PDA `init`
    /// constraint enforces one position per (market, user).
    pub fn predict(ctx: Context<Predict>, prediction: u8) -> Result<()> {
        require!(
            ctx.accounts.market.status == STATUS_OPEN,
            ErrorCode::MarketNotOpen
        );
        require!(prediction <= 1, ErrorCode::InvalidPrediction);

        let position = &mut ctx.accounts.position;
        position.market = ctx.accounts.market.key();
        position.user = ctx.accounts.user.key();
        position.prediction = prediction;
        position.submitted_at = Clock::get()?.unix_timestamp;
        position.bump = ctx.bumps.position;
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
    /// 1 Yes). No re-settlement is possible once Settled.
    pub fn settle_market(
        ctx: Context<SettleMarket>,
        outcome: u8,
        settlement_sequence: u64,
        settlement_proof_hash: [u8; 32],
    ) -> Result<()> {
        require!(outcome <= 1, ErrorCode::InvalidOutcome);

        let market = &mut ctx.accounts.market;
        require!(market.status == STATUS_LOCKED, ErrorCode::MarketNotLocked);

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
    pub fn close_position(_ctx: Context<ClosePosition>) -> Result<()> {
        Ok(())
    }

    /// Closes a Settled or Void market, returning rent to the authority.
    /// Close all positions first: their PDA seeds include the market key,
    /// and close_position needs the market account to verify finality.
    pub fn close_market(_ctx: Context<CloseMarket>) -> Result<()> {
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
    pub const OUTCOME_VOID: u8 = 2;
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
        pub bump: u8,
    }

    #[account]
    #[derive(InitSpace)]
    pub struct Position {
        pub market: Pubkey,
        pub user: Pubkey,
        pub prediction: u8,
        pub submitted_at: i64,
        pub bump: u8,
    }
}

use constants::*;
use error::ErrorCode;
use state::{Market, Position};
