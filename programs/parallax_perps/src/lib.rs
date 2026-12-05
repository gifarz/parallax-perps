use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

declare_id!("E9F67VKvoBVFcYqsXHQXYEP8g6Kw5iJMNT2gfcXHGQfs");

pub const MAX_MARKET_INDEX: u8 = 3; // 0: SOL-PERP, 1: BTC-PERP, 2: ETH-PERP, 3: JUP-PERP
pub const MIN_LEVERAGE: u8 = 2;
pub const MAX_LEVERAGE: u8 = 25;
pub const MIN_MARGIN_USDC: u64 = 1_000_000; // 1.00 mUSDC (6 decimals)
pub const MAINTENANCE_RATIO_BPS: u128 = 9_200; // 92% of initial margin before liquidation
pub const BPS_DENOM: u128 = 10_000;

#[program]
pub mod parallax_perps {
    use super::*;

    /// Initialize the protocol vault state and its SPL collateral vault PDA.
    /// Uses the same collateral mint as $PREDICT pm-AMM so perp margin and outcome
    /// hedges execute atomically in a single Solana transaction.
    pub fn initialize_vault(ctx: Context<InitializeVault>) -> Result<()> {
        let state = &mut ctx.accounts.vault_state;
        state.authority = ctx.accounts.authority.key();
        state.collateral_mint = ctx.accounts.collateral_mint.key();
        state.vault_token_account = ctx.accounts.vault_usdc.key();
        state.total_positions = 0;
        state.active_positions = 0;
        state.total_perp_notional_usdc = 0;
        state.total_hedge_usdc = 0;
        state.total_lp_deposited = 0;
        state.bump = ctx.bumps.vault_state;
        state.vault_bump = ctx.bumps.vault_usdc;
        Ok(())
    }

    /// Seed or top up counterparty liquidity in the on-chain USDC vault to back trader PnL.
    pub fn fund_vault(ctx: Context<FundVault>, amount_usdc: u64) -> Result<()> {
        require!(amount_usdc > 0, ParallaxError::InvalidAmount);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.funder_usdc.to_account_info(),
                    to: ctx.accounts.vault_usdc.to_account_info(),
                    authority: ctx.accounts.funder.to_account_info(),
                },
            ),
            amount_usdc,
        )?;
        let state = &mut ctx.accounts.vault_state;
        state.total_lp_deposited = state
            .total_lp_deposited
            .checked_add(amount_usdc)
            .ok_or(ParallaxError::MathOverflow)?;
        Ok(())
    }

    /// Open a leveraged perpetual position backed by real SPL collateral in the vault,
    /// recording the linked $PREDICT pm-AMM hedge pool on-chain. Designed to be bundled
    /// atomically in the same Solana transaction as a $PREDICT pm-AMM `swap` instruction.
    #[allow(clippy::too_many_arguments)]
    pub fn open_hedged_position(
        ctx: Context<OpenHedgedPosition>,
        position_id: u64,
        market_index: u8,
        is_long: bool,
        margin_usdc: u64,
        leverage: u8,
        entry_price_e6: u64,
        hedge_market: Pubkey,
        hedge_is_yes: bool,
        hedge_stake_usdc: u64,
    ) -> Result<()> {
        let state = &mut ctx.accounts.vault_state;
        require!(position_id == state.total_positions, ParallaxError::InvalidPositionId);
        require!(market_index <= MAX_MARKET_INDEX, ParallaxError::InvalidMarket);
        require!(
            (MIN_LEVERAGE..=MAX_LEVERAGE).contains(&leverage),
            ParallaxError::InvalidLeverage
        );
        require!(margin_usdc >= MIN_MARGIN_USDC, ParallaxError::MarginTooSmall);
        require!(entry_price_e6 > 0, ParallaxError::InvalidPrice);

        let notional_usdc = (margin_usdc as u128)
            .checked_mul(leverage as u128)
            .ok_or(ParallaxError::MathOverflow)?;
        let notional_u64 = u64::try_from(notional_usdc).map_err(|_| ParallaxError::MathOverflow)?;

        let liquidation_price_e6 =
            compute_liquidation_price(entry_price_e6, is_long, margin_usdc, notional_u64)?;

        // Transfer real SPL collateral from trader into the protocol vault PDA
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.trader_usdc.to_account_info(),
                    to: ctx.accounts.vault_usdc.to_account_info(),
                    authority: ctx.accounts.trader.to_account_info(),
                },
            ),
            margin_usdc,
        )?;

        let now = Clock::get()?.unix_timestamp;
        let pos = &mut ctx.accounts.position;
        pos.position_id = position_id;
        pos.trader = ctx.accounts.trader.key();
        pos.market_index = market_index;
        pos.is_long = is_long;
        pos.margin_usdc = margin_usdc;
        pos.leverage = leverage;
        pos.notional_usdc = notional_u64;
        pos.entry_price_e6 = entry_price_e6;
        pos.liquidation_price_e6 = liquidation_price_e6;
        pos.hedge_market = hedge_market;
        pos.hedge_is_yes = hedge_is_yes;
        pos.hedge_stake_usdc = hedge_stake_usdc;
        pos.opened_at = now;
        pos.closed_at = 0;
        pos.exit_price_e6 = 0;
        pos.realized_pnl_usdc = 0;
        pos.status = PositionStatus::Open as u8;
        pos.bump = ctx.bumps.position;

        state.total_positions = state
            .total_positions
            .checked_add(1)
            .ok_or(ParallaxError::MathOverflow)?;
        state.active_positions = state
            .active_positions
            .checked_add(1)
            .ok_or(ParallaxError::MathOverflow)?;
        state.total_perp_notional_usdc = state
            .total_perp_notional_usdc
            .checked_add(notional_u64)
            .ok_or(ParallaxError::MathOverflow)?;
        state.total_hedge_usdc = state
            .total_hedge_usdc
            .checked_add(hedge_stake_usdc)
            .ok_or(ParallaxError::MathOverflow)?;

        emit!(PositionOpened {
            position_id,
            trader: pos.trader,
            market_index,
            is_long,
            margin_usdc,
            notional_usdc: notional_u64,
            entry_price_e6,
            liquidation_price_e6,
            hedge_market,
            hedge_stake_usdc,
        });

        Ok(())
    }

    /// Defend an open position by adding SPL margin (e.g. from claimed $PREDICT pm-AMM winnings),
    /// lowering effective leverage and shifting the on-chain liquidation price to safety.
    pub fn add_margin(ctx: Context<AddMargin>, amount_usdc: u64) -> Result<()> {
        require!(amount_usdc >= MIN_MARGIN_USDC, ParallaxError::MarginTooSmall);
        let pos = &mut ctx.accounts.position;
        require!(pos.status == PositionStatus::Open as u8, ParallaxError::PositionNotOpen);

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.trader_usdc.to_account_info(),
                    to: ctx.accounts.vault_usdc.to_account_info(),
                    authority: ctx.accounts.trader.to_account_info(),
                },
            ),
            amount_usdc,
        )?;

        pos.margin_usdc = pos
            .margin_usdc
            .checked_add(amount_usdc)
            .ok_or(ParallaxError::MathOverflow)?;
        pos.liquidation_price_e6 = compute_liquidation_price(
            pos.entry_price_e6,
            pos.is_long,
            pos.margin_usdc,
            pos.notional_usdc,
        )?;

        emit!(MarginAdded {
            position_id: pos.position_id,
            trader: pos.trader,
            added_usdc: amount_usdc,
            new_margin_usdc: pos.margin_usdc,
            new_liquidation_price_e6: pos.liquidation_price_e6,
        });

        Ok(())
    }

    /// Close an open position and settle real SPL collateral + PnL from the vault back to the trader.
    pub fn close_position(ctx: Context<ClosePosition>, exit_price_e6: u64) -> Result<()> {
        require!(exit_price_e6 > 0, ParallaxError::InvalidPrice);
        let pos = &mut ctx.accounts.position;
        require!(pos.status == PositionStatus::Open as u8, ParallaxError::PositionNotOpen);

        let entry = pos.entry_price_e6 as i128;
        let exit = exit_price_e6 as i128;
        let notional = pos.notional_usdc as i128;
        let margin = pos.margin_usdc as i128;

        let delta_price = if pos.is_long { exit - entry } else { entry - exit };
        let raw_pnl = notional
            .checked_mul(delta_price)
            .ok_or(ParallaxError::MathOverflow)?
            / entry;

        // Cap profit at 3x margin or available vault balance for devnet solvency protection
        let max_profit = margin.checked_mul(3).ok_or(ParallaxError::MathOverflow)?;
        let capped_pnl = raw_pnl.clamp(-margin, max_profit);
        let desired_payout = (margin + capped_pnl).max(0) as u64;
        let vault_bal = ctx.accounts.vault_usdc.amount;
        let payout = desired_payout.min(vault_bal);
        let realized_pnl = (payout as i128 - margin) as i64;

        if payout > 0 {
            let state_bump = ctx.accounts.vault_state.bump;
            let signer_seeds: &[&[&[u8]]] = &[&[b"vault_state", &[state_bump]]];
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.vault_usdc.to_account_info(),
                        to: ctx.accounts.trader_usdc.to_account_info(),
                        authority: ctx.accounts.vault_state.to_account_info(),
                    },
                    signer_seeds,
                ),
                payout,
            )?;
        }

        let now = Clock::get()?.unix_timestamp;
        pos.closed_at = now;
        pos.exit_price_e6 = exit_price_e6;
        pos.realized_pnl_usdc = realized_pnl;
        pos.status = if payout == 0 {
            PositionStatus::Liquidated as u8
        } else {
            PositionStatus::Closed as u8
        };

        let state = &mut ctx.accounts.vault_state;
        state.active_positions = state.active_positions.saturating_sub(1);

        emit!(PositionClosed {
            position_id: pos.position_id,
            trader: pos.trader,
            exit_price_e6,
            realized_pnl_usdc: realized_pnl,
            payout_usdc: payout,
        });

        Ok(())
    }
}

fn compute_liquidation_price(
    entry_price_e6: u64,
    is_long: bool,
    margin_usdc: u64,
    notional_usdc: u64,
) -> Result<u64> {
    if notional_usdc == 0 {
        return Ok(0);
    }
    // Distance fraction = (margin / notional) * 0.92
    let move_e6 = (entry_price_e6 as u128)
        .checked_mul(margin_usdc as u128)
        .ok_or(ParallaxError::MathOverflow)?
        .checked_mul(MAINTENANCE_RATIO_BPS)
        .ok_or(ParallaxError::MathOverflow)?
        / ((notional_usdc as u128) * BPS_DENOM);

    let liq = if is_long {
        (entry_price_e6 as u128).saturating_sub(move_e6)
    } else {
        (entry_price_e6 as u128).saturating_add(move_e6)
    };
    u64::try_from(liq).map_err(|_| ParallaxError::MathOverflow.into())
}

#[repr(u8)]
pub enum PositionStatus {
    Open = 0,
    Closed = 1,
    Liquidated = 2,
}

#[account]
pub struct VaultState {
    pub authority: Pubkey,
    pub collateral_mint: Pubkey,
    pub vault_token_account: Pubkey,
    pub total_positions: u64,
    pub active_positions: u64,
    pub total_perp_notional_usdc: u64,
    pub total_hedge_usdc: u64,
    pub total_lp_deposited: u64,
    pub bump: u8,
    pub vault_bump: u8,
}

impl VaultState {
    pub const LEN: usize = 8 + 32 * 3 + 8 * 5 + 2;
}

#[account]
pub struct Position {
    pub position_id: u64,
    pub trader: Pubkey,
    pub market_index: u8,
    pub is_long: bool,
    pub margin_usdc: u64,
    pub leverage: u8,
    pub notional_usdc: u64,
    pub entry_price_e6: u64,
    pub liquidation_price_e6: u64,
    pub hedge_market: Pubkey,
    pub hedge_is_yes: bool,
    pub hedge_stake_usdc: u64,
    pub opened_at: i64,
    pub closed_at: i64,
    pub exit_price_e6: u64,
    pub realized_pnl_usdc: i64,
    pub status: u8,
    pub bump: u8,
}

impl Position {
    pub const LEN: usize = 8 + 8 + 32 + 1 + 1 + 8 + 1 + 8 + 8 + 8 + 32 + 1 + 8 + 8 + 8 + 8 + 8 + 1 + 1;
}

#[derive(Accounts)]
pub struct InitializeVault<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    pub collateral_mint: Account<'info, Mint>,
    #[account(
        init,
        payer = authority,
        space = VaultState::LEN,
        seeds = [b"vault_state"],
        bump,
    )]
    pub vault_state: Account<'info, VaultState>,
    #[account(
        init,
        payer = authority,
        token::mint = collateral_mint,
        token::authority = vault_state,
        seeds = [b"vault_usdc"],
        bump,
    )]
    pub vault_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct FundVault<'info> {
    #[account(mut)]
    pub funder: Signer<'info>,
    #[account(
        mut,
        seeds = [b"vault_state"],
        bump = vault_state.bump,
    )]
    pub vault_state: Account<'info, VaultState>,
    #[account(
        mut,
        seeds = [b"vault_usdc"],
        bump = vault_state.vault_bump,
        constraint = vault_usdc.key() == vault_state.vault_token_account,
    )]
    pub vault_usdc: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = funder_usdc.mint == vault_state.collateral_mint,
        constraint = funder_usdc.owner == funder.key(),
    )]
    pub funder_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(position_id: u64)]
pub struct OpenHedgedPosition<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,
    #[account(
        mut,
        seeds = [b"vault_state"],
        bump = vault_state.bump,
    )]
    pub vault_state: Account<'info, VaultState>,
    #[account(
        mut,
        seeds = [b"vault_usdc"],
        bump = vault_state.vault_bump,
        constraint = vault_usdc.key() == vault_state.vault_token_account,
    )]
    pub vault_usdc: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = trader_usdc.mint == vault_state.collateral_mint,
        constraint = trader_usdc.owner == trader.key(),
    )]
    pub trader_usdc: Account<'info, TokenAccount>,
    #[account(
        init,
        payer = trader,
        space = Position::LEN,
        seeds = [b"position", trader.key().as_ref(), &position_id.to_le_bytes()],
        bump,
    )]
    pub position: Account<'info, Position>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AddMargin<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,
    #[account(
        seeds = [b"vault_state"],
        bump = vault_state.bump,
    )]
    pub vault_state: Account<'info, VaultState>,
    #[account(
        mut,
        seeds = [b"vault_usdc"],
        bump = vault_state.vault_bump,
        constraint = vault_usdc.key() == vault_state.vault_token_account,
    )]
    pub vault_usdc: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = trader_usdc.mint == vault_state.collateral_mint,
        constraint = trader_usdc.owner == trader.key(),
    )]
    pub trader_usdc: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"position", trader.key().as_ref(), &position.position_id.to_le_bytes()],
        bump = position.bump,
        has_one = trader,
    )]
    pub position: Account<'info, Position>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct ClosePosition<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,
    #[account(
        mut,
        seeds = [b"vault_state"],
        bump = vault_state.bump,
    )]
    pub vault_state: Account<'info, VaultState>,
    #[account(
        mut,
        seeds = [b"vault_usdc"],
        bump = vault_state.vault_bump,
        constraint = vault_usdc.key() == vault_state.vault_token_account,
    )]
    pub vault_usdc: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = trader_usdc.mint == vault_state.collateral_mint,
        constraint = trader_usdc.owner == trader.key(),
    )]
    pub trader_usdc: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"position", trader.key().as_ref(), &position.position_id.to_le_bytes()],
        bump = position.bump,
        has_one = trader,
    )]
    pub position: Account<'info, Position>,
    pub token_program: Program<'info, Token>,
}

#[event]
pub struct PositionOpened {
    pub position_id: u64,
    pub trader: Pubkey,
    pub market_index: u8,
    pub is_long: bool,
    pub margin_usdc: u64,
    pub notional_usdc: u64,
    pub entry_price_e6: u64,
    pub liquidation_price_e6: u64,
    pub hedge_market: Pubkey,
    pub hedge_stake_usdc: u64,
}

#[event]
pub struct MarginAdded {
    pub position_id: u64,
    pub trader: Pubkey,
    pub added_usdc: u64,
    pub new_margin_usdc: u64,
    pub new_liquidation_price_e6: u64,
}

#[event]
pub struct PositionClosed {
    pub position_id: u64,
    pub trader: Pubkey,
    pub exit_price_e6: u64,
    pub realized_pnl_usdc: i64,
    pub payout_usdc: u64,
}

#[error_code]
pub enum ParallaxError {
    #[msg("Amount must be greater than zero")]
    InvalidAmount,
    #[msg("Position ID does not match vault counter")]
    InvalidPositionId,
    #[msg("Unsupported perp market index")]
    InvalidMarket,
    #[msg("Leverage must be between 2x and 25x")]
    InvalidLeverage,
    #[msg("Margin must be at least 1 mUSDC")]
    MarginTooSmall,
    #[msg("Price must be greater than zero")]
    InvalidPrice,
    #[msg("Position is not open")]
    PositionNotOpen,
    #[msg("Arithmetic overflow")]
    MathOverflow,
}
