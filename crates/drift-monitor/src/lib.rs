use schema_core::NormalizedUrl;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DriftSeverity {
    Ok,
    Warning,
    Critical,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DriftCheckResult {
    pub url: NormalizedUrl,
    pub http_status: u16,
    pub expected_sha256: String,
    pub observed_sha256: Option<String>,
    pub conflicting_ld_json_count: usize,
    pub severity: DriftSeverity,
}

impl DriftCheckResult {
    pub fn evaluate(
        url: NormalizedUrl,
        http_status: u16,
        expected_sha256: String,
        observed_sha256: Option<String>,
        conflicting_ld_json_count: usize,
    ) -> Self {
        let severity =
            if http_status >= 300 || observed_sha256.is_none() || conflicting_ld_json_count > 0 {
                DriftSeverity::Critical
            } else if observed_sha256.as_deref() != Some(expected_sha256.as_str()) {
                DriftSeverity::Warning
            } else {
                DriftSeverity::Ok
            };

        Self {
            url,
            http_status,
            expected_sha256,
            observed_sha256,
            conflicting_ld_json_count,
            severity,
        }
    }
}
