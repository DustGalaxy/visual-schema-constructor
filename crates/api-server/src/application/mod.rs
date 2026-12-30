use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use schema_core::{
    compile_and_validate, AllowedHost, CompileOutcome, CoreError, Diagnostic, GateStatus,
    GraphDocument, LocaleCode, RawLayers, RuleSet, SchemaVocab,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use thiserror::Error;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::domain::{
    build_signed_webhook_payload, verify_allowed_host, verify_api_key, verify_hmac_sha256,
    ConnectorDiscovery, ConnectorType, DiffKind, DiffLine, DiscoveredField, DiscoveredPostType,
    DiscoveredTaxonomy, EntityId, Project, ProjectGlobal, ProjectId, ProjectWithCredentials,
    SignedWebhookPayload, SnapshotDiff, SnapshotId, SnapshotRecord, TemplateId, TemplateRecord,
    UrlEntity, UrlOverride, WebhookSnapshotItem,
};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("not found: {0}")]
    NotFound(String),

    #[error("validation error: {0}")]
    Validation(String),

    #[error("unauthorized: {0}")]
    Unauthorized(String),

    #[error("forbidden: {0}")]
    Forbidden(String),

    #[error("conflict: {0}")]
    Conflict(String),

    #[error("core error: {0}")]
    Core(#[from] CoreError),

    #[error("storage error: {0}")]
    Storage(String),
}

pub trait WorkspaceStore: Send + Sync {
    fn create_project(&self, project: Project) -> BoxFuture<'_, Result<Project, AppError>>;
    fn list_projects(&self) -> BoxFuture<'_, Result<Vec<Project>, AppError>>;
    fn get_project(&self, id: ProjectId) -> BoxFuture<'_, Result<Option<Project>, AppError>>;

    fn upsert_global(
        &self,
        global: ProjectGlobal,
    ) -> BoxFuture<'_, Result<ProjectGlobal, AppError>>;
    fn get_global(
        &self,
        project_id: ProjectId,
        locale: &str,
    ) -> BoxFuture<'_, Result<Option<ProjectGlobal>, AppError>>;

    fn create_template(
        &self,
        tpl: TemplateRecord,
    ) -> BoxFuture<'_, Result<TemplateRecord, AppError>>;
    fn list_templates(
        &self,
        project_id: ProjectId,
    ) -> BoxFuture<'_, Result<Vec<TemplateRecord>, AppError>>;

    fn upsert_entity(&self, entity: UrlEntity) -> BoxFuture<'_, Result<UrlEntity, AppError>>;
    fn list_entities(
        &self,
        project_id: ProjectId,
    ) -> BoxFuture<'_, Result<Vec<UrlEntity>, AppError>>;
    fn get_entity(&self, id: EntityId) -> BoxFuture<'_, Result<Option<UrlEntity>, AppError>>;

    fn upsert_override(&self, ov: UrlOverride) -> BoxFuture<'_, Result<UrlOverride, AppError>>;
    fn get_override(
        &self,
        entity_id: EntityId,
    ) -> BoxFuture<'_, Result<Option<UrlOverride>, AppError>>;

    fn next_snapshot_version(&self, entity_id: EntityId) -> BoxFuture<'_, Result<i32, AppError>>;
    fn save_snapshot(
        &self,
        snapshot: SnapshotRecord,
        promote_lkg: bool,
    ) -> BoxFuture<'_, Result<SnapshotRecord, AppError>>;
    fn list_snapshots(
        &self,
        entity_id: EntityId,
    ) -> BoxFuture<'_, Result<Vec<SnapshotRecord>, AppError>>;
    fn get_snapshot_by_id(
        &self,
        snapshot_id: SnapshotId,
    ) -> BoxFuture<'_, Result<Option<SnapshotRecord>, AppError>>;
    fn get_snapshot_by_version(
        &self,
        entity_id: EntityId,
        version: i32,
    ) -> BoxFuture<'_, Result<Option<SnapshotRecord>, AppError>>;
    fn get_lkg_snapshot(
        &self,
        entity_id: EntityId,
    ) -> BoxFuture<'_, Result<Option<SnapshotRecord>, AppError>>;
    fn set_lkg_pointer(
        &self,
        entity_id: EntityId,
        snapshot_id: SnapshotId,
    ) -> BoxFuture<'_, Result<(), AppError>>;

    fn upsert_discovery(
        &self,
        project_id: ProjectId,
        discovery: ConnectorDiscovery,
    ) -> BoxFuture<'_, Result<ConnectorDiscovery, AppError>>;
    fn get_discovery(
        &self,
        project_id: ProjectId,
    ) -> BoxFuture<'_, Result<Option<ConnectorDiscovery>, AppError>>;
    fn set_connector_webhook_url(
        &self,
        project_id: ProjectId,
        url: Option<String>,
    ) -> BoxFuture<'_, Result<(), AppError>>;
    fn update_project_credentials(
        &self,
        project_id: ProjectId,
        api_key_hash: String,
        hmac_secret: String,
    ) -> BoxFuture<'_, Result<Project, AppError>>;
}

#[derive(Debug, Clone, Serialize)]
pub struct WebhookDeliveryResult {
    pub attempted: bool,
    pub ok: bool,
    pub status: Option<u16>,
    pub target_url: Option<String>,
    pub error: Option<String>,
}

pub trait WebhookDispatcher: Send + Sync {
    fn dispatch<'a>(
        &'a self,
        url: &'a str,
        payload: SignedWebhookPayload,
    ) -> BoxFuture<'a, WebhookDeliveryResult>;
}

#[derive(Default)]
pub struct NoopWebhookDispatcher;

impl WebhookDispatcher for NoopWebhookDispatcher {
    fn dispatch<'a>(
        &'a self,
        url: &'a str,
        _payload: SignedWebhookPayload,
    ) -> BoxFuture<'a, WebhookDeliveryResult> {
        Box::pin(async move {
            WebhookDeliveryResult {
                attempted: false,
                ok: false,
                status: None,
                target_url: Some(url.to_string()),
                error: None,
            }
        })
    }
}

#[derive(Debug, Deserialize)]
pub struct CreateProjectInput {
    pub name: String,
    pub allowed_host: String,
    pub locales: Option<Vec<String>>,
    pub default_locale: Option<String>,
    pub connector_type: Option<ConnectorType>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertGlobalInput {
    pub graph_ir: GraphDocument,
    #[serde(default)]
    pub variables: Map<String, Value>,
}

#[derive(Debug, Deserialize)]
pub struct CreateTemplateInput {
    pub name: String,
    #[serde(default = "default_match_rules")]
    pub match_rules: Value,
    pub priority: Option<i32>,
    pub graph_ir: GraphDocument,
}

fn default_match_rules() -> Value {
    Value::Object(Map::new())
}

#[derive(Debug, Deserialize)]
pub struct UpsertEntityInput {
    pub source_id: String,
    pub canonical_url: String,
    pub entity_type: String,
    pub locale: Option<String>,
    #[serde(default)]
    pub is_paginated: bool,
    #[serde(default)]
    pub variables_mirror: Map<String, Value>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertOverrideInput {
    pub override_ir: GraphDocument,
}

#[derive(Debug, Serialize)]
#[serde(tag = "outcome", rename_all = "snake_case")]
pub enum PublishResponse {
    Published {
        snapshot: SnapshotRecord,
        #[serde(skip_serializing_if = "Option::is_none")]
        webhook_delivery: Option<WebhookDeliveryResult>,
    },
    BlockedKeepLkg {
        active_lkg_version: Option<i32>,
        compiled_jsonld: Value,
        diagnostics: Vec<Diagnostic>,
    },
}

#[derive(Debug, Serialize)]
pub struct SnapshotListResponse {
    pub active_lkg_snapshot_id: Option<SnapshotId>,
    pub snapshots: Vec<SnapshotRecord>,
}

#[derive(Debug, Deserialize)]
pub struct ConnectorDiscoveryInput {
    pub site_url: String,
    pub wp_version: String,
    pub env_type: String,
    #[serde(default)]
    pub webhook_url: Option<String>,
    #[serde(default)]
    pub post_types: Vec<DiscoveredPostType>,
    #[serde(default)]
    pub taxonomies: Vec<DiscoveredTaxonomy>,
    #[serde(default)]
    pub fields: Vec<DiscoveredField>,
}

#[derive(Debug, Deserialize)]
pub struct ConnectorIngestItem {
    pub source_id: String,
    pub canonical_url: String,
    pub entity_type: String,
    pub locale: Option<String>,
    #[serde(default)]
    pub is_paginated: bool,
    #[serde(default)]
    pub fields: Map<String, Value>,
}

#[derive(Debug, Deserialize)]
pub struct ConnectorIngestRequest {
    #[serde(default)]
    pub items: Vec<ConnectorIngestItem>,
}

#[derive(Debug, Serialize)]
pub struct ConnectorIngestItemResult {
    pub source_id: String,
    pub entity_id: EntityId,
    pub outcome: String,
    pub version: Option<i32>,
    pub sha256: Option<String>,
    pub rendered_script: Option<String>,
    pub gate_status: Option<GateStatus>,
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Debug, Serialize)]
pub struct ConnectorIngestResponse {
    pub results: Vec<ConnectorIngestItemResult>,
}

#[derive(Debug, Serialize)]
pub struct ConnectorSnapshotPullItem {
    pub source_id: String,
    pub canonical_url: String,
    pub version: i32,
    pub sha256: String,
    pub rendered_script: String,
    #[serde(with = "time::serde::rfc3339")]
    pub updated_at: OffsetDateTime,
}

#[derive(Debug, Serialize)]
pub struct ConnectorSnapshotsResponse {
    pub items: Vec<ConnectorSnapshotPullItem>,
}

#[derive(Debug, Serialize)]
pub struct DevDbCounts {
    pub projects: usize,
    pub templates: usize,
    pub entities: usize,
    pub snapshots: usize,
    pub discoveries: usize,
}

#[derive(Debug, Serialize)]
pub struct DevSnapshotSummary {
    pub id: SnapshotId,
    pub project_id: ProjectId,
    pub entity_id: EntityId,
    pub source_id: String,
    pub version: i32,
    pub sha256: String,
    pub gate_status: GateStatus,
    pub is_lkg: bool,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
}

#[derive(Debug, Serialize)]
pub struct DevDiscoveryRow {
    pub project_id: ProjectId,
    pub discovery: ConnectorDiscovery,
}

#[derive(Debug, Serialize)]
pub struct DevDbOverview {
    pub storage_engine: String,
    pub counts: DevDbCounts,
    pub projects: Vec<Project>,
    pub templates: Vec<TemplateRecord>,
    pub entities: Vec<UrlEntity>,
    pub snapshots: Vec<DevSnapshotSummary>,
    pub discoveries: Vec<DevDiscoveryRow>,
}

pub struct AppService<S: WorkspaceStore> {
    store: S,
    vocab: SchemaVocab,
    rules: RuleSet,
    dispatcher: Arc<dyn WebhookDispatcher>,
}

impl<S: WorkspaceStore> AppService<S> {
    pub fn new(store: S) -> Result<Self, AppError> {
        Self::with_dispatcher(store, Arc::new(NoopWebhookDispatcher))
    }

    pub fn with_dispatcher(
        store: S,
        dispatcher: Arc<dyn WebhookDispatcher>,
    ) -> Result<Self, AppError> {
        let vocab = SchemaVocab::full_schemaorg()?.clone();
        let rules = RuleSet::mvp_default()?;
        Ok(Self {
            store,
            vocab,
            rules,
            dispatcher,
        })
    }

    pub async fn create_project(
        &self,
        input: CreateProjectInput,
    ) -> Result<ProjectWithCredentials, AppError> {
        let name = input.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::Validation(
                "project name cannot be empty".to_string(),
            ));
        }

        let allowed_host = AllowedHost::try_new(input.allowed_host)
            .map_err(|e| AppError::Validation(format!("invalid allowed_host: {e}")))?;

        let default_locale_raw = input.default_locale.unwrap_or_else(|| "en".to_string());
        let default_locale = LocaleCode::try_new(default_locale_raw)
            .map_err(|e| AppError::Validation(format!("invalid default_locale: {e}")))?;

        let locales = match input.locales {
            Some(list) if !list.is_empty() => list
                .into_iter()
                .map(|l| {
                    LocaleCode::try_new(l)
                        .map_err(|e| AppError::Validation(format!("invalid locale: {e}")))
                })
                .collect::<Result<Vec<_>, _>>()?,
            _ => vec![default_locale.clone()],
        };

        let api_key = format!("sk_ops_{}", Uuid::new_v4().simple());
        let hmac_secret = format!(
            "whsec_{}{}",
            Uuid::new_v4().simple(),
            Uuid::new_v4().simple()
        );

        let mut hasher = Sha256::new();
        hasher.update(api_key.as_bytes());
        let api_key_hash = hex::encode(hasher.finalize());

        let project = Project {
            id: ProjectId(Uuid::new_v4()),
            name,
            allowed_host,
            locales,
            default_locale,
            api_key_hash,
            hmac_secret: hmac_secret.clone(),
            connector_type: input.connector_type.unwrap_or(ConnectorType::Manual),
            connector_webhook_url: None,
            created_at: OffsetDateTime::now_utc(),
        };

        let saved = self.store.create_project(project).await?;
        Ok(ProjectWithCredentials {
            project: saved,
            api_key,
            hmac_secret,
        })
    }

    pub async fn list_projects(&self) -> Result<Vec<Project>, AppError> {
        self.store.list_projects().await
    }

    pub async fn rotate_project_credentials(
        &self,
        project_id: ProjectId,
    ) -> Result<ProjectWithCredentials, AppError> {
        let _ = self
            .store
            .get_project(project_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("project {}", project_id.0)))?;

        let api_key = format!("sk_ops_{}", Uuid::new_v4().simple());
        let hmac_secret = format!(
            "whsec_{}{}",
            Uuid::new_v4().simple(),
            Uuid::new_v4().simple()
        );

        let mut hasher = Sha256::new();
        hasher.update(api_key.as_bytes());
        let api_key_hash = hex::encode(hasher.finalize());

        let updated = self
            .store
            .update_project_credentials(project_id, api_key_hash, hmac_secret.clone())
            .await?;

        Ok(ProjectWithCredentials {
            project: updated,
            api_key,
            hmac_secret,
        })
    }

    pub async fn upsert_global(
        &self,
        project_id: ProjectId,
        locale: &str,
        input: UpsertGlobalInput,
    ) -> Result<ProjectGlobal, AppError> {
        let _ = self
            .store
            .get_project(project_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("project {}", project_id.0)))?;

        let locale_code = LocaleCode::try_new(locale)
            .map_err(|e| AppError::Validation(format!("invalid locale: {e}")))?;

        let existing = self
            .store
            .get_global(project_id, locale_code.as_ref())
            .await?;

        let global = ProjectGlobal {
            project_id,
            locale: locale_code,
            graph_ir: input.graph_ir,
            variables: input.variables,
            version: existing.map_or(1, |g| g.version + 1),
            updated_at: OffsetDateTime::now_utc(),
        };

        self.store.upsert_global(global).await
    }

    pub async fn get_global(
        &self,
        project_id: ProjectId,
        locale: &str,
    ) -> Result<ProjectGlobal, AppError> {
        self.store
            .get_global(project_id, locale)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("global for locale '{locale}'")))
    }

    pub async fn create_template(
        &self,
        project_id: ProjectId,
        input: CreateTemplateInput,
    ) -> Result<TemplateRecord, AppError> {
        let _ = self
            .store
            .get_project(project_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("project {}", project_id.0)))?;

        let tpl = TemplateRecord {
            id: TemplateId(Uuid::new_v4()),
            project_id,
            name: input.name.trim().to_string(),
            match_rules: input.match_rules,
            priority: input.priority.unwrap_or(100),
            graph_ir: input.graph_ir,
            version: 1,
            updated_at: OffsetDateTime::now_utc(),
        };

        self.store.create_template(tpl).await
    }

    pub async fn list_templates(
        &self,
        project_id: ProjectId,
    ) -> Result<Vec<TemplateRecord>, AppError> {
        self.store.list_templates(project_id).await
    }

    pub async fn upsert_entity(
        &self,
        project_id: ProjectId,
        input: UpsertEntityInput,
    ) -> Result<UrlEntity, AppError> {
        let project = self
            .store
            .get_project(project_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("project {}", project_id.0)))?;

        let locale = match input.locale {
            Some(l) => LocaleCode::try_new(l)
                .map_err(|e| AppError::Validation(format!("invalid locale: {e}")))?,
            None => project.default_locale,
        };

        let existing = self
            .store
            .list_entities(project_id)
            .await?
            .into_iter()
            .find(|e| e.source_id == input.source_id);

        let entity = UrlEntity {
            id: existing.map_or_else(|| EntityId(Uuid::new_v4()), |e| e.id),
            project_id,
            source_id: input.source_id,
            canonical_url: input.canonical_url,
            entity_type: input.entity_type,
            locale,
            is_paginated: input.is_paginated,
            variables_mirror: input.variables_mirror,
            updated_at: OffsetDateTime::now_utc(),
        };

        self.store.upsert_entity(entity).await
    }

    pub async fn list_entities(&self, project_id: ProjectId) -> Result<Vec<UrlEntity>, AppError> {
        self.store.list_entities(project_id).await
    }

    pub async fn upsert_override(
        &self,
        project_id: ProjectId,
        entity_id: EntityId,
        input: UpsertOverrideInput,
    ) -> Result<UrlOverride, AppError> {
        let entity = self
            .store
            .get_entity(entity_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("entity {}", entity_id.0)))?;
        if entity.project_id != project_id {
            return Err(AppError::Forbidden(
                "entity does not belong to project".to_string(),
            ));
        }

        let existing = self.store.get_override(entity_id).await?;
        let ov = UrlOverride {
            entity_id,
            override_ir: input.override_ir,
            version: existing.map_or(1, |o| o.version + 1),
            updated_at: OffsetDateTime::now_utc(),
        };

        self.store.upsert_override(ov).await
    }

    pub async fn get_override(
        &self,
        project_id: ProjectId,
        entity_id: EntityId,
    ) -> Result<UrlOverride, AppError> {
        let entity = self
            .store
            .get_entity(entity_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("entity {}", entity_id.0)))?;
        if entity.project_id != project_id {
            return Err(AppError::Forbidden(
                "entity does not belong to project".to_string(),
            ));
        }

        self.store
            .get_override(entity_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("override for entity {}", entity_id.0)))
    }

    pub async fn publish_entity(
        &self,
        project_id: ProjectId,
        entity_id: EntityId,
    ) -> Result<PublishResponse, AppError> {
        let project = self
            .store
            .get_project(project_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("project {}", project_id.0)))?;

        let entity = self
            .store
            .get_entity(entity_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("entity {}", entity_id.0)))?;

        if entity.project_id != project_id {
            return Err(AppError::Forbidden(
                "entity does not belong to project".to_string(),
            ));
        }

        let global = self
            .store
            .get_global(project_id, entity.locale.as_ref())
            .await?;

        let mut templates = self.store.list_templates(project_id).await?;
        templates.sort_by_key(|a| std::cmp::Reverse(a.priority));

        let matched_template = templates
            .iter()
            .find(|t| {
                t.match_rules
                    .get("entity_type")
                    .and_then(Value::as_str)
                    .is_some_and(|et| et == entity.entity_type)
            })
            .or_else(|| templates.first())
            .cloned();

        let override_rec = self.store.get_override(entity_id).await?;
        let active_lkg = self.store.get_lkg_snapshot(entity_id).await?;
        let previous_price = active_lkg
            .as_ref()
            .and_then(|s| extract_first_price(&s.compiled_jsonld));

        let mut merged_vars = global
            .as_ref()
            .map(|g| g.variables.clone())
            .unwrap_or_default();
        for (k, v) in &entity.variables_mirror {
            merged_vars.insert(k.clone(), v.clone());
        }

        let layers = RawLayers {
            global: global.map(|g| g.graph_ir),
            template: matched_template.map(|t| t.graph_ir),
            override_doc: override_rec.map(|o| o.override_ir),
            variables: merged_vars,
            base_host: Some(project.allowed_host.clone()),
            is_paginated: entity.is_paginated,
            previous_price,
            previous_prices: std::collections::HashMap::new(),
        };

        match compile_and_validate(layers, &self.vocab, &self.rules)? {
            CompileOutcome::Emitted(emitted) => {
                let version = self.store.next_snapshot_version(entity_id).await?;
                let gate_report = serde_json::to_value(&emitted.diagnostics)
                    .map_err(|e| AppError::Storage(e.to_string()))?;

                let record = SnapshotRecord {
                    id: SnapshotId(Uuid::new_v4()),
                    project_id,
                    entity_id,
                    version,
                    compiled_jsonld: emitted.compiled_jsonld,
                    rendered_script: emitted.script.into_inner(),
                    sha256: emitted.sha256,
                    gate_status: emitted.gate_status,
                    gate_report,
                    created_at: OffsetDateTime::now_utc(),
                };

                let saved = self.store.save_snapshot(record, true).await?;
                let delivery = self.push_snapshot_webhook(&project, &entity, &saved).await;
                Ok(PublishResponse::Published {
                    snapshot: saved,
                    webhook_delivery: Some(delivery),
                })
            }
            CompileOutcome::Blocked {
                compiled_jsonld,
                diagnostics,
            } => Ok(PublishResponse::BlockedKeepLkg {
                active_lkg_version: active_lkg.map(|s| s.version),
                compiled_jsonld,
                diagnostics,
            }),
        }
    }

    pub async fn list_snapshots(
        &self,
        project_id: ProjectId,
        entity_id: EntityId,
    ) -> Result<SnapshotListResponse, AppError> {
        let entity = self
            .store
            .get_entity(entity_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("entity {}", entity_id.0)))?;
        if entity.project_id != project_id {
            return Err(AppError::Forbidden(
                "entity does not belong to project".to_string(),
            ));
        }

        let active_lkg = self.store.get_lkg_snapshot(entity_id).await?;
        let snapshots = self.store.list_snapshots(entity_id).await?;
        Ok(SnapshotListResponse {
            active_lkg_snapshot_id: active_lkg.map(|s| s.id),
            snapshots,
        })
    }

    pub async fn diff_snapshots(
        &self,
        project_id: ProjectId,
        entity_id: EntityId,
        from_version: i32,
        to_version: i32,
    ) -> Result<SnapshotDiff, AppError> {
        let entity = self
            .store
            .get_entity(entity_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("entity {}", entity_id.0)))?;
        if entity.project_id != project_id {
            return Err(AppError::Forbidden(
                "entity does not belong to project".to_string(),
            ));
        }

        let from_snap = self
            .store
            .get_snapshot_by_version(entity_id, from_version)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("snapshot v{from_version}")))?;
        let to_snap = self
            .store
            .get_snapshot_by_version(entity_id, to_version)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("snapshot v{to_version}")))?;

        let from_str = serde_json::to_string_pretty(&from_snap.compiled_jsonld)
            .map_err(|e| AppError::Storage(e.to_string()))?;
        let to_str = serde_json::to_string_pretty(&to_snap.compiled_jsonld)
            .map_err(|e| AppError::Storage(e.to_string()))?;

        let lines = compute_line_diff(&from_str, &to_str);
        Ok(SnapshotDiff {
            from_version,
            to_version,
            lines,
        })
    }

    pub async fn rollback_entity(
        &self,
        project_id: ProjectId,
        entity_id: EntityId,
        snapshot_id: SnapshotId,
    ) -> Result<SnapshotRecord, AppError> {
        let entity = self
            .store
            .get_entity(entity_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("entity {}", entity_id.0)))?;
        if entity.project_id != project_id {
            return Err(AppError::Forbidden(
                "entity does not belong to project".to_string(),
            ));
        }

        let snap = self
            .store
            .get_snapshot_by_id(snapshot_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("snapshot {}", snapshot_id.0)))?;
        if snap.entity_id != entity_id {
            return Err(AppError::Forbidden(
                "snapshot does not belong to entity".to_string(),
            ));
        }
        if snap.gate_status == GateStatus::Error {
            return Err(AppError::Conflict(
                "cannot roll back to a snapshot with gate_status = error".to_string(),
            ));
        }

        self.store.set_lkg_pointer(entity_id, snapshot_id).await?;
        if let Some(project) = self.store.get_project(project_id).await? {
            let _ = self.push_snapshot_webhook(&project, &entity, &snap).await;
        }
        Ok(snap)
    }

    async fn push_snapshot_webhook(
        &self,
        project: &Project,
        entity: &UrlEntity,
        snapshot: &SnapshotRecord,
    ) -> WebhookDeliveryResult {
        let Some(url) = project.connector_webhook_url.as_deref() else {
            return WebhookDeliveryResult {
                attempted: false,
                ok: false,
                status: None,
                target_url: None,
                error: None,
            };
        };

        let now_ts = OffsetDateTime::now_utc().unix_timestamp();
        let item = WebhookSnapshotItem {
            source_id: entity.source_id.clone(),
            canonical_url: entity.canonical_url.clone(),
            version: snapshot.version,
            sha256: snapshot.sha256.clone(),
            rendered_script: snapshot.rendered_script.clone(),
        };

        let signed = match build_signed_webhook_payload(
            &project.hmac_secret,
            now_ts,
            "snapshot.upsert",
            project.id,
            vec![item],
        ) {
            Ok(p) => p,
            Err(err) => {
                return WebhookDeliveryResult {
                    attempted: true,
                    ok: false,
                    status: None,
                    target_url: Some(url.to_string()),
                    error: Some(err),
                };
            }
        };

        self.dispatcher.dispatch(url, signed).await
    }

    pub async fn authenticate_connector(
        &self,
        project_id: ProjectId,
        api_key: &str,
        incoming_host: &str,
        timestamp: i64,
        signature: &str,
        raw_body: &[u8],
    ) -> Result<Project, AppError> {
        let project = self
            .store
            .get_project(project_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("project {}", project_id.0)))?;

        if !verify_api_key(&project.api_key_hash, api_key) {
            return Err(AppError::Unauthorized("invalid API key".to_string()));
        }

        if !verify_allowed_host(&project.allowed_host, incoming_host) {
            return Err(AppError::Forbidden(format!(
                "host '{}' does not match allowed_host '{}' (staging/dev guard)",
                incoming_host.trim(),
                project.allowed_host.as_ref()
            )));
        }

        let now_ts = OffsetDateTime::now_utc().unix_timestamp();
        if !verify_hmac_sha256(&project.hmac_secret, timestamp, now_ts, raw_body, signature) {
            return Err(AppError::Unauthorized(
                "invalid or expired HMAC signature".to_string(),
            ));
        }

        Ok(project)
    }

    pub async fn record_connector_discovery(
        &self,
        project_id: ProjectId,
        input: ConnectorDiscoveryInput,
    ) -> Result<ConnectorDiscovery, AppError> {
        let _ = self
            .store
            .get_project(project_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("project {}", project_id.0)))?;

        let webhook_url = input
            .webhook_url
            .map(|u| u.trim().to_string())
            .filter(|u| !u.is_empty());

        if let Some(ref url) = webhook_url {
            self.store
                .set_connector_webhook_url(project_id, Some(url.clone()))
                .await?;
        }

        let discovery = ConnectorDiscovery {
            site_url: input.site_url.trim().to_string(),
            wp_version: input.wp_version.trim().to_string(),
            env_type: input.env_type.trim().to_string(),
            webhook_url,
            post_types: input.post_types,
            taxonomies: input.taxonomies,
            fields: input.fields,
            updated_at: OffsetDateTime::now_utc(),
        };

        self.store.upsert_discovery(project_id, discovery).await
    }

    pub async fn get_connector_discovery(
        &self,
        project_id: ProjectId,
    ) -> Result<Option<ConnectorDiscovery>, AppError> {
        let _ = self
            .store
            .get_project(project_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("project {}", project_id.0)))?;

        self.store.get_discovery(project_id).await
    }

    pub async fn ingest_connector_batch(
        &self,
        project_id: ProjectId,
        input: ConnectorIngestRequest,
    ) -> Result<ConnectorIngestResponse, AppError> {
        let mut results = Vec::with_capacity(input.items.len());
        for item in input.items {
            let source_id = item.source_id.clone();
            let entity = self
                .upsert_entity(
                    project_id,
                    UpsertEntityInput {
                        source_id: item.source_id,
                        canonical_url: item.canonical_url,
                        entity_type: item.entity_type,
                        locale: item.locale,
                        is_paginated: item.is_paginated,
                        variables_mirror: item.fields,
                    },
                )
                .await?;

            match self.publish_entity(project_id, entity.id).await? {
                PublishResponse::Published { snapshot, .. } => {
                    results.push(ConnectorIngestItemResult {
                        source_id,
                        entity_id: entity.id,
                        outcome: "published".to_string(),
                        version: Some(snapshot.version),
                        sha256: Some(snapshot.sha256),
                        rendered_script: Some(snapshot.rendered_script),
                        gate_status: Some(snapshot.gate_status),
                        diagnostics: Vec::new(),
                    });
                }
                PublishResponse::BlockedKeepLkg {
                    active_lkg_version,
                    diagnostics,
                    ..
                } => {
                    let active_lkg = self.store.get_lkg_snapshot(entity.id).await?;
                    results.push(ConnectorIngestItemResult {
                        source_id,
                        entity_id: entity.id,
                        outcome: "blocked_keep_lkg".to_string(),
                        version: active_lkg_version,
                        sha256: active_lkg.as_ref().map(|s| s.sha256.clone()),
                        rendered_script: active_lkg.map(|s| s.rendered_script),
                        gate_status: Some(GateStatus::Error),
                        diagnostics,
                    });
                }
            }
        }

        Ok(ConnectorIngestResponse { results })
    }

    pub async fn pull_connector_snapshots(
        &self,
        project_id: ProjectId,
        source_id_filter: Option<&str>,
    ) -> Result<ConnectorSnapshotsResponse, AppError> {
        let entities = self.store.list_entities(project_id).await?;
        let mut items = Vec::new();
        for entity in entities {
            if let Some(filter) = source_id_filter {
                if entity.source_id != filter {
                    continue;
                }
            }
            if let Some(lkg) = self.store.get_lkg_snapshot(entity.id).await? {
                items.push(ConnectorSnapshotPullItem {
                    source_id: entity.source_id,
                    canonical_url: entity.canonical_url,
                    version: lkg.version,
                    sha256: lkg.sha256,
                    rendered_script: lkg.rendered_script,
                    updated_at: lkg.created_at,
                });
            }
        }
        Ok(ConnectorSnapshotsResponse { items })
    }

    pub async fn dev_db_overview(&self, storage_engine: &str) -> Result<DevDbOverview, AppError> {
        let projects = self.store.list_projects().await?;
        let mut templates = Vec::new();
        let mut entities = Vec::new();
        let mut snapshots = Vec::new();
        let mut discoveries = Vec::new();

        for project in &projects {
            let mut proj_tpls = self.store.list_templates(project.id).await?;
            templates.append(&mut proj_tpls);

            if let Some(discovery) = self.store.get_discovery(project.id).await? {
                discoveries.push(DevDiscoveryRow {
                    project_id: project.id,
                    discovery,
                });
            }

            let mut proj_entities = self.store.list_entities(project.id).await?;
            for entity in &proj_entities {
                let lkg_id = self.store.get_lkg_snapshot(entity.id).await?.map(|s| s.id);
                let entity_snaps = self.store.list_snapshots(entity.id).await?;
                for snap in entity_snaps {
                    snapshots.push(DevSnapshotSummary {
                        id: snap.id,
                        project_id: snap.project_id,
                        entity_id: snap.entity_id,
                        source_id: entity.source_id.clone(),
                        version: snap.version,
                        sha256: snap.sha256,
                        gate_status: snap.gate_status,
                        is_lkg: lkg_id == Some(snap.id),
                        created_at: snap.created_at,
                    });
                }
            }
            entities.append(&mut proj_entities);
        }

        snapshots.sort_by_key(|s| std::cmp::Reverse(s.created_at));
        let total_snapshots = snapshots.len();
        snapshots.truncate(50);

        Ok(DevDbOverview {
            storage_engine: storage_engine.to_string(),
            counts: DevDbCounts {
                projects: projects.len(),
                templates: templates.len(),
                entities: entities.len(),
                snapshots: total_snapshots,
                discoveries: discoveries.len(),
            },
            projects,
            templates,
            entities,
            snapshots,
            discoveries,
        })
    }
}

fn extract_first_price(val: &Value) -> Option<f64> {
    match val {
        Value::Object(obj) => {
            if let Some(p) = obj.get("price").and_then(Value::as_f64) {
                return Some(p);
            }
            for child in obj.values() {
                if let Some(p) = extract_first_price(child) {
                    return Some(p);
                }
            }
            None
        }
        Value::Array(arr) => {
            for item in arr {
                if let Some(p) = extract_first_price(item) {
                    return Some(p);
                }
            }
            None
        }
        _ => None,
    }
}

fn compute_line_diff(a: &str, b: &str) -> Vec<DiffLine> {
    let a_lines: Vec<&str> = a.lines().collect();
    let b_lines: Vec<&str> = b.lines().collect();
    let n = a_lines.len();
    let m = b_lines.len();

    let mut dp = vec![vec![0usize; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            dp[i][j] = if a_lines[i] == b_lines[j] {
                dp[i + 1][j + 1] + 1
            } else {
                dp[i + 1][j].max(dp[i][j + 1])
            };
        }
    }

    let mut out = Vec::new();
    let (mut i, mut j) = (0, 0);
    while i < n && j < m {
        if a_lines[i] == b_lines[j] {
            out.push(DiffLine {
                kind: DiffKind::Same,
                text: a_lines[i].to_string(),
            });
            i += 1;
            j += 1;
        } else if dp[i + 1][j] >= dp[i][j + 1] {
            out.push(DiffLine {
                kind: DiffKind::Removed,
                text: a_lines[i].to_string(),
            });
            i += 1;
        } else {
            out.push(DiffLine {
                kind: DiffKind::Added,
                text: b_lines[j].to_string(),
            });
            j += 1;
        }
    }
    while i < n {
        out.push(DiffLine {
            kind: DiffKind::Removed,
            text: a_lines[i].to_string(),
        });
        i += 1;
    }
    while j < m {
        out.push(DiffLine {
            kind: DiffKind::Added,
            text: b_lines[j].to_string(),
        });
        j += 1;
    }
    out
}
