//! Selling SOL collateral for quote tokens from inside the vault program, to
//! clear a negative quote balance (LiteSVM, real Phoenix binaries).
//!
//! Phoenix runs the swap venue itself, so the venue here is a local stand-in
//! program (`programs/test-venue`): the generated local exchange uses its own
//! quote mint, which no mainnet venue can pay out.
mod common;

use common::{LAMPORTS_PER_SOL, phoenix_keys, venue_id};
use phoenix_rise_ix::constants::{get_global_vault_address};
use phoenix_rise_ix::native_sol::{
    SwapDirection, SwapNativeParams, create_swap_native_ix, pack_venue_instructions,
};
use phoenix_rise_ix::types::{AccountMeta, Instruction, Side};
use phoenix_rise_litesvm_test::{OrderOptions, OrderSize};
use solana_account::Account;
use solana_pubkey::Pubkey;

const SPL_TOKEN: Pubkey = solana_pubkey::pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const SYSTEM: Pubkey = solana_pubkey::pubkey!("11111111111111111111111111111111");

/// Install a pool token account (owned by the venue's pool PDA) holding `amount`.
fn install_venue_pool(env: &mut common::Env, amount: u64) -> (Pubkey, Pubkey) {
    let (pool_authority, _) = Pubkey::find_program_address(&[b"pool"], &venue_id());
    let pool_token = Pubkey::new_unique();
    let mut data = vec![0u8; 165];
    data[0..32].copy_from_slice(env.ctx.phoenix_collateral_mint().as_ref());
    data[32..64].copy_from_slice(pool_authority.as_ref());
    data[64..72].copy_from_slice(&amount.to_le_bytes());
    data[108] = 1; // initialized
    env.ctx
        .svm
        .set_account(
            pool_token,
            Account { lamports: 2_039_280, data, owner: SPL_TOKEN, executable: false, rent_epoch: 0 },
        )
        .unwrap();
    (pool_token, pool_authority)
}

fn trade(env: &mut common::Env, side: Side, lots: u64, limit: f64) {
    let ix = env
        .ctx
        .market_order_with(
            &env.vault_actor,
            "SOL",
            side,
            OrderSize::BaseLots(lots),
            limit,
            OrderOptions::default().signer(env.vault),
        )
        .unwrap();
    let ix = env.as_vault(ix);
    env.send(vec![ix]).unwrap();
}

/// Short 1 SOL at 150, then close it at 200: the vault ends flat with a quote
/// balance of about -50 USD and its SOL still deposited.
fn vault_with_negative_quote_balance() -> common::Env {
    let mut env = common::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.deposit_sol(10 * LAMPORTS_PER_SOL);
    trade(&mut env, Side::Ask, 100, 135.0);
    env.ctx.set_mark_price("SOL", 200.0).unwrap();
    trade(&mut env, Side::Bid, 100, 250.0);
    env
}

fn swap_sol_for_quote(
    env: &mut common::Env,
    lamports: u64,
    quote_out: u64,
    hops: u8,
) -> Result<(), String> {
    let keys = phoenix_keys(&env.ctx);
    let (pool_token, pool_authority) = install_venue_pool(env, 1_000_000_000_000);
    let quote_account: Pubkey = env.vault_actor.phoenix_token_account.parse().unwrap();
    let mint = env.ctx.phoenix_collateral_mint();
    let sink = Pubkey::new_unique();

    let mut data = vec![hops];
    data.extend_from_slice(&lamports.to_le_bytes());
    data.extend_from_slice(&quote_out.to_le_bytes());
    let venue_ix = Instruction {
        program_id: venue_id(),
        accounts: vec![
            AccountMeta::writable_signer(env.vault),
            AccountMeta::writable(sink),
            AccountMeta::writable(pool_token),
            AccountMeta::writable(quote_account),
            AccountMeta::readonly(pool_authority),
            AccountMeta::readonly(SPL_TOKEN),
            AccountMeta::readonly(SYSTEM),
            AccountMeta::readonly(venue_id()),
        ],
        data,
    };
    let venue = pack_venue_instructions(&env.vault, &[venue_ix]).unwrap();
    let swap = create_swap_native_ix(
        SwapNativeParams::builder()
            .signer(env.vault)
            .trader_account(env.trader_account())
            .mint(mint)
            .perp_asset_map(keys.perp_asset_map)
            .signer_quote_token_account(quote_account)
            .withdraw_queue(keys.withdraw_queue)
            .global_trader_index(keys.global_trader_index)
            .active_trader_buffer(keys.active_trader_buffer)
            .direction(SwapDirection::Sell)
            .amount_in(lamports)
            .min_amount_out(quote_out)
            .venue(venue)
            .build()
            .unwrap(),
    )
    .unwrap();
    let _ = get_global_vault_address;
    env.ctx.refresh_all_prices().unwrap();
    let ix = env.as_vault(swap.into());
    env.send(vec![ix]).map(|_| ()).map_err(|e| format!("{e:?}"))
}

#[test]
fn vault_sells_sol_collateral_to_clear_a_negative_quote_balance() {
    let mut env = vault_with_negative_quote_balance();
    let before = env.ctx.margin(&env.vault_actor).unwrap();
    assert!(before.collateral_quote_lots < 0, "the closed short left a debt in the quote balance");

    // 0.3 SOL at 200 USD = 60 USD, enough to cover the 50.3 USD debt.
    swap_sol_for_quote(&mut env, 300_000_000, 60_000_000, 0).expect("swap signed by the vault PDA succeeds");

    let after = env.ctx.margin(&env.vault_actor).unwrap();
    assert_eq!(after.collateral_quote_lots, before.collateral_quote_lots + 60_000_000);
    assert!(after.collateral_quote_lots > 0);
    assert_eq!(env.native_sol_collateral(), 10 * LAMPORTS_PER_SOL - 300_000_000);
}

/// A real route is Phoenix -> router -> AMM -> token program. Behind our
/// program that reaches the maximum call depth of five; one more level fails.
#[test]
fn swap_works_at_the_call_depth_of_a_routed_trade_and_not_deeper() {
    let mut env = vault_with_negative_quote_balance();
    swap_sol_for_quote(&mut env, 300_000_000, 60_000_000, 1).expect("router-depth swap succeeds");

    let mut env = vault_with_negative_quote_balance();
    let too_deep = swap_sol_for_quote(&mut env, 300_000_000, 60_000_000, 2);
    let error = too_deep.expect_err("one more hop exceeds the call depth limit");
    assert!(error.contains("CallDepth"), "failed for the depth limit: {}", &error[..error.len().min(300)]);
}

#[test]
fn full_sol_withdrawal_waits_for_the_negative_balance_to_be_cleared() {
    let mut env = vault_with_negative_quote_balance();
    assert!(
        env.withdraw_sol(10 * LAMPORTS_PER_SOL).is_err(),
        "all SOL cannot leave while the quote balance is negative"
    );
    swap_sol_for_quote(&mut env, 300_000_000, 60_000_000, 0).unwrap();
    let remaining = env.native_sol_collateral();
    env.withdraw_sol(remaining).expect("the rest of the SOL can leave once the debt is cleared");
    assert_eq!(env.native_sol_collateral(), 0);
}

/// Spend `quote_in` of the vault's quote collateral on `lamports` of SOL
/// collateral through the stand-in venue's buy mode.
fn swap_quote_for_sol(env: &mut common::Env, quote_in: u64, lamports: u64, min_out: u64) -> Result<(), String> {
    let keys = phoenix_keys(&env.ctx);
    let (pool_token, pool_authority) = install_venue_pool(env, 0);
    // The pool pays lamports from its authority, a plain system account.
    env.ctx
        .svm
        .set_account(
            pool_authority,
            Account { lamports: 50_000_000_000, data: vec![], owner: SYSTEM, executable: false, rent_epoch: 0 },
        )
        .unwrap();
    let quote_account: Pubkey = env.vault_actor.phoenix_token_account.parse().unwrap();
    let mint = env.ctx.phoenix_collateral_mint();

    let mut data = vec![0u8];
    data.extend_from_slice(&quote_in.to_le_bytes());
    data.extend_from_slice(&lamports.to_le_bytes());
    data.push(1);
    let venue_ix = Instruction {
        program_id: venue_id(),
        accounts: vec![
            AccountMeta::writable_signer(env.vault),
            AccountMeta::writable(Pubkey::new_unique()),
            AccountMeta::writable(pool_token),
            AccountMeta::writable(quote_account),
            AccountMeta::writable(pool_authority),
            AccountMeta::readonly(SPL_TOKEN),
            AccountMeta::readonly(SYSTEM),
            AccountMeta::readonly(venue_id()),
        ],
        data,
    };
    let venue = pack_venue_instructions(&env.vault, &[venue_ix]).unwrap();
    let swap = create_swap_native_ix(
        SwapNativeParams::builder()
            .signer(env.vault)
            .trader_account(env.trader_account())
            .mint(mint)
            .perp_asset_map(keys.perp_asset_map)
            .signer_quote_token_account(quote_account)
            .withdraw_queue(keys.withdraw_queue)
            .global_trader_index(keys.global_trader_index)
            .active_trader_buffer(keys.active_trader_buffer)
            .direction(SwapDirection::Buy)
            .amount_in(quote_in)
            .min_amount_out(min_out)
            .venue(venue)
            .build()
            .unwrap(),
    )
    .unwrap();
    env.ctx.refresh_all_prices().unwrap();
    let ix = env.as_vault(swap.into());
    env.send(vec![ix]).map(|_| ()).map_err(|e| format!("{e:?}"))
}

/// Phoenix's swap also runs the other way: quote collateral in, SOL
/// collateral out, inside the same trader account.
#[test]
fn the_swap_can_spend_quote_collateral_to_buy_sol_collateral() {
    let mut env = vault_with_negative_quote_balance();
    swap_sol_for_quote(&mut env, 300_000_000, 60_000_000, 0).unwrap();
    let sol_before = env.native_sol_collateral();
    let quote_before = env.ctx.margin(&env.vault_actor).unwrap().collateral_quote_lots;

    // 9.7 USD buys 0.0485 SOL at 200.
    swap_quote_for_sol(&mut env, 9_700_000, 48_500_000, 48_500_000).expect("buy swap succeeds");
    assert_eq!(env.native_sol_collateral(), sol_before + 48_500_000);
    let quote_after = env.ctx.margin(&env.vault_actor).unwrap().collateral_quote_lots;
    assert_eq!(quote_after, quote_before - 9_700_000);
}

#[test]
fn a_buy_that_returns_less_sol_than_the_floor_is_refused_by_phoenix() {
    let mut env = vault_with_negative_quote_balance();
    swap_sol_for_quote(&mut env, 300_000_000, 60_000_000, 0).unwrap();
    let error = swap_quote_for_sol(&mut env, 9_700_000, 48_000_000, 48_500_000).expect_err("below the floor");
    assert!(!error.is_empty());
}
