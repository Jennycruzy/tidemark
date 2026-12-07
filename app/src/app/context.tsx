import { ConnectionProvider, WalletProvider, useWallet } from '@solana/wallet-adapter-react'
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare'
import { PublicKey } from '@solana/web3.js'
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { createDataSource, isFixtureMode, RPC_URL, type DataSource, type VaultSnapshot } from '../data'
import type { Config } from '../tidemark'
import { Notice } from './ui'

interface Loaded {
  source: DataSource
  config: Config | null
  configError: string | null
  snapshot: VaultSnapshot | null
  snapshotError: string | null
  solUsd: number | null
  eligible: boolean | null
  /** Who the screens are about: the connected wallet, or the preview owner in local development. */
  owner: PublicKey | null
  /** Transactions are off while looking at preview data. */
  readOnly: boolean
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
  const [snapshot, setSnapshot] = useState<VaultSnapshot | null>(null)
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

  const owner = publicKey ?? previewOwner

  const refresh = useCallback(async () => {
    if (!source) return
    setLoading(true)
    source.getConfig().then((c) => { setConfig(c); setConfigError(null) }).catch((e) => setConfigError(String(e.message ?? e)))
    source.getSolUsd().then(setSolUsd)
    source.getEligibility().then(setEligible)
    if (owner) {
      try {
        setSnapshot(await source.getSnapshot(owner))
        setSnapshotError(null)
      } catch (e) {
        setSnapshotError(String((e as Error).message ?? e))
      }
    } else setSnapshot(null)
    setLoading(false)
  }, [source, owner])

  useEffect(() => { void refresh() }, [refresh])

  const value = useMemo(
    () => source && { source, config, configError, snapshot, snapshotError, solUsd, eligible, owner, readOnly: !publicKey, loading, refresh },
    [source, config, configError, snapshot, snapshotError, solUsd, eligible, owner, publicKey, loading, refresh],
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
