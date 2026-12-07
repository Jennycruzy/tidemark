//! Price and funding spikes against a hedged vault (LiteSVM, real Phoenix
//! binaries, the program built from this repo, the stand-in swap venue).
//!
//! Every scenario starts with 10 SOL deposited and hedged at 150 dollars
//! (1,500 dollars of value) and checks the same things: Phoenix never calls
//! the vault liquidatable, the stop and rebalance do what they are for, the
//! owner can always withdraw everything afterwards, and what comes out is
//! worth the deposit less the measured cost.
mod common;

use common::LAMPORTS_PER_SOL as SOL;
use common::real::{self, Real};

const BASIS_USD: f64 = 1_500.0;

fn hedged() -> Real {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(10 * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env
}

fn price(env: &mut Real, usd: f64) {
    env.ctx.set_mark_price("SOL", usd).unwrap();
    env.ctx.refresh_all_prices().unwrap();
}

fn margin(env: &mut Real) -> phoenix_rise_ix::hawkeye::ViewMarginReturn {
    let va = env.vault_actor.clone();
    env.ctx.margin(&va).unwrap()
}

fn not_liquidatable(env: &mut Real, at: &str) {
    let m = margin(env);
    assert_eq!(m.is_liquidatable, 0, "liquidatable at {at}");
}

fn fire_stop(env: &mut Real) {
    let va = env.vault_actor.clone();
    env.ctx.execute_conditional_orders(&va, "SOL").expect("the stop fires");
    assert_eq!(env.position_lots(), 0, "the stop closed the short");
}

fn rebalance(env: &mut Real, usd: f64) {
    let route = env.venue_route(usd, common::venue_id());
    let ix = env.rebalance_ix(Some(&route));
    price(env, usd);
    env.send(vec![ix]).expect("rebalance");
    let m = margin(env);
    assert!(m.collateral_quote_lots >= 0, "rebalance left no debt");
}

/// Withdraw everything and return what came out in dollars at `usd`.
fn exit_value(env: &mut Real, usd: f64) -> f64 {
    let owner_quote = env.quote_token_account(env.owner);
    let route = env.venue_route(usd, common::venue_id());
    let before = env.lamports_of(&env.owner);
    let ix = env.withdraw_ix(env.owner, owner_quote, u64::MAX, Some(&route));
    price(env, usd);
    let sent = env.send(vec![ix]).expect("withdraw always works afterwards");
    let lamports = env.lamports_of(&env.owner) + sent.metadata.fee - before;
    let quote = common::real::token_amount(env, &owner_quote);
    lamports as f64 / 1e9 * usd + quote as f64 / 1e6
}

/// `expected` is what the deposit is worth with perfect execution: the
/// basis less the advance, plus any move the owner keeps once the stop has
/// left them unhedged. The cost is the shortfall against it.
fn report(name: &str, value: f64, expected: f64) {
    let cost = expected - value;
    println!(
        "SPIKE {name}: round trip (deposit, shock, full withdrawal) returned {value:.2} usd where {expected:.2} was expected: cost {cost:.2} usd = {:.2}% of the {BASIS_USD} usd deposit",
        cost / BASIS_USD * 100.0
    );
    assert!(value >= expected - BASIS_USD * 0.015, "{name}: cost above 1.5 percent of the deposit");
}

#[test]
fn sol_up_30_percent_in_one_hour() {
    let mut env = hedged();
    let _ = env.ctx.advance_time(3600);
    price(&mut env, 195.0);
    not_liquidatable(&mut env, "195");
    fire_stop(&mut env);
    not_liquidatable(&mut env, "after the stop");
    rebalance(&mut env, 195.0);
    not_liquidatable(&mut env, "after the rebalance");
    let value = exit_value(&mut env, 195.0);
    report("+30% in 1h", value, BASIS_USD);
}

#[test]
fn sol_up_60_percent_over_a_day() {
    let mut env = hedged();
    let mut fired = false;
    for hour in 1..=24 {
        let _ = env.ctx.advance_time(3600);
        let p = 150.0 + 90.0 * hour as f64 / 24.0;
        price(&mut env, p);
        not_liquidatable(&mut env, &format!("hour {hour} at {p}"));
        if !fired && p < 187.5 {
            let va = env.vault_actor.clone();
            assert!(env.ctx.execute_conditional_orders(&va, "SOL").is_err(), "the stop does not fire below its trigger");
        }
        if !fired && p >= 187.5 {
            fire_stop(&mut env);
            fired = true;
            println!("SPIKE +60%/day: stop fired at hour {hour}, price {p}");
        }
    }
    assert!(fired);
    rebalance(&mut env, 240.0);
    let value = exit_value(&mut env, 240.0);
    // Closed at 187.5: a 375 dollar loss on the short; the SOL kept rising unhedged.
    report("+60% over a day", value, 10.0 * 240.0 - 10.0 * 37.5);
}

#[test]
fn sol_down_40_percent() {
    let mut env = hedged();
    let _ = env.ctx.advance_time(3600);
    price(&mut env, 90.0);
    not_liquidatable(&mut env, "90");
    // Nothing to fire and nothing to rebalance: the short is in profit.
    let ix = env.rebalance_ix(None);
    assert!(env.send(vec![ix]).is_err());
    assert_eq!(env.position_lots(), -1000);
    let value = exit_value(&mut env, 90.0);
    report("-40%", value, BASIS_USD);
}

#[test]
fn funding_flips_strongly_negative_for_a_day() {
    let mut env = hedged();
    env.observed_hours(24, 0.90);
    not_liquidatable(&mut env, "after a day of negative funding");
    let value = exit_value(&mut env, 150.0);
    report("funding flip (-10% premium, 24h)", value, BASIS_USD);
}

#[test]
fn a_spike_with_an_advance_outstanding() {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(10 * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env.observed_hours(8, 1.02);
    price(&mut env, 150.0);
    let ix = env.stake_ix(env.owner, 5);
    env.send(vec![ix]).expect("stake");
    let advance_lamports = u64::from_le_bytes(env.ctx.account_data(&env.stake_address(0))[48..56].try_into().unwrap());
    let advance_usd = advance_lamports as f64 / 1e9 * 150.0;
    // The advance left the vault as SOL, so what remains is worth that much less.
    price(&mut env, 195.0);
    not_liquidatable(&mut env, "195 with an advance");
    fire_stop(&mut env);
    rebalance(&mut env, 195.0);
    let value = exit_value(&mut env, 195.0);
    report("+30% with an advance outstanding", value, BASIS_USD - advance_usd);
}

#[test]
fn sol_up_300_percent_with_no_keeper_to_fire_the_stop() {
    let mut env = hedged();
    let _ = env.ctx.advance_time(3600);
    price(&mut env, 600.0);
    not_liquidatable(&mut env, "600 with the stop unfired");
    assert_eq!(env.position_lots(), -1000, "nobody fired the stop");
    rebalance(&mut env, 600.0);
    let m = margin(&mut env);
    let health = tidemark::math::health_bps(m.effective_collateral_quote_lots, m.maintenance_margin_quote_lots);
    println!("SPIKE +300% no keeper: health after rebalance {health} bps");
    assert!(health >= 15_000, "rebalance restored the pinned health");
    not_liquidatable(&mut env, "after the rebalance");
    let value = exit_value(&mut env, 600.0);
    report("+300% with no keeper", value, BASIS_USD);
}
