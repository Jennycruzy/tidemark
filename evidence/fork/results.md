# Rehearsal on a fork of mainnet state

Run against a Surfpool fork of Solana mainnet (1 SOL deposit, Phoenix perp premium 1.0005). The program under test is the build of the current main, written to the fork with surfnet_writeProgram at its mainnet address.
The fork reads real mainnet accounts when it first needs them; nothing here reached mainnet. Each transaction below was signed and sent to the fork. Compute units are what the network reported as consumed.
Every state write the script makes by hand is listed under State written by hand, with the reason.

## Step 2: init_config with the proposed mainnet settings, and the lookup table

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| init_config (proposed mainnet settings) | 3VpLLXBmT1LGKniX... | 7393 | 943 | 0 | success |
| create the lookup table | 2T5zw1QuwHBxCg1H... | 10652 | 292 | 0 | success |
| extend the lookup table (1 of 2) | SCQvXovaAioGReGd... | 11807 | 932 | 0 | success |
| extend the lookup table (2 of 2) | 5tD1JzpBMvgnoA4p... | 7692 | 484 | 0 | success |

## Step 3: Registering the vault authority as a Phoenix trader

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| Phoenix register_trader (real instruction from the API) and set capabilities (signed by the fork-local onboarder) | 4npWitFUbPn5AiqC... | 26274 | 623 | 0 | success |

- The registration instructions are Phoenix's own, unchanged, from build-register-ixs; only the onboarder's key and its permission account are swapped for fork-local ones.

## Step 4: open_vault, deposit, hedge

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| create the vault's dollar token account and open_vault (app client, one transaction as the app sends it) | 34xsnAq4C3wNyJXC... | 48393 | 744 | 0 | success |
| deposit 1 SOL (app client) | 5KFZpJsdRSLX6NSF... | 28375 | 911 | 0 | success |
| hedge (app client) | 362bBR3n3U4ZFfHj... | 241136 | 839 | 0 | success |
| observe (keeper) | 54SCg13uCroHBtrG... | 491968 | 406 | 1 | success |

- the app's decodeConfig refuses the 932-byte config (Error: Not a Tidemark settings account): its layout still has 4 route programs where the program has 8. The script builds the app's Config object from the program's layout instead.

## Step 5: Hourly observations, then stake 7 days

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| observe, hour 1 (keeper) | 3rEKokWD8HyxEtqM... | 499070 | 406 | 1 | success |
| observe, hour 2 (keeper) | 5K5Q14KrWUfEkviN... | 499067 | 406 | 1 | success |
| observe, hour 3 (keeper) | 3MX4cpHbQF7ETaTY... | 709720 | 406 | 1 | success |
| observe, hour 4 (keeper) | 2wrQCYUkGSUNFQRJ... | 709720 | 406 | 1 | success |
| observe, hour 5 (keeper) | jTKi9KtGPGCoNajJ... | 759028 | 406 | 1 | success |
| observe, hour 6 (keeper) | 3X7gFoCaMp5hsC6d... | 759028 | 406 | 1 | success |
| observe, hour 7 (keeper) | 29RkhtAHz932asq5... | 542790 | 406 | 1 | success |
| observe, hour 8 (keeper) | Gf1q2Ke4EWmeWXQj... | 542790 | 406 | 1 | success |
| observe, hour 9 (keeper) | Agov1qUospz5pcEV... | 542790 | 406 | 1 | success |
| observe, hour 10 (keeper) | 5swGBkmQSnFCTnkZ... | 542790 | 406 | 1 | success |
| observe, hour 11 (keeper) | 3efU4ZGNR1Taz6Q1... | 542790 | 406 | 1 | success |
| observe, hour 12 (keeper) | 4PdtxnbDsCEUZp4i... | 542790 | 406 | 1 | success |
| observe, hour 13 (keeper) | 3rUHwL2ed2EFiomd... | 542790 | 406 | 1 | success |
| observe, hour 14 (keeper) | 4d4UzB8fjPsBmq7Q... | 542790 | 406 | 1 | success |
| observe, hour 15 (keeper) | jTt43bV1s4t8s1N7... | 542790 | 406 | 1 | success |
| observe, hour 16 (keeper) | 4x4x86X7UhBs2veJ... | 542790 | 406 | 1 | success |
| observe, hour 17 (keeper) | 2aEj8PsxNnVdwwVK... | 542798 | 406 | 1 | success |
| observe, hour 18 (keeper) | 3CsvEBpvaxRMKTgf... | 542798 | 406 | 1 | success |
| observe, hour 19 (keeper) | 2S371Zr7bCjmyJC7... | 543762 | 406 | 1 | success |
| observe, hour 20 (keeper) | 3h4Zxj48EQZVBoHr... | 543762 | 406 | 1 | success |
| observe, hour 21 (keeper) | 36UWEJ2nF4A5aw2n... | 543762 | 406 | 1 | success |
| observe, hour 22 (keeper) | LczQGo5pwHLM5wXz... | 543762 | 406 | 1 | success |
| observe, hour 23 (keeper) | 4cKzQhawmTrnjvgu... | 543762 | 406 | 1 | success |
| stake 7 days (with a debt route), attempt 1 (28 route accounts) | 5GTbsQRDQVwwVAud... | 1169702 | 1010 | 2 | success |

- the stake needed a debt route: the hedge had lost 20699 quote lots; sold 353757 lamports; 1 attempt(s)
- the stake paid 1050524 lamports from the vault to the owner; the app's quote before sending was 1050524 (equal)

## Step 6: Switch off and on with live Jupiter routes

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| switch off (sell all SOL through a live Jupiter route), attempt 1 (28 route accounts) | KhbpukxVERUKk1Me... | 645202 | 1033 | 2 | success |
| observe after seven days (keeper) | 3GeEEz5Af2HcDfoH... | 177904 | 406 | 1 | success |
| switch on (buy SOL through a live Jupiter route, open the equal short), attempt 1 (24 route accounts) | 5bRHUTtGvgdpXJSj... | 81250 | 977 | 2 | error 12289 in instruction 3, failed: custom program error: 0x3001 |
| switch on (buy SOL through a live Jupiter route, open the equal short), attempt 2 (26 route accounts) | ve6aAsaLSaxS6T9N... | 80805 | 948 | 2 | error 12289 in instruction 3, failed: custom program error: 0x3001 |
| switch on (buy SOL through a live Jupiter route, open the equal short), attempt 3 (24 route accounts) | jTtRpmhSut8TAKB6... | 171372 | 977 | 2 | error 6001 (ConfigInvalid) in instruction 3, failed: custom program error: 0x1771 |
| switch on (buy SOL through a live Jupiter route, open the equal short), attempt 4 (24 route accounts) | 3xVyv2XfEhh8CqsB... | 81632 | 977 | 2 | error 12289 in instruction 3, failed: custom program error: 0x3001 |
| switch on (buy SOL through a live Jupiter route, open the equal short), attempt 5 (24 route accounts) | pDjGogPEBHiWVLqf... | 81632 | 977 | 2 | error 12289 in instruction 3, failed: custom program error: 0x3001 |
| switch on (buy SOL through a live Jupiter route, open the equal short), attempt 6 (24 route accounts) | 3KMNKrEca592RiPV... | 81005 | 977 | 2 | error 12289 in instruction 3, failed: custom program error: 0x3001 |
| switch on (buy SOL through a live Jupiter route, open the equal short), attempt 7 (24 route accounts) | 5pys9xkZZASpFJnS... | 80764 | 977 | 2 | error 12289 in instruction 3, failed: custom program error: 0x3001 |
| switch on (buy SOL through a live Jupiter route, open the equal short), attempt 8 (24 route accounts) | 4ksKhTw63o7DZDAv... | 81631 | 977 | 2 | error 12289 in instruction 3, failed: custom program error: 0x3001 |
| switch on (buy SOL through a live Jupiter route, open the equal short), attempt 9 (26 route accounts) | 5h5jRL9tUE3wDMAA... | 81806 | 948 | 2 | error 12289 in instruction 3, failed: custom program error: 0x3001 |
| switch on (buy SOL through a live Jupiter route, open the equal short), attempt 10 (26 route accounts) | 4vme9p9kMd3rhkMF... | 81806 | 948 | 2 | error 12289 in instruction 3, failed: custom program error: 0x3001 |
| switch on (buy SOL through a live Jupiter route, open the equal short), attempt 11 (24 route accounts) | 5T96u35QdWcFsq2n... | 81007 | 977 | 2 | error 12289 in instruction 3, failed: custom program error: 0x3001 |
| switch on (buy SOL through a live Jupiter route, open the equal short), attempt 12 (26 route accounts) | 52BkgBhRtE32Sr9X... | 81806 | 948 | 2 | error 12289 in instruction 3, failed: custom program error: 0x3001 |

- switch off: sold 998716611 lamports; the vault now holds $58.811218 in Phoenix dollars; no SOL, no short (1 route attempt(s))
- STOPPED, not rehearsed past this point: Error: step failed after 12 routes: error 12289 in instruction 3, failed: custom program error: 0x3001

## Step 7: Withdraw paths

- STOPPED, not rehearsed past this point: Error: cannot size the debt sale

## Step 9: A real World market: attach, credit, withdraw_winnings

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| create the vault's Token-2022 account for the outcome mint (app client) | 64bYkGGtfQdJR1K2... | 19379 | 378 | 0 | success |
| attach (app client) | 4Q5VoVMB9DBwqVaj... | 40276 | 609 | 0 | success |
| credit (keeper's instruction builder) | 2Q425JHnFbNkibyU... | 11810 | 410 | 0 | success |
| create the owner's CASH account | 41B88Cj5bnBbyC4f... | 20341 | 346 | 0 | success |
| withdraw_winnings (app client) | 4kqfKrDdvLvXnES8... | 13176 | 419 | 0 | success |

- real World market 11Q3UHh24x8TSg7HcdCJca4dyVMyZwyiyN9hXjUWouh (not decided: determined-at slot 0), yes mint B6XZhPYPvw3BS15UiuzNKvk6r26m6bqLjSDsXDA9kpSi
- attach linked the stake, credit counted 5000000 CASH base units, withdraw_winnings paid 5000000 to the owner

## Keeper service output

Dry-run cycle:
```
2026-12-08T00:28:31.863Z keeper for PdamDGDv9ibtsbiGiF1vagQY1jkrkRv722R4jafPLVW (dry run: nothing is sent)
2026-12-08T00:28:36.974Z WARN 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 switch on: simulation failed (12289)
2026-12-08T00:28:38.009Z WARN 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8: 30s before the next try
```
Live cycle:
```
2026-12-08T00:28:41.059Z keeper for PdamDGDv9ibtsbiGiF1vagQY1jkrkRv722R4jafPLVW
2026-12-08T00:28:43.731Z WARN 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 switch on: simulation failed (12289)
2026-12-08T00:28:44.158Z WARN 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8: 30s before the next try
```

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
| 1 | surfnet_writeProgram | xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57 | the program built from current main (142064 bytes) written as an upgradeable program with the deployer as upgrade authority |
| 1 | surfnet_setAccount | 2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC | the SOL market's five oracle keys replaced by five fork-local keys (32 bytes each, at the oracle list inside the asset map); nothing else in the map changed |
| 1 | surfnet_setAccount | CSJV3o6vkEQ1oD1Ygg1a7zmjv6wi6L6jmqBNeWDF5Zkf | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | CwUUAH4bqzAzsYLK2Xti3JrMLCRmbSwiw36EcUA7mgXp | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_setAccount | CQDoi44b5BDpkYYuTLC3dx2zczirGU81WvoMRVFtzfHj | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | JE3LZz2UFEuTdapzTWM8xZYXnZGg8TvcFwFrtuVYYsPZ | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_setAccount | VoHcjiMWPDkrF6LAShZkxQtR4BqSyaqPsaTFrRoL6a4 | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | 7uCou9YzBbiD3Y8TyiGH74ssyBC94NGiMMqddZRMMkHt | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_setAccount | 9g9A7erk2atja1fPjD8YmxseNbbG6o2zXztor1e6R8nq | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | HpCk8ozuHmP31Nh4dpHKsAeMUuFAkSPUDf5ThFGjfH82 | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_setAccount | 7qZnZC9otfAVzYWFUWbXKHX1nfHvzXN2TnKeWuLH3uFC | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | 8xgdfy5QmuTiGZZd2TK7ECt2RFtJ3WQDTKLK86XHNdu9 | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_pauseClock | the fork's clock | slots stop advancing so the copied order book and spline stay as fresh as when they were copied; unix time is moved by surfnet_timeTravel instead |
| 3 | surfnet_setAccount | 76hFgLi9Sths6idqnrNy9aYiHXunM2eoWxQxoafrbFsC | a copy of Phoenix's trader-onboarder permission account, for a fork-local key; the user and bump fields changed. It lets this key sign the capabilities instruction that only Phoenix's own onboarder can sign on mainnet |
| 5 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 5 | surfnet_timeTravel | the fork's slot | slot moved from 478788724 to 478789077 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 5 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789077, the fork's new slot; no price or order in it changed |
| 5 | surfnet_resetAccount | 15 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | seven complete days before today (day numbers 20788 to 20794) written as earning -1000 quote lots a day, so the rule says "turn off"; the rule itself is not rehearsed, only its effect |
| 6 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 6 | surfnet_timeTravel | the fork's slot | slot moved from 478789077 to 478789115 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 6 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789115, the fork's new slot; no price or order in it changed |
| 6 | surfnet_resetAccount | 15 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 6 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | thirty complete days before today (day numbers 20773 to 20802) written with market funding +1000 quote lots a day and not stale, so the rule says "turn on" (observe flags days it did not see as incomplete, so these are written after it) |
| 6 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 6 | surfnet_timeTravel | the fork's slot | slot moved from 478789116 to 478789165 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 6 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789165, the fork's new slot; no price or order in it changed |
| 6 | surfnet_resetAccount | 13 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 6 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 6 | surfnet_timeTravel | the fork's slot | slot moved from 478789165 to 478789191 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 6 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789191, the fork's new slot; no price or order in it changed |
| 6 | surfnet_resetAccount | 15 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 6 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 6 | surfnet_timeTravel | the fork's slot | slot moved from 478789191 to 478789217 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 6 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789217, the fork's new slot; no price or order in it changed |
| 6 | surfnet_resetAccount | 13 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 6 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 6 | surfnet_timeTravel | the fork's slot | slot moved from 478789217 to 478789243 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 6 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789243, the fork's new slot; no price or order in it changed |
| 6 | surfnet_resetAccount | 13 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 6 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 6 | surfnet_timeTravel | the fork's slot | slot moved from 478789243 to 478789267 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 6 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789267, the fork's new slot; no price or order in it changed |
| 6 | surfnet_resetAccount | 13 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 6 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 6 | surfnet_timeTravel | the fork's slot | slot moved from 478789267 to 478789292 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 6 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789292, the fork's new slot; no price or order in it changed |
| 6 | surfnet_resetAccount | 13 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 6 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 6 | surfnet_timeTravel | the fork's slot | slot moved from 478789292 to 478789316 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 6 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789316, the fork's new slot; no price or order in it changed |
| 6 | surfnet_resetAccount | 13 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 6 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 6 | surfnet_timeTravel | the fork's slot | slot moved from 478789316 to 478789344 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 6 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789344, the fork's new slot; no price or order in it changed |
| 6 | surfnet_resetAccount | 13 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 6 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 6 | surfnet_timeTravel | the fork's slot | slot moved from 478789344 to 478789370 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 6 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789370, the fork's new slot; no price or order in it changed |
| 6 | surfnet_resetAccount | 15 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 6 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 6 | surfnet_timeTravel | the fork's slot | slot moved from 478789370 to 478789397 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 6 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789397, the fork's new slot; no price or order in it changed |
| 6 | surfnet_resetAccount | 15 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 6 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 6 | surfnet_timeTravel | the fork's slot | slot moved from 478789397 to 478789424 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 6 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789424, the fork's new slot; no price or order in it changed |
| 6 | surfnet_resetAccount | 13 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 6 | surfnet_resetAccount | Phoenix order book and spline | re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration |
| 6 | surfnet_timeTravel | the fork's slot | slot moved from 478789424 to 478789449 (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future |
| 6 | surfnet_setAccount | EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM | the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to 478789449, the fork's new slot; no price or order in it changed |
| 6 | surfnet_resetAccount | 15 route accounts | pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written) |
| 9 | surfnet_setTokenAccount | 4wBD2NnzBL426cAtBsrQsAgY9VAufTL4Ah3zNNd2KZkF... | the vault's outcome token account for the market's yes mint set to 5000000 tokens: the app buys them straight into this account through World's order flow, which a fork cannot run |
| 9 | surfnet_setAccount | 11Q3UHh24x8TSg7HcdCJca4dyVMyZwyiyN9hXjUWouh | the market's determined-at slot (8 bytes at offset 176) set to 478789440 and its yes redemption (2 bytes at offset 184) set to 10000 basis points: the market is decided, yes wins |
| 9 | surfnet_setTokenAccount | 4wBD2NnzBL426cAtBsrQsAgY9VAufTL4Ah3zNNd2KZkF... | the vault's outcome tokens set to 0: World burns them when it redeems a decided market |
| 9 | surfnet_setTokenAccount | 4wBD2NnzBL426cAtBsrQsAgY9VAufTL4Ah3zNNd2KZkF... | the vault's CASH balance set to 5000000: what World pays for 5000000 winning tokens at 10000 basis points (one CASH base unit per token) |

Oracle price pushes by the five fork-local oracle keys (standing in for Phoenix's own keeper): 92 pairs of transactions, not tabulated.
