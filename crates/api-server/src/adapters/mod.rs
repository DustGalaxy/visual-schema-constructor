use std::collections::HashMap;

use schema_core::SourceId;

use crate::application::{PublishError, SnapshotRepository};
use crate::domain::{ProjectId, SnapshotRecord};

#[derive(Default)]
pub struct InMemorySnapshotStore {
    lkg: HashMap<(ProjectId, SourceId), SnapshotRecord>,
}

impl SnapshotRepository for InMemorySnapshotStore {
    fn save_snapshot(&mut self, record: SnapshotRecord) -> Result<(), PublishError> {
        let key = (record.project_id.clone(), record.source_id.clone());
        self.lkg.insert(key, record);
        Ok(())
    }

    fn get_lkg(&self, project_id: &ProjectId, source_id: &SourceId) -> Option<&SnapshotRecord> {
        self.lkg.get(&(project_id.clone(), source_id.clone()))
    }
}
