import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { concat } from '../bytes'
import { PROGRAM_ID, TAG } from '../constants'
import { conditionalOrders, configAddress, phoenixTrader, quoteAta, vaultAuthority, vaultState } from '../pda'
import type { Config } from '../state/config'
import { phoenixBlock, r, Route, w } from './accounts'

/**
 * switch: turns the hedge off (all SOL is sold for dollars) or back on (dollars
 * buy SOL and the short is opened) by the program's own rule; anyone may call
 * it. The route is the sale or purchase through a pinned router; it is only
 * left out when there is nothing to convert.
 */
export function switchHedge(owner: PublicKey, cfg: Config, route?: Route): TransactionInstruction {
  const authority = vaultAuthority(owner)
  const trader = phoenixTrader(authority)
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      w(vaultState(owner)),
      w(authority),
      r(configAddress()),
      w(quoteAta(authority, cfg.quoteMint, cfg.quoteTokenProgram)),
      ...phoenixBlock(cfg, trader),
      w(conditionalOrders(trader)),
      ...(route?.accounts ?? []),
    ],
    data: Buffer.from(concat(Uint8Array.of(TAG.switch), route?.data ?? new Uint8Array())),
  })
}
