import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { PublicKey } from '@solana/web3.js'
import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { API_BASE, payoutIfWins, type WorldMarket } from '../data'
import {
  attach, confirmSignature, createToken2022Account, partialSign, requestOrder, sendSigned, stake as stakeIx, token2022Ata, vaultAuthority, vaultState,
} from '../tidemark'
import { useApp } from './context'
import { EligibilityNotice } from './Eligibility'
import MarketCard from './MarketCard'
import { CRYPTO_SERIES, isCryptoSeries, seriesName } from '../data/series'
import { date, sol, usd, usdNumber } from './format'
import { depositValue, maxDaysAllowed, quoteStake, type StakeBlock } from './model'
import { useSend } from './send'
import { planWithDebtRoute } from './routes'
import { PlainError } from './errors'
import { explain, type ErrorInfo } from './errors'
import { ConnectPrompt, ErrorText, Notice, Skeleton } from './ui'
import { outcomeName, ticketLine } from './ticket'
import { loadPractice, makePractice, PRACTICE_DEPOSIT_USD, savePractice, scaleAdvance } from './practice'
import { keepOwner } from './watch'
import { Tween } from '../landing/motion'

/** Markets shown at first, and added by each press of the button under the list. */
const PAGE = 12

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
  const { config, snapshot, solUsd, source, eligible, readOnly, watching, refresh } = useApp()
  const { connection } = useConnection()
  const { publicKey, signTransaction } = useWallet()
  const { send } = useSend()
  const [params] = useSearchParams()
  // Putting an existing advance on a market is the owner's to do, so a visitor watching a vault always starts a fresh quote.
  const resume = !watching && params.get('stake') !== null ? Number(params.get('stake')) : null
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
  const [shown, setShown] = useState(PAGE)
  const [practised, setPractised] = useState<string | null>(null)
  const stakesLink = `/app/stakes${keepOwner(useLocation().search)}`
  useEffect(() => setShown(PAGE), [q, league])

  useEffect(() => {
    const id = setTimeout(() => {
      source.getMarkets({ q: q.trim() || undefined, league: league ?? undefined })
        .then((m) => {
          setMarkets(m)
          setMarketsError(null)
          if (!league && !q) setLeagues([...new Set(m.map((x) => x.league).filter((x): x is string => !!x))].sort((a, b) => seriesName(a).localeCompare(seriesName(b))))
        })
        .catch((e) => { setMarkets([]); setMarketsError(/^The market list/.test(String(e.message)) ? String(e.message) : explain(e).message) })
    }, 250)
    return () => clearTimeout(id)
  }, [source, q, league])

  const vault = snapshot?.vault ?? null
  const now = source.now()
  const maxDays = useMemo(() => (vault && config ? maxDaysAllowed(vault, config, solUsd, now) : 1), [vault, config, solUsd, now])
  useEffect(() => { if (vault && config && days > maxDays) setDays(maxDays) }, [maxDays, days, vault, config])

  if (!config || !snapshot) return (<><h1>Stake days</h1><Skeleton kind="stake" /></>)
  if (!vault && watching) return (<><h1>Stake days</h1><Notice title="No vault here yet" tone="info">The address being watched has not opened a vault, so there is nothing to price a stake from.</Notice><div style={{ marginTop: 20 }}><ConnectPrompt>Connect a wallet to open a vault of your own.</ConnectPrompt></div></>)
  if (!vault) return (<><h1>Stake days</h1><Notice title="You need a vault first" tone="info"><Link className="link" to="/app">Open your vault</Link> and make a deposit, then come back. To try a stake with no money, disconnect your wallet: this page then prices a practice stake from the live vault.</Notice></>)

  const effDays = existing ? existing.stake.days : days
  const quote = quoteStake(vault, config, effDays, solUsd, now)
  const advanceUsd = existing ? Number(existing.stake.advanceQuoteLots) / 1e6 : quote.advanceQuote !== null ? Number(quote.advanceQuote) / 1e6 : null
  const chosen = markets?.find((m) => m.ticker === pick?.ticker) ?? null
  const price = chosen && pick ? (pick.side === 'yes' ? chosen.yesPrice : chosen.noPrice) : null
  const payout = advanceUsd !== null ? payoutIfWins(advanceUsd, price) : null
  const ticket = chosen && pick ? ticketLine(advanceUsd, price, outcomeName(chosen, pick.side), solUsd !== null ? usd(depositValue(vault, config, solUsd)) : null, watching ? 'the' : 'your') : null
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
        await send('stake', plan.instructions, plan.tables)
        const fresh = await source.getSnapshot(publicKey)
        const row = fresh.stakes.find((s) => s.stake.n === n)
        if (!row) throw new Error('The stake was sent but could not be read back yet. Open My stakes in a moment.')
        lamports = row.stake.advanceLamports
      }
      setStep(1)
      await send('accounts', [createToken2022Account(publicKey, authority, mint)])
      setStep(2)
      const order = await requestOrder(API_BASE, { outputMint: mint, lamports, user: publicKey, destination: token2022Ata(authority, mint) })
      const signed = await partialSign(order.transaction, async (tx) => (await signTransaction(tx as never)) as never)
      const signature = await sendSigned(API_BASE, signed)
      await confirmSignature(connection, signature, order.lastValidBlockHeight)
      setStep(3)
      const sig = await send('attach', [attach(publicKey, n, new PublicKey(chosen.address), mint)])
      setDoneSig(sig)
      setStep(null)
      await refresh()
    } catch (e) {
      setError(explain(e))
      setStep(null)
      await refresh()
    }
  }
  // A practice stake is sized for a $1,000 deposit earning at the watched vault's live rate, so the numbers are easy to read.
  const practiceAdvance = scaleAdvance(advanceUsd, solUsd !== null ? Number(depositValue(vault, config, solUsd)) / 1e6 : null)
  const practiceTicket = chosen && pick ? ticketLine(practiceAdvance, price, outcomeName(chosen, pick.side), usdNumber(PRACTICE_DEPOSIT_USD, 0), 'your') : null
  const practise = () => {
    if (!chosen || !pick) return
    const stake = makePractice(chosen, pick.side, effDays, practiceAdvance, quote.refillAt, Math.floor(Date.now() / 1000))
    if (!stake) return
    savePractice(localStorage, [stake, ...loadPractice(localStorage)])
    setPractised(stake.id)
  }
  void vaultState

  return (
    <>
      <h1>{existing ? 'Choose what to bet on' : 'Stake days'}</h1>
      <p className="lead">
        {existing
          ? `Your ${existing.stake.days}-day advance is already in your wallet. Pick a market to put it on.`
          : watching
            ? 'Pick a number of days and a market to see what the vault you are watching would get now, and what it buys. Later earnings pay the advance back.'
            : 'Pick a number of days. You get that many days of your deposit’s earnings now, to bet with. Later earnings pay it back.'}
      </p>
      <EligibilityNotice />
      <div className="grid2 stake-grid" style={{ marginTop: 20, alignItems: 'start' }}>
        <div className="stack stake-side">
          <div className="card stack">
            <h3>How many days</h3>
            <div className="stepper">
              <button aria-label="One day fewer" disabled={!!existing || days <= config.minDays} onClick={() => setDays(days - 1)}>−</button>
              <div className="num" aria-live="polite">{effDays}</div>
              <button aria-label="One day more" disabled={!!existing || days >= maxDays} onClick={() => setDays(days + 1)}>+</button>
            </div>
            <input className="range" type="range" min={config.minDays} max={Math.max(maxDays, config.minDays)} value={effDays} disabled={!!existing} onChange={(e) => setDays(Number(e.target.value))} aria-label="Days to stake" />
            {!existing && quote.blocked && <Notice>{BLOCKS[quote.blocked]}</Notice>}
            <ul className="facts">
              <li><span>{watching ? 'This vault would get now' : 'You get now'}</span><b>{advanceUsd !== null ? <Tween value={advanceUsd} format={usdNumber} /> : 'Not available yet'}</b></li>
              <li><span>In SOL, at today’s price</span><b>{existing ? sol(existing.stake.advanceLamports, 4) : quote.advanceLamports !== null ? `about ${sol(quote.advanceLamports, 4)}` : solUsd === null ? 'Price not available yet' : '—'}</b></li>
              <li><span>Earnings refill it by about</span><b>{!existing && quote.refillAt ? `${date(quote.refillAt)} (${quote.refillDays} ${quote.refillDays === 1 ? 'day' : 'days'})` : existing ? 'See My stakes' : '—'}</b></li>
              <li><span>{watching ? 'The deposit' : 'Your deposit'}</span><b>untouched</b></li>
            </ul>
            <p className="source">The program prices the advance from the lower of {watching ? 'the' : 'your'} vault’s weekly and three-day average earnings, then takes {100 - config.haircutBps / 100}% off for safety.{quote.room !== null ? ` Room left to advance: ${usd(quote.room)}.` : ''}</p>
          </div>

          {chosen && pick && (
            <div className="card stack">
              <h3>{watching ? 'The ticket' : 'Confirm'}</h3>
              {ticket && <p className="ticket-line">{ticket}</p>}
              <ul className="facts">
                <li><span>Stake</span><b>{effDays} days</b></li>
                <li><span>Bet on</span><b>{pick.side === 'yes' ? chosen.yesLabel : chosen.noLabel}: {chosen.title}</b></li>
                <li><span>{watching ? 'It spends' : 'You spend'}</span><b>{advanceUsd !== null ? usdNumber(advanceUsd) : '—'} from the advance</b></li>
                <li><span>Price per share</span><b>{price !== null ? usdNumber(price) : 'Price not available yet'}</b></li>
                <li><span>{watching ? 'It pays if it happens' : 'It pays if you win'}</span><b>{payout !== null ? `about ${usdNumber(payout)}` : 'Not available yet'}</b></li>
                <li><span>{watching ? 'If it does not' : 'If you lose'}</span><b>{watching ? 'Nothing from the deposit' : 'Nothing from your deposit'}</b></li>
              </ul>
              {watching ? (
                <>
                  <button className="btn block" disabled={practiceTicket === null} onClick={practise}>Place a practice stake</button>
                  {practised
                    ? <p className="ok">Practice stake placed. <Link className="link" to={stakesLink}>See it in Stakes</Link>, where World’s real result will appear when the market closes.</p>
                    : <p className="source">Practice, with no wallet and no money: a {usdNumber(PRACTICE_DEPOSIT_USD, 0)} deposit earning at this vault’s live rate. {practiceTicket ?? 'Pick a side that has a price.'} World’s real result settles it. For a result in minutes, pick BTC, 15 min.</p>}
                  <ConnectPrompt>This is priced for the vault you are watching. Connect a wallet to stake days from a vault of your own.</ConnectPrompt>
                </>
              ) : (
                <button className="btn block" disabled={!canBuy} onClick={confirm}>{step !== null ? 'Working…' : 'Confirm and bet'}</button>
              )}
              {readOnly && !watching && <p className="source">Connect a wallet to confirm.</p>}
              {step !== null && (
                <ol className="steps-line tall" aria-label="Bet progress">
                  {STEPS.map((s, i) => (<li key={s} className={i < step ? 'done' : i === step ? 'now' : ''} aria-current={i === step ? 'step' : undefined}><i aria-hidden="true" />{s}</li>))}
                </ol>
              )}
              <ErrorText error={error} />
              {error && <p className="source"><Link className="link" to="/app/stakes">Check My stakes</Link> to see whether anything went through.</p>}
              {doneSig && <p className="ok">Your bet is placed. <Link className="link" to="/app/stakes">See My stakes</Link></p>}
            </div>
          )}
        </div>

        <div className="card">
          <h3>Pick a market</h3>
          <label className="field" style={{ marginTop: 14 }}>
            <input className="input" type="search" placeholder="Search markets" aria-label="Search markets" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          {leagues.length > 0 && (
            <div className="chips" role="group" aria-label="Leagues">
              <button className="chip" aria-pressed={league === null} onClick={() => setLeague(null)}>All</button>
              {leagues.some(isCryptoSeries) && (
                <>
                  <span className="chip-group">Crypto, this hour</span>
                  {CRYPTO_SERIES.filter((c) => leagues.includes(c.ticker)).map((c) => (
                    <button key={c.ticker} className="chip" aria-pressed={league === c.ticker} onClick={() => setLeague(c.ticker)}>{c.label}</button>
                  ))}
                  <span className="chip-group">Sport</span>
                </>
              )}
              {leagues.filter((l) => !isCryptoSeries(l)).map((l) => (<button key={l} className="chip" aria-pressed={league === l} onClick={() => setLeague(l)}>{seriesName(l)}</button>))}
            </div>
          )}
          {marketsError && <div style={{ marginTop: 14 }}><Notice>{marketsError}</Notice></div>}
          <div className="markets">
            {markets === null && <Skeleton kind="markets" />}
            {markets?.length === 0 && !marketsError && <p className="source">No live markets match.</p>}
            {markets?.slice(0, shown).map((m) => (
              <MarketCard key={m.ticker} market={m} disabled={eligible !== true} selected={pick?.ticker === m.ticker ? pick.side : null} onPick={(side) => { setPick({ ticker: m.ticker, side }); setPractised(null) }} />
            ))}
          </div>
          {markets && markets.length > shown && (
            <div className="markets-more">
              <button className="btn ghost small" onClick={() => setShown(shown + PAGE)}>Show more markets</button>
              <span className="source num">Showing {shown} of {markets.length}</span>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
