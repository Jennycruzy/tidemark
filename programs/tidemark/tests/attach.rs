//! Linking World outcome positions to stakes (LiteSVM, real Phoenix binaries,
//! the program built from this repo, mainnet snapshots of World accounts).
mod common;

use common::real::{self, Real, assert_error};
use common::world::{self, CASH, Set};
use solana_pubkey::Pubkey;
use tidemark::TidemarkError;

const AMOUNT: u64 = 27_435_178;

/// A vault, an injected stake, an open market and outcome tokens in the vault.
fn linked_ready() -> (Real, Pubkey, Set) {
    let mut env = real::setup();
    env.init_config().expect("config");
    let open = env.open_vault_ix(env.owner);
    env.send(vec![open]).expect("open vault");
    let stake = env.inject_stake(0);
    let set = env.install_market(world::OPEN, true);
    env.fund_outcome(&set.yes_mint.clone(), AMOUNT);
    (env, stake, set)
}

fn field(data: &[u8], at: usize, len: usize) -> &[u8] {
    &data[at..at + len]
}

#[test]
fn attach_records_the_position_on_the_stake_and_makes_the_cash_account() {
    let (mut env, stake, set) = linked_ready();
    let cash = env.ata(&env.vault, &CASH);
    assert!(env.ctx.svm.get_account(&cash).is_none());
    let ix = env.attach_ix(env.owner, stake, &set, set.yes_mint);
    env.send(vec![ix]).expect("attach");
    let d = env.stake_bytes(&stake);
    assert_eq!(d[2], 1, "status linked");
    assert_eq!(field(&d, 88, 32), set.yes_mint.as_ref());
    assert_eq!(field(&d, 120, 32), set.market.as_ref());
    assert_eq!(u64::from_le_bytes(d[160..168].try_into().unwrap()), AMOUNT);
    let account = env.ctx.svm.get_account(&cash).expect("the vault's CASH account exists");
    assert_eq!(account.owner, world::TOKEN_2022);
    assert_eq!(field(&account.data, 0, 32), CASH.as_ref());
    assert_eq!(field(&account.data, 32, 32), env.vault.as_ref());
}

#[test]
fn a_no_position_attaches_too_and_an_existing_cash_account_is_reused() {
    let (mut env, stake, set) = linked_ready();
    env.fund_outcome(&set.no_mint.clone(), 5_000_000);
    let cash = env.ata(&env.vault, &CASH);
    env.put_token_2022(cash, CASH, env.vault, 7);
    let ix = env.attach_ix(env.owner, stake, &set, set.no_mint);
    env.send(vec![ix]).expect("attach a NO position");
    let d = env.stake_bytes(&stake);
    assert_eq!(field(&d, 88, 32), set.no_mint.as_ref());
    assert_eq!(u64::from_le_bytes(d[160..168].try_into().unwrap()), 5_000_000);
    let account = env.ctx.svm.get_account(&cash).unwrap();
    assert_eq!(u64::from_le_bytes(account.data[64..72].try_into().unwrap()), 7, "left untouched");
}

#[test]
fn attaching_twice_is_refused() {
    let (mut env, stake, set) = linked_ready();
    let ix = env.attach_ix(env.owner, stake, &set, set.yes_mint);
    env.send(vec![ix.clone()]).unwrap();
    env.ctx.svm.expire_blockhash();
    assert_error(env.send(vec![ix]), TidemarkError::StakeAlreadyLinked);
}

#[test]
fn only_the_owner_can_attach() {
    let (mut env, stake, set) = linked_ready();
    let stranger = env.stranger;
    let ix = env.attach_ix(stranger, stake, &set, set.yes_mint);
    assert_error(env.send_as("tidemark-stranger", vec![ix]), TidemarkError::VaultOwnerMismatch);
    // The owner's key in the account list without its signature.
    let mut unsigned = env.attach_ix(env.owner, stake, &set, set.yes_mint);
    unsigned.accounts[0].is_signer = false;
    assert!(env.send_as("tidemark-stranger", vec![unsigned]).is_err());
    assert_eq!(env.stake_bytes(&stake)[2], 0, "nothing was linked");
}

#[test]
fn a_market_that_world_does_not_own_is_refused() {
    let (mut env, stake, set) = linked_ready();
    let mut account = env.ctx.svm.get_account(&set.market).unwrap();
    account.owner = Pubkey::new_unique();
    env.ctx.svm.set_account(set.market, account).unwrap();
    let ix = env.attach_ix(env.owner, stake, &set, set.yes_mint);
    assert_error(env.send(vec![ix]), TidemarkError::MarketNotWorld);
}

#[test]
fn a_look_alike_market_from_another_authority_is_refused() {
    let (mut env, stake, set) = linked_ready();
    let mut account = env.ctx.svm.get_account(&set.market).unwrap();
    account.data[8] ^= 1;
    env.ctx.svm.set_account(set.market, account).unwrap();
    let ix = env.attach_ix(env.owner, stake, &set, set.yes_mint);
    assert_error(env.send(vec![ix]), TidemarkError::MarketNotWorld);
}

#[test]
fn a_mint_that_is_not_one_of_the_markets_is_refused() {
    let (mut env, stake, set) = linked_ready();
    // The CASH mint, a real Token-2022 mint, but not an outcome of this market.
    let ix = env.attach_ix(env.owner, stake, &set, CASH);
    assert_error(env.send(vec![ix]), TidemarkError::MintNotInMarket);
    // A made-up mint with tokens sitting in the vault.
    let fake = Pubkey::new_unique();
    env.ctx.svm.set_account(fake, solana_account::Account { lamports: 1_000_000, data: vec![0; 82], owner: world::TOKEN_2022, executable: false, rent_epoch: 0 }).unwrap();
    env.fund_outcome(&fake, 10);
    let ix = env.attach_ix(env.owner, stake, &set, fake);
    assert_error(env.send(vec![ix]), TidemarkError::MintNotInMarket);
}

#[test]
fn a_determined_market_is_refused() {
    // A market that really was determined on mainnet.
    let (mut env, stake, _) = linked_ready();
    let done = env.install_market(world::YES_WINS, false);
    env.ctx.svm.warp_to_slot(500_000_000);
    env.fund_outcome(&done.yes_mint.clone(), 100);
    let ix = env.attach_ix(env.owner, stake, &done, done.yes_mint);
    assert_error(env.send(vec![ix]), TidemarkError::MarketAlreadyDetermined);
}

#[test]
fn a_market_whose_determination_slot_is_still_ahead_counts_as_open() {
    let (mut env, stake, _) = linked_ready();
    let done = env.install_market(world::YES_WINS, false);
    // The fixture's slot is far past this chain's slot of 200.
    env.fund_outcome(&done.yes_mint.clone(), 100);
    let ix = env.attach_ix(env.owner, stake, &done, done.yes_mint);
    env.send(vec![ix]).expect("a determination in the future is not one yet");
}

#[test]
fn a_market_that_does_not_settle_in_cash_is_refused() {
    let (mut env, stake, set) = linked_ready();
    let mut account = env.ctx.svm.get_account(&set.market).unwrap();
    account.data[40] ^= 1;
    env.ctx.svm.set_account(set.market, account).unwrap();
    let ix = env.attach_ix(env.owner, stake, &set, set.yes_mint);
    assert_error(env.send(vec![ix]), TidemarkError::WrongSettlementMint);
}

#[test]
fn the_tokens_must_be_in_the_vaults_own_account() {
    let (mut env, stake, set) = linked_ready();
    // Tokens in a stranger's account are no position of the vault's.
    let elsewhere = env.ata(&env.stranger, &set.yes_mint);
    env.put_token_2022(elsewhere, set.yes_mint, env.stranger, AMOUNT);
    let ix = env.attach_ix_with(env.owner, stake, set.market, set.yes_mint, elsewhere);
    assert_error(env.send(vec![ix]), TidemarkError::TokenAccountInvalid);
    // An empty vault account has nothing to link.
    env.fund_outcome(&set.no_mint.clone(), 0);
    let ix = env.attach_ix(env.owner, stake, &set, set.no_mint);
    assert_error(env.send(vec![ix]), TidemarkError::TokenAccountInvalid);
}

#[test]
fn another_vaults_stake_cannot_be_used() {
    let (mut env, _stake, set) = linked_ready();
    let foreign = env.stake_address(7);
    let mut data = vec![0u8; tidemark::state::stake::SIZE];
    data[0] = 3;
    data[16..48].copy_from_slice(Pubkey::new_unique().as_ref());
    env.ctx.svm.set_account(foreign, solana_account::Account { lamports: 3_000_000, data, owner: env.program, executable: false, rent_epoch: 0 }).unwrap();
    let ix = env.attach_ix(env.owner, foreign, &set, set.yes_mint);
    assert_error(env.send(vec![ix]), TidemarkError::StakeNotLinked);
}

#[test]
fn one_outcome_balance_backs_one_stake_only() {
    let (mut env, first, set) = linked_ready();
    let second = env.inject_stake(1);
    let ix = env.attach_ix(env.owner, first, &set, set.yes_mint);
    env.send(vec![ix]).unwrap();
    let ix = env.attach_ix(env.owner, second, &set, set.yes_mint);
    assert_error(env.send(vec![ix]), TidemarkError::MintAlreadyLinked);
    assert_eq!(env.stake_bytes(&second)[2], 0, "the second stake stayed open");
    // The other side of the same market is a different mint and can back it.
    env.fund_outcome(&set.no_mint.clone(), 3);
    let ix = env.attach_ix(env.owner, second, &set, set.no_mint);
    env.send(vec![ix]).expect("a different mint links fine");
}

#[test]
fn someone_pre_funding_the_marker_address_cannot_block_attach() {
    let (mut env, stake, set) = linked_ready();
    let marker = Pubkey::find_program_address(&[b"link", env.state.as_ref(), set.yes_mint.as_ref()], &env.program).0;
    env.ctx.svm.airdrop(&marker, 1_000_000).unwrap();
    let ix = env.attach_ix(env.owner, stake, &set, set.yes_mint);
    env.send(vec![ix]).expect("attach works over a pre-funded address");
}
