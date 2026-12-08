# Tidemark

**No-loss betting on Solana. Bet on the match, keep your deposit. Stake days, not dollars.**

You bet what your deposit earns, never the deposit.

Most people who bet on prediction markets lose money. We drew 150 wallets at random from everyone holding
an open prediction position on Solana and read their last 90 days: of those with settled bets,
**59% (35 of 59) lost money overall**, and together they were down **$16,284**
([sample and script](evidence/bettors/results.md)).
Larger studies find the same or worse: The Motley Fool counted about 313,000 Polymarket wallets across 210
markets resolved in 2025 and found that
[more than 82% lost money overall](https://www.fool.com/research/prediction-markets-vs-stock-market-returns/);
the Roosevelt Institute puts retail losses on Kalshi at
[$583.5 million](https://rooseveltinstitute.org/?p=22369) from July 2021 to May 2026.

**Tidemark lets you bet without putting your money on the table.** You deposit SOL once. Tidemark's
program keeps it on Phoenix as collateral with an equal short on SOL-PERP, so price moves cancel out and
the deposit holds its dollar value, while Phoenix funding pays the short every hour. If funding turns
against the short, the program moves the deposit into dollars on Phoenix and waits for it to turn back.
When you want a
stake in a match, you don't stake money. You stake **time**: "30 days on Argentina". The program pays you
an advance on those 30 days of your deposit's earnings now, in SOL. You buy the World position with it and attach
it to your stake. If it wins, World pays the winnings straight into your Tidemark vault. If it loses,
nothing is taken from your deposit: the earnings that come in over the next weeks pay the advance back.

[![tests](https://github.com/Jennycruzy/tidemark/actions/workflows/test.yml/badge.svg)](https://github.com/Jennycruzy/tidemark/actions/workflows/test.yml)
[![live on Solana mainnet](https://img.shields.io/badge/live-Solana%20mainnet-1f6f54)](https://solscan.io/account/xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57)
[![app](https://img.shields.io/badge/app-usetidemark.site-9fe870)](https://usetidemark.site)
[![demo video](https://img.shields.io/badge/demo%20video-3%20min-c4302b)](https://youtu.be/sopJvw74Sac)

[![Tidemark: no-loss betting on Solana](docs/img/landing.jpg)](https://usetidemark.site)

## Open it in seconds

No wallet, no install, no sign-up. Every link below opens something real.

| See | Open | Takes |
| --- | --- | --- |
| The demo video: a stake made, won and paid out on mainnet | [youtu.be/sopJvw74Sac](https://youtu.be/sopJvw74Sac) | 3 minutes |
| The app, showing a vault that is live on Solana mainnet | [usetidemark.site/app](https://usetidemark.site/app) | 10 seconds |
| A stake that won and one that lost, with every transaction | [usetidemark.site/app/stakes](https://usetidemark.site/app/stakes) | 10 seconds |
| What a stake of your days would buy on World right now | [usetidemark.site/app/stake](https://usetidemark.site/app/stake) | 20 seconds |
| Place a practice stake yourself: pick days and a live World market, no wallet and no money, settled by World's real result | [usetidemark.site/app/stake](https://usetidemark.site/app/stake) | 1 minute; a result in 15 minutes or less on the BTC market |
| The app inside Solflare, wallet already connected | [Open in Solflare](https://solflare.com/ul/v1/browse/https%3A%2F%2Fusetidemark.site%2Fapp?ref=https%3A%2F%2Fusetidemark.site) | 10 seconds, on a phone with Solflare |
| The winnings of a time-stake paid out to its owner, on chain | [`withdraw_winnings` on Solscan](https://solscan.io/tx/4ps5SKBdmkogaqyQpZTdvdSknKDAzMxS8vccbXjUXmMGLyLkLdsRf4SyUx1ak6euwFjHffw5Pam76W4ES8FsCFdP) | 10 seconds |
| The program, deployed on mainnet | [`xwcaDqNy…ukg57` on Solscan](https://solscan.io/account/xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57) | 10 seconds |
| The tests passing on the latest commit | [GitHub Actions](https://github.com/Jennycruzy/tidemark/actions/workflows/test.yml) | 10 seconds |

| The vault, live | Staking days |
| --- | --- |
| [![The live vault, dark theme](docs/img/vault.jpg)](https://usetidemark.site/app) | [![Choosing days and a market](docs/img/stake-days.jpg)](https://usetidemark.site/app/stake) |

## What is built

- **A Solana program, live on mainnet.** One program written with Pinocchio, 13 instructions, holding a
  real deposit on Phoenix with an equal short and paying real advances.
- **The whole loop, run with real money.** Days staked, the advance paid, a World position bought and
  attached, World's payout received, the winnings credited and withdrawn, and deposit taken back out by the owner:
  [eight transactions](#live-on-mainnet).
- **A web app that works before you connect anything.** It reads the live vault, prices a stake against
  the vault's own recorded funding, lists World's live markets and shows every stake's result. Light and
  dark, phone and desktop.
- **A keeper that runs around the clock.** It records the vault's funding every hour, keeps the short equal
  to the SOL, and watches the markets that stakes are waiting on: the winning stake was credited one second
  after World paid.
- **Tests against the real thing.** 182 program tests run every instruction against Phoenix's own mainnet
  binaries; the keeper has 72 tests and the app 177.
- **Numbers from public data, with the scripts.** A $1,000 hedged SOL deposit on Phoenix earned $38.18 from
  1 September to 7 December 2026; over six years of SOL funding the same rule earned 8.1% a year on average
  and the deposit never stood below its start.

## How it earns, and who it is for

A $1,000 hedged SOL deposit on Phoenix earned **$38.18** in funding from 1 September to 7 December
2026 ([replay](evidence/funding/results.md)). That is the money a time-stake spends, and the only money it
ever spends. You can leave whenever you like: the most a stake can cost you is the advance you already
spent. Holding the deposit has small costs of its own, measured on Phoenix's real code: about 0.2% of
the deposit in a sharp price move, and under 1% on a day when funding turns hard against the hedge
([the table](#measured-not-guessed)).

Keeping your money and playing only with what it earns is not a new habit. In the UK,
[over 22 million people](https://www.nsandi.com/about-us/press-releases/2026/nsi-reduces-prize-fund-rate-lengthens-odds-premium-bonds)
hold £139.6 billion in Premium Bonds
([NS&I annual report 2025-26](https://assets.publishing.service.gov.uk/media/6aeb0bfee87b2eb305b3ef7b/nsandi-annual-report-and-accounts-2025-26.pdf)),
savings that pay prizes in place of interest. Tidemark is that habit for people who would rather pick the
match themselves.

The bets are already there to be made. Read from World's own live data on 8 December 2026, World had
**2,058 live markets** and **$280,794 in open positions**, with 897 trades in the 24 hours before
([figures and script](evidence/world/results.md)).

Built on **[Phoenix](https://phoenix.trade)** (the savings engine) and **[World](https://world.xyz)**
(where stakes are bet, and who pays the winnings), as one Solana program written with Pinocchio, with a
web app in [`app/`](app) and a keeper in [`keeper/`](keeper). **[Solflare](https://solflare.com)** is the wallet it is built for first: the landing page's
"Open in Solflare" link opens the app inside the wallet, already connected. World's docs describe its outcome tokens as
"ready to plug into yield, lending, or hedging products built on top"; Tidemark is one.

## Live on mainnet

- **App:** [usetidemark.site](https://usetidemark.site) (landing page at `/`, the app at `/app`)
- **Program:** [`xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57`](https://solscan.io/account/xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57),
  the same bytes the tests run
- **Settings account:** [`4XBrhuz6…CmLmL`](https://solscan.io/account/4XBrhuz6ek96MdxYMzxN9TNW9ap6BpbfSwxZ8spCmLmL), written once

A real vault is open with 0.5 SOL in it, hedged on Phoenix, with a keeper recording its funding every hour:

| Step | Transaction |
| --- | --- |
| Settings written once | [`4sdfSHVG…`](https://solscan.io/tx/4sdfSHVG2BeBVMnNwVsKio2CWmh7jFrj7pw9bnFB5N9AemRefW9JeNTvB3c6bY5rFfuNPwnchG6cW4fqxdThDAtU) |
| The vault's program address registered as a Phoenix trader, co-signed by Phoenix | [`5mM7fVZY…`](https://solscan.io/tx/5mM7fVZYRPyct1SEZ5wQvPEg1FFn5dKEKD25FsJrpoCyVGJzUxFNVDuYoiczggHgJcVQZ6Xc7BQZfuvt8M4o4XAF) |
| Vault opened | [`5oc32qyY…`](https://solscan.io/tx/5oc32qyYDDMYRia8cMEGXa6GnHmryJ6ZRXBYnCvRmKFPvW8ie6i9j6WrCh1FdZuYYcwKR4JhnJHYWdNxyCV7Y2sT) |
| 0.5 SOL deposited as native SOL collateral | [`42VrwhVT…`](https://solscan.io/tx/42VrwhVTgZni2jQ3SyEDHhmB2MwhHv62cuXvwhTqZtMXrDkArxzuK1187mzjFTaBtLtLU8E7ZFYscfHUSHS2DJVy) |
| Equal short opened and the stop armed | [`2FgqCG5C…`](https://solscan.io/tx/2FgqCG5CWTXJPqhJZdpQKj8fJKaGEnWgKJs9LZj4X4CHCMBUYF4nquNLrSwqznYAYkG124hkjvng9NXkiJDE54ua) |
| First hourly reading | [`2RmQY8qN…`](https://solscan.io/tx/2RmQY8qNPPuaY6iN6VNcvwB3VkY61z4YKeUtUnNJHCFgLinP9Vu6fiZbdFJpbvXv8dAG4w4i1a1PyJoTSUxe3eaZ) |
| A World position bought with SOL straight into the vault's own account | [`H7XBJ6Zo…`](https://solscan.io/tx/H7XBJ6ZoGjvkynw2aNB4jSBAMMVgmbh7n3JcbVQmQ5ua8qR3E8Ky1Mjmbao1LVAkNjb6uWQy1urYiQ2ZzGkiNFs) |

The full loop of a time-stake has run on mainnet with real money, on World's hourly "SOL price up in next
60 mins?" market:

| Step | Transaction |
| --- | --- |
| 30 days staked; the program pays the advance in SOL | [`34C2vNh1…`](https://solscan.io/tx/34C2vNh1wXv6eT9TbE54NDHkvtu2VNN8dtqqPf7SH5C3rC1T468pYDVbmN44zvD4qGHEhuQvKrq2K4etuE7pTutp) |
| The advance buys a No position on World, delivered to the vault's own account | [`4r4mAWYF…`](https://solscan.io/tx/4r4mAWYFLzFauVFgyNXxD143tTSHJn1PyqNSmgbnaxFfbJFwD2BrQtKYwUg5L4hnG6d8vWjsF2YBB6LqACeSrfzm) |
| `attach` checks the market from its bytes and links the position to the stake | [`4Ao5MiK6…`](https://solscan.io/tx/4Ao5MiK64jXKjYD7nyScbCykX9FKtWd4yq9ir4zMnDkvgqBrSAg6zVF4EPpVbSGtPefQ5cTPoe4aCdp8yJuNU65V) |
| The market is decided; World burns the tokens and pays CASH into the vault | [`2FrMNxZS…`](https://solscan.io/tx/2FrMNxZSsGsq8zCw3GG1fiuyjmpjBg3NxuijUcWX4s4orbuDjj8MtiWRnAWDismpZyzLwVr7rKTAcXiw2xVKYdrf) |
| `credit`, one second later, counts it as the stake's winnings | [`HLw8LCor…`](https://solscan.io/tx/HLw8LCorc2nxdWyf67Chg7dshMpAFBqCvGhL7i8Ger41NMoEJiPsN8pwfeentGbzFebD5V2P2j6sUWgTrkKELJz) |
| `withdraw_winnings` pays the CASH to the owner | [`4ps5SKBd…`](https://solscan.io/tx/4ps5SKBdmkogaqyQpZTdvdSknKDAzMxS8vccbXjUXmMGLyLkLdsRf4SyUx1ak6euwFjHffw5Pam76W4ES8FsCFdP) |
| A stake on the losing side, credited with nothing; nothing more taken from the deposit | [`2banCoTr…`](https://solscan.io/tx/2banCoTrx4gkc8s3go25iNt7FC7SQqVj6MhkkZFPBx39oKxfZx6s7m4v5Wfua3T1oEQQpyPsiExoFHyjupgvmmLz) |
| `withdraw` returns part of the deposit to its owner while the hedge stays on | [`3yfZG96C…`](https://solscan.io/tx/3yfZG96CPWW7f6YzJaBv8XoDFTEN8ov8nUK1GBtUCLQspnk7D7PSJ3DSdigCLVKY1SgS9byWF12Cnnkqo5KCb2ar) |

The vault staked both sides of that market on purpose, to put a win and a loss on chain in the same hour.

Before any of this ran on mainnet, the whole sequence was rehearsed on a fork of mainnet state with the
real Phoenix, Ember and Jupiter programs ([results](evidence/fork/results.md)).

## Judges: start here

| | What you check | Needs | Time |
| --- | --- | --- | --- |
| **A** | A live vault on mainnet: its deposit, hourly readings, stakes and every transaction | A browser, no wallet | 1 min |
| **B** | The whole program, against Phoenix's real mainnet binaries | A Linux or macOS machine with Rust | 10 min |
| **C** | World paying winnings into an account a program owns, on mainnet | A browser | 1 min |
| **D** | Every number on this page, from public data | Python 3 | 3 min |

**A. Watch a live vault**

Open [usetidemark.site/app](https://usetidemark.site/app) with no wallet. The app shows the
vault that is open on mainnet: the deposit, what it has earned hour by hour, and on
[Stakes](https://usetidemark.site/app/stakes) each stake with the market it bet on, its result and
links to its transactions. [Stake days](https://usetidemark.site/app/stake) prices a stake against
the vault's recorded funding and lists World's live markets. Everything on those pages is read from the
chain and from World; nothing is a mock.

**B. Run the program's tests**

The tests load the exact Phoenix, Ember, Hawkeye and Flight programs that run on mainnet into
[LiteSVM](https://github.com/LiteSVM/litesvm), through Phoenix's own `phoenix-rise-litesvm-test` fixtures.
Every deposit, short, stop, swap and funding payment below is executed by Phoenix's real code.

```sh
git clone https://github.com/Jennycruzy/tidemark && cd tidemark
cargo build-sbf --manifest-path programs/tidemark/Cargo.toml
PHOENIX_MAINNET_BPF_PROGRAMS=1 cargo test --workspace
```

**182 tests pass**, including the attacks in [Safe by design](#safe-by-design) and the price shocks in
[Measured, not guessed](#measured-not-guessed). To watch one flow, run
`cargo test --test vault_lifecycle -- --nocapture` (open, deposit, hedge, withdraw) or
`cargo test --test spikes -- --nocapture` (SOL up 300% with nobody watching).

**C. See World pay a program-owned account**

Tidemark's vault is a program address, not a wallet. World's settlement crank already pays such
addresses: in [this mainnet transaction](https://solscan.io/tx/2nS6d9kdqJ2kxNtjCnVTaHsMoxDHLEmBq8WCJrM9DnF5Bbjc9txLDzBS4KiKBjRSBHkg9Vt9XkSbSTjTGLBC1MJi)
it burned 27.44 outcome tokens held by the off-curve owner `Ae52671Q…kw24` and paid 27.44 CASH into that
owner's CASH account, with no claim. `attach` and `credit` are built on exactly that path.

**D. Regenerate the numbers**

```sh
python3 scripts/funding_replay.py --cached   # funding, the switch rule and time-stakes, from the saved series
python3 scripts/funding_replay.py            # the same, pulled fresh from Phoenix, Hyperliquid and Binance (no keys)
python3 scripts/bettor_sample.py --cached    # the random bettor sample
```

## How a time-stake works

1. **Deposit.** `deposit` moves SOL into the vault's Phoenix trader account as native SOL collateral.
2. **Hedge.** `hedge` opens a SOL-PERP short the same size as the SOL, in whole 0.01 SOL lots, and arms a
   stop 25% above the mark. Anyone can call it; it takes no numbers.
3. **Earn.** Every hour `observe` records the vault's funding, quote balance and position, read from
   Phoenix through Hawkeye, and keeps a total for each day. Anyone can call it, once an hour. Staking
   opens after six readings.
4. **Stake days.** `stake` takes one number from you, the days, and works out the advance itself: the
   lower of the vault's trailing 7-day and 3-day funding rate, times one half, times the days. It pays the
   advance to you in SOL and shrinks the short by the same SOL, so the short never exceeds what is held.
   The total advanced and not yet paid back is capped at 5% of the deposit's value, and `stake` is refused
   while the vault is not earning (its recent funding is not positive, or the hedge is off).
5. **Bet on World.** Buy a YES or NO position on world.xyz and move the tokens into the vault's account.
   `attach` checks, from the account bytes alone, that the market is a real World market that settles in
   CASH and is still open, and links the position to your stake.
6. **Get paid.** When World decides the market, its crank burns the tokens and pays CASH into the vault.
   `credit` counts it as your winnings, capped by what actually arrived and by the market's own redemption
   value. `withdraw_winnings` pays it to you, and only to you. The keeper watches the markets that stakes
   are waiting on and sends `credit` within seconds of the decision.
7. **Refill.** Funding that comes in after the stake pays the advance back. There is no lender behind the
   advance: it comes out of your own vault and your own later earnings refill it, so if earnings run
   slower than the quote, the refill simply takes longer. Your deposit can always be withdrawn; `withdraw`
   sends it to you and nobody else. Withdrawn before the refill is done, it comes back less the part of the
   advance not yet paid back, which the cap above keeps to at most 5% of the deposit's value.
8. **Step aside when funding turns.** `switch` turns the hedge off when the vault's own funding over the
   last 30 days is negative: it closes the short and sells the SOL for Phoenix dollars (PhUsd, redeemable
   1:1 for USDC), so the deposit keeps its dollar value while it waits. When the market's last 30 days are
   no longer negative it buys the SOL back and opens the equal short again. Anyone can call it; the amounts
   and the least accepted come from Phoenix's oracle, never from the caller.

```
        you                         Tidemark program                         Phoenix
 deposit SOL  ───────────▶  vault PDA (trader authority)  ──── CPI ────▶  SOL collateral
                             hedge / observe / switch     ──── CPI ────▶  SOL-PERP short, stop, funding
 stake 30 days ◀── SOL ───  advance from recorded funding
                                                                              World
 buy YES on world.xyz ─────▶ vault's outcome token account ── attach ──▶  market account checked
                             vault's CASH account  ◀──── auto-redeem ────  crank pays CASH
 withdraw_winnings ◀── CASH  credit (capped)
```

## Why Tidemark only works on Solana

**A time-stake needs a deposit that earns on its own, a bet that pays without being claimed, and one
program that holds both. On Solana that program can be the trader on Phoenix and the holder on World at
the same time.**

- **Phoenix lets a program be the trader.** Registration accepts a PDA as the trader authority, so the
  deposit sits in a Phoenix account that only Tidemark's code can act for, and only for its owner. No
  custodian, no off-chain key.
- **Native SOL collateral on Phoenix.** While hedged, the deposit stays SOL. There is no USDC conversion on the way in,
  and SOL withdrawals have no fee.
- **Hourly funding, readable on chain.** Hawkeye exposes position, margin and funding to other programs,
  so stake prices come from on-chain readings, not from a server.
- **World positions are tokens a program can hold.** Outcome tokens move into the vault like any
  Token-2022 token, and World's crank pays the holder directly when a market is decided.
- **Fast settlement keeps the loop short.** World's 5-, 15- and 60-minute markets were decided 1 to 7
  seconds after they closed in the mainnet markets we read.

## Every Phoenix, World and Solflare part Tidemark uses

| Part | What it does in Tidemark | Where |
| --- | --- | --- |
| Phoenix trader registration (PDA authority) | The vault PDA is the trader; only Tidemark signs for it | [`open_vault.rs`](programs/tidemark/src/instructions/open_vault.rs), [`tests/register_vault_trader.rs`](programs/tidemark/tests/register_vault_trader.rs) |
| Native SOL collateral (realloc, sync, withdraw) | Deposits and withdrawals stay in SOL | [`phoenix.rs`](programs/tidemark/src/phoenix.rs), [`deposit.rs`](programs/tidemark/src/instructions/deposit.rs), [`withdraw.rs`](programs/tidemark/src/instructions/withdraw.rs) |
| Market orders (Rise CPI) | Open, grow and shrink the short; reduce-only when shrinking | [`hedge.rs`](programs/tidemark/src/instructions/hedge.rs), [`cpi.rs`](programs/tidemark/src/cpi.rs) |
| Conditional orders | One stop on every short, re-armed on each hedge | [`hedge.rs`](programs/tidemark/src/instructions/hedge.rs), [`tests/stop.rs`](programs/tidemark/tests/stop.rs) |
| Hawkeye views (margin, asset, funding) | Every reading, price limit, health check and stake price | [`hawkeye.rs`](programs/tidemark/src/hawkeye.rs), [`observe.rs`](programs/tidemark/src/instructions/observe.rs) |
| Market funding index | Decides when the hedge comes back on; stale readings are refused |
| Ember (PhUsd and USDC) | A withdrawal while the hedge is off is redeemed 1:1 to USDC in the same transaction | [`keeper/src/route.ts`](keeper/src/route.ts) | [`switch.rs`](programs/tidemark/src/instructions/switch.rs) |
| `swap_native` with pinned routers, both directions | Moves the deposit into Phoenix dollars and back, and clears a loss by selling just enough SOL, at floors the program computes | [`venue.rs`](programs/tidemark/src/venue.rs), [`tests/swap_native.rs`](programs/tidemark/tests/swap_native.rs) |
| Real mainnet binaries in LiteSVM | Every test runs Phoenix's own code | [`tests/common/real.rs`](programs/tidemark/tests/common/real.rs) |
| World market accounts | `attach` checks authority, CASH settlement, YES/NO mints and decision slot | [`world.rs`](programs/tidemark/src/world.rs), [`attach.rs`](programs/tidemark/src/instructions/attach.rs) |
| World Token-2022 outcome tokens | Held in the vault's own token account, one stake per mint | [`attach.rs`](programs/tidemark/src/instructions/attach.rs), [`tests/attach.rs`](programs/tidemark/tests/attach.rs) |
| World auto-redemption and redemption value | `credit` counts the CASH World paid, capped by the market's redemption value | [`credit.rs`](programs/tidemark/src/instructions/credit.rs), [`tests/credit.rs`](programs/tidemark/tests/credit.rs) |
| Solflare wallet adapter | Solflare is the wallet the app offers to connect; every deposit, stake and withdrawal is signed there. Connecting was checked with a real Solflare wallet on 8 December 2026 | [`app/src/app/context.tsx`](app/src/app/context.tsx) |
| Solflare browse deep link | "Open in Solflare" on the landing page opens the app in the wallet's own browser, already connected, on a phone | [`app/src/links.ts`](app/src/links.ts), [`app/src/links.test.ts`](app/src/links.test.ts) |

## Measured, not guessed

- **Funding.** Phoenix SOL-PERP paid shorts **14.4% a year** from 1 September to 7 December 2026,
  positive on 95% of days; the worst 30 days still paid 0.52%.
  ([results](evidence/funding/results.md), raw hourly series in [`evidence/funding/`](evidence/funding))
- **Six years, bad ones included.** Replayed over Binance's SOL funding from September 2020 to December
  2026 with Tidemark's switch rule and the measured cost of every switch charged, the hedge earned
  **8.1% a year** on average and the deposit never stood below its starting value. In 2022, when an
  always-on short lost 16.5%, the rule held the result to −0.6%.
  ([year by year](evidence/funding/results.md#six-years-of-sol-funding-year-by-year))
- **Stepping aside keeps the dollar value.** On Phoenix's real code, a full off-and-on round trip with SOL
  moving 30% while the hedge was off cost 0.16% to 0.30% of the deposit
  ([`tests/hedge_off.rs`](programs/tidemark/tests/hedge_off.rs)).
- **Time-stakes.** On Phoenix SOL, a 30-day stake priced the way the program prices it typically paid
  $5.20 per $1,000 deposited; funding typically earned it back in 16 days (90th percentile 27, longest 35). ([table](evidence/funding/results.md#time-stakes-on-phoenix-sol))
- **Price shocks, on Phoenix's real code.** A hedged 10 SOL deposit (1,500 USD) was pushed through each
  shock below and then fully withdrawn ([`tests/spikes.rs`](programs/tidemark/tests/spikes.rs)):

  | Shock | Deposit cost |
  | --- | --- |
  | SOL +30% in one hour | 3.07 USD (0.20%) |
  | SOL +60% over a day (stop fires at hour 10) | 3.07 USD (0.20%) |
  | SOL −40% | 3.09 USD (0.21%) |
  | SOL +300% with nobody watching, then `rebalance` | 3.02 USD (0.20%) |
  | Funding turns hard against the short for a day | 14.57 USD (0.97%, the funding itself) |

  The fixed cost in each case is Phoenix's trading fees and the swap that clears the loss.
- **182 program tests**: integration tests that run every instruction against Phoenix's real mainnet
  binaries, plus property tests that throw random inputs at the program's math (hedge size, stake limit,
  swap floors, cost reserve, credit cap, rebalance size) and check the rules above never break. The keeper
  has 72 tests and the app 177, including swap routes checked byte for byte against real mainnet Phoenix
  swaps.

## Safe by design

These rules are enforced by the program and attacked by tests, not promised.

| Rule | How it is enforced | Tested in |
| --- | --- | --- |
| The deposit is never bet. Value leaves only to its owner. | `withdraw` and `withdraw_winnings` pay only the owner's own accounts; a stake pays only the advance | [`withdraw.rs`](programs/tidemark/tests/withdraw.rs), [`winnings.rs`](programs/tidemark/tests/winnings.rs), [`properties.rs`](programs/tidemark/tests/properties.rs) |
| Advances stay under a fixed share of the deposit | `stake` refuses past the cap | [`stake.rs`](programs/tidemark/tests/stake.rs) |
| The short never exceeds the SOL held | Checked after every hedge, stake and withdraw | [`hedge.rs`](programs/tidemark/tests/hedge.rs), [`properties.rs`](programs/tidemark/tests/properties.rs) |
| Only real World markets can be attached | Owner program, authority, CASH settlement, mint and decision slot checked from bytes; one stake per mint | [`attach.rs`](programs/tidemark/tests/attach.rs) |
| No key can move, freeze or redirect funds | The only privileged key can pause new stakes; deposits, withdrawals and winnings never look at it | [`stake.rs`](programs/tidemark/tests/stake.rs) |
| Nobody types in a price | `hedge`, `observe`, `switch`, `credit` and `rebalance` take no numbers; `stake` takes only days; swap amounts and floors come from Phoenix's oracle | [`hedge.rs`](programs/tidemark/tests/hedge.rs), [`switch.rs`](programs/tidemark/tests/switch.rs), [`rebalance.rs`](programs/tidemark/tests/rebalance.rs) |
| A swap route can only swap | Routes come from the caller, so every step is checked: pinned programs only, the System and Token programs limited to transfer, sync and close-to-vault, no winnings or position account in a route, and the vault's signing address unchanged afterwards | [`real_route.rs`](programs/tidemark/tests/real_route.rs) |
| Settings are fixed at setup | `init_config` runs once and only for the program's upgrade authority; nothing writes the config again | [`init_config.rs`](programs/tidemark/tests/init_config.rs) |

Attacks the tests make: withdrawing to a stranger, staking past the cap, attaching a look-alike market from
another authority, a mint that is not the market's, a decided market, another vault's stake, a pre-funded
marker address, crediting the same CASH to two stakes, dust sent to block a credit, a swap route through an
unpinned program, a route that pays below the oracle floor, a route that tries to reassign the vault's
signing address, approve a spender, change a token account's owner or reach the winnings, switching on a stalled funding index, forged
numbers passed to `switch`, and a withdrawal while new stakes are paused.

## What we found building it

The full list, each with the test that shows it, is in [docs/findings.md](docs/findings.md). Highlights:

- **Phoenix does not cap a short at the collateral.** A 1-lot short on a 0.001 SOL deposit is accepted,
  so "never a net short" has to be the program's job, and it is.
- **The loss-clearing swap sits exactly at Solana's call-depth limit.** Tidemark → Phoenix → router → pool
  → token is five levels; one more fails. Nothing can sit between Tidemark and Phoenix.
- **The vault had to be two accounts**, because Phoenix's swap route spends the signer's lamports as a
  plain system account, which an account with data cannot be.
- **Swap routes are chosen by the caller**, so the program pins the router programs and computes the amount
  and floor itself; anything else is refused.
- **Switching the hedge costs money.** A switch sells or buys back the whole deposit. A rule that looked
  back one week switched 96 times in six years; looking back 30 days, with seven days between switches,
  switched 24 times and earned more.
- **Phoenix resets its running funding total when a position closes or opens**, so a switch would have read
  as a one-day gain. Hours with no position now count as zero.
- **A real mainnet swap route calls six programs**, and Phoenix's dollar is PhUsd, issued against USDC by
  Ember. The route builder packs a live Jupiter quote into the exact bytes Phoenix expects.

## Words we use

| Word | Meaning |
| --- | --- |
| Deposit | The SOL you put in. It is never bet. |
| Hedge | A short on SOL-PERP the same size as the SOL held, so price moves cancel out |
| Funding | The hourly payment between long and short traders on Phoenix; lately paid to shorts |
| Stake (days) | What you put on an outcome: days of your deposit's future earnings |
| Advance | The SOL a stake pays you now, worked out from funding the vault recorded |
| Refill | Funding that comes in after a stake, paying the advance back |
| World position | A token from World that pays 1 CASH per share if its outcome happens |
| CASH | World's settlement token |
| Switch | Turning the hedge off when its funding over the last 30 days is negative, and back on when the market's is not |
| Phoenix dollars | PhUsd, Phoenix's dollar token, redeemable 1:1 for USDC. Where the deposit waits while the hedge is off |
| Reserve | A setting: a share of the first earnings the program can hold back before any stake is allowed. Set to zero in this deployment |

## Program reference

Program id: `xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57`. Thirteen instructions, all
documented with their accounts in [docs/program.md](docs/program.md):

| Tag | Instruction | Who may call it |
| --- | --- | --- |
| 0 | `init_config` | The program's upgrade authority, once |
| 1 | `open_vault` | The owner |
| 2 | `deposit` | The owner |
| 3 | `hedge` | Anyone (no numbers) |
| 4 | `observe` | Anyone, once an hour (no numbers) |
| 5 | `withdraw` | The owner, to the owner |
| 6 | `stake` | The owner (days only) |
| 7 | `switch` | Anyone (no numbers) |
| 8 | `pause_new_stakes` | The pause key; blocks new stakes only |
| 9 | `attach` | The owner |
| 10 | `credit` | Anyone, once per stake (no numbers) |
| 11 | `withdraw_winnings` | The owner, to the owner |
| 12 | `rebalance` | Anyone, only when the vault is unhealthy |

## Run it

Rust 1.100.1 (pinned in `rust-toolchain.toml`) and the Solana CLI with `cargo build-sbf`.

```sh
cargo build-sbf --manifest-path programs/tidemark/Cargo.toml
PHOENIX_MAINNET_BPF_PROGRAMS=1 cargo test --workspace
```

`PHOENIX_MAINNET_BPF_PROGRAMS=1` makes the fixtures fetch Phoenix's mainnet program binaries once and cache
them (set `PHOENIX_MAINNET_BPF_PROGRAM_CACHE_DIR` to choose where). Two helper programs live next to
Tidemark for tests only and are never deployed: `programs/test-venue` stands in for a swap pool on the local
exchange, and `programs/test-forwarder` lets the Phoenix behaviour tests act as a trader directly.

The web app (landing page at `/`, the app under `/app`) and the keeper:

```sh
cd app && npm ci && npm test && npm run dev        # Solflare first; World markets, stake days, your stakes
cd keeper && npm ci && npm test                    # observe, switch, credit and rebalance for every vault
```

The keeper calls only the instructions anyone may call, and has a dry-run mode that simulates and prints
what it would send (`keeper/.env.example`).

## What was built during the hackathon

All of it. The Tidemark program (13 instructions, vault and stake state, the switch rule with its dollar
state, the cost reserve, stake pricing, the stop, loss clearing through pinned routes, World attach and
credit), its tests against Phoenix's real binaries, the web app, the keeper and its swap-route builder, the
World fixtures read from mainnet, the funding and bettor studies with their scripts, and these docs.

Taken from others: Pinocchio for the program; Phoenix's Rise SDK crates (`phoenix-rise-ix`,
`phoenix-rise-accounts`, `phoenix-rise-math`) for instruction encodings in tests, and
`phoenix-rise-litesvm-test` for the local exchange with mainnet binaries.

## Status

Tidemark is live on mainnet with one vault so far, opened by its builder with 0.5 SOL. The program has
not been audited. An advance follows the vault's own recent funding, so it moves with the market: on
8 December 2026 a 30-day stake advanced about $2.59 per $1,000 deposited, against a typical $5.20 over the
autumn. World closes an hourly market's account seconds after it is decided, and `credit` reads that
account, so the keeper has to be quick; the vault's first two winning stakes were not credited inside
that window, and the CASH World paid for them (0.35, beside 0.10 from a position bought before any stake
existed) still sits in the vault's account, not counted as winnings ([findings](docs/findings.md#world)).

## License

[MIT](LICENSE)
