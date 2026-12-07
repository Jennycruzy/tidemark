//! Property tests for the arithmetic the invariants rest on: lot rounding,
//! the hedge target, proportional close and the swap amounts. Pure host
//! tests: no LiteSVM.
use proptest::prelude::*;
use tidemark::math::{extra_lots_to_close, Adjust, hedge_adjust, lots_for, price_ceiling, price_floor, quote_lots_for, swap_amounts};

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
}
