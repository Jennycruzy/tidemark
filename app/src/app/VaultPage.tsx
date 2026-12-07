import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { PublicKey, VersionedTransaction } from '@solana/web3.js'
import { useEffect, useState } from 'react'
import {
  LAMPORTS_PER_SOL, WITHDRAW_ALL, buildRegisterInstructions, compileRegister, createQuoteAccount, deposit, estimateRegisterRent, hedge, observe, openVault, phoenixTrader,
  sendRegister, switchHedge, vaultAuthority, withdraw, confirmSignature, type Config,
} from '../tidemark'
import { VAULT_AT } from '../tidemark/state/vault'
import { LineChart } from './charts'
import { useApp } from './context'
import { date, sol, usd, usdNumber } from './format'
import { depositValue, weekRate } from './model'
import { useSendTransaction } from './send'
import { Notice, Result, useAction } from './ui'

function Connect() {
  return (
    <div className="card wash stack">
      <h3 style={{ fontSize: 32 }}>Connect a wallet to start</h3>
      <p>Your vault is tied to your wallet. Connect Solflare, or another Solana wallet, with the button at the top right.</p>
    </div>
  )
}

function SetUp({ config }: { config: Config }) {
  const { connection } = useConnection()
  const { publicKey, signTransaction } = useWallet()
  const { snapshot, refresh, readOnly } = useApp()
  const send = useSendTransaction()
  const reg = useAction()
  const open = useAction()
  const [rent, setRent] = useState<{ setup: bigint | null; vault: bigint } | null>(null)

  const registered = snapshot?.traderRegistered ?? false

  const loadRent = async () => {
    if (!publicKey) return
    const [stateRent, condRent] = await Promise.all([connection.getMinimumBalanceForRentExemption(VAULT_AT.size), connection.getMinimumBalanceForRentExemption(1888)])
    let setup: bigint | null = null
    if (!registered) {
      try {
        const { instructions } = await buildRegisterInstructions(publicKey, publicKey)
        const tx = compileRegister(publicKey, instructions, (await connection.getLatestBlockhash()).blockhash)
        setup = await estimateRegisterRent(connection, tx, phoenixTrader(vaultAuthority(publicKey)))
      } catch {
        setup = null
      }
    }
    setRent({ setup, vault: BigInt(stateRent + condRent) })
  }
  useEffect(() => { void loadRent() }, [publicKey, registered]) // eslint-disable-line react-hooks/exhaustive-deps

  const doRegister = () =>
    reg.run(async () => {
      if (!publicKey || !signTransaction) throw new Error('Connect a wallet first.')
      const { instructions, response } = await buildRegisterInstructions(publicKey, publicKey)
      const latest = await connection.getLatestBlockhash('confirmed')
      const tx = compileRegister(publicKey, instructions, latest.blockhash)
      const signed = (await signTransaction(tx)) as VersionedTransaction
      const signature = await sendRegister(publicKey, publicKey, signed, response.maxPositions)
      await confirmSignature(connection, signature, latest.lastValidBlockHeight)
      reg.setSignature(signature)
      await refresh()
    })

  const doOpen = () =>
    open.run(async () => {
      if (!publicKey) return
      const sig = await send([openVault(publicKey, config)])
      open.setSignature(sig)
      await refresh()
    })

  return (
    <div className="stack">
      <div className="card stack">
        <h3 style={{ fontSize: 30 }}>1. Set up your savings account on Phoenix</h3>
        <p>Phoenix holds your deposit and pays the hourly earnings. This creates your account there. It costs a one-off rent{rent?.setup != null ? <> of about <b>{sol(rent.setup, 4)}</b></> : ''}, paid from your wallet and shown in your wallet before you sign.</p>
        {registered ? <span className="pill on">Done</span> : <button className="btn" disabled={readOnly || reg.busy} onClick={doRegister}>{reg.busy ? 'Waiting for your wallet…' : 'Set up my account'}</button>}
        <Result {...reg} />
      </div>
      <div className="card stack">
        <h3 style={{ fontSize: 30 }}>2. Open your vault</h3>
        <p>Your vault records your deposit, your hourly earnings and your stakes. Opening it costs rent of about <b>{rent ? sol(rent.vault, 3) : '…'}</b>, which stays locked while the vault exists.</p>
        <button className="btn" disabled={readOnly || !registered || open.busy} onClick={doOpen}>{open.busy ? 'Waiting for your wallet…' : 'Open my vault'}</button>
        {!registered && <p className="source">Set up your Phoenix account first.</p>}
        <Result {...open} />
      </div>
    </div>
  )
}

export default function VaultPage() {
  const { owner, config, snapshot, solUsd, source, readOnly, refresh } = useApp()
  const send = useSendTransaction()
  const { publicKey } = useWallet()
  const { connection } = useConnection()
  const dep = useAction()
  const wd = useAction()
  const keep = useAction()
  const [amount, setAmount] = useState('')
  const [wdAmount, setWdAmount] = useState('')

  if (!owner) return (<><h1>Your vault</h1><p className="lead">Deposit once. It earns every hour. Stake days of those earnings on a match.</p><Connect /></>)
  if (!config || !snapshot) return (<><h1>Your vault</h1><p className="lead">Loading…</p></>)
  const { vault } = snapshot
  if (!vault) return (<><h1>Open your vault</h1><p className="lead">Two quick steps, then you can deposit.</p><SetUp config={config} /></>)

  const now = source.now()
  const value = solUsd !== null ? depositValue(vault, config, solUsd) : null
  const points = vault.readings.map((r) => ({ t: r.timestamp, v: Number(r.fundingAccumulated) / 1e6 }))
  const limit = value !== null ? (value * BigInt(config.maxStakeBps)) / 10_000n : null
  const stale = now - vault.lastObserved > 3600
  const rate = weekRate(vault)

  const lamports = (() => {
    const n = Number(amount)
    return Number.isFinite(n) && n > 0 ? BigInt(Math.round(n * LAMPORTS_PER_SOL)) : 0n
  })()
  const belowMin = lamports > 0n && lamports < config.minDeposit
  const wdLamports = wdAmount.trim() === '' ? WITHDRAW_ALL : BigInt(Math.round(Number(wdAmount) * LAMPORTS_PER_SOL) || 0)
  const wdReceive = wdAmount.trim() === '' ? vault.solLamports : wdLamports

  const doDeposit = () => dep.run(async () => {
    if (!publicKey) return
    const sig = await send([deposit(publicKey, config, lamports)])
    dep.setSignature(sig)
    setAmount('')
    await refresh()
  })
  const doWithdraw = () => wd.run(async () => {
    if (!publicKey) return
    const out = [createQuoteAccount(publicKey, publicKey, config.quoteMint), withdraw(publicKey, config, wdLamports)]
    const sig = await send(out)
    wd.setSignature(sig)
    setWdAmount('')
    await refresh()
  })
  const doKeep = (which: 'hedge' | 'observe' | 'switch') => keep.run(async () => {
    if (!publicKey) return
    const ix = which === 'hedge' ? hedge(publicKey, config) : which === 'observe' ? observe(publicKey, config) : switchHedge(publicKey, config)
    keep.setSignature(await send([ix]))
    await refresh()
  })
  void connection; void PublicKey

  return (
    <>
      <h1>Your vault</h1>
      <p className="lead">Your deposit earns every hour. Stake days of those earnings on a match, and the deposit stays yours.</p>
      <div className="grid3">
        <div className="card kpi">
          <small>Your deposit</small>
          <b>{sol(vault.solLamports, 3)}</b>
          <span>{value !== null ? `worth ${usd(value)} now` : 'Dollar value is not available right now'}</span>
        </div>
        <div className="card kpi">
          <small>Earned so far</small>
          <b>{usd(vault.earned)}</b>
          <span>{rate !== null ? `${usd(rate)} a day over the last week` : 'Last-week rate needs more readings'}</span>
        </div>
        <div className="card kpi">
          <small>Earnings</small>
          <b>{vault.hedge === 'on' ? 'On' : vault.hedge === 'off' ? 'Paused' : 'Not started'}</b>
          <span>
            <span className={`pill ${vault.hedge === 'on' ? 'on' : vault.hedge === 'off' ? 'off' : ''}`}>
              {vault.hedge === 'on' ? 'Hedge on' : vault.hedge === 'off' ? 'Hedge off' : 'Hedge not started'}
            </span>
          </span>
        </div>
      </div>

      {vault.hedge === 'off' && <div style={{ marginTop: 20 }}><Notice title="Earnings are paused" tone="info">Funding turned negative, so the program took the hedge off to protect your deposit. It is held as plain SOL and earns nothing until the market’s funding recovers.</Notice></div>}

      <div className="grid2" style={{ marginTop: 20 }}>
        <div className="card">
          <h3 style={{ fontSize: 28, marginBottom: 14 }}>Earnings by the hour</h3>
          <LineChart points={points} label="Funding earned so far by your vault, in dollars" />
          <p className="source">{vault.readings.length} hourly readings recorded by your vault, from {date(vault.readings[0]?.timestamp ?? now)}.</p>
        </div>
        <div className="card">
          <h3 style={{ fontSize: 28, marginBottom: 6 }}>Reserve</h3>
          <p>Stakes can advance at most {config.maxStakeBps / 100}% of your deposit’s value. This bar shows how much of that is in use.</p>
          {limit !== null && limit > 0n ? (
            <>
              <div className="bar" role="progressbar" aria-valuenow={Number((vault.advanceOutstanding * 100n) / limit)}><i style={{ width: `${Math.min(100, Number((vault.advanceOutstanding * 100n) / limit))}%` }} /></div>
              <ul className="facts">
                <li><span>Advanced and not yet refilled</span><b>{usd(vault.advanceOutstanding)}</b></li>
                <li><span>Most that may be advanced</span><b>{usd(limit)}</b></li>
              </ul>
            </>
          ) : (
            <p className="source">The limit needs the dollar value, which is not available right now.</p>
          )}
          <div className="row" style={{ marginTop: 16 }}>
            {vault.hedge === 'never' && <button className="btn small" disabled={readOnly || keep.busy} onClick={() => doKeep('hedge')}>Start earning</button>}
            {stale && <button className="btn ghost small" disabled={readOnly || keep.busy} onClick={() => doKeep('observe')}>Record a reading</button>}
            {vault.hedge !== 'never' && <button className="btn ghost small" disabled={readOnly || keep.busy} onClick={() => doKeep('switch')}>Check the hedge</button>}
          </div>
          <Result {...keep} />
        </div>
      </div>

      <div className="grid2" style={{ marginTop: 20 }}>
        <div className="card stack">
          <h3 style={{ fontSize: 28 }}>Deposit</h3>
          <label className="field">
            <span>Amount</span>
            <span className="suffix"><input className="input" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} /><em>SOL</em></span>
          </label>
          <p className="source">Smallest deposit: {sol(config.minDeposit, 2)}. {solUsd !== null && lamports > 0n ? `About ${usdNumber((Number(lamports) / 1e9) * solUsd)}.` : ''} Your wallet holds {sol(snapshot.walletLamports, 3)}.</p>
          {belowMin && <p className="err">That is below the smallest deposit.</p>}
          <button className="btn" disabled={readOnly || dep.busy || lamports === 0n || belowMin} onClick={doDeposit}>{dep.busy ? 'Waiting for your wallet…' : 'Deposit'}</button>
          <Result {...dep} />
        </div>
        <div className="card stack">
          <h3 style={{ fontSize: 28 }}>Withdraw</h3>
          <p>Your deposit is always yours. Leave the box empty to take everything out.</p>
          <label className="field">
            <span>Amount</span>
            <span className="suffix"><input className="input" inputMode="decimal" placeholder="Everything" value={wdAmount} onChange={(e) => setWdAmount(e.target.value)} /><em>SOL</em></span>
          </label>
          <ul className="facts">
            <li><span>You get back</span><b>{wdAmount.trim() === '' ? 'up to ' : ''}{sol(wdReceive, 4)}</b></li>
            {wdAmount.trim() === '' && <li><span>And your earnings</span><b>{usd(vault.earned > 0n ? vault.earned : 0n)} in dollars</b></li>}
          </ul>
          <p className="source">If the hedge is down on the day you leave, a small part of your SOL is sold to clear it, so you may get back slightly less than shown.</p>
          <button className="btn" disabled={readOnly || wd.busy || wdLamports === 0n || vault.solLamports === 0n} onClick={doWithdraw}>{wd.busy ? 'Waiting for your wallet…' : 'Withdraw'}</button>
          <Result {...wd} />
        </div>
      </div>
    </>
  )
}
