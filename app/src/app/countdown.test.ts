import { describe, expect, it } from 'vitest'
import { countdown, teamsOf } from './countdown'

describe('market card helpers', () => {
  it('counts down to the close in the two largest units', () => {
    expect(countdown(1000 + 4 * 86400 + 3 * 3600, 1000)).toBe('4d 3h')
    expect(countdown(1000 + 3 * 3600 + 12 * 60 + 5, 1000)).toBe('3h 12m')
    expect(countdown(1000 + 9 * 60, 1000)).toBe('9m')
    expect(countdown(1000 + 20, 1000)).toBe('1m')
    expect(countdown(1000, 1000)).toBe('closed')
    expect(countdown(900, 1000)).toBe('closed')
  })
  it('finds the two teams in a match title', () => {
    expect(teamsOf('Arsenal vs Chelsea')).toEqual(['Arsenal', 'Chelsea'])
    expect(teamsOf('Real Madrid v Barcelona')).toEqual(['Real Madrid', 'Barcelona'])
    expect(teamsOf('Will it rain in Lagos?')).toBeNull()
  })
})
