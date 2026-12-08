# Rehearsal on a fork of mainnet state

Run against a Surfpool 1.9.0 fork of Solana mainnet. Nothing here reached mainnet; every transaction was signed and sent to the fork. Compute units are what the network reported as consumed.

**Program build under test:** 152,024 bytes, sha256 0d6e5b757ef61f90bb0abbf3ab19f163c13af6f58b3f6267eb7ef07b392e0bf4, the build that checks every step of a caller's swap route (the program's own suite: 182 passed, 0 failed). Written to the fork with surfnet_writeProgram at the program's address. Config: the mainnet settings (6 readings, reserve 0, six pinned route programs: System, Token, Jupiter, Titan, Phoenix's deposit helper, Ember). init_config accepted them.

**How each scenario ran:** from a fresh surfnet_resetNetwork, one pass, no re-copy of Phoenix's book and no time moved across a Phoenix action. Where time would have had to pass, vault state was written by hand; every write is in the last table. Swap routes were restricted to on-chain pools (Meteora DLMM, Whirlpool, Raydium CLMM, Raydium) because a fork cannot reproduce venues that price from an off-chain feed; in production the aggregator chooses freely. A row marked error with a pool program's code (6022, 6023) is a route attempt that the pool refused on the fork (a pool copy older than the fork clock, or a missing tick array); the next attempt, with the pools copied again, passed. Those codes are the pool program's own, not Tidemark's.

## Summary

| Scenario | Step | Outcome | Compute units | Bytes |
| --- | --- | --- | ---: | ---: |
| Opening sequence (0.5 SOL) | init_config (proposed mainnet settings) | success | 7462 | 943 |
| Opening sequence (0.5 SOL) | create the lookup table | success | 10631 | 292 |
| Opening sequence (0.5 SOL) | extend the lookup table (1 of 2) | success | 11807 | 932 |
| Opening sequence (0.5 SOL) | extend the lookup table (2 of 2) | success | 7692 | 484 |
| Opening sequence (0.5 SOL) | Phoenix register_trader (real instruction from the API) and set capabilities (signed by the fork-local onboarder) | success | 26274 | 623 |
| Opening sequence (0.5 SOL) | create the vault's dollar token account and open_vault (app client, one transaction as the app sends it) | success | 48421 | 744 |
| Opening sequence (0.5 SOL) | deposit 0.5 SOL (app client) | success | 28368 | 911 |
| Opening sequence (0.5 SOL) | hedge (app client) | success | 245583 | 839 |
| Opening sequence (0.5 SOL) | observe (keeper) | success | 64877 | 406 |
| Opening sequence (0.5 SOL) | hedge (anyone may call it; the app's builder) | success | 103298 | 439 |
| Opening sequence (0.5 SOL) | stake 7 days (the app's planner: simulate, read the sale from the log, route, simulate) | success | 1024050 | 1010 |
| Round trip (1 SOL) | switch off (sell all SOL through a live Jupiter route), attempt 1 (28 route accounts) | success | 822935 | 1033 |
| Round trip (1 SOL) | switch on (buy SOL through a live Jupiter route, open the equal short), attempt 1 (26 route accounts) | success | 836940 | 1016 |
| Withdraw, hedge on | partial withdraw of 0.3 SOL, hedge on (with a debt route), attempt 1 (26 route accounts) | error 6022 (StakeOverLimit) in instruction 4, failed: custom program error: 0x1786 | 802966 | 1041 |
| Withdraw, hedge on | partial withdraw of 0.3 SOL, hedge on (with a debt route), attempt 2 (26 route accounts) | error 6022 (StakeOverLimit) in instruction 4, failed: custom program error: 0x1786 | 802966 | 1041 |
| Withdraw, hedge on | partial withdraw of 0.3 SOL, hedge on (with a debt route), attempt 3 (28 route accounts) | success | 934265 | 1047 |
| Withdraw, hedge on | full withdraw, hedge on (with a debt route), attempt 1 (26 route accounts) | success | 928002 | 985 |
| Withdraw after switch off, redeem to USDC | switch off (live Jupiter route), attempt 1 (28 route accounts) | error 6023 (NoFundingToStake) in instruction 3, failed: custom program error: 0x1787 | 788340 | 1028 |
| Withdraw after switch off, redeem to USDC | switch off (live Jupiter route), attempt 2 (26 route accounts) | error 6022 (StakeOverLimit) in instruction 3, failed: custom program error: 0x1786 | 730825 | 1022 |
| Withdraw after switch off, redeem to USDC | switch off (live Jupiter route), attempt 3 (28 route accounts) | success | 821826 | 1033 |
| Withdraw after switch off, redeem to USDC | full withdraw, hedge off (paid in Phoenix dollars) | success | 144522 | 524 |
| Withdraw after switch off, redeem to USDC | redeem Phoenix dollars for USDC through Ember (the app's redeem instructions) | success | 32703 | 536 |
| Hostile routes | switch off with a hostile route: control: a plain transfer and SyncNative only | error {"InstructionError":[1,"IncorrectProgramId"]}; last log: Program xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57 failed: incorrect program id for instruction | 684350 | 546 |
| Hostile routes | switch off with a hostile route: System Assign signed by the vault | error 6047 (VenueStepNotAllowed) in instruction 1, failed: custom program error: 0x179f | 639181 | 592 |
| Hostile routes | switch off with a hostile route: Token Approve on the vault's USDC account | error 6047 (VenueStepNotAllowed) in instruction 1, failed: custom program error: 0x179f | 639259 | 633 |

## Hostile routes

Sent as switch off on a vault whose rule says off, with a hand-built route carrying the real pinned System and Token programs. Control: a route with only a plain transfer and SyncNative; it is not refused by the whitelist (it fails later in the program, IncorrectProgramId, because it has no swap). Each hostile route adds one step to that control.

- control: a plain transfer and SyncNative only: error {"InstructionError":[1,"IncorrectProgramId"]}; last log: Program xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57 failed: incorrect program id for instruction; NOT refused with 6047
- System Assign signed by the vault: error 6047 (VenueStepNotAllowed) in instruction 1, failed: custom program error: 0x179f; refused with 6047 (VenueStepNotAllowed)
- Token Approve on the vault's USDC account: error 6047 (VenueStepNotAllowed) in instruction 1, failed: custom program error: 0x179f; refused with 6047 (VenueStepNotAllowed)

## Round trip: switch off, then on straight away

One run on this build (1 SOL, same method as below).

Value before: $59.347381; after switching off and on again: $59.362951.
**Cost: $-0.015570, -0.0262% of the value.** Sale fill against Phoenix's price: -0.0134%; purchase fill against Phoenix's price: 0.1240%. Route attempts needed: 1 off, 1 on.

## Opening sequence cost (0.5 SOL deposit, mainnet settings)

Fee payer and owner are the two wallets that would pay for real. `Rent` is the SOL locked in accounts the transaction created; `fee` is the transaction fee. Oracle price pushes (fork only) are left out. The deployer also pays about 0.005385 SOL of rent for the config account and 0.000005 SOL of fee for init_config.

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
| stake 7 days (the app's planner: simulate, read the sale from the log, route, simulate) | 0.000000 | -0.003990 | 0.000005 | 0.002992 |

The deposit step moves 0.5 SOL into Phoenix on top of the figures shown. The stake step's owner figure is net of the advance paid to the owner (0.000495 SOL).

## Findings from these runs

- **Pass/fail:** every step passed on its final attempt. No Tidemark error appeared; the only refusals other than the two deliberate hostile ones were pool-side (see above).
- **Debt route sizing:** the route is sized from the sale the program asks for ("debt sale needs N lamports"); the app's planner (stake) and the keeper's rebalance do this.
- **Keeper and small debts:** on a fresh hedged vault the keeper now logs "debt $0.02 below threshold, waiting" instead of rebalancing, in both the dry run and the live run.
- **Under-hedge:** after the stake the short is 47 lots against 49 lots of SOL on a 0.5 SOL deposit (4%); `hedge` restores equality.
- **Phoenix mark price (12289)** did not appear in any scenario on this build.
- **Compute:** observe about 65,000; hedge 245,583 when it opens the short and 103,298 when already equal; stake with a route 1,024,050 (above the 900,000 aim); switch off 818,000 to 823,000; switch on 836,940; withdraw with a route 928,002 to 934,265, hedge off 144,522; redeem 32,703; a refused hostile route costs 639,000 before it is refused.

## Scenario b: withdraw with the hedge on

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| partial withdraw of 0.3 SOL, hedge on (with a debt route), attempt 1 (26 route accounts) | 2EoSdoc5LLZ5HEGy... | 802966 | 1041 | 2 | error 6022 (StakeOverLimit) in instruction 4, failed: custom program error: 0x1786 |
| partial withdraw of 0.3 SOL, hedge on (with a debt route), attempt 2 (26 route accounts) | KNCq8znzB53StJQb... | 802966 | 1041 | 2 | error 6022 (StakeOverLimit) in instruction 4, failed: custom program error: 0x1786 |
| partial withdraw of 0.3 SOL, hedge on (with a debt route), attempt 3 (28 route accounts) | 5ZekMLwxkFLVeRRY... | 934265 | 1047 | 2 | success |
| full withdraw, hedge on (with a debt route), attempt 1 (26 route accounts) | 4X2BbHM9k5YkR966... | 928002 | 985 | 2 | success |

- partial withdraw of 0.3 SOL, hedge on: vault SOL 1000000000 -> 699477885 lamports; owner wallet changed by 295519680 lamports including fees
- partial withdraw: vault SOL 1000000000 -> 699477885 lamports; short -100 -> -68 lots (SOL is 69 lots)
- full withdraw, hedge on: vault SOL 699477885 -> 0 lamports; owner wallet changed by 697633047 lamports including fees
- full withdraw: vault SOL 0, short 0 lots, dollars left in Phoenix 0

## Scenario c: switch off, full withdraw, redeem to USDC

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| switch off (live Jupiter route), attempt 1 (28 route accounts) | 61PqU98xjY2AJ4ZK... | 788340 | 1028 | 2 | error 6023 (NoFundingToStake) in instruction 3, failed: custom program error: 0x1787 |
| switch off (live Jupiter route), attempt 2 (26 route accounts) | 3GH75aE7tYgcC5LQ... | 730825 | 1022 | 2 | error 6022 (StakeOverLimit) in instruction 3, failed: custom program error: 0x1786 |
| switch off (live Jupiter route), attempt 3 (28 route accounts) | xQeYrBupt7oAwGuR... | 821826 | 1033 | 2 | success |
| full withdraw, hedge off (paid in Phoenix dollars) | 5SbwVZyP9zVCCp5b... | 144522 | 524 | 1 | success |
| redeem Phoenix dollars for USDC through Ember (the app's redeem instructions) | 2b6fXnjygYfzFuud... | 32703 | 536 | 0 | success |

- full withdraw, hedge off (paid in Phoenix dollars): vault SOL 0 -> 0 lamports; owner wallet changed by -1493440 lamports including fees
- the vault held 59245475 quote lots; the withdraw paid 59245475 Phoenix dollar base units to the owner; the redemption paid 59245475 USDC base units into the owner's wallet; Phoenix dollars left 0

## Scenario s: opening sequence, stake with the app's planner

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| hedge (anyone may call it; the app's builder) | kgi9G1n5jCf8KeR1... | 103298 | 439 | 1 | success |
| stake 7 days (the app's planner: simulate, read the sale from the log, route, simulate) | 2zrDpZ2dQwNb5wnj... | 1024050 | 1010 | 2 | success |

- the app's planWithDebtRoute simulated the stake plain, read the sale the program asked for, built the route and simulated again; 4 instructions
- stake 0 advance 495366 lamports (0.000495366 SOL)
- after: 499312009 lamports of SOL, short -47 lots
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
- cost, stake 7 days (the app's planner: simulate, read the sale from the log, route, simulate): fee payer 0.000000 SOL, owner -0.003990 SOL; of which transaction fee 0.000005 SOL, rent of accounts created 0.002992 SOL
- cost, oracle price push: fee payer -0.000020 SOL, owner 0.000000 SOL; of which transaction fee 0.000020 SOL, rent of accounts created 0.000000 SOL
- cost, oracle price push: fee payer -0.000015 SOL, owner 0.000000 SOL; of which transaction fee 0.000015 SOL, rent of accounts created 0.000000 SOL

## Scenario d: the keeper service

- d1: vault healthy, observe due; see the keeper output
- d2: after the live cycle the vault holds 0 lamports of SOL and a short of 0 lots; hedge flag 2

## Keeper service output

d1 healthy vault, dry-run cycle:
```
2026-12-08T02:22:36.274Z keeper for PdamDGDv9ibtsbiGiF1vagQY1jkrkRv722R4jafPLVW (dry run: nothing is sent)
2026-12-08T02:22:37.239Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 observe: would send, 65001 compute units, 406 bytes
2026-12-08T02:22:37.239Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8: no switch (too few days)
2026-12-08T02:22:37.845Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8: debt $0.02 below threshold, waiting
```
d1 healthy vault, live cycle:
```
2026-12-08T02:22:38.274Z keeper for PdamDGDv9ibtsbiGiF1vagQY1jkrkRv722R4jafPLVW
2026-12-08T02:22:39.384Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 observe: sent 5aUuwEQPBotPiqhaLhvFpLKo6LzkUHpiPEBnxZujkQGqVPLyxfCUBDnHxj3dPpYZra14cqSXxuE349wWU859q3cK
2026-12-08T02:22:39.385Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8: no switch (too few days)
2026-12-08T02:22:39.996Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8: debt $0.02 below threshold, waiting
```
d2 vault whose rule says switch, dry-run cycle:
```
2026-12-08T02:22:42.674Z keeper for PdamDGDv9ibtsbiGiF1vagQY1jkrkRv722R4jafPLVW (dry run: nothing is sent)
2026-12-08T02:22:44.016Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 switch off: would send, 818720 compute units, 1033 bytes
2026-12-08T02:22:44.634Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8: debt $0.02 below threshold, waiting
```
d2 vault whose rule says switch, live cycle:
```
2026-12-08T02:22:45.476Z keeper for PdamDGDv9ibtsbiGiF1vagQY1jkrkRv722R4jafPLVW
2026-12-08T02:22:46.990Z 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 switch off: sent 4jXEekqughfP6JLFSC3CFn9zHEqebmq5mbWgwXr9m231q9JmBfEy7Xs4wbQCtEPiXeRz2kWdVVdXSwZCd34K8SqL
```

## Earlier build (before the route-step check): round trips
Each run: fresh reset, 1 SOL (run 4: 5 SOL) deposited and hedged, 24 hourly readings and 7 negative days written by hand, switch off with a live route, last-switch time and 30 market days written by hand, switch on with a live route. The vault's value is measured before and after at the prices of each moment, so it also contains the price drift between the two legs (the fork's pools are copies taken at different moments); the per-leg fills against Phoenix's price are the cleaner figures. Phoenix's price in these runs includes the fork's own +0.05% premium on the oracle push.

| Run | Deposit | Value before | Value after | Cost | Sale fill vs Phoenix price | Purchase fill vs Phoenix price | Route attempts (off, on) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| a1 | 1 SOL | $58.991040 | $59.012781. | $-0.021741 (-0.0369%) | -0.0680% | 0.1389% | 1, 5 |
| a2 | 1 SOL | $59.034322 | $59.059147. | $-0.024825 (-0.0421%) | -0.0681% | 0.1442% | 1, 1 |
| a3 | 1 SOL | $58.969317 | $58.952781. | $0.016536 (0.0280%) | -0.0695% | 0.0924% | 1, 1 |
| a4 | 5 SOL | $295.132177 | $294.875879. | $0.256298 (0.0868%) | -0.0745% | -0.0292% | 1, 1 |

A negative cost means the value rose between the legs because the market moved, not that the trip pays. Across the four runs the measured cost ranges from -0.042% to +0.087% of the deposit's value, so the round trip costs at most about 0.09% (about $0.26 on 5 SOL), and the sale leg alone consistently fills about 0.07% under Phoenix's price. Run 1 needed 5 attempts on the switch on: four were refused by a pool whose copy was older than the fork clock (a fork artefact, see findings).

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

Every write the scripts make with the fork's cheat calls, per run (s = opening sequence, a = round trip, b, c, d, h). Setup writes (funding the test wallets, writing the program, standing in for Phoenix's oracle updater and onboarder permissions) repeat in every run and are listed once, under s.

| Run | Step | Method | Target | What and why |
| --- | --- | --- | --- | --- |
| s | 1 | surfnet_resetNetwork | the whole fork | start from a clean copy of current mainnet state, with the fork's clock back in step with mainnet's |
| s | 1 | surfnet_setAccount | PdamDGDv9ibtsbiGiF1vagQY1jkrkRv722R4jafPLVW | fee payer, 20 SOL |
| s | 1 | surfnet_setAccount | Hfjx1dcmFmAaE8qL6sCrcEDueX7Xw7EXHUFuveSsLRk9 | owner wallet, 10.5 SOL |
| s | 1 | surfnet_setAccount | Aea4XaDV1X84ftJWbtekuEQF9uUCbvqbJb9XuiPzoUnA | program upgrade authority, 20 SOL |
| s | 1 | surfnet_setAccount | G92EDXXKNS76waMr7UEeC8qyEZVCqBAgqk8perrH49En | pause key, 1 SOL |
| s | 1 | surfnet_setAccount | 3Jf3wzNh8xEpfmBLxCBg1omwTsDe3YSipW8xH49sf9rN | fork-local key standing in for Phoenix's oracle updater, 1 SOL |
| s | 1 | surfnet_setAccount | BoyKUkHXJZjaJM4vJZCRd2VjRFh8A2a276Bov2TCKvt3 | fork-local key standing in for Phoenix's trader onboarder, 1 SOL |
| s | 1 | surfnet_writeProgram | xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57 | the program build under test (152024 bytes, sha256 0d6e5b757ef61f90bb0abbf3ab19f163c13af6f58b3f6267eb7ef07b392e0bf4) written as an upgradeable program with the deployer as upgrade authority |
| s | 1 | surfnet_setAccount | 2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC | the SOL market's five oracle keys replaced by five fork-local keys (32 bytes each, at the oracle list inside the asset map); nothing else in the map changed |
| s | 1 | surfnet_setAccount | EBg8Nu7TMGwyjip4AD4XBkSa9Y6B8WT2aqEsoJtTmkq9 | fork-local oracle key, 1 SOL |
| s | 1 | surfnet_setAccount | CdStuC9ao4DMtAxMs2taGUdM3QJJXfAgZK1c3nXvQfuN | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| s | 1 | surfnet_setAccount | CvWg7MigwVPnzhEUbfh6hKbZ3bmSsNKBUUEUvJipadM2 | fork-local oracle key, 1 SOL |
| s | 1 | surfnet_setAccount | 9nYgcvQdphEyPZVJzJuhWUXUJNJd31cwv1Q2L7GUEehX | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| s | 1 | surfnet_setAccount | BQwZjrmUuT46rXWHLnFDu6A7pXD77nX3SvYU6yWLBDgV | fork-local oracle key, 1 SOL |
| s | 1 | surfnet_setAccount | 7NvTcEuqaVF1MmpX1UrtG1QfVtBh17g7ki7NMQ1ubT2z | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| s | 1 | surfnet_setAccount | 5vZBJfLhhmi7b4zwcvtqD1UWFyMNiwVs6cYvVQk7jwjA | fork-local oracle key, 1 SOL |
| s | 1 | surfnet_setAccount | Hn3gKaYKWucyZi2tUaaoGNZ3UF3W8q4Sn8KtEYcpc9W8 | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| s | 1 | surfnet_setAccount | 6nvBXFtJP4ZbqbVGER9W4EfgCiyLSV8mhQAbSKrTtH48 | fork-local oracle key, 1 SOL |
| s | 1 | surfnet_setAccount | 4FxU2AkXSS98hXsr3rrUXWaPNgKG9wYk2Vr5acJG9eSe | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| s | 1 | surfnet_pauseClock | the fork's clock | slots stop advancing so the copied order book and spline stay as fresh as when they were copied; unix time is moved by surfnet_timeTravel instead |
| s | 3 | surfnet_setAccount | 76hFgLi9Sths6idqnrNy9aYiHXunM2eoWxQxoafrbFsC | a copy of Phoenix's trader-onboarder permission account, for a fork-local key; the user and bump fields changed. It lets this key sign the capabilities instruction that only Phoenix's own onboarder can sign on mainnet |
| s | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 6 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 50 lots, funding +350 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 6 hours |
| a | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 100 lots, funding +700 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |
| a | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | seven complete days before today (day numbers 20788 to 20794) written as earning -1000 quote lots a day, so the rule says "turn off"; the rule itself is not rehearsed, only its effect |
| a | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | the vault's last-switch time (8 bytes at offset 128) set back to 0, so the seven-day wait after a switch is already over; no time is moved |
| a | 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | thirty complete days before today (day numbers 20765 to 20794) written with market funding +1000 quote lots a day and not stale, so the rule says "turn on" (observe flags days it did not see as incomplete, so these are written after it) |
| b | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 100 lots, funding +700 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |
| b | b | surfnet_resetAccount | 13 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| b | b | surfnet_resetAccount | 15 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| c | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 100 lots, funding +700 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |
| c | c | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | seven complete days written as earning -1000 quote lots a day, so the rule says "turn off" |
| c | c | surfnet_resetAccount | 13 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| c | c | surfnet_resetAccount | 15 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| d | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 100 lots, funding +700 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |
| d | d | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | seven complete days written as earning -1000 quote lots a day, so the rule says "turn off" |
| h | 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 100 lots, funding +700 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |
| h | h | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | seven complete days written as earning -1000 quote lots a day, so the rule says "turn off" and a switch gets as far as the route |
