# What we found building it

Everything here was checked against Phoenix's real mainnet program binaries running in LiteSVM, or read
from Solana mainnet. The test that shows each point is named next to it.

## Phoenix

- **A program can own a Phoenix trader account.** Phoenix's registration without a referral code accepts
  an off-curve authority, so the vault PDA `["vault", owner]` is the trader authority and only Tidemark's
  program can sign for it. The SDK's register instruction is byte-identical to what the public
  `build-register-ixs` endpoint returns. (`tests/register_vault_trader.rs`)
- **Native SOL collateral needs raw CPI.** The Rise SDK's typed CPI covers market orders, cancels, stop
  orders and USDC withdrawal. Depositing SOL (realloc, transfer, sync) and withdrawing it, plus the SOL to
  Phoenix-dollar swap, are built as raw instructions from the SDK's own builders. (`tests/sol_collateral.rs`,
  `tests/encoding.rs`)
- **Phoenix does not cap a short at the collateral.** A 1-lot short on a 0.001 SOL deposit is accepted.
  "The short never exceeds the SOL held" is therefore enforced by Tidemark's program on every hedge, stake
  and withdraw, and attacked in tests. (`tests/min_order_size.rs`, `tests/hedge.rs`, `tests/properties.rs`)
- **The smallest hedge is one lot, 0.01 SOL.** Hedges are whole lots, rounded down; the program's minimum
  deposit is 0.05 SOL. (`tests/min_order_size.rs`)
- **Read state through Hawkeye.** A trader's live positions sit in Phoenix's active trader buffer, so the
  trader account bytes can be stale. Tidemark reads position, quote balance, margin and funding through a
  CPI to Hawkeye, Phoenix's read-only view program, and decodes its return data the same way the SDK does.
  (`tests/funding_state.rs`, `tests/encoding.rs`)
- **Funding can be replayed locally.** Moving time and setting the perp above spot makes the short accrue
  funding hour by hour, and any order settles it into the quote balance. That is how the switch and stake
  tests run real funding through real Phoenix code. (`tests/funding_state.rs`)
- **A loss leaves a negative quote balance, and SOL cannot leave until it is cleared.** Phoenix's
  `swap_native` sells SOL collateral for USDC through a router chosen by the caller. On mainnet those
  routes go through Titan, Jupiter, Orca or Raydium into BisonFi. Because the route is caller-supplied,
  Tidemark pins the router programs in its config and computes the amount and the floor price itself from
  Phoenix's oracle; a route through anything else, or one that pays less, is refused.
  (`tests/swap_native.rs`, `tests/withdraw.rs`, `tests/rebalance.rs`)
- **The swap also runs the other way.** `SwapNative` takes a direction: sell (SOL in, quote out) or buy
  (quote in, SOL out, `min_amount_out` in lamports). Inside one trader account a buy moved quote
  collateral into native SOL collateral, signed by the vault, and one below its floor was refused. Buying
  right after a sale was not blocked by the deposit cooldown. Tidemark uses the buy to bring a vault back
  from dollars. (`tests/swap_native.rs`, `tests/hedge_off.rs`)
- **A close can silently fill nothing.** The reduce-only buy that closes a short is immediate-or-cancel
  inside a price band. When the perp trades further from the oracle than the band, it fills partly or not
  at all and the transaction still succeeds. A switch that then sold the SOL would leave a short with
  nothing behind it, so `switch` checks the short is closed before it sells and refuses otherwise.
  (`tests/hedge_off.rs`)
- **At parity the funding index still drifts down.** With the perp exactly at the oracle the market's
  cumulative funding index fell about one unit an hour in the local exchange, and a premium of 0.05
  percent did not move it; 1 percent did. A week at parity can therefore read as slightly negative
  funding; tests that need a non-negative week hold the perp a percent above spot.
  (`tests/hedge_off.rs`)
- **A round trip through dollars costs about a quarter of a percent.** Closing the short, selling the SOL,
  buying it back and opening the short again cost 0.16 to 0.30 percent of the deposit in Phoenix's fees,
  with the stand-in venue filling at exactly the oracle price; a real router adds its own slippage, which
  the configured tolerance bounds. (`tests/hedge_off.rs`)
- **The swap sits at Solana's call-depth limit.** Tidemark → Phoenix → router → pool → token program is
  five levels, the most Solana allows; one more level fails. So nothing may sit between Tidemark and
  Phoenix. (`tests/swap_native.rs`)
- **The vault had to be two accounts.** During a swap Phoenix hands the signer lamports and the route then
  spends them as a plain system account, which fails for an account that carries data. The authority PDA
  `["vault", owner]` stays a data-less system account; the record lives at `["state", owner]`.
  (`tests/vault_lifecycle.rs`)
- **Stops use conditional orders.** Each vault gets a Phoenix conditional-orders account when it opens
  (1,888 bytes, about 0.014 SOL rent, paid by the owner). Every hedge re-arms one stop at 125% of the mark,
  replacing the old one rather than stacking them. (`tests/stop.rs`)
- **Funding switching costs fees.** Turning the hedge off or on is a taker trade (3.5 bps). A rule that
  turns back on after three good days flipped hundreds of times in a choppy year; the program waits for a
  full non-negative week and at least seven days between switches. (`scripts/funding_replay.py`,
  `tests/switch.rs`)
- **Phoenix dollars are PhUsd, issued by Ember against USDC.** The quote token Phoenix settles in on
  mainnet is PhUsd (`PhUsd11YkbjSaWjFncfAAmatntsjx3MgDR9B6g1ks3A`), minted 1:1 for USDC by the Ember
  program (`EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy`). Ember's state account
  (`6ur7v6AXNpnHeEb6xuk7PyezvZ1i5GrgYyWZkNCpzbRz`) and USDC vault
  (`FKcEb4TdPDTRuMnQDpSEPQBcrm15S73xiUD6Qf8ZLUkq`) are program addresses derived from
  `[phoenix_program, "state" | "vault"]` under Ember. Its `deposit` takes an amount of USDC; its
  `withdraw` takes an optional amount (none redeems the whole balance). The data is the 8-byte
  discriminant, then the amount.
- **A route is more than a swap.** Routers swap between wrapped SOL and USDC, so Phoenix's own sales and
  purchases wrap or close the wrapped SOL and cross between USDC and PhUsd through Ember. The sales read
  from mainnet run: create the token accounts if missing, move the lamports Phoenix handed the signer
  into a wrapped SOL account, sync it, swap on Titan, then call a small helper
  (`PrtuqNtGg3ssmMP3mwj4cqzCm1yM69qdjexfgUQTqkL`, an upgradeable program) that deposits the signer's whole
  USDC balance through Ember into the quote account. The purchase runs Ember withdraw, the swap, and a
  token-program close of the wrapped account into the signer. The route builder produces the same
  sequence with Jupiter as the router. (`keeper/src/route.ts`, `keeper/test/route.test.ts`)
- **A real route calls five to seven programs:** associated token account, system, token, router, deposit
  helper and Ember. The config pins every one of them.
- **Real routes were decoded, not assumed.** Three Phoenix SwapNative instructions (one purchase, two
  sales) were read from mainnet with read-only RPC and saved in
  `keeper/test/fixtures/phoenix-mainnet-swaps.json`. The tests decode each packed route, pack it again to
  the same bytes, and compare the deposit and withdraw layouts with the ones our builder produces. Only
  the swap's signer signs.
- **The vault cannot pay rent.** The vault authority is a data-less system account that Phoenix funds only
  during the swap, so the keeper's fee payer creates the token accounts a route needs in the same
  transaction, before `switch`.

## World

- **Outcome tokens can sit in a program's account.** World outcome mints are Token-2022 with a permanent
  delegate and on-chain metadata and no transfer hook, so a position bought on world.xyz can be moved into
  the vault's own token account.
- **World pays program-owned holders.** On mainnet, World's crank auto-redeemed tokens held by an off-curve
  owner and paid CASH to that owner's CASH account
  ([transaction](https://solscan.io/tx/2nS6d9kdqJ2kxNtjCnVTaHsMoxDHLEmBq8WCJrM9DnF5Bbjc9txLDzBS4KiKBjRSBHkg9Vt9XkSbSTjTGLBC1MJi)).
  The holder's CASH account must exist first, so `attach` creates it.
- **A market can be checked from its bytes alone.** A World market account is 320 bytes: authority,
  settlement mint, YES and NO mints, the slot it was decided at, and the YES redemption value. `attach`
  checks all of them, and `credit` uses the redemption value to cap what a stake can be credited.
  (`tests/attach.rs`, `tests/credit.rs`, fixtures in `tests/fixtures/world/` read from mainnet)
- **Decided means decided at or before now.** A market whose decision slot is still ahead counts as open.
  (`tests/attach.rs`)
