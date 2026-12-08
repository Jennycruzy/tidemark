import { Connection, PublicKey } from '@solana/web3.js'
import {
  configAddress, decodeConfig, decodeMarketAccount, decodeStake, decodeVault, isTraderRegistered, phoenixTrader, stakeAddress, vaultAuthority, vaultState,
  type Config, type WorldMarketAccount,
} from '../tidemark'
import type { DataSource, MarketQuery, StakeRow, VaultSnapshot, WorldMarket } from './types'
import { listMarkets, parseMarket } from './world'

const PHOENIX_API = 'https://perp-api.phoenix.trade'

export function createLiveSource(rpcUrl: string, apiBase: string, connection = new Connection(rpcUrl, 'confirmed')): DataSource & { connection: Connection } {
  let config: Promise<Config> | undefined
  return {
    kind: 'live',
    connection,
    now: () => Math.floor(Date.now() / 1000),
    getConfig() {
      config ??= connection.getAccountInfo(configAddress()).then(async (a) => {
        if (!a) throw new Error('Tidemark has not been set up on this network yet.')
        const cfg = decodeConfig(a.data)
        // The quote token's program is whatever owns its mint; do not assume it.
        const mint = await connection.getAccountInfo(cfg.quoteMint)
        if (!mint) throw new Error('The quote token could not be found on this network.')
        return { ...cfg, quoteTokenProgram: mint.owner }
      })
      config.catch(() => (config = undefined))
      return config
    },
    async getSnapshot(owner: PublicKey): Promise<VaultSnapshot> {
      const [stateInfo, walletLamports, traderRegistered] = await Promise.all([
        connection.getAccountInfo(vaultState(owner)),
        connection.getBalance(owner),
        isTraderRegistered(connection, owner),
      ])
      if (!stateInfo) return { vault: null, traderRegistered, stakes: [], walletLamports: BigInt(walletLamports) }
      const vault = decodeVault(stateInfo.data)
      const addresses = Array.from({ length: vault.stakeCount }, (_, n) => stakeAddress(vaultState(owner), n))
      const infos = addresses.length ? await connection.getMultipleAccountsInfo(addresses) : []
      const stakes: StakeRow[] = []
      for (let i = 0; i < infos.length; i++) {
        const info = infos[i]
        if (!info) continue
        const stake = decodeStake(info.data)
        let market: WorldMarketAccount | null = null
        if (stake.status !== 'open') {
          const m = await connection.getAccountInfo(stake.market).catch(() => null)
          try {
            market = m ? decodeMarketAccount(m.data) : null
          } catch {
            market = null
          }
        }
        const sigs = await connection.getSignaturesForAddress(addresses[i], { limit: 25 }).catch(() => [])
        stakes.push({ address: addresses[i], stake, market, signatures: sigs.map((s) => s.signature).reverse() })
      }
      return { vault, traderRegistered, stakes, walletLamports: BigInt(walletLamports) }
    },
    async getSolUsd() {
      try {
        const res = await fetch(`${PHOENIX_API}/v1/market/SOL/mark-price`)
        const body = await res.json()
        const p = body?.markPrice?.price
        return typeof p === 'number' && p > 0 ? p : null
      } catch {
        return null
      }
    },
    async getEligibility() {
      try {
        const res = await fetch(`${apiBase}/world/eligibility`)
        const body = await res.json()
        if (typeof body === 'boolean') return body
        return typeof body?.eligible === 'boolean' ? body.eligible : null
      } catch {
        return null
      }
    },
    async getMarkets(query: MarketQuery): Promise<WorldMarket[]> {
      return listMarkets(async (params) => {
        const res = await fetch(`${apiBase}/world/events?${new URLSearchParams(params)}`)
        if (!res.ok) throw new Error(`The market list is not available (${res.status})`)
        return res.json()
      }, query)
    },
    async getMarketByMint(mint: string): Promise<WorldMarket | null> {
      try {
        const res = await fetch(`${apiBase}/world/market?mint=${encodeURIComponent(mint)}`)
        return res.ok ? parseMarket(await res.json()) : null
      } catch {
        return null
      }
    },
    async getSlot() {
      return BigInt(await connection.getSlot())
    },
  }
}

export { phoenixTrader, vaultAuthority }
