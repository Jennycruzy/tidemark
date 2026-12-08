import { VAULT_AT } from './state/vaultLayout'
import { Keypair, PublicKey, TransactionInstruction } from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import {
  CASH_MINT, CONFIG_AT, HAWKEYE_PROGRAM, PHOENIX_PROGRAM, PROGRAM_ID, TOKEN_2022,
  advanceFor, applyRefill, attach, configAddress, credit, decodeConfig, decodeMarketAccount, decodeStake, decodeVault, deposit, expectedWinnings,
  fundingAboveReserve, reserveTarget, fundingPerDay, hedge, hedgeAdjust, linkMarker, observe, openVault, phoenixTrader, pricingRate, rebalance, redemptionBps, stake, stakeAddress,
  stakeRoom, switchHedge, token2022Ata, vaultAuthority, vaultState, withdraw, withdrawWinnings, WITHDRAW_ALL, conditionalOrders, quoteAta,
  type Config,
} from './index'

const key = (n: number) => new PublicKey(new Uint8Array(32).fill(n))
const owner = key(200)

function configBytes(): Uint8Array {
  const d = new Uint8Array(CONFIG_AT.size)
  const v = new DataView(d.buffer)
  d[0] = 1
  d[2] = 1; d[3] = 1; d[4] = 1
  v.setUint16(6, 100, true); v.setUint16(8, 200, true)
  v.setBigUint64(16, 50_000_000n, true); v.setBigUint64(24, 100n, true); v.setBigUint64(32, 10_000_000n, true)
  const put = (at: number, n: number) => d.set(new Uint8Array(32).fill(n), at)
  put(72, 11); put(104, 12); put(136, 13); put(168, 14); put(200, 15); put(232, 16); put(264, 17); put(296, 18); put(328, 19)
  put(CONFIG_AT.venues, 20); put(CONFIG_AT.index, 21); put(CONFIG_AT.buffer, 22)
  v.setUint32(CONFIG_AT.assetId, 7, true)
  const u16 = (at: number, n: number) => v.setUint16(at, n, true)
  u16(CONFIG_AT.haircutBps, 5000); u16(CONFIG_AT.maxStakeBps, 500); u16(CONFIG_AT.minDays, 1); u16(CONFIG_AT.maxDays, 30); u16(CONFIG_AT.minReadings, 6)
  d[CONFIG_AT.paused] = 1; u16(CONFIG_AT.fundingAgeMinutes, 120); u16(CONFIG_AT.stopBps, 2500); u16(CONFIG_AT.minHealthBps, 15000); u16(CONFIG_AT.reserveBps, 50)
  put(CONFIG_AT.pauseKey, 30)
  return d
}

const c0 = () => decodeConfig(configBytes())
describe('settings account', () => {
  it('decodes the offsets the program writes', () => {
    expect(CONFIG_AT.size).toBe(932)
    expect(c0().reserveBps).toBe(50)
    const c = decodeConfig(configBytes())
    expect(c.haircutBps).toBe(5000)
    expect(c.maxStakeBps).toBe(500)
    expect([c.minDays, c.maxDays, c.minReadings]).toEqual([1, 30, 6])
    expect(c.paused).toBe(true)
    expect(c.assetId).toBe(7)
    expect(c.fundingAgeMinutes).toBe(120)
    expect(c.stopBps).toBe(2500)
    expect(c.minHealthBps).toBe(15000)
    expect(c.minDeposit).toBe(50_000_000n)
    expect(c.lotsLamports).toBe(10_000_000n)
    expect(c.quoteMint.equals(key(11))).toBe(true)
    expect(c.globalVault.equals(key(18))).toBe(true)
    expect(c.venues).toHaveLength(1)
    expect(c.index[0].equals(key(21))).toBe(true)
    expect(c.buffer[0].equals(key(22))).toBe(true)
    expect(c.pauseKey.equals(key(30))).toBe(true)
  })
  it('refuses other accounts', () => {
    expect(() => decodeConfig(new Uint8Array(10))).toThrow()
  })
})

function vaultBytes(len: number, head: number): Uint8Array {
  const d = new Uint8Array(VAULT_AT.size)
  const v = new DataView(d.buffer)
  d[0] = 2; d[2] = 2
  v.setUint16(4, len, true); v.setUint16(6, head, true)
  d.set(owner.toBytes(), 8); d.set(key(5).toBytes(), 40)
  v.setBigUint64(72, 6_660_000_000n, true)
  v.setBigInt64(80, 38_183_040n, true)
  v.setBigUint64(88, 1_000_000n, true)
  v.setBigInt64(96, 1_796_598_000n, true)
  v.setUint32(104, 3, true)
  v.setBigInt64(112, -5n, true)
  v.setBigUint64(120, 27_440_000n, true)
  v.setBigInt64(128, 1_790_000_000n, true)
  v.setBigUint64(136, 7_500_000n, true)
  for (let i = 0; i < 168; i++) {
    const at = 144 + i * 40
    v.setUint32(at, 1000 + i, true)
    v.setInt32(at + 4, -666, true)
    v.setBigInt64(at + 8, BigInt(i) * 10n, true)
    v.setBigInt64(at + 16, BigInt(i) * 100n, true)
    v.setBigInt64(at + 24, BigInt(i) * 7n, true)
    v.setUint32(at + 32, 900 + i, true)
  }
  return d
}

describe('vault account', () => {
  it('has the size the docs give', () => expect(vaultBytes(0, 0).length).toBe(7608))
  it('decodes the fields', () => {
    const v = decodeVault(vaultBytes(3, 3))
    expect(v.owner.equals(owner)).toBe(true)
    expect(v.trader.equals(key(5))).toBe(true)
    expect(v.hedge).toBe('off')
    expect(v.solLamports).toBe(6_660_000_000n)
    expect(v.earned).toBe(38_183_040n)
    expect(v.advanceOutstanding).toBe(1_000_000n)
    expect(v.stakeCount).toBe(3)
    expect(v.refillMark).toBe(-5n)
    expect(v.cashPending).toBe(27_440_000n)
    expect(v.lastSwitch).toBe(1_790_000_000)
    expect(v.reserve).toBe(7_500_000n)
    expect(v.readings.map((r) => r.timestamp)).toEqual([1000, 1001, 1002])
    expect(v.readings[2]).toEqual({ timestamp: 1002, baseLots: -666, quoteLots: 20n, fundingAccumulated: 200n, marketFunding: 14n, marketUpdated: 902 })
  })
  it('reads the ring oldest first after it wraps', () => {
    // 168 kept, next write at slot 5: the oldest is slot 5.
    const v = decodeVault(vaultBytes(168, 5))
    expect(v.readings).toHaveLength(168)
    expect(v.readings[0].timestamp).toBe(1005)
    expect(v.readings[162].timestamp).toBe(1167)
    expect(v.readings[163].timestamp).toBe(1000)
    expect(v.readings[167].timestamp).toBe(1004)
  })
})

describe('stake account', () => {
  it('decodes the fields', () => {
    const d = new Uint8Array(168)
    const v = new DataView(d.buffer)
    d[0] = 3; d[2] = 1
    v.setUint16(4, 30, true); v.setUint32(8, 2, true)
    d.set(key(9).toBytes(), 16)
    v.setBigUint64(48, 77n, true); v.setBigUint64(56, 11_810_000n, true); v.setBigUint64(64, 15_000n, true)
    v.setBigInt64(72, 1_796_000_000n, true); v.setBigUint64(80, 11_810_000n, true)
    d.set(key(1).toBytes(), 88); d.set(key(2).toBytes(), 120)
    v.setBigUint64(152, 27_440_000n, true); v.setBigUint64(160, 27_440_000n, true)
    const s = decodeStake(d)
    expect(s).toMatchObject({ status: 'linked', days: 30, n: 2, advanceLamports: 77n, advanceQuoteLots: 11_810_000n, indexPriceTicks: 15_000n, created: 1_796_000_000, refillTarget: 11_810_000n, winnings: 27_440_000n, amount: 27_440_000n })
    expect(s.mint.equals(key(1))).toBe(true)
    expect(s.market.equals(key(2))).toBe(true)
    d[2] = 2
    expect(decodeStake(d).status).toBe('credited')
  })
})

describe('World market account', () => {
  it('reads the program-test market read from mainnet', async () => {
    const world = (await import('../../fixtures/world.json')).default
    const m = decodeMarketAccount(Uint8Array.from(Buffer.from(world.data, 'base64')))
    expect(m.determinedAtSlot).toBe(0n)
    expect(redemptionBps(m, m.yesMint)! + redemptionBps(m, m.noMint)!).toBe(10_000)
    expect(redemptionBps(m, key(1))).toBeNull()
  })
})

describe('arithmetic', () => {
  it('prices funding per day over a window', () => {
    const pts: [number, bigint][] = [[0, 0n], [86_400, 1000n], [172_800, 3000n]]
    expect(fundingPerDay(pts, 168)).toBe(1500n)
    expect(fundingPerDay([[0, 0n]], 168)).toBeNull()
    // three days = 259,200 s window: only the last two points count in a 24 h window
    expect(fundingPerDay(pts, 24)).toBe(2000n)
  })
  it('takes the lower of the week and the three days', () => {
    // 10 days at 1000 a day, then 3 quiet days at 100 a day
    const pts: [number, bigint][] = []
    for (let d = 0; d <= 10; d++) pts.push([d * 86_400, BigInt(d) * 1000n])
    for (let d = 11; d <= 13; d++) pts.push([d * 86_400, 10_000n + BigInt(d - 10) * 100n])
    expect(fundingPerDay(pts, 168)).toBe(((10_300n - 6_000n) * 86_400n) / (7n * 86_400n))
    expect(pricingRate(pts)).toBe(100n)
  })
  it('prices an advance after the haircut', () => {
    expect(advanceFor(1_000_000n, 30, 5000)).toBe(15_000_000n)
    expect(advanceFor(0n, 30, 5000)).toBeNull()
    expect(advanceFor(-5n, 30, 5000)).toBeNull()
  })
  it('limits advances to a share of the deposit', () => {
    expect(stakeRoom(1_000_000_000n, 500, 20_000_000n)).toBe(30_000_000n)
    expect(stakeRoom(1_000_000_000n, 500, 90_000_000n)).toBe(0n)
  })
  it('refills only from funding beyond the mark', () => {
    expect(applyRefill(100n, 50n, 40n)).toEqual({ outstanding: 100n, mark: 50n })
    expect(applyRefill(100n, 50n, 80n)).toEqual({ outstanding: 70n, mark: 80n })
    expect(applyRefill(10n, 0n, 80n)).toEqual({ outstanding: 0n, mark: 80n })
  })
  it('sizes the hedge like the program', () => {
    expect(hedgeAdjust(0n, 5n)).toEqual({ kind: 'sell', lots: 5n })
    expect(hedgeAdjust(-3n, 5n)).toEqual({ kind: 'sell', lots: 2n })
    expect(hedgeAdjust(-5n, 5n).kind).toBe('nothing')
    expect(hedgeAdjust(-8n, 5n)).toEqual({ kind: 'buy', lots: 3n })
    expect(hedgeAdjust(4n, 5n).kind).toBe('nothing')
  })
  it('takes the first funding for the cost reserve, like the program tests', () => {
    expect(reserveTarget(1_500_000_000n, 50)).toBe(7_500_000n)
    expect(reserveTarget(1_500_000_000n, 0)).toBe(0n)
    expect(reserveTarget(-5n, 50)).toBe(0n)
    expect(fundingAboveReserve(7_000_000n, 7_500_000n)).toBe(0n)
    expect(fundingAboveReserve(7_500_000n, 7_500_000n)).toBe(0n)
    expect(fundingAboveReserve(9_000_000n, 7_500_000n)).toBe(1_500_000n)
    expect(fundingAboveReserve(-3n, 0n)).toBe(0n)
  })
  it('rounds winnings up like the program', () => {
    expect(expectedWinnings(27_440_000n, 10_000)).toBe(27_440_000n)
    expect(expectedWinnings(1n, 1)).toBe(1n)
    expect(expectedWinnings(10n, 0)).toBe(0n)
  })
})

describe('addresses', () => {
  it('derives from the seeds the program uses', () => {
    expect(configAddress().equals(PublicKey.findProgramAddressSync([Buffer.from('config')], PROGRAM_ID)[0])).toBe(true)
    const auth = vaultAuthority(owner)
    expect(PublicKey.isOnCurve(auth.toBytes())).toBe(false)
    expect(phoenixTrader(auth).equals(PublicKey.findProgramAddressSync([Buffer.from('trader'), auth.toBuffer(), Buffer.from([0, 0])], PHOENIX_PROGRAM)[0])).toBe(true)
    const st = vaultState(owner)
    const n = stakeAddress(st, 258)
    expect(n.equals(PublicKey.findProgramAddressSync([Buffer.from('stake'), st.toBuffer(), Buffer.from([2, 1, 0, 0])], PROGRAM_ID)[0])).toBe(true)
  })
})

const cfg: Config = decodeConfig(configBytes())
const flags = (ix: TransactionInstruction) => ix.keys.map((k) => (k.isSigner ? 'S' : '') + (k.isWritable ? 'W' : 'R'))
const phxBlockLen = 13 + 1 + 1

describe('instructions', () => {
  const auth = vaultAuthority(owner)
  const state = vaultState(owner)
  const trader = phoenixTrader(auth)

  it('open_vault: ten accounts, no data', () => {
    const ix = openVault(owner, cfg)
    expect([...ix.data]).toEqual([1])
    expect(ix.keys.map((k) => k.pubkey.toBase58())).toEqual(
      [owner, state, auth, configAddress(), trader, new PublicKey('11111111111111111111111111111111'), PHOENIX_PROGRAM, cfg.logAuthority, cfg.globalConfig, conditionalOrders(trader)].map((k) => k.toBase58()),
    )
    expect(flags(ix)).toEqual(['SW', 'W', 'W', 'R', 'R', 'R', 'R', 'R', 'R', 'W'])
  })
  it('deposit: tag 2 then lamports little-endian', () => {
    const ix = deposit(owner, cfg, 1_000_000_000n)
    expect([...ix.data]).toEqual([2, 0, 202, 154, 59, 0, 0, 0, 0])
    expect(ix.keys).toHaveLength(4 + phxBlockLen)
    expect(ix.keys[0].isSigner).toBe(true)
    expect(ix.keys[4].pubkey.equals(PHOENIX_PROGRAM)).toBe(true)
    expect(ix.keys[8].pubkey.equals(trader)).toBe(true)
    expect(ix.keys[16].pubkey.equals(HAWKEYE_PROGRAM)).toBe(true)
  })
  it('hedge and observe take no data; hedge ends with the stop account', () => {
    for (const [ix, tag] of [[hedge(owner, cfg), 3], [observe(owner, cfg), 4]] as const) {
      expect([...ix.data]).toEqual([tag])
      expect(ix.keys.some((k) => k.isSigner)).toBe(false)
    }
    expect(hedge(owner, cfg).keys.at(-1)!.pubkey.equals(conditionalOrders(trader))).toBe(true)
    expect(observe(owner, cfg).keys).toHaveLength(3 + phxBlockLen)
  })
  it('switch: vault quote account after config, the stop account, then the route', () => {
    const plain = switchHedge(owner, cfg)
    expect([...plain.data]).toEqual([7])
    expect(plain.keys).toHaveLength(4 + phxBlockLen + 1)
    expect(plain.keys[3].pubkey.equals(quoteAta(auth, cfg.quoteMint))).toBe(true)
    expect(plain.keys[4].pubkey.equals(PHOENIX_PROGRAM)).toBe(true)
    expect(plain.keys.at(-1)!.pubkey.equals(conditionalOrders(trader))).toBe(true)
    const route = { data: Uint8Array.of(1, 0, 0, 0), accounts: [{ pubkey: key(88), isSigner: false, isWritable: true }] }
    const routed = switchHedge(owner, cfg, route)
    expect([...routed.data]).toEqual([7, 1, 0, 0, 0])
    expect(routed.keys.at(-1)!.pubkey.equals(key(88))).toBe(true)
    expect(routed.keys.at(-2)!.pubkey.equals(conditionalOrders(trader))).toBe(true)
  })
  it('withdraw: tag 5, amount, then the route if there is one', () => {
    expect([...withdraw(owner, cfg, WITHDRAW_ALL).data]).toEqual([5, 255, 255, 255, 255, 255, 255, 255, 255])
    const route = { data: Uint8Array.of(1, 0, 0, 0), accounts: [{ pubkey: key(77), isSigner: false, isWritable: true }] }
    const ix = withdraw(owner, cfg, 5n, route)
    expect([...ix.data]).toEqual([5, 5, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0])
    expect(ix.keys).toHaveLength(6 + phxBlockLen + 1)
    expect(ix.keys[4].pubkey.equals(quoteAta(owner, cfg.quoteMint))).toBe(true)
    expect(ix.keys[5].pubkey.equals(quoteAta(auth, cfg.quoteMint))).toBe(true)
    expect(ix.keys.at(-1)!.pubkey.equals(key(77))).toBe(true)
  })
  it('stake: tag 6 then days; stake and quote accounts sit before the Phoenix block', () => {
    const ix = stake(owner, cfg, 4, 30)
    expect([...ix.data]).toEqual([6, 30, 0])
    expect(ix.keys[4].pubkey.equals(stakeAddress(state, 4))).toBe(true)
    expect(ix.keys[5].pubkey.equals(quoteAta(auth, cfg.quoteMint))).toBe(true)
    expect(ix.keys[6].pubkey.equals(PHOENIX_PROGRAM)).toBe(true)
    expect(ix.keys).toHaveLength(6 + phxBlockLen)
    expect(flags(ix).slice(0, 6)).toEqual(['SW', 'W', 'W', 'R', 'W', 'W'])
  })
  it('attach: thirteen accounts, no data, link marker last', () => {
    const market = key(60), mint = key(61)
    const ix = attach(owner, 0, market, mint)
    expect([...ix.data]).toEqual([9])
    expect(ix.keys).toHaveLength(13)
    expect(ix.keys[6].pubkey.equals(token2022Ata(auth, mint))).toBe(true)
    expect(ix.keys[8].pubkey.equals(token2022Ata(auth, CASH_MINT))).toBe(true)
    expect(ix.keys[9].pubkey.equals(TOKEN_2022)).toBe(true)
    expect(ix.keys[12].pubkey.equals(linkMarker(state, mint))).toBe(true)
    expect(flags(ix)).toEqual(['SW', 'R', 'R', 'W', 'R', 'R', 'R', 'R', 'W', 'R', 'R', 'R', 'W'])
  })
  it('credit: six accounts, no signer', () => {
    const ix = credit(owner, 1, key(60), key(61))
    expect([...ix.data]).toEqual([10])
    expect(flags(ix)).toEqual(['W', 'R', 'W', 'R', 'R', 'R'])
  })
  it('withdraw_winnings: tag 11, amount, seven accounts', () => {
    expect([...withdrawWinnings(owner).data]).toEqual([11, 255, 255, 255, 255, 255, 255, 255, 255])
    const ix = withdrawWinnings(owner, 27_440_000n)
    expect([...ix.data]).toEqual([11, 0x80, 0xb3, 0xa2, 0x01, 0, 0, 0, 0])
    expect(flags(ix)).toEqual(['SR', 'W', 'R', 'W', 'W', 'R', 'R'])
    expect(ix.keys[4].pubkey.equals(token2022Ata(owner, CASH_MINT))).toBe(true)
  })
  it('rebalance: tag 12, vault quote account after config', () => {
    const ix = rebalance(owner, cfg)
    expect([...ix.data]).toEqual([12])
    expect(ix.keys[3].pubkey.equals(quoteAta(auth, cfg.quoteMint))).toBe(true)
    expect(ix.keys).toHaveLength(4 + phxBlockLen)
  })
  it('the generated keypair import works (sanity for tests that sign)', () => {
    expect(Keypair.generate().publicKey.toBytes()).toHaveLength(32)
  })
})
