import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { PROGRAM_ID, TAG } from '../constants'
import { conditionalOrders, configAddress, phoenixTrader, vaultAuthority, vaultState } from '../pda'
import type { Config } from '../state/config'
import { phoenixBlock, r, w } from './accounts'

/** switch: turns the hedge off or back on by the program's own rule; anyone may call it. */
export function switchHedge(owner: PublicKey, cfg: Config): TransactionInstruction {
  const authority = vaultAuthority(owner)
  const trader = phoenixTrader(authority)
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [w(vaultState(owner)), w(authority), r(configAddress()), ...phoenixBlock(cfg, trader), w(conditionalOrders(trader))],
    data: Buffer.from([TAG.switch]),
  })
}
