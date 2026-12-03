#!/usr/bin/env node
// Type-checks the content JSON against the engine's own content model
// (web/src/engine/types.ts): every content/chapters/*.json must satisfy ChapterData and
// content/game.json must satisfy GameConfig. Each file is wrapped as
// `export const data = (<json>) satisfies T;` in a temp dir and compiled with the
// project's TypeScript, so a wrong field name, a missing required field, a typo in an
// action op or a puzzle of the wrong shape fails here instead of in play.
//
// Errors are reported at their line in the JSON file. Exit code 1 on any error.
// Usage (repo root): node tools/content/typecheck.mjs [file.json ...]
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TYPES = join(ROOT, "web/src/engine/types.ts");
const TSC = join(ROOT, "web/node_modules/typescript/bin/tsc");

// Paths given on the command line (relative to the repo root, or absolute) replace the
// default set; a file named game.json is checked as GameConfig, anything else as a chapter.
const args = process.argv.slice(2);
const targets = args.length
  ? args.map((f) => ({ file: f, type: f.endsWith("game.json") ? "GameConfig" : "ChapterData" }))
  : [
      { file: "content/game.json", type: "GameConfig" },
      ...readdirSync(join(ROOT, "content/chapters"))
        .filter((f) => f.endsWith(".json"))
        .sort()
        .map((f) => ({ file: `content/chapters/${f}`, type: "ChapterData" })),
    ];

const dir = mkdtempSync(join(tmpdir(), "hn-content-types-"));
try {
  const files = [];
  const back = new Map(); // wrapper file name -> content path
  for (const [i, t] of targets.entries()) {
    const json = readFileSync(resolve(ROOT, t.file), "utf8").trimEnd();
    const name = `w${i}.ts`;
    // Line 1: the import. Line 2 starts the JSON, so JSON line n = wrapper line n + 1.
    writeFileSync(join(dir, name), `import type { ${t.type} } from ${JSON.stringify(TYPES)};\nexport const data = (${json}) satisfies ${t.type};\n`);
    files.push(name);
    back.set(name, t.file);
  }
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({
    compilerOptions: {
      strict: true, noEmit: true, target: "ES2022", module: "ESNext", moduleResolution: "bundler",
      skipLibCheck: true, types: [], allowImportingTsExtensions: true,
    },
    files,
  }));
  let out = "";
  try {
    execFileSync(process.execPath, [TSC, "-p", join(dir, "tsconfig.json"), "--pretty", "false"], { encoding: "utf8" });
  } catch (e) {
    out = `${e.stdout ?? ""}${e.stderr ?? ""}`;
  }
  if (!out.trim()) {
    console.log(`content types OK: ${targets.length} files match web/src/engine/types.ts`);
  } else {
    // "w3.ts(20,4): error TS2353: ..." -> "content/chapters/c1.json:19:4 error TS2353: ..."
    const lines = out.replace(/(?:^|\n)[^\n]*?(w\d+\.ts)\((\d+),(\d+)\): /g, (m, f, l, c) =>
      `${m.startsWith("\n") ? "\n" : ""}${back.get(f) ?? f}:${Number(l) - 1}:${c} `);
    console.error(lines.trimEnd());
    const n = (out.match(/error TS\d+/g) ?? []).length;
    console.error(`\ncontent types: ${n} error(s) against web/src/engine/types.ts`);
    process.exitCode = 1;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
