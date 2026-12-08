import { PublicKey } from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import { creditIx, observeIx, rebalanceIx, switchIx } from '@keeper/instructions'
import { decodeConfig as keeperConfig } from '@keeper/layout'
import accounts from './fixtures/accounts.json'
import { fromBase64 } from './bytes'
import { credit, decodeConfig, observe, PROGRAM_ID, phoenixTrader, rebalance, stakeAddress, switchHedge, vaultAuthority, vaultState } from './index'

// The keeper builds the same instructions for the same program. Any difference in account order,
// flags or data between its builders and the app's is a bug in one of them.

const configBytes = fromBase64(accounts.config)
const app = decodeConfig(configBytes)
const keeper = keeperConfig(configBytes)
const owner = new PublicKey(accounts.cases[0].expected.owner)
const trader = phoenixTrader(vaultAuthority(owner))
const ctx = { programId: PROGRAM_ID, owner, cfg: keeper, trader }

const shape = (ix: { programId: PublicKey; keys: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[]; data: Uint8Array | Buffer }) => ({
  program: ix.programId.toBase58(),
  keys: ix.keys.map((k) => `${k.pubkey.toBase58()}${k.isSigner ? ' S' : ''}${k.isWritable ? ' W' : ''}`),
  data: Buffer.from(ix.data).toString('hex'),
})

describe('instruction builders agree with the keeper’s', () => {
  it('observe', () => expect(shape(observe(owner, app))).toEqual(shape(observeIx(ctx))))
  it('switch, with and without a route', () => {
    expect(shape(switchHedge(owner, app))).toEqual(shape(switchIx(ctx, new Uint8Array(), [])))
    const meta = { pubkey: accounts.cases[0].expected.owner, isSigner: false, isWritable: true }
    const bytes = Uint8Array.of(1, 0, 0, 0, 9)
    expect(shape(switchHedge(owner, app, { data: bytes, accounts: [{ pubkey: new PublicKey(meta.pubkey), isSigner: false, isWritable: true }] }))).toEqual(shape(switchIx(ctx, bytes, [meta])))
  })
  it('rebalance, with and without a route', () => {
    expect(shape(rebalance(owner, app))).toEqual(shape(rebalanceIx(ctx)))
    const meta = { pubkey: accounts.cases[0].expected.trader, isSigner: false, isWritable: false }
    const bytes = Uint8Array.of(2, 0, 0, 0, 7)
    expect(shape(rebalance(owner, app, { data: bytes, accounts: [{ pubkey: new PublicKey(meta.pubkey), isSigner: false, isWritable: false }] }))).toEqual(shape(rebalanceIx(ctx, bytes, [meta])))
  })
  it('credit', () => {
    const stake = stakeAddress(vaultState(owner), 0)
    const market = new PublicKey(accounts.expectedConfig.orderbook)
    const mint = new PublicKey(accounts.expectedConfig.spline)
    expect(shape(credit(owner, 0, market, mint))).toEqual(shape(creditIx(ctx, stake, market, mint)))
  })
})
