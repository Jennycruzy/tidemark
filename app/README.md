# Tidemark web app

The front end for Tidemark: a landing page at `/`, and the app (vault, stake days, my stakes) under `/app`.
Vite, React and TypeScript, with a few serverless functions in `api/` that proxy World's market data and
order flow so the API key never reaches the browser.

## Run it

```
npm install
npm run dev          # the app on http://localhost:5173, reading the chain through VITE_RPC_URL
npm test             # unit tests
npm run build        # type check, then the production build into dist/
```

To look at the screens without a wallet or a network, set `VITE_DATA=fixture` (development only; production
builds ignore it). `npm run dev:api` serves the proxy locally on port 8787; set `DEV_COUNTRY` to try the
country block.

## Settings

Copy `.env.example` to `.env` for local work. On the host, set the same names in its environment settings.

| Name | Where | What it is |
| --- | --- | --- |
| `VITE_RPC_URL` | browser | Solana RPC endpoint. Required in a production build: the public mainnet endpoint refuses browsers, and without this the site shows a plain "not fully set up" message. |
| `VITE_PROGRAM_ID` | browser | The Tidemark program. Empty uses the deployment named in the repository. |
| `VITE_LOOKUP_TABLE` | browser | A lookup table with the accounts swap routes use. Needed only when a withdrawal or stake has to sell SOL and would not otherwise fit in one transaction; without it the app says so in plain words. |
| `VITE_API_BASE` | browser | Where the proxy lives. Defaults to `/api`. |
| `WORLD_API_KEY` | server only | World's API key, read by the functions in `api/`. Never prefix it with `VITE_`. |

## Deploy to Vercel

1. Import the repository as a new project.
2. Under Settings, General, Root Directory, choose `app`. Turn on **Include source files outside of the Root
   Directory in the Build Step**: the app imports the swap route builder from `../keeper/src/route.ts`, which is
   outside `app/`, and the build fails without it.
3. Framework preset: Vite. The build command (`npm run build`) and output directory (`dist`) come from
   `vercel.json`; `.npmrc` makes the install resolve the wallet packages' peer ranges.
4. Under Settings, Environment Variables, add `VITE_RPC_URL`, `VITE_LOOKUP_TABLE` (once the table exists),
   optionally `VITE_PROGRAM_ID` and `VITE_API_BASE`, and `WORLD_API_KEY`. Set the server-side one for
   Production only if previews should not be able to buy positions.
5. Deploy. `vercel.json` sends every path that is not under `/api/` to `index.html`, so `/app/stakes` and
   other deep links load. Files in `api/` are Node functions with the default runtime and region.

The country block reads the `x-vercel-ip-country` header Vercel adds to every request. A missing or
unknown country counts as not eligible, and the `order` and `send` functions answer 451 for it.

## Layout

- `src/tidemark/` the typed client for the program: account layouts (`state/configLayout.ts`,
  `state/vaultLayout.ts`), instruction builders, math.
- `src/data/` the data source the screens use: live, or fixtures in development.
- `src/app/` the screens, transaction building and error messages.
- `src/landing/` the landing page.
- `api/` the World proxy functions; the shared code is in `api/_lib/`, which Vercel does not publish.
