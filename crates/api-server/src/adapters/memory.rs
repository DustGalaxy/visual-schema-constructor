use std::collections::HashMap;
use std::sync::Arc;

use tokio::sync::RwLock;

use crate::application::{AppError, BoxFuture, WorkspaceStore};
use crate::domain::{
    ConnectorDiscovery, EntityId, Project, ProjectGlobal, ProjectId, SnapshotId, SnapshotRecord,
    TemplateId, TemplateRecord, UrlEntity, UrlOverride,
};

#[derive(Default)]
struct MemoryState {
    projects: HashMap<ProjectId, Project>,
    globals: HashMap<(ProjectId, String), ProjectGlobal>,
    templates: HashMap<TemplateId, TemplateRecord>,
    entities: HashMap<EntityId, UrlEntity>,
    overrides: HashMap<EntityId, UrlOverride>,
    snapshots: HashMap<SnapshotId, SnapshotRecord>,
    lkg: HashMap<EntityId, SnapshotId>,
    discoveries: HashMap<ProjectId, ConnectorDiscovery>,
}

#[derive(Clone, Default)]
pub struct InMemoryStore {
    inner: Arc<RwLock<MemoryState>>,
}

impl WorkspaceStore for InMemoryStore {
    fn create_project(&self, project: Project) -> BoxFuture<'_, Result<Project, AppError>> {
        Box::pin(async move {
            let mut state = self.inner.write().await;
            state.projects.insert(project.id, project.clone());
            Ok(project)
        })
    }

    fn list_projects(&self) -> BoxFuture<'_, Result<Vec<Project>, AppError>> {
        Box::pin(async move {
            let state = self.inner.read().await;
            let mut list: Vec<Project> = state.projects.values().cloned().collect();
            list.sort_by_key(|a| std::cmp::Reverse(a.created_at));
            Ok(list)
        })
    }

    fn get_project(&self, id: ProjectId) -> BoxFuture<'_, Result<Option<Project>, AppError>> {
        Box::pin(async move {
            let state = self.inner.read().await;
            Ok(state.projects.get(&id).cloned())
        })
    }

    fn upsert_global(
        &self,
        global: ProjectGlobal,
    ) -> BoxFuture<'_, Result<ProjectGlobal, AppError>> {
        Box::pin(async move {
            let mut state = self.inner.write().await;
            let key = (global.project_id, global.locale.as_ref().to_string());
            state.globals.insert(key, global.clone());
            Ok(global)
        })
    }

    fn get_global(
        &self,
        project_id: ProjectId,
        locale: &str,
    ) -> BoxFuture<'_, Result<Option<ProjectGlobal>, AppError>> {
        let locale_key = locale.to_string();
        Box::pin(async move {
            let state = self.inner.read().await;
            Ok(state.globals.get(&(project_id, locale_key)).cloned())
        })
    }

    fn create_template(
        &self,
        tpl: TemplateRecord,
    ) -> BoxFuture<'_, Result<TemplateRecord, AppError>> {
        Box::pin(async move {
            let mut state = self.inner.write().await;
            state.templates.insert(tpl.id, tpl.clone());
            Ok(tpl)
        })
    }

    fn list_templates(
        &self,
        project_id: ProjectId,
    ) -> BoxFuture<'_, Result<Vec<TemplateRecord>, AppError>> {
        Box::pin(async move {
            let state = self.inner.read().await;
            let mut list: Vec<TemplateRecord> = state
                .templates
                .values()
                .filter(|t| t.project_id == project_id)
                .cloned()
                .collect();
            list.sort_by_key(|a| std::cmp::Reverse(a.priority));
            Ok(list)
        })
    }

    fn upsert_entity(&self, entity: UrlEntity) -> BoxFuture<'_, Result<UrlEntity, AppError>> {
        Box::pin(async move {
            let mut state = self.inner.write().await;
            state.entities.insert(entity.id, entity.clone());
            Ok(entity)
        })
    }

    fn list_entities(
        &self,
        project_id: ProjectId,
    ) -> BoxFuture<'_, Result<Vec<UrlEntity>, AppError>> {
        Box::pin(async move {
            let state = self.inner.read().await;
            Ok(state
                .entities
                .values()
                .filter(|e| e.project_id == project_id)
                .cloned()
                .collect())
        })
    }

    fn get_entity(&self, id: EntityId) -> BoxFuture<'_, Result<Option<UrlEntity>, AppError>> {
        Box::pin(async move {
            let state = self.inner.read().await;
            Ok(state.entities.get(&id).cloned())
        })
    }

    fn upsert_override(&self, ov: UrlOverride) -> BoxFuture<'_, Result<UrlOverride, AppError>> {
        Box::pin(async move {
            let mut state = self.inner.write().await;
            state.overrides.insert(ov.entity_id, ov.clone());
            Ok(ov)
        })
    }

    fn get_override(
        &self,
        entity_id: EntityId,
    ) -> BoxFuture<'_, Result<Option<UrlOverride>, AppError>> {
        Box::pin(async move {
            let state = self.inner.read().await;
            Ok(state.overrides.get(&entity_id).cloned())
        })
    }

    fn next_snapshot_version(&self, entity_id: EntityId) -> BoxFuture<'_, Result<i32, AppError>> {
        Box::pin(async move {
            let state = self.inner.read().await;
            let max_v = state
                .snapshots
                .values()
                .filter(|s| s.entity_id == entity_id)
                .map(|s| s.version)
                .max()
                .unwrap_or(0);
            Ok(max_v + 1)
        })
    }

    fn save_snapshot(
        &self,
        snapshot: SnapshotRecord,
        promote_lkg: bool,
    ) -> BoxFuture<'_, Result<SnapshotRecord, AppError>> {
        Box::pin(async move {
            let mut state = self.inner.write().await;
            let id = snapshot.id;
            let entity_id = snapshot.entity_id;
            state.snapshots.insert(id, snapshot.clone());
            if promote_lkg {
                state.lkg.insert(entity_id, id);
            }
            Ok(snapshot)
        })
    }

    fn list_snapshots(
        &self,
        entity_id: EntityId,
    ) -> BoxFuture<'_, Result<Vec<SnapshotRecord>, AppError>> {
        Box::pin(async move {
            let state = self.inner.read().await;
            let mut list: Vec<SnapshotRecord> = state
                .snapshots
                .values()
                .filter(|s| s.entity_id == entity_id)
                .cloned()
                .collect();
            list.sort_by_key(|a| std::cmp::Reverse(a.version));
            Ok(list)
        })
    }

    fn get_snapshot_by_id(
        &self,
        snapshot_id: SnapshotId,
    ) -> BoxFuture<'_, Result<Option<SnapshotRecord>, AppError>> {
        Box::pin(async move {
            let state = self.inner.read().await;
            Ok(state.snapshots.get(&snapshot_id).cloned())
        })
    }

    fn get_snapshot_by_version(
        &self,
        entity_id: EntityId,
        version: i32,
    ) -> BoxFuture<'_, Result<Option<SnapshotRecord>, AppError>> {
        Box::pin(async move {
            let state = self.inner.read().await;
            Ok(state
                .snapshots
                .values()
                .find(|s| s.entity_id == entity_id && s.version == version)
                .cloned())
        })
    }

    fn get_lkg_snapshot(
        &self,
        entity_id: EntityId,
    ) -> BoxFuture<'_, Result<Option<SnapshotRecord>, AppError>> {
        Box::pin(async move {
            let state = self.inner.read().await;
            let Some(sid) = state.lkg.get(&entity_id) else {
                return Ok(None);
            };
            Ok(state.snapshots.get(sid).cloned())
        })
    }

    fn set_lkg_pointer(
        &self,
        entity_id: EntityId,
        snapshot_id: SnapshotId,
    ) -> BoxFuture<'_, Result<(), AppError>> {
        Box::pin(async move {
            let mut state = self.inner.write().await;
            state.lkg.insert(entity_id, snapshot_id);
            Ok(())
        })
    }

    fn upsert_discovery(
        &self,
        project_id: ProjectId,
        discovery: ConnectorDiscovery,
    ) -> BoxFuture<'_, Result<ConnectorDiscovery, AppError>> {
        Box::pin(async move {
            let mut state = self.inner.write().await;
            state.discoveries.insert(project_id, discovery.clone());
            Ok(discovery)
        })
    }

    fn get_discovery(
        &self,
        project_id: ProjectId,
    ) -> BoxFuture<'_, Result<Option<ConnectorDiscovery>, AppError>> {
        Box::pin(async move {
            let state = self.inner.read().await;
            Ok(state.discoveries.get(&project_id).cloned())
        })
    }

    fn set_connector_webhook_url(
        &self,
        project_id: ProjectId,
        url: Option<String>,
    ) -> BoxFuture<'_, Result<(), AppError>> {
        Box::pin(async move {
            let mut state = self.inner.write().await;
            if let Some(proj) = state.projects.get_mut(&project_id) {
                proj.connector_webhook_url = url;
            }
            Ok(())
        })
    }

    fn update_project_credentials(
        &self,
        project_id: ProjectId,
        api_key_hash: String,
        hmac_secret: String,
    ) -> BoxFuture<'_, Result<Project, AppError>> {
        Box::pin(async move {
            let mut state = self.inner.write().await;
            let proj = state
                .projects
                .get_mut(&project_id)
                .ok_or_else(|| AppError::NotFound(format!("project {}", project_id.0)))?;
            proj.api_key_hash = api_key_hash;
            proj.hmac_secret = hmac_secret;
            Ok(proj.clone())
        })
    }
}
