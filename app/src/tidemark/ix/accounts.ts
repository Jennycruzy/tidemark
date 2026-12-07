import { AccountMeta, PublicKey } from '@solana/web3.js'
import { HAWKEYE_PROGRAM, PHOENIX_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from '../constants'
import type { Config } from '../state/config'

export const w = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: false, isWritable: true })
export const r = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: false, isWritable: false })
export const signer = (pubkey: PublicKey, writable = false): AccountMeta => ({ pubkey, isSigner: true, isWritable: writable })

/**
 * The accounts every call that talks to Phoenix takes after its own, in the
 * order the program expects: the exchange program, its log authority, global
 * config, asset map, the vault's trader account, order book, spline
 * collection, withdraw queue, global vault, native SOL authority, token
 * program, system program, the read-only views program, then the global
 * trader index and active trader buffer accounts.
 */
export function phoenixBlock(cfg: Config, trader: PublicKey): AccountMeta[] {
  return [
    r(PHOENIX_PROGRAM),
    r(cfg.logAuthority),
    w(cfg.globalConfig),
    w(cfg.perpAssetMap),
    w(trader),
    w(cfg.orderbook),
    w(cfg.spline),
    w(cfg.withdrawQueue),
    w(cfg.globalVault),
    r(cfg.nativeSolAuthority),
    r(TOKEN_PROGRAM),
    r(SYSTEM_PROGRAM),
    r(HAWKEYE_PROGRAM),
    ...cfg.index.map(w),
    ...cfg.buffer.map(w),
  ]
}

/** A swap route the program needs only when closing the short realises a loss. */
export interface Route {
  /** Packed venue instructions, exactly as the program checks them. */
  data: Uint8Array
  accounts: AccountMeta[]
}
