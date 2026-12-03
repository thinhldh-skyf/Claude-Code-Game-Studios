// Pure parts of the content build (tools/content/build.mjs), kept apart so they can be
// unit-tested without touching the repo's files.

/** JSON as the repo stores it: chapters and string tables with indent 1, game.json with
 *  indent 2, one trailing newline. Byte-identical to the committed files. */
export function renderJson(value, indent) {
  return JSON.stringify(value, null, indent) + "\n";
}

/**
 * Merge chapter strings into the two string tables.
 * @param {Record<string,string>} vi current vi table (not modified)
 * @param {Record<string,string>} en current en table (not modified)
 * @param {{ id: string, strings: Record<string,[string,string]> }[]} sources
 * @returns {{ vi: Record<string,string>, en: Record<string,string>, errors: string[], stale: string[] }}
 *   errors: a key declared by two chapter sources with different text;
 *   stale: keys under a built chapter's own prefix (`c3.`) that its source no longer declares.
 */
export function mergeStrings(vi, en, sources) {
  const outVi = { ...vi };
  const outEn = { ...en };
  const owner = new Map();
  const errors = [];
  for (const src of sources) {
    for (const [key, [v, e]] of Object.entries(src.strings)) {
      const prev = owner.get(key);
      if (prev && (prev.v !== v || prev.e !== e)) {
        errors.push(`string ${key} is declared by both ${prev.id} and ${src.id} with different text`);
        continue;
      }
      owner.set(key, { id: src.id, v, e });
      outVi[key] = v;
      outEn[key] = e;
    }
  }
  const stale = [];
  for (const src of sources) {
    const prefix = `${src.id}.`;
    for (const key of Object.keys(outVi)) if (key.startsWith(prefix) && !owner.has(key)) stale.push(key);
  }
  return { vi: outVi, en: outEn, errors, stale };
}

/**
 * Merge chapter items and collectibles into game.json (by id; later sources win).
 * @returns a new game object; the input is not modified.
 */
export function mergeGame(game, sources) {
  const out = { ...game, items: { ...game.items }, collection: [...game.collection] };
  for (const src of sources) {
    Object.assign(out.items, src.items ?? {});
    for (const c of src.collection ?? []) {
      const i = out.collection.findIndex((x) => x.id === c.id);
      if (i >= 0) out.collection[i] = c; else out.collection.push(c);
    }
  }
  return out;
}
