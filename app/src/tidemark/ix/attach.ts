import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { ATA_PROGRAM, CASH_MINT, PROGRAM_ID, SYSTEM_PROGRAM, TAG, TOKEN_2022 } from '../constants'
import { linkMarker, stakeAddress, token2022Ata, vaultAuthority, vaultState } from '../pda'
import { r, signer, w } from './accounts'

/**
 * attach: links a World position to stake `n`. The owner first moves the
 * outcome tokens into the vault's own token account for `mint`.
 */
export function attach(owner: PublicKey, n: number, market: PublicKey, mint: PublicKey): TransactionInstruction {
  const authority = vaultAuthority(owner)
  const state = vaultState(owner)
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      signer(owner, true),
      r(state),
      r(authority),
      w(stakeAddress(state, n)),
      r(market),
      r(mint),
      r(token2022Ata(authority, mint)),
      r(CASH_MINT),
      w(token2022Ata(authority, CASH_MINT)),
      r(TOKEN_2022),
      r(ATA_PROGRAM),
      r(SYSTEM_PROGRAM),
      w(linkMarker(state, mint)),
    ],
    data: Buffer.from([TAG.attach]),
  })
}
