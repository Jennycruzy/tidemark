//! SOL-PERP short, stop and cancel placed by the vault PDA through our program
//! (LiteSVM, real Phoenix binaries).
mod common;

use common::{LAMPORTS_PER_SOL, phoenix_keys};
use phoenix_rise_ix::conditional_order::{
    CreateConditionalOrdersAccountParams, PlacePositionConditionalOrderParams, TriggerOrderParams,
    create_create_conditional_orders_account_ix, create_place_position_conditional_order_ix,
};
use phoenix_rise_ix::types::{Direction, Side, StopLossOrderKind};
use phoenix_rise_litesvm_test::{OrderOptions, OrderSize};
use phoenix_rise_math::{ScalarBounds, Ticks};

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

#[test]
fn vault_places_a_stop_on_the_short() {
    let mut env = funded_env();
    short_one_sol(&mut env);
    let keys = phoenix_keys(&env.ctx);
    let metadata = env.ctx.metadata_unchecked().unwrap();
    let market = metadata.get_market("SOL").unwrap().clone();
    let calculator = metadata.get_market_calculator("SOL").unwrap();
    let trader = env.trader_account();

    let create = create_create_conditional_orders_account_ix(
        CreateConditionalOrdersAccountParams::builder()
            .payer(env.owner)
            .trader_wallet(env.vault)
            .trader_account(trader)
            .capacity(16)
            .build()
            .unwrap(),
    )
    .unwrap();
    let create = env.as_vault(create.into());
    env.send(vec![create]).expect("conditional orders account is created");

    let trigger_ticks = calculator.price_to_ticks(MARK_USD * 1.5).unwrap().as_inner();
    let trigger = TriggerOrderParams::new(
        Direction::GreaterThan,
        Side::Bid,
        StopLossOrderKind::IOC,
        trigger_ticks,
        Ticks::UPPER_BOUND,
    );
    let place = create_place_position_conditional_order_ix(
        PlacePositionConditionalOrderParams::builder()
            .payer(env.owner)
            .trader_wallet(env.vault)
            .trader_account(trader)
            .perp_asset_map(keys.perp_asset_map)
            .orderbook(market.market_pubkey.parse().unwrap())
            .spline_collection(market.spline_pubkey.parse().unwrap())
            .global_trader_index(keys.global_trader_index)
            .active_trader_buffer(keys.active_trader_buffer)
            .asset_id(market.asset_id)
            .size_percent(100)
            .greater_trigger_order(trigger)
            .build()
            .unwrap(),
    )
    .unwrap();
    let place = env.as_vault(place.into());
    env.send(vec![place]).expect("stop on the short is placed");

    let key = phoenix_rise_ix::constants::get_conditional_orders_address(&trader).unwrap();
    let data = env.ctx.account_data(&key);
    let orders = phoenix_rise_accounts::conditional_orders::ConditionalOrders::try_from_account_bytes(&data)
        .unwrap();
    let active = orders
        .iter()
        .map(|o| o.unwrap())
        .filter(|o| o.is_active() && o.asset_id() == market.asset_id)
        .count();
    assert_eq!(active, 1, "one active stop is stored on chain for the vault trader");
}

#[test]
fn vault_places_and_cancels_a_resting_order() {
    let mut env = funded_env();
    let rest = env
        .ctx
        .post_only_order_as(env.vault, &env.vault_actor, "SOL", Side::Bid, 0.5, MARK_USD * 0.8)
        .unwrap();
    let rest = env.as_vault(rest);
    env.send(vec![rest]).expect("resting bid is placed");
    assert_eq!(env.ctx.position(&env.vault_actor, "SOL").unwrap().has_position_or_orders, 1);
    let cancel = env
        .ctx
        .cancel_all_as(env.vault, &env.vault_actor, "SOL")
        .unwrap();
    let cancel = env.as_vault(cancel);
    env.send(vec![cancel]).expect("cancel all succeeds");
    assert_eq!(env.ctx.position(&env.vault_actor, "SOL").unwrap().has_position_or_orders, 0);
}
