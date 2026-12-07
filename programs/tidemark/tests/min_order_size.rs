//! Smallest SOL-PERP order and smallest hedgeable deposit (LiteSVM, real
//! Phoenix binaries, the generated SOL market with 0.01 SOL lots).
mod common;

use phoenix_rise_ix::types::Side;
use phoenix_rise_litesvm_test::{OrderOptions, OrderSize};

const MARK_USD: f64 = 150.0;

fn short_lots(env: &mut common::Env, lots: u64) -> Result<(), String> {
    let ix = env
        .ctx
        .market_order_with(
            &env.vault_actor,
            "SOL",
            Side::Ask,
            OrderSize::BaseLots(lots),
            MARK_USD * 0.9,
            OrderOptions::default().signer(env.vault),
        )
        .map_err(|e| format!("{e:?}"))?;
    let ix = env.as_vault(ix);
    env.send(vec![ix]).map(|_| ()).map_err(|e| format!("{:?}", e.error_name()))
}

#[test]
fn one_lot_of_0_01_sol_is_the_smallest_order() {
    let mut env = common::setup();
    env.ctx.set_mark_price("SOL", MARK_USD).unwrap();
    env.deposit_sol(10_000_000); // 0.01 SOL, the smallest deposit we plan to hedge

    // Anything under one lot rounds to zero lots and cannot be built.
    let too_small = env.ctx.market_order_with(
        &env.vault_actor,
        "SOL",
        Side::Ask,
        OrderSize::BaseUnits(0.005),
        MARK_USD * 0.9,
        OrderOptions::default().signer(env.vault),
    );
    assert!(too_small.is_err());

    short_lots(&mut env, 1).expect("one lot is accepted");
    let position = env.ctx.position(&env.vault_actor, "SOL").unwrap();
    assert_eq!(position.base_lots, -1);
    println!("one lot short on a 0.01 SOL deposit: initial margin {} quote lots", position.initial_margin_quote_lots);
}

/// Phoenix sizes shorts by margin, not by collateral, so it would let a 0.001
/// SOL deposit open the same one-lot short. Hedging exactly (short never larger
/// than the SOL collateral) is therefore a rule our own program has to enforce.
#[test]
fn phoenix_does_not_cap_the_short_at_the_collateral() {
    let mut env = common::setup();
    env.ctx.set_mark_price("SOL", MARK_USD).unwrap();
    env.deposit_sol(1_000_000); // 0.001 SOL, ten times smaller than one lot
    short_lots(&mut env, 1).expect("Phoenix accepts a short larger than the collateral");
}
