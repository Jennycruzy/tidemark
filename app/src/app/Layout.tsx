import { NavLink, Outlet } from 'react-router-dom'
import { isFixtureMode } from '../data'
import { useApp } from './context'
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
          <ConnectButton />
        </div>
      </div>
      <main className="wrap page">
        {configError && <Notice title="Tidemark is not reachable">{configError}</Notice>}
        {snapshotError && <Notice title="Could not read your vault">{snapshotError}</Notice>}
        <Outlet />
      </main>
    </div>
  )
}
