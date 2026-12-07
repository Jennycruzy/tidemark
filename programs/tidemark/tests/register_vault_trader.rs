//! The vault PDA can be the authority of a Phoenix trader account.
mod common;

use phoenix_rise_accounts::trader::Trader;
use phoenix_rise_ix::constants::{PHOENIX_PROGRAM_ID, get_trader_address};
use phoenix_rise_ix::register_trader::{RegisterTraderParams, create_register_trader_ix};
use solana_pubkey::Pubkey;

#[test]
fn vault_pda_is_registered_as_trader_authority() {
    let env = common::setup();
    let phoenix: Pubkey = *PHOENIX_PROGRAM_ID;
    let trader = get_trader_address(&env.vault, 0, 0);
    assert_eq!(trader.to_string(), env.vault_actor.trader_account);

    let account = env.ctx.svm.get_account(&trader).expect("trader account exists");
    assert_eq!(account.owner, phoenix);
    let data = &account.data;
    let decoded = Trader::try_from_account_bytes(data).expect("decodes as a trader account");
    assert_eq!(decoded.header().authority, env.vault.to_bytes());
    assert!(
        !env.vault.is_on_curve(),
        "vault must be off-curve so that no private key can exist for it"
    );
    println!(
        "trader account {} len {} authority {}",
        trader,
        data.len(),
        env.vault
    );
}

/// The register instruction built by the SDK is the same one the public
/// build-register-ixs endpoint returns for an off-curve authority.
#[test]
fn sdk_register_instruction_matches_the_api_response() {
    let api: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/phoenix/build_register_ixs.json")).unwrap();
    let api_register = &api["instructions"][0];
    let authority: Pubkey = api["traderAuthority"].as_str().unwrap().parse().unwrap();
    let payer: Pubkey = api["txFeePayer"].as_str().unwrap().parse().unwrap();
    let trader = get_trader_address(&authority, 0, 0);
    assert_eq!(trader.to_string(), api["traderPda"].as_str().unwrap());

    let ix: solana_instruction::Instruction = create_register_trader_ix(
        RegisterTraderParams::builder()
            .payer(payer)
            .trader(authority)
            .trader_account(trader)
            .max_positions(128)
            .trader_pda_index(0)
            .subaccount_index(0)
            .build()
            .unwrap(),
    )
    .unwrap()
    .into();
    let api_data: Vec<u8> = api_register["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b.as_u64().unwrap() as u8)
        .collect();
    assert_eq!(ix.data, api_data);
    let authority_meta = ix.accounts.iter().find(|m| m.pubkey == authority).unwrap();
    assert!(!authority_meta.is_signer, "the authority does not sign registration");
    let api_keys: Vec<String> = api_register["keys"]
        .as_array()
        .unwrap()
        .iter()
        .map(|k| k["pubkey"].as_str().unwrap().to_string())
        .collect();
    let our_keys: Vec<String> = ix.accounts.iter().map(|m| m.pubkey.to_string()).collect();
    assert_eq!(our_keys, api_keys);
}
