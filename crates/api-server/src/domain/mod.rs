use schema_core::{AllowedHost, GateStatus, SafeScriptTag, SourceId};
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
pub struct ProjectId(pub String);

/// Only a `SafeScriptTag` (produced by `schema_core::emit`) can be stored in a `SnapshotRecord`.
#[derive(Debug, Clone, Serialize)]
pub struct SnapshotRecord {
    pub project_id: ProjectId,
    pub allowed_host: AllowedHost,
    pub source_id: SourceId,
    pub version: u32,
    pub script: SafeScriptTag,
    pub sha256: String,
    pub gate_status: GateStatus,
}
