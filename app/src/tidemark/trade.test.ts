import { Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { buildRegisterInstructions, compileRegister, confirmSignature, isTraderRegistered, orderParams, partialSign, phoenixTrader, sendRegister, sendSigned, vaultAuthority } from './index'
import { fromBase64, toBase64 } from './bytes'

const sample = JSON.parse(readFileSync(new URL('../../../programs/tidemark/tests/fixtures/phoenix/build_register_ixs.json', import.meta.url), 'utf8'))
const owner = Keypair.generate().publicKey
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('Phoenix setup', () => {
  it('asks Phoenix to register the vault authority with the user as fee payer', async () => {
    const authority = vaultAuthority(owner)
    let seen: { url: string; body: unknown } | undefined
    const fakeFetch = (async (url: string, init: RequestInit) => {
      seen = { url, body: JSON.parse(init.body as string) }
      return json({ ...sample, traderPda: phoenixTrader(authority).toBase58() })
    }) as unknown as typeof fetch
    const { instructions, response } = await buildRegisterInstructions(owner, owner, fakeFetch)
    expect(seen!.url).toBe('https://perp-api.phoenix.trade/v1/exchange/build-register-ixs')
    expect(seen!.body).toEqual({ traderAuthority: authority.toBase58(), txFeePayer: owner.toBase58() })
    expect(instructions).toHaveLength(2)
    expect([...instructions[0].data.subarray(0, 8)]).toEqual([75, 243, 224, 167, 1, 5, 51, 32])
    expect(response.includeRegisterTrader).toBe(true)
    expect(instructions[1].keys.some((k) => k.isSigner)).toBe(true)
  })
  it('refuses a reply for another account', async () => {
    const fakeFetch = (async () => json(sample)) as unknown as typeof fetch
    await expect(buildRegisterInstructions(owner, owner, fakeFetch)).rejects.toThrow(/different account/)
  })
  it('compiles with the user as fee payer and posts the signed bytes', async () => {
    const authority = vaultAuthority(owner)
    const payer = Keypair.generate()
    const { instructions } = await buildRegisterInstructions(payer.publicKey, payer.publicKey, (async () => json({ ...sample, traderPda: phoenixTrader(vaultAuthority(payer.publicKey)).toBase58() })) as unknown as typeof fetch)
    const tx = compileRegister(payer.publicKey, instructions, '11111111111111111111111111111111')
    expect(tx.message.staticAccountKeys[0].equals(payer.publicKey)).toBe(true)
    tx.sign([payer])
    let body: { transaction: string; traderAuthority: string; txFeePayer: string; maxPositions: number } | undefined
    const sig = await sendRegister(payer.publicKey, payer.publicKey, tx, 128, (async (url: string, init: RequestInit) => {
      expect(url).toBe('https://perp-api.phoenix.trade/v1/exchange/send-register-ixs')
      body = JSON.parse(init.body as string)
      return json({ signature: 'abc' })
    }) as unknown as typeof fetch)
    expect(sig).toBe('abc')
    expect(body!.traderAuthority).toBe(vaultAuthority(payer.publicKey).toBase58())
    expect(body!.maxPositions).toBe(128)
    expect(VersionedTransaction.deserialize(fromBase64(body!.transaction)).signatures).toHaveLength(tx.signatures.length)
    expect(authority).toBeDefined()
  })
  it('detects an account that already exists', async () => {
    expect(await isTraderRegistered({ getAccountInfo: async () => ({}) as never }, owner)).toBe(true)
    expect(await isTraderRegistered({ getAccountInfo: async () => null }, owner)).toBe(false)
  })
})

describe('World purchase', () => {
  it('builds the order query as the proxy expects', () => {
    const p = orderParams({ outputMint: owner, lamports: 100_000_000n, user: owner, destination: owner })
    expect(Object.fromEntries(p)).toEqual({
      inputMint: 'So11111111111111111111111111111111111111112',
      outputMint: owner.toBase58(),
      amount: '100000000',
      userPublicKey: owner.toBase58(),
      destinationTokenAccount: owner.toBase58(),
      transactionVersion: 'v0',
    })
  })
  it('signs its own slot and leaves the one it does not hold empty', async () => {
    const user = Keypair.generate()
    const lander = Keypair.generate()
    const message = new TransactionMessage({
      payerKey: lander.publicKey,
      recentBlockhash: '11111111111111111111111111111111',
      instructions: [SystemProgram.transfer({ fromPubkey: user.publicKey, toPubkey: lander.publicKey, lamports: 1 })],
    }).compileToV0Message()
    const order = new VersionedTransaction(message)
    const wire = toBase64(order.serialize())
    const out = await partialSign(wire, async (tx) => {
      tx.sign([user])
      return tx
    })
    const back = VersionedTransaction.deserialize(fromBase64(out))
    expect(back.signatures).toHaveLength(2)
    const userSlot = back.message.staticAccountKeys.findIndex((k) => k.equals(user.publicKey))
    const landerSlot = back.message.staticAccountKeys.findIndex((k) => k.equals(lander.publicKey))
    expect(back.signatures[userSlot].some((b) => b !== 0)).toBe(true)
    expect(back.signatures[landerSlot].every((b) => b === 0)).toBe(true)
  })
  it('posts the transaction and reads the signature from the reply', async () => {
    const ok = (async (_u: string, init: RequestInit) => {
      expect(JSON.parse(init.body as string)).toEqual({ transaction: 'AAA' })
      return json({ jsonrpc: '2.0', result: 'sig1' })
    }) as unknown as typeof fetch
    expect(await sendSigned('/api', 'AAA', ok)).toBe('sig1')
    await expect(sendSigned('/api', 'AAA', (async () => json({ error: { message: 'bad' } })) as unknown as typeof fetch)).rejects.toThrow('bad')
    await expect(sendSigned('/api', 'AAA', (async () => json({}, 451)) as unknown as typeof fetch)).rejects.toThrow(/country/)
  })
  it('stops waiting when the block height passes the limit', async () => {
    const wait = async () => {}
    let polls = 0
    const conn = { getSignatureStatuses: async () => ({ value: [++polls > 2 ? { err: null, confirmationStatus: 'confirmed' } : null] }), getBlockHeight: async () => 10 }
    expect(await confirmSignature(conn, 's', 100, wait)).toBe('confirmed')
    const late = { getSignatureStatuses: async () => ({ value: [null] }), getBlockHeight: async () => 101 }
    await expect(confirmSignature(late, 's', 100, wait)).rejects.toThrow(/expired/)
    const failed = { getSignatureStatuses: async () => ({ value: [{ err: {} }] }), getBlockHeight: async () => 1 }
    await expect(confirmSignature(failed, 's', 100, wait)).rejects.toThrow(/failed/)
    expect(PublicKey).toBeDefined()
  })
})
