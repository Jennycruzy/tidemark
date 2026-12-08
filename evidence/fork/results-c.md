# Rehearsal on a fork of mainnet state, scenario c (1 SOL)

Run against a Surfpool fork of Solana mainnet (1 SOL deposit, Phoenix perp premium 1.0005). The program under test is the build of the current main, written to the fork with surfnet_writeProgram at its mainnet address.
The fork reads real mainnet accounts when it first needs them; nothing here reached mainnet. Each transaction below was signed and sent to the fork. Compute units are what the network reported as consumed.
Every state write the script makes by hand is listed under State written by hand, with the reason.

## Step 2: init_config with the proposed mainnet settings, and the lookup table

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| init_config (proposed mainnet settings) | 5Tq4nPURaL3sDdWc... | 7393 | 943 | 0 | success |
| create the lookup table | 46Q1tq6kQ8P9xxJv... | 10649 | 292 | 0 | success |
| extend the lookup table (1 of 2) | nn1nwiUSHVbMP9SW... | 11807 | 932 | 0 | success |
| extend the lookup table (2 of 2) | DBSfGNmCYQd7bhaz... | 7692 | 484 | 0 | success |

## Step 3: Registering the vault authority as a Phoenix trader

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| Phoenix register_trader (real instruction from the API) and set capabilities (signed by the fork-local onboarder) | 2FnkFUxR4RbKnuwr... | 26274 | 623 | 0 | success |

- The registration instructions are Phoenix's own, unchanged, from build-register-ixs; only the onboarder's key and its permission account are swapped for fork-local ones.

## Step 4: open_vault, deposit, hedge

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| create the vault's dollar token account and open_vault (app client, one transaction as the app sends it) | 3bEeT1JFgBmBdCuM... | 48393 | 744 | 0 | success |
| deposit 1 SOL (app client) | GFrr6qfd6eaUEzWH... | 28371 | 911 | 0 | success |
| hedge (app client) | 5FoHEfL5D5aetpDA... | 242417 | 839 | 0 | success |
| observe (keeper) | 3eJvtMh5hu6T3g5G... | 64921 | 406 | 1 | success |

## Step c: Scenario c: switch off, full withdraw, PhUsd redeemed to USDC

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| switch off (live Jupiter route), attempt 1 (28 route accounts) | hrg6siPpC2fjLMg1... | 832445 | 1033 | 2 | success |
| full withdraw, hedge off (paid in Phoenix dollars) | 5Sfd5KNWLJ7V1w9s... | 144608 | 524 | 1 | success |
| redeem Phoenix dollars for USDC through Ember (the app's redeem instructions) | J8J1Wi5yVTVb6VeX... | 32703 | 536 | 0 | success |

- full withdraw, hedge off (paid in Phoenix dollars): vault SOL 0 -> 0 lamports; owner wallet changed by -1493440 lamports including fees
- the vault held 58910032 quote lots; the withdraw paid 58910032 Phoenix dollar base units to the owner; the redemption paid 58910032 USDC base units into the owner's wallet; Phoenix dollars left 0

## State written by hand

| Step | Method | Target | What and why |
| --- | --- | --- | --- |
| 1 | surfnet_resetNetwork | the whole fork | start from a clean copy of current mainnet state, with the fork's clock back in step with mainnet's |
| 1 | surfnet_setAccount | PdamDGDv9ibtsbiGiF1vagQY1jkrkRv722R4jafPLVW | fee payer, 20 SOL |
| 1 | surfnet_setAccount | Hfjx1dcmFmAaE8qL6sCrcEDueX7Xw7EXHUFuveSsLRk9 | owner wallet, 11 SOL |
| 1 | surfnet_setAccount | Aea4XaDV1X84ftJWbtekuEQF9uUCbvqbJb9XuiPzoUnA | program upgrade authority, 20 SOL |
| 1 | surfnet_setAccount | G92EDXXKNS76waMr7UEeC8qyEZVCqBAgqk8perrH49En | pause key, 1 SOL |
| 1 | surfnet_setAccount | 3Jf3wzNh8xEpfmBLxCBg1omwTsDe3YSipW8xH49sf9rN | fork-local key standing in for Phoenix's oracle updater, 1 SOL |
| 1 | surfnet_setAccount | BoyKUkHXJZjaJM4vJZCRd2VjRFh8A2a276Bov2TCKvt3 | fork-local key standing in for Phoenix's trader onboarder, 1 SOL |
| 1 | surfnet_writeProgram | xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57 | the program built from current main (148744 bytes) written as an upgradeable program with the deployer as upgrade authority |
| 1 | surfnet_setAccount | 2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC | the SOL market's five oracle keys replaced by five fork-local keys (32 bytes each, at the oracle list inside the asset map); nothing else in the map changed |
| 1 | surfnet_setAccount | 8XTxnuQXJTvwhqU4vVr3A78zzwkCgMKmwscVz6NYJ37f | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | CiqzsFAHPPLsH2t39x4exXg2nvbURFWo9Wjp9yiYAzf9 | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_setAccount | G2MQZ2pa9wSatLZ6brByY25Y38FUVnj9XSCwZZ6sCZP | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | AivBkTysGAW7C1dK3XVkqD1ncoVdMQi65QEGQ4rvUCVx | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_setAccount | 6KpaxmbuYKxb12hHMCfqLwaw8tdSatgTtPZiJkppf2h1 | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | 53t9yiAdyT3zocprTXvyFatatiWzUizAEhoDY2fT9xcD | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_setAccount | 6PvBxgKUhzrph9aF8JGey2cR4qFjxgZd8RoUt2SjFK3G | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | 6vLPENT9MiqXoESEhNehtYRxYPoC2Vmc4uuuhgv2CMue | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_setAccount | A3ttU62hNq6Pg6HnbKyzudznNxrKbPvMhsGa7qhjasiW | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | FLKF2DnKxv1tR1seiAMgeegpaVSn8VR2AuqwJyFpQzHg | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_pauseClock | the fork's clock | slots stop advancing so the copied order book and spline stay as fresh as when they were copied; unix time is moved by surfnet_timeTravel instead |
| 3 | surfnet_setAccount | 76hFgLi9Sths6idqnrNy9aYiHXunM2eoWxQxoafrbFsC | a copy of Phoenix's trader-onboarder permission account, for a fork-local key; the user and bump fields changed. It lets this key sign the capabilities instruction that only Phoenix's own onboarder can sign on mainnet |
| 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 100 lots, funding +700 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |
| c | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | seven complete days written as earning -1000 quote lots a day, so the rule says "turn off" |

Oracle price pushes by the five fork-local oracle keys (standing in for Phoenix's own keeper): 8 pairs of transactions, not tabulated.
