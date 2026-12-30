use std::sync::Arc;

use api_server::adapters::{http::build_router, memory::InMemoryStore};
use api_server::application::AppService;
use api_server::domain::sign_hmac_sha256;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use serde_json::{json, Value};
use time::OffsetDateTime;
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

    // 5. Update Entity with invalid negative price = -10 -> Publish blocked, LKG remains v1!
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
                "wc.price": "-10"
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

struct ConnectorCreds<'a> {
    api_key: &'a str,
    hmac_secret: &'a str,
    host: &'a str,
    timestamp: i64,
}

async fn send_connector_signed(
    app: &axum::Router,
    method: &str,
    uri: &str,
    creds: ConnectorCreds<'_>,
    body: Option<Value>,
) -> Result<(StatusCode, Value), Box<dyn std::error::Error>> {
    let raw_bytes = match body {
        Some(ref val) => serde_json::to_vec(val)?,
        None => Vec::new(),
    };
    let sig = sign_hmac_sha256(creds.hmac_secret, creds.timestamp, &raw_bytes)
        .map_err(std::io::Error::other)?;

    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("authorization", format!("Bearer {}", creds.api_key))
        .header("x-schemaops-host", creds.host)
        .header("x-schemaops-timestamp", creds.timestamp.to_string())
        .header("x-schemaops-signature", sig);

    if body.is_some() {
        builder = builder.header("content-type", "application/json");
    }

    let response = app
        .clone()
        .oneshot(builder.body(Body::from(raw_bytes))?)
        .await?;
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX).await?;
    let val: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    Ok((status, val))
}

#[tokio::test]
async fn test_wordpress_connector_auth_staging_guard_discovery_ingest_and_pull() {
    let service = Arc::new(AppService::new(InMemoryStore::default()).unwrap());
    let app = build_router(service);

    // 1. Create WordPress project
    let (status, proj_res) = send_json(
        &app,
        "POST",
        "/api/v1/projects",
        Some(json!({
            "name": "WP Shop",
            "allowed_host": "shop.example.com",
            "default_locale": "ru",
            "connector_type": "wordpress"
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::CREATED);
    let project_id = proj_res["project"]["id"].as_str().unwrap().to_string();
    let api_key = proj_res["api_key"].as_str().unwrap().to_string();
    let hmac_secret = proj_res["hmac_secret"].as_str().unwrap().to_string();

    // 2. Global + Product Template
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
                    "fields": { "name": "WP Shop", "url": "https://shop.example.com/" }
                }]
            },
            "variables": {}
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);

    let (status, _) = send_json(
        &app,
        "POST",
        &format!("/api/v1/projects/{project_id}/templates"),
        Some(json!({
            "name": "Product",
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

    let now_ts = OffsetDateTime::now_utc().unix_timestamp();

    // 3. Staging guard: staging.shop.example.com -> 403 Forbidden
    let (status, _) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/ingest"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: &hmac_secret,
            host: "staging.shop.example.com",
            timestamp: now_ts,
        },
        Some(json!({ "items": [] })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::FORBIDDEN);

    // 4. Wrong HMAC secret -> 401 Unauthorized
    let (status, _) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/ingest"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: "wrong_secret",
            host: "shop.example.com",
            timestamp: now_ts,
        },
        Some(json!({ "items": [] })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // 5. Expired timestamp -> 401 Unauthorized
    let (status, _) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/ingest"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: &hmac_secret,
            host: "shop.example.com",
            timestamp: now_ts - 400,
        },
        Some(json!({ "items": [] })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // 6. Wrong API key -> 401 Unauthorized
    let (status, _) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/ingest"),
        ConnectorCreds {
            api_key: "sk_ops_wrong",
            hmac_secret: &hmac_secret,
            host: "shop.example.com",
            timestamp: now_ts,
        },
        Some(json!({ "items": [] })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // 7. Signed Discovery -> 200 OK & readable via Control Plane GET
    let (status, disc_res) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/discovery"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: &hmac_secret,
            host: "shop.example.com",
            timestamp: now_ts,
        },
        Some(json!({
            "site_url": "https://shop.example.com",
            "wp_version": "6.7.1",
            "env_type": "production",
            "post_types": [
                { "slug": "product", "label": "Products", "has_archive": true }
            ],
            "taxonomies": [
                { "slug": "product_cat", "label": "Categories", "object_types": ["product"] }
            ],
            "fields": [
                { "key": "wc.price", "label": "Regular Price", "source": "woocommerce", "value_type": "number" }
            ]
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(disc_res["wp_version"], "6.7.1");

    let (status, cp_disc) = send_json(
        &app,
        "GET",
        &format!("/api/v1/projects/{project_id}/discovery"),
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(cp_disc["post_types"][0]["slug"], "product");

    // 8. Signed Ingest valid item -> published v1
    let (status, ingest_ok) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/ingest"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: &hmac_secret,
            host: "shop.example.com",
            timestamp: now_ts,
        },
        Some(json!({
            "items": [{
                "source_id": "wp:post:142",
                "canonical_url": "https://shop.example.com/products/audit/",
                "entity_type": "product",
                "locale": "ru",
                "fields": {
                    "page.url": "/products/audit/",
                    "wp.post_title": "SEO Audit Pro",
                    "wc.price": "450"
                }
            }]
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(ingest_ok["results"][0]["outcome"], "published");
    assert_eq!(ingest_ok["results"][0]["version"], 1);
    let script_v1 = ingest_ok["results"][0]["rendered_script"].as_str().unwrap();
    assert!(script_v1.contains("<script type=\"application/ld+json\">"));
    assert!(script_v1.contains("450"));

    // 9. Signed Ingest invalid negative price = -10 -> blocked_keep_lkg, still returns v1 LKG script
    let (status, ingest_blocked) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/ingest"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: &hmac_secret,
            host: "shop.example.com",
            timestamp: now_ts,
        },
        Some(json!({
            "items": [{
                "source_id": "wp:post:142",
                "canonical_url": "https://shop.example.com/products/audit/",
                "entity_type": "product",
                "locale": "ru",
                "fields": {
                    "page.url": "/products/audit/",
                    "wp.post_title": "SEO Audit Pro",
                    "wc.price": "-10"
                }
            }]
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(ingest_blocked["results"][0]["outcome"], "blocked_keep_lkg");
    assert_eq!(ingest_blocked["results"][0]["version"], 1);
    assert!(ingest_blocked["results"][0]["rendered_script"]
        .as_str()
        .unwrap()
        .contains("450"));

    // 10. Signed Pull Snapshots -> returns v1 LKG
    let (status, pull_res) = send_connector_signed(
        &app,
        "GET",
        &format!("/api/v1/connector/projects/{project_id}/snapshots?source_id=wp:post:142"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: &hmac_secret,
            host: "shop.example.com",
            timestamp: now_ts,
        },
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(pull_res["items"].as_array().unwrap().len(), 1);
    assert_eq!(pull_res["items"][0]["version"], 1);
}

#[tokio::test]
async fn test_dev_mode_traces_and_db_overview() {
    let service = Arc::new(AppService::new(InMemoryStore::default()).unwrap());
    let app = build_router(service);

    let (status, _) = send_json(
        &app,
        "POST",
        "/api/v1/projects",
        Some(json!({
            "name": "Dev Trace Project",
            "allowed_host": "dev.example.com",
            "connector_type": "wordpress"
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::CREATED);

    let (status, db_res) = send_json(&app, "GET", "/api/v1/dev/db", None)
        .await
        .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(db_res["storage_engine"], "in_memory");
    assert_eq!(db_res["counts"]["projects"], 1);

    let (status, traces_res) = send_json(&app, "GET", "/api/v1/dev/traces", None)
        .await
        .unwrap();
    assert_eq!(status, StatusCode::OK);
    let traces = traces_res["traces"].as_array().unwrap();
    assert_eq!(traces.len(), 1);
    assert_eq!(traces[0]["method"], "POST");
    assert_eq!(traces[0]["path"], "/api/v1/projects");
    assert_eq!(traces[0]["status"], 201);

    let (status, _) = send_json(&app, "DELETE", "/api/v1/dev/traces", None)
        .await
        .unwrap();
    assert_eq!(status, StatusCode::OK);

    let (status, traces_after) = send_json(&app, "GET", "/api/v1/dev/traces", None)
        .await
        .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(traces_after["traces"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn test_discovery_webhook_url_triggers_signed_push_on_publish() {
    use api_server::adapters::webhook_push::HttpWebhookDispatcher;
    use api_server::domain::verify_hmac_sha256;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let webhook_url = format!(
        "http://127.0.0.1:{}/?rest_route=/schema-ops/v1/webhook",
        addr.port()
    );

    let captured_task = tokio::spawn(async move {
        let (mut sock, _) = listener.accept().await.unwrap();
        let mut buf = vec![0u8; 8192];
        let n = sock.read(&mut buf).await.unwrap();
        let raw = String::from_utf8_lossy(&buf[..n]).to_string();
        sock.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 15\r\nConnection: close\r\n\r\n{\"status\":\"ok\"}")
            .await
            .unwrap();
        raw
    });

    let dispatcher = Arc::new(HttpWebhookDispatcher::new(None));
    let service =
        Arc::new(AppService::with_dispatcher(InMemoryStore::default(), dispatcher).unwrap());
    let app = build_router(service);

    let (status, proj_res) = send_json(
        &app,
        "POST",
        "/api/v1/projects",
        Some(json!({
            "name": "Webhook Push Test",
            "allowed_host": "127.0.0.1",
            "default_locale": "ru",
            "connector_type": "wordpress"
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::CREATED);
    let project_id = proj_res["project"]["id"].as_str().unwrap().to_string();
    let api_key = proj_res["api_key"].as_str().unwrap().to_string();
    let hmac_secret = proj_res["hmac_secret"].as_str().unwrap().to_string();

    let now_ts = OffsetDateTime::now_utc().unix_timestamp();
    let (status, _) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/discovery"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: &hmac_secret,
            host: "127.0.0.1",
            timestamp: now_ts,
        },
        Some(json!({
            "site_url": "http://127.0.0.1:8090/",
            "wp_version": "6.7",
            "env_type": "development",
            "webhook_url": webhook_url,
            "post_types": [],
            "taxonomies": [],
            "fields": []
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);

    let (status, _) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/projects/{project_id}/globals/ru"),
        Some(json!({
            "graph_ir": {
                "ir_version": 1,
                "nodes": [{
                    "id": "node_org",
                    "@id": "http://127.0.0.1/#organization",
                    "@type": "Organization",
                    "fields": { "name": "Demo", "url": "http://127.0.0.1/" }
                }]
            },
            "variables": {}
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);

    let (status, entity_res) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/projects/{project_id}/entities"),
        Some(json!({
            "source_id": "wp:post:1",
            "canonical_url": "http://127.0.0.1/?p=1",
            "entity_type": "post",
            "locale": "ru",
            "variables_mirror": {}
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    let entity_id = entity_res["id"].as_str().unwrap().to_string();

    let (status, pub_res) = send_json(
        &app,
        "POST",
        &format!("/api/v1/projects/{project_id}/entities/{entity_id}/publish"),
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(pub_res["webhook_delivery"]["attempted"], true);
    assert_eq!(pub_res["webhook_delivery"]["ok"], true);
    assert_eq!(pub_res["webhook_delivery"]["status"], 200);

    let raw_http = captured_task.await.unwrap();
    let (head, body) = raw_http.split_once("\r\n\r\n").unwrap();
    let mut ts_val: Option<i64> = None;
    let mut sig_val: Option<String> = None;
    for line in head.lines() {
        if let Some(v) = line.strip_prefix("X-SchemaOps-Timestamp: ") {
            ts_val = v.trim().parse().ok();
        }
        if let Some(v) = line.strip_prefix("X-SchemaOps-Signature: ") {
            sig_val = Some(v.trim().to_string());
        }
    }
    let ts = ts_val.unwrap();
    let sig = sig_val.unwrap();
    assert!(verify_hmac_sha256(
        &hmac_secret,
        ts,
        OffsetDateTime::now_utc().unix_timestamp(),
        body.as_bytes(),
        &sig
    ));
}

#[tokio::test]
async fn test_rotate_project_credentials_invalidates_old_and_activates_new() {
    let service = Arc::new(AppService::new(InMemoryStore::default()).unwrap());
    let app = build_router(service);

    let (status, proj_res) = send_json(
        &app,
        "POST",
        "/api/v1/projects",
        Some(json!({
            "name": "Rotate Creds Test",
            "allowed_host": "example.com",
            "connector_type": "wordpress"
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::CREATED);
    let project_id = proj_res["project"]["id"].as_str().unwrap().to_string();
    let old_key = proj_res["api_key"].as_str().unwrap().to_string();
    let old_secret = proj_res["hmac_secret"].as_str().unwrap().to_string();

    let (status, rot_res) = send_json(
        &app,
        "POST",
        &format!("/api/v1/projects/{project_id}/rotate-credentials"),
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    let new_key = rot_res["api_key"].as_str().unwrap().to_string();
    let new_secret = rot_res["hmac_secret"].as_str().unwrap().to_string();
    assert_ne!(old_key, new_key);
    assert_ne!(old_secret, new_secret);

    let now_ts = OffsetDateTime::now_utc().unix_timestamp();

    // Old credentials must be rejected with 401
    let (status, _) = send_connector_signed(
        &app,
        "GET",
        &format!("/api/v1/connector/projects/{project_id}/snapshots"),
        ConnectorCreds {
            api_key: &old_key,
            hmac_secret: &old_secret,
            host: "example.com",
            timestamp: now_ts,
        },
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // New credentials must succeed with 200
    let (status, _) = send_connector_signed(
        &app,
        "GET",
        &format!("/api/v1/connector/projects/{project_id}/snapshots"),
        ConnectorCreds {
            api_key: &new_key,
            hmac_secret: &new_secret,
            host: "example.com",
            timestamp: now_ts,
        },
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
}
