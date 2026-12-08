//! Withdrawing: SOL goes back to the owner only, the short shrinks with it,
//! and a negative quote balance is cleared by selling SOL first (LiteSVM,
//! real Phoenix binaries, the program built from this repo, and the
//! stand-in swap venue for the sale).
mod common;

use common::LAMPORTS_PER_SOL as SOL;
use common::real::{self, Real, assert_error, token_amount};
use solana_instruction::AccountMeta;
use solana_pubkey::Pubkey;
use tidemark::TidemarkError;
use tidemark::state::Vault;

fn recorded_sol(env: &Real) -> u64 {
    let mut data = env.vault_data();
    Vault::load(&mut data).unwrap().sol_lamports()
}

/// `deposit` SOL deposited and fully hedged at 150 dollars.
fn hedged(deposit: u64) -> Real {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(deposit);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env
}

/// Same, then SOL rises to 200: the short has lost money.
fn hedged_after_a_rise(deposit: u64) -> Real {
    let mut env = hedged(deposit);
    env.ctx.set_mark_price("SOL", 200.0).unwrap();
    env
}

fn withdraw(env: &mut Real, lamports: u64) -> Result<u64, phoenix_rise_litesvm_test::LocalnetTransactionError> {
    let owner_quote = env.quote_token_account(env.owner);
    let ix = env.withdraw_ix(env.owner, owner_quote, lamports, None);
    env.ctx.refresh_all_prices().unwrap();
    env.send(vec![ix]).map(|_| owner_quote_amount(env, &owner_quote))
}

fn owner_quote_amount(env: &Real, account: &Pubkey) -> u64 {
    token_amount(env, account)
}

#[test]
fn a_full_withdrawal_returns_the_deposit_and_the_funding_earned() {
    let mut env = hedged(2 * SOL);
    for _ in 0..3 {
        env.accrue_funding_hour();
    }
    let before = env.lamports_of(&env.owner);
    // Closing the short at market costs a little slippage; the route pays for it with a sliver of SOL.
    let route = env.venue_route(150.0, common::venue_id());
    let owner_quote = env.quote_token_account(env.owner);
    let ix = env.withdraw_ix(env.owner, owner_quote, u64::MAX, Some(&route));
    env.ctx.refresh_all_prices().unwrap();
    let sent = env.send(vec![ix]).expect("withdraw succeeds");

    let sol_back = env.lamports_of(&env.owner) + sent.metadata.fee - before;
    let quote_back = token_amount(&env, &owner_quote);
    let value = sol_back as f64 / 1e9 * 150.0 + quote_back as f64 / 1e6;
    println!("owner got {sol_back} lamports and {quote_back} quote lots = {value:.4} dollars for a 300 dollar deposit");
    assert!(sol_back <= 2 * SOL && sol_back > 2 * SOL - SOL / 100, "almost all of the 2 SOL comes back; only closing costs are sold");
    assert!(value >= 300.0 - 0.5, "value out is the deposit, less only the closing cost");
    assert_eq!(env.phoenix_sol(), 0);
    assert_eq!(recorded_sol(&env), 0);
    assert_eq!(env.position_lots(), 0, "the short is closed");
    assert!(quote_back > 0, "the funding the short earned reaches the owner");
}

#[test]
fn a_partial_withdrawal_shrinks_the_short_in_proportion() {
    let mut env = hedged(3 * SOL);
    assert_eq!(env.position_lots(), -300);
    let before = env.lamports_of(&env.owner);
    let route = env.venue_route(150.0, common::venue_id());
    let owner_quote = env.quote_token_account(env.owner);
    let ix = env.withdraw_ix(env.owner, owner_quote, SOL, Some(&route));
    env.ctx.refresh_all_prices().unwrap();
    let sent = env.send(vec![ix]).expect("withdraw succeeds");
    assert_eq!(env.lamports_of(&env.owner), before + SOL - sent.metadata.fee, "the owner gets exactly the SOL asked for");
    let left = recorded_sol(&env);
    assert_eq!(env.phoenix_sol(), left);
    assert!(left <= 2 * SOL && left > 2 * SOL - SOL / 100, "what stays is 2 SOL less the closing cost");
    let short = env.position_lots().unsigned_abs();
    assert!(short <= left / real::LOT_LAMPORTS, "the short never exceeds the SOL left");
    assert!(short >= 195, "two thirds of the SOL stays, so about two thirds of the short stays");
}

#[test]
fn a_withdrawal_larger_than_the_deposit_or_of_nothing_is_refused() {
    let mut env = hedged(SOL);
    assert_error(withdraw(&mut env, SOL + 1), TidemarkError::WithdrawTooLarge);
    assert_error(withdraw(&mut env, 0), TidemarkError::ZeroAmount);
    assert_eq!(env.phoenix_sol(), SOL);
}

#[test]
fn only_the_owner_can_withdraw_and_only_to_the_owner() {
    let mut env = hedged(SOL);
    let stranger = env.stranger;
    let stranger_quote = env.quote_token_account(stranger);
    let stranger_before = env.lamports_of(&stranger);
    env.ctx.refresh_all_prices().unwrap();

    // A stranger signing for the owner's vault.
    let ix = env.withdraw_ix(stranger, stranger_quote, SOL, None);
    assert_error(env.send_as("tidemark-stranger", vec![ix]), TidemarkError::VaultOwnerMismatch);

    // A stranger naming the owner as the account that receives, without the owner signing.
    let owner_quote = env.quote_token_account(env.owner);
    let mut ix = env.withdraw_ix(env.owner, owner_quote, SOL, None);
    ix.accounts[0] = AccountMeta::new(env.owner, false);
    assert_error(env.send_as("tidemark-stranger", vec![ix]), TidemarkError::NotOwnerSigner);

    // The owner's quote token account cannot be someone else's.
    let ix = env.withdraw_ix(env.owner, stranger_quote, SOL, None);
    assert_error(env.send(vec![ix]), TidemarkError::ConfigMismatch);

    assert_eq!(env.phoenix_sol(), SOL);
    assert_eq!(recorded_sol(&env), SOL);
    assert!(env.lamports_of(&stranger) <= stranger_before, "the stranger gained nothing");
}

#[test]
fn a_loss_on_the_short_is_paid_by_selling_sol_before_the_withdrawal() {
    let mut env = hedged_after_a_rise(10 * SOL);
    let route = env.venue_route(200.0, common::venue_id());
    let owner_quote = env.quote_token_account(env.owner);
    let before = env.lamports_of(&env.owner);
    let ix = env.withdraw_ix(env.owner, owner_quote, 2 * SOL, Some(&route));
    env.ctx.refresh_all_prices().unwrap();
    let sent = env.send(vec![ix]).expect("withdraw with a sale succeeds");

    let sold = 10 * SOL - 2 * SOL - recorded_sol(&env);
    println!("sold {sold} lamports to clear the loss");
    assert_eq!(env.lamports_of(&env.owner), before + 2 * SOL - sent.metadata.fee, "the owner still gets exactly what was asked for");
    assert!(sold > 0 && sold < SOL, "only part of a SOL was sold");
    let margin = env.ctx.margin(&env.vault_actor).unwrap();
    println!("quote balance left after the sale: {} quote lots", margin.collateral_quote_lots);
    // Measured 2,738,316 (2.74 dollars, the surplus from the sale tolerance). Never a debt.
    assert!(
        (0..=4_000_000).contains(&margin.collateral_quote_lots),
        "the loss is cleared with a small surplus, not left as debt: {}",
        margin.collateral_quote_lots
    );
    assert!(env.position_lots().unsigned_abs() <= (recorded_sol(&env) / real::LOT_LAMPORTS), "short never exceeds the collateral left");
}

#[test]
fn a_loss_with_no_route_is_refused() {
    let mut env = hedged_after_a_rise(10 * SOL);
    let refused = withdraw(&mut env, 2 * SOL);
    // The refusal says how much SOL the route must sell, so a caller can size it from a simulation.
    assert!(format!("{refused:?}").contains("debt sale needs"), "the log names the sale: {:.600}", format!("{refused:?}"));
    assert_error(refused, TidemarkError::VenueDataInvalid);
    assert_eq!(env.phoenix_sol(), 10 * SOL, "nothing moved");
    assert_eq!(env.position_lots(), -1000);
}

#[test]
fn a_route_through_a_program_the_config_does_not_allow_is_refused() {
    let mut env = hedged_after_a_rise(10 * SOL);
    let route = env.venue_route(200.0, common::real::SPL_TOKEN);
    let owner_quote = env.quote_token_account(env.owner);
    let ix = env.withdraw_ix(env.owner, owner_quote, 2 * SOL, Some(&route));
    env.ctx.refresh_all_prices().unwrap();
    assert_error(env.send(vec![ix]), TidemarkError::VenueNotAllowed);
    assert_eq!(env.phoenix_sol(), 10 * SOL);
    assert_eq!(env.position_lots(), -1000);
}

#[test]
fn a_route_that_pays_less_than_the_oracle_floor_is_refused_by_phoenix() {
    let mut env = hedged_after_a_rise(10 * SOL);
    // The venue pays half the oracle price: below the floor the program computed.
    let route = env.venue_route(100.0, common::venue_id());
    let owner_quote = env.quote_token_account(env.owner);
    let ix = env.withdraw_ix(env.owner, owner_quote, 2 * SOL, Some(&route));
    env.ctx.refresh_all_prices().unwrap();
    assert!(env.send(vec![ix]).is_err(), "the swap must fail when it pays too little");
    assert_eq!(env.phoenix_sol(), 10 * SOL, "nothing moved");
    assert_eq!(env.position_lots(), -1000);
    assert_eq!(recorded_sol(&env), 10 * SOL);
}

#[test]
fn a_full_exit_after_a_loss_sells_what_the_loss_needs_and_returns_the_rest() {
    let mut env = hedged_after_a_rise(10 * SOL);
    let route = env.venue_route(200.0, common::venue_id());
    let owner_quote = env.quote_token_account(env.owner);
    let before = env.lamports_of(&env.owner);
    let ix = env.withdraw_ix(env.owner, owner_quote, u64::MAX, Some(&route));
    env.ctx.refresh_all_prices().unwrap();
    let sent = env.send(vec![ix]).expect("full exit succeeds");
    let received = env.lamports_of(&env.owner) + sent.metadata.fee - before;
    println!("received {received} lamports of 10 SOL after a 500 dollar loss");
    // The loss is about 500 USD = 2.5 SOL at 200 dollars, plus the tolerance on the amount sold.
    assert!(received > 7 * SOL && received < 8 * SOL);
    assert_eq!(env.phoenix_sol(), 0);
    assert_eq!(env.position_lots(), 0);
    assert_eq!(recorded_sol(&env), 0);
}
