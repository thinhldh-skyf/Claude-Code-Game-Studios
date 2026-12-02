-- Hình Nhân — initial schema. Guest-first: a player row is created on first visit,
-- no login required. All mutable game state is JSONB so the data-driven engine can
-- evolve its shape without schema churn.

CREATE TABLE IF NOT EXISTS players (
    id            UUID PRIMARY KEY,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    display_name  TEXT,
    locale        TEXT NOT NULL DEFAULT 'vi'
);

CREATE TABLE IF NOT EXISTS settings (
    player_id   UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    data        JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS saves (
    player_id   UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    slot        INTEGER NOT NULL,
    label       TEXT,
    chapter     TEXT,
    data        JSONB NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (player_id, slot)
);

CREATE TABLE IF NOT EXISTS progress (
    player_id   UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    data        JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS collection_items (
    player_id    UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    item_id      TEXT NOT NULL,
    unlocked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (player_id, item_id)
);

CREATE TABLE IF NOT EXISTS endings (
    player_id    UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    ending_id    TEXT NOT NULL,
    unlocked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (player_id, ending_id)
);
