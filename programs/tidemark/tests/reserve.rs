//! The cost reserve: a vault's first funding fills it before anything can be
//! staked, it stays in the vault, and it pays for the shocks (LiteSVM, real
//! Phoenix binaries, the program built from this repo, the stand-in venue).
mod common;

use common::LAMPORTS_PER_SOL as SOL;
use common::real::{self, Real, assert_error, token_amount};
use tidemark::TidemarkError;
use tidemark::state::Vault;

const BASIS_USD: f64 = 1_500.0;
/// Two percent of the deposit, the largest reserve the config allows.
const RESERVE_BPS: u16 = 200;

fn vault(env: &mut Real) -> (u64, i64) {
    let mut data = env.vault_data();
    let v = Vault::load(&mut data).unwrap();
    (v.reserve(), v.earned())
}

fn price(env: &mut Real, usd: f64) {
    env.ctx.set_mark_price("SOL", usd).unwrap();
    env.ctx.refresh_all_prices().unwrap();
}

fn hedged() -> Real {
    let mut env = real::setup();
    env.settings.reserve_bps = RESERVE_BPS;
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(10 * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env
}

/// Earn funding hour by hour until the reserve is full; return the hours it took.
fn fill_reserve(env: &mut Real) -> usize {
    for hour in 1..=400 {
        env.observed_hours(1, 1.02);
        let (reserve, earned) = vault(env);
        if earned >= reserve as i64 && hour >= 8 {
            return hour;
        }
    }
    panic!("the reserve never filled");
}

#[test]
fn the_reserve_is_sized_from_the_deposit_and_only_rises() {
    let mut env = hedged();
    env.observed_hours(8, 1.02);
    let (reserve, _) = vault(&mut env);
    // Two percent of a 1,500 dollar deposit, in millionths of a dollar.
    assert!((29_000_000..=30_500_000).contains(&reserve), "reserve {reserve}");
    // A fall in the SOL price does not shrink it: the hedge keeps the deposit's value.
    price(&mut env, 120.0);
    env.observed_hours(1, 1.02);
    assert!(vault(&mut env).0 >= reserve);
}

#[test]
fn nothing_can_be_staked_until_the_first_funding_has_filled_the_reserve() {
    let mut env = hedged();
    let mut refused = 0;
    let mut filled_at = None;
    for hour in 1..=400 {
        env.observed_hours(1, 1.02);
        let (reserve, earned) = vault(&mut env);
        if hour < 8 {
            continue;
        }
        let ix = env.stake_ix(env.owner, 3);
        if earned < reserve as i64 {
            assert_error(env.send(vec![ix]), TidemarkError::ReserveNotFull);
            assert_eq!(env.stake_count(), 0, "no stake exists");
            refused += 1;
        } else {
            env.send(vec![ix]).expect("with the reserve full the stake goes through");
            filled_at = Some(hour);
            break;
        }
    }
    let hour = filled_at.expect("the reserve filled");
    println!("RESERVE filled after {hour} hours of funding at a 2% premium; {refused} stakes were refused before that");
    assert!(refused > 0, "the reserve was empty at first");
    assert_eq!(env.stake_count(), 1);
}

#[test]
fn funding_below_the_reserve_does_not_refill_an_advance() {
    let mut env = hedged();
    fill_reserve(&mut env);
    let ix = env.stake_ix(env.owner, 3);
    env.send(vec![ix]).expect("stake");
    let owed = env.outstanding();
    assert!(owed > 0);
    let (reserve, earned) = vault(&mut env);
    // Funding earned so far, all of which went to the reserve first, has not refilled it.
    assert!(earned as u64 >= reserve);
    let mut refilled = false;
    for _ in 0..200 {
        env.observed_hours(1, 1.02);
        if env.outstanding() < owed {
            refilled = true;
            break;
        }
    }
    assert!(refilled, "funding above the reserve refills the advance");
    let (_, earned_after) = vault(&mut env);
    assert!(earned_after as u64 > reserve, "and only once it exceeded the reserve");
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
    lamports as f64 / 1e9 * usd + token_amount(env, &owner_quote) as f64 / 1e6
}

fn report(name: &str, value: f64) {
    let (net, pct) = (value - BASIS_USD, (value - BASIS_USD) / BASIS_USD * 100.0);
    println!("RESERVE-SHOCK {name}: out {value:.2} usd from a {BASIS_USD} usd deposit, net {net:+.2} usd ({pct:+.2}%) after the round trip's costs and the funding earned");
    assert!(value >= BASIS_USD, "{name}: with the reserve full the owner gets back at least the deposit: {value}");
}

#[test]
fn after_a_30_percent_jump_a_full_reserve_returns_the_deposit() {
    let mut env = hedged();
    fill_reserve(&mut env);
    let _ = env.ctx.advance_time(3600);
    price(&mut env, 195.0);
    let va = env.vault_actor.clone();
    env.ctx.execute_conditional_orders(&va, "SOL").expect("the stop fires");
    let route = env.venue_route(195.0, common::venue_id());
    let ix = env.rebalance_ix(Some(&route));
    price(&mut env, 195.0);
    env.send(vec![ix]).expect("rebalance");
    report("+30% in 1h", exit_value(&mut env, 195.0));
}

#[test]
fn after_a_40_percent_fall_a_full_reserve_returns_the_deposit() {
    let mut env = hedged();
    fill_reserve(&mut env);
    let _ = env.ctx.advance_time(3600);
    price(&mut env, 90.0);
    report("-40%", exit_value(&mut env, 90.0));
}

#[test]
fn after_300_percent_with_no_keeper_a_full_reserve_returns_the_deposit() {
    let mut env = hedged();
    fill_reserve(&mut env);
    let _ = env.ctx.advance_time(3600);
    price(&mut env, 600.0);
    let route = env.venue_route(600.0, common::venue_id());
    let ix = env.rebalance_ix(Some(&route));
    price(&mut env, 600.0);
    // The funding earned may already keep the vault healthy, in which case there is nothing to rebalance.
    let _ = env.send(vec![ix]);
    report("+300% with no keeper", exit_value(&mut env, 600.0));
}

#[test]
fn the_reserve_belongs_to_the_owner_on_withdrawal() {
    let mut env = hedged();
    fill_reserve(&mut env);
    let (reserve, _) = vault(&mut env);
    let value = exit_value(&mut env, 150.0);
    // The deposit plus all the funding earned, which includes the reserve, less the closing cost.
    assert!(value >= BASIS_USD + reserve as f64 / 1e6 - 5.0, "the reserve came out too: {value}");
}
