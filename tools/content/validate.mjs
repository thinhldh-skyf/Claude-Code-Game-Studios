#!/usr/bin/env node
// Content reference check for the data-driven chapters. Lists what it finds;
// exits non-zero only when a reference points at nothing.
//   node tools/content/validate.mjs [chapterId ...]
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const game = read("content/game.json");
const tables = Object.fromEntries(game.locales.map((l) => [l, read(`content/i18n/${l}.json`)]));
const wanted = process.argv.slice(2);
const problems = [];
const keys = new Set();

const KEY_FIELDS = new Set(["text", "altKey", "mirrorKey", "orderKey", "speaker", "labelKey", "hintKey", "titleKey", "promptKey", "wrongKey", "revealKey",
  "coverKey", "signatureKey", "chapterLabelKey", "clockKey", "bodyKey", "nameKey", "descKey", "subtitleKey",
  "placeKey", "sayKey", "flipKey", "logKey", "captionKey", "noteKey", "key", "carveKey",
  "refTitleKey", "amKey", "tieuKey", "thanhKey", "pickKey", "castLabelKey", "placeholderKey", "foundKey", "countKey", "scareKey"]);
const KEY_LISTS = new Set(["bodyKeys", "lineKeys", "textKeys", "levels", "options", "accentKeys", "notesKeys", "refKeys"]);

function walk(node, visit, path = "") {
  if (Array.isArray(node)) node.forEach((n, i) => walk(n, visit, `${path}[${i}]`));
  else if (node && typeof node === "object") {
    visit(node, path);
    for (const [k, v] of Object.entries(node)) walk(v, visit, `${path}.${k}`);
  }
}

walk(game, (n) => { for (const [k, v] of Object.entries(n)) if (KEY_FIELDS.has(k) && typeof v === "string") keys.add(v); });
for (const it of Object.values(game.items)) if (it.icon && !existsSync(join(root, "content/assets", it.icon))) problems.push(`item icon missing: ${it.icon}`);

for (const ch of game.chapters.filter((c) => !wanted.length || wanted.includes(c.id))) {
  const data = read(`content/${ch.file}`);
  const scenes = new Set(Object.keys(data.scenes));
  const chapterPuzzles = new Set(Object.keys(data.puzzles ?? {}));
  if (!scenes.has(ch.startScene)) problems.push(`${ch.id}: start scene ${ch.startScene} missing`);
  for (const [sid, scene] of Object.entries(data.scenes)) {
    const local = new Set(Object.keys(scene.puzzles ?? {}));
    // The inventory bar owns the bottom strip of the 1280×720 stage (top edge ≈ 610):
    // a hotspot whose 46px ring reaches below y=596 hides under it.
    for (const h of scene.hotspots ?? []) if (h.y > 550) problems.push(`${ch.id}/${sid}: hotspot ${h.id} at y=${h.y} sits under the inventory bar (max 550)`);
    if (scene.bg && !existsSync(join(root, "content/assets", scene.bg))) problems.push(`${ch.id}/${sid}: bg missing ${scene.bg}`);
    walk(scene, (n, path) => {
      if (n.op === "goto" && !n.scene.startsWith("@") && !scenes.has(n.scene)) problems.push(`${ch.id}/${sid}${path}: goto ${n.scene} missing`);
      if (n.op === "puzzle" && !local.has(n.puzzle) && !chapterPuzzles.has(n.puzzle)) problems.push(`${ch.id}/${sid}${path}: puzzle ${n.puzzle} missing`);
      if ((n.op === "give" || n.op === "take" || n.op === "inspect") && !game.items[n.item]) problems.push(`${ch.id}/${sid}${path}: item ${n.item} not in game.json`);
      if (n.has && !game.items[n.has]) problems.push(`${ch.id}/${sid}${path}: has ${n.has} not an item`);
      if (n.op === "vision" && n.img && !existsSync(join(root, "content/assets", n.img))) problems.push(`${ch.id}/${sid}${path}: vision img missing ${n.img}`);
      if (n.backdrop && !existsSync(join(root, "content/assets", n.backdrop))) problems.push(`${ch.id}/${sid}${path}: backdrop missing ${n.backdrop}`);
      if (n.kind === "search" && (!n.img || !existsSync(join(root, "content/assets", n.img)))) problems.push(`${ch.id}/${sid}${path}: search picture missing ${n.img}`);
      if (n.kind === "search" && !n.spots?.some((x) => x.target)) problems.push(`${ch.id}/${sid}${path}: search has no target spot`);
      if (n.kind === "reveal" && n.stage) for (const f of [n.stage.bg, n.stage.lamp]) if (!f || !existsSync(join(root, "content/assets", f))) problems.push(`${ch.id}/${sid}${path}: well stage picture missing ${f}`);
      if (n.img && n.labelKey && !existsSync(join(root, "content/assets", n.img))) problems.push(`${ch.id}/${sid}${path}: tile img missing ${n.img}`);
      // A choice ends the dialogue (the chosen actions run instead), so any line
      // after a choices line is never shown.
      if (n.op === "dialogue") n.lines?.forEach((l, i) => {
        if (l.choices?.length && i < n.lines.length - 1) problems.push(`${ch.id}/${sid}${path}: ${n.lines.length - 1 - i} line(s) after the choice on ${l.text} are never shown`);
      });
      if (n.use) for (const item of Object.keys(n.use)) if (!game.items[item]) problems.push(`${ch.id}/${sid}${path}: use of unknown item ${item}`);
    });
    for (const hp of scene.hintPlan ?? []) {
      const ladder = scene.hints?.[hp.id] ?? data.hints?.[hp.id];
      if (!ladder) problems.push(`${ch.id}/${sid}: hintPlan ${hp.id} has no hint ladder`);
    }
  }
  walk(data, (n) => {
    for (const [k, v] of Object.entries(n)) {
      if (KEY_FIELDS.has(k) && typeof v === "string") keys.add(v);
      if (KEY_LISTS.has(k) && Array.isArray(v)) v.forEach((x) => typeof x === "string" && keys.add(x));
      if (k === "op" && v === "note") keys.add(n.text);
      if ((k === "wrongKeys" || k === "trapKeys") && v && typeof v === "object") Object.values(v).forEach((x) => keys.add(x));
    }
  });
  for (const id of Object.keys(data.itemActions ?? {})) if (!game.items[id]) problems.push(`${ch.id}: itemActions for unknown item ${id}`);
  // Close-ups: every `closeup` op names one that exists, and every picture is on disk.
  const closeups = data.closeups ?? {};
  walk(data, (n, path) => {
    if (n.op === "closeup" && !closeups[n.id]) problems.push(`${ch.id}${path}: closeup ${n.id} missing`);
  });
  for (const [id, cc] of Object.entries(closeups)) {
    if (!cc.faces?.length) problems.push(`${ch.id}: closeup ${id} has no faces`);
    for (const f of cc.faces ?? []) for (const v of f.visuals ?? []) for (const ref of [v.img, v.icon]) {
      if (ref && !existsSync(join(root, "content/assets", ref))) problems.push(`${ch.id}: closeup ${id} picture missing ${ref}`);
    }
  }
}

for (const k of keys) for (const [loc, tbl] of Object.entries(tables)) if (!(k in tbl)) problems.push(`string ${k} missing in ${loc}`);
const vi = Object.keys(tables.vi ?? {}), en = new Set(Object.keys(tables.en ?? {}));
const asym = vi.filter((k) => !en.has(k));
console.log(`checked ${keys.size} string keys across ${Object.keys(tables).join("/")}; vi-only keys: ${asym.length}`);
if (problems.length) { console.log(problems.join("\n")); process.exit(1); }
console.log("no dangling references");
