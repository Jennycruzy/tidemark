#!/usr/bin/env python3
"""Replay Phoenix and Hyperliquid funding to check the numbers in the README.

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

PHOENIX_START = "2026-09-01"
HYPERLIQUID_START = "2025-12-07"
END = "2026-12-07"

HOURS_PER_YEAR = 8760
STAKE_DAYS = (14, 30, 45)
TAKER_FEE = 0.00035  # Phoenix taker fee; every switch closes or reopens the short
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


def switched(r, window=168, dwell=168):
    """The program's switch rule: the hedge turns off when the trailing week of
    funding it earned is negative, and back on once the market's trailing week
    is no longer negative, with at least a week between switches. While off it
    earns nothing.

    Like the program, the rule reads funding only (Phoenix's funding view), so
    trading fees never feed back into it; each switch's fee is charged to the
    deposit separately."""
    earned, on, path, switches, cum, last = [], True, [], 0, 0.0, None
    for i, x in enumerate(r):
        e = x if on else 0.0
        earned.append(e)
        cum += e
        if i + 1 >= window and (last is None or i - last >= dwell):
            if on and sum(earned[-window:]) < 0:
                on, switches, cum, last = False, switches + 1, cum - TAKER_FEE, i
            elif not on and sum(r[i + 1 - window:i + 1]) >= 0:
                on, switches, cum, last = True, switches + 1, cum - TAKER_FEE, i
        path.append(cum)
    deepest = min(0.0, min(path))
    return cum / len(r) * HOURS_PER_YEAR, deepest, switches


def refill(r, days):
    """For a stake priced at the average rate, how long each start day takes to
    earn it back, and the advance 95% of start days would have refilled in time."""
    mean = sum(r) / len(r)
    advance = mean * 24 * days
    starts = range(0, len(r), 24)
    took = []
    for s in starts:
        c = 0.0
        for i in range(s, len(r)):
            c += r[i]
            if c >= advance:
                took.append((i - s + 1) / 24)
                break
    took.sort()
    windows = sorted(sum(r[s:s + 24 * days]) for s in starts if s + 24 * days <= len(r))
    safe = windows[int(0.05 * len(windows))] if windows else None
    pct = lambda p: took[min(len(took) - 1, int(p * len(took)))]
    return {
        "advance": advance,
        "refilled": len(took),
        "starts": len(starts),
        "median": statistics.median(took) if took else None,
        "p90": pct(0.9) if took else None,
        "worst": took[-1] if took else None,
        "safe": safe,
    }


def pct(x, d=1):
    return f"{x * 100:.{d}f}%"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cached", action="store_true", help="use saved series, no network")
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)

    series = {}
    plan = [
        ("phoenix", "SOL", PHOENIX_START), ("phoenix", "BTC", PHOENIX_START),
        ("phoenix", "ETH", PHOENIX_START), ("hyperliquid", "SOL", HYPERLIQUID_START),
        ("hyperliquid", "BTC", HYPERLIQUID_START),
    ]
    for venue, sym, start in plan:
        path = os.path.join(OUT, f"{venue}_{sym.lower()}.json")
        if args.cached:
            with open(path) as f:
                rows = json.load(f)["rates"]
        else:
            pull = pull_phoenix if venue == "phoenix" else pull_hyperliquid
            rows = pull(sym, ts(start), ts(END))
            with open(path, "w") as f:
                json.dump({"venue": venue, "symbol": sym, "start": start, "end": END,
                           "unit": "fraction per hour, positive = longs pay shorts",
                           "rates": rows}, f)
        series[(venue, sym)] = [v for _, v in rows]
        print(f"{venue} {sym}: {len(rows)} hours", file=sys.stderr)

    out = []
    w = out.append
    w("# Funding replay\n")
    w(f"Generated by `scripts/funding_replay.py`. Phoenix {PHOENIX_START} to {END}, "
      f"Hyperliquid {HYPERLIQUID_START} to {END}, hourly, UTC. Raw series in this folder.\n")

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
    w("The hedge turns off when the funding it earned over the trailing 168 hours is negative, and back on "
      "once the market's trailing 168 hours are no longer negative, with at least 7 days between switches. "
      "While off, the deposit is plain SOL "
      "collateral and earns nothing. Each switch pays Phoenix's 3.5 bps taker fee.\n")
    w("| Venue | Market | Always on, per year | With the switch, per year | Deepest dip in the deposit | Switches |")
    w("|---|---|---|---|---|---|")
    for (venue, sym), r in series.items():
        y, dip, n = switched(r)
        w(f"| {venue.title()} | {sym}-PERP | {pct(apr(r))} | {pct(y)} | {pct(dip, 2)} | {n} |")

    w("\n## Time-stakes on Phoenix SOL\n")
    w(f"Per ${DEPOSIT_USD:,.0f} deposited. *Advance at the average rate*: what the stake pays out now if priced "
      "at the period's average funding. *Refill*: for each start day, how many days funding took to earn it "
      "back. *Safe advance*: the largest advance that at least 95% of start days refilled within the stake's "
      "days.\n")
    w("| Stake | Advance at the average rate | Refill: typical | 90th percentile | Longest | Start days refilled | Safe advance |")
    w("|---|---|---|---|---|---|---|")
    for days in STAKE_DAYS:
        f = refill(sol, days)
        w(f"| {days} days | ${DEPOSIT_USD * f['advance']:.2f} | {f['median']:.0f} days | {f['p90']:.0f} days | "
          f"{f['worst']:.0f} days | {f['refilled']} of {f['starts']} | ${DEPOSIT_USD * f['safe']:.2f} |")
    w("\nStart days near the end of the period had too little data left to refill; they are counted as not "
      "refilled rather than dropped. The program itself prices a stake from funding it recorded on chain: "
      "the lower of the trailing 7-day and 3-day rate, times a haircut (see docs/program.md).\n")

    text = "\n".join(out)
    with open(os.path.join(OUT, "results.md"), "w") as f:
        f.write(text)
    print(text)


if __name__ == "__main__":
    main()
