/* flag-level-census.test.mjs — PIN (#7930 member 1, #7506 phase 1, problem P3): a flag level is a bare integer 0..4
 * (RaceControl: 0 green, 1 yellow, 2 VSC, 3 SC, 4 red) and every reader re-spells what a number means. This is the
 * SHRINK-ONLY census of those numeric compares, per file (key = repo path without `.js`): `<level expression> <cmp> <0-4>`.
 *   - a file above its baseline fails (name the level in race-control.js instead: #7506 phase 5, LEVEL + predicates);
 *   - a file below its baseline fails too, until the baseline is lowered here in the same PR (shrink-only, no slack).
 *     On a merge-train head that stale row only warns (assertNoStale, tools/lib/stale-rows.mjs; train #8080).
 * What counts as a level expression, and only in files that talk to race control (RaceControl, raceCtl, cautionLevel,
 * cautionInfo, caution event): `cautionLevel()`, `raceCtl.level`, `ctl.level`, `rc.level`, `info.level`, `.cautionLevel`,
 * `lvl`, `level`, `prevLevel`, `lv`, `.caution`, a caution event's `e.prev`. Text shape, not a parse: a mis-counted site is
 * a baseline edit, not a bug. Run: node --test tests/unit/flag-level-census.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertNoStale } from "../../tools/lib/stale-rows.mjs";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);
const FILE_GATE = /\b(RaceControl|raceCtl|cautionLevel|cautionInfo|cautionLvl)\b|\.caution\b/;
const LEVEL = String.raw`(?:cautionLevel\(\)|\bcautionLevel|\.cautionLevel\(\)|raceCtl\.level|\bctl\.level|\brc\.level|\binfo\.level|\blvl|\blevel|\bprevLevel|\blv|\.caution\b|\be\.prev)`;
const SITE = new RegExp(String.raw`${LEVEL}\s*(?:>=|<=|===|!==|==|!=|<|>)\s*[0-4]\b|\b[0-4]\s*(?:<=|>=|<|>|===|!==)\s*${LEVEL}`, "g");

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!/^(circuits|track|data|workers)$/.test(e.name)) walk(p, out); }
    else if (e.name.endsWith(".js")) out.push(p);
  }
  return out;
}
/** Strip // line comments and block comments so prose that quotes `level >= 2` is not a site. */
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

export function census(files = walk(path.join(ROOT, "js"))) {
  const out = {};
  for (const f of files) {
    const src = code(fs.readFileSync(f, "utf8"));
    if (!FILE_GATE.test(src)) continue;
    const n = (src.match(SITE) || []).length;
    if (n) out[path.relative(ROOT, f).replace(/\.js$/, "")] = n;   // keyed without ".js": a quoted game.js path would count as a raw game.js read (source-pin-hygiene)
  }
  return out;
}

// Shrink-only. Lower a number (or delete a row) when a file stops spelling the level; never raise one.
const BASELINE = {
  "js/audio/panel": 1,
  "js/game": 20,
  "js/input/phone-pad-page": 1,
  "js/physics/ai-strategy": 2,
  "js/race/driving-coach": 2,
  "js/race/engineer": 1,
  "js/race/marshal-panels": 6,
  "js/race/pit-lane": 2,
  "js/race/race-control": 11,
  "js/race/race-insights": 4,
  "js/race/race-radio": 35,
  "js/ui/hud-readouts": 5,
  "js/ui/hud": 12,
};

test("no file spells more numeric flag-level compares than its baseline", () => {
  const now = census();
  const over = Object.entries(now).filter(([f, n]) => n > (BASELINE[f] || 0))
    .map(([f, n]) => `${f}: ${n} > ${BASELINE[f] || 0}`);
  assert.deepEqual(over, [], "name the level (RaceControl LEVEL + predicates, #7506 phase 5) instead of a bare number");
});

test("a baseline row above today's count is stale: lower it", () => {
  const now = census();
  assert.ok(Object.keys(now).length > 0, "the census sees the flag-level readers (not a vacuous pass)");
  const stale = Object.entries(BASELINE).filter(([f, n]) => (now[f] || 0) < n)
    .map(([f, n]) => `${f}: baseline ${n}, now ${now[f] || 0}`);
  assertNoStale(stale, "shrink-only: lower these rows in tests/unit/flag-level-census.test.mjs");
});

test("the census sees a planted compare and ignores one in a comment", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "flagcensus-"));
  try {
    const f = path.join(dir, "x.js");
    fs.writeFileSync(f, "// raceCtl.level >= 2 in prose\nconst a = G.cautionLevel() >= 2 && raceCtl.level === 3;\n/* level < 4 */\n");
    assert.equal(Object.values(census([f]))[0], 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
