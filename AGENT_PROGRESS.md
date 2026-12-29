# Agent Progress

- **Updated**: 2026-12-22 10:58
- **Branch / Head**: `master` (`72d1199` — `test(qa): add automated user-scenario tests for api-server and web`)
- **Working Tree**: uncommitted QA bug fixes across `crates/schema-core` (`domain/types.rs`, `merge/mod.rs`), `crates/api-server` (`application/mod.rs`, `adapters/http.rs`, `tests/user_scenarios.rs`), `apps/web` (`api/apiClient.ts`, `domain/presets.ts`, `state/useApiSync.ts`, `state/useSchemaWorkspace.ts`, `components/HeaderBar.tsx`, `components/ReleasesPanel.tsx`, `App.tsx`, `__tests__/userScenarios.test.ts`, `tsconfig.tsbuildinfo`), plus rebuilt WASM pkg and updated `AGENT_PROGRESS.md`.
- **Verification**:
  - `cargo fmt --all -- --check` — passed
  - `cargo clippy --workspace --all-targets --offline -- -D warnings` — passed (0 warnings)
  - `cargo test --workspace --offline` — passed (51/51 tests across `api-server`, `arch-check`, `schema-core`, `schemaorg-indexer`)
  - `npm run wasm:build` (`apps/web`) — passed
  - `npm test` (`apps/web`, Vitest) — passed (5/5 tests)
  - `npm run build` (`apps/web`) — passed (`tsc -b && vite build`)
  - `npm run arch:check` (`apps/web`) — passed (0 violations, 33 modules)

## Current State & Environment
- **Architecture**: Rust workspace (`schema-core`, `schema-wasm`, `api-server`, `drift-monitor`, `schemaorg-indexer`, `arch-check`) + React/Vite/Tailwind Control Plane (`apps/web`) + WordPress PHP 8.1+ plugin (`connectors/wordpress/agency-schema-ops/`).
- **Guardrails**: Unidirectional `schema-core` layers (`emit -> validate -> merge -> normalize -> domain`), hexagonal `api-server` (`adapters -> application -> domain`), zero `unwrap`/`expect`/`panic` in production code, enforced by `arch-lint` + `arch-check` + `clippy -D warnings` + `cargo-deny`.
- **Docker Dev Sandbox**: `docker-compose.yml` runs PostgreSQL 16 (`5433`, user/db `schemaops`), WordPress PHP 8.2 (`http://127.0.0.1:8090`, admin `admin/admin123`), MariaDB 10.11 (`wp-db`), and Adminer (`http://127.0.0.1:8082`).
- **Host Daemons**: `api-server` (`http://127.0.0.1:8080`, `DATABASE_URL=postgres://schemaops:schemaops@127.0.0.1:5433/schemaops`, `DEV_MODE=1`) and Vite (`http://127.0.0.1:5173`).

## Completed in This Cycle
- **Double-slash `//` URL fix (`crates/schema-core` + WASM)**: Updated `NormalizedUrl::sanitize_url` (`crates/schema-core/src/domain/types.rs`) to collapse consecutive `/` in URL paths and expanded `normalize_field_value` (`crates/schema-core/src/merge/mod.rs`) to normalize `logo` and `image` alongside `url`, `embedUrl`, and `@id`; added unit tests and rebuilt `apps/web/src/wasm/pkg` via `npm run wasm:build`.
- **`GET /override` endpoint & reload persistence**: Added `AppService::get_override` (`crates/api-server/src/application/mod.rs`), wired `GET /api/v1/projects/{project_id}/entities/{entity_id}/override` (`crates/api-server/src/adapters/http.rs`), added `scenario_5_get_and_put_url_override_persistence` (`crates/api-server/tests/user_scenarios.rs`), and added `getOverride` (`apps/web/src/api/apiClient.ts`) hydrated in `loadProject` and `selectEntity` (`apps/web/src/state/useApiSync.ts`, `useSchemaWorkspace.ts`, `App.tsx`).
- **Template publish priority mismatch fix (`apps/web/src/state/useApiSync.ts`)**: Updated `dedupeTemplates` to prefer higher `priority` (tie-breaking by `updated_at`), synced `templatePriorityRef` in `loadProject` and `createProjectFromBlueprint`, and queried `listTemplates` in `publishWorkspace` so every publish assigns `maxPriority + 1`.
- **Blueprint host substitution & disabled `Опубликовать` on `blocked`**: Exported `replaceHostDeep` (`apps/web/src/domain/presets.ts`) and applied it during `createProjectFromBlueprint` (plus deriving `entity_type` from `matchRule`); disabled `Опубликовать` with tooltip in `HeaderBar.tsx` and `ReleasesPanel.tsx` when `compileOutcome?.status === 'blocked'`; added `replaceHostDeep` regression test (`apps/web/src/__tests__/userScenarios.test.ts`).

## Dead Ends / What Didn't Work
- **Host Port `5432`**: Already occupied by `auto_seo_postgres`; mapped `schemaops-postgres` to host port `5433`.
- **Hardcoded `/wp-json/` webhook URL**: Fails on WordPress Plain permalinks; fixed by emitting `rest_url('schema-ops/v1/webhook')`.
- **Plaintext keys on reload**: `GET /api/v1/projects` omits `api_key`/`hmac_secret` by design; resolved with `rotate-credentials` + `sessionStorage`.
- **Sandboxed `cargo test`/`clippy` & `wasm-pack` on Windows**: `link.exe` (MSVC linker) and cached `wasm-bindgen-cli` are outside the sandbox; run these commands with `BypassSandbox: true`.

## Key Files to Know
- `crates/schema-core/src/domain/types.rs` — `NormalizedUrl::sanitize_url` (collapses `//` in paths)
- `crates/schema-core/src/merge/mod.rs` — `normalize_field_value` (`url`, `embedUrl`, `@id`, `logo`, `image`)
- `crates/api-server/src/application/mod.rs` — `AppService`, `WorkspaceStore`, `WebhookDispatcher`, publish/LKG/rollback/override/ingest
- `crates/api-server/src/adapters/webhook_push.rs` — Async `TcpStream` HTTP/1.1 HMAC webhook pusher
- `crates/api-server/src/adapters/dev_trace.rs` — Ring-buffer HTTP trace middleware (`DevTraceStore`)
- `crates/api-server/tests/user_scenarios.rs` — 5 automated Rust E2E user-scenario tests
- `connectors/wordpress/agency-schema-ops/agency-schema-ops.php` — WordPress plugin entrypoint (`includes/class-*.php`)
- `apps/web/src/domain/presets.ts` — `BLUEPRINT_PRESETS` and `replaceHostDeep`
- `apps/web/src/state/useApiSync.ts` — API sync, project hydration, priority tracking, override loading, entity selector, `sessionStorage` credential cache
- `apps/web/src/components/ReleasesPanel.tsx` — Publish, LKG rollback, Diff, entity picker, connector keys & rotation
- `apps/web/src/components/DevModeDrawer.tsx` — Bottom Dev Mode drawer (API traces, PostgreSQL inspector, Docker links)
- `apps/web/src/__tests__/userScenarios.test.ts` — 5 Vitest user-scenario & regression tests

## Next Cycle Options
1. **(Recommended) Integrate WP Discovery into UI Variable Picker & Template Matcher** — Fetch `GET /api/v1/projects/{id}/discovery` so detected WP `post_types` and WC/ACF fields populate the UI automatically.
2. **Re-run Manual Exploratory QA & Commit Pending Fixes** — Restart host `api-server` + Vite with the new build, re-verify Scenario 2 end-to-end in browser, and commit the QA bug-fix batch.
3. **Cloudflare Worker Connector (`connectors/cloudflare-worker/`)** — Edge KV snapshot cache keyed by normalized URL + `HTMLRewriter` `<script>` injection.

## Open Questions / Blockers
- None (all 4 QA bugs fixed and verified; changes are currently uncommitted in the working tree).

---

## Recent History (Last 3–5 Cycles)
### 2026-12-15 — Slice 1.5 (WordPress Connector, Webhook Push, Dev Mode & QA)
- Added `0002_connector_discovery.sql`, `verify_api_key`, `ConnectorDiscovery`, `build_signed_webhook_payload`, and authenticated connector routes (`/discovery`, `/ingest`, `/snapshots`) with HMAC-SHA256 + `allowed_host` Staging Guard.
- Built WordPress plugin (`connectors/wordpress/agency-schema-ops/`) with local snapshot cache, `wp_head` renderer, Yoast/Rank Math/WC deduplicator, save hooks, incoming REST webhook, cache purgers, Discovery, and Bulk Push.
- Added `HttpWebhookDispatcher`, `DevTraceStore` + `DevModeDrawer.tsx`, real WP entity selector, `POST /api/v1/projects/{id}/rotate-credentials`, and `sessionStorage` credential caching.
- Added 4 Rust E2E tests and 4 Vitest tests; manual QA surfaced 4 Critical/High bugs (fixed in current cycle).

### 2026-12-14 — Slice 1.1–1.4 (Core, Control Plane UI, API Server, LKG)
- Built Rust `schema-core` + `schema-wasm` with 3-level merge, normalizers, Pre-publish Gate, XSS-safe `<script>` emitter, and strict `arch-lint`/`cargo-deny`/`bolero`/`cargo-mutants` guardrails.
- Built React/Vite Control Plane (`apps/web`) with unified vertical Explorer, Yoast-style variable chips, Russian field tooltips, multi-template management, and Blueprint cloning.
- Built `crates/api-server` (`Axum` + `SQLx`/PostgreSQL + `InMemoryStore`) with immutable snapshots, LKG pointers, line diff, and 1-click rollback.
