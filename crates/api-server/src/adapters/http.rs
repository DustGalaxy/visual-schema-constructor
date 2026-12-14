use std::sync::Arc;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;
use tower_http::cors::CorsLayer;
use uuid::Uuid;

use crate::application::{
    AppError, AppService, CreateProjectInput, CreateTemplateInput, UpsertEntityInput,
    UpsertGlobalInput, UpsertOverrideInput, WorkspaceStore,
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

pub fn build_router<S: WorkspaceStore + 'static>(service: Arc<AppService<S>>) -> Router {
    Router::new()
        .route("/health", get(health))
        .route(
            "/api/v1/projects",
            post(create_project::<S>).get(list_projects::<S>),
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
            put(upsert_override::<S>),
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
        .layer(CorsLayer::permissive())
        .with_state(service)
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
