use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Instant;

use axum::body::{to_bytes, Body};
use axum::extract::{Request, State};
use axum::middleware::Next;
use axum::response::Response;
use serde::Serialize;
use time::OffsetDateTime;
use tokio::sync::RwLock;

const MAX_BODY_CAPTURE_BYTES: usize = 65_536;
const MAX_PREVIEW_CHARS: usize = 2048;

#[derive(Debug, Clone, Serialize)]
pub struct HttpTraceEntry {
    pub id: u64,
    #[serde(with = "time::serde::rfc3339")]
    pub timestamp: OffsetDateTime,
    pub method: String,
    pub path: String,
    pub status: u16,
    pub duration_ms: u64,
    pub source: String,
    pub host_header: Option<String>,
    pub request_preview: String,
    pub response_preview: String,
}

#[derive(Clone)]
pub struct DevTraceStore {
    max_entries: usize,
    seq: Arc<AtomicU64>,
    entries: Arc<RwLock<VecDeque<HttpTraceEntry>>>,
}

impl DevTraceStore {
    pub fn new(max_entries: usize) -> Self {
        Self {
            max_entries: max_entries.max(10),
            seq: Arc::new(AtomicU64::new(1)),
            entries: Arc::new(RwLock::new(VecDeque::with_capacity(max_entries.max(10)))),
        }
    }

    pub fn next_id(&self) -> u64 {
        self.seq.fetch_add(1, Ordering::Relaxed)
    }

    pub async fn record(&self, entry: HttpTraceEntry) {
        let mut guard = self.entries.write().await;
        if guard.len() >= self.max_entries {
            guard.pop_front();
        }
        guard.push_back(entry);
    }

    pub async fn list_newest_first(&self) -> Vec<HttpTraceEntry> {
        let guard = self.entries.read().await;
        guard.iter().rev().cloned().collect()
    }

    pub async fn clear(&self) {
        let mut guard = self.entries.write().await;
        guard.clear();
    }
}

fn truncate_preview(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return String::new();
    }
    let text = String::from_utf8_lossy(bytes);
    let mut out = String::new();
    for (idx, ch) in text.chars().enumerate() {
        if idx >= MAX_PREVIEW_CHARS {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

pub async fn trace_http_middleware(
    State(store): State<DevTraceStore>,
    req: Request,
    next: Next,
) -> Response {
    let path_only = req.uri().path().to_string();
    if path_only.starts_with("/api/v1/dev/") || path_only == "/health" {
        return next.run(req).await;
    }

    let method = req.method().to_string();
    let full_path = req
        .uri()
        .path_and_query()
        .map(|pq| pq.as_str().to_string())
        .unwrap_or_else(|| path_only.clone());
    let host_header = req
        .headers()
        .get("x-schemaops-host")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let source = if path_only.starts_with("/api/v1/connector/") {
        "WP Connector".to_string()
    } else {
        "Control Plane".to_string()
    };

    let (parts, req_body) = req.into_parts();
    let req_bytes = to_bytes(req_body, MAX_BODY_CAPTURE_BYTES)
        .await
        .unwrap_or_default();
    let request_preview = truncate_preview(&req_bytes);
    let rebuilt_req = Request::from_parts(parts, Body::from(req_bytes));

    let started = Instant::now();
    let resp = next.run(rebuilt_req).await;
    let duration_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    let status = resp.status().as_u16();

    let (resp_parts, resp_body) = resp.into_parts();
    let resp_bytes = to_bytes(resp_body, MAX_BODY_CAPTURE_BYTES)
        .await
        .unwrap_or_default();
    let response_preview = truncate_preview(&resp_bytes);
    let rebuilt_resp = Response::from_parts(resp_parts, Body::from(resp_bytes));

    store
        .record(HttpTraceEntry {
            id: store.next_id(),
            timestamp: OffsetDateTime::now_utc(),
            method,
            path: full_path,
            status,
            duration_ms,
            source,
            host_header,
            request_preview,
            response_preview,
        })
        .await;

    rebuilt_resp
}
