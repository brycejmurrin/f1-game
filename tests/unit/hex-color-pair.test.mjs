/* hex-color-pair.test.mjs — the one hex <-> 0..1 RGB pair (#9199 row 3).
 *
 * game.js carried hexToArr/arrToHex beside core/store.js hexToRgb/rgbToHex (same 0..1 scale; rgbToHex
 * was arrToHex). The garage now takes the store.js pair. The pin commit recorded both pairs on this table:
 * they agreed on every valid #rrggbb; on bad input hexToArr read its whole-number `|| 0` rule and
 * hexToRgb leaked NaN (e.g. "#fff" -> [1, 15/255, NaN]). The pick (#9195 c7501680580): bad input reads
 * black, never NaN; valid input is unchanged.
 *
 * Run: node --test tests/unit/hex-color-pair.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function loadStore() {
  const disk = new Map();
  const sb = { Math, Object, Array, Number, String, JSON, Map, Set, Date, parseInt, parseFloat, isFinite, console,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    localStorage: { getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => disk.set(k, String(v)), removeItem: (k) => disk.delete(k) } };
  sb.window = sb;
  vm.createContext(sb);
  for (const f of ["js/career/save-migrate.js", "js/core/store.js"])
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), sb, { filename: absSrc(f) });
  return sb.GameStore;
}

const by255 = (c) => Array.from(c, (v) => (Number.isNaN(v) ? "NaN" : Math.round(v * 255)));

// Valid #rrggbb: both parsers give the same 0..255 channels.
const VALID = [
  ["#000000", [0, 0, 0]], ["#ffffff", [255, 255, 255]], ["#abcdef", [0xab, 0xcd, 0xef]],
  ["#102030", [0x10, 0x20, 0x30]], ["#FF8000", [255, 128, 0]],
];
// Bad input reads black. Before #9199 hexToRgb returned, per row: [NaN,NaN,NaN], [NaN,NaN,NaN],
// [0xed,NaN,NaN], [255,15,NaN], and [0x12,0x34,5] for "#12345" (a partial pair parses, so it stays).
const BAD = ["", "#zzzzzz", "red", "#fff", undefined, null];

test("hexToRgb reads every valid #rrggbb to 0..1 channels", () => {
  const { hexToRgb } = loadStore();
  for (const [hex, want] of VALID) assert.deepEqual(by255(hexToRgb(hex)), want, `hexToRgb ${hex}`);
  assert.deepEqual(by255(hexToRgb("#12345")), [0x12, 0x34, 5], "a partial last pair still parses (unchanged)");
});

test("bad hex reads black, never NaN (#9199)", () => {
  const { hexToRgb } = loadStore();
  for (const hex of BAD) assert.deepEqual(by255(hexToRgb(hex)), [0, 0, 0], `hexToRgb ${JSON.stringify(hex)}`);
});

test("rgbToHex: rounding, clamping and out-of-range channels; valid hex round-trips", () => {
  const { rgbToHex } = loadStore();
  const rows = [
    [[0, 0, 0], "#000000"], [[1, 1, 1], "#ffffff"], [[0xab / 255, 0xcd / 255, 0xef / 255], "#abcdef"],
    [[0.5, 0.25, 0.75], "#8040bf"], [[-1, 2, 0.002], "#00ff01"],
  ];
  for (const [c, want] of rows) {
    assert.equal(rgbToHex(c), want, `rgbToHex ${c}`);
  }
  for (const [hex] of VALID) assert.equal(rgbToHex(loadStore().hexToRgb(hex)), hex.toLowerCase(), `round trip ${hex}`);
});
