mod common;
use common::LAMPORTS_PER_SOL as SOL;
use common::real;
#[test]
fn scratch() {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(2 * SOL);
    let mut hedge = env.hedge_ix();
    hedge.accounts.push(solana_instruction::AccountMeta::new(env.conditional_orders(), false));
    env.send(vec![hedge.clone()]).unwrap();
    let d = env.ctx.account_data(&env.conditional_orders());
    println!("HDR {:?}", &d[64..80]);
    for i in 0..3 {
        let o = 96 + 112 * i;
        println!("ENT{i} {:?}", &d[o..o + 112]);
    }
    env.ctx.svm.expire_blockhash();
    env.send(vec![hedge]).unwrap();
    let d = env.ctx.account_data(&env.conditional_orders());
    println!("HDR2 {:?}", &d[64..80]);
    for i in 0..3 {
        let o = 96 + 112 * i;
        println!("ENT{i} {:?}", &d[o + 40..o + 64]);
    }
}
