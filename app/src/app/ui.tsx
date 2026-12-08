import { useWallet } from '@solana/wallet-adapter-react'
import { ReactNode, useCallback, useEffect, useState } from 'react'
import { explain, type ErrorInfo } from './errors'
import { solflareBrowseLink } from '../links'
import { shortKey, solscanTx } from './format'
import { setStep, STEPS, useStep } from './progress'

export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ErrorInfo | null>(null)
  const [signature, setSignature] = useState<string | null>(null)
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true)
    setError(null)
    setSignature(null)
    setStep(null)
    try {
      return await fn()
    } catch (e) {
      setError(explain(e))
      setStep(null)
      return undefined
    } finally {
      setBusy(false)
    }
  }, [])
  return { busy, error, signature, setSignature, run }
}

export function ErrorText({ error }: { error: ErrorInfo | null }) {
  if (!error) return null
  return (
    <div className="err" role="alert">
      {error.message}
      <details className="details"><summary>Details</summary><pre>{error.details}</pre></details>
    </div>
  )
}

const STEP_LABEL = { simulate: 'Simulate', sign: 'Sign', sent: 'Sent', confirmed: 'Confirmed' } as const

/** A short stepped line for a transaction: simulate, sign, sent, confirmed. */
export function Steps({ at }: { at: (typeof STEPS)[number] }) {
  const n = STEPS.indexOf(at)
  return (
    <ol className="steps-line" aria-label={`Transaction progress: ${STEP_LABEL[at]}`}>
      {STEPS.map((s, i) => (
        <li key={s} className={i < n || at === 'confirmed' ? 'done' : i === n ? 'now' : ''} aria-current={i === n ? 'step' : undefined}>
          <i aria-hidden="true" />
          {STEP_LABEL[s]}
        </li>
      ))}
    </ol>
  )
}

export function Result({ error, signature, busy }: { error: ErrorInfo | null; signature: string | null; busy?: boolean }) {
  const step = useStep()
  return (
    <>
      {(busy || signature) && !error && <Steps at={signature ? 'confirmed' : step ?? 'simulate'} />}
      <ErrorText error={error} />
      {signature && (
        <p className="ok">
          Done. <a className="link" href={solscanTx(signature)} target="_blank" rel="noreferrer">View the transaction</a>
        </p>
      )}
    </>
  )
}

export function Notice({ title, children, tone = 'warn' }: { title?: string; children: ReactNode; tone?: 'warn' | 'info' }) {
  return (
    <div className={`notice ${tone === 'info' ? 'info' : ''}`} role={tone === 'warn' ? 'alert' : undefined}>
      {title && <b>{title}</b>}
      {children}
    </div>
  )
}

/** A quiet placeholder with the shape of what is loading, so the page does not jump when it arrives. */
export function Skeleton({ kind }: { kind: 'vault' | 'stake' | 'stakes' | 'markets' }) {
  const bar = (w: string, h = 16) => <span className="sk" style={{ width: w, height: h }} />
  const card = (key: number, lines: string[], big = false) => (
    <div className="card sk-card" key={key}>{bar('38%', 13)}{big && bar('62%', 38)}{lines.map((w, i) => <span key={i} className="sk" style={{ width: w, height: 16 }} />)}</div>
  )
  if (kind === 'markets') return <div className="sk-wrap" role="status" aria-label="Loading markets">{[0, 1, 2].map((k) => <div className="mc sk-card" key={k}>{bar('30%', 12)}{bar('70%', 24)}<span className="sk" style={{ width: '100%', height: 76 }} /></div>)}</div>
  return (
    <div className="sk-wrap" role="status" aria-label="Loading">
      {bar('46%', 20)}
      {kind === 'vault' && <span className="sk sk-panel" />}
      {kind === 'vault' && <div className="grid3">{[0, 1, 2].map((k) => card(k, ['54%'], true))}</div>}
      {kind === 'stake' && <div className="grid2">{card(0, ['100%', '100%', '100%', '72%'], true)}{card(1, ['100%', '100%', '100%', '100%'])}</div>}
      {kind === 'stakes' && <div className="card sk-card">{['100%', '100%', '100%', '100%', '64%'].map((w, i) => <span key={i} className="sk" style={{ width: w, height: 22 }} />)}</div>}
    </div>
  )
}

/** Opens this page inside Solflare's own browser, where the wallet is already there to connect. */
export function OpenInSolflare() {
  return <a className="link" href={solflareBrowseLink(location.href, location.origin)}>Open in Solflare</a>
}

/** Stands where an action would be when no wallet is connected: says what connecting allows, and offers it. */
export function ConnectPrompt({ children, small = false }: { children?: ReactNode; small?: boolean }) {
  return (
    <div className="connect-prompt">
      {children && <p>{children}</p>}
      <ConnectButton label="Connect a wallet" small={small} />
      <OpenInSolflare />
    </div>
  )
}

export function ConnectButton({ label = 'Connect wallet', small = true }: { label?: string; small?: boolean } = {}) {
  const { publicKey, disconnect, wallets, select, connecting } = useWallet()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (publicKey) {
    return (
      <button className="btn ghost small" onClick={() => disconnect()} title="Disconnect">
        {shortKey(publicKey.toBase58())}
      </button>
    )
  }
  const sorted = [...wallets].sort((a, b) => Number(/solflare/i.test(b.adapter.name)) - Number(/solflare/i.test(a.adapter.name)))
  return (
    <>
      <button className={`btn ${small ? 'small' : ''}`} onClick={() => setOpen(true)} disabled={connecting}>
        {connecting ? 'Connecting…' : label}
      </button>
      {open && (
        <div className="modal-bg" onClick={() => setOpen(false)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Connect a wallet" onClick={(e) => e.stopPropagation()}>
            <h3>Connect a wallet</h3>
            {sorted.map((w) => (
              <button key={w.adapter.name} className="walletrow" onClick={() => { select(w.adapter.name); setOpen(false) }}>
                <span style={{ display: 'flex', alignItems: 'center' }}>
                  <img src={w.adapter.icon} alt="" />
                  {w.adapter.name}
                </span>
                <span className="pill">{w.readyState === 'Installed' ? 'Detected' : /solflare/i.test(w.adapter.name) ? 'Get it' : ''}</span>
              </button>
            ))}
            <p className="source">On a phone, or with Solflare’s app: <OpenInSolflare /></p>
            <button className="btn ghost block" style={{ marginTop: 20 }} onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
    </>
  )
}
