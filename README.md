# Agency Schema Ops (`visual-schema-constructor`)

Инструмент для централизованного управления `schema.org` (JSON-LD) разметкой клиентских сайтов агентства: 3-уровневое наследование (`Global → Template → URL Override`), строгий Pre-publish Gate, иммутабельные снапшоты с отказоустойчивостью **Last Known Good (LKG)** и zero-impact доставка через WordPress, Cloudflare Worker или ручной экспорт.

---

## Документация проекта

- [docs/architecture.md](docs/architecture.md) — архитектура системы (v0.2), модули, поток данных, решения по редактору и edge-cases.
- [docs/data-model.md](docs/data-model.md) — спецификация Template IR / JSON-DSL, схема PostgreSQL (DDL) и контракты коннекторов.
- [docs/mvp-roadmap.md](docs/mvp-roadmap.md) — целевая структура монорепозитория и вертикальные срезы Фазы 1 (MVP).

---

## Планируемая структура монорепозитория

- `crates/schema-core` — чистое ядро на Rust (Template IR, Merge Engine, Normalizer, Pre-publish Gate, XSS-безопасный рендер `<script>`).
- `crates/schema-wasm` — WASM-обёртка над `schema-core` для браузерного UI.
- `crates/api` — сервер на Rust (`Axum`, `Tokio`, `SQLx`) + фоновый воркер очереди задач в PostgreSQL.
- `apps/web` — Control Plane UI (`React`, `TypeScript`, `Vite`, `Tailwind`, `Monaco Editor`).
- `connectors/wordpress` — тонкий PHP-плагин для WordPress (Фаза 1).
- `connectors/cloudflare-worker` — Edge-коннектор на базе `HTMLRewriter` + KV (Фаза 2).
- `data/rules` — декларативные правила Google Rich Results (YAML/JSON).
- `tools/schemaorg-indexer` — генератор компактного индекса из `schemaorg-current-https.jsonld`.

---

## Требования для локальной разработки

Для сборки и запуска проекта потребуются:
- **Rust** (`rustup` + toolchain + таргет `wasm32-unknown-unknown`)
- **wasm-pack** (для сборки `crates/schema-wasm`)
- **Node.js 22+** (проверено: `v26.4.0`) и `npm` (`11.17.0`)
- **Docker** (для локальной PostgreSQL и опциональной контейнеризованной сборки Rust)
