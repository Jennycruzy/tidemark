//! The program builds Phoenix and Hawkeye bytes by hand. These tests hold
//! that encoding against the SDK's own builders and decoders. Pure host
//! tests: no LiteSVM.
use phoenix_rise_ix::PhoenixInstruction as P;
use phoenix_rise_ix::discriminants::HawkeyeInstruction as H;
use phoenix_rise_ix::hawkeye::{ViewAssetReturn, ViewBboReturn, ViewFundingReturn, ViewMarginReturn};
use phoenix_rise_ix::market_order::{MarketOrderParams, create_place_market_order_ix};
use phoenix_rise_ix::types::{OrderFlags, Side};
use solana_pubkey::Pubkey;
use tidemark::hawkeye as hk;
use tidemark::phoenix::{self as phx, MARKET_ORDER_LEN, market_order_data};

fn sdk_order(side: Side, limit: u64, lots: u64, flags: OrderFlags) -> Vec<u8> {
    let key = Pubkey::new_unique();
    create_place_market_order_ix(
        MarketOrderParams::builder()
            .trader(key)
            .trader_account(key)
            .perp_asset_map(key)
            .orderbook(key)
            .spline_collection(key)
            .global_trader_index(vec![key])
            .active_trader_buffer(vec![key])
            .side(side)
            .price_in_ticks(limit)
            .num_base_lots(lots)
            .order_flags(flags)
            .build()
            .unwrap(),
    )
    .unwrap()
    .data
}

#[test]
fn market_order_bytes_match_the_sdk() {
    for (ask, side, limit, lots, reduce) in [
        (true, Side::Ask, 14_700u64, 5u64, false),
        (false, Side::Bid, 15_300, 123_456, true),
        (true, Side::Ask, 1, 1, false),
    ] {
        let mut ours = [0u8; MARKET_ORDER_LEN];
        market_order_data(&mut ours, ask, limit, lots, reduce);
        let flags = if reduce { OrderFlags::ReduceOnly } else { OrderFlags::None };
        assert_eq!(ours.to_vec(), sdk_order(side, limit, lots, flags), "ask={ask} reduce_only={reduce}");
    }
}

#[test]
fn discriminants_match_the_sdk() {
    assert_eq!(phx::REALLOC_TRADER, P::ReallocTrader.discriminant());
    assert_eq!(phx::SYNC_NATIVE, P::SyncNative.discriminant());
    assert_eq!(phx::WITHDRAW_NATIVE_SOL, P::WithdrawNativeSol.discriminant());
    assert_eq!(phx::WITHDRAW_FUNDS, P::WithdrawFunds.discriminant());
    assert_eq!(phx::SWAP_NATIVE, P::SwapNative.discriminant());
    assert_eq!(phx::PLACE_MARKET_ORDER, P::PlaceMarketOrder.discriminant());
    assert_eq!(hk::VIEW_MARGIN, H::ViewMargin.discriminant());
    assert_eq!(hk::VIEW_ASSET, H::ViewMarginForAsset.discriminant());
    assert_eq!(hk::VIEW_FUNDING, H::ViewFunding.discriminant());
    assert_eq!(hk::VIEW_BBO, H::ViewBbo.discriminant());
}

#[test]
fn hawkeye_return_data_decodes_the_same_fields_as_the_sdk_layout() {
    let margin = ViewMarginReturn {
        magic: hk::MARGIN_MAGIC,
        collateral_quote_lots: -42_000_000,
        unsettled_funding_quote_lots: 777,
        withdrawable_collateral_quote_lots: 31,
        ..Default::default()
    };
    let decoded = hk::decode_margin(bytemuck::bytes_of(&margin)).unwrap();
    assert_eq!(decoded.collateral_quote_lots, -42_000_000);
    assert_eq!(decoded.unsettled_funding_quote_lots, 777);
    assert_eq!(decoded.withdrawable_quote_lots, 31);

    let asset = ViewAssetReturn { magic: hk::ASSET_MAGIC, base_lots: -100, mark_price_ticks: 15_000, unrealized_pnl_quote_lots: -777, ..Default::default() };
    let decoded = hk::decode_asset(bytemuck::bytes_of(&asset)).unwrap();
    assert_eq!((decoded.base_lots, decoded.mark_price_ticks, decoded.unrealized_pnl_quote_lots), (-100, 15_000, -777));

    let funding = ViewFundingReturn {
        magic: hk::FUNDING_MAGIC,
        flags: 3,
        total_accumulated_funding_quote_lots: 5_000,
        total_unsettled_funding_quote_lots: 300,
        ..Default::default()
    };
    let decoded = hk::decode_funding(bytemuck::bytes_of(&funding)).unwrap();
    assert_eq!((decoded.accumulated_quote_lots, decoded.unsettled_quote_lots), (Some(5_000), Some(300)));
    assert_eq!(decoded.earned_quote_lots(), 5_300);
    let funding = ViewFundingReturn { flags: 0, ..funding };
    let decoded = hk::decode_funding(bytemuck::bytes_of(&funding)).unwrap();
    assert_eq!((decoded.accumulated_quote_lots, decoded.unsettled_quote_lots), (None, None));
    assert_eq!(decoded.earned_quote_lots(), 0);

    let bbo = ViewBboReturn { magic: hk::BBO_MAGIC, index_price_ticks: 14_950, ..Default::default() };
    assert_eq!(hk::decode_bbo(bytemuck::bytes_of(&bbo)).unwrap().index_price_ticks, 14_950);

    // Wrong magic or short data is refused.
    assert!(hk::decode_asset(bytemuck::bytes_of(&margin)).is_err());
    assert!(hk::decode_margin(&[0u8; 8]).is_err());
}

#[test]
fn native_sol_is_read_from_trader_bytes_like_the_sdk_does() {
    // Real trader bytes from a LiteSVM run are covered in the program tests; here the
    // empty and malformed cases.
    assert!(phx::native_sol_from_trader(&[0u8; 100]).is_err());
    let empty = vec![0u8; 240 + 40 * 4];
    assert_eq!(phx::native_sol_from_trader(&empty).unwrap(), 0);
    let mut data = empty.clone();
    data[224..232].copy_from_slice(&2u64.to_le_bytes());
    data[240 + 40..240 + 48].copy_from_slice(&0xFFFF_0000u64.to_le_bytes());
    data[240 + 48..240 + 56].copy_from_slice(&1_234u64.to_le_bytes());
    assert_eq!(phx::native_sol_from_trader(&data).unwrap(), 1_234);
    data[224..232].copy_from_slice(&99u64.to_le_bytes());
    assert!(phx::native_sol_from_trader(&data).is_err(), "a count larger than the account holds is refused");
}

#[test]
fn conditional_order_encodings_match_the_sdk() {
    use phoenix_rise_ix::conditional_order::{PlacePositionConditionalOrderParams, TriggerOrderParams, create_place_position_conditional_order_ix};
    use phoenix_rise_ix::types::{Direction, Side, StopLossOrderKind};
    use solana_pubkey::Pubkey;
    let trigger = TriggerOrderParams::new(Direction::GreaterThan, Side::Bid, StopLossOrderKind::IOC, 18_500, phx::TICKS_UPPER_BOUND);
    let params = PlacePositionConditionalOrderParams::builder()
        .payer(Pubkey::new_unique())
        .trader_wallet(Pubkey::new_unique())
        .trader_account(Pubkey::new_unique())
        .perp_asset_map(Pubkey::new_unique())
        .orderbook(Pubkey::new_unique())
        .spline_collection(Pubkey::new_unique())
        .global_trader_index(vec![Pubkey::new_unique()])
        .active_trader_buffer(vec![Pubkey::new_unique()])
        .asset_id(3)
        .size_percent(100)
        .greater_trigger_order(trigger)
        .build()
        .unwrap();
    let ix = create_place_position_conditional_order_ix(params).unwrap();
    assert_eq!(ix.data, phx::stop_order_data(3, 18_500).to_vec());
    assert_eq!(phx::PLACE_POSITION_CONDITIONAL_ORDER, ix.data[..8]);
    assert_eq!(phx::CREATE_CONDITIONAL_ORDERS, phoenix_rise_ix::PhoenixInstruction::CreateConditionalOrdersAccount.discriminant());
    assert_eq!(phx::CANCEL_CONDITIONAL_ORDER, phoenix_rise_ix::PhoenixInstruction::CancelConditionalOrder.discriminant());
}
