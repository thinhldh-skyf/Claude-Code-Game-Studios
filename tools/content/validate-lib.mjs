// Content reference rules, as pure functions over already-loaded content so each rule
// can be unit-tested on a small bad fixture (tests/unit/content/validate.test.ts).
// tools/content/validate.mjs loads the repo's files and prints what these return.
//
//   problems: a reference points at nothing, or an answer can never be given. Fatal.
//   warnings: worth a look, not wrong by themselves (audio not produced yet, a scene
//             nothing leads to, a flag read but never set). Printed, never fatal.

/** Depth-first over every object in a JSON tree; `path` is a readable JSON path. */
export function walk(node, visit, path = "") {
  if (Array.isArray(node)) node.forEach((n, i) => walk(n, visit, `${path}[${i}]`));
  else if (node && typeof node === "object") {
    visit(node, path);
    for (const [k, v] of Object.entries(node)) walk(v, visit, `${path}.${k}`);
  }
}

/** Every string key a node names, found by field name rather than by a hand list:
 *  `…Key` and `key` hold one key, `…Keys` a list (or, for trapKeys/wrongKeys, a map
 *  whose values are keys). `text`, `speaker`, hint `levels` and wheel `options` (when
 *  they are strings) are keys too. */
export function keysOf(node) {
  const out = [];
  for (const [k, v] of Object.entries(node)) {
    if ((k.endsWith("Key") || k === "key" || k === "text" || k === "speaker") && typeof v === "string") out.push(v);
    else if (k.endsWith("Keys") || k === "levels" || k === "options") {
      if (Array.isArray(v)) for (const x of v) { if (typeof x === "string") out.push(x); }
      else if (v && typeof v === "object") for (const x of Object.values(v)) { if (typeof x === "string") out.push(x); }
    }
  }
  return out;
}

/** String keys and flags the engine code itself uses, read from its source text.
 *  `t("a.b")` is a key; `t(\`a.${x}\`)` is a prefix some key must start with;
 *  `setFlag("x"` is a flag the engine sets (so content may read it). */
export function engineRefs(sources) {
  const keys = new Set(), prefixes = new Set(), flags = new Set();
  for (const src of sources) {
    for (const m of src.matchAll(/\bt\("([^"]+)"/g)) keys.add(m[1]);
    for (const m of src.matchAll(/\bt\(`([^`$]*)\$\{/g)) prefixes.add(m[1]);
    for (const m of src.matchAll(/\bsetFlag\("([^"]+)"/g)) flags.add(m[1]);
  }
  return { keys: [...keys], prefixes: [...prefixes], flags: [...flags] };
}

const has = (list, id) => list.some((x) => x.id === id);

/** Answers that point at the puzzle's own options, tiles, rows and fields. */
export function checkPuzzle(p, where) {
  const out = [];
  const bad = (msg) => out.push(`${where}: puzzle ${p.id} (${p.kind}) ${msg}`);
  const ids = (list) => (list ?? []).map((x) => x.id);
  const mapKeysIn = (map, allowed, what) => {
    for (const k of Object.keys(map ?? {})) if (!allowed.includes(k)) bad(`${what} names ${k}, which is not one of [${allowed.join(", ")}]`);
  };
  switch (p.kind) {
    case "choose": {
      const opts = ids(p.options);
      if (!opts.includes(p.answer)) bad(`answer ${p.answer} is not one of its options [${opts.join(", ")}]`);
      mapKeysIn(p.wrongKeys, opts, "wrongKeys");
      break;
    }
    case "sequence": {
      const tiles = ids(p.tiles);
      for (const s of p.solution ?? []) if (!tiles.includes(s)) bad(`solution names tile ${s}, which it does not have`);
      if (new Set(p.solution).size !== (p.solution ?? []).length) bad("solution uses a tile twice");
      if (p.layout === "swap" && (p.solution ?? []).length !== tiles.length) bad(`swap solution orders ${p.solution.length} of ${tiles.length} tiles`);
      mapKeysIn(p.trapKeys, tiles, "trapKeys");
      for (const t of Object.keys(p.trapKeys ?? {})) if (p.solution.includes(t)) bad(`trap tile ${t} is part of the solution`);
      break;
    }
    case "assemble": {
      const pieces = ids(p.pieces);
      for (const s of p.solution ?? []) if (!pieces.includes(s)) bad(`solution names piece ${s}, which it does not have`);
      break;
    }
    case "match": {
      const left = ids(p.left), right = ids(p.right);
      for (const [l, r] of Object.entries(p.solution ?? {})) {
        if (!left.includes(l)) bad(`solution pairs ${l}, which is not on the left`);
        if (!right.includes(r)) bad(`solution pairs ${l} with ${r}, which is not on the right`);
      }
      for (const l of left) if (!(l in (p.solution ?? {}))) bad(`left item ${l} has no answer`);
      break;
    }
    case "divination": {
      const rows = p.rows ?? [];
      for (const r of rows) {
        const a = p.answer?.[r.id];
        if (a === undefined) bad(`row ${r.id} has no answer`);
        else if (!has(r.options ?? [], a)) bad(`row ${r.id} answer ${a} is not one of its options`);
      }
      for (const k of Object.keys(p.answer ?? {})) if (!has(rows, k)) bad(`answer names row ${k}, which it does not have`);
      if (!has(rows, p.refuseRow)) bad(`refuseRow ${p.refuseRow} is not one of its rows`);
      break;
    }
    case "incense":
      if (!has(p.bowls ?? [], p.answer?.bowl)) bad(`answer bowl ${p.answer?.bowl} is not one of its bowls`);
      if (!(p.answer?.count >= 1 && p.answer.count <= p.maxSticks)) bad(`answer count ${p.answer?.count} is outside 1..${p.maxSticks}`);
      break;
    case "wheels":
      if ((p.solution ?? []).length !== (p.columns ?? []).length) bad(`solution has ${p.solution?.length} values for ${p.columns?.length} columns`);
      (p.solution ?? []).forEach((v, i) => {
        const n = p.columns?.[i]?.options?.length ?? 0;
        if (!(Number.isInteger(v) && v >= 0 && v < n)) bad(`column ${i} answer ${v} is outside its ${n} options`);
      });
      break;
    case "rotate":
      if ((p.solution ?? []).length !== (p.pieces ?? []).length) bad(`solution has ${p.solution?.length} values for ${p.pieces?.length} pieces`);
      for (const v of p.solution ?? []) if (!(Number.isInteger(v) && v >= 0 && v <= 3)) bad(`solution turn ${v} is not 0..3`);
      break;
    case "codelock": {
      if (!/^\d+$/.test(p.solution) || p.solution.length !== p.digits) bad(`solution "${p.solution}" is not ${p.digits} digits`);
      const sum = (p.groups ?? []).reduce((s, g) => s + g.size, 0);
      if (p.groups && sum !== p.digits) bad(`groups cover ${sum} of ${p.digits} digits`);
      if (p.stage && p.stage.wheels.length !== p.digits) bad(`stage draws ${p.stage.wheels.length} wheels for ${p.digits} digits`);
      break;
    }
    case "counter":
      if (!(p.solution >= 0 && p.solution < 10 ** p.digits)) bad(`solution ${p.solution} does not fit ${p.digits} digits`);
      if (p.deck) {
        if (!(p.deck.end >= p.solution && p.deck.end < 10 ** p.digits)) bad(`deck end ${p.deck.end} is not between the solution and ${10 ** p.digits - 1}`);
        if (!(p.deck.start >= 0 && p.deck.start <= p.deck.end)) bad(`deck start ${p.deck.start} is not on the tape (0..${p.deck.end})`);
        for (const s of p.stops ?? []) if (s.value > p.deck.end) bad(`stop ${s.value} is past the deck's end ${p.deck.end}`);
        if (p.deck.keyGap?.length !== 5) bad("deck needs 5 gaps between its 6 keys");
        if (!p.deck.solveLines?.length) bad("deck plays nothing at the solution");
      }
      break;
    case "tuning":
      if (!(p.target >= 0 && p.target <= 100)) bad(`target ${p.target} is outside 0..100`);
      break;
    case "reveal": {
      const lo = p.stage?.min ?? 0, hi = p.stage?.max ?? p.max ?? 100;
      if (!(p.angleTarget >= lo && p.angleTarget <= hi)) bad(`angleTarget ${p.angleTarget} is outside ${lo}..${hi}`);
      break;
    }
    case "form":
      for (const f of p.fields ?? []) if (!String(f.answer ?? "").trim()) bad(`field ${f.id} has no answer`);
      break;
    case "search":
      if (!(p.spots ?? []).some((x) => x.target)) bad("has no target spot");
      break;
  }
  return out;
}

/** Scenes a player can reach from the start: goto targets and continueScene, from the
 *  start scene outwards. Chapter-level puzzles, close-ups and item actions can run in
 *  any scene, so what they lead to is reachable once the chapter is. */
export function unreachableScenes(data, startScene) {
  const targets = (node) => {
    const out = [];
    walk(node, (n) => {
      if (n.op === "goto" && typeof n.scene === "string" && !n.scene.startsWith("@")) out.push(n.scene);
      if (typeof n.continueScene === "string" && !n.continueScene.startsWith("@")) out.push(n.continueScene);
    });
    return out;
  };
  const seen = new Set();
  const queue = [startScene, ...targets({ p: data.puzzles, c: data.closeups, i: data.itemActions })];
  while (queue.length) {
    const s = queue.shift();
    if (seen.has(s) || !data.scenes[s]) continue;
    seen.add(s);
    queue.push(...targets(data.scenes[s]));
  }
  return Object.keys(data.scenes).filter((s) => !seen.has(s));
}

/**
 * Check loaded content.
 * @param {object} c
 * @param {object} c.game              content/game.json
 * @param {Record<string, object>} c.tables  locale -> string table
 * @param {{info: object, data: object}[]} c.chapters  the chapters to check
 * @param {(assetPath: string) => boolean} c.exists  is content/assets/<path> on disk
 * @param {{keys: string[], prefixes: string[], flags: string[]}} [c.engine]  engineRefs()
 * @param {object[]} [c.allChapterData]  every chapter (for flags set in one, read in another); defaults to c.chapters
 */
export function checkContent({ game, tables, chapters, exists, engine = { keys: [], prefixes: [], flags: [] }, allChapterData }) {
  const problems = [], warnings = [];
  const keys = new Set();
  const items = game.items ?? {};
  const chapterIds = new Set((game.chapters ?? []).map((c) => c.id));
  const collectibles = new Set((game.collection ?? []).map((c) => c.id));
  const endings = new Set((game.endings ?? []).map((e) => e.id));
  const asset = (p) => !!p && exists(p);

  walk(game, (n) => keysOf(n).forEach((k) => keys.add(k)));
  for (const it of Object.values(items)) if (it.icon && !asset(it.icon)) problems.push(`item icon missing: ${it.icon}`);
  for (const c of game.collection ?? []) if (!chapterIds.has(c.chapter)) problems.push(`collectible ${c.id} belongs to unknown chapter ${c.chapter}`);

  // Puzzles any chapter defines, for {solved: id} conditions (solved ids are global).
  const allData = allChapterData ?? chapters.map((c) => c.data);
  const allPuzzles = new Set();
  for (const d of allData) {
    for (const id of Object.keys(d.puzzles ?? {})) allPuzzles.add(id);
    for (const s of Object.values(d.scenes ?? {})) for (const id of Object.keys(s.puzzles ?? {})) allPuzzles.add(id);
  }

  for (const { info: ch, data } of chapters) {
    const scenes = new Set(Object.keys(data.scenes));
    const chapterPuzzles = new Set(Object.keys(data.puzzles ?? {}));
    if (!scenes.has(ch.startScene)) problems.push(`${ch.id}: start scene ${ch.startScene} missing`);

    // References anywhere in the chapter: ids that must exist in game.json, conditions.
    walk(data, (n, path) => {
      const at = `${ch.id}${path}`;
      if (n.op === "unlockCollectible" && !collectibles.has(n.id)) problems.push(`${at}: unlockCollectible ${n.id} is not in game.json collection`);
      if (n.op === "unlockChapter" && !chapterIds.has(n.id)) problems.push(`${at}: unlockChapter ${n.id} is not a chapter`);
      if ((n.op === "unlockEnding" || n.op === "ending") && !endings.has(n.id)) problems.push(`${at}: ${n.op} ${n.id} is not in game.json endings`);
      for (const k of ["lacks", "held"]) if (typeof n[k] === "string" && !n.op && !items[n[k]]) problems.push(`${at}: ${k} ${n[k]} is not an item`);
      if (typeof n.solved === "string" && !n.op && !allPuzzles.has(n.solved)) problems.push(`${at}: solved ${n.solved} is not a puzzle`);
      if (typeof n.seen === "string" && n.seen.startsWith("scene:") && !scenes.has(n.seen.slice(6))) problems.push(`${at}: seen ${n.seen} is not a scene`);
      if (n.op === "closeup" && !(data.closeups ?? {})[n.id]) problems.push(`${at}: closeup ${n.id} missing`);
      keysOf(n).forEach((k) => keys.add(k));
    });

    for (const [sid, scene] of Object.entries(data.scenes)) {
      const local = new Set(Object.keys(scene.puzzles ?? {}));
      // The inventory bar owns the bottom strip of the 1280×720 stage (top edge ≈ 610):
      // a hotspot whose 46px ring reaches below y=596 hides under it.
      for (const h of scene.hotspots ?? []) if (h.y > 550) problems.push(`${ch.id}/${sid}: hotspot ${h.id} at y=${h.y} sits under the inventory bar (max 550)`);
      if (scene.bg && !asset(scene.bg)) problems.push(`${ch.id}/${sid}: bg missing ${scene.bg}`);
      for (const b of scene.bgAlt ?? []) if (!asset(b.bg)) problems.push(`${ch.id}/${sid}: bgAlt missing ${b.bg}`);
      for (const l of scene.layers ?? []) if (!asset(l.img)) problems.push(`${ch.id}/${sid}: layer missing ${l.img}`);
      if (scene.continueScene && !scene.continueScene.startsWith("@") && !scenes.has(scene.continueScene)) problems.push(`${ch.id}/${sid}: continueScene ${scene.continueScene} missing`);
      if (scene.continueScene?.startsWith("@") && !["@menu", "@chapters", "@next"].includes(scene.continueScene)) problems.push(`${ch.id}/${sid}: continueScene ${scene.continueScene} is not @menu, @chapters or @next`);
      walk(scene, (n, path) => {
        const at = `${ch.id}/${sid}${path}`;
        if (n.op === "goto" && !n.scene.startsWith("@") && !scenes.has(n.scene)) problems.push(`${at}: goto ${n.scene} missing`);
        if (n.op === "puzzle" && !local.has(n.puzzle) && !chapterPuzzles.has(n.puzzle)) problems.push(`${at}: puzzle ${n.puzzle} missing`);
        if ((n.op === "give" || n.op === "take" || n.op === "inspect") && !items[n.item]) problems.push(`${at}: item ${n.item} not in game.json`);
        if (n.has && !items[n.has]) problems.push(`${at}: has ${n.has} not an item`);
        if (n.op === "vision" && n.img && !asset(n.img)) problems.push(`${at}: vision img missing ${n.img}`);
        if (n.backdrop && !asset(n.backdrop)) problems.push(`${at}: backdrop missing ${n.backdrop}`);
        if (n.kind === "search" && !asset(n.img)) problems.push(`${at}: search picture missing ${n.img}`);
        if (n.kind === "counter" && n.deck && !asset(n.deck.art)) problems.push(`${at}: tape deck picture missing ${n.deck.art}`);
        if (n.kind === "incense" && n.altar) {
          if (!asset(n.altar.stickImg)) problems.push(`${at}: altar incense picture missing ${n.altar.stickImg}`);
          for (const b of n.bowls ?? []) if (!b.zone || !b.tag) problems.push(`${at}: altar bowl ${b.id} has no zone or tag on the stage`);
          if (!(n.bowls ?? []).some((b) => b.id === n.answer?.bowl)) problems.push(`${at}: incense answer bowl ${n.answer?.bowl} is not one of its bowls`);
        }
        if (n.kind === "reveal" && n.stage) for (const f of [n.stage.bg, n.stage.lamp]) if (!asset(f)) problems.push(`${at}: well stage picture missing ${f}`);
        if (n.img && n.labelKey && !asset(n.img)) problems.push(`${at}: tile img missing ${n.img}`);
        // A choice ends the dialogue (the chosen actions run instead), so any line
        // after a choices line is never shown.
        if (n.op === "dialogue") n.lines?.forEach((l, i) => {
          if (l.choices?.length && i < n.lines.length - 1) problems.push(`${at}: ${n.lines.length - 1 - i} line(s) after the choice on ${l.text} are never shown`);
        });
        if (n.use) for (const item of Object.keys(n.use)) if (!items[item]) problems.push(`${at}: use of unknown item ${item}`);
      });
      for (const hp of scene.hintPlan ?? []) {
        if (!(scene.hints?.[hp.id] ?? data.hints?.[hp.id])) problems.push(`${ch.id}/${sid}: hintPlan ${hp.id} has no hint ladder`);
      }
    }

    for (const [where, puzzles] of [[ch.id, data.puzzles], ...Object.entries(data.scenes).map(([sid, s]) => [`${ch.id}/${sid}`, s.puzzles])]) {
      for (const [id, p] of Object.entries(puzzles ?? {})) {
        if (p.id !== id) problems.push(`${where}: puzzle stored under ${id} has id ${p.id}`);
        problems.push(...checkPuzzle(p, where));
      }
    }

    for (const [from, to] of Object.entries(data.sceneAliases ?? {})) {
      if (scenes.has(from)) problems.push(`${ch.id}: sceneAliases ${from} is still a scene, so saves in it never use the alias`);
      else if (!scenes.has(to)) problems.push(`${ch.id}: sceneAliases ${from} -> ${to}, which is not a scene`);
    }
    // A scene whose HUD clock moves on (clockAlt): a close-up opened there may name only a
    // time that HUD shows, or the two clocks disagree on screen (Ch1 round 9: the hub rooms).
    const times = (s) => (s ?? "").match(/\d{1,2}:\d{2}/g) ?? [];
    for (const [sid, scene] of Object.entries(data.scenes)) {
      if (!scene.clockAlt?.length) continue;
      const opened = new Set();
      walk(scene, (n) => { if (n.op === "closeup") opened.add(n.id); });
      for (const id of opened) {
        const key = data.closeups?.[id]?.placeKey;
        const off = key && Object.values(tables).some((t) => {
          const hud = new Set([scene.clockKey, ...scene.clockAlt.map((c) => c.key)].flatMap((k) => times(t[k])));
          return times(t[key]).some((x) => !hud.has(x));
        });
        if (off) problems.push(`${ch.id}/${sid}: closeup ${id} shows a time (${key}) the scene's clock never does`);
      }
    }
    for (const hp of data.hintPlan ?? []) if (!data.hints?.[hp.id]) problems.push(`${ch.id}: chapter hintPlan ${hp.id} has no hint ladder in the chapter's hints`);
    for (const id of Object.keys(data.itemActions ?? {})) if (!items[id]) problems.push(`${ch.id}: itemActions for unknown item ${id}`);
    for (const [id, cc] of Object.entries(data.closeups ?? {})) {
      if (!cc.faces?.length) problems.push(`${ch.id}: closeup ${id} has no faces`);
      for (const f of cc.faces ?? []) for (const v of f.visuals ?? []) for (const ref of [v.img, v.icon]) {
        if (ref && !asset(ref)) problems.push(`${ch.id}: closeup ${id} picture missing ${ref}`);
      }
    }

    const lost = unreachableScenes(data, ch.startScene);
    if (lost.length && ch.playable !== false) warnings.push(`${ch.id}: no goto leads to scene(s) ${lost.join(", ")}`);
  }

  // Every key named anywhere, and every literal key the engine asks for, in each locale.
  for (const k of keys) for (const [loc, tbl] of Object.entries(tables)) if (!(k in tbl)) problems.push(`string ${k} missing in ${loc}`);
  for (const k of engine.keys) for (const [loc, tbl] of Object.entries(tables)) if (!(k in tbl)) problems.push(`engine string ${k} missing in ${loc}`);
  for (const pre of engine.prefixes) for (const [loc, tbl] of Object.entries(tables)) {
    if (!Object.keys(tbl).some((k) => k.startsWith(pre))) problems.push(`engine builds keys ${pre}… but ${loc} has none`);
  }

  // Audio: the engine plays /content/assets/audio/<kind>/<id>.mp3 and stays silent when
  // the file is missing, so a missing file is a gap in the sound pass, not a crash.
  const audio = new Set();
  for (const { data } of chapters) walk(data, (n) => {
    if (n.op === "sound" && n.sound) audio.add(`sfx/${n.sound}`);
    if ((n.op === "music" || n.op === "ambient") && n.track) audio.add(`${n.op}/${n.track}`);
    if (n.faces && n.action) audio.add(`sfx/${n.action.sound ?? "pickup"}`); // a close-up's button (closeup.ts default)
  });
  for (const { data } of chapters) for (const sc of Object.values(data.scenes ?? {})) {
    if (typeof sc.ambient === "string") audio.add(`ambient/${sc.ambient}`); // the scene's bed (game.ts enterScene)
  }
  const silent = [...audio].filter((a) => !exists(`audio/${a}.mp3`)).sort();
  if (silent.length) warnings.push(`audio: ${silent.length} of ${audio.size} sounds have no file under content/assets/audio: ${silent.join(", ")}`);

  // Flags read by a condition that nothing sets (content in any chapter, or the engine).
  const set = new Set(engine.flags), read = new Set();
  for (const d of allData) walk(d, (n) => {
    if ((n.op === "setFlag" || n.op === "incFlag") && n.flag) set.add(n.flag);
    // The engine writes `note:<key>` for a note op and for a close-up's journal line.
    if (n.op === "note" && n.text) set.add(`note:${n.text}`);
    if (n.faces && n.logKey) set.add(`note:${n.logKey}`);
  });
  for (const { data } of chapters) walk(data, (n) => { if (!n.op && typeof n.flag === "string") read.add(n.flag); });
  const unset = [...read].filter((f) => !set.has(f)).sort();
  if (unset.length) warnings.push(`flags read but never set: ${unset.join(", ")}`);

  const vi = Object.keys(tables.vi ?? {}), en = new Set(Object.keys(tables.en ?? {}));
  return { problems, warnings, keyCount: keys.size, viOnly: vi.filter((k) => !en.has(k)).length };
}
