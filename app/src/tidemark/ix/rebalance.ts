import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { PROGRAM_ID, TAG } from '../constants'
import { configAddress, phoenixTrader, quoteAta, vaultAuthority, vaultState } from '../pda'
import type { Config } from '../state/config'
import { phoenixBlock, r, Route, w } from './accounts'

/** rebalance: anyone may call it, and it only runs when the vault is unhealthy. A route is needed only if there is a debt. */
export function rebalance(owner: PublicKey, cfg: Config, route?: Route): TransactionInstruction {
  const authority = vaultAuthority(owner)
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      w(vaultState(owner)),
      w(authority),
      r(configAddress()),
      w(quoteAta(authority, cfg.quoteMint, cfg.quoteTokenProgram)),
      ...phoenixBlock(cfg, phoenixTrader(authority)),
      ...(route?.accounts ?? []),
    ],
    data: Buffer.from([TAG.rebalance, ...(route?.data ?? [])]),
  })
}
