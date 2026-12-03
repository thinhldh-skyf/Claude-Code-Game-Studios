#!/usr/bin/env node
// Builds chapter content from its typed source.
//
// Every content/src/cN.ts (default export: ChapterSource, see content/src/lib.ts) becomes
// content/chapters/cN.json; its strings are merged into content/i18n/vi.json + en.json
// and its items/collectibles into content/game.json. Chapters without a source file
// (c1, c2: their committed JSON is their source) are left alone.
//
//   node tools/content/build.mjs           write the files
//   node tools/content/build.mjs --check   write nothing; exit 1 if any output differs
//                                          from what is committed (CI: "build is fresh")
//
// Run from anywhere; Node >= 22.6 (type stripping) loads the .ts sources directly.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mergeGame, mergeStrings, renderJson } from "./build-lib.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const check = process.argv.includes("--check");
const SRC = join(ROOT, "content/src");

const sources = [];
for (const f of readdirSync(SRC).filter((f) => /^c\d+\.ts$/.test(f)).sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1)))) {
  const mod = (await import(pathToFileURL(join(SRC, f)).href)).default;
  const id = f.replace(/\.ts$/, "");
  if (!mod?.chapter || mod.chapter.id !== id) throw new Error(`${f}: default export must be a ChapterSource whose chapter.id is "${id}"`);
  sources.push({ id, file: f, chapter: mod.chapter, strings: mod.strings ?? {}, items: mod.items, collection: mod.collection });
}

const read = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const outputs = new Map(); // repo path -> text
for (const s of sources) outputs.set(`content/chapters/${s.id}.json`, renderJson(s.chapter, 1));
const merged = mergeStrings(read("content/i18n/vi.json"), read("content/i18n/en.json"), sources);
if (merged.errors.length) {
  for (const e of merged.errors) console.error(`error: ${e}`);
  process.exit(1);
}
outputs.set("content/i18n/vi.json", renderJson(merged.vi, 1));
outputs.set("content/i18n/en.json", renderJson(merged.en, 1));
outputs.set("content/game.json", renderJson(mergeGame(read("content/game.json"), sources), 2));

const changed = [];
for (const [p, text] of outputs) {
  const abs = join(ROOT, p);
  const now = existsSync(abs) ? readFileSync(abs, "utf8") : null;
  if (now === text) continue;
  changed.push(p);
  if (!check) writeFileSync(abs, text);
}
for (const k of merged.stale) console.warn(`warning: ${k} is in the string tables but no chapter source declares it any more`);

const names = sources.map((s) => s.file).join(", ") || "none";
if (check) {
  if (changed.length) {
    console.error(`content build is stale (sources: ${names}). Differs from its source:\n  ${changed.join("\n  ")}\nRun: cd web && npm run content:build`);
    process.exit(1);
  }
  console.log(`content build is fresh (sources: ${names})`);
} else {
  console.log(changed.length ? `content built from ${names}; wrote:\n  ${changed.join("\n  ")}` : `content built from ${names}; nothing changed`);
}
