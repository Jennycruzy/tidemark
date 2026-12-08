import { describe, expect, it } from 'vitest'
import { PROGRAM_ID, vaultState } from '../tidemark'
import { keepOwner, WATCHED_OWNER, watchedOwner, watchLinks } from './watch'

describe('watching a vault without a wallet', () => {
  it('watches the default owner unless the link names another', () => {
    expect(watchedOwner('').toBase58()).toBe('BampRqraxoMx2TPEBRkKSLrLDw7CmcvQtwbM1S3sXVUU')
    expect(watchedOwner('?owner=11111111111111111111111111111111').toBase58()).toBe('11111111111111111111111111111111')
    expect(watchedOwner('?owner=not-an-address').equals(WATCHED_OWNER)).toBe(true)
    expect(watchedOwner('?owner=').equals(WATCHED_OWNER)).toBe(true)
  })
  it('carries a named owner across tabs and nothing else', () => {
    expect(keepOwner('?stake=2&owner=abc')).toBe('?owner=abc')
    expect(keepOwner('?stake=2')).toBe('')
  })
  it('links to the vault account the app derives and to the program', () => {
    const l = watchLinks(WATCHED_OWNER)
    expect(l.vault).toBe(`https://solscan.io/account/${vaultState(WATCHED_OWNER).toBase58()}`)
    expect(l.program).toBe(`https://solscan.io/account/${PROGRAM_ID.toBase58()}`)
  })
})
