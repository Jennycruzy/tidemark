/** Short plain sentences for failures. The technical text stays behind a "details" disclosure. */
export interface ErrorInfo {
  message: string
  details: string
}

export const PROGRAM_ERRORS: Record<number, string> = {
  6003: 'Only the vault’s owner can do that.',
  6004: 'That vault belongs to another wallet.',
  6006: 'This wallet already has a vault.',
  6007: 'Your Phoenix account is not set up yet.',
  6008: 'The deposit is below the minimum.',
  6009: 'The short would be larger than your SOL.',
  6010: 'A reading was already recorded in the last hour.',
  6011: 'That is more than your deposit holds.',
  6012: 'The collateral is too low to clear a loss from the hedge. Try a smaller amount.',
  6013: 'The swap route is not allowed.',
  6014: 'This needs a swap through a pinned exchange route, which this version of the app cannot build yet. Nothing was changed.',
  6018: 'Phoenix has no price available right now. Try again shortly.',
  6019: 'The amount cannot be zero.',
  6021: 'There are not enough readings yet. Readings are recorded once an hour.',
  6022: 'That stake is more than the share of your deposit that may be advanced.',
  6023: 'Earnings are not positive right now, so a stake cannot be priced.',
  6024: 'That number of days is outside the allowed range.',
  6025: 'New stakes are paused.',
  6027: 'The hedge does not need switching right now.',
  6028: 'The deposit is held in dollars on Phoenix while the hedge is off, so this cannot be done now.',
  6029: 'That is not a World market.',
  6030: 'That position does not belong to this market.',
  6031: 'That market has already been decided.',
  6032: 'That market does not pay out in CASH.',
  6033: 'That stake already has a position attached.',
  6034: 'That stake has no position attached yet.',
  6035: 'A token account is missing or wrong.',
  6036: 'The market has not been decided yet.',
  6037: 'World has not paid this position out yet.',
  6038: 'Nothing has arrived to count yet.',
  6039: 'Those winnings were already counted.',
  6040: 'The latest market reading is too old. Record a new reading and try again.',
  6041: 'That position is already linked to a stake.',
  6042: 'The vault is healthy, so there is nothing to repair.',
  6043: 'The hedge was switched less than seven days ago.',
  6044: 'The switch could not finish, so nothing was changed. Try again in a moment.',
  6045: 'The deposit is held in dollars on Phoenix while the hedge is off. You can deposit again once it is back on.',
  6046: 'Your first earnings are still filling the safety reserve. Staking opens when it is full.',
  6047: 'The swap route included a step the vault does not allow, so nothing was changed. Try again.',
  6048: 'The swap would have changed the vault itself, so it was refused. Nothing was changed.',
}

const text = (e: unknown): string => {
  if (typeof e === 'string') return e
  const m = (e as { message?: unknown })?.message
  const logs = (e as { logs?: unknown })?.logs
  return [typeof m === 'string' ? m : '', Array.isArray(logs) ? logs.join('\n') : ''].filter(Boolean).join('\n') || String(e)
}

export function programErrorCode(raw: string): number | null {
  const hex = /custom program error: 0x([0-9a-f]+)/i.exec(raw)
  if (hex) return parseInt(hex[1], 16)
  const dec = /"Custom"\s*:\s*(\d+)/.exec(raw)
  return dec ? Number(dec[1]) : null
}

/** An error whose message is already plain words for the person using the app. */
export class PlainError extends Error {}

export function explain(e: unknown): ErrorInfo {
  if (e instanceof PlainError) return { message: e.message, details: e.message }
  const raw = text(e)
  const code = programErrorCode(raw)
  if (code !== null && PROGRAM_ERRORS[code]) return { message: PROGRAM_ERRORS[code], details: raw }
  if (/user rejected|rejected the request|declined|cancel/i.test(raw)) return { message: 'You closed the wallet request, so nothing was sent.', details: raw }
  if (/insufficient (lamports|funds)|0x1\b|attempt to debit an account but found no record|insufficient funds for fee|not enough sol/i.test(raw))
    return { message: 'There is not enough SOL in your wallet for this and the network fees.', details: raw }
  if (/blockhash not found|block height exceeded|expired/i.test(raw)) return { message: 'The transaction took too long and expired. Nothing was changed; try again.', details: raw }
  if (/403|401|429|forbidden|unauthorized|too many requests|failed to fetch|networkerror|network request failed|fetch failed|timed out|timeout|ECONN|ENOTFOUND|load failed|rate limit/i.test(raw))
    return { message: 'Cannot reach Solana right now. Please try again in a moment.', details: raw }
  if (/not available in your country/i.test(raw)) return { message: 'World is not available in your country.', details: raw }
  if (/wallet not connected|connect a wallet/i.test(raw)) return { message: 'Connect a wallet first.', details: raw }
  return { message: 'Something went wrong, and nothing was changed on your deposit.', details: raw }
}
