import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  plugins: [react()],
  resolve: {
    // The route builder lives in keeper/src and is imported from there; it finds web3.js in this app's modules.
    alias: { '@keeper': here('../keeper/src'), '@solana/web3.js': here('./node_modules/@solana/web3.js') },
  },
  server: { port: 5173, proxy: { '/api': 'http://localhost:8787' }, fs: { allow: ['..'] } },
  build: { chunkSizeWarningLimit: 900 },
  test: { environment: 'node', include: ['src/**/*.test.ts', 'api/**/*.test.ts'] },
} as never)
