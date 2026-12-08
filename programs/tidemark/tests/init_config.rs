//! Setting up the config (LiteSVM, real Phoenix binaries, the program built
//! from this repo).
mod common;

use common::real::{self, Settings, assert_error};
use tidemark::TidemarkError;
use tidemark::state::{Config, config};

#[test]
fn init_config_pins_the_exchange_accounts_and_settings() {
    let mut env = real::setup();
    env.init_config().expect("init_config succeeds");

    let account = env.ctx.svm.get_account(&env.config).expect("config exists");
    assert_eq!(account.owner, env.program);
    assert_eq!(account.data.len(), config::SIZE);
    let cfg = Config::load(&account.data).unwrap();
    assert_eq!(cfg.min_deposit(), real::MIN_DEPOSIT);
    assert_eq!(cfg.tolerance_bps(), real::TOLERANCE_BPS as u64);
    assert_eq!(cfg.band_bps(), real::BAND_BPS as u64);
    assert_eq!(cfg.lots_lamports(), real::LOT_LAMPORTS);
    assert_eq!(cfg.tick_size(), env.pins.tick_size);
    assert_eq!(cfg.key(config::PERP_ASSET_MAP), env.pins.perp_asset_map.to_bytes());
    assert_eq!(cfg.key(config::ORDERBOOK), env.pins.orderbook.to_bytes());
    assert_eq!(cfg.key(config::WITHDRAW_QUEUE), env.pins.withdraw_queue.to_bytes());
    assert_eq!(cfg.n_venues(), 1);
    assert!(cfg.allows_venue(&common::venue_id().to_bytes()));
    assert!(!cfg.allows_venue(&real::SPL_TOKEN.to_bytes()));
    assert_eq!(cfg.index(0), env.pins.index[0].to_bytes());
    assert_eq!(cfg.buffer(0), env.pins.buffer[0].to_bytes());
}

#[test]
fn init_config_cannot_run_twice() {
    let mut env = real::setup();
    env.init_config().expect("first init_config succeeds");
    // Even the upgrade authority cannot change it by running it again.
    let owner = env.owner;
    let ix = env.init_config_ix(owner, Settings { min_deposit: 99_000_000, ..Settings::default() });
    assert_error(env.send(vec![ix]), TidemarkError::ConfigAlreadyInitialized);
    let account = env.ctx.svm.get_account(&env.config).unwrap();
    assert_eq!(Config::load(&account.data).unwrap().min_deposit(), real::MIN_DEPOSIT);
}

#[test]
fn only_the_upgrade_authority_can_set_the_config_up() {
    let mut env = real::setup();
    let stranger = env.stranger;
    let ix = env.init_config_ix(stranger, Settings::default());
    assert_error(env.send_as("tidemark-stranger", vec![ix]), TidemarkError::NotUpgradeAuthority);
    assert!(env.ctx.svm.get_account(&env.config).map_or(true, |a| a.data.is_empty()), "nothing was created");
    env.init_config().expect("the upgrade authority can");
}

#[test]
fn init_config_rejects_settings_outside_their_range() {
    let mut env = real::setup();
    let owner = env.owner;
    for settings in [
        Settings { min_deposit: real::MIN_DEPOSIT - 1, ..Settings::default() },
        Settings { tolerance_bps: 0, ..Settings::default() },
        Settings { tolerance_bps: 5_000, ..Settings::default() },
        Settings { band_bps: 0, ..Settings::default() },
        Settings { lot_lamports: 0, ..Settings::default() },
        Settings { stop_bps: 0, ..Settings::default() },
        Settings { stop_bps: 9_500, ..Settings::default() },
        Settings { min_health_bps: 10_000, ..Settings::default() },
        Settings { funding_age_minutes: 0, ..Settings::default() },
        Settings { reserve_bps: 201, ..Settings::default() },
    ] {
        let ix = env.init_config_ix(owner, settings);
        assert_error(env.send(vec![ix]), TidemarkError::ConfigInvalid);
    }
    assert!(env.ctx.svm.get_account(&env.config).map_or(true, |a| a.data.is_empty()));
}

#[test]
fn the_cost_reserve_is_set_once_within_its_bound() {
    for bps in [0u16, 200] {
        let mut env = real::setup();
        let owner = env.owner;
        let ix = env.init_config_ix(owner, Settings { reserve_bps: bps, ..Settings::default() });
        env.send(vec![ix]).expect("a reserve inside the bound is accepted");
        let data = env.ctx.account_data(&env.config);
        assert_eq!(u16::from_le_bytes(data[tidemark::state::config::RESERVE_BPS..][..2].try_into().unwrap()), bps);
        // And it cannot be set again.
        let ix = env.init_config_ix(owner, Settings { reserve_bps: 10, ..Settings::default() });
        assert_error(env.send(vec![ix]), TidemarkError::ConfigAlreadyInitialized);
    }
}

#[test]
fn programs_that_hold_the_deposit_or_the_winnings_cannot_be_route_programs() {
    // A route runs with the vault's signature, so the exchange, its views,
    // this program and Token-2022 (World positions and CASH) are never pinned.
    let token_2022: solana_pubkey::Pubkey = tidemark::world::TOKEN_2022.into();
    let phoenix: solana_pubkey::Pubkey = tidemark::PHOENIX_PROGRAM.into();
    let hawkeye: solana_pubkey::Pubkey = tidemark::HAWKEYE_PROGRAM.into();
    let own: solana_pubkey::Pubkey = tidemark::ID.into();
    for program in [token_2022, phoenix, hawkeye, own] {
        let mut env = real::setup();
        let owner = env.owner;
        let ix = env.init_config_ix(owner, Settings { also_pin: Some(program), ..Settings::default() });
        assert_error(env.send(vec![ix]), TidemarkError::ConfigInvalid);
    }
}
