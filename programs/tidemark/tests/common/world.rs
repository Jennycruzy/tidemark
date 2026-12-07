//! World market fixtures and token accounts for the attach/credit tests.
#![allow(dead_code)]

use solana_account::Account;
use solana_instruction::{AccountMeta, Instruction};
use solana_pubkey::Pubkey;

use super::real::{Real, SYSTEM};

pub const WORLD: Pubkey = solana_pubkey::pubkey!("prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM");
pub const CASH: Pubkey = solana_pubkey::pubkey!("CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH");
pub const TOKEN_2022: Pubkey = solana_pubkey::pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
pub const ATA_PROGRAM: Pubkey = solana_pubkey::pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

pub const AMOUNT: u64 = 27_435_178;
pub const LATER: u64 = 500_000_000;
pub const DETERMINED_AT: usize = 176;
pub const YES_BPS: usize = 184;

fn base64(s: &str) -> Vec<u8> {
    let value = |c: u8| match c {
        b'A'..=b'Z' => c - b'A',
        b'a'..=b'z' => c - b'a' + 26,
        b'0'..=b'9' => c - b'0' + 52,
        b'+' => 62,
        _ => 63,
    };
    let mut out = Vec::new();
    let mut bits = 0u32;
    let mut have = 0;
    for c in s.bytes().filter(|c| *c != b'=') {
        bits = (bits << 6) | value(c) as u32;
        have += 6;
        if have >= 8 {
            have -= 8;
            out.push((bits >> have) as u8);
            bits &= (1 << have) - 1;
        }
    }
    out
}

/// A mainnet account snapshot from tests/fixtures/world.
pub fn fixture(name: &str) -> (Pubkey, Account) {
    let path = format!("{}/tests/fixtures/world/{name}.json", env!("CARGO_MANIFEST_DIR"));
    let json: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let key: Pubkey = json["pubkey"].as_str().unwrap().parse().unwrap();
    let account = Account {
        lamports: json["lamports"].as_u64().unwrap(),
        data: base64(json["data_base64"].as_str().unwrap()),
        owner: json["owner"].as_str().unwrap().parse().unwrap(),
        executable: false,
        rent_epoch: 0,
    };
    (key, account)
}

/// A market fixture set: the market account and its two outcome mints.
#[derive(Clone)]
pub struct Set {
    pub market: Pubkey,
    pub yes_mint: Pubkey,
    pub no_mint: Pubkey,
}

pub const OPEN: (&str, &str, &str) = ("market", "yes_mint", "no_mint");
pub const YES_WINS: (&str, &str, &str) = ("determined_yes_wins_market", "determined_yes_wins_yes_mint", "determined_yes_wins_no_mint");
pub const NO_WINS: (&str, &str, &str) = ("determined_no_wins_market", "determined_no_wins_yes_mint", "determined_no_wins_no_mint");
pub const HALF: (&str, &str, &str) = ("determined_half_market", "determined_half_yes_mint", "determined_half_no_mint");

impl Real {
    /// Put a fixture market, its mints and the CASH mint into the test chain.
    /// `undetermined` clears the determination so the market looks open.
    pub fn install_market(&mut self, names: (&str, &str, &str), undetermined: bool) -> Set {
        let (market, mut account) = fixture(names.0);
        if undetermined {
            account.data[DETERMINED_AT..DETERMINED_AT + 8].fill(0);
        }
        self.ctx.svm.set_account(market, account).unwrap();
        let (yes_mint, a) = fixture(names.1);
        self.ctx.svm.set_account(yes_mint, a).unwrap();
        let (no_mint, a) = fixture(names.2);
        self.ctx.svm.set_account(no_mint, a).unwrap();
        let (cash, a) = fixture("cash_mint");
        assert_eq!(cash, CASH);
        self.ctx.svm.set_account(cash, a).unwrap();
        Set { market, yes_mint, no_mint }
    }

    /// Mark the market determined, as World does, at the fixture's own slot or `slot`.
    pub fn determine_market(&mut self, set: &Set, names: &str, slot_now: u64) {
        let (_, original) = fixture(names);
        let mut account = self.ctx.svm.get_account(&set.market).unwrap();
        account.data[DETERMINED_AT..].copy_from_slice(&original.data[DETERMINED_AT..]);
        self.ctx.svm.set_account(set.market, account).unwrap();
        self.ctx.svm.warp_to_slot(slot_now);
    }

    pub fn ata(&self, wallet: &Pubkey, mint: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(&[wallet.as_ref(), TOKEN_2022.as_ref(), mint.as_ref()], &ATA_PROGRAM).0
    }

    /// A Token-2022 token account at `key`.
    pub fn put_token_2022(&mut self, key: Pubkey, mint: Pubkey, holder: Pubkey, amount: u64) {
        let mut data = vec![0u8; 165];
        data[0..32].copy_from_slice(mint.as_ref());
        data[32..64].copy_from_slice(holder.as_ref());
        data[64..72].copy_from_slice(&amount.to_le_bytes());
        data[108] = 1;
        self.ctx
            .svm
            .set_account(key, Account { lamports: 2_039_280, data, owner: TOKEN_2022, executable: false, rent_epoch: 0 })
            .unwrap();
    }

    /// Outcome tokens moved into the vault's account for `mint`.
    pub fn fund_outcome(&mut self, mint: &Pubkey, amount: u64) -> Pubkey {
        let key = self.ata(&self.vault, mint);
        self.put_token_2022(key, *mint, self.vault, amount);
        key
    }

    /// A stake record of this vault, as `stake` writes it, without the funding it takes to price one.
    pub fn inject_stake(&mut self, n: u32) -> Pubkey {
        let key = self.stake_address(n);
        let mut data = vec![0u8; tidemark::state::stake::SIZE];
        data[0] = 3;
        data[8..12].copy_from_slice(&n.to_le_bytes());
        data[16..48].copy_from_slice(self.state.as_ref());
        self.ctx
            .svm
            .set_account(key, Account { lamports: 3_000_000, data, owner: self.program, executable: false, rent_epoch: 0 })
            .unwrap();
        key
    }

    pub fn stake_bytes(&self, stake: &Pubkey) -> Vec<u8> {
        self.ctx.account_data(stake)
    }

    /// `attach` for `stake`, signed by `signer`.
    pub fn attach_ix(&self, signer: Pubkey, stake: Pubkey, set: &Set, mint: Pubkey) -> Instruction {
        self.attach_ix_with(signer, stake, set.market, mint, self.ata(&self.vault, &mint))
    }

    pub fn attach_ix_with(&self, signer: Pubkey, stake: Pubkey, market: Pubkey, mint: Pubkey, outcome: Pubkey) -> Instruction {
        Instruction {
            program_id: self.program,
            accounts: vec![
                AccountMeta::new(signer, true),
                AccountMeta::new_readonly(self.state, false),
                AccountMeta::new_readonly(self.vault, false),
                AccountMeta::new(stake, false),
                AccountMeta::new_readonly(market, false),
                AccountMeta::new_readonly(mint, false),
                AccountMeta::new_readonly(outcome, false),
                AccountMeta::new_readonly(CASH, false),
                AccountMeta::new(self.ata(&self.vault, &CASH), false),
                AccountMeta::new_readonly(TOKEN_2022, false),
                AccountMeta::new_readonly(ATA_PROGRAM, false),
                AccountMeta::new_readonly(SYSTEM, false),
                AccountMeta::new(Pubkey::find_program_address(&[b"link", self.state.as_ref(), mint.as_ref()], &self.program).0, false),
            ],
            data: vec![9],
        }
    }
}

impl Real {
    /// `credit` for `stake`; anyone may send it.
    pub fn credit_ix(&self, stake: Pubkey, set: &Set, mint: Pubkey) -> Instruction {
        Instruction {
            program_id: self.program,
            accounts: vec![
                AccountMeta::new(self.state, false),
                AccountMeta::new_readonly(self.vault, false),
                AccountMeta::new(stake, false),
                AccountMeta::new_readonly(set.market, false),
                AccountMeta::new_readonly(self.ata(&self.vault, &mint), false),
                AccountMeta::new_readonly(self.ata(&self.vault, &CASH), false),
            ],
            data: vec![10],
        }
    }

    /// What World does to a holder after determination: burn the outcome
    /// tokens and pay CASH into the holder's account.
    pub fn world_redeems(&mut self, mint: &Pubkey, burned: u64, paid: u64) {
        let outcome = self.ata(&self.vault, mint);
        let mut a = self.ctx.svm.get_account(&outcome).unwrap();
        let held = u64::from_le_bytes(a.data[64..72].try_into().unwrap());
        a.data[64..72].copy_from_slice(&(held - burned).to_le_bytes());
        self.ctx.svm.set_account(outcome, a).unwrap();
        let cash = self.ata(&self.vault, &CASH);
        let mut a = self.ctx.svm.get_account(&cash).unwrap();
        let had = u64::from_le_bytes(a.data[64..72].try_into().unwrap());
        a.data[64..72].copy_from_slice(&(had + paid).to_le_bytes());
        self.ctx.svm.set_account(cash, a).unwrap();
    }

    pub fn cash_pending(&self) -> u64 {
        u64::from_le_bytes(self.vault_data()[120..128].try_into().unwrap())
    }
}

impl Real {
    /// `withdraw_winnings` to the CASH account `to`.
    pub fn withdraw_winnings_ix(&self, signer: Pubkey, to: Pubkey, amount: u64) -> Instruction {
        Instruction {
            program_id: self.program,
            accounts: vec![
                AccountMeta::new_readonly(signer, true),
                AccountMeta::new(self.state, false),
                AccountMeta::new_readonly(self.vault, false),
                AccountMeta::new(self.ata(&self.vault, &CASH), false),
                AccountMeta::new(to, false),
                AccountMeta::new_readonly(CASH, false),
                AccountMeta::new_readonly(TOKEN_2022, false),
            ],
            data: [vec![11], amount.to_le_bytes().to_vec()].concat(),
        }
    }

    pub fn cash_of(&self, account: &Pubkey) -> u64 {
        u64::from_le_bytes(self.ctx.account_data(account)[64..72].try_into().unwrap())
    }
}

/// A vault with a stake linked to `names`' market (held as `held_yes`: YES or NO tokens),
/// not yet determined.
pub fn linked(names: (&str, &str, &str), yes: bool, n: u32, env: Option<Real>) -> (Real, Pubkey, Set, Pubkey) {
    let mut env = env.unwrap_or_else(|| {
        let mut env = super::real::setup();
        env.init_config().expect("config");
        let open = env.open_vault_ix(env.owner);
        env.send(vec![open]).expect("open vault");
        env
    });
    let stake = env.inject_stake(n);
    let set = env.install_market(names, true);
    let mint = if yes { set.yes_mint } else { set.no_mint };
    env.fund_outcome(&mint, AMOUNT);
    let ix = env.attach_ix(env.owner, stake, &set, mint);
    env.send(vec![ix]).expect("attach");
    (env, stake, set, mint)
}

