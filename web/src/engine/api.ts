// Thin API client for the Go backend. Every call degrades gracefully: on any
// network/DB error it returns null/false so the caller can fall back to
// localStorage. The game is fully playable even with the backend offline.
import type { Locale } from "./types";

export interface SaveMeta {
  slot: number;
  label: string;
  chapter: string;
  updatedAt: string;
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T | null> {
  try {
    const res = await fetch(path, {
      method,
      credentials: "include",
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("application/json")) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export const api = {
  async session(locale: Locale): Promise<{ playerId: string; persisted?: boolean } | null> {
    return req("POST", "/api/session", { locale });
  },
  async health(): Promise<{ postgres: boolean; redis: boolean } | null> {
    return req("GET", "/api/health");
  },
  getSettings: () => req<Record<string, unknown>>("GET", "/api/settings"),
  putSettings: (data: unknown) => req("PUT", "/api/settings", data),

  listSaves: () => req<SaveMeta[]>("GET", "/api/saves"),
  getSave: (slot: number) => req<Record<string, unknown>>("GET", `/api/saves/${slot}`),
  putSave: (slot: number, data: unknown, label: string, chapter: string) =>
    req("PUT", `/api/saves/${slot}`, { data, label, chapter }),
  deleteSave: (slot: number) => req("DELETE", `/api/saves/${slot}`),

  getProgress: () => req<Record<string, unknown>>("GET", "/api/progress"),
  putProgress: (data: unknown) => req("PUT", "/api/progress", data),

  listCollection: () => req<string[]>("GET", "/api/collection"),
  unlockCollection: (id: string) => req("POST", `/api/collection/${encodeURIComponent(id)}`),
  listEndings: () => req<string[]>("GET", "/api/endings"),
  unlockEnding: (id: string) => req("POST", `/api/endings/${encodeURIComponent(id)}`),
};
