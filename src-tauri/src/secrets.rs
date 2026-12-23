//! Sign-ins are kept by the Windows Credential Manager, encrypted for this Windows user.
use keyring::{Entry, Error};

use crate::error::{AppError, Result};

pub struct Secrets {
    service: &'static str,
}

impl Secrets {
    /// A test run has its own entries, so it can never touch the real sign-ins.
    pub fn new(test: bool) -> Self {
        Self { service: if test { "FollowMe test" } else { "FollowMe" } }
    }

    fn entry(&self, key: &str) -> Result<Entry> {
        Entry::new(self.service, key).map_err(unavailable)
    }

    pub fn get(&self, key: &str) -> Result<Option<String>> {
        match self.entry(key)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(Error::NoEntry) => Ok(None),
            Err(error) => Err(unavailable(error)),
        }
    }

    pub fn set(&self, key: &str, value: &str) -> Result<()> {
        self.entry(key)?.set_password(value).map_err(unavailable)
    }

    pub fn delete(&self, key: &str) -> Result<()> {
        match self.entry(key)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(error) => Err(unavailable(error)),
        }
    }
}

fn unavailable(error: Error) -> AppError {
    AppError::Invalid(format!("Windows couldn't reach the saved sign-ins: {error}"))
}
