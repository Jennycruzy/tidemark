import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { PHOENIX_PROGRAM, PROGRAM_ID, SYSTEM_PROGRAM, TAG } from '../constants'
import { conditionalOrders, configAddress, phoenixTrader, vaultAuthority, vaultState } from '../pda'
import type { Config } from '../state/config'
import { r, signer, w } from './accounts'

/**
 * open_vault. The owner's Phoenix trader account must already be registered
 * with the vault authority as its authority. The owner pays the rent of the
 * vault state and of the account that holds the stop.
 */
export function openVault(owner: PublicKey, cfg: Config): TransactionInstruction {
  const authority = vaultAuthority(owner)
  const trader = phoenixTrader(authority)
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      signer(owner, true),
      w(vaultState(owner)),
      w(authority),
      r(configAddress()),
      r(trader),
      r(SYSTEM_PROGRAM),
      r(PHOENIX_PROGRAM),
      r(cfg.logAuthority),
      r(cfg.globalConfig),
      w(conditionalOrders(trader)),
    ],
    data: Buffer.from([TAG.openVault]),
  })
}
