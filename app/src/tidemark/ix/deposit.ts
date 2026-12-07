import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { u64le, concat } from '../bytes'
import { PROGRAM_ID, TAG } from '../constants'
import { configAddress, phoenixTrader, vaultAuthority, vaultState } from '../pda'
import type { Config } from '../state/config'
import { phoenixBlock, r, signer, w } from './accounts'

/** deposit: moves `lamports` of SOL from the owner into the vault's Phoenix collateral. */
export function deposit(owner: PublicKey, cfg: Config, lamports: bigint): TransactionInstruction {
  const authority = vaultAuthority(owner)
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [signer(owner, true), w(vaultState(owner)), w(authority), r(configAddress()), ...phoenixBlock(cfg, phoenixTrader(authority))],
    data: Buffer.from(concat(Uint8Array.of(TAG.deposit), u64le(lamports))),
  })
}
