import { useWallet } from '@solana/wallet-adapter-react'
import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import type { WorldMarket } from '../data'
import { credit, withdrawWinnings, createToken2022Account, CASH_MINT } from '../tidemark'
import { useApp } from './context'
import { cash, date, sol, solscanTx, usd } from './format'
import { refillProgress, stakeState } from './model'
import { resultText, stakeMarketText } from './stakeMarket'
import { useSend } from './send'
import { ConnectButton, ConnectPrompt, Notice, Result, Skeleton, useAction } from './ui'
import { keepOwner } from './watch'
import { duePractice, loadPractice, savePractice, settlePractice, type PracticeStake } from './practice'
import { usdNumber } from './format'
import { countdown } from './countdown'

export default function StakesPage() {
  const { snapshot, source, readOnly, watching, refresh } = useApp()
  const { publicKey } = useWallet()
  const { send } = useSend()
  const act = useAction()
  const [markets, setMarkets] = useState<WorldMarket[]>([])
  const [slot, setSlot] = useState(0n)
  const q = keepOwner(useLocation().search)

  useEffect(() => {
    source.getSlot().then(setSlot).catch(() => {})
    source.getMarkets({}).then(setMarkets).catch(() => {})
  }, [source])

  // A stake's market is usually no longer in the list of open markets, so each is looked up by the outcome mint the stake holds.
  const [byMint, setByMint] = useState<Record<string, WorldMarket | null>>({})
  useEffect(() => {
    let live = true
    for (const { stake } of snapshot?.stakes ?? []) {
      const mint = stake.mint.toBase58()
      if (stake.status === 'open' || mint in byMint) continue
      source.getMarketByMint(mint).then((m) => {
        // Only a market that is the one the stake is attached to may name it.
        if (live) setByMint((prev) => ({ ...prev, [mint]: m && m.address === stake.market.toBase58() ? m : null }))
      })
    }
    return () => { live = false }
  }, [snapshot, source]) // eslint-disable-line react-hooks/exhaustive-deps

  // Practice stakes live in this browser only. Once a market has closed, World is asked for its result until it has one.
  const [practice, setPractice] = useState<PracticeStake[]>(() => loadPractice(localStorage))
  const [tick, setTick] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    if (!practice.some((p) => p.result === null)) return
    const id = setInterval(() => setTick(Math.floor(Date.now() / 1000)), 15_000)
    return () => clearInterval(id)
  }, [practice])
  useEffect(() => {
    let live = true
    for (const p of practice.filter((x) => duePractice(x, tick))) {
      source.getMarketByMint(p.yesMint).then((m) => {
        if (!live || !m?.result) return
        setPractice((prev) => {
          const next = prev.map((x) => (x.id === p.id ? settlePractice(x, m) : x))
          savePractice(localStorage, next)
          return next
        })
      })
    }
    return () => { live = false }
  }, [practice, tick, source])
  const clearPractice = () => { savePractice(localStorage, []); setPractice([]) }

  const title = watching ? 'Stakes' : 'My stakes'
  if (!snapshot) return (<><h1>{title}</h1><Skeleton kind="stakes" /></>)
  const vault = snapshot.vault
  if (!vault && watching) return (<><h1>{title}</h1><Notice title="No vault here yet" tone="info">The address being watched has not opened a vault.</Notice><div style={{ marginTop: 20 }}><ConnectPrompt>Connect a wallet to open a vault of your own.</ConnectPrompt></div></>)
  if (!vault) return (<><h1>{title}</h1><Notice title="No vault yet" tone="info"><Link className="link" to="/app">Open your vault</Link> to start.</Notice></>)
  const rows = [...snapshot.stakes].reverse()

  const doCredit = (n: number, market: string, mint: string) => act.run(async () => {
    if (!publicKey) return
    const { PublicKey } = await import('@solana/web3.js')
    act.setSignature(await send('winnings', [credit(publicKey, n, new PublicKey(market), new PublicKey(mint))]))
    await refresh()
  })
  const doWithdraw = () => act.run(async () => {
    if (!publicKey) return
    act.setSignature(await send('winnings', [createToken2022Account(publicKey, publicKey, CASH_MINT), withdrawWinnings(publicKey)]))
    await refresh()
  })

  return (
    <>
      <h1>{title}</h1>
      <p className="lead">Every stake, what it bet on and where it stands.</p>
      {vault.cashPending > 0n && (
        <div className="card wash stack" style={{ marginBottom: 20 }}>
          <h3>{watching ? 'Winnings are waiting in this vault' : 'You have winnings to withdraw'}</h3>
          <p><b>{cash(vault.cashPending)}</b> is waiting in {watching ? 'the' : 'your'} vault. It can only be paid to {watching ? 'its owner' : 'you'}.</p>
          {watching ? <ConnectPrompt>Connect a wallet to open a vault of your own.</ConnectPrompt> : <button className="btn" disabled={readOnly || act.busy} onClick={doWithdraw}>{act.busy ? 'Waiting for your wallet…' : 'Withdraw winnings'}</button>}
        </div>
      )}
      {practice.length > 0 && (
        <div className="card stakes-card practice" style={{ marginBottom: 20 }}>
          <div className="practice-head">
            <div>
              <h3>Your practice stakes</h3>
              <p className="source">Kept in this browser only. No money moved. Each is sized for a $1,000 deposit earning at the live vault’s rate, bought at World’s live price, and settled by World’s real result.</p>
            </div>
            <button className="btn ghost small" onClick={clearPractice}>Clear</button>
          </div>
          <table className="stakes">
            <thead>
              <tr>
                <th scope="col">Market and side</th>
                <th scope="col" className="r">Days</th>
                <th scope="col" className="r">Advance</th>
                <th scope="col" className="r">Position</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {practice.map((p) => {
                const left = p.closeTime !== null ? countdown(p.closeTime, tick) : null
                return (
                  <tr key={p.id}>
                    <th scope="row" data-label="Market and side">
                      <span className="stakes-market">{p.title}</span>
                      <span className="stakes-meta"><span className="stakes-side">{p.sideLabel}</span><span>Practice, made {date(p.made)}</span></span>
                    </th>
                    <td className="r num" data-label="Days">{p.days}</td>
                    <td className="r num" data-label="Advance"><b>{usdNumber(p.advanceUsd)}</b></td>
                    <td className="r num" data-label="Position"><b>{p.shares.toLocaleString('en-US', { maximumFractionDigits: 2 })}</b><small>shares at {usdNumber(p.price)}</small></td>
                    <td data-label="Result">
                      <span className={`pill ${p.result === 'won' ? 'on' : p.result === 'lost' ? 'lost' : ''}`}>{p.result === 'won' ? 'Won' : p.result === 'lost' ? 'Lost' : left === 'closed' || left === null ? 'Waiting for World’s result' : 'Open'}</span>
                      {p.result === null && left !== null && left !== 'closed' && <small>Closes in <b className="num">{left}</b></small>}
                      {p.result === 'won' && <small>World would have paid <b className="num">{usdNumber(p.shares)}</b> into the vault, and the {usdNumber(p.depositUsd, 0)} deposit was never bet</small>}
                      {p.result === 'lost' && <small>Nothing more taken: the {usdNumber(p.depositUsd, 0)} deposit was never bet{p.refillAt ? `, and earnings refill the advance by about ${date(p.refillAt)}` : ''}</small>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.length === 0 && (
        <div className="card empty">
          <h3>No stakes yet</h3>
          <p>{watching ? 'This vault has not staked any days yet. When it does, each stake appears here with its market, advance and result.' : 'Pick a number of days and a market. Each stake appears here with its market, advance and result.'}</p>
          <Link className="btn" to={`/app/stake${q}`}>Stake days</Link>
        </div>
      )}
      {rows.length > 0 && (
        <div className="card stakes-card">
          <table className="stakes">
            <thead>
              <tr>
                <th scope="col">Market and side</th>
                <th scope="col" className="r">Days</th>
                <th scope="col" className="r">Advance</th>
                <th scope="col" className="r">Position</th>
                <th scope="col">Result</th>
                <th scope="col">Links</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ stake, address, market, signatures }) => {
                const state = stakeState(stake, market, slot)
                const info = byMint[stake.mint.toBase58()] ?? markets.find((m) => m.address === stake.market.toBase58()) ?? null
                const text = stakeMarketText(info, market ? { yesMint: market.yesMint.toBase58(), noMint: market.noMint.toBase58() } : null, stake.mint.toBase58(), stake.market.toBase58())
                const decided = state.kind === 'won' || state.kind === 'ready-to-credit' ? true : state.kind === 'lost' ? false : null
                const progress = state.kind === 'waiting' ? null : refillProgress(stake, vault.readings, vault.earned)
                const waiting = state.kind === 'waiting'
                // The card title carries the side after the question; the table gives the side its own line.
                const tail = text.side ? ` · ${text.side}` : ''
                const question = tail && text.title.endsWith(tail) ? text.title.slice(0, -tail.length) : text.title
                const won = state.kind === 'won' || state.kind === 'ready-to-credit'
                // World closes a short market's account soon after paying out; a stake not credited by then stays as it was.
                const closed = state.kind === 'open' && !market && info?.closeTime != null && info.closeTime * 1000 < Date.now()
                return (
                  <tr key={address.toBase58()}>
                    <th scope="row" data-label="Market and side">
                      <span className="stakes-market">{waiting ? 'Not bet yet' : question}</span>
                      <span className="stakes-meta">
                        {!waiting && text.side && <span className="stakes-side">{text.side}</span>}
                        <span>Made {date(stake.created)}</span>
                        {!waiting && text.priceToBeat && <span>Price to beat <b className="num">{text.priceToBeat}</b></span>}
                      </span>
                    </th>
                    <td className="r num" data-label="Days">{stake.days}</td>
                    <td className="r num" data-label="Advance">
                      <b>{usd(stake.advanceQuoteLots)}</b>
                      <small>{sol(stake.advanceLamports, 4)}</small>
                    </td>
                    <td className="r num" data-label="Position">
                      {waiting ? <small>None yet</small> : <><b>{(Number(stake.amount) / 1e6).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b><small>shares</small></>}
                    </td>
                    <td data-label="Result">
                      <span className={`pill ${won ? 'on' : state.kind === 'lost' ? 'lost' : ''}`}>
                        {waiting ? 'Waiting for a position' : closed ? 'Market closed' : state.kind === 'open' ? 'Open' : won ? 'Won' : 'Lost'}
                      </span>
                      {closed && <small>Settled by World before this stake was counted</small>}
                      {!waiting && decided !== null && <small>{resultText(text.side, decided)}</small>}
                      {state.kind === 'won' && <small>Winnings <b className="num">{cash(state.winnings)}</b></small>}
                      {state.kind !== 'won' && (
                        progress === null
                          ? <small>Refill is part of the vault total</small>
                          : <span className="stakes-refill"><span className="bar" role="progressbar" aria-label="Advance paid back by earnings" aria-valuenow={Math.round(progress * 100)}><i style={{ width: `${progress * 100}%` }} /></span><small className="num">{Math.round(progress * 100)}% paid back</small></span>
                      )}
                    </td>
                    <td data-label="Links">
                      <span className="stakes-links">
                        {watching && (waiting || state.kind === 'ready-to-credit') && <ConnectButton label="Connect a wallet" />}
                        {!watching && waiting && <Link className="btn small" to={`/app/stake?stake=${stake.n}`}>Choose a market</Link>}
                        {!watching && state.kind === 'ready-to-credit' && <button className="btn small" disabled={readOnly || act.busy} onClick={() => doCredit(stake.n, stake.market.toBase58(), stake.mint.toBase58())}>Count my winnings</button>}
                        {signatures.length > 0 && (
                          <span className="stakes-tx">
                            Transactions
                            {signatures.map((s, i) => (<a key={s} className="link num" href={solscanTx(s)} target="_blank" rel="noreferrer" aria-label={`Transaction ${i + 1}`}>{i + 1}</a>))}
                          </span>
                        )}
                        <a className="link" href={`https://solscan.io/account/${address.toBase58()}`} target="_blank" rel="noreferrer">Stake on Solscan</a>
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <Result {...act} />
      {watching && <div className="card wash" style={{ marginTop: 20 }}><ConnectPrompt>These stakes belong to the vault being watched. Connect a wallet to stake days from a vault of your own.</ConnectPrompt></div>}
    </>
  )
}
