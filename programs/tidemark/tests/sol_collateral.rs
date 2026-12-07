//! Native SOL collateral deposited and withdrawn by the vault PDA through our
//! program (LiteSVM, real Phoenix binaries).
mod common;

use common::LAMPORTS_PER_SOL;

#[test]
fn vault_deposits_native_sol_collateral() {
    let mut env = common::setup();
    let lamports = 2 * LAMPORTS_PER_SOL;
    env.deposit_sol(lamports);
    assert_eq!(env.native_sol_collateral(), lamports);
}
