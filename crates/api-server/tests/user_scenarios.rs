use std::sync::Arc;

use api_server::adapters::{
    dev_trace::DevTraceStore,
    http::{build_router_with_config, RouterConfig},
    memory::InMemoryStore,
    webhook_push::HttpWebhookDispatcher,
};
use api_server::application::AppService;
use api_server::domain::{sign_hmac_sha256, verify_hmac_sha256};
use axum::body::Body;
use axum::http::{Request, StatusCode};
use serde_json::{json, Value};
use time::OffsetDateTime;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::Mutex;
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

#[derive(Debug, Clone)]
struct CapturedWebhook {
    timestamp: i64,
    signature: String,
    raw_body: Vec<u8>,
    payload: Value,
}

async fn spawn_webhook_collector(
) -> Result<(String, Arc<Mutex<Vec<CapturedWebhook>>>), std::io::Error> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    let webhook_url = format!(
        "http://127.0.0.1:{}/?rest_route=/schema-ops/v1/webhook",
        addr.port()
    );
    let captured = Arc::new(Mutex::new(Vec::new()));
    let captured_clone = Arc::clone(&captured);

    tokio::spawn(async move {
        loop {
            let Ok((mut sock, _)) = listener.accept().await else {
                break;
            };
            let mut buf = Vec::new();
            let mut chunk = [0u8; 4096];
            let mut expected_len: Option<usize> = None;
            let mut header_end: Option<usize> = None;

            loop {
                let n = match sock.read(&mut chunk).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => n,
                };
                buf.extend_from_slice(&chunk[..n]);

                if header_end.is_none() {
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        header_end = Some(pos + 4);
                        let head_str = String::from_utf8_lossy(&buf[..pos]);
                        for line in head_str.lines() {
                            if let Some((k, v)) = line.split_once(':') {
                                if k.eq_ignore_ascii_case("content-length") {
                                    expected_len = v.trim().parse::<usize>().ok();
                                }
                            }
                        }
                    }
                }

                if let (Some(h_end), Some(c_len)) = (header_end, expected_len) {
                    if buf.len() >= h_end + c_len {
                        break;
                    }
                }
            }

            let h_end = header_end.unwrap_or(buf.len());
            let head_str = String::from_utf8_lossy(&buf[..h_end]);
            let body_bytes = buf[h_end..].to_vec();

            let mut ts_val = 0i64;
            let mut sig_val = String::new();
            for line in head_str.lines() {
                if let Some((k, v)) = line.split_once(':') {
                    if k.eq_ignore_ascii_case("x-schemaops-timestamp") {
                        ts_val = v.trim().parse().unwrap_or(0);
                    } else if k.eq_ignore_ascii_case("x-schemaops-signature") {
                        sig_val = v.trim().to_string();
                    }
                }
            }

            let payload: Value = serde_json::from_slice(&body_bytes).unwrap_or(Value::Null);
            captured_clone.lock().await.push(CapturedWebhook {
                timestamp: ts_val,
                signature: sig_val,
                raw_body: body_bytes,
                payload,
            });

            let _ = sock
                .write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 15\r\nConnection: close\r\n\r\n{\"status\":\"ok\"}",
                )
                .await;
        }
    });

    Ok((webhook_url, captured))
}

/// Scenario A: Agency project onboarding + credential rotation.
#[tokio::test]
async fn scenario_a_agency_project_onboarding_and_credential_rotation() {
    let trace_store = DevTraceStore::new(200);
    let service = Arc::new(AppService::new(InMemoryStore::default()).unwrap());
    let app = build_router_with_config(
        service,
        RouterConfig {
            dev_mode: true,
            storage_engine: "in_memory".to_string(),
            trace_store: Some(trace_store),
        },
    );

    let (status, proj_res) = send_json(
        &app,
        "POST",
        "/api/v1/projects",
        Some(json!({
            "name": "Agency Client Alpha",
            "allowed_host": "alpha-client.example.com",
            "default_locale": "ru",
            "connector_type": "wordpress"
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::CREATED);
    let project_id = proj_res["project"]["id"].as_str().unwrap().to_string();
    let old_key = proj_res["api_key"].as_str().unwrap().to_string();
    let old_secret = proj_res["hmac_secret"].as_str().unwrap().to_string();
    assert!(old_key.starts_with("sk_ops_"));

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

    let (status, _) = send_connector_signed(
        &app,
        "GET",
        &format!("/api/v1/connector/projects/{project_id}/snapshots"),
        ConnectorCreds {
            api_key: &old_key,
            hmac_secret: &old_secret,
            host: "alpha-client.example.com",
            timestamp: now_ts,
        },
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, pull_res) = send_connector_signed(
        &app,
        "GET",
        &format!("/api/v1/connector/projects/{project_id}/snapshots"),
        ConnectorCreds {
            api_key: &new_key,
            hmac_secret: &new_secret,
            host: "alpha-client.example.com",
            timestamp: now_ts,
        },
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(pull_res["items"].as_array().unwrap().len(), 0);
}

/// Scenario B: WordPress Discovery (`webhook_url`), Staging Guard (`staging.*` and `localhost`),
/// and multi-entity bulk ingest matching templates by `entity_type`.
#[tokio::test]
async fn scenario_b_wp_discovery_staging_guard_and_multi_entity_bulk_ingest() {
    let trace_store = DevTraceStore::new(200);
    let service = Arc::new(AppService::new(InMemoryStore::default()).unwrap());
    let app = build_router_with_config(
        service,
        RouterConfig {
            dev_mode: true,
            storage_engine: "in_memory".to_string(),
            trace_store: Some(trace_store),
        },
    );

    let (status, proj_res) = send_json(
        &app,
        "POST",
        "/api/v1/projects",
        Some(json!({
            "name": "WP Multi-Entity Site",
            "allowed_host": "portal.example.com",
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

    // Global Organization
    let (status, _) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/projects/{project_id}/globals/ru"),
        Some(json!({
            "graph_ir": {
                "ir_version": 1,
                "nodes": [{
                    "id": "node_org",
                    "@id": "https://portal.example.com/#organization",
                    "@type": "Organization",
                    "fields": { "name": "Portal Corp", "url": "https://portal.example.com/" }
                }]
            },
            "variables": {}
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);

    // Template 1: front_page -> WebPage
    let (status, _) = send_json(
        &app,
        "POST",
        &format!("/api/v1/projects/{project_id}/templates"),
        Some(json!({
            "name": "Front Page",
            "match_rules": { "entity_type": "front_page" },
            "priority": 100,
            "graph_ir": {
                "ir_version": 1,
                "nodes": [{
                    "id": "node_home",
                    "@id": "{{page.url}}#webpage",
                    "@type": "WebPage",
                    "fields": { "name": "{{wp.post_title}}", "url": "{{page.url}}" }
                }]
            }
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::CREATED);

    // Template 2: post -> BlogPosting
    let (status, _) = send_json(
        &app,
        "POST",
        &format!("/api/v1/projects/{project_id}/templates"),
        Some(json!({
            "name": "Blog Post",
            "match_rules": { "entity_type": "post" },
            "priority": 90,
            "graph_ir": {
                "ir_version": 1,
                "nodes": [{
                    "id": "node_article",
                    "@id": "{{page.url}}#article",
                    "@type": "BlogPosting",
                    "fields": {
                        "headline": "{{wp.post_title}}",
                        "image": "https://portal.example.com/cover.jpg",
                        "datePublished": "2026-12-10T09:00:00Z",
                        "author": { "@type": "Person", "name": "Editor" },
                        "publisher": { "@id": "https://portal.example.com/#organization" }
                    }
                }]
            }
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::CREATED);

    let now_ts = OffsetDateTime::now_utc().unix_timestamp();

    // Discovery with webhook_url
    let (status, disc_res) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/discovery"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: &hmac_secret,
            host: "portal.example.com",
            timestamp: now_ts,
        },
        Some(json!({
            "site_url": "https://portal.example.com",
            "wp_version": "6.7.1",
            "env_type": "production",
            "webhook_url": "https://portal.example.com/wp-json/schema-ops/v1/webhook",
            "post_types": [
                { "slug": "post", "label": "Posts", "has_archive": true }
            ],
            "taxonomies": [],
            "fields": []
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        disc_res["webhook_url"],
        "https://portal.example.com/wp-json/schema-ops/v1/webhook"
    );

    // Staging Guard: staging.* -> 403
    let (status, _) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/ingest"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: &hmac_secret,
            host: "staging.portal.example.com",
            timestamp: now_ts,
        },
        Some(json!({ "items": [] })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Staging Guard: localhost -> 403
    let (status, _) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/ingest"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: &hmac_secret,
            host: "localhost",
            timestamp: now_ts,
        },
        Some(json!({ "items": [] })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Multi-entity bulk ingest: wp:front_page, wp:post:1, wp:post:2
    let (status, bulk_res) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/ingest"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: &hmac_secret,
            host: "portal.example.com",
            timestamp: now_ts,
        },
        Some(json!({
            "items": [
                {
                    "source_id": "wp:front_page",
                    "canonical_url": "https://portal.example.com/",
                    "entity_type": "front_page",
                    "locale": "ru",
                    "fields": { "page.url": "/", "wp.post_title": "Home" }
                },
                {
                    "source_id": "wp:post:1",
                    "canonical_url": "https://portal.example.com/blog/one/",
                    "entity_type": "post",
                    "locale": "ru",
                    "fields": { "page.url": "/blog/one/", "wp.post_title": "First Article" }
                },
                {
                    "source_id": "wp:post:2",
                    "canonical_url": "https://portal.example.com/blog/two/",
                    "entity_type": "post",
                    "locale": "ru",
                    "fields": { "page.url": "/blog/two/", "wp.post_title": "Second Article" }
                }
            ]
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    let results = bulk_res["results"].as_array().unwrap();
    assert_eq!(results.len(), 3);
    assert_eq!(results[0]["source_id"], "wp:front_page");
    assert_eq!(results[0]["outcome"], "published");
    assert!(results[0]["rendered_script"]
        .as_str()
        .unwrap()
        .contains("WebPage"));

    assert_eq!(results[1]["source_id"], "wp:post:1");
    assert_eq!(results[1]["outcome"], "published");
    assert!(results[1]["rendered_script"]
        .as_str()
        .unwrap()
        .contains("BlogPosting"));

    assert_eq!(results[2]["source_id"], "wp:post:2");
    assert_eq!(results[2]["outcome"], "published");
    assert!(results[2]["rendered_script"]
        .as_str()
        .unwrap()
        .contains("Second Article"));
}

/// Scenario C: Full Fail-Safe LKG + Webhook Push lifecycle (v1 -> blocked price 0 -> v2 -> diff -> rollback v1).
#[tokio::test]
async fn scenario_c_full_lkg_fail_safe_webhook_diff_and_rollback() {
    let trace_store = DevTraceStore::new(200);
    let (webhook_url, captured) = spawn_webhook_collector().await.unwrap();
    let dispatcher = Arc::new(HttpWebhookDispatcher::new(Some(trace_store.clone())));
    let service =
        Arc::new(AppService::with_dispatcher(InMemoryStore::default(), dispatcher).unwrap());
    let app = build_router_with_config(
        service,
        RouterConfig {
            dev_mode: true,
            storage_engine: "in_memory".to_string(),
            trace_store: Some(trace_store),
        },
    );

    let (status, proj_res) = send_json(
        &app,
        "POST",
        "/api/v1/projects",
        Some(json!({
            "name": "LKG Webhook Shop",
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
            "site_url": "http://127.0.0.1/",
            "wp_version": "6.7.1",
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
                    "fields": { "name": "LKG Shop", "url": "http://127.0.0.1/" }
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

    // 1. Upsert & Publish valid v1 -> signed webhook v1 delivered
    let (status, entity_res) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/projects/{project_id}/entities"),
        Some(json!({
            "source_id": "wp:post:10",
            "canonical_url": "http://127.0.0.1/products/item-10/",
            "entity_type": "product",
            "locale": "ru",
            "variables_mirror": {
                "page.url": "/products/item-10/",
                "wp.post_title": "Audit Package",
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
    assert_eq!(pub1["webhook_delivery"]["attempted"], true);
    assert_eq!(pub1["webhook_delivery"]["ok"], true);
    assert_eq!(pub1["webhook_delivery"]["status"], 200);
    let snap1_id = pub1["snapshot"]["id"].as_str().unwrap().to_string();

    {
        let hooks = captured.lock().await;
        assert_eq!(hooks.len(), 1);
        assert_eq!(hooks[0].payload["event"], "snapshot.upsert");
        assert_eq!(hooks[0].payload["items"][0]["version"], 1);
        assert!(verify_hmac_sha256(
            &hmac_secret,
            hooks[0].timestamp,
            OffsetDateTime::now_utc().unix_timestamp(),
            &hooks[0].raw_body,
            &hooks[0].signature
        ));
    }

    // 2. Ingest broken negative price -10 -> blocked_keep_lkg, no broken webhook pushed
    let (status, ingest_broken) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/ingest"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: &hmac_secret,
            host: "127.0.0.1",
            timestamp: now_ts,
        },
        Some(json!({
            "items": [{
                "source_id": "wp:post:10",
                "canonical_url": "http://127.0.0.1/products/item-10/",
                "entity_type": "product",
                "locale": "ru",
                "fields": {
                    "page.url": "/products/item-10/",
                    "wp.post_title": "Audit Package",
                    "wc.price": "-10"
                }
            }]
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(ingest_broken["results"][0]["outcome"], "blocked_keep_lkg");
    assert_eq!(ingest_broken["results"][0]["version"], 1);
    assert_eq!(captured.lock().await.len(), 1);

    // 3. Update & Publish valid v2 (price = 590) -> signed webhook v2 delivered
    let (status, _) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/projects/{project_id}/entities"),
        Some(json!({
            "source_id": "wp:post:10",
            "canonical_url": "http://127.0.0.1/products/item-10/",
            "entity_type": "product",
            "locale": "ru",
            "variables_mirror": {
                "page.url": "/products/item-10/",
                "wp.post_title": "Audit Package",
                "wc.price": "590"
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
    assert_eq!(pub2["webhook_delivery"]["ok"], true);
    assert_eq!(pub2["webhook_delivery"]["status"], 200);

    {
        let hooks = captured.lock().await;
        assert_eq!(hooks.len(), 2);
        assert_eq!(hooks[1].payload["event"], "snapshot.upsert");
        assert_eq!(hooks[1].payload["items"][0]["version"], 2);
    }

    // 4. Diff v1 -> v2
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
        .any(|l| l["kind"] == "added" && l["text"].as_str().unwrap().contains("590")));

    // 5. Rollback to v1 -> signed webhook v1 delivered again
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

    {
        let hooks = captured.lock().await;
        assert_eq!(hooks.len(), 3);
        assert_eq!(hooks[2].payload["event"], "snapshot.upsert");
        assert_eq!(hooks[2].payload["items"][0]["version"], 1);
        assert!(verify_hmac_sha256(
            &hmac_secret,
            hooks[2].timestamp,
            OffsetDateTime::now_utc().unix_timestamp(),
            &hooks[2].raw_body,
            &hooks[2].signature
        ));
    }
}

/// Scenario D: Dev Mode observability (`GET /api/v1/dev/traces` and `GET /api/v1/dev/db`).
#[tokio::test]
async fn scenario_d_dev_mode_observability_traces_and_db_counts() {
    let trace_store = DevTraceStore::new(200);
    let (webhook_url, _captured) = spawn_webhook_collector().await.unwrap();
    let dispatcher = Arc::new(HttpWebhookDispatcher::new(Some(trace_store.clone())));
    let service =
        Arc::new(AppService::with_dispatcher(InMemoryStore::default(), dispatcher).unwrap());
    let app = build_router_with_config(
        service,
        RouterConfig {
            dev_mode: true,
            storage_engine: "in_memory".to_string(),
            trace_store: Some(trace_store),
        },
    );

    // Control Plane: Create project, global, template
    let (status, proj_res) = send_json(
        &app,
        "POST",
        "/api/v1/projects",
        Some(json!({
            "name": "Dev Mode Observability",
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
                    "fields": { "name": "Obs Corp", "url": "http://127.0.0.1/" }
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
            "name": "Post",
            "match_rules": { "entity_type": "post" },
            "priority": 100,
            "graph_ir": {
                "ir_version": 1,
                "nodes": [{
                    "id": "node_post",
                    "@id": "{{page.url}}#article",
                    "@type": "BlogPosting",
                    "fields": {
                        "headline": "{{wp.post_title}}",
                        "image": "http://127.0.0.1/cover.jpg",
                        "datePublished": "2026-12-10T09:00:00Z",
                        "author": { "@type": "Person", "name": "Dev" }
                    }
                }]
            }
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::CREATED);

    // WP Connector: Discovery + Ingest (which also triggers Webhook Push)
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
            "site_url": "http://127.0.0.1/",
            "wp_version": "6.7.1",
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

    let (status, ingest_res) = send_connector_signed(
        &app,
        "POST",
        &format!("/api/v1/connector/projects/{project_id}/ingest"),
        ConnectorCreds {
            api_key: &api_key,
            hmac_secret: &hmac_secret,
            host: "127.0.0.1",
            timestamp: now_ts,
        },
        Some(json!({
            "items": [{
                "source_id": "wp:post:77",
                "canonical_url": "http://127.0.0.1/?p=77",
                "entity_type": "post",
                "locale": "ru",
                "fields": { "page.url": "/?p=77", "wp.post_title": "Observability Post" }
            }]
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(ingest_res["results"][0]["outcome"], "published");
    let entity_id = ingest_res["results"][0]["entity_id"]
        .as_str()
        .unwrap()
        .to_string();

    // Control Plane Publish -> triggers Webhook Push trace
    let (status, pub_res) = send_json(
        &app,
        "POST",
        &format!("/api/v1/projects/{project_id}/entities/{entity_id}/publish"),
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(pub_res["webhook_delivery"]["ok"], true);

    // Inspect /api/v1/dev/traces -> Control Plane, WP Connector, Webhook Push
    let (status, traces_res) = send_json(&app, "GET", "/api/v1/dev/traces", None)
        .await
        .unwrap();
    assert_eq!(status, StatusCode::OK);
    let traces = traces_res["traces"].as_array().unwrap();
    assert!(traces.iter().any(|t| t["source"] == "Control Plane"));
    assert!(traces.iter().any(|t| t["source"] == "WP Connector"));
    assert!(traces.iter().any(|t| t["source"] == "Webhook Push"));

    // Inspect /api/v1/dev/db -> exact counts
    let (status, db_res) = send_json(&app, "GET", "/api/v1/dev/db", None)
        .await
        .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(db_res["counts"]["projects"], 1);
    assert_eq!(db_res["counts"]["templates"], 1);
    assert_eq!(db_res["counts"]["entities"], 1);
    assert_eq!(db_res["counts"]["snapshots"], 2);
    assert_eq!(db_res["counts"]["discoveries"], 1);
}

#[tokio::test]
async fn scenario_5_get_and_put_url_override_persistence() {
    let store = InMemoryStore::default();
    let svc = Arc::new(AppService::new(store).unwrap());
    let app = build_router_with_config(
        svc,
        RouterConfig {
            dev_mode: true,
            storage_engine: "in_memory".to_string(),
            trace_store: Some(DevTraceStore::new(50)),
        },
    );

    let (status, created) = send_json(
        &app,
        "POST",
        "/api/v1/projects",
        Some(json!({
            "name": "Override Persistence Test",
            "allowed_host": "override.example.com",
            "default_locale": "ru"
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::CREATED);
    let project_id = created["project"]["id"].as_str().unwrap();

    let (status, entity) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/projects/{project_id}/entities"),
        Some(json!({
            "source_id": "wp:post:505",
            "canonical_url": "https://override.example.com/product/a",
            "entity_type": "product",
            "locale": "ru",
            "is_paginated": false,
            "variables_mirror": {}
        })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    let entity_id = entity["id"].as_str().unwrap();

    // 1. Before saving override -> 404
    let (status, _) = send_json(
        &app,
        "GET",
        &format!("/api/v1/projects/{project_id}/entities/{entity_id}/override"),
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::NOT_FOUND);

    // 2. Save override via PUT
    let override_ir = json!({
        "ir_version": 1,
        "nodes": [{
            "id": "node_org",
            "fields": {
                "sameAs": {
                    "$merge": "append",
                    "items": ["https://www.linkedin.com/company/override-test"]
                }
            }
        }]
    });
    let (status, put_res) = send_json(
        &app,
        "PUT",
        &format!("/api/v1/projects/{project_id}/entities/{entity_id}/override"),
        Some(json!({ "override_ir": override_ir })),
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(put_res["version"], 1);

    // 3. GET returns 200 with matching override_ir and version == 1
    let (status, get_res) = send_json(
        &app,
        "GET",
        &format!("/api/v1/projects/{project_id}/entities/{entity_id}/override"),
        None,
    )
    .await
    .unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(get_res["version"], 1);
    assert_eq!(get_res["override_ir"]["nodes"][0]["id"], "node_org");
    assert_eq!(
        get_res["override_ir"]["nodes"][0]["fields"]["sameAs"]["items"][0],
        "https://www.linkedin.com/company/override-test"
    );
}
