// "Settlement guard" learning program.
//
// Environment-validation scaffold for the TxODDS hackathon: one PDA-backed
// state account per match, writable only by the authority that created it.
// This is NOT the hackathon submission.

use anchor_lang::prelude::*;

declare_id!("68R9rPV4Sy891v68SatEaFAqrxnnUVinULfS1zGCzo7f");

#[program]
pub mod matchpulse {
    use super::*;

    /// Creates the `MatchSettlement` PDA for `match_id` and stores the
    /// signer as its authority.
    pub fn initialize_match(ctx: Context<InitializeMatch>, match_id: u64) -> Result<()> {
        let settlement = &mut ctx.accounts.settlement;
        settlement.authority = ctx.accounts.authority.key();
        settlement.match_id = match_id;
        settlement.status = STATUS_SCHEDULED;
        settlement.result_hash = [0u8; 32];
        settlement.updated_at = Clock::get()?.unix_timestamp;
        settlement.bump = ctx.bumps.settlement;
        Ok(())
    }

    /// Updates status + result hash. Only the stored authority may sign
    /// (enforced by the `has_one = authority` constraint below).
    pub fn update_settlement(
        ctx: Context<UpdateSettlement>,
        status: u8,
        result_hash: [u8; 32],
    ) -> Result<()> {
        require!(status <= STATUS_MAX, ErrorCode::InvalidStatus);

        let settlement = &mut ctx.accounts.settlement;
        settlement.status = status;
        settlement.result_hash = result_hash;
        settlement.updated_at = Clock::get()?.unix_timestamp;
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(match_id: u64)]
pub struct InitializeMatch<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + MatchSettlement::INIT_SPACE,
        seeds = [MATCH_SEED, match_id.to_le_bytes().as_ref()],
        bump
    )]
    pub settlement: Account<'info, MatchSettlement>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateSettlement<'info> {
    #[account(
        mut,
        seeds = [MATCH_SEED, settlement.match_id.to_le_bytes().as_ref()],
        bump = settlement.bump,
        has_one = authority @ ErrorCode::UnauthorizedAuthority
    )]
    pub settlement: Account<'info, MatchSettlement>,
    pub authority: Signer<'info>,
}

pub mod constants {
    use super::*;

    #[constant]
    pub const MATCH_SEED: &[u8] = b"match";

    /// 0 = Scheduled, 1 = Live, 2 = Provisional, 3 = Verified,
    /// 4 = Settled, 5 = Disputed.
    #[constant]
    pub const STATUS_SCHEDULED: u8 = 0;

    #[constant]
    pub const STATUS_MAX: u8 = 5;
}

pub mod error {
    use super::*;

    #[error_code]
    pub enum ErrorCode {
        #[msg("Status must be between 0 (Scheduled) and 5 (Disputed)")]
        InvalidStatus,
        #[msg("Only the stored authority can update this settlement")]
        UnauthorizedAuthority,
    }
}

pub mod state {
    use super::*;

    #[account]
    #[derive(InitSpace)]
    pub struct MatchSettlement {
        pub authority: Pubkey,
        pub match_id: u64,
        pub status: u8,
        pub result_hash: [u8; 32],
        pub updated_at: i64,
        pub bump: u8,
    }
}

use constants::*;
use error::ErrorCode;
use state::MatchSettlement;
