use schema_core::{AllowedHost, GateStatus, GraphDocument, LocaleCode};
use serde_json::{Map, Value};
use sqlx::postgres::{PgPoolOptions, PgRow};
use sqlx::{PgPool, Row};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::application::{AppError, BoxFuture, WorkspaceStore};
use crate::domain::{
    ConnectorDiscovery, ConnectorType, EntityId, Project, ProjectGlobal, ProjectId, SnapshotId,
    SnapshotRecord, TemplateId, TemplateRecord, UrlEntity, UrlOverride,
};

#[derive(Clone)]
pub struct PgStore {
    pool: PgPool,
}

impl PgStore {
    pub async fn connect_and_migrate(database_url: &str) -> Result<Self, AppError> {
        let pool = PgPoolOptions::new()
            .max_connections(10)
            .connect(database_url)
            .await
            .map_err(|e| AppError::Storage(format!("postgres connect failed: {e}")))?;

        sqlx::migrate!("./migrations")
            .run(&pool)
            .await
            .map_err(|e| AppError::Storage(format!("postgres migration failed: {e}")))?;

        Ok(Self { pool })
    }
}

fn db_err(e: sqlx::Error) -> AppError {
    AppError::Storage(e.to_string())
}

fn gate_status_to_str(s: GateStatus) -> &'static str {
    match s {
        GateStatus::Pass => "pass",
        GateStatus::Warning => "warning",
        GateStatus::Error => "error",
    }
}

fn gate_status_from_str(s: &str) -> Result<GateStatus, AppError> {
    match s {
        "pass" => Ok(GateStatus::Pass),
        "warning" => Ok(GateStatus::Warning),
        "error" => Ok(GateStatus::Error),
        other => Err(AppError::Storage(format!("unknown gate_status '{other}'"))),
    }
}

fn map_project_row(row: &PgRow) -> Result<Project, AppError> {
    let id: Uuid = row.try_get("id").map_err(db_err)?;
    let name: String = row.try_get("name").map_err(db_err)?;
    let host_raw: String = row.try_get("allowed_host").map_err(db_err)?;
    let locales_raw: Vec<String> = row.try_get("locales").map_err(db_err)?;
    let def_locale_raw: String = row.try_get("default_locale").map_err(db_err)?;
    let api_key_hash: String = row.try_get("api_key_hash").map_err(db_err)?;
    let hmac_bytes: Vec<u8> = row.try_get("hmac_secret_enc").map_err(db_err)?;
    let conn_raw: String = row.try_get("connector_type").map_err(db_err)?;
    let connector_webhook_url: Option<String> =
        row.try_get("connector_webhook_url").map_err(db_err)?;
    let created_at: OffsetDateTime = row.try_get("created_at").map_err(db_err)?;

    let allowed_host = AllowedHost::try_new(host_raw)
        .map_err(|e| AppError::Storage(format!("corrupt allowed_host in DB: {e}")))?;
    let default_locale = LocaleCode::try_new(def_locale_raw)
        .map_err(|e| AppError::Storage(format!("corrupt default_locale in DB: {e}")))?;
    let locales = locales_raw
        .into_iter()
        .map(|l| {
            LocaleCode::try_new(l)
                .map_err(|e| AppError::Storage(format!("corrupt locale in DB: {e}")))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let connector_type = ConnectorType::from_db(&conn_raw)
        .ok_or_else(|| AppError::Storage(format!("unknown connector_type '{conn_raw}'")))?;
    let hmac_secret = String::from_utf8(hmac_bytes)
        .map_err(|e| AppError::Storage(format!("invalid UTF-8 hmac secret: {e}")))?;

    Ok(Project {
        id: ProjectId(id),
        name,
        allowed_host,
        locales,
        default_locale,
        api_key_hash,
        hmac_secret,
        connector_type,
        connector_webhook_url,
        created_at,
    })
}

fn map_snapshot_row(row: &PgRow) -> Result<SnapshotRecord, AppError> {
    let id: Uuid = row.try_get("id").map_err(db_err)?;
    let project_id: Uuid = row.try_get("project_id").map_err(db_err)?;
    let entity_id: Uuid = row.try_get("entity_id").map_err(db_err)?;
    let version: i32 = row.try_get("version").map_err(db_err)?;
    let compiled_jsonld: Value = row.try_get("compiled_jsonld").map_err(db_err)?;
    let rendered_script: String = row.try_get("rendered_script").map_err(db_err)?;
    let sha256: String = row.try_get("sha256").map_err(db_err)?;
    let gate_status_raw: String = row.try_get("gate_status").map_err(db_err)?;
    let gate_report: Value = row.try_get("gate_report").map_err(db_err)?;
    let created_at: OffsetDateTime = row.try_get("created_at").map_err(db_err)?;

    Ok(SnapshotRecord {
        id: SnapshotId(id),
        project_id: ProjectId(project_id),
        entity_id: EntityId(entity_id),
        version,
        compiled_jsonld,
        rendered_script,
        sha256,
        gate_status: gate_status_from_str(&gate_status_raw)?,
        gate_report,
        created_at,
    })
}

impl WorkspaceStore for PgStore {
    fn create_project(&self, project: Project) -> BoxFuture<'_, Result<Project, AppError>> {
        Box::pin(async move {
            let locales: Vec<String> = project
                .locales
                .iter()
                .map(|l| l.as_ref().to_string())
                .collect();
            let row = sqlx::query(
                r#"
                INSERT INTO projects (id, name, allowed_host, locales, default_locale, api_key_hash, hmac_secret_enc, connector_type, connector_webhook_url, created_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                RETURNING id, name, allowed_host, locales, default_locale, api_key_hash, hmac_secret_enc, connector_type, connector_webhook_url, created_at
                "#,
            )
            .bind(project.id.0)
            .bind(&project.name)
            .bind(project.allowed_host.as_ref())
            .bind(&locales)
            .bind(project.default_locale.as_ref())
            .bind(&project.api_key_hash)
            .bind(project.hmac_secret.as_bytes())
            .bind(project.connector_type.as_str())
            .bind(&project.connector_webhook_url)
            .bind(project.created_at)
            .fetch_one(&self.pool)
            .await
            .map_err(db_err)?;

            map_project_row(&row)
        })
    }

    fn list_projects(&self) -> BoxFuture<'_, Result<Vec<Project>, AppError>> {
        Box::pin(async move {
            let rows = sqlx::query(
                "SELECT id, name, allowed_host, locales, default_locale, api_key_hash, hmac_secret_enc, connector_type, connector_webhook_url, created_at FROM projects ORDER BY created_at DESC",
            )
            .fetch_all(&self.pool)
            .await
            .map_err(db_err)?;

            rows.iter().map(map_project_row).collect()
        })
    }

    fn get_project(&self, id: ProjectId) -> BoxFuture<'_, Result<Option<Project>, AppError>> {
        Box::pin(async move {
            let row = sqlx::query(
                "SELECT id, name, allowed_host, locales, default_locale, api_key_hash, hmac_secret_enc, connector_type, connector_webhook_url, created_at FROM projects WHERE id = $1",
            )
            .bind(id.0)
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?;

            row.as_ref().map(map_project_row).transpose()
        })
    }

    fn upsert_global(
        &self,
        global: ProjectGlobal,
    ) -> BoxFuture<'_, Result<ProjectGlobal, AppError>> {
        Box::pin(async move {
            let graph_val = serde_json::to_value(&global.graph_ir)
                .map_err(|e| AppError::Storage(e.to_string()))?;
            let vars_val = Value::Object(global.variables.clone());

            sqlx::query(
                r#"
                INSERT INTO project_globals (project_id, locale, graph_ir, variables, version, updated_at)
                VALUES ($1, $2, $3, $4, $5, $6)
                ON CONFLICT (project_id, locale)
                DO UPDATE SET graph_ir = EXCLUDED.graph_ir, variables = EXCLUDED.variables, version = EXCLUDED.version, updated_at = EXCLUDED.updated_at
                "#,
            )
            .bind(global.project_id.0)
            .bind(global.locale.as_ref())
            .bind(graph_val)
            .bind(vars_val)
            .bind(global.version)
            .bind(global.updated_at)
            .execute(&self.pool)
            .await
            .map_err(db_err)?;

            Ok(global)
        })
    }

    fn get_global(
        &self,
        project_id: ProjectId,
        locale: &str,
    ) -> BoxFuture<'_, Result<Option<ProjectGlobal>, AppError>> {
        let locale_owned = locale.to_string();
        Box::pin(async move {
            let row = sqlx::query(
                "SELECT project_id, locale, graph_ir, variables, version, updated_at FROM project_globals WHERE project_id = $1 AND locale = $2",
            )
            .bind(project_id.0)
            .bind(&locale_owned)
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?;

            let Some(row) = row else {
                return Ok(None);
            };
            let graph_val: Value = row.try_get("graph_ir").map_err(db_err)?;
            let vars_val: Value = row.try_get("variables").map_err(db_err)?;
            let graph_ir: GraphDocument =
                serde_json::from_value(graph_val).map_err(|e| AppError::Storage(e.to_string()))?;
            let variables: Map<String, Value> = vars_val.as_object().cloned().unwrap_or_default();
            let loc_raw: String = row.try_get("locale").map_err(db_err)?;
            let locale_code =
                LocaleCode::try_new(loc_raw).map_err(|e| AppError::Storage(e.to_string()))?;

            Ok(Some(ProjectGlobal {
                project_id,
                locale: locale_code,
                graph_ir,
                variables,
                version: row.try_get("version").map_err(db_err)?,
                updated_at: row.try_get("updated_at").map_err(db_err)?,
            }))
        })
    }

    fn create_template(
        &self,
        tpl: TemplateRecord,
    ) -> BoxFuture<'_, Result<TemplateRecord, AppError>> {
        Box::pin(async move {
            let graph_val = serde_json::to_value(&tpl.graph_ir)
                .map_err(|e| AppError::Storage(e.to_string()))?;
            sqlx::query(
                r#"
                INSERT INTO templates (id, project_id, name, match_rules, priority, graph_ir, version, updated_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                "#,
            )
            .bind(tpl.id.0)
            .bind(tpl.project_id.0)
            .bind(&tpl.name)
            .bind(&tpl.match_rules)
            .bind(tpl.priority)
            .bind(graph_val)
            .bind(tpl.version)
            .bind(tpl.updated_at)
            .execute(&self.pool)
            .await
            .map_err(db_err)?;

            Ok(tpl)
        })
    }

    fn list_templates(
        &self,
        project_id: ProjectId,
    ) -> BoxFuture<'_, Result<Vec<TemplateRecord>, AppError>> {
        Box::pin(async move {
            let rows = sqlx::query(
                "SELECT id, project_id, name, match_rules, priority, graph_ir, version, updated_at FROM templates WHERE project_id = $1 ORDER BY priority DESC",
            )
            .bind(project_id.0)
            .fetch_all(&self.pool)
            .await
            .map_err(db_err)?;

            let mut out = Vec::with_capacity(rows.len());
            for row in rows {
                let graph_val: Value = row.try_get("graph_ir").map_err(db_err)?;
                let graph_ir: GraphDocument = serde_json::from_value(graph_val)
                    .map_err(|e| AppError::Storage(e.to_string()))?;
                out.push(TemplateRecord {
                    id: TemplateId(row.try_get("id").map_err(db_err)?),
                    project_id: ProjectId(row.try_get("project_id").map_err(db_err)?),
                    name: row.try_get("name").map_err(db_err)?,
                    match_rules: row.try_get("match_rules").map_err(db_err)?,
                    priority: row.try_get("priority").map_err(db_err)?,
                    graph_ir,
                    version: row.try_get("version").map_err(db_err)?,
                    updated_at: row.try_get("updated_at").map_err(db_err)?,
                });
            }
            Ok(out)
        })
    }

    fn upsert_entity(&self, entity: UrlEntity) -> BoxFuture<'_, Result<UrlEntity, AppError>> {
        Box::pin(async move {
            let vars_val = Value::Object(entity.variables_mirror.clone());
            sqlx::query(
                r#"
                INSERT INTO url_entities (id, project_id, source_id, canonical_url, entity_type, locale, is_paginated, variables_mirror, updated_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                ON CONFLICT (project_id, source_id)
                DO UPDATE SET canonical_url = EXCLUDED.canonical_url, entity_type = EXCLUDED.entity_type, locale = EXCLUDED.locale, is_paginated = EXCLUDED.is_paginated, variables_mirror = EXCLUDED.variables_mirror, updated_at = EXCLUDED.updated_at
                "#,
            )
            .bind(entity.id.0)
            .bind(entity.project_id.0)
            .bind(&entity.source_id)
            .bind(&entity.canonical_url)
            .bind(&entity.entity_type)
            .bind(entity.locale.as_ref())
            .bind(entity.is_paginated)
            .bind(vars_val)
            .bind(entity.updated_at)
            .execute(&self.pool)
            .await
            .map_err(db_err)?;

            Ok(entity)
        })
    }

    fn list_entities(
        &self,
        project_id: ProjectId,
    ) -> BoxFuture<'_, Result<Vec<UrlEntity>, AppError>> {
        Box::pin(async move {
            let rows = sqlx::query(
                "SELECT id, project_id, source_id, canonical_url, entity_type, locale, is_paginated, variables_mirror, updated_at FROM url_entities WHERE project_id = $1 ORDER BY updated_at DESC",
            )
            .bind(project_id.0)
            .fetch_all(&self.pool)
            .await
            .map_err(db_err)?;

            let mut out = Vec::with_capacity(rows.len());
            for row in rows {
                let loc_raw: String = row.try_get("locale").map_err(db_err)?;
                let locale =
                    LocaleCode::try_new(loc_raw).map_err(|e| AppError::Storage(e.to_string()))?;
                let vars_val: Value = row.try_get("variables_mirror").map_err(db_err)?;
                out.push(UrlEntity {
                    id: EntityId(row.try_get("id").map_err(db_err)?),
                    project_id: ProjectId(row.try_get("project_id").map_err(db_err)?),
                    source_id: row.try_get("source_id").map_err(db_err)?,
                    canonical_url: row.try_get("canonical_url").map_err(db_err)?,
                    entity_type: row.try_get("entity_type").map_err(db_err)?,
                    locale,
                    is_paginated: row.try_get("is_paginated").map_err(db_err)?,
                    variables_mirror: vars_val.as_object().cloned().unwrap_or_default(),
                    updated_at: row.try_get("updated_at").map_err(db_err)?,
                });
            }
            Ok(out)
        })
    }

    fn get_entity(&self, id: EntityId) -> BoxFuture<'_, Result<Option<UrlEntity>, AppError>> {
        Box::pin(async move {
            let row = sqlx::query(
                "SELECT id, project_id, source_id, canonical_url, entity_type, locale, is_paginated, variables_mirror, updated_at FROM url_entities WHERE id = $1",
            )
            .bind(id.0)
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?;

            let Some(row) = row else {
                return Ok(None);
            };
            let loc_raw: String = row.try_get("locale").map_err(db_err)?;
            let locale =
                LocaleCode::try_new(loc_raw).map_err(|e| AppError::Storage(e.to_string()))?;
            let vars_val: Value = row.try_get("variables_mirror").map_err(db_err)?;
            Ok(Some(UrlEntity {
                id: EntityId(row.try_get("id").map_err(db_err)?),
                project_id: ProjectId(row.try_get("project_id").map_err(db_err)?),
                source_id: row.try_get("source_id").map_err(db_err)?,
                canonical_url: row.try_get("canonical_url").map_err(db_err)?,
                entity_type: row.try_get("entity_type").map_err(db_err)?,
                locale,
                is_paginated: row.try_get("is_paginated").map_err(db_err)?,
                variables_mirror: vars_val.as_object().cloned().unwrap_or_default(),
                updated_at: row.try_get("updated_at").map_err(db_err)?,
            }))
        })
    }

    fn upsert_override(&self, ov: UrlOverride) -> BoxFuture<'_, Result<UrlOverride, AppError>> {
        Box::pin(async move {
            let ov_val = serde_json::to_value(&ov.override_ir)
                .map_err(|e| AppError::Storage(e.to_string()))?;
            sqlx::query(
                r#"
                INSERT INTO url_overrides (entity_id, override_ir, version, updated_at)
                VALUES ($1, $2, $3, $4)
                ON CONFLICT (entity_id)
                DO UPDATE SET override_ir = EXCLUDED.override_ir, version = EXCLUDED.version, updated_at = EXCLUDED.updated_at
                "#,
            )
            .bind(ov.entity_id.0)
            .bind(ov_val)
            .bind(ov.version)
            .bind(ov.updated_at)
            .execute(&self.pool)
            .await
            .map_err(db_err)?;

            Ok(ov)
        })
    }

    fn get_override(
        &self,
        entity_id: EntityId,
    ) -> BoxFuture<'_, Result<Option<UrlOverride>, AppError>> {
        Box::pin(async move {
            let row = sqlx::query(
                "SELECT entity_id, override_ir, version, updated_at FROM url_overrides WHERE entity_id = $1",
            )
            .bind(entity_id.0)
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?;

            let Some(row) = row else {
                return Ok(None);
            };
            let ov_val: Value = row.try_get("override_ir").map_err(db_err)?;
            let override_ir: GraphDocument =
                serde_json::from_value(ov_val).map_err(|e| AppError::Storage(e.to_string()))?;
            Ok(Some(UrlOverride {
                entity_id,
                override_ir,
                version: row.try_get("version").map_err(db_err)?,
                updated_at: row.try_get("updated_at").map_err(db_err)?,
            }))
        })
    }

    fn next_snapshot_version(&self, entity_id: EntityId) -> BoxFuture<'_, Result<i32, AppError>> {
        Box::pin(async move {
            let row = sqlx::query(
                "SELECT COALESCE(MAX(version), 0) AS max_v FROM snapshots WHERE entity_id = $1",
            )
            .bind(entity_id.0)
            .fetch_one(&self.pool)
            .await
            .map_err(db_err)?;
            let max_v: i32 = row.try_get("max_v").map_err(db_err)?;
            Ok(max_v + 1)
        })
    }

    fn save_snapshot(
        &self,
        snapshot: SnapshotRecord,
        promote_lkg: bool,
    ) -> BoxFuture<'_, Result<SnapshotRecord, AppError>> {
        Box::pin(async move {
            let mut tx = self.pool.begin().await.map_err(db_err)?;

            sqlx::query(
                r#"
                INSERT INTO snapshots (id, project_id, entity_id, version, compiled_jsonld, rendered_script, sha256, gate_status, gate_report, created_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                "#,
            )
            .bind(snapshot.id.0)
            .bind(snapshot.project_id.0)
            .bind(snapshot.entity_id.0)
            .bind(snapshot.version)
            .bind(&snapshot.compiled_jsonld)
            .bind(&snapshot.rendered_script)
            .bind(&snapshot.sha256)
            .bind(gate_status_to_str(snapshot.gate_status))
            .bind(&snapshot.gate_report)
            .bind(snapshot.created_at)
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;

            if promote_lkg {
                sqlx::query(
                    r#"
                    INSERT INTO lkg_pointers (entity_id, snapshot_id, updated_at)
                    VALUES ($1, $2, now())
                    ON CONFLICT (entity_id)
                    DO UPDATE SET snapshot_id = EXCLUDED.snapshot_id, updated_at = now()
                    "#,
                )
                .bind(snapshot.entity_id.0)
                .bind(snapshot.id.0)
                .execute(&mut *tx)
                .await
                .map_err(db_err)?;
            }

            tx.commit().await.map_err(db_err)?;
            Ok(snapshot)
        })
    }

    fn list_snapshots(
        &self,
        entity_id: EntityId,
    ) -> BoxFuture<'_, Result<Vec<SnapshotRecord>, AppError>> {
        Box::pin(async move {
            let rows = sqlx::query(
                "SELECT id, project_id, entity_id, version, compiled_jsonld, rendered_script, sha256, gate_status, gate_report, created_at FROM snapshots WHERE entity_id = $1 ORDER BY version DESC",
            )
            .bind(entity_id.0)
            .fetch_all(&self.pool)
            .await
            .map_err(db_err)?;

            rows.iter().map(map_snapshot_row).collect()
        })
    }

    fn get_snapshot_by_id(
        &self,
        snapshot_id: SnapshotId,
    ) -> BoxFuture<'_, Result<Option<SnapshotRecord>, AppError>> {
        Box::pin(async move {
            let row = sqlx::query(
                "SELECT id, project_id, entity_id, version, compiled_jsonld, rendered_script, sha256, gate_status, gate_report, created_at FROM snapshots WHERE id = $1",
            )
            .bind(snapshot_id.0)
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?;

            row.as_ref().map(map_snapshot_row).transpose()
        })
    }

    fn get_snapshot_by_version(
        &self,
        entity_id: EntityId,
        version: i32,
    ) -> BoxFuture<'_, Result<Option<SnapshotRecord>, AppError>> {
        Box::pin(async move {
            let row = sqlx::query(
                "SELECT id, project_id, entity_id, version, compiled_jsonld, rendered_script, sha256, gate_status, gate_report, created_at FROM snapshots WHERE entity_id = $1 AND version = $2",
            )
            .bind(entity_id.0)
            .bind(version)
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?;

            row.as_ref().map(map_snapshot_row).transpose()
        })
    }

    fn get_lkg_snapshot(
        &self,
        entity_id: EntityId,
    ) -> BoxFuture<'_, Result<Option<SnapshotRecord>, AppError>> {
        Box::pin(async move {
            let row = sqlx::query(
                r#"
                SELECT s.id, s.project_id, s.entity_id, s.version, s.compiled_jsonld, s.rendered_script, s.sha256, s.gate_status, s.gate_report, s.created_at
                FROM lkg_pointers l
                JOIN snapshots s ON s.id = l.snapshot_id
                WHERE l.entity_id = $1
                "#,
            )
            .bind(entity_id.0)
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?;

            row.as_ref().map(map_snapshot_row).transpose()
        })
    }

    fn set_lkg_pointer(
        &self,
        entity_id: EntityId,
        snapshot_id: SnapshotId,
    ) -> BoxFuture<'_, Result<(), AppError>> {
        Box::pin(async move {
            sqlx::query(
                r#"
                INSERT INTO lkg_pointers (entity_id, snapshot_id, updated_at)
                VALUES ($1, $2, now())
                ON CONFLICT (entity_id)
                DO UPDATE SET snapshot_id = EXCLUDED.snapshot_id, updated_at = now()
                "#,
            )
            .bind(entity_id.0)
            .bind(snapshot_id.0)
            .execute(&self.pool)
            .await
            .map_err(db_err)?;

            Ok(())
        })
    }

    fn upsert_discovery(
        &self,
        project_id: ProjectId,
        discovery: ConnectorDiscovery,
    ) -> BoxFuture<'_, Result<ConnectorDiscovery, AppError>> {
        Box::pin(async move {
            let discovery_val =
                serde_json::to_value(&discovery).map_err(|e| AppError::Storage(e.to_string()))?;
            sqlx::query(
                r#"
                UPDATE projects
                SET connector_discovery = $2, updated_at = now()
                WHERE id = $1
                "#,
            )
            .bind(project_id.0)
            .bind(discovery_val)
            .execute(&self.pool)
            .await
            .map_err(db_err)?;

            Ok(discovery)
        })
    }

    fn get_discovery(
        &self,
        project_id: ProjectId,
    ) -> BoxFuture<'_, Result<Option<ConnectorDiscovery>, AppError>> {
        Box::pin(async move {
            let row = sqlx::query("SELECT connector_discovery FROM projects WHERE id = $1")
                .bind(project_id.0)
                .fetch_optional(&self.pool)
                .await
                .map_err(db_err)?;

            let Some(row) = row else {
                return Ok(None);
            };
            let val: Option<Value> = row.try_get("connector_discovery").map_err(db_err)?;
            val.map(|v| {
                serde_json::from_value::<ConnectorDiscovery>(v)
                    .map_err(|e| AppError::Storage(e.to_string()))
            })
            .transpose()
        })
    }

    fn set_connector_webhook_url(
        &self,
        project_id: ProjectId,
        url: Option<String>,
    ) -> BoxFuture<'_, Result<(), AppError>> {
        Box::pin(async move {
            sqlx::query(
                r#"
                UPDATE projects
                SET connector_webhook_url = $2, updated_at = now()
                WHERE id = $1
                "#,
            )
            .bind(project_id.0)
            .bind(url)
            .execute(&self.pool)
            .await
            .map_err(db_err)?;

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
            let row = sqlx::query(
                r#"
                UPDATE projects
                SET api_key_hash = $2, hmac_secret_enc = $3, updated_at = now()
                WHERE id = $1
                RETURNING id, name, allowed_host, locales, default_locale, api_key_hash, hmac_secret_enc, connector_type, connector_webhook_url, created_at
                "#,
            )
            .bind(project_id.0)
            .bind(&api_key_hash)
            .bind(hmac_secret.as_bytes())
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?
            .ok_or_else(|| AppError::NotFound(format!("project {}", project_id.0)))?;

            map_project_row(&row)
        })
    }
}
