import type { PublicKey } from '@solana/web3.js'
import type { Config, Stake, Vault, WorldMarketAccount } from '../tidemark'

/** A World market as the screens show it. */
export interface WorldMarket {
  ticker: string
  eventTitle: string
  title: string
  yesLabel: string
  noLabel: string
  /** The series the market belongs to, used as the league filter. */
  league: string | null
  category: string | null
  /** Unix seconds. */
  closeTime: number | null
  /** The market's on-chain account, needed to attach a position. */
  address: string | null
  yesMint: string
  noMint: string
  /** Best price to buy, in dollars for a share that pays one dollar. Null when there is no quote. */
  yesPrice: number | null
  noPrice: number | null
  /** The side World decided for, once the market is final. Null until then. */
  result: 'yes' | 'no' | null
}

export interface StakeRow {
  address: PublicKey
  stake: Stake
  /** Transaction signatures that touched the stake, oldest first. */
  signatures: string[]
  /** The linked market's chain state, once a position is attached. */
  market: WorldMarketAccount | null
}

export interface VaultSnapshot {
  /** Null until the owner opens a vault. */
  vault: Vault | null
  /** Whether the Phoenix account the vault needs exists. */
  traderRegistered: boolean
  stakes: StakeRow[]
  /** Wallet balance in lamports. */
  walletLamports: bigint
}

export interface MarketQuery {
  q?: string
  league?: string
}

/** Everything the screens read. Writes go through the wallet, not through here. */
export interface DataSource {
  kind: 'live' | 'fixture'
  /** Unix seconds. */
  now(): number
  getConfig(): Promise<Config>
  getSnapshot(owner: PublicKey): Promise<VaultSnapshot>
  /** Dollars per SOL, or null when the price cannot be read. */
  getSolUsd(): Promise<number | null>
  /** Null when it cannot be told. */
  getEligibility(): Promise<boolean | null>
  getMarkets(query: MarketQuery): Promise<WorldMarket[]>
  /** The market an outcome mint belongs to, whatever state it is in. Null when it cannot be found. */
  getMarketByMint(mint: string): Promise<WorldMarket | null>
  getSlot(): Promise<bigint>
}
