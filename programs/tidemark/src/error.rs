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
}

impl From<TidemarkError> for ProgramError {
    fn from(error: TidemarkError) -> Self {
        ProgramError::Custom(error as u32)
    }
}
