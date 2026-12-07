Account snapshots read from Solana mainnet with `getAccountInfo` (base64). Each file records the
slot it was read at. They are used as static inputs in local tests.

- `market.json`: an open World market (320 bytes, owned by the World program).
- `yes_mint.json`: that market's YES outcome mint (Token-2022).
- `cash_mint.json`: the CASH settlement mint (Token-2022).
