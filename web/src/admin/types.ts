// Shapes of the admin API's JSON (server/internal/httpserver/admin*.go and the store
// types they return). Times are RFC 3339 strings; ids of players and sessions are UUIDs.

export type Role = "viewer" | "admin";

export interface Me {
  username: string;
  role: Role;
}

export interface Overview {
  playersTotal: number;
  playersNew: number;
  playersActive: number;
  sessions: number;
  sessionsEndedOk: number;
  playMsTotal: number;
  playMsMedian: number;
  liveSessions: number;
  liveWindowSecs: number;
  savesTotal: number;
  chaptersEnded: number;
  puzzlesSolved: number;
  hints: number;
  errors: number;
  devices: Record<string, number>;
  locales: Record<string, number>;
  from: string;
  to: string;
}

export interface SeriesPoint {
  t: string; // "YYYY-MM-DDTHH:MI" in the asked time zone
  sessions: number;
  players: number;
  newPlayers: number;
  playMs: number;
  chaptersEnded: number;
  puzzlesSolved: number;
  hints: number;
  errors: number;
}

export interface Series {
  bucket: "hour" | "day";
  tz: string;
  points: SeriesPoint[];
}

export interface FunnelRow {
  id: string;
  order: number;
  titleKey: string;
  playable: boolean;
  started: number;
  finished: number;
}

export interface SceneReach {
  scene: string;
  players: number;
  visits: number;
}

export interface PuzzleStat {
  chapter: string;
  puzzle: string;
  opened: number;
  solved: number;
  wrong: number;
  hints: number;
  freeHints: number;
  medianSolveSec: number | null;
}

export interface ErrorGroup {
  message: string;
  where: string;
  count: number;
  sessions: number;
  first: string;
  last: string;
  chapter: string;
  scene: string;
  version: string;
}

export interface PlayEvent {
  id: number;
  session: string;
  player: string;
  at: string;
  type: string;
  chapter?: string;
  scene?: string;
  puzzle?: string;
  data?: unknown;
}

export interface Page<T> {
  rows: T[];
  total: number;
}

export interface PlayerRow {
  id: string;
  createdAt: string;
  lastSeen: string;
  locale: string;
  sessions: number;
  playMs: number;
  saves: number;
  chapters: number;
}

export interface SaveRow {
  player: string;
  slot: number;
  label: string;
  chapter: string;
  updatedAt: string;
  bytes: number;
}

export interface PlaySession {
  id: string;
  player: string;
  started: string;
  lastSeen: string;
  ended?: string;
  activeMs: number;
  locale: string;
  device: string;
  viewport: string;
  version: string;
  events: number;
}

export interface PlayerDetail extends PlayerRow {
  progress: unknown;
  settings: unknown;
  saveSlots: SaveRow[];
  endings: string[];
  collection: string[];
  recentSessions: PlaySession[];
}

export type SettingType = "int" | "number" | "bool" | "enum";
export type SettingValue = number | boolean | string;

export interface Setting {
  key: string;
  full: string;
  type: SettingType;
  default: SettingValue;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  unit?: string;
  scope: "client" | "server" | "both";
  description: string;
  value: SettingValue;
  override?: { key: string; value: SettingValue; updatedBy: string; updatedAt: string };
}

export interface SettingGroup {
  id: string;
  label: string;
  settings: Setting[];
}

export interface ConfigView {
  groups: SettingGroup[];
  rules: string[];
  ignored: string[];
}

export interface LogLine {
  seq: number;
  at: string;
  level: string;
  msg: string;
  attrs?: Record<string, string>;
}

export interface LiveNow {
  sessions: number;
  players: number;
  eventsPerMinute: number;
  errorsPerMinute: number;
}

export interface LiveTick {
  at: string;
  now: LiveNow;
  events: PlayEvent[];
  logs: LogLine[];
  error?: string;
  liveWindowSec: number;
}

export interface AuditEntry {
  id: number;
  at: string;
  adminId?: number;
  adminName: string;
  action: string;
  target: string;
  before?: unknown;
  after?: unknown;
  ip: string;
}

export interface AdminAccount {
  id: number;
  username: string;
  role: Role;
  disabled: boolean;
  createdAt: string;
  lastLoginAt?: string;
}
