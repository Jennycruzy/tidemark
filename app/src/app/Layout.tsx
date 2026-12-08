import { useEffect } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { REPO_URL } from '../links'
import { isFixtureMode } from '../data'
import { useApp } from './context'
import { explain } from './errors'
import { ThemeToggle } from './Theme'
import { ConnectButton, Notice } from './ui'
import { keepOwner, watchLinks } from './watch'

export default function Layout() {
  const { configError, snapshotError, watching, owner } = useApp()
  // a link that names an owner keeps naming it from tab to tab
  const { pathname, search } = useLocation()
  const q = keepOwner(search)
  useEffect(() => {
    const page = pathname.endsWith('/stakes') ? (watching ? 'Stakes' : 'My stakes') : pathname.endsWith('/stake') ? 'Stake days' : 'Vault'
    document.title = `${page} – Tidemark`
  }, [pathname, watching])
  const links = watchLinks(owner)
  return (
    <div className="app">
      {isFixtureMode && <div className="preview">Local preview data. Transactions are switched off.</div>}
      <div className="appbar">
        <div className="wrap">
          <a className="logo" href="/">Tidemark</a>
          <nav className="tabs">
            <NavLink to={`/app${q}`} end>Vault</NavLink>
            <NavLink to={`/app/stake${q}`}>Stake days</NavLink>
            <NavLink to={`/app/stakes${q}`}>{watching ? 'Stakes' : 'My stakes'}</NavLink>
          </nav>
          <div className="appbar-end"><ThemeToggle /><ConnectButton /></div>
        </div>
      </div>
      <main className="wrap page">
        {watching && (
          <p className="watchline">
            You are watching a live vault on Solana mainnet. Connect a wallet to open your own.{' '}
            <span className="watchline-links">
              <a className="link" href={links.vault} target="_blank" rel="noreferrer">Vault account on Solscan</a>
              <a className="link" href={links.program} target="_blank" rel="noreferrer">Program on Solscan</a>
            </span>
          </p>
        )}
        {configError && <Notice title="Tidemark is not reachable">{explain(configError).message}<details className="details"><summary>Details</summary><pre>{configError}</pre></details></Notice>}
        {snapshotError && <Notice title={watching ? 'Could not read the vault' : 'Could not read your vault'}>{explain(snapshotError).message}<details className="details"><summary>Details</summary><pre>{snapshotError}</pre></details></Notice>}
        <Outlet />
      </main>
      <footer className="wrap appfoot">
        <span>Tidemark runs on Solana mainnet. Your deposit is never bet.</span>
        <nav aria-label="More">
          <a href="/#how">How it works</a>
          <a href={links.program} target="_blank" rel="noreferrer">Program on Solscan</a>
          <a href={REPO_URL} target="_blank" rel="noreferrer">GitHub</a>
        </nav>
      </footer>
    </div>
  )
}
