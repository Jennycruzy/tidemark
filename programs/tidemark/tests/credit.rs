//! Crediting winnings (LiteSVM; mainnet snapshots of determined World
//! markets; World's automatic redemption simulated by setting balances the
//! way tx 2nS6d9kd... did: outcome tokens burned, CASH paid to the holder).
mod common;

use common::real::{Real, assert_error};
use common::world;
use solana_pubkey::Pubkey;
use tidemark::TidemarkError;

use world::{AMOUNT, LATER, linked};

fn status(env: &Real, stake: &Pubkey) -> u8 {
    env.stake_bytes(stake)[2]
}

fn winnings(env: &Real, stake: &Pubkey) -> u64 {
    u64::from_le_bytes(env.stake_bytes(stake)[152..160].try_into().unwrap())
}

#[test]
fn a_winning_yes_position_is_credited_once_world_has_paid() {
    let (mut env, stake, set, mint) = linked(world::YES_WINS, true, 0, None);
    env.determine_market(&set, world::YES_WINS.0, LATER);
    env.world_redeems(&mint, AMOUNT, AMOUNT);
    // Anyone may credit it.
    let ix = env.credit_ix(stake, &set, mint);
    env.send_as("tidemark-stranger", vec![ix.clone()]).expect("credit");
    assert_eq!(winnings(&env, &stake), AMOUNT);
    assert_eq!(status(&env, &stake), 2);
    assert_eq!(env.cash_pending(), AMOUNT);
    // Once per position.
    env.ctx.svm.expire_blockhash();
    assert_error(env.send(vec![ix]), TidemarkError::AlreadyCredited);
    assert_eq!(env.cash_pending(), AMOUNT, "nothing counted twice");
}

#[test]
fn a_winning_no_position_is_credited_and_a_losing_one_gets_nothing() {
    let (mut env, stake, set, mint) = linked(world::NO_WINS, false, 0, None);
    env.determine_market(&set, world::NO_WINS.0, LATER);
    env.world_redeems(&mint, AMOUNT, AMOUNT);
    let ix = env.credit_ix(stake, &set, mint);
    env.send(vec![ix]).expect("credit the NO winner");
    assert_eq!(winnings(&env, &stake), AMOUNT);

    // The same market, held on the losing YES side: closes at zero, even though
    // the tokens were never burned and the CASH that arrived belongs to others.
    let (mut env, stake, set, mint) = linked(world::NO_WINS, true, 0, None);
    env.determine_market(&set, world::NO_WINS.0, LATER);
    env.world_redeems(&mint, 0, 1_000_000);
    let ix = env.credit_ix(stake, &set, mint);
    env.send(vec![ix]).expect("credit the loser");
    assert_eq!(winnings(&env, &stake), 0);
    assert_eq!(status(&env, &stake), 2);
    assert_eq!(env.cash_pending(), 0, "CASH nobody earned is not credited to a losing stake");
}

#[test]
fn a_partial_redemption_value_caps_the_credit() {
    let (mut env, stake, set, mint) = linked(world::HALF, true, 0, None);
    env.determine_market(&set, world::HALF.0, LATER);
    // More CASH arrived than half of the position: only half can be this stake's.
    env.world_redeems(&mint, AMOUNT, AMOUNT);
    let ix = env.credit_ix(stake, &set, mint);
    env.send(vec![ix]).unwrap();
    assert_eq!(winnings(&env, &stake), AMOUNT.div_ceil(2));
    assert_eq!(env.cash_pending(), AMOUNT.div_ceil(2));
}

#[test]
fn credit_waits_for_determination_and_for_redemption() {
    let (mut env, stake, set, mint) = linked(world::YES_WINS, true, 0, None);
    let ix = env.credit_ix(stake, &set, mint);
    // Still open.
    assert_error(env.send(vec![ix.clone()]), TidemarkError::MarketNotDetermined);
    env.determine_market(&set, world::YES_WINS.0, LATER);
    // Determined, but World has not redeemed yet: the tokens are still there.
    env.ctx.svm.expire_blockhash();
    assert_error(env.send(vec![ix.clone()]), TidemarkError::NotRedeemed);
    // Burned but no CASH seen: nothing to credit, and the stake stays open.
    env.world_redeems(&mint, AMOUNT, 0);
    env.ctx.svm.expire_blockhash();
    assert_error(env.send(vec![ix.clone()]), TidemarkError::NothingToCredit);
    assert_eq!(status(&env, &stake), 1);
    // Then the CASH arrives.
    env.world_redeems(&mint, 0, AMOUNT);
    env.send(vec![ix]).expect("credit after the payment");
    assert_eq!(winnings(&env, &stake), AMOUNT);
}

#[test]
fn a_closed_outcome_account_does_not_block_credit() {
    let (mut env, stake, set, mint) = linked(world::YES_WINS, true, 0, None);
    env.determine_market(&set, world::YES_WINS.0, LATER);
    env.world_redeems(&mint, AMOUNT, AMOUNT);
    // World may close an emptied account.
    let outcome = env.ata(&env.vault, &mint);
    env.ctx.svm.set_account(outcome, solana_account::Account::default()).unwrap();
    let ix = env.credit_ix(stake, &set, mint);
    env.send(vec![ix]).expect("credit with the account closed");
    assert_eq!(winnings(&env, &stake), AMOUNT);
}

#[test]
fn cash_beyond_the_position_is_not_credited() {
    let (mut env, stake, set, mint) = linked(world::YES_WINS, true, 0, None);
    env.determine_market(&set, world::YES_WINS.0, LATER);
    // Someone also sends CASH to the vault's account.
    env.world_redeems(&mint, AMOUNT, AMOUNT + 9_000_000);
    let ix = env.credit_ix(stake, &set, mint);
    env.send(vec![ix]).unwrap();
    assert_eq!(winnings(&env, &stake), AMOUNT, "capped at what the position redeems for");
}

#[test]
fn the_same_cash_is_never_credited_to_two_stakes() {
    let (env, first, set, mint) = linked(world::YES_WINS, true, 0, None);
    let (mut env, second, set2, mint2) = linked(world::NO_WINS, false, 1, Some(env));
    env.determine_market(&set, world::YES_WINS.0, LATER);
    env.determine_market(&set2, world::NO_WINS.0, LATER);
    env.world_redeems(&mint, AMOUNT, AMOUNT);
    env.world_redeems(&mint2, AMOUNT, 0);
    let ix = env.credit_ix(first, &set, mint);
    env.send(vec![ix]).unwrap();
    // The second stake's tokens were burned but its CASH has not come: it gets
    // nothing from the CASH already credited to the first.
    let ix = env.credit_ix(second, &set2, mint2);
    assert_error(env.send(vec![ix]), TidemarkError::NothingToCredit);
    assert_eq!(env.cash_pending(), AMOUNT);
    env.world_redeems(&mint2, 0, AMOUNT);
    let ix = env.credit_ix(second, &set2, mint2);
    env.send(vec![ix]).unwrap();
    assert_eq!(env.cash_pending(), 2 * AMOUNT);
}

#[test]
fn credit_needs_the_stakes_own_market_and_the_vaults_own_accounts() {
    let (mut env, stake, set, mint) = linked(world::YES_WINS, true, 0, None);
    env.determine_market(&set, world::YES_WINS.0, LATER);
    env.world_redeems(&mint, AMOUNT, AMOUNT);
    // Another market passed in place of the stake's.
    let other = env.install_market(world::NO_WINS, false);
    let ix = env.credit_ix(stake, &other, mint);
    assert_error(env.send(vec![ix]), TidemarkError::StakeNotLinked);
    // A CASH account that is not the vault's.
    let mut ix = env.credit_ix(stake, &set, mint);
    let theirs = env.ata(&env.stranger, &world::CASH);
    env.put_token_2022(theirs, world::CASH, env.stranger, 999_999_999);
    ix.accounts[5].pubkey = theirs;
    env.ctx.svm.expire_blockhash();
    assert_error(env.send(vec![ix]), TidemarkError::TokenAccountInvalid);
    // A stake that was never linked.
    let unlinked = env.inject_stake(3);
    let ix = env.credit_ix(unlinked, &set, mint);
    assert_error(env.send(vec![ix]), TidemarkError::StakeNotLinked);
}

#[test]
fn dust_sent_to_the_outcome_account_after_the_burn_does_not_block_credit() {
    let (mut env, stake, set, mint) = linked(world::YES_WINS, true, 0, None);
    env.determine_market(&set, world::YES_WINS.0, LATER);
    env.world_redeems(&mint, AMOUNT, AMOUNT);
    // A stranger sends one outcome token into the vault's account.
    let outcome = env.ata(&env.vault, &mint);
    let mut a = env.ctx.svm.get_account(&outcome).unwrap();
    a.data[64..72].copy_from_slice(&1u64.to_le_bytes());
    env.ctx.svm.set_account(outcome, a).unwrap();
    let ix = env.credit_ix(stake, &set, mint);
    env.send(vec![ix]).expect("credit works with a token of dust left");
    assert_eq!(winnings(&env, &stake), AMOUNT);
}
