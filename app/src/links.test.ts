import { describe, expect, it } from 'vitest'
import { solflareBrowseLink } from './links'

describe('Open in Solflare', () => {
  it('builds the browse deeplink with the page and the site both encoded', () => {
    expect(solflareBrowseLink('https://example.org/app/stake?owner=abc', 'https://example.org')).toBe(
      'https://solflare.com/ul/v1/browse/https%3A%2F%2Fexample.org%2Fapp%2Fstake%3Fowner%3Dabc?ref=https%3A%2F%2Fexample.org',
    )
  })
})
