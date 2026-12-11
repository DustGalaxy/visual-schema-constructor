# Модель данных и контракты (Data Model v0.2)

Документ фиксирует:
1. Формат **Template IR / JSON-DSL** для редактора и Merge Engine.
2. Схему БД **PostgreSQL** (черновой DDL для миграций SQLx).
3. Контракты взаимодействия с коннекторами (**Discovery**, **Entity Sync**, **Snapshot Webhook**).

---

## 1. Спецификация Template IR / JSON-DSL

Все три уровня иерархии (`project_globals`, `templates`, `url_overrides`) хранятся в едином формате `GraphDocument`.  
`GraphDocument` — это объект с массивом узлов `nodes`.

### Структура `GraphDocument`

```json
{
  "ir_version": 1,
  "nodes": [
    {
      "id": "node_org",
      "@id": "{{site.url}}#organization",
      "@type": "Organization",
      "disabled": false,
      "fields": {
        "name": "{{global.brand_name}}",
        "url": "{{site.url}}",
        "telephone": "{{global.phone}}",
        "sameAs": [
          "https://t.me/agency_example",
          "https://www.linkedin.com/company/agency-example"
        ]
      }
    }
  ]
}
```

### Поддерживаемые директивы и выражения

#### 1.1. Ссылки `@id` и переменные с fallback
Выражения внутри строк задаются в `{{ ... }}`. Оператор `|` задаёт цепочку fallback слева направо (берётся первое непустое значение):

```json
{
  "id": "node_product",
  "@id": "{{page.url}}#product",
  "@type": "Product",
  "fields": {
    "name": "{{wc.title | wp.post_title}}",
    "brand": {
      "@id": "{{site.url}}#organization"
    },
    "offers": {
      "@type": "Offer",
      "price": "{{wc.sale_price | wc.price | \"0\"}}",
      "priceCurrency": "{{wc.currency | global.currency | \"USD\"}}"
    }
  }
}
```

#### 1.2. Условный пропуск узла или поля (`$if`)
Если условие `$if` вычисляется как пустое (`null`, `""`, `[]`, `false`), узел или конкретное поле исключается из итогового `@graph` без ошибки валидации:

```json
{
  "id": "node_article_video",
  "@id": "{{page.url}}#video",
  "@type": "VideoObject",
  "$if": "acf.youtube_url",
  "fields": {
    "name": "{{acf.video_title | wp.post_title}}",
    "embedUrl": "{{acf.youtube_url}}"
  }
}
```

Для отдельного поля:

```json
"aggregateRating": {
  "$if": "wc.review_count",
  "@type": "AggregateRating",
  "ratingValue": "{{wc.average_rating}}",
  "reviewCount": "{{wc.review_count}}"
}
```

#### 1.3. Циклы по массивам (`$repeat`)
Используется для динамических списков (`acf.faq_items`, `wp.breadcrumbs`, `wc.variations`).  
Доступные переменные внутри элемента: `{{item.<field>}}`, `{{item.index}}` (0-based), `{{item.position}}` (1-based).  
Политика `on_invalid`: `"skip_warn"` (пропустить битый элемент с Warning) или `"fail"` (заблокировать сборку).

```json
{
  "id": "node_faq",
  "@id": "{{page.url}}#faq",
  "@type": "FAQPage",
  "$if": "acf.faq_items",
  "fields": {
    "mainEntity": {
      "$repeat": {
        "source": "acf.faq_items",
        "on_invalid": "skip_warn",
        "template": {
          "@type": "Question",
          "name": "{{item.question}}",
          "acceptedAnswer": {
            "@type": "Answer",
            "text": "{{item.answer}}"
          }
        }
      }
    }
  }
}
```

#### 1.4. Переопределения в `url_overrides` (`disabled`, `$unset`, `$merge`)
В `url_overrides` узлы сопоставляются с родительским уровнем по `id` или `@id`:
- `disabled: true` — полностью отключает унаследованный узел на данном URL.
- `"$unset": true` — удаляет конкретное унаследованное поле.
- `"$merge"` на массивах: `"replace"` (по умолчанию), `"append"`, `"remove"`.

```json
{
  "ir_version": 1,
  "nodes": [
    {
      "id": "node_faq",
      "disabled": true
    },
    {
      "id": "node_org",
      "fields": {
        "faxNumber": { "$unset": true },
        "sameAs": {
          "$merge": "append",
          "items": ["https://youtube.com/@special_landing"]
        }
      }
    }
  ]
}
```

---

## 2. Схема базы данных PostgreSQL (Draft DDL)

Ниже приведена целевая структура таблиц для Фазы 1 (MVP) и задел под Фазу 2.

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Библиотека эталонных шаблонов агентства (без привязки к CMS)
CREATE TABLE blueprints (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    version     INTEGER NOT NULL DEFAULT 1,
    graph_ir    JSONB NOT NULL,
    slots_meta  JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Клиентские проекты (сайты)
CREATE TABLE projects (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL,
    allowed_host    TEXT NOT NULL, -- например, "example.com" (staging.* блокируется с 403)
    locales         TEXT[] NOT NULL DEFAULT ARRAY['en'],
    default_locale  TEXT NOT NULL DEFAULT 'en',
    api_key_hash    TEXT NOT NULL UNIQUE,
    hmac_secret_enc BYTEA NOT NULL,
    connector_type  TEXT NOT NULL CHECK (connector_type IN ('manual', 'wordpress', 'cloudflare')),
    settings        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Глобальные сущности и переменные проекта (по локалям)
CREATE TABLE project_globals (
    project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    locale      TEXT NOT NULL,
    graph_ir    JSONB NOT NULL,
    variables   JSONB NOT NULL DEFAULT '{}'::jsonb,
    version     INTEGER NOT NULL DEFAULT 1,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, locale)
);

-- 4. Шаблоны проекта (клонируются из blueprints или создаются с нуля)
CREATE TABLE templates (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id        UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    blueprint_id      UUID REFERENCES blueprints(id) ON DELETE SET NULL,
    blueprint_version INTEGER,
    name              TEXT NOT NULL,
    match_rules       JSONB NOT NULL, -- { "wp_post_type": "product" } или { "url_glob": "/services/*" }
    priority          INTEGER NOT NULL DEFAULT 100,
    graph_ir          JSONB NOT NULL,
    field_mappings    JSONB NOT NULL DEFAULT '{}'::jsonb,
    version           INTEGER NOT NULL DEFAULT 1,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_templates_project_priority ON templates (project_id, priority DESC);

-- 5. Страницы / сущности сайта и локальное зеркало публичных переменных
CREATE TABLE url_entities (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id       UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source_id        TEXT NOT NULL, -- например, "wp:post:142" или нормализованный URL для Edge/Manual
    canonical_url    TEXT NOT NULL,
    entity_type      TEXT NOT NULL, -- "post", "page", "product", "term", "url"
    locale           TEXT NOT NULL DEFAULT 'en',
    is_paginated     BOOLEAN NOT NULL DEFAULT false,
    variables_mirror JSONB NOT NULL DEFAULT '{}'::jsonb,
    last_synced_at   TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, source_id)
);

CREATE INDEX idx_url_entities_project_url ON url_entities (project_id, canonical_url);

-- 6. Точечные переопределения на уровне конкретной страницы
CREATE TABLE url_overrides (
    entity_id   UUID PRIMARY KEY REFERENCES url_entities(id) ON DELETE CASCADE,
    override_ir JSONB NOT NULL,
    version     INTEGER NOT NULL DEFAULT 1,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Иммутабельные снапшоты публикаций
CREATE TABLE snapshots (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    entity_id       UUID NOT NULL REFERENCES url_entities(id) ON DELETE CASCADE,
    version         INTEGER NOT NULL,
    compiled_jsonld JSONB NOT NULL,
    rendered_script TEXT NOT NULL, -- готовый экранированный <script type="application/ld+json">...</script>
    sha256          TEXT NOT NULL,
    gate_status     TEXT NOT NULL CHECK (gate_status IN ('pass', 'warning', 'error')),
    gate_report     JSONB NOT NULL,
    source_hashes   JSONB NOT NULL DEFAULT '{}'::jsonb, -- хеши Global/Template/Override/Variables на момент сборки
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (entity_id, version)
);

CREATE INDEX idx_snapshots_project_created ON snapshots (project_id, created_at DESC);

-- 8. Указатель на Last Known Good (LKG)
CREATE TABLE lkg_pointers (
    entity_id   UUID PRIMARY KEY REFERENCES url_entities(id) ON DELETE CASCADE,
    snapshot_id UUID NOT NULL REFERENCES snapshots(id),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 9. Очередь фоновых задач в PostgreSQL (без Redis)
CREATE TABLE jobs (
    id         BIGSERIAL PRIMARY KEY,
    kind       TEXT NOT NULL, -- 'rebuild_entity', 'cascade_rebuild', 'deliver_webhook', 'drift_check'
    payload    JSONB NOT NULL,
    status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
    attempts   INTEGER NOT NULL DEFAULT 0,
    run_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_at  TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_jobs_poll ON jobs (status, run_at) WHERE status = 'pending';

-- 10. Алерты Pre-publish Gate и Drift Monitor
CREATE TABLE alerts (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    entity_id  UUID REFERENCES url_entities(id) ON DELETE CASCADE,
    severity   TEXT NOT NULL CHECK (severity IN ('warning', 'critical')),
    code       TEXT NOT NULL,
    message    TEXT NOT NULL,
    context    JSONB NOT NULL DEFAULT '{}'::jsonb,
    status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_alerts_project_open ON alerts (project_id, status, created_at DESC);
```

---

## 3. Контракты коннекторов (JSON & HMAC)

### Безопасность всех запросов
Каждый запрос между сайтом (WP/Edge) и сервером Agency Schema Ops подписывается HMAC-SHA256:
- `X-SchemaOps-Project`: `<project_uuid>`
- `X-SchemaOps-Timestamp`: Unix timestamp в секундах (допустимое отклонение ±300 сек)
- `X-SchemaOps-Signature`: `hex(hmac_sha256(hmac_secret, timestamp + "." + raw_body))`

На сервере дополнительно проверяется соответствие домена в `url` / `X-SchemaOps-Host` полю `projects.allowed_host` (при несовпадении возвращается `403 Forbidden`).

---

### 3.1. WP Discovery Payload (`POST /api/v1/connectors/wp/discovery`)
Отправляется плагином при подключении или по кнопке обновления схемы полей для пикера в UI:

```json
{
  "site_url": "https://example.com",
  "environment": "production",
  "wp_version": "6.7.1",
  "plugins": {
    "woocommerce": "9.5.1",
    "acf": "6.3.11",
    "yoast_seo": "24.1"
  },
  "post_types": [
    { "name": "post", "label": "Posts" },
    { "name": "page", "label": "Pages" },
    { "name": "product", "label": "Products" }
  ],
  "taxonomies": [
    { "name": "category", "label": "Categories" },
    { "name": "product_cat", "label": "Product categories" }
  ],
  "fields": [
    { "key": "wp.post_title", "type": "string", "source": "wp" },
    { "key": "wp.post_excerpt", "type": "string", "source": "wp" },
    { "key": "wp.featured_image", "type": "url", "source": "wp" },
    { "key": "wp.breadcrumbs", "type": "array", "source": "wp" },
    { "key": "wc.price", "type": "number", "source": "woocommerce" },
    { "key": "wc.currency", "type": "string", "source": "woocommerce" },
    { "key": "acf.faq_items", "type": "array", "source": "acf" }
  ]
}
```

---

### 3.2. WP Entity Sync Payload (`POST /api/v1/connectors/wp/sync`)
Отправляется при первичном батч-синке или по хуку сохранения (`save_post`, `acf/save_post`, обновление товара WC):

```json
{
  "entities": [
    {
      "source_id": "wp:post:142",
      "url": "https://example.com/services/seo-audit/",
      "type": "service",
      "locale": "ru",
      "is_paginated": false,
      "fields": {
        "wp.post_title": "Технический SEO-аудит сайта",
        "wp.post_modified": "2026-12-10T14:20:00Z",
        "wc.price": "450",
        "wc.currency": "USD",
        "acf.faq_items": [
          {
            "question": "Сколько длится аудит?",
            "answer": "От 5 до 7 рабочих дней."
          }
        ]
      }
    }
  ]
}
```

---

### 3.3. Snapshot Delivery Webhook (Сервер → WP / Edge)
Отправляется сервером коннектору после успешной сборки (или публикации LKG):

```json
{
  "project_id": "2c8d3f2a-1e6c-4a0b-9c2d-9f4c1f0e8a11",
  "source_id": "wp:post:142",
  "canonical_url": "https://example.com/services/seo-audit/",
  "version": 12,
  "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "suppress_third_party": true,
  "flush_cache": true,
  "rendered_script": "<script type=\"application/ld+json\">\n{\"@context\":\"https://schema.org\",\"@graph\":[...]}\n</script>"
}
```
