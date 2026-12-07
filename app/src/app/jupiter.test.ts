import { AddressLookupTableAccount, PublicKey, SystemProgram } from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import fixtureFile from '../../fixtures/jupiter-usdc-sol.json'
import vaultFile from '../../fixtures/vault.json'
import { fixtureConfig } from '../data/fixture'
import { deposit, PROGRAM_ID } from '../tidemark'
import { composeSwapAnd, fetchQuote, fetchSwapInstructions, guaranteedOut, JUPITER_API, swapInstructionList, USDC_MINT, SOL_MINT, type JupiterQuote, type SwapInstructions } from './jupiter'

const quote = fixtureFile.quote as unknown as JupiterQuote
const instr = fixtureFile.instructions as unknown as SwapInstructions & { addressesByLookupTableAddress: Record<string, string[]> }
const owner = new PublicKey(vaultFile.owner)
const cfg = fixtureConfig()
const tables = Object.entries(instr.addressesByLookupTableAddress).map(
  ([key, addresses]) => new AddressLookupTableAccount({ key: new PublicKey(key), state: { deactivationSlot: 0xffff_ffff_ffff_ffffn, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: addresses.map((a) => new PublicKey(a)) } }),
)
const blockhash = '11111111111111111111111111111111'

describe('USDC deposit through Jupiter', () => {
  it('deposits exactly the least SOL the swap guarantees', () => {
    const lamports = guaranteedOut(quote)
    expect(lamports).toBe(166_956_105n)
    expect(lamports).toBeLessThanOrEqual(BigInt(quote.outAmount))
    const ix = deposit(owner, cfg, lamports)
    expect(ix.programId.equals(PROGRAM_ID)).toBe(true)
    expect(Buffer.from(ix.data).readBigUInt64LE(1)).toBe(166_956_105n)
  })
  it('puts the swap and the deposit in one transaction when it fits', () => {
    const c = composeSwapAnd(owner, instr, tables, blockhash, deposit(owner, cfg, guaranteedOut(quote)))
    if (c.single) {
      expect(c.transactions).toHaveLength(1)
      const programs = c.transactions[0].message.staticAccountKeys
      expect(programs.some((k) => k.equals(PROGRAM_ID))).toBe(true)
    } else {
      expect(c.transactions).toHaveLength(2)
    }
    for (const t of c.transactions) expect(t.serialize().length).toBeLessThanOrEqual(1232)
  })
  it('falls back to two transactions, swap first, when the size limit is hit', () => {
    const c = composeSwapAnd(owner, instr, tables, blockhash, deposit(owner, cfg, guaranteedOut(quote)), 300)
    expect(c.single).toBe(false)
    expect(c.transactions).toHaveLength(2)
    const second = c.transactions[1].message
    const programIds = second.compiledInstructions.map((i) => second.staticAccountKeys[i.programIdIndex].toBase58())
    expect(programIds).toEqual([PROGRAM_ID.toBase58()])
    const first = c.transactions[0].message
    expect(first.compiledInstructions.length).toBe(swapInstructionList(instr).length)
  })
  it('is only the swap when there is nothing to follow it', () => {
    const c = composeSwapAnd(owner, instr, tables, blockhash)
    expect(c.single).toBe(true)
    expect(c.transactions).toHaveLength(1)
    expect(SystemProgram.programId).toBeDefined()
  })
  it('asks Jupiter for the quote and the instructions with the user as swapper', async () => {
    const calls: { url: string; body?: unknown }[] = []
    const fake = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(init.body as string) : undefined })
      return new Response(JSON.stringify(url.includes('swap-instructions') ? instr : quote), { status: 200 })
    }) as unknown as typeof fetch
    const q = await fetchQuote(USDC_MINT, SOL_MINT, 10_000_000n, 50, fake)
    expect(q.otherAmountThreshold).toBe('166956105')
    expect(calls[0].url.startsWith(`${JUPITER_API}/quote?`)).toBe(true)
    expect(new URL(calls[0].url).searchParams.get('slippageBps')).toBe('50')
    await fetchSwapInstructions(q, owner, fake)
    expect(calls[1].body).toMatchObject({ userPublicKey: owner.toBase58(), wrapAndUnwrapSol: true })
    await expect(fetchQuote(USDC_MINT, SOL_MINT, 1n, 50, (async () => new Response('{}', { status: 400 })) as unknown as typeof fetch)).rejects.toThrow()
  })
})
