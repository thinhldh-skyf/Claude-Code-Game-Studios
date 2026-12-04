// Package cache wraps Redis for session storage with an in-memory fallback,
// so the server keeps working (single-instance) even if Redis is unavailable.
package cache

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

var ErrMiss = errors.New("cache: miss")

type Cache struct {
	rdb *redis.Client // nil when Redis is unreachable

	mu  sync.RWMutex
	mem map[string]memItem
}

type memItem struct {
	val string
	exp time.Time
}

// New dials Redis. A failed ping is non-fatal: the returned Cache transparently
// uses an in-process map instead, and Healthy() reports false.
func New(ctx context.Context, addr, pass string, db int) *Cache {
	c := &Cache{mem: make(map[string]memItem)}
	rdb := redis.NewClient(&redis.Options{Addr: addr, Password: pass, DB: db})
	pctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if err := rdb.Ping(pctx).Err(); err != nil {
		slog.Warn("redis unavailable, using in-memory session fallback", "addr", addr, "err", err)
		_ = rdb.Close()
		go c.gc() // the map is only used without Redis; expired entries must not pile up
		return c
	}
	slog.Info("redis connected", "addr", addr)
	c.rdb = rdb
	return c
}

// NewMemory is a cache that never tries Redis (tests, single-instance tools).
func NewMemory() *Cache { return &Cache{mem: make(map[string]memItem)} }

func (c *Cache) Healthy() bool { return c.rdb != nil }

func (c *Cache) Set(ctx context.Context, key, val string, ttl time.Duration) error {
	if c.rdb != nil {
		return c.rdb.Set(ctx, key, val, ttl).Err()
	}
	c.mu.Lock()
	c.mem[key] = memItem{val: val, exp: time.Now().Add(ttl)}
	c.mu.Unlock()
	return nil
}

func (c *Cache) Get(ctx context.Context, key string) (string, error) {
	if c.rdb != nil {
		v, err := c.rdb.Get(ctx, key).Result()
		if err == redis.Nil {
			return "", ErrMiss
		}
		return v, err
	}
	c.mu.RLock()
	it, ok := c.mem[key]
	c.mu.RUnlock()
	if !ok || time.Now().After(it.exp) {
		return "", ErrMiss
	}
	return it.val, nil
}

func (c *Cache) Del(ctx context.Context, key string) error {
	if c.rdb != nil {
		return c.rdb.Del(ctx, key).Err()
	}
	c.mu.Lock()
	delete(c.mem, key)
	c.mu.Unlock()
	return nil
}

func (c *Cache) Close() error {
	if c.rdb != nil {
		return c.rdb.Close()
	}
	return nil
}

func (c *Cache) gc() {
	t := time.NewTicker(10 * time.Minute)
	defer t.Stop()
	for range t.C {
		now := time.Now()
		c.mu.Lock()
		for k, v := range c.mem {
			if now.After(v.exp) {
				delete(c.mem, k)
			}
		}
		c.mu.Unlock()
	}
}
