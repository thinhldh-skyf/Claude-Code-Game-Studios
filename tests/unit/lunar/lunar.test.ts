// Run: node --test --experimental-strip-types tests/unit/lunar/lunar.test.ts
// Dates are the cross-check table in "Thoại, câu đố & hệ thống" (Vietnamese
// calendar, UTC+7) — the gate code 0503 and every in-story date depend on them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { branchOfYear, solarToLunar, stemOfYear } from "../../../web/src/engine/lunar.ts";

const cases: [string, [number, number, number], [number, number, number]][] = [
  ["grandfather's death day gives the gate code 05/03", [24, 4, 1985], [5, 3, 1985]],
  ["Vietnamese Tết 1985 falls on 21 January, not the Chinese 20 February", [21, 1, 1985], [1, 1, 1985]],
  ["the game starts on the 12th of the seventh month 1998", [2, 9, 1998], [12, 7, 1998]],
  ["the full-moon night is 15/7 Mậu Dần", [5, 9, 1998], [15, 7, 1998]],
  ["Grandma died on Double Seventh 1998 (wall calendar, last day not crossed)", [28, 8, 1998], [7, 7, 1998]],
  ["the wall calendar's August page turns to lunar month 7 on the 22nd", [22, 8, 1998], [1, 7, 1998]],
  ["the almanac's April 1985 page turns to lunar month 3 on the 20th", [20, 4, 1985], [1, 3, 1985]],
  ["Tư died on Double Seventh 1979", [29, 8, 1979], [7, 7, 1979]],
  ["Thắm died on 20/6 Mậu Ngọ", [24, 7, 1978], [20, 6, 1978]],
];

for (const [name, [d, m, y], [ld, lm, ly]] of cases) {
  test(`${name} converts to ${ld}/${lm}/${ly}`, () => {
    const r = solarToLunar(d, m, y);
    assert.deepEqual([r.day, r.month, r.year], [ld, lm, ly]);
  });
}

test("household birth years map to Tuất, Dần, Tý, Thân, Sửu (cabinet answer)", () => {
  const branches = [1922, 1926, 1948, 1956, 1973].map(branchOfYear);
  assert.deepEqual(branches, [10, 2, 0, 8, 1]);
});

test("Minh's birth year 1973 is Quý Sửu (petition answer)", () => {
  assert.equal(stemOfYear(1973), 9);
  assert.equal(branchOfYear(1973), 1);
});

test("Tư's year 1954 is the Ngọ drawer left out of the answer", () => {
  assert.equal(branchOfYear(1954), 6);
});
