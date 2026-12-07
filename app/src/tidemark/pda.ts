import { PublicKey } from '@solana/web3.js'
import { u32le } from './bytes'
import { ATA_PROGRAM, PHOENIX_PROGRAM, PROGRAM_ID, TOKEN_2022, TOKEN_PROGRAM } from './constants'

const enc = new TextEncoder()
const find = (seeds: (Uint8Array | PublicKey)[], program: PublicKey) =>
  PublicKey.findProgramAddressSync(
    seeds.map((s) => (s instanceof PublicKey ? s.toBytes() : s)),
    program,
  )[0]

/** Settings account, written once at setup. */
export const configAddress = () => find([enc.encode('config')], PROGRAM_ID)
/** Holds no data: the owner of the Phoenix account and the signer of every call into it. */
export const vaultAuthority = (owner: PublicKey) => find([enc.encode('vault'), owner], PROGRAM_ID)
/** The vault's recorded state. */
export const vaultState = (owner: PublicKey) => find([enc.encode('state'), owner], PROGRAM_ID)
/** Stake number n of a vault. */
export const stakeAddress = (state: PublicKey, n: number) => find([enc.encode('stake'), state, u32le(n)], PROGRAM_ID)
/** Exists once a World outcome mint is linked to one of the vault's stakes. */
export const linkMarker = (state: PublicKey, mint: PublicKey) => find([enc.encode('link'), state, mint], PROGRAM_ID)
/** Phoenix trader account of an authority (first account, first sub-account). */
export const phoenixTrader = (authority: PublicKey) =>
  find([enc.encode('trader'), authority, new Uint8Array([0, 0])], PHOENIX_PROGRAM)
/** Phoenix account that holds the vault's stop order. */
export const conditionalOrders = (trader: PublicKey) => find([enc.encode('conditional_orders'), trader], PHOENIX_PROGRAM)
/** Associated Token-2022 account (outcome tokens and CASH). */
export const token2022Ata = (wallet: PublicKey, mint: PublicKey) =>
  PublicKey.findProgramAddressSync([wallet.toBytes(), TOKEN_2022.toBytes(), mint.toBytes()], ATA_PROGRAM)[0]
/** Associated account of the quote token. Its token program is read from the chain (the mint's owner). */
export const quoteAta = (wallet: PublicKey, mint: PublicKey, tokenProgram: PublicKey = TOKEN_PROGRAM) =>
  PublicKey.findProgramAddressSync([wallet.toBytes(), tokenProgram.toBytes(), mint.toBytes()], ATA_PROGRAM)[0]
