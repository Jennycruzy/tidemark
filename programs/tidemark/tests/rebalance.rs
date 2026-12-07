//! Rebalancing an unhealthy vault (LiteSVM, real Phoenix binaries, the
//! program built from this repo, the stand-in swap venue).
mod common;

use common::LAMPORTS_PER_SOL as SOL;
use common::real::{self, Real, assert_error};
use tidemark::TidemarkError;

fn hedged(sol: u64) -> Real {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(sol * SOL);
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

fn health(m: &phoenix_rise_ix::hawkeye::ViewMarginReturn) -> u64 {
    tidemark::math::health_bps(m.effective_collateral_quote_lots, m.maintenance_margin_quote_lots)
}

fn sol_held(env: &Real) -> u64 {
    env.phoenix_sol()
}

#[test]
fn a_healthy_vault_cannot_be_rebalanced_by_anyone() {
    let mut env = hedged(10);
    let ix = env.rebalance_ix(None);
    assert_error(env.send_as("tidemark-stranger", vec![ix]), TidemarkError::RebalanceNotNeeded);
    price(&mut env, 195.0);
    let ix = env.rebalance_ix(None);
    assert_error(env.send(vec![ix]), TidemarkError::RebalanceNotNeeded);
    assert_eq!(env.position_lots(), -1000, "nothing was touched");
}

#[test]
fn a_debt_left_by_the_stop_is_cleared_by_selling_just_enough_sol() {
    let mut env = hedged(10);
    price(&mut env, 195.0);
    let va = env.vault_actor.clone();
    env.ctx.execute_conditional_orders(&va, "SOL").expect("stop fires");
    let m = margin(&mut env);
    println!("after the stop: quote {} lots", m.collateral_quote_lots);
    assert!(m.collateral_quote_lots < 0, "the stop realised a loss as a quote debt");
    let sol_before = sol_held(&env);

    let route = env.venue_route(195.0, common::venue_id());
    let ix = env.rebalance_ix(Some(&route));
    price(&mut env, 195.0);
    env.send_as("tidemark-stranger", vec![ix]).expect("anyone may rebalance");
    let m = margin(&mut env);
    let sold = sol_before - sol_held(&env);
    println!("rebalance sold {sold} lamports; quote now {} lots", m.collateral_quote_lots);
    assert!(m.collateral_quote_lots >= 0 && m.collateral_quote_lots < 12_000_000, "debt cleared with a surplus within the 2 percent sale tolerance");
    assert!(sold > 0 && sold < 3 * SOL);
    assert_eq!(env.vault_recorded_sol(), sol_held(&env));
    // And once clear, it refuses.
    let ix = env.rebalance_ix(None);
    env.ctx.svm.expire_blockhash();
    assert_error(env.send(vec![ix]), TidemarkError::RebalanceNotNeeded);
}

#[test]
fn a_vault_whose_health_has_slipped_gets_a_smaller_short() {
    let mut env = hedged(10);
    // SOL at four times the entry price: effective collateral is a small
    // multiple of maintenance margin.
    price(&mut env, 600.0);
    let m = margin(&mut env);
    let before = health(&m);
    println!("health at 600: {before} bps");
    assert!(before < 15_000, "the setup is below the pinned 1.5x");
    assert_eq!(m.is_liquidatable, 0);

    let route = env.venue_route(600.0, common::venue_id());
    let ix = env.rebalance_ix(Some(&route));
    price(&mut env, 600.0);
    env.send(vec![ix]).expect("rebalance");
    let m = margin(&mut env);
    let after = health(&m);
    println!("health after: {after} bps; short {} lots; quote {}", env.position_lots(), m.collateral_quote_lots);
    assert!(after > before, "health improved");
    assert!(env.position_lots().unsigned_abs() < 1000, "the short shrank");
    assert!(m.collateral_quote_lots >= 0);
    assert_eq!(m.is_liquidatable, 0);
}

#[test]
fn a_route_through_a_program_that_is_not_pinned_is_refused() {
    let mut env = hedged(10);
    price(&mut env, 195.0);
    let va = env.vault_actor.clone();
    env.ctx.execute_conditional_orders(&va, "SOL").unwrap();
    let route = env.venue_route(195.0, common::real::SPL_TOKEN);
    let ix = env.rebalance_ix(Some(&route));
    price(&mut env, 195.0);
    assert_error(env.send(vec![ix]), TidemarkError::VenueNotAllowed);
    assert!(margin(&mut env).collateral_quote_lots < 0, "nothing was sold");
}

#[test]
fn a_route_that_pays_less_than_the_oracle_floor_is_refused() {
    let mut env = hedged(10);
    price(&mut env, 195.0);
    let va = env.vault_actor.clone();
    env.ctx.execute_conditional_orders(&va, "SOL").unwrap();
    let sol_before = sol_held(&env);
    // The venue would pay 150 for SOL the oracle puts at 195.
    let route = env.venue_route(150.0, common::venue_id());
    let ix = env.rebalance_ix(Some(&route));
    price(&mut env, 195.0);
    assert!(env.send(vec![ix]).is_err());
    assert_eq!(sol_held(&env), sol_before, "no SOL left at a bad price");
}

#[test]
fn a_debt_needs_a_route_and_a_second_call_in_the_same_slot_finds_nothing_to_do() {
    let mut env = hedged(10);
    price(&mut env, 195.0);
    let va = env.vault_actor.clone();
    env.ctx.execute_conditional_orders(&va, "SOL").unwrap();
    let ix = env.rebalance_ix(None);
    price(&mut env, 195.0);
    assert_error(env.send(vec![ix]), TidemarkError::VenueDataInvalid);

    let route = env.venue_route(195.0, common::venue_id());
    let ix = env.rebalance_ix(Some(&route));
    price(&mut env, 195.0);
    env.send(vec![ix.clone(), ix.clone()]).expect_err("the second copy in the same transaction has nothing to do");
    // One call at a time works, and only once.
    env.send(vec![ix.clone()]).expect("first");
    env.ctx.svm.expire_blockhash();
    assert_error(env.send(vec![ix]), TidemarkError::RebalanceNotNeeded);
}
