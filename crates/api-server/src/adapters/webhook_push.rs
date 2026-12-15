use std::time::{Duration, Instant};

use time::OffsetDateTime;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use url::Url;

use crate::adapters::dev_trace::{DevTraceStore, HttpTraceEntry};
use crate::application::{BoxFuture, WebhookDeliveryResult, WebhookDispatcher};
use crate::domain::SignedWebhookPayload;

const WEBHOOK_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_RESPONSE_BYTES: usize = 16_384;

#[derive(Clone, Default)]
pub struct HttpWebhookDispatcher {
    trace_store: Option<DevTraceStore>,
}

impl HttpWebhookDispatcher {
    pub fn new(trace_store: Option<DevTraceStore>) -> Self {
        Self { trace_store }
    }

    async fn send_http_post(
        url_str: &str,
        payload: &SignedWebhookPayload,
    ) -> WebhookDeliveryResult {
        let parsed = match Url::parse(url_str) {
            Ok(u) => u,
            Err(e) => {
                return WebhookDeliveryResult {
                    attempted: true,
                    ok: false,
                    status: None,
                    target_url: Some(url_str.to_string()),
                    error: Some(format!("invalid webhook URL: {e}")),
                };
            }
        };

        if parsed.scheme() != "http" {
            return WebhookDeliveryResult {
                attempted: true,
                ok: false,
                status: None,
                target_url: Some(url_str.to_string()),
                error: Some(format!("unsupported webhook scheme '{}'", parsed.scheme())),
            };
        }

        let Some(host) = parsed.host_str() else {
            return WebhookDeliveryResult {
                attempted: true,
                ok: false,
                status: None,
                target_url: Some(url_str.to_string()),
                error: Some("webhook URL has no host".to_string()),
            };
        };
        let port = parsed.port_or_known_default().unwrap_or(80);
        let addr = format!("{host}:{port}");
        let host_header = if parsed.port().is_some() {
            format!("{host}:{port}")
        } else {
            host.to_string()
        };

        let mut path_and_query = parsed.path().to_string();
        if path_and_query.is_empty() {
            path_and_query.push('/');
        }
        if let Some(q) = parsed.query() {
            path_and_query.push('?');
            path_and_query.push_str(q);
        }

        let raw_req = format!(
            "POST {path_and_query} HTTP/1.1\r\n\
             Host: {host_header}\r\n\
             Content-Type: application/json\r\n\
             Content-Length: {}\r\n\
             X-SchemaOps-Timestamp: {}\r\n\
             X-SchemaOps-Signature: {}\r\n\
             Connection: close\r\n\r\n{}",
            payload.body_json.len(),
            payload.timestamp,
            payload.signature,
            payload.body_json
        );

        let io_future = async {
            let mut stream = TcpStream::connect(&addr)
                .await
                .map_err(|e| format!("connect {addr} failed: {e}"))?;
            stream
                .write_all(raw_req.as_bytes())
                .await
                .map_err(|e| format!("write failed: {e}"))?;
            stream
                .flush()
                .await
                .map_err(|e| format!("flush failed: {e}"))?;

            let mut buf = Vec::with_capacity(2048);
            let mut chunk = [0u8; 1024];
            loop {
                let n = stream
                    .read(&mut chunk)
                    .await
                    .map_err(|e| format!("read failed: {e}"))?;
                if n == 0 {
                    break;
                }
                let remaining = MAX_RESPONSE_BYTES.saturating_sub(buf.len());
                if remaining == 0 {
                    break;
                }
                let take = n.min(remaining);
                buf.extend_from_slice(&chunk[..take]);
            }
            Ok::<Vec<u8>, String>(buf)
        };

        let raw_resp = match tokio::time::timeout(WEBHOOK_TIMEOUT, io_future).await {
            Ok(Ok(bytes)) => bytes,
            Ok(Err(err)) => {
                return WebhookDeliveryResult {
                    attempted: true,
                    ok: false,
                    status: None,
                    target_url: Some(url_str.to_string()),
                    error: Some(err),
                };
            }
            Err(_) => {
                return WebhookDeliveryResult {
                    attempted: true,
                    ok: false,
                    status: None,
                    target_url: Some(url_str.to_string()),
                    error: Some("webhook request timed out (5s)".to_string()),
                };
            }
        };

        let resp_text = String::from_utf8_lossy(&raw_resp);
        let status_code = resp_text
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|code| code.parse::<u16>().ok());

        let body_preview = resp_text
            .split_once("\r\n\r\n")
            .map(|(_, b)| b.trim().to_string())
            .unwrap_or_default();

        let ok = status_code.is_some_and(|c| (200..300).contains(&c));
        WebhookDeliveryResult {
            attempted: true,
            ok,
            status: status_code,
            target_url: Some(url_str.to_string()),
            error: if ok {
                None
            } else if body_preview.is_empty() {
                Some(format!("HTTP {}", status_code.unwrap_or(0)))
            } else {
                Some(body_preview)
            },
        }
    }
}

impl WebhookDispatcher for HttpWebhookDispatcher {
    fn dispatch<'a>(
        &'a self,
        url: &'a str,
        payload: SignedWebhookPayload,
    ) -> BoxFuture<'a, WebhookDeliveryResult> {
        Box::pin(async move {
            let started = Instant::now();
            let result = Self::send_http_post(url, &payload).await;
            let duration_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);

            if let Some(store) = &self.trace_store {
                let req_preview: String = payload.body_json.chars().take(2048).collect();
                let resp_preview = if let Some(err) = &result.error {
                    err.chars().take(2048).collect()
                } else {
                    "ok".to_string()
                };
                store
                    .record(HttpTraceEntry {
                        id: store.next_id(),
                        timestamp: OffsetDateTime::now_utc(),
                        method: "POST".to_string(),
                        path: url.to_string(),
                        status: result.status.unwrap_or(0),
                        duration_ms,
                        source: "Webhook Push".to_string(),
                        host_header: None,
                        request_preview: req_preview,
                        response_preview: resp_preview,
                    })
                    .await;
            }

            result
        })
    }
}
