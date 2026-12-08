import { ConnectionProvider, WalletProvider, useWallet } from '@solana/wallet-adapter-react'
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare'
import { PublicKey } from '@solana/web3.js'
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createDataSource, isFixtureMode, RPC_URL, type DataSource, type VaultSnapshot } from '../data'
import type { Config } from '../tidemark'
import { Notice } from './ui'
import { watchedOwner } from './watch'

interface Loaded {
  source: DataSource
  config: Config | null
  configError: string | null
  snapshot: VaultSnapshot | null
  snapshotError: string | null
  solUsd: number | null
  eligible: boolean | null
  /** Who the screens are about: the connected wallet, the preview owner in local development, or with no wallet the vault being watched. */
  owner: PublicKey
  /** Transactions are off while looking at preview data or at someone else's vault. */
  readOnly: boolean
  /** No wallet is connected and the screens show a live vault that is not the visitor's. */
  watching: boolean
  loading: boolean
  refresh(): Promise<void>
}

const Ctx = createContext<Loaded | null>(null)
export const useApp = () => {
  const v = useContext(Ctx)
  if (!v) throw new Error('missing provider')
  return v
}

function Loader({ children }: { children: ReactNode }) {
  const { publicKey } = useWallet()
  const [source, setSource] = useState<DataSource | null>(null)
  const [config, setConfig] = useState<Config | null>(null)
  const [configError, setConfigError] = useState<string | null>(null)
  const [held, setHeld] = useState<{ owner: PublicKey; snapshot: VaultSnapshot } | null>(null)
  const asked = useRef(0)
  const [snapshotError, setSnapshotError] = useState<string | null>(null)
  const [solUsd, setSolUsd] = useState<number | null>(null)
  const [eligible, setEligible] = useState<boolean | null>(null)
  const [previewOwner, setPreviewOwner] = useState<PublicKey | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    createDataSource().then(async (s) => {
      setSource(s)
      if (isFixtureMode && !location.search.includes('wallet=none')) setPreviewOwner((await import('../data/fixture')).fixtureOwner())
    })
  }, [])

  const watched = useMemo(() => watchedOwner(location.search), [])
  const watching = !publicKey && !previewOwner
  const owner = publicKey ?? previewOwner ?? watched

  const refresh = useCallback(async () => {
    if (!source) return
    setLoading(true)
    source.getConfig().then((c) => { setConfig(c); setConfigError(null) }).catch((e) => setConfigError(String(e.message ?? e)))
    source.getSolUsd().then(setSolUsd)
    source.getEligibility().then(setEligible)
    const mine = ++asked.current
    try {
      const snapshot = await source.getSnapshot(owner)
      if (mine !== asked.current) return
      setHeld({ owner, snapshot })
      setSnapshotError(null)
    } catch (e) {
      if (mine !== asked.current) return
      setSnapshotError(String((e as Error).message ?? e))
    }
    setLoading(false)
  }, [source, owner])

  useEffect(() => { void refresh() }, [refresh])

  // A vault read for one owner is never shown as another's: when the wallet connects or changes, the screens wait for its own.
  const snapshot = held && held.owner.equals(owner) ? held.snapshot : null

  const value = useMemo(
    () => source && { source, config, configError, snapshot, snapshotError, solUsd, eligible, owner, readOnly: !publicKey, watching, loading, refresh },
    [source, config, configError, snapshot, snapshotError, solUsd, eligible, owner, publicKey, watching, loading, refresh],
  )
  if (!value) return null
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function AppProviders({ children }: { children: ReactNode }) {
  if (!RPC_URL) {
    return (
      <div className="wrap page">
        <Notice title="This site is not fully set up yet">The app needs a Solana connection address (VITE_RPC_URL) to be configured by whoever runs this site. Nothing is wrong with your wallet or your deposit.</Notice>
      </div>
    )
  }
  const wallets = useMemo(() => [new SolflareWalletAdapter()], [])
  return (
    <ConnectionProvider endpoint={RPC_URL}>
      <WalletProvider wallets={wallets} autoConnect>
        <Loader>{children}</Loader>
      </WalletProvider>
    </ConnectionProvider>
  )
}
