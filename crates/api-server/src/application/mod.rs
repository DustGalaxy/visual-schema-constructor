use schema_core::{
    compile_and_validate, AllowedHost, CompileOutcome, CoreError, RawLayers, RuleSet, SchemaVocab,
    SourceId,
};
use thiserror::Error;

use crate::domain::{ProjectId, SnapshotRecord};

#[derive(Debug, Error)]
pub enum PublishError {
    #[error("core error: {0}")]
    Core(#[from] CoreError),

    #[error("storage error: {0}")]
    Storage(String),
}

pub trait SnapshotRepository {
    fn save_snapshot(&mut self, record: SnapshotRecord) -> Result<(), PublishError>;
    fn get_lkg(&self, project_id: &ProjectId, source_id: &SourceId) -> Option<&SnapshotRecord>;
}

pub struct PublishCommand {
    pub project_id: ProjectId,
    pub allowed_host: AllowedHost,
    pub source_id: SourceId,
    pub version: u32,
    pub layers: RawLayers,
}

pub enum PublishResult {
    Published(SnapshotRecord),
    RejectedKeepLkg {
        diagnostics: Vec<schema_core::Diagnostic>,
    },
}

pub fn publish_entity<R: SnapshotRepository>(
    repo: &mut R,
    cmd: PublishCommand,
    vocab: &SchemaVocab,
    rules: &RuleSet,
) -> Result<PublishResult, PublishError> {
    match compile_and_validate(cmd.layers, vocab, rules)? {
        CompileOutcome::Emitted(snapshot) => {
            let record = SnapshotRecord {
                project_id: cmd.project_id,
                allowed_host: cmd.allowed_host,
                source_id: cmd.source_id,
                version: cmd.version,
                script: snapshot.script,
                sha256: snapshot.sha256,
                gate_status: snapshot.gate_status,
            };
            repo.save_snapshot(record.clone())?;
            Ok(PublishResult::Published(record))
        }
        CompileOutcome::Blocked { diagnostics, .. } => {
            Ok(PublishResult::RejectedKeepLkg { diagnostics })
        }
    }
}
