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
- **References** (`tools/content/validate.mjs`): every string key exists in both
  locales, and every scene, item, puzzle and close-up a chapter names exists.
