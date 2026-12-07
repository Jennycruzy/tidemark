import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { concat, u16le } from '../bytes'
import { PROGRAM_ID, TAG } from '../constants'
import { configAddress, phoenixTrader, quoteAta, stakeAddress, vaultAuthority, vaultState } from '../pda'
import type { Config } from '../state/config'
import { phoenixBlock, r, Route, signer, w } from './accounts'

/**
 * stake: pays the advance for `days` of future earnings to the owner. `n` is
 * the vault's stake count (the next stake's number). The days are the only
 * number the caller chooses.
 */
export function stake(owner: PublicKey, cfg: Config, n: number, days: number, route?: Route): TransactionInstruction {
  const authority = vaultAuthority(owner)
  const state = vaultState(owner)
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      signer(owner, true),
      w(state),
      w(authority),
      r(configAddress()),
      w(stakeAddress(state, n)),
      w(quoteAta(authority, cfg.quoteMint, cfg.quoteTokenProgram)),
      ...phoenixBlock(cfg, phoenixTrader(authority)),
      ...(route?.accounts ?? []),
    ],
    data: Buffer.from(concat(Uint8Array.of(TAG.stake), u16le(days), route?.data ?? new Uint8Array())),
  })
}
