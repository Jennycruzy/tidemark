// Program error codes (programs/tidemark/src/error.rs) the keeper reacts to.
export const ERR = {
  ObserveTooSoon: 6010,
  VenueDataInvalid: 6014,
  TooFewReadings: 6021,
  SwitchNotNeeded: 6027,
  StakeNotLinked: 6034,
  MarketNotDetermined: 6036,
  NotRedeemed: 6037,
  NothingToCredit: 6038,
  AlreadyCredited: 6039,
  StaleFunding: 6040,
  RebalanceNotNeeded: 6042,
  SwitchTooSoon: 6043,
  SwapIncomplete: 6044,
  VenueStepNotAllowed: 6047,
  AuthorityChanged: 6048,
} as const;

/** Errors that mean the work is already done or not due: success, not failure. */
export const BENIGN = new Set<number>([ERR.ObserveTooSoon, ERR.AlreadyCredited, ERR.SwitchNotNeeded, ERR.SwitchTooSoon, ERR.RebalanceNotNeeded]);
/** Errors that mean "not yet": try again later, no alarm. */
export const NOT_YET = new Set<number>([ERR.TooFewReadings, ERR.StaleFunding, ERR.MarketNotDetermined, ERR.NotRedeemed, ERR.NothingToCredit]);

/** The program's custom error code in a simulation or send error, if any. */
export function customCode(err: unknown): number | undefined {
  const text = typeof err === "string" ? err : JSON.stringify(err, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  const m = /"Custom":\s*(\d+)/.exec(text) ?? /custom program error: 0x([0-9a-f]+)/i.exec(text);
  if (!m) return undefined;
  return m[0].includes("0x") ? parseInt(m[1], 16) : Number(m[1]);
}
