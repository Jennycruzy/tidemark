import { useWallet } from '@solana/wallet-adapter-react'
import { ReactNode, useCallback, useState } from 'react'
import { explain, type ErrorInfo } from './errors'
import { shortKey, solscanTx } from './format'

export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ErrorInfo | null>(null)
  const [signature, setSignature] = useState<string | null>(null)
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true)
    setError(null)
    setSignature(null)
    try {
      return await fn()
    } catch (e) {
      setError(explain(e))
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

export function Result({ error, signature }: { error: ErrorInfo | null; signature: string | null }) {
  return (
    <>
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

export function ConnectButton() {
  const { publicKey, disconnect, wallets, select, connecting } = useWallet()
  const [open, setOpen] = useState(false)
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
      <button className="btn small" onClick={() => setOpen(true)} disabled={connecting}>
        {connecting ? 'Connecting…' : 'Connect wallet'}
      </button>
      {open && (
        <div className="modal-bg" onClick={() => setOpen(false)}>
          <div className="modal" role="dialog" aria-label="Connect a wallet" onClick={(e) => e.stopPropagation()}>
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
            <button className="btn ghost block" style={{ marginTop: 20 }} onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
    </>
  )
}
