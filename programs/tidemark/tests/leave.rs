//! The owner can always leave with everything (LiteSVM, real Phoenix
//! binaries, the program built from this repo, the stand-in venue).
//!
//! An advance is paid out of the deposit as SOL when it is staked, so it is
//! already netted from what remains: leaving never needs it repaid, and the
//! most an owner gives up is the funding that would still have refilled it.
mod common;

use common::LAMPORTS_PER_SOL as SOL;
use common::real::{self, Real, assert_error, token_amount};
use common::world::{self, AMOUNT, CASH, LATER, linked};
use solana_instruction::{AccountMeta, Instruction};
use tidemark::TidemarkError;

const BASIS_USD: f64 = 1_500.0;

fn staked() -> (Real, f64) {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(10 * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env.observed_hours(8, 1.02);
    let stake = env.stake_ix(env.owner, 5);
    env.send(vec![stake]).expect("stake");
    let advance_lamports = u64::from_le_bytes(env.ctx.account_data(&env.stake_address(0))[48..56].try_into().unwrap());
    assert!(env.outstanding() > 0, "an advance is outstanding");
    (env, advance_lamports as f64 / 1e9 * 150.0)
}

fn pause(env: &mut Real) {
    let ix = env.pause_ix(env.pause_key, 1);
    env.send_as("tidemark-pauser", vec![ix]).expect("the pause key pauses new stakes");
    let stake = env.stake_ix(env.owner, 1);
    assert_error(env.send(vec![stake]), TidemarkError::StakesPaused);
}

fn cash_account(env: &mut Real) -> solana_pubkey::Pubkey {
    let owner = env.owner;
    let ata = env.ata(&owner, &CASH);
    let ix = Instruction {
        program_id: world::ATA_PROGRAM,
        accounts: vec![
            AccountMeta::new(owner, true),
            AccountMeta::new(ata, false),
            AccountMeta::new_readonly(owner, false),
            AccountMeta::new_readonly(CASH, false),
            AccountMeta::new_readonly(real::SYSTEM, false),
            AccountMeta::new_readonly(world::TOKEN_2022, false),
        ],
        data: vec![1],
    };
    env.send(vec![ix]).expect("a CASH account for the owner");
    ata
}

/// Withdraw everything and return what came out in dollars at 150.
fn leave(env: &mut Real) -> f64 {
    let owner_quote = env.quote_token_account(env.owner);
    let route = env.venue_route(150.0, common::venue_id());
    let before = env.lamports_of(&env.owner);
    let ix = env.withdraw_ix(env.owner, owner_quote, u64::MAX, Some(&route));
    env.ctx.refresh_all_prices().unwrap();
    let sent = env.send(vec![ix]).expect("the owner can always leave");
    let lamports = env.lamports_of(&env.owner) + sent.metadata.fee - before;
    assert_eq!(env.phoenix_sol(), 0, "no SOL is left in the vault");
    assert_eq!(env.position_lots(), 0, "no short is left");
    lamports as f64 / 1e9 * 150.0 + token_amount(env, &owner_quote) as f64 / 1e6
}

#[test]
fn leave_with_an_advance_out_new_stakes_paused_and_a_stake_linked() {
    let (mut env, advance_usd) = staked();
    pause(&mut env);
    // A World position is linked to the second stake.
    let (mut env, stake, set, mint) = linked(world::YES_WINS, true, 1, Some(env));

    let out = leave(&mut env);
    println!("LEAVE hedge on, advance of {advance_usd:.2} usd out: received {out:.2} usd of a {BASIS_USD} usd deposit");
    // What comes out is the deposit less the advance already paid to the owner, less costs.
    assert!(out >= BASIS_USD - advance_usd - 5.0, "the owner got the rest of the deposit: {out}");
    assert!(out <= BASIS_USD - advance_usd + 5.0);

    // The linked stake stays claimable afterwards, and only by the owner.
    env.determine_market(&set, world::YES_WINS.0, LATER);
    env.world_redeems(&mint, AMOUNT, AMOUNT);
    let credit = env.credit_ix(stake, &set, mint);
    env.send_as("tidemark-stranger", vec![credit]).expect("anyone may credit it");
    let to = cash_account(&mut env);
    let stranger = env.stranger;
    let theirs = {
        let ata = env.ata(&stranger, &CASH);
        let ix = Instruction {
            program_id: world::ATA_PROGRAM,
            accounts: vec![
                AccountMeta::new(env.owner, true),
                AccountMeta::new(ata, false),
                AccountMeta::new_readonly(stranger, false),
                AccountMeta::new_readonly(CASH, false),
                AccountMeta::new_readonly(real::SYSTEM, false),
                AccountMeta::new_readonly(world::TOKEN_2022, false),
            ],
            data: vec![1],
        };
        env.send(vec![ix]).unwrap();
        ata
    };
    let ix = env.withdraw_winnings_ix(env.owner, theirs, AMOUNT);
    assert_error(env.send(vec![ix]), TidemarkError::TokenAccountInvalid);
    let ix = env.withdraw_winnings_ix(env.owner, to, u64::MAX);
    env.send(vec![ix]).expect("the winnings still go to the owner");
    assert_eq!(env.cash_of(&to), AMOUNT);
}

#[test]
fn leave_with_the_hedge_off_an_advance_out_and_new_stakes_paused() {
    let (mut env, advance_usd) = staked();
    // A week of the short paying funding turns the hedge off.
    env.observed_until_complete_days(7, 0.995);
    env.ctx.refresh_all_prices().unwrap();
    let ix = env.switch_ix();
    env.send(vec![ix]).expect("the hedge switches off");
    assert_eq!(env.phoenix_sol(), 0);
    pause(&mut env);

    let owner_quote = env.quote_token_account(env.owner);
    let ix = env.withdraw_ix(env.owner, owner_quote, u64::MAX, None);
    let owner_lamports = env.lamports_of(&env.owner);
    env.send(vec![ix]).expect("the owner can always leave");
    let out = token_amount(&env, &owner_quote) as f64 / 1e6;
    println!("LEAVE hedge off, advance of {advance_usd:.2} usd out: received {out:.2} usd of a {BASIS_USD} usd deposit");
    assert!(out > 0.0 && out <= BASIS_USD - advance_usd + 5.0 && out >= BASIS_USD - advance_usd - 40.0, "dollars came out: {out}");
    assert_eq!(env.lamports_of(&env.owner) / 1_000_000, owner_lamports / 1_000_000, "no SOL was due");
    assert_eq!(env.phoenix_sol(), 0);
}

#[test]
fn nobody_else_can_leave_for_the_owner() {
    let (mut env, _) = staked();
    pause(&mut env);
    let stranger = env.stranger;
    let stranger_quote = env.quote_token_account(stranger);
    let ix = env.withdraw_ix(stranger, stranger_quote, u64::MAX, None);
    assert_error(env.send_as("tidemark-stranger", vec![ix]), TidemarkError::VaultOwnerMismatch);
    // The pause key has no say over withdrawing: it is not even a signer there.
    let pause_key = env.pause_key;
    let ix = env.withdraw_ix(pause_key, stranger_quote, u64::MAX, None);
    assert!(env.send(vec![ix]).is_err());
    let out = leave(&mut env);
    assert!(out > 0.0);
}
