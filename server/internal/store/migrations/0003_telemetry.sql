-- Play data for the admin: one row per play session (a page load of the game, from
-- boot to close) and the events it sent. Players stay anonymous (the guest uuid);
-- nothing here names a person. Old rows are deleted after telemetry.retentionDays.

CREATE TABLE IF NOT EXISTS play_sessions (
    id            UUID PRIMARY KEY,           -- made by the client at boot
    player_id     UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    ended_at      TIMESTAMPTZ,                -- set by the page-close send; NULL = left without one
    active_ms     BIGINT NOT NULL DEFAULT 0,  -- time in a scene with the tab visible
    locale        TEXT NOT NULL DEFAULT '',
    device        TEXT NOT NULL DEFAULT '',   -- phone | tablet | desktop, from the screen size
    viewport      TEXT NOT NULL DEFAULT '',   -- "1280x720"
    version       TEXT NOT NULL DEFAULT ''    -- game.json version
);
CREATE INDEX IF NOT EXISTS play_sessions_started ON play_sessions (started_at);
CREATE INDEX IF NOT EXISTS play_sessions_player ON play_sessions (player_id, started_at);
CREATE INDEX IF NOT EXISTS play_sessions_seen ON play_sessions (last_seen_at);

CREATE TABLE IF NOT EXISTS events (
    id          BIGSERIAL PRIMARY KEY,
    session_id  UUID NOT NULL REFERENCES play_sessions(id) ON DELETE CASCADE,
    player_id   UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    at          TIMESTAMPTZ NOT NULL,
    type        TEXT NOT NULL,
    chapter     TEXT NOT NULL DEFAULT '',
    scene       TEXT NOT NULL DEFAULT '',
    puzzle      TEXT NOT NULL DEFAULT '',
    data        JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS events_at ON events (at);
CREATE INDEX IF NOT EXISTS events_type_at ON events (type, at);
CREATE INDEX IF NOT EXISTS events_session ON events (session_id, at);
