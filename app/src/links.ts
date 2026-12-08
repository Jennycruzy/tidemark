/** Public links. Empty values render nothing. */
export const REPO_URL = 'https://github.com/Jennycruzy/tidemark'
export const PHOENIX_URL = 'https://phoenix.trade'
export const WORLD_URL = 'https://world.xyz'
export const SOLFLARE_URL = 'https://solflare.com'

/** Solflare's browse deeplink: opens `pageUrl` in the wallet's own browser, where the wallet is already connected. */
export const solflareBrowseLink = (pageUrl: string, origin: string): string =>
  `https://solflare.com/ul/v1/browse/${encodeURIComponent(pageUrl)}?ref=${encodeURIComponent(origin)}`

/** Link to the demo video. Leave empty and the landing page shows nothing for it. */
export const DEMO_VIDEO_URL = ''

/** Mainnet transactions to show on the landing page: { label, signature }. Leave empty and nothing is shown. */
export const MAINNET_TRANSACTIONS: { label: string; signature: string }[] = []
