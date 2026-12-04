-- Admin accounts and the audit log of everything they do. Players are never admins:
-- this is a separate table with its own sign-in (POST /api/admin/login).

CREATE TABLE IF NOT EXISTS admins (
    id             BIGSERIAL PRIMARY KEY,
    username       TEXT NOT NULL UNIQUE,
    password_hash  TEXT NOT NULL,                -- bcrypt
    role           TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'viewer')),
    disabled       BOOLEAN NOT NULL DEFAULT false,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_login_at  TIMESTAMPTZ
);

-- One row per admin action and sign-in attempt. admin_name is kept as written so the
-- row still reads right if the account is renamed or removed.
CREATE TABLE IF NOT EXISTS audit_log (
    id          BIGSERIAL PRIMARY KEY,
    at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    admin_id    BIGINT REFERENCES admins(id) ON DELETE SET NULL,
    admin_name  TEXT NOT NULL DEFAULT '',
    action      TEXT NOT NULL,               -- login, login_failed, logout, password, config_set, save_delete, ...
    target      TEXT NOT NULL DEFAULT '',    -- what it acted on: a setting key, a player id, a slot
    before      JSONB,
    after       JSONB,
    ip          TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log (at);
CREATE INDEX IF NOT EXISTS audit_log_admin ON audit_log (admin_id, at);
