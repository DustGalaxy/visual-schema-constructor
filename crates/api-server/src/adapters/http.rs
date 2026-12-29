use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;
use tower_http::cors::CorsLayer;
use uuid::Uuid;

use crate::adapters::dev_trace::{trace_http_middleware, DevTraceStore};
use crate::application::{
    AppError, AppService, ConnectorDiscoveryInput, ConnectorIngestRequest, CreateProjectInput,
    CreateTemplateInput, UpsertEntityInput, UpsertGlobalInput, UpsertOverrideInput, WorkspaceStore,
};
use crate::domain::{EntityId, ProjectId, SnapshotId};

struct ApiError(AppError);

impl From<AppError> for ApiError {
    fn from(err: AppError) -> Self {
        Self(err)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match &self.0 {
            AppError::NotFound(_) => StatusCode::NOT_FOUND,
            AppError::Validation(_) | AppError::Core(_) => StatusCode::BAD_REQUEST,
            AppError::Unauthorized(_) => StatusCode::UNAUTHORIZED,
            AppError::Forbidden(_) => StatusCode::FORBIDDEN,
            AppError::Conflict(_) => StatusCode::CONFLICT,
            AppError::Storage(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Json(json!({ "error": self.0.to_string() }))).into_response()
    }
}

#[derive(Deserialize)]
pub struct DiffQuery {
    pub from_version: i32,
    pub to_version: i32,
}

#[derive(Deserialize)]
pub struct RollbackInput {
    pub snapshot_id: Uuid,
}

#[derive(Deserialize)]
pub struct SnapshotPullQuery {
    pub source_id: Option<String>,
}

struct ConnectorAuthHeaders {
    api_key: String,
    host: String,
    timestamp: i64,
    signature: String,
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Result<&'a str, AppError> {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::Unauthorized(format!("missing or invalid header '{name}'")))
}

fn extract_connector_auth(headers: &HeaderMap) -> Result<ConnectorAuthHeaders, AppError> {
    let auth_raw = header_str(headers, "authorization")?;
    let api_key = auth_raw
        .strip_prefix("Bearer ")
        .or_else(|| auth_raw.strip_prefix("bearer "))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::Unauthorized("invalid Bearer authorization header".to_string()))?
        .to_string();

    let host = header_str(headers, "x-schemaops-host")?.to_string();
    let ts_str = header_str(headers, "x-schemaops-timestamp")?;
    let timestamp = ts_str
        .parse::<i64>()
        .map_err(|_| AppError::Unauthorized("invalid x-schemaops-timestamp header".to_string()))?;
    let signature = header_str(headers, "x-schemaops-signature")?.to_string();

    Ok(ConnectorAuthHeaders {
        api_key,
        host,
        timestamp,
        signature,
    })
}

pub struct RouterConfig {
    pub dev_mode: bool,
    pub storage_engine: String,
    pub trace_store: Option<DevTraceStore>,
}

impl Default for RouterConfig {
    fn default() -> Self {
        Self {
            dev_mode: true,
            storage_engine: "in_memory".to_string(),
            trace_store: None,
        }
    }
}

pub fn build_router<S: WorkspaceStore + 'static>(service: Arc<AppService<S>>) -> Router {
    build_router_with_config(service, RouterConfig::default())
}

pub fn build_router_with_config<S: WorkspaceStore + 'static>(
    service: Arc<AppService<S>>,
    config: RouterConfig,
) -> Router {
    let mut router = Router::new()
        .route("/health", get(health))
        .route(
            "/api/v1/projects",
            post(create_project::<S>).get(list_projects::<S>),
        )
        .route(
            "/api/v1/projects/{project_id}/rotate-credentials",
            post(rotate_project_credentials::<S>),
        )
        .route(
            "/api/v1/projects/{project_id}/globals/{locale}",
            put(upsert_global::<S>).get(get_global::<S>),
        )
        .route(
            "/api/v1/projects/{project_id}/templates",
            post(create_template::<S>).get(list_templates::<S>),
        )
        .route(
            "/api/v1/projects/{project_id}/entities",
            put(upsert_entity::<S>).get(list_entities::<S>),
        )
        .route(
            "/api/v1/projects/{project_id}/entities/{entity_id}/override",
            put(upsert_override::<S>).get(get_override::<S>),
        )
        .route(
            "/api/v1/projects/{project_id}/entities/{entity_id}/publish",
            post(publish_entity::<S>),
        )
        .route(
            "/api/v1/projects/{project_id}/entities/{entity_id}/snapshots",
            get(list_snapshots::<S>),
        )
        .route(
            "/api/v1/projects/{project_id}/entities/{entity_id}/diff",
            get(diff_snapshots::<S>),
        )
        .route(
            "/api/v1/projects/{project_id}/entities/{entity_id}/rollback",
            post(rollback_entity::<S>),
        )
        .route(
            "/api/v1/projects/{project_id}/discovery",
            get(get_discovery::<S>),
        )
        .route(
            "/api/v1/connector/projects/{project_id}/discovery",
            post(connector_discovery::<S>),
        )
        .route(
            "/api/v1/connector/projects/{project_id}/ingest",
            post(connector_ingest::<S>),
        )
        .route(
            "/api/v1/connector/projects/{project_id}/snapshots",
            get(connector_pull_snapshots::<S>),
        )
        .with_state(service.clone());

    if config.dev_mode {
        let trace_store = config
            .trace_store
            .unwrap_or_else(|| DevTraceStore::new(200));
        let traces_router = Router::new()
            .route(
                "/api/v1/dev/traces",
                get(dev_list_traces).delete(dev_clear_traces),
            )
            .with_state(trace_store.clone());
        let db_router = Router::new()
            .route("/api/v1/dev/db", get(dev_db_overview::<S>))
            .with_state((service, config.storage_engine));

        router =
            router
                .merge(traces_router)
                .merge(db_router)
                .layer(middleware::from_fn_with_state(
                    trace_store,
                    trace_http_middleware,
                ));
    }

    router.layer(CorsLayer::permissive())
}

async fn health() -> impl IntoResponse {
    Json(json!({ "status": "ok" }))
}

async fn create_project<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Json(input): Json<CreateProjectInput>,
) -> Result<impl IntoResponse, ApiError> {
    let created = svc.create_project(input).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn list_projects<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
) -> Result<impl IntoResponse, ApiError> {
    let list = svc.list_projects().await?;
    Ok(Json(list))
}

async fn rotate_project_credentials<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path(project_id): Path<Uuid>,
) -> Result<impl IntoResponse, ApiError> {
    let rotated = svc
        .rotate_project_credentials(ProjectId(project_id))
        .await?;
    Ok(Json(rotated))
}

async fn upsert_global<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path((project_id, locale)): Path<(Uuid, String)>,
    Json(input): Json<UpsertGlobalInput>,
) -> Result<impl IntoResponse, ApiError> {
    let saved = svc
        .upsert_global(ProjectId(project_id), &locale, input)
        .await?;
    Ok(Json(saved))
}

async fn get_global<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path((project_id, locale)): Path<(Uuid, String)>,
) -> Result<impl IntoResponse, ApiError> {
    let global = svc.get_global(ProjectId(project_id), &locale).await?;
    Ok(Json(global))
}

async fn create_template<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path(project_id): Path<Uuid>,
    Json(input): Json<CreateTemplateInput>,
) -> Result<impl IntoResponse, ApiError> {
    let saved = svc.create_template(ProjectId(project_id), input).await?;
    Ok((StatusCode::CREATED, Json(saved)))
}

async fn list_templates<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path(project_id): Path<Uuid>,
) -> Result<impl IntoResponse, ApiError> {
    let list = svc.list_templates(ProjectId(project_id)).await?;
    Ok(Json(list))
}

async fn upsert_entity<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path(project_id): Path<Uuid>,
    Json(input): Json<UpsertEntityInput>,
) -> Result<impl IntoResponse, ApiError> {
    let saved = svc.upsert_entity(ProjectId(project_id), input).await?;
    Ok(Json(saved))
}

async fn list_entities<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path(project_id): Path<Uuid>,
) -> Result<impl IntoResponse, ApiError> {
    let list = svc.list_entities(ProjectId(project_id)).await?;
    Ok(Json(list))
}

async fn upsert_override<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path((project_id, entity_id)): Path<(Uuid, Uuid)>,
    Json(input): Json<UpsertOverrideInput>,
) -> Result<impl IntoResponse, ApiError> {
    let saved = svc
        .upsert_override(ProjectId(project_id), EntityId(entity_id), input)
        .await?;
    Ok(Json(saved))
}

async fn get_override<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path((project_id, entity_id)): Path<(Uuid, Uuid)>,
) -> Result<impl IntoResponse, ApiError> {
    let ov = svc
        .get_override(ProjectId(project_id), EntityId(entity_id))
        .await?;
    Ok(Json(ov))
}

async fn publish_entity<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path((project_id, entity_id)): Path<(Uuid, Uuid)>,
) -> Result<impl IntoResponse, ApiError> {
    let res = svc
        .publish_entity(ProjectId(project_id), EntityId(entity_id))
        .await?;
    Ok(Json(res))
}

async fn list_snapshots<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path((project_id, entity_id)): Path<(Uuid, Uuid)>,
) -> Result<impl IntoResponse, ApiError> {
    let list = svc
        .list_snapshots(ProjectId(project_id), EntityId(entity_id))
        .await?;
    Ok(Json(list))
}

async fn diff_snapshots<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path((project_id, entity_id)): Path<(Uuid, Uuid)>,
    Query(query): Query<DiffQuery>,
) -> Result<impl IntoResponse, ApiError> {
    let diff = svc
        .diff_snapshots(
            ProjectId(project_id),
            EntityId(entity_id),
            query.from_version,
            query.to_version,
        )
        .await?;
    Ok(Json(diff))
}

async fn rollback_entity<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path((project_id, entity_id)): Path<(Uuid, Uuid)>,
    Json(input): Json<RollbackInput>,
) -> Result<impl IntoResponse, ApiError> {
    let restored = svc
        .rollback_entity(
            ProjectId(project_id),
            EntityId(entity_id),
            SnapshotId(input.snapshot_id),
        )
        .await?;
    Ok(Json(restored))
}

async fn get_discovery<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path(project_id): Path<Uuid>,
) -> Result<impl IntoResponse, ApiError> {
    let discovery = svc.get_connector_discovery(ProjectId(project_id)).await?;
    Ok(Json(discovery))
}

async fn connector_discovery<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path(project_id): Path<Uuid>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<impl IntoResponse, ApiError> {
    let auth = extract_connector_auth(&headers)?;
    svc.authenticate_connector(
        ProjectId(project_id),
        &auth.api_key,
        &auth.host,
        auth.timestamp,
        &auth.signature,
        &body,
    )
    .await?;

    let input: ConnectorDiscoveryInput = serde_json::from_slice(&body)
        .map_err(|e| AppError::Validation(format!("invalid discovery JSON: {e}")))?;
    let saved = svc
        .record_connector_discovery(ProjectId(project_id), input)
        .await?;
    Ok(Json(saved))
}

async fn connector_ingest<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path(project_id): Path<Uuid>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<impl IntoResponse, ApiError> {
    let auth = extract_connector_auth(&headers)?;
    svc.authenticate_connector(
        ProjectId(project_id),
        &auth.api_key,
        &auth.host,
        auth.timestamp,
        &auth.signature,
        &body,
    )
    .await?;

    let input: ConnectorIngestRequest = serde_json::from_slice(&body)
        .map_err(|e| AppError::Validation(format!("invalid ingest JSON: {e}")))?;
    let res = svc
        .ingest_connector_batch(ProjectId(project_id), input)
        .await?;
    Ok(Json(res))
}

async fn connector_pull_snapshots<S: WorkspaceStore>(
    State(svc): State<Arc<AppService<S>>>,
    Path(project_id): Path<Uuid>,
    headers: HeaderMap,
    Query(query): Query<SnapshotPullQuery>,
) -> Result<impl IntoResponse, ApiError> {
    let auth = extract_connector_auth(&headers)?;
    svc.authenticate_connector(
        ProjectId(project_id),
        &auth.api_key,
        &auth.host,
        auth.timestamp,
        &auth.signature,
        b"",
    )
    .await?;

    let res = svc
        .pull_connector_snapshots(ProjectId(project_id), query.source_id.as_deref())
        .await?;
    Ok(Json(res))
}

async fn dev_list_traces(State(store): State<DevTraceStore>) -> impl IntoResponse {
    let traces = store.list_newest_first().await;
    Json(json!({ "traces": traces }))
}

async fn dev_clear_traces(State(store): State<DevTraceStore>) -> impl IntoResponse {
    store.clear().await;
    Json(json!({ "cleared": true }))
}

async fn dev_db_overview<S: WorkspaceStore>(
    State((svc, storage_engine)): State<(Arc<AppService<S>>, String)>,
) -> Result<impl IntoResponse, ApiError> {
    let overview = svc.dev_db_overview(&storage_engine).await?;
    Ok(Json(overview))
}
