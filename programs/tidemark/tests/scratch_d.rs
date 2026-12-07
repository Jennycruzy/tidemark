use phoenix_rise_ix::PhoenixInstruction as P;
#[test]
fn d() {
    for (n, p) in [("create", P::CreateConditionalOrdersAccount), ("place", P::PlacePositionConditionalOrder), ("cancel", P::CancelConditionalOrder)] {
        println!("DISC {n} {:?}", p.discriminant());
    }
    println!("DISC bound {}", <phoenix_rise_math::Ticks as phoenix_rise_math::ScalarBounds<u64>>::UPPER_BOUND);
    println!("DISC side {} {}", phoenix_rise_ix::types::Side::Bid as u8, phoenix_rise_ix::types::Side::Ask as u8);
}
