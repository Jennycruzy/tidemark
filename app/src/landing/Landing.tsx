import { useState } from 'react'
import { Link } from 'react-router-dom'
import { LineChart } from '../app/charts'
import { DEMO_VIDEO_URL, MAINNET_TRANSACTIONS, PHOENIX_URL, REPO_URL, SOLFLARE_URL, WORLD_URL } from '../links'
import { BETTORS, FUNDING, PROTECTIONS, TIME_STAKES } from './data'
import { RESULTS_URL, SIX_YEAR_AVERAGE_PERCENT } from '../figures'
import series from './fundingSeries.json'

function Calculator() {
  const [i, setI] = useState(1)
  const s = TIME_STAKES[i]
  return (
    <div className="widget" id="calculator">
      <h3>Stake days</h3>
      <p className="hint">With a $1,000 deposit on Phoenix, from the funding it really earned.</p>
      <div className="seg" role="group" aria-label="Days to stake">
        {TIME_STAKES.map((t, n) => (
          <button key={t.days} aria-pressed={n === i} onClick={() => setI(n)}>
            {t.days} days
          </button>
        ))}
      </div>
      <div className="figure">
        <small>You get now, to bet with</small>
        <b>${s.advance.toFixed(2)}</b>
      </div>
      <div className="pair">
        <div className="figure">
          <small>Usually refilled in</small>
          <b>{s.typicalRefill} days</b>
        </div>
        <div className="figure">
          <small>Slowest 1 in 10</small>
          <b>{s.p90Refill} days</b>
        </div>
      </div>
      <div className="figure">
        <small>Your $1,000 deposit</small>
        <b>untouched</b>
      </div>
      <p className="source">The advance is what a {s.days}-day stake pays at the average funding rate from {FUNDING.from} to {FUNDING.to}. The longest refill was {s.longestRefill} days.</p>
    </div>
  )
}

export default function Landing() {
  const points = series.points.map(([t, v]) => ({ t, v }))
  return (
    <div>
      <header className="wrap nav">
        <a className="logo" href="/">Tidemark</a>
        <nav className="navlinks">
          <a className="hide-sm" href="#how">How it works</a>
          <a className="hide-sm" href="#safe">Safety</a>
          <a className="hide-sm" href={REPO_URL}>GitHub</a>
          <Link className="btn small" to="/app">Open the app</Link>
        </nav>
      </header>

      <main>
        <section className="wrap hero">
          <div>
            <h1>Bet on the match. Keep your deposit.</h1>
            <p className="lead">
              Stake days, not dollars. Deposit once and it earns every hour. When you want a stake in a match, you stake time: “30 days on Arsenal”. You get about 30 days of your earnings now, to bet with. If you lose, your deposit is untouched.
            </p>
            <div className="row">
              <Link className="btn" to="/app">Open the app</Link>
              <a className="btn ghost" href="#how">See how it works</a>
            </div>
            <p className="source" style={{ marginTop: 18, fontSize: 16 }}>Leave whenever you like. The most a stake can cost you is the advance you already spent.</p>
          </div>
          <Calculator />
        </section>

        <section className="section tint">
          <div className="wrap">
            <h2>Most people who bet lose</h2>
            <p className="sub">
              We drew {BETTORS.wallets} wallets at random from everyone holding an open prediction position on Solana and read their last 90 days.
            </p>
            <div className="stats">
              <div className="stat"><b>{BETTORS.lostPercent}%</b><span>of those with settled bets ({BETTORS.lost} of {BETTORS.settled}) lost money overall</span></div>
              <div className="stat"><b>${BETTORS.totalLostUsd.toLocaleString('en-US')}</b><span>was their combined loss</span></div>
              <div className="stat"><b>$0</b><span>of your deposit goes on the table with Tidemark</span></div>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <h2>A deposit that pays for your bets</h2>
            <p className="sub">
              You deposit SOL once. Tidemark keeps it on Phoenix, a Solana exchange, with an equal short, so price moves cancel out and your deposit holds its dollar value. When funding turns against the short, the program moves the deposit into dollars on Phoenix and waits. Phoenix pays the short every hour. That payment is the only money a stake ever spends.
            </p>
            <div className="example">
              <div>
                <div className="big">${FUNDING.earnedOn1000}</div>
                <p className="sub" style={{ marginTop: 12 }}>
                  earned by a $1,000 deposit from {FUNDING.from} to {FUNDING.to}, with its dollar value held. Funding was paid on {FUNDING.daysPositivePercent}% of days, {FUNDING.perYearPercent}% a year.
                </p>
              </div>
              <div className="card">
                <LineChart points={points} label="Funding earned by a $1,000 deposit, by day" />
                <p className="source">Funding earned by a $1,000 deposit on Phoenix, in dollars, one point a day. Source: Phoenix hourly funding in the repository’s evidence folder.</p>
              </div>
            </div>
            <p className="sub" style={{ marginTop: 32 }}>
              Six years of SOL funding, <a className="link" href={RESULTS_URL}>replayed</a> with Tidemark’s rule and its real switching costs: the hedge earned an average of {SIX_YEAR_AVERAGE_PERCENT}% a year, and it stepped aside into dollars whenever funding turned against it.
            </p>
          </div>
        </section>

        <section className="section tint" id="how">
          <div className="wrap">
            <h2>How it works</h2>
            <div className="steps">
              <div><div className="rule" /><h3>Deposit</h3><p>Put SOL into your own vault. It stays yours and you can take it out whenever you like.</p></div>
              <div><div className="rule" /><h3>Earn</h3><p>The vault keeps your deposit hedged on Phoenix and records its earnings every hour.</p></div>
              <div><div className="rule" /><h3>Stake days</h3><p>Choose a number of days. The program pays you that many days of expected earnings now.</p></div>
              <div><div className="rule" /><h3>Bet and get paid</h3><p>Buy a Yes or No position on a World market. Winnings arrive in your vault. If you lose, later earnings pay the advance back.</p></div>
            </div>
          </div>
        </section>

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
              <a href={PHOENIX_URL} style={{ textDecoration: 'none' }}>Phoenix</a>
              <a href={WORLD_URL} style={{ textDecoration: 'none' }}>World</a>
              <a href={SOLFLARE_URL} style={{ textDecoration: 'none' }}>Solflare</a>
            </div>
            <p className="sub">Phoenix holds the deposit and pays the earnings. World is where the bets are placed and who pays the winnings. Solflare is the wallet we build for first.</p>
            <div className="row" style={{ marginTop: 32 }}>
              <Link className="btn" to="/app">Open the app</Link>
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
