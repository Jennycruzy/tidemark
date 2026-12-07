//! Native SOL collateral deposited and withdrawn by the vault PDA through our
//! program (LiteSVM, real Phoenix binaries).
mod common;

use common::{LAMPORTS_PER_SOL, phoenix_keys};
use phoenix_rise_ix::native_sol::{
    WithdrawNativeSolAction, WithdrawNativeSolParams, create_withdraw_native_sol_ix,
};

#[test]
fn vault_deposits_native_sol_collateral() {
    let mut env = common::setup();
    let lamports = 2 * LAMPORTS_PER_SOL;
    env.deposit_sol(lamports);
    assert_eq!(env.native_sol_collateral(), lamports);
}

#[test]
fn vault_withdraws_native_sol_back_to_the_owner() {
    let mut env = common::setup();
    let lamports = 2 * LAMPORTS_PER_SOL;
    env.deposit_sol(lamports);

    env.ctx.refresh_all_prices().unwrap();
    let keys = phoenix_keys(&env.ctx);
    let before = env.ctx.svm.get_balance(&env.owner).unwrap();
    let withdraw = create_withdraw_native_sol_ix(
        WithdrawNativeSolParams::builder()
            .trader(env.vault)
            .trader_account(env.trader_account())
            .perp_asset_map(keys.perp_asset_map)
            .destination(env.owner)
            .withdraw_queue(keys.withdraw_queue)
            .global_trader_index(keys.global_trader_index)
            .active_trader_buffer(keys.active_trader_buffer)
            .action(WithdrawNativeSolAction::WithoutExcess { amount: lamports })
            .build()
            .unwrap(),
    )
    .unwrap();
    env.send(vec![env.as_vault(withdraw.into())])
        .expect("native SOL withdraw signed by the vault succeeds");
    let after = env.ctx.svm.get_balance(&env.owner).unwrap();
    assert_eq!(env.native_sol_collateral(), 0);
    assert!(after > before + lamports - 100_000, "owner received the SOL");
}
