mod common;
use common::LAMPORTS_PER_SOL as SOL;
use common::real;
#[test]
fn scratch() {
    for price in [150.0, 195.0, 240.0, 90.0, 60.0] {
        let mut env = real::setup();
        env.ctx.set_mark_price("SOL", 150.0).unwrap();
        env.open_and_deposit(10 * SOL);
        let hedge = env.hedge_ix();
        env.send(vec![hedge]).unwrap();
        env.ctx.set_mark_price("SOL", price).unwrap();
        env.ctx.refresh_all_prices().unwrap();
        let va = env.vault_actor.clone();
        let m = env.ctx.margin(&va).unwrap();
        println!("MARGIN price {price}: coll {} eff {} free {} wd {} init {} maint {} upnl {} liq {} state {}", m.collateral_quote_lots, m.effective_collateral_quote_lots, m.free_collateral_quote_lots, m.withdrawable_collateral_quote_lots, m.initial_margin_quote_lots, m.maintenance_margin_quote_lots, m.unrealized_pnl_quote_lots, m.is_liquidatable, m.risk_state);
    }
}
