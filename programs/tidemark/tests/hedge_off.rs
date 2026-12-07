//! A vault whose hedge is off holds dollars, not SOL (LiteSVM, real Phoenix
//! binaries, the program built from this repo, the stand-in swap venue).
//!
//! The stand-in venue fills at exactly the price it is given, so the costs
//! these tests measure are Phoenix's trading fees and the funding paid; a
//! real router adds its own slippage, bounded by the configured tolerance.
mod common;

use common::LAMPORTS_PER_SOL as SOL;
use common::real::{self, Real, assert_error, token_amount};
use solana_pubkey::Pubkey;
use tidemark::TidemarkError;
use tidemark::state::Vault;

const DEPOSIT_SOL: u64 = 10;

fn price(env: &mut Real, usd: f64) {
    use phoenix_rise_litesvm_test::{FixtureOraclePriceUpdate, FixturePrice};
    env.ctx.set_mark_price("SOL", usd).unwrap();
    // Only SOL's oracle is refreshed: refreshing every market runs out of compute once many days have passed.
    env.ctx.update_oracle_prices(&[FixtureOraclePriceUpdate::new("SOL", Some(FixturePrice::from_usd(usd)), FixturePrice::from_usd(usd))]);
}

fn quote_usd(env: &mut Real) -> f64 {
    let va = env.vault_actor.clone();
    env.ctx.margin(&va).unwrap().collateral_quote_lots as f64 / 1e6
}

/// What the vault is worth in dollars at `usd`: its quote balance plus its
/// SOL collateral. Valid when no position is open.
fn value(env: &mut Real, usd: f64) -> f64 {
    assert_eq!(env.position_lots(), 0, "no position is open");
    quote_usd(env) + env.phoenix_sol() as f64 / 1e9 * usd
}

fn earned(env: &Real) -> f64 {
    let mut data = env.vault_data();
    Vault::load(&mut data).unwrap().earned() as f64 / 1e6
}

fn switch(env: &mut Real, usd: f64) -> Result<(), String> {
    let ix = env.switch_ix_at(usd);
    price(env, usd);
    env.send(vec![ix]).map(|_| ()).map_err(|e| format!("{e:?}"))
}

fn hedge_state(env: &Real) -> u8 {
    env.vault_data()[tidemark::state::vault::HEDGE_ON]
}

/// 10 SOL hedged at 150, funding paid by the short for a few hours, then the
/// switch turns the hedge off at 150.
fn switched_off() -> Real {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(DEPOSIT_SOL * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env.observed_until_complete_days(7, 0.98);
    switch(&mut env, 150.0).expect("the hedge switches off");
    env
}

#[test]
fn switching_off_leaves_dollars_and_no_sol() {
    let mut env = switched_off();
    assert_eq!(hedge_state(&env), tidemark::state::HEDGE_OFF);
    assert_eq!(env.position_lots(), 0, "no short");
    assert_eq!(env.phoenix_sol(), 0, "no SOL collateral");
    let usd = quote_usd(&mut env);
    assert!(usd > 1_380.0 && usd < 1_500.0, "about 1,500 dollars less a week of funding paid: {usd}");
}

/// Off, then the price moves, then on, then (after a quiet week) off again.
fn round_trip(moved_to: f64) {
    let mut env = switched_off();
    let v0 = value(&mut env, 150.0);

    // The price moves while the hedge is off: the deposit is dollars, so
    // its value does not.
    // The move takes a day, an hour at a time.
    for hour in 1..=24 {
        env.observed_hours_at(150.0 + (moved_to - 150.0) * hour as f64 / 24.0, 1, 1.0);
    }
    price(&mut env, moved_to);
    assert_eq!(value(&mut env, moved_to), v0, "the dollar value did not move with the price");

    // A week of market funding that is not negative turns the hedge on, at the new price.
    // Perp slightly above spot, which pays shorts: at exactly spot the index drifts down a unit an hour.
    env.observed_until_complete_days_at(moved_to, 30, 1.02);
    switch(&mut env, moved_to).expect("the hedge switches back on");
    assert_eq!(hedge_state(&env), tidemark::state::HEDGE_ON);
    let lots = env.position_lots();
    assert_eq!(env.phoenix_sol() / 10_000_000, lots.unsigned_abs(), "the short equals the SOL held");
    let sol = env.phoenix_sol() as f64 / 1e9;
    let on_value = sol * moved_to + quote_usd(&mut env);
    let back_on_cost = v0 - on_value;

    // Another week with the short paying a little, then off again.
    let earned_before = earned(&env);
    env.observed_hours_at(moved_to, 168, 0.9995);
    switch(&mut env, moved_to).expect("the hedge switches off again");
    assert_eq!(env.phoenix_sol(), 0);
    let v2 = value(&mut env, moved_to);
    let funding = earned(&env) - earned_before;
    let total_cost = v0 - (v2 - funding);
    let pct = total_cost / v0 * 100.0;
    println!(
        "ROUNDTRIP off->on->off with SOL {:+.0}% while off: start {v0:.2} usd, buying back cost {back_on_cost:.2}, \
         second switch off {v2:.2} usd after funding of {funding:.2}; measured fees {total_cost:.2} usd = {pct:.3}% of the deposit",
        (moved_to / 150.0 - 1.0) * 100.0
    );
    assert!(total_cost >= 0.0 && pct < 0.6, "the round trip costs fees only: {total_cost}");
}

#[test]
fn off_on_off_keeps_the_dollar_value_when_sol_rises_30_percent() {
    round_trip(195.0);
}

#[test]
fn off_on_off_keeps_the_dollar_value_when_sol_falls_30_percent() {
    round_trip(105.0);
}

#[test]
fn a_route_through_an_unpinned_program_is_refused_both_ways() {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(DEPOSIT_SOL * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env.observed_until_complete_days(7, 0.98);

    // Off: sale through a program the config does not list.
    let route = env.venue_route(150.0, real::SPL_TOKEN);
    let ix = env.switch_ix_with(Some(&route));
    assert_error(env.send(vec![ix]), TidemarkError::VenueNotAllowed);
    assert_eq!(env.position_lots(), -1000, "nothing changed");
    assert_eq!(env.phoenix_sol(), DEPOSIT_SOL * SOL);

    switch(&mut env, 150.0).unwrap();
    env.observed_until_complete_days(30, 1.02);
    // On: purchase through an unpinned program.
    let route = env.venue_buy_route(150.0, real::SPL_TOKEN);
    let ix = env.switch_ix_with(Some(&route));
    assert_error(env.send(vec![ix]), TidemarkError::VenueNotAllowed);
    assert_eq!(hedge_state(&env), tidemark::state::HEDGE_OFF);
    assert_eq!(env.phoenix_sol(), 0);
}

#[test]
fn a_route_that_pays_less_than_the_oracle_floor_is_refused_both_ways() {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(DEPOSIT_SOL * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env.observed_until_complete_days(7, 0.98);

    // Off: the route pays 5 percent under the oracle; the floor is 1 percent under.
    let route = env.venue_route(142.5, common::venue_id());
    let ix = env.switch_ix_with(Some(&route));
    price(&mut env, 150.0);
    assert!(env.send(vec![ix]).is_err(), "a sale below the floor fails");
    assert_eq!(env.position_lots(), -1000, "nothing changed");
    assert_eq!(env.phoenix_sol(), DEPOSIT_SOL * SOL);
    // Just inside the tolerance it goes through.
    let route = env.venue_route(148.8, common::venue_id());
    let ix = env.switch_ix_with(Some(&route));
    env.send(vec![ix]).expect("a fill inside the tolerance is accepted");

    env.observed_until_complete_days(30, 1.02);
    // On: the route buys at 157.5 per SOL, 5 percent worse than the oracle.
    let route = env.venue_buy_route(157.5, common::venue_id());
    let ix = env.switch_ix_with(Some(&route));
    price(&mut env, 150.0);
    assert!(env.send(vec![ix]).is_err(), "a purchase below the floor fails");
    assert_eq!(hedge_state(&env), tidemark::state::HEDGE_OFF);
    assert_eq!(env.phoenix_sol(), 0);
    let route = env.venue_buy_route(151.0, common::venue_id());
    let ix = env.switch_ix_with(Some(&route));
    env.send(vec![ix]).expect("a fill inside the tolerance is accepted");
}

#[test]
fn a_caller_cannot_choose_the_amounts_of_either_swap() {
    let mut env = switched_off();
    env.observed_until_complete_days(30, 1.02);
    // The only data is the packed route; bytes after it, or numbers instead of it, are refused.
    for extra in [vec![7u8], 1_000_000u64.to_le_bytes().to_vec()] {
        let mut ix = env.switch_ix();
        ix.data.extend_from_slice(&extra);
        assert_error(env.send(vec![ix]), TidemarkError::VenueDataInvalid);
    }
    let mut ix = env.switch_ix();
    ix.data.truncate(1);
    ix.data.extend_from_slice(&u64::MAX.to_le_bytes());
    assert_error(env.send(vec![ix]), TidemarkError::VenueDataInvalid);
    assert_eq!(hedge_state(&env), tidemark::state::HEDGE_OFF);
}

#[test]
fn deposit_and_stake_are_refused_while_the_hedge_is_off() {
    let mut env = switched_off();
    let deposit = env.deposit_ix(env.owner, SOL);
    assert_error(env.send(vec![deposit]), TidemarkError::DepositWhileHedgeOff);
    let stake = env.stake_ix(env.owner, 3);
    assert_error(env.send(vec![stake]), TidemarkError::HedgeSwitchedOff);
    let hedge = env.hedge_ix();
    assert_error(env.send(vec![hedge]), TidemarkError::HedgeSwitchedOff);
    assert_eq!(env.phoenix_sol(), 0);
}

#[test]
fn observe_and_rebalance_behave_while_the_hedge_is_off() {
    let mut env = switched_off();
    env.observed_hours(3, 1.0);
    // A vault of dollars with no position and no debt needs no rebalance.
    let ix = env.rebalance_ix(None);
    assert_error(env.send(vec![ix]), TidemarkError::RebalanceNotNeeded);
}

#[test]
fn withdrawing_while_off_pays_dollars_to_the_owner_only() {
    let mut env = switched_off();
    let total = quote_usd(&mut env);
    let owner_quote = env.quote_token_account(env.owner);

    // A stranger cannot withdraw, nor name a token account that is not the owner's.
    let stranger = env.stranger;
    let stranger_quote = env.quote_token_account(stranger);
    let ix = env.withdraw_ix(stranger, stranger_quote, 1_000_000, None);
    assert_error(env.send_as("tidemark-stranger", vec![ix]), TidemarkError::VaultOwnerMismatch);
    let ix = env.withdraw_ix(env.owner, stranger_quote, 1_000_000, None);
    assert_error(env.send(vec![ix]), TidemarkError::ConfigMismatch);
    assert_eq!(token_amount(&env, &stranger_quote), 0);

    // More than the balance is refused.
    let too_much = ((total + 1.0) * 1e6) as u64;
    let ix = env.withdraw_ix(env.owner, owner_quote, too_much, None);
    assert_error(env.send(vec![ix]), TidemarkError::WithdrawTooLarge);

    // A part, in quote lots.
    let ix = env.withdraw_ix(env.owner, owner_quote, 500_000_000, None);
    env.send(vec![ix]).expect("a part in dollars");
    assert_eq!(token_amount(&env, &owner_quote), 500_000_000);

    // The rest.
    let ix = env.withdraw_ix(env.owner, owner_quote, u64::MAX, None);
    env.send(vec![ix]).expect("everything");
    let paid = token_amount(&env, &owner_quote) as f64 / 1e6;
    assert!((paid - total).abs() < 0.01, "the owner received the whole balance: {paid} of {total}");
    assert!(quote_usd(&mut env).abs() < 0.01, "nothing is left in the vault");
    let _: Pubkey = env.owner;
}

#[test]
fn a_switch_that_cannot_close_the_short_sells_nothing() {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(DEPOSIT_SOL * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    // The perp trades 3 percent under spot, outside the band the close may fill in.
    env.observed_until_complete_days(7, 0.97);
    let ix = env.switch_ix();
    assert_error(env.send(vec![ix]), TidemarkError::SwapIncomplete);
    assert_eq!(env.position_lots(), -1000, "the short is still there");
    assert_eq!(env.phoenix_sol(), DEPOSIT_SOL * SOL, "and so is the SOL behind it");
    assert_eq!(hedge_state(&env), tidemark::state::HEDGE_ON);
}

/// The keeper's route code and the program must agree on the packed format:
/// bytes packed by the TypeScript match what Phoenix's own packing gives for the
/// same instruction, and `switch` accepts them in both directions.
#[test]
fn switch_accepts_routes_packed_by_the_keeper_code() {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(DEPOSIT_SOL * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env.observed_until_complete_days(7, 0.98);

    let packed = env.venue_route(150.0, common::venue_id());
    let fixture = env.route_from_fixture("sell");
    assert_eq!(fixture.bytes, packed.bytes, "the TypeScript packing equals the SDK's for the same venue instruction");
    let ix = env.switch_ix_with(Some(&fixture));
    price(&mut env, 150.0);
    env.send(vec![ix]).expect("a sale packed by the keeper code");
    assert_eq!(hedge_state(&env), tidemark::state::HEDGE_OFF);
    assert_eq!(env.phoenix_sol(), 0);

    env.observed_until_complete_days(30, 1.02);
    let packed = env.venue_buy_route(150.0, common::venue_id());
    let fixture = env.route_from_fixture("buy");
    assert_eq!(fixture.bytes, packed.bytes);
    let ix = env.switch_ix_with(Some(&fixture));
    price(&mut env, 150.0);
    env.send(vec![ix]).expect("a purchase packed by the keeper code");
    assert_eq!(hedge_state(&env), tidemark::state::HEDGE_ON);
    assert!(env.position_lots() < 0);
}
