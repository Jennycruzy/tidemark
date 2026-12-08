//! Stakes: an advance of future funding, paid in SOL (LiteSVM, real Phoenix
//! binaries, the program built from this repo).
mod common;

use common::LAMPORTS_PER_SOL as SOL;
use common::real::{self, Real, assert_error};
use tidemark::TidemarkError;
use tidemark::state::Vault;

/// 10 SOL deposited and hedged, then `hours` hours of observed funding.
fn staked_ready(hours: usize) -> Real {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(10 * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env.observed_hours(hours, 1.02);
    env
}

fn lots(sol: u64) -> u64 {
    sol / real::LOT_LAMPORTS
}

fn advance_of(env: &Real, n: u32) -> (u64, u64) {
    let data = env.ctx.account_data(&env.stake_address(n));
    (
        u64::from_le_bytes(data[48..56].try_into().unwrap()),
        u64::from_le_bytes(data[56..64].try_into().unwrap()),
    )
}

#[test]
fn a_stake_pays_sol_to_the_owner_and_shrinks_the_short_with_it() {
    let mut env = staked_ready(8);
    let before = env.lamports_of(&env.owner);
    let ix = env.stake_ix(env.owner, 5);
    let sent = env.send(vec![ix]).expect("stake succeeds");

    let (advance_sol, advance_quote) = advance_of(&env, 0);
    println!("advance: {advance_sol} lamports = {advance_quote} quote lots for 5 days");
    assert!(advance_sol > 0 && advance_quote > 0);
    let stake_rent = env.ctx.svm.minimum_balance_for_rent_exemption(tidemark::state::stake::SIZE);
    assert_eq!(env.lamports_of(&env.owner), before + advance_sol - stake_rent - sent.metadata.fee, "the owner receives the advance in SOL");
    let left = 10 * SOL - advance_sol;
    assert_eq!(env.phoenix_sol(), left);
    // The stake closes a few lots more than the SOL it sells strictly needs (rounding up, one lot of slack), so the
    // short ends at or below the SOL, never above it, and by at most three lots; `hedge` then restores equality.
    let short = env.position_lots().unsigned_abs();
    assert!(short <= lots(left) && lots(left) - short <= 3, "short {short} against SOL {} lots", lots(left));
    let ix = env.hedge_ix();
    env.send(vec![ix]).expect("hedge succeeds");
    assert_eq!(env.position_lots().unsigned_abs(), lots(left), "hedge brings the short back to the SOL");
    assert_eq!(env.stake_count(), 1);
    assert_eq!(env.outstanding(), advance_quote);
}

#[test]
fn several_stakes_all_count_toward_the_outstanding_advance() {
    let mut env = staked_ready(8);
    for n in 0..2 {
        let ix = env.stake_ix(env.owner, 2);
        env.send(vec![ix]).unwrap_or_else(|e| panic!("stake {n}: {e:?}"));
    }
    let total: u64 = (0..2).map(|n| advance_of(&env, n).1).sum();
    assert_eq!(env.outstanding(), total);
    assert_eq!(env.stake_count(), 2);
}

#[test]
fn stakes_stop_at_the_advance_limit_and_the_deposit_is_never_paid_to_a_bet() {
    let mut env = staked_ready(8);
    let mut made = 0;
    loop {
        let ix = env.stake_ix(env.owner, 30);
        match env.send(vec![ix]) {
            Ok(_) => made += 1,
            Err(error) => {
                assert_error(Err::<(), _>(error), TidemarkError::StakeOverLimit);
                break;
            }
        }
        assert!(made < 20, "the limit must bind");
    }
    // 5 percent of the roughly 1,500 dollar deposit is 75 dollars; never more advanced.
    assert!(env.outstanding() <= 75_000_000, "outstanding {} within the limit", env.outstanding());
    assert!(env.phoenix_sol() >= 9 * SOL, "at most a small share of the SOL ever left");
}

#[test]
fn a_stake_needs_enough_readings() {
    let mut env = staked_ready(3);
    let ix = env.stake_ix(env.owner, 5);
    assert_error(env.send(vec![ix]), TidemarkError::TooFewReadings);
    assert_eq!(env.phoenix_sol(), 10 * SOL);
}

#[test]
fn no_stake_when_funding_is_not_positive() {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(10 * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env.observed_hours(8, 0.98);
    let ix = env.stake_ix(env.owner, 5);
    assert_error(env.send(vec![ix]), TidemarkError::NoFundingToStake);
}

#[test]
fn days_must_be_within_the_configured_bounds() {
    let mut env = staked_ready(8);
    for days in [0u16, 31, 400] {
        let ix = env.stake_ix(env.owner, days);
        assert_error(env.send(vec![ix]), TidemarkError::DaysOutOfRange);
    }
}

#[test]
fn only_the_owner_can_stake() {
    let mut env = staked_ready(8);
    let stranger = env.stranger;
    let before = env.lamports_of(&stranger);
    let ix = env.stake_ix(stranger, 5);
    assert_error(env.send_as("tidemark-stranger", vec![ix]), TidemarkError::VaultOwnerMismatch);
    assert!(env.lamports_of(&stranger) <= before);
    assert_eq!(env.stake_count(), 0);
}

#[test]
fn pausing_blocks_new_stakes_only_and_never_a_withdrawal() {
    let mut env = staked_ready(8);
    let stranger = env.stranger;
    let ix = env.pause_ix(stranger, 1);
    assert_error(env.send_as("tidemark-stranger", vec![ix]), TidemarkError::NotPauseKey);

    let pauser = env.pause_key;
    let ix = env.pause_ix(pauser, 1);
    env.send_as("tidemark-pauser", vec![ix]).expect("the pause key can pause");
    let ix = env.stake_ix(env.owner, 5);
    assert_error(env.send(vec![ix]), TidemarkError::StakesPaused);

    // Everything else still works: observe, hedge and a full withdrawal.
    let ix = env.observe_ix();
    env.funding_hour(1.02);
    env.send(vec![ix]).unwrap();
    let route = env.venue_route(150.0, common::venue_id());
    let owner_quote = env.quote_token_account(env.owner);
    let ix = env.withdraw_ix(env.owner, owner_quote, u64::MAX, Some(&route));
    env.ctx.refresh_all_prices().unwrap();
    env.send(vec![ix]).expect("withdraw is never blocked by the pause");
    assert_eq!(env.phoenix_sol(), 0);

    let ix = env.pause_ix(pauser, 0);
    env.send_as("tidemark-pauser", vec![ix]).expect("and it can resume");
}

#[test]
fn funding_refills_the_advance_and_a_stake_never_blocks_withdrawing() {
    let mut env = staked_ready(8);
    let ix = env.stake_ix(env.owner, 5);
    env.send(vec![ix]).unwrap();
    let outstanding = env.outstanding();
    assert!(outstanding > 0);

    env.observed_hours(24, 1.02);
    let later = env.outstanding();
    println!("outstanding {outstanding} -> {later} after a day of funding");
    assert!(later < outstanding, "funding earned after the stake pays it down");

    // The deposit that is left comes out in full, whatever is outstanding.
    let sol = env.phoenix_sol();
    let route = env.venue_route(150.0, common::venue_id());
    let owner_quote = env.quote_token_account(env.owner);
    let before = env.lamports_of(&env.owner);
    let ix = env.withdraw_ix(env.owner, owner_quote, u64::MAX, Some(&route));
    env.ctx.refresh_all_prices().unwrap();
    let sent = env.send(vec![ix]).expect("withdraw succeeds with an advance outstanding");
    let received = env.lamports_of(&env.owner) + sent.metadata.fee - before;
    assert!(received <= sol && received > sol - SOL / 50, "all the SOL still held comes back, less closing costs");
    let mut data = env.vault_data();
    assert_eq!(Vault::load(&mut data).unwrap().sol_lamports(), 0);
}

#[test]
fn a_stake_after_a_price_rise_clears_the_loss_it_realises() {
    let mut env = staked_ready(8);
    // SOL rises: the short has lost money, so closing part of it leaves a quote debt.
    env.ctx.set_mark_price("SOL", 200.0).unwrap();
    env.ctx.refresh_all_prices().unwrap();
    let route = env.venue_route(200.0, common::venue_id());

    // Without a route the stake is refused rather than leave a debt.
    let bare = env.stake_ix(env.owner, 5);
    env.ctx.refresh_all_prices().unwrap();
    assert!(env.send(vec![bare]).is_err(), "a loss with no route to sell through is refused");
    assert_eq!(env.stake_count(), 0);

    let ix = env.stake_ix_with_route(env.owner, 5, Some(&route));
    env.ctx.refresh_all_prices().unwrap();
    env.send(vec![ix]).expect("stake with a sale succeeds");
    let margin = env.ctx.margin(&env.vault_actor).unwrap();
    println!("quote after the stake: {}", margin.collateral_quote_lots);
    assert!(margin.collateral_quote_lots >= 0, "the stake left no debt: {}", margin.collateral_quote_lots);
    let (advance_sol, _) = advance_of(&env, 0);
    let mut data = env.vault_data();
    let recorded = Vault::load(&mut data).unwrap().sol_lamports();
    assert!(recorded < 10 * SOL - advance_sol, "some SOL was sold to pay the loss");
    assert_eq!(env.phoenix_sol(), recorded);
    assert!(env.position_lots().unsigned_abs() <= recorded / real::LOT_LAMPORTS);
}
