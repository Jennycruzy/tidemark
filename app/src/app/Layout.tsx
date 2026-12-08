import { NavLink, Outlet } from 'react-router-dom'
import { isFixtureMode } from '../data'
import { useApp } from './context'
import { explain } from './errors'
import { ThemeToggle } from './Theme'
import { ConnectButton, Notice } from './ui'

export default function Layout() {
  const { configError, snapshotError } = useApp()
  return (
    <div className="app">
      {isFixtureMode && <div className="preview">Local preview data. Transactions are switched off.</div>}
      <div className="appbar">
        <div className="wrap">
          <a className="logo" href="/">Tidemark</a>
          <nav className="tabs">
            <NavLink to="/app" end>Vault</NavLink>
            <NavLink to="/app/stake">Stake days</NavLink>
            <NavLink to="/app/stakes">My stakes</NavLink>
          </nav>
          <div className="appbar-end"><ThemeToggle /><ConnectButton /></div>
        </div>
      </div>
      <main className="wrap page">
        {configError && <Notice title="Tidemark is not reachable">{explain(configError).message}<details className="details"><summary>Details</summary><pre>{configError}</pre></details></Notice>}
        {snapshotError && <Notice title="Could not read your vault">{explain(snapshotError).message}<details className="details"><summary>Details</summary><pre>{snapshotError}</pre></details></Notice>}
        <Outlet />
      </main>
    </div>
  )
}
