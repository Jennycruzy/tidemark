import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { LAMPORTS_PER_SOL } from '@solana/web3.js'
import { useState } from 'react'
import type { Config } from '../tidemark'
import { createQuoteAccount, deposit, withdraw } from '../tidemark'
import { sol } from './format'
import {
  composeSwapAnd, fetchQuote, fetchSwapInstructions, guaranteedOut, loadTables, SOL_MINT, USDC_MINT,
  type JupiterQuote, type SwapInstructions,
} from './jupiter'
import { useSend } from './send'
import { Notice, Result, useAction } from './ui'

const SLIPPAGE = [10, 50, 100]

function Slippage({ value, onChange }: { value: number; onChange: (bps: number) => void }) {
  return (
    <label className="field">
      <span>Slippage allowed</span>
      <select className="input" value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {SLIPPAGE.map((b) => <option key={b} value={b}>{b / 100}%</option>)}
      </select>
    </label>
  )
}

/** Deposit USDC: swaps it to SOL in the user's own wallet through Jupiter, then deposits that SOL. */
export function DepositUsdc({ config, readOnly, refresh }: { config: Config; readOnly: boolean; refresh: () => Promise<void> }) {
  const { connection } = useConnection()
  const { publicKey } = useWallet()
  const { sendBuilt } = useSend()
  const act = useAction()
  const [amount, setAmount] = useState('')
  const [slippage, setSlippage] = useState(50)
  const [quote, setQuote] = useState<{ q: JupiterQuote; swap: SwapInstructions } | null>(null)
  const [quoting, setQuoting] = useState(false)
  const [quoteError, setQuoteError] = useState<string | null>(null)
  const [twoSteps, setTwoSteps] = useState<boolean | null>(null)

  const micro = (() => { const n = Number(amount); return Number.isFinite(n) && n > 0 ? BigInt(Math.round(n * 1e6)) : 0n })()
  const exact = quote ? guaranteedOut(quote.q) : 0n
  const below = quote !== null && exact < config.minDeposit

  const getQuote = async () => {
    if (!publicKey) return
    setQuoting(true); setQuoteError(null); setQuote(null)
    try {
      const q = await fetchQuote(USDC_MINT, SOL_MINT, micro, slippage)
      const swap = await fetchSwapInstructions(q, publicKey)
      setQuote({ q, swap })
    } catch {
      setQuoteError('Could not get a price for the swap right now. Please try again in a moment.')
    } finally {
      setQuoting(false)
    }
  }
  const go = () => act.run(async () => {
    if (!publicKey || !quote) return
    const tables = await loadTables(connection, quote.swap.addressLookupTableAddresses)
    const then = deposit(publicKey, config, exact)
    let single = true
    const sig = await sendBuilt('swap', (blockhash, budget) => {
      const c = composeSwapAnd(publicKey, quote.swap, tables, blockhash, then, undefined, undefined, budget)
      single = c.single
      return c.transactions
    })
    setTwoSteps(!single)
    act.setSignature(sig)
    setAmount(''); setQuote(null)
    await refresh()
  })

  return (
    <div className="stack">
      <h3 style={{ fontSize: 22 }}>Deposit USDC</h3>
      <label className="field">
        <span>Amount</span>
        <span className="suffix"><input className="input" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => { setAmount(e.target.value); setQuote(null) }} /><em>USDC</em></span>
      </label>
      <Slippage value={slippage} onChange={(b) => { setSlippage(b); setQuote(null) }} />
      {!quote && <button className="btn ghost" disabled={readOnly || quoting || micro === 0n} onClick={getQuote}>{quoting ? 'Getting a price…' : 'Get a price'}</button>}
      {quoteError && <p className="err" role="alert">{quoteError}</p>}
      {quote && (
        <>
          <ul className="facts">
            <li><span>You pay</span><b>{amount} USDC</b></li>
            <li><span>SOL that will be deposited</span><b>{sol(exact, 4)}</b></li>
          </ul>
          <p className="source">Jupiter swaps your USDC for SOL in your own wallet, then the SOL goes into your vault. At the price quoted you would receive up to {sol(BigInt(quote.q.outAmount), 4)}; with {slippage / 100}% slippage allowed, at least {sol(exact, 4)} is deposited. It may take two wallet approvals.</p>
          {below && <p className="err">That is below the smallest deposit of {sol(config.minDeposit, 2)}.</p>}
          <button className="btn" disabled={readOnly || act.busy || below} onClick={go}>{act.busy ? 'Waiting for your wallet…' : 'Swap and deposit'}</button>
        </>
      )}
      {twoSteps && <p className="source">The swap and the deposit did not fit in one transaction, so they were sent as two.</p>}
      <Result {...act} />
    </div>
  )
}

/** Receive USDC: withdraws SOL while the hedge is on, then swaps it to USDC in the user's wallet. */
export function ReceiveUsdc({ config, readOnly, refresh }: { config: Config; readOnly: boolean; refresh: () => Promise<void> }) {
  const { connection } = useConnection()
  const { publicKey } = useWallet()
  const { sendBuilt } = useSend()
  const act = useAction()
  const [amount, setAmount] = useState('')
  const [slippage, setSlippage] = useState(50)
  const [quote, setQuote] = useState<{ q: JupiterQuote; swap: SwapInstructions } | null>(null)
  const [quoting, setQuoting] = useState(false)
  const [quoteError, setQuoteError] = useState<string | null>(null)

  const lamports = (() => { const n = Number(amount); return Number.isFinite(n) && n > 0 ? BigInt(Math.round(n * LAMPORTS_PER_SOL)) : 0n })()
  const getQuote = async () => {
    if (!publicKey) return
    setQuoting(true); setQuoteError(null); setQuote(null)
    try {
      const q = await fetchQuote(SOL_MINT, USDC_MINT, lamports, slippage)
      setQuote({ q, swap: await fetchSwapInstructions(q, publicKey) })
    } catch {
      setQuoteError('Could not get a price for the swap right now. Please try again in a moment.')
    } finally {
      setQuoting(false)
    }
  }
  const go = () => act.run(async () => {
    if (!publicKey || !quote) return
    const tables = await loadTables(connection, quote.swap.addressLookupTableAddresses)
    const before = [createQuoteAccount(publicKey, publicKey, config.quoteMint, config.quoteTokenProgram), withdraw(publicKey, config, lamports)]
    const sig = await sendBuilt('swap', (blockhash, budget) => composeSwapAnd(publicKey, quote.swap, tables, blockhash, undefined, undefined, before, budget).transactions)
    act.setSignature(sig)
    setAmount(''); setQuote(null)
    await refresh()
  })

  return (
    <div className="stack">
      <h3 style={{ fontSize: 22 }}>Receive USDC</h3>
      <p className="source">Withdraw SOL and swap it to USDC through Jupiter in one go. Enter how much SOL to withdraw.</p>
      <label className="field">
        <span>Amount</span>
        <span className="suffix"><input className="input" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => { setAmount(e.target.value); setQuote(null) }} /><em>SOL</em></span>
      </label>
      <Slippage value={slippage} onChange={(b) => { setSlippage(b); setQuote(null) }} />
      {!quote && <button className="btn ghost" disabled={readOnly || quoting || lamports === 0n} onClick={getQuote}>{quoting ? 'Getting a price…' : 'Get a price'}</button>}
      {quoteError && <p className="err" role="alert">{quoteError}</p>}
      {quote && (
        <>
          <ul className="facts">
            <li><span>SOL withdrawn and sold</span><b>{sol(lamports, 4)}</b></li>
            <li><span>USDC you receive, at least</span><b>{(Number(quote.q.otherAmountThreshold) / 1e6).toFixed(2)} USDC</b></li>
          </ul>
          <p className="source">If the hedge is down on the day you leave, a little SOL is sold to clear it, so withdrawing can take slightly more than shown from your deposit, never from your wallet.</p>
          <button className="btn" disabled={readOnly || act.busy} onClick={go}>{act.busy ? 'Waiting for your wallet…' : 'Withdraw and swap'}</button>
        </>
      )}
      <Result {...act} />
    </div>
  )
}
