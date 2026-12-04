// Run: node --test --experimental-strip-types tests/unit/admin/format.test.ts
// The admin's number, time and date-range helpers (web/src/admin/format.ts) and its
// check of a typed setting value against the YAML definition (settings-form.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays, fmtAgo, fmtBucket, fmtBytes, fmtDuration, fmtInt, fmtPct, fmtWhen, humanize, isDate, lastDays, rangeDays, rangeProblem, shortId, todayIn,
} from "../../../web/src/admin/format.ts";
import { parseSettingInput, settingText } from "../../../web/src/admin/settings-form.ts";

test("durations show their two largest units", () => {
  assert.equal(fmtDuration(0), "0s");
  assert.equal(fmtDuration(38_400), "38s");
  assert.equal(fmtDuration(754_000), "12m 34s");
  assert.equal(fmtDuration(3_900_000), "1h 05m");
  assert.equal(fmtDuration(90_000_000), "1d 01h");
  assert.equal(fmtDuration(-1), "—");
});

test("counts, sizes and percentages read the way a table needs them", () => {
  assert.equal(fmtInt(1234567), "1,234,567");
  assert.equal(fmtInt(Number.NaN), "—");
  assert.equal(fmtBytes(512), "512 B");
  assert.equal(fmtBytes(3100), "3.0 KB");
  assert.equal(fmtBytes(5 * 1024 * 1024), "5.0 MB");
  assert.equal(fmtPct(380, 600), "63%");
  assert.equal(fmtPct(1, 0), "—"); // nothing to divide by is not 0%
});

test("an instant is written in the admin's time zone, not the machine's", () => {
  const iso = "2026-12-03T20:30:15Z";
  assert.equal(fmtWhen(iso, "UTC"), "2026-12-03 20:30");
  assert.equal(fmtWhen(iso, "Asia/Ho_Chi_Minh"), "2026-12-04 03:30"); // UTC+7 crosses midnight
  assert.equal(fmtWhen(iso, "Asia/Ho_Chi_Minh", true), "2026-12-04 03:30:15");
  assert.equal(fmtWhen("not a date", "UTC"), "—");
  assert.equal(todayIn("Asia/Ho_Chi_Minh", new Date(iso)), "2026-12-04");
  assert.equal(todayIn("UTC", new Date(iso)), "2026-12-03");
});

test("how long ago is coarse and never negative", () => {
  const now = new Date("2026-12-04T12:00:00Z");
  assert.equal(fmtAgo("2026-12-04T11:59:40Z", now), "just now");
  assert.equal(fmtAgo("2026-12-04T11:55:00Z", now), "5 min ago");
  assert.equal(fmtAgo("2026-12-04T09:00:00Z", now), "3 h ago");
  assert.equal(fmtAgo("2026-12-02T12:00:00Z", now), "2 d ago");
  assert.equal(fmtAgo("2026-12-04T12:05:00Z", now), "just now"); // a clock a little ahead
});

test("chart buckets, ids and setting keys get short labels", () => {
  assert.equal(fmtBucket("2026-12-04T00:00", "day"), "Dec 4");
  assert.equal(fmtBucket("2026-12-04T14:00", "hour"), "Dec 4 14:00");
  assert.equal(shortId("a1b2c3d4-0000-4000-8000-000000000001"), "a1b2c3d4");
  assert.equal(humanize("incenseStart"), "Incense start");
  assert.equal(humanize("maxBodyKB"), "Max body kb");
  assert.equal(humanize("cap"), "Cap");
});

test("date ranges count both ends and refuse what the server would", () => {
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(addDays("2024-03-01", -1), "2024-02-29"); // leap year
  assert.equal(rangeDays("2026-12-04", "2026-12-04"), 1);
  assert.deepEqual(lastDays(7, "2026-12-04"), { from: "2026-11-28", to: "2026-12-04" });
  assert.equal(isDate("2026-02-30"), false);
  assert.equal(isDate("2026-2-3"), false);
  assert.equal(rangeProblem("2026-12-01", "2026-12-04", 366), null);
  assert.match(rangeProblem("2026-12-05", "2026-12-04", 366)!, /after the end/);
  assert.match(rangeProblem("2025-01-01", "2026-12-04", 366)!, /At most 366 days/);
  assert.match(rangeProblem("", "2026-12-04", 366)!, /Pick a start/);
});

test("a typed setting value is checked against its YAML type, range and options", () => {
  const int = { type: "int" as const, min: 0, max: 20 };
  assert.deepEqual(parseSettingInput(int, "5"), { ok: true, value: 5 });
  assert.deepEqual(parseSettingInput(int, " 20 "), { ok: true, value: 20 }); // the bound itself is allowed
  assert.deepEqual(parseSettingInput(int, "21"), { ok: false, error: "At most 20." });
  assert.deepEqual(parseSettingInput(int, "-1"), { ok: false, error: "At least 0." });
  assert.deepEqual(parseSettingInput(int, "2.5"), { ok: false, error: "Must be a whole number." });
  assert.deepEqual(parseSettingInput(int, ""), { ok: false, error: "Enter a value." });
  assert.deepEqual(parseSettingInput(int, "abc"), { ok: false, error: "Must be a number." });
  assert.deepEqual(parseSettingInput({ type: "number", min: 0, max: 2 }, "0.4"), { ok: true, value: 0.4 });
  assert.deepEqual(parseSettingInput({ type: "bool" }, true), { ok: true, value: true });
  assert.deepEqual(parseSettingInput({ type: "bool" }, "maybe"), { ok: false, error: "Must be on or off." });
  const en = { type: "enum" as const, options: ["slow", "normal", "fast"] };
  assert.deepEqual(parseSettingInput(en, "fast"), { ok: true, value: "fast" });
  assert.equal(parseSettingInput(en, "warp").ok, false);
  assert.equal(settingText(false), "off");
  assert.equal(settingText(4), "4");
});
