package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/lib/pq"
)

// ErrNotFound: no such row.
var ErrNotFound = errors.New("store: not found")

// ErrExists: a row with that unique name is already there.
var ErrExists = errors.New("store: already exists")

// Admin is an admin account. PasswordHash is bcrypt and never leaves the server.
type Admin struct {
	ID           int64      `json:"id"`
	Username     string     `json:"username"`
	PasswordHash string     `json:"-"`
	Role         string     `json:"role"`
	Disabled     bool       `json:"disabled"`
	CreatedAt    time.Time  `json:"createdAt"`
	LastLoginAt  *time.Time `json:"lastLoginAt,omitempty"`
}

const adminCols = `id, username, password_hash, role, disabled, created_at, last_login_at`

func scanAdmin(row interface{ Scan(...any) error }) (Admin, error) {
	var a Admin
	var last sql.NullTime
	err := row.Scan(&a.ID, &a.Username, &a.PasswordHash, &a.Role, &a.Disabled, &a.CreatedAt, &last)
	if errors.Is(err, sql.ErrNoRows) {
		return Admin{}, ErrNotFound
	}
	if last.Valid {
		a.LastLoginAt = &last.Time
	}
	return a, err
}

// AdminCount is how many admin accounts exist (0 = the first may be created from env).
func (s *Store) AdminCount(ctx context.Context) (int, error) {
	if s.DB == nil {
		return 0, ErrUnavailable
	}
	var n int
	err := s.DB.QueryRowContext(ctx, `SELECT count(*) FROM admins`).Scan(&n)
	return n, err
}

// CreateAdmin adds an account and returns its id.
func (s *Store) CreateAdmin(ctx context.Context, username, hash, role string) (int64, error) {
	if s.DB == nil {
		return 0, ErrUnavailable
	}
	var id int64
	err := s.DB.QueryRowContext(ctx,
		`INSERT INTO admins (username, password_hash, role) VALUES ($1, $2, $3) RETURNING id`,
		username, hash, role).Scan(&id)
	var pe *pq.Error
	if errors.As(err, &pe) && pe.Code == "23505" {
		return 0, ErrExists
	}
	return id, err
}

func (s *Store) AdminByName(ctx context.Context, username string) (Admin, error) {
	if s.DB == nil {
		return Admin{}, ErrUnavailable
	}
	return scanAdmin(s.DB.QueryRowContext(ctx, `SELECT `+adminCols+` FROM admins WHERE username = $1`, username))
}

func (s *Store) AdminByID(ctx context.Context, id int64) (Admin, error) {
	if s.DB == nil {
		return Admin{}, ErrUnavailable
	}
	return scanAdmin(s.DB.QueryRowContext(ctx, `SELECT `+adminCols+` FROM admins WHERE id = $1`, id))
}

func (s *Store) SetAdminPassword(ctx context.Context, id int64, hash string) error {
	if s.DB == nil {
		return ErrUnavailable
	}
	_, err := s.DB.ExecContext(ctx, `UPDATE admins SET password_hash = $2 WHERE id = $1`, id, hash)
	return err
}

func (s *Store) TouchAdminLogin(ctx context.Context, id int64) error {
	if s.DB == nil {
		return ErrUnavailable
	}
	_, err := s.DB.ExecContext(ctx, `UPDATE admins SET last_login_at = now() WHERE id = $1`, id)
	return err
}

// AuditEntry is one line of the audit log. AdminID is nil for a failed sign-in.
type AuditEntry struct {
	ID        int64           `json:"id"`
	At        time.Time       `json:"at"`
	AdminID   *int64          `json:"adminId,omitempty"`
	AdminName string          `json:"adminName"`
	Action    string          `json:"action"`
	Target    string          `json:"target"`
	Before    json.RawMessage `json:"before,omitempty"`
	After     json.RawMessage `json:"after,omitempty"`
	IP        string          `json:"ip"`
}

// Audit writes one entry; At and ID are set by the database.
func (s *Store) Audit(ctx context.Context, e AuditEntry) error {
	if s.DB == nil {
		return ErrUnavailable
	}
	nullJSON := func(b json.RawMessage) any {
		if len(b) == 0 {
			return nil
		}
		return []byte(b)
	}
	_, err := s.DB.ExecContext(ctx, `
		INSERT INTO audit_log (admin_id, admin_name, action, target, before, after, ip)
		VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		e.AdminID, e.AdminName, e.Action, e.Target, nullJSON(e.Before), nullJSON(e.After), e.IP)
	return err
}

// AuditLog returns the newest entries first, at most limit, older than beforeID when it is > 0.
func (s *Store) AuditLog(ctx context.Context, limit int, beforeID int64) ([]AuditEntry, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id, at, admin_id, admin_name, action, target, before, after, ip FROM audit_log
		WHERE ($2 = 0 OR id < $2) ORDER BY id DESC LIMIT $1`, limit, beforeID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AuditEntry{}
	for rows.Next() {
		var e AuditEntry
		var adminID sql.NullInt64
		var before, after []byte
		if err := rows.Scan(&e.ID, &e.At, &adminID, &e.AdminName, &e.Action, &e.Target, &before, &after, &e.IP); err != nil {
			return nil, err
		}
		if adminID.Valid {
			e.AdminID = &adminID.Int64
		}
		e.Before, e.After = before, after
		out = append(out, e)
	}
	return out, rows.Err()
}

// ListAdmins returns every admin account, oldest first.
func (s *Store) ListAdmins(ctx context.Context) ([]Admin, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT `+adminCols+` FROM admins ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Admin{}
	for rows.Next() {
		a, err := scanAdmin(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// UpdateAdmin changes an account's role and/or disabled flag (nil = leave as is).
func (s *Store) UpdateAdmin(ctx context.Context, id int64, role *string, disabled *bool) error {
	if s.DB == nil {
		return ErrUnavailable
	}
	res, err := s.DB.ExecContext(ctx, `
		UPDATE admins SET role = coalesce($2, role), disabled = coalesce($3, disabled) WHERE id = $1`, id, role, disabled)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}
