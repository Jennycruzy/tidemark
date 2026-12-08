import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { PublicKey, VersionedTransaction } from '@solana/web3.js'
import { useEffect, useState } from 'react'
import {
  LAMPORTS_PER_SOL, WITHDRAW_ALL, buildRegisterInstructions, compileRegister, createQuoteAccount, deposit, estimateRegisterRent, hedge, observe, openVault, phoenixTrader,
  sendRegister, switchHedge, vaultAuthority, withdraw, confirmSignature, rebalance, type Config, type Route,
} from '../tidemark'
import { VAULT_AT } from '../tidemark/state/vault'
import { LineChart } from './charts'
import VaultTide from './VaultTide'
import { useApp } from './context'
import { count, date, sol, usd, usdNumber } from './format'
import { depositValue, lookbackRate, reserveGap, weekRate } from './model'
import { planSwitch, planWithDebtRoute, redeemInstructions, simulate, type Plan } from './routes'
import { PlainError } from './errors'
import { readMargin, repairVisible } from './health'
import { SWITCH_LOOKBACK_DAYS } from '../rules'
import { useSend } from './send'
import { ConnectPrompt, Notice, Result, Skeleton, useAction } from './ui'
import { DepositUsdc, ReceiveUsdc } from './UsdcPanels'

function SetUp({ config }: { config: Config }) {
  const { connection } = useConnection()
  const { publicKey, signTransaction } = useWallet()
  const { snapshot, refresh, readOnly } = useApp()
  const { send } = useSend()
  const reg = useAction()
  const open = useAction()
  const [rent, setRent] = useState<{ setup: bigint | null; vault: bigint } | null>(null)

  const registered = snapshot?.traderRegistered ?? false

  // What the wallet must hold to get through setup: the Phoenix account, the vault's rent, the smallest deposit and fees.
  const SETUP_GUESS = 30_000_000n
  const FEES = 10_000_000n
  const setupNeed = registered ? 0n : (rent?.setup ?? SETUP_GUESS)
  const totalNeed = setupNeed + (rent?.vault ?? 0n) + config.minDeposit + FEES
  const wallet = snapshot?.walletLamports ?? null
  const short = wallet !== null && rent !== null && wallet < totalNeed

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
    const ataRent = await connection.getMinimumBalanceForRentExemption(165)
    setRent({ setup, vault: BigInt(stateRent + condRent + ataRent) })
  }
  useEffect(() => { void loadRent() }, [publicKey, registered]) // eslint-disable-line react-hooks/exhaustive-deps

  const doRegister = () =>
    reg.run(async () => {
      if (!publicKey || !signTransaction) throw new Error('Connect a wallet first.')
      if (wallet !== null && wallet < setupNeed + FEES) throw new PlainError(`There is not enough SOL in your wallet for this step. It needs about ${sol(setupNeed + FEES, 3)}, and your wallet has ${sol(wallet, 3)}.`)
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
      const authority = vaultAuthority(publicKey)
      const sig = await send('open', [createQuoteAccount(publicKey, authority, config.quoteMint, config.quoteTokenProgram), openVault(publicKey, config)])
      open.setSignature(sig)
      await refresh()
    })

  return (
    <div className="stack">
      {short && wallet !== null && (
        <Notice title="Your wallet needs more SOL to open a vault" tone="info">
          Opening a vault takes about <b>{sol(totalNeed, 2)}</b> in all: {registered ? '' : <>about {sol(setupNeed, 3)} for the Phoenix account, </>}about {sol(rent?.vault ?? 0n, 3)} rent for the vault, and a first deposit of at least {sol(config.minDeposit, 2)}. Your wallet has <b>{sol(wallet, 3)}</b>. To try Tidemark with no money, disconnect your wallet: the app then shows the live vault and lets you place a practice stake.
        </Notice>
      )}
      <div className="card stack">
        <h3>1. Set up your savings account on Phoenix</h3>
        <p>Phoenix holds your deposit and pays the hourly earnings. This creates your account there. It costs a one-off rent{rent?.setup != null ? <> of about <b>{sol(rent.setup, 4)}</b></> : ''}, paid from your wallet and shown in your wallet before you sign.</p>
        {registered ? <span className="pill on">Done</span> : <button className="btn" disabled={readOnly || reg.busy} onClick={doRegister}>{reg.busy ? 'Waiting for your wallet…' : 'Set up my account'}</button>}
        <Result {...reg} />
      </div>
      <div className="card stack">
        <h3>2. Open your vault</h3>
        <p>Your vault records your deposit, your hourly earnings and your stakes. Opening it costs rent of about <b>{rent ? sol(rent.vault, 3) : '…'}</b>, which stays locked while the vault exists.</p>
        <button className="btn" disabled={readOnly || !registered || open.busy} onClick={doOpen}>{open.busy ? 'Waiting for your wallet…' : 'Open my vault'}</button>
        {!registered && <p className="source">Set up your Phoenix account first.</p>}
        <Result {...open} />
      </div>
    </div>
  )
}

/** The instructions of a withdrawal: the owner's quote account, the withdrawal, and when it pays Phoenix dollars the redemption for USDC. */
const withdrawMake = (owner: PublicKey, config: Config, value: bigint, off: boolean, all: boolean) => (route?: Route) => [
  createQuoteAccount(owner, owner, config.quoteMint, config.quoteTokenProgram),
  withdraw(owner, config, value, route),
  ...(off ? redeemInstructions(owner, all ? undefined : value) : []),
]

export default function VaultPage() {
  const { owner, config, snapshot, solUsd, source, readOnly, watching, refresh } = useApp()
  const { send } = useSend()
  const { publicKey } = useWallet()
  const { connection } = useConnection()
  const dep = useAction()
  const wd = useAction()
  const keep = useAction()
  const [amount, setAmount] = useState('')
  const [wdAmount, setWdAmount] = useState('')
  const [needsRepair, setNeedsRepair] = useState(false)
  const repair = useAction()

  const [sw, setSw] = useState<{ status: 'checking' | 'ready' | 'blocked'; reason: string | null }>({ status: 'checking', reason: null })
  const vault0 = snapshot?.vault ?? null
  const [wdCheck, setWdCheck] = useState<{ status: 'idle' | 'checking' | 'ready' | 'blocked'; delta?: bigint; reason?: string }>({ status: 'idle' })

  useEffect(() => {
    // Before anyone signs a withdrawal, run it on the network and report what the wallet would end up with.
    setWdCheck({ status: 'idle' })
    if (!publicKey || !config || !vault0 || vault0.hedge === 'never') return
    const isOff = vault0.hedge === 'off'
    const all = wdAmount.trim() === ''
    const value = all ? WITHDRAW_ALL : BigInt(Math.round(Number(wdAmount) * (isOff ? 1_000_000 : LAMPORTS_PER_SOL)) || 0)
    if (value === 0n || (isOff ? vault0.readings.length === 0 : vault0.solLamports === 0n)) return
    let live = true
    setWdCheck({ status: 'checking' })
    const timer = setTimeout(async () => {
      const plan = await planWithDebtRoute({ connection, wallet: publicKey, owner, config }, vault0, solUsd, withdrawMake(publicKey, config, value, isOff, all))
      if (live) setWdCheck(plan.ok ? { status: 'ready', delta: plan.walletDelta } : { status: 'blocked', reason: plan.reason })
    }, 600)
    return () => { live = false; clearTimeout(timer) }
  }, [wdAmount, publicKey, config, owner, vault0?.lastObserved, vault0?.hedge, vault0?.solLamports, connection]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = (kind: 'switch' | 'withdraw' | 'repair', plan: Plan) => {
    if (!plan.ok) throw new PlainError(plan.reason)
    return send(kind, plan.instructions, plan.tables)
  }
  const ctx = () => ({ connection, wallet: publicKey!, owner, config: config! })

  useEffect(() => {
    // A vault needs repair only if the program would accept one, and a switch is allowed only if the program would accept it: ask the network to try each.
    setNeedsRepair(false)
    setSw({ status: 'checking', reason: null })
    if (!publicKey || !config || !vault0) {
      setSw({ status: 'blocked', reason: 'Connect a wallet to check whether a switch is allowed.' })
      return
    }
    let live = true
    ;(async () => {
      const r = await simulate(connection, publicKey, [rebalance(owner, config)], [])
      const margin = r.ok || r.code === 6014 ? await readMargin(connection, publicKey, phoenixTrader(vaultAuthority(owner)), config) : null
      if (live) setNeedsRepair(repairVisible(margin, config.minHealthBps))
      if (vault0.hedge === 'never') {
        if (live) setSw({ status: 'blocked', reason: 'The hedge has not started yet.' })
        return
      }
      const plan = await planSwitch({ connection, wallet: publicKey, owner, config }, vault0)
      if (live) setSw(plan.ok ? { status: 'ready', reason: null } : { status: 'blocked', reason: plan.reason })
    })().catch(() => live && setSw({ status: 'blocked', reason: 'Cannot reach Solana right now. Please try again in a moment.' }))
    return () => { live = false }
  }, [publicKey, config, owner, vault0?.lastObserved, vault0?.hedge, connection]) // eslint-disable-line react-hooks/exhaustive-deps

  const title = watching ? 'A live vault' : 'Your vault'
  if (!config || !snapshot) return (<><h1>{title}</h1><Skeleton kind="vault" /></>)
  const { vault } = snapshot
  if (!vault && watching) {
    return (
      <>
        <h1>No vault here yet</h1>
        <p className="lead">The address being watched has not opened a vault.</p>
        <div className="card wash"><ConnectPrompt>Connect a wallet to open a vault of your own: deposit once, and it earns every hour.</ConnectPrompt></div>
      </>
    )
  }
  if (!vault) return (<><h1>Open your vault</h1><p className="lead">Two quick steps, then you can deposit.</p><SetUp config={config} /></>)

  const now = source.now()
  const value = solUsd !== null ? depositValue(vault, config, solUsd) : null
  const points = vault.readings.map((r) => ({ t: r.timestamp, v: Number(r.fundingAccumulated) / 1e6 }))
  const limit = value !== null ? (value * BigInt(config.maxStakeBps)) / 10_000n : null
  const stale = now - vault.lastObserved > 3600
  const rate = weekRate(vault)
  const month = lookbackRate(vault, now, SWITCH_LOOKBACK_DAYS)
  const off = vault.hedge === 'off'
  const gap = reserveGap(vault)
  const hasReserve = config.reserveBps > 0
  const lastQuote = vault.readings[vault.readings.length - 1]?.quoteLots ?? 0n
  const dollars = lastQuote > 0n ? lastQuote : 0n

  const lamports = (() => {
    const n = Number(amount)
    return Number.isFinite(n) && n > 0 ? BigInt(Math.round(n * LAMPORTS_PER_SOL)) : 0n
  })()
  const belowMin = lamports > 0n && lamports < config.minDeposit
  // Max leaves a little SOL in the wallet for network fees.
  const maxDeposit = snapshot.walletLamports > 10_000_000n ? snapshot.walletLamports - 10_000_000n : 0n
  const wdEmpty = wdAmount.trim() === ''
  // Hedge on: the amount is SOL (lamports). Hedge off: the deposit is dollars and the amount is in quote lots.
  const unit = off ? 1_000_000 : LAMPORTS_PER_SOL
  const wdValue = wdEmpty ? WITHDRAW_ALL : BigInt(Math.round(Number(wdAmount) * unit) || 0)
  const wdPreview = off ? (wdEmpty ? dollars : wdValue) : wdEmpty ? vault.solLamports : wdValue
  const wdZero = !wdEmpty && wdValue === 0n
  const nothingToTake = off ? dollars === 0n : vault.solLamports === 0n

  const doDeposit = () => dep.run(async () => {
    if (!publicKey) return
    const sig = await send('deposit', [deposit(publicKey, config, lamports)])
    dep.setSignature(sig)
    setAmount('')
    await refresh()
  })
  const doWithdraw = () => wd.run(async () => {
    if (!publicKey) return
    const sig = await run('withdraw', await planWithDebtRoute(ctx(), vault, solUsd, withdrawMake(publicKey, config, wdValue, off, wdEmpty)))
    wd.setSignature(sig)
    setWdAmount('')
    await refresh()
  })
  const doKeep = (which: 'hedge' | 'observe' | 'switch') => keep.run(async () => {
    if (!publicKey) return
    if (which === 'switch') {
      keep.setSignature(await run('switch', await planSwitch(ctx(), vault)))
    } else {
      keep.setSignature(await send(which === 'hedge' ? 'hedge' : 'observe', [which === 'hedge' ? hedge(publicKey, config) : observe(publicKey, config)]))
    }
    await refresh()
  })
  const doRepair = () => repair.run(async () => {
    if (!publicKey) return
    repair.setSignature(await run('repair', await planWithDebtRoute(ctx(), vault, solUsd, (route) => [rebalance(publicKey, config, route)])))
    await refresh()
  })
  void connection; void PublicKey

  const earnedPct = vault.reserve > 0n ? Math.min(100, Number((vault.earned * 100n) / vault.reserve)) : 100
  const usedPct = limit !== null && limit > 0n ? Math.min(100, Number((vault.advanceOutstanding * 100n) / limit)) : 0

  return (
    <>
      <h1>{title}</h1>
      <p className="lead">{watching ? 'This deposit earns every hour. Its owner stakes days of those earnings on a match, and the deposit stays theirs.' : 'Your deposit earns every hour. Stake days of those earnings on a match, and the deposit stays yours.'}</p>
      <VaultTide
        mark={value !== null ? Number(value) / 1e6 : null}
        outstanding={Number(vault.advanceOutstanding) / 1e6}
        limit={limit !== null ? Number(limit) / 1e6 : null}
        hourly={points.map((p) => p.v)}
        held={off}
        watching={watching}
        empty={value === null ? `The dollar value of ${watching ? 'the' : 'your'} deposit is not available right now, so the gauge waits.` : watching ? 'Nothing is deposited yet.' : 'Nothing is deposited yet. Your first deposit will fill this.'}
      />
      <div className="grid3">
        <div className="card kpi">
          <small>{watching ? 'Deposit' : 'Your deposit'}</small>
          <b>{off ? usd(dollars) : sol(vault.solLamports, 3)}</b>
          <span>{off ? 'held in dollars on Phoenix' : value !== null ? `worth ${usd(value)} now` : 'Dollar value is not available right now'}</span>
        </div>
        <div className="card kpi">
          <small>Earned so far</small>
          <b>{usd(vault.earned)}</b>
          <span>{month ? `${usd(month.perDay)} a day over the last ${SWITCH_LOOKBACK_DAYS} days${month.days < SWITCH_LOOKBACK_DAYS ? ` (${month.days} complete days so far)` : ''}` : rate !== null ? `${usd(rate)} a day recently` : 'The daily rate needs more readings'}</span>
        </div>
        <div className="card kpi">
          <small>Earnings</small>
          <b>{vault.hedge === 'on' ? 'On' : off ? 'Paused' : 'Not started'}</b>
          <span>
            <span className={`pill ${vault.hedge === 'on' ? 'on' : off ? 'off' : ''}`}>
              {vault.hedge === 'on' ? 'Hedge on' : off ? 'Hedge off' : 'Hedge not started'}
            </span>
          </span>
        </div>
      </div>

      {off && <div style={{ marginTop: 20 }}><Notice title={watching ? 'The deposit is held in dollars on Phoenix' : 'Your deposit is held in dollars on Phoenix'} tone="info">Funding turned against the short over the last {SWITCH_LOOKBACK_DAYS} days, so the program sold {watching ? 'the' : 'your'} SOL for dollars to protect its value. It earns nothing and cannot be staked until the hedge comes back on. {watching ? 'Its owner can still withdraw it at any time.' : 'You can still withdraw it at any time.'}</Notice></div>}
      {needsRepair && (
        <div style={{ marginTop: 20 }}>
          <Notice title={watching ? 'This vault needs a repair' : 'Your vault needs a repair'}>
            Its safety margin has slipped. A repair shrinks the short and clears any loss from your SOL. Anyone can run it.
            {watching ? <div style={{ marginTop: 12 }}><ConnectPrompt small /></div> : <div className="row" style={{ marginTop: 12 }}><button className="btn small" disabled={readOnly || repair.busy} onClick={doRepair}>{repair.busy ? 'Waiting for your wallet…' : 'Repair'}</button></div>}
            <Result {...repair} />
          </Notice>
        </div>
      )}

      <div className="grid2" style={{ marginTop: 20 }}>
        <div className="card">
          <h3 style={{ marginBottom: 14 }}>Earnings by the hour</h3>
          <LineChart points={points} height={350} label={`Funding earned so far by ${watching ? 'this' : 'your'} vault, in dollars`} />
          <p className="source">{count(vault.readings.length, 'hourly reading')} recorded by {watching ? 'this' : 'your'} vault, from {date(vault.readings[0]?.timestamp ?? now)}.</p>
        </div>
        <div className="card">
          <h3 style={{ marginBottom: 6 }}>{hasReserve ? 'Reserve' : 'Advance limit'}</h3>
          {hasReserve && (
            <>
              <p>
                {vault.reserve > 0n
                  ? <>{watching ? 'The' : 'Your'} first earnings fill a safety reserve of <b>{usd(vault.reserve)}</b>. {gap > 0n ? 'Staking opens when it is full.' : 'It is full, so staking is open.'}</>
                  : <>{watching ? 'This' : 'Your'} vault has not set its safety reserve yet. It does so at the next hourly reading.</>}
              </p>
              <div className="bar" role="progressbar" aria-label="Safety reserve filled" aria-valuenow={earnedPct}><i style={{ width: `${earnedPct}%` }} /></div>
              <ul className="facts">
                <li><span>Earned so far</span><b>{usd(vault.earned)}</b></li>
                {gap > 0n && <li><span>Still to earn before staking</span><b>{usd(gap)}</b></li>}
              </ul>
            </>
          )}
          <p style={{ marginTop: hasReserve ? 18 : 0 }}>Stakes can advance at most {config.maxStakeBps / 100}% of {watching ? 'the' : 'your'} deposit’s value.</p>
          {limit !== null && limit > 0n ? (
            <>
              <div className="bar" role="progressbar" aria-label="Advance limit in use" aria-valuenow={usedPct}><i style={{ width: `${usedPct}%` }} /></div>
              <ul className="facts">
                <li><span>Advanced and not yet refilled</span><b>{usd(vault.advanceOutstanding)}</b></li>
                <li><span>Most that may be advanced</span><b>{usd(limit)}</b></li>
              </ul>
            </>
          ) : (
            <p className="source">The limit needs the dollar value, which is not available right now.</p>
          )}
          {watching ? (
            <div style={{ marginTop: 16 }}><ConnectPrompt small>Connect a wallet to open a vault of your own and stake against it.</ConnectPrompt></div>
          ) : (
          <>
          <div className="row" style={{ marginTop: 16 }}>
            {vault.hedge === 'never' && <button className="btn small" disabled={readOnly || keep.busy} onClick={() => doKeep('hedge')}>Start earning</button>}
            {stale && <button className="btn ghost small" disabled={readOnly || keep.busy} onClick={() => doKeep('observe')}>Record a reading</button>}
            {vault.hedge !== 'never' && (
              <button className="btn ghost small" disabled={readOnly || keep.busy || sw.status !== 'ready'} onClick={() => doKeep('switch')}>
                {sw.status === 'checking' ? 'Checking…' : vault.hedge === 'on' ? 'Switch to dollars' : 'Switch back to SOL'}
              </button>
            )}
          </div>
          {vault.hedge !== 'never' && sw.status === 'blocked' && sw.reason && <p className="source">{sw.reason}</p>}
          <Result {...keep} />
          </>
          )}
        </div>
      </div>

      <div className="grid2" style={{ marginTop: 20 }}>
        <div className="card stack">
          <h3>Deposit</h3>
          {watching ? (
            <ConnectPrompt>Connect a wallet to deposit into a vault of your own. The smallest deposit is {sol(config.minDeposit, 2)}.</ConnectPrompt>
          ) : off ? (
            <Notice title="Deposits wait while your deposit is in dollars" tone="info">SOL added now would move with the SOL price with nothing protecting it. You can deposit again once the hedge is back on.</Notice>
          ) : (
            <>
              <label className="field">
                <span>Amount</span>
                <span className="suffix has-max"><input className="input" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} /><span className="suffix-end"><button type="button" className="max" disabled={maxDeposit <= 0n} onClick={() => setAmount((Math.floor(Number(maxDeposit) / 1e5) / 1e4).toFixed(4))}>Max</button><em>SOL</em></span></span>
              </label>
              <p className="source">Smallest deposit: {sol(config.minDeposit, 2)}. {solUsd !== null && lamports > 0n ? `About ${usdNumber((Number(lamports) / 1e9) * solUsd)}.` : ''} Your wallet holds {sol(snapshot.walletLamports, 3)}.</p>
              {belowMin && <p className="err">That is below the smallest deposit.</p>}
              <button className="btn" disabled={readOnly || dep.busy || lamports === 0n || belowMin} onClick={doDeposit}>{dep.busy ? 'Waiting for your wallet…' : 'Deposit SOL'}</button>
              <hr className="rule" />
              <DepositUsdc config={config} readOnly={readOnly} refresh={refresh} />
            </>
          )}
          <Result {...dep} />
        </div>
        <div className="card stack">
          <h3>Withdraw</h3>
          {watching ? (
            <ConnectPrompt>Only the owner’s wallet can take this deposit out, and only to the owner. Connect a wallet to open a vault of your own.</ConnectPrompt>
          ) : (
          <>
          <p>Your deposit is always yours. Leave the box empty to take everything out.</p>
          <label className="field">
            <span>Amount</span>
            <span className="suffix"><input className="input" inputMode="decimal" placeholder="Everything" value={wdAmount} onChange={(e) => setWdAmount(e.target.value)} /><em>{off ? 'USD' : 'SOL'}</em></span>
          </label>
          <ul className="facts">
            <li><span>You get back</span><b>{wdEmpty && !off ? 'up to ' : ''}{off ? `${usd(wdPreview)} in USDC` : sol(wdPreview, 4)}</b></li>
            {wdEmpty && !off && <li><span>And your earnings</span><b>{usd(vault.earned > 0n ? vault.earned : 0n)} in dollars</b></li>}
          </ul>
          {wdCheck.status === 'checking' && <p className="source">Checking what you would receive…</p>}
          {wdCheck.status === 'blocked' && <p className="err" role="alert">{wdCheck.reason}</p>}
          {wdCheck.status === 'ready' && !off && wdCheck.delta !== undefined && (() => {
            const asked = wdEmpty ? vault.solLamports : wdValue
            const cost = asked - wdCheck.delta
            return (
              <ul className="facts">
                <li><span>Your wallet receives</span><b>{sol(wdCheck.delta > 0n ? wdCheck.delta : 0n, 4)}</b></li>
                <li><span>Closing the hedge costs about</span><b>{cost > 0n ? `${sol(cost, 4)}${solUsd !== null ? ` (${usdNumber((Number(cost) / 1e9) * solUsd)})` : ''}` : 'nothing'}</b></li>
              </ul>
            )
          })()}
          <p className="source">{off ? 'Your deposit is dollars on Phoenix right now. You receive USDC: the withdrawal pays Phoenix dollars (PhUsd), and the same transaction redeems them 1:1 for USDC in your wallet.' : 'If the hedge is down on the day you leave, a small part of your SOL is sold to clear it, so you may get back slightly less than shown.'}</p>
          <button className="btn" disabled={readOnly || wd.busy || wdZero || nothingToTake} onClick={doWithdraw}>{wd.busy ? 'Waiting for your wallet…' : 'Withdraw'}</button>
          <Result {...wd} />
          {!off && (<><hr className="rule" /><ReceiveUsdc config={config} vault={vault} solUsd={solUsd} readOnly={readOnly} refresh={refresh} /></>)}
          </>
          )}
        </div>
      </div>
    </>
  )
}
