import { useEffect, useState } from 'react'
import { API_BASE } from '../data'
import type { WorldMarket } from '../data/types'
import { listMarkets } from '../data/world'
import { exampleMarket, parseLiveRates, type LiveRates } from './live'

/** Phoenix's recent funding rate from the site's own route. Null until it answers, and if it does not. */
export function useLiveRates(): LiveRates | null {
  const [rates, setRates] = useState<LiveRates | null>(null)
  useEffect(() => {
    let live = true
    fetch(`${API_BASE}/phoenix/funding`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => { if (live) setRates(parseLiveRates(body)) })
      .catch(() => {})
    return () => { live = false }
  }, [])
  return rates
}

/** A live World market to price the example ticket on. Null until the list answers, and if it does not. */
export function useExampleMarket(): WorldMarket | null {
  const [market, setMarket] = useState<WorldMarket | null>(null)
  useEffect(() => {
    let live = true
    listMarkets(async (params) => {
      const res = await fetch(`${API_BASE}/world/events?${new URLSearchParams(params)}`)
      if (!res.ok) throw new Error(String(res.status))
      return res.json()
    }, {})
      .then((markets) => { if (live) setMarket(exampleMarket(markets, Math.floor(Date.now() / 1000))) })
      .catch(() => {})
    return () => { live = false }
  }, [])
  return market
}
