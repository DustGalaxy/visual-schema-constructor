ALTER TABLE projects
    ADD COLUMN IF NOT EXISTS connector_discovery JSONB,
    ADD COLUMN IF NOT EXISTS connector_webhook_url TEXT;
