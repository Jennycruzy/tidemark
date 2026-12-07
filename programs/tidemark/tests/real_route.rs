//! A route as long as a real mainnet sale passes the program's route check
//! (LiteSVM, real Phoenix binaries, the program built from this repo).
//!
//! A mainnet sale calls the associated token account program, the system
//! program, the token program, a router, Phoenix's deposit helper and Ember.
//! Here the same number of distinct programs run, each one a no-op or a
//! zero-amount call, around the stand-in venue's sale.
mod common;

use common::real::{self, assert_error, real_programs, Real, SPL_TOKEN, SYSTEM};
use phoenix_rise_ix::types::{AccountMeta as PhxMeta, Instruction as PhxInstruction};
use solana_pubkey::Pubkey;
use tidemark::TidemarkError;
use tidemark::state::{Config, HEDGE_OFF};

fn long_route(env: &mut Real) -> real::Route {
    let sale = env.venue_route(150.0, common::venue_id());
    let sink = Pubkey::new_unique();
    let quote = env.vault_quote_account();
    let ata = Pubkey::find_program_address(&[env.vault.as_ref(), SPL_TOKEN.as_ref(), env.pins.quote_mint.as_ref()], &real_programs()[2]).0;
    let mut ixs = vec![
        // System: move nothing.
        PhxInstruction {
            program_id: SYSTEM,
            accounts: vec![PhxMeta::writable_signer(env.vault), PhxMeta::writable(sink)],
            data: [2u32.to_le_bytes().to_vec(), 0u64.to_le_bytes().to_vec()].concat(),
        },
        // Token: move zero tokens within the vault's own account.
        PhxInstruction {
            program_id: SPL_TOKEN,
            accounts: vec![PhxMeta::writable(quote), PhxMeta::writable(quote), PhxMeta::readonly_signer(env.vault)],
            data: [vec![3u8], 0u64.to_le_bytes().to_vec()].concat(),
        },
        // Compute budget: ask for the limit already in force.
        PhxInstruction {
            program_id: real_programs()[3],
            accounts: vec![],
            data: [vec![2u8], 400_000u32.to_le_bytes().to_vec()].concat(),
        },
        // Associated token account: create the vault's, paid by the vault.
        PhxInstruction {
            program_id: real_programs()[2],
            accounts: vec![
                PhxMeta::writable_signer(env.vault),
                PhxMeta::writable(ata),
                PhxMeta::readonly(env.vault),
                PhxMeta::readonly(env.pins.quote_mint),
                PhxMeta::readonly(SYSTEM),
                PhxMeta::readonly(SPL_TOKEN),
            ],
            data: vec![1],
        },
        // Memo: a note.
        PhxInstruction { program_id: real_programs()[4], accounts: vec![], data: b"route".to_vec() },
    ];
    // The venue's own instruction, rebuilt from the packed sale.
    let mut sale_ix = decode_single(&sale);
    sale_ix.program_id = common::venue_id();
    ixs.push(sale_ix);
    env.pack_routes(&ixs)
}

/// Read the one instruction back out of a packed single-instruction route.
fn decode_single(route: &real::Route) -> PhxInstruction {
    let b = &route.bytes;
    assert_eq!(u32::from_le_bytes(b[..4].try_into().unwrap()), 1);
    let len = u32::from_le_bytes(b[5..9].try_into().unwrap()) as usize;
    let data = b[9..9 + len].to_vec();
    let n = u32::from_le_bytes(b[9 + len..13 + len].try_into().unwrap()) as usize;
    let accounts = (0..n)
        .map(|i| {
            let m = b[13 + len + i];
            let key = route.accounts[(m >> 2) as usize].pubkey;
            match (m & 2 != 0, m & 1 != 0) {
                (true, w) => PhxMeta { pubkey: key, is_signer: true, is_writable: w },
                (false, true) => PhxMeta::writable(key),
                (false, false) => PhxMeta::readonly(key),
            }
        })
        .collect();
    PhxInstruction { program_id: common::venue_id(), accounts, data }
}

fn setup_pinned() -> Real {
    let mut env = real::setup();
    env.settings.pin_real_programs = true;
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(10 * common::LAMPORTS_PER_SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env.observed_until_complete_days(7, 0.98);
    env
}

#[test]
fn the_config_holds_seven_pinned_programs() {
    let env = setup_pinned();
    let data = env.ctx.svm.get_account(&env.config).unwrap().data;
    let cfg = Config::load(&data).unwrap();
    assert_eq!(cfg.n_venues(), 7);
    for program in real_programs() {
        assert!(cfg.allows_venue(&program.to_bytes()));
    }
    assert!(!cfg.allows_venue(&Pubkey::new_unique().to_bytes()));
}

#[test]
fn a_route_through_six_distinct_programs_switches() {
    let mut env = setup_pinned();
    let route = long_route(&mut env);
    let programs: std::collections::HashSet<_> = [SYSTEM, SPL_TOKEN, real_programs()[2], real_programs()[3], real_programs()[4], common::venue_id()].into();
    assert_eq!(programs.len(), 6);
    let ix = env.switch_ix_with(Some(&route));
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.ctx.refresh_all_prices().unwrap();
    env.send(vec![ix]).expect("a long route passes the check and sells");
    assert_eq!(env.vault_data()[tidemark::state::vault::HEDGE_ON], HEDGE_OFF);
}

#[test]
fn a_program_that_is_not_pinned_is_refused_even_in_a_long_route() {
    let mut env = setup_pinned();
    let mut route = long_route(&mut env);
    // Swap the memo program for one the config does not pin.
    let stranger = Pubkey::new_unique();
    let memo = real_programs()[4];
    let at = route.accounts.iter().position(|a| a.pubkey == memo).unwrap();
    route.accounts[at].pubkey = stranger;
    let ix = env.switch_ix_with(Some(&route));
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.ctx.refresh_all_prices().unwrap();
    assert_error(env.send(vec![ix]), TidemarkError::VenueNotAllowed);
}
