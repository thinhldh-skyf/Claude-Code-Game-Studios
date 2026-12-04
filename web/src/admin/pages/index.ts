// Every admin page, in nav order. Pages marked adminOnly are hidden from viewers (the
// server refuses their API calls to viewers as well).
import type { PageDef } from "../ctx";
import { accounts } from "./accounts";
import { overview } from "./overview";
import { players, saves, sessions } from "./players";
import { realtime } from "./realtime";
import { errors, funnel, puzzles } from "./reports";
import { settings } from "./settings";
import { audit, logs } from "./system";

export const PAGES: PageDef[] = [
  { id: "overview", label: "Overview", icon: "home", group: "Reports", ranged: true, render: overview },
  { id: "realtime", label: "Realtime", icon: "live", group: "Reports", render: realtime },
  { id: "funnel", label: "Chapter progress", icon: "funnel", group: "Reports", ranged: true, render: funnel },
  { id: "puzzles", label: "Puzzles & hints", icon: "puzzle", group: "Reports", ranged: true, render: puzzles },
  { id: "errors", label: "Errors", icon: "alert", group: "Reports", ranged: true, render: errors },
  { id: "players", label: "Players", icon: "users", group: "Players", render: players },
  { id: "sessions", label: "Play sessions", icon: "clock", group: "Players", ranged: true, render: sessions },
  { id: "saves", label: "Save slots", icon: "save", group: "Players", render: saves },
  { id: "settings", label: "Game settings", icon: "sliders", group: "System", render: settings },
  { id: "logs", label: "Server logs", icon: "terminal", group: "System", render: logs },
  { id: "audit", label: "Audit log", icon: "shield", group: "System", adminOnly: true, render: audit },
  { id: "accounts", label: "Admin accounts", icon: "key", group: "System", adminOnly: true, render: accounts },
];
