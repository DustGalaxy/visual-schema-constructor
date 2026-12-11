# Дорожная карта разработки (MVP Roadmap)

## 1. Целевая структура монорепозитория

```text
visual-schema-constructor/
├── Cargo.toml                  # Rust workspace
├── crates/
│   ├── schema-core/            # Чистое ядро: IR, Merge Engine, Normalizer, Pre-publish Gate, <script> renderer
│   ├── schema-wasm/            # wasm-bindgen обёртка над schema-core для браузера
│   └── api/                    # Axum + Tokio + SQLx сервер, миграции, фоновый воркер очереди jobs
├── apps/
│   └── web/                    # React + TypeScript + Vite + Tailwind + Monaco Control Plane UI
├── connectors/
│   ├── wordpress/              # Тонкий PHP-плагин для WordPress (Фаза 1)
│   └── cloudflare-worker/      # Edge-коннектор HTMLRewriter + KV (Фаза 2)
├── data/
│   ├── rules/                  # Декларативные rule-packs Google Rich Results (YAML/JSON)
│   └── schemaorg/              # Скомпилированный компактный индекс Schema.org
├── tools/
│   └── schemaorg-indexer/      # Утилита сборки компактного индекса из schemaorg-current-https.jsonld
└── docs/
    ├── architecture.md
    ├── data-model.md
    └── mvp-roadmap.md
```

---

## 2. Фаза 1 (MVP) — Вертикальные срезы

### Срез 1.1: `schema-core` + Индексатор Schema.org + Unit-тесты
**Цель:** рабочее детерминированное ядро компиляции и валидации на Rust без привязки к БД и браузеру.
- Настроить Rust workspace (`crates/schema-core`, `tools/schemaorg-indexer`).
- Реализовать `schemaorg-indexer`: загрузка/парсинг `schemaorg-current-https.jsonld` → компактный JSON-индекс (типы, `subClassOf`, свойства, `rangeIncludes`, описания).
- Реализовать структуры `GraphDocument` (Template IR: `$if`, `$repeat`, `$unset`, `$merge`, `{{var | fallback}}`).
- Реализовать **Merge Engine** (`Global -> Template -> URL Override`), нормализатор URL/телефонов/цен/дат и очистку пустых полей.
- Реализовать **Pre-publish Gate**:
  - Schema Core (валидность типов, свойств, `@id`, защита от циклов).
  - Security & Sanity (XSS-экранирование `</script>`, `<!--`, `]]>`, `price <= 0`).
  - Декларативные правила Google Rich Results (`data/rules/`) для 8 базовых типов: `Organization`, `LocalBusiness`, `WebSite`, `BreadcrumbList`, `Article`/`BlogPosting`, `Product`, `Service`, `FAQPage`.
- **Критерий готовности:** golden-тесты на слияние, циклы `$repeat`, пагинацию, XSS-экранирование и отчёты Gate проходят через `cargo test`.

### Срез 1.2: `schema-wasm` + Control Plane UI + Ручной экспорт `<script>`
**Цель:** пользователь может создать схему в браузере, проверить на тестовых переменных и получить готовый безопасный `<script>`.
- Собрать `crates/schema-wasm` и подключить в `apps/web` (React + Vite + Tailwind + Monaco Editor).
- Подгружать компактный индекс Schema.org как отдельный кешируемый JSON-ассет (не внутри `.wasm`).
- Реализовать UI-редактор на базе Template IR:
  - Управление уровнями `Global` / `Template` / `URL Override`.
  - **Property Inspector** (поля Required / Recommended / Optional, пикер переменных).
  - **JSON-DSL View** (Monaco) с двусторонней синхронизацией с формами.
  - **Live Compiled JSON-LD Preview** + панель ошибок/варнингов Pre-publish Gate.
  - Односторонний импорт внешнего JSON-LD в узлы IR.
  - Кнопка копирования и экспорта готового `<script type="application/ld+json">`.
- **Критерий готовности:** любой из 8 базовых типов собирается и валидируется в браузере в реальном времени без бэкенда.

### Срез 1.3: Backend API + PostgreSQL + LKG-версионирование
**Цель:** постоянное хранение проектов, версий, снапшотов и откат в 1 клик.
- Поднять PostgreSQL (Docker Compose) и SQLx-миграции по `docs/data-model.md`.
- Реализовать REST API в `crates/api`:
  - CRUD для `blueprints`, `projects`, `project_globals`, `templates`, `url_entities`, `url_overrides`.
  - Эндпоинт `publish`: запуск `schema-core`, сохранение иммутабельного `snapshot`, обновление `lkg_pointers` только при статусе `pass` или `warning`.
  - Эндпоинт `diff` и `rollback` в 1 клик (переключение LKG / создание нового снапшота).
  - Защита `allowed_host` и генерация API-ключа + HMAC-секрета проекта.
- Подключить `apps/web` к `crates/api`.
- **Критерий готовности:** при публикации с ошибкой Gate публикация блокируется, активный LKG сохраняется; откат возвращает предыдущую валидную версию.

### Срез 1.4: WordPress-коннектор (`connectors/wordpress`)
**Цель:** автоматический синк переменных с WP-сайта и zero-impact отдача снапшотов в `<head>`.
- Реализовать плагин WordPress:
  - Настройки подключения (`Project ID`, `API Key`, `HMAC Secret`) + проверка `home_url()` и `wp_get_environment_type()` (автопауза на staging/dev).
  - **Discovery:** отправка списка `post_types`, таксономий и полей WP/WooCommerce/ACF.
  - **Sync:** батч-синк и хуки `save_post`, ACF, WooCommerce с HMAC-подписью.
  - **Webhook receiver:** приём готового `rendered_script` в локальную таблицу `wp_schemaops_snapshots`.
  - **Вывод в `<head>`** с точечным подавлением Yoast / Rank Math / WooCommerce JSON-LD только на страницах с активным снапшотом (по умолчанию) и сбросом кеша (WP Rocket, LiteSpeed, W3TC, SG Optimizer).
- **Критерий готовности:** сохранение товара/записи в WP обновляет переменные на сервере, сервер собирает снапшот и пушит его в WP, на странице выводится актуальный `<script>` без дублей.

---

## 3. Фаза 2 и Фаза 3 (Backlog)

### Фаза 2 (Масштаб и контроль)
- Визуальный **Graph Canvas** (`@xyflow/react`) с двусторонней синхронизацией с Template IR.
- **Cloudflare Worker** (`HTMLRewriter` + Edge KV) для статических сайтов и прочих CMS.
- **Каскадная пересборка** через таблицу `jobs` при изменении `project_globals` или `templates`.
- **Drift Monitor & Alerts:** post-publish и cron-проверки живых URL + сгруппированные уведомления в Telegram / Slack / Email.
- Полуавтоматическое обновление клиентских шаблонов при выходе новой версии Blueprint (через diff).

### Фаза 3 (Расширение)
- Опциональный DOM-экстрактор для статических HTML-страниц (выключен по умолчанию).
- Ролевая модель доступа (RBAC) и клиентские view-only дашборды.
- Интеграция с Wikidata (`sameAs` lookup).
