//! What the program can read about the vault's trader from on-chain state, and
//! whether funding accrual can be simulated locally (LiteSVM, real Phoenix
//! binaries).
mod common;

use common::{LAMPORTS_PER_SOL, phoenix_keys};
use phoenix_rise_accounts::trader::Trader;
use phoenix_rise_ix::constants::PHOENIX_GLOBAL_CONFIGURATION;
use phoenix_rise_ix::hawkeye::{
    HAWKEYE_PROGRAM_ID, HawkeyeReturnData, HawkeyeTraderViewAccounts, create_hawkeye_view_margin_for_asset_ix,
    create_hawkeye_view_margin_ix, decode_hawkeye_return_data,
};
use phoenix_rise_ix::types::Side;
use phoenix_rise_litesvm_test::{FixtureOraclePriceUpdate, FixturePrice, OrderOptions, OrderSize};

const MARK_USD: f64 = 150.0;

fn short_env() -> common::Env {
    let mut env = common::setup();
    env.ctx.set_mark_price("SOL", MARK_USD).unwrap();
    env.deposit_sol(10 * LAMPORTS_PER_SOL);
    trade(&mut env, Side::Ask, 1.0, MARK_USD * 0.9);
    env
}

fn trade(env: &mut common::Env, side: Side, size: f64, limit: f64) {
    let ix = env
        .ctx
        .market_order_with(
            &env.vault_actor,
            "SOL",
            side,
            OrderSize::BaseUnits(size),
            limit,
            OrderOptions::default().signer(env.vault),
        )
        .unwrap();
    let ix = env.as_vault(ix);
    env.send(vec![ix]).unwrap();
}

fn view_accounts(env: &common::Env) -> HawkeyeTraderViewAccounts {
    let keys = phoenix_keys(&env.ctx);
    HawkeyeTraderViewAccounts {
        phoenix_program_id: *phoenix_rise_ix::constants::PHOENIX_PROGRAM_ID,
        global_config: PHOENIX_GLOBAL_CONFIGURATION.clone(),
        global_trader_index: keys.global_trader_index,
        active_trader_buffer: keys.active_trader_buffer,
        perp_asset_map: keys.perp_asset_map,
        trader: env.trader_account(),
    }
}

/// Call a Hawkeye view through our program (as an on-chain caller would) and
/// decode the return data.
fn hawkeye_via_program(env: &mut common::Env, ix: solana_instruction::Instruction) -> HawkeyeReturnData {
    assert_eq!(ix.program_id, HAWKEYE_PROGRAM_ID);
    let sent = env.send(vec![env.as_vault(ix)]).expect("hawkeye view succeeds");
    assert_eq!(sent.metadata.return_data.program_id, HAWKEYE_PROGRAM_ID);
    decode_hawkeye_return_data(&sent.metadata.return_data.data).unwrap()
}

#[test]
fn program_reads_position_collateral_and_funding_from_on_chain_state() {
    let mut env = short_env();
    let accounts = view_accounts(&env);

    let HawkeyeReturnData::Margin(margin) =
        hawkeye_via_program(&mut env, create_hawkeye_view_margin_ix(accounts.clone()).into())
    else {
        panic!("expected margin view")
    };
    let HawkeyeReturnData::Asset(asset) = hawkeye_via_program(
        &mut env,
        create_hawkeye_view_margin_for_asset_ix(accounts, 0).into(),
    ) else {
        panic!("expected asset view")
    };
    // Quote (USDC) balance, position size and unsettled funding, in one CPI each.
    println!("quote collateral (quote lots): {}", margin.collateral_quote_lots);
    println!("position base lots: {}", asset.base_lots);
    println!("unsettled funding (quote lots): {}", asset.unsettled_funding_quote_lots);
    assert_eq!(asset.base_lots, -100);
    assert_eq!(margin.collateral_quote_lots, 0, "no USDC was ever deposited");

    // The same state straight from the trader account bytes.
    let data = env.ctx.account_data(&env.trader_account());
    let trader = Trader::try_from_account_bytes(&data).unwrap();
    println!(
        "account bytes: quote_lot_collateral {} native SOL {}",
        trader.header().trader_state.quote_lot_collateral.as_inner(),
        env.native_sol_collateral()
    );
    assert_eq!(env.native_sol_collateral(), 10 * LAMPORTS_PER_SOL);
}

#[test]
fn funding_accrues_locally_and_settles_into_the_quote_balance() {
    let mut env = short_env();
    let mut unsettled = Vec::new();
    for _ in 0..3 {
        let _ = env.ctx.advance_time(3600);
        // Perp mark 2% above spot: longs pay the short.
        env.ctx.update_oracle_prices(&[FixtureOraclePriceUpdate::new(
            "SOL",
            Some(FixturePrice::from_usd(MARK_USD * 1.02)),
            FixturePrice::from_usd(MARK_USD),
        )]);
        unsettled.push(env.ctx.position(&env.vault_actor, "SOL").unwrap().unsettled_funding_quote_lots);
    }
    println!("unsettled funding after each hour: {unsettled:?}");
    assert_eq!(unsettled[0], 0, "the first update only starts the clock");
    assert!(unsettled[1] > 0 && unsettled[2] > unsettled[1], "short is paid hour after hour");

    // Any order touching the position settles funding into the quote balance.
    trade(&mut env, Side::Bid, 0.01, MARK_USD * 1.2);
    let margin = env.ctx.margin(&env.vault_actor).unwrap();
    assert_eq!(margin.unsettled_funding_quote_lots, 0);
    assert!(margin.collateral_quote_lots > 0, "funding landed in the USDC balance");
    assert!(margin.collateral_quote_lots < unsettled[2], "less the taker fee on the small close");
    let data = env.ctx.account_data(&env.trader_account());
    let trader = Trader::try_from_account_bytes(&data).unwrap();
    assert_eq!(
        trader.header().trader_state.quote_lot_collateral.as_inner(),
        margin.collateral_quote_lots,
        "account bytes and Hawkeye agree after settlement"
    );
}
