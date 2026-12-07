import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { CASH_MINT, PROGRAM_ID, TAG } from '../constants'
import { stakeAddress, token2022Ata, vaultAuthority, vaultState } from '../pda'
import { r, w } from './accounts'

/** credit: counts the CASH a decided market paid the vault as the winnings of stake `n`. Anyone may call it. */
export function credit(owner: PublicKey, n: number, market: PublicKey, mint: PublicKey): TransactionInstruction {
  const authority = vaultAuthority(owner)
  const state = vaultState(owner)
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [w(state), r(authority), w(stakeAddress(state, n)), r(market), r(token2022Ata(authority, mint)), r(token2022Ata(authority, CASH_MINT))],
    data: Buffer.from([TAG.credit]),
  })
}
