import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { concat, u64le } from '../bytes'
import { CASH_MINT, PROGRAM_ID, TAG, TOKEN_2022, U64_MAX } from '../constants'
import { token2022Ata, vaultAuthority, vaultState } from '../pda'
import { r, signer, w } from './accounts'

/** withdraw_winnings: pays credited CASH to the owner's own CASH account. `amount` U64_MAX means all of it. */
export function withdrawWinnings(owner: PublicKey, amount: bigint = U64_MAX): TransactionInstruction {
  const authority = vaultAuthority(owner)
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      signer(owner),
      w(vaultState(owner)),
      r(authority),
      w(token2022Ata(authority, CASH_MINT)),
      w(token2022Ata(owner, CASH_MINT)),
      r(CASH_MINT),
      r(TOKEN_2022),
    ],
    data: Buffer.from(concat(Uint8Array.of(TAG.withdrawWinnings), u64le(amount))),
  })
}
