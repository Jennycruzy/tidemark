# Program reference

One Pinocchio program, `programs/tidemark`. The first byte of instruction data is the tag. Every account is
a fixed-layout byte array (offsets in [`state.rs`](../programs/tidemark/src/state.rs)).

## Accounts

| Account | Address | Size | What it holds |
| --- | --- | --- | --- |
| Config | PDA `["config"]` | 932 bytes (about 0.0054 SOL rent) | Every pinned Phoenix address, the programs a swap route may call (up to 8, each pinned by address; a real mainnet sale calls six or seven), price band, tolerance, minimum deposit (at least 0.05 SOL), lot and tick size, stake haircut, stake share cap, day bounds, minimum readings, funding staleness limit, stop distance, health threshold, cost reserve share (`reserve_bps`, at most 200, 2 percent), pause flag and pause key. Written once by `init_config`; nothing writes it again except the pause flag. |
| Vault authority | PDA `["vault", owner]` | 0 bytes | The Phoenix trader authority and swap signer. A plain system account, because Phoenix's swap route spends its lamports as one. |
| Vault state | PDA `["state", owner]` | 7,608 bytes | Owner, trader account, SOL recorded, funding earned, advance outstanding, refill mark, stake count, CASH pending, last observed, last switch, cost reserve, hedge state, a ring of 168 hourly readings (40 bytes each: funding earned, quote balance, position, market funding index and when Phoenix last updated it), and 31 daily records (24 bytes each: day number, flags, the funding this vault earned that day, the market funding index's movement that day). About 0.0393 SOL rent at the current rate, paid by the owner. |
| Stake | PDA `["stake", vault state, n]` | 168 bytes | Days, advance in SOL and quote, index price, created, refill target, status (open, linked, credited), World mint, market, amount, winnings. |
| Link marker | PDA `["link", vault state, mint]` | empty | Exists once a mint is linked to a stake, so one outcome balance backs one stake only. |

The vault also owns, through its authority PDA: its Phoenix trader account, its Phoenix conditional-orders
account (the stop; 1,888 bytes, about 0.0102 SOL rent at the current rate), a quote token account, a CASH token account, and an
outcome token account per attached World mint.

## Instructions

| Tag | Instruction | Accounts | Data |
| --- | --- | --- | --- |
| 0 | `init_config` | deployer (signer, must be the program's upgrade authority), config, system program, program data | Settings, then the pinned keys |
| 1 | `open_vault` | owner (signer), vault state, vault authority, config, trader account, system program, Phoenix program, log authority, global config, conditional-orders account | none |
| 2 | `deposit` | owner (signer), vault state, vault authority, config, Phoenix accounts | `lamports u64`; refused while the hedge is off |
| 3 | `hedge` | vault state, vault authority, config, Phoenix accounts, conditional-orders account | none |
| 4 | `observe` | vault state, vault authority, config, Phoenix accounts | none |
| 5 | `withdraw` | owner (signer), vault state, vault authority, config, owner's quote account, vault's quote account, Phoenix accounts, then the swap route's accounts if there is a loss to clear | `lamports u64` (`u64::MAX` = all), then the packed route if needed. While the hedge is off the amount is in quote lots and pays PhUsd to the owner's account |
| 6 | `stake` | owner (signer), vault state, vault authority, config, stake, vault's quote account, Phoenix accounts, then the swap route's accounts if closing realises a loss | `days u16`, then the packed route if needed. Refused while the hedge is off and until the cost reserve is full |
| 7 | `switch` | vault state, vault authority, config, vault's quote account, Phoenix accounts, the vault's conditional-orders account, then the swap route's accounts | the packed route (a sale when turning off, a purchase when turning on) |
| 8 | `pause_new_stakes` | pause key (signer), config | `1` pause, `0` resume |
| 9 | `attach` | owner (signer), vault state, vault authority, stake, World market, outcome mint, vault's outcome token account, CASH mint, vault's CASH account, Token-2022, associated token program, system program, link marker | none |
| 10 | `credit` | vault state, vault authority, stake, World market, vault's outcome token account, vault's CASH account | none |
| 11 | `withdraw_winnings` | owner (signer), vault state, vault authority, vault's CASH account, owner's CASH account, CASH mint, Token-2022 | `amount u64` (`u64::MAX` = all credited) |
| 12 | `rebalance` | vault state, vault authority, config, vault's quote account, Phoenix accounts, then the swap route's accounts if there is a debt | the packed route if needed |

Each instruction's file in [`src/instructions/`](../programs/tidemark/src/instructions) opens with the
exact account order.

## Rules the program applies

- **Hedge size:** the SOL Phoenix holds for the vault, rounded down to whole 0.01 SOL lots. The program
  trusts Phoenix's collateral over its own record and corrects the record.
- **Price limits:** from Hawkeye's index price, inside the configured band. Swap amount and floor: computed
  from Phoenix's oracle so the sale always covers the debt; the route must call only pinned routers.
- **Stake price:** the lower of the trailing 7-day and trailing 3-day funding the vault recorded, times the
  haircut, times the days. Refused if readings are too few or stale, funding is not positive, days are out
  of bounds, stakes are paused, or the outstanding advance would pass the configured share of the deposit.
- **Switch:** the rule looks back over `LOOKBACK_DAYS` (30) complete days of the daily records, ending
  yesterday. It turns the hedge off when the funding the vault earned over them is negative, using
  whatever complete days there are once there are at least `MIN_OFF_DAYS` (7); with fewer it refuses
  (`TooFewReadings`). It turns the hedge on when the market's funding index moved by zero or more over all
  30 days, which needs every one of the 30 days complete and the index live on each; with fewer or any
  stale day it refuses (`TooFewReadings`), and a stale newest index refuses with `StaleFunding`. A vault
  that has never switched starts on. Never within 7 days of the last switch. Hedge off means Phoenix dollars:
  switching off closes the short (refused unless the whole short closed) and sells all the SOL collateral
  for quote collateral; switching on spends the quote balance on SOL collateral and opens the equal short
  with its stop. Each swap goes through the pinned routers, with the amount taken from Phoenix's collateral
  and the least accepted back set from the oracle price less the configured tolerance. The caller supplies
  only the route; any bytes outside it are refused.
- **Daily records:** `observe` adds the interval since the previous reading to the day of the new reading
  (the day is the unix time divided by 86,400). A day is complete when no two readings around it were more
  than 90 minutes apart; a vault's very first day is never complete, and a longer gap marks both the day it
  starts in and the day it ends in as incomplete (days with no reading at all have no record, which also
  reads as incomplete). A day on which the market index had not been updated within the configured funding
  age is marked stale, and the market side of the rule refuses it. Incomplete days are not counted as zero:
  the run of complete days simply stops at them. Phoenix restarts its running funding total when a
  position closes or opens, so an interval that begins or ends with no position adds nothing to the earned
  side. The hourly ring is unchanged and still prices stakes and checks stops and freshness. The days
  are a ring of 31 slots, the thirty days and the one in progress, so the vault does not grow with time.
- **While the hedge is off:** `deposit` is refused (SOL added now would ride the price with nothing against
  it) and `stake` is refused (no funding is being earned to advance against); `hedge` is refused;
  `withdraw` pays Phoenix dollars (PhUsd) only to the owner's own PhUsd token account (see "What the owner receives"); `observe` keeps recording the
  market's funding, which is what lets the hedge come back; `rebalance` finds nothing to do for a vault
  with no position and no debt; `credit` and `withdraw_winnings` are not affected.
- **Cost reserve:** a vault's reserve is `reserve_bps` of the deposit's dollar value (SOL at the oracle
  price, quote balance and the short's open result), taken at every reading and never lowered. `stake`
  is refused (`ReserveNotFull`) until the funding the vault has earned reaches it, and only funding above
  the reserve refills an advance. The reserve is not a separate balance: it is the first part of the
  funding earned, which sits in the quote balance and leaves with the owner on withdrawal. Its purpose is
  that switch and shock costs come out of earnings, not the deposit.
- **Leaving:** `withdraw` never reads the advance, the stakes, the pause flag or the pause key. An advance
  is paid out of the deposit as SOL when it is staked, so it is already netted from what is left; the
  owner can withdraw everything at once, hedge on or off, and the most they give up is the funding that
  would have refilled the advance. Linked stakes stay claimable afterwards, and winnings go only to the owner.
- **Stop:** armed on every hedge at the configured distance above the mark (25%), replacing the previous one.
- **Rebalance:** only when effective collateral is under the configured multiple of maintenance margin, the
  quote balance is negative, or Phoenix calls the vault liquidatable. It can only shrink the short and sell
  SOL for debt.
- **Credit:** only after the market's decision slot has passed and World has redeemed the tokens; capped by
  the CASH that arrived and was not yet credited, and by the stake's amount at the market's redemption value.

## What the owner receives

Phoenix settles in PhUsd, its own dollar token. Ember issues it one for one against USDC and redeems it
the same way. Evidence: a mainnet Ember withdraw of 48,913 base units credited exactly 48,913 USDC to the
holder while Ember's vault and the PhUsd supply each fell by 48,913, in the same transaction, with no fee
taken and nothing queued (`keeper/test/fixtures/ember-withdraw-mainnet.json`). No limit or delay is
visible in that transaction, though Ember can only pay what its USDC vault holds.

- **Hedge on:** `withdraw` pays native SOL to the owner. Any quote balance left when everything is
  withdrawn (funding earned) is paid as PhUsd to the owner's PhUsd token account.
- **Hedge off:** the deposit is Phoenix dollars, so `withdraw` pays PhUsd into the owner's PhUsd token
  account. Phoenix's own withdrawal queue and fee apply to quote withdrawals and are read in the findings.
- **To get USDC:** append `redeemToUsdc(owner)` from `keeper/src/route.ts` to the withdraw transaction. It
  creates the owner's USDC and PhUsd token accounts if they are missing (the owner pays the rent) and
  redeems the owner's PhUsd through Ember. The program does not do this itself; the owner signs the whole transaction, so
  these are ordinary instructions placed after the withdraw.

## Caller-supplied routes

`switch` and `rebalance` can be sent by anyone, and the caller supplies the swap route. The program does not
choose a router. What it checks is the route's shape and the result:

- every program the route calls must be one of the pinned programs (no wildcard);
- only the vault may sign inside the route, and no bytes may follow it;
- the System and Token programs act on whatever account signs, so a route may use them only for what a
  swap needs: a plain System transfer, Token `SyncNative`, and Token `CloseAccount` whose destination and
  owner are both the vault. Any other System or Token step is refused (`VenueStepNotAllowed`);
- a route may not list a Token-2022 account held by the vault. Its World positions and CASH winnings
  are Token-2022 accounts and no swap needs them;
- after every swap the vault's signing address must still be a plain system account with no data
  (`AuthorityChanged`);
- Phoenix, its view program, Token-2022 and this program can never be pinned as route programs
  (`init_config` refuses them);
- the amount sold or spent comes from Phoenix's collateral, and the least accepted back is computed from
  Phoenix's oracle price less `tolerance_bps` (`sale_floor`, `purchase_floor`). Phoenix reverts the swap if
  it returns less.

So a hostile caller cannot take anything but the gap below that floor. The most a hostile route can cost
is `tolerance_bps` of the amount swapped. With the proposed tolerance of 50 basis points (0.5 percent)
that is $0.50 per $100 of deposit for one swap. `switch` runs only when the funding rule allows it and not
more than once in seven days, so a vault can lose at most that much on the way off and again on the way
back on in any week, and only if someone sends a hostile route before the keeper's honest one.
`rebalance` runs only while the vault owes dollars to Phoenix or is unhealthy, and swaps only what the debt needs. `withdraw` and
`stake` routes are sent by the owner, who has no reason to cheat their own vault.

A tighter tolerance would cost nothing for real routes on SOL against USDC, which fill within a few basis
points. Giving `switch` its own tolerance (for example 25 basis points) separate from `rebalance` and
`withdraw`, which must succeed in a fast market, would halve the figure above. It is not built.

## Mainnet settings

`keeper/scripts/init-config.ts` builds, and only prints, the `init_config` transaction with these values. It
reads every pinned Phoenix address from mainnet (the Phoenix API for the exchange keys and the SOL market,
read-only RPC to confirm each account exists and belongs to Phoenix) and sends nothing. The deployer must be
the program's upgrade authority and the pause key is given at run time.

| Setting | Value | Why |
| --- | --- | --- |
| Route programs | System, Token, Jupiter v6, Titan, Phoenix's deposit helper (`Prtuq...`), Ember | The six programs a real sale and purchase call (see findings); no wildcard, one more can be added only by a new config. |
| `tolerance_bps` | 50 | Caps what a hostile route can cost at 0.5% of the amount swapped; a one-hop SOL/USDC route fills within a few basis points. |
| `band_bps` | 200 | The widest gap from the oracle at which the close order may fill; SOL-PERP trades within a few tenths of a percent of it, so 2% only refuses a broken market. |
| `min_deposit` | 0.5 SOL | The vault and stop accounts cost about 0.05 SOL of rent (the trader account adds to it), which must stay a small share of the deposit. |
| `haircut_bps` | 5,000 | An advance is priced on half the funding rate the vault recorded, so funding can halve and still repay it. |
| `max_stake_bps` | 500 | Advances outstanding never exceed 5% of the deposit's value. |
| `min_days` / `max_days` | 1 / 30 | A stake is at least a day and no longer than the 30 days of funding the switch looks back over. |
| `min_readings` | 6 | Six hourly readings before a stake is priced, so the first stake comes about six hours after the deposit. See below. |
| `funding_age_minutes` | 120 | Phoenix updates its funding index hourly; two intervals is the oldest reading still believed. |
| `stop_bps` | 2,500 | The stop sits 25% above the mark: far enough to survive a wick, near enough to bind well before liquidation at 1x. |
| `min_health_bps` | 15,000 | Rebalance runs below 1.5 times maintenance margin, long before Phoenix would liquidate. |
| `reserve_bps` | 0 | No cost reserve is held back; see below. |

The `init_config` transaction is 903 bytes with an empty signature, inside the 1,232-byte limit.

### How long until a new vault can stake

A vault can stake once it has `min_readings` hourly readings and has earned its reserve. The readings take
`min_readings` - 1 hours after the first `observe`: 5 hours at 6, so the first stake is about six hours after
the deposit. With `reserve_bps` 0 there is no reserve to fill, so the readings are the only wait.

Why these two values are acceptable: each vault belongs to one owner, and an advance is paid only to that
owner, out of that vault's own future funding. An advance that is priced too high therefore puts nobody
else's money at risk; the owner is advanced against their own earnings. The 5% cap on advances outstanding
bounds it further: for a 1 SOL deposit (about $59) the most that can be advanced is about $2.95, however the
rate was estimated. At the current funding rate (about 0.025% of the deposit a day) a normal 30-day advance is
about $0.22, so the cap is reached only if the estimated rate is more than about 13 times the true rate.

What a short history costs. The price uses only the vault's own funding totals from its readings: the funding
earned per day over the last week and over the last three days, whichever is lower, times the days staked, times
the 50% haircut. With fewer than 72 readings both windows start at the same reading, so the "lower of the two"
protection does nothing and the price is one extrapolation from the hours recorded. One unusual hour counts for
more in a short window. To reach the 5% cap on a 30-day stake, one hour would have to pay about 63 times a normal
hour at 6 readings, about 136 times at 12 and about 284 times at 24. The program checks only that the funding
rate is positive; it does not look for such a spike.

What `reserve_bps` 0 gives up. A reserve holds back the first funding a vault earns so that the roughly 7
basis points it costs to close and reopen the short are covered. With 0 nothing is held back, so those exit fees
come out of the deposit itself. The program accepts any value from 0 to 200.

## Errors

| Code | Name | Code | Name |
| --- | --- | --- | --- |
| 6000 | ConfigAlreadyInitialized | 6022 | StakeOverLimit |
| 6001 | ConfigInvalid | 6023 | NoFundingToStake |
| 6002 | ConfigMismatch | 6024 | DaysOutOfRange |
| 6003 | NotOwnerSigner | 6025 | StakesPaused |
| 6004 | VaultOwnerMismatch | 6026 | NotPauseKey |
| 6005 | VaultSeedMismatch | 6027 | SwitchNotNeeded |
| 6006 | VaultAlreadyOpen | 6028 | HedgeSwitchedOff |
| 6007 | TraderAccountInvalid | 6029 | MarketNotWorld |
| 6008 | DepositBelowMinimum | 6030 | MintNotInMarket |
| 6009 | ShortExceedsCollateral | 6031 | MarketAlreadyDetermined |
| 6010 | ObserveTooSoon | 6032 | WrongSettlementMint |
| 6011 | WithdrawTooLarge | 6033 | StakeAlreadyLinked |
| 6012 | CollateralTooLowForDebt | 6034 | StakeNotLinked |
| 6013 | VenueNotAllowed | 6035 | TokenAccountInvalid |
| 6014 | VenueDataInvalid | 6036 | MarketNotDetermined |
| 6015 | HawkeyeDataInvalid | 6037 | NotRedeemed |
| 6016 | MathOverflow | 6038 | NothingToCredit |
| 6017 | InvalidInstruction | 6039 | AlreadyCredited |
| 6018 | PriceUnavailable | 6040 | StaleFunding |
| 6019 | ZeroAmount | 6041 | MintAlreadyLinked |
| 6020 | NotUpgradeAuthority | 6042 | RebalanceNotNeeded |
| 6021 | TooFewReadings | 6043 | SwitchTooSoon |
| 6044 | SwapIncomplete | 6045 | DepositWhileHedgeOff |
| 6046 | ReserveNotFull | 6047 | VenueStepNotAllowed |
| 6048 | AuthorityChanged | | |
