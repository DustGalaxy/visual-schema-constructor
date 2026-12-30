# Agent Progress

- **Updated**: 2026-12-30 15:52
- **Branch / Head**: `master` (`cd95f00` — `feat: bundle full Schema.org vocab, align Google rules, and scope WP deduplication`), pushed to `origin/master` (uncommitted local QA fixes ready to commit)
- **Working Tree**: dirty (all 12 QA report fixes + rebuilt WASM bundles + tests)
- **Verification**:
  - `cargo fmt --all -- --check` — passed
  - `cargo clippy --workspace --all-targets -- -D warnings` — passed (0 warnings)
  - `cargo test --workspace` — passed (57/57 tests, including 10/10 `golden_tests` with 7-node QA fixture `#t1`..`#t7`)
  - `wasm-pack build` (`apps/web-standalone/src/wasm/pkg` & `apps/web/src/wasm/pkg`) — passed
  - `npm test` (`apps/web-standalone`) — passed (22/22 tests: `standalone.test.ts` 14, `userScenarios.test.ts` 8)
  - `npm run build` (`apps/web-standalone`) — passed (`tsc -b && vite build`)
  - `npm run arch:check` (`apps/web-standalone`) — passed (0 violations, 42 modules, 132 dependencies)
  - `npm test` (`apps/web`) — passed (8/8 tests)
  - `npm run build` (`apps/web`) — passed (`tsc -b && vite build`)
  - `npm run arch:check` (`apps/web`) — passed (0 violations, 34 modules, 96 dependencies)
  - GitHub Pages deploy (`deploy-standalone-pages.yml` on `master`) — succeeded (`https://dustgalaxy.github.io/visual-schema-constructor/`, HTTP 200)
  - GitHub Release `v0.1.0` — published (`agency-schema-ops-standalone-v0.1.0.zip`)
  - GitHub License detection — `Apache License 2.0` (`apache-2.0`)

## Completed in QA Fix Cycle (All 12 Issues)
- **P0 #1 (`PHONE_NO_COUNTRY_CODE`)**: `normalize_phone_e164` now requires leading `+`; numbers without country code are kept verbatim with a `Warning` diagnostic.
- **P0 #2 (`SANITY_AMBIGUOUS_PRICE`)**: Added `PriceParseResult`/`parse_price` handling `1,299.00`, `1.299,50`, `1,299,000`, and blocking ambiguous single-comma 3-digit strings like `1,299`.
- **P0 #3 (`NODE_DROPPED_EMPTY`)**: Empty blocks stripped during merge now emit a `Warning` diagnostic instead of disappearing silently.
- **P1 #4 (Nearest-ancestor rules)**: Added BFS `RuleSet::find_nearest_rule` (Rust) and `findNearestTypeRule` (both frontends) so `RoofingContractor` → `LocalBusiness`, `NewsArticle` → `Article`, without double-matching ancestors.
- **P1 #5 (Nested object rules)**: Added `Offer` and `AggregateRating` rules to `data/rules/google-rich-results.v1.json`; `check_type_rules` now runs on nested typed objects (`Error` for `Offer`/`Rating`, `Warning` for nested entity types like `LocalBusiness`).
- **P1 #6 (Dates & ratings sanity)**: `normalize_date_iso8601` validates month/day; invalid `datePublished`/`dateModified` emits `INVALID_DATE_FORMAT` (`Error`); `check_rating_sanity` validates finite numbers and `[worstRating=1, bestRating=5]`.
- **P1 #8 (WP REST push safety)**: `wpDirectPush.ts` requires `content.raw` (no `rendered` fallback), checks `<script type="application/ld+json">` persisted after `POST`, and rolls back if WordPress stripped it.
- **P1 #9 (WP plugin JSON-LD sanitization)**: Added `ASO_Security::sanitize_jsonld_script` (`json_decode` + `wp_json_encode` with `JSON_HEX_TAG | JSON_HEX_AMP`) and wired it into `class-webhook.php`, `class-hooks.php`, and `class-admin.php`.
- **P2 #7 (`DANGLING_ID_REF`)**: Warns when an `@id` reference has no matching defined node in `@graph`.
- **P2 #10 (Per-node `previous_prices`)**: Added `previous_prices` map to `RawLayers` (Rust + TS) and wired LKG per-node price extraction from `activeLkgJsonLd` in `useSchemaWorkspace.ts`/`App.tsx`.
- **P2 #11 (ISO 8601 year/year-month dates)**: `validateFieldValue` allows `YYYY` / `YYYY-MM` for `foundingDate`-style fields while keeping `datePublished`/`dateModified` strict.
- **P2 #12 (Updated Google rules)**: Marked `FAQPage` as `schema_structure` (`Schema.org` label), removed `potentialAction` from `WebSite.recommended`, and added `verified_at`/`source_url` metadata.

## Current State & Environment
- **Live App**: [https://dustgalaxy.github.io/visual-schema-constructor/](https://dustgalaxy.github.io/visual-schema-constructor/) (auto-deployed from `master` on changes to `apps/web-standalone/**`).
- **Public Repo**: [https://github.com/DustGalaxy/visual-schema-constructor](https://github.com/DustGalaxy/visual-schema-constructor) (`Apache-2.0`, Release `v0.1.0`).
- **Primary Active App**: `apps/web-standalone/` — API-free local-first React 19 + Vite 6 + Tailwind v4 + Monaco + prebuilt Rust WASM (`src/wasm/pkg/*`). Persists projects/history in `localStorage` and `.schemaops.json`; supports `siteMode: 'static' | 'cms'` and optional dual WordPress push (15-min in-memory session only).
- **Other Workspace Parts**: Rust workspace (`crates/schema-core`, `crates/schema-wasm`, `crates/api-server`, `crates/drift-monitor`, `crates/schemaorg-indexer`, `crates/arch-check`), full API-connected UI (`apps/web`), and WordPress plugin (`connectors/wordpress/agency-schema-ops/`).
- **Local Dev**: `npm --prefix apps/web-standalone run dev -- --host 127.0.0.1 --port 5174` (currently running on `http://127.0.0.1:5174/`).

## Completed in This Cycle
- **Standalone Local-First App (`apps/web-standalone/`)**: Built API-free version with `localStorage`, `.schemaops.json` export/import, local LKG/Diff/Rollback, dual direct WP push (HMAC plugin webhook + WP REST API with 15-min in-memory TTL), and scoped CORS headers in `connectors/wordpress/agency-schema-ops/includes/class-webhook.php`.
- **Notion Light/Dark Redesign & Custom UI Primitives**:
  - Added `NotionSelect.tsx` (portal popover matching `Файл ⌄`, keyboard nav, Escape/outside-click/scroll close) and replaced all 10 native `<select>` controls (`0` remaining).
  - Added `OverlayScrollArea.tsx` (0px-width floating overlay scrollbar with drag support & `.scrollbar-none`) and applied it to `LayerSidebar`, `PropertyInspector`, `VariablesPanel`, `ReleasesPanel`, and `OutputPanel`.
  - Added `useTypographySettings.ts` (independent UI `12–18px` / code `10–20px`), `usePanelLayout.ts` (resizable splitters + `matchMedia`/`ResizeObserver` `< 960px` drawer mode with labeled `Слои` / `JSON` toggles).
- **UX, Data & Bug Fixes (verified across 3-persona browser QA + 3 fix iterations)**:
  - Added `variablesModel.ts` and upgraded `VariablesPanel.tsx` to `Поля | JSON` visual editor.
  - Added full workspace state snapshot (`SnapshotWorkspaceState`) in `localProject.ts`, `useLocalProjects.ts`, and `App.tsx` so rollback restores editor fields, and switched `ReleasesPanel.tsx` to synchronous live diff with automatic `prev → latest` selection.
  - Fixed `$repeat` nested block editing (`repeat_template` path in `PropertyInspector.tsx` + resilient fallback in `blockTree.ts`) and added step-by-step non-coder loop docs + missing-list warning (`LayerGuideModal.tsx`, `PropertyInspector.tsx`).
  - Fixed stale `setPageUrl` clobbering new project variables/domains (`useSchemaWorkspace.ts`, `App.tsx`), auto-generated `@id` on imported JSON-LD (`importJsonLd.ts`), matched diagnostics without `node_id` by `@type` (`blockTree.ts`), removed bare container keys from `{{ }}` picker (`vocabHelpers.ts`), converted sidebar `+` popovers to click-controlled state (`LayerSidebar.tsx`), made `Проверка (N)` collapsible (`OutputPanel.tsx`), and added 2-step `Удалить текущий проект` in `HeaderBar.tsx`.
- **Rebrand, SEO, Self-Schema & Release**:
  - Rebranded UI & title to **Visual Schema Constructor (VSC)** (`HeaderBar.tsx`, `LayerGuideModal.tsx`, `index.html`).
  - Added meta `description`, `robots`, `canonical`, adaptive `theme-color`, Open Graph, `<noscript>`, `public/favicon.svg`, `public/robots.txt`, `public/sitemap.xml` (removed unused Twitter Card tags in `0c34468`).
  - Compiled & validated VSC's own `WebSite` + `Service` + `FAQPage` (`$repeat`) JSON-LD via the app's WASM engine (`status: emitted`, `0` errors) and embedded it into `apps/web-standalone/index.html`.
  - Created public GitHub repo `DustGalaxy/visual-schema-constructor`, merged `standalone-local` → `master`, enabled GitHub Pages, published Release `v0.1.0` with portable `.zip`, and added `Apache License 2.0` (`LICENSE`, `package.json`).

## Dead Ends / What Didn't Work
- **CSS-styled native `<select>` dropdowns**: Chromium/Windows still rendered native OS popups and double arrows until `select::picker-icon` was hidden; ultimately replaced all 10 `<select>` tags with portal-based `NotionSelect`.
- **Hover-only sidebar `+` menus**: `group-focus-within` + `blur()` did not close menus while pointer stayed hovered; replaced with explicit React `openAddMenu` state.
- **GitHub Pages `standalone-local` duplicate trigger**: Pushing both `master` and `standalone-local` triggers two workflow runs, and the `standalone-local` run fails GitHub Pages branch protection (only `master` is allowed). Consider removing `standalone-local` from `.github/workflows/deploy-standalone-pages.yml`.
- **PowerShell `Compress-Archive` in sandbox**: Fails with `Write-Progress` host error; used `[System.IO.Compression.ZipFile]::CreateFromDirectory(...)`.
- **`WebApplication` / `alternateName` in built-in WASM vocab**: Rejected by `schema_core`; compiled VSC's self-schema using supported `WebSite` + `Service` + `FAQPage` (`0` errors).

## Key Files to Know
- `apps/web-standalone/src/components/NotionSelect.tsx` — Unified portal dropdown replacing all native `<select>` elements
- `apps/web-standalone/src/components/OverlayScrollArea.tsx` — Zero-width floating overlay scrollbar with pointer drag
- `apps/web-standalone/src/components/VariablesPanel.tsx` — Visual `Поля | JSON` variable editor (`siteMode`-aware)
- `apps/web-standalone/src/domain/variablesModel.ts` — Pure dot-key variable parser/updater/deleter preserving arrays
- `apps/web-standalone/src/components/PropertyInspector.tsx` — Inline block/field editor, `@id` ↔ inline block toggle, `$repeat` template editing, format validation
- `apps/web-standalone/src/components/ReleasesPanel.tsx` — Local `LKG` releases, live auto-diff, full rollback, dual 15-min WP push
- `apps/web-standalone/src/components/LayerSidebar.tsx` — `GLOBAL → TEMPLATES → OVERRIDES` tree with click-controlled `+` popovers and empty states
- `apps/web-standalone/src/components/OutputPanel.tsx` — Compiled JSON-LD / `<script>` / `Релизы` + collapsible `Проверка (N)` + upright collapsed rail
- `apps/web-standalone/src/components/LayerGuideModal.tsx` — Plain-language 4-tab help center including `$repeat` walkthrough
- `apps/web-standalone/src/state/useSchemaWorkspace.ts` — Workspace state, WASM compile (active + inactive templates), diagnostic jump/quick-add
- `apps/web-standalone/src/state/useLocalProjects.ts` — `localStorage` project store, `SnapshotWorkspaceState` capture & full rollback, `deleteProject`
- `apps/web-standalone/index.html` — VSC SEO metadata, Open Graph, and WASM-compiled self-JSON-LD
- `.github/workflows/deploy-standalone-pages.yml` — Automated GitHub Pages build, test, and deploy workflow

## Next Cycle Options
1. **(Recommended) Обработка независимого отзыва** — Triage all items from the external review into quick wins, UX fixes, and backlog items; verify fixes with Vitest + live browser checks before deploying to GitHub Pages.
2. **Release `v0.1.1` / CI Cleanup** — Remove duplicate `standalone-local` branch trigger from `.github/workflows/deploy-standalone-pages.yml`, add unit test for `deleteProject`, and tag a patch release after applying feedback.
3. **Sync Standalone Polish or Extend Capabilities** — Expand built-in vocab/types (e.g. `WebApplication`, `SoftwareApplication`, `alternateName`) in `crates/schema-core` + rebuild WASM, or backport standalone UI improvements to `apps/web`.

## Open Questions / Blockers
- Waiting for the independent review feedback to process in the next session.
- Minor cleanup pending: `.github/workflows/deploy-standalone-pages.yml` still lists `standalone-local` alongside `master`, causing a harmless failed duplicate run on `standalone-local` pushes.

---

## Recent History (Last 3–5 Cycles)
### 2026-12-22 — QA Bug Fixes & WP Discovery UI (`master` `5309864`)
- Fixed double-slash `//` URL normalization in `crates/schema-core`, added `GET /override` endpoint and reload persistence, fixed template publish priority mismatch, and added `replaceHostDeep` + blocked-state button guards.
- Integrated WP Discovery UI into `apps/web` and redesigned `apps/web` in Notion Light/Dark with `light-dark()` tokens and WCAG AA contrast.

### 2026-12-15 — Slice 1.5 (WordPress Connector, Webhook Push, Dev Mode & QA)
- Added `0002_connector_discovery.sql`, `verify_api_key`, `ConnectorDiscovery`, `build_signed_webhook_payload`, and authenticated connector routes with HMAC-SHA256 + `allowed_host` Staging Guard.
- Built WordPress plugin (`connectors/wordpress/agency-schema-ops/`), `HttpWebhookDispatcher`, `DevModeDrawer.tsx`, credential rotation, and 9 automated E2E/unit tests.

### 2026-12-14 — Slice 1.1–1.4 (Core, Control Plane UI, API Server, LKG)
- Built Rust `schema-core` + `schema-wasm` with 3-level merge, normalizers, Pre-publish Gate, XSS-safe `<script>` emitter, and strict `arch-lint`/`cargo-deny`/`bolero`/`cargo-mutants` guardrails.
- Built React/Vite Control Plane (`apps/web`) and `crates/api-server` (`Axum` + `SQLx`/PostgreSQL + `InMemoryStore`) with immutable snapshots, LKG pointers, line diff, and 1-click rollback.
