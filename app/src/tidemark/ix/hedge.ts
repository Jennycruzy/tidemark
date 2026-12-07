import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { PROGRAM_ID, TAG } from '../constants'
import { conditionalOrders, configAddress, phoenixTrader, vaultAuthority, vaultState } from '../pda'
import type { Config } from '../state/config'
import { phoenixBlock, r, w } from './accounts'

/** hedge: anyone may call it; it takes no numbers. Also re-arms the stop. */
export function hedge(owner: PublicKey, cfg: Config): TransactionInstruction {
  const authority = vaultAuthority(owner)
  const trader = phoenixTrader(authority)
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [w(vaultState(owner)), w(authority), r(configAddress()), ...phoenixBlock(cfg, trader), w(conditionalOrders(trader))],
    data: Buffer.from([TAG.hedge]),
  })
}
