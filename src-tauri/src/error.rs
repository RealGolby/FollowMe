use serde::{Serialize, Serializer};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("{0}")]
    Invalid(String),
    #[error("The database failed an integrity check: {0}")]
    Integrity(String),
    #[error("The database is unavailable. Restart FollowMe.")]
    LockPoisoned,
    #[error("{0} ended this sign-in. Sign in again.")]
    SignedOut(&'static str),
    /// The sign-in works, but isn't allowed to read this.
    #[error("{0}")]
    Refused(String),
    #[error("{0} wants fewer requests for now. Syncing works again within a few hours.")]
    Busy(&'static str),
    #[error("Couldn't reach {0}. Check your internet connection.")]
    Offline(&'static str),
    #[error("YouTube couldn't find that.")]
    NotFound,
    #[error("Database error: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("Could not access the file: {0}")]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, AppError>;

pub fn invalid<T>(message: impl Into<String>) -> Result<T> {
    Err(AppError::Invalid(message.into()))
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}
