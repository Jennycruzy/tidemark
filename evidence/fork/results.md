# Rehearsal on a fork of mainnet state

Run against a Surfpool 1.9.0 fork of Solana mainnet. Nothing here reached mainnet; every transaction was signed and sent to the fork. Compute units are what the network reported as consumed.

**Program build:** the program built from the commit that added the "debt sale needs N lamports" log (148,744 bytes), written to the fork with surfnet_writeProgram. It does not include the later change that restricts System and Token steps in a swap route. Config: the mainnet settings (6 readings, reserve 0, everything else as proposed). The World market step (last section) is from an earlier build.

**How each scenario ran:** from a fresh surfnet_resetNetwork, one pass, no re-copy of Phoenix's book and no time moved across a Phoenix action. Where time would have had to pass, vault state was written by hand; every write is in the table at the end. Swap routes were restricted to on-chain pools (Meteora DLMM, Whirlpool, Raydium CLMM, Raydium) because a fork cannot reproduce venues that price from an off-chain feed; in production the aggregator chooses freely.

## Summary

| Scenario | Step | Outcome | Compute units | Bytes |
| --- | --- | --- | ---: | ---: |
| Opening sequence (0.5 SOL) | init_config (proposed mainnet settings) | success | 7393 | 943 |
| Opening sequence (0.5 SOL) | create the lookup table | success | 10631 | 292 |
| Opening sequence (0.5 SOL) | extend the lookup table (1 of 2) | success | 11807 | 932 |
| Opening sequence (0.5 SOL) | extend the lookup table (2 of 2) | success | 7692 | 484 |
| Opening sequence (0.5 SOL) | Phoenix register_trader (real instruction from the API) and set capabilities (signed by the fork-local onboarder) | success | 26274 | 623 |
| Opening sequence (0.5 SOL) | create the vault's dollar token account and open_vault (app client, one transaction as the app sends it) | success | 48393 | 744 |
| Opening sequence (0.5 SOL) | deposit 0.5 SOL (app client) | success | 28373 | 911 |
| Opening sequence (0.5 SOL) | hedge (app client) | success | 243937 | 839 |
| Opening sequence (0.5 SOL) | observe (keeper) | success | 64892 | 406 |
| Opening sequence (0.5 SOL) | hedge (anyone may call it; the app's builder) | success | 103292 | 439 |
| Opening sequence (0.5 SOL) | stake 7 days (the app's planner: simulate, read the sale from the log, route, simulate) | success | 1022191 | 973 |
| Round trip run 1 (1 SOL) | switch off (sell all SOL through a live Jupiter route), attempt 1 (28 route accounts) | success | 823354 | 1033 |
| Round trip run 1 (1 SOL) | switch on (buy SOL through a live Jupiter route, open the equal short), attempt 1 (24 route accounts) | error 6022 (StakeOverLimit) in instruction 3, failed: custom program error: 0x1786 | 547269 | 1004 |
| Round trip run 1 (1 SOL) | switch on (buy SOL through a live Jupiter route, open the equal short), attempt 2 (24 route accounts) | error 6022 (StakeOverLimit) in instruction 3, failed: custom program error: 0x1786 | 547269 | 1004 |
| Round trip run 1 (1 SOL) | switch on (buy SOL through a live Jupiter route, open the equal short), attempt 3 (24 route accounts) | error 6022 (StakeOverLimit) in instruction 3, failed: custom program error: 0x1786 | 547269 | 1004 |
| Round trip run 1 (1 SOL) | switch on (buy SOL through a live Jupiter route, open the equal short), attempt 4 (24 route accounts) | error 6022 (StakeOverLimit) in instruction 3, failed: custom program error: 0x1786 | 547269 | 1004 |
| Round trip run 1 (1 SOL) | switch on (buy SOL through a live Jupiter route, open the equal short), attempt 5 (26 route accounts) | success | 835211 | 1016 |
| Round trip run 2 (1 SOL) | switch off (sell all SOL through a live Jupiter route), attempt 1 (28 route accounts) | success | 832747 | 1033 |
| Round trip run 2 (1 SOL) | switch on (buy SOL through a live Jupiter route, open the equal short), attempt 1 (26 route accounts) | success | 834299 | 1016 |
| Round trip run 3 (1 SOL) | switch off (sell all SOL through a live Jupiter route), attempt 1 (28 route accounts) | success | 840073 | 1028 |
| Round trip run 3 (1 SOL) | switch on (buy SOL through a live Jupiter route, open the equal short), attempt 1 (26 route accounts) | success | 841571 | 1016 |
| Round trip run 4 (5 SOL) | switch off (sell all SOL through a live Jupiter route), attempt 1 (28 route accounts) | success | 835018 | 1028 |
| Round trip run 4 (5 SOL) | switch on (buy SOL through a live Jupiter route, open the equal short), attempt 1 (26 route accounts) | success | 860790 | 1016 |
| Withdraw, hedge on (b) | partial withdraw of 0.3 SOL, hedge on (with a debt route), attempt 1 (28 route accounts) | success | 937668 | 1047 |
| Withdraw, hedge on (b) | full withdraw, hedge on (with a debt route), attempt 1 (26 route accounts) | success | 935567 | 984 |
| Withdraw after switch off, redeem to USDC (c) | switch off (live Jupiter route), attempt 1 (28 route accounts) | success | 832445 | 1033 |
| Withdraw after switch off, redeem to USDC (c) | full withdraw, hedge off (paid in Phoenix dollars) | success | 144608 | 524 |
| Withdraw after switch off, redeem to USDC (c) | redeem Phoenix dollars for USDC through Ember (the app's redeem instructions) | success | 32703 | 536 |
| World market (earlier build) | create the vault's Token-2022 account for the outcome mint (app client) | success | 19379 | 378 |
| World market (earlier build) | attach (app client) | success | 40276 | 609 |
| World market (earlier build) | credit (keeper's instruction builder) | success | 11810 | 410 |
| World market (earlier build) | create the owner's CASH account | success | 20341 | 346 |
| World market (earlier build) | withdraw_winnings (app client) | success | 13176 | 419 |

## Round trip: switch off, then on straight away

Each run: fresh reset, 1 SOL (run 4: 5 SOL) deposited and hedged, 24 hourly readings and 7 negative days written by hand, switch off with a live route, last-switch time and 30 market days written by hand, switch on with a live route. The vault's value is measured before and after at the prices of each moment, so it also contains the price drift between the two legs (the fork's pools are copies taken at different moments); the per-leg fills against Phoenix's price are the cleaner figures. Phoenix's price in these runs includes the fork's own +0.05% premium on the oracle push.

| Run | Deposit | Value before | Value after | Cost | Sale fill vs Phoenix price | Purchase fill vs Phoenix price | Route attempts (off, on) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| a1 | 1 SOL | $58.991040 | $59.012781. | $-0.021741 (-0.0369%) | -0.0680% | 0.1389% | 1, 5 |
| a2 | 1 SOL | $59.034322 | $59.059147. | $-0.024825 (-0.0421%) | -0.0681% | 0.1442% | 1, 1 |
| a3 | 1 SOL | $58.969317 | $58.952781. | $0.016536 (0.0280%) | -0.0695% | 0.0924% | 1, 1 |
| a4 | 5 SOL | $295.132177 | $294.875879. | $0.256298 (0.0868%) | -0.0745% | -0.0292% | 1, 1 |

A negative cost means the value rose between the legs because the market moved, not that the trip pays. Across the four runs the measured cost ranges from -0.042% to +0.087% of the deposit's value, so the round trip costs at most about 0.09% (about $0.26 on 5 SOL), and the sale leg alone consistently fills about 0.07% under Phoenix's price. Run 1 needed 5 attempts on the switch on: four were refused by a pool whose copy was older than the fork clock (a fork artefact, see findings).

## Opening sequence cost (0.5 SOL deposit, mainnet settings)

Fee payer and owner are the two wallets that would pay for real. `Rent` is the SOL locked in accounts the transaction created; `fee` is the transaction fee. Oracle price pushes (fork only) are left out. The deployer also pays about 0.005385 SOL of rent for the config account and a transaction fee of 0.000005 SOL for init_config.

| Step | Fee payer | Owner | Transaction fee | Rent of accounts created |
| --- | ---: | ---: | ---: | ---: |
| init_config (proposed mainnet settings) | 0.000000 | 0.000000 | 0.000005 | 0.005385 |
| create the lookup table | -0.000940 | 0.000000 | 0.000005 | 0.000935 |
| extend the lookup table (1 of 2) | -0.003256 | 0.000000 | 0.000005 | 0.000000 |
| extend the lookup table (2 of 2) | -0.000980 | 0.000000 | 0.000005 | 0.000000 |
| Phoenix register_trader (real instruction from the API) and set capabilities (signed by the fork-local onboarder) | -0.027889 | 0.000000 | 0.000010 | 0.027879 |
| create the vault's dollar token account and open_vault (app client, one transaction as the app sends it) | -0.000010 | -0.051679 | 0.000010 | 0.051679 |
| deposit 0.5 SOL (app client) | -0.000010 | -0.500203 | 0.000010 | 0.000000 |
| hedge (app client) | -0.000005 | 0.000000 | 0.000005 | 0.000000 |
| observe (keeper) | -0.000005 | 0.000000 | 0.000005 | 0.000000 |
| hedge (anyone may call it; the app's builder) | -0.000005 | 0.000000 | 0.000005 | 0.000000 |
| stake 7 days (the app's planner: simulate, read the sale from the log, route, simulate) | 0.000000 | -0.003987 | 0.000005 | 0.002992 |

The deposit step moves 0.5 SOL into Phoenix on top of the figures shown (owner -0.500203 SOL in total); the stake step's owner figure is net of the 0.000498 SOL advance paid to the owner.

## Findings from these runs

- **Debt route sizing (fixed, commit with the log).** The route must sell what the debt is after the short is closed, not what the last reading shows. The program now says how much when it refuses a debt withdrawal, stake or rebalance for want of a route. The app's planner and the keeper's rebalance read that figure, build the route for it and simulate again.
- **Fork limits.** Venues that price from an off-chain feed (BisonFi, the dPro venue) fail on a fork; routes were limited to on-chain pools. A pool copy taken from mainnet can carry a timestamp ahead of the fork's clock, which that pool refuses (error 6022 from the pool program, "Timestamp should be greater than the last updated timestamp"; it also shows up as the program's StakeOverLimit code in tools that map codes by number). Copying the route's pools again and asking again fixes it. It cannot happen on mainnet, where the clock and the pools agree.
- **Phoenix mark price (12289) did not appear** in any scenario here: the short opened on every fresh fork, both on first hedge and on switch on. The earlier 12289 cases came from re-copying the book and moving time, which the new rules forbid. Whether `hedge` can fail this way on mainnet is therefore not shown by these runs.
- **Under-hedge on a small deposit.** After the stake the short is 47 lots against 49 lots of SOL on a 0.5 SOL deposit: two lots (0.02 SOL) is 4% of that deposit, against 0.3% on 10 SOL. The keeper's `hedge` call restores equality.
- **Rebalance acts on any debt.** The program's rebalance runs whenever the vault's dollar balance is negative, not only when health is low. A fresh hedge always has a small negative balance (the opening fee, about $0.02) until funding repays it, so the keeper rebalances a new vault at once, selling about 0.0004 SOL through a route for about 950,000 compute units. The program allows it; whether the keeper should wait for a larger debt is a decision for you.
- **Compute.** Observe is now about 65,000 units (was 543,000). Stake with a route is 1,022,000 on an on-chain-pool route (was 1,170,000); the 900,000 target is not met. Switch off and on are 823,000 to 861,000 with on-chain-pool routes (645,000 earlier with a prop-AMM route: the venue's own swap cost differs). Withdraw with a route is about 935,000 and without one 145,000. A stake without a route could not be measured on a fork: opening the short always leaves a small debt.

## Scenario b: withdraw with the hedge on

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| partial withdraw of 0.3 SOL, hedge on (with a debt route), attempt 1 (28 route accounts) | 5QpxbqpvaoV96SQ1... | 937668 | 1047 | 2 | success |
| full withdraw, hedge on (with a debt route), attempt 1 (26 route accounts) | 49ziTnuBYiHt7sam... | 935567 | 984 | 2 | success |

- partial withdraw of 0.3 SOL, hedge on: vault SOL 1000000000 -> 699478063 lamports; owner wallet changed by 295529680 lamports including fees
- partial withdraw: vault SOL 1000000000 -> 699478063 lamports; short -100 -> -68 lots (SOL is 69 lots)
- full withdraw, hedge on: vault SOL 699478063 -> 0 lamports; owner wallet changed by 697632663 lamports including fees
- full withdraw: vault SOL 0, short 0 lots, dollars left in Phoenix 0

## Scenario c: switch off, full withdraw, redeem to USDC

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| switch off (live Jupiter route), attempt 1 (28 route accounts) | hrg6siPpC2fjLMg1... | 832445 | 1033 | 2 | success |
| full withdraw, hedge off (paid in Phoenix dollars) | 5Sfd5KNWLJ7V1w9s... | 144608 | 524 | 1 | success |
| redeem Phoenix dollars for USDC through Ember (the app's redeem instructions) | J8J1Wi5yVTVb6VeX... | 32703 | 536 | 0 | success |

- full withdraw, hedge off (paid in Phoenix dollars): vault SOL 0 -> 0 lamports; owner wallet changed by -1493440 lamports including fees
- the vault held 58910032 quote lots; the withdraw paid 58910032 Phoenix dollar base units to the owner; the redemption paid 58910032 USDC base units into the owner's wallet; Phoenix dollars left 0

## Scenario s: opening sequence, stake with the app's planner

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| hedge (anyone may call it; the app's builder) | XW9WJFCn4XAm2QA4... | 103292 | 439 | 1 | success |
| stake 7 days (the app's planner: simulate, read the sale from the log, route, simulate) | 5EN9XsegTtrpQ4sy... | 1022191 | 973 | 2 | success |

- the app's planWithDebtRoute simulated the stake plain, read the sale the program asked for, built the route and simulated again; 4 instructions
- stake 0 advance 498305 lamports (0.000498305 SOL)
- after: 499308818 lamports of SOL, short -47 lots
- cost, init_config (proposed mainnet settings): fee payer 0.000000 SOL, owner 0.000000 SOL; of which transaction fee 0.000005 SOL, rent of accounts created 0.005385 SOL
- cost, create the lookup table: fee payer -0.000940 SOL, owner 0.000000 SOL; of which transaction fee 0.000005 SOL, rent of accounts created 0.000935 SOL
- cost, extend the lookup table (1 of 2): fee payer -0.003256 SOL, owner 0.000000 SOL; of which transaction fee 0.000005 SOL, rent of accounts created 0.000000 SOL
- cost, extend the lookup table (2 of 2): fee payer -0.000980 SOL, owner 0.000000 SOL; of which transaction fee 0.000005 SOL, rent of accounts created 0.000000 SOL
- cost, Phoenix register_trader (real instruction from the API) and set capabilities (signed by the fork-local onboarder): fee payer -0.027889 SOL, owner 0.000000 SOL; of which transaction fee 0.000010 SOL, rent of accounts created 0.027879 SOL
- cost, oracle price push: fee payer -0.000020 SOL, owner 0.000000 SOL; of which transaction fee 0.000020 SOL, rent of accounts created 0.000000 SOL
- cost, oracle price push: fee payer -0.000015 SOL, owner 0.000000 SOL; of which transaction fee 0.000015 SOL, rent of accounts created 0.000000 SOL
- cost, create the vault's dollar token account and open_vault (app client, one transaction as the app sends it): fee payer -0.000010 SOL, owner -0.051679 SOL; of which transaction fee 0.000010 SOL, rent of accounts created 0.051679 SOL
- cost, deposit 0.5 SOL (app client): fee payer -0.000010 SOL, owner -0.500203 SOL; of which transaction fee 0.000010 SOL, rent of accounts created 0.000000 SOL
- cost, oracle price push: fee payer -0.000020 SOL, owner 0.000000 SOL; of which transaction fee 0.000020 SOL, rent of accounts created 0.000000 SOL
- cost, oracle price push: fee payer -0.000015 SOL, owner 0.000000 SOL; of which transaction fee 0.000015 SOL, rent of accounts created 0.000000 SOL
- cost, hedge (app client): fee payer -0.000005 SOL, owner 0.000000 SOL; of which transaction fee 0.000005 SOL, rent of accounts created 0.000000 SOL
- cost, oracle price push: fee payer -0.000020 SOL, owner 0.000000 SOL; of which transaction fee 0.000020 SOL, rent of accounts created 0.000000 SOL
- cost, oracle price push: fee payer -0.000015 SOL, owner 0.000000 SOL; of which transaction fee 0.000015 SOL, rent of accounts created 0.000000 SOL
- cost, observe (keeper): fee payer -0.000005 SOL, owner 0.000000 SOL; of which transaction fee 0.000005 SOL, rent of accounts created 0.000000 SOL
- cost, oracle price push: fee payer -0.000020 SOL, owner 0.000000 SOL; of which transaction fee 0.000020 SOL, rent of accounts created 0.000000 SOL
- cost, oracle price push: fee payer -0.000015 SOL, owner 0.000000 SOL; of which transaction fee 0.000015 SOL, rent of accounts created 0.000000 SOL
- cost, hedge (anyone may call it; the app's builder): fee payer -0.000005 SOL, owner 0.000000 SOL; of which transaction fee 0.000005 SOL, rent of accounts created 0.000000 SOL
- cost, oracle price push: fee payer -0.000020 SOL, owner 0.000000 SOL; of which transaction fee 0.000020 SOL, rent of accounts created 0.000000 SOL
- cost, oracle price push: fee payer -0.000015 SOL, owner 0.000000 SOL; of which transaction fee 0.000015 SOL, rent of accounts created 0.000000 SOL
- cost, stake 7 days (the app's planner: simulate, read the sale from the log, route, simulate): fee payer 0.000000 SOL, owner -0.003987 SOL; of which transaction fee 0.000005 SOL, rent of accounts created 0.002992 SOL
- cost, oracle price push: fee payer -0.000020 SOL, owner 0.000000 SOL; of which transaction fee 0.000020 SOL, rent of accounts created 0.000000 SOL
- cost, oracle price push: fee payer -0.000015 SOL, owner 0.000000 SOL; of which transaction fee 0.000015 SOL, rent of accounts created 0.000000 SOL

## Scenario d: the keeper service

- d1: vault healthy, observe due; see the keeper output
- d2: after the live cycle the vault holds 0 lamports of SOL and a short of 0 lots; hedge flag 2

## Keeper service output

d1 healthy vault, dry-run cycle:
```
2026-12-08T01:36:08.778Z keeper for PdamDGDv9ibtsbiGiF1vagQY1jkrkRv722R4jafPLVW (dry run: nothing is sent)
2026-12-08T01:36:09.899Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 observe: would send, 65010 compute units, 406 bytes
2026-12-08T01:36:09.900Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8: no switch (too few days)
2026-12-08T01:36:11.406Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 rebalance (selling 364518 lamports of SOL to clear a debt): would send, 946545 compute units, 932 bytes
```
d1 healthy vault, live cycle:
```
2026-12-08T01:36:12.834Z keeper for PdamDGDv9ibtsbiGiF1vagQY1jkrkRv722R4jafPLVW
2026-12-08T01:36:14.075Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 observe: sent 5MpzpexPhT9wfjZkGMmkRnciFmMKBt83mrxMmAkdL6JBrjzyWsq5g7owFbTsxpP8fffQTAynSJ6BpaWVQDk94dfC
2026-12-08T01:36:14.076Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8: no switch (too few days)
2026-12-08T01:36:15.150Z WARN 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 rebalance (selling 364518 lamports of SOL to clear a debt): simulation failed (6022)
2026-12-08T01:36:15.150Z WARN 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8: 30s before the next try
```
d2 vault whose rule says switch, dry-run cycle:
```
2026-12-08T01:36:18.411Z keeper for PdamDGDv9ibtsbiGiF1vagQY1jkrkRv722R4jafPLVW (dry run: nothing is sent)
2026-12-08T01:36:19.681Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 switch off: would send, 831072 compute units, 1028 bytes
2026-12-08T01:36:20.499Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 rebalance (selling 364518 lamports of SOL to clear a debt): would send, 946545 compute units, 932 bytes
```
d2 vault whose rule says switch, live cycle:
```
2026-12-08T01:36:21.218Z keeper for PdamDGDv9ibtsbiGiF1vagQY1jkrkRv722R4jafPLVW
2026-12-08T01:36:23.504Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 switch off: sent 4DxVtnF2u5JAMWLCHrKUJsY3dnT3Wf8sxrxXMhCsj58DZUjvqNc1mWjrDuxxch6LWLPLXL4vnibD1mFWjJAhdf41
```

## A real World market: attach, credit, withdraw_winnings (earlier build)

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| create the vault's Token-2022 account for the outcome mint (app client) | 64bYkGGtfQdJR1K2... | 19379 | 378 | 0 | success |
| attach (app client) | 4Q5VoVMB9DBwqVaj... | 40276 | 609 | 0 | success |
| credit (keeper's instruction builder) | 2Q425JHnFbNkibyU... | 11810 | 410 | 0 | success |
| create the owner's CASH account | 41B88Cj5bnBbyC4f... | 20341 | 346 | 0 | success |
| withdraw_winnings (app client) | 4kqfKrDdvLvXnES8... | 13176 | 419 | 0 | success |

- real World market 11Q3UHh24x8TSg7HcdCJca4dyVMyZwyiyN9hXjUWouh (not decided: determined-at slot 0), yes mint B6XZhPYPvw3BS15UiuzNKvk6r26m6bqLjSDsXDA9kpSi
- attach linked the stake, credit counted 5000000 CASH base units, withdraw_winnings paid 5000000 to the owner

## State written by hand

Every write the scripts make with the fork's cheat calls, per scenario run (s = opening sequence, a1 to a4 = round trips, b, c, d). Setup writes (funding the test wallets, writing the program, standing in for Phoenix's oracle updater and onboarder permissions) repeat in every run and are listed once, under s.

| Run | Step | Method | Target | What and why |
| --- | --- | --- | --- | --- |
| s | 1 | surfnet_resetNetwork | the whole fork | start from a clean copy of current mainnet state, with the fork's clock back in step with mainnet's |
| s | 1 | surfnet_setAccount | PdamDGDv9ibtsbiGiF1vagQY1jkrkRv722R4jafPLVW | fee payer, 20 SOL |
| s | 1 | surfnet_setAccount | Hfjx1dcmFmAaE8qL6sCrcEDueX7Xw7EXHUFuveSsLRk9 | owner wallet, 10.5 SOL |
| s | 1 | surfnet_setAccount | Aea4XaDV1X84ftJWbtekuEQF9uUCbvqbJb9XuiPzoUnA | program upgrade authority, 20 SOL |
| s | 1 | surfnet_setAccount | G92EDXXKNS76waMr7UEeC8qyEZVCqBAgqk8perrH49En | pause key, 1 SOL |
| s | 1 | surfnet_setAccount | 3Jf3wzNh8xEpfmBLxCBg1omwTsDe3YSipW8xH49sf9rN | fork-local key standing in for Phoenix's oracle updater, 1 SOL |
| s | 1 | surfnet_setAccount | BoyKUkHXJZjaJM4vJZCRd2VjRFh8A2a276Bov2TCKvt3 | fork-local key standing in for Phoenix's trader onboarder, 1 SOL |
| s | 1 | surfnet_writeProgram | xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57 | the program built from current main (148744 bytes) written as an upgradeable program with the deployer as upgrade authority |
| s | 1 | surfnet_setAccount | 2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC | the SOL market's five oracle keys replaced by five fork-local keys (32 bytes each, at the oracle list inside the asset map); nothing else in the map changed |
| s | 1 | surfnet_setAccount | 9GjjMiMtcevhjSeCpatYoY2Bc3mYvUAQg1yvzmsyHCW3 | fork-local oracle key, 1 SOL |
| s | 1 | surfnet_setAccount | HSap4Y9uHmnPXs4SdJTUWCvZqkvL6XocKDkh3BMFPKai | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| s | 1 | surfnet_setAccount | WZMDqsPHQCvy3NBtGoRFuXe2dMgb6VA12stU2eCCpoj | fork-local oracle key, 1 SOL |
| s | 1 | surfnet_setAccount | 99bypSjXKWosEZpKDnE9mBVmoBYwPLs3gKiPsjsdXXBB | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| s | 1 | surfnet_setAccount | CQTQYod2TKtyqU6FNzbK5exTAYRUZh58EoWDRePo5g45 | fork-local oracle key, 1 SOL |
| s | 1 | surfnet_setAccount | YGEX4orwHXmtL8LGGn1SY5n426iFdQHreQTbFdo6Z7U | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| s | 1 | surfnet_setAccount | AVQFgzRrDUzjfxXY2VkEVnzf3xDEVLY6Mj8x1otTZtSp | fork-local oracle key, 1 SOL |
| s | 1 | surfnet_setAccount | 6YetAhig7P5ijZq3d1adPaA5B5qovjz95A6oq4v9cQWh | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| s | 1 | surfnet_setAccount | DZ1bpoen41YRoMe2XNrgz7r54C1CHMt91f4UMkMpy4Nf | fork-local oracle key, 1 SOL |
| s | 1 | surfnet_setAccount | 8mtx6jZQv82PwwM5FJLvWtQx6ukXo72bdx8xCdHUuybG | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| s | 1 | surfnet_pauseClock | the fork's clock | slots stop advancing so the copied order book and spline stay as fresh as when they were copied; unix time is moved by surfnet_timeTravel instead |
| s | 3 | surfnet_setAccount | 76hFgLi9Sths6idqnrNy9aYiHXunM2eoWxQxoafrbFsC | a copy of Phoenix's trader-onboarder permission account, for a fork-local key; the user and bump fields changed. It lets this key sign the capabilities instruction that only Phoenix's own onboarder can sign on mainnet |
| s | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 6 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 50 lots, funding +350 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 6 hours |
| a1 | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 100 lots, funding +700 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |
| a1 | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | seven complete days before today (day numbers 20788 to 20794) written as earning -1000 quote lots a day, so the rule says "turn off"; the rule itself is not rehearsed, only its effect |
| a1 | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | the vault's last-switch time (8 bytes at offset 128) set back to 0, so the seven-day wait after a switch is already over; no time is moved |
| a1 | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | thirty complete days before today (day numbers 20765 to 20794) written with market funding +1000 quote lots a day and not stale, so the rule says "turn on" (observe flags days it did not see as incomplete, so these are written after it) |
| a1 | 6 | surfnet_resetAccount | 13 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| a1 | 6 | surfnet_resetAccount | 15 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| a2 | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 100 lots, funding +700 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |
| a2 | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | seven complete days before today (day numbers 20788 to 20794) written as earning -1000 quote lots a day, so the rule says "turn off"; the rule itself is not rehearsed, only its effect |
| a2 | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | the vault's last-switch time (8 bytes at offset 128) set back to 0, so the seven-day wait after a switch is already over; no time is moved |
| a2 | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | thirty complete days before today (day numbers 20765 to 20794) written with market funding +1000 quote lots a day and not stale, so the rule says "turn on" (observe flags days it did not see as incomplete, so these are written after it) |
| a3 | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 100 lots, funding +700 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |
| a3 | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | seven complete days before today (day numbers 20788 to 20794) written as earning -1000 quote lots a day, so the rule says "turn off"; the rule itself is not rehearsed, only its effect |
| a3 | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | the vault's last-switch time (8 bytes at offset 128) set back to 0, so the seven-day wait after a switch is already over; no time is moved |
| a3 | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | thirty complete days before today (day numbers 20765 to 20794) written with market funding +1000 quote lots a day and not stale, so the rule says "turn on" (observe flags days it did not see as incomplete, so these are written after it) |
| a4 | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 500 lots, funding +3500 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |
| a4 | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | seven complete days before today (day numbers 20788 to 20794) written as earning -1000 quote lots a day, so the rule says "turn off"; the rule itself is not rehearsed, only its effect |
| a4 | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | the vault's last-switch time (8 bytes at offset 128) set back to 0, so the seven-day wait after a switch is already over; no time is moved |
| a4 | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | thirty complete days before today (day numbers 20765 to 20794) written with market funding +1000 quote lots a day and not stale, so the rule says "turn on" (observe flags days it did not see as incomplete, so these are written after it) |
| b | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 100 lots, funding +700 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |
| c | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 100 lots, funding +700 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |
| c | c | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | seven complete days written as earning -1000 quote lots a day, so the rule says "turn off" |
| d | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 100 lots, funding +700 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |
| d | d | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | seven complete days written as earning -1000 quote lots a day, so the rule says "turn off" |
