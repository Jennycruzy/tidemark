import { useWallet } from '@solana/wallet-adapter-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { WorldMarket } from '../data'
import { credit, withdrawWinnings, createToken2022Account, CASH_MINT } from '../tidemark'
import { useApp } from './context'
import { cash, date, shortKey, sol, solscanTx, usd } from './format'
import { refillProgress, stakeState } from './model'
import { useSend } from './send'
import { Notice, Result, useAction } from './ui'

export default function StakesPage() {
  const { owner, snapshot, source, readOnly, refresh } = useApp()
  const { publicKey } = useWallet()
  const { send } = useSend()
  const act = useAction()
  const [markets, setMarkets] = useState<WorldMarket[]>([])
  const [slot, setSlot] = useState(0n)

  useEffect(() => {
    source.getSlot().then(setSlot).catch(() => {})
    source.getMarkets({}).then(setMarkets).catch(() => {})
  }, [source])

  if (!owner) return (<><h1>My stakes</h1><p className="lead">Connect a wallet to see your stakes.</p></>)
  if (!snapshot) return (<><h1>My stakes</h1><p className="lead">Loading…</p></>)
  const vault = snapshot.vault
  if (!vault) return (<><h1>My stakes</h1><Notice title="No vault yet" tone="info"><Link className="link" to="/app">Open your vault</Link> to start.</Notice></>)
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
      <h1>My stakes</h1>
      <p className="lead">Every stake, what it bet on and where it stands.</p>
      {vault.cashPending > 0n && (
        <div className="card wash stack" style={{ marginBottom: 20 }}>
          <h3 style={{ fontSize: 28 }}>You have winnings to withdraw</h3>
          <p><b>{cash(vault.cashPending)}</b> is waiting in your vault. It can only be paid to you.</p>
          <button className="btn" disabled={readOnly || act.busy} onClick={doWithdraw}>{act.busy ? 'Waiting for your wallet…' : 'Withdraw winnings'}</button>
        </div>
      )}
      {rows.length === 0 && <div className="card wash"><p>You have not staked any days yet. <Link className="link" to="/app/stake">Stake days</Link></p></div>}
      <div className="stack">
        {rows.map(({ stake, address, market, signatures }) => {
          const state = stakeState(stake, market, slot)
          const info = markets.find((m) => m.address === stake.market.toBase58())
          const side = info ? (info.yesMint === stake.mint.toBase58() ? info.yesLabel : info.noLabel) : null
          const progress = state.kind === 'waiting' ? null : refillProgress(stake, vault.readings, vault.earned)
          return (
            <div key={address.toBase58()} className="card stake">
              <header>
                <div>
                  <h3>{state.kind === 'waiting' ? 'Not bet yet' : info ? info.title : `Market ${shortKey(stake.market.toBase58())}`}</h3>
                  <small className="source">{stake.days} days · made {date(stake.created)}{side ? ` · you picked ${side}` : ''}</small>
                </div>
                <span className={`pill ${state.kind === 'won' || state.kind === 'ready-to-credit' ? 'on' : state.kind === 'lost' ? 'lost' : ''}`}>
                  {state.kind === 'waiting' ? 'Waiting for a position' : state.kind === 'open' ? 'Open' : state.kind === 'ready-to-credit' ? 'Won' : state.kind === 'won' ? 'Won' : 'Lost'}
                </span>
              </header>
              <ul className="facts">
                <li><span>Advance</span><b>{usd(stake.advanceQuoteLots)} ({sol(stake.advanceLamports, 4)})</b></li>
                {state.kind === 'won' && <li><span>Winnings</span><b>{cash(state.winnings)}</b></li>}
                {state.kind !== 'waiting' && <li><span>Position</span><b>{(Number(stake.amount) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })} shares</b></li>}
              </ul>
              {state.kind !== 'won' && (
                <div>
                  <small className="source">{progress === null ? 'Refill progress is part of the vault total.' : `Earnings have paid back ${Math.round(progress * 100)}% of the advance.`}</small>
                  {progress !== null && <div className="bar"><i style={{ width: `${progress * 100}%` }} /></div>}
                </div>
              )}
              <div className="row">
                {state.kind === 'waiting' && <Link className="btn small" to={`/app/stake?stake=${stake.n}`}>Choose a market</Link>}
                {state.kind === 'ready-to-credit' && <button className="btn small" disabled={readOnly || act.busy} onClick={() => doCredit(stake.n, stake.market.toBase58(), stake.mint.toBase58())}>Count my winnings</button>}
                {signatures.map((s, i) => (<a key={s} className="link" href={solscanTx(s)} target="_blank" rel="noreferrer">Transaction {i + 1}</a>))}
                <a className="link" href={`https://solscan.io/account/${address.toBase58()}`} target="_blank" rel="noreferrer">Stake on Solscan</a>
              </div>
            </div>
          )
        })}
      </div>
      <Result {...act} />
    </>
  )
}
