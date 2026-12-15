# Agent Progress

- **Updated**: 2026-12-15 11:58
- **Branch / Head**: `master` (`82e3a88` — `feat(ui): add project credential rotation and session persistence for API Key and HMAC Secret`)
- **Working Tree**: clean (prior to QA test suites)
- **Verification**:
  - `cargo fmt --all -- --check` — passed
  - `cargo clippy --workspace --all-targets --offline -- -D warnings` — passed
  - `cargo test --workspace --offline` — passed (4 unit + 6 integration + 18 core unit + 9 golden + arch-lint + arch-check + indexer)
  - `cargo check -p schema-core / schema-wasm --target wasm32-unknown-unknown --offline` — passed
  - `cargo deny check` + `deny-wasm.toml` — `advisories ok, bans ok, licenses ok, sources ok`
  - `npm run build` (`apps/web`) — passed (`tsc -b && vite build`)
  - `php -l` inside `schemaops-wordpress` — 12/12 plugin PHP files passed

## Current State & Environment
- **Architecture**: Rust workspace (`schema-core`, `schema-wasm`, `api-server`, `drift-monitor`, `schemaorg-indexer`, `arch-check`) + React/Vite/Tailwind Control Plane (`apps/web`) + WordPress PHP 8.1+ plugin (`connectors/wordpress/agency-schema-ops/`).
- **Guardrails**: Unidirectional `schema-core` layers (`emit -> validate -> merge -> normalize -> domain`), hexagonal `api-server` (`adapters -> application -> domain`), zero `unwrap`/`expect`/`panic` in production code, enforced by `arch-lint` + `arch-check` + `clippy -D warnings` + `cargo-deny`.
- **Docker Dev Sandbox**: `docker-compose.yml` runs PostgreSQL 16 (`5433`, user/db `schemaops`), WordPress PHP 8.2 (`http://127.0.0.1:8090`, admin `admin/admin123`), MariaDB 10.11 (`wp-db`), and Adminer (`http://127.0.0.1:8082`).
- **Host Daemons**: `api-server` (`http://127.0.0.1:8080`, `DATABASE_URL=postgres://schemaops:schemaops@127.0.0.1:5433/schemaops`, `DEV_MODE=1`) and Vite (`http://127.0.0.1:5173`).

## Completed in This Cycle
- **Slice 1.5 (WordPress Connector & Authenticated API)**: Added `0002_connector_discovery.sql`, `verify_api_key`, `ConnectorDiscovery`, `build_signed_webhook_payload`, and authenticated connector routes (`/discovery`, `/ingest`, `/snapshots`) with HMAC-SHA256 + `allowed_host` Staging Guard in `crates/api-server`.
- **WordPress Plugin (`connectors/wordpress/agency-schema-ops/`)**: Local `wp_schema_ops_snapshots` cache table, zero-impact `wp_head` renderer (with `:paged` support), Yoast/Rank Math/WC deduplicator, `save_post`/`woocommerce_update_product`/`acf/save_post` hooks, incoming REST webhook `/wp-json/schema-ops/v1/webhook`, cache purgers, WP/WC/ACF Discovery, and Bulk Push admin action.
- **1-Click Webhook Push & Entity Selector**: Added `HttpWebhookDispatcher` (`crates/api-server/src/adapters/webhook_push.rs`) pushing `snapshot.upsert` on publish/rollback, plus auto-hydration of the initial project and real WP entity selector in `apps/web/src/components/ReleasesPanel.tsx`.
- **Dev Mode Inspector**: Added `DevTraceStore` + `trace_http_middleware` (`GET/DELETE /api/v1/dev/traces`, `GET /api/v1/dev/db`) and bottom `DevModeDrawer.tsx` showing live `Control Plane` / `WP Connector` / `Webhook Push` traces and PostgreSQL tables.
- **Credential Rotation & Persistence**: Added `POST /api/v1/projects/{id}/rotate-credentials`, `sessionStorage` caching in `useApiSync.ts`, and 1-click key reveal/reissue in `ReleasesPanel.tsx`.

## Dead Ends / What Didn't Work
- **Host Port `5432`**: Already occupied by `auto_seo_postgres`; mapped `schemaops-postgres` to host port `5433`.
- **Hardcoded `/wp-json/` webhook URL**: Fails on WordPress Plain permalinks; fixed by emitting `rest_url('schema-ops/v1/webhook')` in `ASO_Collector::build_discovery()`.
- **Plaintext keys on reload**: `GET /api/v1/projects` omits `api_key`/`hmac_secret` by design; resolved with `rotate-credentials` + `sessionStorage` per browser tab.

## Key Files to Know
- `crates/api-server/src/domain/mod.rs` — Project/Snapshot/Discovery models, `verify_api_key`, `verify_hmac_sha256`, `build_signed_webhook_payload`
- `crates/api-server/src/application/mod.rs` — `AppService`, `WorkspaceStore`, `WebhookDispatcher`, publish/LKG/rollback/ingest logic
- `crates/api-server/src/adapters/webhook_push.rs` — Async `TcpStream` HTTP/1.1 HMAC webhook pusher + Dev Mode trace capture
- `crates/api-server/src/adapters/dev_trace.rs` — Ring-buffer HTTP trace middleware (`DevTraceStore`)
- `connectors/wordpress/agency-schema-ops/agency-schema-ops.php` — WordPress plugin entrypoint (`includes/class-*.php`)
- `apps/web/src/state/useApiSync.ts` — API sync, project hydration, entity selector, `sessionStorage` credential cache
- `apps/web/src/components/ReleasesPanel.tsx` — Publish, LKG rollback, Diff, entity picker, connector keys & rotation
- `apps/web/src/components/DevModeDrawer.tsx` — Bottom Dev Mode drawer (API traces, PostgreSQL inspector, Docker links)

## Next Cycle Options
1. **(Recommended) Integrate WP Discovery into UI Variable Picker & Template Matcher** — Fetch `GET /api/v1/projects/{id}/discovery` so detected WP `post_types` and WC/ACF fields populate the Control Plane variable picker and template `post_type` dropdown automatically.
2. **Cloudflare Worker Connector (`connectors/cloudflare-worker/`)** — Edge KV snapshot cache keyed by normalized URL + `HTMLRewriter` `<script>` injection and conflicting `ld+json` cleanup for static HTML / non-WP sites.
3. **Phase 2: Drift Monitor (`crates/drift-monitor`) & Cascading Rebuilds** — Background `jobs` queue in PostgreSQL + scheduled DOM/HTTP drift checks and Telegram/Slack alert grouping.

## Open Questions / Blockers
- Pending manual exploratory QA and automated user-scenario test suite results.

---

## Recent History (Last 3–5 Cycles)
### 2026-12-14 — Slice 1.1–1.4 (Core, Control Plane UI, API Server, LKG)
- Built Rust `schema-core` + `schema-wasm` with 3-level merge, normalizers, Pre-publish Gate, XSS-safe `<script>` emitter, and strict `arch-lint`/`cargo-deny`/`bolero`/`cargo-mutants` guardrails.
- Built React/Vite Control Plane (`apps/web`) with unified vertical Explorer (`Variables`, `GLOBAL`, `TEMPLATES`, `URL OVERRIDES`), Yoast-style variable chips, Russian field tooltips, multi-template management, and Blueprint cloning.
- Built `crates/api-server` (`Axum` + `SQLx`/PostgreSQL + `InMemoryStore`) with immutable snapshots, LKG pointers, line diff, and 1-click rollback.
