import { PublicKey } from '@solana/web3.js'
import { decodeConfig, decodeMarketAccount, decodeStake, decodeVault, CONFIG_AT, type Config } from '../tidemark'
import { fromBase64 } from '../tidemark/bytes'
import configFile from '../../fixtures/config.json'
import vaultFile from '../../fixtures/vault.json'
import worldFile from '../../fixtures/world.json'
import type { DataSource, VaultSnapshot, WorldMarket } from './types'

/** Builds the settings account bytes from fixtures/config.json, the way the program lays them out. */
export function fixtureConfig(): Config {
  const f = configFile
  const d = new Uint8Array(CONFIG_AT.size)
  const v = new DataView(d.buffer)
  const s = f.settings
  d[0] = 1
  d[2] = 1; d[3] = 1; d[4] = 1
  v.setUint16(CONFIG_AT.toleranceBps, s.toleranceBps, true)
  v.setUint16(CONFIG_AT.bandBps, s.bandBps, true)
  v.setBigUint64(CONFIG_AT.minDeposit, BigInt(s.minDeposit), true)
  v.setBigUint64(CONFIG_AT.tickSize, BigInt(f.tickSize), true)
  v.setBigUint64(CONFIG_AT.lotsLamports, BigInt(f.lotsLamports), true)
  const put = (at: number, base58: string) => d.set(new PublicKey(base58).toBytes(), at)
  put(CONFIG_AT.quoteMint, f.pins.quoteMint)
  put(CONFIG_AT.perpAssetMap, f.pins.perpAssetMap)
  put(CONFIG_AT.orderbook, f.pins.orderbook)
  put(CONFIG_AT.spline, f.pins.spline)
  put(CONFIG_AT.withdrawQueue, f.pins.withdrawQueue)
  put(CONFIG_AT.globalConfig, f.globalConfig)
  put(CONFIG_AT.logAuthority, f.logAuthority)
  put(CONFIG_AT.globalVault, f.pins.globalVault)
  put(CONFIG_AT.nativeSolAuthority, f.pins.nativeSolAuthority)
  put(CONFIG_AT.venues, f.pins.venue)
  put(CONFIG_AT.index, f.pins.index0)
  put(CONFIG_AT.buffer, f.pins.buffer0)
  put(CONFIG_AT.pauseKey, f.pins.pauseKey)
  v.setUint32(CONFIG_AT.assetId, s.assetId, true)
  const u16 = (at: number, n: number) => v.setUint16(at, n, true)
  u16(CONFIG_AT.haircutBps, s.haircutBps); u16(CONFIG_AT.maxStakeBps, s.maxStakeBps)
  u16(CONFIG_AT.minDays, s.minDays); u16(CONFIG_AT.maxDays, s.maxDays); u16(CONFIG_AT.minReadings, s.minReadings)
  u16(CONFIG_AT.fundingAgeMinutes, s.fundingAgeMinutes); u16(CONFIG_AT.stopBps, s.stopBps); u16(CONFIG_AT.minHealthBps, s.minHealthBps); u16(CONFIG_AT.reserveBps, s.reserveBps)
  return decodeConfig(d)
}

export const fixtureOwner = () => new PublicKey(vaultFile.owner)

/** Local development and tests only. Never reachable from a production build. */
export function createFixtureSource(): DataSource {
  const now = vaultFile.now
  const world = decodeMarketAccount(fromBase64(worldFile.data))
  const market: WorldMarket = {
    ticker: worldFile.pubkey,
    eventTitle: 'Open market read from the chain',
    title: 'Open market read from the chain',
    yesLabel: 'Yes',
    noLabel: 'No',
    league: null,
    category: null,
    closeTime: null,
    address: worldFile.pubkey,
    yesMint: world.yesMint.toBase58(),
    noMint: world.noMint.toBase58(),
    yesPrice: 0.54,
    noPrice: 0.47,
    result: null,
  }
  return {
    kind: 'fixture',
    now: () => now,
    getConfig: async () => fixtureConfig(),
    getSnapshot: async (): Promise<VaultSnapshot> => ({
      // ?hedge=off previews the dollar state: no SOL, the deposit held as the quote balance
      vault: (() => {
        const v = decodeVault(fromBase64(vaultFile.state))
        const q = typeof location !== 'undefined' ? location.search : ''
        // Query switches for looking at each blocked state with fixture data
        if (q.includes('hedge=off')) return { ...v, hedge: 'off' as const, solLamports: 0n }
        if (q.includes('reserve=open')) return { ...v, reserve: v.earned + 5_000_000n }
        if (q.includes('readings=few')) return { ...v, readings: v.readings.slice(-3) }
        return v
      })(),
      traderRegistered: true,
      walletLamports: 0n,
      stakes: vaultFile.stakes.map((s, i) => ({
        address: new PublicKey(new Uint8Array(32).fill(i + 1)),
        stake: decodeStake(fromBase64(s)),
        signatures: [],
        market: null,
      })),
    }),
    getSolUsd: async () => vaultFile.solUsd,
    getEligibility: async () => !(typeof location !== 'undefined' && location.search.includes('country=blocked')),
    getMarkets: async (q) => (q.q && !market.title.toLowerCase().includes(q.q.toLowerCase()) ? [] : [market]),
    getMarketByMint: async (mint) => (mint === market.yesMint || mint === market.noMint ? market : null),
    getSlot: async () => 0n,
  }
}
