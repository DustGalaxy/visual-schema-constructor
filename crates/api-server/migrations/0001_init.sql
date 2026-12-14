CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS blueprints (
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

CREATE TABLE IF NOT EXISTS projects (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL,
    allowed_host    TEXT NOT NULL,
    locales         TEXT[] NOT NULL DEFAULT ARRAY['en'],
    default_locale  TEXT NOT NULL DEFAULT 'en',
    api_key_hash    TEXT NOT NULL UNIQUE,
    hmac_secret_enc BYTEA NOT NULL,
    connector_type  TEXT NOT NULL CHECK (connector_type IN ('manual', 'wordpress', 'cloudflare')),
    settings        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS project_globals (
    project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    locale      TEXT NOT NULL,
    graph_ir    JSONB NOT NULL,
    variables   JSONB NOT NULL DEFAULT '{}'::jsonb,
    version     INTEGER NOT NULL DEFAULT 1,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, locale)
);

CREATE TABLE IF NOT EXISTS templates (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id        UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    blueprint_id      UUID REFERENCES blueprints(id) ON DELETE SET NULL,
    blueprint_version INTEGER,
    name              TEXT NOT NULL,
    match_rules       JSONB NOT NULL,
    priority          INTEGER NOT NULL DEFAULT 100,
    graph_ir          JSONB NOT NULL,
    field_mappings    JSONB NOT NULL DEFAULT '{}'::jsonb,
    version           INTEGER NOT NULL DEFAULT 1,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_templates_project_priority
    ON templates (project_id, priority DESC);

CREATE TABLE IF NOT EXISTS url_entities (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id       UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source_id        TEXT NOT NULL,
    canonical_url    TEXT NOT NULL,
    entity_type      TEXT NOT NULL,
    locale           TEXT NOT NULL DEFAULT 'en',
    is_paginated     BOOLEAN NOT NULL DEFAULT false,
    variables_mirror JSONB NOT NULL DEFAULT '{}'::jsonb,
    last_synced_at   TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, source_id)
);

CREATE INDEX IF NOT EXISTS idx_url_entities_project_url
    ON url_entities (project_id, canonical_url);

CREATE TABLE IF NOT EXISTS url_overrides (
    entity_id   UUID PRIMARY KEY REFERENCES url_entities(id) ON DELETE CASCADE,
    override_ir JSONB NOT NULL,
    version     INTEGER NOT NULL DEFAULT 1,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS snapshots (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    entity_id       UUID NOT NULL REFERENCES url_entities(id) ON DELETE CASCADE,
    version         INTEGER NOT NULL,
    compiled_jsonld JSONB NOT NULL,
    rendered_script TEXT NOT NULL,
    sha256          TEXT NOT NULL,
    gate_status     TEXT NOT NULL CHECK (gate_status IN ('pass', 'warning', 'error')),
    gate_report     JSONB NOT NULL,
    source_hashes   JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (entity_id, version)
);

CREATE INDEX IF NOT EXISTS idx_snapshots_project_created
    ON snapshots (project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS lkg_pointers (
    entity_id   UUID PRIMARY KEY REFERENCES url_entities(id) ON DELETE CASCADE,
    snapshot_id UUID NOT NULL REFERENCES snapshots(id),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jobs (
    id         BIGSERIAL PRIMARY KEY,
    kind       TEXT NOT NULL,
    payload    JSONB NOT NULL,
    status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
    attempts   INTEGER NOT NULL DEFAULT 0,
    run_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_at  TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_jobs_poll
    ON jobs (status, run_at) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS alerts (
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

CREATE INDEX IF NOT EXISTS idx_alerts_project_open
    ON alerts (project_id, status, created_at DESC);
