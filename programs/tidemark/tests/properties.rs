//! Property tests for the arithmetic the invariants rest on: lot rounding,
//! the hedge target, proportional close and the swap amounts. Pure host
//! tests: no LiteSVM.
use proptest::prelude::*;
use tidemark::math::{funding_above_reserve, reserve_target, purchase_floor, sale_floor, advance_for, apply_refill, extra_lots_to_close, lamports_for_quote, pricing_rate, stake_room, Adjust, hedge_adjust, lots_for, price_ceiling, price_floor, quote_lots_for, swap_amounts, winnings_credit, health_bps, lots_for_health};

const LOT: u64 = 10_000_000;

/// Apply an adjustment to a signed position, as the exchange would if filled.
fn apply(position: i64, adjust: Adjust) -> i64 {
    match adjust {
        Adjust::Nothing => position,
        Adjust::Sell(lots) => position - lots as i64,
        Adjust::Buy(lots) => position + lots as i64,
    }
}

proptest! {
    #[test]
    fn lots_round_down_to_whole_lots(lamports in 0u64..u64::MAX / 2, lot in 1u64..1_000_000_000) {
        let lots = lots_for(lamports, lot);
        prop_assert!(lots * lot <= lamports);
        prop_assert!(lamports - lots * lot < lot);
    }

    #[test]
    fn hedge_lands_on_the_collateral_and_never_goes_long(position in -1_000_000i64..1_000_000, collateral in 0u64..1_000_000) {
        let after = apply(position, hedge_adjust(position, collateral));
        if position <= 0 {
            prop_assert_eq!(after, -(collateral as i64), "a short ends at exactly the collateral");
        } else {
            prop_assert_eq!(after, position, "a long is never touched");
        }
        // Whatever the start, the short never ends larger than the collateral.
        prop_assert!(after >= 0 || after.unsigned_abs() <= collateral);
    }

    #[test]
    fn hedging_twice_changes_nothing(position in -1_000_000i64..0, collateral in 0u64..1_000_000) {
        let once = apply(position, hedge_adjust(position, collateral));
        prop_assert_eq!(hedge_adjust(once, collateral), Adjust::Nothing);
    }

    /// Withdrawing part of the SOL shrinks the short so it still fits the SOL that stays.
    #[test]
    fn proportional_close_keeps_the_short_inside_the_collateral(
        sol in 0u64..1_000_000_000_000,
        take_permille in 0u64..=1000,
    ) {
        let requested = sol / 1000 * take_permille;
        let staying = sol - requested;
        let short_before = lots_for(sol, LOT) as i64; // fully hedged before
        let after = apply(-short_before, hedge_adjust(-short_before, lots_for(staying, LOT)));
        prop_assert!(after.unsigned_abs() <= lots_for(staying, LOT));
        prop_assert!(after.unsigned_abs() <= short_before as u64, "a withdrawal never grows the short");
    }

    #[test]
    fn the_price_band_brackets_the_reference(reference in 1u64..u64::MAX / 20_000, band in 1u64..=2_000) {
        prop_assert!(price_floor(reference, band) <= reference);
        prop_assert!(price_ceiling(reference, band) >= reference);
        prop_assert!(price_floor(reference, band) as u128 * 10_000 >= reference as u128 * (10_000 - band as u128) - 10_000);
    }

    /// Selling `amount_in` at the floor still pays off the debt, for any tolerance the config allows.
    #[test]
    fn the_swap_floor_always_covers_the_debt(
        debt in 0u64..10_000_000_000_000,
        price in 1u64..10_000_000,
        tick in 1u64..1_000,
        tolerance in 1u64..=1_000,
    ) {
        if let Some(amounts) = swap_amounts(debt, price, tick, LOT, tolerance) {
            prop_assert!(amounts.min_amount_out >= debt, "floor {} below debt {}", amounts.min_amount_out, debt);
            // The floor is never above the oracle value of what is sold.
            let value = quote_lots_for(amounts.amount_in, price, tick, LOT).unwrap();
            prop_assert!(amounts.min_amount_out <= value);
        }
    }

    #[test]
    fn extra_close_never_exceeds_the_short(
        debt in 0u64..10_000_000_000,
        short in 0u64..100_000,
        loss in 0u64..10_000_000_000,
        price_per_lot in 1u64..1_000_000_000,
        tolerance in 1u64..=1_000,
    ) {
        if let Some(extra) = extra_lots_to_close(debt, short, loss, price_per_lot, tolerance) {
            prop_assert!(extra <= short);
        }
    }

    /// A stake that is accepted never takes outstanding advances past the limit.
    #[test]
    fn an_accepted_advance_stays_within_the_limit(
        hourly in proptest::collection::vec(-1_000_000i64..5_000_000, 24..168),
        days in 1u64..=365,
        haircut in 1u64..=10_000,
        value in 0u64..1_000_000_000_000,
        max_bps in 1u64..=2_000,
        outstanding in 0u64..100_000_000_000,
    ) {
        let mut total = 0i64;
        let points: Vec<(u32, i64)> = hourly.iter().enumerate().map(|(i, d)| { total += d; (3_600 * (i as u32 + 1), total) }).collect();
        if let Some(rate) = pricing_rate(&points).filter(|r| *r > 0) {
            if let Some(advance) = advance_for(rate, days, haircut) {
                let room = stake_room(value, max_bps, outstanding);
                if advance <= room {
                    let limit = (value as u128 * max_bps as u128 / 10_000) as u128;
                    prop_assert!(outstanding as u128 + advance as u128 <= limit.max(outstanding as u128));
                }
            }
        }
    }

    /// The advance never grows with a lower haircut or fewer days.
    #[test]
    fn the_advance_is_monotone_in_days_and_haircut(rate in 1i64..1_000_000_000, days in 1u64..364, haircut in 1u64..9_999) {
        prop_assert!(advance_for(rate, days, haircut) <= advance_for(rate, days + 1, haircut));
        prop_assert!(advance_for(rate, days, haircut) <= advance_for(rate, days, haircut + 1));
    }

    /// Refills only ever pay outstanding down, and the mark only rises, so
    /// what the owner can take out (deposit less outstanding) never goes negative.
    #[test]
    fn refill_never_makes_withdrawable_negative(
        deposit in 0u64..1_000_000_000_000,
        outstanding in 0u64..1_000_000_000_000,
        mark in -1_000_000_000i64..1_000_000_000,
        earned in proptest::collection::vec(-1_000_000_000i64..1_000_000_000, 1..20),
    ) {
        let outstanding = outstanding.min(deposit);
        let (mut o, mut m) = (outstanding, mark);
        for e in earned {
            let (o2, m2) = apply_refill(o, m, e);
            prop_assert!(o2 <= o && m2 >= m);
            o = o2;
            m = m2;
            prop_assert!(deposit as i128 - o as i128 >= 0);
        }
    }

    /// Paying an advance in SOL and shrinking the short by it leaves the short inside the collateral.
    #[test]
    fn the_short_fits_the_collateral_after_a_stake(
        sol in 1_000_000u64..1_000_000_000_000,
        advance_permille in 0u64..=1000,
    ) {
        let advance = sol / 1000 * advance_permille;
        let left = sol - advance;
        let short_before = lots_for(sol, LOT) as i64;
        let after = apply(-short_before, hedge_adjust(-short_before, lots_for(left, LOT)));
        prop_assert!(after.unsigned_abs() <= lots_for(left, LOT));
    }

    /// Converting dollars to SOL never pays out more SOL than the dollars are worth.
    #[test]
    fn the_sol_advance_is_never_worth_more_than_the_dollars(quote in 0u64..1_000_000_000_000, price in 1u64..1_000_000, tick in 1u64..1_000) {
        if let Some(lamports) = lamports_for_quote(quote, price, tick, LOT) {
            prop_assert!(quote_lots_for(lamports, price, tick, LOT).unwrap() <= quote);
        }
    }

    /// Winnings credited never exceed the CASH that arrived uncredited, nor what the
    /// position redeems for, and a losing position gets nothing.
    #[test]
    fn credited_winnings_are_bounded_by_cash_and_by_the_position(
        balance in 0u64..u64::MAX / 2, pending in 0u64..u64::MAX / 2, amount in 0u64..u64::MAX / 2, bps in 0u64..=10_000
    ) {
        let (credited, expected) = winnings_credit(balance, pending, amount, bps).unwrap();
        prop_assert!(credited <= balance.saturating_sub(pending));
        prop_assert!(credited <= expected);
        prop_assert!(expected <= amount);
        if bps == 0 { prop_assert_eq!(credited, 0); }
        // Crediting again after the credit finds nothing new from the same cash.
        let (again, _) = winnings_credit(balance, pending + credited, amount, bps).unwrap();
        prop_assert!(again <= balance.saturating_sub(pending + credited));
    }

    /// A rebalance only ever shrinks the short, leaves it alone when healthy, and
    /// the share it keeps restores at least the health asked for (to rounding).
    #[test]
    fn the_rebalanced_short_is_never_larger_and_restores_health(
        lots in 0u64..1_000_000, eff in -1_000_000_000i64..10_000_000_000, maint in 0u64..1_000_000_000, min in 10_001u64..60_000
    ) {
        let health = health_bps(eff, maint);
        let kept = lots_for_health(lots, health, min);
        prop_assert!(kept <= lots);
        if health >= min { prop_assert_eq!(kept, lots); }
        if health < min && maint > 0 && lots > 0 {
            // Maintenance margin scales with the short, so health scales inversely.
            let new_health = if kept == 0 { u128::MAX } else { health as u128 * lots as u128 / kept as u128 };
            prop_assert!(new_health >= min as u128 || kept == 0 || health == 0);
        }
    }

    /// The reserve is the configured share of the deposit, rounded down, and
    /// never negative; a bigger deposit or a bigger share never needs less.
    #[test]
    fn the_reserve_is_a_bounded_share_of_the_deposit(value in -1_000_000_000i128..1_000_000_000_000, bps in 0u64..=200, more in 0i128..1_000_000_000) {
        let r = reserve_target(value, bps);
        if value <= 0 || bps == 0 { prop_assert_eq!(r, 0); }
        prop_assert!(r as i128 <= value.max(0) * bps as i128 / 10_000);
        prop_assert!(r as i128 * 10_000 <= value.max(0) * bps as i128 + 9_999 * 0);
        prop_assert!(reserve_target(value + more, bps) >= r);
        prop_assert!(reserve_target(value, bps.saturating_add(1)) >= r);
        // Never above 2 percent of the deposit, whatever the share asked for.
        prop_assert!(r as i128 <= value.max(0) / 50);
    }

    /// The first funding fills the reserve and only the rest counts: what
    /// counts plus what the reserve took is never more than what was earned,
    /// and nothing counts until the reserve is full.
    #[test]
    fn only_funding_above_the_reserve_counts(earned in -1_000_000_000i64..1_000_000_000_000, reserve in 0u64..1_000_000_000) {
        let above = funding_above_reserve(earned, reserve);
        prop_assert!(above >= 0);
        if earned <= reserve as i64 { prop_assert_eq!(above, 0); }
        else { prop_assert_eq!(above, earned - reserve as i64); }
        let kept = earned.max(0).min(reserve as i64);
        prop_assert_eq!(kept + above, earned.max(0));
    }

    /// A fill at the floor, bought back at the floor, never turns into more
    /// than the oracle value, and the floors never exceed it.
    #[test]
    fn floors_never_exceed_the_oracle_value(lamports in 0u64..1_000_000_000_000, price in 1u64..10_000_000, tol in 0u64..=1_000) {
        let (tick, lot) = (100u64, LOT);
        let value = quote_lots_for(lamports, price, tick, lot).unwrap();
        let floor = sale_floor(lamports, price, tick, lot, tol).unwrap();
        prop_assert!(floor <= value);
        prop_assert!(floor as u128 * 10_000 >= value as u128 * (10_000 - tol as u128) - 10_000);
        let back = purchase_floor(value, price, tick, lot, tol).unwrap();
        prop_assert!(back <= lamports);
    }
}
