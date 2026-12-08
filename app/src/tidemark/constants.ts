import { PublicKey } from '@solana/web3.js'

/** The Tidemark program. VITE_PROGRAM_ID points a build at a different deployment; the default is the one in the repository. */
export const PROGRAM_ID = new PublicKey(import.meta.env?.VITE_PROGRAM_ID || 'xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57')
export const PHOENIX_PROGRAM = new PublicKey('EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih')
export const HAWKEYE_PROGRAM = new PublicKey('RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj')
export const SYSTEM_PROGRAM = new PublicKey('11111111111111111111111111111111')
export const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
export const TOKEN_2022 = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
export const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
export const WORLD_PROGRAM = new PublicKey('prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM')
export const WORLD_AUTHORITY = new PublicKey('DDucv2DeUsTsg1rfAcWAnUSUVpqfdHEzxX66ARB2JYVg')
export const CASH_MINT = new PublicKey('CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH')

/** First byte of every instruction's data. */
export const TAG = {
  initConfig: 0,
  openVault: 1,
  deposit: 2,
  hedge: 3,
  observe: 4,
  withdraw: 5,
  stake: 6,
  switch: 7,
  pauseNewStakes: 8,
  attach: 9,
  credit: 10,
  withdrawWinnings: 11,
  rebalance: 12,
} as const

export const LAMPORTS_PER_SOL = 1_000_000_000
/** One hedge lot is 0.01 SOL. */
export const LAMPORTS_PER_LOT = 10_000_000n
/** Quote lots are millionths of a dollar. */
export const QUOTE_LOTS_PER_USD = 1_000_000
/** u64 maximum: "everything" in withdraw and withdraw_winnings. */
export const U64_MAX = 0xffff_ffff_ffff_ffffn
export { RING_CAPACITY, READING_SIZE } from './state/vaultLayout'
