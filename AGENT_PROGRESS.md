# Agent Progress

- **Updated**: 2026-12-30 17:58
- **Branch / Head**: `master` (`4006a76` — `feat(ui): add project.publish and real-page sample preview, fix CI & PHP test closures`), synced with `origin/master`
- **Working Tree**: clean (only `AGENT_PROGRESS.md` updated by this checkpoint)
- **Verification (GitHub Actions CI `52785870724` — ALL GREEN)**:
  - **Rust** (`fmt`, `clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace` including 14 golden + 8 shared parity fixtures) — **PASS** (1m39s)
  - **PHP 8.3** (`php -l` across all 16 plugin files + `run-parity-tests.php`: 8 shared parity fixtures + `compile_for_page` + 20 plugin unit tests) — **PASS** (7s)
  - **Frontend** (`apps/web-standalone` 28/28 tests + build + `arch:check` 0 violations; `apps/web` 8/8 tests + build + `arch:check` 0 violations) — **PASS** (30s)
  - **Live Browser QA (`apps/web-standalone`)**: K1–K7 verified at `1280×800` and `830×800`, 0 console errors; `OutputPanel` fixed header + error-first sorting re-verified with zero scroll overlap.
  - **GitHub Pages** (`deploy-standalone-pages.yml` on `master`, duplicate `standalone-local` trigger removed) — auto-deploys to `https://dustgalaxy.github.io/visual-schema-constructor/`

## Completed in This Cycle
- **Stage 1 — Constructor Bug Fixes K1–K7 & CI Cleanup (`1421187`)**:
  - **K1**: Blocking `INVALID_CURRENCY` / `INVALID_AVAILABILITY` validation (`VALID_ITEM_AVAILABILITY`, short + full `schema.org` URL) in `crates/schema-core` + dedicated inline validation in `vocabHelpers.ts`.
  - **K2**: Blocking `INVALID_URL` check allowing only `http://` / `https://` in URL fields and `@id`.
  - **K3**: Neutral `?` icon & `Правила Google не проверялись` badge for types without Google Rich Results rules (`Event`, `Recipe`, `JobPosting`, `VideoObject`, `Review`).
  - **K4**: Multi-`<script type="application/ld+json">` parser with tag number + error reason and partial-import confirmation dialog (`Импортировать валидные (N)`).
  - **K5**: `{{page.url | site.url}}#...` generation, Rust `fallback_at_id` from `base_host` / node `url`, and `MISSING_NODE_ID` warning.
  - **K6**: Russian validator diagnostic translations (`diagnosticMessages.ts`) preserving original error codes.
  - **K7**: Header error count badge (`{N} ошиб.`) next to `Копировать` at narrow viewports (~830 px), opening the diagnostics drawer. Fixed `OutputPanel` sticky header & error-first sorting.
  - Removed duplicate `standalone-local` trigger from `.github/workflows/deploy-standalone-pages.yml`.
- **Stage 2 — Shared Rust/PHP Parity Suite, Pure PHP Schema Engine & CI (`12012a0`)**:
  - Added 8 shared JSON parity fixtures in `data/parity-tests/` + `crates/schema-core/tests/parity_tests.rs`.
  - Added `ProductGroup` rule to `data/rules/google-rich-results.v1.json` (bundled into `connectors/wordpress/agency-schema-ops/assets/`).
  - Implemented pure PHP 8.1+ engine (`class-schema-normalizer.php`, `class-schema-compiler.php`, `class-schema-validator.php` with `compile_for_page` for Ф10, zero `eval`/dynamic calls).
  - Added `.github/workflows/ci-parity.yml` (Rust + PHP 8.3 + Frontend).
- **Stage 3 — Full In-WordPress Plugin Architecture (`2840e90`)**:
  - Unified plugin license to `Apache-2.0` (`v0.2.0`).
  - Added `ASO_Project_Store` (Ф1, Ф3, Ф4, Ф5: validation, preview var stripping, 10 versions + rollback), `ASO_Template_Matcher` (Ф6, Ф7: URL > front_page > taxonomy > post_type), `ASO_Error_Log` (Ф22: deduplicated 30-day log).
  - Upgraded `ASO_Collector` (Ф12–Ф16, Ф20, Н6: guest `wc.price`, active-only `wc.sale_price`, 3-state stock, `wc.variations`, GTIN, brand, gallery, rating/review count, `collect_sample_pages`), `ASO_Renderer` (Ф9–Ф11, Н8, Н11: on-the-fly compile with `Throwable` fail-safe + legacy fallback only when no template matches), `ASO_Deduplicator` (Ф17, Ф18, Ф28: selective type removal + `@id` remapping), `ASO_Security` & `ASO_Webhook` (Ф2, Н2–Н4: anti-replay request IDs -> 409, Origin allowlist, `project.publish`, `pages.sample`), `ASO_Cache_Purger` & `ASO_Hooks` (Ф19), and `ASO_Admin` (upload, rollback, HMAC secret generator, Origins, GTIN/brand config, error log, legacy snapshot delete — Ф29).
  - Added PHP unit test suite (`tests/run-plugin-unit-tests.php`).
- **Stage 4 — Standalone Project Publish & Real-Page Sample Preview (`4006a76`)**:
  - Added `stripRuntimePreviewVariables`, `pushProjectViaPluginWebhook` (`project.publish` + `X-SchemaOps-Request-Id`), and `fetchSamplePagesViaPluginWebhook` (`pages.sample`) in `wpDirectPush.ts`.
  - Wired **"Опубликовать проект (шаблоны)"** and **"Проверить на страницах сайта (20)"** into `ReleasesPanel.tsx` and `App.tsx`, with Vitest coverage.
  - Fixed `clippy::disallowed_methods` in `parity_tests.rs`, WASM copy for `apps/web` in `ci-parity.yml`, and PHP 8.3 closure reference capture in `run-plugin-unit-tests.php`.

## Remaining / Live WP Staging Acceptance
- Execute the pilot acceptance checklist on a live WordPress + WooCommerce staging site (50 products, Yoast / Rank Math / cache plugin, Rich Results Test on 10 products, `<20 ms` latency benchmark Н7).
- Optional P1/P2 roadmap from spec: WP-Cron daily 50-page monitor + email (Ф23), WPML/Polylang field separation (Ф24), pre-publish dedup impact report (Ф21), Rich Results rules for `Review`/`VideoObject`/`Event`/`JobPosting`/`Recipe` (Ф26).
- Optional release housekeeping: tag `v0.2.0` on GitHub.
