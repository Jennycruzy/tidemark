//! SOL-PERP short, stop and cancel placed by the vault PDA through our program
//! (LiteSVM, real Phoenix binaries).
mod common;

use common::LAMPORTS_PER_SOL;
use phoenix_rise_ix::types::Side;
use phoenix_rise_litesvm_test::{OrderOptions, OrderSize};

const MARK_USD: f64 = 150.0;

fn funded_env() -> common::Env {
    let mut env = common::setup();
    env.ctx.set_mark_price("SOL", MARK_USD).unwrap();
    env.deposit_sol(10 * LAMPORTS_PER_SOL);
    env
}

fn short_one_sol(env: &mut common::Env) {
    let ix = env
        .ctx
        .market_order_with(
            &env.vault_actor,
            "SOL",
            Side::Ask,
            OrderSize::BaseUnits(1.0),
            MARK_USD * 0.9,
            OrderOptions::default().signer(env.vault),
        )
        .unwrap();
    let ix = env.as_vault(ix);
    env.send(vec![ix]).expect("short market order succeeds");
}

#[test]
fn vault_opens_a_sol_perp_short_against_sol_collateral() {
    let mut env = funded_env();
    short_one_sol(&mut env);
    let position = env.ctx.position(&env.vault_actor, "SOL").unwrap();
    assert_eq!(position.base_lots, -100, "1 SOL short = 100 lots of 0.01 SOL");
    println!("position: {position:?}");
}

