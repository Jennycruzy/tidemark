# Rehearsal on a fork of mainnet state, scenario b (1 SOL)

Run against a Surfpool fork of Solana mainnet (1 SOL deposit, Phoenix perp premium 1.0005). The program under test is the build of the current main, written to the fork with surfnet_writeProgram at its mainnet address.
The fork reads real mainnet accounts when it first needs them; nothing here reached mainnet. Each transaction below was signed and sent to the fork. Compute units are what the network reported as consumed.
Every state write the script makes by hand is listed under State written by hand, with the reason.

## Step 2: init_config with the proposed mainnet settings, and the lookup table

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| init_config (proposed mainnet settings) | 9rYNDRCLM9nLsq7N... | 7393 | 943 | 0 | success |
| create the lookup table | 3Fa9HcSMiWwE5Rbk... | 10631 | 292 | 0 | success |
| extend the lookup table (1 of 2) | 4io1RisCrk6w7tte... | 11807 | 932 | 0 | success |
| extend the lookup table (2 of 2) | 4ZuS2VyintuvRiTb... | 7692 | 484 | 0 | success |

## Step 3: Registering the vault authority as a Phoenix trader

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| Phoenix register_trader (real instruction from the API) and set capabilities (signed by the fork-local onboarder) | 5mNogXzy2q7uEczm... | 26274 | 623 | 0 | success |

- The registration instructions are Phoenix's own, unchanged, from build-register-ixs; only the onboarder's key and its permission account are swapped for fork-local ones.

## Step 4: open_vault, deposit, hedge

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| create the vault's dollar token account and open_vault (app client, one transaction as the app sends it) | 4cWrM93dYirJDQYT... | 48393 | 744 | 0 | success |
| deposit 1 SOL (app client) | 2DUiuwQdufZbJFMh... | 28372 | 911 | 0 | success |
| hedge (app client) | 3oNsySnnJbMwUN1C... | 244259 | 839 | 0 | success |
| observe (keeper) | 5hHZDSG1LMb3wqX1... | 64924 | 406 | 1 | success |

## Step b: Scenario b: partial and full withdraw with the hedge on

| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| partial withdraw of 0.3 SOL, hedge on (with a debt route), attempt 1 (28 route accounts) | 5QpxbqpvaoV96SQ1... | 937668 | 1047 | 2 | success |
| full withdraw, hedge on (with a debt route), attempt 1 (26 route accounts) | 49ziTnuBYiHt7sam... | 935567 | 984 | 2 | success |

- partial withdraw of 0.3 SOL, hedge on: vault SOL 1000000000 -> 699478063 lamports; owner wallet changed by 295529680 lamports including fees
- partial withdraw: vault SOL 1000000000 -> 699478063 lamports; short -100 -> -68 lots (SOL is 69 lots)
- full withdraw, hedge on: vault SOL 699478063 -> 0 lamports; owner wallet changed by 697632663 lamports including fees
- full withdraw: vault SOL 0, short 0 lots, dollars left in Phoenix 0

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
| 1 | surfnet_setAccount | 7C4byLrXYBeScX4dXBGgwE4NWenaW4UaBJqnZ4DXRqGj | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | CWEP9kuX7WRkSqAm4NRV1DkmF7gaCWHc6D8ykAqqgcZH | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_setAccount | GA3vgJbvbFnTV3mkSxjtZ4S62ktxGvfoPrtPW9crznGR | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | 8HqgJ2N1AeNuHN6uNcvs3b1YsDoHwVUipAj7s8nhNRKc | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_setAccount | AFLgVacVMnmko3m2SFGkrA6MtubZc5xzSmYCo6MMV78X | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | AdebSz4nHjnEEmAtkotA3zQG5jZwmqnXppDB7a8deDmR | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_setAccount | 2xRYdzVUgXSbaxNStNT3p8cdPHjE8SUwECQRpwvMYzH7 | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | 7RRkbwK5LZmHvZFiXB3ujMDpvy2YNV9pguNXXuUYxkEA | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_setAccount | CWhSUrgKh6jkKfH5ZMUvSKNosFBXMh2fmT9PEFaKH9d4 | fork-local oracle key, 1 SOL |
| 1 | surfnet_setAccount | 29yvSmSa6acEV5nXaFyJxAUG87tP3AGctjtXJRBPsFcQ | copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed |
| 1 | surfnet_pauseClock | the fork's clock | slots stop advancing so the copied order book and spline stay as fresh as when they were copied; unix time is moved by surfnet_timeTravel instead |
| 3 | surfnet_setAccount | 76hFgLi9Sths6idqnrNy9aYiHXunM2eoWxQxoafrbFsC | a copy of Phoenix's trader-onboarder permission account, for a fork-local key; the user and bump fields changed. It lets this key sign the capabilities instruction that only Phoenix's own onboarder can sign on mainnet |
| 5 | surfnet_setAccount | 63AZnKxsqBzectyY67LFFzddAmdXaFKKpb3N9qtt9ts8 | 24 hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short 100 lots, funding +700 quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait 24 hours |

Oracle price pushes by the five fork-local oracle keys (standing in for Phoenix's own keeper): 8 pairs of transactions, not tabulated.
