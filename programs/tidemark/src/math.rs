//! Pure arithmetic: lot rounding, price bands and the swap amounts. Nothing
//! here reads an account, so it is covered by unit and property tests.

/// Whole hedge lots that fit in `lamports` of SOL (rounded down).
pub fn lots_for(lamports: u64, lot_lamports: u64) -> u64 {
    lamports / lot_lamports
}

/// What the hedge has to do to bring the short to the collateral.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Adjust {
    /// The short already matches.
    Nothing,
    /// Sell this many lots to grow the short.
    Sell(u64),
    /// Buy back this many lots (reduce only) to shrink the short.
    Buy(u64),
}

/// `position_lots` is Phoenix's signed position: negative is short. The
/// program never goes long, so a long position is left alone.
pub fn hedge_adjust(position_lots: i64, collateral_lots: u64) -> Adjust {
    if position_lots > 0 {
        return Adjust::Nothing;
    }
    let short = position_lots.unsigned_abs();
    if short < collateral_lots {
        Adjust::Sell(collateral_lots - short)
    } else if short > collateral_lots {
        Adjust::Buy(short - collateral_lots)
    } else {
        Adjust::Nothing
    }
}

/// Lowest price (in ticks) a sale may fill at: the reference minus the band.
pub fn price_floor(reference_ticks: u64, band_bps: u64) -> u64 {
    (reference_ticks as u128 * (10_000 - band_bps as u128) / 10_000) as u64
}

/// Highest price (in ticks) a purchase may fill at: the reference plus the band.
pub fn price_ceiling(reference_ticks: u64, band_bps: u64) -> u64 {
    let scaled = reference_ticks as u128 * (10_000 + band_bps as u128);
    scaled.div_ceil(10_000).min(u64::MAX as u128) as u64
}

/// Quote lots (millionths of a dollar) that `lamports` is worth at
/// `price_ticks`, rounded down.
pub fn quote_lots_for(
    lamports: u64,
    price_ticks: u64,
    tick_size: u64,
    lot_lamports: u64,
) -> Option<u64> {
    let per_lot = price_ticks as u128 * tick_size as u128;
    let value = lamports as u128 * per_lot / lot_lamports as u128;
    u64::try_from(value).ok()
}

/// The swap to clear `debt` quote lots by selling SOL.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SwapAmounts {
    pub amount_in: u64,
    pub min_amount_out: u64,
}

/// Sell enough SOL at the oracle price to cover `debt`, with room for the
/// tolerance: sell `(1 + 2t)` times what the debt needs, and accept no less
/// than `(1 - t)` of the oracle value of what is sold. For `t` up to 10%
/// that minimum is never below the debt, so a fill at the floor still clears it.
pub fn swap_amounts(
    debt: u64,
    price_ticks: u64,
    tick_size: u64,
    lot_lamports: u64,
    tolerance_bps: u64,
) -> Option<SwapAmounts> {
    let per_lot = (price_ticks as u128).checked_mul(tick_size as u128)?;
    if per_lot == 0 {
        return None;
    }
    let needed = (debt as u128 + 1).checked_mul(lot_lamports as u128)?.div_ceil(per_lot);
    let amount_in = needed.checked_mul(10_000 + 2 * tolerance_bps as u128)?.div_ceil(10_000);
    let amount_in = u64::try_from(amount_in).ok()?;
    let value = quote_lots_for(amount_in, price_ticks, tick_size, lot_lamports)?;
    let min_amount_out = (value as u128 * (10_000 - tolerance_bps as u128) / 10_000) as u64;
    Some(SwapAmounts { amount_in, min_amount_out })
}

/// The least quote lots a sale of `lamports` may return: the oracle value
/// less the tolerance.
pub fn sale_floor(lamports: u64, price_ticks: u64, tick_size: u64, lot_lamports: u64, tolerance_bps: u64) -> Option<u64> {
    let value = quote_lots_for(lamports, price_ticks, tick_size, lot_lamports)?;
    Some((value as u128 * 10_000u128.checked_sub(tolerance_bps as u128)? / 10_000) as u64)
}

/// The least lamports a purchase with `quote_lots` may return: the oracle
/// value less the tolerance.
pub fn purchase_floor(quote_lots: u64, price_ticks: u64, tick_size: u64, lot_lamports: u64, tolerance_bps: u64) -> Option<u64> {
    let value = lamports_for_quote(quote_lots, price_ticks, tick_size, lot_lamports)?;
    Some((value as u128 * 10_000u128.checked_sub(tolerance_bps as u128)? / 10_000) as u64)
}

/// The cost reserve for a deposit worth `deposit_value` quote lots: the
/// configured share of it, in quote lots. Nothing for a deposit worth nothing.
pub fn reserve_target(deposit_value: i128, reserve_bps: u64) -> u64 {
    if deposit_value <= 0 {
        return 0;
    }
    u64::try_from(deposit_value.saturating_mul(reserve_bps as i128) / 10_000).unwrap_or(u64::MAX)
}

/// The funding earned beyond the reserve: only this refills advances. The
/// first funding a vault earns fills the reserve.
pub fn funding_above_reserve(earned: i64, reserve: u64) -> i64 {
    let above = earned as i128 - reserve as i128;
    above.clamp(0, i64::MAX as i128) as i64
}

/// Extra lots to close before a sale so that the SOL sold to pay for the
/// close does not leave the short larger than the SOL that remains.
///
/// Closing a lot realizes `loss_per_lot` more debt, and the debt is paid by
/// selling SOL worth `debt * (1 + 2t)`, which in turn lowers the SOL the
/// short may be sized to. Solving `x = (debt + x * loss_per_lot) * k / price_per_lot`
/// for `x` gives `x = debt * k / (price_per_lot - loss_per_lot * k)`, rounded
/// up with one lot of slack. Returns `None` when the loss per lot is so large
/// that no finite answer exists.
pub fn extra_lots_to_close(
    debt: u64,
    short_lots: u64,
    unrealized_loss: u64,
    price_per_lot: u64,
    tolerance_bps: u64,
) -> Option<u64> {
    if short_lots == 0 || debt == 0 {
        return Some(0);
    }
    let k = 10_000 + 2 * tolerance_bps as u128;
    let loss_per_lot = unrealized_loss as u128 / short_lots as u128;
    let denominator = (price_per_lot as u128 * 10_000).checked_sub(loss_per_lot * k)?;
    if denominator == 0 {
        return None;
    }
    let x = (debt as u128 * k).div_ceil(denominator) + 1;
    Some(x.min(short_lots as u128) as u64)
}

/// Funding earned per day over the newest `window_hours` of readings, in
/// quote lots, from points of (timestamp, funding earned so far). Needs two
/// points with time between them.
pub fn funding_per_day(points: &[(u32, i64)], window_hours: u64) -> Option<i64> {
    let (end_time, end_total) = *points.last()?;
    let from = (end_time as u64).saturating_sub(window_hours * 3_600);
    let (start_time, start_total) = *points.iter().find(|(t, _)| *t as u64 >= from)?;
    let span = end_time.checked_sub(start_time)? as i128;
    if span == 0 {
        return None;
    }
    let delta = end_total as i128 - start_total as i128;
    i64::try_from(delta * 86_400 / span).ok()
}

/// The funding rate an advance is priced on: the lower of the trailing week
/// and the trailing three days. `None` when either cannot be measured.
pub fn pricing_rate(points: &[(u32, i64)]) -> Option<i64> {
    Some(funding_per_day(points, 168)?.min(funding_per_day(points, 72)?))
}

/// Quote lots to advance for `days` of funding at `rate_per_day`, after the haircut.
pub fn advance_for(rate_per_day: i64, days: u64, haircut_bps: u64) -> Option<u64> {
    if rate_per_day <= 0 {
        return None;
    }
    let value = rate_per_day as u128 * days as u128 * haircut_bps as u128 / 10_000;
    u64::try_from(value).ok()
}

/// How much more may be advanced: the limit share of the deposit's value less
/// what is already outstanding.
pub fn stake_room(deposit_value: u64, max_stake_bps: u64, outstanding: u64) -> u64 {
    let limit = (deposit_value as u128 * max_stake_bps as u128 / 10_000) as u64;
    limit.saturating_sub(outstanding)
}

/// Effective collateral over maintenance margin, in basis points. A position
/// with no maintenance margin is as healthy as it gets; collateral at or
/// below zero is not healthy at all.
pub fn health_bps(effective_collateral: i64, maintenance_margin: u64) -> u64 {
    if maintenance_margin == 0 {
        return u64::MAX;
    }
    if effective_collateral <= 0 {
        return 0;
    }
    ((effective_collateral as u128 * 10_000) / maintenance_margin as u128).min(u64::MAX as u128) as u64
}

/// The short that brings health back to `min_health_bps`: maintenance margin
/// scales with the short, so keep the share `health / min` of it. Never more
/// than the short held, and never more when already healthy.
pub fn lots_for_health(short_lots: u64, health: u64, min_health_bps: u64) -> u64 {
    if health >= min_health_bps || min_health_bps == 0 {
        return short_lots;
    }
    ((short_lots as u128 * health as u128) / min_health_bps as u128) as u64
}

/// What a stake may be credited: the CASH that arrived and is not yet
/// credited, capped by what its `amount` of outcome tokens redeem for at
/// `bps` basis points. Returns `(credited, expected)`.
pub fn winnings_credit(balance: u64, pending: u64, amount: u64, bps: u64) -> Option<(u64, u64)> {
    let expected = u64::try_from((amount as u128 * bps as u128).div_ceil(10_000)).ok()?;
    Some((balance.saturating_sub(pending).min(expected), expected))
}

/// Funding earned beyond the highest total already counted pays down what is
/// outstanding. Returns the new outstanding amount and the new mark.
pub fn apply_refill(outstanding: u64, mark: i64, earned_now: i64) -> (u64, i64) {
    if earned_now <= mark {
        return (outstanding, mark);
    }
    let gain = (earned_now as i128 - mark as i128).min(u64::MAX as i128) as u64;
    (outstanding.saturating_sub(gain), earned_now)
}

/// Lamports worth `quote_lots` at the index price (rounded down).
pub fn lamports_for_quote(quote_lots: u64, price_ticks: u64, tick_size: u64, lot_lamports: u64) -> Option<u64> {
    let per_lot = (price_ticks as u128).checked_mul(tick_size as u128)?;
    if per_lot == 0 {
        return None;
    }
    u64::try_from(quote_lots as u128 * lot_lamports as u128 / per_lot).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lots_round_down() {
        assert_eq!(lots_for(57_000_000, 10_000_000), 5);
        assert_eq!(lots_for(9_999_999, 10_000_000), 0);
    }

    #[test]
    fn adjust_moves_the_short_to_the_collateral() {
        assert_eq!(hedge_adjust(0, 5), Adjust::Sell(5));
        assert_eq!(hedge_adjust(-3, 5), Adjust::Sell(2));
        assert_eq!(hedge_adjust(-5, 5), Adjust::Nothing);
        assert_eq!(hedge_adjust(-8, 5), Adjust::Buy(3));
        assert_eq!(hedge_adjust(4, 5), Adjust::Nothing);
    }

    #[test]
    fn floors_sit_the_tolerance_under_the_oracle_value() {
        // 15,000 ticks of 100 quote lots, per lot of 10_000_000 lamports: 150 USD per SOL.
        let (price, tick, lot) = (15_000u64, 100u64, 10_000_000u64);
        assert_eq!(sale_floor(1_000_000_000, price, tick, lot, 100), Some(148_500_000));
        assert_eq!(purchase_floor(150_000_000, price, tick, lot, 100), Some(990_000_000));
        assert_eq!(sale_floor(0, price, tick, lot, 100), Some(0));
        assert_eq!(sale_floor(1, price, tick, lot, 10_001), None);
    }

    #[test]
    fn the_reserve_is_a_share_of_the_deposit_and_takes_the_first_funding() {
        assert_eq!(reserve_target(1_500_000_000, 50), 7_500_000);
        assert_eq!(reserve_target(1_500_000_000, 0), 0);
        assert_eq!(reserve_target(-5, 50), 0);
        assert_eq!(funding_above_reserve(7_000_000, 7_500_000), 0);
        assert_eq!(funding_above_reserve(7_500_000, 7_500_000), 0);
        assert_eq!(funding_above_reserve(9_000_000, 7_500_000), 1_500_000);
        assert_eq!(funding_above_reserve(-3, 0), 0);
    }

    #[test]
    fn bands_straddle_the_reference() {
        assert_eq!(price_floor(10_000, 200), 9_800);
        assert_eq!(price_ceiling(10_000, 200), 10_200);
        assert_eq!(price_ceiling(1, 1), 2);
    }
}

/// What the switch learns from the daily records.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Lookback {
    /// Consecutive complete days ending yesterday, at most `LOOKBACK_DAYS`.
    pub run: usize,
    /// Funding the vault earned over those days, in quote lots.
    pub earned: i64,
    /// What the market's funding index moved over all `LOOKBACK_DAYS` days: only
    /// when every one of them is complete and its index was live.
    pub market: Option<i64>,
}

/// Read the daily records at `today` (a day number). Today is still being
/// recorded, so it is never counted.
pub fn lookback(days: &[crate::state::DayRecord], today: u32) -> Lookback {
    use crate::state::{DAY_MARKET_STALE, LOOKBACK_DAYS};
    let (mut run, mut earned, mut market, mut live) = (0usize, 0i64, 0i64, true);
    for k in 1..=LOOKBACK_DAYS as u32 {
        let Some(day) = today.checked_sub(k) else { break };
        let Some(rec) = days.iter().find(|d| d.day == day && d.complete()) else { break };
        run += 1;
        earned = earned.saturating_add(rec.earned);
        market = market.saturating_add(rec.market);
        live &= rec.flags & DAY_MARKET_STALE == 0;
    }
    Lookback { run, earned, market: (run == LOOKBACK_DAYS && live).then_some(market) }
}
