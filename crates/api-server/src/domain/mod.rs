use hmac::{Hmac, Mac};
use schema_core::{AllowedHost, GateStatus, GraphDocument, LocaleCode};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::Sha256;
use subtle::ConstantTimeEq;
use time::OffsetDateTime;
use uuid::Uuid;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ProjectId(pub Uuid);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct TemplateId(pub Uuid);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct EntityId(pub Uuid);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct SnapshotId(pub Uuid);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectorType {
    Manual,
    Wordpress,
    Cloudflare,
}

impl ConnectorType {
    pub fn as_str(&self) -> &'static str {
        match self {
            ConnectorType::Manual => "manual",
            ConnectorType::Wordpress => "wordpress",
            ConnectorType::Cloudflare => "cloudflare",
        }
    }

    pub fn from_db(s: &str) -> Option<Self> {
        match s {
            "manual" => Some(Self::Manual),
            "wordpress" => Some(Self::Wordpress),
            "cloudflare" => Some(Self::Cloudflare),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Project {
    pub id: ProjectId,
    pub name: String,
    pub allowed_host: AllowedHost,
    pub locales: Vec<LocaleCode>,
    pub default_locale: LocaleCode,
    pub api_key_hash: String,
    #[serde(skip_serializing)]
    pub hmac_secret: String,
    pub connector_type: ConnectorType,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectWithCredentials {
    pub project: Project,
    pub api_key: String,
    pub hmac_secret: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectGlobal {
    pub project_id: ProjectId,
    pub locale: LocaleCode,
    pub graph_ir: GraphDocument,
    pub variables: Map<String, Value>,
    pub version: i32,
    #[serde(with = "time::serde::rfc3339")]
    pub updated_at: OffsetDateTime,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TemplateRecord {
    pub id: TemplateId,
    pub project_id: ProjectId,
    pub name: String,
    pub match_rules: Value,
    pub priority: i32,
    pub graph_ir: GraphDocument,
    pub version: i32,
    #[serde(with = "time::serde::rfc3339")]
    pub updated_at: OffsetDateTime,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UrlEntity {
    pub id: EntityId,
    pub project_id: ProjectId,
    pub source_id: String,
    pub canonical_url: String,
    pub entity_type: String,
    pub locale: LocaleCode,
    pub is_paginated: bool,
    pub variables_mirror: Map<String, Value>,
    #[serde(with = "time::serde::rfc3339")]
    pub updated_at: OffsetDateTime,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UrlOverride {
    pub entity_id: EntityId,
    pub override_ir: GraphDocument,
    pub version: i32,
    #[serde(with = "time::serde::rfc3339")]
    pub updated_at: OffsetDateTime,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotRecord {
    pub id: SnapshotId,
    pub project_id: ProjectId,
    pub entity_id: EntityId,
    pub version: i32,
    pub compiled_jsonld: Value,
    pub rendered_script: String,
    pub sha256: String,
    pub gate_status: GateStatus,
    pub gate_report: Value,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiffKind {
    Same,
    Added,
    Removed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiffLine {
    pub kind: DiffKind,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotDiff {
    pub from_version: i32,
    pub to_version: i32,
    pub lines: Vec<DiffLine>,
}

/// Verifies incoming host matches `project.allowed_host` (prevents staging/dev clones).
pub fn verify_allowed_host(allowed: &AllowedHost, incoming_host: &str) -> bool {
    let normalized = incoming_host
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .split('/')
        .next()
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    normalized == allowed.as_ref()
}

pub fn sign_hmac_sha256(secret: &str, timestamp: i64, body: &[u8]) -> Result<String, String> {
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes())
        .map_err(|e| format!("HMAC key error: {e}"))?;
    mac.update(timestamp.to_string().as_bytes());
    mac.update(b".");
    mac.update(body);
    let result = mac.finalize().into_bytes();
    Ok(hex::encode(result))
}

pub fn verify_hmac_sha256(
    secret: &str,
    timestamp: i64,
    now_ts: i64,
    body: &[u8],
    signature_hex: &str,
) -> bool {
    if (now_ts - timestamp).abs() > 300 {
        return false;
    }
    let Ok(expected_hex) = sign_hmac_sha256(secret, timestamp, body) else {
        return false;
    };
    let Ok(expected_bytes) = hex::decode(expected_hex) else {
        return false;
    };
    let Ok(provided_bytes) = hex::decode(signature_hex.trim()) else {
        return false;
    };
    if expected_bytes.len() != provided_bytes.len() {
        return false;
    }
    bool::from(expected_bytes.ct_eq(&provided_bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allowed_host_blocks_staging_and_localhost() {
        let host = AllowedHost::try_new("shop.example.com").unwrap();
        assert!(verify_allowed_host(&host, "shop.example.com"));
        assert!(verify_allowed_host(&host, "https://SHOP.Example.com/path"));
        assert!(!verify_allowed_host(&host, "staging.shop.example.com"));
        assert!(!verify_allowed_host(&host, "localhost"));
    }

    #[test]
    fn hmac_sign_and_verify_with_replay_window() {
        let secret = "test_secret_123";
        let body = br#"{"source_id":"wp:post:142"}"#;
        let ts = 1_765_000_000;
        let sig = sign_hmac_sha256(secret, ts, body).unwrap();

        assert!(verify_hmac_sha256(secret, ts, ts + 10, body, &sig));
        assert!(!verify_hmac_sha256(secret, ts, ts + 301, body, &sig));
        assert!(!verify_hmac_sha256(secret, ts, ts + 10, body, "deadbeef"));
        assert!(!verify_hmac_sha256("wrong", ts, ts + 10, body, &sig));
    }
}
