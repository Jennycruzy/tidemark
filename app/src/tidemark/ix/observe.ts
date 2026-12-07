import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { PROGRAM_ID, TAG } from '../constants'
import { configAddress, phoenixTrader, vaultAuthority, vaultState } from '../pda'
import type { Config } from '../state/config'
import { phoenixBlock, r, w } from './accounts'

/** observe: records an hourly reading; anyone may call it, at most once an hour per vault. */
export function observe(owner: PublicKey, cfg: Config): TransactionInstruction {
  const authority = vaultAuthority(owner)
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [w(vaultState(owner)), w(authority), r(configAddress()), ...phoenixBlock(cfg, phoenixTrader(authority))],
    data: Buffer.from([TAG.observe]),
  })
}
