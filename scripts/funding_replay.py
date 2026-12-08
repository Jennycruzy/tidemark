#!/usr/bin/env python3
"""Replay Phoenix, Hyperliquid and Binance funding to check the numbers in the README.

Pulls hourly funding from public APIs (no keys), saves the raw series under
evidence/funding/, and writes evidence/funding/results.md.

    python3 scripts/funding_replay.py            # pull, then replay
    python3 scripts/funding_replay.py --cached   # replay the saved series only

Rates are per hour, as a fraction of position value. A positive rate means
longs pay shorts, which is what a hedged Tidemark deposit (SOL held + an equal
SOL-PERP short) earns.
"""

import argparse
import json
import os
import statistics
import sys
import time
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "evidence", "funding")

PHOENIX = "https://perp-api.phoenix.trade/v1/funding/{sym}/rates?startTime={a}&endTime={b}"
HYPERLIQUID = "https://api.hyperliquid.xyz/info"
BINANCE = "https://fapi.binance.com/fapi/v1/fundingRate?symbol={sym}USDT&startTime={a}&limit=1000"

PHOENIX_START = "2026-09-01"
HYPERLIQUID_START = "2025-12-07"
BINANCE_START = "2020-09-14"  # first full day of SOL perpetual funding on Binance
END = "2026-12-07"

HOURS_PER_YEAR = 8760
STAKE_DAYS = (7, 14, 30)
HAIRCUT = 0.5  # the program advances half of what the recorded rate would earn
# A switch closes or reopens the short and sells or buys back the whole deposit.
# The program's tests measure 0.16% to 0.30% for a full off-and-on round trip
# (tests/hedge_off.rs), so each switch is charged half of the upper figure.
SWITCH_COST = 0.0015
LOOKBACK_DAYS = 30
MIN_DAYS_OFF = 7
DWELL_DAYS = 7
DEPOSIT_USD = 1000.0


def ts(day):
    return int(datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp())


def get(url, body=None):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"User-Agent": "funding-replay", "Content-Type": "application/json"}
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, data=data, headers=headers)
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception as e:  # network hiccups: retry, then fail loudly
            last = e
            time.sleep(2 * (attempt + 1))
    sys.exit(f"request failed: {url}: {last}")


def pull_phoenix(sym, start, end):
    """Phoenix serves at most ~6 days per call."""
    rows, a = {}, start
    while a < end:
        b = min(a + 6 * 86400, end)
        d = get(PHOENIX.format(sym=sym, a=a * 1000, b=b * 1000))
        for r in d.get("rates", []):
            t = int(r["timestamp"])
            if start <= t < end:
                rows[t] = float(r["fundingRatePercentage"]) / 100.0
        a = b
        time.sleep(0.3)
    return sorted(rows.items())


def pull_hyperliquid(coin, start, end):
    """Hyperliquid returns up to 500 hourly rows per call."""
    rows, a = {}, start * 1000
    while a < end * 1000:
        d = get(HYPERLIQUID, {"type": "fundingHistory", "coin": coin, "startTime": a, "endTime": end * 1000})
        if not d:
            break
        for r in d:
            rows[int(r["time"]) // 1000] = float(r["fundingRate"])
        nxt = int(d[-1]["time"]) + 1
        if nxt <= a:
            break
        a = nxt
        time.sleep(0.3)
    return sorted((t, v) for t, v in rows.items() if start <= t < end)


def pull_binance(sym, start, end):
    """Binance settles funding every 8 hours and returns up to 1,000 rows per
    call. Each settlement is spread evenly over the 8 hours before it, so the
    series lines up with the hourly ones."""
    rows, a = {}, start * 1000
    while a < end * 1000:
        d = get(BINANCE.format(sym=sym, a=a))
        if not d:
            break
        for r in d:
            t = int(r["fundingTime"]) // 1000 // 3600 * 3600
            for h in range(8):
                rows[t - h * 3600] = float(r["fundingRate"]) / 8
        if len(d) < 1000:
            break
        a = int(d[-1]["fundingTime"]) + 1
        time.sleep(0.3)
    return sorted((t, v) for t, v in rows.items() if start <= t < end)


def apr(r):
    return sum(r) / len(r) * HOURS_PER_YEAR


def daily(r):
    return [sum(r[i:i + 24]) for i in range(0, len(r) - 23, 24)]


def worst_window(r, hours):
    if len(r) < hours:
        return None
    s = sum(r[:hours])
    worst = s
    for i in range(hours, len(r)):
        s += r[i] - r[i - hours]
        worst = min(worst, s)
    return worst


def rule(values):
    """The program's switch rule, replayed hour by hour. It keeps a total per
    UTC day, as the vault does. The hedge turns off when the funding it earned
    over the last complete days (at least 7, at most 30) is negative, and back
    on once the market's last 30 complete days are no longer negative, with at
    least 7 days between switches. While off the deposit is held in dollars
    and earns nothing. Each switch sells or buys back the whole deposit, and
    its cost is charged to the deposit.

    Yields (earned this hour after any switch cost, hedge on, switched)."""
    earned_days, market_days, e_day, m_day = [], [], 0.0, 0.0
    on, last = True, None
    for i, x in enumerate(values):
        was_on = on
        e = x if on else 0.0
        e_day += e
        m_day += x
        flipped = False
        if (i + 1) % 24 == 0:
            earned_days.append(e_day)
            market_days.append(m_day)
            e_day = m_day = 0.0
            n = len(earned_days)
            if last is None or i - last >= DWELL_DAYS * 24:
                if on and n >= MIN_DAYS_OFF and sum(earned_days[-LOOKBACK_DAYS:]) < 0:
                    on, flipped = False, True
                elif not on and n >= LOOKBACK_DAYS and sum(market_days[-LOOKBACK_DAYS:]) >= 0:
                    on, flipped = True, True
                if flipped:
                    last = i
        yield e - (SWITCH_COST if flipped else 0.0), was_on, flipped


def switched(r):
    """Yearly earnings under the switch rule, the deepest the deposit ever
    stood below its starting value, and the number of switches."""
    cum, path, switches = 0.0, [], 0
    for e, _, flipped in rule(r):
        cum += e
        switches += flipped
        path.append(cum)
    return cum / len(r) * HOURS_PER_YEAR, min(0.0, min(path)), switches


def by_year(rows):
    """The switch rule again, reported per calendar year: what the hedge earned
    after switch costs, how many hours it was on, and the hours in the year."""
    out = {}
    for (t, x), (e, on, flipped) in zip(rows, rule([v for _, v in rows])):
        y = datetime.fromtimestamp(t, tz=timezone.utc).year
        o = out.setdefault(y, {"earned": 0.0, "raw": 0.0, "on": 0, "hours": 0, "switches": 0})
        o["earned"] += e
        o["raw"] += x
        o["on"] += on
        o["hours"] += 1
        o["switches"] += flipped
    return out


def refill(r, days):
    """A stake priced the way the program prices it: on each start day, the lower of
    the trailing 7-day and 3-day funding rate, times the haircut, times the days.
    Returns the advances and how long funding took to earn each one back."""
    advances, took, in_time, refused = [], [], 0, 0
    starts = [s for s in range(168, len(r), 24)]
    for s in starts:
        rate = min(sum(r[s - 168:s]) / 168, sum(r[s - 72:s]) / 72)
        if rate <= 0:
            refused += 1
            continue
        advance = rate * 24 * days * HAIRCUT
        advances.append(advance)
        c = 0.0
        for i in range(s, len(r)):
            c += r[i]
            if c >= advance:
                d = (i - s + 1) / 24
                took.append(d)
                in_time += d <= days
                break
    took.sort()
    pct = lambda p: took[min(len(took) - 1, int(p * len(took)))]
    return {
        "advance": statistics.median(advances) if advances else None,
        "low": min(advances) if advances else None,
        "high": max(advances) if advances else None,
        "staked": len(advances),
        "refused": refused,
        "refilled": len(took),
        "in_time": in_time,
        "median": statistics.median(took) if took else None,
        "p90": pct(0.9) if took else None,
        "worst": took[-1] if took else None,
    }


def pct(x, d=1):
    return f"{x * 100:.{d}f}%"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cached", action="store_true", help="use saved series, no network")
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)

    series, stamped = {}, {}
    plan = [
        ("phoenix", "SOL", PHOENIX_START), ("phoenix", "BTC", PHOENIX_START),
        ("phoenix", "ETH", PHOENIX_START), ("hyperliquid", "SOL", HYPERLIQUID_START),
        ("hyperliquid", "BTC", HYPERLIQUID_START), ("binance", "SOL", BINANCE_START),
    ]
    for venue, sym, start in plan:
        path = os.path.join(OUT, f"{venue}_{sym.lower()}.json")
        if args.cached:
            with open(path) as f:
                rows = json.load(f)["rates"]
        else:
            pull = {"phoenix": pull_phoenix, "hyperliquid": pull_hyperliquid, "binance": pull_binance}[venue]
            rows = pull(sym, ts(start), ts(END))
            with open(path, "w") as f:
                json.dump({"venue": venue, "symbol": sym, "start": start, "end": END,
                           "unit": "fraction per hour, positive = longs pay shorts",
                           "rates": rows}, f)
        series[(venue, sym)] = [v for _, v in rows]
        stamped[(venue, sym)] = rows
        print(f"{venue} {sym}: {len(rows)} hours", file=sys.stderr)

    out = []
    w = out.append
    w("# Funding replay\n")
    w(f"Generated by `scripts/funding_replay.py`. Phoenix {PHOENIX_START} to {END}, "
      f"Hyperliquid {HYPERLIQUID_START} to {END}, Binance {BINANCE_START} to {END}, hourly, UTC "
      f"(Binance settles every 8 hours; each settlement is spread over its 8 hours). Raw series in this folder.\n")

    w("## What a short earned\n")
    w("| Venue | Market | Hours | Paid to shorts per year | Days positive | Worst 30 days |")
    w("|---|---|---|---|---|---|")
    for (venue, sym), r in series.items():
        d = daily(r)
        worst = worst_window(r, 720)
        w(f"| {venue.title()} | {sym}-PERP | {len(r):,} | {pct(apr(r))} | "
          f"{pct(sum(x > 0 for x in d) / len(d), 0)} | {pct(worst, 2) if worst is not None else '-'} |")

    sol = series[("phoenix", "SOL")]
    w("")
    w(f"A ${DEPOSIT_USD:,.0f} hedged SOL deposit on Phoenix from {PHOENIX_START} would have earned "
      f"**${DEPOSIT_USD * sum(sol):.2f}** in funding by {END}, with its dollar value held by the hedge.\n")

    w("## The switch rule\n")
    w(f"The hedge turns off when the funding it earned over the last {LOOKBACK_DAYS} complete days is negative "
      f"(from {MIN_DAYS_OFF} days of history on), and back on once the market's last {LOOKBACK_DAYS} days are no "
      f"longer negative, with at least {DWELL_DAYS} days between switches. While off, the deposit is held in "
      "dollars on Phoenix and earns nothing. Each switch sells or buys back the whole deposit and is charged "
      f"{SWITCH_COST * 100:.2f}% of it, from the round trip measured in the program's tests.\n")
    w("| Venue | Market | Always on, per year | With the switch, per year | Deepest dip in the deposit | Switches |")
    w("|---|---|---|---|---|---|")
    for (venue, sym), r in series.items():
        y, dip, n = switched(r)
        w(f"| {venue.title()} | {sym}-PERP | {pct(apr(r))} | {pct(y)} | {pct(dip, 2)} | {n} |")

    w("\n## Six years of SOL funding, year by year\n")
    w("Binance has the longest SOL perpetual history, so it shows how the switch rule behaves through a full "
      "cycle, including the 2022 crash. Same rule, same cost per switch.\n")
    w("| Year | Always on | With the switch | Time hedged | Switches |")
    w("|---|---|---|---|---|")
    for y, o in sorted(by_year(stamped[("binance", "SOL")]).items()):
        w(f"| {y} | {pct(o['raw'])} | {pct(o['earned'])} | {pct(o['on'] / o['hours'], 0)} | {o['switches']} |")

    w("\n## Time-stakes on Phoenix SOL\n")
    w(f"Per ${DEPOSIT_USD:,.0f} deposited, priced the way the program prices a stake: the lower of the trailing "
      f"7-day and 3-day funding rate, times {HAIRCUT:.0%}, times the days. One stake is started on every day "
      "that has seven days of funding behind it. *Advance*: what the stake pays out now, typical and range. "
      "*Refill*: how many days funding took to earn it back.\n")
    w("| Stake | Advance: typical | Refill: typical | 90th percentile | Longest | Advance: range | Refilled within the stake's days | Days funding was not positive (no stake) |")
    w("|---|---|---|---|---|---|---|---|")
    for days in STAKE_DAYS:
        f = refill(sol, days)
        w(f"| {days} days | ${DEPOSIT_USD * f['advance']:.2f} | {f['median']:.0f} days | {f['p90']:.0f} days | "
          f"{f['worst']:.0f} days | ${DEPOSIT_USD * f['low']:.2f} to ${DEPOSIT_USD * f['high']:.2f} | "
          f"{f['in_time']} of {f['staked']} | {f['refused']} |")
    w("\nA stake whose advance had not been earned back by the end of the data is counted as not refilled "
      "in time rather than dropped. The program pays half of what the recorded rate would earn over the "
      "stake's days, so funding can halve and still repay the advance; what the deposit earns beyond the "
      "advance stays in the vault (see docs/program.md).\n")

    text = "\n".join(out)
    with open(os.path.join(OUT, "results.md"), "w") as f:
        f.write(text)
    print(text)


if __name__ == "__main__":
    main()
