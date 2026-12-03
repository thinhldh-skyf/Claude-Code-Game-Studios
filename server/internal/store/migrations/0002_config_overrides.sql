-- Admin overrides of the game settings in config/game.yaml. One row per overridden
-- setting, keyed by its full key ("hints.cap"); no row means the YAML default applies.
-- The value is checked against the YAML's rules on write and again on every merge.

CREATE TABLE IF NOT EXISTS config_overrides (
    key         TEXT PRIMARY KEY,
    value       JSONB NOT NULL,
    updated_by  TEXT NOT NULL DEFAULT '',
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
