import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { concat, u64le } from '../bytes'
import { PROGRAM_ID, TAG, U64_MAX } from '../constants'
import { configAddress, phoenixTrader, quoteAta, vaultAuthority, vaultState } from '../pda'
import type { Config } from '../state/config'
import { phoenixBlock, r, Route, signer, w } from './accounts'

/**
 * withdraw: takes SOL back to the owner and nobody else. `lamports` of
 * U64_MAX means everything that is left after any loss is cleared. While the
 * hedge is on the amount is lamports of SOL; while it is off the deposit is
 * dollars, the amount is in quote lots (millionths of a dollar) and the owner
 * is paid in the quote token. A swap
 * route is needed only when closing the short realises a loss.
 */
export function withdraw(owner: PublicKey, cfg: Config, lamports: bigint, route?: Route): TransactionInstruction {
  const authority = vaultAuthority(owner)
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      signer(owner, true),
      w(vaultState(owner)),
      w(authority),
      r(configAddress()),
      w(quoteAta(owner, cfg.quoteMint, cfg.quoteTokenProgram)),
      w(quoteAta(authority, cfg.quoteMint, cfg.quoteTokenProgram)),
      ...phoenixBlock(cfg, phoenixTrader(authority)),
      ...(route?.accounts ?? []),
    ],
    data: Buffer.from(concat(Uint8Array.of(TAG.withdraw), u64le(lamports), route?.data ?? new Uint8Array())),
  })
}

export const WITHDRAW_ALL = U64_MAX
