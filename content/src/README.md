# Chapter sources

`content/chapters/*.json` is what the game loads. Where it comes from depends on the chapter:

| Chapter | Source of truth | Edit |
|---|---|---|
| c1, c2 | the committed JSON itself (`content/chapters/c1.json`, `c2.json`) and its strings in `content/i18n/vi.json` + `en.json` | the JSON directly |
| c3 onward | `content/src/cN.ts` (typed, with the helpers in `lib.ts`) | the `.ts` file, then build |

Never keep a chapter's source outside the repo (the Chapter 2 generator lived in a
scratch folder and was lost).

## Writing a chapter in TypeScript

`content/src/cN.ts` default-exports a `ChapterSource` (see `lib.ts`): the `chapter`
(`ChapterData`), its `strings` (`key -> [vi, en]`, registered with `S(key, vi, en)` next
to the content that uses them), and optionally the `items` and `collection` entries it
adds to `content/game.json`. `c3.ts` is the minimal example.

From `web/`:

```bash
npm run content:build   # writes content/chapters/cN.json, merges strings and items
npm run typecheck       # engine + chapter sources + every chapter JSON against types.ts
npm run content:check   # fails if a committed JSON differs from its source (CI runs this)
```

Commit the source and the built JSON together.

## Checks every chapter passes

- **Types** (`tools/content/typecheck.mjs`): each `content/chapters/*.json` must satisfy
  `ChapterData`, and `content/game.json` must satisfy `GameConfig`, as declared in
  `web/src/engine/types.ts`. A new field in content means a new field in the types
  first.
- **References** (`tools/content/validate.mjs`, rules in `validate-lib.mjs`, tested in
  `tests/unit/content/validate.test.ts`). Fatal:
  - every string key exists in both locales. A key is any field ending in `Key`/`Keys`
    (plus `key`, `text`, `speaker`, hint `levels`, wheel `options`), so a new field
    needs no change to the validator;
  - every literal `t("…")` key in `web/src/engine/` exists in both locales, and every
    `` t(`prefix.${x}`) `` prefix matches some key;
  - every scene, item, puzzle and close-up a chapter names exists; so does every
    collectible, ending and chapter it unlocks, and every item or puzzle a condition
    names;
  - every puzzle's answer points at its own options, tiles, rows or fields and can
    actually be entered.

  Warnings (printed, not fatal): sounds with no file under `content/assets/audio/`,
  scenes no goto leads to, flags a condition reads that nothing sets.
