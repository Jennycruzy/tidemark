//! Local setup for the real program: LiteSVM with the program built from this
//! repo, the real mainnet Phoenix, Ember and Hawkeye binaries, and the
//! stand-in swap venue.
#![allow(dead_code)]

use std::path::PathBuf;

use phoenix_rise_ix::constants::{
    PHOENIX_GLOBAL_CONFIGURATION, PHOENIX_LOG_AUTHORITY, PHOENIX_PROGRAM_ID, get_global_vault_address,
    get_native_sol_authority_address,
};
use phoenix_rise_litesvm_test::{
    FixtureActor, LocalnetTransactionError, SdkLocalnetContext, SdkLocalnetProgram, SentTransaction,
    find_sdk_localnet_program_paths,
};
use solana_account::Account;
use solana_instruction::{AccountMeta, Instruction};
use solana_pubkey::Pubkey;
use tidemark::TidemarkError;

use super::{LAMPORTS_PER_SOL, venue_id, with_compute_budget};

pub const SYSTEM: Pubkey = solana_pubkey::pubkey!("11111111111111111111111111111111");
pub const SPL_TOKEN: Pubkey = solana_pubkey::pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const HAWKEYE: Pubkey = solana_pubkey::pubkey!("RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj");

pub const TOLERANCE_BPS: u16 = 100;
pub const BAND_BPS: u16 = 200;
pub const MIN_DEPOSIT: u64 = 50_000_000;
pub const LOT_LAMPORTS: u64 = 10_000_000;

/// Everything the config pins.
#[derive(Clone)]
pub struct Pins {
    pub quote_mint: Pubkey,
    pub perp_asset_map: Pubkey,
    pub orderbook: Pubkey,
    pub spline: Pubkey,
    pub withdraw_queue: Pubkey,
    pub global_config: Pubkey,
    pub log_authority: Pubkey,
    pub global_vault: Pubkey,
    pub native_sol_authority: Pubkey,
    pub index: Vec<Pubkey>,
    pub buffer: Vec<Pubkey>,
    pub tick_size: u64,
    pub asset_id: u32,
}

pub struct Real {
    pub ctx: SdkLocalnetContext,
    pub program: Pubkey,
    pub program_data: Pubkey,
    pub owner: Pubkey,
    pub stranger: Pubkey,
    /// Settings `init_config` is called with; tests may change them before the config exists.
    pub settings: Settings,
    /// The key allowed to pause new stakes.
    pub pause_key: Pubkey,
    /// The vault authority PDA (system account, signs for Phoenix).
    pub vault: Pubkey,
    /// The PDA holding the vault's recorded state.
    pub state: Pubkey,
    pub trader: Pubkey,
    pub config: Pubkey,
    pub vault_actor: FixtureActor,
    pub pins: Pins,
}

fn deploy_path(file: &str, var: &str) -> PathBuf {
    if let Ok(path) = std::env::var(var) {
        return PathBuf::from(path);
    }
    let target = std::env::var("CARGO_TARGET_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target"));
    target.join("deploy").join(file)
}

pub fn program_id() -> Pubkey {
    Pubkey::new_from_array(tidemark::ID)
}

/// The failing transaction's error contains the program's custom code.
pub fn assert_error<T: std::fmt::Debug>(result: Result<T, LocalnetTransactionError>, expected: TidemarkError) {
    match result {
        Ok(_) => panic!("expected {expected:?}, but the transaction succeeded"),
        Err(error) => {
            let text = format!("{error:?}");
            let code = format!("Custom({})", expected as u32);
            assert!(text.contains(&code), "expected {expected:?} ({code}), got: {}", &text[..text.len().min(600)]);
        }
    }
}

pub fn setup() -> Real {
    setup_with_prefund(1_000_000)
}

/// `prefund` lamports are sent to the vault authority address before the
/// vault exists (zero sends nothing).
pub fn setup_with_prefund(prefund: u64) -> Real {
    let paths = find_sdk_localnet_program_paths()
        .expect("set PHOENIX_MAINNET_BPF_PROGRAMS=1 or point RISE_SDK_LOCALNET_*_SO at binaries");
    let program = program_id();
    let mut ctx = SdkLocalnetContext::builder(paths)
        .extra_program(SdkLocalnetProgram::new(program, deploy_path("tidemark.so", "TIDEMARK_PROGRAM_SO")))
        .extra_program(SdkLocalnetProgram::new(venue_id(), deploy_path("test_venue.so", "TEST_VENUE_SO")))
        .build()
        .expect("localnet builds");
    ctx.svm.warp_to_slot(200);
    let owner = ctx.add_signer("tidemark-owner", 100 * LAMPORTS_PER_SOL);
    let stranger = ctx.add_signer("tidemark-stranger", 100 * LAMPORTS_PER_SOL);
    let pause_key = ctx.add_signer("tidemark-pauser", 10 * LAMPORTS_PER_SOL);
    let (vault, _) = Pubkey::find_program_address(&[b"vault", owner.as_ref()], &program);
    let (state, _) = Pubkey::find_program_address(&[b"state", owner.as_ref()], &program);
    let (config, _) = Pubkey::find_program_address(&[b"config"], &program);
    // Lamports at the vault address before the vault exists: opening the
    // vault must work whether or not someone sent some.
    if prefund > 0 {
        ctx.svm.airdrop(&vault, prefund).expect("pre-fund vault address");
    }
    // The program's program-data account, with the owner as upgrade authority.
    let loader: Pubkey = "BPFLoaderUpgradeab1e11111111111111111111111".parse().unwrap();
    let (program_data, _) = Pubkey::find_program_address(&[program.as_ref()], &loader);
    let mut pd = vec![3u8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
    pd.extend_from_slice(owner.as_ref());
    ctx.svm
        .set_account(program_data, Account { lamports: 1_000_000_000, data: pd, owner: loader, executable: false, rent_epoch: 0 })
        .unwrap();
    let vault_actor = ctx.add_pda_trader(vault, 0).expect("register vault trader");
    let trader: Pubkey = vault_actor.trader_account.parse().unwrap();

    let metadata = ctx.metadata_unchecked().expect("metadata");
    let market = metadata.get_market("SOL").expect("SOL market");
    let keys = metadata.keys();
    let parse = |list: &[String]| -> Vec<Pubkey> { list.iter().map(|k| k.parse().unwrap()).collect() };
    let quote_mint = ctx.phoenix_collateral_mint();
    let pins = Pins {
        quote_mint,
        perp_asset_map: keys.perp_asset_map.parse().unwrap(),
        orderbook: market.market_pubkey.parse().unwrap(),
        spline: market.spline_pubkey.parse().unwrap(),
        withdraw_queue: ctx.fixture.addresses.withdraw_queue.parse().unwrap(),
        global_config: *PHOENIX_GLOBAL_CONFIGURATION,
        log_authority: *PHOENIX_LOG_AUTHORITY,
        global_vault: get_global_vault_address(&quote_mint).unwrap(),
        native_sol_authority: get_native_sol_authority_address().unwrap(),
        index: parse(&keys.global_trader_index),
        buffer: parse(&keys.active_trader_buffer),
        tick_size: market.tick_size,
        asset_id: market.asset_id,
    };
    Real { ctx, program, program_data, owner, stranger, pause_key, vault, state, trader, config, vault_actor, pins, settings: Settings::default() }
}

/// Settings `init_config` takes, other than the pinned accounts.
#[derive(Clone, Copy)]
pub struct Settings {
    pub tolerance_bps: u16,
    pub band_bps: u16,
    pub min_deposit: u64,
    pub lot_lamports: u64,
    pub haircut_bps: u16,
    pub max_stake_bps: u16,
    pub min_days: u16,
    pub max_days: u16,
    pub min_readings: u16,
    pub funding_age_minutes: u16,
    pub stop_bps: u16,
    pub min_health_bps: u16,
    pub reserve_bps: u16,
    /// Also pin the programs a real route calls besides the stand-in venue.
    pub pin_real_programs: bool,
    /// One more program to pin as a route program.
    pub also_pin: Option<Pubkey>,
}

impl Default for Settings {
    fn default() -> Self {
        Self { tolerance_bps: TOLERANCE_BPS, band_bps: BAND_BPS, min_deposit: MIN_DEPOSIT, lot_lamports: LOT_LAMPORTS,
            haircut_bps: 5_000,
            max_stake_bps: 500,
            min_days: 1,
            max_days: 30,
            min_readings: 6,
            funding_age_minutes: 120,
            stop_bps: 2_500,
            min_health_bps: 15_000,
            reserve_bps: 0,
            pin_real_programs: false,
            also_pin: None,
        }
    }
}

/// The programs besides the stand-in venue that a mainnet route calls.
pub fn real_programs() -> Vec<Pubkey> {
    [
        "11111111111111111111111111111111",
        "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
        "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
        "ComputeBudget111111111111111111111111111111",
        "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
        "AddressLookupTab1e1111111111111111111111111",
    ]
    .iter()
    .map(|s| s.parse().unwrap())
    .collect()
}

impl Real {
    pub fn send_as(&mut self, seed: &str, ixs: Vec<Instruction>) -> Result<SentTransaction, LocalnetTransactionError> {
        self.ctx.try_send_as(with_compute_budget(ixs), seed)
    }

    pub fn send(&mut self, ixs: Vec<Instruction>) -> Result<SentTransaction, LocalnetTransactionError> {
        self.send_as("tidemark-owner", ixs)
    }

    pub fn init_config_ix(&self, deployer: Pubkey, settings: Settings) -> Instruction {
        let p = &self.pins;
        let mut extra = if settings.pin_real_programs { real_programs() } else { vec![] };
        extra.extend(settings.also_pin);
        let mut data = vec![0u8, p.index.len() as u8, p.buffer.len() as u8, 1 + extra.len() as u8, 0];
        data.extend_from_slice(&settings.tolerance_bps.to_le_bytes());
        data.extend_from_slice(&settings.band_bps.to_le_bytes());
        data.extend_from_slice(&settings.min_deposit.to_le_bytes());
        data.extend_from_slice(&p.tick_size.to_le_bytes());
        data.extend_from_slice(&settings.lot_lamports.to_le_bytes());
        data.extend_from_slice(&p.asset_id.to_le_bytes());
        for value in [settings.haircut_bps, settings.max_stake_bps, settings.min_days, settings.max_days, settings.min_readings, settings.funding_age_minutes, settings.stop_bps, settings.min_health_bps, settings.reserve_bps] {
            data.extend_from_slice(&value.to_le_bytes());
        }
        for key in [
            &self.pause_key,
            &p.quote_mint,
            &p.perp_asset_map,
            &p.orderbook,
            &p.spline,
            &p.withdraw_queue,
            &p.global_config,
            &p.log_authority,
            &p.global_vault,
            &p.native_sol_authority,
        ] {
            data.extend_from_slice(key.as_ref());
        }
        data.extend_from_slice(venue_id().as_ref());
        for key in &extra {
            data.extend_from_slice(key.as_ref());
        }
        for key in p.index.iter().chain(p.buffer.iter()) {
            data.extend_from_slice(key.as_ref());
        }
        Instruction {
            program_id: self.program,
            accounts: vec![
                AccountMeta::new(deployer, true),
                AccountMeta::new(self.config, false),
                AccountMeta::new_readonly(SYSTEM, false),
                AccountMeta::new_readonly(self.program_data, false),
            ],
            data,
        }
    }

    pub fn init_config(&mut self) -> Result<SentTransaction, LocalnetTransactionError> {
        let ix = self.init_config_ix(self.owner, self.settings);
        self.send(vec![ix])
    }
}

impl Real {
    /// The accounts every Phoenix-facing instruction takes after its own,
    /// in the order the program expects. Writable wherever any Phoenix call
    /// the program makes needs it.
    pub fn phoenix_block(&self) -> Vec<AccountMeta> {
        let p = &self.pins;
        let phoenix: Pubkey = *phoenix_rise_ix::constants::PHOENIX_PROGRAM_ID;
        let mut metas = vec![
            AccountMeta::new_readonly(phoenix, false),
            AccountMeta::new_readonly(p.log_authority, false),
            AccountMeta::new(p.global_config, false),
            AccountMeta::new(p.perp_asset_map, false),
            AccountMeta::new(self.trader, false),
            AccountMeta::new(p.orderbook, false),
            AccountMeta::new(p.spline, false),
            AccountMeta::new(p.withdraw_queue, false),
            AccountMeta::new(p.global_vault, false),
            AccountMeta::new_readonly(p.native_sol_authority, false),
            AccountMeta::new_readonly(SPL_TOKEN, false),
            AccountMeta::new_readonly(SYSTEM, false),
            AccountMeta::new_readonly(HAWKEYE, false),
        ];
        metas.extend(p.index.iter().chain(p.buffer.iter()).map(|k| AccountMeta::new(*k, false)));
        metas
    }

    /// Phoenix's conditional-orders account for the vault's trader.
    pub fn conditional_orders(&self) -> Pubkey {
        Pubkey::find_program_address(&[b"conditional_orders", self.trader.as_ref()], &*PHOENIX_PROGRAM_ID).0
    }

    pub fn open_vault_ix(&self, owner: Pubkey) -> Instruction {
        let (vault, _) = Pubkey::find_program_address(&[b"vault", owner.as_ref()], &self.program);
        let (state, _) = Pubkey::find_program_address(&[b"state", owner.as_ref()], &self.program);
        Instruction {
            program_id: self.program,
            accounts: vec![
                AccountMeta::new(owner, true),
                AccountMeta::new(state, false),
                AccountMeta::new(vault, false),
                AccountMeta::new_readonly(self.config, false),
                AccountMeta::new_readonly(self.trader, false),
                AccountMeta::new_readonly(SYSTEM, false),
                AccountMeta::new_readonly(*PHOENIX_PROGRAM_ID, false),
                AccountMeta::new_readonly(self.pins.log_authority, false),
                AccountMeta::new_readonly(self.pins.global_config, false),
                AccountMeta::new(self.conditional_orders(), false),
            ],
            data: vec![1],
        }
    }

    fn with_phoenix(&self, tag: u8, signer: Option<Pubkey>, state: Pubkey, tail: &[u8]) -> Instruction {
        let mut accounts = Vec::new();
        if let Some(signer) = signer {
            accounts.push(AccountMeta::new(signer, true));
        }
        accounts.push(AccountMeta::new(state, false));
        accounts.push(AccountMeta::new(self.vault, false));
        accounts.push(AccountMeta::new_readonly(self.config, false));
        accounts.extend(self.phoenix_block());
        let mut data = vec![tag];
        data.extend_from_slice(tail);
        Instruction { program_id: self.program, accounts, data }
    }

    pub fn deposit_ix(&self, owner: Pubkey, lamports: u64) -> Instruction {
        self.with_phoenix(2, Some(owner), self.state, &lamports.to_le_bytes())
    }

    /// Open the vault and deposit, as the owner.
    pub fn open_and_deposit(&mut self, lamports: u64) {
        self.init_config().expect("config");
        let open = self.open_vault_ix(self.owner);
        self.send(vec![open]).expect("open vault");
        let deposit = self.deposit_ix(self.owner, lamports);
        self.send(vec![deposit]).expect("deposit");
    }

    /// Lamports of native SOL collateral Phoenix has accounted for the vault.
    #[allow(deprecated)]
    pub fn phoenix_sol(&self) -> u64 {
        let data = self.ctx.account_data(&self.trader);
        phoenix_rise_accounts::trader::Trader::try_from_account_bytes(&data)
            .expect("trader decodes")
            .native_sol_collateral()
    }

    pub fn vault_data(&self) -> Vec<u8> {
        self.ctx.svm.get_account(&self.state).expect("vault state exists").data
    }
}

impl Real {
    pub fn hedge_ix(&self) -> Instruction {
        let mut ix = self.with_phoenix(3, None, self.state, &[]);
        ix.accounts.push(AccountMeta::new(self.conditional_orders(), false));
        ix
    }

    /// The vault's SOL-PERP position in base lots (negative is short).
    pub fn position_lots(&mut self) -> i64 {
        let actor = self.vault_actor.clone();
        self.ctx.position(&actor, "SOL").expect("position").base_lots
    }

    /// Overwrite the SOL the vault records as collateral, as a drift test.
    pub fn set_recorded_sol(&mut self, lamports: u64) {
        let mut account = self.ctx.svm.get_account(&self.state).expect("vault state");
        account.data[tidemark::state::vault::SOL_LAMPORTS..tidemark::state::vault::SOL_LAMPORTS + 8]
            .copy_from_slice(&lamports.to_le_bytes());
        self.ctx.svm.set_account(self.state, account).unwrap();
    }
}

impl Real {
    pub fn observe_ix(&self) -> Instruction {
        self.with_phoenix(4, None, self.state, &[])
    }

    /// Advance an hour and let the perp trade 2% over spot, so a short is paid.
    pub fn accrue_funding_hour(&mut self) {
        use phoenix_rise_litesvm_test::{FixtureOraclePriceUpdate, FixturePrice};
        let _ = self.ctx.advance_time(3600);
        self.ctx.update_oracle_prices(&[FixtureOraclePriceUpdate::new(
            "SOL",
            Some(FixturePrice::from_usd(150.0 * 1.02)),
            FixturePrice::from_usd(150.0),
        )]);
    }
}

use phoenix_rise_ix::native_sol::pack_venue_instructions;
use phoenix_rise_ix::types::{AccountMeta as PhxMeta, Instruction as PhxInstruction};

/// Quote token account balance (bytes 64..72 of an SPL token account).
pub fn token_amount(env: &Real, account: &Pubkey) -> u64 {
    let data = env.ctx.account_data(account);
    u64::from_le_bytes(data[64..72].try_into().unwrap())
}

fn install_token_account(env: &mut Real, mint: Pubkey, holder: Pubkey, amount: u64) -> Pubkey {
    let key = Pubkey::new_unique();
    let mut data = vec![0u8; 165];
    data[0..32].copy_from_slice(mint.as_ref());
    data[32..64].copy_from_slice(holder.as_ref());
    data[64..72].copy_from_slice(&amount.to_le_bytes());
    data[108] = 1; // initialized
    env.ctx
        .svm
        .set_account(key, Account { lamports: 2_039_280, data, owner: SPL_TOKEN, executable: false, rent_epoch: 0 })
        .unwrap();
    key
}

/// A swap route through the stand-in venue plus the accounts it needs.
pub struct Route {
    pub bytes: Vec<u8>,
    pub accounts: Vec<AccountMeta>,
}

impl Real {
    /// A quote token account (for the canonical quote mint) owned by `holder`.
    pub fn quote_token_account(&mut self, holder: Pubkey) -> Pubkey {
        let mint = self.pins.quote_mint;
        install_token_account(self, mint, holder, 0)
    }

    /// The vault authority's own quote token account made by the fixture.
    pub fn vault_quote_account(&self) -> Pubkey {
        self.vault_actor.phoenix_token_account.parse().unwrap()
    }

    /// A route that sells every lamport Phoenix hands the vault above the
    /// rent minimum at `usd_per_sol`, paying out of a funded pool.
    pub fn venue_route(&mut self, usd_per_sol: f64, program: Pubkey) -> Route {
        let (pool_authority, _) = Pubkey::find_program_address(&[b"pool"], &venue_id());
        let mint = self.pins.quote_mint;
        let pool_token = install_token_account(self, mint, pool_authority, 1_000_000_000_000);
        let sink = Pubkey::new_unique();
        let quote_account = self.vault_quote_account();
        let mut data = vec![0u8];
        data.extend_from_slice(&u64::MAX.to_le_bytes());
        data.extend_from_slice(&((usd_per_sol * 1_000_000.0) as u64).to_le_bytes());
        let venue_ix = PhxInstruction {
            program_id: program,
            accounts: vec![
                PhxMeta::writable_signer(self.vault),
                PhxMeta::writable(sink),
                PhxMeta::writable(pool_token),
                PhxMeta::writable(quote_account),
                PhxMeta::readonly(pool_authority),
                PhxMeta::readonly(SPL_TOKEN),
                PhxMeta::readonly(SYSTEM),
                PhxMeta::readonly(venue_id()),
            ],
            data,
        };
        self.pack_route(venue_ix)
    }

    fn pack_route(&self, venue_ix: PhxInstruction) -> Route {
        self.pack_routes(&[venue_ix])
    }

    pub fn pack_routes(&self, ixs: &[PhxInstruction]) -> Route {
        let packed = pack_venue_instructions(&self.vault, ixs).unwrap();
        let mut bytes = (packed.instructions().len() as u32).to_le_bytes().to_vec();
        for instruction in packed.instructions() {
            bytes.push(instruction.program_id_index);
            bytes.extend_from_slice(&(instruction.data.len() as u32).to_le_bytes());
            bytes.extend_from_slice(&instruction.data);
            bytes.extend_from_slice(&(instruction.account_metas.len() as u32).to_le_bytes());
            bytes.extend(instruction.account_metas.iter().map(|m| m.state()));
        }
        let mut accounts = Vec::new();
        for meta in packed.accounts() {
            // The vault signs inside Phoenix, not in this transaction.
            accounts.push(if meta.is_writable {
                AccountMeta::new(meta.pubkey, false)
            } else {
                AccountMeta::new_readonly(meta.pubkey, false)
            });
        }
        Route { bytes, accounts }
    }

    /// A route that buys SOL with the vault's whole quote token balance at
    /// `usd_per_sol`, paying lamports out of a funded pool.
    pub fn venue_buy_route(&mut self, usd_per_sol: f64, program: Pubkey) -> Route {
        let (pool_authority, _) = Pubkey::find_program_address(&[b"pool"], &venue_id());
        let mint = self.pins.quote_mint;
        let pool_token = install_token_account(self, mint, pool_authority, 0);
        self.ctx
            .svm
            .set_account(
                pool_authority,
                Account { lamports: 5_000_000_000_000, data: vec![], owner: SYSTEM, executable: false, rent_epoch: 0 },
            )
            .unwrap();
        let quote_account = self.vault_quote_account();
        let mut data = vec![0u8];
        data.extend_from_slice(&u64::MAX.to_le_bytes());
        data.extend_from_slice(&((usd_per_sol * 1_000_000.0) as u64).to_le_bytes());
        data.push(1);
        let venue_ix = PhxInstruction {
            program_id: program,
            accounts: vec![
                PhxMeta::writable_signer(self.vault),
                PhxMeta::writable(Pubkey::new_unique()),
                PhxMeta::writable(pool_token),
                PhxMeta::writable(quote_account),
                PhxMeta::writable(pool_authority),
                PhxMeta::readonly(SPL_TOKEN),
                PhxMeta::readonly(SYSTEM),
                PhxMeta::readonly(venue_id()),
            ],
            data,
        };
        self.pack_route(venue_ix)
    }

    /// The stand-in venue's sale (`"sell"`) or purchase (`"buy"`) as the keeper's
    /// route code packed it (`keeper/scripts/make-route-fixture.ts`): the bytes
    /// come from the file, and its account labels are replaced with this
    /// environment's addresses, with the pools installed the way
    /// `venue_route` and `venue_buy_route` do.
    pub fn route_from_fixture(&mut self, name: &str) -> Route {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/route/test-venue-routes.json");
        let json: serde_json::Value = serde_json::from_slice(&std::fs::read(path).expect("route fixture")).unwrap();
        let entry = &json[name];
        let (pool_authority, _) = Pubkey::find_program_address(&[b"pool"], &venue_id());
        let mint = self.pins.quote_mint;
        let pool_token = install_token_account(self, mint, pool_authority, if name == "sell" { 1_000_000_000_000 } else { 0 });
        if name == "buy" {
            self.ctx
                .svm
                .set_account(
                    pool_authority,
                    Account { lamports: 5_000_000_000_000, data: vec![], owner: SYSTEM, executable: false, rent_epoch: 0 },
                )
                .unwrap();
        }
        let resolve = |label: &str| -> Pubkey {
            match label {
                "VAULT" => self.vault,
                "SINK" => Pubkey::new_unique(),
                "POOL_TOKEN" => pool_token,
                "QUOTE" => self.vault_quote_account(),
                "POOL_AUTH" => pool_authority,
                "SPL" => SPL_TOKEN,
                "SYSTEM" => SYSTEM,
                "VENUE" => venue_id(),
                other => panic!("unknown label {other}"),
            }
        };
        let bytes: Vec<u8> = (0..entry["bytes"].as_str().unwrap().len() / 2)
            .map(|i| u8::from_str_radix(&entry["bytes"].as_str().unwrap()[2 * i..2 * i + 2], 16).unwrap())
            .collect();
        let accounts = entry["accounts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| {
                let key = resolve(a["label"].as_str().unwrap());
                if a["writable"].as_bool().unwrap() { AccountMeta::new(key, false) } else { AccountMeta::new_readonly(key, false) }
            })
            .collect();
        Route { bytes, accounts }
    }

    /// Withdraw instruction. `lamports` of `u64::MAX` takes everything.
    pub fn withdraw_ix(
        &self,
        signer: Pubkey,
        owner_quote: Pubkey,
        lamports: u64,
        route: Option<&Route>,
    ) -> Instruction {
        let mut ix = self.with_phoenix(5, Some(signer), self.state, &lamports.to_le_bytes());
        // The owner's and the vault's quote token accounts follow the config account.
        ix.accounts.insert(4, AccountMeta::new(owner_quote, false));
        ix.accounts.insert(5, AccountMeta::new(self.vault_quote_account(), false));
        if let Some(route) = route {
            ix.data.extend_from_slice(&route.bytes);
            ix.accounts.extend(route.accounts.iter().cloned());
        }
        ix
    }

    pub fn lamports_of(&self, key: &Pubkey) -> u64 {
        self.ctx.svm.get_account(key).map_or(0, |a| a.lamports)
    }
}

impl Real {
    /// Stake instruction for the vault's next stake.
    pub fn stake_ix(&self, signer: Pubkey, days: u16) -> Instruction {
        self.stake_ix_with_route(signer, days, None)
    }

    /// Stake instruction carrying a swap route, for when closing the short realises a loss.
    pub fn stake_ix_with_route(&self, signer: Pubkey, days: u16, route: Option<&Route>) -> Instruction {
        let n = self.stake_count();
        let (stake, _) = Pubkey::find_program_address(&[b"stake", self.state.as_ref(), &n.to_le_bytes()], &self.program);
        let mut ix = self.with_phoenix(6, Some(signer), self.state, &days.to_le_bytes());
        ix.accounts.insert(4, AccountMeta::new(stake, false));
        ix.accounts.insert(5, AccountMeta::new(self.vault_quote_account(), false));
        if let Some(route) = route {
            ix.data.extend_from_slice(&route.bytes);
            ix.accounts.extend(route.accounts.iter().cloned());
        }
        ix
    }

    pub fn stake_address(&self, n: u32) -> Pubkey {
        Pubkey::find_program_address(&[b"stake", self.state.as_ref(), &n.to_le_bytes()], &self.program).0
    }

    /// `rebalance`, with the swap route when there is a debt to clear.
    pub fn rebalance_ix(&self, route: Option<&Route>) -> Instruction {
        let mut ix = self.with_phoenix(12, None, self.state, &[]);
        ix.accounts.insert(3, AccountMeta::new(self.vault_quote_account(), false));
        if let Some(route) = route {
            ix.data.extend_from_slice(&route.bytes);
            ix.accounts.extend(route.accounts.iter().cloned());
        }
        ix
    }

    /// `switch` with the route its direction needs, at 150 dollars per SOL:
    /// a sale when the hedge is on, a purchase when it is off.
    pub fn switch_ix(&mut self) -> Instruction {
        self.switch_ix_at(150.0)
    }

    /// `switch` with a route at `usd_per_sol`.
    pub fn switch_ix_at(&mut self, usd_per_sol: f64) -> Instruction {
        let off = self.vault_data()[tidemark::state::vault::HEDGE_ON] == tidemark::state::HEDGE_OFF;
        let route = if off { self.venue_buy_route(usd_per_sol, venue_id()) } else { self.venue_route(usd_per_sol, venue_id()) };
        self.switch_ix_with(Some(&route))
    }

    /// `switch` carrying exactly `route` (or none).
    pub fn switch_ix_with(&self, route: Option<&Route>) -> Instruction {
        let mut ix = self.with_phoenix(7, None, self.state, &[]);
        ix.accounts.insert(3, AccountMeta::new(self.vault_quote_account(), false));
        ix.accounts.push(AccountMeta::new(self.conditional_orders(), false));
        if let Some(route) = route {
            ix.data.extend_from_slice(&route.bytes);
            ix.accounts.extend(route.accounts.iter().cloned());
        }
        ix
    }

    /// Pause (1) or resume (0) new stakes, signed by `signer`.
    pub fn pause_ix(&self, signer: Pubkey, flag: u8) -> Instruction {
        Instruction {
            program_id: self.program,
            accounts: vec![AccountMeta::new_readonly(signer, true), AccountMeta::new(self.config, false)],
            data: vec![8, flag],
        }
    }

    pub fn stake_count(&self) -> u32 {
        let data = self.vault_data();
        u32::from_le_bytes(data[tidemark::state::vault::STAKE_COUNT..][..4].try_into().unwrap())
    }

    pub fn outstanding(&self) -> u64 {
        let mut data = self.vault_data();
        tidemark::state::Vault::load(&mut data).unwrap().advance_outstanding()
    }

    /// An hour passes with the perp trading at `perp_over_spot` times spot:
    /// above 1 a short is paid funding, below 1 it pays.
    pub fn funding_hour(&mut self, perp_over_spot: f64) {
        self.funding_hour_at(150.0, perp_over_spot);
    }

    /// The same hour with spot at `spot_usd`.
    pub fn funding_hour_at(&mut self, spot_usd: f64, perp_over_spot: f64) {
        use phoenix_rise_litesvm_test::{FixtureOraclePriceUpdate, FixturePrice};
        let _ = self.ctx.advance_time(3600);
        self.ctx.update_oracle_prices(&[FixtureOraclePriceUpdate::new(
            "SOL",
            Some(FixturePrice::from_usd(spot_usd * perp_over_spot)),
            FixturePrice::from_usd(spot_usd),
        )]);
    }

    /// The vault's (timestamp, market funding index) readings.
    pub fn market_funding_points(&self) -> Vec<(u32, i64)> {
        let mut data = self.vault_data();
        tidemark::state::Vault(&mut data[..]).market_points()
    }

    /// The vault's daily records.
    pub fn day_records(&self) -> Vec<tidemark::state::DayRecord> {
        let mut data = self.vault_data();
        tidemark::state::Vault(&mut data[..]).days()
    }

    /// What the switch would read from the daily records now, taking now as
    /// the time of the newest reading.
    pub fn lookback_now(&self) -> tidemark::math::Lookback {
        let last = self.market_funding_points().last().expect("a reading").0;
        tidemark::math::lookback(&self.day_records(), last / tidemark::state::DAY_SECS)
    }

    /// Write the vault and config accounts as they are now, with what `switch`
    /// is expected to do, for the keeper's tests. Does nothing unless
    /// `TIDEMARK_WRITE_FIXTURES` is set.
    pub fn dump_decision(&self, name: &str, action: &str, reason: &str) {
        if std::env::var("TIDEMARK_WRITE_FIXTURES").is_err() {
            return;
        }
        let hex = |b: &[u8]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
        let now = self.market_funding_points().last().expect("a reading").0;
        let config = self.ctx.svm.get_account(&self.config).expect("config").data;
        let json = serde_json::json!({
            "name": name,
            "now": now,
            "vault": hex(&self.vault_data()),
            "config": hex(&config),
            "expect": { "action": action, "reason": reason },
        });
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../keeper/test/fixtures/vaults");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(format!("{name}.json")), serde_json::to_string_pretty(&json).unwrap() + "\n").unwrap();
    }

    /// Hourly observations until the daily records hold `days` complete days
    /// ending yesterday.
    pub fn observed_until_complete_days(&mut self, days: usize, perp_over_spot: f64) {
        self.observed_until_complete_days_at(150.0, days, perp_over_spot);
    }

    /// The same with spot at `spot_usd`.
    pub fn observed_until_complete_days_at(&mut self, spot_usd: f64, days: usize, perp_over_spot: f64) {
        let mut guard = 0;
        while self.market_funding_points().is_empty() || self.lookback_now().run < days {
            self.observed_hours_at(spot_usd, 1, perp_over_spot);
            guard += 1;
            assert!(guard < 24 * 45, "the days never completed: {:?}", self.day_records());
        }
    }

    /// `hours` hours of funding, each followed by an observation.
    pub fn observed_hours(&mut self, hours: usize, perp_over_spot: f64) {
        self.observed_hours_at(150.0, hours, perp_over_spot);
    }

    /// The same with spot at `spot_usd`.
    pub fn observed_hours_at(&mut self, spot_usd: f64, hours: usize, perp_over_spot: f64) {
        for _ in 0..hours {
            self.funding_hour_at(spot_usd, perp_over_spot);
            let ix = self.observe_ix();
            self.send(vec![ix]).expect("observe");
        }
    }
}

impl Real {
    /// SOL the vault record says Phoenix holds.
    pub fn vault_recorded_sol(&self) -> u64 {
        u64::from_le_bytes(self.vault_data()[72..80].try_into().unwrap())
    }
}
