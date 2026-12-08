import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { ThemeToggle } from '../app/Theme'
import { LineChart } from '../app/charts'
import { DEMO_VIDEO_URL, MAINNET_TRANSACTIONS, PHOENIX_URL, REPO_URL, SOLFLARE_URL, WORLD_URL, solflareBrowseLink } from '../links'
import { BETTORS, FUNDING, PROTECTIONS, TIME_STAKES } from './data'
import { percent, stakesAtRate } from './live'
import { useExampleMarket, useLiveRates } from './useLive'
import { RESULTS_URL, SIX_YEAR_AVERAGE_PERCENT } from '../figures'
import series from './fundingSeries.json'
import Story from './Story'
import TideGauge from './TideGauge'
import { BettorMarks, CountUp, WaveEdge } from './motion'

const usd0 = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`

export default function Landing() {
  const points = series.points.map(([t, v]) => ({ t, v }))
  const rates = useLiveRates()
  const market = useExampleMarket()
  const { stakes, live } = stakesAtRate(TIME_STAKES, rates, 1000)
  const inSolflare = solflareBrowseLink(`${location.origin}/app`, location.origin)
  useEffect(() => { document.title = 'Tidemark: no-loss betting on Solana' }, [])
  return (
    <div>
      <header className="wrap nav">
        <a className="logo" href="/">Tidemark</a>
        <nav className="navlinks">
          <a className="hide-sm" href="#how">How it works</a>
          <a className="hide-sm" href="#safe">Safety</a>
          <a className="hide-sm" href={REPO_URL}>GitHub</a>
          <ThemeToggle />
          <Link className="btn small" to="/app">Open the app</Link>
        </nav>
      </header>

      <main>
        <section className="wrap hero">
          <div className="hero-head">
            <h1>Bet on the match. Keep your deposit.</h1>
          </div>
          <div className="hero-copy">
            <p className="lead">
              No-loss betting on Solana. You bet what your deposit earns, never the deposit.<span className="lead-more"> Deposit once and it earns every hour. To bet, you stake days, not dollars: “30 days on Arsenal”. You get an advance on those 30 days of earnings now, to bet with. If you lose, your deposit is untouched.</span>
            </p>
            <div className="row">
              <Link className="btn" to="/app">Open the app</Link>
              <a className="btn ghost" href="#how">See how it works</a>
              <a className="link" href={inSolflare}>Open in Solflare</a>
            </div>
          </div>
          <p className="hero-note source">Leave whenever you like. The most a stake can cost you is the advance you already spent.</p>
          <TideGauge stakes={stakes} live={live} rates={rates} market={market} />
        </section>

        <WaveEdge into="deep" />
        <section className="section scene-deep">
          <div className="wrap">
            <h2>Most people who bet lose</h2>
            <p className="sub">
              We drew {BETTORS.wallets} wallets at random from everyone holding an open prediction position on Solana and read their last 90 days.
            </p>
            <BettorMarks total={BETTORS.settled} lost={BETTORS.lost}>
              <div className="stats">
                <div className="stat"><b><CountUp value={BETTORS.lostPercent} delay={350} format={(n) => `${Math.round(n)}%`} /></b><span>of those with settled bets ({BETTORS.lost} of {BETTORS.settled}) lost money overall</span></div>
                <div className="stat"><b><CountUp value={BETTORS.totalLostUsd} delay={500} format={usd0} /></b><span>was their combined loss</span></div>
                <div className="stat"><b>$0</b><span>of your deposit goes on the table with Tidemark</span></div>
              </div>
            </BettorMarks>
          </div>
        </section>
        <WaveEdge into="paper" />

        <section className="section">
          <div className="wrap">
            <h2>A deposit that pays for your bets</h2>
            <p className="sub">
              You deposit SOL once. Tidemark keeps it on Phoenix, a Solana exchange, with an equal short, so price moves cancel out and your deposit holds its dollar value. When funding turns against the short, the program moves the deposit into dollars on Phoenix and waits. Phoenix pays the short every hour. That payment is the only money a stake ever spends.
            </p>
            <div className="example">
              <div>
                <div className="big"><CountUp value={Number(FUNDING.earnedOn1000)} format={(n) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} /></div>
                <p className="sub" style={{ marginTop: 12 }}>
                  earned by a $1,000 deposit from {FUNDING.from} to {FUNDING.to}, with its dollar value held. Funding was paid on {FUNDING.daysPositivePercent}% of days, {FUNDING.perYearPercent}% a year.
                </p>
              </div>
              <div className="card">
                <LineChart points={points} label="Funding earned by a $1,000 deposit, by day" />
                <p className="source">Funding earned by a $1,000 deposit on Phoenix, in dollars, one point a day. Source: Phoenix hourly funding in the repository’s evidence folder.</p>
              </div>
            </div>
            {rates && (rates.last30Days !== null || rates.last90Days !== null) && (
              <ul className="facts rates">
                {rates.last30Days !== null && <li><span>Phoenix paid SOL shorts, last 30 days</span><b className="num">{percent(rates.last30Days)} a year</b></li>}
                {rates.last90Days !== null && <li><span>Phoenix paid SOL shorts, last 90 days</span><b className="num">{percent(rates.last90Days)} a year</b></li>}
              </ul>
            )}
            <p className="sub" style={{ marginTop: 32 }}>
              Six years of SOL funding, <a className="link" href={RESULTS_URL}>replayed</a> with Tidemark’s rule and its real switching costs: the hedge earned an average of {SIX_YEAR_AVERAGE_PERCENT}% a year, and it stepped aside into dollars whenever funding turned against it.
            </p>
          </div>
        </section>

        <WaveEdge into="deep" />
        <Story stake={stakes[1]} />
        <WaveEdge into="paper" />

        <section className="section" id="safe">
          <div className="wrap">
            <h2>What protects your deposit</h2>
            <p className="sub">These rules are enforced by the program and attacked by tests, not promised.</p>
            <div className="protect">
              {PROTECTIONS.map((p) => (
                <div key={p.title}><h3>{p.title}</h3><p>{p.body}</p></div>
              ))}
            </div>
          </div>
        </section>

        {(DEMO_VIDEO_URL || MAINNET_TRANSACTIONS.length > 0) && (
          <section className="section tint">
            <div className="wrap">
              {DEMO_VIDEO_URL && (
                <div>
                  <h2>See it work</h2>
                  <p className="sub"><a className="link" href={DEMO_VIDEO_URL}>Watch the demo video</a></p>
                </div>
              )}
              {MAINNET_TRANSACTIONS.length > 0 && (
                <div style={{ marginTop: DEMO_VIDEO_URL ? 48 : 0 }}>
                  <h2>On mainnet</h2>
                  <ul className="sub">
                    {MAINNET_TRANSACTIONS.map((t) => (
                      <li key={t.signature}><a className="link" href={`https://solscan.io/tx/${t.signature}`}>{t.label}</a></li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>
        )}

        <section className="section">
          <div className="wrap">
            <h2>Built on</h2>
            <div className="partners">
              <a href={PHOENIX_URL}>Phoenix</a>
              <a href={WORLD_URL}>World</a>
              <a href={SOLFLARE_URL}>Solflare</a>
            </div>
            <p className="sub">Phoenix holds the deposit and pays the earnings. World is where the bets are placed and who pays the winnings. Solflare is the wallet we build for first.</p>
            <div className="row" style={{ marginTop: 32 }}>
              <Link className="btn" to="/app">Open the app</Link>
              <a className="btn ghost" href={inSolflare}>Open in Solflare</a>
              <a className="btn ghost" href={REPO_URL}>Read the code on GitHub</a>
            </div>
          </div>
        </section>
      </main>

      <footer className="wrap footer">
        <div><a className="logo" href="/">Tidemark</a></div>
        <div>
          <a href={REPO_URL}>GitHub</a>
          <a href={PHOENIX_URL}>Phoenix</a>
          <a href={WORLD_URL}>World</a>
        </div>
      </footer>
    </div>
  )
}
