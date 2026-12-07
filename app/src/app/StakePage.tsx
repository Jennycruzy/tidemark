import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { PublicKey } from '@solana/web3.js'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { API_BASE, payoutIfWins, type WorldMarket } from '../data'
import {
  attach, confirmSignature, createToken2022Account, partialSign, requestOrder, sendSigned, stake as stakeIx, token2022Ata, vaultAuthority, vaultState,
} from '../tidemark'
import { useApp } from './context'
import { EligibilityNotice } from './Eligibility'
import { date, dateTime, sol, usd, usdNumber } from './format'
import { maxDaysAllowed, quoteStake, type StakeBlock } from './model'
import { useSendTransaction, useSendVersioned } from './send'
import { compile, planWithDebtRoute } from './routes'
import { PlainError } from './errors'
import { explain, type ErrorInfo } from './errors'
import { ConnectButton, ErrorText, Notice } from './ui'

const BLOCKS: Record<StakeBlock, string> = {
  paused: 'New stakes are paused right now.',
  days: 'That number of days is outside the allowed range.',
  'few-readings': 'Your vault needs a few more hourly readings before it can price a stake.',
  stale: 'The latest market reading is too old. Record a new reading from the Vault page.',
  'no-funding': 'Your deposit is not earning right now, so there is nothing to advance.',
  'over-limit': 'That is more than the share of your deposit that may be advanced. Try fewer days.',
  'hedge-off': 'Your deposit is held in dollars on Phoenix while the hedge is off, and it earns nothing to advance against. Staking opens when the hedge is back on.',
  reserve: 'Your first earnings are still filling a safety reserve. Staking opens when it is full.',
}

const STEPS = ['Pay the advance', 'Prepare your vault to hold the position', 'Buy the position on World', 'Attach it to your stake']

export default function StakePage() {
  const { owner, config, snapshot, solUsd, source, eligible, readOnly, refresh } = useApp()
  const { connection } = useConnection()
  const { publicKey, signTransaction } = useWallet()
  const send = useSendTransaction()
  const sendV = useSendVersioned()
  const [params] = useSearchParams()
  const resume = params.get('stake') !== null ? Number(params.get('stake')) : null
  const existing = resume !== null ? snapshot?.stakes.find((s) => s.stake.n === resume && s.stake.status === 'open') : undefined

  const [days, setDays] = useState(7)
  const [q, setQ] = useState('')
  const [league, setLeague] = useState<string | null>(null)
  const [markets, setMarkets] = useState<WorldMarket[] | null>(null)
  const [leagues, setLeagues] = useState<string[]>([])
  const [marketsError, setMarketsError] = useState<string | null>(null)
  const [pick, setPick] = useState<{ ticker: string; side: 'yes' | 'no' } | null>(null)
  const [step, setStep] = useState<number | null>(null)
  const [error, setError] = useState<ErrorInfo | null>(null)
  const [doneSig, setDoneSig] = useState<string | null>(null)

  useEffect(() => {
    const id = setTimeout(() => {
      source.getMarkets({ q: q.trim() || undefined, league: league ?? undefined })
        .then((m) => {
          setMarkets(m)
          setMarketsError(null)
          if (!league && !q) setLeagues([...new Set(m.map((x) => x.league).filter((x): x is string => !!x))].sort())
        })
        .catch((e) => { setMarkets([]); setMarketsError(/^The market list/.test(String(e.message)) ? String(e.message) : explain(e).message) })
    }, 250)
    return () => clearTimeout(id)
  }, [source, q, league])

  const vault = snapshot?.vault ?? null
  const now = source.now()
  const maxDays = useMemo(() => (vault && config ? maxDaysAllowed(vault, config, solUsd, now) : 1), [vault, config, solUsd, now])
  useEffect(() => { if (vault && config && days > maxDays) setDays(maxDays) }, [maxDays, days, vault, config])

  if (!owner) return (<><h1>Stake days</h1><p className="lead">Connect a wallet to stake days of your earnings on a match.</p><div className="row"><ConnectButton /></div></>)
  if (!config || !snapshot) return (<><h1>Stake days</h1><p className="lead">Loading…</p></>)
  if (!vault) return (<><h1>Stake days</h1><Notice title="You need a vault first" tone="info"><Link className="link" to="/app">Open your vault</Link> and make a deposit, then come back.</Notice></>)

  const effDays = existing ? existing.stake.days : days
  const quote = quoteStake(vault, config, effDays, solUsd, now)
  const advanceUsd = existing ? Number(existing.stake.advanceQuoteLots) / 1e6 : quote.advanceQuote !== null ? Number(quote.advanceQuote) / 1e6 : null
  const chosen = markets?.find((m) => m.ticker === pick?.ticker) ?? null
  const price = chosen && pick ? (pick.side === 'yes' ? chosen.yesPrice : chosen.noPrice) : null
  const payout = advanceUsd !== null ? payoutIfWins(advanceUsd, price) : null
  const canBuy = eligible === true && !readOnly && !!chosen && !!pick && price !== null && !!chosen.address && advanceUsd !== null && (existing || quote.blocked === null) && step === null

  const confirm = async () => {
    if (!publicKey || !signTransaction || !chosen || !pick || !chosen.address) return
    setError(null)
    setDoneSig(null)
    try {
      const mint = new PublicKey(pick.side === 'yes' ? chosen.yesMint : chosen.noMint)
      const authority = vaultAuthority(publicKey)
      let n: number
      let lamports: bigint
      if (existing) {
        n = existing.stake.n
        lamports = existing.stake.advanceLamports
      } else {
        setStep(0)
        n = vault.stakeCount
        // A stake needs a swap only if the hedge has a loss to clear; the route is fetched and attached then.
        const plan = await planWithDebtRoute({ connection, wallet: publicKey, owner: publicKey, config }, vault, solUsd, (route) => [stakeIx(publicKey, config, n, effDays, route)])
        if (!plan.ok) throw new PlainError(plan.reason)
        await sendV((blockhash) => [compile(publicKey, blockhash, plan.instructions, plan.tables)])
        const fresh = await source.getSnapshot(publicKey)
        const row = fresh.stakes.find((s) => s.stake.n === n)
        if (!row) throw new Error('The stake was sent but could not be read back yet. Open My stakes in a moment.')
        lamports = row.stake.advanceLamports
      }
      setStep(1)
      await send([createToken2022Account(publicKey, authority, mint)], { computeUnits: 200_000 })
      setStep(2)
      const order = await requestOrder(API_BASE, { outputMint: mint, lamports, user: publicKey, destination: token2022Ata(authority, mint) })
      const signed = await partialSign(order.transaction, async (tx) => (await signTransaction(tx as never)) as never)
      const signature = await sendSigned(API_BASE, signed)
      await confirmSignature(connection, signature, order.lastValidBlockHeight)
      setStep(3)
      const sig = await send([attach(publicKey, n, new PublicKey(chosen.address), mint)], { computeUnits: 400_000 })
      setDoneSig(sig)
      setStep(null)
      await refresh()
    } catch (e) {
      setError(explain(e))
      setStep(null)
      await refresh()
    }
  }
  void vaultState

  return (
    <>
      <h1>{existing ? 'Choose what to bet on' : 'Stake days'}</h1>
      <p className="lead">
        {existing
          ? `Your ${existing.stake.days}-day advance is already in your wallet. Pick a market to put it on.`
          : 'Pick a number of days. You get that many days of your deposit’s earnings now, to bet with. Later earnings pay it back.'}
      </p>
      <EligibilityNotice />
      <div className="grid2" style={{ marginTop: 20, alignItems: 'start' }}>
        <div className="stack">
          <div className="card stack">
            <h3 style={{ fontSize: 26 }}>How many days</h3>
            <div className="stepper">
              <button aria-label="One day fewer" disabled={!!existing || days <= config.minDays} onClick={() => setDays(days - 1)}>−</button>
              <div className="num" aria-live="polite">{effDays}</div>
              <button aria-label="One day more" disabled={!!existing || days >= maxDays} onClick={() => setDays(days + 1)}>+</button>
            </div>
            <input className="range" type="range" min={config.minDays} max={Math.max(maxDays, config.minDays)} value={effDays} disabled={!!existing} onChange={(e) => setDays(Number(e.target.value))} aria-label="Days to stake" />
            {!existing && quote.blocked && <Notice>{BLOCKS[quote.blocked]}</Notice>}
            <ul className="facts">
              <li><span>You get now</span><b>{advanceUsd !== null ? usdNumber(advanceUsd) : 'Not available yet'}</b></li>
              <li><span>In SOL, at today’s price</span><b>{existing ? sol(existing.stake.advanceLamports, 4) : quote.advanceLamports !== null ? `about ${sol(quote.advanceLamports, 4)}` : solUsd === null ? 'Price not available yet' : '—'}</b></li>
              <li><span>Earnings refill it by about</span><b>{!existing && quote.refillAt ? `${date(quote.refillAt)} (${quote.refillDays} ${quote.refillDays === 1 ? 'day' : 'days'})` : existing ? 'See My stakes' : '—'}</b></li>
              <li><span>Your deposit</span><b>untouched</b></li>
            </ul>
            <p className="source">The program prices the advance from the lower of your vault’s weekly and three-day average earnings, then takes {100 - config.haircutBps / 100}% off for safety.{quote.room !== null ? ` Room left to advance: ${usd(quote.room)}.` : ''}</p>
          </div>

          {chosen && pick && (
            <div className="card stack">
              <h3 style={{ fontSize: 26 }}>Confirm</h3>
              <ul className="facts">
                <li><span>Stake</span><b>{effDays} days</b></li>
                <li><span>Bet on</span><b>{pick.side === 'yes' ? chosen.yesLabel : chosen.noLabel}: {chosen.title}</b></li>
                <li><span>You spend</span><b>{advanceUsd !== null ? usdNumber(advanceUsd) : '—'} from the advance</b></li>
                <li><span>Price per share</span><b>{price !== null ? usdNumber(price) : 'Price not available yet'}</b></li>
                <li><span>It pays if you win</span><b>{payout !== null ? `about ${usdNumber(payout)}` : 'Not available yet'}</b></li>
                <li><span>If you lose</span><b>Nothing from your deposit</b></li>
              </ul>
              <button className="btn block" disabled={!canBuy} onClick={confirm}>{step !== null ? 'Working…' : 'Confirm and bet'}</button>
              {readOnly && <p className="source">Connect a wallet to confirm.</p>}
              {step !== null && (
                <ol className="progress">
                  {STEPS.map((s, i) => (<li key={s} className={i < step ? 'done' : i === step ? 'now' : ''}>{i < step ? '✓ ' : ''}{s}</li>))}
                </ol>
              )}
              <ErrorText error={error} />
              {error && <p className="source"><Link className="link" to="/app/stakes">Check My stakes</Link> to see whether anything went through.</p>}
              {doneSig && <p className="ok">Your bet is placed. <Link className="link" to="/app/stakes">See My stakes</Link></p>}
            </div>
          )}
        </div>

        <div className="card">
          <h3 style={{ fontSize: 26 }}>Pick a market</h3>
          <label className="field" style={{ marginTop: 14 }}>
            <input className="input" type="search" placeholder="Search markets" aria-label="Search markets" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          {leagues.length > 0 && (
            <div className="chips" role="group" aria-label="Leagues">
              <button className="chip" aria-pressed={league === null} onClick={() => setLeague(null)}>All</button>
              {leagues.map((l) => (<button key={l} className="chip" aria-pressed={league === l} onClick={() => setLeague(l)}>{l}</button>))}
            </div>
          )}
          {marketsError && <div style={{ marginTop: 14 }}><Notice>{marketsError}</Notice></div>}
          <div className="markets">
            {markets === null && <p className="source">Loading markets…</p>}
            {markets?.length === 0 && !marketsError && <p className="source">No live markets match.</p>}
            {markets?.map((m) => (
              <div key={m.ticker} className={`market ${pick?.ticker === m.ticker ? 'sel' : ''}`}>
                <div>
                  <h4>{m.title}</h4>
                  <small>{[m.league, m.closeTime ? `closes ${dateTime(m.closeTime)}` : null].filter(Boolean).join(' · ') || m.ticker.slice(0, 12)}</small>
                </div>
                <div className="sides">
                  <button className="side" disabled={eligible !== true} aria-pressed={pick?.ticker === m.ticker && pick.side === 'yes'} onClick={() => setPick({ ticker: m.ticker, side: 'yes' })}>
                    {m.yesLabel}<br /><small>{m.yesPrice !== null ? usdNumber(m.yesPrice) : 'no price'}</small>
                  </button>
                  <button className="side" disabled={eligible !== true} aria-pressed={pick?.ticker === m.ticker && pick.side === 'no'} onClick={() => setPick({ ticker: m.ticker, side: 'no' })}>
                    {m.noLabel}<br /><small>{m.noPrice !== null ? usdNumber(m.noPrice) : 'no price'}</small>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}
