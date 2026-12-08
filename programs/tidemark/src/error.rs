//! Errors the program returns. Each is a custom program error whose code is
//! stable, so clients and tests can match on it.

use pinocchio::program_error::ProgramError;

#[repr(u32)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TidemarkError {
    /// `init_config` ran a second time.
    ConfigAlreadyInitialized = 6000,
    /// A setting passed to `init_config` is outside its allowed range.
    ConfigInvalid = 6001,
    /// An account passed in does not match the one the config pins.
    ConfigMismatch = 6002,
    /// The owner did not sign.
    NotOwnerSigner = 6003,
    /// The vault belongs to a different owner than the signer.
    VaultOwnerMismatch = 6004,
    /// The vault address is not the PDA of `["vault", owner]`.
    VaultSeedMismatch = 6005,
    /// The vault already exists.
    VaultAlreadyOpen = 6006,
    /// The Phoenix trader account is not the vault's trader.
    TraderAccountInvalid = 6007,
    /// The deposit is smaller than the minimum.
    DepositBelowMinimum = 6008,
    /// A short larger than the SOL collateral was found after an order.
    ShortExceedsCollateral = 6009,
    /// `observe` ran again within the hour.
    ObserveTooSoon = 6010,
    /// The withdrawal is larger than the SOL deposited.
    WithdrawTooLarge = 6011,
    /// Not enough SOL is left after the withdrawal to clear the debt.
    CollateralTooLowForDebt = 6012,
    /// A swap route uses a program the config does not allow.
    VenueNotAllowed = 6013,
    /// The swap route bytes are malformed.
    VenueDataInvalid = 6014,
    /// Hawkeye returned data the program cannot read.
    HawkeyeDataInvalid = 6015,
    /// An amount overflowed.
    MathOverflow = 6016,
    /// The instruction data is not what the instruction takes.
    InvalidInstruction = 6017,
    /// Phoenix reports no usable oracle price.
    PriceUnavailable = 6018,
    /// An amount was zero where it must not be.
    ZeroAmount = 6019,
    /// `init_config` was not signed by the program's upgrade authority.
    NotUpgradeAuthority = 6020,
    /// The vault has fewer readings than a stake needs.
    TooFewReadings = 6021,
    /// The advance would take outstanding advances past the limit.
    StakeOverLimit = 6022,
    /// Recent funding is not positive, so there is nothing to advance against.
    NoFundingToStake = 6023,
    /// The number of days is outside the configured bounds.
    DaysOutOfRange = 6024,
    /// New stakes are paused.
    StakesPaused = 6025,
    /// The signer is not the pause key.
    NotPauseKey = 6026,
    /// The switch rule asks for no change.
    SwitchNotNeeded = 6027,
    /// The hedge was switched off and has not been switched back on.
    HedgeSwitchedOff = 6028,
    /// The market account is not a World market account.
    MarketNotWorld = 6029,
    /// The mint is neither of the market's outcome mints.
    MintNotInMarket = 6030,
    /// The market is already determined, so a position in it can no longer be linked.
    MarketAlreadyDetermined = 6031,
    /// The market does not settle in CASH.
    WrongSettlementMint = 6032,
    /// The stake already has a position linked to it.
    StakeAlreadyLinked = 6033,
    /// The stake has no position linked to it, or is not the vault's.
    StakeNotLinked = 6034,
    /// The token account is not the vault's account for that mint, or holds nothing.
    TokenAccountInvalid = 6035,
    /// The market has not been determined yet.
    MarketNotDetermined = 6036,
    /// The outcome tokens have not been redeemed yet.
    NotRedeemed = 6037,
    /// Redemption has not paid anything this stake can be credited with.
    NothingToCredit = 6038,
    /// This stake's winnings were already credited.
    AlreadyCredited = 6039,
    /// The market's funding index has not been updated recently enough to trust.
    StaleFunding = 6040,
    /// That mint is already linked to another open stake of this vault.
    MintAlreadyLinked = 6041,
    /// The vault is healthy and holds no quote debt, so there is nothing to rebalance.
    RebalanceNotNeeded = 6042,
    /// The vault switched its hedge less than seven days ago.
    SwitchTooSoon = 6043,
    /// A switch could not finish: the short was not closed, or not all the collateral was converted.
    SwapIncomplete = 6044,
    /// The hedge is off, so the deposit is held in dollars and takes no more SOL.
    DepositWhileHedgeOff = 6045,
    /// The vault has not yet earned the funding that fills its cost reserve.
    ReserveNotFull = 6046,
    /// A swap route asked the System or Token program for a step a swap does not need.
    VenueStepNotAllowed = 6047,
    /// After a swap the vault authority was no longer a plain system account.
    AuthorityChanged = 6048,
}

impl From<TidemarkError> for ProgramError {
    fn from(error: TidemarkError) -> Self {
        ProgramError::Custom(error as u32)
    }
}
