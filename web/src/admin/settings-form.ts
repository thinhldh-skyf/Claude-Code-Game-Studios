// Reads what the admin typed into a setting's field and checks it against the setting's
// YAML definition before it is sent. The server checks again (and also the rules
// between settings); this only spares a round trip and says what is wrong in place.
import type { Setting, SettingValue } from "./types";

export type Parsed = { ok: true; value: SettingValue } | { ok: false; error: string };

/** Parses a raw input (text for numbers and enums, a boolean for a switch). */
export function parseSettingInput(s: Pick<Setting, "type" | "min" | "max" | "options">, raw: string | boolean): Parsed {
  switch (s.type) {
    case "bool":
      if (typeof raw === "boolean") return { ok: true, value: raw };
      if (raw === "true" || raw === "false") return { ok: true, value: raw === "true" };
      return { ok: false, error: "Must be on or off." };
    case "enum": {
      const v = String(raw);
      if (!s.options?.includes(v)) return { ok: false, error: `Must be one of: ${(s.options ?? []).join(", ")}.` };
      return { ok: true, value: v };
    }
    case "int":
    case "number": {
      const text = String(raw).trim();
      if (text === "") return { ok: false, error: "Enter a value." };
      const n = Number(text);
      if (!Number.isFinite(n)) return { ok: false, error: "Must be a number." };
      if (s.type === "int" && !Number.isInteger(n)) return { ok: false, error: "Must be a whole number." };
      if (s.min !== undefined && n < s.min) return { ok: false, error: `At least ${s.min}.` };
      if (s.max !== undefined && n > s.max) return { ok: false, error: `At most ${s.max}.` };
      return { ok: true, value: n };
    }
  }
}

/** A setting value as its field shows it. */
export function settingText(v: SettingValue): string {
  return typeof v === "boolean" ? (v ? "on" : "off") : String(v);
}
