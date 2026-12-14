use std::sync::Arc;

use api_server::adapters::{http::build_router, memory::InMemoryStore};
use api_server::application::AppService;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use serde_json::{json, Value};
use tower::ServiceExt;

async fn send_json(
    app: &axum::Router,
    method: &str,
    uri: &str,
    body: Option<Value>,
) -> Result<(StatusCode, Value), Box<dyn std::error::Error>> {
    let mut builder = Request::builder().method(method).uri(uri);
    let req_body = if let Some(b) = body {
        builder = builder.header("content-type", "application/json");
        Body::from(serde_json::to_vec(&b)?)
    } else {
        Body::empty()
    };

    let response = app.clone().oneshot(builder.body(req_body)?).await?;
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX).await?;
    let val: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    Ok((status, val))
}

#[tokio::test]
async fn test_project_publish_lkg_fail_safe_diff_and_rollback() {
    let service = Arc::new(AppService::new(InMemoryStore::default()).unwrap());
    let app = build_router(service);

    // 1. Create project
    let (status, proj_res) = send_json(
        &app,
        "POST",
        "/api/v1/projects",
        Some(json!({
            "name": "Agency Shop",
            "allowed_host": "shop.example.com",
            "default_locale": "ru",
            "connector_type": "wordpress"
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::CREATED);
    let project_id = proj_res["project"]["id"].as_str().unwrap().to_string();
    assert!(proj_res["api_key"].as_str().unwrap().starts_with("sk_ops_"));

    // 2. Upsert Global (Organization)
    let (status, _) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/projects/{project_id}/globals/ru"),
        Some(json!({
            "graph_ir": {
                "ir_version": 1,
                "nodes": [{
                    "id": "node_org",
                    "@id": "https://shop.example.com/#organization",
                    "@type": "Organization",
                    "fields": {
                        "name": "Agency Commerce",
                        "url": "https://shop.example.com/"
                    }
                }]
            },
            "variables": {}
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);

    // 3. Create Template (Product)
    let (status, _) = send_json(
        &app,
        "POST",
        &format!("/api/v1/projects/{project_id}/templates"),
        Some(json!({
            "name": "Product Template",
            "match_rules": { "entity_type": "product" },
            "priority": 100,
            "graph_ir": {
                "ir_version": 1,
                "nodes": [{
                    "id": "node_product",
                    "@id": "{{page.url}}#product",
                    "@type": "Product",
                    "fields": {
                        "name": "{{wp.post_title}}",
                        "offers": {
                            "@type": "Offer",
                            "price": "{{wc.price}}",
                            "priceCurrency": "USD"
                        }
                    }
                }]
            }
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::CREATED);

    // 4. Upsert Entity with valid price = 450 -> Publish v1
    let (status, entity_res) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/projects/{project_id}/entities"),
        Some(json!({
            "source_id": "wp:post:142",
            "canonical_url": "https://shop.example.com/products/audit/",
            "entity_type": "product",
            "locale": "ru",
            "variables_mirror": {
                "page.url": "/products/audit/?utm_source=test",
                "wp.post_title": "SEO Audit",
                "wc.price": "450"
            }
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    let entity_id = entity_res["id"].as_str().unwrap().to_string();

    let (status, pub1) = send_json(
        &app,
        "POST",
        &format!("/api/v1/projects/{project_id}/entities/{entity_id}/publish"),
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(pub1["outcome"], "published");
    assert_eq!(pub1["snapshot"]["version"], 1);
    let snap1_id = pub1["snapshot"]["id"].as_str().unwrap().to_string();

    // 5. Update Entity with invalid price = 0 -> Publish blocked, LKG remains v1!
    let (status, _) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/projects/{project_id}/entities"),
        Some(json!({
            "source_id": "wp:post:142",
            "canonical_url": "https://shop.example.com/products/audit/",
            "entity_type": "product",
            "locale": "ru",
            "variables_mirror": {
                "page.url": "/products/audit/",
                "wp.post_title": "SEO Audit",
                "wc.price": "0"
            }
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);

    let (status, pub_blocked) = send_json(
        &app,
        "POST",
        &format!("/api/v1/projects/{project_id}/entities/{entity_id}/publish"),
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(pub_blocked["outcome"], "blocked_keep_lkg");
    assert_eq!(pub_blocked["active_lkg_version"], 1);

    // 6. Update Entity with valid price = 550 -> Publish v2
    let (status, _) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/projects/{project_id}/entities"),
        Some(json!({
            "source_id": "wp:post:142",
            "canonical_url": "https://shop.example.com/products/audit/",
            "entity_type": "product",
            "locale": "ru",
            "variables_mirror": {
                "page.url": "/products/audit/",
                "wp.post_title": "SEO Audit",
                "wc.price": "550"
            }
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);

    let (status, pub2) = send_json(
        &app,
        "POST",
        &format!("/api/v1/projects/{project_id}/entities/{entity_id}/publish"),
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(pub2["outcome"], "published");
    assert_eq!(pub2["snapshot"]["version"], 2);
    let snap2_id = pub2["snapshot"]["id"].as_str().unwrap().to_string();

    // 7. Diff v1 -> v2
    let (status, diff_res) = send_json(
        &app,
        "GET",
        &format!(
            "/api/v1/projects/{project_id}/entities/{entity_id}/diff?from_version=1&to_version=2"
        ),
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    let lines = diff_res["lines"].as_array().unwrap();
    assert!(lines
        .iter()
        .any(|l| l["kind"] == "removed" && l["text"].as_str().unwrap().contains("450")));
    assert!(lines
        .iter()
        .any(|l| l["kind"] == "added" && l["text"].as_str().unwrap().contains("550")));

    // 8. Check active LKG is v2, then rollback to v1
    let (status, snaps_before) = send_json(
        &app,
        "GET",
        &format!("/api/v1/projects/{project_id}/entities/{entity_id}/snapshots"),
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(snaps_before["active_lkg_snapshot_id"], snap2_id);

    let (status, rb_res) = send_json(
        &app,
        "POST",
        &format!("/api/v1/projects/{project_id}/entities/{entity_id}/rollback"),
        Some(json!({ "snapshot_id": snap1_id })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(rb_res["version"], 1);

    let (status, snaps_after) = send_json(
        &app,
        "GET",
        &format!("/api/v1/projects/{project_id}/entities/{entity_id}/snapshots"),
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(snaps_after["active_lkg_snapshot_id"], snap1_id);
}

#[tokio::test]
async fn test_rejects_invalid_allowed_host() {
    let service = Arc::new(AppService::new(InMemoryStore::default()).unwrap());
    let app = build_router(service);

    let (status, _) = send_json(
        &app,
        "POST",
        "/api/v1/projects",
        Some(json!({
            "name": "Bad Host Project",
            "allowed_host": "https://shop.example.com/path"
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::BAD_REQUEST);
}
