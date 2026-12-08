import { describe, expect, it } from 'vitest'
import { resultText, stakeMarketText } from './stakeMarket'

const LEDGER = '7j8uGgydt6LfvjDCMZYibaJp9CXYqjxpS5QB2pLDEXNz'
const hourly = { title: 'SOL price up in next 60 mins?', yesLabel: 'Price to beat: $60.05', noLabel: 'Price to beat: $60.05', yesMint: 'YES', noMint: 'NO' }
const match = { title: 'Arsenal vs Chelsea', yesLabel: 'Arsenal', noLabel: 'Chelsea', yesMint: 'YES', noMint: 'NO' }

describe('what a stake says about its market', () => {
  it('gives the question, the side held and the price to beat for an hourly price market', () => {
    expect(stakeMarketText(hourly, null, 'YES', LEDGER)).toEqual({ title: 'SOL price up in next 60 mins? · Yes', side: 'Yes', priceToBeat: '$60.05' })
    expect(stakeMarketText(hourly, null, 'NO', LEDGER)).toEqual({ title: 'SOL price up in next 60 mins? · No', side: 'No', priceToBeat: '$60.05' })
  })
  it('leaves out a price to beat that is not set yet', () => {
    expect(stakeMarketText({ ...hourly, yesLabel: 'Price to beat: TBD', noLabel: 'Price to beat: TBD' }, null, 'YES', LEDGER).priceToBeat).toBeNull()
  })
  it('uses the side’s own name where the market has one', () => {
    expect(stakeMarketText(match, null, 'NO', LEDGER)).toEqual({ title: 'Arsenal vs Chelsea · Chelsea', side: 'Chelsea', priceToBeat: null })
  })
  it('falls back to the short address, still naming the side from the chain when it can', () => {
    expect(stakeMarketText(null, { yesMint: 'YES', noMint: 'NO' }, 'NO', LEDGER)).toEqual({ title: 'Market 7j8u…EXNz · No', side: 'No', priceToBeat: null })
    expect(stakeMarketText(null, null, 'NO', LEDGER)).toEqual({ title: 'Market 7j8u…EXNz', side: null, priceToBeat: null })
  })
  it('shows the question alone when the mint is on neither side', () => {
    expect(stakeMarketText(match, null, 'OTHER', LEDGER)).toEqual({ title: 'Arsenal vs Chelsea', side: null, priceToBeat: null })
  })
  it('says which side won or lost', () => {
    expect(resultText('Yes', true)).toBe('Yes won')
    expect(resultText('Chelsea', false)).toBe('Chelsea lost')
    expect(resultText(null, false)).toBe('This side lost')
  })
})
