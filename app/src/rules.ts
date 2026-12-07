/**
 * The switch rule's numbers in one place, so a change in the program is a one-line change here.
 * The program judges the vault's funding over this many days before it turns the hedge off or on.
 */
export const SWITCH_LOOKBACK_DAYS = 30
/** Days the vault must wait after a switch before it may switch again. */
export const SWITCH_DWELL_DAYS = 7
