#!/usr/bin/env node
// Content reference check for the data-driven chapters (rules: ./validate-lib.mjs).
// Prints problems and warnings; exits non-zero only on problems — a reference that
// points at nothing, an answer that can never be given, a string missing in a locale.
//   node tools/content/validate.mjs [chapterId ...]
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { checkContent, engineRefs } from "./validate-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const game = read("content/game.json");
const tables = Object.fromEntries(game.locales.map((l) => [l, read(`content/i18n/${l}.json`)]));
const wanted = process.argv.slice(2);
const all = game.chapters.map((info) => ({ info, data: read(`content/${info.file}`) }));
const engineDir = join(root, "web/src/engine");
const engine = engineRefs([...readdirSync(engineDir, { recursive: true }).filter((f) => f.endsWith(".ts")).map((f) => join(engineDir, f)), join(root, "web/src/main.ts")]
  .map((f) => readFileSync(f, "utf8")));

const r = checkContent({
  game, tables, engine,
  chapters: all.filter((c) => !wanted.length || wanted.includes(c.info.id)),
  allChapterData: all.map((c) => c.data),
  exists: (p) => existsSync(join(root, "content/assets", p)),
});
console.log(`checked ${r.keyCount} content keys + ${engine.keys.length} engine keys across ${Object.keys(tables).join("/")}; vi-only keys: ${r.viOnly}`);
for (const w of r.warnings) console.log(`warning: ${w}`);
if (r.problems.length) { console.log(r.problems.join("\n")); process.exit(1); }
console.log("no dangling references");
