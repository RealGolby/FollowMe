//! One HTTPS client for every platform.
use std::time::Duration;

use serde_json::Value;
use ureq::Agent;
use ureq::http::Response;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};

use crate::error::{AppError, Result};

/// Only a test run may talk to a stand-in without HTTPS.
pub fn agent(stand_in: bool) -> Agent {
    // Windows' own TLS and certificates, so antivirus and company proxies keep working.
    let tls = TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(RootCerts::PlatformVerifier).build();
    let config = Agent::config_builder()
        .tls_config(tls)
        .https_only(!stand_in)
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(30)))
        .build();
    config.into()
}

pub fn read(from: &'static str, result: std::result::Result<Response<ureq::Body>, ureq::Error>) -> Result<(u16, Value)> {
    let mut response = result.map_err(|_| AppError::Offline(from))?;
    let status = response.status().as_u16();
    let body = response.body_mut().read_to_string().map_err(|_| AppError::Offline(from))?;
    Ok((status, serde_json::from_str(&body).unwrap_or_default()))
}
