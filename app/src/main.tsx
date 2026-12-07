import { Buffer } from 'buffer'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import Landing from './landing/Landing'
import { AppProviders } from './app/context'
import Layout from './app/Layout'
import StakePage from './app/StakePage'
import StakesPage from './app/StakesPage'
import VaultPage from './app/VaultPage'
import './styles.css'

;(globalThis as { Buffer?: typeof Buffer }).Buffer ??= Buffer

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route
        path="/app"
        element={
          <AppProviders>
            <Layout />
          </AppProviders>
        }
      >
        <Route index element={<VaultPage />} />
        <Route path="stake" element={<StakePage />} />
        <Route path="stakes" element={<StakesPage />} />
      </Route>
      <Route path="*" element={<Landing />} />
    </Routes>
  </BrowserRouter>,
)
