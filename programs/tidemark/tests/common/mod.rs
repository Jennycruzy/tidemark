//! Shared LiteSVM setup. Everything runs locally in LiteSVM against the
//! Phoenix, Ember, Hawkeye and Flight programs fetched from mainnet.
#![allow(dead_code)]

use std::path::PathBuf;

use phoenix_rise_litesvm_test::{
    FixtureActor, SdkLocalnetContext, SdkLocalnetProgram, find_sdk_localnet_program_paths,
};
use solana_instruction::{AccountMeta, Instruction};
use solana_pubkey::Pubkey;

pub const LAMPORTS_PER_SOL: u64 = 1_000_000_000;

pub struct Env {
    pub ctx: SdkLocalnetContext,
    pub program_id: Pubkey,
    pub owner: Pubkey,
    pub vault: Pubkey,
    pub bump: u8,
    pub vault_actor: FixtureActor,
}

fn program_path() -> PathBuf {
    if let Ok(path) = std::env::var("TEST_FORWARDER_SO") {
        return PathBuf::from(path);
    }
    let target = std::env::var("CARGO_TARGET_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target"));
    target.join("deploy/test_forwarder.so")
}

/// Address the test-only forwarder program is loaded at in local runs.
pub fn forwarder_id() -> Pubkey {
    Pubkey::new_from_array([0x7f; 32])
}

/// Address the stand-in swap venue is loaded at in local runs.
pub fn venue_id() -> Pubkey {
    Pubkey::new_from_array([0x7e; 32])
}

fn venue_path() -> PathBuf {
    if let Ok(path) = std::env::var("TEST_VENUE_SO") {
        return PathBuf::from(path);
    }
    let target = std::env::var("CARGO_TARGET_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target"));
    target.join("deploy/test_venue.so")
}

/// Exchange with SOL and BTC markets, the test-only forwarder loaded, an owner wallet with
/// 100 SOL, and a Phoenix trader account whose authority is the owner's vault
/// PDA (no USDC deposited).
pub fn setup() -> Env {
    let paths = find_sdk_localnet_program_paths()
        .expect("set PHOENIX_MAINNET_BPF_PROGRAMS=1 or point RISE_SDK_LOCALNET_*_SO at binaries");
    let program_id = forwarder_id();
    let mut ctx = SdkLocalnetContext::builder(paths)
        .extra_program(SdkLocalnetProgram::new(program_id, program_path()))
        .extra_program(SdkLocalnetProgram::new(venue_id(), venue_path()))
        .build()
        .expect("localnet builds");
    ctx.svm.warp_to_slot(200);
    let owner = ctx.add_signer("tidemark-owner", 100 * LAMPORTS_PER_SOL);
    let (vault, bump) =
        Pubkey::find_program_address(&[b"vault", owner.as_ref()], &program_id);
    ctx.svm
        .airdrop(&vault, LAMPORTS_PER_SOL / 100)
        .expect("fund vault rent");
    let vault_actor = ctx.add_pda_trader(vault, 0).expect("register vault trader");
    Env { ctx, program_id, owner, vault, bump, vault_actor }
}

impl Env {
    /// Wrap a Phoenix (or Ember/System) instruction so that our program
    /// forwards it with the vault PDA signing. The owner signs the outer
    /// transaction; the vault never signs outside the program.
    pub fn as_vault(&self, ix: Instruction) -> Instruction {
        let mut accounts = vec![
            AccountMeta::new_readonly(self.owner, true),
            AccountMeta::new(self.vault, false),
            AccountMeta::new_readonly(ix.program_id, false),
        ];
        for meta in ix.accounts {
            let mut meta = meta;
            if meta.pubkey == self.vault {
                meta.is_signer = false;
            }
            accounts.push(meta);
        }
        let mut data = vec![self.bump];
        data.extend_from_slice(&ix.data);
        Instruction { program_id: self.program_id, accounts, data }
    }
}

pub struct PhoenixKeys {
    pub global_trader_index: Vec<Pubkey>,
    pub active_trader_buffer: Vec<Pubkey>,
    pub perp_asset_map: Pubkey,
    pub withdraw_queue: Pubkey,
}

pub fn phoenix_keys(ctx: &SdkLocalnetContext) -> PhoenixKeys {
    let metadata = ctx.metadata_unchecked().expect("metadata");
    let keys = metadata.keys();
    let parse = |list: &[String]| -> Vec<Pubkey> { list.iter().map(|k| k.parse().unwrap()).collect() };
    PhoenixKeys {
        global_trader_index: parse(&keys.global_trader_index),
        active_trader_buffer: parse(&keys.active_trader_buffer),
        perp_asset_map: keys.perp_asset_map.parse().unwrap(),
        withdraw_queue: ctx.fixture.addresses.withdraw_queue.parse().unwrap(),
    }
}

pub fn with_compute_budget(mut ixs: Vec<Instruction>) -> Vec<Instruction> {
    ixs.insert(
        0,
        solana_compute_budget_interface::ComputeBudgetInstruction::set_compute_unit_limit(1_400_000),
    );
    ixs
}

impl Env {
    pub fn trader_account(&self) -> Pubkey {
        self.vault_actor.trader_account.parse().unwrap()
    }

    /// Lamports of native SOL collateral Phoenix has accounted for the vault.
    #[allow(deprecated)]
    pub fn native_sol_collateral(&self) -> u64 {
        let data = self.ctx.account_data(&self.trader_account());
        phoenix_rise_accounts::trader::Trader::try_from_account_bytes(&data)
            .expect("trader account decodes")
            .native_sol_collateral()
    }

    /// Send instructions as the owner and return the result with logs.
    pub fn send(
        &mut self,
        ixs: Vec<Instruction>,
    ) -> Result<phoenix_rise_litesvm_test::SentTransaction, phoenix_rise_litesvm_test::LocalnetTransactionError> {
        self.ctx.try_send_as(with_compute_budget(ixs), "tidemark-owner")
    }
}

impl Env {
    /// Deposit native SOL collateral for the vault, funding the vault PDA first.
    pub fn deposit_sol(&mut self, lamports: u64) {
        use phoenix_rise_ix::native_sol::{SyncNativeParams, create_deposit_native_sol_ixs};
        self.ctx.svm.airdrop(&self.vault, lamports).unwrap();
        let keys = phoenix_keys(&self.ctx);
        let sync = SyncNativeParams::builder()
            .trader_account(self.trader_account())
            .global_trader_index(keys.global_trader_index)
            .active_trader_buffer(keys.active_trader_buffer)
            .build()
            .unwrap();
        let ixs: Vec<Instruction> = create_deposit_native_sol_ixs(self.owner, self.vault, lamports, sync)
            .unwrap()
            .into_iter()
            .map(|ix| self.as_vault(ix.into()))
            .collect();
        self.send(ixs).expect("native SOL deposit succeeds");
    }
}

impl Env {
    /// Withdraw accounted native SOL back to the owner, signed by the vault.
    pub fn withdraw_sol(&mut self, lamports: u64) -> Result<(), String> {
        use phoenix_rise_ix::native_sol::{
            WithdrawNativeSolAction, WithdrawNativeSolParams, create_withdraw_native_sol_ix,
        };
        self.ctx.refresh_all_prices().unwrap();
        let keys = phoenix_keys(&self.ctx);
        let ix = create_withdraw_native_sol_ix(
            WithdrawNativeSolParams::builder()
                .trader(self.vault)
                .trader_account(self.trader_account())
                .perp_asset_map(keys.perp_asset_map)
                .destination(self.owner)
                .withdraw_queue(keys.withdraw_queue)
                .global_trader_index(keys.global_trader_index)
                .active_trader_buffer(keys.active_trader_buffer)
                .action(WithdrawNativeSolAction::WithoutExcess { amount: lamports })
                .build()
                .unwrap(),
        )
        .unwrap();
        let ix = self.as_vault(ix.into());
        self.send(vec![ix]).map(|_| ()).map_err(|e| format!("{:?}", e.error_name()))
    }
}

pub mod real;
pub mod world;
